package expo.modules.t3liquidglass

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
