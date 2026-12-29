package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.RenderNode
import android.os.Build
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebView
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import android.widget.TextView
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.util.Collections
import java.util.WeakHashMap
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt

internal fun isBackdropScrollContainer(
  isTextView: Boolean,
  isPlatformScrollView: Boolean,
  scrollX: Int,
  scrollY: Int,
  className: String,
): Boolean {
  if (isTextView) return false
  if (isPlatformScrollView) return true
  if (scrollX != 0 || scrollY != 0) return true
  return className.contains("ScrollView") ||
    className.contains("RecyclerView") ||
    className.contains("ViewPager")
}

internal fun shouldBroadcastSnapshotPublish(
  wasRecordedBefore: Boolean,
  boundedDirtyNotifiedBeforeDraw: Boolean,
  hasAsyncOnlyListeners: Boolean,
): Boolean = !wasRecordedBefore || !boundedDirtyNotifiedBeforeDraw || hasAsyncOnlyListeners

internal const val DESCENDANT_RECORD_THROTTLE_MS = 33L

internal fun computeDescendantRecordThrottleDelayMs(
  nowUptimeMs: Long,
  lastRecordUptimeMs: Long,
  minIntervalMs: Long = DESCENDANT_RECORD_THROTTLE_MS,
): Long {
  if (lastRecordUptimeMs == Long.MIN_VALUE) return 0L
  val elapsed = (nowUptimeMs - lastRecordUptimeMs).coerceAtLeast(0L)
  return if (elapsed >= minIntervalMs) 0L else minIntervalMs - elapsed
}

internal fun shouldRecordContentScopeSnapshot(
  hasValidDisplayList: Boolean,
  pendingContentRecord: Boolean,
  transformUnchanged: Boolean,
): Boolean = !hasValidDisplayList || pendingContentRecord || !transformUnchanged

internal fun shouldRetainDeferredDescendantDirtyAsUnrecorded(
  isAttachedToWindow: Boolean,
  active: Boolean,
  hostsWebView: Boolean,
  hasRecordedDisplayList: Boolean,
): Boolean = isAttachedToWindow && active && !hostsWebView && hasRecordedDisplayList

internal fun shouldInvalidateScopeAfterDeactivate(
  isAttachedToWindow: Boolean,
  hadRecordedDisplayList: Boolean,
  discardedDisplayList: Boolean,
): Boolean = isAttachedToWindow && (hadRecordedDisplayList || discardedDisplayList)

internal const val MAX_DESCENDANT_MOTION_SCAN_DEPTH = 4
internal const val MAX_DESCENDANT_MOTION_SCAN_NODES = 24
internal const val MAX_DESCENDANT_MOTION_FANOUT = 12
private const val DESCENDANT_MOTION_HASH_MULT = 0x517cc1b727220a95L

internal fun mixDescendantMotionHash(seed: Long, value: Long): Long {
  var h = seed * 31L + value
  h = h xor (h ushr 33)
  h *= DESCENDANT_MOTION_HASH_MULT
  h = h xor (h ushr 33)
  return h
}

internal fun mixDescendantMotionNode(
  acc: Long,
  identity: Int,
  visibility: Int,
  left: Int,
  top: Int,
  width: Int,
  height: Int,
  translationX: Float,
  translationY: Float,
  scaleX: Float,
  scaleY: Float,
  alpha: Float,
): Long {
  var h = acc
  h = h * 31L + identity.toLong()
  h = h * 31L + visibility.toLong()
  h = h * 31L + left.toLong()
  h = h * 31L + top.toLong()
  h = h * 31L + width.toLong()
  h = h * 31L + height.toLong()
  val txQ = if (translationX.isFinite()) (translationX * 4f).roundToInt() else 0
  val tyQ = if (translationY.isFinite()) (translationY * 4f).roundToInt() else 0
  val sxQ = if (scaleX.isFinite()) (scaleX * 2048f).roundToInt() else 2048
  val syQ = if (scaleY.isFinite()) (scaleY * 2048f).roundToInt() else 2048
  val alphaQ = if (alpha.isFinite()) (alpha.coerceIn(0f, 1f) * 1000f).roundToInt() else 1000
  h = h * 31L + txQ.toLong()
  h = h * 31L + tyQ.toLong()
  h = h * 31L + sxQ.toLong()
  h = h * 31L + syQ.toLong()
  h = h * 31L + alphaQ.toLong()
  return h
}

/**
 * Computes a deterministic motion signature for shallow structural slide/fade containers inside a
 * stationary [T3GlassBackdropScopeView] plus ancestor chains of tracked scroll containers, catching
 * Reanimated UI-thread matrix/alpha updates that do not fire [ViewGroup.onDescendantInvalidated].
 */
internal fun <TNode : Any> computeScopeDescendantMotionSignature(
  root: TNode,
  trackedScrollNodes: Iterable<TNode>,
  childCountOf: (TNode) -> Int,
  childAt: (TNode, Int) -> TNode?,
  parentOf: (TNode) -> TNode?,
  shouldDescendInto: (TNode) -> Boolean,
  identityOf: (TNode) -> Int,
  visibilityOf: (TNode) -> Int,
  leftOf: (TNode) -> Int,
  topOf: (TNode) -> Int,
  widthOf: (TNode) -> Int,
  heightOf: (TNode) -> Int,
  translationXOf: (TNode) -> Float,
  translationYOf: (TNode) -> Float,
  scaleXOf: (TNode) -> Float,
  scaleYOf: (TNode) -> Float,
  alphaOf: (TNode) -> Float,
  maxDepth: Int = MAX_DESCENDANT_MOTION_SCAN_DEPTH,
  maxNodes: Int = MAX_DESCENDANT_MOTION_SCAN_NODES,
  maxFanout: Int = MAX_DESCENDANT_MOTION_FANOUT,
): Long {
  var acc = 17L
  var visited = 0

  fun visitChildren(parent: TNode, depth: Int) {
    if (depth > maxDepth || visited >= maxNodes) return
    val count = childCountOf(parent)
    if (count <= 0 || count > maxFanout) return
    acc = acc * 31L + count.toLong()
    for (i in 0 until count) {
      if (visited >= maxNodes) return
      val child = childAt(parent, i) ?: continue
      visited += 1
      acc = mixDescendantMotionNode(
        acc = acc,
        identity = identityOf(child),
        visibility = visibilityOf(child),
        left = leftOf(child),
        top = topOf(child),
        width = widthOf(child),
        height = heightOf(child),
        translationX = translationXOf(child),
        translationY = translationYOf(child),
        scaleX = scaleXOf(child),
        scaleY = scaleYOf(child),
        alpha = alphaOf(child),
      )
      if (depth < maxDepth && shouldDescendInto(child)) {
        visitChildren(child, depth + 1)
      }
    }
  }

  visitChildren(root, 1)

  var scrollAncestorSum = 0L
  var scrollAncestorCount = 0L
  for (scrollNode in trackedScrollNodes) {
    var chainAcc = 37L
    var cur: TNode? = parentOf(scrollNode)
    var hops = 0
    var reachedRoot = false
    while (cur != null && hops < 32) {
      if (cur === root) {
        reachedRoot = true
        break
      }
      chainAcc = mixDescendantMotionNode(
        acc = chainAcc,
        identity = identityOf(cur),
        visibility = visibilityOf(cur),
        left = leftOf(cur),
        top = topOf(cur),
        width = widthOf(cur),
        height = heightOf(cur),
        translationX = translationXOf(cur),
        translationY = translationYOf(cur),
        scaleX = scaleXOf(cur),
        scaleY = scaleYOf(cur),
        alpha = alphaOf(cur),
      )
      cur = parentOf(cur)
      hops += 1
    }
    if (reachedRoot) {
      scrollAncestorSum += mixDescendantMotionHash(chainAcc, hops.toLong())
      scrollAncestorCount += 1L
    }
  }
  acc = acc * 31L + scrollAncestorCount
  acc = acc * 31L + scrollAncestorSum
  return acc
}

internal inline fun <TNode : Any> resolveNonEmptyDirtyBoundsTarget(
  target: TNode,
  root: TNode,
  hasArea: (TNode) -> Boolean,
  parentOf: (TNode) -> TNode?,
): TNode? {
  var current: TNode? = target
  while (current != null && current !== root) {
    if (hasArea(current)) return current
    current = parentOf(current)
  }
  return null
}

