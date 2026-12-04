package expo.modules.t3liquidglass

import android.content.Context
import android.os.SystemClock
import android.view.ViewGroup
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** Native Glisse Liquid Glass switch with elongated refracting pressed lens and horizontal drag. */
class T3GlassSwitchView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  var checked by mutableStateOf(false)
  var controlEnabled by mutableStateOf(true)
  var dark by mutableStateOf(true)
  private val onValueChange by EventDispatcher()

  init {
    addGlassComposeContent(isDarkProvider = { dark }) {
      GlassSwitchComposable(
        checked = checked,
        enabled = controlEnabled,
        dark = dark,
        onCheckedChange = { next -> onValueChange(mapOf("value" to next)) },
      )
    }
  }
}

@Composable
private fun GlassSwitchComposable(
  checked: Boolean,
  enabled: Boolean,
  dark: Boolean,
  onCheckedChange: (Boolean) -> Unit,
) {
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val speed = T3GlassRuntimeState.animationSpeed
  val latestChecked by rememberUpdatedState(checked)
  val latestChange by rememberUpdatedState(onCheckedChange)
  val interaction = remember { MutableInteractionSource() }
  val pressed by interaction.collectIsPressedAsState()
  var dragPosition by remember { mutableStateOf<Float?>(null) }
  GlassLiftHaptics(enabled && (pressed || dragPosition != null))
  var downX by remember { mutableFloatStateOf(0f) }
  var from by remember { mutableFloatStateOf(0f) }
  val settled by animateFloatAsState(
    targetValue = dragPosition ?: if (checked) 1f else 0f,
    animationSpec = if (dragPosition != null) {
      snap()
    } else {
      spring(dampingRatio = 1f, stiffness = AppAnimationSpeed.stiffness(1000f, speed))
    },
    label = "switch_pos",
  )
  val lift by animateFloatAsState(
    targetValue = if (pressed || dragPosition != null) 1f else 0f,
    animationSpec = spring(dampingRatio = 0.89f, stiffness = AppAnimationSpeed.stiffness(2000f, speed)),
    label = "switch_lift",
  )
  val position = dragPosition ?: settled
  val green = if (dark) Color(0xFF30D158) else Color(0xFF34C759)
  val grey = if (dark) Color(0xFFEBEBF5).copy(alpha = 0.3f) else Color(0xFF3B3B42).copy(alpha = 0.3f)
  val trackBackdrop = rememberComposeGlassBackdrop()

  Box(
    Modifier
      .size(64.dp, 48.dp)
      .toggleable(
        value = checked,
        enabled = enabled,
        role = Role.Switch,
        interactionSource = interaction,
        indication = null,
        onValueChange = onCheckedChange,
      )
      .pointerInput(enabled) {
        if (!enabled) return@pointerInput
        awaitEachGesture {
          downX = awaitFirstDown(requireUnconsumed = false).position.x
          waitForUpOrCancellation()
        }
      }
      .pointerInput(enabled, rtl) {
        if (!enabled) return@pointerInput
        detectHorizontalDragGestures(
          onDragStart = {
            from = if (latestChecked) 1f else 0f
            dragPosition = from
          },
          onHorizontalDrag = { change, _ ->
            change.consume()
            dragPosition = glassSwitchPosition(from, change.position.x - downX, 21.7.dp.toPx(), rtl)
          },
          onDragEnd = {
            val next = dragPosition?.let { it > 0.5f }
            dragPosition = null
            if (next != null && next != latestChecked) latestChange(next)
          },
          onDragCancel = { dragPosition = null },
        )
      },
    contentAlignment = Alignment.Center,
  ) {
    val track = lerp(grey, green, position.coerceIn(0f, 1f))
    val activeLens = lift > 0.01f
    Box(Modifier.size(60.dp, 25.125.dp).graphicsLayer { alpha = if (enabled) 1f else 0.35f }) {
      Box(
        Modifier
          .matchParentSize()
          .then(if (activeLens) Modifier.composeGlassBackdropSource(trackBackdrop) else Modifier)
          .background(track, CircleShape),
      )
      val visual = if (rtl) 1f - position else position
      ComposeGlassSurface(
        localBackdrop = if (activeLens) trackBackdrop else null,
        nativeChannel = GlassBackdropChannel.NONE,
        shape = CircleShape,
        tint = Color.White.copy(alpha = 0.94f - lift * 0.48f),
        fallback = Color.White,
        rim = Color.White.copy(alpha = 0.95f),
        blurRadius = if (activeLens) 2.dp else 0.dp,
        refraction = if (activeLens) 0.45f + lift * 0.35f else 0f,
        elevation = 2.dp,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .size(35.6.dp, 22.4.dp)
          .absoluteOffset {
            IntOffset((1.35.dp.toPx() + 21.7.dp.toPx() * visual).roundToInt(), 1.35.dp.roundToPx())
          }
          .graphicsLayer {
            scaleX = 1f + lift * 0.385f
            scaleY = 1f + lift * 0.385f
          },
      ) {
        Box(
          Modifier
            .fillMaxWidth(0.90f)
            .height(18.dp)
            .background(track.copy(alpha = lift * 0.25f), CircleShape),
        )
      }
    }
  }
}

