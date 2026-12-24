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
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

class T3ActivityPillModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3ActivityPill")

    View(T3ActivityPillView::class) {
      Prop("phase") { view: T3ActivityPillView, value: String? ->
        view.setPhase(value ?: ActivityPillVisuals.PHASE_WORKING)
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
}

internal data class ActivityPillPhaseSpec(
  val bgTopLab: FloatArray,
  val bgBottomLab: FloatArray,
  val colorALab: FloatArray,
  val colorBLab: FloatArray,
  val colorCLab: FloatArray,
  val colorDLab: FloatArray,
  val wAurora: Float,
  val wSmoke: Float,
  val wSplit: Float,
  val wScan: Float,
  val speed: Float,
  val glowIntensity: Float,
  val rightEndGlow: Float,
  val scanDirection: Float,
  val splitSeamBoost: Float,
)

/**
 * Pure Kotlin perceptual OKLab color conversion and interruptible exponential smoothing for all
 * activity pill phases. Runs with zero heap allocations per frame on the UI thread.
 */
internal object ActivityPillVisuals {
  const val PHASE_WORKING = "working"
  const val SMOOTH_TAU_SEC = 0.24f
  const val SETTLE_EPSILON = 0.002f

  fun srgbToLinear(c: Float): Float {
    val clamped = c.coerceIn(0f, 1f)
    return if (clamped <= 0.04045f) {
      clamped / 12.92f
    } else {
      ((clamped + 0.055f) / 1.055f).toDouble().pow(2.4).toFloat()
    }
  }

  fun linearToSrgb(c: Float): Float {
    val clamped = c.coerceIn(0f, 1f)
    return if (clamped <= 0.0031308f) {
      12.92f * clamped
    } else {
      (1.055 * clamped.toDouble().pow(1.0 / 2.4) - 0.055).toFloat().coerceIn(0f, 1f)
    }
  }

  fun srgbToOklab(r: Float, g: Float, b: Float): FloatArray {
    val lr = srgbToLinear(r)
    val lg = srgbToLinear(g)
    val lb = srgbToLinear(b)

    val l = 0.4122214708f * lr + 0.5363325363f * lg + 0.0514459929f * lb
    val m = 0.2119034982f * lr + 0.6806995451f * lg + 0.1073969566f * lb
    val s = 0.0883024619f * lr + 0.2817188376f * lg + 0.6299787005f * lb

    val lCbrt = Math.cbrt(l.toDouble()).toFloat()
    val mCbrt = Math.cbrt(m.toDouble()).toFloat()
    val sCbrt = Math.cbrt(s.toDouble()).toFloat()

    return floatArrayOf(
      0.2104542553f * lCbrt + 0.7936177850f * mCbrt - 0.0040720468f * sCbrt,
      1.9779984951f * lCbrt - 2.4285922050f * mCbrt + 0.4505937099f * sCbrt,
      0.0259040371f * lCbrt + 0.7827717662f * mCbrt - 0.8086757660f * sCbrt,
    )
  }

  fun oklabToSrgbInto(lab: FloatArray, out: FloatArray) {
    val bigL = lab[0]
    val a = lab[1]
    val b = lab[2]

    val lPrime = bigL + 0.3963377774f * a + 0.2158037573f * b
    val mPrime = bigL - 0.1055613458f * a - 0.0638541728f * b
    val sPrime = bigL - 0.0894841775f * a - 1.2914855480f * b

    val l = lPrime * lPrime * lPrime
    val m = mPrime * mPrime * mPrime
    val s = sPrime * sPrime * sPrime

    val lr = +4.0767416621f * l - 3.3077115913f * m + 0.2309699292f * s
    val lg = -1.2684380046f * l + 2.6097574011f * m - 0.3413193965f * s
    val lb = -0.0041960863f * l - 0.7034186147f * m + 1.7076147010f * s

    out[0] = linearToSrgb(lr)
    out[1] = linearToSrgb(lg)
    out[2] = linearToSrgb(lb)
  }

  private fun lab(r: Float, g: Float, b: Float): FloatArray = srgbToOklab(r, g, b)

  private val SPEC_THINKING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.032f, 0.042f, 0.088f),
    bgBottomLab = lab(0.055f, 0.078f, 0.148f),
    colorALab = lab(0.98f, 0.46f, 0.14f),
    colorBLab = lab(0.18f, 0.86f, 0.48f),
    colorCLab = lab(0.12f, 0.78f, 0.96f),
    colorDLab = lab(0.60f, 0.30f, 0.96f),
    wAurora = 1f, wSmoke = 0f, wSplit = 0f, wScan = 0f,
    speed = 1.0f, glowIntensity = 0.82f, rightEndGlow = 0.14f, scanDirection = 0f, splitSeamBoost = 0.24f,
  )

  private val SPEC_SEARCHING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.045f, 0.050f, 0.062f),
    bgBottomLab = lab(0.068f, 0.074f, 0.090f),
    colorALab = lab(0.24f, 0.26f, 0.30f),
    colorBLab = lab(0.32f, 0.35f, 0.40f),
    colorCLab = lab(0.56f, 0.59f, 0.65f),
    colorDLab = lab(0.76f, 0.80f, 0.86f),
    wAurora = 0f, wSmoke = 1f, wSplit = 0f, wScan = 0f,
    speed = 0.95f, glowIntensity = 0.85f, rightEndGlow = 0.42f, scanDirection = 0f, splitSeamBoost = 0.20f,
  )

  private val SPEC_WEB_SEARCHING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.028f, 0.056f, 0.118f),
    bgBottomLab = lab(0.048f, 0.102f, 0.205f),
    colorALab = lab(0.10f, 0.42f, 0.86f),
    colorBLab = lab(0.08f, 0.66f, 0.96f),
    colorCLab = lab(0.32f, 0.82f, 0.98f),
    colorDLab = lab(0.72f, 0.93f, 1.00f),
    wAurora = 0f, wSmoke = 1f, wSplit = 0f, wScan = 0f,
    speed = 1.10f, glowIntensity = 0.82f, rightEndGlow = 0.32f, scanDirection = 0f, splitSeamBoost = 0.24f,
  )

  private val SPEC_READING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.040f, 0.052f, 0.092f),
    bgBottomLab = lab(0.072f, 0.095f, 0.162f),
    colorALab = lab(0.22f, 0.54f, 0.88f),
    colorBLab = lab(0.46f, 0.72f, 0.98f),
    colorCLab = lab(0.62f, 0.66f, 0.96f),
    colorDLab = lab(0.84f, 0.90f, 1.00f),
    wAurora = 0f, wSmoke = 0f, wSplit = 0f, wScan = 1f,
    speed = 1.0f, glowIntensity = 0.78f, rightEndGlow = 0.18f, scanDirection = 1f, splitSeamBoost = 0.20f,
  )

  private val SPEC_PLANNING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.036f, 0.044f, 0.095f),
    bgBottomLab = lab(0.062f, 0.075f, 0.145f),
    colorALab = lab(0.05f, 0.20f, 0.66f),
    colorBLab = lab(0.08f, 0.68f, 0.92f),
    colorCLab = lab(0.52f, 0.06f, 0.14f),
    colorDLab = lab(0.92f, 0.18f, 0.24f),
    wAurora = 0f, wSmoke = 0f, wSplit = 1f, wScan = 0f,
    speed = 1.0f, glowIntensity = 0.86f, rightEndGlow = 0.14f, scanDirection = 0f, splitSeamBoost = 0.34f,
  )

  private val SPEC_EDITING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.058f, 0.038f, 0.085f),
    bgBottomLab = lab(0.110f, 0.065f, 0.140f),
    colorALab = lab(0.95f, 0.54f, 0.18f),
    colorBLab = lab(0.92f, 0.34f, 0.44f),
    colorCLab = lab(0.82f, 0.26f, 0.68f),
    colorDLab = lab(0.56f, 0.32f, 0.92f),
    wAurora = 1f, wSmoke = 0f, wSplit = 0f, wScan = 0f,
    speed = 0.92f, glowIntensity = 0.78f, rightEndGlow = 0.15f, scanDirection = 0f, splitSeamBoost = 0.22f,
  )

  private val SPEC_RUNNING_COMMAND = ActivityPillPhaseSpec(
    bgTopLab = lab(0.032f, 0.048f, 0.058f),
    bgBottomLab = lab(0.055f, 0.105f, 0.115f),
    colorALab = lab(0.08f, 0.76f, 0.52f),
    colorBLab = lab(0.10f, 0.70f, 0.78f),
    colorCLab = lab(0.16f, 0.64f, 0.88f),
    colorDLab = lab(0.42f, 0.90f, 0.68f),
    wAurora = 1f, wSmoke = 0f, wSplit = 0f, wScan = 0f,
    speed = 1.08f, glowIntensity = 0.76f, rightEndGlow = 0.14f, scanDirection = 0f, splitSeamBoost = 0.22f,
  )

  private val SPEC_TESTING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.030f, 0.056f, 0.044f),
    bgBottomLab = lab(0.054f, 0.116f, 0.082f),
    colorALab = lab(0.42f, 0.88f, 0.22f),
    colorBLab = lab(0.14f, 0.84f, 0.48f),
    colorCLab = lab(0.16f, 0.80f, 0.72f),
    colorDLab = lab(0.68f, 0.95f, 0.36f),
    wAurora = 1f, wSmoke = 0f, wSplit = 0f, wScan = 0f,
    speed = 1.24f, glowIntensity = 0.80f, rightEndGlow = 0.16f, scanDirection = 0f, splitSeamBoost = 0.24f,
  )

  private val SPEC_BUILDING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.064f, 0.044f, 0.030f),
    bgBottomLab = lab(0.128f, 0.080f, 0.046f),
    colorALab = lab(0.88f, 0.38f, 0.12f),
    colorBLab = lab(0.96f, 0.62f, 0.16f),
    colorCLab = lab(0.98f, 0.78f, 0.28f),
    colorDLab = lab(0.94f, 0.48f, 0.22f),
    wAurora = 1f, wSmoke = 0f, wSplit = 0f, wScan = 0f,
    speed = 1.12f, glowIntensity = 0.80f, rightEndGlow = 0.16f, scanDirection = 0f, splitSeamBoost = 0.24f,
  )

  private val SPEC_GIT = ActivityPillPhaseSpec(
    bgTopLab = lab(0.050f, 0.044f, 0.058f),
    bgBottomLab = lab(0.095f, 0.068f, 0.088f),
    colorALab = lab(0.14f, 0.22f, 0.36f),
    colorBLab = lab(0.28f, 0.44f, 0.64f),
    colorCLab = lab(0.76f, 0.24f, 0.16f),
    colorDLab = lab(0.96f, 0.44f, 0.24f),
    wAurora = 0f, wSmoke = 0f, wSplit = 1f, wScan = 0f,
    speed = 0.95f, glowIntensity = 0.82f, rightEndGlow = 0.16f, scanDirection = 0f, splitSeamBoost = 0.30f,
  )

  private val SPEC_BROWSING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.030f, 0.052f, 0.105f),
    bgBottomLab = lab(0.055f, 0.105f, 0.185f),
    colorALab = lab(0.10f, 0.32f, 0.76f),
    colorBLab = lab(0.20f, 0.58f, 0.96f),
    colorCLab = lab(0.06f, 0.56f, 0.68f),
    colorDLab = lab(0.22f, 0.86f, 0.88f),
    wAurora = 0f, wSmoke = 0f, wSplit = 1f, wScan = 0f,
    speed = 1.05f, glowIntensity = 0.82f, rightEndGlow = 0.18f, scanDirection = 0f, splitSeamBoost = 0.32f,
  )

  private val SPEC_USING_DEVICE = ActivityPillPhaseSpec(
    bgTopLab = lab(0.052f, 0.036f, 0.096f),
    bgBottomLab = lab(0.092f, 0.058f, 0.165f),
    colorALab = lab(0.22f, 0.18f, 0.68f),
    colorBLab = lab(0.40f, 0.34f, 0.94f),
    colorCLab = lab(0.68f, 0.14f, 0.56f),
    colorDLab = lab(0.94f, 0.28f, 0.74f),
    wAurora = 0f, wSmoke = 0f, wSplit = 1f, wScan = 0f,
    speed = 1.08f, glowIntensity = 0.84f, rightEndGlow = 0.18f, scanDirection = 0f, splitSeamBoost = 0.32f,
  )

  private val SPEC_SUBAGENTS = ActivityPillPhaseSpec(
    bgTopLab = lab(0.050f, 0.034f, 0.098f),
    bgBottomLab = lab(0.092f, 0.062f, 0.175f),
    colorALab = lab(0.46f, 0.24f, 0.86f),
    colorBLab = lab(0.74f, 0.32f, 0.92f),
    colorCLab = lab(0.22f, 0.72f, 0.96f),
    colorDLab = lab(0.84f, 0.62f, 1.00f),
    wAurora = 0f, wSmoke = 1f, wSplit = 0f, wScan = 0f,
    speed = 1.15f, glowIntensity = 0.82f, rightEndGlow = 0.26f, scanDirection = 0f, splitSeamBoost = 0.26f,
  )

  private val SPEC_COMPACTING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.044f, 0.046f, 0.078f),
    bgBottomLab = lab(0.080f, 0.086f, 0.138f),
    colorALab = lab(0.38f, 0.44f, 0.68f),
    colorBLab = lab(0.56f, 0.52f, 0.86f),
    colorCLab = lab(0.68f, 0.74f, 0.92f),
    colorDLab = lab(0.88f, 0.90f, 0.98f),
    wAurora = 0f, wSmoke = 0f, wSplit = 0f, wScan = 1f,
    speed = 1.05f, glowIntensity = 0.78f, rightEndGlow = 0.16f, scanDirection = -1f, splitSeamBoost = 0.20f,
  )

  private val SPEC_REPLYING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.030f, 0.048f, 0.096f),
    bgBottomLab = lab(0.056f, 0.096f, 0.178f),
    colorALab = lab(0.22f, 0.56f, 0.96f),
    colorBLab = lab(0.32f, 0.80f, 0.98f),
    colorCLab = lab(0.64f, 0.88f, 1.00f),
    colorDLab = lab(0.52f, 0.66f, 0.98f),
    wAurora = 1f, wSmoke = 0f, wSplit = 0f, wScan = 0f,
    speed = 0.88f, glowIntensity = 0.74f, rightEndGlow = 0.20f, scanDirection = 0f, splitSeamBoost = 0.22f,
  )

  private val SPEC_WORKING = ActivityPillPhaseSpec(
    bgTopLab = lab(0.040f, 0.050f, 0.088f),
    bgBottomLab = lab(0.075f, 0.105f, 0.175f),
    colorALab = lab(0.18f, 0.44f, 0.82f),
    colorBLab = lab(0.34f, 0.40f, 0.84f),
    colorCLab = lab(0.48f, 0.34f, 0.82f),
    colorDLab = lab(0.64f, 0.68f, 0.94f),
    wAurora = 0f, wSmoke = 1f, wSplit = 0f, wScan = 0f,
    speed = 0.85f, glowIntensity = 0.68f, rightEndGlow = 0.16f, scanDirection = 0f, splitSeamBoost = 0.20f,
  )

  val ALL_PHASE_NAMES: List<String> = listOf(
    "thinking",
    "searching",
    "web-searching",
    "reading",
    "planning",
    "editing",
    "running-command",
    "testing",
    "building",
    "git",
    "browsing",
    "using-device",
    "subagents",
    "compacting",
    "replying",
    "working",
  )

  fun specForPhase(name: String): ActivityPillPhaseSpec =
    when (name) {
      "thinking" -> SPEC_THINKING
      "searching" -> SPEC_SEARCHING
      "web-searching" -> SPEC_WEB_SEARCHING
      "reading" -> SPEC_READING
      "planning" -> SPEC_PLANNING
      "editing" -> SPEC_EDITING
      "running-command" -> SPEC_RUNNING_COMMAND
      "testing" -> SPEC_TESTING
      "building" -> SPEC_BUILDING
      "git" -> SPEC_GIT
      "browsing" -> SPEC_BROWSING
      "using-device" -> SPEC_USING_DEVICE
      "subagents" -> SPEC_SUBAGENTS
      "compacting" -> SPEC_COMPACTING
      "replying" -> SPEC_REPLYING
      else -> SPEC_WORKING
    }
}

