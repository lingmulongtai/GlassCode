package expo.modules.t3nativecontrols

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.abs

class T3ActivityPillVisualsTest {
  @Test
  fun oklabRoundTripPreservesSrgbColorsWithinTolerance() {
    val samples = arrayOf(
      floatArrayOf(0.032f, 0.042f, 0.088f),
      floatArrayOf(0.98f, 0.46f, 0.14f),
      floatArrayOf(0.18f, 0.86f, 0.48f),
      floatArrayOf(0.12f, 0.78f, 0.96f),
      floatArrayOf(0.92f, 0.18f, 0.24f),
      floatArrayOf(0.88f, 0.91f, 0.96f),
    )
    val out = FloatArray(3)
    for (sample in samples) {
      val lab = ActivityPillVisuals.srgbToOklab(sample[0], sample[1], sample[2])
      ActivityPillVisuals.oklabToSrgbInto(lab, out)
      for (i in 0..2) {
        assertEquals(sample[i], out[i], 0.002f)
      }
    }
  }

  @Test
  fun everyRegisteredPhaseMapsToNormalizedStyleWeights() {
    assertEquals(16, ActivityPillVisuals.ALL_PHASE_NAMES.size)
    for (name in ActivityPillVisuals.ALL_PHASE_NAMES) {
      val spec = ActivityPillVisuals.specForPhase(name)
      val weightSum = spec.wAurora + spec.wSmoke + spec.wSplit + spec.wScan
      assertEquals("Phase $name weights should sum to 1", 1f, weightSum, 0.0001f)
      assertTrue("Phase $name speed should be positive", spec.speed > 0f)
    }
  }

  @Test
  fun midTransitionRetargetGlidesWithoutJumpingBack() {
    val state = ActivityPillVisualState()
    val thinking = ActivityPillVisuals.specForPhase("thinking")
    val editing = ActivityPillVisuals.specForPhase("editing")
    val testing = ActivityPillVisuals.specForPhase("testing")

    state.snapTo(thinking)
    state.setTarget(editing, immediate = false)
    assertTrue(state.isTransitioning)

    // Advance ~160ms into the thinking -> editing blend.
    repeat(10) { state.step(0.016f) }
    val midColorR = state.colorARgb[0]
    val midColorG = state.colorARgb[1]
    val midColorB = state.colorARgb[2]

    // Interrupt mid-transition with testing; the current color must stay continuous on that frame.
    state.setTarget(testing, immediate = false)
    assertTrue(state.isTransitioning)
    assertEquals(midColorR, state.colorARgb[0], 0.0001f)
    assertEquals(midColorG, state.colorARgb[1], 0.0001f)
    assertEquals(midColorB, state.colorARgb[2], 0.0001f)

    // Stepping ~1.5s settles cleanly onto the exact testing palette.
    repeat(120) { state.step(0.016f) }
    assertFalse(state.isTransitioning)
    val expectedRgb = FloatArray(3)
    ActivityPillVisuals.oklabToSrgbInto(testing.colorALab, expectedRgb)
    assertTrue(abs(state.colorARgb[0] - expectedRgb[0]) < 0.002f)
    assertTrue(abs(state.colorARgb[1] - expectedRgb[1]) < 0.002f)
    assertTrue(abs(state.colorARgb[2] - expectedRgb[2]) < 0.002f)
  }
}
