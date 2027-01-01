package expo.modules.t3liquidglass

import android.graphics.Color
import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Looper
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.compose.ui.graphics.asComposeRenderEffect
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

internal fun clampGlassLensBend(bend: Float): Float =
  if (bend.isFinite()) bend.coerceIn(0f, 1.8f) else 0f

internal fun clampGlassLensReach(reach: Float): Float =
  if (reach.isFinite()) reach.coerceIn(0.35f, 1.65f) else 1f

/** Circular bevel displacement curve retained for unit-test parity with QuartzCore `bend()`. */
internal fun glassCircleMap(x: Float): Float {
  if (!x.isFinite()) return 0f
  val c = x.coerceIn(0f, 1f)
  return 1f - sqrt(max(0f, 1f - c * c))
}

internal fun resolveGlassRefractionHeightPx(
  halfWidth: Float,
  halfHeight: Float,
  density: Float,
  reach: Float,
): Float {
  if (!halfWidth.isFinite() || !halfHeight.isFinite() || !density.isFinite()) return 1f
  val minHalf = max(min(halfWidth, halfHeight), 1f)
  val safeDensity = max(density, 0.5f)
  val baseHeight = (minHalf * 0.52f).coerceIn(8f * safeDensity, 24f * safeDensity)
  return min(minHalf, baseHeight * clampGlassLensReach(reach)).coerceAtLeast(1f)
}

internal fun resolveGlassRefractionAmountPx(
  refractionHeightPx: Float,
  bend: Float,
): Float {
  if (!refractionHeightPx.isFinite() || refractionHeightPx <= 0f) return 0f
  val clampedBend = clampGlassLensBend(bend)
  return -min(refractionHeightPx * 0.88f, refractionHeightPx * clampedBend * 0.68f)
}

/**
 * Faithful 1:1 Android 13+ AGSL port of Glass-HQ/liquid-glass (`glass.frag` / Apple QuartzCore
 * `glassBackground` filter):
 * - Apple continuous squircle corners (`EXPANSION = 1.516390`)
 * - Dual-ray bevel refraction (`inner` + 1dp `outer` edge ray)
 * - Unbent smooth Golden-Angle Vogel Disk `fillBlur` with `fillDarken` / `fillLighten` contrast
 * - Exact `toneMatrix` (`maxLuma`, `faceWhite`, `faceBlack`, `faceSaturation`, `faceVeil`)
 * - Large-glass edge color `bleed` (`amount^4`)
 * - Exact `tintMatrix` for chromatic buttons (blue Submit, red Stop)
 * - Soft inner shadow `ring`, left/right edge-deepening dark `rim` (`rimBias = -0.3`),
 *   and top/bottom color-boosting `highlight` (zero painted white chalk borders)
 */
@RequiresApi(33)
class GlassLens {
  private val fallbackShader: RuntimeShader? by lazy(LazyThreadSafetyMode.NONE) {
    compileShader()
  }
  private var previous: Parameters? = null
  private var cachedAndroidEffect: RenderEffect? = null
  private var cachedComposeEffect: androidx.compose.ui.graphics.RenderEffect? = null

  private data class Parameters(
    val width: Float,
    val height: Float,
    val topLeft: Float,
    val topRight: Float,
    val bottomRight: Float,
    val bottomLeft: Float,
    val density: Float,
    val nodeHeight: Float,
    val coordOffsetY: Float,
    val dark: Boolean,
    val clarity: Float,
    val mode: QuartzCoreGlassMode,
    val chromaticTintArgb: Int,
    val chromaticTintAmount: Float,
    val preBlurOverridePx: Float,
    val alreadyPreBlurredPx: Float,
    val bendScale: Float,
    val reachScale: Float,
    val openLeft: Boolean,
    val openRight: Boolean,
    val headerScrim: Boolean,
    val alphaScale: Float,
    val tiltLightX: Float,
    val tiltLightY: Float,
    val tiltPrimaryGain: Float,
    val tiltCounterGain: Float,
  )