/**
 * Holds live smoothed visual uniforms for one activity pill view so rapid phase switches glide
 * continuously in perceptual OKLab color space with zero mid-transition snaps.
 */
internal class ActivityPillVisualState {
  val bgTopLab = FloatArray(3)
  val bgBottomLab = FloatArray(3)
  val colorALab = FloatArray(3)
  val colorBLab = FloatArray(3)
  val colorCLab = FloatArray(3)
  val colorDLab = FloatArray(3)

  val bgTopRgb = FloatArray(3)
  val bgBottomRgb = FloatArray(3)
  val colorARgb = FloatArray(3)
  val colorBRgb = FloatArray(3)
  val colorCRgb = FloatArray(3)
  val colorDRgb = FloatArray(3)

  var wAurora = 0f
  var wSmoke = 1f
  var wSplit = 0f
  var wScan = 0f
  var speed = 0.85f
  var glowIntensity = 0.68f
  var rightEndGlow = 0.16f
  var scanDirection = 0f
  var splitSeamBoost = 0.20f

  var targetSpec: ActivityPillPhaseSpec = ActivityPillVisuals.specForPhase(ActivityPillVisuals.PHASE_WORKING)
    private set
  var isTransitioning: Boolean = false
    private set

  init {
    snapTo(targetSpec)
  }

