package expo.modules.t3liquidglass

import android.graphics.Canvas
import android.graphics.RenderNode
import android.os.Build
import android.view.Choreographer
import androidx.annotation.RequiresApi
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.lang.ref.WeakReference
import java.util.concurrent.CopyOnWriteArrayList

enum class GlassBackdropChannel {
  NONE,
  WALLPAPER,
  CONTENT;

  companion object {
    fun fromKey(key: String?): GlassBackdropChannel = when (key?.lowercase()) {
      "wallpaper" -> WALLPAPER
      "content" -> CONTENT
      else -> NONE
    }
  }
}

/** Shared live runtime state pushed from JS preferences & Dev Glass Tuning. */
object T3GlassRuntimeState {
  var style by mutableStateOf(GlassStyle())
  var animationSpeed by mutableFloatStateOf(AppAnimationSpeed.DEFAULT)
  var hapticsEnabled by mutableStateOf(true)
  var livePagerPosition by mutableFloatStateOf(-1f)
    private set
  var revision by mutableLongStateOf(0L)
    private set

  private val listeners = CopyOnWriteArrayList<WeakReference<() -> Unit>>()

  fun addListener(listener: () -> Unit): () -> Unit {
    val ref = WeakReference(listener)
    listeners.add(ref)
    return { listeners.remove(ref) }
  }

  fun updateStyle(next: GlassStyle) {
    val normalized = next.normalized()
    if (style == normalized) return
    style = normalized
    bumpRevision()
  }

  fun updateAnimationSpeed(next: Float) {
    val normalized = AppAnimationSpeed.normalize(next)
    if (animationSpeed == normalized) return
    animationSpeed = normalized
    bumpRevision()
  }

  fun updateHapticsEnabled(next: Boolean) {
    if (hapticsEnabled == next) return
    hapticsEnabled = next
  }

  fun updateLivePagerPosition(next: Float) {
    val normalized = if (next.isFinite()) next else -1f
    if (livePagerPosition == normalized) return
    livePagerPosition = normalized
  }

  private fun bumpRevision() {
    revision += 1L
    notifyListeners()
  }

  private fun notifyListeners() {
    val stale = ArrayList<WeakReference<() -> Unit>>()
    for (ref in listeners) {
      val target = ref.get()
      if (target == null) stale.add(ref) else target.invoke()
    }
    if (stale.isNotEmpty()) listeners.removeAll(stale.toSet())
  }
}

/**
 * Dual-channel hardware RenderNode backdrop registry:
 * - WALLPAPER: daily Unsplash photo + Liquid Glass scrim (sampled by cards, composer, sheets)
 * - CONTENT: wallpaper + scrolling page body (sampled by pinned GlassTopBar & floating GlassNavigationBar)
 *
 * IMPORTANT: Never mutate Compose Snapshot state synchronously during View.onDraw/dispatchDraw,
 * and never draw a RenderNode while its slot is actively recording.
 */
object T3GlassBackdropRegistry {
  class Slot(val channel: GlassBackdropChannel) {
    @Volatile
    var renderNode: Any? = null
      private set

    @Volatile
    var windowX: Int = 0
      private set

    @Volatile
    var windowY: Int = 0
      private set

    @Volatile
    var width: Int = 0
      private set

    @Volatile
    var height: Int = 0
      private set

    @Volatile
    var isRecording: Boolean = false

    @Volatile
    var version: Long = 0L
      private set

    @Volatile
    var veilColor: Int = 0

    @Volatile
    var activeInvalidator: (() -> Unit)? = null

    private val listeners = CopyOnWriteArrayList<WeakReference<() -> Unit>>()

    fun addListener(listener: () -> Unit): () -> Unit {
      val ref = WeakReference(listener)
      listeners.add(ref)
      if (renderNode == null) {
        activeInvalidator?.invoke()
      }
      return { listeners.remove(ref) }
    }