  fun androidEffect(
    width: Float,
    height: Float,
    topLeft: Float,
    topRight: Float,
    bottomRight: Float,
    bottomLeft: Float,
    density: Float,
    dark: Boolean,
    clarity: Float,
    mode: QuartzCoreGlassMode = QuartzCoreGlassMode.REGULAR,
    chromaticTintArgb: Int = 0,
    chromaticTintAmount: Float = 0f,
    preBlurOverridePx: Float = -1f,
    alreadyPreBlurredPx: Float = 0f,
    bendScale: Float = 1f,
    reachScale: Float = 1f,
    openLeft: Boolean = false,
    openRight: Boolean = false,
    headerScrim: Boolean = false,
    alphaScale: Float = 1f,
    nodeHeight: Float = height,
    coordOffsetY: Float = 0f,
    tiltLight: GlassTiltLightState = GlassTiltLightState.DEFAULT,
  ): RenderEffect? {
    if (width <= 1f || height <= 1f || nodeHeight <= 1f) return null
    val safeDensity = if (density.isFinite()) density.coerceAtLeast(0.5f) else 1f
    val sideDp = min(width, height) / safeDensity
    val clampedClarity = if (clarity.isFinite()) clarity.coerceIn(0f, 1f) else 0f
    val clampedAlpha = if (alphaScale.isFinite()) alphaScale.coerceIn(0f, 1f) else 1f
    val clampedBendScale = if (bendScale.isFinite()) bendScale.coerceIn(0f, 2f) else 1f
    val clampedReachScale = if (reachScale.isFinite()) reachScale.coerceIn(0.35f, 2f) else 1f
    val clampedTintAmount = if (chromaticTintAmount.isFinite()) chromaticTintAmount.coerceIn(0f, 1f) else 0f
    val safeAlreadyBlurredPx = if (alreadyPreBlurredPx.isFinite()) alreadyPreBlurredPx.coerceAtLeast(0f) else 0f

    val recipe = resolveQuartzCoreRecipe(
      sideDp = sideDp,
      dark = dark,
      density = safeDensity,
      clarity = clampedClarity,
      mode = mode,
    )
    val effectivePreBlurPx =
      if (preBlurOverridePx >= 0f && preBlurOverridePx.isFinite()) {
        preBlurOverridePx
      } else {
        recipe.preBlurDp * safeDensity * clampedAlpha
      }

    val activeShader =
      if (Looper.myLooper() == Looper.getMainLooper()) {
        acquireSharedUiShader()
      } else {
        fallbackShader
      } ?: return if (effectivePreBlurPx > 0.25f) {
        RenderEffect.createBlurEffect(effectivePreBlurPx, effectivePreBlurPx, Shader.TileMode.CLAMP)
      } else {
        null
      }

    val parameters = Parameters(
      width = width,
      height = height,
      topLeft = topLeft,
      topRight = topRight,
      bottomRight = bottomRight,
      bottomLeft = bottomLeft,
      density = safeDensity,
      nodeHeight = nodeHeight,
      coordOffsetY = coordOffsetY,
      dark = dark,
      clarity = clampedClarity,
      mode = mode,
      chromaticTintArgb = if (clampedTintAmount > 0.001f) chromaticTintArgb else 0,
      chromaticTintAmount = clampedTintAmount,
      preBlurOverridePx = effectivePreBlurPx,
      alreadyPreBlurredPx = safeAlreadyBlurredPx,
      bendScale = clampedBendScale,
      reachScale = clampedReachScale,
      openLeft = openLeft,
      openRight = openRight,
      headerScrim = headerScrim,
      alphaScale = clampedAlpha,
      tiltLightX = tiltLight.lightX,
      tiltLightY = tiltLight.lightY,
      tiltPrimaryGain = tiltLight.primaryGain,
      tiltCounterGain = tiltLight.counterGain,
    )
    if (previous == parameters) cachedAndroidEffect?.let { return it }

    val appliedPreBlurDp = max(effectivePreBlurPx, safeAlreadyBlurredPx) / safeDensity
    val fillDiskDp = recipe.fillDiskRadiusDp(appliedPreBlurDp)
    val bleedDiskDp = recipe.bleedDiskRadiusDp(appliedPreBlurDp)

    val faceMat = quartzCoreToneMatrix(
      white = recipe.faceWhite,
      black = recipe.faceBlack,
      saturation = recipe.faceSaturation,
      veil = recipe.faceVeil,
    )
    val bleedMat = quartzCoreToneMatrix(
      white = recipe.bleedWhite,
      black = recipe.bleedBlack,
      saturation = recipe.bleedSaturation,
      veil = 0f,
    )
    val tintMat = if (clampedTintAmount > 0.001f) {
      quartzCoreTintMatrix(
        red = Color.red(chromaticTintArgb) / 255f,
        green = Color.green(chromaticTintArgb) / 255f,
        blue = Color.blue(chromaticTintArgb) / 255f,
        dark = dark,
      )
    } else {
      IDENTITY_TONE_MATRIX
    }

    val effect = runCatching {
      activeShader.setFloatUniform("panelSize", width, height)
      activeShader.setFloatUniform("nodeSize", width, nodeHeight)
      activeShader.setFloatUniform("coordOffsetY", coordOffsetY)
      activeShader.setFloatUniform("corners", topLeft, topRight, bottomRight, bottomLeft)
      activeShader.setFloatUniform("openEdges", if (openLeft) 1f else 0f, if (openRight) 1f else 0f)
      activeShader.setFloatUniform("density", safeDensity)

      activeShader.setFloatUniform(
        "refractParams",
        recipe.innerAmount * clampedBendScale,
        (recipe.innerHeight * clampedReachScale).coerceAtLeast(1f),
        recipe.outerAmount * clampedBendScale,
        (recipe.outerHeight * clampedReachScale).coerceAtLeast(1f),
      )
      activeShader.setFloatUniform(
        "fillParams",
        recipe.outerOpacity,
        fillDiskDp,
        recipe.fillDarken,
        recipe.fillLighten,
      )
      activeShader.setFloatUniform(
        "toneParams",
        recipe.fillNormal,
        recipe.maxLuma,
        recipe.ovalization,
        clampedTintAmount,
      )
      activeShader.setFloatUniform(
        "bleedParams",
        recipe.bleed,
        bleedDiskDp,
        recipe.bleedOpacity,
        recipe.bleedDarkens,
      )
      activeShader.setFloatUniform(
        "ringParams",
        recipe.ringWidth,
        recipe.ringBlur.coerceAtLeast(0.5f),
        recipe.ringOffset,
        recipe.ringOpacity,
      )
      activeShader.setFloatUniform(
        "rimParams",
        recipe.rimAmount,
        recipe.rimHeight,
        recipe.rimSpread,
        recipe.rimOffset,
      )
      activeShader.setFloatUniform(
        "lightParams",
        recipe.rimBias,
        recipe.highlight,
        recipe.highlightSpread,
        recipe.highlightSaturation,
      )
      activeShader.setFloatUniform(
        "lightGainParams",
        recipe.highlightGain,
        recipe.highlightLift,
        recipe.fringe,
        recipe.fringeBand.coerceAtLeast(1f),
      )

      activeShader.setFloatUniform("face0", faceMat[0], faceMat[1], faceMat[2], faceMat[3])
      activeShader.setFloatUniform("face1", faceMat[4], faceMat[5], faceMat[6], faceMat[7])
      activeShader.setFloatUniform("face2", faceMat[8], faceMat[9], faceMat[10], faceMat[11])

      activeShader.setFloatUniform("bleed0", bleedMat[0], bleedMat[1], bleedMat[2], bleedMat[3])
      activeShader.setFloatUniform("bleed1", bleedMat[4], bleedMat[5], bleedMat[6], bleedMat[7])
      activeShader.setFloatUniform("bleed2", bleedMat[8], bleedMat[9], bleedMat[10], bleedMat[11])

      activeShader.setFloatUniform("tint0", tintMat[0], tintMat[1], tintMat[2], tintMat[3])
      activeShader.setFloatUniform("tint1", tintMat[4], tintMat[5], tintMat[6], tintMat[7])
      activeShader.setFloatUniform("tint2", tintMat[8], tintMat[9], tintMat[10], tintMat[11])

      activeShader.setFloatUniform(
        "extraFlags",
        if (dark) 0f else 1f,
        if (headerScrim) 1f else 0f,
        clampedAlpha,
        0f,
      )
      activeShader.setFloatUniform(
        "tiltLight",
        tiltLight.lightX,
        tiltLight.lightY,
        tiltLight.primaryGain,
        tiltLight.counterGain,
      )

      val lens = RenderEffect.createRuntimeShaderEffect(activeShader, "backdrop")
      if (effectivePreBlurPx > 0.25f) {
        RenderEffect.createChainEffect(
          lens,
          RenderEffect.createBlurEffect(effectivePreBlurPx, effectivePreBlurPx, Shader.TileMode.CLAMP),
        )
      } else {
        lens
      }
    }.onFailure {
      Log.e("T3GlassLens", "Failed to build QuartzCore AGSL RenderEffect; falling back to blur", it)
    }.getOrNull() ?: return if (effectivePreBlurPx > 0.25f) {
      RenderEffect.createBlurEffect(effectivePreBlurPx, effectivePreBlurPx, Shader.TileMode.CLAMP)
    } else {
      null
    }

    previous = parameters
    cachedAndroidEffect = effect
    cachedComposeEffect = null
    return effect
  }

