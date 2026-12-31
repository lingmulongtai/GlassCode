package expo.modules.t3liquidglass

import android.content.Context
import android.os.SystemClock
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
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameMillis
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalView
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
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

/** Native Glisse Liquid Glass switch with velocity-stretched refracting lens and horizontal drag. */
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

private const val SWITCH_TRACK_WIDTH_DP = 60f
private const val SWITCH_TRACK_HEIGHT_DP = 25.125f
private const val SWITCH_THUMB_WIDTH_DP = 35.6f
private const val SWITCH_THUMB_HEIGHT_DP = 22.4f
private const val SWITCH_THUMB_INSET_DP = 1.35f
private const val SWITCH_TRAVEL_DP = 21.7f

@Composable
private fun GlassSwitchComposable(
  checked: Boolean,
  enabled: Boolean,
  dark: Boolean,
  onCheckedChange: (Boolean) -> Unit,
) {
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val density = LocalDensity.current
  val appSpeed = T3GlassRuntimeState.animationSpeed
  val systemScale = LocalGlassSystemDurationScale.current
  val speed = AppAnimationSpeed.compensateSystemScale(appSpeed, systemScale)
  val reduceMotion = LocalGlassReduceMotion.current
  val latestChecked by rememberUpdatedState(checked)
  val latestChange by rememberUpdatedState(onCheckedChange)
  val interaction = remember { MutableInteractionSource() }
  val pressed by interaction.collectIsPressedAsState()
  var dragPosition by remember { mutableStateOf<Float?>(null) }
  var pendingTarget by remember { mutableStateOf<Boolean?>(null) }
  var releaseStartPosition by remember { mutableStateOf<Float?>(null) }
  var releaseVelocityNorm by remember { mutableFloatStateOf(0f) }
  var dragSpeedDpPerSec by remember { mutableFloatStateOf(0f) }
  val dragVelocity = remember { GlassDragVelocityEstimator() }
  GlassLiftHaptics(enabled && (pressed || dragPosition != null))
  var downX by remember { mutableFloatStateOf(0f) }
  var from by remember { mutableFloatStateOf(0f) }

  LaunchedEffect(checked, pendingTarget) {
    val target = pendingTarget ?: return@LaunchedEffect
    if (checked == target) {
      pendingTarget = null
    } else {
      delay(350L)
      pendingTarget = null
    }
  }

  val effectiveChecked = pendingTarget ?: checked
  val positionAnim = remember { Animatable(if (effectiveChecked) 1f else 0f) }
  val isDragging = dragPosition != null
  val targetPosition = if (effectiveChecked) 1f else 0f

  LaunchedEffect(isDragging, targetPosition, speed, reduceMotion) {
    if (isDragging) {
      snapshotFlow { dragPosition }
        .collect { pos ->
          if (pos != null) {
            positionAnim.snapTo(pos)
          }
        }
    } else {
      val initialVelocity = releaseVelocityNorm
      releaseVelocityNorm = 0f
      releaseStartPosition?.let { start ->
        releaseStartPosition = null
        positionAnim.snapTo(start)
      }
      if (reduceMotion) {
        positionAnim.snapTo(targetPosition)
      } else {
        positionAnim.animateTo(
          targetValue = targetPosition,
          animationSpec = spring(
            dampingRatio = 0.78f,
            stiffness = AppAnimationSpeed.compensatedStiffness(900f, appSpeed, systemScale),
          ),
          initialVelocity = AppAnimationSpeed.compensatedVelocity(initialVelocity, systemScale),
        )
      }
    }
  }

  // Decay drag velocity while holding still so stretch relaxes smoothly without idle frame loops.
  LaunchedEffect(isDragging) {
    if (!isDragging) {
      dragSpeedDpPerSec = 0f
      return@LaunchedEffect
    }
    while (true) {
      withFrameMillis {
        dragSpeedDpPerSec = abs(dragVelocity.currentVelocity(SystemClock.uptimeMillis()))
      }
    }
  }

  val lift by animateFloatAsState(
    targetValue = if (pressed || isDragging) 1f else 0f,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.80f, stiffness = AppAnimationSpeed.compensatedStiffness(1600f, appSpeed, systemScale))
    },
    label = "switch_lift",
  )

  val position = (dragPosition ?: positionAnim.value).coerceIn(0f, 1f)
  val liveSpeedDpPerSec = if (isDragging) {
    dragSpeedDpPerSec
  } else {
    abs(positionAnim.velocity) * SWITCH_TRAVEL_DP
  }
  val targetStretch = computeGlassStretchFromVelocity(
    velocityDpPerSec = liveSpeedDpPerSec,
    maxStretch = 0.24f,
    velocityReferenceDpPerSec = 900f,
    reduceMotion = reduceMotion,
  )
  val stretchScaleX by animateFloatAsState(
    targetValue = targetStretch.scaleX,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
    },
    label = "switch_stretch_x",
  )
  val stretchScaleY by animateFloatAsState(
    targetValue = targetStretch.scaleY,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
    },
    label = "switch_stretch_y",
  )
  val travelLens by animateFloatAsState(
    targetValue = computeTravelLensActivity(
      velocityDpPerSec = liveSpeedDpPerSec,
      activationVelocityDpPerSec = 520f,
      maxActivity = 0.72f,
      reduceMotion = reduceMotion,
    ),
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.86f, stiffness = AppAnimationSpeed.compensatedStiffness(1400f, appSpeed, systemScale))
    },
    label = "switch_travel_lens",
  )

  val lensStrength = max(lift, travelLens).coerceIn(0f, 1f)
  val activeLens = lensStrength > 0.005f
  val isMoving = isDragging ||
    positionAnim.isRunning ||
    abs(stretchScaleX - 1f) > 0.003f ||
    (lift > 0.005f && lift < 0.995f) ||
    travelLens > 0.005f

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
        onValueChange = { next ->
          pendingTarget = next
          latestChange(next)
        },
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
            // Capture the live animated position so mid-flight grabs stay interruptible with zero jump.
            pendingTarget = null
            from = positionAnim.value.coerceIn(0f, 1f)
            dragPosition = from
            dragVelocity.reset(from * SWITCH_TRAVEL_DP, SystemClock.uptimeMillis())
            dragSpeedDpPerSec = 0f
          },
          onHorizontalDrag = { change, _ ->
            change.consume()
            val nextPos = glassSwitchPosition(from, change.position.x - downX, SWITCH_TRAVEL_DP.dp.toPx(), rtl)
            dragPosition = nextPos
            dragSpeedDpPerSec = abs(dragVelocity.addSample(nextPos * SWITCH_TRAVEL_DP, SystemClock.uptimeMillis()))
          },
          onDragEnd = {
            val endPos = dragPosition ?: positionAnim.value.coerceIn(0f, 1f)
            val velDp = dragVelocity.currentVelocity(SystemClock.uptimeMillis())
            val velNorm = (velDp / SWITCH_TRAVEL_DP).coerceIn(-14f, 14f)
            val next = resolveGlassSwitchTarget(endPos, velNorm, latestChecked)
            pendingTarget = next
            releaseStartPosition = endPos
            releaseVelocityNorm = velNorm
            dragPosition = null
            dragVelocity.clear()
            if (next != latestChecked) latestChange(next)
          },
          onDragCancel = {
            releaseStartPosition = dragPosition
            releaseVelocityNorm = 0f
            dragPosition = null
            dragVelocity.clear()
          },
        )
      },
    contentAlignment = Alignment.Center,
  ) {
    val track = lerp(grey, green, position)
    val thumbBaseWidthPx = with(density) { SWITCH_THUMB_WIDTH_DP.dp.toPx() }
    val thumbBaseHeightPx = with(density) { SWITCH_THUMB_HEIGHT_DP.dp.toPx() }
    val insetPx = with(density) { SWITCH_THUMB_INSET_DP.dp.toPx() }
    val travelPx = with(density) { SWITCH_TRAVEL_DP.dp.toPx() }
    val trackHeightPx = with(density) { SWITCH_TRACK_HEIGHT_DP.dp.toPx() }
    val visual = if (rtl) 1f - position else position
    val thumbCenterX = insetPx + thumbBaseWidthPx * 0.5f + travelPx * visual
    val thumbCenterY = trackHeightPx * 0.5f
    val visualLift = max(lift, travelLens * 0.25f)

    Box(
      Modifier
        .size(SWITCH_TRACK_WIDTH_DP.dp, SWITCH_TRACK_HEIGHT_DP.dp)
        .graphicsLayer { alpha = if (enabled) 1f else 0.35f },
    ) {
      Box(
        Modifier
          .matchParentSize()
          .composeGlassBackdropSource(trackBackdrop, active = activeLens)
          .background(track, CircleShape),
      )
      ComposeGlassSurface(
        localBackdrop = if (activeLens) trackBackdrop else null,
        nativeChannel = if (activeLens) GlassBackdropChannel.CONTENT else GlassBackdropChannel.NONE,
        dark = dark,
        glassMode = QuartzCoreGlassMode.LIFTED_KNOB,
        shape = CircleShape,
        tint = Color.Transparent,
        fallback = Color.White,
        rim = Color.Transparent,
        blurRadius = 2.dp,
        refraction = 0.50f + lift * 0.30f,
        elevation = 2.dp,
        lensStrength = lensStrength,
        isMoving = isMoving,
        compositeNativeBehindLocal = true,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .liquidLensLayout {
            computeLiquidLensFrame(
              centerX = thumbCenterX,
              centerY = thumbCenterY,
              baseWidth = thumbBaseWidthPx,
              baseHeight = thumbBaseHeightPx,
              lift = visualLift,
              liftWidthAdd = thumbBaseWidthPx * 0.385f,
              liftHeightAdd = thumbBaseHeightPx * 0.385f,
              stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
            )
          },
      ) {}
    }
  }
}

