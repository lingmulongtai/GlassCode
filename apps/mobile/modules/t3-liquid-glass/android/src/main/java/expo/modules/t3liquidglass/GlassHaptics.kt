package expo.modules.t3liquidglass

import android.os.Build
import android.os.SystemClock
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback

/** Global 80ms coalescing gate so overlapping JS/Compose lens gestures never buzz. */
class GlassHapticGate(
  private val enabled: () -> Boolean,
  private val clockMillis: () -> Long = SystemClock::uptimeMillis,
) {
  private var lastPulse: Long? = null

  @Synchronized
  fun shouldEmit(): Boolean {
    if (!enabled()) return false
    val now = clockMillis()
    if (lastPulse?.let { now - it < COALESCE_WINDOW_MS } == true) return false
    lastPulse = now
    return true
  }

  fun performOnView(view: View?): Boolean {
    if (view == null || !shouldEmit()) return false
    val constant = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      HapticFeedbackConstants.SEGMENT_TICK
    } else {
      HapticFeedbackConstants.CLOCK_TICK
    }
    return view.performHapticFeedback(constant)
  }

  fun performOnCompose(feedback: HapticFeedback): Boolean {
    if (!shouldEmit()) return false
    feedback.performHapticFeedback(HapticFeedbackType.SegmentTick)
    return true
  }

  companion object {
    const val COALESCE_WINDOW_MS = 80L
  }
}

object GlobalGlassHaptics {
  val gate = GlassHapticGate(enabled = { T3GlassRuntimeState.hapticsEnabled })
}

/** One light SegmentTick when the lens lifts; holding, dragging, and release do not repeat. */
@Composable
fun GlassLiftHaptics(lifted: Boolean) {
  val feedback = rememberUpdatedState(LocalHapticFeedback.current)
  LaunchedEffect(lifted) {
    if (lifted) {
      GlobalGlassHaptics.gate.performOnCompose(feedback.value)
    }
  }
}
