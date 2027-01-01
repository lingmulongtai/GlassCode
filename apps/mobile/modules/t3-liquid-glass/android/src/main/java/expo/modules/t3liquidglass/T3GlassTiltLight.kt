package expo.modules.t3liquidglass

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Choreographer
import android.view.Surface
import android.view.WindowManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import java.lang.ref.WeakReference
import java.util.concurrent.CopyOnWriteArraySet
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.round
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Specular rim lighting vector and opposing bevel balance in AGSL screen coordinates
 * (`+X` right, `+Y` down).
 */
data class GlassTiltLightState(
  val lightX: Float,
  val lightY: Float,
  val primaryGain: Float,
  val counterGain: Float,
) {
  companion object {
    // Signature Apple iOS 26 resting studio key light: diagonal upper-left (~-132 deg)
    // peaking organically on the upper-left squircle corner with a quieter bottom-right reflection.
    val DEFAULT = GlassTiltLightState(
      lightX = -0.669f,
      lightY = -0.743f,
      primaryGain = 1.0f,
      counterGain = 0.56f,
    )
  }
}

private const val TILT_PI_F = PI.toFloat()
private const val BASE_LIGHT_ANGLE_RAD = -132f * TILT_PI_F / 180f
private const val MAX_ROLL_SWEEP_RAD = 1.95f
private const val NEUTRAL_PITCH_RAD = 0.84f
private const val PITCH_RANGE_RAD = 0.72f
private const val TILT_DIR_QUANTUM = 0.008f
private const val TILT_GAIN_QUANTUM = 0.015f
private const val GRAVITY_TAU_SECONDS = 0.095f

internal fun quantizeTiltLightState(state: GlassTiltLightState): GlassTiltLightState {
  fun q(v: Float, step: Float): Float =
    if (v.isFinite()) round(v / step) * step else 0f
  val qx = q(state.lightX, TILT_DIR_QUANTUM).coerceIn(-1f, 1f)
  val qy = q(state.lightY, TILT_DIR_QUANTUM).coerceIn(-1f, 1f)
  val qp = q(state.primaryGain, TILT_GAIN_QUANTUM).coerceIn(0.6f, 1.25f)
  val qc = q(state.counterGain, TILT_GAIN_QUANTUM).coerceIn(0.3f, 0.95f)
  return GlassTiltLightState(lightX = qx, lightY = qy, primaryGain = qp, counterGain = qc)
}

/**
 * Pure physics mapping from Android gravity/accelerometer vector (m/s^2, pointing toward sky)
 * and display rotation (`Surface.ROTATION_*`) to a normalized 2D screen-space specular key light
 * plus primary/counter bevel gain balance.
 */
internal fun computeTiltLightState(
  gx: Float,
  gy: Float,
  gz: Float,
  displayRotation: Int = Surface.ROTATION_0,
): GlassTiltLightState {
  if (!gx.isFinite() || !gy.isFinite() || !gz.isFinite()) return GlassTiltLightState.DEFAULT
  val sx: Float
  val sy: Float
  when (displayRotation) {
    Surface.ROTATION_90 -> {
      sx = -gy
      sy = gx
    }
    Surface.ROTATION_180 -> {
      sx = -gx
      sy = -gy
    }
    Surface.ROTATION_270 -> {
      sx = gy
      sy = -gx
    }
    else -> {
      sx = gx
      sy = gy
    }
  }
  val mag = sqrt(sx * sx + sy * sy + gz * gz)
  if (!mag.isFinite() || mag < 0.5f) return GlassTiltLightState.DEFAULT

  val nx = (sx / mag).coerceIn(-1f, 1f)
  val ny = (sy / mag).coerceIn(-1f, 1f)
  val nz = (gz / mag).coerceIn(-1f, 1f)

  // Left roll (+nx in Android upward gravity) moves overhead light toward upper-right (+angle);
  // right roll (-nx) wraps light around top-left onto the left bevel (-angle).
  val angle = BASE_LIGHT_ANGLE_RAD + nx * MAX_ROLL_SWEEP_RAD
  val lx = cos(angle)
  val ly = sin(angle)

  val pitchAngle = atan2(ny, max(nz, 0.05f))
  val pitchDelta = ((pitchAngle - NEUTRAL_PITCH_RAD) / PITCH_RANGE_RAD).coerceIn(-1f, 1f)
  val primaryGain = if (pitchDelta >= 0f) {
    1.0f + 0.16f * pitchDelta
  } else {
    1.0f + 0.24f * pitchDelta
  }.coerceIn(0.65f, 1.18f)
  val counterGain = if (pitchDelta >= 0f) {
    0.56f - 0.14f * pitchDelta
  } else {
    0.56f - 0.28f * pitchDelta
  }.coerceIn(0.36f, 0.92f)

  return GlassTiltLightState(
    lightX = lx,
    lightY = ly,
    primaryGain = primaryGain,
    counterGain = counterGain,
  )
}

