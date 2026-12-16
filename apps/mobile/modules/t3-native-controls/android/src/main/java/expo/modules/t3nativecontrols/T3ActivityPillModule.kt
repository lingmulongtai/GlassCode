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
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RuntimeShader
import android.graphics.Shader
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

class T3ActivityPillModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3ActivityPill")

    View(T3ActivityPillView::class) {
      Prop("phase") { view: T3ActivityPillView, value: String? ->
        view.setPhase(value ?: PHASE_WORKING)
      }
      Prop("cornerRadius") { view: T3ActivityPillView, value: Float? ->
        if (value != null && value.isFinite()) {
          view.setCornerRadiusDp(value)
        }
      }
      Prop("running") { view: T3ActivityPillView, value: Boolean ->
        view.setRunning(value)
      }
      Prop("reducedMotion") { view: T3ActivityPillView, value: Boolean ->
        view.setReducedMotion(value)
      }
      OnViewDestroys { view: T3ActivityPillView ->
        view.dispose()
      }
    }
  }

  private companion object {
    const val PHASE_WORKING = "working"
  }
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
private class ActivityPillShaderHost {
  val shader: RuntimeShader? = compile()

  fun updateUniforms(
    width: Float,
    height: Float,
    timeSec: Float,
    grainSeed: Float,
    cornerRadiusPx: Float,
    density: Float,
    fromPhase: Int,
    toPhase: Int,
    blend: Float,
  ): RuntimeShader? {
    val active = shader ?: return null
    return try {
      active.setFloatUniform("uResolution", width, height)
      active.setFloatUniform("uTime", timeSec)
      active.setFloatUniform("uGrainSeed", grainSeed)
      active.setFloatUniform("uCornerRadius", cornerRadiusPx)
      active.setFloatUniform("uDensity", density)
      active.setFloatUniform("uFromPhase", fromPhase.toFloat())
      active.setFloatUniform("uToPhase", toPhase.toFloat())
      active.setFloatUniform("uBlend", blend)
      active
    } catch (t: Throwable) {
      Log.e(TAG, "Failed to update AGSL activity pill uniforms; falling back to static fill", t)
      null
    }
  }

