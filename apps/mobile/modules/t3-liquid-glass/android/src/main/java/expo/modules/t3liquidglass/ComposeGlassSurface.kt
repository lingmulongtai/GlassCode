package expo.modules.t3liquidglass

import android.graphics.Color as AndroidColor
import android.os.Build
import android.os.Looper
import android.view.View
import android.view.ViewTreeObserver
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.addOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.GraphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

@Stable
class ComposeGlassBackdrop internal constructor(internal val layer: GraphicsLayer) {
  internal var originInRoot by mutableStateOf(Offset.Zero)
  internal var coordinateRoot by mutableStateOf<LayoutCoordinates?>(null)
  internal var coordinates: LayoutCoordinates? = null
  internal var generation by mutableIntStateOf(0)
  internal var externalInvalidationTick by mutableIntStateOf(0)

  internal fun updateCoordinates(coords: LayoutCoordinates) {
    coordinates = coords
    if (coords.isAttached) {
      originInRoot = coords.positionInRoot()
      coordinateRoot = coords.findRootCoordinates()
    }
  }

  internal fun liveOriginInRoot(): Offset {
    // Read Snapshot state so draw scopes re-run whenever the backdrop source moves.
    val tracked = originInRoot
    val coords = coordinates
    return if (coords != null && coords.isAttached) coords.positionInRoot() else tracked
  }

  internal fun liveCoordinateRoot(): LayoutCoordinates? {
    val tracked = coordinateRoot
    val coords = coordinates
    return if (coords != null && coords.isAttached) coords.findRootCoordinates() else tracked
  }

  internal fun bumpExternalInvalidation() {
    externalInvalidationTick++
  }
}

@Composable
fun rememberComposeGlassBackdrop(): ComposeGlassBackdrop {
  val layer = rememberGraphicsLayer()
  return remember(layer) { ComposeGlassBackdrop(layer) }
}

fun Modifier.composeGlassBackdropSource(
  backdrop: ComposeGlassBackdrop,
  active: Boolean = true,
): Modifier = this
  .onPlaced { backdrop.updateCoordinates(it) }
  .onGloballyPositioned { backdrop.updateCoordinates(it) }
  .graphicsLayer()
  .drawWithContent {
    if (active && size.width >= 1f && size.height >= 1f) {
      // Read externalInvalidationTick so scrolling/updating child glass surfaces refresh this layer.
      backdrop.externalInvalidationTick
      val recorded = runCatching {
        backdrop.layer.record { this@drawWithContent.drawContent() }
        drawLayer(backdrop.layer)
        true
      }.getOrDefault(false)
      if (recorded) {
        Snapshot.withoutReadObservation { backdrop.generation++ }
      } else {
        drawContent()
      }
    } else {
      drawContent()
    }
  }

/**
 * Sizes and positions a liquid glass lens at its real physical bounds without graphicsLayer scale,
 * so the refracted backdrop stays 1:1 screen-locked and never zooms like a scaled screenshot.
 */
internal fun Modifier.liquidLensLayout(frameProvider: () -> GlassLensFrame): Modifier =
  this.layout { measurable, _ ->
    val frame = frameProvider()
    val widthPx = frame.width.roundToInt().coerceAtLeast(1)
    val heightPx = frame.height.roundToInt().coerceAtLeast(1)
    val placeable = measurable.measure(Constraints.fixed(widthPx, heightPx))
    layout(0, 0) {
      placeable.place(frame.left.roundToInt(), frame.top.roundToInt())
    }
  }

private class ComposePositionHolder {
  var value by mutableStateOf(Offset.Zero)
  var coordinateRoot by mutableStateOf<LayoutCoordinates?>(null)
  var coordinates: LayoutCoordinates? = null

  fun update(coords: LayoutCoordinates) {
    coordinates = coords
    if (coords.isAttached) {
      value = coords.positionInRoot()
      coordinateRoot = coords.findRootCoordinates()
    }
  }

  fun livePositionInRoot(): Offset {
    // Read Snapshot state so drawBehind re-runs whenever placement or ancestor offset moves.
    val tracked = value
    val coords = coordinates
    return if (coords != null && coords.isAttached) coords.positionInRoot() else tracked
  }

  fun liveCoordinateRoot(): LayoutCoordinates? {
    val tracked = coordinateRoot
    val coords = coordinates
    return if (coords != null && coords.isAttached) coords.findRootCoordinates() else tracked
  }
}

private class ComposeContentConsumerHolder {
  var wallpaperRegistration: T3GlassBackdropRegistry.Slot.ConsumerRegistration? = null
  var registration: T3GlassBackdropRegistry.Slot.ConsumerRegistration? = null
}

private class ComposeWindowBackdropTracker {
  var lastHostWindowX: Int = Int.MIN_VALUE
  var lastHostWindowY: Int = Int.MIN_VALUE
  var lastWallpaperVersion: Long = Long.MIN_VALUE
  var lastWallpaperPositionVersion: Long = Long.MIN_VALUE
  var lastContentVersion: Long = -1L
  var lastWallpaperWindowX: Int = Int.MIN_VALUE
  var lastWallpaperWindowY: Int = Int.MIN_VALUE
  var lastWallpaperOriginDeltaX: Int = 0
  var lastWallpaperOriginDeltaY: Int = 0
  var lastConsumerW: Int = 0
  var lastConsumerH: Int = 0
  var lastBleedPx: Int = 32
  var lastPosInRootX: Float = 0f
  var lastPosInRootY: Float = 0f
  var lastConsumedBounds: GlassIntRect = GlassIntRect()
  var lastInViewport: Boolean = true
  var inScopeRevision: Long = 0L
  var lastEffectivelyVisible: Boolean = true
  var skippedPriorSiblingsOnLastDraw: Boolean = false

  @Volatile
  var pendingScrollInvalidation: Boolean = false
}

/**
 * Only truly static wallpaper-only surfaces may reuse the shared pre-blurred wallpaper texture.
 * Any live content, local backdrop, veil, or active motion renders raw layers through the live lens.
 */
internal fun shouldUsePreBlurredWallpaper(
  hasWallpaper: Boolean,
  hasContent: Boolean,
  hasLocalBackdrop: Boolean,
  hasVeil: Boolean,
  isMoving: Boolean,
  blurRadiusPx: Float,
  isLiveAnimated: Boolean = false,
): Boolean =
  hasWallpaper && !isLiveAnimated && !hasContent && !hasLocalBackdrop && !hasVeil && !isMoving && blurRadiusPx > 0f

internal fun shouldApplyAsyncComposeBackdropInvalidation(
  hasEverDrawn: Boolean,
  wallpaperVersion: Long,
  lastWallpaperVersion: Long,
  wallpaperPositionVersion: Long,
  lastWallpaperPositionVersion: Long,
  wantsContentBackdrop: Boolean,
  sampledContentVersion: Long,
  lastContentVersion: Long,
): Boolean {
  if (!hasEverDrawn) return true
  if (wallpaperVersion != lastWallpaperVersion) return true
  if (wallpaperPositionVersion != lastWallpaperPositionVersion) return true
  if (wantsContentBackdrop && sampledContentVersion != lastContentVersion) return true
  return false
}

