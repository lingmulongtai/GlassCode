package expo.modules.t3liquidglass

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

/** Circular bevel displacement curve matching Kyant0/AndroidLiquidGlass. */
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

/** Native Android 13+ AGSL backdrop lens inspired by Kyant0/AndroidLiquidGlass. */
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
    val blur: Float,
    val bend: Float,
    val dispersion: Float,
    val rimShine: Float,
    val saturation: Float,
    val density: Float,
    val nodeHeight: Float,
    val coordOffsetY: Float,
    val reach: Float,
  )

  fun androidEffect(
    width: Float,
    height: Float,
    topLeft: Float,
    topRight: Float,
    bottomRight: Float,
    bottomLeft: Float,
    blur: Float,
    bend: Float,
    dispersion: Float,
    rimShine: Float,
    saturation: Float,
    density: Float,
    nodeHeight: Float = height,
    coordOffsetY: Float = 0f,
    reach: Float = 1f,
  ): RenderEffect? {
    val activeShader =
      if (Looper.myLooper() == Looper.getMainLooper()) {
        acquireSharedUiShader()
      } else {
        fallbackShader
      } ?: return if (blur > 0f) {
        RenderEffect.createBlurEffect(blur, blur, Shader.TileMode.CLAMP)
      } else {
        null
      }
    if (width <= 1f || height <= 1f || nodeHeight <= 1f) return null
    val clampedBend = clampGlassLensBend(bend)
    val clampedReach = clampGlassLensReach(reach)
    val clampedDispersion = if (dispersion.isFinite()) dispersion.coerceIn(0f, 1f) else 0f
    val clampedRimShine = if (rimShine.isFinite()) rimShine.coerceIn(0f, 1f) else 0f
    val clampedSaturation = if (saturation.isFinite()) saturation.coerceIn(0f, 2f) else 1f
    val safeDensity = if (density.isFinite()) density.coerceAtLeast(0.5f) else 1f
    val parameters = Parameters(
      width = width,
      height = height,
      topLeft = topLeft,
      topRight = topRight,
      bottomRight = bottomRight,
      bottomLeft = bottomLeft,
      blur = blur,
      bend = clampedBend,
      dispersion = clampedDispersion,
      rimShine = clampedRimShine,
      saturation = clampedSaturation,
      density = safeDensity,
      nodeHeight = nodeHeight,
      coordOffsetY = coordOffsetY,
      reach = clampedReach,
    )
    if (previous == parameters) cachedAndroidEffect?.let { return it }
    val effect = runCatching {
      activeShader.setFloatUniform("panelSize", width, height)
      activeShader.setFloatUniform("nodeSize", width, nodeHeight)
      activeShader.setFloatUniform("coordOffsetY", coordOffsetY)
      activeShader.setFloatUniform("corners", topLeft, topRight, bottomRight, bottomLeft)
      activeShader.setFloatUniform("bend", clampedBend)
      activeShader.setFloatUniform("reach", clampedReach)
      activeShader.setFloatUniform("dispersion", clampedDispersion)
      activeShader.setFloatUniform("rimShine", clampedRimShine)
      activeShader.setFloatUniform("saturation", clampedSaturation)
      activeShader.setFloatUniform("density", safeDensity)
      val lens = RenderEffect.createRuntimeShaderEffect(activeShader, "backdrop")
      if (blur > 0f) {
        RenderEffect.createChainEffect(
          lens,
          RenderEffect.createBlurEffect(blur, blur, Shader.TileMode.CLAMP),
        )
      } else {
        lens
      }
    }.onFailure {
      Log.e("T3GlassLens", "Failed to build AGSL lens RenderEffect; falling back to blur", it)
    }.getOrNull() ?: return if (blur > 0f) {
      RenderEffect.createBlurEffect(blur, blur, Shader.TileMode.CLAMP)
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
    blur: Float,
    bend: Float,
    dispersion: Float,
    rimShine: Float,
    saturation: Float,
    density: Float,
    reach: Float = 1f,
  ): androidx.compose.ui.graphics.RenderEffect? {
    val effect = androidEffect(
      width = width,
      height = height,
      topLeft = topLeft,
      topRight = topRight,
      bottomRight = bottomRight,
      bottomLeft = bottomLeft,
      blur = blur,
      bend = bend,
      dispersion = dispersion,
      rimShine = rimShine,
      saturation = saturation,
      density = density,
      reach = reach,
    ) ?: return null
    return cachedComposeEffect ?: effect.asComposeRenderEffect().also { cachedComposeEffect = it }
  }

  internal companion object {
    private var uiThreadShaderAttempted = false
    private var uiThreadShader: RuntimeShader? = null

    private fun compileShader(): RuntimeShader? =
      runCatching { RuntimeShader(SOURCE) }
        .onFailure { Log.e("T3GlassLens", "AGSL lens failed to compile; falling back to blur", it) }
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
      uniform float bend;
      uniform float reach;
      uniform float dispersion;
      uniform float rimShine;
      uniform float saturation;
      uniform float density;

      float2 bounded(float2 p) {
          return clamp(p, float2(0.5), max(float2(0.5), nodeSize - float2(0.5)));
      }

      float circleMap(float x) {
          float c = clamp(x, 0.0, 1.0);
          return 1.0 - sqrt(max(0.0, 1.0 - c * c));
      }

      float sdRoundedRect(float2 p, float2 halfSize, float r) {
          float2 q = abs(p) - halfSize + float2(r);
          return length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - r;
      }

      float2 gradSdRoundedRect(float2 p, float2 halfSize, float r) {
          float2 s = float2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0);
          float2 q = abs(p) - halfSize + float2(r);
          if (q.x >= 0.0 || q.y >= 0.0) {
              float2 posQ = max(q, float2(0.0));
              float len = length(posQ);
              if (len > 0.0001) {
                  return (posQ / len) * s;
              }
          }
          return q.x > q.y ? float2(s.x, 0.0) : float2(0.0, s.y);
      }

      half4 main(float2 coord) {
          float2 halfSize = panelSize * 0.5;
          float minHalf = max(min(halfSize.x, halfSize.y), 1.0);
          float safeDensity = max(density, 0.5);
          float2 p = float2(coord.x, coord.y + coordOffsetY) - halfSize;

          float corner = p.y < 0.0 ? (p.x < 0.0 ? corners.x : corners.y)
              : (p.x < 0.0 ? corners.w : corners.z);
          float r = clamp(corner, 0.0, minHalf);
          float sd = sdRoundedRect(p, halfSize, r);

          float baseHeight = clamp(minHalf * 0.52, 8.0 * safeDensity, 24.0 * safeDensity);
          float refractionHeight = max(1.0, min(minHalf, baseHeight * clamp(reach, 0.35, 1.65)));
          float refractionAmount = -min(
              refractionHeight * 0.88,
              refractionHeight * clamp(bend, 0.0, 1.8) * 0.68
          );

          // Smooth corner normal blended with subtle 3D convex depth eliminates 45-degree creases.
          float gradRadius = min(max(r * 1.5, refractionHeight * 0.85), minHalf);
          float2 grad = gradSdRoundedRect(p, halfSize, gradRadius);
          float2 depthEffect = 0.16 * normalize(p + float2(0.0001));
          float2 normal = normalize(grad + depthEffect);

          float edge = clamp(1.0 - max(0.0, -sd) / refractionHeight, 0.0, 1.0);
          float d = circleMap(edge) * refractionAmount;
          float2 shift = normal * d;

          half4 middle = backdrop.eval(bounded(coord + shift));
          half alpha = middle.a;
          half3 colour = middle.rgb;

          float chromaticStrength = clamp(dispersion, 0.0, 1.0) * 0.22;
          float cornerWeight = 0.28 + 0.72 * abs(p.x * p.y) / max(halfSize.x * halfSize.y, 1.0);
          float2 dispShift = shift * (chromaticStrength * cornerWeight);

          // 7-band prismatic spectral dispersion active only inside the curved bevel zone.
          if (edge > 0.001 && dispersion > 0.001 && dot(dispShift, dispShift) > 0.0025) {
              half3 sRed = backdrop.eval(bounded(coord + shift + dispShift)).rgb;
              half3 sOrange = backdrop.eval(bounded(coord + shift + dispShift * 0.6667)).rgb;
              half3 sYellow = backdrop.eval(bounded(coord + shift + dispShift * 0.3333)).rgb;
              half3 sCyan = backdrop.eval(bounded(coord + shift - dispShift * 0.3333)).rgb;
              half3 sBlue = backdrop.eval(bounded(coord + shift - dispShift * 0.6667)).rgb;
              half3 sViolet = backdrop.eval(bounded(coord + shift - dispShift)).rgb;

              half cR = sRed.r * half(0.46) + sOrange.r * half(0.30)
                  + sYellow.r * half(0.18) + sViolet.r * half(0.06);
              half cG = sOrange.g * half(0.10) + sYellow.g * half(0.24)
                  + middle.g * half(0.32) + sCyan.g * half(0.24) + sBlue.g * half(0.10);
              half cB = sCyan.b * half(0.24) + sBlue.b * half(0.46) + sViolet.b * half(0.30);
              colour = half3(cR, cG, cB);
          }

          // Optical vibrancy around Rec.709 luminance + gentle premultiplied-safe clarity lift.
          half luminance = dot(colour, half3(0.2126, 0.7152, 0.0722));
          float clampedSat = clamp(saturation, 0.0, 2.0);
          colour = mix(half3(luminance), colour, half(clampedSat));
          half clarityBoost = half(clamp((clampedSat - 1.0) * 0.12, 0.0, 0.08));
          half3 midPoint = half3(0.5 * alpha);
          half3 contrasted = clamp((colour - midPoint) * (half(1.0) + clarityBoost) + midPoint, half3(0.0), half3(alpha));
          colour = mix(colour, contrasted, half(0.45));

          // 45-degree directional Fresnel rim specular + soft ambient inner rim reflection.
          float nd = dot(grad, float2(-0.70710678, -0.70710678));
          float absNd = abs(nd);
          float fresnel = pow(max(absNd, 0.0001), 2.2) * (nd >= 0.0 ? 1.0 : 0.74);
          float rimWidth = max(1.0, 1.8 * safeDensity);
          float outerRim = 1.0 - smoothstep(0.0, rimWidth, abs(sd));
          float ambientRim = (1.0 - smoothstep(0.0, rimWidth * 2.4, max(0.0, -sd))) * 0.22;
          float gleam = (outerRim * fresnel + ambientRim * (0.35 + 0.65 * absNd)) * clamp(rimShine, 0.0, 1.0);
          colour = mix(colour, half3(alpha), half(clamp(gleam, 0.0, 0.85)));

          return half4(clamp(colour, half3(0.0), half3(alpha)), alpha);
      }
    """
  }
}