internal fun smoothGravityVector(
  prevX: Float,
  prevY: Float,
  prevZ: Float,
  rawX: Float,
  rawY: Float,
  rawZ: Float,
  dtSeconds: Float,
): Triple<Float, Float, Float> {
  val safeDt = if (dtSeconds.isFinite()) dtSeconds.coerceIn(0.004f, 0.080f) else 0.016f
  val alpha = (1f - exp(-safeDt / GRAVITY_TAU_SECONDS)).coerceIn(0.04f, 0.65f)
  return Triple(
    prevX + (rawX - prevX) * alpha,
    prevY + (rawY - prevY) * alpha,
    prevZ + (rawZ - prevZ) * alpha,
  )
}

/**
 * Ref-counted native gravity/tilt specular light controller shared by all Android Liquid Glass
 * surfaces (both React-hosted `T3GlassSurfaceView` and Compose `ComposeGlassSurface`).
 *
 * - Zero JS bridge traffic: sensor -> Choreographer -> AGSL `tiltLight` uniform only.
 * - Zero backdrop re-recording: only swaps `RenderEffect` while tilting.
 * - Zero idle/background cost: quantized deadband sleeps at 0 Hz when stationary; sensor
 *   unregisters immediately when no visible glass surface is attached or Reduce Motion is active.
 */
object T3GlassTiltLight {
  @Volatile
  var current: GlassTiltLightState = GlassTiltLightState.DEFAULT
    private set

  // Read inside Compose drawBehind scopes (draw-phase-only, zero recompositions).
  var composeState: GlassTiltLightState by mutableStateOf(GlassTiltLightState.DEFAULT)
    private set

  private val mainHandler = Handler(Looper.getMainLooper())
  private val listeners = CopyOnWriteArraySet<() -> Unit>()
  private var activeConsumers = 0
  private var sensorManager: SensorManager? = null
  private var sensorRegistered = false
  private var displayContextRef: WeakReference<Context>? = null

  private var hasGravitySample = false
  private var smoothGx = 0f
  private var smoothGy = 7.3f
  private var smoothGz = 6.5f
  private var lastEventTimestampNs = 0L

  @Volatile
  private var pendingState: GlassTiltLightState = GlassTiltLightState.DEFAULT
  private var frameScheduled = false

  private val isEmulatorDevice: Boolean by lazy {
    val fp = Build.FINGERPRINT.orEmpty()
    val hw = Build.HARDWARE.orEmpty()
    val model = Build.MODEL.orEmpty()
    fp.contains("generic", ignoreCase = true) ||
      fp.contains("emulator", ignoreCase = true) ||
      hw.contains("ranchu", ignoreCase = true) ||
      hw.contains("goldfish", ignoreCase = true) ||
      model.contains("Emulator", ignoreCase = true) ||
      model.contains("Android SDK built for", ignoreCase = true)
  }

  private val frameCallback = Choreographer.FrameCallback {
    frameScheduled = false
    val next = pendingState
    if (next == current) return@FrameCallback
    current = next
    composeState = next
    runCatching { Snapshot.sendApplyNotifications() }
    for (listener in listeners) {
      listener()
    }
  }

