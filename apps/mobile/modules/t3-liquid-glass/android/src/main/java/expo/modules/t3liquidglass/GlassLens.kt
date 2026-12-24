package expo.modules.t3liquidglass

import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Looper
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.compose.ui.graphics.asComposeRenderEffect

/** Native Android 13+ AGSL backdrop lens ported from CodexBar-android / LiquidGlass-Android-Kit. */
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
    val clampedReach = reach.coerceIn(0.25f, 6f)
    val parameters = Parameters(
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
      // CodexBar-android applies reach as a bend multiplier.
      activeShader.setFloatUniform("bend", bend * clampedReach)
      activeShader.setFloatUniform("dispersion", dispersion)
      activeShader.setFloatUniform("rimShine", rimShine)
      activeShader.setFloatUniform("saturation", saturation)
      activeShader.setFloatUniform("density", density)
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

  private companion object {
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
      uniform float dispersion;
      uniform float rimShine;
      uniform float saturation;
      uniform float density;

      float2 bounded(float2 p) {
          return clamp(p, float2(0.5), nodeSize - float2(0.5));
      }

      half4 main(float2 coord) {
          float2 halfSize = panelSize * 0.5;
          float2 p = float2(coord.x, coord.y + coordOffsetY) - halfSize;
          float corner = p.y < 0.0 ? (p.x < 0.0 ? corners.x : corners.y)
              : (p.x < 0.0 ? corners.w : corners.z);
          float r = min(corner, min(halfSize.x, halfSize.y));
          float2 q = abs(p) - halfSize + r;
          float distance = length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - r;
          float band = max(1.0, min(halfSize.x, halfSize.y) * 0.5);
          // Round the normal's corner to at least the refraction band, or the horizontal/vertical
          // switch at q.x == q.y shows as a 45-degree crease running in from each corner.
          float2 qn = abs(p) - halfSize + max(r, band);
          float2 normal;
          if (qn.x > 0.0 && qn.y > 0.0) {
              normal = normalize(qn) * sign(p);
          } else {
              normal = qn.x > qn.y ? float2(sign(p.x), 0.0) : float2(0.0, sign(p.y));
          }
          float edge = 1.0 - smoothstep(0.0, band, max(0.0, -distance));
          float2 shift = -normal * edge * edge * band * bend;
          half4 middle = backdrop.eval(bounded(coord + shift));
          half3 colour;
          if (edge <= 0.0005 || dispersion <= 0.001) {
              colour = middle.rgb;
          } else {
              half red = backdrop.eval(bounded(coord + shift * (1.0 + 0.1 * dispersion))).r;
              half blue = backdrop.eval(bounded(coord + shift * (1.0 - 0.1 * dispersion))).b;
              colour = half3(red, middle.g, blue);
          }
          half luminance = dot(colour, half3(0.2126, 0.7152, 0.0722));
          colour = mix(half3(luminance), colour, half(saturation));
          float nd = dot(normal, float2(-0.70710678, -0.70710678));
          float gleam = (1.0 - smoothstep(0.0, 1.2 * density, abs(distance))) * (nd * nd);
          colour = mix(colour, half3(middle.a), half(gleam * rimShine));
          return half4(clamp(colour, half3(0.0), half3(middle.a)), middle.a);
      }
    """
  }
}
