package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.RenderNode
import android.os.Build
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * Wraps scrollable page content above the wallpaper and records children into the CONTENT
 * RenderNode channel so sibling pinned headers and floating tab bars refract real content in real
 * time without recursive draws or stale tab snapshots.
 */
class T3GlassBackdropScopeView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var active: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      hasRecordedDisplayList = false
      syncScopeRegistration()
    }

  var veilColor: Int = Color.TRANSPARENT
    set(value) {
      if (field == value) return
      field = value
      if (T3GlassBackdropRegistry.isActiveContentOwner(this)) {
        T3GlassBackdropRegistry.content.veilColor = value
        invalidate()
        T3GlassBackdropRegistry.scheduleNotifyContentPublished()
      }
    }

  private val contentNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassContent") else null
  internal val contentNodeRef: RenderNode?
    get() = contentNode

  private val windowLocation = IntArray(2)
  private val preDrawLocation = IntArray(2)
  private var localRecording = false
  private var hasRecordedDisplayList = false
  private var lastPublishedWindowX = Int.MIN_VALUE
  private var lastPublishedWindowY = Int.MIN_VALUE
  private var observersRegistered = false
  private val scopeInvalidator: () -> Unit = { postInvalidate() }

  private val scrollChangedListener = ViewTreeObserver.OnScrollChangedListener {
    if (isAttachedToWindow && active && isShown && T3GlassBackdropRegistry.isActiveContentOwner(this)) {
      invalidate()
    }
  }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (isAttachedToWindow && active && isShown && width > 0 && height > 0 && T3GlassBackdropRegistry.isActiveContentOwner(this)) {
      val node = contentNode
      val slot = T3GlassBackdropRegistry.content
      getLocationInWindow(preDrawLocation)
      val newX = preDrawLocation[0]
      val newY = preDrawLocation[1]
      val screenW = resources.displayMetrics.widthPixels.coerceAtLeast(width)
      val onScreen = newX < screenW && newX + width > 0
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null) {
        if (onScreen && (!hasRecordedDisplayList || !node.hasDisplayList() || slot.renderNode !== node)) {
          invalidate()
        } else if (hasRecordedDisplayList && node.hasDisplayList() && (newX != lastPublishedWindowX || newY != lastPublishedWindowY)) {
          lastPublishedWindowX = newX
          lastPublishedWindowY = newY
          slot.updateSnapshot(node = node, x = newX, y = newY, w = width, h = height)
          if (slot.hasListeners()) {
            T3GlassBackdropRegistry.scheduleNotifyContentPublished()
          }
          if (newX == 0) {
            invalidate()
          }
        }
      }
    }
    true
  }

  init {
    orientation = VERTICAL
    // ViewGroup defaults to WILL_NOT_DRAW, which turns active = true -> invalidate() into a no-op
    // when child RenderNodes are already clean after a back navigation pop.
    setWillNotDraw(false)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    hasRecordedDisplayList = false
    syncScopeRegistration()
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

  internal fun requestRepublish() {
    if (!isAttachedToWindow || !active) return
    val slot = T3GlassBackdropRegistry.content
    slot.activeInvalidator = scopeInvalidator
    slot.veilColor = veilColor
    val node = contentNode
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && node.hasDisplayList() && width > 0 && height > 0) {
      getLocationInWindow(windowLocation)
      lastPublishedWindowX = windowLocation[0]
      lastPublishedWindowY = windowLocation[1]
      slot.updateSnapshot(node = node, x = windowLocation[0], y = windowLocation[1], w = width, h = height)
      if (slot.hasListeners()) {
        T3GlassBackdropRegistry.scheduleNotifyContentPublished()
      }
    }
    invalidate()
  }

  private fun syncScopeRegistration() {
    val shouldObserve = isAttachedToWindow && active
    if (shouldObserve) {
      if (!observersRegistered) {
        val observer = viewTreeObserver
        if (observer.isAlive) {
          observer.addOnScrollChangedListener(scrollChangedListener)
          observer.addOnPreDrawListener(preDrawListener)
          observersRegistered = true
        }
      }
      val slot = T3GlassBackdropRegistry.content
      slot.activeInvalidator = scopeInvalidator
      slot.veilColor = veilColor
      T3GlassBackdropRegistry.registerContentScope(this)
    } else {
      unregisterTreeObservers()
      T3GlassBackdropRegistry.unregisterContentScope(this, scopeInvalidator, contentNode)
    }
  }

  private fun unregisterTreeObservers() {
    if (!observersRegistered) return
    val observer = viewTreeObserver
    if (observer.isAlive) {
      observer.removeOnScrollChangedListener(scrollChangedListener)
      observer.removeOnPreDrawListener(preDrawListener)
    }
    observersRegistered = false
  }

  override fun onDetachedFromWindow() {
    unregisterTreeObservers()
    hasRecordedDisplayList = false
    lastPublishedWindowX = Int.MIN_VALUE
    lastPublishedWindowY = Int.MIN_VALUE
    super.onDetachedFromWindow()
    T3GlassBackdropRegistry.unregisterContentScope(this, scopeInvalidator, contentNode)
  }

  override fun dispatchDraw(canvas: Canvas) {
    val node = contentNode
    val slot = T3GlassBackdropRegistry.content
    if (!active ||
      !T3GlassBackdropRegistry.isActiveContentOwner(this) ||
      localRecording ||
      slot.isRecording ||
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
      node == null ||
      !canvas.isHardwareAccelerated ||
      width <= 0 ||
      height <= 0
    ) {
      super.dispatchDraw(canvas)
      return
    }
    slot.activeInvalidator = scopeInvalidator
    slot.veilColor = veilColor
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
        hasRecordedDisplayList = true
        lastPublishedWindowX = windowLocation[0]
        lastPublishedWindowY = windowLocation[1]
        canvas.drawRenderNode(node)
        slot.updateSnapshot(
          node = node,
          x = windowLocation[0],
          y = windowLocation[1],
          w = width,
          h = height,
        )
        if (slot.hasListeners()) {
          T3GlassBackdropRegistry.scheduleNotifyContentPublished()
        }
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
}
