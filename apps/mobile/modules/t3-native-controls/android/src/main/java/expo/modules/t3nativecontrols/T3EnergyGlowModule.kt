package expo.modules.t3nativecontrols

import android.animation.ValueAnimator
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.database.ContentObserver
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.graphics.SweepGradient
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import androidx.annotation.RequiresApi
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

class T3EnergyGlowModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3EnergyGlow")

    View(T3EnergyGlowView::class) {
      Prop("colors") { view: T3EnergyGlowView, value: IntArray? ->
        view.setColors(value ?: IntArray(0))
      }
      Prop("variant") { view: T3EnergyGlowView, value: String? ->
        view.setVariant(value ?: VARIANT_RING)
      }
      Prop("flowMode") { view: T3EnergyGlowView, value: String? ->
        view.setFlowMode(value ?: FLOW_PERIMETER)
      }
      Prop("cornerRadius") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setCornerRadiusDp(value)
        }
      }
      Prop("strokeWidth") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setStrokeWidthDp(value)
        }
      }
      Prop("glowWidth") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setGlowWidthDp(value)
        }
      }
      Prop("auraPadding") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setAuraPaddingDp(value)
        }
      }
      Prop("dotStrength") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setDotStrength(value)
        }
      }
      Prop("voiceLevel") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setVoiceLevel(value)
        }
      }
      Prop("fillAlpha") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setFillAlpha(value)
        }
      }
      Prop("periodMs") { view: T3EnergyGlowView, value: Int? ->
        view.setPeriodMs(value ?: DEFAULT_PERIOD_MS)
      }
      Prop("running") { view: T3EnergyGlowView, value: Boolean ->
        view.setRunning(value)
      }
      Prop("intensity") { view: T3EnergyGlowView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setIntensity(value)
        }
      }
      OnViewDestroys { view: T3EnergyGlowView ->
        view.dispose()
      }
    }
  }

  private companion object {
    const val VARIANT_RING = "ring"
    const val FLOW_PERIMETER = "perimeter"
    const val DEFAULT_PERIOD_MS = 3200
  }
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
private class EnergyShaderHosts {
  private var halftoneCompiled = false
  private var halftoneShader: RuntimeShader? = null
  private var voiceCompiled = false
  private var voiceShader: RuntimeShader? = null

  fun updateHalftoneAura(
    width: Float,
    height: Float,
    padPx: Float,
    radiusPx: Float,
    phase: Float,
    intensity: Float,
    dotStrength: Float,
    horizontalFlow: Boolean,
    density: Float,
    colors: IntArray,
  ): RuntimeShader? {
    val active = acquireHalftoneShader() ?: return null
    return try {
      active.setFloatUniform("uResolution", width, height)
      active.setFloatUniform("uPad", padPx)
      active.setFloatUniform("uRadius", radiusPx)
      active.setFloatUniform("uPhase", phase)
      active.setFloatUniform("uIntensity", intensity)
      active.setFloatUniform("uDotStrength", dotStrength)
      active.setFloatUniform("uFlowHorizontal", if (horizontalFlow) 1f else 0f)
      active.setFloatUniform("uDensity", density)
      applyColorUniforms(active, colors)
      active
    } catch (t: Throwable) {
      Log.e(TAG, "Failed to update AGSL halftone aura uniforms; falling back to Canvas glow", t)
      null
    }
  }

  fun updateVoiceGlow(
    width: Float,
    height: Float,
    radiusPx: Float,
    phase: Float,
    intensity: Float,
    voiceLevel: Float,
    density: Float,
    colors: IntArray,
  ): RuntimeShader? {
    val active = acquireVoiceShader() ?: return null
    return try {
      active.setFloatUniform("uResolution", width, height)
      active.setFloatUniform("uRadius", radiusPx)
      active.setFloatUniform("uPhase", phase)
      active.setFloatUniform("uIntensity", intensity)
      active.setFloatUniform("uVoiceLevel", voiceLevel)
      active.setFloatUniform("uDensity", density)
      applyColorUniforms(active, colors)
      active
    } catch (t: Throwable) {
      Log.e(TAG, "Failed to update AGSL voice glow uniforms; falling back to Canvas glow", t)
      null
    }
  }

  private fun acquireHalftoneShader(): RuntimeShader? {
    if (!halftoneCompiled) {
      halftoneCompiled = true
      halftoneShader = try {
        RuntimeShader(HALFTONE_AURA_AGSL)
      } catch (t: Throwable) {
        Log.e(TAG, "Failed to compile AGSL halftone aura shader; falling back to Canvas glow", t)
        null
      }
    }
    return halftoneShader
  }