/** Native Glisse Liquid Glass slider with slim track and stretched refracting thumb lens. */
class T3GlassSliderView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  var value by mutableFloatStateOf(0f)
  var minValue by mutableFloatStateOf(0f)
  var maxValue by mutableFloatStateOf(1f)
  var steps by mutableIntStateOf(0)
  var controlEnabled by mutableStateOf(true)
  var dark by mutableStateOf(true)
  private val onValueChange by EventDispatcher()
  private val onValueChangeFinished by EventDispatcher()

  init {
    addGlassComposeContent(isDarkProvider = { dark }) {
      GlassSliderComposable(
        value = value,
        range = minValue..maxValue.coerceAtLeast(minValue + 0.0001f),
        steps = steps,
        enabled = controlEnabled,
        dark = dark,
        onValueChange = { next -> onValueChange(mapOf("value" to next)) },
        onFinished = { finalValue -> onValueChangeFinished(mapOf("value" to finalValue)) },
      )
    }
  }
}

@Composable
private fun GlassSliderComposable(
  value: Float,
  range: ClosedFloatingPointRange<Float>,
  steps: Int,
  enabled: Boolean,
  dark: Boolean,
  onValueChange: (Float) -> Unit,
  onFinished: (Float) -> Unit,
) {
  val speed = T3GlassRuntimeState.animationSpeed
  val density = LocalDensity.current
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val latestValue by rememberUpdatedState(value)
  val latestOnValueChange by rememberUpdatedState(onValueChange)
  val latestOnFinished by rememberUpdatedState(onFinished)

  var pressed by remember { mutableStateOf(false) }
  var dragged by remember { mutableStateOf(false) }
  val interacting = pressed || dragged
  GlassLiftHaptics(enabled && interacting)
  val lift by animateFloatAsState(
    targetValue = if (interacting) 1f else 0f,
    animationSpec = spring(dampingRatio = 0.89f, stiffness = AppAnimationSpeed.stiffness(2000f, speed)),
    label = "slider_lift",
  )
  var rawValue by remember(range, steps) { mutableFloatStateOf(value) }
  LaunchedEffect(value, interacting) { if (!interacting) rawValue = value }
  val visualValue = (if (interacting) rawValue else value).coerceIn(range.start, range.endInclusive)
  val onSurface = if (dark) Color.White else Color.Black
  val fill = if (dark) Color(0xFF0091FF) else Color(0xFF0088FF)
  val trackBackdrop = rememberComposeGlassBackdrop()
  val span = (range.endInclusive - range.start).coerceAtLeast(0.0001f)
  val fraction = ((visualValue - range.start) / span).coerceIn(0f, 1f)

  BoxWithConstraints(
    modifier = Modifier
      .fillMaxWidth()
      .height(48.dp)
      .semantics {
        progressBarRangeInfo = ProgressBarRangeInfo(value.coerceIn(range.start, range.endInclusive), range, steps)
        if (enabled) {
          setProgress { target ->
            val clamped = glassSliderValue(target.coerceIn(range.start, range.endInclusive), range, steps)
            if (clamped != latestValue) {
              latestOnValueChange(clamped)
              latestOnFinished(clamped)
              true
            } else {
              false
            }
          }
        }
      },
  ) {
    val thumbWidth = 36.dp
    val thumbHeight = 24.dp
    val maxWidthPx = with(density) { maxWidth.toPx() }
    val thumbWidthPx = with(density) { thumbWidth.toPx() }
    val thumbHeightPx = with(density) { thumbHeight.toPx() }
    val heightPx = with(density) { 48.dp.toPx() }
    val trackStartPx = thumbWidthPx * 0.5f
    val trackSpanPx = (maxWidthPx - thumbWidthPx).coerceAtLeast(1f)

    fun xToRaw(x: Float): Float {
      val normalized = ((x - trackStartPx) / trackSpanPx).coerceIn(0f, 1f)
      val directed = if (rtl) 1f - normalized else normalized
      return range.start + span * directed
    }

    fun moveTo(x: Float) {
      val nextRaw = xToRaw(x)
      rawValue = nextRaw
      val selected = glassSliderValue(nextRaw, range, steps)
      if (selected != latestValue) latestOnValueChange(selected)
    }

    // Like the Material slider CodexBar wraps, a tap or drag puts the thumb under the finger. The
    // value waits for a horizontal drag or a still tap: the hosting ScrollView steals vertical swipes.
    val gestureModifier = Modifier
      .fillMaxSize()
      .pointerInput(enabled, range, steps, rtl, maxWidthPx) {
        if (!enabled) return@pointerInput
        awaitEachGesture {
          val down = awaitFirstDown(requireUnconsumed = false)
          pressed = true
          var moved = false
          try {
            val drag = awaitHorizontalTouchSlopOrCancellation(down.id) { change, _ -> change.consume() }
            // A parent ScrollView taking the swipe arrives as a consumed up, not a tap.
            val end = currentEvent.changes.firstOrNull { it.id == down.id }
            val tapped = end != null && !end.isConsumed &&
              abs(end.position.y - down.position.y) < viewConfiguration.touchSlop / 2
            if (drag != null) {
              dragged = true
              moved = true
              moveTo(drag.position.x)
              horizontalDrag(drag.id) { change ->
                change.consume()
                moveTo(change.position.x)
              }
            } else if (tapped) {
              moved = true
              moveTo(down.position.x)
            }
          } finally {
            pressed = false
            dragged = false
            if (moved) latestOnFinished(glassSliderValue(rawValue, range, steps))
          }
        }
      }

    val activeLens = lift > 0.01f
    Box(gestureModifier) {
      Canvas(
        Modifier
          .fillMaxWidth()
          .height(40.dp)
          .align(Alignment.Center)
          .then(if (activeLens) Modifier.composeGlassBackdropSource(trackBackdrop) else Modifier),
      ) {
        val middle = size.height / 2f
        val left = (thumbWidthPx * 0.5f).coerceAtMost(size.width * 0.5f)
        val right = (size.width - left).coerceAtLeast(left)
        val activeStart = if (rtl) right else left
        val activeEnd = if (rtl) right - (right - left) * fraction else left + (right - left) * fraction
        drawLine(
          onSurface.copy(alpha = 0.14f),
          Offset(left, middle),
          Offset(right, middle),
          6.dp.toPx(),
          StrokeCap.Round,
        )
        drawLine(
          fill.copy(alpha = if (enabled) 1f else 0.35f),
          Offset(activeStart, middle),
          Offset(activeEnd, middle),
          6.dp.toPx(),
          StrokeCap.Round,
        )
      }

      val visualFraction = if (rtl) 1f - fraction else fraction
      val thumbLeftPx = (trackSpanPx * visualFraction).roundToInt()
      val thumbTopPx = ((heightPx - thumbHeightPx) * 0.5f).roundToInt()
      ComposeGlassSurface(
        localBackdrop = if (activeLens) trackBackdrop else null,
        nativeChannel = GlassBackdropChannel.NONE,
        shape = CircleShape,
        tint = Color.White.copy(alpha = 0.94f - lift * 0.70f),
        fallback = Color.White,
        rim = Color.White.copy(alpha = 0.95f),
        blurRadius = if (activeLens) 2.dp else 0.dp,
        refraction = if (activeLens) 0.45f + lift * 0.35f else 0f,
        elevation = 3.dp,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .size(thumbWidth, thumbHeight)
          .absoluteOffset { IntOffset(thumbLeftPx, thumbTopPx) }
          .graphicsLayer {
            scaleX = 1f + lift * 0.667f
            scaleY = 1f + lift * 0.667f
            alpha = if (enabled) 1f else 0.5f
          },
      ) {
        Canvas(Modifier.fillMaxSize()) {
          val middle = size.height / 2f
          val inset = 3.dp.toPx()
          drawLine(
            onSurface.copy(alpha = 0.18f * lift),
            Offset(inset, middle),
            Offset(size.width - inset, middle),
            8.dp.toPx(),
            StrokeCap.Round,
          )
          if (visualValue > range.start) {
            val from = if (rtl) size.width - inset else inset
            drawLine(
              fill.copy(alpha = 0.25f * lift),
              Offset(from, middle),
              Offset(size.width / 2f, middle),
              8.dp.toPx(),
              StrokeCap.Round,
            )
          }
        }
      }
    }
  }
}