/** Native Glisse Liquid Glass slider with slim track and velocity-stretched refracting thumb lens. */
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
  val appSpeed = T3GlassRuntimeState.animationSpeed
  val systemScale = LocalGlassSystemDurationScale.current
  val speed = AppAnimationSpeed.compensateSystemScale(appSpeed, systemScale)
  val reduceMotion = LocalGlassReduceMotion.current
  val density = LocalDensity.current
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val latestValue by rememberUpdatedState(value)
  val latestOnValueChange by rememberUpdatedState(onValueChange)
  val latestOnFinished by rememberUpdatedState(onFinished)

  var pressed by remember { mutableStateOf(false) }
  var dragged by remember { mutableStateOf(false) }
  val interacting = pressed || dragged
  GlassLiftHaptics(enabled && interacting)

  val span = (range.endInclusive - range.start).coerceAtLeast(0.0001f)
  var pendingCommittedValue by remember(range, steps) { mutableStateOf<Float?>(null) }
  LaunchedEffect(value, pendingCommittedValue, span) {
    val pending = pendingCommittedValue ?: return@LaunchedEffect
    if (abs(value - pending) <= span * 0.001f) {
      pendingCommittedValue = null
    } else {
      delay(350L)
      pendingCommittedValue = null
    }
  }
  val effectiveValue = (pendingCommittedValue ?: value).coerceIn(range.start, range.endInclusive)
  val committedFraction = ((effectiveValue - range.start) / span).coerceIn(0f, 1f)
  var rawValue by remember(range, steps) { mutableFloatStateOf(value) }
  var dragFraction by remember { mutableStateOf<Float?>(null) }
  var releaseStartFraction by remember { mutableStateOf<Float?>(null) }
  var releaseVelocityFraction by remember { mutableFloatStateOf(0f) }
  var dragSpeedDpPerSec by remember { mutableFloatStateOf(0f) }
  val dragVelocity = remember { GlassDragVelocityEstimator() }
  val fractionAnim = remember { Animatable(committedFraction) }

  LaunchedEffect(value, interacting) {
    if (!interacting) rawValue = value
  }

  val isDragging = dragged && dragFraction != null
  LaunchedEffect(isDragging, committedFraction, speed, reduceMotion) {
    if (isDragging) {
      snapshotFlow { dragFraction }
        .collect { frac ->
          if (frac != null) {
            fractionAnim.snapTo(frac)
          }
        }
    } else {
      val initialVelocity = releaseVelocityFraction
      releaseVelocityFraction = 0f
      releaseStartFraction?.let { start ->
        releaseStartFraction = null
        fractionAnim.snapTo(start)
      }
      if (reduceMotion) {
        fractionAnim.snapTo(committedFraction)
      } else {
        fractionAnim.animateTo(
          targetValue = committedFraction,
          animationSpec = spring(
            dampingRatio = 0.82f,
            stiffness = AppAnimationSpeed.compensatedStiffness(1100f, appSpeed, systemScale),
          ),
          initialVelocity = AppAnimationSpeed.compensatedVelocity(initialVelocity, systemScale),
        )
      }
    }
  }

  LaunchedEffect(isDragging) {
    if (!isDragging) {
      dragSpeedDpPerSec = 0f
      return@LaunchedEffect
    }
    while (true) {
      withFrameMillis {
        dragSpeedDpPerSec = abs(dragVelocity.currentVelocity(SystemClock.uptimeMillis()))
      }
    }
  }

  val lift by animateFloatAsState(
    targetValue = if (interacting) 1f else 0f,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.80f, stiffness = AppAnimationSpeed.compensatedStiffness(1600f, appSpeed, systemScale))
    },
    label = "slider_lift",
  )

  val onSurface = if (dark) Color.White else Color.Black
  val fill = if (dark) Color(0xFF0091FF) else Color(0xFF0088FF)
  val trackBackdrop = rememberComposeGlassBackdrop()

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
    val trackSpanDp = with(density) { trackSpanPx.toDp().value }.coerceAtLeast(1f)

    fun xToFraction(x: Float): Float {
      val normalized = ((x - trackStartPx) / trackSpanPx).coerceIn(0f, 1f)
      return if (rtl) 1f - normalized else normalized
    }

    fun moveTo(x: Float, trackVelocitySample: Boolean) {
      val nextFrac = xToFraction(x)
      val nextRaw = range.start + span * nextFrac
      rawValue = nextRaw
      if (trackVelocitySample) {
        dragFraction = nextFrac
        dragSpeedDpPerSec = abs(dragVelocity.addSample(nextFrac * trackSpanDp, SystemClock.uptimeMillis()))
      }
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
              pendingCommittedValue = null
              dragged = true
              moved = true
              val startFrac = xToFraction(drag.position.x)
              dragVelocity.reset(startFrac * trackSpanDp, SystemClock.uptimeMillis())
              moveTo(drag.position.x, trackVelocitySample = true)
              horizontalDrag(drag.id) { change ->
                change.consume()
                moveTo(change.position.x, trackVelocitySample = true)
              }
            } else if (tapped) {
              moved = true
              moveTo(down.position.x, trackVelocitySample = false)
            }
          } finally {
            if (dragged) {
              val endFrac = dragFraction ?: fractionAnim.value
              val velDp = dragVelocity.currentVelocity(SystemClock.uptimeMillis())
              releaseStartFraction = endFrac
              releaseVelocityFraction = (velDp / trackSpanDp).coerceIn(-10f, 10f)
            }
            pressed = false
            dragged = false
            dragFraction = null
            dragVelocity.clear()
            if (moved) {
              val finalSelected = glassSliderValue(rawValue, range, steps)
              pendingCommittedValue = finalSelected
              latestOnFinished(finalSelected)
            }
          }
        }
      }

    val fraction = (dragFraction ?: fractionAnim.value).coerceIn(0f, 1f)
    val liveSpeedDpPerSec = if (isDragging) {
      dragSpeedDpPerSec
    } else {
      abs(fractionAnim.velocity) * trackSpanDp
    }
    val targetStretch = computeGlassStretchFromVelocity(
      velocityDpPerSec = liveSpeedDpPerSec,
      maxStretch = 0.24f,
      velocityReferenceDpPerSec = 1000f,
      reduceMotion = reduceMotion,
    )
    val stretchScaleX by animateFloatAsState(
      targetValue = targetStretch.scaleX,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
      },
      label = "slider_stretch_x",
    )
    val stretchScaleY by animateFloatAsState(
      targetValue = targetStretch.scaleY,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
      },
      label = "slider_stretch_y",
    )
    val travelLens by animateFloatAsState(
      targetValue = computeTravelLensActivity(
        velocityDpPerSec = liveSpeedDpPerSec,
        activationVelocityDpPerSec = 650f,
        maxActivity = 0.72f,
        reduceMotion = reduceMotion,
      ),
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.86f, stiffness = AppAnimationSpeed.compensatedStiffness(1400f, appSpeed, systemScale))
      },
      label = "slider_travel_lens",
    )
    val lensStrength = max(lift, travelLens).coerceIn(0f, 1f)
    val activeLens = lensStrength > 0.005f
    val isMoving = isDragging ||
      fractionAnim.isRunning ||
      abs(stretchScaleX - 1f) > 0.003f ||
      (lift > 0.005f && lift < 0.995f) ||
      travelLens > 0.005f
    val visualLift = max(lift, travelLens * 0.30f)

    Box(gestureModifier) {
      Canvas(
        Modifier
          .fillMaxWidth()
          .height(40.dp)
          .align(Alignment.Center)
          .composeGlassBackdropSource(trackBackdrop, active = activeLens),
      ) {
        val middle = size.height / 2f
        val left = (thumbWidthPx * 0.5f).coerceAtMost(size.width * 0.5f)
        val right = (size.width - left).coerceAtLeast(left)
        val trackStrokePx = 4.5.dp.toPx()
        val activeStart = if (rtl) right else left
        val activeEnd = if (rtl) right - (right - left) * fraction else left + (right - left) * fraction
        drawLine(
          onSurface.copy(alpha = if (dark) 0.18f else 0.14f),
          Offset(left, middle),
          Offset(right, middle),
          trackStrokePx,
          StrokeCap.Round,
        )
        drawLine(
          fill.copy(alpha = if (enabled) 1f else 0.35f),
          Offset(activeStart, middle),
          Offset(activeEnd, middle),
          trackStrokePx,
          StrokeCap.Round,
        )
        if (steps in 1..20) {
          val tickCount = steps + 2
          val tickRadius = 1.5.dp.toPx()
          val tickY = middle + 7.5.dp.toPx()
          val tickColor = onSurface.copy(alpha = if (dark) 0.24f else 0.20f)
          for (i in 0 until tickCount) {
            val t = i.toFloat() / (tickCount - 1).toFloat()
            val x = if (rtl) right - (right - left) * t else left + (right - left) * t
            drawCircle(color = tickColor, radius = tickRadius, center = Offset(x, tickY))
          }
        }
      }

      val visualFraction = if (rtl) 1f - fraction else fraction
      val thumbCenterX = trackStartPx + trackSpanPx * visualFraction
      val thumbCenterY = heightPx * 0.5f
      val disabledScale = if (enabled) 1f else 0.5f
      ComposeGlassSurface(
        localBackdrop = if (activeLens) trackBackdrop else null,
        nativeChannel = if (activeLens) GlassBackdropChannel.CONTENT else GlassBackdropChannel.NONE,
        dark = dark,
        glassMode = QuartzCoreGlassMode.LIFTED_THUMB,
        shape = CircleShape,
        tint = Color.Transparent,
        fallback = Color.White.copy(alpha = disabledScale),
        rim = Color.Transparent,
        blurRadius = 2.dp,
        refraction = 0.50f + lift * 0.30f,
        elevation = 3.dp,
        lensStrength = lensStrength,
        isMoving = isMoving,
        compositeNativeBehindLocal = true,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .liquidLensLayout {
            computeLiquidLensFrame(
              centerX = thumbCenterX,
              centerY = thumbCenterY,
              baseWidth = thumbWidthPx,
              baseHeight = thumbHeightPx,
              lift = visualLift,
              liftWidthAdd = thumbWidthPx * 0.667f,
              liftHeightAdd = thumbHeightPx * 0.667f,
              stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
            )
          },
      ) {}
    }
  }
}