    fun hasListeners(): Boolean {
      for (ref in listeners) {
        if (ref.get() != null) return true
      }
      return false
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun updateSnapshot(node: RenderNode, x: Int, y: Int, w: Int, h: Int) {
      renderNode = node
      windowX = x
      windowY = y
      width = w
      height = h
      version += 1L
    }

    fun notifyPublished() {
      val stale = ArrayList<WeakReference<() -> Unit>>()
      for (ref in listeners) {
        val target = ref.get()
        if (target == null) stale.add(ref) else target.invoke()
      }
      if (stale.isNotEmpty()) listeners.removeAll(stale.toSet())
    }

    fun clear(node: Any?) {
      if (renderNode !== node) return
      renderNode = null
      veilColor = 0
      version += 1L
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun drawInto(canvas: Canvas, consumerWindowX: Int, consumerWindowY: Int): Boolean {
      if (isRecording) return false
      val node = renderNode as? RenderNode ?: return false
      if (!node.hasDisplayList() || width <= 0 || height <= 0) return false
      return runCatching {
        val dx = (windowX - consumerWindowX).toFloat()
        val dy = (windowY - consumerWindowY).toFloat()
        canvas.save()
        canvas.translate(dx, dy)
        canvas.drawRenderNode(node)
        canvas.restore()
        true
      }.getOrDefault(false)
    }
  }

  val wallpaper = Slot(GlassBackdropChannel.WALLPAPER)
  val content = Slot(GlassBackdropChannel.CONTENT)

  private val activeContentScopes = CopyOnWriteArrayList<T3GlassBackdropScopeView>()

  @Volatile
  private var contentFrameCallbackScheduled = false

  private val contentFrameCallback = Choreographer.FrameCallback {
    contentFrameCallbackScheduled = false
    content.notifyPublished()
  }

  fun scheduleNotifyContentPublished() {
    if (contentFrameCallbackScheduled) return
    contentFrameCallbackScheduled = true
    Choreographer.getInstance().postFrameCallback(contentFrameCallback)
  }

  fun registerContentScope(scope: T3GlassBackdropScopeView) {
    activeContentScopes.remove(scope)
    activeContentScopes.add(scope)
    scope.requestRepublish()
  }

  fun unregisterContentScope(
    scope: T3GlassBackdropScopeView,
    invalidator: () -> Unit,
    node: Any?,
  ) {
    val wasOwner = activeContentScopes.lastOrNull() === scope
    activeContentScopes.remove(scope)
    if (content.activeInvalidator === invalidator) {
      content.activeInvalidator = null
      content.veilColor = 0
    }
    content.clear(node)
    if (wasOwner) {
      val nextOwner = activeContentScopes.lastOrNull()
      if (nextOwner != null) {
        nextOwner.requestRepublish()
      } else {
        scheduleNotifyContentPublished()
      }
    }
  }

  fun isActiveContentOwner(scope: T3GlassBackdropScopeView): Boolean =
    activeContentScopes.lastOrNull() === scope

  @Volatile
  var activeHeaderWindowY: Int = 0
    private set

  @Volatile
  var activeHeaderHeight: Int = 0
    private set

  @Volatile
  var activeHeaderActive: Boolean = false
    private set

  private var activeHeaderOwner: Any? = null

  fun updateActiveHeader(owner: Any, windowY: Int, height: Int) {
    if (height <= 0) return
    activeHeaderOwner = owner
    activeHeaderWindowY = windowY
    activeHeaderHeight = height
    activeHeaderActive = true
  }

  fun clearActiveHeader(owner: Any) {
    if (activeHeaderOwner !== owner) return
    activeHeaderOwner = null
    activeHeaderWindowY = 0
    activeHeaderHeight = 0
    activeHeaderActive = false
  }

  fun slotFor(channel: GlassBackdropChannel): Slot? = when (channel) {
    GlassBackdropChannel.WALLPAPER -> wallpaper
    GlassBackdropChannel.CONTENT -> content
    GlassBackdropChannel.NONE -> null
  }
}
