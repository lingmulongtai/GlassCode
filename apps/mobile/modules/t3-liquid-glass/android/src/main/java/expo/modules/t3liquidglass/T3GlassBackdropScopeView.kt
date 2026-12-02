package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.RenderNode
import android.os.Build
import android.os.SystemClock
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * Wraps scrollable page content above the wallpaper and records wallpaper + children into the
 * CONTENT RenderNode channel so sibling pinned headers and floating tab bars refract real content
 * without triggering recursive draws or synchronous invalidation loops.
 */
class T3GlassBackdropScopeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var active: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      if (!value) {
        T3GlassBackdropRegistry.content.clear(contentNode)
        scheduleNotifyContentCleared()
      } else {
        invalidate()
      }
    }

  private val contentNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassContent") else null
  private val windowLocation = IntArray(2)
  private var localRecording = false
  private var notifyPosted = false
  private var lastNotifyUptimeMs = 0L

  private val notifyContentRunnable = Runnable {
    notifyPosted = false
    lastNotifyUptimeMs = SystemClock.uptimeMillis()
    if (isAttachedToWindow) {
      T3GlassBackdropRegistry.content.notifyPublished()
    }
  }

  init {
    orientation = VERTICAL
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(
      MeasureSpec.getSize(widthMeasureSpec),
      MeasureSpec.getSize(heightMeasureSpec),
    )
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    // Yoga/Fabric lays out React children directly; keep LinearLayout from stacking absolute views.
  }

  private fun scheduleNotifyContentPublished() {
    if (notifyPosted) return
    notifyPosted = true
    val remaining = CONTENT_NOTIFY_INTERVAL_MS - (SystemClock.uptimeMillis() - lastNotifyUptimeMs)
    if (remaining <= 0L) {
      post(notifyContentRunnable)
    } else {
      postDelayed(notifyContentRunnable, remaining)
    }
  }

  private fun scheduleNotifyContentCleared() {
    removeCallbacks(notifyContentRunnable)
    notifyPosted = true
    post(notifyContentRunnable)
  }

  override fun onDetachedFromWindow() {
    removeCallbacks(notifyContentRunnable)
    notifyPosted = false
    super.onDetachedFromWindow()
    T3GlassBackdropRegistry.content.clear(contentNode)
    T3GlassBackdropRegistry.content.notifyPublished()
  }

  override fun dispatchDraw(canvas: Canvas) {
    val node = contentNode
    val slot = T3GlassBackdropRegistry.content
    if (!active ||
      localRecording ||
      slot.isRecording ||
      !slot.hasListeners() ||
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
      node == null ||
      !canvas.isHardwareAccelerated ||
      width <= 0 ||
      height <= 0
    ) {
      super.dispatchDraw(canvas)
      return
    }
    localRecording = true
    slot.isRecording = true
    var recorded = false
    try {
      getLocationInWindow(windowLocation)
      node.setPosition(0, 0, width, height)
      val recording = node.beginRecording(width, height)
      try {
        // Record only this page's foreground content; glass consumers composite WALLPAPER first
        // and CONTENT second, avoiding duplicated wallpaper seams during horizontal transitions.
        super.dispatchDraw(recording)
      } finally {
        node.endRecording()
      }
      recorded = node.hasDisplayList()
      if (recorded) {
        canvas.drawRenderNode(node)
        slot.updateSnapshot(
          node = node,
          x = windowLocation[0],
          y = windowLocation[1],
          w = width,
          h = height,
        )
        scheduleNotifyContentPublished()
      }
    } catch (_: Throwable) {
      recorded = false
    } finally {
      slot.isRecording = false
      localRecording = false
    }
    if (!recorded) {
      super.dispatchDraw(canvas)
    }
  }

  private companion object {
    const val CONTENT_NOTIFY_INTERVAL_MS = 16L
  }
}