internal data class GlassVerticalSegmentItem(
  val label: String,
  val subtitle: String? = null,
  val badge: String? = null,
  val icon: String? = null,
)

internal fun parseGlassVerticalSegmentItems(
  raw: List<Map<String, Any?>>?,
): List<GlassVerticalSegmentItem> {
  if (raw.isNullOrEmpty()) return emptyList()
  return raw.map { entry ->
    GlassVerticalSegmentItem(
      label = (entry["label"] as? String).orEmpty(),
      subtitle = (entry["subtitle"] as? String)?.takeIf { it.isNotBlank() },
      badge = (entry["badge"] as? String)?.takeIf { it.isNotBlank() },
      icon = (entry["icon"] as? String)?.takeIf { it.isNotBlank() },
    )
  }
}

internal fun resolveGlassControlIconRes(iconKey: String?): Int? = when (iconKey) {
  "github" -> R.drawable.t3_github
  "pullRequests" -> R.drawable.t3_pull_requests
  "issues" -> R.drawable.t3_issues
  "machines" -> R.drawable.t3_machines
  "usage" -> R.drawable.t3_usage
  "workflows" -> R.drawable.t3_workflows
  "chats" -> R.drawable.t3_chats
  "settings" -> R.drawable.t3_settings
  "overview" -> R.drawable.t3_sec_overview
  "folder" -> R.drawable.t3_sec_folder
  "star" -> R.drawable.t3_sec_star
  "pin" -> R.drawable.t3_sec_pin
  "widgets" -> R.drawable.t3_sec_widgets
  "tokens" -> R.drawable.t3_sec_tokens
  "clock" -> R.drawable.t3_sec_clock
  "system" -> R.drawable.t3_sec_system
  "needsYou" -> R.drawable.t3_sec_needs_you
  "bolt" -> R.drawable.t3_sec_bolt
  else -> null
}

/** Native Glisse segmented control with press-and-drag morphing refracting glass pill. */
class T3GlassSegmentedControlView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  var labels by mutableStateOf<List<String>>(emptyList())
  var icons by mutableStateOf<List<String>>(emptyList())
  var selectedIndex by mutableIntStateOf(0)
  var dark by mutableStateOf(true)
  var nested by mutableStateOf(false)
  var accentColor by mutableIntStateOf(0)
  private val onSegmentSelect by EventDispatcher()

  init {
    clipChildren = false
    clipToPadding = false
    addGlassComposeContent(isDarkProvider = { dark }) {
      GlassSegmentedComposable(
        labels = labels,
        icons = icons,
        selected = selectedIndex,
        dark = dark,
        nested = nested,
        accentColor = accentColor,
        onSelect = { index -> onSegmentSelect(mapOf("index" to index)) },
      )
    }
  }
}

private const val SEGMENT_HOLD_TO_SCRUB_MS = 80L
private const val SEGMENT_INACTIVE_HOLD_TO_SCRUB_MS = 140L
private const val SEGMENT_PENDING_RELEASE_TIMEOUT_MS = 2_000L
private const val VERTICAL_SEGMENT_DEFAULT_ROW_HEIGHT_DP = 56f
private const val VERTICAL_SEGMENT_CARD_PAD_V_DP = 6f
private const val VERTICAL_SEGMENT_PILL_INSET_H_DP = 6f