internal data class ScrollOffsetSnapshot(
  var scrollX: Int,
  var scrollY: Int,
  var firstChildTop: Int,
  var firstChildLeft: Int,
  var firstChildWidth: Int = 0,
  var firstChildHeight: Int = 0,
  var firstChildTranslationX: Float = 0f,
  var firstChildTranslationY: Float = 0f,
  var firstGrandchildTranslationX: Float = 0f,
  var firstGrandchildTranslationY: Float = 0f,
  var parentTranslationY: Float = 0f,
  var parentAlpha: Float = 1f,
  var width: Int = 0,
  var height: Int = 0,
  var paddingLeft: Int = 0,
  var paddingTop: Int = 0,
  var paddingRight: Int = 0,
  var paddingBottom: Int = 0,
  var childCount: Int = 0,
  var translationX: Float = 0f,
  var translationY: Float = 0f,
  var alpha: Float = 1f,
)

/**
 * Tracks scrollable descendants inside one backdrop scope so window-wide
 * ViewTreeObserver.OnScrollChangedListener callbacks from sibling editors or other panes
 * and scrollbar-fade invalidations on unchanged scroll shells do not force full-screen
 * content RenderNode re-records while typing.
 */
internal class GlassScrollTracker<TNode : Any>(
  private val isScrollable: (TNode) -> Boolean,
  private val isStillInScope: (TNode) -> Boolean,
  private val scrollXOf: (TNode) -> Int,
  private val scrollYOf: (TNode) -> Int,
  private val firstChildTopOf: (TNode) -> Int,
  private val firstChildLeftOf: (TNode) -> Int,
  private val firstChildWidthOf: (TNode) -> Int = { 0 },
  private val firstChildHeightOf: (TNode) -> Int = { 0 },
  private val firstChildTranslationXOf: (TNode) -> Float = { 0f },
  private val firstChildTranslationYOf: (TNode) -> Float = { 0f },
  private val firstGrandchildTranslationXOf: (TNode) -> Float = { 0f },
  private val firstGrandchildTranslationYOf: (TNode) -> Float = { 0f },
  private val parentTranslationYOf: (TNode) -> Float = { 0f },
  private val parentAlphaOf: (TNode) -> Float = { 1f },
  private val widthOf: (TNode) -> Int = { 0 },
  private val heightOf: (TNode) -> Int = { 0 },
  private val paddingLeftOf: (TNode) -> Int = { 0 },
  private val paddingTopOf: (TNode) -> Int = { 0 },
  private val paddingRightOf: (TNode) -> Int = { 0 },
  private val paddingBottomOf: (TNode) -> Int = { 0 },
  private val childCountOf: (TNode) -> Int = { 0 },
  private val translationXOf: (TNode) -> Float = { 0f },
  private val translationYOf: (TNode) -> Float = { 0f },
  private val alphaOf: (TNode) -> Float = { 1f },
) {
  private val tracked = WeakHashMap<TNode, ScrollOffsetSnapshot>()

  val trackedCount: Int
    get() = tracked.size

  fun trackedNodes(): Set<TNode> =
    if (tracked.isEmpty()) emptySet() else tracked.keys

  private fun captureSnapshot(node: TNode): ScrollOffsetSnapshot =
    ScrollOffsetSnapshot(
      scrollX = scrollXOf(node),
      scrollY = scrollYOf(node),
      firstChildTop = firstChildTopOf(node),
      firstChildLeft = firstChildLeftOf(node),
      firstChildWidth = firstChildWidthOf(node),
      firstChildHeight = firstChildHeightOf(node),
      firstChildTranslationX = firstChildTranslationXOf(node),
      firstChildTranslationY = firstChildTranslationYOf(node),
      firstGrandchildTranslationX = firstGrandchildTranslationXOf(node),
      firstGrandchildTranslationY = firstGrandchildTranslationYOf(node),
      parentTranslationY = parentTranslationYOf(node),
      parentAlpha = parentAlphaOf(node),
      width = widthOf(node),
      height = heightOf(node),
      paddingLeft = paddingLeftOf(node),
      paddingTop = paddingTopOf(node),
      paddingRight = paddingRightOf(node),
      paddingBottom = paddingBottomOf(node),
      childCount = childCountOf(node),
      translationX = translationXOf(node),
      translationY = translationYOf(node),
      alpha = alphaOf(node),
    )

  private fun writeSnapshot(snap: ScrollOffsetSnapshot, node: TNode) {
    snap.scrollX = scrollXOf(node)
    snap.scrollY = scrollYOf(node)
    snap.firstChildTop = firstChildTopOf(node)
    snap.firstChildLeft = firstChildLeftOf(node)
    snap.firstChildWidth = firstChildWidthOf(node)
    snap.firstChildHeight = firstChildHeightOf(node)
    snap.firstChildTranslationX = firstChildTranslationXOf(node)
    snap.firstChildTranslationY = firstChildTranslationYOf(node)
    snap.firstGrandchildTranslationX = firstGrandchildTranslationXOf(node)
    snap.firstGrandchildTranslationY = firstGrandchildTranslationYOf(node)
    snap.parentTranslationY = parentTranslationYOf(node)
    snap.parentAlpha = parentAlphaOf(node)
    snap.width = widthOf(node)
    snap.height = heightOf(node)
    snap.paddingLeft = paddingLeftOf(node)
    snap.paddingTop = paddingTopOf(node)
    snap.paddingRight = paddingRightOf(node)
    snap.paddingBottom = paddingBottomOf(node)
    snap.childCount = childCountOf(node)
    snap.translationX = translationXOf(node)
    snap.translationY = translationYOf(node)
    snap.alpha = alphaOf(node)
  }

  fun observeNode(node: TNode) {
    if (!isScrollable(node)) return
    if (!tracked.containsKey(node)) {
      tracked[node] = captureSnapshot(node)
    }
  }

  fun isUnchangedScrollableShell(node: TNode): Boolean {
    if (!isScrollable(node)) return false
    val snap = tracked[node] ?: return false
    return snap.scrollX == scrollXOf(node) &&
      snap.scrollY == scrollYOf(node) &&
      snap.firstChildTop == firstChildTopOf(node) &&
      snap.firstChildLeft == firstChildLeftOf(node) &&
      snap.firstChildWidth == firstChildWidthOf(node) &&
      snap.firstChildHeight == firstChildHeightOf(node) &&
      snap.firstChildTranslationX == firstChildTranslationXOf(node) &&
      snap.firstChildTranslationY == firstChildTranslationYOf(node) &&
      snap.firstGrandchildTranslationX == firstGrandchildTranslationXOf(node) &&
      snap.firstGrandchildTranslationY == firstGrandchildTranslationYOf(node) &&
      snap.parentTranslationY == parentTranslationYOf(node) &&
      snap.parentAlpha == parentAlphaOf(node) &&
      snap.width == widthOf(node) &&
      snap.height == heightOf(node) &&
      snap.paddingLeft == paddingLeftOf(node) &&
      snap.paddingTop == paddingTopOf(node) &&
      snap.paddingRight == paddingRightOf(node) &&
      snap.paddingBottom == paddingBottomOf(node) &&
      snap.childCount == childCountOf(node) &&
      snap.translationX == translationXOf(node) &&
      snap.translationY == translationYOf(node) &&
      snap.alpha == alphaOf(node)
  }

  fun syncSnapshots() {
    if (tracked.isEmpty()) return
    val iterator = tracked.entries.iterator()
    while (iterator.hasNext()) {
      val entry = iterator.next()
      val node = entry.key
      if (!isStillInScope(node)) {
        iterator.remove()
        continue
      }
      writeSnapshot(entry.value, node)
    }
  }

  fun consumeScrollChange(): Boolean = consumeChangedScrollNodes().isNotEmpty()

  fun consumeChangedScrollNodes(): List<TNode> {
    if (tracked.isEmpty()) return emptyList()
    var changedNodes: MutableList<TNode>? = null
    val iterator = tracked.entries.iterator()
    while (iterator.hasNext()) {
      val entry = iterator.next()
      val node = entry.key
      if (!isStillInScope(node)) {
        iterator.remove()
        continue
      }
      val snap = entry.value
      val sx = scrollXOf(node)
      val sy = scrollYOf(node)
      val top = firstChildTopOf(node)
      val left = firstChildLeftOf(node)
      val childTy = firstChildTranslationYOf(node)
      val childTx = firstChildTranslationXOf(node)
      val grandTx = firstGrandchildTranslationXOf(node)
      val grandTy = firstGrandchildTranslationYOf(node)
      val parentTy = parentTranslationYOf(node)
      val parentA = parentAlphaOf(node)
      if (
        sx != snap.scrollX ||
        sy != snap.scrollY ||
        top != snap.firstChildTop ||
        left != snap.firstChildLeft ||
        childTx != snap.firstChildTranslationX ||
        childTy != snap.firstChildTranslationY ||
        grandTx != snap.firstGrandchildTranslationX ||
        grandTy != snap.firstGrandchildTranslationY ||
        parentTy != snap.parentTranslationY ||
        parentA != snap.parentAlpha
      ) {
        writeSnapshot(snap, node)
        if (changedNodes == null) changedNodes = ArrayList(2)
        changedNodes.add(node)
      }
    }
    return changedNodes ?: emptyList()
  }

  fun clear() {
    tracked.clear()
  }
}

