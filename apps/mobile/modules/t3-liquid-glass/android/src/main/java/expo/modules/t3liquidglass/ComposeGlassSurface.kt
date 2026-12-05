package expo.modules.t3liquidglass

import android.os.Build
import android.view.View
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
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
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
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

@Stable
class ComposeGlassBackdrop internal constructor(internal val layer: GraphicsLayer) {
  internal var originInRoot by mutableStateOf(Offset.Zero)
  internal var coordinateRoot by mutableStateOf<LayoutCoordinates?>(null)
  internal var generation by mutableIntStateOf(0)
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
  .onGloballyPositioned {
    backdrop.originInRoot = it.positionInRoot()
    backdrop.coordinateRoot = it.findRootCoordinates()
  }
  .graphicsLayer()
  .drawWithContent {
    if (active && size.width >= 1f && size.height >= 1f) {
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

private class ComposePositionHolder {
  var value by mutableStateOf(Offset.Zero)
  var coordinateRoot by mutableStateOf<LayoutCoordinates?>(null)
}

private class ComposeSurfaceDrawCache {
  private var blurRadius = -1f
  private var blurEffect: BlurEffect? = null
  private var rimWidth = -1f
  private var rimHeight = -1f
  private var rimColor = Color.Unspecified
  private var rimBrush: Brush? = null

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
    return Brush.linearGradient(
      0f to color,
      0.36f to color.copy(alpha = color.alpha * 0.58f),
      0.64f to color.copy(alpha = color.alpha * 0.48f),
      1f to color.copy(alpha = color.alpha * 0.82f),
      start = Offset.Zero,
      end = Offset(width, height),
    ).also {
      rimWidth = width
      rimHeight = height
      rimColor = color
      rimBrush = it
    }
  }
}

/**
 * Shared Compose GlassSurface supporting both intra-Compose lens sampling (for dragged tabs,
 * switch thumbs, and segmented pills) and live cross-tree RenderNode sampling from React Native.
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
  content: @Composable BoxScope.() -> Unit,
) {
  val tuning = T3GlassRuntimeState.style.tuning(tuningGroup)
  val material = tuning.resolve(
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
  val effectiveRim = rim.copy(alpha = material.rim)
  val effectiveTint = tint.copy(alpha = material.tint)
  val effectiveFallback = fallback.copy(alpha = tuning.tint ?: fallback.alpha)
  val blurLayer = rememberGraphicsLayer()
  val lens = remember {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) GlassLens() else null
  }
  val position = remember { ComposePositionHolder() }
  val drawCache = remember { ComposeSurfaceDrawCache() }
  val hostLoc = remember { IntArray(2) }
  val outlinePath = remember { Path() }
  val hostView = LocalView.current
  val nativeSlot = T3GlassBackdropRegistry.slotFor(nativeChannel)
  val insideBackdropScope = remember(hostView) {
    var current = hostView.parent
    var found = false
    while (current != null) {
      if (current is T3GlassBackdropScopeView) {
        found = true
        break
      }
      current = current.parent
    }
    found
  }
  var backdropTick by remember { mutableIntStateOf(0) }
  DisposableEffect(nativeChannel, insideBackdropScope) {
    if (nativeChannel == GlassBackdropChannel.NONE) {
      onDispose {}
    } else {
      val removeWallpaper = T3GlassBackdropRegistry.wallpaper.addListener { backdropTick++ }
      val removeContent =
        if (nativeChannel == GlassBackdropChannel.CONTENT && !insideBackdropScope) {
          T3GlassBackdropRegistry.content.addListener { backdropTick++ }
        } else {
          null
        }
      onDispose {
        removeWallpaper()
        removeContent?.invoke()
      }
    }
  }

  Box(
    modifier = modifier
      .shadow(elevation, shape, clip = false)
      .onGloballyPositioned {
        position.value = it.positionInRoot()
        position.coordinateRoot = it.findRootCoordinates()
      }
      .graphicsLayer()
      .drawBehind {
        if (size.width < 1f || size.height < 1f) return@drawBehind
        // Read the posted backdrop tick so floating Compose bars resample as content scrolls.
        backdropTick
        val outline = shape.createOutline(size, layoutDirection, this)
        outlinePath.reset()
        outlinePath.addOutline(outline)
        val drewBackdrop = drawComposeBackdrop(
          outline = outline,
          path = outlinePath,
          localBackdrop = localBackdrop,
          nativeSlot = if (nativeSlot?.channel == GlassBackdropChannel.CONTENT && insideBackdropScope) {
            T3GlassBackdropRegistry.wallpaper
          } else {
            nativeSlot
          },
          hostView = hostView,
          hostLoc = hostLoc,
          position = position,
          blurLayer = blurLayer,
          lens = lens,
          drawCache = drawCache,
          material = material,
          effectiveTint = effectiveTint,
        )
        if (!drewBackdrop) {
          drawPath(outlinePath, effectiveFallback)
        }
        drawPath(
          path = outlinePath,
          brush = drawCache.rimBrush(size.width, size.height, effectiveRim),
          style = Stroke(width = 0.8.dp.toPx()),
        )
      },
    contentAlignment = contentAlignment,
    content = content,
  )
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawComposeBackdrop(
  outline: Outline,
  path: Path,
  localBackdrop: ComposeGlassBackdrop?,
  nativeSlot: T3GlassBackdropRegistry.Slot?,
  hostView: View,
  hostLoc: IntArray,
  position: ComposePositionHolder,
  blurLayer: GraphicsLayer,
  lens: GlassLens?,
  drawCache: ComposeSurfaceDrawCache,
  material: GlassMaterial,
  effectiveTint: Color,
): Boolean {
  if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
  val wallpaperSlot = T3GlassBackdropRegistry.wallpaper
  val hasWallpaper = nativeSlot != null && !wallpaperSlot.isRecording && wallpaperSlot.renderNode != null
  val canSampleLocal = localBackdrop != null &&
    position.coordinateRoot != null &&
    position.coordinateRoot === localBackdrop.coordinateRoot
  val consumerW = size.width.toInt().coerceAtLeast(1)
  val consumerH = size.height.toInt().coerceAtLeast(1)
  var consumerX = 0
  var consumerY = 0
  val hasContent = if (!canSampleLocal && nativeSlot?.channel == GlassBackdropChannel.CONTENT) {
    hostView.getLocationInWindow(hostLoc)
    consumerX = hostLoc[0] + position.value.x.toInt()
    consumerY = hostLoc[1] + position.value.y.toInt()
    T3GlassBackdropRegistry.hasDrawableContent(
      consumerX,
      consumerY,
      consumerW,
      consumerH,
      hostView.windowToken,
    )
  } else {
    false
  }
  val canSampleNative = !canSampleLocal && (hasWallpaper || hasContent)

  if (!canSampleLocal && !canSampleNative) return false

  return runCatching {
    val radius = material.frost.dp.toPx()
    val rounded = (outline as? Outline.Rounded)?.roundRect
    val uniformCorners = rounded == null || (
      rounded.topLeftCornerRadius == rounded.topRightCornerRadius &&
        rounded.topLeftCornerRadius == rounded.bottomRightCornerRadius &&
        rounded.topLeftCornerRadius == rounded.bottomLeftCornerRadius
      )
    blurLayer.renderEffect = if (
      lens != null &&
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
      material.bend > 0f &&
      outline !is Outline.Generic &&
      uniformCorners
    ) {
      lens.composeEffect(
        width = size.width,
        height = size.height,
        topLeft = rounded?.topLeftCornerRadius?.x ?: 0f,
        topRight = rounded?.topRightCornerRadius?.x ?: 0f,
        bottomRight = rounded?.bottomRightCornerRadius?.x ?: 0f,
        bottomLeft = rounded?.bottomLeftCornerRadius?.x ?: 0f,
        blur = radius,
        bend = material.bend,
        dispersion = material.dispersion,
        rimShine = material.shine,
        saturation = material.saturation,
        density = density,
        reach = material.reach,
      )
    } else if (radius > 0f) {
      drawCache.fallbackBlur(radius)
    } else {
      null
    }

    var recorded = false
    if (canSampleLocal && localBackdrop != null) {
      localBackdrop.generation
      val offset = position.value - localBackdrop.originInRoot
      blurLayer.record { translate(-offset.x, -offset.y) { drawLayer(localBackdrop.layer) } }
      recorded = true
    } else if (canSampleNative) {
      blurLayer.record {
        if (!hasWallpaper && hasContent) {
          drawRect(
            brush = Brush.linearGradient(
              0f to Color.White.copy(alpha = 0.08f),
              0.5f to Color(0xFF0E121E).copy(alpha = 0.04f),
              1f to Color.White.copy(alpha = 0.06f),
              start = Offset.Zero,
              end = Offset(size.width, size.height),
            ),
          )
        }
        drawIntoCanvas { canvas ->
          if (canvas.nativeCanvas.isHardwareAccelerated) {
            var anyDrawn = false
            if (hasWallpaper) {
              anyDrawn = wallpaperSlot.drawInto(canvas.nativeCanvas, consumerX, consumerY) || anyDrawn
            }
            if (hasContent) {
              anyDrawn = T3GlassBackdropRegistry.drawContentInto(
                canvas = canvas.nativeCanvas,
                consumerWindowX = consumerX,
                consumerWindowY = consumerY,
                consumerWidth = consumerW,
                consumerHeight = consumerH,
                consumerWindowToken = hostView.windowToken,
              ) || anyDrawn
            }
            recorded = anyDrawn
          }
        }
      }
    }
    if (!recorded) return@runCatching false

    clipPath(path) {
      drawLayer(blurLayer)
      drawRect(effectiveTint)
    }
    true
  }.getOrDefault(false)
}