  private fun acquireVoiceShader(): RuntimeShader? {
    if (!voiceCompiled) {
      voiceCompiled = true
      voiceShader = try {
        RuntimeShader(VOICE_GLOW_AGSL)
      } catch (t: Throwable) {
        Log.e(TAG, "Failed to compile AGSL voice glow shader; falling back to Canvas glow", t)
        null
      }
    }
    return voiceShader
  }

  private fun applyColorUniforms(shader: RuntimeShader, colors: IntArray) {
    val count = min(colors.size, MAX_SHADER_COLORS)
    val lastIdx = max(0, colors.size - 1)
    shader.setFloatUniform("uColorCount", count.toFloat())
    for (slot in 0 until MAX_SHADER_COLORS) {
      val srcIndex = when {
        colors.isEmpty() -> 0
        count <= 1 -> 0
        slot >= count -> lastIdx
        colors.size <= MAX_SHADER_COLORS -> slot
        else -> ((slot.toFloat() / (MAX_SHADER_COLORS - 1).toFloat()) * lastIdx).roundToInt()
          .coerceIn(0, lastIdx)
      }
      val argb = if (colors.isEmpty()) Color.WHITE else colors[srcIndex]
      shader.setFloatUniform(
        COLOR_UNIFORM_NAMES[slot],
        Color.red(argb) / 255f,
        Color.green(argb) / 255f,
        Color.blue(argb) / 255f,
        1f,
      )
    }
  }