@Composable
private fun GlassSegmentedComposable(
  labels: List<String>,
  icons: List<String>,
  selected: Int,
  dark: Boolean,
  nested: Boolean,
  accentColor: Int,
  onSelect: (Int) -> Unit,
) {
  if (labels.isEmpty()) return
  val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
  val density = LocalDensity.current
  val appSpeed = T3GlassRuntimeState.animationSpeed
  val systemScale = LocalGlassSystemDurationScale.current
  val speed = AppAnimationSpeed.compensateSystemScale(appSpeed, systemScale)
  val reduceMotion = LocalGlassReduceMotion.current
  val hostView = LocalView.current
  val haptic by rememberUpdatedState(LocalHapticFeedback.current)
  val selectedIndex = selected.coerceIn(labels.indices)
  val latestLabels by rememberUpdatedState(labels)
  val latestSelected by rememberUpdatedState(selectedIndex)
  val latestSelect by rememberUpdatedState(onSelect)
  val lensBackdrop = rememberComposeGlassBackdrop()
  var dragPosition by remember { mutableStateOf<Float?>(null) }
  var releaseStartPosition by remember { mutableStateOf<Float?>(null) }
  var releaseVelocitySlots by remember { mutableFloatStateOf(0f) }
  var pendingRelease by remember { mutableStateOf<GlassSegmentPendingRelease?>(null) }
  var activeSegmentPressed by remember { mutableStateOf(false) }
  var dragSpeedSlotsPerSec by remember { mutableFloatStateOf(0f) }
  val dragVelocity = remember { GlassDragVelocityEstimator() }
  val lifted = activeSegmentPressed || dragPosition != null
  GlassLiftHaptics(lifted)

  val activePending = reconcileGlassSegmentPendingRelease(
    pending = pendingRelease,
    selectedIndex = selectedIndex,
    segmentCount = labels.size,
  )
  val effectiveSelected = activePending?.targetIndex ?: selectedIndex
  val animPosition = remember { Animatable(selectedIndex.toFloat()) }
  val isDragging = dragPosition != null
  val settleTarget = effectiveSelected.toFloat()

  fun commitSegmentSelection(targetIndex: Int, playHaptic: Boolean) {
    val count = latestLabels.size
    if (count <= 0) return
    val clamped = targetIndex.coerceIn(0, count - 1)
    val current = latestSelected
    val shown = reconcileGlassSegmentPendingRelease(pendingRelease, current, count)?.targetIndex ?: current
    if (playHaptic && clamped != shown) GlobalGlassHaptics.gate.performOnCompose(haptic)
    pendingRelease =
      if (clamped == current) null else GlassSegmentPendingRelease(targetIndex = clamped, baseSelectedIndex = current)
    // `current` can still be an earlier tap's commit, so every tap is reported: the last one wins.
    latestSelect(clamped)
  }

  LaunchedEffect(isDragging, settleTarget, speed, reduceMotion) {
    if (isDragging) {
      snapshotFlow { dragPosition }
        .collect { pos ->
          if (pos != null) {
            animPosition.snapTo(pos)
          }
        }
    } else {
      val initialVelocity = releaseVelocitySlots
      releaseVelocitySlots = 0f
      releaseStartPosition?.let { start ->
        releaseStartPosition = null
        animPosition.snapTo(start)
      }
      if (reduceMotion) {
        animPosition.snapTo(settleTarget)
      } else {
        animPosition.animateTo(
          targetValue = settleTarget,
          animationSpec = spring(
            dampingRatio = 0.80f,
            stiffness = AppAnimationSpeed.compensatedStiffness(900f, appSpeed, systemScale),
          ),
          initialVelocity = AppAnimationSpeed.compensatedVelocity(initialVelocity, systemScale),
        )
      }
    }
  }

  LaunchedEffect(isDragging) {
    if (!isDragging) {
      dragSpeedSlotsPerSec = 0f
      return@LaunchedEffect
    }
    while (true) {
      withFrameMillis {
        dragSpeedSlotsPerSec = abs(dragVelocity.currentVelocity(SystemClock.uptimeMillis()))
      }
    }
  }

  val settledPosition = animPosition.value
  LaunchedEffect(pendingRelease, activePending, isDragging) {
    if (pendingRelease != null && activePending == null) {
      pendingRelease = null
    } else if (activePending != null && !isDragging) {
      // Hold the released segment through slow JS commits; revert only if React never accepts it.
      delay(SEGMENT_PENDING_RELEASE_TIMEOUT_MS)
      pendingRelease = null
    }
  }

  val logical = resolveGlassTabLogicalPosition(
    dragPosition = dragPosition,
    releasedTab = activePending?.targetIndex,
    externalPager = null,
    animatedPosition = settledPosition,
    tabCount = labels.size,
  )
  val latestLogical by rememberUpdatedState(logical)
  val lift by animateFloatAsState(
    targetValue = if (lifted) 1f else 0f,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.80f, stiffness = AppAnimationSpeed.compensatedStiffness(1600f, appSpeed, systemScale))
    },
    label = "seg_lift",
  )

  val measuredSpans = remember(labels.size) {
    mutableStateListOf<GlassPillSpan?>().apply {
      repeat(labels.size) { add(null) }
    }
  }

  BoxWithConstraints(
    Modifier
      .fillMaxWidth()
      .height(48.dp)
      .selectableGroup()
      .pointerInput(labels.size, rtl) {
        awaitEachGesture {
          val down = awaitFirstDown(requireUnconsumed = false)
          if (latestLabels.isEmpty()) return@awaitEachGesture
          // Claim the touch at once: one fast move event is enough for the page swipe to take it.
          hostView.parent?.requestDisallowInterceptTouchEvent(true)
          val inset = 2.dp.toPx()
          fun fingerSegmentPos(x: Float): Float {
            val trackWidth = (size.width - 2f * inset).coerceAtLeast(1f)
            return glassTabPosition(x - inset, trackWidth, latestLabels.size, rtl)
          }
          var currentFingerPos = fingerSegmentPos(down.position.x)
          val tappedIdx = currentFingerPos.roundToInt().coerceIn(0, latestLabels.lastIndex)
          val startedOnActive = shouldGrabActiveGlassTab(currentFingerPos, latestLogical)
          var grabOffset = 0f
          var isScrubbing = false
          var hasMovedHorizontally = false
          var lastHapticIndex = resolveGlassTabHighlightIndex(latestLogical, latestLabels.size)
          fun applyScrubPosition(fingerPos: Float, offset: Float) {
            val nextPos = glassTabClampedDragPosition(fingerPos, offset, latestLabels.size)
            dragPosition = nextPos
            dragSpeedSlotsPerSec = abs(dragVelocity.addSample(nextPos, SystemClock.uptimeMillis()))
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
                grabOffset = if (startedOnActive) latestLogical - currentFingerPos else 0f
                val startPos = if (!startedOnActive && !hasMovedHorizontally) {
                  tappedIdx.toFloat()
                } else {
                  glassTabClampedDragPosition(currentFingerPos, grabOffset, latestLabels.size)
                }
                dragVelocity.reset(startPos, SystemClock.uptimeMillis())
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
                    val velSlots = dragVelocity.currentVelocity(SystemClock.uptimeMillis())
                    releaseStartPosition = finalPos
                    releaseVelocitySlots = velSlots.coerceIn(-18f, 18f)
                    resolveGlassSegmentReleaseTarget(finalPos, velSlots, latestLabels.size)
                  } else {
                    tappedIdx
                  }
                  commitSegmentSelection(finalIdx, playHaptic = !isScrubbing)
                  dragPosition = null
                  activeSegmentPressed = false
                }
                break
              }
              val previousFingerPos = currentFingerPos
              currentFingerPos = fingerSegmentPos(change.position.x)
              val dx = abs(change.position.x - down.position.x)
              val dy = abs(change.position.y - down.position.y)
              if (dx > 2.dp.toPx()) {
                hasMovedHorizontally = true
              }
              if (!isScrubbing && dy > viewConfiguration.touchSlop && dy > dx) {
                break
              }
              val startScrubThreshold =
                if (startedOnActive) 2.dp.toPx() else viewConfiguration.touchSlop * 0.45f
              if (!isScrubbing && dx > startScrubThreshold && (startedOnActive || dx > dy)) {
                isScrubbing = true
                grabOffset = if (startedOnActive) latestLogical - previousFingerPos else 0f
                dragVelocity.clear()
              }
              if (isScrubbing) {
                change.consume()
                grabOffset = fadeGlassTabGrabOffset(
                  grabOffset,
                  previousFingerPos,
                  currentFingerPos,
                  latestLabels.size,
                )
                applyScrubPosition(currentFingerPos, grabOffset)
              }
            }
          } finally {
            hostView.parent?.requestDisallowInterceptTouchEvent(false)
            activeSegmentPressed = false
            dragPosition = null
            dragVelocity.clear()
          }
        }
      },
  ) {
    if (maxWidth <= 8.dp) return@BoxWithConstraints
    val segmentMaxWidth = maxWidth
    val cell = ((maxWidth - 4.dp) / labels.size).coerceAtLeast(4.dp)
    val cellDp = cell.value
    val insetPx = with(density) { 2.dp.toPx() }
    val cellPx = with(density) { cell.toPx() }
    val pillBaseHeightPx = with(density) { 32.dp.toPx() }
    val controlHeightPx = with(density) { 48.dp.toPx() }
    val liftWidthAddPx = with(density) { 20.dp.toPx() }
    val liftHeightAddPx = with(density) { 14.dp.toPx() }

    val slotSpans = List(labels.size) { index ->
      measuredSpans.getOrNull(index) ?: run {
        val visualIdx = if (rtl) labels.lastIndex - index else index
        GlassPillSpan(left = insetPx + cellPx * visualIdx, width = cellPx)
      }
    }
    val pillSpan = interpolateGlassPillSpan(logical, slotSpans)

    val liveSpeedDpPerSec = if (isDragging) {
      dragSpeedSlotsPerSec * cellDp
    } else {
      abs(animPosition.velocity) * cellDp
    }
    val targetStretch = computeGlassStretchFromVelocity(
      velocityDpPerSec = liveSpeedDpPerSec,
      maxStretch = 0.18f,
      velocityReferenceDpPerSec = 1050f,
      reduceMotion = reduceMotion,
    )
    val stretchScaleX by animateFloatAsState(
      targetValue = targetStretch.scaleX,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
      },
      label = "seg_stretch_x",
    )
    val stretchScaleY by animateFloatAsState(
      targetValue = targetStretch.scaleY,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
      },
      label = "seg_stretch_y",
    )
    val travelLens by animateFloatAsState(
      targetValue = computeTravelLensActivity(
        velocityDpPerSec = liveSpeedDpPerSec,
        activationVelocityDpPerSec = 680f,
        maxActivity = 0.80f,
        reduceMotion = reduceMotion,
      ),
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.84f, stiffness = AppAnimationSpeed.compensatedStiffness(1400f, appSpeed, systemScale))
      },
      label = "seg_travel_lens",
    )

    val lensStrength = max(lift, travelLens).coerceIn(0f, 1f)
    val activeLens = lensStrength > 0.005f
    val backingAlpha = (1f - lensStrength).coerceIn(0f, 1f)
    val isMoving = isDragging ||
      animPosition.isRunning ||
      abs(stretchScaleX - 1f) > 0.003f ||
      (lift > 0.005f && lift < 0.995f) ||
      travelLens > 0.005f
    val visualLift = max(lift, travelLens * 0.38f)

    val foreground = if (dark) Color.White else Color.Black
    val hasAccent = accentColor != 0
    val activeForeground = if (hasAccent) Color(accentColor) else foreground
    val restingForeground = if (hasAccent) foreground.copy(alpha = 0.80f) else foreground
    val trackFallback = if (nested) {
      if (dark) Color.White.copy(alpha = 0.08f) else Color.Black.copy(alpha = 0.06f)
    } else {
      if (dark) Color(0xFF202430).copy(alpha = 0.72f) else Color(0xFFE9E9EE).copy(alpha = 0.84f)
    }
    val highlightedIndex = resolveGlassTabHighlightIndex(logical, labels.size)
    val trackChannel = if (nested) GlassBackdropChannel.NONE else GlassBackdropChannel.CONTENT

    Box(
      Modifier
        .fillMaxSize()
        .composeGlassBackdropSource(lensBackdrop, active = activeLens),
    ) {
      ComposeGlassSurface(
        tuningGroup = GlassSurfaceGroup.NAVIGATION,
        nativeChannel = trackChannel,
        enclosingLocalBackdrop = lensBackdrop,
        dark = dark,
        glassMode = QuartzCoreGlassMode.REGULAR,
        shape = CircleShape,
        tint = Color.Transparent,
        fallback = trackFallback,
        rim = Color.Transparent,
        modifier = Modifier.fillMaxWidth().height(36.dp).align(Alignment.Center),
        blurRadius = 6.dp,
        refraction = 0.22f,
        shaderRimShine = 0.20f,
        elevation = 0.dp,
      ) {}
      if (backingAlpha > 0.005f) {
        // Non-refracting resting pill dissolves smoothly as the foreground lens materializes (zero pop).
        ComposeGlassSurface(
          tuningGroup = GlassSurfaceGroup.NAVIGATION,
          nativeChannel = GlassBackdropChannel.NONE,
          dark = dark,
          shape = CircleShape,
          tint = Color.Transparent,
          fallback = if (dark) Color.White.copy(alpha = 0.16f) else Color.White,
          rim = Color.Transparent,
          blurRadius = 0.dp,
          refraction = 0f,
          shaderRimShine = 0f,
          elevation = if (dark) 0.dp else 2.dp * backingAlpha,
          lensStrength = 0f,
          modifier = Modifier
            .align(AbsoluteAlignment.TopLeft)
            .liquidLensLayout {
              computeLiquidLensFrame(
                centerX = pillSpan.center,
                centerY = controlHeightPx * 0.5f,
                baseWidth = pillSpan.width.coerceAtLeast(1f),
                baseHeight = pillBaseHeightPx,
                lift = 0f,
                stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
              )
            }
            .graphicsLayer { alpha = backingAlpha },
        ) {}
      }
      Row(Modifier.fillMaxSize().padding(horizontal = 2.dp)) {
        labels.forEachIndexed { index, label ->
          val highlighted = index == highlightedIndex
          val proximity = (1f - abs(logical - index)).coerceIn(0f, 1f)
          val contentColor = if (hasAccent) {
            lerp(restingForeground, activeForeground, proximity)
          } else {
            foreground
          }
          val iconRes = resolveGlassControlIconRes(icons.getOrNull(index))
          val narrowFourIconLayout = labels.size >= 4 && segmentMaxWidth < 360.dp
          Box(
            Modifier
              .weight(1f)
              .fillMaxHeight()
              .onPlaced { coords ->
                val width = coords.size.width.toFloat()
                if (width > 0f && index < measuredSpans.size) {
                  val span = GlassPillSpan(left = insetPx + coords.positionInParent().x, width = width)
                  if (measuredSpans[index] != span) {
                    measuredSpans[index] = span
                  }
                }
              }
              .semantics(mergeDescendants = true) {
                role = Role.Tab
                this.selected = index == effectiveSelected
                contentDescription = label
                onClick {
                  commitSegmentSelection(index, playHaptic = false)
                  true
                }
              },
            contentAlignment = Alignment.Center,
          ) {
            if (iconRes != null && narrowFourIconLayout) {
              Icon(
                painter = painterResource(iconRes),
                contentDescription = null,
                tint = contentColor,
                modifier = Modifier.size(18.dp),
              )
            } else {
              Row(
                modifier = Modifier.padding(horizontal = if (iconRes != null) 4.dp else 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(if (iconRes != null) 4.dp else 0.dp),
              ) {
                if (iconRes != null) {
                  Icon(
                    painter = painterResource(iconRes),
                    contentDescription = null,
                    tint = contentColor,
                    modifier = Modifier.size(15.dp),
                  )
                }
                Text(
                  text = label,
                  color = contentColor,
                  fontSize = if (iconRes != null) 12.sp else 13.sp,
                  lineHeight = if (iconRes != null) 16.sp else 17.sp,
                  fontWeight = if (highlighted) FontWeight.SemiBold else FontWeight.Medium,
                  maxLines = 1,
                  softWrap = false,
                  overflow = TextOverflow.Ellipsis,
                )
              }
            }
          }
        }
      }
    }
    if (activeLens) {
      ComposeGlassSurface(
        tuningGroup = GlassSurfaceGroup.NAVIGATION,
        localBackdrop = lensBackdrop,
        nativeChannel = trackChannel,
        compositeNativeBehindLocal = false,
        dark = dark,
        glassMode = QuartzCoreGlassMode.LIFTED_LENS,
        shape = CircleShape,
        tint = Color.Transparent,
        fallback = Color.White.copy(alpha = (if (dark) 0.16f else 0.22f) * lensStrength),
        rim = Color.Transparent,
        blurRadius = 0.1.dp,
        refraction = 0.55f,
        shaderRimShine = 0.32f,
        elevation = visualLift.dp * if (dark) 3 else 5,
        lensStrength = lensStrength,
        isMoving = isMoving,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .liquidLensLayout {
            computeLiquidLensFrame(
              centerX = pillSpan.center,
              centerY = controlHeightPx * 0.5f,
              baseWidth = pillSpan.width.coerceAtLeast(1f),
              baseHeight = pillBaseHeightPx,
              lift = visualLift,
              liftWidthAdd = liftWidthAddPx,
              liftHeightAdd = liftHeightAddPx,
              stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
            )
          },
      ) {}
    }
  }
}