/** Native Glisse segmented control with press-and-drag refracting glass pill. */
class T3GlassSegmentedControlView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  var labels by mutableStateOf<List<String>>(emptyList())
  var selectedIndex by mutableIntStateOf(0)
  var dark by mutableStateOf(true)
  var nested by mutableStateOf(false)
  private val onSegmentSelect by EventDispatcher()

  init {
    clipChildren = false
    clipToPadding = false
    addGlassComposeContent(isDarkProvider = { dark }) {
      GlassSegmentedComposable(
        labels = labels,
        selected = selectedIndex,
        dark = dark,
        nested = nested,
        onSelect = { index -> onSegmentSelect(mapOf("index" to index)) },
      )
    }
  }
}

private const val SEGMENT_HOLD_TO_SCRUB_MS = 80L
private const val SEGMENT_INACTIVE_HOLD_TO_SCRUB_MS = 140L

@Composable
private fun GlassSegmentedComposable(
  labels: List<String>,
  selected: Int,
  dark: Boolean,
  nested: Boolean,
  onSelect: (Int) -> Unit,
) {
  if (labels.isEmpty()) return
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val speed = T3GlassRuntimeState.animationSpeed
  val hostView = LocalView.current
  val haptic by rememberUpdatedState(LocalHapticFeedback.current)
  val latestLabels by rememberUpdatedState(labels)
  val latestSelected by rememberUpdatedState(selected)
  val latestSelect by rememberUpdatedState(onSelect)
  val lensBackdrop = rememberComposeGlassBackdrop()
  var dragPosition by remember { mutableStateOf<Float?>(null) }
  var releaseStartPosition by remember { mutableStateOf<Float?>(null) }
  var releasedSegment by remember { mutableStateOf<Int?>(null) }
  var activeSegmentPressed by remember { mutableStateOf(false) }
  val lifted = activeSegmentPressed || dragPosition != null
  GlassLiftHaptics(lifted)

  val selectedIndex = selected.coerceIn(labels.indices)
  val animPosition = remember { Animatable(selectedIndex.toFloat()) }
  val isDragging = dragPosition != null
  val settleTarget = (releasedSegment ?: selectedIndex).toFloat()

  LaunchedEffect(isDragging, settleTarget, speed) {
    if (isDragging) {
      snapshotFlow { dragPosition }
        .collect { pos ->
          if (pos != null) {
            animPosition.snapTo(pos)
          }
        }
    } else {
      releaseStartPosition?.let { start ->
        releaseStartPosition = null
        animPosition.snapTo(start)
      }
      animPosition.animateTo(
        targetValue = settleTarget,
        animationSpec = spring(
          dampingRatio = 0.9f,
          stiffness = AppAnimationSpeed.stiffness(1200f, speed),
        ),
      )
    }
  }

  val settledPosition = animPosition.value
  val canReleaseLanding = canReleaseGlassTabLanding(
    releasedTab = releasedSegment,
    selectedIndex = selectedIndex,
    settledPosition = settledPosition,
    externalPager = null,
  )
  LaunchedEffect(releasedSegment, canReleaseLanding) {
    if (canReleaseLanding) {
      releasedSegment = null
    } else if (releasedSegment != null) {
      delay(350L)
      releasedSegment = null
    }
  }

  val logical = resolveGlassTabLogicalPosition(
    dragPosition = dragPosition,
    releasedTab = releasedSegment,
    externalPager = null,
    animatedPosition = settledPosition,
    tabCount = labels.size,
  )
  val latestLogical by rememberUpdatedState(logical)
  val lift by animateFloatAsState(
    targetValue = if (lifted) 1f else 0f,
    animationSpec = spring(dampingRatio = 0.88f, stiffness = AppAnimationSpeed.stiffness(1800f, speed)),
    label = "seg_lift",
  )

  BoxWithConstraints(
    Modifier
      .fillMaxWidth()
      .height(48.dp)
      .selectableGroup()
      .pointerInput(labels.size, rtl) {
        awaitEachGesture {
          val down = awaitFirstDown(requireUnconsumed = false)
          if (latestLabels.isEmpty()) return@awaitEachGesture
          val inset = 2.dp.toPx()
          fun fingerSegmentPos(x: Float): Float {
            val trackWidth = (size.width - 2f * inset).coerceAtLeast(1f)
            return glassTabPosition(x - inset, trackWidth, latestLabels.size, rtl)
          }
          var currentFingerPos = fingerSegmentPos(down.position.x)
          val tappedIdx = currentFingerPos.roundToInt().coerceIn(0, latestLabels.lastIndex)
          val startedOnActive = shouldGrabActiveGlassTab(currentFingerPos, latestLogical)
          var grabOffset = if (startedOnActive) latestLogical - currentFingerPos else 0f
          var isScrubbing = false
          var hasMovedHorizontally = false
          var lastHapticIndex = resolveGlassTabHighlightIndex(latestLogical, latestLabels.size)
          fun applyScrubPosition(fingerPos: Float, offset: Float) {
            val nextPos = glassTabClampedDragPosition(fingerPos, offset, latestLabels.size)
            dragPosition = nextPos
            val nextHighlight = resolveGlassTabHighlightIndex(nextPos, latestLabels.size)
            if (nextHighlight != lastHapticIndex) {
              lastHapticIndex = nextHighlight
              GlobalGlassHaptics.gate.performOnCompose(haptic)
            }
          }
          val holdDeadlineMs =
            SystemClock.uptimeMillis() +
              if (startedOnActive) SEGMENT_HOLD_TO_SCRUB_MS else SEGMENT_INACTIVE_HOLD_TO_SCRUB_MS
          if (startedOnActive) {
            activeSegmentPressed = true
          }
          try {
            while (true) {
              val event = if (!isScrubbing) {
                val remaining = holdDeadlineMs - SystemClock.uptimeMillis()
                if (remaining <= 0L) null else withTimeoutOrNull(remaining) { awaitPointerEvent() }
              } else {
                awaitPointerEvent()
              }
              if (event == null) {
                isScrubbing = true
                releasedSegment = null
                hostView.parent?.requestDisallowInterceptTouchEvent(true)
                if (!startedOnActive) grabOffset = 0f
                applyScrubPosition(
                  if (!startedOnActive && !hasMovedHorizontally) tappedIdx.toFloat() else currentFingerPos,
                  grabOffset,
                )
                continue
              }
              val change = event.changes.firstOrNull { it.id == down.id } ?: event.changes.firstOrNull()
              if (change == null || !change.pressed) {
                val wasReleased = change != null && !change.isConsumed
                if (wasReleased) {
                  val finalIdx = if (isScrubbing) {
                    val finalPos = dragPosition ?: fingerSegmentPos(change.position.x)
                    releaseStartPosition = finalPos
                    finalPos.roundToInt().coerceIn(0, latestLabels.lastIndex)
                  } else {
                    tappedIdx
                  }
                  releasedSegment = finalIdx
                  dragPosition = null
                  activeSegmentPressed = false
                  if (finalIdx != latestSelected) {
                    if (!isScrubbing) GlobalGlassHaptics.gate.performOnCompose(haptic)
                    latestSelect(finalIdx)
                  }
                }
                break
              }
              currentFingerPos = fingerSegmentPos(change.position.x)
              val dx = abs(change.position.x - down.position.x)
              val dy = abs(change.position.y - down.position.y)
              if (dx > 2.dp.toPx()) {
                hasMovedHorizontally = true
              }
              if (!isScrubbing && dy > viewConfiguration.touchSlop * 1.5f && dy > dx * 1.5f) {
                break
              }
              val startScrubThreshold =
                if (startedOnActive) 2.dp.toPx() else viewConfiguration.touchSlop * 0.45f
              if (!isScrubbing && dx > startScrubThreshold && (startedOnActive || dx > dy)) {
                isScrubbing = true
                releasedSegment = null
                hostView.parent?.requestDisallowInterceptTouchEvent(true)
                if (!startedOnActive) grabOffset = 0f
              }
              if (isScrubbing) {
                change.consume()
                applyScrubPosition(currentFingerPos, grabOffset)
              }
            }
          } finally {
            hostView.parent?.requestDisallowInterceptTouchEvent(false)
            activeSegmentPressed = false
            dragPosition = null
          }
        }
      },
  ) {
    if (maxWidth <= 8.dp) return@BoxWithConstraints
    val cell = ((maxWidth - 4.dp) / labels.size).coerceAtLeast(4.dp)
    val visual = if (rtl) labels.lastIndex - logical else logical
    val foreground = if (dark) Color.White else Color.Black
    val trackFallback = if (nested) {
      if (dark) Color.White.copy(alpha = 0.08f) else Color.Black.copy(alpha = 0.06f)
    } else {
      if (dark) Color(0xFF202430).copy(alpha = 0.72f) else Color(0xFFE9E9EE).copy(alpha = 0.84f)
    }
    val activeLens = lift > 0.01f
    val liftHeight = 14.dp * lift
    val highlightedIndex = resolveGlassTabHighlightIndex(logical, labels.size)

    Box(
      Modifier
        .fillMaxSize()
        .composeGlassBackdropSource(lensBackdrop, active = activeLens),
    ) {
      ComposeGlassSurface(
        tuningGroup = GlassSurfaceGroup.NAVIGATION,
        nativeChannel = if (nested) GlassBackdropChannel.NONE else GlassBackdropChannel.WALLPAPER,
        shape = CircleShape,
        tint = if (dark) Color(0xFF181D2B).copy(alpha = 0.44f) else Color(0xFF767680).copy(alpha = 0.14f),
        fallback = trackFallback,
        rim = if (dark) Color.White.copy(alpha = 0.16f) else Color.Black.copy(alpha = 0.10f),
        modifier = Modifier.fillMaxWidth().height(36.dp).align(Alignment.Center),
        blurRadius = 6.dp,
        refraction = 0.22f,
        shaderRimShine = 0.20f,
        elevation = if (dark) 0.dp else 1.dp,
      ) {}
      if (!activeLens) {
        // Draw the resting selection capsule behind the label row so text stays readable in both themes.
        ComposeGlassSurface(
          tuningGroup = GlassSurfaceGroup.NAVIGATION,
          nativeChannel = GlassBackdropChannel.NONE,
          shape = CircleShape,
          tint = if (dark) Color(0xFFEBEBF5).copy(alpha = 0.22f) else Color.White.copy(alpha = 0.96f),
          fallback = if (dark) Color(0xFF4A4E5C).copy(alpha = 0.78f) else Color.White.copy(alpha = 0.96f),
          rim = Color.White.copy(alpha = if (dark) 0.28f else 0.76f),
          blurRadius = 4.dp,
          refraction = 0f,
          shaderRimShine = 0.22f,
          elevation = if (dark) 0.dp else 1.dp,
          modifier = Modifier
            .align(AbsoluteAlignment.TopLeft)
            .absoluteOffset {
              IntOffset((2.dp.toPx() + cell.toPx() * visual).roundToInt(), 8.dp.toPx().roundToInt())
            }
            .width(cell.coerceAtLeast(1.dp))
            .height(32.dp),
        ) {}
      }
      Row(Modifier.fillMaxSize().padding(horizontal = 2.dp)) {
        labels.forEachIndexed { index, label ->
          val highlighted = index == highlightedIndex
          Box(
            Modifier
              .weight(1f)
              .fillMaxHeight()
              .semantics(mergeDescendants = true) {
                role = Role.Tab
                this.selected = index == selectedIndex
                contentDescription = label
                onClick {
                  latestSelect(index)
                  true
                }
              },
            contentAlignment = Alignment.Center,
          ) {
            Text(
              text = label,
              color = foreground,
              fontSize = 13.sp,
              lineHeight = 17.sp,
              fontWeight = if (highlighted) FontWeight.SemiBold else FontWeight.Medium,
              maxLines = 1,
              overflow = TextOverflow.Ellipsis,
            )
          }
        }
      }
    }
    if (activeLens) {
      ComposeGlassSurface(
        tuningGroup = GlassSurfaceGroup.NAVIGATION,
        localBackdrop = lensBackdrop,
        shape = CircleShape,
        tint = if (dark) {
          Color(0xFFEBEBF5).copy(alpha = 0.14f)
        } else {
          Color.White.copy(alpha = 0.16f)
        },
        fallback = Color.White.copy(alpha = if (dark) 0.16f else 0.22f),
        rim = Color.White.copy(alpha = if (dark) 0.34f else 0.65f),
        blurRadius = 0.1.dp,
        refraction = 0.55f * lift,
        shaderRimShine = 0.32f,
        elevation = lift.dp * if (dark) 0 else 5,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .absoluteOffset {
            IntOffset(
              (2.dp.toPx() + cell.toPx() * visual - 10.dp.toPx() * lift).roundToInt(),
              (8.dp.toPx() - liftHeight.toPx() / 2f).roundToInt(),
            )
          }
          .width((cell + 20.dp * lift).coerceAtLeast(1.dp))
          .wrapContentHeight(Alignment.Top, unbounded = true)
          .height((32.dp + liftHeight).coerceAtLeast(1.dp)),
      ) {}
    }
  }
}