  fun composeEffect(
    width: Float,
    height: Float,
    topLeft: Float,
    topRight: Float,
    bottomRight: Float,
    bottomLeft: Float,
    density: Float,
    dark: Boolean,
    clarity: Float,
    mode: QuartzCoreGlassMode = QuartzCoreGlassMode.REGULAR,
    chromaticTintArgb: Int = 0,
    chromaticTintAmount: Float = 0f,
    preBlurOverridePx: Float = -1f,
    alreadyPreBlurredPx: Float = 0f,
    bendScale: Float = 1f,
    reachScale: Float = 1f,
    alphaScale: Float = 1f,
    tiltLight: GlassTiltLightState = GlassTiltLightState.DEFAULT,
  ): androidx.compose.ui.graphics.RenderEffect? {
    val effect = androidEffect(
      width = width,
      height = height,
      topLeft = topLeft,
      topRight = topRight,
      bottomRight = bottomRight,
      bottomLeft = bottomLeft,
      density = density,
      dark = dark,
      clarity = clarity,
      mode = mode,
      chromaticTintArgb = chromaticTintArgb,
      chromaticTintAmount = chromaticTintAmount,
      preBlurOverridePx = preBlurOverridePx,
      alreadyPreBlurredPx = alreadyPreBlurredPx,
      bendScale = bendScale,
      reachScale = reachScale,
      alphaScale = alphaScale,
      tiltLight = tiltLight,
    ) ?: return null
    return cachedComposeEffect ?: effect.asComposeRenderEffect().also { cachedComposeEffect = it }
  }

