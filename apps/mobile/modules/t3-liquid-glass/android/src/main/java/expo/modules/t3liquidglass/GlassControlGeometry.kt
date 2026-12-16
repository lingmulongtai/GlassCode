package expo.modules.t3liquidglass

import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.round
import kotlin.math.roundToInt

/** Logical tab position, with the lens centred under the finger and clamped to end tabs. */
fun glassTabPosition(x: Float, width: Float, count: Int, rtl: Boolean): Float {
  if (count <= 1 || width <= 0f) return 0f
  val last = (count - 1).toFloat()
  val visual = (x / width * count - 0.5f).coerceIn(0f, last)
  return if (rtl) last - visual else visual
}

/** Preserve where the finger grabbed a tab instead of snapping the lens to its center. */
fun glassTabDragPosition(
  anchor: Float,
  delta: Float,
  slotWidth: Float,
  count: Int,
  rtl: Boolean,
): Float {
  if (count <= 1 || slotWidth <= 0f) return 0f
  return (anchor + delta / slotWidth * if (rtl) -1f else 1f).coerceIn(0f, (count - 1).toFloat())
}

/** Map a continuous finger coordinate + preserved grab offset onto valid tab coordinates 1:1. */
fun glassTabClampedDragPosition(fingerPosition: Float, grabOffset: Float, count: Int): Float {
  if (count <= 1) return 0f
  return (fingerPosition + grabOffset).coerceIn(0f, (count - 1).toFloat())
}

/** Whether a touchdown landed on or near the current lens so its offset should be preserved. */
fun shouldGrabActiveGlassTab(fingerPosition: Float, activePosition: Float): Boolean =
  kotlin.math.abs(fingerPosition - activePosition) <= 0.6f

/**
 * Resolve the floating pill's logical tab coordinate without snapping back to stale settled state:
 * active finger drag tracks 1:1, release spring owns settle, and external pager drives idle sync.
 */
fun resolveGlassTabLogicalPosition(
  dragPosition: Float?,
  releasedTab: Int?,
  externalPager: Float?,
  animatedPosition: Float,
  tabCount: Int,
): Float {
  if (tabCount <= 1) return 0f
  val maxIndex = (tabCount - 1).toFloat()
  val raw = when {
    dragPosition != null -> dragPosition
    releasedTab != null -> animatedPosition
    else -> externalPager ?: animatedPosition
  }
  return raw.coerceIn(0f, maxIndex)
}

/** Highlight whichever tab sits under the active glass lens midpoint during swipe or bar drag. */
fun resolveGlassTabHighlightIndex(logicalPosition: Float, tabCount: Int): Int {
  if (tabCount <= 1) return 0
  return logicalPosition.roundToInt().coerceIn(0, tabCount - 1)
}

/** Clear a tapped/released tab override only once React commits selectedIndex and both springs align. */
fun canReleaseGlassTabLanding(
  releasedTab: Int?,
  selectedIndex: Int,
  settledPosition: Float,
  externalPager: Float?,
): Boolean {
  val landing = releasedTab?.toFloat() ?: return false
  if (selectedIndex != releasedTab) return false
  if (kotlin.math.abs(settledPosition - landing) >= 0.01f) return false
  return externalPager == null || kotlin.math.abs(externalPager - landing) < 0.02f
}

/** Pending user-initiated segment target held until React commits or supersedes it. */
data class GlassSegmentPendingRelease(
  val targetIndex: Int,
  val baseSelectedIndex: Int,
)

data class GlassSegmentSelectionUpdate(
  val pending: GlassSegmentPendingRelease?,
  val shouldDispatchSelect: Boolean,
)

/**
 * Reconcile a pending segment release against React's latest `selectedIndex`.
 * Holds `targetIndex` while React still reports `baseSelectedIndex`, and clears it
 * once React commits `targetIndex` or supersedes it with any other index.
 */
fun reconcileGlassSegmentPendingRelease(
  pending: GlassSegmentPendingRelease?,
  selectedIndex: Int,
  segmentCount: Int,
): GlassSegmentPendingRelease? {
  if (pending == null || segmentCount <= 0) return null
  if (pending.targetIndex !in 0 until segmentCount) return null
  val clampedSelected = selectedIndex.coerceIn(0, segmentCount - 1)
  if (clampedSelected == pending.targetIndex) return null
  if (clampedSelected != pending.baseSelectedIndex) return null
  return pending
}

