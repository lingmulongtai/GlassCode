package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.RenderNode
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import androidx.annotation.RequiresApi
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
      if (isAttachedToWindow && active) {
        T3GlassBackdropRegistry.content.veilColor = value
        invalidate()
        T3GlassBackdropRegistry.content.bumpVersion()
        if (T3GlassBackdropRegistry.content.hasListeners()) {
          T3GlassBackdropRegistry.scheduleNotifyContentPublished()
        }
      }
    }

  private val contentNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassContent") else null

  private val windowLocation = IntArray(2)
  private val preDrawLocation = IntArray(2)
  private val pulseLocation = IntArray(2)

  @Volatile
  private var localRecording = false

  @Volatile
  private var hasRecordedDisplayList = false

  @Volatile
  private var publishedWindowX = Int.MIN_VALUE

  @Volatile
  private var publishedWindowY = Int.MIN_VALUE

  @Volatile
  private var publishedWidth = 0

  @Volatile
  private var publishedHeight = 0

  private var observersRegistered = false
  private var descendantInvalidatePending = false
  private val scopeInvalidator: () -> Unit = { postInvalidate() }

  // Glass lenses draw CONTENT inside offscreen blur layers; a WebView functor drawn there aborts
  // Chromium's Vulkan draw on RenderThread (SIGTRAP), so pages hosting a WebView are not published.
  @Volatile
  private var hostsWebView = false

  private val globalLayoutListener = ViewTreeObserver.OnGlobalLayoutListener {
    val next = containsVisibleWebView(this)
    if (next == hostsWebView) return@OnGlobalLayoutListener
    hostsWebView = next
    invalidate()
    T3GlassBackdropRegistry.content.bumpVersion()
    if (T3GlassBackdropRegistry.content.hasListeners()) {
      T3GlassBackdropRegistry.scheduleNotifyContentPublished()
    }
  }

  private val scrollChangedListener = ViewTreeObserver.OnScrollChangedListener {
    if (isAttachedToWindow && active && isShown && !localRecording) {
      invalidate()
    }
  }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (isAttachedToWindow && active && isShown && width > 0 && height > 0) {
      val node = contentNode
      val slot = T3GlassBackdropRegistry.content
      getLocationInWindow(preDrawLocation)
      val newX = preDrawLocation[0]
      val newY = preDrawLocation[1]
      val screenW = resources.displayMetrics.widthPixels.coerceAtLeast(width)
      val onScreen = newX < screenW && newX + width > 0
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null) {
        if (onScreen && (!hasRecordedDisplayList || !node.hasDisplayList())) {
          invalidate()
        } else if (
          hasRecordedDisplayList &&
          node.hasDisplayList() &&
          (newX != publishedWindowX || newY != publishedWindowY || width != publishedWidth || height != publishedHeight)
        ) {
          publishedWindowX = newX
          publishedWindowY = newY
          publishedWidth = width
          publishedHeight = height
          slot.bumpVersion()
          if (slot.hasListeners()) {
            T3GlassBackdropRegistry.scheduleNotifyContentPublished()
          }
          if (onScreen) {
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

  @RequiresApi(Build.VERSION_CODES.O)
  override fun onDescendantInvalidated(child: View, target: View) {
    super.onDescendantInvalidated(child, target)
    if (isAttachedToWindow && active && isShown && !localRecording && !descendantInvalidatePending) {
      descendantInvalidatePending = true
      invalidate()
    }
  }

  internal fun requestRepublish() {
    if (!isAttachedToWindow || !active) return
    val slot = T3GlassBackdropRegistry.content
    slot.activeInvalidator = scopeInvalidator
    if (Color.alpha(veilColor) > 0) {
      slot.veilColor = veilColor
    }
    val node = contentNode
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && node.hasDisplayList() && width > 0 && height > 0) {
      getLocationInWindow(windowLocation)
      publishedWindowX = windowLocation[0]
      publishedWindowY = windowLocation[1]
      publishedWidth = width
      publishedHeight = height
      slot.bumpVersion()
      if (slot.hasListeners()) {
        T3GlassBackdropRegistry.scheduleNotifyContentPublished()
      }
    }
    invalidate()
  }

  internal fun refreshTransitionFrame(): Boolean {
    if (!isAttachedToWindow || !active || !isShown || width <= 0 || height <= 0) {
      return false
    }
    getLocationInWindow(pulseLocation)
    publishedWindowX = pulseLocation[0]
    publishedWindowY = pulseLocation[1]
    publishedWidth = width
    publishedHeight = height
    invalidate()
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
      hasRecordedDisplayList &&
      contentNode?.hasDisplayList() == true
  }

  internal fun canDrawIntoBackdrop(
    consumerWindowX: Int,
    consumerWindowY: Int,
    consumerWidth: Int,
    consumerHeight: Int,
    consumerWindowToken: Any?,
  ): Boolean {
    if (!isAttachedToWindow || !active || !isShown || localRecording || hostsWebView) return false
    if (!T3GlassBackdropRegistry.isSameWindow(windowToken, consumerWindowToken)) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val node = contentNode ?: return false
    if (!hasRecordedDisplayList || !node.hasDisplayList()) return false
    return T3GlassBackdropRegistry.scopesOverlap(
      ax = publishedWindowX,
      ay = publishedWindowY,
      aw = publishedWidth,
      ah = publishedHeight,
      bx = consumerWindowX,
      by = consumerWindowY,
      bw = consumerWidth,
      bh = consumerHeight,
    )
  }

  internal fun drawSnapshotInto(
    canvas: Canvas,
    consumerWindowX: Int,
    consumerWindowY: Int,
    consumerWidth: Int,
    consumerHeight: Int,
    consumerWindowToken: Any?,
  ): Boolean {
    if (
      !canDrawIntoBackdrop(
        consumerWindowX,
        consumerWindowY,
        consumerWidth,
        consumerHeight,
        consumerWindowToken,
      )
    ) {
      return false
    }
    val node = contentNode ?: return false
    return runCatching {
      val dx = (publishedWindowX - consumerWindowX).toFloat()
      val dy = (publishedWindowY - consumerWindowY).toFloat()
      canvas.save()
      canvas.translate(dx, dy)
      canvas.drawRenderNode(node)
      canvas.restore()
      true
    }.getOrDefault(false)
  }

  private fun syncScopeRegistration() {
    val shouldObserve = isAttachedToWindow && active
    if (shouldObserve) {
      hostsWebView = containsVisibleWebView(this)
      if (!observersRegistered) {
        val observer = viewTreeObserver
        if (observer.isAlive) {
          observer.addOnScrollChangedListener(scrollChangedListener)
          observer.addOnPreDrawListener(preDrawListener)
          observer.addOnGlobalLayoutListener(globalLayoutListener)
          observersRegistered = true
        }
      }
      val slot = T3GlassBackdropRegistry.content
      slot.activeInvalidator = scopeInvalidator
      if (Color.alpha(veilColor) > 0) {
        slot.veilColor = veilColor
      }
      T3GlassBackdropRegistry.registerContentScope(this)
    } else {
      unregisterTreeObservers()
      descendantInvalidatePending = false
      T3GlassBackdropRegistry.unregisterContentScope(this, scopeInvalidator, contentNode)
    }
  }

  private fun unregisterTreeObservers() {
    if (!observersRegistered) return
    val observer = viewTreeObserver
    if (observer.isAlive) {
      observer.removeOnScrollChangedListener(scrollChangedListener)
      observer.removeOnPreDrawListener(preDrawListener)
      observer.removeOnGlobalLayoutListener(globalLayoutListener)
    }
    observersRegistered = false
  }

  private fun containsVisibleWebView(group: ViewGroup): Boolean {
    for (i in 0 until group.childCount) {
      val child = group.getChildAt(i)
      if (child.visibility != View.VISIBLE) continue
      if (child is WebView) return true
      if (child is ViewGroup && containsVisibleWebView(child)) return true
    }
    return false
  }

  override fun onDetachedFromWindow() {
    unregisterTreeObservers()
    descendantInvalidatePending = false
    hasRecordedDisplayList = false
    publishedWindowX = Int.MIN_VALUE
    publishedWindowY = Int.MIN_VALUE
    publishedWidth = 0
    publishedHeight = 0
    super.onDetachedFromWindow()
    T3GlassBackdropRegistry.unregisterContentScope(this, scopeInvalidator, contentNode)
  }

  override fun dispatchDraw(canvas: Canvas) {
    descendantInvalidatePending = false
    val node = contentNode
    val slot = T3GlassBackdropRegistry.content
    if (hostsWebView && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && node.hasDisplayList()) {
      // Lenses keep referencing this node until they re-record; empty it so none draws the WebView.
      node.discardDisplayList()
      hasRecordedDisplayList = false
    }
    if (!active ||
      hostsWebView ||
      localRecording ||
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
    if (Color.alpha(veilColor) > 0) {
      slot.veilColor = veilColor
    }
    localRecording = true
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
        publishedWindowX = windowLocation[0]
        publishedWindowY = windowLocation[1]
        publishedWidth = width
        publishedHeight = height
        canvas.drawRenderNode(node)
        slot.bumpVersion()
        if (slot.hasListeners()) {
          T3GlassBackdropRegistry.scheduleNotifyContentPublished()
        }
      }
    } catch (_: Throwable) {
      recorded = false
    } finally {
      localRecording = false
    }
    if (!recorded) {
      super.dispatchDraw(canvas)
    }
  }
}