/** Native Glisse Liquid Glass button with press-widening lens spring physics. */
class T3GlassButtonView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  var label by mutableStateOf("")
  var tone by mutableStateOf("secondary")
  var controlEnabled by mutableStateOf(true)
  var loading by mutableStateOf(false)
  var dark by mutableStateOf(true)
  var fullWidth by mutableStateOf(false)
  var containerColor by mutableIntStateOf(0)
  var contentColor by mutableIntStateOf(0)
  private val onPress by EventDispatcher()

  init {
    addGlassComposeContent(isDarkProvider = { dark }) {
      GlassButtonComposable(
        label = label,
        tone = tone,
        enabled = controlEnabled && !loading,
        loading = loading,
        dark = dark,
        fullWidth = fullWidth,
        customContainer = containerColor,
        customContent = contentColor,
        onClick = { onPress(emptyMap<String, Any>()) },
      )
    }
  }
}

@Composable
private fun GlassButtonComposable(
  label: String,
  tone: String,
  enabled: Boolean,
  loading: Boolean,
  dark: Boolean,
  fullWidth: Boolean,
  customContainer: Int,
  customContent: Int,
  onClick: () -> Unit,
) {
  val interaction = remember { MutableInteractionSource() }
  val pressed by interaction.collectIsPressedAsState()
  val speed = T3GlassRuntimeState.animationSpeed
  GlassLiftHaptics(enabled && pressed)
  var widthPx by remember { mutableIntStateOf(0) }
  val lift by animateFloatAsState(
    targetValue = if (pressed && enabled) 1f else 0f,
    animationSpec = spring(dampingRatio = 0.89f, stiffness = AppAnimationSpeed.stiffness(2000f, speed)),
    label = "btn_lift",
  )
  val isText = tone == "text"
  val tint = when {
    isText -> Color.Transparent
    customContainer != 0 -> Color(customContainer).copy(alpha = if (tone == "secondary") 0.56f else 0.86f)
    tone == "primary" -> Color(if (dark) 0xFF6E9BFF else 0xFF2F6BFF).copy(alpha = 0.88f)
    tone == "danger" -> Color(if (dark) 0xFFFF6961 else 0xFFD93025).copy(alpha = 0.88f)
    else -> (if (dark) Color(0xFF2C2C2E) else Color.White).copy(alpha = 0.56f)
  }
  val foreground = when {
    customContent != 0 -> Color(customContent)
    tone == "primary" -> if (dark) Color.Black else Color.White
    tone == "danger" -> Color.White
    tone == "text" -> Color(if (dark) 0xFF6E9BFF else 0xFF2F6BFF)
    else -> if (dark) Color.White else Color.Black
  }
  val widthModifier = if (fullWidth) Modifier.fillMaxWidth() else Modifier

  Box(
    modifier = widthModifier
      .heightIn(min = 48.dp)
      .onSizeChanged { widthPx = it.width }
      .clickable(
        enabled = enabled,
        role = Role.Button,
        interactionSource = interaction,
        indication = null,
        onClick = onClick,
      ),
    contentAlignment = Alignment.Center,
  ) {
    if (!isText) {
      ComposeGlassSurface(
        nativeChannel = GlassBackdropChannel.WALLPAPER,
        shape = CircleShape,
        tint = tint.copy(alpha = tint.alpha * (1f - lift * 0.25f) * if (enabled) 1f else 0.45f),
        fallback = tint.copy(alpha = if (enabled) 0.92f else 0.45f),
        rim = Color.White.copy(alpha = if (dark) 0.20f else 0.65f),
        blurRadius = 6.dp,
        refraction = 0.35f + lift * 0.30f,
        elevation = if (enabled) 3.dp else 0.dp,
        modifier = Modifier
          .matchParentSize()
          .graphicsLayer {
            val extra = 10.dp.toPx()
            val w = widthPx.toFloat().coerceAtLeast(1f)
            scaleX = 1f + lift * (extra / w)
            scaleY = 1f + lift * 0.08f
          },
      ) {}
    }
    Row(
      modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
      verticalAlignment = Alignment.CenterVertically,
      horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
      if (loading) {
        CircularProgressIndicator(
          modifier = Modifier.size(16.dp),
          strokeWidth = 2.dp,
          color = foreground,
        )
      }
      Text(
        text = label,
        color = foreground.copy(alpha = if (enabled) 1f else 0.48f),
        fontSize = 15.sp,
        lineHeight = 20.sp,
        fontWeight = FontWeight.SemiBold,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
      )
    }
  }
}