  private val sensorListener = object : SensorEventListener {
    override fun onSensorChanged(event: SensorEvent) {
      if (event.values.size < 3) return
      val rawX = event.values[0]
      val rawY = event.values[1]
      val rawZ = event.values[2]
      if (!rawX.isFinite() || !rawY.isFinite() || !rawZ.isFinite()) return

      if (!hasGravitySample) {
        hasGravitySample = true
        smoothGx = rawX
        smoothGy = rawY
        smoothGz = rawZ
        lastEventTimestampNs = event.timestamp
      } else {
        val dtSec = if (event.timestamp > lastEventTimestampNs && lastEventTimestampNs > 0L) {
          (event.timestamp - lastEventTimestampNs) * 1e-9f
        } else {
          0.02f
        }
        lastEventTimestampNs = event.timestamp
        val (nx, ny, nz) = smoothGravityVector(
          prevX = smoothGx,
          prevY = smoothGy,
          prevZ = smoothGz,
          rawX = rawX,
          rawY = rawY,
          rawZ = rawZ,
          dtSeconds = dtSec,
        )
        smoothGx = nx
        smoothGy = ny
        smoothGz = nz
      }

      val rotation = readCurrentDisplayRotation()
      val next = quantizeTiltLightState(
        computeTiltLightState(
          gx = smoothGx,
          gy = smoothGy,
          gz = smoothGz,
          displayRotation = rotation,
        ),
      )
      if (next != pendingState) {
        pendingState = next
        scheduleFrameBroadcast()
      }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
  }

  fun addListener(context: Context, listener: () -> Unit): () -> Unit {
    listeners.add(listener)
    val release = retainConsumer(context)
    var disposed = false
    return {
      if (!disposed) {
        disposed = true
        listeners.remove(listener)
        release()
      }
    }
  }

  fun acquireComposeConsumer(context: Context): () -> Unit = retainConsumer(context)

  private fun retainConsumer(context: Context): () -> Unit {
    val appContext = context.applicationContext ?: context
    var released = false
    val registerOnMain = {
      if (!released) {
        displayContextRef = WeakReference(context)
        activeConsumers += 1
        if (activeConsumers == 1) {
          startSensorLocked(appContext)
        }
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      registerOnMain()
    } else {
      mainHandler.post(registerOnMain)
    }
    return {
      if (!released) {
        released = true
        val unregisterOnMain = {
          if (activeConsumers > 0) {
            activeConsumers -= 1
            if (activeConsumers == 0) {
              stopSensorLocked()
            }
          }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
          unregisterOnMain()
        } else {
          mainHandler.post(unregisterOnMain)
        }
      }
    }
  }

  private fun startSensorLocked(appContext: Context) {
    if (sensorRegistered) return
    if (readSystemAnimatorDurationScale(appContext) <= 0f) {
      resetToDefaultOnMain()
      return
    }
    val manager = (appContext.getSystemService(Context.SENSOR_SERVICE) as? SensorManager) ?: return
    // On physical devices, hardware-fused TYPE_GRAVITY rejects linear shake/walking impulses;
    // on Android emulators (`ranchu`/`goldfish`), TYPE_ACCELEROMETER responds directly to
    // `adb emu sensor set acceleration` without waiting on synthetic gyro fusion.
    val sensor = if (isEmulatorDevice) {
      manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        ?: manager.getDefaultSensor(Sensor.TYPE_GRAVITY)
    } else {
      manager.getDefaultSensor(Sensor.TYPE_GRAVITY)
        ?: manager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    } ?: return
    sensorManager = manager
    hasGravitySample = false
    lastEventTimestampNs = 0L
    val ok = runCatching {
      manager.registerListener(sensorListener, sensor, SensorManager.SENSOR_DELAY_GAME, mainHandler)
    }.getOrDefault(false)
    sensorRegistered = ok
  }

  private fun stopSensorLocked() {
    if (sensorRegistered) {
      runCatching { sensorManager?.unregisterListener(sensorListener) }
      sensorRegistered = false
    }
    if (frameScheduled) {
      frameScheduled = false
      runCatching { Choreographer.getInstance().removeFrameCallback(frameCallback) }
    }
    hasGravitySample = false
    lastEventTimestampNs = 0L
  }

  private fun resetToDefaultOnMain() {
    pendingState = GlassTiltLightState.DEFAULT
    if (current != GlassTiltLightState.DEFAULT) {
      current = GlassTiltLightState.DEFAULT
      composeState = GlassTiltLightState.DEFAULT
      runCatching { Snapshot.sendApplyNotifications() }
    }
  }

  private fun scheduleFrameBroadcast() {
    if (frameScheduled) return
    frameScheduled = true
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  @Suppress("DEPRECATION")
  private fun readCurrentDisplayRotation(): Int {
    val ctx = displayContextRef?.get() ?: return Surface.ROTATION_0
    return runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        ctx.display?.rotation
      } else {
        null
      } ?: (ctx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager)?.defaultDisplay?.rotation
        ?: Surface.ROTATION_0
    }.getOrDefault(Surface.ROTATION_0)
  }
}