/** Native vertical Liquid Glass section scrubber with scroll-safe press-and-hold 1:1 lens drag. */
class T3GlassVerticalSegmentedControlView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  internal var items by mutableStateOf<List<GlassVerticalSegmentItem>>(emptyList())
  var selectedIndex by mutableIntStateOf(0)
  var dark by mutableStateOf(true)
  var accentColor by mutableIntStateOf(0)
  var rowHeightDp by mutableFloatStateOf(VERTICAL_SEGMENT_DEFAULT_ROW_HEIGHT_DP)
  private val onSegmentSelect by EventDispatcher()

  init {
    clipChildren = false
    clipToPadding = false
    addGlassComposeContent(isDarkProvider = { dark }) {
      GlassVerticalSegmentedComposable(
        items = items,
        selected = selectedIndex,
        dark = dark,
        accentColor = accentColor,
        rowHeightDp = rowHeightDp,
        onSelect = { index -> onSegmentSelect(mapOf("index" to index)) },
      )
    }
  }
}

@Composable
private fun GlassVerticalSegmentedComposable(
  items: List<GlassVerticalSegmentItem>,
  selected: Int,
  dark: Boolean,
  accentColor: Int,
  rowHeightDp: Float,
  onSelect: (Int) -> Unit,
) {
  if (items.isEmpty()) return
  val density = LocalDensity.current
  val appSpeed = T3GlassRuntimeState.animationSpeed
  val systemScale = LocalGlassSystemDurationScale.current
  val speed = AppAnimationSpeed.compensateSystemScale(appSpeed, systemScale)
  val reduceMotion = LocalGlassReduceMotion.current
  val hostView = LocalView.current
  val haptic by rememberUpdatedState(LocalHapticFeedback.current)
  val selectedIndex = selected.coerceIn(items.indices)
  val latestItems by rememberUpdatedState(items)
  val latestSelected by rememberUpdatedState(selectedIndex)
  val latestSelect by rememberUpdatedState(onSelect)
  val lensBackdrop = rememberComposeGlassBackdrop()
  var dragPosition by remember { mutableStateOf<Float?>(null) }
  var releaseStartPosition by remember { mutableStateOf<Float?>(null) }
  var releaseVelocitySlots by remember { mutableFloatStateOf(0f) }
  var pendingRelease by remember { mutableStateOf<GlassSegmentPendingRelease?>(null) }
  var activeSegmentPressed by remember { mutableStateOf(false) }
  var dragSpeedSlotsPerSec by remember { mutableFloatStateOf(0f) }
  val dragVelocity = remember { GlassDragVelocityEstimator() }
  val lifted = activeSegmentPressed || dragPosition != null
  GlassLiftHaptics(lifted)

  val activePending = reconcileGlassSegmentPendingRelease(
    pending = pendingRelease,
    selectedIndex = selectedIndex,
    segmentCount = items.size,
  )
  val effectiveSelected = activePending?.targetIndex ?: selectedIndex
  val animPosition = remember { Animatable(selectedIndex.toFloat()) }
  val isDragging = dragPosition != null
  val settleTarget = effectiveSelected.toFloat()

  fun commitSegmentSelection(targetIndex: Int, playHaptic: Boolean) {
    val count = latestItems.size
    if (count <= 0) return
    val clamped = targetIndex.coerceIn(0, count - 1)
    val current = latestSelected
    val shown = reconcileGlassSegmentPendingRelease(pendingRelease, current, count)?.targetIndex ?: current
    if (playHaptic && clamped != shown) GlobalGlassHaptics.gate.performOnCompose(haptic)
    pendingRelease =
      if (clamped == current) null else GlassSegmentPendingRelease(targetIndex = clamped, baseSelectedIndex = current)
    latestSelect(clamped)
  }

  LaunchedEffect(isDragging, settleTarget, speed, reduceMotion) {
    if (isDragging) {
      snapshotFlow { dragPosition }
        .collect { pos ->
          if (pos != null) {
            animPosition.snapTo(pos)
          }
        }
    } else {
      val initialVelocity = releaseVelocitySlots
      releaseVelocitySlots = 0f
      releaseStartPosition?.let { start ->
        releaseStartPosition = null
        animPosition.snapTo(start)
      }
      if (reduceMotion) {
        animPosition.snapTo(settleTarget)
      } else {
        animPosition.animateTo(
          targetValue = settleTarget,
          animationSpec = spring(
            dampingRatio = 0.80f,
            stiffness = AppAnimationSpeed.compensatedStiffness(900f, appSpeed, systemScale),
          ),
          initialVelocity = AppAnimationSpeed.compensatedVelocity(initialVelocity, systemScale),
        )
      }
    }
  }

  LaunchedEffect(isDragging) {
    if (!isDragging) {
      dragSpeedSlotsPerSec = 0f
      return@LaunchedEffect
    }
    while (true) {
      withFrameMillis {
        dragSpeedSlotsPerSec = abs(dragVelocity.currentVelocity(SystemClock.uptimeMillis()))
      }
    }
  }

  val settledPosition = animPosition.value
  LaunchedEffect(pendingRelease, activePending, isDragging) {
    if (pendingRelease != null && activePending == null) {
      pendingRelease = null
    } else if (activePending != null && !isDragging) {
      delay(SEGMENT_PENDING_RELEASE_TIMEOUT_MS)
      pendingRelease = null
    }
  }

  val logical = resolveGlassTabLogicalPosition(
    dragPosition = dragPosition,
    releasedTab = activePending?.targetIndex,
    externalPager = null,
    animatedPosition = settledPosition,
    tabCount = items.size,
  )
  val latestLogical by rememberUpdatedState(logical)
  val lift by animateFloatAsState(
    targetValue = if (lifted) 1f else 0f,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.80f, stiffness = AppAnimationSpeed.compensatedStiffness(1600f, appSpeed, systemScale))
    },
    label = "vseg_lift",
  )

  val measuredSpans = remember(items.size) {
    mutableStateListOf<GlassPillSpan?>().apply {
      repeat(items.size) { add(null) }
    }
  }
  val safeRowHeightDp = if (rowHeightDp.isFinite()) {
    rowHeightDp.coerceIn(44f, 88f)
  } else {
    VERTICAL_SEGMENT_DEFAULT_ROW_HEIGHT_DP
  }

  BoxWithConstraints(
    Modifier
      .fillMaxSize()
      .selectableGroup()
      .pointerInput(items.size) {
        awaitEachGesture {
          val down = awaitFirstDown(requireUnconsumed = false)
          if (latestItems.isEmpty()) return@awaitEachGesture
          val topInset = VERTICAL_SEGMENT_CARD_PAD_V_DP.dp.toPx()
          fun fingerSegmentPos(y: Float): Float {
            val trackHeight = (size.height - 2f * topInset).coerceAtLeast(1f)
            return glassTabPosition(y - topInset, trackHeight, latestItems.size, rtl = false)
          }
          var currentFingerPos = fingerSegmentPos(down.position.y)
          val tappedIdx = currentFingerPos.roundToInt().coerceIn(0, latestItems.lastIndex)
          val startedOnActive = shouldGrabActiveGlassTab(currentFingerPos, latestLogical)
          var grabOffset = 0f
          var isScrubbing = false
          var hasMovedVertically = false
          var lastHapticIndex = resolveGlassTabHighlightIndex(latestLogical, latestItems.size)
          var disallowedParent = false
          fun claimParentScroll() {
            if (!disallowedParent) {
              disallowedParent = true
              hostView.parent?.requestDisallowInterceptTouchEvent(true)
            }
          }
          fun applyScrubPosition(fingerPos: Float, offset: Float) {
            val nextPos = glassTabClampedDragPosition(fingerPos, offset, latestItems.size)
            dragPosition = nextPos
            dragSpeedSlotsPerSec = abs(dragVelocity.addSample(nextPos, SystemClock.uptimeMillis()))
            val nextHighlight = resolveGlassTabHighlightIndex(nextPos, latestItems.size)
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
                // Hold elapsed without scrolling: claim ScrollView and lift the glass lens onto this row.
                claimParentScroll()
                isScrubbing = true
                grabOffset = if (startedOnActive) latestLogical - currentFingerPos else 0f
                val startPos = if (!startedOnActive && !hasMovedVertically) {
                  tappedIdx.toFloat()
                } else {
                  glassTabClampedDragPosition(currentFingerPos, grabOffset, latestItems.size)
                }
                if (!startedOnActive) {
                  lastHapticIndex = resolveGlassTabHighlightIndex(startPos, latestItems.size)
                  GlobalGlassHaptics.gate.performOnCompose(haptic)
                }
                dragVelocity.reset(startPos, SystemClock.uptimeMillis())
                applyScrubPosition(
                  if (!startedOnActive && !hasMovedVertically) tappedIdx.toFloat() else currentFingerPos,
                  grabOffset,
                )
                continue
              }
              val change = event.changes.firstOrNull { it.id == down.id } ?: event.changes.firstOrNull()
              if (change == null || !change.pressed) {
                val wasReleased = change != null && !change.isConsumed
                if (wasReleased) {
                  val finalIdx = if (isScrubbing) {
                    val finalPos = dragPosition ?: fingerSegmentPos(change.position.y)
                    val velSlots = dragVelocity.currentVelocity(SystemClock.uptimeMillis())
                    releaseStartPosition = finalPos
                    releaseVelocitySlots = velSlots.coerceIn(-18f, 18f)
                    resolveGlassSegmentReleaseTarget(finalPos, velSlots, latestItems.size)
                  } else {
                    tappedIdx
                  }
                  commitSegmentSelection(finalIdx, playHaptic = !isScrubbing)
                  dragPosition = null
                  activeSegmentPressed = false
                }
                break
              }
              if (change.isConsumed && !isScrubbing) {
                break
              }
              val previousFingerPos = currentFingerPos
              currentFingerPos = fingerSegmentPos(change.position.y)
              val dx = abs(change.position.x - down.position.x)
              val dy = abs(change.position.y - down.position.y)
              if (dy > 2.dp.toPx()) {
                hasMovedVertically = true
              }
              if (!isScrubbing) {
                if (startedOnActive) {
                  if (dy > 2.dp.toPx() && dy >= dx) {
                    claimParentScroll()
                    isScrubbing = true
                    grabOffset = latestLogical - previousFingerPos
                    dragVelocity.reset(
                      glassTabClampedDragPosition(previousFingerPos, grabOffset, latestItems.size),
                      SystemClock.uptimeMillis(),
                    )
                  } else if (dx > viewConfiguration.touchSlop && dx > dy * 1.5f) {
                    break
                  }
                } else if (dy > viewConfiguration.touchSlop || dx > viewConfiguration.touchSlop) {
                  // Yield cleanly to the hosting ScrollView when dragging vertically from an inactive row.
                  break
                }
              }
              if (isScrubbing) {
                change.consume()
                grabOffset = fadeGlassTabGrabOffset(
                  grabOffset,
                  previousFingerPos,
                  currentFingerPos,
                  latestItems.size,
                )
                applyScrubPosition(currentFingerPos, grabOffset)
              }
            }
          } finally {
            if (disallowedParent) {
              hostView.parent?.requestDisallowInterceptTouchEvent(false)
            }
            activeSegmentPressed = false
            dragPosition = null
            dragVelocity.clear()
          }
        }
      },
  ) {
    if (maxWidth <= 12.dp || maxHeight <= 12.dp) return@BoxWithConstraints
    val topInsetPx = with(density) { VERTICAL_SEGMENT_CARD_PAD_V_DP.dp.toPx() }
    val pillInsetHPx = with(density) { VERTICAL_SEGMENT_PILL_INSET_H_DP.dp.toPx() }
    val maxWidthPx = with(density) { maxWidth.toPx() }
    val rowHeight = safeRowHeightDp.dp
    val rowHeightPx = with(density) { rowHeight.toPx() }
    val pillBaseWidthPx = (maxWidthPx - 2f * pillInsetHPx).coerceAtLeast(1f)
    val pillCenterX = maxWidthPx * 0.5f
    val pillVerticalGapPx = with(density) { 4.dp.toPx() }
    val liftWidthAddPx = with(density) { 12.dp.toPx() }
    val liftHeightAddPx = with(density) { 12.dp.toPx() }

    val slotSpans = List(items.size) { index ->
      measuredSpans.getOrNull(index) ?: GlassPillSpan(
        left = topInsetPx + rowHeightPx * index,
        width = rowHeightPx,
      )
    }
    val pillSpan = interpolateGlassPillSpan(logical, slotSpans)
    val pillBaseHeightPx = (pillSpan.width - pillVerticalGapPx).coerceAtLeast(1f)

    val liveSpeedDpPerSec = if (isDragging) {
      dragSpeedSlotsPerSec * safeRowHeightDp
    } else {
      abs(animPosition.velocity) * safeRowHeightDp
    }
    val targetStretch = computeGlassStretchFromVelocity(
      velocityDpPerSec = liveSpeedDpPerSec,
      maxStretch = 0.16f,
      velocityReferenceDpPerSec = 1050f,
      reduceMotion = reduceMotion,
    ).transposed()
    val stretchScaleX by animateFloatAsState(
      targetValue = targetStretch.scaleX,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
      },
      label = "vseg_stretch_x",
    )
    val stretchScaleY by animateFloatAsState(
      targetValue = targetStretch.scaleY,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
      },
      label = "vseg_stretch_y",
    )
    val travelLens by animateFloatAsState(
      targetValue = computeTravelLensActivity(
        velocityDpPerSec = liveSpeedDpPerSec,
        activationVelocityDpPerSec = 650f,
        maxActivity = 0.80f,
        reduceMotion = reduceMotion,
      ),
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.84f, stiffness = AppAnimationSpeed.compensatedStiffness(1400f, appSpeed, systemScale))
      },
      label = "vseg_travel_lens",
    )

    val lensStrength = max(lift, travelLens).coerceIn(0f, 1f)
    val activeLens = lensStrength > 0.005f
    val backingAlpha = (1f - lensStrength).coerceIn(0f, 1f)
    val isMoving = isDragging ||
      animPosition.isRunning ||
      abs(stretchScaleY - 1f) > 0.003f ||
      abs(stretchScaleX - 1f) > 0.003f ||
      (lift > 0.005f && lift < 0.995f) ||
      travelLens > 0.005f
    val visualLift = max(lift, travelLens * 0.38f)

    val foreground = if (dark) Color.White else Color(0xFF111114)
    val mutedForeground = if (dark) Color.White.copy(alpha = 0.68f) else Color(0xFF111114).copy(alpha = 0.60f)
    val activeAccent = if (accentColor != 0) Color(accentColor) else Color(if (dark) 0xFF6E9BFF else 0xFF2F6BFF)
    val separatorColor = if (dark) Color.White.copy(alpha = 0.08f) else Color(0xFF111114).copy(alpha = 0.08f)
    val highlightedIndex = resolveGlassTabHighlightIndex(logical, items.size)
    val cardShape = RoundedCornerShape(22.dp)
    val pillShape = RoundedCornerShape(16.dp)

    Box(
      Modifier
        .fillMaxSize()
        .composeGlassBackdropSource(lensBackdrop, active = activeLens),
    ) {
      ComposeGlassSurface(
        tuningGroup = GlassSurfaceGroup.CONTAINERS,
        nativeChannel = GlassBackdropChannel.WALLPAPER,
        enclosingLocalBackdrop = lensBackdrop,
        dark = dark,
        glassMode = QuartzCoreGlassMode.REGULAR,
        shape = cardShape,
        tint = Color.Transparent,
        fallback = if (dark) Color(0xFF181C28).copy(alpha = 0.78f) else Color(0xFFF4F7FC).copy(alpha = 0.90f),
        rim = Color.Transparent,
        modifier = Modifier.fillMaxSize(),
        blurRadius = 16.dp,
        refraction = 0.18f,
        shaderRimShine = 0.14f,
        elevation = if (dark) 0.dp else 1.dp,
      ) {}
      if (backingAlpha > 0.005f) {
        ComposeGlassSurface(
          tuningGroup = GlassSurfaceGroup.NAVIGATION,
          nativeChannel = GlassBackdropChannel.NONE,
          dark = dark,
          shape = pillShape,
          tint = Color.Transparent,
          fallback = activeAccent.copy(alpha = if (dark) 0.24f else 0.14f),
          rim = Color.Transparent,
          blurRadius = 0.dp,
          refraction = 0f,
          shaderRimShine = 0f,
          elevation = 0.dp,
          lensStrength = 0f,
          modifier = Modifier
            .align(AbsoluteAlignment.TopLeft)
            .liquidLensLayout {
              computeLiquidLensFrame(
                centerX = pillCenterX,
                centerY = pillSpan.center,
                baseWidth = pillBaseWidthPx,
                baseHeight = pillBaseHeightPx,
                lift = 0f,
                stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
              )
            }
            .graphicsLayer { alpha = backingAlpha },
        ) {}
      }
      Column(Modifier.fillMaxSize().padding(vertical = VERTICAL_SEGMENT_CARD_PAD_V_DP.dp)) {
        items.forEachIndexed { index, item ->
          val highlighted = index == highlightedIndex
          val proximity = (1f - abs(logical - index)).coerceIn(0f, 1f)
          val iconBg = lerp(
            if (dark) Color.White.copy(alpha = 0.08f) else Color(0xFF111114).copy(alpha = 0.06f),
            activeAccent.copy(alpha = if (dark) 0.42f else 0.20f),
            proximity,
          )
          val iconTint = lerp(
            if (dark) Color.White.copy(alpha = 0.72f) else Color(0xFF111114).copy(alpha = 0.66f),
            if (dark) Color.White else activeAccent,
            proximity,
          )
          val badgeBg = lerp(
            if (dark) Color.White.copy(alpha = 0.10f) else Color(0xFF111114).copy(alpha = 0.08f),
            activeAccent.copy(alpha = if (dark) 0.30f else 0.16f),
            proximity,
          )
          val iconRes = resolveGlassControlIconRes(item.icon)
          val dividerVisible = index > 0 && index != highlightedIndex && (index - 1) != highlightedIndex

          Box(
            Modifier
              .fillMaxWidth()
              .height(rowHeight)
              .onPlaced { coords ->
                val heightPx = coords.size.height.toFloat()
                if (heightPx > 0f && index < measuredSpans.size) {
                  val span = GlassPillSpan(left = topInsetPx + coords.positionInParent().y, width = heightPx)
                  if (measuredSpans[index] != span) {
                    measuredSpans[index] = span
                  }
                }
              }
              .semantics(mergeDescendants = true) {
                role = Role.Tab
                this.selected = index == effectiveSelected
                contentDescription = listOfNotNull(item.label, item.subtitle, item.badge).joinToString(", ")
                onClick {
                  commitSegmentSelection(index, playHaptic = false)
                  true
                }
              },
          ) {
            if (dividerVisible) {
              Box(
                Modifier
                  .align(Alignment.TopCenter)
                  .fillMaxWidth()
                  .padding(start = 56.dp, end = 16.dp)
                  .height(0.5.dp)
                  .background(separatorColor),
              )
            }
            Row(
              modifier = Modifier.fillMaxSize().padding(horizontal = 16.dp),
              verticalAlignment = Alignment.CenterVertically,
              horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
              if (iconRes != null) {
                Box(
                  modifier = Modifier
                    .size(32.dp)
                    .background(iconBg, RoundedCornerShape(10.dp)),
                  contentAlignment = Alignment.Center,
                ) {
                  Icon(
                    painter = painterResource(iconRes),
                    contentDescription = null,
                    tint = iconTint,
                    modifier = Modifier.size(16.dp),
                  )
                }
              }
              Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(1.dp),
              ) {
                Text(
                  text = item.label,
                  color = foreground,
                  fontSize = 15.sp,
                  lineHeight = 20.sp,
                  fontWeight = if (highlighted) FontWeight.SemiBold else FontWeight.Medium,
                  maxLines = 1,
                  softWrap = false,
                  overflow = TextOverflow.Ellipsis,
                )
                item.subtitle?.takeIf { it.isNotEmpty() }?.let { subtitleText ->
                  Text(
                    text = subtitleText,
                    color = mutedForeground,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    fontWeight = FontWeight.Normal,
                    maxLines = 1,
                    softWrap = false,
                    overflow = TextOverflow.Ellipsis,
                  )
                }
              }
              item.badge?.takeIf { it.isNotEmpty() }?.let { badgeText ->
                Box(
                  modifier = Modifier
                    .background(badgeBg, CircleShape)
                    .padding(horizontal = 8.dp, vertical = 2.dp),
                  contentAlignment = Alignment.Center,
                ) {
                  Text(
                    text = badgeText,
                    color = foreground,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    softWrap = false,
                  )
                }
              }
            }
          }
        }
      }
    }
    if (activeLens) {
      ComposeGlassSurface(
        tuningGroup = GlassSurfaceGroup.NAVIGATION,
        localBackdrop = lensBackdrop,
        nativeChannel = GlassBackdropChannel.WALLPAPER,
        compositeNativeBehindLocal = false,
        dark = dark,
        glassMode = QuartzCoreGlassMode.LIFTED_LENS,
        shape = pillShape,
        tint = Color.Transparent,
        fallback = Color.White.copy(alpha = (if (dark) 0.16f else 0.22f) * lensStrength),
        rim = Color.Transparent,
        blurRadius = 0.1.dp,
        refraction = 0.58f,
        bendReachScale = 1.3f,
        shaderRimShine = 0.32f,
        elevation = visualLift.dp * if (dark) 3 else 5,
        lensStrength = lensStrength,
        isMoving = isMoving,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .liquidLensLayout {
            computeLiquidLensFrame(
              centerX = pillCenterX,
              centerY = pillSpan.center,
              baseWidth = pillBaseWidthPx,
              baseHeight = pillBaseHeightPx,
              lift = visualLift,
              liftWidthAdd = liftWidthAddPx,
              liftHeightAdd = liftHeightAddPx,
              stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
            )
          },
      ) {}
    }
  }
}