/**
 * Resolve a segment tap, drag release, or accessibility click against React's latest committed
 * index and any pending release so rapid A->B->A changes are never swallowed while JS is busy.
 */
fun resolveGlassSegmentSelection(
  currentPending: GlassSegmentPendingRelease?,
  selectedIndex: Int,
  targetIndex: Int,
  segmentCount: Int,
): GlassSegmentSelectionUpdate {
  if (segmentCount <= 0) {
    return GlassSegmentSelectionUpdate(pending = null, shouldDispatchSelect = false)
  }
  val clampedSelected = selectedIndex.coerceIn(0, segmentCount - 1)
  val clampedTarget = targetIndex.coerceIn(0, segmentCount - 1)
  val activePending = reconcileGlassSegmentPendingRelease(
    pending = currentPending,
    selectedIndex = clampedSelected,
    segmentCount = segmentCount,
  )
  val effectiveSelected = activePending?.targetIndex ?: clampedSelected
  val shouldDispatch = clampedTarget != effectiveSelected
  val nextPending = if (clampedTarget == clampedSelected) {
    null
  } else {
    GlassSegmentPendingRelease(
      targetIndex = clampedTarget,
      baseSelectedIndex = clampedSelected,
    )
  }
  return GlassSegmentSelectionUpdate(
    pending = nextPending,
    shouldDispatchSelect = shouldDispatch,
  )
}

/** Relative movement avoids jumping when a switch is grabbed away from its thumb center. */
fun glassSwitchPosition(from: Float, delta: Float, travel: Float, rtl: Boolean): Float {
  if (travel <= 0f) return from.coerceIn(0f, 1f)
  return (from + delta / travel * if (rtl) -1f else 1f).coerceIn(0f, 1f)
}

/** Resolve the reported value without snapping the thumb while a finger is moving. */
fun glassSliderValue(raw: Float, range: ClosedFloatingPointRange<Float>, steps: Int): Float {
  val span = range.endInclusive - range.start
  if (span <= 0f) return range.start
  val bounded = raw.coerceIn(range.start, range.endInclusive)
  if (steps <= 0) return bounded
  val intervals = steps + 1
  val index = round((bounded - range.start) / span * intervals)
  return range.start + span * index / intervals
}

/** Axis-aligned squash & stretch factors applied to real lens geometry (never graphicsLayer scale). */
data class GlassSquashStretch(
  val scaleX: Float = 1f,
  val scaleY: Float = 1f,
) {
  fun transposed(): GlassSquashStretch = GlassSquashStretch(scaleX = scaleY, scaleY = scaleX)
}

/** Smoothly stretches a liquid lens along its travel axis and gently squashes perpendicular to it. */
fun computeGlassStretchFromVelocity(
  velocityDpPerSec: Float,
  maxStretch: Float = 0.22f,
  velocityReferenceDpPerSec: Float = 1100f,
  perpendicularSquashRatio: Float = 0.45f,
  reduceMotion: Boolean = false,
): GlassSquashStretch {
  if (
    reduceMotion ||
    !velocityDpPerSec.isFinite() ||
    !maxStretch.isFinite() ||
    !velocityReferenceDpPerSec.isFinite() ||
    maxStretch <= 0f ||
    velocityReferenceDpPerSec <= 0f
  ) {
    return GlassSquashStretch()
  }
  val speed = abs(velocityDpPerSec)
  if (speed <= 0.5f) return GlassSquashStretch()
  val normalized = (speed / (speed + velocityReferenceDpPerSec)).coerceIn(0f, 1f)
  val stretch = maxStretch.coerceIn(0f, 0.45f) * normalized
  val squashRatio = perpendicularSquashRatio.coerceIn(0f, 1f)
  val scaleX = 1f + stretch
  val scaleY = (1f / (1f + stretch * squashRatio)).coerceIn(0.72f, 1f)
  return GlassSquashStretch(scaleX = scaleX, scaleY = scaleY)
}

