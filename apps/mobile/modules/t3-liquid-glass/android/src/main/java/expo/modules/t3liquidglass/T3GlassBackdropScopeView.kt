package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.RenderNode
import android.os.Build
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * Wraps scrollable page content above the wallpaper and records wallpaper + children into the
 * CONTENT RenderNode channel so sibling pinned headers and floating tab bars refract real content.
 */
class T3GlassBackdropScopeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var active: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      if (!value) T3GlassBackdropRegistry.content.clear(contentNode)
      invalidate()
    }

  private val contentNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassContent") else null
  private val windowLocation = IntArray(2)
  private var isRecording = false

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    T3GlassBackdropRegistry.content.clear(contentNode)
  }

  override fun dispatchDraw(canvas: Canvas) {
    val node = contentNode
    if (!active ||
      isRecording ||
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
      node == null ||
      !canvas.isHardwareAccelerated ||
      width <= 0 ||
      height <= 0
    ) {
      super.dispatchDraw(canvas)
      return
    }
    isRecording = true
    try {
      getLocationInWindow(windowLocation)
      node.setPosition(0, 0, width, height)
      val recording = node.beginRecording(width, height)
      T3GlassBackdropRegistry.wallpaper.drawInto(recording, windowLocation[0], windowLocation[1])
      super.dispatchDraw(recording)
      node.endRecording()
      canvas.drawRenderNode(node)
      T3GlassBackdropRegistry.content.publish(
        node = node,
        x = windowLocation[0],
        y = windowLocation[1],
        w = width,
        h = height,
      )
    } finally {
      isRecording = false
    }
  }
}