/** Native Glisse Liquid Glass button with screen-locked press-widening geometry spring physics. */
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
  val appSpeed = T3GlassRuntimeState.animationSpeed
  val systemScale = LocalGlassSystemDurationScale.current
  val reduceMotion = LocalGlassReduceMotion.current
  val density = LocalDensity.current
  GlassLiftHaptics(enabled && pressed)
  var widthPx by remember { mutableIntStateOf(0) }
  var heightPx by remember { mutableIntStateOf(0) }
  val lift by animateFloatAsState(
    targetValue = if (pressed && enabled) 1f else 0f,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.82f, stiffness = AppAnimationSpeed.compensatedStiffness(1800f, appSpeed, systemScale))
    },
    label = "btn_lift",
  )
  val isText = tone == "text"
  val tint = when {
    isText -> Color.Transparent
    customContainer != 0 -> Color(customContainer).copy(alpha = if (tone == "secondary") 0.56f else 0.96f)
    tone == "primary" -> Color(if (dark) 0xFF0A84FF else 0xFF007AFF).copy(alpha = 0.96f)
    tone == "danger" -> Color(if (dark) 0xFFFF453A else 0xFFFF3B30).copy(alpha = 0.96f)
    else -> Color.Transparent
  }
  val fallback = when {
    isText -> Color.Transparent
    tint.alpha > 0.01f -> tint.copy(alpha = if (enabled) 0.92f else 0.45f)
    else -> (if (dark) Color(0xFF1C202B) else Color.White).copy(alpha = if (enabled) 0.88f else 0.45f)
  }
  val foreground = when {
    customContent != 0 -> Color(customContent)
    tone == "primary" -> Color.White
    tone == "danger" -> Color.White
    tone == "text" -> Color(if (dark) 0xFF4DA6FF else 0xFF007AFF)
    else -> if (dark) Color.White else Color.Black
  }
  val widthModifier = if (fullWidth) Modifier.fillMaxWidth() else Modifier
  val extraWidthPx = with(density) { 10.dp.toPx() }
  val isMoving = lift > 0.005f && lift < 0.995f

  Box(
    modifier = widthModifier
      .heightIn(min = 48.dp)
      .onSizeChanged {
        widthPx = it.width
        heightPx = it.height
      }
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
      val surfaceModifier = if (widthPx > 0 && heightPx > 0) {
        Modifier
          .align(AbsoluteAlignment.TopLeft)
          .liquidLensLayout {
            computeLiquidLensFrame(
              centerX = widthPx * 0.5f,
              centerY = heightPx * 0.5f,
              baseWidth = widthPx.toFloat(),
              baseHeight = heightPx.toFloat(),
              lift = lift,
              liftWidthAdd = extraWidthPx,
              liftHeightAdd = heightPx * 0.08f,
            )
          }
      } else {
        Modifier.matchParentSize()
      }
      ComposeGlassSurface(
        nativeChannel = GlassBackdropChannel.CONTENT,
        dark = dark,
        glassMode = QuartzCoreGlassMode.REGULAR,
        shape = CircleShape,
        tint = tint.copy(alpha = tint.alpha * if (enabled) 1f else 0.45f),
        fallback = fallback,
        rim = Color.Transparent,
        blurRadius = 6.dp,
        refraction = 0.35f + lift * 0.30f,
        elevation = if (enabled) 4.dp else 0.dp,
        isMoving = isMoving,
        modifier = surfaceModifier,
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
  val appSpeed = T3GlassRuntimeState.animationSpeed
  val systemScale = LocalGlassSystemDurationScale.current
  val reduceMotion = LocalGlassReduceMotion.current
  GlassLiftHaptics(pressed)
  var fabWidthPx by remember { mutableIntStateOf(0) }
  var fabHeightPx by remember { mutableIntStateOf(0) }
  val lift by animateFloatAsState(
    targetValue = if (pressed) 1f else 0f,
    animationSpec = if (reduceMotion) {
      snap()
    } else {
      spring(dampingRatio = 0.82f, stiffness = AppAnimationSpeed.compensatedStiffness(1800f, appSpeed, systemScale))
    },
    label = "fab_lift",
  )
  val hasAccent = accentColor != 0
  val fill = if (hasAccent) Color(accentColor) else Color.Transparent
  val fabFallback = if (hasAccent) {
    Color(accentColor)
  } else if (dark) {
    Color(0xFF141822).copy(alpha = 0.88f)
  } else {
    Color.White.copy(alpha = 0.92f)
  }
  val fg = if (contentColor != 0) {
    Color(contentColor)
  } else if (hasAccent) {
    Color.White
  } else if (dark) {
    Color.White
  } else {
    Color(0xFF111114)
  }
  val isMoving = lift > 0.005f && lift < 0.995f

  Box(
    modifier = Modifier
      .fillMaxSize()
      .onSizeChanged {
        fabWidthPx = it.width
        fabHeightPx = it.height
      }
      .clickable(
        role = Role.Button,
        interactionSource = interaction,
        indication = null,
        onClick = onClick,
      ),
    contentAlignment = Alignment.Center,
  ) {
    val surfaceModifier = if (fabWidthPx > 0 && fabHeightPx > 0) {
      Modifier
        .align(AbsoluteAlignment.TopLeft)
        .liquidLensLayout {
          computeLiquidLensFrame(
            centerX = fabWidthPx * 0.5f,
            centerY = fabHeightPx * 0.5f,
            baseWidth = fabWidthPx.toFloat(),
            baseHeight = fabHeightPx.toFloat(),
            lift = lift,
            liftWidthAdd = fabWidthPx * 0.08f,
            liftHeightAdd = fabHeightPx * 0.08f,
          )
        }
    } else {
      Modifier.fillMaxSize()
    }
    ComposeGlassSurface(
      nativeChannel = GlassBackdropChannel.CONTENT,
      dark = dark,
      glassMode = QuartzCoreGlassMode.REGULAR,
      shape = CircleShape,
      tint = if (hasAccent) fill.copy(alpha = 0.94f) else Color.Transparent,
      fallback = fabFallback,
      rim = Color.Transparent,
      blurRadius = 4.dp,
      refraction = 0.45f + lift * 0.30f,
      elevation = if (dark) 6.dp else 8.dp,
      tuningGroup = GlassSurfaceGroup.NAVIGATION,
      isMoving = isMoving,
      modifier = surfaceModifier,
    ) {
      if (expanded) {
        Row(
          modifier = Modifier.padding(horizontal = 18.dp),
          verticalAlignment = Alignment.CenterVertically,
          horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
          Icon(
            painter = painterResource(R.drawable.t3_new_thread),
            contentDescription = label,
            tint = fg,
            modifier = Modifier.size(20.dp),
          )
          Text(
            text = label,
            color = fg,
            fontSize = 14.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
          )
        }
      } else {
        // Optically center Tabler's square-pen glyph whose visual bbox sits (+0.5, -0.5) in its 24x24 viewBox.
        Icon(
          painter = painterResource(R.drawable.t3_new_thread),
          contentDescription = label,
          tint = fg,
          modifier = Modifier
            .size(20.dp)
            .offset(x = (-0.4).dp, y = 0.4.dp),
        )
      }
    }
  }
}