/** Maps travel speed (tap glide or pager swipe) to continuous lens illumination in [0, maxActivity]. */
fun computeTravelLensActivity(
  velocityDpPerSec: Float,
  activationVelocityDpPerSec: Float = 850f,
  maxActivity: Float = 0.78f,
  reduceMotion: Boolean = false,
): Float {
  if (
    reduceMotion ||
    !velocityDpPerSec.isFinite() ||
    activationVelocityDpPerSec <= 0f ||
    maxActivity <= 0f
  ) {
    return 0f
  }
  val speed = abs(velocityDpPerSec)
  if (speed <= 4f) return 0f
  val ramp = ((speed - 4f) / 44f).coerceIn(0f, 1f)
  val smoothRamp = ramp * ramp * (3f - 2f * ramp)
  val normalized = (speed / (speed + activationVelocityDpPerSec)).coerceIn(0f, 1f)
  return (normalized * smoothRamp * maxActivity.coerceIn(0f, 1f)).coerceIn(0f, 1f)
}

/** Exact physical placement rectangle for a liquid glass lens in its parent coordinate space. */
data class GlassLensFrame(
  val left: Float,
  val top: Float,
  val width: Float,
  val height: Float,
) {
  val centerX: Float
    get() = left + width * 0.5f
  val centerY: Float
    get() = top + height * 0.5f
}

/** Combine center anchor, press lift growth, and velocity squash/stretch into real layout bounds. */
fun computeLiquidLensFrame(
  centerX: Float,
  centerY: Float,
  baseWidth: Float,
  baseHeight: Float,
  lift: Float,
  liftWidthAdd: Float = 0f,
  liftHeightAdd: Float = 0f,
  stretch: GlassSquashStretch = GlassSquashStretch(),
  minWidth: Float = 1f,
  minHeight: Float = 1f,
): GlassLensFrame {
  val safeLift = if (lift.isFinite()) lift.coerceAtLeast(0f) else 0f
  val safeScaleX = if (stretch.scaleX.isFinite() && stretch.scaleX > 0f) stretch.scaleX else 1f
  val safeScaleY = if (stretch.scaleY.isFinite() && stretch.scaleY > 0f) stretch.scaleY else 1f
  val width = ((baseWidth + liftWidthAdd * safeLift) * safeScaleX).coerceAtLeast(minWidth)
  val height = ((baseHeight + liftHeightAdd * safeLift) * safeScaleY).coerceAtLeast(minHeight)
  return GlassLensFrame(
    left = centerX - width * 0.5f,
    top = centerY - height * 0.5f,
    width = width,
    height = height,
  )
}

/** Measured physical span of one segment or tab slot along the primary axis. */
data class GlassPillSpan(
  val left: Float,
  val width: Float,
) {
  val center: Float
    get() = left + width * 0.5f
  val right: Float
    get() = left + width
}

/** Fallback equal-width spans used before per-slot layout coordinates are measured. */
fun uniformGlassPillSpans(trackLeft: Float, trackWidth: Float, count: Int): List<GlassPillSpan> {
  if (count <= 0) return emptyList()
  val safeWidth = (trackWidth / count).coerceAtLeast(0f)
  return List(count) { index ->
    GlassPillSpan(left = trackLeft + safeWidth * index, width = safeWidth)
  }
}

/**
 * Continuously morphs pill left edge and width across arbitrary slot spans, with soft edge
 * rubber-banding when a spring slightly overshoots past the first or last slot.
 */
fun interpolateGlassPillSpan(
  position: Float,
  slotSpans: List<GlassPillSpan>,
  edgeOvershootFactor: Float = 0.35f,
): GlassPillSpan {
  if (slotSpans.isEmpty()) return GlassPillSpan(0f, 0f)
  if (slotSpans.size == 1 || !position.isFinite()) return slotSpans.first()
  val lastIndex = slotSpans.lastIndex
  val maxPos = lastIndex.toFloat()
  if (position < 0f) {
    val first = slotSpans.first()
    val shift = (position * edgeOvershootFactor).coerceIn(-0.18f, 0f) * first.width
    return GlassPillSpan(left = first.left + shift, width = first.width)
  }
  if (position > maxPos) {
    val last = slotSpans.last()
    val shift = ((position - maxPos) * edgeOvershootFactor).coerceIn(0f, 0.18f) * last.width
    return GlassPillSpan(left = last.left + shift, width = last.width)
  }
  val low = floor(position).toInt().coerceIn(0, lastIndex)
  val high = ceil(position).toInt().coerceIn(0, lastIndex)
  val t = (position - low).coerceIn(0f, 1f)
  val from = slotSpans[low]
  val to = slotSpans[high]
  return GlassPillSpan(
    left = from.left + (to.left - from.left) * t,
    width = from.width + (to.width - from.width) * t,
  )
}