  fun setTarget(spec: ActivityPillPhaseSpec, immediate: Boolean) {
    targetSpec = spec
    if (immediate) {
      snapTo(spec)
    } else {
      isTransitioning = maxDeltaToTarget() > ActivityPillVisuals.SETTLE_EPSILON
    }
  }

  fun snapTo(spec: ActivityPillPhaseSpec) {
    targetSpec = spec
    copy3(spec.bgTopLab, bgTopLab)
    copy3(spec.bgBottomLab, bgBottomLab)
    copy3(spec.colorALab, colorALab)
    copy3(spec.colorBLab, colorBLab)
    copy3(spec.colorCLab, colorCLab)
    copy3(spec.colorDLab, colorDLab)
    wAurora = spec.wAurora
    wSmoke = spec.wSmoke
    wSplit = spec.wSplit
    wScan = spec.wScan
    speed = spec.speed
    glowIntensity = spec.glowIntensity
    rightEndGlow = spec.rightEndGlow
    scanDirection = spec.scanDirection
    splitSeamBoost = spec.splitSeamBoost
    isTransitioning = false
    syncRgb()
  }

  fun step(dtSec: Float): Boolean {
    if (!isTransitioning) return false
    val clampedDt = dtSec.coerceIn(0f, 0.1f)
    if (clampedDt <= 0f) return true
    val alpha = 1f - exp((-clampedDt / ActivityPillVisuals.SMOOTH_TAU_SEC).toDouble()).toFloat()
    val t = targetSpec

    var maxDiff = 0f
    maxDiff = max(maxDiff, lerp3(bgTopLab, t.bgTopLab, alpha))
    maxDiff = max(maxDiff, lerp3(bgBottomLab, t.bgBottomLab, alpha))
    maxDiff = max(maxDiff, lerp3(colorALab, t.colorALab, alpha))
    maxDiff = max(maxDiff, lerp3(colorBLab, t.colorBLab, alpha))
    maxDiff = max(maxDiff, lerp3(colorCLab, t.colorCLab, alpha))
    maxDiff = max(maxDiff, lerp3(colorDLab, t.colorDLab, alpha))

    wAurora += (t.wAurora - wAurora) * alpha
    wSmoke += (t.wSmoke - wSmoke) * alpha
    wSplit += (t.wSplit - wSplit) * alpha
    wScan += (t.wScan - wScan) * alpha
    speed += (t.speed - speed) * alpha
    glowIntensity += (t.glowIntensity - glowIntensity) * alpha
    rightEndGlow += (t.rightEndGlow - rightEndGlow) * alpha
    scanDirection += (t.scanDirection - scanDirection) * alpha
    splitSeamBoost += (t.splitSeamBoost - splitSeamBoost) * alpha

    maxDiff = max(maxDiff, abs(t.wAurora - wAurora))
    maxDiff = max(maxDiff, abs(t.wSmoke - wSmoke))
    maxDiff = max(maxDiff, abs(t.wSplit - wSplit))
    maxDiff = max(maxDiff, abs(t.wScan - wScan))
    maxDiff = max(maxDiff, abs(t.speed - speed))
    maxDiff = max(maxDiff, abs(t.glowIntensity - glowIntensity))
    maxDiff = max(maxDiff, abs(t.rightEndGlow - rightEndGlow))
    maxDiff = max(maxDiff, abs(t.scanDirection - scanDirection))
    maxDiff = max(maxDiff, abs(t.splitSeamBoost - splitSeamBoost))

    if (maxDiff <= ActivityPillVisuals.SETTLE_EPSILON) {
      snapTo(t)
    } else {
      syncRgb()
    }
    return true
  }

