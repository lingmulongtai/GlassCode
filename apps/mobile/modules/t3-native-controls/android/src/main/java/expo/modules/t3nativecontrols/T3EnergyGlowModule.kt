package expo.modules.t3nativecontrols

import android.animation.ValueAnimator
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.database.ContentObserver
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.SweepGradient
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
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
    const val DEFAULT_PERIOD_MS = 3200
  }
}

class T3EnergyGlowView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val drawRect = RectF()
  private val shaderMatrix = Matrix()
  private val clipPath = Path()
  private val ringPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

  private val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
  private val mainHandler = Handler(Looper.getMainLooper())

  private var shaderColors = IntArray(0)
  private var drawsRing = true
  private var drawsFill = false
  private var cornerRadiusDp = 0f
  private var strokeWidthDp = 1.5f
  private var glowWidthDp = 0f
  private var fillAlpha = 0f
  private var periodMs = 3200
  private var running = false
  private var intensity = 1f

  private var sweepShader: SweepGradient? = null
  private var linearShader: LinearGradient? = null
  private var shaderWidth = 0
  private var shaderHeight = 0
  private var shadersDirty = true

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

  fun setColors(raw: IntArray) {
    val wrapped = when {
      raw.isEmpty() -> IntArray(0)
      raw.size == 1 -> intArrayOf(raw[0], raw[0])
      raw[0] != raw[raw.size - 1] -> IntArray(raw.size + 1) { index ->
        if (index < raw.size) raw[index] else raw[0]
      }
      else -> raw.copyOf()
    }
    if (shaderColors.contentEquals(wrapped)) return
    shaderColors = wrapped
    shadersDirty = true
    updateClock(invalidateStillFrame = true)
  }

  fun setVariant(variant: String) {
    val nextRing = variant == "ring" || variant == "ring-fill"
    val nextFill = variant == "fill" || variant == "ring-fill"
    if (nextRing == drawsRing && nextFill == drawsFill) return
    drawsRing = nextRing
    drawsFill = nextFill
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
      invalidate()
    }
  }

  override fun onDraw(canvas: Canvas) {
    val w = width
    val h = height
    if (w <= 0 || h <= 0 || shaderColors.size < 2 || intensity <= 0f) return

    ensureShaders(w, h)

    val wf = w.toFloat()
    val hf = h.toFloat()
    val density = resources.displayMetrics.density
    val maxRadius = min(wf, hf) * 0.5f
    val radiusPx = min(max(0f, cornerRadiusDp * density), maxRadius)
    val clampedIntensity = intensity.coerceIn(0f, 1f)
    val phase = if (shouldAnimate()) {
      val period = periodMs.toLong()
      (SystemClock.uptimeMillis() % period).toFloat() / period.toFloat()
    } else {
      0f
    }

    drawRect.set(0f, 0f, wf, hf)
    clipPath.rewind()
    clipPath.addRoundRect(drawRect, radiusPx, radiusPx, Path.Direction.CW)

    val saveCount = canvas.save()
    canvas.clipPath(clipPath)

    val linear = linearShader
    if (drawsFill && fillAlpha > 0f && linear != null) {
      val fillAlphaInt = (fillAlpha * clampedIntensity * 255f).roundToInt().coerceIn(0, 255)
      if (fillAlphaInt > 0) {
        shaderMatrix.reset()
        shaderMatrix.setTranslate(phase * wf, 0f)
        linear.setLocalMatrix(shaderMatrix)
        fillPaint.shader = linear
        fillPaint.alpha = fillAlphaInt
        canvas.drawRect(0f, 0f, wf, hf, fillPaint)
      }
    }

    val sweep = sweepShader
    if (drawsRing && sweep != null) {
      val cx = wf * 0.5f
      val cy = hf * 0.5f
      shaderMatrix.reset()
      shaderMatrix.postRotate(phase * 360f)
      shaderMatrix.postScale(cx, cy)
      shaderMatrix.postTranslate(cx, cy)
      sweep.setLocalMatrix(shaderMatrix)

      val strokePx = max(0f, strokeWidthDp * density)
      val glowPx = max(0f, glowWidthDp * density)

      if (glowPx > 0f) {
        glowPaint.shader = sweep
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
          ringPaint.shader = sweep
          ringPaint.strokeWidth = strokePx
          ringPaint.alpha = ringAlpha
          drawRect.set(inset, inset, wf - inset, hf - inset)
          canvas.drawRoundRect(drawRect, ringRadius, ringRadius, ringPaint)
        }
      }
    }

    canvas.restoreToCount(saveCount)
  }

  private fun ensureShaders(w: Int, h: Int) {
    if (!shadersDirty && w == shaderWidth && h == shaderHeight) return
    shaderWidth = w
    shaderHeight = h
    shadersDirty = false
    if (shaderColors.size < 2 || w <= 0 || h <= 0) {
      sweepShader = null
      linearShader = null
      return
    }
    sweepShader = if (drawsRing) SweepGradient(0f, 0f, shaderColors, null) else null
    linearShader = if (drawsFill) {
      LinearGradient(0f, 0f, w.toFloat(), 0f, shaderColors, null, Shader.TileMode.REPEAT)
    } else {
      null
    }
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
      running &&
      alpha > 0f &&
      intensity > 0f &&
      shaderColors.size >= 2 &&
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
  }

  private companion object {
    const val FRAME_INTERVAL_MS = 32L
    const val MIN_PERIOD_MS = 200
    const val GLOW_PASS_COUNT = 4
    val GLOW_FRACTIONS = floatArrayOf(1f, 0.72f, 0.45f, 0.22f)
    val GLOW_ALPHAS = floatArrayOf(0.06f, 0.10f, 0.16f, 0.24f)
  }
}