  internal companion object {
    private val IDENTITY_TONE_MATRIX = floatArrayOf(
      1f, 0f, 0f, 0f,
      0f, 1f, 0f, 0f,
      0f, 0f, 1f, 0f,
    )

    private var uiThreadShaderAttempted = false
    private var uiThreadShader: RuntimeShader? = null

    private fun compileShader(): RuntimeShader? =
      runCatching { RuntimeShader(SOURCE) }
        .onFailure { Log.e("T3GlassLens", "QuartzCore AGSL lens failed to compile", it) }
        .getOrNull()

    // RenderEffect.createRuntimeShaderEffect snapshots uniform values into SkData at creation time,
    // so UI-thread callers can safely share one compiled RuntimeShader program across all lenses.
    private fun acquireSharedUiShader(): RuntimeShader? {
      if (!uiThreadShaderAttempted) {
        uiThreadShaderAttempted = true
        uiThreadShader = compileShader()
      }
      return uiThreadShader
    }

    const val SOURCE = """
      uniform shader backdrop;
      uniform float2 panelSize;
      uniform float2 nodeSize;
      uniform float coordOffsetY;
      uniform float4 corners;
      uniform float2 openEdges;
      uniform float density;

      uniform float4 refractParams;   // innerAmount, innerHeight, outerAmount, outerHeight (dp)
      uniform float4 fillParams;      // outerOpacity, fillDiskRadiusDp, fillDarken, fillLighten
      uniform float4 toneParams;      // fillNormal, maxLuma, ovalization, tintAmount
      uniform float4 bleedParams;     // bleed, bleedDiskRadiusDp, bleedOpacity, bleedDarkens
      uniform float4 ringParams;      // ringWidth, ringBlur, ringOffset, ringOpacity
      uniform float4 rimParams;       // rimAmount, rimHeight, rimSpread, rimOffset
      uniform float4 lightParams;     // rimBias, highlight, highlightSpread, highlightSaturation
      uniform float4 lightGainParams; // highlightGain, highlightLift, fringe, fringeBand

      uniform float4 face0;
      uniform float4 face1;
      uniform float4 face2;
      uniform float4 bleed0;
      uniform float4 bleed1;
      uniform float4 bleed2;
      uniform float4 tint0;
      uniform float4 tint1;
      uniform float4 tint2;
      uniform float4 extraFlags;      // tintOut, isHeaderScrim, alphaScale, unused
      uniform float4 tiltLight;       // lightX, lightY, primaryGain, counterGain

      const float3 LUMA = float3(0.2126, 0.7152, 0.0722);
      const float EXPANSION = 1.516390;

      float unit(float v) { return clamp(v, 0.0, 1.0); }
      float2 unit2(float2 v) { return clamp(v, float2(0.0), float2(1.0)); }

      float3 applyMat(float4 r0, float4 r1, float4 r2, float3 c) {
          float4 v = float4(c, 1.0);
          return float3(dot(r0, v), dot(r1, v), dot(r2, v));
      }

      float2 bounded(float2 pPx) {
          return clamp(pPx, float2(0.5), max(float2(0.5), nodeSize - float2(0.5)));
      }

      float3 samplePage(float2 pPx) {
          half4 s = backdrop.eval(bounded(pPx));
          float a = max(float(s.a), 0.0001);
          return clamp(float3(s.rgb) / a, float3(0.0), float3(1.0));
      }

      // 24-tap Gaussian-weighted Golden-Angle Vogel Disk for smooth unbent fillBlur without stippling.
      float3 sampleFillDisk(float2 centerPx, float radiusPx) {
          if (radiusPx <= 0.4) return samplePage(centerPx);
          float3 acc = float3(0.0);
          float wSum = 0.0;
          for (int i = 0; i < 24; i++) {
              float fi = float(i) + 0.5;
              float r = sqrt(fi / 24.0);
              float theta = fi * 2.39996323;
              float w = exp(-2.2 * r * r);
              float2 ofs = float2(cos(theta), sin(theta)) * (r * radiusPx);
              acc += samplePage(centerPx + ofs) * w;
              wSum += w;
          }
          return acc / wSum;
      }

      // 6-tap soft disk for large-glass edge color bleed.
      float3 sampleBleedDisk(float2 centerPx, float radiusPx) {
          if (radiusPx <= 0.5) return samplePage(centerPx);
          float3 acc = samplePage(centerPx) * 0.28;
          for (int i = 0; i < 6; i++) {
              float theta = float(i) * 1.04719755 + 0.52359878;
              float2 ofs = float2(cos(theta), sin(theta)) * radiusPx;
              acc += samplePage(centerPx + ofs) * 0.12;
          }
          return acc;
      }

      // Apple continuous squircle corner SDF + normal (Glass-HQ/liquid-glass `corner()`).
      float3 appleCorner(float2 p, float2 halfSize, float radius) {
          float safeR = max(radius, 0.001);
          float extent = safeR * EXPANSION;
          float2 circle = clamp((EXPANSION - halfSize / safeR) / (EXPANSION - 1.0), float2(0.0), float2(1.0));
          float inset = mix(extent, safeR, max(circle.x, circle.y));
          float2 q = p - halfSize + inset;
          float2 u = max(float2(0.0), (p - halfSize + extent) / extent);
          float along = length(u);
          float high = max(u.x, u.y);
          float t = high > 0.0 ? min(u.x, u.y) / high : 0.0;
          float ease = (((-0.5398552 * t + 1.8142069) * t - 1.9336953) * t + 0.3369532) * t + 0.4460091;
          float smoothC = along + 1.0 - 1.0 / (1.0 - t * t * unit(along) * ease);
          float roundC = length(max(EXPANSION * u - (EXPANSION - 1.0), float2(0.0))) / EXPANSION
              + 1.0 - 1.0 / EXPANSION;
          float2 mixed = mix(float2(smoothC), float2(roundC), circle);
          float turn = u.y > u.x ? 1.0 : -1.0;
          float contour = mix(mixed.x, mixed.y, unit(0.5 - turn + turn * t)) - 1.0;
          float2 outside = max(float2(0.0), q);
          float2 normal = dot(outside, outside) > 0.0
              ? normalize(outside)
              : (q.x > q.y ? float2(1.0, 0.0) : float2(0.0, 1.0));
          return float3(min(max(q.x, q.y), 0.0) + extent * contour, normal);
      }

      float bend(float depth, float amount, float height) {
          float s = unit(depth / max(height, 0.001));
          return amount * (1.0 - sqrt(max(0.0, (2.0 - s) * s)));
      }

      float falloff(float z) {
          float cz = clamp(z, -2.0, 2.0);
          float s = cz * cz;
          return unit(0.5 + cz * ((((-0.0005269 * s + 0.0076296) * s - 0.0482727) * s + 0.1836938) * s - 0.565899));
      }

      float lobe(float depth, float height, float cosine, float facing, float hard, float pixel) {
          float t = unit(depth / max(height, 0.001));
          float hardVal = t < 1.0 ? 1.0 : 0.0;
          float band = hard > 0.5 ? mix(hardVal, 1.0 - t, 0.75) : (1.0 - t);
          band *= unit(depth / pixel + 0.5) * unit((height - depth) / pixel + 0.5);
          return band * unit((facing - cosine) / max(1.0 - cosine, 0.0001));
      }

      float shine(float value, float amount) {
          return value / ((1.0 - value) * (1.0 / max(amount, 0.0001) - 2.0) + 1.0);
      }

      float3 applyTone(float3 c) {
          float complement = 1.0 - unit(toneParams.y);
          if (complement > 0.0) {
              float luma = dot(LUMA, c);
              float scale = unit(1.0 - luma * complement);
              c = mix(float3(scale * luma), scale * c, 1.0 + 0.3 * (1.0 - scale));
          }
          return clamp(applyMat(face0, face1, face2, c), float3(0.0), float3(1.0));
      }

      float3 applyTint(float3 c) {
          float amount = toneParams.w;
          if (amount <= 0.001) return c;
          return mix(c, clamp(applyMat(tint0, tint1, tint2, c), float3(0.0), float3(1.0)), amount);
      }

      half4 main(float2 coord) {
          float safeDensity = max(density, 0.5);
          float pixel = 1.0 / safeDensity;
          float2 halfSizePx = panelSize * 0.5;
          float2 halfSize = halfSizePx / safeDensity;
          float2 localPx = float2(coord.x, coord.y + coordOffsetY) - halfSizePx;
          float2 local = localPx / safeDensity;
          float2 side = float2(local.x < 0.0 ? -1.0 : 1.0, local.y < 0.0 ? -1.0 : 1.0);

          float cornerPx = side.y < 0.0
              ? (side.x < 0.0 ? corners.x : corners.y)
              : (side.x < 0.0 ? corners.w : corners.z);
          float minHalf = max(min(halfSize.x, halfSize.y), 1.0);
          float radius = clamp(cornerPx / safeDensity, 0.0, minHalf);

          float3 shape = appleCorner(abs(local), halfSize, radius);
          float sd = shape.x;
          float2 normal = shape.yz * side;

          float oval = toneParams.z;
          float2 ellipse = float2(local.x, halfSize.x * local.y / max(halfSize.y, 0.001));
          if (oval > 0.0 && dot(ellipse, ellipse) > 0.0) {
              normal = normalize(mix(normal, normalize(ellipse), oval));
          }

          float depth = max(0.0, -sd);
          float inner = bend(depth, refractParams.x, refractParams.y);
          float2 innerCoord = coord + normal * (inner * safeDensity);
          float3 c = samplePage(innerCoord);

          // Optional lifted-lens chromatic fringe (ONLY active when finger lifts a lens).
          float fringe = lightGainParams.z;
          if (fringe > 0.001) {
              float band = unit(1.0 + sd / lightGainParams.w);
              if (band > 0.0) {
                  float a = -0.26179939; // -PI / 12
                  float2 spread = (fringe * safeDensity) * float2(
                      sin(a) * normal.x + cos(a) * normal.y,
                      cos(a) * normal.x - sin(a) * normal.y
                  );
                  float3 sum = float3(0.0);
                  for (int i = -3; i <= 3; i++) {
                      float s = float(i) / 3.0;
                      float3 sc = (i == 0) ? c : samplePage(innerCoord + spread * s);
                      sum += sc * float3(max(0.0, s), 1.0 - abs(s), max(0.0, -s));
                  }
                  c = mix(c, sum * float3(0.5, 0.33333334, 0.5), band);
              }
          }

          // Unbent blurred fill for QuartzCore Regular contrast preservation over bright/dark wallpapers.
          float fillNormal = toneParams.x;
          if (fillNormal > 0.001) {
              float3 fill = sampleFillDisk(coord, fillParams.y * safeDensity);
              float fl = fillParams.w;
              float fd = fillParams.z;
              c = fl * max(c, fill) + fd * min(c, fill) + (1.0 - fl - fd) * c;
              c = mix(c, fill, fillNormal);
          }

          // Second outward bevel ray over the outermost 1dp rim.
          float outerEdge = unit(sd + 1.0);
          float outerOpacity = fillParams.x;
          if (outerOpacity * outerEdge > 0.001) {
              float outer = bend(depth, refractParams.z, refractParams.w);
              float3 outerSample = samplePage(coord + normal * (outer * safeDensity));
              c = mix(c, outerSample, outerOpacity * outerEdge);
          }

          c = applyTone(c);

          // Large-glass color bleed from surrounding backdrop.
          float bleedOpacity = bleedParams.z;
          if (bleedOpacity > 0.001) {
              float shift = bend(depth, bleedParams.x, bleedParams.x);
              float2 bleedCoord = coord + normal * (shift * safeDensity);
              float3 beyond = clamp(
                  applyMat(bleed0, bleed1, bleed2, sampleBleedDisk(bleedCoord, bleedParams.y * safeDensity)),
                  float3(0.0),
                  float3(1.0)
              );
              float luma = unit(dot(c, LUMA));
              float amount = mix(1.0 - luma, luma, bleedParams.w);
              amount *= amount;
              c = mix(c, beyond, amount * amount * bleedOpacity * unit(1.0 - sd));
          }

          c = applyTint(c);

          // Subtle QuartzCore inner shadow ring.
          float ringOpacity = ringParams.w;
          if (ringOpacity > 0.001) {
              float2 offsetLocal = local - float2(0.0, ringParams.z);
              float offsetR = clamp(cornerPx / safeDensity, 0.0, minHalf);
              float dRing = appleCorner(abs(offsetLocal), halfSize, offsetR).x / ringParams.y;
              float band = unit(
                  falloff(dRing * 0.70710678) - falloff((dRing + ringParams.x / ringParams.y) * 0.70710678)
              );
              float ring = ringOpacity * band;
              c = c * (1.0 - ring);
          }

          // Tilt-reactive specular lighting frame (`tiltLight.xy` in AGSL screen coords, +X right / +Y down).
          float2 rawLight = tiltLight.xy;
          float lightLen = length(rawLight);
          float2 lightDir = lightLen > 0.001 ? (rawLight / lightLen) : float2(-0.669, -0.743);
          float2 orthoDir = float2(-lightDir.y, lightDir.x);

          float openMask = 1.0;
          if (openEdges.x > 0.5 && local.x < 0.0 && normal.x < -0.5) openMask = 0.0;
          if (openEdges.y > 0.5 && local.x > 0.0 && normal.x > 0.5) openMask = 0.0;

          // Gentle surface curvature across wide panels makes specular catchlights sweep organically
          // along straight edges and around squircle corners as the phone tilts (avoiding flat static bars).
          float2 posNorm = local / max(halfSize, float2(1.0));
          float2 litNormal = normalize(normal + posNorm * 0.48);

          // Edge-deepening dark absorption hairline along the unlit orthogonal bevels (`rimBias = -0.3`).
          float rimH = rimParams.y;
          if (rimH > 0.001 && depth <= rimH + pixel) {
              float envelope = unit((rimH - depth) / pixel + 0.5) * openMask;
              float cosine = cos(rimParams.z);
              float orthoDot = dot(litNormal, orthoDir);
              float2 lobes = unit2((float2(orthoDot, -orthoDot) - cosine) / max(1.0 - cosine, 0.0001)) * envelope;
              float hairline = shine(lobes.x, rimParams.x) + shine(lobes.y, rimParams.x);
              if (hairline > 0.0001) {
                  c = c * (1.0 + lightParams.x * hairline * (3.0 - 2.0 * c));
              }
          }

          // Apple iOS 26 tilt-reactive specular rim catchlight + restrained inner bevel sheen.
          float hl = lightParams.y;
          if (hl > 0.001 && depth <= 5.0) {
              // Suppress top-edge rim on punch-hole-hiding top-flush headers (`extraFlags.y > 0.5`).
              float topHeaderMask = extraFlags.y > 0.5 ? (1.0 - smoothstep(0.30, 0.78, -normal.y)) : 1.0;
              float mask = openMask * topHeaderMask;
              if (mask > 0.001) {
                  float cosine = cos(lightParams.z);
                  float softCos = cos(lightParams.z * 0.72);
                  float primaryFacing = dot(litNormal, lightDir);
                  float counterFacing = -primaryFacing;
                  float primaryGain = max(tiltLight.z, 0.0);
                  float counterGain = max(tiltLight.w, 0.0);

                  float primaryRim = shine(lobe(depth, 1.15, cosine, primaryFacing, 1.0, pixel), 0.54);
                  float primarySheen = shine(lobe(depth, 4.2, softCos, primaryFacing, 0.0, pixel), 0.09);
                  float counterRim = shine(lobe(depth, 1.10, cosine, counterFacing, 1.0, pixel), 0.44);
                  float counterSheen = shine(lobe(depth, 3.6, softCos, counterFacing, 0.0, pixel), 0.065);

                  float light = (primaryRim + primarySheen) * primaryGain + (counterRim + counterSheen) * counterGain;
                  light = unit(light * hl * mask);
                  if (light > 0.0001) {
                      float luma = dot(c, LUMA);
                      float3 vivid = lightParams.w * (c - luma) + lightGainParams.x * luma + lightGainParams.y;
                      float peakAlign = max(primaryFacing * primaryGain, counterFacing * counterGain * 0.85);
                      float peakSpec = smoothstep(0.74, 0.99, peakAlign);
                      float rimCrisp = unit((1.15 - depth) / max(pixel, 0.25) + 0.5) * unit(depth / max(pixel, 0.25) + 0.5);
                      float3 crystalTarget = clamp(vivid + float3(0.085 * peakSpec * rimCrisp), float3(0.0), float3(1.0));
                      c = mix(c, crystalTarget, light);
                  }
              }
          }

          float alphaScale = extraFlags.z;
          if (alphaScale < 0.999) {
              float3 raw = samplePage(coord);
              c = mix(raw, c, alphaScale);
          }

          half4 base = backdrop.eval(bounded(coord));
          half outA = base.a;
          return half4(clamp(half3(c), half3(0.0), half3(1.0)) * outA, outA);
      }
    """
  }
}