/** Honors both drag position and release fling velocity when deciding switch ON/OFF target. */
fun resolveGlassSwitchTarget(
  position: Float,
  velocityNormalizedPerSec: Float,
  currentChecked: Boolean,
): Boolean {
  val safePos = if (position.isFinite()) position.coerceIn(0f, 1f) else if (currentChecked) 1f else 0f
  val safeVel = if (velocityNormalizedPerSec.isFinite()) velocityNormalizedPerSec else 0f
  if (abs(safeVel) >= 2.2f) {
    return safeVel > 0f
  }
  return safePos > 0.5f
}

/** Projects a bounded flick lead on release so brisk drags land cleanly on the intended slot. */
fun resolveGlassSegmentReleaseTarget(
  position: Float,
  velocitySlotsPerSec: Float,
  count: Int,
): Int {
  if (count <= 1) return 0
  val safePos = if (position.isFinite()) position else 0f
  val safeVel = if (velocitySlotsPerSec.isFinite()) velocitySlotsPerSec else 0f
  val lead = (safeVel * 0.045f).coerceIn(-0.42f, 0.42f)
  return (safePos + lead).roundToInt().coerceIn(0, count - 1)
}

/** Vertical slide offset for floating navigation bar show/hide (0 = resting, >0 = slid off-bottom). */
fun computeNavBarSlideOffsetPx(
  visibleProgress: Float,
  barHeightPx: Float,
  safeAreaBottomPx: Float,
  extraMarginPx: Float,
): Float {
  val travel = (barHeightPx + safeAreaBottomPx + extraMarginPx).coerceAtLeast(0f)
  val progress = if (visibleProgress.isFinite()) visibleProgress.coerceIn(-0.1f, 1.08f) else 1f
  return (1f - progress) * travel
}

/**
 * Allocation-free exponentially smoothed drag velocity tracker that relaxes cleanly toward zero
 * when the finger pauses so holding still lets stretch settle back without losing responsiveness.
 */
class GlassDragVelocityEstimator(
  private val maxSampleDeltaMs: Long = 120L,
  private val decayStartMs: Long = 32L,
  private val staleTimeoutMs: Long = 96L,
) {
  private var hasSample = false
  private var lastValue = 0f
  private var lastTimeMs = 0L
  private var smoothedVelocity = 0f

  fun reset(initialValue: Float = 0f, timeMs: Long = 0L) {
    hasSample = timeMs > 0L || initialValue != 0f
    lastValue = initialValue
    lastTimeMs = timeMs
    smoothedVelocity = 0f
  }

  fun clear() {
    hasSample = false
    lastValue = 0f
    lastTimeMs = 0L
    smoothedVelocity = 0f
  }

  fun addSample(value: Float, timeMs: Long): Float {
    if (!value.isFinite()) return smoothedVelocity
    if (!hasSample) {
      hasSample = true
      lastValue = value
      lastTimeMs = timeMs
      smoothedVelocity = 0f
      return 0f
    }
    val dt = timeMs - lastTimeMs
    if (dt <= 0L) {
      lastValue = value
      return smoothedVelocity
    }
    if (dt > maxSampleDeltaMs) {
      smoothedVelocity = 0f
    } else {
      val instant = (value - lastValue) * 1000f / dt.toFloat()
      val alpha = (dt.toFloat() / (dt.toFloat() + 28f)).coerceIn(0.15f, 0.75f)
      smoothedVelocity = smoothedVelocity * (1f - alpha) + instant * alpha
    }
    lastValue = value
    lastTimeMs = timeMs
    return smoothedVelocity
  }

  fun currentVelocity(nowMs: Long): Float {
    if (!hasSample) return 0f
    val elapsed = nowMs - lastTimeMs
    if (elapsed <= decayStartMs) return smoothedVelocity
    if (elapsed >= staleTimeoutMs) return 0f
    val span = (staleTimeoutMs - decayStartMs).coerceAtLeast(1L).toFloat()
    val factor = 1f - ((elapsed - decayStartMs).toFloat() / span).coerceIn(0f, 1f)
    return smoothedVelocity * factor
  }
}
