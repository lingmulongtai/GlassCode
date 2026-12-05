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
import java.util.Collections
import java.util.WeakHashMap
import kotlin.math.ceil
import kotlin.math.floor

internal class GlassWebViewTracker<TNode : Any>(
  private val isWebView: (TNode) -> Boolean,
  private val isVisibleAndAttached: (TNode) -> Boolean,
  private val isStillInScope: (TNode) -> Boolean = { true },
  private val parentOf: (TNode) -> TNode?,
  private val childCountOf: (TNode) -> Int,
  private val childAt: (TNode, Int) -> TNode?,
  private val onWebViewDiscovered: (TNode) -> Unit = {},
) {
  private val trackedChildCounts = WeakHashMap<TNode, Int>()
  private val trackedWebViews = Collections.newSetFromMap(WeakHashMap<TNode, Boolean>())

  var subtreeScanCount: Int = 0
    private set

  fun hasTrackedWebViews(): Boolean = trackedWebViews.isNotEmpty()

  fun resetAndScan(root: TNode) {
    trackedChildCounts.clear()
    trackedWebViews.clear()
    scanSubtree(root, forceFull = true)
  }

  fun onViewAdded(child: TNode) {
    scanSubtree(child, forceFull = false)
  }

  fun onWebViewDetached(webView: TNode) {
    trackedWebViews.remove(webView)
  }

  fun onDescendantInvalidated(root: TNode, target: TNode) {
    var current: TNode? = target
    while (current != null && current !== root) {
      if (isWebView(current)) {
        registerWebView(current)
      }
      val count = childCountOf(current)
      if (count >= 0) {
        val prevCount = trackedChildCounts[current]
        if (prevCount == null || prevCount != count) {
          scanSubtree(current, forceFull = false)
        }
      }
      current = parentOf(current)
    }
    val rootCount = childCountOf(root)
    if (rootCount >= 0) {
      val prevRootCount = trackedChildCounts[root]
      if (prevRootCount == null || prevRootCount != rootCount) {
        scanSubtree(root, forceFull = false)
      }
    }
  }

  fun hasVisibleWebView(): Boolean {
    if (trackedWebViews.isEmpty()) return false
    val iterator = trackedWebViews.iterator()
    var anyVisible = false
    while (iterator.hasNext()) {
      val webView = iterator.next()
      if (!isStillInScope(webView)) {
        iterator.remove()
        continue
      }
      if (isVisibleAndAttached(webView)) {
        anyVisible = true
      }
    }
    return anyVisible
  }

  fun clear() {
    trackedChildCounts.clear()
    trackedWebViews.clear()
  }

  private fun registerWebView(node: TNode) {
    if (trackedWebViews.add(node)) {
      onWebViewDiscovered(node)
    }
  }

  private fun scanSubtree(node: TNode, forceFull: Boolean) {
    subtreeScanCount += 1
    if (isWebView(node)) {
      registerWebView(node)
      return
    }
    val count = childCountOf(node)
    if (count < 0) return
    val prevCount = trackedChildCounts[node]
    if (!forceFull && prevCount != null && prevCount == count) {
      return
    }
    trackedChildCounts[node] = count
    for (i in 0 until count) {
      val child = childAt(node, i) ?: continue
      if (isWebView(child)) {
        registerWebView(child)
        continue
      }
      val childSubCount = childCountOf(child)
      if (childSubCount >= 0) {
        val prevChildSubCount = trackedChildCounts[child]
        if (forceFull || prevChildSubCount == null || prevChildSubCount != childSubCount) {
          scanSubtree(child, forceFull)
        }
      }
    }
  }
}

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
  private var globalLayoutRegistered = false
  private var descendantInvalidatePending = false
  private val scopeInvalidator: () -> Unit = { postInvalidate() }

  // Glass lenses draw CONTENT inside offscreen blur layers; a WebView functor drawn there aborts
  // Chromium's Vulkan draw on RenderThread (SIGTRAP), so pages hosting a WebView are not published.
  @Volatile
  private var hostsWebView = false

  private val webViewAttachListener: View.OnAttachStateChangeListener =
    object : View.OnAttachStateChangeListener {
      override fun onViewAttachedToWindow(v: View) {
        refreshHostsWebView()
      }

      override fun onViewDetachedFromWindow(v: View) {
        v.removeOnAttachStateChangeListener(this)
        webViewTracker.onWebViewDetached(v)
        syncGlobalLayoutObserver()
        refreshHostsWebView()
      }
    }

  private val webViewTracker: GlassWebViewTracker<View> = GlassWebViewTracker(
    isWebView = { it is WebView },
    isVisibleAndAttached = { it.isAttachedToWindow && it.isShown },
    isStillInScope = { isViewInsideScope(it) },
    parentOf = { it.parent as? View },
    childCountOf = { if (it is ViewGroup) it.childCount else -1 },
    childAt = { node, index -> (node as? ViewGroup)?.getChildAt(index) },
    onWebViewDiscovered = { webView ->
      webView.removeOnAttachStateChangeListener(webViewAttachListener)
      webView.addOnAttachStateChangeListener(webViewAttachListener)
      syncGlobalLayoutObserver()
    },
  )

  private val globalLayoutListener = ViewTreeObserver.OnGlobalLayoutListener {
    refreshHostsWebView()
  }

  private fun isViewInsideScope(view: View): Boolean {
    var current = view.parent
    while (current != null) {
      if (current === this) return true
      current = current.parent
    }
    return false
  }

  private fun refreshHostsWebView(): Boolean {
    val next = webViewTracker.hasVisibleWebView()
    if (!webViewTracker.hasTrackedWebViews()) {
      syncGlobalLayoutObserver()
    }
    if (next == hostsWebView) return next
    hostsWebView = next
    if (next && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      contentNode?.discardDisplayList()
      hasRecordedDisplayList = false
    }
    invalidate()
    T3GlassBackdropRegistry.content.bumpVersion()
    if (T3GlassBackdropRegistry.content.hasVisibleListeners()) {
      T3GlassBackdropRegistry.scheduleNotifyContentPublished()
    }
    return next
  }

  private fun syncGlobalLayoutObserver() {
    val shouldObserve = observersRegistered && webViewTracker.hasTrackedWebViews()
    if (shouldObserve && !globalLayoutRegistered) {
      val observer = viewTreeObserver
      if (observer.isAlive) {
        observer.addOnGlobalLayoutListener(globalLayoutListener)
        globalLayoutRegistered = true
      }
    } else if (!shouldObserve && globalLayoutRegistered) {
      val observer = viewTreeObserver
      if (observer.isAlive) {
        observer.removeOnGlobalLayoutListener(globalLayoutListener)
      }
      globalLayoutRegistered = false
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
    if (webViewTracker.hasTrackedWebViews()) {
      refreshHostsWebView()
    }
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

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    if (isAttachedToWindow && active) {
      webViewTracker.onViewAdded(child)
      syncGlobalLayoutObserver()
      refreshHostsWebView()
    }
  }

  override fun onViewRemoved(child: View) {
    super.onViewRemoved(child)
    if (webViewTracker.hasTrackedWebViews()) {
      refreshHostsWebView()
    }
  }

  @RequiresApi(Build.VERSION_CODES.O)
  override fun onDescendantInvalidated(child: View, target: View) {
    super.onDescendantInvalidated(child, target)
    if (isAttachedToWindow && active) {
      webViewTracker.onDescendantInvalidated(this, target)
      if (webViewTracker.hasTrackedWebViews()) {
        refreshHostsWebView()
      }
    }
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
    if (
      !isAttachedToWindow ||
      !active ||
      !isShown ||
      localRecording ||
      T3GlassBackdropRegistry.isAnyContentScopeRecording() ||
      hostsWebView
    ) {
      return false
    }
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
      webViewTracker.resetAndScan(this)
      hostsWebView = webViewTracker.hasVisibleWebView()
      if (!observersRegistered) {
        val observer = viewTreeObserver
        if (observer.isAlive) {
          observer.addOnScrollChangedListener(scrollChangedListener)
          observer.addOnPreDrawListener(preDrawListener)
          observersRegistered = true
        }
      }
      syncGlobalLayoutObserver()
      val slot = T3GlassBackdropRegistry.content
      slot.activeInvalidator = scopeInvalidator
      if (Color.alpha(veilColor) > 0) {
        slot.veilColor = veilColor
      }
      T3GlassBackdropRegistry.registerContentScope(this)
    } else {
      unregisterTreeObservers()
      webViewTracker.clear()
      hostsWebView = false
      descendantInvalidatePending = false
      T3GlassBackdropRegistry.unregisterContentScope(this, scopeInvalidator, contentNode)
    }
  }

  private fun unregisterTreeObservers() {
    if (!observersRegistered && !globalLayoutRegistered) return
    val observer = viewTreeObserver
    if (observer.isAlive) {
      if (observersRegistered) {
        observer.removeOnScrollChangedListener(scrollChangedListener)
        observer.removeOnPreDrawListener(preDrawListener)
      }
      if (globalLayoutRegistered) {
        observer.removeOnGlobalLayoutListener(globalLayoutListener)
      }
    }
    observersRegistered = false
    globalLayoutRegistered = false
  }

  override fun onDetachedFromWindow() {
    unregisterTreeObservers()
    webViewTracker.clear()
    hostsWebView = false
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
    if (webViewTracker.hasTrackedWebViews()) {
      val nextHosts = webViewTracker.hasVisibleWebView()
      if (nextHosts != hostsWebView) {
        hostsWebView = nextHosts
        slot.bumpVersion()
        if (slot.hasVisibleListeners()) {
          T3GlassBackdropRegistry.scheduleNotifyContentPublished()
        }
      }
    }
    if (hostsWebView && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && node.hasDisplayList()) {
      // Lenses keep referencing this node until they re-record; empty it so none draws the WebView.
      node.discardDisplayList()
      hasRecordedDisplayList = false
    }
    if (!active ||
      hostsWebView ||
      localRecording ||
      T3GlassBackdropRegistry.isAnyContentScopeRecording() ||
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
    if (!T3GlassBackdropRegistry.beginContentRecording()) {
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
    } catch (_: Exception) {
      recorded = false
    } finally {
      localRecording = false
      T3GlassBackdropRegistry.endContentRecording()
    }
    if (!recorded) {
      super.dispatchDraw(canvas)
    }
  }
}