/** Smoothly scales optical material strength in [0, 1] so lenses materialize/dematerialize without pops. */
internal fun scaleGlassMaterialByStrength(
  material: GlassMaterial,
  strength: Float,
): GlassMaterial {
  val s = if (strength.isFinite()) strength.coerceIn(0f, 1f) else 1f
  if (s >= 0.999f) return material
  return material.copy(
    frost = material.frost * s,
    bend = material.bend * s,
    dispersion = material.dispersion * s,
    shine = material.shine * s,
    saturation = 1f + (material.saturation - 1f) * s,
  )
}

internal data class ComposeBlurLayerCacheKey(
  val isLocal: Boolean,
  val wallpaperVersion: Long,
  val contentVersion: Long,
  val localGeneration: Int,
  val windowX: Int,
  val windowY: Int,
  val width: Int,
  val height: Int,
  val settingsRevision: Long,
  val localOffsetXBits: Int = 0,
  val localOffsetYBits: Int = 0,
  val blurRadiusCentiPx: Int = 0,
  val windowTokenIdentity: Int = 0,
  val hasWallpaper: Boolean = false,
  val hasContent: Boolean = false,
  val wallpaperWindowX: Int = 0,
  val wallpaperWindowY: Int = 0,
  val subPixelXBits: Int = 0,
  val subPixelYBits: Int = 0,
  val veilColor: Int = 0,
  val isMoving: Boolean = false,
  val priorSiblingSignature: Long = 0L,
  val inScopeRevision: Long = 0L,
)

internal class ComposeSurfaceDrawCache {
  private var blurRadius = -1f
  private var blurEffect: BlurEffect? = null
  private var rimWidth = -1f
  private var rimHeight = -1f
  private var rimColor = Color.Unspecified
  private var rimBrush: Brush? = null
  private var innerBevelHeight = -1f
  private var innerBevelAlphaQuantized = -1
  private var innerBevelBrush: Brush? = null
  private var hasAssignedRenderEffect = false
  private var lastRenderEffect: androidx.compose.ui.graphics.RenderEffect? = null
  private var hasRecordedBlurLayer = false
  private var lastBlurKey: ComposeBlurLayerCacheKey? = null
  var lastUsedPreBlurredWallpaper = false
    private set
  var lastUsedQuartzCore = false

  fun shouldRecordBlurLayer(key: ComposeBlurLayerCacheKey): Boolean =
    key.isMoving || !hasRecordedBlurLayer || lastBlurKey != key

  fun markBlurLayerRecorded(
    key: ComposeBlurLayerCacheKey,
    usedPreBlurredWallpaper: Boolean = false,
  ) {
    lastUsedPreBlurredWallpaper = usedPreBlurredWallpaper
    if (key.isMoving) {
      // Never retain transient motion frames in the static cache.
      hasRecordedBlurLayer = false
      lastBlurKey = null
    } else {
      lastBlurKey = key
      hasRecordedBlurLayer = true
    }
  }

  fun hasValidStaticLayer(): Boolean = hasRecordedBlurLayer

  fun invalidateBlurLayer() {
    hasRecordedBlurLayer = false
    lastBlurKey = null
    lastUsedPreBlurredWallpaper = false
  }

  fun applyRenderEffectIfChanged(
    layer: GraphicsLayer,
    effect: androidx.compose.ui.graphics.RenderEffect?,
  ) {
    if (hasAssignedRenderEffect && lastRenderEffect === effect) return
    hasAssignedRenderEffect = true
    lastRenderEffect = effect
    layer.renderEffect = effect
  }

  fun fallbackBlur(radius: Float): BlurEffect {
    val existing = blurEffect
    if (existing != null && blurRadius == radius) return existing
    return BlurEffect(radius, radius, TileMode.Clamp).also {
      blurRadius = radius
      blurEffect = it
    }
  }

  fun rimBrush(width: Float, height: Float, color: Color): Brush {
    val existing = rimBrush
    if (existing != null && rimWidth == width && rimHeight == height && rimColor == color) {
      return existing
    }
    val topHighlight = lerp(color, Color.White, 0.24f)
      .copy(alpha = (color.alpha * 1.08f).coerceIn(0f, 1f))
    val warmBounce = lerp(color, WARM_COMPOSE_RIM_BOUNCE, 0.14f)
      .copy(alpha = (color.alpha * 0.86f).coerceIn(0f, 1f))
    return Brush.linearGradient(
      0f to topHighlight,
      0.30f to color.copy(alpha = color.alpha * 0.54f),
      0.56f to color.copy(alpha = color.alpha * 0.30f),
      0.82f to color.copy(alpha = color.alpha * 0.58f),
      1f to warmBounce,
      start = Offset.Zero,
      end = Offset(width, height),
    ).also {
      rimWidth = width
      rimHeight = height
      rimColor = color
      rimBrush = it
    }
  }

  fun innerBevelBrush(height: Float, rimAlpha: Float): Brush {
    val alphaQuantized = (rimAlpha.coerceIn(0f, 1f) * 255f).roundToInt()
    val existing = innerBevelBrush
    if (existing != null && innerBevelHeight == height && innerBevelAlphaQuantized == alphaQuantized) {
      return existing
    }
    val intensity = (rimAlpha.coerceIn(0f, 1f) * 2.2f).coerceIn(0f, 1f)
    return Brush.verticalGradient(
      0f to Color.White.copy(alpha = (0.14f * intensity).coerceIn(0f, 0.18f)),
      0.38f to Color.Transparent,
      0.66f to Color.Transparent,
      1f to Color.Black.copy(alpha = (0.22f * intensity).coerceIn(0f, 0.24f)),
      startY = 0f,
      endY = height,
    ).also {
      innerBevelHeight = height
      innerBevelAlphaQuantized = alphaQuantized
      innerBevelBrush = it
    }
  }

  private companion object {
    val WARM_COMPOSE_RIM_BOUNCE = Color(0xFFFFF4E6)
  }
}

/**
 * Shared Compose GlassSurface supporting composited native (wallpaper + live content scope)
 * and intra-Compose backdrop lens sampling for floating bars, switches, sliders, pills, and buttons.
 */
