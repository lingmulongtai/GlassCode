package expo.modules.t3liquidglass

import android.content.Context
import android.os.SystemClock
import android.view.MotionEvent
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scrim
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.lerp
import androidx.compose.ui.unit.sp
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first

/**
 * CodexBar-android Liquid Glass floating navigation bar (with Glisse press-and-drag refracting
 * lens, continuous width/position pill morphing, live CONTENT backdrop refraction, sliding glass
 * show/hide, and continuous horizontal pager sync) + frosted CONTENT-refracting rail.
 */
class T3GlassNavigationBarView(context: Context, appContext: AppContext) :
  BaseGlassComposeView(context, appContext) {
  var rail by mutableStateOf(false)
  var tabs by mutableStateOf(listOf("threads", "pullRequests", "usage", "settings"))
  var tabTitles by mutableStateOf<Map<String, String>>(emptyMap())
  var expandedTabTitles by mutableStateOf<Map<String, String>>(emptyMap())
  var newThreadTitle by mutableStateOf("New thread")
  var selectedTab by mutableStateOf("threads")
  var dark by mutableStateOf(true)
  var textScale by mutableFloatStateOf(1f)
  var newEnabled by mutableStateOf(true)
  var safeAreaTop by mutableFloatStateOf(0f)
  var safeAreaBottom by mutableFloatStateOf(0f)
  var headerHeight by mutableFloatStateOf(56f)
  var pagerPosition by mutableFloatStateOf(-1f)
  var useLivePager by mutableStateOf(false)
  var actionColor by mutableIntStateOf(0)
  var actionContentColor by mutableIntStateOf(0)
  var barVisible by mutableStateOf(true)

  private val onTabSelected by EventDispatcher()
  private val onNewThread by EventDispatcher()
  private val onOverlayChange by EventDispatcher()

  override fun dispatchTouchEvent(ev: MotionEvent?): Boolean {
    if (!barVisible) return false
    return super.dispatchTouchEvent(ev)
  }

  init {
    clipChildren = false
    clipToPadding = false
    addGlassComposeContent(isDarkProvider = { dark }) {
      if (rail) {
        GlassNavigationRail()
      } else {
        FloatingGlassTabPill()
      }
    }
  }

  @Composable
  private fun FloatingGlassTabPill() {
    if (tabs.isEmpty()) return
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val density = LocalDensity.current
    val appSpeed = T3GlassRuntimeState.animationSpeed
    val systemScale = LocalGlassSystemDurationScale.current
    val speed = AppAnimationSpeed.compensateSystemScale(appSpeed, systemScale)
    val reduceMotion = LocalGlassReduceMotion.current
    val hostVisible = LocalGlassHostVisible.current
    val latestTabs by rememberUpdatedState(tabs)
    val latestBarVisible by rememberUpdatedState(barVisible)
    val haptic by rememberUpdatedState(LocalHapticFeedback.current)
    val lensBackdrop = rememberComposeGlassBackdrop()
    var dragPosition by remember { mutableStateOf<Float?>(null) }
    var releaseStartPosition by remember { mutableStateOf<Float?>(null) }
    var releaseVelocityTabs by remember { mutableFloatStateOf(0f) }
    var releasedTab by remember { mutableStateOf<Int?>(null) }
    var activeTabPressed by remember { mutableStateOf(false) }
    var dragSpeedTabsPerSec by remember { mutableFloatStateOf(0f) }
    var pagerSpeedTabsPerSec by remember { mutableFloatStateOf(0f) }
    val dragVelocity = remember { GlassDragVelocityEstimator() }
    val pagerVelocity = remember { GlassDragVelocityEstimator() }
    val lifted = activeTabPressed || dragPosition != null
    GlassLiftHaptics(lifted)

    // Slide the floating bar in/out as live refracting glass (cross-fade under reduce-motion).
    val slideAnim = remember {
      Animatable(if (reduceMotion) 1f else if (barVisible) 0f else 0f)
    }
    val targetBarShown = barVisible && hostVisible
    val reduceMotionAlpha by animateFloatAsState(
      targetValue = if (!reduceMotion || targetBarShown) 1f else 0f,
      animationSpec = tween(
        durationMillis = AppAnimationSpeed.compensatedDurationMillis(120L, appSpeed, systemScale).toInt(),
      ),
      label = "glass_tab_reduce_motion_alpha",
    )
    LaunchedEffect(targetBarShown, speed, reduceMotion) {
      if (reduceMotion) {
        slideAnim.snapTo(1f)
      } else {
        val target = if (targetBarShown) 1f else 0f
        T3GlassBackdropRegistry.pulseTransitionFrames(AppAnimationSpeed.durationMillis(420L, appSpeed))
        slideAnim.animateTo(
          targetValue = target,
          animationSpec = spring(
            dampingRatio = if (targetBarShown) 0.84f else 0.90f,
            stiffness = AppAnimationSpeed.compensatedStiffness(
              if (targetBarShown) 560f else 640f,
              appSpeed,
              systemScale,
            ),
          ),
        )
      }
    }
    if (!targetBarShown && ((reduceMotion && reduceMotionAlpha <= 0.001f) || (!reduceMotion && slideAnim.value <= 0.001f && !slideAnim.isRunning))) {
      return
    }
    val isBarSliding = !reduceMotion && (slideAnim.isRunning || abs(slideAnim.value - 1f) > 0.002f)

    var lastPulsedTab by remember { mutableStateOf(selectedTab) }
    LaunchedEffect(selectedTab) {
      if (lastPulsedTab != selectedTab) {
        lastPulsedTab = selectedTab
        T3GlassBackdropRegistry.pulseTransitionFrames(AppAnimationSpeed.durationMillis(480L, appSpeed))
      }
    }
    val selectedIndex = tabs.indexOf(selectedTab).coerceAtLeast(0)
    val rawPagerPosition = if (useLivePager) T3GlassRuntimeState.livePagerPosition else pagerPosition
    val externalPager = rawPagerPosition.takeIf { it >= 0f }?.coerceIn(0f, tabs.lastIndex.toFloat())
    val landing = releasedTab?.toFloat()
    val animPosition = remember { Animatable(selectedIndex.toFloat()) }

    val isDragging = dragPosition != null
    val settleTarget = landing ?: selectedIndex.toFloat()
    val followingExternalPager = !isDragging && releasedTab == null && externalPager != null
    LaunchedEffect(isDragging, followingExternalPager, settleTarget, speed, reduceMotion) {
      if (isDragging) {
        pagerVelocity.clear()
        pagerSpeedTabsPerSec = 0f
        snapshotFlow { dragPosition }
          .collect { pos ->
            if (pos != null) {
              animPosition.snapTo(pos)
            }
          }
      } else if (followingExternalPager) {
        snapshotFlow {
          val raw = if (useLivePager) T3GlassRuntimeState.livePagerPosition else pagerPosition
          raw.takeIf { it >= 0f }?.coerceIn(0f, latestTabs.lastIndex.coerceAtLeast(0).toFloat())
        }.collect { pagerPos ->
          if (pagerPos != null) {
            animPosition.snapTo(pagerPos)
            pagerSpeedTabsPerSec = abs(pagerVelocity.addSample(pagerPos, SystemClock.uptimeMillis()))
          }
        }
      } else {
        pagerVelocity.clear()
        pagerSpeedTabsPerSec = 0f
        val initialVelocity = releaseVelocityTabs
        releaseVelocityTabs = 0f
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
              stiffness = AppAnimationSpeed.compensatedStiffness(920f, appSpeed, systemScale),
            ),
            initialVelocity = AppAnimationSpeed.compensatedVelocity(initialVelocity, systemScale),
          )
        }
      }
    }

    LaunchedEffect(isDragging) {
      if (!isDragging) {
        dragSpeedTabsPerSec = 0f
        return@LaunchedEffect
      }
      while (true) {
        withFrameMillis {
          dragSpeedTabsPerSec = abs(dragVelocity.currentVelocity(SystemClock.uptimeMillis()))
        }
      }
    }

    LaunchedEffect(followingExternalPager) {
      if (!followingExternalPager) {
        pagerSpeedTabsPerSec = 0f
        return@LaunchedEffect
      }
      while (true) {
        // Suspend with zero frame callbacks while the pager is stationary.
        snapshotFlow { pagerSpeedTabsPerSec }.first { it > 0.01f }
        while (pagerSpeedTabsPerSec > 0.01f) {
          withFrameMillis {
            pagerSpeedTabsPerSec = abs(pagerVelocity.currentVelocity(SystemClock.uptimeMillis()))
          }
        }
      }
    }

    val settledPosition = animPosition.value
    val canFollowPager = canReleaseGlassTabLanding(
      releasedTab = releasedTab,
      selectedIndex = selectedIndex,
      settledPosition = settledPosition,
      externalPager = externalPager,
    )
    LaunchedEffect(releasedTab, canFollowPager) {
      if (canFollowPager) {
        releasedTab = null
      } else if (releasedTab != null) {
        delay(1_200L)
        releasedTab = null
      }
    }
    val logical = resolveGlassTabLogicalPosition(
      dragPosition = dragPosition,
      releasedTab = releasedTab,
      externalPager = externalPager,
      animatedPosition = settledPosition,
      tabCount = tabs.size,
    )
    val latestLogical by rememberUpdatedState(logical)
    val lift by animateFloatAsState(
      targetValue = if (lifted) 1f else 0f,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.80f, stiffness = AppAnimationSpeed.compensatedStiffness(1600f, appSpeed, systemScale))
      },
      label = "glass_tab_lift",
    )

    val barTint = Color.Transparent
    val barFallback = if (dark) Color(0xFF141822).copy(alpha = 0.88f) else Color.White.copy(alpha = 0.92f)
    val barRim = Color.Transparent
    val selectedColor = if (actionColor != 0) Color(actionColor) else if (dark) Color(0xFF4DA6FF) else Color(0xFF007AFF)
    val unselectedColor = if (dark) Color.White else Color.Black

    var pillWidthPx by remember { mutableIntStateOf(0) }
    var pillHeightPx by remember { mutableIntStateOf(0) }
    val outerPadPx = with(density) { 8.dp.roundToPx() }
    val resolvedWidthPx = if (pillWidthPx > 0) pillWidthPx else (this@T3GlassNavigationBarView.width - outerPadPx * 2).coerceAtLeast(1)
    val resolvedHeightPx = if (pillHeightPx > 0) pillHeightPx else (this@T3GlassNavigationBarView.height - outerPadPx * 2).coerceAtLeast(1)
    val pillWidthDp = with(density) { resolvedWidthPx.toDp() }
    val pillHeightDp = with(density) { resolvedHeightPx.toDp() }
    val tabDensity = resolveFloatingTabDensity(
      pillWidthDp = pillWidthDp.value,
      tabCount = tabs.size,
      textScale = textScale,
    )
    val rowPadH = tabDensity.rowHorizontalPaddingDp.dp
    val cell = ((pillWidthDp - rowPadH * 2) / tabs.size).coerceAtLeast(1.dp)
    val cellDp = cell.value
    val insetPx = with(density) { rowPadH.toPx() }
    val cellPx = with(density) { cell.toPx() }
    val pillBaseHeightPx = with(density) { (pillHeightDp - 8.dp).coerceAtLeast(1.dp).toPx() }
    val liftWidthAddPx = with(density) { 24.dp.toPx() }
    val liftHeightAddPx = with(density) { 16.dp.toPx() }

    val measuredSpans = remember(tabs.size) {
      mutableStateListOf<GlassPillSpan?>().apply {
        repeat(tabs.size) { add(null) }
      }
    }
    val slotSpans = List(tabs.size) { index ->
      measuredSpans.getOrNull(index) ?: run {
        val visualIdx = if (rtl) tabs.lastIndex - index else index
        GlassPillSpan(left = insetPx + cellPx * visualIdx, width = cellPx)
      }
    }
    val pillSpan = interpolateGlassPillSpan(logical, slotSpans)

    val liveSpeedDpPerSec = when {
      isDragging -> dragSpeedTabsPerSec * cellDp
      followingExternalPager -> pagerSpeedTabsPerSec * cellDp
      else -> abs(animPosition.velocity) * cellDp
    }
    val targetStretch = computeGlassStretchFromVelocity(
      velocityDpPerSec = liveSpeedDpPerSec,
      maxStretch = 0.20f,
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
      label = "glass_tab_stretch_x",
    )
    val stretchScaleY by animateFloatAsState(
      targetValue = targetStretch.scaleY,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
      },
      label = "glass_tab_stretch_y",
    )
    val travelLens by animateFloatAsState(
      targetValue = computeTravelLensActivity(
        velocityDpPerSec = liveSpeedDpPerSec,
        activationVelocityDpPerSec = 650f,
        maxActivity = 0.82f,
        reduceMotion = reduceMotion,
      ),
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.84f, stiffness = AppAnimationSpeed.compensatedStiffness(1400f, appSpeed, systemScale))
      },
      label = "glass_tab_travel_lens",
    )

    val lensStrength = max(lift, travelLens).coerceIn(0f, 1f)
    val lensActive = lensStrength > 0.005f
    val visualLift = max(lift, travelLens * 0.42f)
    val pillMoving = isDragging ||
      animPosition.isRunning ||
      pagerSpeedTabsPerSec > 0.01f ||
      abs(stretchScaleX - 1f) > 0.003f ||
      (lift > 0.005f && lift < 0.995f) ||
      travelLens > 0.005f

    val safeAreaBottomPx = with(density) { safeAreaBottom.dp.toPx() }
    val slideExtraMarginPx = with(density) { 24.dp.toPx() }
    val slideBarHeightPx = if (resolvedHeightPx > 1) {
      resolvedHeightPx.toFloat()
    } else {
      with(density) { 64.dp.toPx() }
    }
    val slideOffsetYPx = computeNavBarSlideOffsetPx(
      visibleProgress = slideAnim.value,
      barHeightPx = slideBarHeightPx,
      safeAreaBottomPx = safeAreaBottomPx,
      extraMarginPx = slideExtraMarginPx,
    )

    Box(
      Modifier
        .fillMaxSize()
        .offset { IntOffset(0, if (reduceMotion) 0 else slideOffsetYPx.roundToInt()) }
        .alpha(if (reduceMotion) reduceMotionAlpha else 1f)
        .padding(8.dp)
        .onSizeChanged { measured ->
          pillWidthPx = measured.width
          pillHeightPx = measured.height
        }
        .selectableGroup()
        .pointerInput(tabs.size, rtl, rowPadH) {
          awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            if (latestTabs.isEmpty() || !latestBarVisible) return@awaitEachGesture
            val inset = rowPadH.toPx()
            fun fingerTabPos(x: Float): Float {
              val trackWidth = (size.width - 2f * inset).coerceAtLeast(1f)
              return glassTabPosition(x - inset, trackWidth, latestTabs.size, rtl)
            }
            var currentFingerPos = fingerTabPos(down.position.x)
            val tappedIdx = currentFingerPos.roundToInt().coerceIn(0, latestTabs.lastIndex)
            val startedOnActive = shouldGrabActiveGlassTab(currentFingerPos, latestLogical)
            var grabOffset = 0f
            var isScrubbing = false
            var hasMovedHorizontally = false
            var lastHapticIndex = resolveGlassTabHighlightIndex(latestLogical, latestTabs.size)
            fun applyScrubPosition(fingerPos: Float, offset: Float) {
              val nextPos = glassTabClampedDragPosition(fingerPos, offset, latestTabs.size)
              dragPosition = nextPos
              dragSpeedTabsPerSec = abs(dragVelocity.addSample(nextPos, SystemClock.uptimeMillis()))
              val nextHighlight = resolveGlassTabHighlightIndex(nextPos, latestTabs.size)
              if (nextHighlight != lastHapticIndex) {
                lastHapticIndex = nextHighlight
                GlobalGlassHaptics.gate.performOnCompose(haptic)
              }
            }
            val holdDeadlineMs =
              SystemClock.uptimeMillis() + if (startedOnActive) HOLD_TO_SCRUB_MS else INACTIVE_HOLD_TO_SCRUB_MS
            if (startedOnActive) {
              activeTabPressed = true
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
                  releasedTab = null
                  grabOffset = if (startedOnActive) latestLogical - currentFingerPos else 0f
                  val startPos = if (!startedOnActive && !hasMovedHorizontally) {
                    tappedIdx.toFloat()
                  } else {
                    glassTabClampedDragPosition(currentFingerPos, grabOffset, latestTabs.size)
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
                    if (isScrubbing) {
                      val finalPos = dragPosition ?: fingerTabPos(change.position.x)
                      val velTabs = dragVelocity.currentVelocity(SystemClock.uptimeMillis())
                      val finalIdx = resolveGlassSegmentReleaseTarget(finalPos, velTabs, latestTabs.size)
                      releaseStartPosition = finalPos
                      releaseVelocityTabs = velTabs.coerceIn(-18f, 18f)
                      releasedTab = finalIdx
                      dragPosition = null
                      activeTabPressed = false
                      latestTabs.getOrNull(finalIdx)?.let { tabId ->
                        onTabSelected(mapOf("tab" to tabId))
                      }
                    } else {
                      activeTabPressed = false
                      releasedTab = tappedIdx
                      latestTabs.getOrNull(tappedIdx)?.let { tabId ->
                        onTabSelected(mapOf("tab" to tabId))
                      }
                    }
                  }
                  break
                }
                val previousFingerPos = currentFingerPos
                currentFingerPos = fingerTabPos(change.position.x)
                val dx = abs(change.position.x - down.position.x)
                val dy = abs(change.position.y - down.position.y)
                if (dx > 2.dp.toPx()) {
                  hasMovedHorizontally = true
                }
                if (!isScrubbing && dy > viewConfiguration.touchSlop * 1.5f && dy > dx * 1.5f) {
                  break
                }
                val startScrubThreshold = if (startedOnActive) 2.dp.toPx() else viewConfiguration.touchSlop * 0.45f
                if (!isScrubbing && dx > startScrubThreshold && (startedOnActive || dx > dy)) {
                  isScrubbing = true
                  releasedTab = null
                  grabOffset = if (startedOnActive) latestLogical - previousFingerPos else 0f
                  dragVelocity.clear()
                }
                if (isScrubbing) {
                  change.consume()
                  grabOffset = fadeGlassTabGrabOffset(
                    grabOffset,
                    previousFingerPos,
                    currentFingerPos,
                    latestTabs.size,
                  )
                  applyScrubPosition(currentFingerPos, grabOffset)
                }
              }
            } finally {
              activeTabPressed = false
              dragPosition = null
              dragVelocity.clear()
            }
          }
        },
    ) {
      Box(Modifier.fillMaxSize().composeGlassBackdropSource(lensBackdrop, active = lensActive)) {
        ComposeGlassSurface(
          nativeChannel = GlassBackdropChannel.CONTENT,
          enclosingLocalBackdrop = lensBackdrop,
          shape = CircleShape,
          tint = barTint,
          fallback = barFallback,
          rim = barRim,
          tuningGroup = GlassSurfaceGroup.NAVIGATION,
          dark = dark,
          glassMode = QuartzCoreGlassMode.REGULAR,
          modifier = Modifier.fillMaxSize(),
          blurRadius = 3.dp,
          refraction = 0.56f,
          bendReachScale = 1.6f,
          dispersion = 0.45f,
          shaderRimShine = 0.16f,
          saturation = 1.15f,
          elevation = if (dark) 6.dp else 8.dp,
          isMoving = isBarSliding,
        ) {}
        val restingPillAlpha = (1f - lensStrength).coerceIn(0f, 1f)
        if (restingPillAlpha > 0.005f) {
          Box(
            Modifier
              .align(AbsoluteAlignment.TopLeft)
              .liquidLensLayout {
                computeLiquidLensFrame(
                  centerX = pillSpan.center,
                  centerY = resolvedHeightPx * 0.5f,
                  baseWidth = pillSpan.width.coerceAtLeast(1f),
                  baseHeight = pillBaseHeightPx,
                  lift = 0f,
                  liftWidthAdd = 0f,
                  liftHeightAdd = 0f,
                  stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
                )
              }
              .background(
                if (dark) {
                  Color.White.copy(alpha = 0.12f * restingPillAlpha)
                } else {
                  Color.Black.copy(alpha = 0.075f * restingPillAlpha)
                },
                CircleShape,
              ),
          )
        }
        Row(Modifier.fillMaxSize().padding(horizontal = rowPadH, vertical = 4.dp)) {
          val highlightedIndex = resolveGlassTabHighlightIndex(logical, tabs.size)
          tabs.forEachIndexed { index, tab ->
            val highlighted = index == highlightedIndex
            val tint = if (highlighted) selectedColor else unselectedColor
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
                  selected = tab == selectedTab
                  contentDescription = expandedTabTitle(tab)
                  onClick {
                    onTabSelected(mapOf("tab" to tab))
                    true
                  }
                },
              contentAlignment = Alignment.Center,
            ) {
              Column(
                modifier = Modifier.padding(horizontal = tabDensity.cellHorizontalPaddingDp.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(tabDensity.iconLabelSpacingDp.dp),
              ) {
                Icon(
                  painter = tabIconPainter(tab),
                  contentDescription = null,
                  tint = tint,
                  modifier = Modifier.size(tabDensity.iconSizeDp.dp),
                )
                if (tabDensity.showLabels) {
                  Text(
                    text = tabTitle(tab),
                    color = tint,
                    fontSize = tabDensity.labelFontSp.sp,
                    lineHeight = tabDensity.labelLineHeightSp.sp,
                    letterSpacing = tabDensity.letterSpacingSp.sp,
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

      if (lensActive) {
        ComposeGlassSurface(
          tuningGroup = GlassSurfaceGroup.NAVIGATION,
          localBackdrop = lensBackdrop,
          nativeChannel = GlassBackdropChannel.CONTENT,
          compositeNativeBehindLocal = false,
          dark = dark,
          glassMode = QuartzCoreGlassMode.LIFTED_LENS,
          shape = CircleShape,
          tint = Color.Transparent,
          fallback = Color.Transparent,
          rim = Color.Transparent,
          blurRadius = 0.1.dp,
          refraction = 0.65f,
          bendReachScale = 1.35f,
          elevation = visualLift.dp * if (dark) 4 else 7,
          lensStrength = lensStrength,
          isMoving = pillMoving || isBarSliding,
          modifier = Modifier
            .align(AbsoluteAlignment.TopLeft)
            .liquidLensLayout {
              computeLiquidLensFrame(
                centerX = pillSpan.center,
                centerY = resolvedHeightPx * 0.5f,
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

  @Composable
  private fun GlassNavigationRail() {
    var expanded by remember { mutableStateOf(false) }
    var roomy by remember { mutableStateOf(false) }
    val appSpeed = T3GlassRuntimeState.animationSpeed
    val systemScale = LocalGlassSystemDurationScale.current
    val speed = AppAnimationSpeed.compensateSystemScale(appSpeed, systemScale)
    val reduceMotion = LocalGlassReduceMotion.current
    val hostVisible = LocalGlassHostVisible.current
    val density = LocalDensity.current

    val progress by animateFloatAsState(
      targetValue = if (expanded && roomy) 1f else 0f,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.88f, stiffness = AppAnimationSpeed.compensatedStiffness(700f, appSpeed, systemScale))
      },
      label = "glass_rail",
    )
    val railSlide by animateFloatAsState(
      targetValue = if (barVisible && hostVisible) 1f else 0f,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.88f, stiffness = AppAnimationSpeed.compensatedStiffness(620f, appSpeed, systemScale))
      },
      label = "glass_rail_slide",
    )
    val overlay = expanded || progress != 0f
    LaunchedEffect(overlay) { onOverlayChange(mapOf("overlay" to overlay)) }
    val backDispatcher = (appContext.currentActivity as? ComponentActivity)?.onBackPressedDispatcher
    DisposableEffect(backDispatcher, expanded) {
      val callback = object : OnBackPressedCallback(expanded) {
        override fun handleOnBackPressed() {
          expanded = false
        }
      }
      backDispatcher?.addCallback(callback)
      onDispose { callback.remove() }
    }

    val selectedIndex = tabs.indexOf(selectedTab).coerceAtLeast(0)
    val latestTabs by rememberUpdatedState(tabs)
    val latestBarVisible by rememberUpdatedState(barVisible)
    val haptic by rememberUpdatedState(LocalHapticFeedback.current)
    var dragPosition by remember { mutableStateOf<Float?>(null) }
    var releaseStartPosition by remember { mutableStateOf<Float?>(null) }
    var releaseVelocityTabs by remember { mutableFloatStateOf(0f) }
    var releasedTab by remember { mutableStateOf<Int?>(null) }
    var activeTabPressed by remember { mutableStateOf(false) }
    var dragSpeedTabsPerSec by remember { mutableFloatStateOf(0f) }
    val dragVelocity = remember { GlassDragVelocityEstimator() }
    val lifted = activeTabPressed || dragPosition != null
    GlassLiftHaptics(lifted)

    val railSelectionAnim = remember { Animatable(selectedIndex.toFloat()) }
    val isDragging = dragPosition != null
    val settleTarget = releasedTab?.toFloat() ?: selectedIndex.toFloat()
    LaunchedEffect(isDragging, settleTarget, speed, reduceMotion) {
      if (isDragging) {
        snapshotFlow { dragPosition }
          .collect { pos ->
            if (pos != null) {
              railSelectionAnim.snapTo(pos)
            }
          }
      } else {
        val initialVelocity = releaseVelocityTabs
        releaseVelocityTabs = 0f
        releaseStartPosition?.let { start ->
          releaseStartPosition = null
          railSelectionAnim.snapTo(start)
        }
        if (reduceMotion) {
          railSelectionAnim.snapTo(settleTarget)
        } else {
          railSelectionAnim.animateTo(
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
        dragSpeedTabsPerSec = 0f
        return@LaunchedEffect
      }
      while (true) {
        withFrameMillis {
          dragSpeedTabsPerSec = abs(dragVelocity.currentVelocity(SystemClock.uptimeMillis()))
        }
      }
    }

    val settledPosition = railSelectionAnim.value
    val canReleaseLanding = canReleaseGlassTabLanding(
      releasedTab = releasedTab,
      selectedIndex = selectedIndex,
      settledPosition = settledPosition,
      externalPager = null,
    )
    LaunchedEffect(releasedTab, canReleaseLanding) {
      if (canReleaseLanding) {
        releasedTab = null
      } else if (releasedTab != null) {
        delay(1_200L)
        releasedTab = null
      }
    }

    val logical = resolveGlassTabLogicalPosition(
      dragPosition = dragPosition,
      releasedTab = releasedTab,
      externalPager = null,
      animatedPosition = settledPosition,
      tabCount = tabs.size,
    )
    val latestLogical by rememberUpdatedState(logical)
    val lift by animateFloatAsState(
      targetValue = if (lifted) 1f else 0f,
      animationSpec = if (reduceMotion) {
        snap()
      } else {
        spring(dampingRatio = 0.80f, stiffness = AppAnimationSpeed.compensatedStiffness(1600f, appSpeed, systemScale))
      },
      label = "rail_lift",
    )

    val selectedColor = if (actionColor != 0) Color(actionColor) else if (dark) Color(0xFF4DA6FF) else Color(0xFF007AFF)
    val unselectedColor = if (dark) Color.White else Color.Black
    val railTint = Color.Transparent
    val railFallback = if (dark) Color(0xFF141822).copy(alpha = 0.90f) else Color(0xFFF4F6FB).copy(alpha = 0.94f)
    val railRim = Color.Transparent
    val railIndicatorBackdrop = rememberComposeGlassBackdrop()
    val railItemSpans = remember(tabs.size) {
      mutableStateListOf<GlassPillSpan?>().apply {
        repeat(tabs.size) { add(null) }
      }
    }

    Box(
      Modifier.fillMaxSize().onSizeChanged {
        roomy = with(density) { it.width.toDp() } >= EXPANDED_RAIL_WIDTH
      },
    ) {
      val fraction = progress.coerceIn(0f, 1f)
      val railShape = RoundedCornerShape(topEnd = 22.dp * fraction, bottomEnd = 22.dp * fraction)
      val currentRailWidth = lerp(RAIL_WIDTH, EXPANDED_RAIL_WIDTH, progress.coerceAtLeast(0f))
      val slideOffsetXPx = -((1f - railSlide.coerceIn(0f, 1f)) * with(density) { currentRailWidth.toPx() })
      val railMoving = (progress > 0.005f && progress < 0.995f) || (railSlide > 0.005f && railSlide < 0.995f)

      if (fraction > 0f) {
        Scrim(contentDescription = "Close navigation rail", onClick = { expanded = false }, alpha = { fraction })
      }
      ComposeGlassSurface(
        nativeChannel = GlassBackdropChannel.CONTENT,
        enclosingLocalBackdrop = railIndicatorBackdrop,
        dark = dark,
        glassMode = QuartzCoreGlassMode.REGULAR,
        shape = railShape,
        tint = railTint,
        fallback = railFallback,
        rim = railRim,
        blurRadius = 4.dp,
        refraction = 0.48f,
        bendReachScale = 1.4f,
        elevation = RAIL_SHADOW * fraction,
        tuningGroup = GlassSurfaceGroup.NAVIGATION,
        contentAlignment = Alignment.TopStart,
        isMoving = railMoving,
        modifier = Modifier
          .offset { IntOffset(slideOffsetXPx.roundToInt(), 0) }
          .fillMaxHeight()
          .width(currentRailWidth),
      ) {
        Column(
          Modifier
            .fillMaxHeight()
            .padding(top = safeAreaTop.dp, bottom = safeAreaBottom.dp + 12.dp)
            .selectableGroup(),
        ) {
          Box(
            Modifier.height(headerHeight.dp).padding(start = RAIL_INSET),
            contentAlignment = Alignment.CenterStart,
          ) {
            IconButton(onClick = { expanded = !expanded }) {
              Icon(painterResource(R.drawable.t3_menu), contentDescription = "Toggle rail", tint = unselectedColor)
            }
          }
          if (selectedTab == "threads") {
            RailNewThreadButton(fraction) {
              expanded = false
              onNewThread(emptyMap<String, Any>())
            }
          } else {
            Spacer(Modifier.padding(top = 12.dp).height(FAB_SIZE))
          }
          Spacer(Modifier.weight(1f))

          val itemHeightPx = with(density) { ITEM_HEIGHT.toPx() }
          val itemPitchPx = with(density) { (ITEM_HEIGHT + 4.dp).toPx() }
          val itemPitchDp = (ITEM_HEIGHT + 4.dp).value
          val railInsetPx = with(density) { RAIL_INSET.toPx() }
          val pillWidthDp = lerp(ITEM_HEIGHT, EXPANDED_RAIL_WIDTH - RAIL_INSET * 2, fraction)
          val pillWidthPx = with(density) { pillWidthDp.toPx() }
          val railSpans = List(tabs.size) { index ->
            railItemSpans.getOrNull(index) ?: GlassPillSpan(left = itemPitchPx * index, width = itemHeightPx)
          }
          val verticalSpan = interpolateGlassPillSpan(logical, railSpans)
          val verticalSpeedDpPerSec = if (isDragging) {
            dragSpeedTabsPerSec * itemPitchDp
          } else {
            abs(railSelectionAnim.velocity) * itemPitchDp
          }
          val targetStretch = computeGlassStretchFromVelocity(
            velocityDpPerSec = verticalSpeedDpPerSec,
            maxStretch = 0.20f,
            velocityReferenceDpPerSec = 900f,
            reduceMotion = reduceMotion,
          ).transposed()
          val stretchScaleX by animateFloatAsState(
            targetValue = targetStretch.scaleX,
            animationSpec = if (reduceMotion) {
              snap()
            } else {
              spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
            },
            label = "rail_stretch_x",
          )
          val stretchScaleY by animateFloatAsState(
            targetValue = targetStretch.scaleY,
            animationSpec = if (reduceMotion) {
              snap()
            } else {
              spring(dampingRatio = 0.74f, stiffness = AppAnimationSpeed.compensatedStiffness(1500f, appSpeed, systemScale))
            },
            label = "rail_stretch_y",
          )
          val railTravelLens by animateFloatAsState(
            targetValue = computeTravelLensActivity(
              velocityDpPerSec = verticalSpeedDpPerSec,
              activationVelocityDpPerSec = 550f,
              maxActivity = 0.80f,
              reduceMotion = reduceMotion,
            ),
            animationSpec = if (reduceMotion) {
              snap()
            } else {
              spring(dampingRatio = 0.84f, stiffness = AppAnimationSpeed.compensatedStiffness(1400f, appSpeed, systemScale))
            },
            label = "rail_travel_lens",
          )
          val lensStrength = max(lift, railTravelLens).coerceIn(0f, 1f)
          val railLensActive = lensStrength > 0.005f
          val visualLift = max(lift, railTravelLens * 0.40f)
          val railPillMoving = isDragging ||
            railSelectionAnim.isRunning ||
            abs(stretchScaleY - 1f) > 0.003f ||
            abs(stretchScaleX - 1f) > 0.003f ||
            (lift > 0.005f && lift < 0.995f) ||
            railTravelLens > 0.005f
          val indicatorTint = if (dark) Color.White.copy(alpha = 0.14f) else Color.Black.copy(alpha = 0.08f)
          val highlightedIndex = resolveGlassTabHighlightIndex(logical, tabs.size)

          Box(
            Modifier.pointerInput(tabs.size) {
              awaitEachGesture {
                val down = awaitFirstDown(requireUnconsumed = false)
                if (latestTabs.isEmpty() || !latestBarVisible) return@awaitEachGesture
                val bottomGapHalfPx = 2.dp.toPx()
                fun fingerTabPos(y: Float): Float {
                  val trackHeight = size.height.toFloat().coerceAtLeast(1f)
                  return glassTabPosition(y + bottomGapHalfPx, trackHeight, latestTabs.size, rtl = false)
                }
                var currentFingerPos = fingerTabPos(down.position.y)
                val tappedIdx = currentFingerPos.roundToInt().coerceIn(0, latestTabs.lastIndex)
                val startedOnActive = shouldGrabActiveGlassTab(currentFingerPos, latestLogical)
                var grabOffset = 0f
                var isScrubbing = false
                var hasMovedVertically = false
                var lastHapticIndex = resolveGlassTabHighlightIndex(latestLogical, latestTabs.size)
                fun applyScrubPosition(fingerPos: Float, offset: Float) {
                  val nextPos = glassTabClampedDragPosition(fingerPos, offset, latestTabs.size)
                  dragPosition = nextPos
                  dragSpeedTabsPerSec = abs(dragVelocity.addSample(nextPos, SystemClock.uptimeMillis()))
                  val nextHighlight = resolveGlassTabHighlightIndex(nextPos, latestTabs.size)
                  if (nextHighlight != lastHapticIndex) {
                    lastHapticIndex = nextHighlight
                    GlobalGlassHaptics.gate.performOnCompose(haptic)
                  }
                }
                val holdDeadlineMs =
                  SystemClock.uptimeMillis() +
                    if (startedOnActive) HOLD_TO_SCRUB_MS else INACTIVE_HOLD_TO_SCRUB_MS
                if (startedOnActive) {
                  activeTabPressed = true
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
                      releasedTab = null
                      grabOffset = if (startedOnActive) latestLogical - currentFingerPos else 0f
                      val startPos = if (!startedOnActive && !hasMovedVertically) {
                        tappedIdx.toFloat()
                      } else {
                        glassTabClampedDragPosition(currentFingerPos, grabOffset, latestTabs.size)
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
                          val finalPos = dragPosition ?: fingerTabPos(change.position.y)
                          val velTabs = dragVelocity.currentVelocity(SystemClock.uptimeMillis())
                          releaseStartPosition = finalPos
                          releaseVelocityTabs = velTabs.coerceIn(-18f, 18f)
                          resolveGlassSegmentReleaseTarget(finalPos, velTabs, latestTabs.size)
                        } else {
                          tappedIdx
                        }
                        releasedTab = finalIdx
                        dragPosition = null
                        activeTabPressed = false
                        expanded = false
                        latestTabs.getOrNull(finalIdx)?.let { tabId ->
                          onTabSelected(mapOf("tab" to tabId))
                        }
                      }
                      break
                    }
                    val previousFingerPos = currentFingerPos
                    currentFingerPos = fingerTabPos(change.position.y)
                    val dx = abs(change.position.x - down.position.x)
                    val dy = abs(change.position.y - down.position.y)
                    if (dy > 2.dp.toPx()) {
                      hasMovedVertically = true
                    }
                    if (!isScrubbing && dx > viewConfiguration.touchSlop * 1.5f && dx > dy * 1.5f) {
                      break
                    }
                    val startScrubThreshold =
                      if (startedOnActive) 2.dp.toPx() else viewConfiguration.touchSlop * 0.45f
                    if (!isScrubbing && dy > startScrubThreshold && (startedOnActive || dy > dx)) {
                      isScrubbing = true
                      releasedTab = null
                      grabOffset = if (startedOnActive) latestLogical - previousFingerPos else 0f
                      dragVelocity.clear()
                    }
                    if (isScrubbing) {
                      change.consume()
                      grabOffset = fadeGlassTabGrabOffset(
                        grabOffset,
                        previousFingerPos,
                        currentFingerPos,
                        latestTabs.size,
                      )
                      applyScrubPosition(currentFingerPos, grabOffset)
                    }
                  }
                } finally {
                  activeTabPressed = false
                  dragPosition = null
                  dragVelocity.clear()
                }
              }
            },
          ) {
            Box(Modifier.composeGlassBackdropSource(railIndicatorBackdrop, active = railLensActive)) {
              val restingRailAlpha = (1f - lensStrength).coerceIn(0f, 1f)
              if (restingRailAlpha > 0.005f) {
                Box(
                  Modifier
                    .align(AbsoluteAlignment.TopLeft)
                    .liquidLensLayout {
                      computeLiquidLensFrame(
                        centerX = railInsetPx + pillWidthPx * 0.5f,
                        centerY = verticalSpan.center,
                        baseWidth = pillWidthPx,
                        baseHeight = verticalSpan.width.coerceAtLeast(1f),
                        lift = 0f,
                        liftWidthAdd = 0f,
                        liftHeightAdd = 0f,
                        stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
                      )
                    }
                    .background(
                      if (dark) {
                        Color.White.copy(alpha = 0.12f * restingRailAlpha)
                      } else {
                        Color.Black.copy(alpha = 0.075f * restingRailAlpha)
                      },
                      CircleShape,
                    ),
                )
              }
              Column {
                tabs.forEachIndexed { index, tab ->
                  RailItem(
                    tab = tab,
                    fraction = fraction,
                    highlighted = index == highlightedIndex,
                    selectedColor = selectedColor,
                    unselectedColor = unselectedColor,
                    onMeasuredSpan = { span ->
                      if (index < railItemSpans.size && railItemSpans[index] != span) {
                        railItemSpans[index] = span
                      }
                    },
                  ) {
                    expanded = false
                    releasedTab = index
                    onTabSelected(mapOf("tab" to tab))
                  }
                }
              }
            }
            if (railLensActive) {
              ComposeGlassSurface(
                tuningGroup = GlassSurfaceGroup.NAVIGATION,
                localBackdrop = railIndicatorBackdrop,
                nativeChannel = GlassBackdropChannel.CONTENT,
                compositeNativeBehindLocal = false,
                dark = dark,
                glassMode = QuartzCoreGlassMode.LIFTED_LENS,
                shape = CircleShape,
                tint = Color.Transparent,
                fallback = Color.Transparent,
                rim = Color.Transparent,
                blurRadius = 0.1.dp,
                refraction = 0.62f,
                bendReachScale = 1.35f,
                elevation = visualLift.dp * if (dark) 4 else 6,
                lensStrength = lensStrength,
                isMoving = railPillMoving || railMoving,
                modifier = Modifier
                  .align(AbsoluteAlignment.TopLeft)
                  .liquidLensLayout {
                    computeLiquidLensFrame(
                      centerX = railInsetPx + pillWidthPx * 0.5f,
                      centerY = verticalSpan.center,
                      baseWidth = pillWidthPx,
                      baseHeight = verticalSpan.width.coerceAtLeast(1f),
                      lift = visualLift,
                      liftWidthAdd = with(density) { 10.dp.toPx() },
                      liftHeightAdd = with(density) { 14.dp.toPx() },
                      stretch = GlassSquashStretch(stretchScaleX, stretchScaleY),
                    )
                  },
              ) {}
            }
          }
          Spacer(Modifier.weight(1f))
        }
      }
    }
  }

  @Composable
  private fun RailNewThreadButton(fraction: Float, onClick: () -> Unit) {
    val fill = if (actionColor != 0) Color(actionColor) else Color(if (dark) 0xFF6E9BFF else 0xFF2F6BFF)
    val fg = if (actionContentColor != 0) Color(actionContentColor) else Color.White
    Surface(
      onClick = onClick,
      enabled = newEnabled,
      shape = CircleShape,
      color = fill,
      contentColor = fg,
      shadowElevation = 3.dp,
      modifier = Modifier
        .padding(start = RAIL_INSET, top = 12.dp)
        .height(FAB_SIZE)
        .width(lerp(FAB_SIZE, EXPANDED_RAIL_WIDTH - RAIL_INSET * 2, fraction))
        .alpha(if (newEnabled) 1f else DISABLED_ALPHA)
        .semantics { contentDescription = newThreadTitle },
    ) {
      Row(
        Modifier.padding(start = (FAB_SIZE - ICON_SIZE) / 2).clipToBounds(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Icon(painterResource(R.drawable.t3_new_thread), contentDescription = null)
        Text(
          newThreadTitle,
          Modifier.padding(start = 12.dp).alpha(labelAlpha(fraction)).clearAndSetSemantics {},
          style = MaterialTheme.typography.labelLarge,
          fontSize = (14 * textScale).sp,
          maxLines = 1,
          softWrap = false,
        )
      }
    }
  }

  @Composable
  private fun RailItem(
    tab: String,
    fraction: Float,
    highlighted: Boolean,
    selectedColor: Color,
    unselectedColor: Color,
    onMeasuredSpan: (GlassPillSpan) -> Unit,
    onAccessibilityClick: () -> Unit,
  ) {
    val isSelected = selectedTab == tab
    val title = expandedTabTitle(tab)
    val tint = if (highlighted) selectedColor else unselectedColor
    Box(
      Modifier
        .padding(start = RAIL_INSET, bottom = 4.dp)
        .height(ITEM_HEIGHT)
        .width(lerp(ITEM_HEIGHT, EXPANDED_RAIL_WIDTH - RAIL_INSET * 2, fraction))
        .onPlaced { coords ->
          val h = coords.size.height.toFloat()
          if (h > 0f) {
            onMeasuredSpan(GlassPillSpan(left = coords.positionInParent().y, width = h))
          }
        }
        .clip(CircleShape)
        .semantics(mergeDescendants = true) {
          role = Role.Tab
          selected = isSelected
          contentDescription = title
          onClick {
            onAccessibilityClick()
            true
          }
        },
    ) {
      Row(
        Modifier.fillMaxHeight().padding(start = (ITEM_HEIGHT - ICON_SIZE) / 2).clipToBounds(),
        verticalAlignment = Alignment.CenterVertically,
      ) {
        Icon(tabIconPainter(tab), contentDescription = null, tint = tint)
        Text(
          title,
          Modifier.padding(start = 12.dp).alpha(labelAlpha(fraction)).clearAndSetSemantics {},
          color = tint,
          style = MaterialTheme.typography.labelLarge,
          fontSize = (14 * textScale).sp,
          maxLines = 1,
          softWrap = false,
        )
      }
    }
  }

  private fun tabTitle(tab: String) = tabTitles[tab] ?: when (tab) {
    "threads" -> "Chats"
    "github" -> "GitHub"
    "pullRequests" -> "Pulls"
    "issues" -> "Issues"
    "machines" -> "Machines"
    "workflows" -> "Workflows"
    "usage" -> "Usage"
    else -> "Settings"
  }

  private fun expandedTabTitle(tab: String) =
    expandedTabTitles[tab] ?: if (tab == "pullRequests") "Pull requests" else tabTitle(tab)

  @Composable
  private fun tabIconPainter(tab: String) = painterResource(
    when (tab) {
      "threads" -> R.drawable.t3_chats
      "github" -> R.drawable.t3_github
      "pullRequests" -> R.drawable.t3_pull_requests
      "issues" -> R.drawable.t3_issues
      "machines" -> R.drawable.t3_machines
      "workflows" -> R.drawable.t3_workflows
      "usage" -> R.drawable.t3_usage
      else -> R.drawable.t3_settings
    },
  )

  private companion object {
    val RAIL_WIDTH = 72.dp
    val EXPANDED_RAIL_WIDTH = 240.dp
    val RAIL_INSET = 12.dp
    val ITEM_HEIGHT = 48.dp
    val FAB_SIZE = 48.dp
    val ICON_SIZE = 24.dp
    val RAIL_SHADOW = 6.dp
    const val DISABLED_ALPHA = 0.4f
    const val HOLD_TO_SCRUB_MS = 90L
    const val INACTIVE_HOLD_TO_SCRUB_MS = 170L

    fun labelAlpha(fraction: Float) = ((fraction - 0.5f) / 0.5f).coerceIn(0f, 1f)
  }
}

internal data class FloatingTabDensitySpec(
  val showLabels: Boolean,
  val rowHorizontalPaddingDp: Float,
  val cellHorizontalPaddingDp: Float,
  val iconSizeDp: Float,
  val labelFontSp: Float,
  val labelLineHeightSp: Float,
  val letterSpacingSp: Float,
  val iconLabelSpacingDp: Float,
)

/**
 * Adapts the floating glass tab bar to tight sidebar widths (240–340dp) so outer labels like
 * "Settings" stay clear of the semicircular pill ends instead of clipping.
 */
internal fun resolveFloatingTabDensity(
  pillWidthDp: Float,
  tabCount: Int,
  textScale: Float,
): FloatingTabDensitySpec {
  val safeCount = tabCount.coerceAtLeast(1)
  val clampedScale = textScale.coerceIn(0.9f, 1.25f)
  val rowPadH = if (pillWidthDp > 0f && pillWidthDp < 240f) 4f else 6f
  val usableWidth = (pillWidthDp - rowPadH * 2f).coerceAtLeast(0f)
  val rawCellDp = if (pillWidthDp > 1f) usableWidth / safeCount else 72f
  val effectiveCellDp = rawCellDp / clampedScale
  return when {
    effectiveCellDp < 52f -> FloatingTabDensitySpec(
      showLabels = false,
      rowHorizontalPaddingDp = rowPadH,
      cellHorizontalPaddingDp = 1f,
      iconSizeDp = 20f * textScale.coerceIn(0.9f, 1.15f),
      labelFontSp = 9f,
      labelLineHeightSp = 11f,
      letterSpacingSp = -0.2f,
      iconLabelSpacingDp = 0f,
    )
    effectiveCellDp < 68f -> FloatingTabDensitySpec(
      showLabels = true,
      rowHorizontalPaddingDp = rowPadH,
      cellHorizontalPaddingDp = 2f,
      iconSizeDp = 18.5f * textScale.coerceIn(0.88f, 1.1f),
      labelFontSp = 9.5f * textScale.coerceIn(0.88f, 1.05f),
      labelLineHeightSp = 11.5f,
      letterSpacingSp = -0.15f,
      iconLabelSpacingDp = 1.5f,
    )
    else -> FloatingTabDensitySpec(
      showLabels = true,
      rowHorizontalPaddingDp = rowPadH,
      cellHorizontalPaddingDp = 2f,
      iconSizeDp = 19.5f * textScale.coerceIn(0.9f, 1.15f),
      labelFontSp = 10f * textScale.coerceIn(0.9f, 1.15f),
      labelLineHeightSp = 12.5f,
      letterSpacingSp = 0f,
      iconLabelSpacingDp = 2f,
    )
  }
}