/** Floating Liquid Glass Compose FAB aligned beside the floating GlassNavigationBar. */
class T3GlassFabView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  var label by mutableStateOf("New thread")
  var expanded by mutableStateOf(false)
  var dark by mutableStateOf(true)
  var accentColor by mutableIntStateOf(0)
  var contentColor by mutableIntStateOf(0)
  private val onPress by EventDispatcher()

  init {
    addGlassComposeContent(isDarkProvider = { dark }) {
      GlassFabComposable(
        label = label,
        expanded = expanded,
        dark = dark,
        accentColor = accentColor,
        contentColor = contentColor,
        onClick = { onPress(emptyMap<String, Any>()) },
      )
    }
  }
}

@Composable
private fun GlassFabComposable(
  label: String,
  expanded: Boolean,
  dark: Boolean,
  accentColor: Int,
  contentColor: Int,
  onClick: () -> Unit,
) {
  val interaction = remember { MutableInteractionSource() }
  val pressed by interaction.collectIsPressedAsState()
  val speed = T3GlassRuntimeState.animationSpeed
  GlassLiftHaptics(pressed)
  val lift by animateFloatAsState(
    targetValue = if (pressed) 1f else 0f,
    animationSpec = spring(dampingRatio = 0.89f, stiffness = AppAnimationSpeed.stiffness(2000f, speed)),
    label = "fab_lift",
  )
  val fill = if (accentColor != 0) Color(accentColor) else Color(if (dark) 0xFF6E9BFF else 0xFF2F6BFF)
  val fg = if (contentColor != 0) Color(contentColor) else Color.White

  Box(
    modifier = Modifier
      .fillMaxSize()
      .clickable(
        role = Role.Button,
        interactionSource = interaction,
        indication = null,
        onClick = onClick,
      ),
    contentAlignment = Alignment.Center,
  ) {
    ComposeGlassSurface(
      nativeChannel = GlassBackdropChannel.CONTENT,
      shape = CircleShape,
      tint = fill.copy(alpha = 0.86f - lift * 0.22f),
      fallback = fill,
      rim = Color.White.copy(alpha = if (dark) 0.34f else 0.72f),
      blurRadius = 4.dp,
      refraction = 0.45f + lift * 0.30f,
      elevation = if (dark) 4.dp else 8.dp,
      tuningGroup = GlassSurfaceGroup.NAVIGATION,
      modifier = Modifier
        .fillMaxSize()
        .graphicsLayer {
          scaleX = 1f + lift * 0.08f
          scaleY = 1f + lift * 0.08f
        },
    ) {
      Row(
        modifier = Modifier.padding(horizontal = if (expanded) 18.dp else 0.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
      ) {
        Icon(
          painter = painterResource(R.drawable.t3_new_thread),
          contentDescription = label,
          tint = fg,
          modifier = Modifier.size(24.dp),
        )
        if (expanded) {
          Text(
            text = label,
            color = fg,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      }
    }
  }
}