internal class GlassWebViewTracker<TNode : Any>(
  private val isWebView: (TNode) -> Boolean,
  private val isVisibleAndAttached: (TNode) -> Boolean,
  private val isStillInScope: (TNode) -> Boolean = { true },
  private val parentOf: (TNode) -> TNode?,
  private val childCountOf: (TNode) -> Int,
  private val childAt: (TNode, Int) -> TNode?,
  private val onWebViewDiscovered: (TNode) -> Unit = {},
  private val onNodeVisited: (TNode) -> Unit = {},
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
      onNodeVisited(current)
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
    onNodeVisited(node)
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
      onNodeVisited(child)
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
      val hadRecordedDisplayList = hasRecordedDisplayList
      hasRecordedDisplayList = false
      syncScopeRegistration(hadRecordedDisplayList)
    }

  var veilColor: Int = Color.TRANSPARENT
    set(value) {
      if (field == value) return
      field = value
      if (isAttachedToWindow && active) {
        T3GlassBackdropRegistry.content.veilColor = value
        localVersion += 1L
        structuralLocalVersion += 1L
        publishedSnapshotVersion += 1L
        T3GlassBackdropRegistry.content.bumpVersion()
        if (windowVisibility == View.VISIBLE && T3GlassBackdropRegistry.content.hasVisibleListeners()) {
          pendingFullDirty = true
          pendingBoundedBeforeDrawNotify = false
          pendingDirtySource = null
          hasPendingDirtyBounds = false
          pendingInsideNotify = true
          pendingContentRecord = true
          invalidate()
          T3GlassBackdropRegistry.scheduleNotifyContentPublished(this)
        }
      }
    }

  internal val singletonList: List<T3GlassBackdropScopeView> = Collections.singletonList(this)

  private val contentNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassContent") else null

  private val rootWindowLocation = IntArray(2)
  private val descendantRootWindowLocation = IntArray(2)
  private val dirtyBounds = Rect()
  private val pendingDirtyBounds = Rect()
  private var hasPendingDirtyBounds = false
  private val unrecordedDirtyBounds = Rect()
  private var hasUnrecordedDirtyBounds = false
  private var unrecordedFullDirty = false
  private val publishedMatrix = Matrix()
  private val publishedMatrixValues = FloatArray(9).also { setIdentityMatrix3x3(it) }
  private val workMatrix = Matrix()
  private val workMatrixValues = FloatArray(9)
  private val descendantWorkMatrix = Matrix()
  private val descendantWorkMatrixValues = FloatArray(9)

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

  @Volatile
  internal var publishedWindowBounds: GlassIntRect = GlassIntRect()
    private set

  @Volatile
  internal var localVersion: Long = 0L
    private set

  @Volatile
  internal var structuralLocalVersion: Long = 0L
    private set

  @Volatile
  internal var publishedSnapshotVersion: Long = 0L
    private set

  private var publishedState = ScopeTransitionState()
  private var publishedTransformKey = GlassTransformKey()
  private var lastDescendantMotionSignature: Long = 0L
  private var hasDescendantMotionSignature: Boolean = false

  private var observersRegistered = false
  private var globalLayoutRegistered = false
  private var wasEffectivelyVisible = false
  private var descendantInvalidatePending = false
  private var pendingContentRecord = false
  private var pendingInsideNotify = false
  private var pendingDirtySource: View? = null
  private var pendingFullDirty = false
  private var pendingBoundedBeforeDrawNotify = false
  private var lastContentRecordUptimeMs: Long = Long.MIN_VALUE
  private var deferredDescendantRecordPending = false
  private var deferredDescendantFullDirty = false
  private var deferredDescendantDirtySource: View? = null
  private val deferredDescendantDirtyBounds = Rect()
  private var hasDeferredDescendantDirtyBounds = false
  private val scopeInvalidator: () -> Unit = { postInvalidate() }

  private val flushDeferredDescendantRecordRunnable = Runnable {
    deferredDescendantRecordPending = false
    if (
      !isAttachedToWindow ||
      !active ||
      !isViewEffectivelyVisible(this) ||
      hostsWebView ||
      !T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)
    ) {
      if (
        shouldRetainDeferredDescendantDirtyAsUnrecorded(
          isAttachedToWindow = isAttachedToWindow,
          active = active,
          hostsWebView = hostsWebView,
          hasRecordedDisplayList = hasRecordedDisplayList,
        )
      ) {
        if (deferredDescendantFullDirty || !hasDeferredDescendantDirtyBounds) {
          unrecordedFullDirty = true
        } else if (!unrecordedFullDirty) {
          if (!hasUnrecordedDirtyBounds) {
            unrecordedDirtyBounds.set(deferredDescendantDirtyBounds)
            hasUnrecordedDirtyBounds = true
          } else {
            unrecordedDirtyBounds.union(deferredDescendantDirtyBounds)
          }
        }
      }
      clearDeferredDescendantRecord()
      return@Runnable
    }
    mergeDeferredDescendantDirtyIntoPending()
    clearDeferredDescendantRecord()
    pendingContentRecord = true
    if (!descendantInvalidatePending) {
      descendantInvalidatePending = true
      invalidate()
    }
  }

  private fun clearDeferredDescendantRecord() {
    deferredDescendantFullDirty = false
    deferredDescendantDirtySource = null
    hasDeferredDescendantDirtyBounds = false
  }

  private fun cancelDeferredDescendantRecord() {
    if (deferredDescendantRecordPending) {
      removeCallbacks(flushDeferredDescendantRecordRunnable)
      deferredDescendantRecordPending = false
    }
    clearDeferredDescendantRecord()
  }

  private fun mergeDeferredDescendantDirtyIntoPending() {
    if (deferredDescendantFullDirty || !hasDeferredDescendantDirtyBounds) {
      pendingFullDirty = true
      pendingBoundedBeforeDrawNotify = false
      pendingDirtySource = null
      hasPendingDirtyBounds = false
    } else if (!pendingFullDirty) {
      val source = deferredDescendantDirtySource
      if (source != null && (pendingDirtySource == null || pendingDirtySource === source)) {
        pendingDirtySource = source
      } else {
        pendingDirtySource = null
      }
      if (!hasPendingDirtyBounds) {
        pendingDirtyBounds.set(deferredDescendantDirtyBounds)
        hasPendingDirtyBounds = true
      } else {
        pendingDirtyBounds.union(deferredDescendantDirtyBounds)
      }
    }
  }

  // Glass lenses draw CONTENT inside offscreen blur layers; a WebView functor drawn there aborts
  // Chromium's Vulkan draw on RenderThread (SIGTRAP), so pages hosting a WebView are not published.
  @Volatile
  internal var hostsWebView = false
    private set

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

  private fun isScrollableDescendant(view: View): Boolean {
    if (view is TextView) return false
    if (view is ScrollView || view is HorizontalScrollView) return true
    if (view.scrollX != 0 || view.scrollY != 0) return true
    if (view !is ViewGroup) return false
    val viewClass = view.javaClass
    scrollContainerClassCache[viewClass]?.let { return it }
    val matched = isBackdropScrollContainer(
      isTextView = false,
      isPlatformScrollView = false,
      scrollX = 0,
      scrollY = 0,
      className = viewClass.name,
    )
    scrollContainerClassCache[viewClass] = matched
    return matched
  }

  // Android draws scrollbars directly into the ScrollView's RenderNode, so awaken/fade callbacks
  // dirty the shared content RenderNode ~750ms after every scroll and force HWUI to re-flush
  // every glass layer referencing this scope. Suppressing scrollbars on backdrop-scope scroll
  // containers avoids post-scroll GPU flush storms while keeping live content refraction intact.
  private fun observeScrollableNode(node: View) {
    if (!isScrollableDescendant(node)) return
    scrollTracker.observeNode(node)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      if (node.isVerticalScrollBarEnabled) {
        node.isVerticalScrollBarEnabled = false
      }
      if (node.isHorizontalScrollBarEnabled) {
        node.isHorizontalScrollBarEnabled = false
      }
    }
  }

  private fun firstGrandchildOf(view: View): View? {
    val firstChild = (view as? ViewGroup)?.takeIf { it.childCount > 0 }?.getChildAt(0) as? ViewGroup
      ?: return null
    return if (firstChild.childCount > 0) firstChild.getChildAt(0) else null
  }

  private val motionShouldDescend: (View) -> Boolean = { node ->
    node is ViewGroup && node !is T3GlassSurfaceView && !isScrollableDescendant(node)
  }

  private fun captureDescendantMotionSignature(): Long =
    computeScopeDescendantMotionSignature<View>(
      root = this,
      trackedScrollNodes = scrollTracker.trackedNodes(),
      childCountOf = VIEW_CHILD_COUNT_OF,
      childAt = VIEW_CHILD_AT,
      parentOf = VIEW_PARENT_OF,
      shouldDescendInto = motionShouldDescend,
      identityOf = VIEW_IDENTITY_OF,
      visibilityOf = VIEW_VISIBILITY_OF,
      leftOf = VIEW_LEFT_OF,
      topOf = VIEW_TOP_OF,
      widthOf = VIEW_WIDTH_OF,
      heightOf = VIEW_HEIGHT_OF,
      translationXOf = VIEW_TRANSLATION_X_OF,
      translationYOf = VIEW_TRANSLATION_Y_OF,
      scaleXOf = VIEW_SCALE_X_OF,
      scaleYOf = VIEW_SCALE_Y_OF,
      alphaOf = VIEW_ALPHA_OF,
    )

  private val scrollTracker: GlassScrollTracker<View> = GlassScrollTracker(
    isScrollable = { isScrollableDescendant(it) },
    isStillInScope = { it === this || isViewInsideScope(it) },
    scrollXOf = { it.scrollX },
    scrollYOf = { it.scrollY },
    firstChildTopOf = { (it as? ViewGroup)?.takeIf { g -> g.childCount > 0 }?.getChildAt(0)?.top ?: 0 },
    firstChildLeftOf = { (it as? ViewGroup)?.takeIf { g -> g.childCount > 0 }?.getChildAt(0)?.left ?: 0 },
    firstChildWidthOf = { (it as? ViewGroup)?.takeIf { g -> g.childCount > 0 }?.getChildAt(0)?.width ?: 0 },
    firstChildHeightOf = { (it as? ViewGroup)?.takeIf { g -> g.childCount > 0 }?.getChildAt(0)?.height ?: 0 },
    firstChildTranslationXOf = { (it as? ViewGroup)?.takeIf { g -> g.childCount > 0 }?.getChildAt(0)?.translationX ?: 0f },
    firstChildTranslationYOf = { (it as? ViewGroup)?.takeIf { g -> g.childCount > 0 }?.getChildAt(0)?.translationY ?: 0f },
    firstGrandchildTranslationXOf = { firstGrandchildOf(it)?.translationX ?: 0f },
    firstGrandchildTranslationYOf = { firstGrandchildOf(it)?.translationY ?: 0f },
    parentTranslationYOf = { (it.parent as? View)?.takeIf { p -> p !== this }?.translationY ?: 0f },
    parentAlphaOf = { (it.parent as? View)?.takeIf { p -> p !== this }?.alpha ?: 1f },
    widthOf = { it.width },
    heightOf = { it.height },
    paddingLeftOf = { it.paddingLeft },
    paddingTopOf = { it.paddingTop },
    paddingRightOf = { it.paddingRight },
    paddingBottomOf = { it.paddingBottom },
    childCountOf = { (it as? ViewGroup)?.childCount ?: 0 },
    translationXOf = { it.translationX },
    translationYOf = { it.translationY },
    alphaOf = { it.alpha },
  )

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
    onNodeVisited = { node -> observeScrollableNode(node) },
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
      if (!localRecording) {
        contentNode?.discardDisplayList()
      }
      hasRecordedDisplayList = false
      T3GlassBackdropRegistry.clearScopeOutgoingRenderDependencies(this)
    }
    localVersion += 1L
    structuralLocalVersion += 1L
    publishedSnapshotVersion += 1L
    pendingFullDirty = true
    pendingBoundedBeforeDrawNotify = false
    pendingDirtySource = null
    hasPendingDirtyBounds = false
    pendingInsideNotify = true
    pendingContentRecord = true
    invalidate()
    T3GlassBackdropRegistry.content.bumpVersion()
    if (T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) {
      T3GlassBackdropRegistry.scheduleNotifyContentPublished(this)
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
      !active ||
      !isViewEffectivelyVisible(this) ||
      localRecording ||
      hostsWebView
    ) {
      return@OnScrollChangedListener
    }
    val hasSnapshot = T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)
    val hasInside = T3GlassBackdropRegistry.hasVisibleInScopeListeners(this)
    if (!hasSnapshot && !hasInside) return@OnScrollChangedListener
    // Ignore window-wide scroll callbacks originating outside this scope (e.g. sibling composer EditText).
    val changedNodes = scrollTracker.consumeChangedScrollNodes()
    if (changedNodes.isEmpty()) {
      if (scrollTracker.trackedCount == 0) {
        webViewTracker.resetAndScan(this)
        if (scrollTracker.trackedCount == 0) return@OnScrollChangedListener
      } else {
        return@OnScrollChangedListener
      }
    }
    val singleChangedNode = if (changedNodes.size == 1) changedNodes[0] else null
    val mappedScrollBounds =
      singleChangedNode != null &&
        publishedWindowX != Int.MIN_VALUE &&
        publishedWindowY != Int.MIN_VALUE &&
        singleChangedNode !== this &&
        mapDescendantBoundsToWindow(singleChangedNode, dirtyBounds)
    val slot = T3GlassBackdropRegistry.content
    val snapshotCares =
      hasSnapshot &&
        slot.intersectsVisibleConsumerForScope(
          left = dirtyBounds.left,
          top = dirtyBounds.top,
          right = dirtyBounds.right,
          bottom = dirtyBounds.bottom,
          scopeWindowToken = windowToken,
          scope = this,
          dirtySource = singleChangedNode,
          snapshotOnly = true,
          hasDirtyBounds = mappedScrollBounds,
        )
    val insideCares =
      hasInside &&
        slot.intersectsVisibleConsumerForScope(
          left = dirtyBounds.left,
          top = dirtyBounds.top,
          right = dirtyBounds.right,
          bottom = dirtyBounds.bottom,
          scopeWindowToken = windowToken,
          scope = this,
          dirtySource = singleChangedNode,
          snapshotOnly = false,
          hasDirtyBounds = mappedScrollBounds,
        )
    if (!snapshotCares && !insideCares) return@OnScrollChangedListener
    if (insideCares) {
      localVersion += 1L
    }
    if (!mappedScrollBounds) {
      pendingFullDirty = true
      pendingBoundedBeforeDrawNotify = false
      pendingDirtySource = null
      hasPendingDirtyBounds = false
    } else if (!pendingFullDirty) {
      if (pendingDirtySource == null || pendingDirtySource === singleChangedNode) {
        pendingDirtySource = singleChangedNode
      } else {
        pendingDirtySource = null
      }
      if (!hasPendingDirtyBounds) {
        pendingDirtyBounds.set(dirtyBounds)
        hasPendingDirtyBounds = true
      } else {
        pendingDirtyBounds.union(dirtyBounds)
      }
    }
    if (insideCares) {
      pendingInsideNotify = true
    }
    if (snapshotCares) {
      pendingContentRecord = true
      invalidate()
    }
  }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (webViewTracker.hasTrackedWebViews()) {
      refreshHostsWebView()
    }
    val slot = T3GlassBackdropRegistry.content
    val effectivelyVisible = isViewEffectivelyVisible(this)
    if (
      !active ||
      !effectivelyVisible ||
      hostsWebView ||
      width <= 0 ||
      height <= 0
    ) {
      if (wasEffectivelyVisible) {
        wasEffectivelyVisible = false
        pendingInsideNotify = false
        pendingContentRecord = false
        pendingDirtySource = null
        pendingFullDirty = false
        pendingBoundedBeforeDrawNotify = false
        hasPendingDirtyBounds = false
        if (active && !hostsWebView && T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) {
          T3GlassBackdropRegistry.notifyContentChangingBeforeDraw(
            scope = this,
            dirtySource = null,
            dirtyBounds = null,
            notifySnapshots = true,
            notifyInScope = false,
          )
        }
      }
      return@OnPreDrawListener true
    }
    val becameEffectivelyVisible = !wasEffectivelyVisible
    wasEffectivelyVisible = true
    if (becameEffectivelyVisible && (unrecordedFullDirty || hasUnrecordedDirtyBounds)) {
      pendingFullDirty = true
      pendingBoundedBeforeDrawNotify = false
      pendingDirtySource = null
      hasPendingDirtyBounds = false
      pendingContentRecord = true
    }
    val hasSnapshot = T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)
    val hasInside = T3GlassBackdropRegistry.hasVisibleInScopeListeners(this)
    if (!hasSnapshot && !hasInside) {
      pendingInsideNotify = false
      pendingContentRecord = false
      pendingDirtySource = null
      pendingFullDirty = false
      pendingBoundedBeforeDrawNotify = false
      hasPendingDirtyBounds = false
      return@OnPreDrawListener true
    }
    val node = contentNode
    computeViewToWindowMatrix(this, workMatrix, workMatrixValues, rootWindowLocation)
    val nextBounds = computeTransformedWindowBounds(workMatrixValues, width.toFloat(), height.toFloat())
    val nextKey = GlassTransformKey.fromMatrixValues(workMatrixValues)
    val nextState = captureTransitionState(nextBounds.left, nextBounds.top)
    val windowW =
      (rootView?.width?.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels)
        .coerceAtLeast(width)
    val onScreen = !nextBounds.isEmpty && nextBounds.left < windowW && nextBounds.right > 0

    val prevState = publishedState
    val transformChanged =
      prevState.hasGeometryOrTransformChanged(nextState) || publishedTransformKey != nextKey
    val hasDisplayList =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && hasRecordedDisplayList && node.hasDisplayList()
    val nextDescendantMotionSignature = captureDescendantMotionSignature()
    val descendantMotionChanged =
      hasDescendantMotionSignature && nextDescendantMotionSignature != lastDescendantMotionSignature
    if (!hasDescendantMotionSignature) {
      lastDescendantMotionSignature = nextDescendantMotionSignature
      hasDescendantMotionSignature = true
    } else if (descendantMotionChanged) {
      lastDescendantMotionSignature = nextDescendantMotionSignature
      localVersion += 1L
      structuralLocalVersion += 1L
      pendingFullDirty = true
      pendingBoundedBeforeDrawNotify = false
      pendingDirtySource = null
      hasPendingDirtyBounds = false
      if (hasInside) {
        pendingInsideNotify = true
      }
      if (hasSnapshot) {
        pendingContentRecord = true
      }
    }
    // Observe Reanimated UI-thread translation/alpha springs on tracked scroll containers and their
    // inner content hosts (which do not fire OnScrollChanged or onDescendantInvalidated).
    if (!pendingContentRecord && scrollTracker.trackedCount > 0) {
      val animatedScrollNodes = scrollTracker.consumeChangedScrollNodes()
      if (animatedScrollNodes.isNotEmpty()) {
        val singleAnimatedNode = if (animatedScrollNodes.size == 1) animatedScrollNodes[0] else null
        val mappedAnimatedBounds =
          singleAnimatedNode != null &&
            publishedWindowX != Int.MIN_VALUE &&
            publishedWindowY != Int.MIN_VALUE &&
            singleAnimatedNode !== this &&
            mapDescendantBoundsToWindow(singleAnimatedNode, dirtyBounds)
        val snapshotCares =
          hasSnapshot &&
            slot.intersectsVisibleConsumerForScope(
              left = dirtyBounds.left,
              top = dirtyBounds.top,
              right = dirtyBounds.right,
              bottom = dirtyBounds.bottom,
              scopeWindowToken = windowToken,
              scope = this,
              dirtySource = singleAnimatedNode,
              snapshotOnly = true,
              hasDirtyBounds = mappedAnimatedBounds,
            )
        val insideCares =
          hasInside &&
            slot.intersectsVisibleConsumerForScope(
              left = dirtyBounds.left,
              top = dirtyBounds.top,
              right = dirtyBounds.right,
              bottom = dirtyBounds.bottom,
              scopeWindowToken = windowToken,
              scope = this,
              dirtySource = singleAnimatedNode,
              snapshotOnly = false,
              hasDirtyBounds = mappedAnimatedBounds,
            )
        if (snapshotCares || insideCares) {
          if (insideCares) {
            localVersion += 1L
            pendingInsideNotify = true
          }
          if (!mappedAnimatedBounds) {
            pendingFullDirty = true
            pendingBoundedBeforeDrawNotify = false
            pendingDirtySource = null
            hasPendingDirtyBounds = false
          } else if (!pendingFullDirty) {
            if (pendingDirtySource == null || pendingDirtySource === singleAnimatedNode) {
              pendingDirtySource = singleAnimatedNode
            } else {
              pendingDirtySource = null
            }
            if (!hasPendingDirtyBounds) {
              pendingDirtyBounds.set(dirtyBounds)
              hasPendingDirtyBounds = true
            } else {
              pendingDirtyBounds.union(dirtyBounds)
            }
          }
          if (snapshotCares) {
            pendingContentRecord = true
          }
        }
      }
    }
    val needsInitialRecord = hasSnapshot && onScreen && !hasDisplayList
    val needsReRecord =
      hasSnapshot &&
        onScreen &&
        (needsInitialRecord || pendingContentRecord || (transformChanged && prevState.requiresReRecord(nextState)))

    if (transformChanged) {
      updatePublishedTransform(nextState, nextKey, nextBounds, workMatrix, workMatrixValues)
      localVersion += 1L
      structuralLocalVersion += 1L
      if (hasDisplayList) {
        publishedSnapshotVersion += 1L
      }
      slot.bumpVersion()
    }
    if (
      transformChanged ||
      pendingContentRecord ||
      pendingInsideNotify ||
      needsInitialRecord ||
      (becameEffectivelyVisible && hasSnapshot && hasDisplayList)
    ) {
      val notifySnapshots = transformChanged || pendingContentRecord || needsInitialRecord || becameEffectivelyVisible
      if (notifySnapshots && deferredDescendantRecordPending) {
        mergeDeferredDescendantDirtyIntoPending()
        cancelDeferredDescendantRecord()
      }
      val dirtySource = if (pendingFullDirty) null else pendingDirtySource
      val notifyDirtyBounds =
        if (pendingFullDirty || transformChanged || needsInitialRecord || becameEffectivelyVisible || !hasPendingDirtyBounds) {
          null
        } else {
          GlassIntRect(
            left = pendingDirtyBounds.left,
            top = pendingDirtyBounds.top,
            right = pendingDirtyBounds.right,
            bottom = pendingDirtyBounds.bottom,
          )
        }
      val notifyInScope = transformChanged || pendingInsideNotify
      T3GlassBackdropRegistry.notifyContentChangingBeforeDraw(
        scope = this,
        dirtySource = dirtySource,
        dirtyBounds = notifyDirtyBounds,
        notifySnapshots = notifySnapshots,
        notifyInScope = notifyInScope,
      )
      val hasAsyncOnly = slot.hasVisibleAsyncOnlyListeners()
      if (hasAsyncOnly && (transformChanged || needsReRecord)) {
        T3GlassBackdropRegistry.scheduleNotifyContentPublished(this)
      }
      pendingBoundedBeforeDrawNotify = notifySnapshots && notifyDirtyBounds != null && !hasAsyncOnly
      pendingInsideNotify = false
      pendingDirtySource = null
      pendingFullDirty = false
      hasPendingDirtyBounds = false
      if (needsReRecord) {
        invalidate()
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

  private fun updatePublishedTransform(
    state: ScopeTransitionState,
    transformKey: GlassTransformKey,
    bounds: GlassIntRect,
    matrix: Matrix,
    matrixValues: FloatArray,
  ) {
    publishedState = state
    publishedTransformKey = transformKey
    publishedWindowBounds = bounds
    publishedWindowX = state.windowX
    publishedWindowY = state.windowY
    publishedWidth = state.width
    publishedHeight = state.height
    publishedMatrix.set(matrix)
    System.arraycopy(matrixValues, 0, publishedMatrixValues, 0, 9)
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
    val missingDisplayList =
      !hasRecordedDisplayList ||
        (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && contentNode?.hasDisplayList() != true)
    if (
      visibility == View.VISIBLE &&
      isAttachedToWindow &&
      active &&
      isShown &&
      !hostsWebView &&
      missingDisplayList &&
      T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)
    ) {
      pendingContentRecord = true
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
      (T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this) || T3GlassBackdropRegistry.hasVisibleInScopeListeners(this))
    ) {
      localVersion += 1L
      structuralLocalVersion += 1L
      pendingFullDirty = true
      pendingBoundedBeforeDrawNotify = false
      pendingDirtySource = null
      hasPendingDirtyBounds = false
      pendingInsideNotify = true
      pendingContentRecord = true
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
      (T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this) || T3GlassBackdropRegistry.hasVisibleInScopeListeners(this))
    ) {
      localVersion += 1L
      structuralLocalVersion += 1L
      pendingFullDirty = true
      pendingBoundedBeforeDrawNotify = false
      pendingDirtySource = null
      hasPendingDirtyBounds = false
      pendingInsideNotify = true
      pendingContentRecord = true
      invalidate()
    }
  }

  private fun mapDescendantBoundsToWindow(target: View, out: Rect): Boolean {
    if (!target.isAttachedToWindow) {
      return false
    }
    val resolvedTarget =
      resolveNonEmptyDirtyBoundsTarget(
        target = target,
        root = this,
        hasArea = { it.width > 0 && it.height > 0 },
        parentOf = { it.parent as? View },
      ) ?: return false
    var left = 0f
    var top = 0f
    var current: View = resolvedTarget
    while (current !== this) {
      if (
        current.rotation != 0f ||
        current.rotationX != 0f ||
        current.rotationY != 0f ||
        !isUnitGlassScale(current.scaleX, current.scaleY)
      ) {
        return mapTransformedDescendantBoundsToWindow(resolvedTarget, out)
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
      return mapTransformedDescendantBoundsToWindow(resolvedTarget, out)
    }
    val windowLeft = publishedWindowX + floor(left.toDouble()).toInt()
    val windowTop = publishedWindowY + floor(top.toDouble()).toInt()
    val windowRight = publishedWindowX + ceil((left + resolvedTarget.width).toDouble()).toInt()
    val windowBottom = publishedWindowY + ceil((top + resolvedTarget.height).toDouble()).toInt()
    out.set(windowLeft, windowTop, windowRight, windowBottom)
    return true
  }

  private fun mapTransformedDescendantBoundsToWindow(resolvedTarget: View, out: Rect): Boolean {
    computeViewToWindowMatrix(
      resolvedTarget,
      descendantWorkMatrix,
      descendantWorkMatrixValues,
      descendantRootWindowLocation,
    )
    val bounds = computeTransformedWindowBounds(
      descendantWorkMatrixValues,
      resolvedTarget.width.toFloat(),
      resolvedTarget.height.toFloat(),
    )
    if (bounds.isEmpty) return false
    out.set(bounds.left, bounds.top, bounds.right, bounds.bottom)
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
    // Check before webViewTracker observes new nodes so first-time scroll views are never skipped,
    // while fading-scrollbar invalidations on an unchanged scroll shell skip full-screen re-records.
    val unchangedScrollShell =
      hasRecordedDisplayList &&
        target !== this &&
        scrollTracker.isUnchangedScrollableShell(target)
    if (isAttachedToWindow && active) {
      webViewTracker.onDescendantInvalidated(this, target)
      if (webViewTracker.hasTrackedWebViews()) {
        refreshHostsWebView()
      }
    }
    if (!isViewEffectivelyVisible(this)) {
      if (hasRecordedDisplayList) {
        unrecordedFullDirty = true
      }
      return
    }
    if (
      !active ||
      localRecording ||
      hostsWebView ||
      unchangedScrollShell
    ) {
      return
    }
    val slot = T3GlassBackdropRegistry.content
    val hasSnapshot = T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)
    val hasInside = T3GlassBackdropRegistry.hasVisibleInScopeListeners(this)
    if (!hasSnapshot && !hasInside) return

    // Fast path: an earlier scroll or full-scope invalidation on this frame already covers the
    // entire viewport for snapshot consumers, so skip repeated per-child bounds/listener scans.
    val snapshotAlreadyCoversScope =
      pendingContentRecord &&
        (
          pendingFullDirty ||
            (
              hasPendingDirtyBounds &&
                !publishedWindowBounds.isEmpty &&
                pendingDirtyBounds.left <= publishedWindowBounds.left &&
                pendingDirtyBounds.top <= publishedWindowBounds.top &&
                pendingDirtyBounds.right >= publishedWindowBounds.right &&
                pendingDirtyBounds.bottom >= publishedWindowBounds.bottom
              )
          )
    if (snapshotAlreadyCoversScope && (!hasInside || pendingInsideNotify)) {
      return
    }

    val mapped =
      publishedWindowX != Int.MIN_VALUE &&
        publishedWindowY != Int.MIN_VALUE &&
        target !== this &&
        mapDescendantBoundsToWindow(target, dirtyBounds)
    val snapshotCares =
      hasSnapshot &&
        slot.intersectsVisibleConsumerForScope(
          left = dirtyBounds.left,
          top = dirtyBounds.top,
          right = dirtyBounds.right,
          bottom = dirtyBounds.bottom,
          scopeWindowToken = windowToken,
          scope = this,
          dirtySource = target,
          snapshotOnly = true,
          hasDirtyBounds = mapped,
        )
    val insideCares =
      hasInside &&
        slot.intersectsVisibleConsumerForScope(
          left = dirtyBounds.left,
          top = dirtyBounds.top,
          right = dirtyBounds.right,
          bottom = dirtyBounds.bottom,
          scopeWindowToken = windowToken,
          scope = this,
          dirtySource = target,
          snapshotOnly = false,
          hasDirtyBounds = mapped,
        )
    if (!snapshotCares && !insideCares) {
      if (hasRecordedDisplayList) {
        if (mapped) {
          if (!hasUnrecordedDirtyBounds) {
            unrecordedDirtyBounds.set(dirtyBounds)
            hasUnrecordedDirtyBounds = true
          } else {
            unrecordedDirtyBounds.union(dirtyBounds)
          }
        } else {
          unrecordedFullDirty = true
        }
      }
      return
    }

    if (insideCares) {
      localVersion += 1L
      pendingInsideNotify = true
    }
    val throttleDelayMs =
      if (
        snapshotCares &&
        hasRecordedDisplayList &&
        !pendingContentRecord &&
        !T3GlassBackdropRegistry.isTransitionPulseActive()
      ) {
        computeDescendantRecordThrottleDelayMs(
          nowUptimeMs = SystemClock.uptimeMillis(),
          lastRecordUptimeMs = lastContentRecordUptimeMs,
        )
      } else {
        0L
      }
    if (snapshotCares && throttleDelayMs > 0L) {
      if (!mapped) {
        deferredDescendantFullDirty = true
        deferredDescendantDirtySource = null
        hasDeferredDescendantDirtyBounds = false
      } else if (!deferredDescendantFullDirty) {
        if (deferredDescendantDirtySource == null || deferredDescendantDirtySource === target) {
          deferredDescendantDirtySource = target
        } else {
          deferredDescendantDirtySource = null
        }
        if (!hasDeferredDescendantDirtyBounds) {
          deferredDescendantDirtyBounds.set(dirtyBounds)
          hasDeferredDescendantDirtyBounds = true
        } else {
          deferredDescendantDirtyBounds.union(dirtyBounds)
        }
      }
      if (!deferredDescendantRecordPending) {
        deferredDescendantRecordPending = true
        postDelayed(flushDeferredDescendantRecordRunnable, throttleDelayMs)
      }
      if (insideCares) {
        if (!mapped) {
          pendingFullDirty = true
          pendingBoundedBeforeDrawNotify = false
          pendingDirtySource = null
          hasPendingDirtyBounds = false
        } else if (!pendingFullDirty) {
          if (pendingDirtySource == null || pendingDirtySource === target) {
            pendingDirtySource = target
          } else {
            pendingDirtySource = null
          }
          if (!hasPendingDirtyBounds) {
            pendingDirtyBounds.set(dirtyBounds)
            hasPendingDirtyBounds = true
          } else {
            pendingDirtyBounds.union(dirtyBounds)
          }
        }
      }
      return
    }
    if (!mapped) {
      pendingFullDirty = true
      pendingBoundedBeforeDrawNotify = false
      pendingDirtySource = null
      hasPendingDirtyBounds = false
    } else if (!pendingFullDirty) {
      if (pendingDirtySource == null || pendingDirtySource === target) {
        pendingDirtySource = target
      } else {
        pendingDirtySource = null
      }
      if (!hasPendingDirtyBounds) {
        pendingDirtyBounds.set(dirtyBounds)
        hasPendingDirtyBounds = true
      } else {
        pendingDirtyBounds.union(dirtyBounds)
      }
    }
    if (snapshotCares) {
      pendingContentRecord = true
      if (!descendantInvalidatePending) {
        descendantInvalidatePending = true
        invalidate()
      }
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
      computeViewToWindowMatrix(this, workMatrix, workMatrixValues, rootWindowLocation)
      val bounds = computeTransformedWindowBounds(workMatrixValues, width.toFloat(), height.toFloat())
      val key = GlassTransformKey.fromMatrixValues(workMatrixValues)
      updatePublishedTransform(captureTransitionState(bounds.left, bounds.top), key, bounds, workMatrix, workMatrixValues)
      localVersion += 1L
      structuralLocalVersion += 1L
      publishedSnapshotVersion += 1L
      slot.bumpVersion()
      if (T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) {
        T3GlassBackdropRegistry.scheduleNotifyContentPublished(this)
      }
    }
    if (windowVisibility == View.VISIBLE && T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) {
      pendingBoundedBeforeDrawNotify = false
      pendingContentRecord = true
      invalidate()
    }
  }

  internal fun requestRepublishIfStale() {
    if (!isAttachedToWindow || !active || !isShown || windowVisibility != View.VISIBLE || hostsWebView) return
    if (!T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) return
    val node = contentNode
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
      node != null &&
      (!hasRecordedDisplayList || !node.hasDisplayList() || unrecordedFullDirty || hasUnrecordedDirtyBounds)
    ) {
      pendingBoundedBeforeDrawNotify = false
      pendingContentRecord = true
      if (Looper.myLooper() == Looper.getMainLooper()) {
        invalidate()
      } else {
        postInvalidate()
      }
    }
  }

  internal fun requestRepublishIfUnrecordedOverlaps(
    left: Int,
    top: Int,
    right: Int,
    bottom: Int,
    consumerWindowToken: Any?,
  ) {
    if (!unrecordedFullDirty && !hasUnrecordedDirtyBounds) return
    if (!isAttachedToWindow || !active || !isShown || windowVisibility != View.VISIBLE || hostsWebView) return
    if (consumerWindowToken != null && windowToken != null && windowToken != consumerWindowToken) return
    val overlaps =
      unrecordedFullDirty ||
        (
          hasUnrecordedDirtyBounds &&
            left < unrecordedDirtyBounds.right &&
            right > unrecordedDirtyBounds.left &&
            top < unrecordedDirtyBounds.bottom &&
            bottom > unrecordedDirtyBounds.top
          )
    if (!overlaps) return
    pendingFullDirty = true
    pendingBoundedBeforeDrawNotify = false
    pendingDirtySource = null
    hasPendingDirtyBounds = false
    pendingContentRecord = true
    invalidate()
  }

  internal fun refreshTransitionFrame(): Boolean {
    if (
      !active ||
      !isViewEffectivelyVisible(this) ||
      hostsWebView ||
      width <= 0 ||
      height <= 0 ||
      !T3GlassBackdropRegistry.content.hasVisibleListeners()
    ) {
      return false
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val node = contentNode ?: return false
    computeViewToWindowMatrix(this, workMatrix, workMatrixValues, rootWindowLocation)
    val nextBounds = computeTransformedWindowBounds(workMatrixValues, width.toFloat(), height.toFloat())
    val nextKey = GlassTransformKey.fromMatrixValues(workMatrixValues)
    val nextState = captureTransitionState(nextBounds.left, nextBounds.top)
    val hasDisplayList = hasRecordedDisplayList && node.hasDisplayList()
    val prevState = publishedState
    val selfChanged =
      prevState.hasGeometryOrTransformChanged(nextState) || publishedTransformKey != nextKey
    val nextDescendantMotionSignature = captureDescendantMotionSignature()
    val descendantMotionChanged =
      hasDescendantMotionSignature && nextDescendantMotionSignature != lastDescendantMotionSignature
    if (!hasDescendantMotionSignature) {
      lastDescendantMotionSignature = nextDescendantMotionSignature
      hasDescendantMotionSignature = true
    }
    if (!selfChanged && !descendantMotionChanged && hasDisplayList) {
      return false
    }
    if (descendantMotionChanged) {
      lastDescendantMotionSignature = nextDescendantMotionSignature
    }
    val needsReRecord = !hasDisplayList || descendantMotionChanged || prevState.requiresReRecord(nextState)
    if (selfChanged) {
      updatePublishedTransform(nextState, nextKey, nextBounds, workMatrix, workMatrixValues)
    }
    localVersion += 1L
    structuralLocalVersion += 1L
    if (hasDisplayList && !needsReRecord) {
      publishedSnapshotVersion += 1L
    }
    T3GlassBackdropRegistry.notifyContentChangingBeforeDraw(this, null)
    if (needsReRecord && T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) {
      if (descendantMotionChanged) {
        pendingFullDirty = true
        pendingDirtySource = null
        hasPendingDirtyBounds = false
      }
      pendingBoundedBeforeDrawNotify = false
      pendingContentRecord = true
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
      !active ||
      !isViewEffectivelyVisible(this) ||
      localRecording ||
      hostsWebView
    ) {
      return false
    }
    if (!T3GlassBackdropRegistry.isSameWindow(windowToken, consumerWindowToken)) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    val node = contentNode ?: return false
    if (!hasRecordedDisplayList || !node.hasDisplayList()) return false
    val bounds = publishedWindowBounds
    if (!bounds.isEmpty) {
      return bounds.overlaps(consumerWindowX, consumerWindowY, consumerWidth, consumerHeight)
    }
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

  internal fun coversConsumerBounds(
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
  ): Boolean {
    if (
      consumerBounds.isEmpty ||
      alpha < 0.996f ||
      !canDrawIntoBackdrop(
        consumerWindowX = consumerBounds.left,
        consumerWindowY = consumerBounds.top,
        consumerWidth = consumerBounds.width,
        consumerHeight = consumerBounds.height,
        consumerWindowToken = consumerWindowToken,
      )
    ) {
      return false
    }
    return publishedWindowBounds.contains(consumerBounds)
  }

  internal fun drawSnapshotIntoWindowCanvas(
    canvas: Canvas,
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
  ): Boolean {
    if (
      !canDrawIntoBackdrop(
        consumerWindowX = consumerBounds.left,
        consumerWindowY = consumerBounds.top,
        consumerWidth = consumerBounds.width,
        consumerHeight = consumerBounds.height,
        consumerWindowToken = consumerWindowToken,
      )
    ) {
      return false
    }
    val node = contentNode ?: return false
    return runCatching {
      canvas.save()
      canvas.concat(publishedMatrix)
      canvas.drawRenderNode(node)
      canvas.restore()
      true
    }.onFailure {
      Log.e(LOG_TAG, "Failed to draw content scope RenderNode into window canvas", it)
    }.getOrDefault(false)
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
      canvas.save()
      canvas.translate(-consumerWindowX.toFloat(), -consumerWindowY.toFloat())
      canvas.concat(publishedMatrix)
      canvas.drawRenderNode(node)
      canvas.restore()
      true
    }.onFailure {
      Log.e(LOG_TAG, "Failed to draw content scope RenderNode", it)
    }.getOrDefault(false)
  }

  private fun syncScopeRegistration(hadRecordedDisplayList: Boolean = hasRecordedDisplayList) {
    val shouldObserve = isAttachedToWindow && active
    if (shouldObserve) {
      webViewTracker.resetAndScan(this)
      observeScrollableNode(this)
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
      cancelDeferredDescendantRecord()
      lastContentRecordUptimeMs = Long.MIN_VALUE
      webViewTracker.clear()
      scrollTracker.clear()
      hostsWebView = false
      wasEffectivelyVisible = false
      descendantInvalidatePending = false
      hasDescendantMotionSignature = false
      lastDescendantMotionSignature = 0L
      var discardedDisplayList = false
      if (!localRecording && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val node = contentNode
        if (node != null && node.hasDisplayList()) {
          node.discardDisplayList()
          discardedDisplayList = true
        }
      }
      // Discarding contentNode while attached leaves the cached View RenderNode drawing an
      // empty child node; invalidate so the same frame falls back to super.dispatchDraw.
      if (
        shouldInvalidateScopeAfterDeactivate(
          isAttachedToWindow = isAttachedToWindow,
          hadRecordedDisplayList = hadRecordedDisplayList,
          discardedDisplayList = discardedDisplayList,
        )
      ) {
        invalidate()
      }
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
    cancelDeferredDescendantRecord()
    lastContentRecordUptimeMs = Long.MIN_VALUE
    webViewTracker.clear()
    scrollTracker.clear()
    hostsWebView = false
    wasEffectivelyVisible = false
    descendantInvalidatePending = false
    pendingContentRecord = false
    pendingInsideNotify = false
    pendingDirtySource = null
    pendingFullDirty = false
    pendingBoundedBeforeDrawNotify = false
    hasPendingDirtyBounds = false
    hasUnrecordedDirtyBounds = false
    unrecordedFullDirty = false
    hasRecordedDisplayList = false
    publishedState = ScopeTransitionState()
    publishedTransformKey = GlassTransformKey()
    hasDescendantMotionSignature = false
    lastDescendantMotionSignature = 0L
    publishedWindowBounds = GlassIntRect()
    publishedMatrix.reset()
    setIdentityMatrix3x3(publishedMatrixValues)
    publishedWindowX = Int.MIN_VALUE
    publishedWindowY = Int.MIN_VALUE
    publishedWidth = 0
    publishedHeight = 0
    if (!localRecording && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      contentNode?.discardDisplayList()
    }
    super.onDetachedFromWindow()
    T3GlassBackdropRegistry.unregisterContentScope(this, scopeInvalidator, contentNode, detached = true)
  }

  override fun dispatchDraw(canvas: Canvas) {
    val node = contentNode
    if (T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop) {
      // Vulkan hwui SIGTRAP guard: never draw a WebView scope into an offscreen blur layer.
      if (hostsWebView) return
      if (
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
        node != null &&
        !localRecording &&
        hasRecordedDisplayList &&
        node.hasDisplayList()
      ) {
        if (T3GlassBackdropRegistry.tryRecordPriorSiblingScopeDraw(this)) {
          canvas.drawRenderNode(node)
        }
        return
      }
      super.dispatchDraw(canvas)
      return
    }
    val wasPendingContentRecord = pendingContentRecord
    descendantInvalidatePending = false
    pendingContentRecord = false
    val boundedNotifiedBeforeDraw = pendingBoundedBeforeDrawNotify && !pendingFullDirty
    pendingBoundedBeforeDrawNotify = false
    val slot = T3GlassBackdropRegistry.content
    if (webViewTracker.hasTrackedWebViews()) {
      val nextHosts = webViewTracker.hasVisibleWebView()
      if (nextHosts != hostsWebView) {
        hostsWebView = nextHosts
        localVersion += 1L
        structuralLocalVersion += 1L
        publishedSnapshotVersion += 1L
        slot.bumpVersion()
        if (T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) {
          T3GlassBackdropRegistry.scheduleNotifyContentPublished(this)
        }
      }
    }
    if (hostsWebView && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && node.hasDisplayList()) {
      // Lenses keep referencing this node until they re-record; empty it so none draws the WebView.
      node.discardDisplayList()
      hasRecordedDisplayList = false
      T3GlassBackdropRegistry.clearScopeOutgoingRenderDependencies(this)
    }
    // Skip GPU content recording when no external or sibling glass consumer subscribes to snapshots.
    val needsSnapshot = T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)
    if (!active ||
      hostsWebView ||
      localRecording ||
      !isViewEffectivelyVisible(this) ||
      !needsSnapshot ||
      Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
      node == null ||
      !canvas.isHardwareAccelerated ||
      width <= 0 ||
      height <= 0
    ) {
      if (windowVisibility != View.VISIBLE || !needsSnapshot) {
        hasRecordedDisplayList = false
      }
      if (!active || hostsWebView || windowVisibility != View.VISIBLE) {
        if (!localRecording && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          node?.discardDisplayList()
        }
        T3GlassBackdropRegistry.clearScopeOutgoingRenderDependencies(this)
      }
      super.dispatchDraw(canvas)
      return
    }
    computeViewToWindowMatrix(this, workMatrix, workMatrixValues, rootWindowLocation)
    val bounds = computeTransformedWindowBounds(workMatrixValues, width.toFloat(), height.toFloat())
    val key = GlassTransformKey.fromMatrixValues(workMatrixValues)
    val transformUnchanged = publishedTransformKey == key && publishedWindowBounds == bounds
    val hasValidDisplayList = hasRecordedDisplayList && node.hasDisplayList()
    if (
      !shouldRecordContentScopeSnapshot(
        hasValidDisplayList = hasValidDisplayList,
        pendingContentRecord = wasPendingContentRecord,
        transformUnchanged = transformUnchanged,
      )
    ) {
      if (!hasUnrecordedDirtyBounds) {
        unrecordedFullDirty = true
      }
      super.dispatchDraw(canvas)
      return
    }
    slot.activeInvalidator = scopeInvalidator
    if (Color.alpha(veilColor) > 0) {
      slot.veilColor = veilColor
    }
    localRecording = true
    T3GlassBackdropRegistry.beginScopeRenderRecording(this)
    var recorded = false
    val wasRecordedBefore = hasRecordedDisplayList
    try {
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
        lastContentRecordUptimeMs = SystemClock.uptimeMillis()
        cancelDeferredDescendantRecord()
        pendingFullDirty = false
        pendingDirtySource = null
        hasPendingDirtyBounds = false
        hasUnrecordedDirtyBounds = false
        unrecordedFullDirty = false
        if (!T3GlassBackdropRegistry.hasVisibleInScopeListeners(this)) {
          pendingInsideNotify = false
        }
        scrollTracker.syncSnapshots()
        lastDescendantMotionSignature = captureDescendantMotionSignature()
        hasDescendantMotionSignature = true
        updatePublishedTransform(
          captureTransitionState(bounds.left, bounds.top),
          key,
          bounds,
          workMatrix,
          workMatrixValues,
        )
        canvas.drawRenderNode(node)
        if (
          shouldBroadcastSnapshotPublish(
            wasRecordedBefore = wasRecordedBefore,
            boundedDirtyNotifiedBeforeDraw = boundedNotifiedBeforeDraw && transformUnchanged,
            hasAsyncOnlyListeners = slot.hasVisibleAsyncOnlyListeners(),
          )
        ) {
          publishedSnapshotVersion += 1L
          slot.bumpVersion()
          if (T3GlassBackdropRegistry.hasVisibleSnapshotListeners(this)) {
            T3GlassBackdropRegistry.scheduleNotifyContentPublished(this)
          }
        }
      }
    } catch (error: Exception) {
      Log.e(LOG_TAG, "Failed to record content scope RenderNode", error)
      recorded = false
    } finally {
      T3GlassBackdropRegistry.endScopeRenderRecording(this, recorded)
      localRecording = false
    }
    if (!recorded) {
      super.dispatchDraw(canvas)
    }
  }

  private companion object {
    const val LOG_TAG = "T3GlassBackdropScope"
    val scrollContainerClassCache = HashMap<Class<*>, Boolean>(16)
    val VIEW_CHILD_COUNT_OF: (View) -> Int = { if (it is ViewGroup) it.childCount else 0 }
    val VIEW_CHILD_AT: (View, Int) -> View? = { node, index -> (node as? ViewGroup)?.getChildAt(index) }
    val VIEW_PARENT_OF: (View) -> View? = { it.parent as? View }
    val VIEW_IDENTITY_OF: (View) -> Int = { System.identityHashCode(it) }
    val VIEW_VISIBILITY_OF: (View) -> Int = { it.visibility }
    val VIEW_LEFT_OF: (View) -> Int = { it.left }
    val VIEW_TOP_OF: (View) -> Int = { it.top }
    val VIEW_WIDTH_OF: (View) -> Int = { it.width }
    val VIEW_HEIGHT_OF: (View) -> Int = { it.height }
    val VIEW_TRANSLATION_X_OF: (View) -> Float = { it.translationX }
    val VIEW_TRANSLATION_Y_OF: (View) -> Float = { it.translationY }
    val VIEW_SCALE_X_OF: (View) -> Float = { it.scaleX }
    val VIEW_SCALE_Y_OF: (View) -> Float = { it.scaleY }
    val VIEW_ALPHA_OF: (View) -> Float = { it.alpha }
  }
}
