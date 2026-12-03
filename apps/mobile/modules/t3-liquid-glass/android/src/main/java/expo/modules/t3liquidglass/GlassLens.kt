package expo.modules.t3liquidglass

import android.graphics.RenderEffect
import android.graphics.RuntimeShader
import android.graphics.Shader
import androidx.annotation.RequiresApi
import androidx.compose.ui.graphics.asComposeRenderEffect

/** Native Android 13+ AGSL backdrop lens ported from CodexBar-android / LiquidGlass-Android-Kit. */
@RequiresApi(33)
class GlassLens {
  private val shader: RuntimeShader? by lazy(LazyThreadSafetyMode.NONE) {
    runCatching { RuntimeShader(SOURCE) }.getOrNull()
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
  ): RenderEffect? {
    val activeShader = shader ?: return if (blur > 0f) {
      RenderEffect.createBlurEffect(blur, blur, Shader.TileMode.CLAMP)
    } else {
      null
    }
    if (width <= 1f || height <= 1f) return null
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
    )
    if (previous == parameters) cachedAndroidEffect?.let { return it }
    val effect = runCatching {
      activeShader.setFloatUniform("panelSize", width, height)
      activeShader.setFloatUniform("corners", topLeft, topRight, bottomRight, bottomLeft)
      activeShader.setFloatUniform("bend", bend)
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
    ) ?: return null
    return cachedComposeEffect ?: effect.asComposeRenderEffect().also { cachedComposeEffect = it }
  }

  private companion object {
    const val SOURCE = """
      uniform shader backdrop;
      uniform float2 panelSize;
      uniform float4 corners;
      uniform float bend;
      uniform float dispersion;
      uniform float rimShine;
      uniform float saturation;
      uniform float density;

      float2 bounded(float2 p) {
          return clamp(p, float2(0.5), panelSize - float2(0.5));
      }

      half4 main(float2 coord) {
          float2 halfSize = panelSize * 0.5;
          float2 p = coord - halfSize;
          float corner = p.y < 0.0 ? (p.x < 0.0 ? corners.x : corners.y)
              : (p.x < 0.0 ? corners.w : corners.z);
          float s = min(corner * 1.28, min(halfSize.x, halfSize.y));
          float2 q = abs(p) - halfSize + s;
          float distance;
          float2 normal;
          if (q.x > 0.0 && q.y > 0.0 && s > 0.5) {
              float2 u = q / s;
              float p5 = pow(u.x, 5.0) + pow(u.y, 5.0);
              distance = (pow(p5, 0.2) - 1.0) * s;
              float2 grad = float2(pow(u.x, 4.0), pow(u.y, 4.0)) + float2(1e-6);
              normal = normalize(grad) * sign(p);
          } else {
              distance = max(q.x, q.y) - s;
              float2 nx = float2(sign(p.x), 0.0);
              float2 ny = float2(0.0, sign(p.y));
              if (q.x > 0.0) {
                  normal = nx;
              } else if (q.y > 0.0) {
                  normal = ny;
              } else {
                  float miter = max(1.0, 8.0 * density);
                  float w = smoothstep(-miter, miter, q.x - q.y);
                  normal = normalize(mix(ny, nx, w) + float2(1e-6));
              }
          }
          float band = max(1.0, min(halfSize.x, halfSize.y) * 0.5);
          float edge = 1.0 - smoothstep(0.0, band, max(0.0, -distance));
          float2 shift = -normal * edge * edge * band * bend;
          half4 middle = backdrop.eval(bounded(coord + shift));
          half red = backdrop.eval(bounded(coord + shift * (1.0 + 0.1 * dispersion))).r;
          half blue = backdrop.eval(bounded(coord + shift * (1.0 - 0.1 * dispersion))).b;
          half3 colour = half3(red, middle.g, blue);
          half luminance = dot(colour, half3(0.2126, 0.7152, 0.0722));
          colour = mix(half3(luminance), colour, half(saturation));
          float gleam = (1.0 - smoothstep(0.0, 1.2 * density, abs(distance)))
              * pow(abs(dot(normal, normalize(float2(-1.0, -1.0)))), 2.0);
          colour = mix(colour, half3(middle.a), half(gleam * rimShine));
          return half4(clamp(colour, half3(0.0), half3(middle.a)), middle.a);
      }
    """
  }
}