  private companion object {
    const val TAG = "T3EnergyGlow"
    const val MAX_SHADER_COLORS = 8
    val COLOR_UNIFORM_NAMES = arrayOf("uC0", "uC1", "uC2", "uC3", "uC4", "uC5", "uC6", "uC7")

    // Standard float literals only (AGSL rejects GLSL half suffixes like 1.0h).
    const val COLOR_SAMPLER_SNIPPET = """
      uniform float uColorCount;
      uniform float4 uC0;
      uniform float4 uC1;
      uniform float4 uC2;
      uniform float4 uC3;
      uniform float4 uC4;
      uniform float4 uC5;
      uniform float4 uC6;
      uniform float4 uC7;

      float3 pickColor(float idx) {
        if (idx < 0.5) return uC0.rgb;
        if (idx < 1.5) return uC1.rgb;
        if (idx < 2.5) return uC2.rgb;
        if (idx < 3.5) return uC3.rgb;
        if (idx < 4.5) return uC4.rgb;
        if (idx < 5.5) return uC5.rgb;
        if (idx < 6.5) return uC6.rgb;
        return uC7.rgb;
      }

      float3 sampleGradient(float t) {
        float maxIdx = max(uColorCount - 1.0, 1.0);
        float scaled = clamp(t, 0.0, 1.0) * maxIdx;
        float i0 = floor(scaled);
        float i1 = min(i0 + 1.0, maxIdx);
        float f = fract(scaled);
        return mix(pickColor(i0), pickColor(i1), f);
      }
    """

    const val HALFTONE_AURA_AGSL = """
      uniform float2 uResolution;
      uniform float uPad;
      uniform float uRadius;
      uniform float uPhase;
      uniform float uIntensity;
      uniform float uDotStrength;
      uniform float uFlowHorizontal;
      uniform float uDensity;
    """ + COLOR_SAMPLER_SNIPPET + """

      half4 main(float2 fragCoord) {
        float2 size = max(uResolution, float2(1.0));
        float2 halfRes = size * 0.5;
        float2 p = fragCoord - halfRes;
        float pad = max(uPad, 1.0);
        float2 halfPill = max(halfRes - float2(pad, pad), float2(1.0, 1.0));
        float r = min(uRadius, min(halfPill.x, halfPill.y));

        float2 q = abs(p) - (halfPill - float2(r, r));
        float d = length(max(q, float2(0.0, 0.0))) + min(max(q.x, q.y), 0.0) - r;

        float density = max(uDensity, 1.0);
        if (d < -3.0 * density || d > pad) {
          return half4(0.0, 0.0, 0.0, 0.0);
        }

        float tHoriz = clamp((p.x + halfPill.x) / max(halfPill.x * 2.0, 1.0), 0.0, 1.0);
        float2 np = float2(p.x / max(halfPill.x, 1.0), p.y / max(halfPill.y, 1.0));
        float angle = (abs(np.x) + abs(np.y)) > 0.0001 ? atan(np.y, np.x) : 0.0;
        float tPerim = fract(angle / 6.2831853 + 0.5 - uPhase);
        float t = mix(tPerim, tHoriz, uFlowHorizontal);
        float3 col = sampleGradient(t);

        float outerD = max(d, 0.0);
        float edgeFade = 1.0 - smoothstep(pad * 0.10, max(pad, pad * 0.10 + 1.0), outerD);

        // Soft outer bloom hugging the pill border.
        float halo = exp(-outerD / max(pad * 0.34, 1.0)) * edgeFade * 0.50;

        // Crisp halftone dot matrix radiating outside the pill.
        float pitch = max(4.4 * density, 2.0);
        float2 cellIdx = floor(p / pitch);
        float2 cellCenter = (cellIdx + 0.5) * pitch;
        float2 cq = abs(cellCenter) - (halfPill - float2(r, r));
        float cd = length(max(cq, float2(0.0, 0.0))) + min(max(cq.x, cq.y), 0.0) - r;

        float dotField = 0.0;
        if (uDotStrength > 0.001 && cd > -0.5 * density && cd < pad) {
          float dotOuter = 1.0 - smoothstep(pad * 0.06, max(pad * 0.96, pad * 0.06 + 1.0), cd);
          float dotInner = smoothstep(-0.5 * density, 1.8 * density, cd);
          float dotFade = dotOuter * dotInner;
          float wave = 0.86 + 0.14 * sin(uPhase * 6.2831853 + cellIdx.x * 0.45 + cellIdx.y * 0.35);
          float dotR = pitch * mix(0.09, 0.33, dotFade) * (0.94 + 0.06 * wave);
          float distToCenter = length(p - cellCenter);
          float aa = max(0.75, 0.55 * density);
          float dotCircle = 1.0 - smoothstep(max(dotR - aa, 0.0), dotR + aa, distToCenter);
          dotField = dotCircle * dotFade * wave * uDotStrength;
        }

        // Crisp outer rim right on the border so glass sits cleanly inside it.
        float rim = exp(-abs(d) / max(1.6 * density, 1.0)) * 0.72;
        float outsideMask = smoothstep(-2.4 * density, 0.4 * density, d);

        float alpha = clamp((halo + dotField * 0.92 + rim) * outsideMask * uIntensity, 0.0, 1.0);
        float3 lit = mix(col, float3(1.0, 1.0, 1.0), clamp(rim * 0.24, 0.0, 0.28));
        float3 premul = clamp(lit, float3(0.0), float3(1.0)) * alpha;
        return half4(half3(premul), half(alpha));
      }
    """

    const val VOICE_GLOW_AGSL = """
      uniform float2 uResolution;
      uniform float uRadius;
      uniform float uPhase;
      uniform float uIntensity;
      uniform float uVoiceLevel;
      uniform float uDensity;
    """ + COLOR_SAMPLER_SNIPPET + """

      half4 main(float2 fragCoord) {
        float2 size = max(uResolution, float2(1.0));
        float2 uv = fragCoord / size;
        float2 halfSize = size * 0.5;
        float2 p = fragCoord - halfSize;
        float r = min(uRadius, min(halfSize.x, halfSize.y));
        float2 q = abs(p) - (halfSize - float2(r, r));
        float dist = length(max(q, float2(0.0, 0.0))) + min(max(q.x, q.y), 0.0) - r;

        float pillMask = uRadius > 0.5 ? (1.0 - smoothstep(-0.75, 0.75, dist)) : 1.0;
        if (pillMask <= 0.001) {
          return half4(0.0, 0.0, 0.0, 0.0);
        }

        float density = max(uDensity, 1.0);
        float tau = 6.2831853;
        float v = clamp(uVoiceLevel, 0.0, 1.0);
        float fromBottom = clamp(1.0 - uv.y, 0.0, 1.0);

        // Organic liquid wave swelling upward with voice amplitude.
        float wave = 0.5
          + 0.28 * sin(uv.x * 5.4 - uPhase * tau)
          + 0.16 * cos(uv.x * 9.2 + uPhase * tau * 2.0)
          + 0.08 * sin(uv.x * 15.0 - uPhase * tau * 3.0);
        float reach = mix(0.28, 0.86, v) * (0.72 + 0.40 * wave);
        float body = exp(-fromBottom / max(reach * 0.45, 0.05)) * (1.0 - smoothstep(0.06, 1.0, fromBottom));
        float core = exp(-fromBottom / max(reach * 0.17, 0.03));

        float t = fract(uv.x * 0.85 + 0.08 * sin(uPhase * tau + uv.y * 2.4) + uPhase * 0.5);
        float3 col = sampleGradient(t);

        float edgeProx = 1.0 - smoothstep(0.0, 2.2 * density, abs(dist));
        float bottomRim = edgeProx * smoothstep(0.35, 1.0, uv.y);
        float topSheen = (1.0 - smoothstep(0.0, 1.4 * density, abs(dist)))
          * (1.0 - smoothstep(0.0, 0.45, uv.y)) * 0.24;

        float strength = mix(0.38, 0.88, v);
        float glowAlpha = clamp(
          (body * 0.74 + core * 0.36) * strength + bottomRim * mix(0.32, 0.78, v) + topSheen,
          0.0,
          0.92
        );
        float alpha = clamp(glowAlpha * pillMask * uIntensity, 0.0, 1.0);
        float3 rgb = mix(
          col,
          float3(1.0, 0.98, 1.0),
          clamp(core * 0.20 * v + bottomRim * 0.34 + topSheen, 0.0, 0.55)
        );
        float3 premul = clamp(rgb, float3(0.0), float3(1.0)) * alpha;
        return half4(half3(premul), half(alpha));
      }
    """
  }
}