  private fun maxDeltaToTarget(): Float {
    val t = targetSpec
    var d = 0f
    d = max(d, maxDiff3(bgTopLab, t.bgTopLab))
    d = max(d, maxDiff3(bgBottomLab, t.bgBottomLab))
    d = max(d, maxDiff3(colorALab, t.colorALab))
    d = max(d, maxDiff3(colorBLab, t.colorBLab))
    d = max(d, maxDiff3(colorCLab, t.colorCLab))
    d = max(d, maxDiff3(colorDLab, t.colorDLab))
    d = max(d, abs(t.wAurora - wAurora))
    d = max(d, abs(t.wSmoke - wSmoke))
    d = max(d, abs(t.wSplit - wSplit))
    d = max(d, abs(t.wScan - wScan))
    d = max(d, abs(t.speed - speed))
    d = max(d, abs(t.glowIntensity - glowIntensity))
    d = max(d, abs(t.rightEndGlow - rightEndGlow))
    d = max(d, abs(t.scanDirection - scanDirection))
    d = max(d, abs(t.splitSeamBoost - splitSeamBoost))
    return d
  }

  private fun syncRgb() {
    ActivityPillVisuals.oklabToSrgbInto(bgTopLab, bgTopRgb)
    ActivityPillVisuals.oklabToSrgbInto(bgBottomLab, bgBottomRgb)
    ActivityPillVisuals.oklabToSrgbInto(colorALab, colorARgb)
    ActivityPillVisuals.oklabToSrgbInto(colorBLab, colorBRgb)
    ActivityPillVisuals.oklabToSrgbInto(colorCLab, colorCRgb)
    ActivityPillVisuals.oklabToSrgbInto(colorDLab, colorDRgb)
  }

