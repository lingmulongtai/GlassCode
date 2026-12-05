package expo.modules.t3liquidglass

import android.content.Context
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.absoluteOffset
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.selection.selectable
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.AbsoluteAlignment
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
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
import kotlin.math.roundToInt

/**
 * CodexBar-android Liquid Glass floating navigation bar (with Glisse press-and-drag refracting
 * lens, live CONTENT backdrop refraction, and continuous horizontal pager sync) + frosted rail.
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

  private val onTabSelected by EventDispatcher()
  private val onNewThread by EventDispatcher()
  private val onOverlayChange by EventDispatcher()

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
    val speed = T3GlassRuntimeState.animationSpeed
    val latestTabs by rememberUpdatedState(tabs)
    val haptic by rememberUpdatedState(LocalHapticFeedback.current)
    val lensBackdrop = rememberComposeGlassBackdrop()
    var dragPosition by remember { mutableStateOf<Float?>(null) }
    var releaseStartPosition by remember { mutableStateOf<Float?>(null) }
    var releasedTab by remember { mutableStateOf<Int?>(null) }
    var activeTabPressed by remember { mutableStateOf(false) }
    val lifted = activeTabPressed || dragPosition != null
    GlassLiftHaptics(lifted)

    var lastPulsedTab by remember { mutableStateOf(selectedTab) }
    LaunchedEffect(selectedTab) {
      if (lastPulsedTab != selectedTab) {
        lastPulsedTab = selectedTab
        T3GlassBackdropRegistry.pulseTransitionFrames(480L)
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
    LaunchedEffect(isDragging, followingExternalPager, settleTarget, speed) {
      if (isDragging) {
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
    val canFollowPager = canReleaseGlassTabLanding(
      releasedTab = releasedTab,
      selectedIndex = selectedIndex,
      settledPosition = settledPosition,
      externalPager = externalPager,
    )
    LaunchedEffect(releasedTab, canFollowPager) {
      if (canFollowPager) releasedTab = null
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
      animationSpec = spring(dampingRatio = 0.88f, stiffness = AppAnimationSpeed.stiffness(1800f, speed)),
      label = "glass_tab_lift",
    )

    val barTint = if (dark) Color(0xFF222226).copy(alpha = 0.46f) else Color.White.copy(alpha = 0.58f)
    val barFallback = if (dark) Color(0xFF1C1C1E).copy(alpha = 0.62f) else Color.White.copy(alpha = 0.88f)
    val barRim = if (dark) Color.White.copy(alpha = 0.16f) else Color.Black.copy(alpha = 0.10f)
    val selectedColor = if (actionColor != 0) Color(actionColor) else if (dark) Color(0xFF0091FF) else Color(0xFF0088FF)
    val unselectedColor = if (dark) Color.White else Color.Black

    val density = LocalDensity.current
    var pillWidthPx by remember { mutableIntStateOf(0) }
    var pillHeightPx by remember { mutableIntStateOf(0) }
    val outerPadPx = with(density) { 8.dp.roundToPx() }
    val resolvedWidthPx = if (pillWidthPx > 0) pillWidthPx else (this@T3GlassNavigationBarView.width - outerPadPx * 2).coerceAtLeast(1)
    val resolvedHeightPx = if (pillHeightPx > 0) pillHeightPx else (this@T3GlassNavigationBarView.height - outerPadPx * 2).coerceAtLeast(1)
    val pillWidthDp = with(density) { resolvedWidthPx.toDp() }
    val pillHeightDp = with(density) { resolvedHeightPx.toDp() }
    val cell = ((pillWidthDp - 8.dp) / tabs.size).coerceAtLeast(1.dp)

    Box(
      Modifier
        .fillMaxSize()
        .padding(8.dp)
        .onSizeChanged { measured ->
          pillWidthPx = measured.width
          pillHeightPx = measured.height
        }
        .selectableGroup()
        .pointerInput(tabs.size, rtl) {
          awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            if (latestTabs.isEmpty()) return@awaitEachGesture
            val inset = 4.dp.toPx()
            fun fingerTabPos(x: Float): Float {
              val trackWidth = (size.width - 2f * inset).coerceAtLeast(1f)
              return glassTabPosition(x - inset, trackWidth, latestTabs.size, rtl)
            }
            var currentFingerPos = fingerTabPos(down.position.x)
            val tappedIdx = currentFingerPos.roundToInt().coerceIn(0, latestTabs.lastIndex)
            val startedOnActive = shouldGrabActiveGlassTab(currentFingerPos, latestLogical)
            var grabOffset = if (startedOnActive) latestLogical - currentFingerPos else 0f
            var isScrubbing = false
            var hasMovedHorizontally = false
            var lastHapticIndex = resolveGlassTabHighlightIndex(latestLogical, latestTabs.size)
            fun applyScrubPosition(fingerPos: Float, offset: Float) {
              val nextPos = glassTabClampedDragPosition(fingerPos, offset, latestTabs.size)
              dragPosition = nextPos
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
                    if (isScrubbing) {
                      val finalPos = dragPosition ?: fingerTabPos(change.position.x)
                      val finalIdx = finalPos.roundToInt().coerceIn(0, latestTabs.lastIndex)
                      releaseStartPosition = finalPos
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
                  if (!startedOnActive) grabOffset = 0f
                }
                if (isScrubbing) {
                  change.consume()
                  applyScrubPosition(currentFingerPos, grabOffset)
                }
              }
            } finally {
              activeTabPressed = false
              dragPosition = null
            }
          }
        },
    ) {
      val visual = if (rtl) tabs.lastIndex - logical else logical
      val liftHeight = 16.dp * lift
      val lensActive = lift > 0.01f

      Box(Modifier.fillMaxSize().composeGlassBackdropSource(lensBackdrop, active = lensActive)) {
        ComposeGlassSurface(
          nativeChannel = GlassBackdropChannel.CONTENT,
          shape = CircleShape,
          tint = barTint,
          fallback = barFallback,
          rim = barRim,
          tuningGroup = GlassSurfaceGroup.NAVIGATION,
          modifier = Modifier.fillMaxSize(),
          blurRadius = 3.dp,
          refraction = 0.56f,
          bendReachScale = 1.6f,
          dispersion = 0.45f,
          shaderRimShine = 0.16f,
          saturation = 1.15f,
          elevation = if (dark) 2.dp else 4.dp,
        ) {}
        Row(Modifier.fillMaxSize().padding(4.dp)) {
          val highlightedIndex = resolveGlassTabHighlightIndex(logical, tabs.size)
          tabs.forEachIndexed { index, tab ->
            val highlighted = index == highlightedIndex
            val tint = if (highlighted) selectedColor else unselectedColor
            Box(
              Modifier
                .weight(1f)
                .fillMaxHeight()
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
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(1.dp),
              ) {
                Icon(
                  painter = tabIconPainter(tab),
                  contentDescription = null,
                  tint = tint,
                  modifier = Modifier.size((23 * textScale.coerceIn(0.9f, 1.2f)).dp),
                )
                Text(
                  text = tabTitle(tab),
                  color = tint,
                  fontSize = (10 * textScale.coerceIn(0.9f, 1.15f)).sp,
                  lineHeight = 13.sp,
                  fontWeight = if (highlighted) FontWeight.SemiBold else FontWeight.Medium,
                  maxLines = 1,
                  overflow = TextOverflow.Ellipsis,
                )
              }
            }
          }
        }
      }

      ComposeGlassSurface(
        tuningGroup = GlassSurfaceGroup.NAVIGATION,
        localBackdrop = if (lensActive) lensBackdrop else null,
        shape = CircleShape,
        tint = if (dark) Color.White.copy(alpha = 0.145f * (1f - lift * 0.62f))
        else Color.Black.copy(alpha = 0.10f * (1f - lift * 0.70f)),
        fallback = if (dark) Color.White.copy(alpha = 0.145f) else Color.Black.copy(alpha = 0.10f),
        rim = Color.White.copy(alpha = if (dark) 0.22f else 0.48f),
        blurRadius = 0.1.dp,
        refraction = 0.65f * lift,
        bendReachScale = 1.35f,
        elevation = lift.dp * if (dark) 0 else 7,
        modifier = Modifier
          .align(AbsoluteAlignment.TopLeft)
          .absoluteOffset {
            IntOffset(
              (4.dp.toPx() + cell.toPx() * visual - 12.dp.toPx() * lift).roundToInt(),
              (4.dp.toPx() - liftHeight.toPx() / 2f).roundToInt(),
            )
          }
          .width((cell + 24.dp * lift).coerceAtLeast(1.dp))
          .wrapContentHeight(Alignment.Top, unbounded = true)
          .height((pillHeightDp - 8.dp + liftHeight).coerceAtLeast(1.dp)),
      ) {}
    }
  }

  @Composable
  private fun GlassNavigationRail() {
    var expanded by remember { mutableStateOf(false) }
    var roomy by remember { mutableStateOf(false) }
    val speed = T3GlassRuntimeState.animationSpeed
    val progress by animateFloatAsState(
      targetValue = if (expanded && roomy) 1f else 0f,
      animationSpec = spring(dampingRatio = 0.9f, stiffness = AppAnimationSpeed.stiffness(700f, speed)),
      label = "glass_rail",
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
    val density = LocalDensity.current
    val selectedColor = if (actionColor != 0) Color(actionColor) else if (dark) Color(0xFF0091FF) else Color(0xFF0088FF)
    val unselectedColor = if (dark) Color.White else Color.Black
    val railTint = if (dark) Color(0xFF222226).copy(alpha = 0.56f) else Color.White.copy(alpha = 0.72f)
    val railFallback = if (dark) Color(0xFF1C1C1E).copy(alpha = 0.78f) else Color(0xFFF4F6FB).copy(alpha = 0.92f)
    val railRim = if (dark) Color.White.copy(alpha = 0.16f) else Color.White.copy(alpha = 0.65f)

    Box(
      Modifier.fillMaxSize().onSizeChanged {
        roomy = with(density) { it.width.toDp() } >= EXPANDED_RAIL_WIDTH
      },
    ) {
      val fraction = progress.coerceIn(0f, 1f)
      val railShape = RoundedCornerShape(topEnd = 22.dp * fraction, bottomEnd = 22.dp * fraction)
      if (fraction > 0f) {
        Scrim(contentDescription = "Close navigation rail", onClick = { expanded = false }, alpha = { fraction })
      }
      ComposeGlassSurface(
        nativeChannel = GlassBackdropChannel.WALLPAPER,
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
        modifier = Modifier
          .fillMaxHeight()
          .width(lerp(RAIL_WIDTH, EXPANDED_RAIL_WIDTH, progress.coerceAtLeast(0f)))
          .shadow(RAIL_SHADOW * fraction, railShape, clip = false),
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
          tabs.forEach { tab ->
            RailItem(tab, fraction, selectedColor, unselectedColor) {
              expanded = false
              onTabSelected(mapOf("tab" to tab))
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
    selectedColor: Color,
    unselectedColor: Color,
    onClick: () -> Unit,
  ) {
    val selected = selectedTab == tab
    val title = expandedTabTitle(tab)
    val tint = if (selected) selectedColor else unselectedColor
    val indicator = if (dark) Color.White.copy(alpha = 0.14f) else Color.Black.copy(alpha = 0.08f)
    Box(
      Modifier
        .padding(start = RAIL_INSET, bottom = 4.dp)
        .height(ITEM_HEIGHT)
        .width(lerp(ITEM_HEIGHT, EXPANDED_RAIL_WIDTH - RAIL_INSET * 2, fraction))
        .clip(CircleShape)
        .background(if (selected) indicator else Color.Transparent)
        .selectable(selected = selected, role = Role.Tab, onClick = onClick)
        .semantics { contentDescription = title },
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
