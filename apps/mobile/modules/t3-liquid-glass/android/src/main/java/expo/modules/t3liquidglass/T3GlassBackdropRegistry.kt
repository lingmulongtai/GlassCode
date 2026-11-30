package expo.modules.t3liquidglass

import android.graphics.Canvas
import android.graphics.RenderNode
import android.os.Build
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

    var generation by mutableLongStateOf(0L)
      private set

    private val listeners = CopyOnWriteArrayList<WeakReference<() -> Unit>>()

    fun addListener(listener: () -> Unit): () -> Unit {
      val ref = WeakReference(listener)
      listeners.add(ref)
      return { listeners.remove(ref) }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun publish(node: RenderNode, x: Int, y: Int, w: Int, h: Int) {
      renderNode = node
      windowX = x
      windowY = y
      width = w
      height = h
      generation += 1L
      notifyListeners()
    }

    fun clear(node: Any?) {
      if (renderNode !== node) return
      renderNode = null
      generation += 1L
      notifyListeners()
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun drawInto(canvas: Canvas, consumerWindowX: Int, consumerWindowY: Int): Boolean {
      val node = renderNode as? RenderNode ?: return false
      if (!node.hasDisplayList() || width <= 0 || height <= 0) return false
      val dx = (windowX - consumerWindowX).toFloat()
      val dy = (windowY - consumerWindowY).toFloat()
      canvas.save()
      canvas.translate(dx, dy)
      canvas.drawRenderNode(node)
      canvas.restore()
      return true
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

  val wallpaper = Slot(GlassBackdropChannel.WALLPAPER)
  val content = Slot(GlassBackdropChannel.CONTENT)

  fun slotFor(channel: GlassBackdropChannel): Slot? = when (channel) {
    GlassBackdropChannel.WALLPAPER -> wallpaper
    GlassBackdropChannel.CONTENT -> content
    GlassBackdropChannel.NONE -> null
  }
}