@Composable
fun ComposeGlassSurface(
  shape: Shape,
  tint: Color,
  fallback: Color,
  rim: Color,
  modifier: Modifier = Modifier,
  localBackdrop: ComposeGlassBackdrop? = null,
  nativeChannel: GlassBackdropChannel = GlassBackdropChannel.NONE,
  blurRadius: Dp = 5.dp,
  refraction: Float = 0.45f,
  dispersion: Float = 0.4f,
  bendReachScale: Float = 1f,
  shaderRimShine: Float = 0.14f,
  saturation: Float = 1.12f,
  elevation: Dp = 6.dp,
  contentAlignment: Alignment = Alignment.Center,
  tuningGroup: GlassSurfaceGroup = GlassSurfaceGroup.CONTROLS,
  lensStrength: Float = 1f,
  isMoving: Boolean = false,
  compositeNativeBehindLocal: Boolean = true,
  enclosingLocalBackdrop: ComposeGlassBackdrop? = null,
  dark: Boolean = true,
  glassMode: QuartzCoreGlassMode = QuartzCoreGlassMode.REGULAR,
  clarityOverride: Float? = null,
  content: @Composable BoxScope.() -> Unit,
) {
  val tuning = T3GlassRuntimeState.style.tuning(tuningGroup)
  val clarity = clarityOverride ?: T3GlassRuntimeState.clarity
  val baseMaterial = tuning.resolve(
    GlassMaterial(
      frost = blurRadius.value,
      bend = refraction,
      dispersion = dispersion,
      rim = rim.alpha,
      shine = shaderRimShine,
      saturation = saturation,
      tint = tint.alpha,
      reach = bendReachScale,
    ),
  )
  val material = scaleGlassMaterialByStrength(baseMaterial, lensStrength)
  val effectiveRim = rim.copy(alpha = material.rim)
  val effectiveTint = tint.copy(alpha = material.tint)
  val effectiveFallback = fallback.copy(alpha = resolveGlassFallbackAlpha(fallback.alpha))
  val blurLayer = rememberGraphicsLayer()
  val lens = remember {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) GlassLens() else null
  }
  val position = remember { ComposePositionHolder() }
  val drawCache = remember { ComposeSurfaceDrawCache() }
  val windowTracker = remember { ComposeWindowBackdropTracker() }
  val priorSiblingBackdrop = remember { GlassPriorSiblingBackdrop() }
  val recordedScopeDependencies = remember { ArrayList<T3GlassBackdropScopeView>(4) }
  val hostLoc = remember { IntArray(2) }
  val drawRootWindowLoc = remember { IntArray(2) }
  val drawRootScreenLoc = remember { IntArray(2) }
  val drawWindowScreenOrigin = remember { IntArray(2) }
  val outlinePath = remember { Path() }
  val innerOutlinePath = remember { Path() }
  val hostView = LocalView.current
  val hostVisible = LocalGlassHostVisible.current
  val contentConsumerHolder = remember { ComposeContentConsumerHolder() }
  val wantsNativeBackdrop = nativeChannel != GlassBackdropChannel.NONE
  val wantsContentBackdrop = nativeChannel.samplesContent
  DisposableEffect(hostView, hostVisible) {
    if (!hostVisible || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      onDispose {}
    } else {
      val releaseTilt = T3GlassTiltLight.acquireComposeConsumer(hostView.context)
      onDispose { releaseTilt() }
    }
  }
  var backdropTick by remember { mutableIntStateOf(0) }
  val transitionSettleCallback = remember(hostView, enclosingLocalBackdrop) {
    {
      if (windowTracker.skippedPriorSiblingsOnLastDraw && isViewEffectivelyVisible(hostView)) {
        windowTracker.skippedPriorSiblingsOnLastDraw = false
        backdropTick++
        enclosingLocalBackdrop?.bumpExternalInvalidation()
        runCatching { Snapshot.sendApplyNotifications() }
      }
    }
  }
  DisposableEffect(hostView, wantsNativeBackdrop, wantsContentBackdrop, hostVisible, enclosingLocalBackdrop) {
    if (!wantsNativeBackdrop || !hostVisible) {
      contentConsumerHolder.wallpaperRegistration = null
      contentConsumerHolder.registration = null
      windowTracker.skippedPriorSiblingsOnLastDraw = false
      T3GlassBackdropRegistry.removeTransitionSettleCallback(transitionSettleCallback)
      T3GlassBackdropRegistry.clearConsumerRenderDependencies(drawCache)
      priorSiblingBackdrop.clear()
      onDispose {}
    } else {
      val notifyBackdropChanged = { force: Boolean ->
        val apply: () -> Unit = {
          if (isViewEffectivelyVisible(hostView)) {
            val wallpaperSlot = T3GlassBackdropRegistry.wallpaper
            val sampledContentVersion =
              if (!force && wantsContentBackdrop && !windowTracker.lastConsumedBounds.isEmpty) {
                T3GlassBackdropRegistry.sampledScopesVersionFor(
                  consumerBounds = windowTracker.lastConsumedBounds,
                  consumerWindowToken = hostView.windowToken,
                  consumerView = hostView,
                )
              } else {
                windowTracker.lastContentVersion
              }
            if (
              force ||
              shouldApplyAsyncComposeBackdropInvalidation(
                hasEverDrawn = windowTracker.lastWallpaperVersion != Long.MIN_VALUE,
                wallpaperVersion = wallpaperSlot.version,
                lastWallpaperVersion = windowTracker.lastWallpaperVersion,
                wallpaperPositionVersion = wallpaperSlot.positionVersion,
                lastWallpaperPositionVersion = windowTracker.lastWallpaperPositionVersion,
                wantsContentBackdrop = wantsContentBackdrop,
                sampledContentVersion = sampledContentVersion,
                lastContentVersion = windowTracker.lastContentVersion,
              )
            ) {
              backdropTick++
              enclosingLocalBackdrop?.bumpExternalInvalidation()
            }
          }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
          apply()
        } else {
          hostView.post(apply)
        }
      }
      val notifyWallpaperBeforeDraw: (View?) -> Unit = {
        if (
          !T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop &&
          isViewEffectivelyVisible(hostView)
        ) {
          val trackedBounds = windowTracker.lastConsumedBounds
          val rootView = if (hostView.isAttachedToWindow) hostView.rootView else null
          val offScreen =
            !trackedBounds.isEmpty &&
              rootView != null &&
              rootView.width > 0 &&
              rootView.height > 0 &&
              !trackedBounds.overlaps(0, 0, rootView.width, rootView.height)
          if (!offScreen) {
            backdropTick++
            enclosingLocalBackdrop?.bumpExternalInvalidation()
            runCatching { Snapshot.sendApplyNotifications() }
          }
        }
      }
      val notifyContentBeforeDraw: (View?) -> Unit = {
        if (
          !T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop &&
          isViewEffectivelyVisible(hostView)
        ) {
          windowTracker.inScopeRevision++
          backdropTick++
          enclosingLocalBackdrop?.bumpExternalInvalidation()
          runCatching { Snapshot.sendApplyNotifications() }
        }
      }
      val initialVisible = isViewEffectivelyVisible(hostView)
      windowTracker.lastEffectivelyVisible = initialVisible
      val wallpaperReg = T3GlassBackdropRegistry.wallpaper.registerConsumer(
        visible = initialVisible,
        consumerView = hostView,
        needsScopeSnapshot = false,
        needsInScopeUpdates = false,
        beforeDrawCallback = notifyWallpaperBeforeDraw,
      ) {
        notifyBackdropChanged(false)
      }
      // Register on CONTENT even inside an ancestor scope: findSampleableScopes excludes the
      // consumer's own/later scopes, while prior-sibling sampling + scoped notifications avoid loops.
      val contentReg =
        if (wantsContentBackdrop) {
          T3GlassBackdropRegistry.content.registerConsumer(
            visible = initialVisible,
            consumerView = hostView,
            needsScopeSnapshot = true,
            needsInScopeUpdates = false,
            beforeDrawCallback = notifyContentBeforeDraw,
          ) {
            notifyBackdropChanged(false)
          }
        } else {
          null
        }
      contentConsumerHolder.wallpaperRegistration = wallpaperReg
      contentConsumerHolder.registration = contentReg
      if (initialVisible) {
        notifyBackdropChanged(true)
      }
      onDispose {
        contentConsumerHolder.wallpaperRegistration = null
        contentConsumerHolder.registration = null
        windowTracker.lastInViewport = true
        windowTracker.skippedPriorSiblingsOnLastDraw = false
        T3GlassBackdropRegistry.removeTransitionSettleCallback(transitionSettleCallback)
        T3GlassBackdropRegistry.clearConsumerRenderDependencies(drawCache)
        priorSiblingBackdrop.clear()
        wallpaperReg.dispose()
        contentReg?.dispose()
      }
    }
  }
  DisposableEffect(hostView, wantsNativeBackdrop, wantsContentBackdrop, hostVisible, enclosingLocalBackdrop) {
    if (!wantsNativeBackdrop || !hostVisible) {
      onDispose {}
    } else {
      val preDrawLoc = IntArray(2)
      val preDrawRootWindowLoc = IntArray(2)
      val preDrawRootScreenLoc = IntArray(2)
      val preDrawWindowOrigin = IntArray(2)
      val scrollListener =
        if (wantsContentBackdrop) {
          ViewTreeObserver.OnScrollChangedListener {
            if (
              isViewEffectivelyVisible(hostView) &&
              GlassPriorSiblingBackdrop.findOutermostBackdropScope(hostView) == null
            ) {
              windowTracker.pendingScrollInvalidation = true
            }
          }
        } else {
          null
        }
      val preDrawListener = ViewTreeObserver.OnPreDrawListener {
        if (T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop) {
          return@OnPreDrawListener true
        }
        if (!isViewEffectivelyVisible(hostView)) {
          if (windowTracker.lastEffectivelyVisible) {
            windowTracker.lastEffectivelyVisible = false
            contentConsumerHolder.wallpaperRegistration?.setVisible(false)
            val contentReg = contentConsumerHolder.registration
            if (contentReg != null) {
              if (
                windowTracker.lastHostWindowX != Int.MIN_VALUE &&
                windowTracker.lastHostWindowY != Int.MIN_VALUE &&
                windowTracker.lastConsumerW > 0 &&
                windowTracker.lastConsumerH > 0
              ) {
                contentReg.updateBounds(
                  windowX = (windowTracker.lastHostWindowX + windowTracker.lastPosInRootX).roundToInt(),
                  windowY = (windowTracker.lastHostWindowY + windowTracker.lastPosInRootY).roundToInt(),
                  width = windowTracker.lastConsumerW,
                  height = windowTracker.lastConsumerH,
                  bleedPx = windowTracker.lastBleedPx,
                  visible = false,
                  windowToken = hostView.windowToken,
                )
              } else {
                contentReg.setVisible(false)
              }
            }
          }
          return@OnPreDrawListener true
        }
        val becameEffectivelyVisible = !windowTracker.lastEffectivelyVisible
        if (becameEffectivelyVisible) {
          windowTracker.lastEffectivelyVisible = true
          contentConsumerHolder.wallpaperRegistration?.setVisible(true)
        }
        hostView.getLocationInWindow(preDrawLoc)
        val newHostX = preDrawLoc[0]
        val newHostY = preDrawLoc[1]
        val prevPosInRootX = windowTracker.lastPosInRootX
        val prevPosInRootY = windowTracker.lastPosInRootY
        val livePosInRoot = position.coordinates?.takeIf { it.isAttached }?.positionInRoot()
        val currentPosInRootX = livePosInRoot?.x ?: prevPosInRootX
        val currentPosInRootY = livePosInRoot?.y ?: prevPosInRootY
        val posInRootMoved =
          currentPosInRootX != prevPosInRootX || currentPosInRootY != prevPosInRootY
        if (livePosInRoot != null) {
          windowTracker.lastPosInRootX = currentPosInRootX
          windowTracker.lastPosInRootY = currentPosInRootY
        }
        val wallpaperSlot = T3GlassBackdropRegistry.wallpaper
        val moved =
          newHostX != windowTracker.lastHostWindowX ||
            newHostY != windowTracker.lastHostWindowY ||
            posInRootMoved
        val consumerLeft = (newHostX + currentPosInRootX).roundToInt()
        val consumerTop = (newHostY + currentPosInRootY).roundToInt()
        val hasConsumerSize = windowTracker.lastConsumerW > 0 && windowTracker.lastConsumerH > 0
        val newConsumerBounds =
          if (hasConsumerSize) {
            GlassIntRect(
              left = consumerLeft,
              top = consumerTop,
              right = consumerLeft + windowTracker.lastConsumerW,
              bottom = consumerTop + windowTracker.lastConsumerH,
            )
          } else {
            GlassIntRect()
          }
        val hasTrackedBounds =
          hasConsumerSize &&
            windowTracker.lastHostWindowX != Int.MIN_VALUE &&
            windowTracker.lastHostWindowY != Int.MIN_VALUE
        val rootView = hostView.rootView
        val viewportW = if (hostView.isAttachedToWindow) rootView?.width ?: 0 else 0
        val viewportH = if (hostView.isAttachedToWindow) rootView?.height ?: 0 else 0
        val hasValidViewport = viewportW > 0 && viewportH > 0
        val oldVisible = windowTracker.lastInViewport
        val newVisible =
          if (hasValidViewport && hasTrackedBounds) {
            newConsumerBounds.overlaps(0, 0, viewportW, viewportH)
          } else {
            true
          }
        val viewportVisibilityChanged = newVisible != oldVisible
        // Completely off-screen surfaces need no scope republish or Compose snapshot invalidation.
        if (!oldVisible && !newVisible && !becameEffectivelyVisible) {
          if (moved) {
            windowTracker.lastHostWindowX = newHostX
            windowTracker.lastHostWindowY = newHostY
            windowTracker.lastConsumedBounds = newConsumerBounds
          }
          windowTracker.pendingScrollInvalidation = false
          return@OnPreDrawListener true
        }
        // Exit frame (or became effectively visible while still off-screen): mark consumer invisible
        // and sync bounds without wasting a GPU backdrop redraw.
        if (!newVisible) {
          windowTracker.pendingScrollInvalidation = false
          windowTracker.lastHostWindowX = newHostX
          windowTracker.lastHostWindowY = newHostY
          windowTracker.lastConsumedBounds = newConsumerBounds
          windowTracker.lastInViewport = false
          if (wantsContentBackdrop && hasConsumerSize) {
            contentConsumerHolder.registration?.updateBounds(
              windowX = consumerLeft,
              windowY = consumerTop,
              width = windowTracker.lastConsumerW,
              height = windowTracker.lastConsumerH,
              bleedPx = windowTracker.lastBleedPx,
              visible = false,
              windowToken = hostView.windowToken,
            )
          }
          return@OnPreDrawListener true
        }
        val wpToken = wallpaperSlot.windowToken
        val hostToken = hostView.windowToken
        val originDeltaX: Int
        val originDeltaY: Int
        if (wpToken != null && hostToken != null && wpToken != hostToken) {
          computeWindowScreenOrigin(
            hostView,
            preDrawRootWindowLoc,
            preDrawRootScreenLoc,
            preDrawWindowOrigin,
          )
          originDeltaX = wallpaperSlot.originDeltaXFor(hostToken, preDrawWindowOrigin[0])
          originDeltaY = wallpaperSlot.originDeltaYFor(hostToken, preDrawWindowOrigin[1])
        } else {
          originDeltaX = 0
          originDeltaY = 0
        }
        val wallpaperChanged =
          wallpaperSlot.version != windowTracker.lastWallpaperVersion ||
            wallpaperSlot.positionVersion != windowTracker.lastWallpaperPositionVersion ||
            wallpaperSlot.windowX != windowTracker.lastWallpaperWindowX ||
            wallpaperSlot.windowY != windowTracker.lastWallpaperWindowY ||
            originDeltaX != windowTracker.lastWallpaperOriginDeltaX ||
            originDeltaY != windowTracker.lastWallpaperOriginDeltaY
        val sampledContentVersion =
          if (wantsContentBackdrop && hasConsumerSize) {
            T3GlassBackdropRegistry.sampledScopesVersionFor(
              consumerBounds = newConsumerBounds,
              consumerWindowToken = hostToken,
              consumerView = hostView,
            )
          } else {
            windowTracker.lastContentVersion
          }
        val contentChanged = wantsContentBackdrop && sampledContentVersion != windowTracker.lastContentVersion
        val scrollDirty = windowTracker.pendingScrollInvalidation
        val priorSiblingsResumed =
          windowTracker.skippedPriorSiblingsOnLastDraw &&
            !(T3GlassBackdropRegistry.isTransitionPulseActive() && hasSubOpaqueAlphaAncestor(hostView, 0.98f))
        if (
          moved ||
          viewportVisibilityChanged ||
          wallpaperChanged ||
          contentChanged ||
          scrollDirty ||
          becameEffectivelyVisible ||
          priorSiblingsResumed
        ) {
          windowTracker.pendingScrollInvalidation = false
          windowTracker.lastHostWindowX = newHostX
          windowTracker.lastHostWindowY = newHostY
          if (hasConsumerSize) {
            windowTracker.lastConsumedBounds = newConsumerBounds
          }
          windowTracker.lastInViewport = true
          windowTracker.lastWallpaperVersion = wallpaperSlot.version
          windowTracker.lastWallpaperPositionVersion = wallpaperSlot.positionVersion
          windowTracker.lastWallpaperWindowX = wallpaperSlot.windowX
          windowTracker.lastWallpaperWindowY = wallpaperSlot.windowY
          windowTracker.lastWallpaperOriginDeltaX = originDeltaX
          windowTracker.lastWallpaperOriginDeltaY = originDeltaY
          if (wantsContentBackdrop) {
            windowTracker.lastContentVersion = sampledContentVersion
          }
          if (wantsContentBackdrop && hasConsumerSize) {
            if (moved || becameEffectivelyVisible || viewportVisibilityChanged) {
              contentConsumerHolder.registration?.updateBounds(
                windowX = consumerLeft,
                windowY = consumerTop,
                width = windowTracker.lastConsumerW,
                height = windowTracker.lastConsumerH,
                bleedPx = windowTracker.lastBleedPx,
                visible = true,
                windowToken = hostToken,
              )
            }
            if (!oldVisible && newVisible) {
              val safeBleed = windowTracker.lastBleedPx.coerceAtLeast(0)
              T3GlassBackdropRegistry.requestRepublishScopesOverlapping(
                left = consumerLeft - safeBleed,
                top = consumerTop - safeBleed,
                right = consumerLeft + windowTracker.lastConsumerW + safeBleed,
                bottom = consumerTop + windowTracker.lastConsumerH + safeBleed,
                consumerWindowToken = hostToken,
              )
            }
          } else if (becameEffectivelyVisible && wantsContentBackdrop) {
            contentConsumerHolder.registration?.setVisible(true)
          }
          backdropTick++
          enclosingLocalBackdrop?.bumpExternalInvalidation()
          // Flush draw-phase invalidation into this frame's traversal so scrolling/sliding glass
          // stays screen-locked with zero 1-frame lag and zero recomposition.
          runCatching { Snapshot.sendApplyNotifications() }
        }
        true
      }
      val observer = hostView.viewTreeObserver
      if (observer.isAlive) {
        observer.addOnPreDrawListener(preDrawListener)
        if (scrollListener != null) {
          observer.addOnScrollChangedListener(scrollListener)
        }
      }
      onDispose {
        windowTracker.pendingScrollInvalidation = false
        val currentObserver = hostView.viewTreeObserver
        if (currentObserver.isAlive) {
          currentObserver.removeOnPreDrawListener(preDrawListener)
          if (scrollListener != null) {
            currentObserver.removeOnScrollChangedListener(scrollListener)
          }
        }
      }
    }
  }

  Box(
    modifier = modifier
      .shadow(
        elevation = elevation,
        shape = shape,
        clip = false,
        ambientColor = Color.Black.copy(alpha = if (dark) 0.45f else 0.16f),
        spotColor = Color.Black.copy(alpha = if (dark) 0.50f else 0.20f),
      )
      .onPlaced { position.update(it) }
      .onGloballyPositioned { position.update(it) }
      .graphicsLayer()
      .drawBehind {
        if (size.width < 1f || size.height < 1f) return@drawBehind
        // Read the posted backdrop tick so floating Compose surfaces resample as content scrolls.
        backdropTick
        val outline = shape.createOutline(size, layoutDirection, this)
        outlinePath.reset()
        outlinePath.addOutline(outline)
        val backdropResult = drawComposeBackdrop(
          outline = outline,
          path = outlinePath,
          localBackdrop = localBackdrop,
          wantsNativeBackdrop = wantsNativeBackdrop,
          wantsContentBackdrop = wantsContentBackdrop,
          compositeNativeBehindLocal = compositeNativeBehindLocal,
          isMoving = isMoving,
          hostView = hostView,
          hostVisible = hostVisible,
          contentConsumer = contentConsumerHolder.registration,
          windowTracker = windowTracker,
          priorSiblingBackdrop = priorSiblingBackdrop,
          hostLoc = hostLoc,
          rootWindowLoc = drawRootWindowLoc,
          rootScreenLoc = drawRootScreenLoc,
          windowScreenOrigin = drawWindowScreenOrigin,
          transitionSettleCallback = transitionSettleCallback,
          position = position,
          blurLayer = blurLayer,
          lens = lens,
          drawCache = drawCache,
          recordedScopeDependencies = recordedScopeDependencies,
          tuning = tuning,
          material = material,
          rawTint = tint,
          effectiveTint = effectiveTint,
          dark = dark,
          clarity = clarity,
          glassMode = glassMode,
          lensStrength = lensStrength,
        )
        if (backdropResult == ComposeBackdropDrawResult.NONE) {
          drawPath(outlinePath, effectiveFallback)
        }
        if (backdropResult != ComposeBackdropDrawResult.DRAWN_QUARTZCORE && effectiveRim.alpha > 0.001f) {
          val outerStrokePx = 1.0.dp.toPx()
          drawPath(
            path = outlinePath,
            brush = drawCache.rimBrush(size.width, size.height, effectiveRim),
            style = Stroke(width = outerStrokePx),
          )
          if (shouldDrawGlassInnerBevel(size.width, size.height, density, effectiveRim.alpha)) {
            val innerStrokePx = 0.75.dp.toPx()
            val insetPx = outerStrokePx * 0.5f + innerStrokePx * 0.5f
            if (buildInsetComposeOutlinePath(outline, insetPx, innerOutlinePath)) {
              drawPath(
                path = innerOutlinePath,
                brush = drawCache.innerBevelBrush(size.height, effectiveRim.alpha),
                style = Stroke(width = innerStrokePx),
              )
            }
          }
        }
      },
    contentAlignment = contentAlignment,
    content = content,
  )
}