  private companion object {
    fun copy3(src: FloatArray, dst: FloatArray) {
      dst[0] = src[0]
      dst[1] = src[1]
      dst[2] = src[2]
    }

    fun lerp3(cur: FloatArray, target: FloatArray, alpha: Float): Float {
      var m = 0f
      for (i in 0..2) {
        cur[i] += (target[i] - cur[i]) * alpha
        m = max(m, abs(target[i] - cur[i]))
      }
      return m
    }

    fun maxDiff3(a: FloatArray, b: FloatArray): Float =
      max(abs(a[0] - b[0]), max(abs(a[1] - b[1]), abs(a[2] - b[2])))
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
    state: ActivityPillVisualState,
  ): RuntimeShader? {
    val active = shader ?: return null
    return try {
      active.setFloatUniform("uResolution", width, height)
      active.setFloatUniform("uTime", timeSec)
      active.setFloatUniform("uGrainSeed", grainSeed)
      active.setFloatUniform("uCornerRadius", cornerRadiusPx)
      active.setFloatUniform("uDensity", density)
      active.setFloatUniform("uBgTop", state.bgTopRgb[0], state.bgTopRgb[1], state.bgTopRgb[2])
      active.setFloatUniform("uBgBottom", state.bgBottomRgb[0], state.bgBottomRgb[1], state.bgBottomRgb[2])
      active.setFloatUniform("uColorA", state.colorARgb[0], state.colorARgb[1], state.colorARgb[2])
      active.setFloatUniform("uColorB", state.colorBRgb[0], state.colorBRgb[1], state.colorBRgb[2])
      active.setFloatUniform("uColorC", state.colorCRgb[0], state.colorCRgb[1], state.colorCRgb[2])
      active.setFloatUniform("uColorD", state.colorDRgb[0], state.colorDRgb[1], state.colorDRgb[2])
      active.setFloatUniform("uStyleWeights", state.wAurora, state.wSmoke, state.wSplit, state.wScan)
      active.setFloatUniform(
        "uParams",
        state.glowIntensity,
        state.rightEndGlow,
        state.scanDirection,
        state.splitSeamBoost,
      )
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
      uniform float3 uBgTop;
      uniform float3 uBgBottom;
      uniform float3 uColorA;
      uniform float3 uColorB;
      uniform float3 uColorC;
      uniform float3 uColorD;
      uniform float4 uStyleWeights;
      uniform float4 uParams;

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

      // Layer 0: Dark obsidian top with undulating 4-stop luminous aurora wave along the bottom.
      float3 evalAurora(float2 uv, float t) {
        float3 base = mix(uBgTop, uBgBottom, smoothstep(0.0, 0.80, uv.y));
        float wave = 0.54
          + 0.13 * sin(uv.x * 5.0 - t * 0.95)
          + 0.08 * cos(uv.x * 8.2 + t * 0.68)
          + 0.04 * sin(uv.x * 13.0 - t * 1.25);

        float band = smoothstep(wave - 0.19, 1.02, uv.y);
        float core = smoothstep(wave + 0.02, 1.04, uv.y);

        float sx = clamp(uv.x + 0.08 * sin(t * 0.42 + uv.y * 1.6), 0.0, 1.0);
        float3 ribbon = mix(uColorA, uColorB, smoothstep(0.0, 0.34, sx));
        ribbon = mix(ribbon, uColorC, smoothstep(0.30, 0.68, sx));
        ribbon = mix(ribbon, uColorD, smoothstep(0.64, 1.0, sx));

        float3 col = mix(base, ribbon * 0.92, band * uParams.x);
        col += ribbon * core * (0.24 * uParams.x);
        return col;
      }

      // Layer 1: Organic sideways-drifting smoky fbm clouds (reference Searching look & cloud phases).
      float3 evalSmoke(float2 uv, float t) {
        float3 base = mix(uBgTop, uBgBottom, smoothstep(0.0, 0.95, uv.y));
        float2 p1 = float2(uv.x * 3.1 - t * 0.28, uv.y * 1.9 + 0.20 * sin(t * 0.35 + uv.x * 2.5));
        float2 p2 = float2(uv.x * 5.2 - t * 0.46 + 4.3, uv.y * 2.8 - t * 0.08);
        float n1 = fbm(p1);
        float n2 = fbm(p2);
        float blotch = smoothstep(0.26, 0.82, n1 * 0.65 + n2 * 0.45);
        float wispy = smoothstep(0.46, 0.90, n2);

        float sx = smoothstep(0.10, 0.90, uv.x + 0.06 * sin(t * 0.32));
        float3 midCloud = mix(uColorA, uColorB, sx);
        float3 highMist = mix(uColorC, uColorD, smoothstep(0.15, 0.85, uv.x));

        float3 col = mix(base, midCloud, blotch * uParams.x);
        col = mix(col, highMist, wispy * 0.38 * uParams.x);
        return col;
      }

      // Layer 2: Flowing dual-tone liquid split with a luminous moving crest (Planning / Git / Browser / Device).
      float3 evalSplit(float2 uv, float t) {
        float boundary = 0.50
          + 0.13 * sin(t * 0.65 + uv.y * 3.1)
          + 0.06 * cos(t * 0.45 - uv.y * 5.2);
        float ripple = (valueNoise(float2(uv.x * 3.5 + t * 0.25, uv.y * 3.2 - t * 0.35)) - 0.5) * 0.12;
        float split = smoothstep(boundary - 0.18, boundary + 0.18, uv.x + ripple);

        float3 leftCol = mix(uColorA, uColorB, smoothstep(0.05, 0.95, uv.y * 0.75 + (1.0 - uv.x) * 0.35));
        float3 rightCol = mix(uColorC, uColorD, smoothstep(0.05, 0.95, uv.y * 0.65 + uv.x * 0.40));
        float3 col = mix(leftCol, rightCol, split);

        float seamDist = (uv.x + ripple - boundary) * 8.5;
        float seam = exp(-(seamDist * seamDist));
        col += mix(uColorB, uColorD, 0.5) * seam * uParams.w;
        // Keep the top edge deep so white centered text stays high-contrast.
        col = mix(uBgTop, col, mix(0.74, 1.0, smoothstep(0.0, 0.68, uv.y)));
        return col;
      }

      // Layer 3: Sweeping optical scanner beam (Reading) / converging compression wave (Compacting).
      float3 evalScan(float2 uv, float t) {
        float3 base = mix(uBgTop, uBgBottom, smoothstep(0.0, 0.95, uv.y));
        float diag = uv.x + (uv.y - 0.5) * 0.18;

        // Sweeping left-to-right scanning beam.
        float beamPos = 0.50 + 0.38 * sin(t * 0.92);
        float beamDist = (diag - beamPos) * 4.4;
        float sweepMask = exp(-(beamDist * beamDist));
        float3 sweepTint = mix(uColorA, uColorB, smoothstep(0.0, 1.0, uv.y));
        float3 sweepCol = mix(base, sweepTint, sweepMask * 0.78 * uParams.x);
        sweepCol += uColorD * sweepMask * sweepMask * (0.28 * uParams.x);

        // Converging inward compression waves.
        float centerDist = abs(uv.x - 0.5);
        float wave = 0.5 + 0.5 * cos(centerDist * 13.0 + t * 2.4);
        float envelope = smoothstep(0.02, 0.48, centerDist) * (1.0 - smoothstep(0.32, 0.55, centerDist));
        float centerCore = exp(-(centerDist * centerDist) * 18.0);
        float3 convTint = mix(uColorA, uColorC, smoothstep(0.0, 1.0, uv.y));
        float3 convCol = mix(base, convTint, (wave * 0.55 + envelope * 0.45) * 0.75 * uParams.x);
        convCol += uColorD * centerCore * (0.26 * uParams.x);

        return mix(convCol, sweepCol, smoothstep(-0.35, 0.35, uParams.z));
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

        float3 accum = float3(0.0);
        float wSum = 0.0;
        if (uStyleWeights.x > 0.002) {
          accum += evalAurora(uv, uTime) * uStyleWeights.x;
          wSum += uStyleWeights.x;
        }
        if (uStyleWeights.y > 0.002) {
          accum += evalSmoke(uv, uTime) * uStyleWeights.y;
          wSum += uStyleWeights.y;
        }
        if (uStyleWeights.z > 0.002) {
          accum += evalSplit(uv, uTime) * uStyleWeights.z;
          wSum += uStyleWeights.z;
        }
        if (uStyleWeights.w > 0.002) {
          accum += evalScan(uv, uTime) * uStyleWeights.w;
          wSum += uStyleWeights.w;
        }
        float3 col = wSum > 0.001 ? (accum / wSum) : mix(uBgTop, uBgBottom, uv.y);

        // Soft right-end luminous glow harmonized gently with the current accent.
        float2 dEnd = (uv - float2(0.94, 0.51)) * float2(2.6, 1.38);
        float endGlow = exp(-dot(dEnd, dEnd) * 3.0);
        float3 endTint = mix(float3(0.88, 0.91, 0.98), uColorD, 0.22);
        col += endTint * endGlow * uParams.y;

        // Top glass sheen.
        float sheen = (1.0 - smoothstep(0.0, 0.46, uv.y)) * 0.11;
        col += float3(sheen);

        // Low-rate film-grain texture quantized to ~1dp texels.
        float grainCell = max(1.0, uDensity * 0.9);
        float2 grainCoord = floor(fragCoord / grainCell) + float2(uGrainSeed * 19.3, uGrainSeed * 37.7);
        float grain = (hash21(grainCoord) - 0.5) * 0.072;
        col += float3(grain);

        // Bright Liquid Glass rim highlight along the rounded-pill perimeter.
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

  private val visualState = ActivityPillVisualState()
  private var currentPhaseName: String = ActivityPillVisuals.PHASE_WORKING
  private var hasInitializedPhase = false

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
  private var fallbackDirty = true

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
    val targetIntervalMs = if (visualState.isTransitioning) TRANSITION_FRAME_INTERVAL_MS else STEADY_FRAME_INTERVAL_MS
    val elapsedMs =
      if (lastInvalidatedMs == 0L) targetIntervalMs else (nowMs - lastInvalidatedMs).coerceAtLeast(0L)
    if (elapsedMs >= targetIntervalMs) {
      val dtMs = if (lastAnimClockMs == 0L) 0L else (nowMs - lastAnimClockMs).coerceIn(0L, 100L)
      lastAnimClockMs = nowMs
      val dtSec = dtMs / 1000f

      if (visualState.step(dtSec)) {
        fallbackDirty = true
      }

      // Integrate phase time monotonically with the smoothed speed so wave phase never jumps.
      accumulatedTimeSec += dtSec * visualState.speed
      if (accumulatedTimeSec > MAX_TIME_SEC) {
        accumulatedTimeSec -= MAX_TIME_SEC
      }

      if (lastGrainUpdateMs == 0L || nowMs - lastGrainUpdateMs >= GRAIN_INTERVAL_MS) {
        lastGrainUpdateMs = nowMs
        grainSeed = (grainSeed % 997f) + 1f
      }

      lastInvalidatedMs = nowMs
      invalidate()
      if (visualState.isTransitioning) {
        postChoreographerFrame()
      } else {
        postNextFrame(STEADY_FRAME_INTERVAL_MS)
      }
    } else if (visualState.isTransitioning) {
      postChoreographerFrame()
    } else {
      postNextFrame(targetIntervalMs - elapsedMs)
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

  fun setPhase(phaseName: String) {
    val nextSpec = ActivityPillVisuals.specForPhase(phaseName)
    if (!hasInitializedPhase) {
      hasInitializedPhase = true
      currentPhaseName = phaseName
      visualState.snapTo(nextSpec)
      fallbackDirty = true
      updateClock(invalidateStillFrame = true)
      return
    }
    if (phaseName == currentPhaseName) return
    currentPhaseName = phaseName

    val animateTransition = shouldAnimate()
    visualState.setTarget(nextSpec, immediate = !animateTransition)
    if (animateTransition) {
      lastAnimClockMs = SystemClock.uptimeMillis()
      lastInvalidatedMs = 0L
      if (wakePosted) {
        mainHandler.removeCallbacks(frameWakeRunnable)
        wakePosted = false
      }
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
      visualState.snapTo(visualState.targetSpec)
      fallbackDirty = true
    }
    updateClock(invalidateStillFrame = true)
  }

  fun setReducedMotion(value: Boolean) {
    if (reducedMotion == value) return
    reducedMotion = value
    if (value) {
      visualState.snapTo(visualState.targetSpec)
      accumulatedTimeSec = STATIC_TIME_SEC
      fallbackDirty = true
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
        state = visualState,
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
    ensureFallbackShaders(w, h)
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

  private fun ensureFallbackShaders(w: Int, h: Int) {
    if (!fallbackDirty && w == fallbackWidth && h == fallbackHeight) {
      return
    }
    fallbackWidth = w
    fallbackHeight = h
    fallbackDirty = false

    val wf = w.toFloat()
    val hf = h.toFloat()
    val colors = intArrayOf(
      rgbToColorInt(visualState.bgTopRgb),
      rgbToColorInt(visualState.colorARgb),
      rgbToColorInt(visualState.colorCRgb),
    )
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

  private fun postNextFrame(remainingMs: Long = 0L) {
    if (clockPosted || wakePosted) return
    if (!visualState.isTransitioning && remainingMs > WAKE_THRESHOLD_MS) {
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
    lastAnimClockMs = 0L
  }

  private companion object {
    // 60fps while morphing colors between phases, stepping back to 30fps at steady state.
    const val TRANSITION_FRAME_INTERVAL_MS = 16L
    const val STEADY_FRAME_INTERVAL_MS = 33L
    const val WAKE_THRESHOLD_MS = 4L
    const val WAKE_LEAD_MS = 2L
    const val GRAIN_INTERVAL_MS = 140L
    const val STATIC_TIME_SEC = 1.6f
    const val MAX_TIME_SEC = 10_000f

    fun rgbToColorInt(rgb: FloatArray): Int =
      Color.rgb(
        (rgb[0].coerceIn(0f, 1f) * 255f).toInt(),
        (rgb[1].coerceIn(0f, 1f) * 255f).toInt(),
        (rgb[2].coerceIn(0f, 1f) * 255f).toInt(),
      )
  }
}