  private companion object {
    const val TAG = "T3ActivityPill"

    fun compile(): RuntimeShader? =
      try {
        RuntimeShader(AGSL_SOURCE)
      } catch (t: Throwable) {
        Log.e(TAG, "Failed to compile AGSL activity pill shader; falling back to static fill", t)
        null
      }

    // All numeric literals use standard floats (AGSL has no half literal suffix).
    const val AGSL_SOURCE = """
      uniform float2 uResolution;
      uniform float uTime;
      uniform float uGrainSeed;
      uniform float uCornerRadius;
      uniform float uDensity;
      uniform float uFromPhase;
      uniform float uToPhase;
      uniform float uBlend;

      float hash21(float2 p) {
        p = fract(p * float2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float valueNoise(float2 p) {
        float2 i = floor(p);
        float2 f = fract(p);
        float2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + float2(1.0, 0.0));
        float c = hash21(i + float2(0.0, 1.0));
        float d = hash21(i + float2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(float2 p) {
        float v = 0.0;
        float amp = 0.55;
        v += amp * valueNoise(p);
        p = p * 2.03 + float2(17.1, 31.7);
        amp *= 0.5;
        v += amp * valueNoise(p);
        p = p * 2.07 + float2(11.3, 23.9);
        amp *= 0.5;
        v += amp * valueNoise(p);
        return v;
      }

      float sdRoundedBox(float2 p, float2 halfSize, float r) {
        float2 q = abs(p) - halfSize + r;
        return length(max(q, float2(0.0))) + min(max(q.x, q.y), 0.0) - r;
      }

      // Phase 0: Thinking - dark navy/black top with an undulating bottom aurora wave (orange -> green -> cyan -> violet).
      float3 phaseThinking(float2 uv, float t) {
        float3 topNavy = float3(0.032, 0.042, 0.088);
        float3 midNavy = float3(0.055, 0.078, 0.148);
        float3 base = mix(topNavy, midNavy, smoothstep(0.0, 0.78, uv.y));

        float wave = 0.55
          + 0.13 * sin(uv.x * 5.0 - t * 0.95)
          + 0.08 * cos(uv.x * 8.2 + t * 0.68)
          + 0.04 * sin(uv.x * 13.0 - t * 1.25);

        float band = smoothstep(wave - 0.18, 1.02, uv.y);
        float core = smoothstep(wave + 0.02, 1.04, uv.y);

        float sx = clamp(uv.x + 0.08 * sin(t * 0.42 + uv.y * 1.6), 0.0, 1.0);
        float3 cOrange = float3(0.98, 0.46, 0.14);
        float3 cGreen  = float3(0.18, 0.86, 0.48);
        float3 cCyan   = float3(0.12, 0.78, 0.96);
        float3 cViolet = float3(0.60, 0.30, 0.96);

        float3 aurora = mix(cOrange, cGreen, smoothstep(0.0, 0.34, sx));
        aurora = mix(aurora, cCyan, smoothstep(0.30, 0.68, sx));
        aurora = mix(aurora, cViolet, smoothstep(0.64, 1.0, sx));

        float3 col = mix(base, aurora * 0.92, band * 0.82);
        col += aurora * core * 0.22;
        return col;
      }

      // Phase 1: Searching - monochrome smoky gray/black blotches drifting sideways, glassy.
      float3 phaseSearching(float2 uv, float t) {
        float3 darkBase = float3(0.045, 0.050, 0.062);
        float3 midSmoke = float3(0.24, 0.26, 0.30);
        float3 lightMist = float3(0.58, 0.61, 0.66);

        float2 p1 = float2(uv.x * 3.1 - t * 0.28, uv.y * 1.9 + 0.2 * sin(t * 0.35 + uv.x * 2.5));
        float2 p2 = float2(uv.x * 5.2 - t * 0.46 + 4.3, uv.y * 2.8 - t * 0.08);
        float n1 = fbm(p1);
        float n2 = fbm(p2);
        float blotch = smoothstep(0.28, 0.82, n1 * 0.65 + n2 * 0.45);
        float wispy = smoothstep(0.48, 0.90, n2);

        float3 col = mix(darkBase, midSmoke, blotch * 0.85);
        col = mix(col, lightMist, wispy * 0.36);

        // Soft white glow near the right end of the pill.
        float2 dRight = (uv - float2(0.93, 0.52)) * float2(2.4, 1.35);
        float rightGlow = exp(-dot(dRight, dRight) * 2.8);
        col += float3(0.88, 0.91, 0.96) * rightGlow * 0.40;
        return col;
      }

      // Phase 2: Planning - liquid split between saturated blue/cyan (left) and red (right) with flowing boundary.
      float3 phasePlanning(float2 uv, float t) {
        float boundary = 0.50
          + 0.13 * sin(t * 0.65 + uv.y * 3.1)
          + 0.06 * cos(t * 0.45 - uv.y * 5.2);
        float ripple = (valueNoise(float2(uv.x * 3.5 + t * 0.25, uv.y * 3.2 - t * 0.35)) - 0.5) * 0.12;
        float split = smoothstep(boundary - 0.18, boundary + 0.18, uv.x + ripple);

        float3 deepBlue = float3(0.05, 0.20, 0.66);
        float3 brightCyan = float3(0.08, 0.68, 0.92);
        float3 leftCol = mix(deepBlue, brightCyan, smoothstep(0.05, 0.95, uv.y * 0.75 + (1.0 - uv.x) * 0.35));

        float3 deepRed = float3(0.52, 0.06, 0.14);
        float3 brightRed = float3(0.92, 0.18, 0.24);
        float3 rightCol = mix(deepRed, brightRed, smoothstep(0.05, 0.95, uv.y * 0.65 + uv.x * 0.40));

        float3 col = mix(leftCol, rightCol, split);
        // Subtle luminous liquid crest along the moving split.
        float seam = exp(-((uv.x + ripple - boundary) * 8.5) * ((uv.x + ripple - boundary) * 8.5));
        col += float3(0.28, 0.30, 0.42) * seam * 0.32;
        // Keep the top slightly deeper so white centered text stays high-contrast.
        col *= mix(0.74, 1.0, smoothstep(0.0, 0.65, uv.y));
        return col;
      }

      // Phase 3: Running command - dark obsidian top with flowing terminal emerald/teal & mint ribbons.
      float3 phaseRunningCommand(float2 uv, float t) {
        float3 base = mix(float3(0.032, 0.048, 0.058), float3(0.055, 0.105, 0.115), uv.y);
        float wave = 0.54
          + 0.12 * sin(uv.x * 5.6 - t * 1.05)
          + 0.07 * cos(uv.x * 9.0 + t * 0.7);
        float ribbon = smoothstep(wave - 0.22, 1.02, uv.y);
        float3 cEmerald = float3(0.08, 0.76, 0.52);
        float3 cTeal = float3(0.10, 0.66, 0.84);
        float3 cMint = float3(0.42, 0.90, 0.68);
        float sx = clamp(uv.x + 0.10 * sin(t * 0.5), 0.0, 1.0);
        float3 glow = mix(cEmerald, cTeal, smoothstep(0.1, 0.8, sx));
        glow = mix(glow, cMint, smoothstep(0.65, 1.0, uv.y) * 0.35);
        return mix(base, glow * 0.86, ribbon * 0.74);
      }

      // Phase 4: Editing files - deep indigo obsidian with warm amber-gold and magenta luminous ribbons.
      float3 phaseEditing(float2 uv, float t) {
        float3 base = mix(float3(0.058, 0.038, 0.085), float3(0.11, 0.065, 0.14), uv.y);
        float wave = 0.52
          + 0.12 * sin(uv.x * 4.8 + t * 0.82)
          + 0.07 * cos(uv.x * 7.8 - t * 0.64);
        float ribbon = smoothstep(wave - 0.20, 1.02, uv.y);
        float3 cAmber = float3(0.95, 0.54, 0.18);
        float3 cRose = float3(0.86, 0.26, 0.54);
        float3 cViolet = float3(0.56, 0.32, 0.90);
        float sx = clamp(uv.x + 0.10 * cos(t * 0.45), 0.0, 1.0);
        float3 glow = mix(cAmber, cRose, smoothstep(0.08, 0.58, sx));
        glow = mix(glow, cViolet, smoothstep(0.55, 1.0, sx));
        return mix(base, glow * 0.88, ribbon * 0.76);
      }

      // Phase 5: Working (fallback) - deep midnight navy with calm cool-blue/violet drift.
      float3 phaseWorking(float2 uv, float t) {
        float3 base = mix(float3(0.040, 0.050, 0.088), float3(0.075, 0.105, 0.175), uv.y);
        float n = fbm(float2(uv.x * 3.0 - t * 0.22, uv.y * 2.0 + 0.15 * sin(t * 0.3)));
        float3 coolBlue = float3(0.18, 0.44, 0.82);
        float3 softViolet = float3(0.46, 0.34, 0.80);
        float3 tint = mix(coolBlue, softViolet, smoothstep(0.15, 0.85, uv.x));
        return mix(base, tint * 0.82, smoothstep(0.32, 0.85, n) * 0.58);
      }

      float3 evalPhase(float phaseId, float2 uv, float t) {
        if (phaseId < 0.5) return phaseThinking(uv, t);
        if (phaseId < 1.5) return phaseSearching(uv, t);
        if (phaseId < 2.5) return phasePlanning(uv, t);
        if (phaseId < 3.5) return phaseRunningCommand(uv, t);
        if (phaseId < 4.5) return phaseEditing(uv, t);
        return phaseWorking(uv, t);
      }

      half4 main(float2 fragCoord) {
        float2 size = max(uResolution, float2(1.0));
        float2 uv = fragCoord / size;
        float2 halfSize = size * 0.5;
        float2 p = fragCoord - halfSize;
        float r = min(uCornerRadius, min(halfSize.x, halfSize.y));
        float dist = sdRoundedBox(p, halfSize, r);

        float alpha = 1.0 - smoothstep(-0.75, 0.75, dist);
        if (alpha <= 0.001) {
          return half4(0.0, 0.0, 0.0, 0.0);
        }

        float3 col = evalPhase(uToPhase, uv, uTime);
        if (uBlend < 0.999) {
          float3 fromCol = evalPhase(uFromPhase, uv, uTime);
          col = mix(fromCol, col, clamp(uBlend, 0.0, 1.0));
        }

        // Subtle right-end soft luminous glow (reference image feel) kept mild for contrast.
        float2 dEnd = (uv - float2(0.95, 0.50)) * float2(2.8, 1.4);
        float endGlow = exp(-dot(dEnd, dEnd) * 3.2);
        col += float3(0.85, 0.90, 0.98) * endGlow * 0.14;

        // Top glass sheen.
        float sheen = (1.0 - smoothstep(0.0, 0.46, uv.y)) * 0.11;
        col += float3(sheen);

        // Low-rate film-grain texture quantized to ~1dp texels.
        float grainCell = max(1.0, uDensity * 0.9);
        float2 grainCoord = floor(fragCoord / grainCell) + float2(uGrainSeed * 19.3, uGrainSeed * 37.7);
        float grain = (hash21(grainCoord) - 0.5) * 0.075;
        col += float3(grain);

        // Bright glass rim highlight along the rounded-pill perimeter.
        float rimBand = 1.0 - smoothstep(0.0, 1.45 * max(uDensity, 1.0), abs(dist));
        float2 pNorm = p / max(halfSize, float2(1.0));
        float pLen = length(pNorm);
        float2 normApprox = pLen > 0.0001 ? (pNorm / pLen) : float2(0.0, -1.0);
        float bevel = abs(dot(normApprox, normalize(float2(-0.75, -1.0))));
        float rimStrength = rimBand * (0.28 + 0.42 * bevel * bevel);
        col = mix(col, float3(0.96, 0.98, 1.0), clamp(rimStrength, 0.0, 0.72));

        float3 finalRgb = clamp(col, float3(0.0), float3(1.0)) * alpha;
        return half4(half3(finalRgb), half(alpha));
      }
    """
  }
}

