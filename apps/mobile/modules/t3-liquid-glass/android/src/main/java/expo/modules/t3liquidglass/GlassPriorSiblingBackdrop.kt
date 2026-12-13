package expo.modules.t3liquidglass

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import kotlin.math.roundToInt

/**
 * Collects and draws overlapping prior siblings within a consumer's outermost ancestor
 * [T3GlassBackdropScopeView] so floating glass controls inside a pane scope (such as the Home FAB
 * above the thread list) refract real scrolling content beneath them without self-sampling or
 * drawing WebViews into offscreen Vulkan blur layers.
 */
internal class GlassPriorSiblingBackdrop {
  private class PriorSiblingDrawItem(
    val view: View,
    val windowMatrix: Matrix,
    val transformKey: GlassTransformKey,
    val ancestorDepth: Int,
    val drawingPosition: Int,
  )

  private val items = ArrayList<PriorSiblingDrawItem>(4)
  private val workMatrix = Matrix()
  private val workValues = FloatArray(9)
  private val rootWindowLocation = IntArray(2)

  val isNotEmpty: Boolean
    get() = items.isNotEmpty()

  fun clear() {
    items.clear()
  }

  fun collect(
    consumerView: View,
    outermostScope: T3GlassBackdropScopeView?,
    consumerBounds: GlassIntRect,
    sampleableScopes: List<T3GlassBackdropScopeView>,
  ): Long {
    items.clear()
    // Vulkan hwui SIGTRAP guard: never draw views from a WebView-hosting scope into an offscreen lens.
    if (outermostScope == null || outermostScope.hostsWebView || consumerBounds.isEmpty) {
      return 0L
    }

    var depthFromLeaf = 0
    var branch: View = consumerView
    while (branch !== outermostScope) {
      val parentGroup = branch.parent as? ViewGroup ?: break
      val branchPos = childDrawingPosition(parentGroup, branch)
      if (branchPos > 0) {
        val count = parentGroup.childCount
        for (i in 0 until count) {
          val sibling = parentGroup.getChildAt(i) ?: continue
          if (sibling === branch) continue
          if (
            sibling.visibility != View.VISIBLE ||
            sibling.alpha <= 0.001f ||
            sibling.width <= 0 ||
            sibling.height <= 0
          ) {
            continue
          }
          val sibPos = childDrawingPosition(parentGroup, sibling)
          if (sibPos < 0 || sibPos >= branchPos) continue
          if (sibling is WebView) continue
          if (sibling is T3GlassBackdropScopeView && sampleableScopes.contains(sibling)) {
            continue
          }
          computeViewToWindowMatrix(sibling, workMatrix, workValues, rootWindowLocation)
          val sibBounds = computeTransformedWindowBounds(
            workValues,
            sibling.width.toFloat(),
            sibling.height.toFloat(),
          )
          if (!sibBounds.overlaps(consumerBounds)) continue
          items.add(
            PriorSiblingDrawItem(
              view = sibling,
              windowMatrix = Matrix(workMatrix),
              transformKey = GlassTransformKey.fromMatrixValues(workValues),
              ancestorDepth = depthFromLeaf,
              drawingPosition = sibPos,
            ),
          )
        }
      }
      branch = parentGroup
      depthFromLeaf += 1
    }

    if (items.size > 1) {
      // Painter's order: outermost ancestor first (descending depthFromLeaf), then ascending draw order.
      items.sortWith(
        compareByDescending<PriorSiblingDrawItem> { it.ancestorDepth }
          .thenBy { it.drawingPosition },
      )
    }

    var signature = items.size.toLong()
    for (item in items) {
      val v = item.view
      signature = signature * 31L + System.identityHashCode(v).toLong()
      signature = signature * 31L + v.width.toLong()
      signature = signature * 31L + v.height.toLong()
      signature = signature * 31L + v.scrollX.toLong()
      signature = signature * 31L + v.scrollY.toLong()
      signature = signature * 31L + quantizeGlassAlpha(v.alpha).toLong()
      signature = signature * 31L + item.transformKey.hashCode().toLong()
    }
    return signature
  }

  /** Avoids double-drawing a nested scope whose ancestor is already being drawn as a prior sibling. */
  fun filterUncoveredScopes(scopes: List<T3GlassBackdropScopeView>): List<T3GlassBackdropScopeView> {
    if (scopes.isEmpty() || items.isEmpty()) return scopes
    return scopes.filter { scope ->
      items.none { item ->
        item.view === scope || T3GlassBackdropRegistry.isDescendantOf(scope, item.view)
      }
    }
  }

  fun drawIntoWindowCanvas(
    recording: Canvas,
    outermostScope: T3GlassBackdropScopeView?,
  ): Boolean {
    if (items.isEmpty() || outermostScope?.hostsWebView == true) return false
    var anyDrawn = false
    T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop = true
    try {
      for (item in items) {
        val sibling = item.view
        if (sibling is WebView || sibling.visibility != View.VISIBLE || sibling.width <= 0 || sibling.height <= 0) {
          continue
        }
        val saveCount = recording.save()
        try {
          recording.concat(item.windowMatrix)
          recording.clipRect(0, 0, sibling.width, sibling.height)
          sibling.clipBounds?.let { recording.clipRect(it) }
          val siblingAlpha = sibling.alpha.coerceIn(0f, 1f)
          if (siblingAlpha < 0.996f) {
            recording.saveLayerAlpha(
              0f,
              0f,
              sibling.width.toFloat(),
              sibling.height.toFloat(),
              (siblingAlpha * 255f).roundToInt().coerceIn(0, 255),
            )
          }
          if (sibling.scrollX != 0 || sibling.scrollY != 0) {
            recording.translate(-sibling.scrollX.toFloat(), -sibling.scrollY.toFloat())
          }
          sibling.draw(recording)
          anyDrawn = true
        } catch (error: Exception) {
          Log.e(LOG_TAG, "Failed to draw prior sibling into glass lens", error)
        } finally {
          recording.restoreToCount(saveCount)
        }
      }
    } finally {
      T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop = false
    }
    return anyDrawn
  }

  companion object {
    private const val LOG_TAG = "T3GlassBackdrop"

    fun findOutermostBackdropScope(view: View): T3GlassBackdropScopeView? {
      var outermost: T3GlassBackdropScopeView? = null
      var current = view.parent
      while (current != null) {
        if (current is T3GlassBackdropScopeView) {
          outermost = current
        }
        current = current.parent
      }
      return outermost
    }

    fun findAncestorBackdropVeilColor(view: View): Int {
      var current = view.parent
      while (current != null) {
        if (current is T3GlassBackdropScopeView && Color.alpha(current.veilColor) > 0) {
          return current.veilColor
        }
        current = current.parent
      }
      return 0
    }
  }
}
