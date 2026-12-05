package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Rect
import android.graphics.RenderNode
import android.os.Build
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.ceil
import kotlin.math.floor

internal data class ScopeTransitionState(
  val windowX: Int = Int.MIN_VALUE,
  val windowY: Int = Int.MIN_VALUE,
  val width: Int = 0,
  val height: Int = 0,
  val scaleX: Float = 1f,
  val scaleY: Float = 1f,
  val translationX: Float = 0f,
  val translationY: Float = 0f,
  val alpha: Float = 1f,
) {
  fun hasGeometryOrTransformChanged(other: ScopeTransitionState): Boolean =
    windowX != other.windowX ||
      windowY != other.windowY ||
      width != other.width ||
      height != other.height ||
      scaleX != other.scaleX ||
      scaleY != other.scaleY ||
      translationX != other.translationX ||
      translationY != other.translationY ||
      alpha != other.alpha

  fun requiresReRecord(other: ScopeTransitionState): Boolean =
    width != other.width ||
      height != other.height ||
      scaleX != other.scaleX ||
      scaleY != other.scaleY ||
      alpha != other.alpha
}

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
        T3GlassBackdropRegistry.content.bumpVersion()
        if (windowVisibility == View.VISIBLE && T3GlassBackdropRegistry.content.hasVisibleListeners()) {
          invalidate()
          T3GlassBackdropRegistry.scheduleNotifyContentPublished()
        }
      }
    }

  private val contentNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassContent") else null

  private val windowLocation = IntArray(2)
  private val preDrawLocation = IntArray(2)
  private val pulseLocation = IntArray(2)
  private val dirtyBounds = Rect()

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

  private var publishedState = ScopeTransitionState()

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
    if (T3GlassBackdropRegistry.content.hasVisibleListeners()) {
      T3GlassBackdropRegistry.scheduleNotifyContentPublished()
    }
  }

  private val scrollChangedListener = ViewTreeObserver.OnScrollChangedListener {
    if (
      isAttachedToWindow &&
      active &&
      isShown &&
      windowVisibility == View.VISIBLE &&
      !localRecording &&
      !hostsWebView &&
      T3GlassBackdropRegistry.content.hasVisibleListeners()
    ) {
      invalidate()
    }
  }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    val slot = T3GlassBackdropRegistry.content
    if (
      isAttachedToWindow &&
      active &&
      isShown &&
      windowVisibility == View.VISIBLE &&
      !hostsWebView &&
      width > 0 &&
      height > 0 &&
      slot.hasVisibleListeners()
    ) {
      val node = contentNode
      getLocationInWindow(preDrawLocation)
      val newX = preDrawLocation[0]
      val newY = preDrawLocation[1]
      val screenW = resources.displayMetrics.widthPixels.coerceAtLeast(width)
      val onScreen = newX < screenW && newX + width > 0
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null) {
        if (onScreen && (!hasRecordedDisplayList || !node.hasDisplayList())) {
          invalidate()
        } else if (hasRecordedDisplayList && node.hasDisplayList()) {
          val nextState = captureTransitionState(newX, newY)
          if (publishedState.hasGeometryOrTransformChanged(nextState)) {
            val needsReRecord = publishedState.requiresReRecord(nextState)
            updatePublishedGeometry(nextState)
            slot.bumpVersion()
            T3GlassBackdropRegistry.scheduleNotifyContentPublished()
            if (onScreen && needsReRecord) {
              invalidate()
            }
          }
        }
      }
    }
    true
  }

  private fun captureTransitionState(windowX: Int, windowY: Int): ScopeTransitionState =
    ScopeTransitionState(
      windowX = windowX,
      windowY = windowY,
      width = width,
      height = height,
      scaleX = scaleX,
      scaleY = scaleY,
      translationX = translationX,
      translationY = translationY,
      alpha = alpha,
    )

  private fun updatePublishedGeometry(state: ScopeTransitionState) {
    publishedState = state
    publishedWindowX = state.windowX
    publishedWindowY = state.windowY
    publishedWidth = state.width
    publishedHeight = state.height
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

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (
      visibility == View.VISIBLE &&
      isAttachedToWindow &&
      active &&
      isShown &&
      !hasRecordedDisplayList &&
      T3GlassBackdropRegistry.content.hasVisibleListeners()
    ) {
      invalidate()
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (
      isAttachedToWindow &&
      active &&
      isShown &&
      windowVisibility == View.VISIBLE &&
      T3GlassBackdropRegistry.content.hasVisibleListeners()
    ) {
      invalidate()
    }
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(
      MeasureSpec.getSize(widthMeasureSpec),
      MeasureSpec.getSize(heightMeasureSpec),
    )
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    // Yoga/Fabric lays out React children directly; keep LinearLayout from stacking absolute views.
    if (
      changed &&
      isAttachedToWindow &&
      active &&
      isShown &&
      windowVisibility == View.VISIBLE &&
      T3GlassBackdropRegistry.content.hasVisibleListeners()
    ) {
      invalidate()
    }
  }

  private fun mapDescendantBoundsToWindow(target: View, out: Rect): Boolean {
    if (!target.isAttachedToWindow || target.width <= 0 || target.height <= 0) {
      return false
    }
    var left = 0f
    var top = 0f
    var current: View = target
    while (current !== this) {
      if (
        current.rotation != 0f ||
        current.rotationX != 0f ||
        current.rotationY != 0f ||
        !isUnitGlassScale(current.scaleX, current.scaleY)
      ) {
        return false
      }
      val parentView = current.parent as? View ?: return false
      left += current.left - parentView.scrollX + current.translationX
      top += current.top - parentView.scrollY + current.translationY
      current = parentView
    }
    if (
      rotation != 0f ||
      rotationX != 0f ||
      rotationY != 0f ||
      !isUnitGlassScale(scaleX, scaleY)
    ) {
      return false
    }
    val windowLeft = publishedWindowX + floor(left.toDouble()).toInt()
    val windowTop = publishedWindowY + floor(top.toDouble()).toInt()
    val windowRight = publishedWindowX + ceil((left + target.width).toDouble()).toInt()
    val windowBottom = publishedWindowY + ceil((top + target.height).toDouble()).toInt()
    out.set(windowLeft, windowTop, windowRight, windowBottom)
    return true
  }

  @RequiresApi(Build.VERSION_CODES.O)
  override fun onDescendantInvalidated(child: View, target: View) {
    super.onDescendantInvalidated(child, target)
    if (
      !isAttachedToWindow ||
      !active ||
      !isShown ||
      windowVisibility != View.VISIBLE ||
      localRecording ||
      descendantInvalidatePending ||
      hostsWebView
    ) {
      return
    }
    val slot = T3GlassBackdropRegistry.content
    if (!slot.hasVisibleListeners()) return
    if (
      hasRecordedDisplayList &&
      publishedWindowX != Int.MIN_VALUE &&
      publishedWindowY != Int.MIN_VALUE &&
      target !== this &&
      mapDescendantBoundsToWindow(target, dirtyBounds) &&
      !slot.intersectsVisibleConsumer(
        left = dirtyBounds.left,
        top = dirtyBounds.top,
        right = dirtyBounds.right,
        bottom = dirtyBounds.bottom,
        scopeWindowToken = windowToken,
      )
    ) {
      return
    }
    descendantInvalidatePending = true
    invalidate()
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
      updatePublishedGeometry(captureTransitionState(windowLocation[0], windowLocation[1]))
      slot.bumpVersion()
      if (slot.hasVisibleListeners()) {
        T3GlassBackdropRegistry.scheduleNotifyContentPublished()
      }
    }
    if (windowVisibility == View.VISIBLE && slot.hasVisibleListeners()) {
      invalidate()
    }
  }

  internal fun requestRepublishIfStale() {
    if (!isAttachedToWindow || !active || !isShown || windowVisibility != View.VISIBLE || hostsWebView) return
    val node = contentNode
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && (!hasRecordedDisplayList || !node.hasDisplayList())) {
      postInvalidate()
    }
  }

  internal fun refreshTransitionFrame(): Boolean {
    if (
      !isAttachedToWindow ||
      !active ||
      !isShown ||
      windowVisibility != View.VISIBLE ||
      hostsWebView ||
      width <= 0 ||
      height <= 0 ||
      !T3GlassBackdropRegistry.content.hasVisibleListeners()
    ) {
      return false
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val node = contentNode ?: return false
    getLocationInWindow(pulseLocation)
    val nextState = captureTransitionState(pulseLocation[0], pulseLocation[1])
    val hasDisplayList = hasRecordedDisplayList && node.hasDisplayList()
    if (!publishedState.hasGeometryOrTransformChanged(nextState) && hasDisplayList) {
      return false
    }
    val needsReRecord = !hasDisplayList || publishedState.requiresReRecord(nextState)
    updatePublishedGeometry(nextState)
    if (needsReRecord) {
      invalidate()
    }
    return hasDisplayList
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
    publishedState = ScopeTransitionState()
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
      windowVisibility != View.VISIBLE ||
      !slot.hasVisibleListeners() ||
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
      node == null ||
      !canvas.isHardwareAccelerated ||
      width <= 0 ||
      height <= 0
    ) {
      if (windowVisibility != View.VISIBLE || !slot.hasVisibleListeners()) {
        hasRecordedDisplayList = false
      }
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
        updatePublishedGeometry(captureTransitionState(windowLocation[0], windowLocation[1]))
        canvas.drawRenderNode(node)
        slot.bumpVersion()
        if (slot.hasVisibleListeners()) {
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