private enum class ComposeBackdropDrawResult {
  NONE,
  DRAWN_LEGACY,
  DRAWN_QUARTZCORE,
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawComposeBackdrop(
  outline: Outline,
  path: Path,
  localBackdrop: ComposeGlassBackdrop?,
  wantsNativeBackdrop: Boolean,
  wantsContentBackdrop: Boolean,
  compositeNativeBehindLocal: Boolean,
  isMoving: Boolean,
  hostView: View,
  hostVisible: Boolean,
  contentConsumer: T3GlassBackdropRegistry.Slot.ConsumerRegistration?,
  windowTracker: ComposeWindowBackdropTracker,
  priorSiblingBackdrop: GlassPriorSiblingBackdrop,
  hostLoc: IntArray,
  rootWindowLoc: IntArray,
  rootScreenLoc: IntArray,
  windowScreenOrigin: IntArray,
  transitionSettleCallback: () -> Unit,
  position: ComposePositionHolder,
  blurLayer: GraphicsLayer,
  lens: GlassLens?,
  drawCache: ComposeSurfaceDrawCache,
  recordedScopeDependencies: ArrayList<T3GlassBackdropScopeView>,
  tuning: GlassTuning,
  material: GlassMaterial,
  rawTint: Color,
  effectiveTint: Color,
  dark: Boolean,
  clarity: Float,
  glassMode: QuartzCoreGlassMode,
  lensStrength: Float,
): ComposeBackdropDrawResult {
  if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return ComposeBackdropDrawResult.NONE
  // Re-entrancy guard when an overlying glass surface records a prior sibling containing this
  // Compose control: reuse our already-recorded static layer without recursing or mutating state.
  if (T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop) {
    if (
      drawCache.hasValidStaticLayer() &&
      T3GlassBackdropRegistry.tryRecordPriorSiblingConsumerDraw(drawCache)
    ) {
      clipPath(path) {
        drawLayer(blurLayer)
        if (!drawCache.lastUsedQuartzCore) {
          drawRect(effectiveTint)
        }
      }
      return if (drawCache.lastUsedQuartzCore) {
        ComposeBackdropDrawResult.DRAWN_QUARTZCORE
      } else {
        ComposeBackdropDrawResult.DRAWN_LEGACY
      }
    }
    return ComposeBackdropDrawResult.NONE
  }
  val isConsumerVisible = hostVisible && isViewEffectivelyVisible(hostView)
  if (!isConsumerVisible) {
    if (contentConsumer != null) {
      if (
        windowTracker.lastHostWindowX != Int.MIN_VALUE &&
        windowTracker.lastHostWindowY != Int.MIN_VALUE &&
        windowTracker.lastConsumerW > 0 &&
        windowTracker.lastConsumerH > 0
      ) {
        contentConsumer.updateBounds(
          windowX = (windowTracker.lastHostWindowX + windowTracker.lastPosInRootX).roundToInt(),
          windowY = (windowTracker.lastHostWindowY + windowTracker.lastPosInRootY).roundToInt(),
          width = windowTracker.lastConsumerW,
          height = windowTracker.lastConsumerH,
          bleedPx = windowTracker.lastBleedPx,
          visible = false,
          windowToken = hostView.windowToken,
        )
      } else {
        contentConsumer.setVisible(false)
      }
    }
    return ComposeBackdropDrawResult.NONE
  }
  val posInRoot = position.livePositionInRoot()
  val activeRoot = position.liveCoordinateRoot()
  val localRoot = localBackdrop?.liveCoordinateRoot()
  val canSampleLocal = localBackdrop != null && activeRoot != null && activeRoot === localRoot

  val consumerW = size.width.roundToInt().coerceAtLeast(1)
  val consumerH = size.height.roundToInt().coerceAtLeast(1)
  var consumerX = 0
  var consumerY = 0
  var subX = 0f
  var subY = 0f
  if (wantsNativeBackdrop) {
    hostView.getLocationInWindow(hostLoc)
    val exactWindowX = hostLoc[0] + posInRoot.x
    val exactWindowY = hostLoc[1] + posInRoot.y
    consumerX = exactWindowX.roundToInt()
    consumerY = exactWindowY.roundToInt()
    subX = exactWindowX - consumerX
    subY = exactWindowY - consumerY
    windowTracker.lastHostWindowX = hostLoc[0]
    windowTracker.lastHostWindowY = hostLoc[1]
    windowTracker.lastPosInRootX = posInRoot.x
    windowTracker.lastPosInRootY = posInRoot.y
    windowTracker.lastConsumerW = consumerW
    windowTracker.lastConsumerH = consumerH
  }

  val wallpaperSlot = T3GlassBackdropRegistry.wallpaper
  val hasWallpaper = wantsNativeBackdrop && !wallpaperSlot.isRecording && wallpaperSlot.renderNode != null
  val consumerBounds = GlassIntRect(
    left = consumerX,
    top = consumerY,
    right = consumerX + consumerW,
    bottom = consumerY + consumerH,
  )
  if (wantsNativeBackdrop) {
    windowTracker.lastConsumedBounds = consumerBounds
  }
  val outermostScope =
    if (wantsNativeBackdrop) GlassPriorSiblingBackdrop.findOutermostBackdropScope(hostView) else null
  val rawScopes =
    if (wantsNativeBackdrop && wantsContentBackdrop) {
      T3GlassBackdropRegistry.findSampleableScopes(
        consumerBounds = consumerBounds,
        consumerWindowToken = hostView.windowToken,
        consumerView = hostView,
      )
    } else {
      emptyList()
    }
  val skipPriorSiblingsDuringFade =
    T3GlassBackdropRegistry.isTransitionPulseActive() &&
      hasSubOpaqueAlphaAncestor(hostView, 0.98f)
  val priorSiblingSignature =
    if (wantsNativeBackdrop && wantsContentBackdrop && outermostScope != null && !skipPriorSiblingsDuringFade) {
      priorSiblingBackdrop.collect(
        consumerView = hostView,
        outermostScope = outermostScope,
        consumerBounds = consumerBounds,
        sampleableScopes = rawScopes,
      )
    } else {
      priorSiblingBackdrop.clear()
      0L
    }
  val skippedPriorSiblings =
    skipPriorSiblingsDuringFade && wantsNativeBackdrop && wantsContentBackdrop && outermostScope != null
  windowTracker.skippedPriorSiblingsOnLastDraw = skippedPriorSiblings
  if (skippedPriorSiblings) {
    T3GlassBackdropRegistry.addTransitionSettleCallback(transitionSettleCallback)
  } else {
    T3GlassBackdropRegistry.removeTransitionSettleCallback(transitionSettleCallback)
  }
  val drawableScopes = priorSiblingBackdrop.filterUncoveredScopes(rawScopes)
  val hasContentScopes = drawableScopes.isNotEmpty()
  val hasPriorSiblings = priorSiblingBackdrop.isNotEmpty
  val hasContent = hasContentScopes || hasPriorSiblings
  val sampledContentVersion =
    if (hasContentScopes) T3GlassBackdropRegistry.sampledScopesVersion(drawableScopes) else -1L
  val canSampleNative = wantsNativeBackdrop && (hasWallpaper || hasContent)
  val drawNativeLayer = canSampleNative && (!canSampleLocal || compositeNativeBehindLocal || hasWallpaper)

  val wpToken = wallpaperSlot.windowToken
  val hostToken = hostView.windowToken
  val consumerOriginX: Int
  val consumerOriginY: Int
  if (hasWallpaper && wpToken != null && hostToken != null && wpToken != hostToken) {
    computeWindowScreenOrigin(hostView, rootWindowLoc, rootScreenLoc, windowScreenOrigin)
    consumerOriginX = windowScreenOrigin[0]
    consumerOriginY = windowScreenOrigin[1]
  } else {
    consumerOriginX = 0
    consumerOriginY = 0
  }
  val wallpaperOriginDeltaX = wallpaperSlot.originDeltaXFor(hostToken, consumerOriginX)
  val wallpaperOriginDeltaY = wallpaperSlot.originDeltaYFor(hostToken, consumerOriginY)

  val useQuartzCoreAgsl =
    lens != null &&
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      shouldUseAgslLens(material) &&
      outline !is Outline.Generic
  val clampedStrength = if (lensStrength.isFinite()) lensStrength.coerceIn(0f, 1f) else 1f
  val recipe = if (useQuartzCoreAgsl) {
    resolveQuartzCoreRecipe(
      sideDp = min(size.width, size.height) / density.coerceAtLeast(0.5f),
      dark = dark,
      density = density,
      clarity = clarity,
      mode = glassMode,
    )
  } else {
    null
  }
  val radius = if (recipe != null && tuning.frost == null) {
    (recipe.preBlurDp * density * clampedStrength).coerceAtLeast(0f)
  } else {
    material.frost.dp.toPx().coerceAtLeast(0f)
  }
  if (wantsNativeBackdrop) {
    windowTracker.lastWallpaperVersion = wallpaperSlot.version
    windowTracker.lastWallpaperPositionVersion = wallpaperSlot.positionVersion
    windowTracker.lastWallpaperWindowX = wallpaperSlot.windowX
    windowTracker.lastWallpaperWindowY = wallpaperSlot.windowY
    windowTracker.lastWallpaperOriginDeltaX = wallpaperOriginDeltaX
    windowTracker.lastWallpaperOriginDeltaY = wallpaperOriginDeltaY
    if (wantsContentBackdrop) {
      windowTracker.lastContentVersion = sampledContentVersion
    }
  }
  val drawRootView = if (hostView.isAttachedToWindow) hostView.rootView else null
  val isInViewport =
    drawRootView == null ||
      drawRootView.width <= 0 ||
      drawRootView.height <= 0 ||
      consumerBounds.overlaps(0, 0, drawRootView.width, drawRootView.height)
  if (wantsNativeBackdrop) {
    windowTracker.lastInViewport = isInViewport
  }
  if (contentConsumer != null) {
    val bleedPx = (radius * 2.5f).toInt().coerceAtLeast(32)
    windowTracker.lastBleedPx = bleedPx
    contentConsumer.setSamplingRoles(
      needsScopeSnapshot = wantsContentBackdrop,
      needsInScopeUpdates = outermostScope != null && hasPriorSiblings,
    )
    contentConsumer.updateBounds(
      windowX = consumerX,
      windowY = consumerY,
      width = consumerW,
      height = consumerH,
      bleedPx = bleedPx,
      visible = isInViewport,
      windowToken = hostToken,
    )
  }

  if (!canSampleLocal && !drawNativeLayer) {
    drawCache.invalidateBlurLayer()
    T3GlassBackdropRegistry.clearConsumerRenderDependencies(drawCache)
    return ComposeBackdropDrawResult.NONE
  }

  return runCatching {
    val settingsRevision = T3GlassRuntimeState.revision
    val effectiveVeilColor =
      if (drawNativeLayer && !hasContentScopes) {
        val ancestorVeil = GlassPriorSiblingBackdrop.findAncestorBackdropVeilColor(hostView)
        if (ancestorVeil == 0 && wantsContentBackdrop) {
          T3GlassBackdropRegistry.findUnsampledScopeVeilColor(consumerBounds, hostView.windowToken, hostView)
        } else {
          ancestorVeil
        }
      } else {
        0
      }
    val canPreBlurWallpaper =
      drawNativeLayer &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        shouldUsePreBlurredWallpaper(
          hasWallpaper = hasWallpaper,
          hasContent = hasContent,
          hasLocalBackdrop = canSampleLocal,
          hasVeil = AndroidColor.alpha(effectiveVeilColor) > 0,
          isMoving = isMoving,
          blurRadiusPx = if (radius > 0.25f) radius else 0f,
          isLiveAnimated = wallpaperSlot.isLiveAnimated,
        )
    var usedPreBlurredWallpaper = false

    val activeLocalBackdrop = if (canSampleLocal) localBackdrop else null
    val localOffset = if (activeLocalBackdrop != null) {
      posInRoot - activeLocalBackdrop.liveOriginInRoot()
    } else {
      Offset.Zero
    }
    val localGen = activeLocalBackdrop?.generation ?: -1
    val wallpaperVersion = if (drawNativeLayer && hasWallpaper) wallpaperSlot.version else -1L
    val contentVersion = if (drawNativeLayer && hasContentScopes) sampledContentVersion else -1L
    val blurKey = if (canPreBlurWallpaper) (radius * 100f).roundToInt() else 0
    val cacheKey = ComposeBlurLayerCacheKey(
      isLocal = canSampleLocal,
      wallpaperVersion = wallpaperVersion,
      contentVersion = contentVersion,
      localGeneration = localGen,
      windowX = if (drawNativeLayer) consumerX else 0,
      windowY = if (drawNativeLayer) consumerY else 0,
      width = consumerW,
      height = consumerH,
      settingsRevision = settingsRevision,
      localOffsetXBits = if (canSampleLocal) localOffset.x.toRawBits() else 0,
      localOffsetYBits = if (canSampleLocal) localOffset.y.toRawBits() else 0,
      blurRadiusCentiPx = blurKey,
      windowTokenIdentity = if (drawNativeLayer) System.identityHashCode(hostView.windowToken) else 0,
      hasWallpaper = drawNativeLayer && hasWallpaper,
      hasContent = drawNativeLayer && hasContent,
      wallpaperWindowX = if (drawNativeLayer && hasWallpaper) wallpaperSlot.windowX + wallpaperOriginDeltaX else 0,
      wallpaperWindowY = if (drawNativeLayer && hasWallpaper) wallpaperSlot.windowY + wallpaperOriginDeltaY else 0,
      subPixelXBits = if (drawNativeLayer) subX.toRawBits() else 0,
      subPixelYBits = if (drawNativeLayer) subY.toRawBits() else 0,
      veilColor = effectiveVeilColor,
      isMoving = isMoving,
      priorSiblingSignature = if (drawNativeLayer && hasPriorSiblings) priorSiblingSignature else 0L,
      inScopeRevision = if (drawNativeLayer && hasPriorSiblings) windowTracker.inScopeRevision else 0L,
    )

    if (drawCache.shouldRecordBlurLayer(cacheKey)) {
      var recorded = false
      recordedScopeDependencies.clear()
      blurLayer.record {
        var anyDrawn = false
        if (drawNativeLayer) {
          if (
            shouldFillOpaqueContentBackdropBase(
              hasWallpaper = hasWallpaper,
              hasContent = hasContent,
              hasLocalBackdrop = canSampleLocal,
            )
          ) {
            drawRect(color = Color(ASCII_CONTENT_BACKDROP_BASE_COLOR))
          }
          drawIntoCanvas { canvas ->
            val nativeCanvas = canvas.nativeCanvas
            if (nativeCanvas.isHardwareAccelerated) {
              val hasSubPixelOffset = abs(subX) > 0.001f || abs(subY) > 0.001f
              if (hasSubPixelOffset) {
                nativeCanvas.save()
                nativeCanvas.translate(-subX, -subY)
              }
              try {
                if (hasWallpaper) {
                  if (canPreBlurWallpaper && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    usedPreBlurredWallpaper = wallpaperSlot.drawBlurredInto(
                      canvas = nativeCanvas,
                      consumerWindowX = consumerX,
                      consumerWindowY = consumerY,
                      blurRadiusPx = radius,
                      consumerWindowToken = hostToken,
                      consumerScreenOriginX = consumerOriginX,
                      consumerScreenOriginY = consumerOriginY,
                    )
                  }
                  if (usedPreBlurredWallpaper) {
                    anyDrawn = true
                  } else {
                    anyDrawn = wallpaperSlot.drawInto(
                      canvas = nativeCanvas,
                      consumerWindowX = consumerX,
                      consumerWindowY = consumerY,
                      consumerWindowToken = hostToken,
                      consumerScreenOriginX = consumerOriginX,
                      consumerScreenOriginY = consumerOriginY,
                    ) || anyDrawn
                  }
                }
                if (AndroidColor.alpha(effectiveVeilColor) > 0) {
                  nativeCanvas.drawColor(effectiveVeilColor)
                  anyDrawn = true
                }
                if (hasContentScopes || hasPriorSiblings) {
                  nativeCanvas.save()
                  nativeCanvas.translate(-consumerX.toFloat(), -consumerY.toFloat())
                  try {
                    if (hasContentScopes) {
                      anyDrawn = T3GlassBackdropRegistry.drawContentIntoWindowCanvas(
                        canvas = nativeCanvas,
                        scopes = drawableScopes,
                        consumerBounds = consumerBounds,
                        consumerWindowToken = hostView.windowToken,
                        consumerView = hostView,
                        drawnOut = recordedScopeDependencies,
                      ) || anyDrawn
                    }
                    if (hasPriorSiblings) {
                      T3GlassBackdropRegistry.beginPriorSiblingRenderRecording(hostView)
                      val priorDrawn = try {
                        priorSiblingBackdrop.drawIntoWindowCanvas(
                          recording = nativeCanvas,
                          outermostScope = outermostScope,
                        )
                      } finally {
                        recordedScopeDependencies.addAll(
                          T3GlassBackdropRegistry.endPriorSiblingRenderRecording(),
                        )
                      }
                      anyDrawn = priorDrawn || anyDrawn
                    }
                  } finally {
                    nativeCanvas.restore()
                  }
                }
              } finally {
                if (hasSubPixelOffset) {
                  nativeCanvas.restore()
                }
              }
            }
          }
        }
        if (activeLocalBackdrop != null) {
          translate(-localOffset.x, -localOffset.y) {
            drawLayer(activeLocalBackdrop.layer)
          }
          anyDrawn = true
        }
        recorded = anyDrawn
      }
      if (!recorded) {
        drawCache.invalidateBlurLayer()
        recordedScopeDependencies.clear()
        T3GlassBackdropRegistry.clearConsumerRenderDependencies(drawCache)
        return@runCatching ComposeBackdropDrawResult.NONE
      }
      T3GlassBackdropRegistry.updateConsumerRenderDependencies(
        consumerToken = drawCache,
        consumerView = hostView,
        drawnScopes = recordedScopeDependencies,
      )
      recordedScopeDependencies.clear()
      drawCache.markBlurLayerRecorded(cacheKey, usedPreBlurredWallpaper = usedPreBlurredWallpaper)
    } else {
      usedPreBlurredWallpaper = drawCache.lastUsedPreBlurredWallpaper
      if (hasContent) {
        T3GlassBackdropRegistry.refreshConsumerRenderDependencies(
          consumerToken = drawCache,
          consumerView = hostView,
        )
      }
    }

    val lensBlur = if (usedPreBlurredWallpaper) 0f else radius
    val alreadyPreBlurredPx = if (usedPreBlurredWallpaper) radius else 0f
    val rounded = (outline as? Outline.Rounded)?.roundRect
    val tintArgb = rawTint.toArgb()
    val chromaticTintAmount = resolveChromaticGlassTintAmount(tintArgb)
    val chromaticTintArgb = if (chromaticTintAmount > 0.001f) tintArgb else 0
    val bendScale = tuning.bend ?: 1f
    val reachScale = tuning.reach ?: 1f
    val nextRenderEffect = if (
      lens != null &&
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      useQuartzCoreAgsl
    ) {
      // Read inside drawBehind so tilting updates only the RenderEffect uniform without recomposing.
      val tiltLight = T3GlassTiltLight.composeState
      lens.composeEffect(
        width = size.width,
        height = size.height,
        topLeft = rounded?.topLeftCornerRadius?.x ?: 0f,
        topRight = rounded?.topRightCornerRadius?.x ?: 0f,
        bottomRight = rounded?.bottomRightCornerRadius?.x ?: 0f,
        bottomLeft = rounded?.bottomLeftCornerRadius?.x ?: 0f,
        density = density,
        dark = dark,
        clarity = clarity,
        mode = glassMode,
        chromaticTintArgb = chromaticTintArgb,
        chromaticTintAmount = chromaticTintAmount,
        preBlurOverridePx = lensBlur,
        alreadyPreBlurredPx = alreadyPreBlurredPx,
        bendScale = bendScale,
        reachScale = reachScale,
        alphaScale = clampedStrength,
        tiltLight = tiltLight,
      )
    } else if (lensBlur > 0.25f) {
      drawCache.fallbackBlur(lensBlur)
    } else {
      null
    }
    val quartzCoreRendered = useQuartzCoreAgsl && nextRenderEffect != null
    drawCache.lastUsedQuartzCore = quartzCoreRendered
    drawCache.applyRenderEffectIfChanged(blurLayer, nextRenderEffect)

    clipPath(path) {
      drawLayer(blurLayer)
      if (!quartzCoreRendered) {
        drawRect(effectiveTint)
      }
    }
    if (quartzCoreRendered) {
      ComposeBackdropDrawResult.DRAWN_QUARTZCORE
    } else {
      ComposeBackdropDrawResult.DRAWN_LEGACY
    }
  }.getOrDefault(ComposeBackdropDrawResult.NONE)
}

private fun buildInsetComposeOutlinePath(
  outline: Outline,
  inset: Float,
  outPath: Path,
): Boolean {
  outPath.reset()
  return when (outline) {
    is Outline.Rectangle -> {
      val r = outline.rect
      if (r.width <= inset * 2f || r.height <= inset * 2f) {
        false
      } else {
        outPath.addRect(
          Rect(
            left = r.left + inset,
            top = r.top + inset,
            right = r.right - inset,
            bottom = r.bottom - inset,
          ),
        )
        true
      }
    }
    is Outline.Rounded -> {
      val rr = outline.roundRect
      if (rr.width <= inset * 2f || rr.height <= inset * 2f) {
        false
      } else {
        fun shrink(cr: CornerRadius) = CornerRadius(
          x = (cr.x - inset).coerceAtLeast(0f),
          y = (cr.y - inset).coerceAtLeast(0f),
        )
        outPath.addRoundRect(
          RoundRect(
            left = rr.left + inset,
            top = rr.top + inset,
            right = rr.right - inset,
            bottom = rr.bottom - inset,
            topLeftCornerRadius = shrink(rr.topLeftCornerRadius),
            topRightCornerRadius = shrink(rr.topRightCornerRadius),
            bottomRightCornerRadius = shrink(rr.bottomRightCornerRadius),
            bottomLeftCornerRadius = shrink(rr.bottomLeftCornerRadius),
          ),
        )
        true
      }
    }
    is Outline.Generic -> false
  }
}