class T3ActivityPillView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val drawRect = RectF()
  private val clipPath = Path()
  private val shaderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val fallbackFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val fallbackSheenPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
  private val fallbackRimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }

  private val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
  private val mainHandler = Handler(Looper.getMainLooper())

  private val agslHost: ActivityPillShaderHost? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      ActivityPillShaderHost()
    } else {
      null
    }

  private var fromPhase = PHASE_ID_WORKING
  private var toPhase = PHASE_ID_WORKING
  private var hasInitializedPhase = false
  private var blend = 1f
  private var transitionStartMs = 0L

  private var cornerRadiusDp = 22f
  private var running = false
  private var reducedMotion = false

  private var accumulatedTimeSec = STATIC_TIME_SEC
  private var lastAnimClockMs = 0L
  private var grainSeed = 1f
  private var lastGrainUpdateMs = 0L

  private var fallbackGradient: LinearGradient? = null
  private var fallbackSheenGradient: LinearGradient? = null
  private var fallbackWidth = 0
  private var fallbackHeight = 0
  private var fallbackPhaseId = -1
  private var fallbackDirty = true

  private var windowVisible = false
  private var aggregatedVisible = true
  private var systemAnimationsDisabled = false
  private var powerSaveMode = false
  private var observersRegistered = false
  private var clockPosted = false
  private var lastInvalidatedMs = 0L
  private var initialized = false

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
    if (lastInvalidatedMs == 0L || nowMs - lastInvalidatedMs >= FRAME_INTERVAL_MS) {
      val dtMs = if (lastAnimClockMs == 0L) 0L else (nowMs - lastAnimClockMs).coerceIn(0L, 100L)
      lastAnimClockMs = nowMs
      accumulatedTimeSec += dtMs / 1000f
      if (accumulatedTimeSec > MAX_TIME_SEC) {
        accumulatedTimeSec -= MAX_TIME_SEC
      }

      if (lastGrainUpdateMs == 0L || nowMs - lastGrainUpdateMs >= GRAIN_INTERVAL_MS) {
        lastGrainUpdateMs = nowMs
        grainSeed = (grainSeed % 997f) + 1f
      }

      if (blend < 1f) {
        val raw = ((nowMs - transitionStartMs).toFloat() / CROSSFADE_DURATION_MS).coerceIn(0f, 1f)
        val inv = 1f - raw
        blend = 1f - inv * inv * inv
        if (raw >= 1f) {
          blend = 1f
          fromPhase = toPhase
        }
      }

      lastInvalidatedMs = nowMs
      invalidate()
    }
    postNextFrame()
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

  fun setPhase(phaseName: String) {
    val nextPhase = mapPhaseId(phaseName)
    if (!hasInitializedPhase) {
      hasInitializedPhase = true
      fromPhase = nextPhase
      toPhase = nextPhase
      blend = 1f
      fallbackDirty = true
      updateClock(invalidateStillFrame = true)
      return
    }
    if (nextPhase == toPhase) return

    if (shouldAnimate()) {
      fromPhase = toPhase
      toPhase = nextPhase
      blend = 0f
      transitionStartMs = SystemClock.uptimeMillis()
    } else {
      fromPhase = nextPhase
      toPhase = nextPhase
      blend = 1f
    }
    fallbackDirty = true
    updateClock(invalidateStillFrame = true)
  }

  fun setCornerRadiusDp(value: Float) {
    val clamped = max(0f, value)
    if (cornerRadiusDp == clamped) return
    cornerRadiusDp = clamped
    invalidate()
  }

  fun setRunning(value: Boolean) {
    if (running == value) return
    running = value
    if (!value) {
      fromPhase = toPhase
      blend = 1f
    }
    updateClock(invalidateStillFrame = true)
  }

  fun setReducedMotion(value: Boolean) {
    if (reducedMotion == value) return
    reducedMotion = value
    if (value) {
      fromPhase = toPhase
      blend = 1f
      accumulatedTimeSec = STATIC_TIME_SEC
    }
    updateClock(invalidateStillFrame = true)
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
      fallbackDirty = true
      updateClock(invalidateStillFrame = true)
    }
  }

  override fun onDraw(canvas: Canvas) {
    val w = width
    val h = height
    if (w <= 0 || h <= 0) return

    val wf = w.toFloat()
    val hf = h.toFloat()
    val density = resources.displayMetrics.density
    val radiusPx = min(max(0f, cornerRadiusDp * density), min(wf, hf) * 0.5f)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val host = agslHost
      val shader = host?.updateUniforms(
        width = wf,
        height = hf,
        timeSec = if (shouldAnimate()) accumulatedTimeSec else STATIC_TIME_SEC,
        grainSeed = grainSeed,
        cornerRadiusPx = radiusPx,
        density = density,
        fromPhase = fromPhase,
        toPhase = toPhase,
        blend = blend,
      )
      if (shader != null) {
        shaderPaint.shader = shader
        canvas.drawRect(0f, 0f, wf, hf, shaderPaint)
        return
      }
    }

    drawStaticFallback(canvas, w, h, wf, hf, radiusPx, density)
  }

  private fun drawStaticFallback(
    canvas: Canvas,
    w: Int,
    h: Int,
    wf: Float,
    hf: Float,
    radiusPx: Float,
    density: Float,
  ) {
    ensureFallbackShaders(w, h, toPhase)
    drawRect.set(0f, 0f, wf, hf)
    clipPath.rewind()
    clipPath.addRoundRect(drawRect, radiusPx, radiusPx, Path.Direction.CW)

    val saveCount = canvas.save()
    canvas.clipPath(clipPath)

    fallbackFillPaint.shader = fallbackGradient
    canvas.drawRect(0f, 0f, wf, hf, fallbackFillPaint)

    fallbackSheenPaint.shader = fallbackSheenGradient
    canvas.drawRect(0f, 0f, wf, hf, fallbackSheenPaint)

    val strokePx = max(1f, density * 1.1f)
    val inset = strokePx * 0.5f
    fallbackRimPaint.strokeWidth = strokePx
    fallbackRimPaint.color = Color.argb(92, 255, 255, 255)
    drawRect.set(inset, inset, wf - inset, hf - inset)
    canvas.drawRoundRect(drawRect, max(0f, radiusPx - inset), max(0f, radiusPx - inset), fallbackRimPaint)

    canvas.restoreToCount(saveCount)
  }

  private fun ensureFallbackShaders(w: Int, h: Int, phaseId: Int) {
    if (!fallbackDirty && w == fallbackWidth && h == fallbackHeight && phaseId == fallbackPhaseId) {
      return
    }
    fallbackWidth = w
    fallbackHeight = h
    fallbackPhaseId = phaseId
    fallbackDirty = false

    val wf = w.toFloat()
    val hf = h.toFloat()
    val colors = fallbackColorsForPhase(phaseId)
    fallbackGradient = LinearGradient(0f, 0f, wf, hf, colors, null, Shader.TileMode.CLAMP)
    fallbackSheenGradient = LinearGradient(
      0f,
      0f,
      0f,
      hf * 0.55f,
      intArrayOf(Color.argb(38, 255, 255, 255), Color.TRANSPARENT),
      null,
      Shader.TileMode.CLAMP,
    )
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

  private fun shouldAnimate(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
    return isAttachedToWindow &&
      windowVisible &&
      aggregatedVisible &&
      isShown &&
      running &&
      !reducedMotion &&
      !systemAnimationsDisabled &&
      !powerSaveMode &&
      alpha > 0f &&
      width > 0 &&
      height > 0 &&
      agslHost?.shader != null
  }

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

  private fun postNextFrame() {
    if (clockPosted) return
    clockPosted = true
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  private fun stopClock() {
    if (clockPosted) {
      Choreographer.getInstance().removeFrameCallback(frameCallback)
      clockPosted = false
    }
    lastInvalidatedMs = 0L
    lastAnimClockMs = 0L
  }

  private companion object {
    const val PHASE_ID_THINKING = 0
    const val PHASE_ID_SEARCHING = 1
    const val PHASE_ID_PLANNING = 2
    const val PHASE_ID_RUNNING_COMMAND = 3
    const val PHASE_ID_EDITING = 4
    const val PHASE_ID_WORKING = 5

    const val FRAME_INTERVAL_MS = 33L
    const val GRAIN_INTERVAL_MS = 140L
    const val CROSSFADE_DURATION_MS = 400f
    const val STATIC_TIME_SEC = 1.6f
    const val MAX_TIME_SEC = 10_000f

    fun mapPhaseId(name: String): Int =
      when (name) {
        "thinking" -> PHASE_ID_THINKING
        "searching" -> PHASE_ID_SEARCHING
        "planning" -> PHASE_ID_PLANNING
        "running-command" -> PHASE_ID_RUNNING_COMMAND
        "editing" -> PHASE_ID_EDITING
        else -> PHASE_ID_WORKING
      }

    fun fallbackColorsForPhase(phaseId: Int): IntArray =
      when (phaseId) {
        PHASE_ID_THINKING -> intArrayOf(
          Color.rgb(10, 14, 28),
          Color.rgb(24, 58, 76),
          Color.rgb(92, 46, 138),
        )
        PHASE_ID_SEARCHING -> intArrayOf(
          Color.rgb(16, 18, 22),
          Color.rgb(48, 52, 60),
          Color.rgb(96, 102, 114),
        )
        PHASE_ID_PLANNING -> intArrayOf(
          Color.rgb(14, 86, 178),
          Color.rgb(34, 46, 84),
          Color.rgb(186, 36, 52),
        )
        PHASE_ID_RUNNING_COMMAND -> intArrayOf(
          Color.rgb(10, 16, 20),
          Color.rgb(18, 86, 74),
          Color.rgb(24, 112, 128),
        )
        PHASE_ID_EDITING -> intArrayOf(
          Color.rgb(18, 12, 28),
          Color.rgb(156, 72, 54),
          Color.rgb(132, 46, 128),
        )
        else -> intArrayOf(
          Color.rgb(12, 16, 28),
          Color.rgb(34, 58, 112),
          Color.rgb(74, 54, 128),
        )
      }
  }
}