class T3EnergyGlowView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val drawRect = RectF()
  private val shaderMatrix = Matrix()
  private val clipPath = Path()
  private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val agslPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

  private val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
  private val mainHandler = Handler(Looper.getMainLooper())
  private val agslHosts: EnergyShaderHosts? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      EnergyShaderHosts()
    } else {
      null
    }

  private var rawColors = IntArray(0)
  private var wrappedColors = IntArray(0)
  private var variant = VARIANT_RING
  private var horizontalFlow = false
  private var cornerRadiusDp = 0f
  private var strokeWidthDp = 1.5f
  private var glowWidthDp = 0f
  private var auraPaddingDp = 0f
  private var dotStrength = 0f
  private var voiceLevel = 0f
  private var fillAlpha = 0f
  private var periodMs = 3200
  private var running = false
  private var intensity = 1f

  private var sweepShader: SweepGradient? = null
  private var linearRepeatShader: LinearGradient? = null
  private var linearClampShader: LinearGradient? = null
  private var shaderWidth = 0
  private var shaderHeight = 0
  private var shadersDirty = true

  private var windowVisible = false
  private var aggregatedVisible = true
  private var systemAnimationsDisabled = false
  private var powerSaveMode = false
  private var observersRegistered = false
  private var clockPosted = false
  private var wakePosted = false
  private var lastInvalidatedMs = 0L
  private var initialized = false

  private val frameWakeRunnable = Runnable {
    wakePosted = false
    if (!shouldAnimate()) return@Runnable
    postChoreographerFrame()
  }

  private val animatorScaleObserver = object : ContentObserver(mainHandler) {
    override fun onChange(selfChange: Boolean) {
      refreshSystemGates()
      updateClock(invalidateStillFrame = true)
    }
  }

  private val powerSaveReceiver = object : BroadcastReceiver() {
    override fun onReceive(ctx: Context?, intent: Intent?) {
      refreshSystemGates()
      updateClock(invalidateStillFrame = true)
    }
  }

  private val frameCallback = Choreographer.FrameCallback {
    clockPosted = false
    if (!shouldAnimate()) return@FrameCallback
    val nowMs = SystemClock.uptimeMillis()
    val elapsedMs =
      if (lastInvalidatedMs == 0L) FRAME_INTERVAL_MS else (nowMs - lastInvalidatedMs).coerceAtLeast(0L)
    if (elapsedMs >= FRAME_INTERVAL_MS) {
      lastInvalidatedMs = nowMs
      invalidate()
      postNextFrame(FRAME_INTERVAL_MS)
    } else {
      postNextFrame(FRAME_INTERVAL_MS - elapsedMs)
    }
  }

  init {
    setWillNotDraw(false)
    isClickable = false
    isFocusable = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    refreshSystemGates()
    initialized = true
  }

  override fun onTouchEvent(event: MotionEvent?): Boolean = false

  override fun onInterceptTouchEvent(ev: MotionEvent?): Boolean = false

  override fun setAlpha(alpha: Float) {
    val wasZero = this.alpha <= 0f
    super.setAlpha(alpha)
    if (initialized && wasZero != (alpha <= 0f)) {
      updateClock(invalidateStillFrame = true)
    }
  }

  fun setColors(raw: IntArray) {
    val nextRaw = when {
      raw.isEmpty() -> IntArray(0)
      raw.size == 1 -> intArrayOf(raw[0], raw[0])
      else -> raw.copyOf()
    }
    val nextWrapped = when {
      nextRaw.isEmpty() -> IntArray(0)
      nextRaw[0] != nextRaw[nextRaw.size - 1] -> IntArray(nextRaw.size + 1) { index ->
        if (index < nextRaw.size) nextRaw[index] else nextRaw[0]
      }
      else -> nextRaw.copyOf()
    }
    if (rawColors.contentEquals(nextRaw) && wrappedColors.contentEquals(nextWrapped)) return
    rawColors = nextRaw
    wrappedColors = nextWrapped
    shadersDirty = true
    updateClock(invalidateStillFrame = true)
  }

  fun setVariant(next: String) {
    if (variant == next) return
    variant = next
    shadersDirty = true
    updateClock(invalidateStillFrame = true)
  }

  fun setFlowMode(mode: String) {
    val nextHorizontal = mode == FLOW_HORIZONTAL
    if (horizontalFlow == nextHorizontal) return
    horizontalFlow = nextHorizontal
    shadersDirty = true
    invalidate()
  }

  fun setCornerRadiusDp(value: Float) {
    val clamped = max(0f, value)
    if (cornerRadiusDp == clamped) return
    cornerRadiusDp = clamped
    invalidate()
  }

  fun setStrokeWidthDp(value: Float) {
    val clamped = max(0f, value)
    if (strokeWidthDp == clamped) return
    strokeWidthDp = clamped
    invalidate()
  }

  fun setGlowWidthDp(value: Float) {
    val clamped = max(0f, value)
    if (glowWidthDp == clamped) return
    glowWidthDp = clamped
    invalidate()
  }

  fun setAuraPaddingDp(value: Float) {
    val clamped = max(0f, value)
    if (auraPaddingDp == clamped) return
    auraPaddingDp = clamped
    invalidate()
  }

  fun setDotStrength(value: Float) {
    val clamped = value.coerceIn(0f, 1f)
    if (dotStrength == clamped) return
    dotStrength = clamped
    invalidate()
  }

  fun setVoiceLevel(value: Float) {
    val clamped = value.coerceIn(0f, 1f)
    if (voiceLevel == clamped) return
    voiceLevel = clamped
    invalidate()
  }

  fun setFillAlpha(value: Float) {
    val clamped = value.coerceIn(0f, 1f)
    if (fillAlpha == clamped) return
    fillAlpha = clamped
    invalidate()
  }

  fun setPeriodMs(value: Int) {
    val clamped = max(MIN_PERIOD_MS, value)
    if (periodMs == clamped) return
    periodMs = clamped
    if (shouldAnimate()) invalidate()
  }

  fun setRunning(value: Boolean) {
    if (running == value) return
    running = value
    updateClock(invalidateStillFrame = true)
  }

  fun setIntensity(value: Float) {
    val clamped = value.coerceIn(0f, 1f)
    if (intensity == clamped) return
    val wasZero = intensity <= 0f
    intensity = clamped
    if (wasZero != (clamped <= 0f)) {
      updateClock(invalidateStillFrame = true)
    } else {
      invalidate()
    }
  }

  fun dispose() {
    stopClock()
    unregisterSystemObservers()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    windowVisible = windowVisibility == View.VISIBLE
    aggregatedVisible = isShown
    refreshSystemGates()
    registerSystemObservers()
    updateClock(invalidateStillFrame = true)
  }

  override fun onDetachedFromWindow() {
    stopClock()
    unregisterSystemObservers()
    super.onDetachedFromWindow()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    windowVisible = visibility == View.VISIBLE
    if (windowVisible) {
      refreshSystemGates()
    }
    updateClock(invalidateStillFrame = windowVisible)
  }

  override fun onVisibilityAggregated(isVisible: Boolean) {
    super.onVisibilityAggregated(isVisible)
    aggregatedVisible = isVisible
    if (isVisible) {
      refreshSystemGates()
    }
    updateClock(invalidateStillFrame = isVisible)
  }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    if (!initialized) return
    updateClock(invalidateStillFrame = visibility == View.VISIBLE)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (w != oldw || h != oldh) {
      shadersDirty = true
      updateClock(invalidateStillFrame = false)
      invalidate()
    }
  }

  override fun onDraw(canvas: Canvas) {
    val w = width
    val h = height
    if (w <= 0 || h <= 0 || rawColors.size < 2 || intensity <= 0f) return

    val wf = w.toFloat()
    val hf = h.toFloat()
    val density = resources.displayMetrics.density
    val clampedIntensity = intensity.coerceIn(0f, 1f)
    val phase = if (shouldAnimate()) {
      val period = periodMs.toLong()
      (SystemClock.uptimeMillis() % period).toFloat() / period.toFloat()
    } else {
      0f
    }

    when (variant) {
      VARIANT_HALFTONE_AURA -> {
        drawHalftoneAura(canvas, w, h, wf, hf, density, phase, clampedIntensity)
        return
      }
      VARIANT_VOICE_GLOW -> {
        drawVoiceGlow(canvas, w, h, wf, hf, density, phase, clampedIntensity)
        return
      }
    }

    ensureShaders(w, h)
    val maxRadius = min(wf, hf) * 0.5f
    val radiusPx = min(max(0f, cornerRadiusDp * density), maxRadius)
    val drawsRing = variant == VARIANT_RING || variant == VARIANT_RING_FILL
    val drawsFill = variant == VARIANT_FILL || variant == VARIANT_RING_FILL

    drawRect.set(0f, 0f, wf, hf)
    clipPath.rewind()
    clipPath.addRoundRect(drawRect, radiusPx, radiusPx, Path.Direction.CW)

    val saveCount = canvas.save()
    canvas.clipPath(clipPath)

    val fillShader = if (horizontalFlow) linearClampShader else linearRepeatShader
    if (drawsFill && fillAlpha > 0f && fillShader != null) {
      val fillAlphaInt = (fillAlpha * clampedIntensity * 255f).roundToInt().coerceIn(0, 255)
      if (fillAlphaInt > 0) {
        shaderMatrix.reset()
        if (!horizontalFlow) {
          shaderMatrix.setTranslate(phase * wf, 0f)
        }
        fillShader.setLocalMatrix(shaderMatrix)
        fillPaint.shader = fillShader
        fillPaint.alpha = fillAlphaInt
        canvas.drawRect(0f, 0f, wf, hf, fillPaint)
      }
    }

    if (drawsRing) {
      val activeShader: Shader? = if (horizontalFlow) {
        linearClampShader?.also {
          shaderMatrix.reset()
          it.setLocalMatrix(shaderMatrix)
        }
      } else {
        sweepShader?.also {
          val cx = wf * 0.5f
          val cy = hf * 0.5f
          shaderMatrix.reset()
          shaderMatrix.postRotate(phase * 360f)
          shaderMatrix.postScale(cx, cy)
          shaderMatrix.postTranslate(cx, cy)
          it.setLocalMatrix(shaderMatrix)
        }
      }

      if (activeShader != null) {
        val strokePx = max(0f, strokeWidthDp * density)
        val glowPx = max(0f, glowWidthDp * density)

        if (glowPx > 0f) {
          glowPaint.shader = activeShader
          for (i in 0 until GLOW_PASS_COUNT) {
            val bandWidth = strokePx + glowPx * GLOW_FRACTIONS[i]
            val inset = min(bandWidth * 0.5f, maxRadius)
            val passRadius = max(0f, radiusPx - inset)
            val passAlpha = (GLOW_ALPHAS[i] * clampedIntensity * 255f).roundToInt().coerceIn(0, 255)
            if (passAlpha > 0 && bandWidth > 0f) {
              glowPaint.strokeWidth = bandWidth
              glowPaint.alpha = passAlpha
              drawRect.set(inset, inset, wf - inset, hf - inset)
              canvas.drawRoundRect(drawRect, passRadius, passRadius, glowPaint)
            }
          }
        }

        if (strokePx > 0f) {
          val ringAlpha = (clampedIntensity * 255f).roundToInt().coerceIn(0, 255)
          if (ringAlpha > 0) {
            val inset = min(strokePx * 0.5f, maxRadius)
            val ringRadius = max(0f, radiusPx - inset)
            ringPaint.shader = activeShader
            ringPaint.strokeWidth = strokePx
            ringPaint.alpha = ringAlpha
            drawRect.set(inset, inset, wf - inset, hf - inset)
            canvas.drawRoundRect(drawRect, ringRadius, ringRadius, ringPaint)
          }
        }
      }
    }

    canvas.restoreToCount(saveCount)
  }

  private fun drawHalftoneAura(
    canvas: Canvas,
    w: Int,
    h: Int,
    wf: Float,
    hf: Float,
    density: Float,
    phase: Float,
    clampedIntensity: Float,
  ) {
    val padPx = max(1f, auraPaddingDp * density)
    val pillW = max(1f, wf - padPx * 2f)
    val pillH = max(1f, hf - padPx * 2f)
    val radiusPx = min(max(0f, cornerRadiusDp * density), min(pillW, pillH) * 0.5f)
    val activeColors = if (horizontalFlow) rawColors else wrappedColors

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val shader = agslHosts?.updateHalftoneAura(
        width = wf,
        height = hf,
        padPx = padPx,
        radiusPx = radiusPx,
        phase = phase,
        intensity = clampedIntensity,
        dotStrength = dotStrength,
        horizontalFlow = horizontalFlow,
        density = density,
        colors = activeColors,
      )
      if (shader != null) {
        agslPaint.shader = shader
        canvas.drawRect(0f, 0f, wf, hf, agslPaint)
        return
      }
    }

    // Canvas fallback for API < 33 or shader failure: soft multi-pass outer glow around the pill.
    ensureShaders(w, h)
    val activeShader: Shader = (if (horizontalFlow) linearClampShader else sweepShader) ?: return
    if (!horizontalFlow && activeShader is SweepGradient) {
      val cx = wf * 0.5f
      val cy = hf * 0.5f
      shaderMatrix.reset()
      shaderMatrix.postRotate(phase * 360f)
      shaderMatrix.postScale(cx, cy)
      shaderMatrix.postTranslate(cx, cy)
      activeShader.setLocalMatrix(shaderMatrix)
    } else if (activeShader is LinearGradient) {
      shaderMatrix.reset()
      activeShader.setLocalMatrix(shaderMatrix)
    }
    glowPaint.shader = activeShader
    for (i in 0 until GLOW_PASS_COUNT) {
      val spread = padPx * GLOW_FRACTIONS[i] * 0.72f
      val inset = max(0.5f, padPx - spread * 0.5f)
      val passRadius = radiusPx + spread * 0.45f
      val passAlpha = (GLOW_ALPHAS[i] * 1.1f * clampedIntensity * 255f).roundToInt().coerceIn(0, 255)
      if (passAlpha > 0 && spread > 0f) {
        glowPaint.strokeWidth = spread
        glowPaint.alpha = passAlpha
        drawRect.set(inset, inset, wf - inset, hf - inset)
        canvas.drawRoundRect(drawRect, passRadius, passRadius, glowPaint)
      }
    }
  }

  private fun drawVoiceGlow(
    canvas: Canvas,
    w: Int,
    h: Int,
    wf: Float,
    hf: Float,
    density: Float,
    phase: Float,
    clampedIntensity: Float,
  ) {
    val radiusPx = if (cornerRadiusDp > 0f) {
      min(cornerRadiusDp * density, min(wf, hf) * 0.5f)
    } else {
      0f
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val shader = agslHosts?.updateVoiceGlow(
        width = wf,
        height = hf,
        radiusPx = radiusPx,
        phase = phase,
        intensity = clampedIntensity,
        voiceLevel = voiceLevel,
        density = density,
        colors = wrappedColors,
      )
      if (shader != null) {
        agslPaint.shader = shader
        canvas.drawRect(0f, 0f, wf, hf, agslPaint)
        return
      }
    }

    // Canvas fallback for API < 33: horizontal iridescent band rising from bottom edge with voiceLevel.
    ensureShaders(w, h)
    val linear = linearRepeatShader ?: return
    val saveCount = canvas.save()
    if (radiusPx > 0f) {
      drawRect.set(0f, 0f, wf, hf)
      clipPath.rewind()
      clipPath.addRoundRect(drawRect, radiusPx, radiusPx, Path.Direction.CW)
      canvas.clipPath(clipPath)
    }
    val bandHeight = hf * (0.28f + 0.44f * voiceLevel)
    val alphaInt = ((0.22f + 0.36f * voiceLevel) * clampedIntensity * 255f).roundToInt().coerceIn(0, 255)
    if (alphaInt > 0) {
      shaderMatrix.reset()
      shaderMatrix.setTranslate(phase * wf, 0f)
      linear.setLocalMatrix(shaderMatrix)
      fillPaint.shader = linear
      fillPaint.alpha = alphaInt
      canvas.drawRect(0f, hf - bandHeight, wf, hf, fillPaint)
    }
    canvas.restoreToCount(saveCount)
  }

  private fun ensureShaders(w: Int, h: Int) {
    if (!shadersDirty && w == shaderWidth && h == shaderHeight) return
    shaderWidth = w
    shaderHeight = h
    shadersDirty = false
    if (rawColors.size < 2 || w <= 0 || h <= 0) {
      sweepShader = null
      linearRepeatShader = null
      linearClampShader = null
      return
    }
    sweepShader = SweepGradient(0f, 0f, wrappedColors, null)
    linearRepeatShader = LinearGradient(0f, 0f, w.toFloat(), 0f, wrappedColors, null, Shader.TileMode.REPEAT)
    linearClampShader = LinearGradient(0f, 0f, w.toFloat(), 0f, rawColors, null, Shader.TileMode.CLAMP)
  }

  private fun refreshSystemGates() {
    val scale = runCatching {
      Settings.Global.getFloat(
        context.contentResolver,
        Settings.Global.ANIMATOR_DURATION_SCALE,
        1f,
      )
    }.getOrDefault(1f)
    systemAnimationsDisabled =
      scale <= 0f || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ValueAnimator.areAnimatorsEnabled())
    powerSaveMode = powerManager?.isPowerSaveMode == true
  }

  private fun registerSystemObservers() {
    if (observersRegistered) return
    observersRegistered = true
    runCatching {
      val uri = Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE)
      if (uri != null) {
        context.contentResolver.registerContentObserver(uri, false, animatorScaleObserver)
      }
    }
    runCatching {
      val filter = IntentFilter(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(powerSaveReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("UnspecifiedRegisterReceiverFlag")
        context.registerReceiver(powerSaveReceiver, filter)
      }
    }
  }

  private fun unregisterSystemObservers() {
    if (!observersRegistered) return
    observersRegistered = false
    runCatching { context.contentResolver.unregisterContentObserver(animatorScaleObserver) }
    runCatching { context.unregisterReceiver(powerSaveReceiver) }
  }

  private fun shouldAnimate(): Boolean =
    isAttachedToWindow &&
      windowVisible &&
      aggregatedVisible &&
      isShown &&
      width > 0 &&
      height > 0 &&
      running &&
      alpha > 0f &&
      intensity > 0f &&
      rawColors.size >= 2 &&
      !systemAnimationsDisabled &&
      !powerSaveMode

  private fun updateClock(invalidateStillFrame: Boolean) {
    if (shouldAnimate()) {
      postNextFrame()
      invalidate()
    } else {
      stopClock()
      if (invalidateStillFrame) {
        invalidate()
      }
    }
  }

  private fun postNextFrame(remainingMs: Long = 0L) {
    if (clockPosted || wakePosted) return
    if (remainingMs > WAKE_THRESHOLD_MS) {
      wakePosted = true
      mainHandler.postDelayed(frameWakeRunnable, remainingMs - WAKE_LEAD_MS)
    } else {
      postChoreographerFrame()
    }
  }

  private fun postChoreographerFrame() {
    if (clockPosted) return
    clockPosted = true
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  private fun stopClock() {
    if (wakePosted) {
      mainHandler.removeCallbacks(frameWakeRunnable)
      wakePosted = false
    }
    if (clockPosted) {
      Choreographer.getInstance().removeFrameCallback(frameCallback)
      clockPosted = false
    }
    lastInvalidatedMs = 0L
  }

  private companion object {
    const val VARIANT_RING = "ring"
    const val VARIANT_FILL = "fill"
    const val VARIANT_RING_FILL = "ring-fill"
    const val VARIANT_HALFTONE_AURA = "halftone-aura"
    const val VARIANT_VOICE_GLOW = "voice-glow"
    const val FLOW_HORIZONTAL = "horizontal"

    const val FRAME_INTERVAL_MS = 32L
    const val WAKE_THRESHOLD_MS = 4L
    const val WAKE_LEAD_MS = 2L
    const val MIN_PERIOD_MS = 200
    const val GLOW_PASS_COUNT = 4
    val GLOW_FRACTIONS = floatArrayOf(1f, 0.72f, 0.45f, 0.22f)
    val GLOW_ALPHAS = floatArrayOf(0.06f, 0.10f, 0.16f, 0.24f)
  }
}
