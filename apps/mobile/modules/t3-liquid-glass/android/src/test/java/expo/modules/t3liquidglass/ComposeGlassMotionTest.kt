package expo.modules.t3liquidglass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposeGlassMotionTest {
  @Test
  fun stretchFromVelocityIsSymmetricMonotonicBoundedAndRespectsReduceMotion() {
    val rest = computeGlassStretchFromVelocity(0f)
    assertEquals(1f, rest.scaleX, 0.0001f)
    assertEquals(1f, rest.scaleY, 0.0001f)

    val slow = computeGlassStretchFromVelocity(300f, maxStretch = 0.24f, velocityReferenceDpPerSec = 900f)
    val fast = computeGlassStretchFromVelocity(1800f, maxStretch = 0.24f, velocityReferenceDpPerSec = 900f)
    val negFast = computeGlassStretchFromVelocity(-1800f, maxStretch = 0.24f, velocityReferenceDpPerSec = 900f)

    assertEquals(fast.scaleX, negFast.scaleX, 0.0001f)
    assertEquals(fast.scaleY, negFast.scaleY, 0.0001f)
    assertTrue(slow.scaleX > 1f)
    assertTrue(fast.scaleX > slow.scaleX)
    assertTrue(slow.scaleY < 1f)
    assertTrue(fast.scaleY < slow.scaleY)

    val extreme = computeGlassStretchFromVelocity(100_000f, maxStretch = 0.24f, velocityReferenceDpPerSec = 900f)
    assertTrue(extreme.scaleX <= 1.2401f)
    assertTrue(extreme.scaleY >= 0.72f)

    val reduced = computeGlassStretchFromVelocity(2400f, maxStretch = 0.24f, reduceMotion = true)
    assertEquals(1f, reduced.scaleX, 0.0001f)
    assertEquals(1f, reduced.scaleY, 0.0001f)

    val nonFinite = computeGlassStretchFromVelocity(Float.NaN)
    assertEquals(1f, nonFinite.scaleX, 0.0001f)
    assertEquals(1f, nonFinite.scaleY, 0.0001f)

    val vertical = fast.transposed()
    assertEquals(fast.scaleY, vertical.scaleX, 0.0001f)
    assertEquals(fast.scaleX, vertical.scaleY, 0.0001f)
  }

  @Test
  fun travelLensActivityZeroesAtRestRisesSmoothlyAndRespectsReduceMotion() {
    assertEquals(0f, computeTravelLensActivity(0f), 0.0001f)
    assertEquals(0f, computeTravelLensActivity(3.9f), 0.0001f)
    assertEquals(0f, computeTravelLensActivity(1200f, reduceMotion = true), 0.0001f)

    val gentle = computeTravelLensActivity(120f, activationVelocityDpPerSec = 650f, maxActivity = 0.8f)
    val brisk = computeTravelLensActivity(1200f, activationVelocityDpPerSec = 650f, maxActivity = 0.8f)
    val negBrisk = computeTravelLensActivity(-1200f, activationVelocityDpPerSec = 650f, maxActivity = 0.8f)

    assertTrue(gentle > 0f)
    assertTrue(brisk > gentle)
    assertTrue(brisk <= 0.8f)
    assertEquals(brisk, negBrisk, 0.0001f)
  }

  @Test
  fun liquidLensFramePreservesCenterAcrossLiftAndStretchWithoutCollapsing() {
    val stretch = computeGlassStretchFromVelocity(1200f, maxStretch = 0.20f, velocityReferenceDpPerSec = 1000f)
    val frame = computeLiquidLensFrame(
      centerX = 140f,
      centerY = 30f,
      baseWidth = 80f,
      baseHeight = 32f,
      lift = 1f,
      liftWidthAdd = 20f,
      liftHeightAdd = 14f,
      stretch = stretch,
    )
    assertEquals(140f, frame.centerX, 0.001f)
    assertEquals(30f, frame.centerY, 0.001f)
    assertEquals(100f * stretch.scaleX, frame.width, 0.001f)
    assertEquals(46f * stretch.scaleY, frame.height, 0.001f)

    // Negative lift clamps cleanly to base dimensions; slight positive spring overshoot expands smoothly.
    val negativeLift = computeLiquidLensFrame(
      centerX = 50f,
      centerY = 20f,
      baseWidth = 36f,
      baseHeight = 24f,
      lift = -0.2f,
      liftWidthAdd = 24f,
      liftHeightAdd = 16f,
    )
    assertEquals(36f, negativeLift.width, 0.001f)
    assertEquals(24f, negativeLift.height, 0.001f)

    val overshoot = computeLiquidLensFrame(
      centerX = 50f,
      centerY = 20f,
      baseWidth = 36f,
      baseHeight = 24f,
      lift = 1.05f,
      liftWidthAdd = 20f,
      liftHeightAdd = 10f,
    )
    assertTrue(overshoot.width > 56f)
    assertEquals(50f, overshoot.centerX, 0.001f)
  }

  @Test
  fun pillSpanInterpolationContinuouslyMorphsPositionWidthAndSoftEdgeOvershoot() {
    val spans = listOf(
      GlassPillSpan(left = 4f, width = 80f),
      GlassPillSpan(left = 84f, width = 140f),
      GlassPillSpan(left = 224f, width = 100f),
    )

    // Exact endpoints.
    assertEquals(spans[0], interpolateGlassPillSpan(0f, spans))
    assertEquals(spans[1], interpolateGlassPillSpan(1f, spans))
    assertEquals(spans[2], interpolateGlassPillSpan(2f, spans))

    // Continuous midpoint morph of both left and width.
    val mid01 = interpolateGlassPillSpan(0.5f, spans)
    assertEquals(44f, mid01.left, 0.001f)
    assertEquals(110f, mid01.width, 0.001f)

    val quarter12 = interpolateGlassPillSpan(1.25f, spans)
    assertEquals(84f + 140f * 0.25f, quarter12.left, 0.001f)
    assertEquals(130f, quarter12.width, 0.001f)

    // Soft spring overshoot past edges keeps edge width and caps displacement.
    val leftOvershoot = interpolateGlassPillSpan(-0.1f, spans)
    assertTrue(leftOvershoot.left < spans[0].left)
    assertEquals(spans[0].width, leftOvershoot.width, 0.001f)

    val clampedOvershoot = interpolateGlassPillSpan(5f, spans)
    assertEquals(spans[2].left + 0.18f * spans[2].width, clampedOvershoot.left, 0.001f)
    assertEquals(spans[2].width, clampedOvershoot.width, 0.001f)

    // RTL logical ordering (right-to-left physical coordinates) interpolates cleanly.
    val rtlSpans = listOf(
      GlassPillSpan(left = 204f, width = 100f),
      GlassPillSpan(left = 104f, width = 100f),
      GlassPillSpan(left = 4f, width = 100f),
    )
    val rtlMid = interpolateGlassPillSpan(0.5f, rtlSpans)
    assertEquals(154f, rtlMid.left, 0.001f)
    assertEquals(100f, rtlMid.width, 0.001f)

    val uniform = uniformGlassPillSpans(trackLeft = 4f, trackWidth = 300f, count = 3)
    assertEquals(3, uniform.size)
    assertEquals(4f, uniform[0].left, 0.001f)
    assertEquals(104f, uniform[1].left, 0.001f)
    assertEquals(204f, uniform[2].left, 0.001f)
    assertEquals(100f, uniform[2].width, 0.001f)
  }

  @Test
  fun springReleaseEndpointsHonorPositionAndFlickVelocity() {
    // Switch endpoints with zero velocity follow midpoint threshold.
    assertFalse(resolveGlassSwitchTarget(position = 0.45f, velocityNormalizedPerSec = 0f, currentChecked = false))
    assertTrue(resolveGlassSwitchTarget(position = 0.55f, velocityNormalizedPerSec = 0f, currentChecked = false))
    // Brisk flick overrides partial travel.
    assertTrue(resolveGlassSwitchTarget(position = 0.20f, velocityNormalizedPerSec = 3.5f, currentChecked = false))
    assertFalse(resolveGlassSwitchTarget(position = 0.80f, velocityNormalizedPerSec = -3.5f, currentChecked = true))

    // Segment / tab release rounds cleanly at rest and projects bounded lead on flicks.
    assertEquals(1, resolveGlassSegmentReleaseTarget(position = 1.2f, velocitySlotsPerSec = 0f, count = 4))
    assertEquals(2, resolveGlassSegmentReleaseTarget(position = 1.25f, velocitySlotsPerSec = 8f, count = 4))
    assertEquals(0, resolveGlassSegmentReleaseTarget(position = 0.75f, velocitySlotsPerSec = -8f, count = 4))
    assertEquals(3, resolveGlassSegmentReleaseTarget(position = 2.9f, velocitySlotsPerSec = 20f, count = 4))
    assertEquals(0, resolveGlassSegmentReleaseTarget(position = 0.1f, velocitySlotsPerSec = -20f, count = 4))
  }

  @Test
  fun navBarSlideOffsetMapsVisibleProgressToOffscreenSlideTravel() {
    val resting = computeNavBarSlideOffsetPx(
      visibleProgress = 1f,
      barHeightPx = 180f,
      safeAreaBottomPx = 60f,
      extraMarginPx = 48f,
    )
    assertEquals(0f, resting, 0.001f)

    val hidden = computeNavBarSlideOffsetPx(
      visibleProgress = 0f,
      barHeightPx = 180f,
      safeAreaBottomPx = 60f,
      extraMarginPx = 48f,
    )
    assertEquals(288f, hidden, 0.001f)

    val half = computeNavBarSlideOffsetPx(
      visibleProgress = 0.5f,
      barHeightPx = 180f,
      safeAreaBottomPx = 60f,
      extraMarginPx = 48f,
    )
    assertEquals(144f, half, 0.001f)

    val overshoot = computeNavBarSlideOffsetPx(
      visibleProgress = 1.03f,
      barHeightPx = 180f,
      safeAreaBottomPx = 60f,
      extraMarginPx = 48f,
    )
    assertTrue(overshoot < 0f)
  }

  @Test
  fun dragVelocityEstimatorTracksDirectionAndDecaysToZeroWhenFingerPauses() {
    val tracker = GlassDragVelocityEstimator()
    tracker.reset(initialValue = 0f, timeMs = 100L)
    val v1 = tracker.addSample(value = 16f, timeMs = 116L)
    val v2 = tracker.addSample(value = 32f, timeMs = 132L)
    assertTrue(v1 > 0f)
    assertTrue(v2 > v1)

    // Direction reversal flips velocity sign promptly.
    tracker.addSample(value = 16f, timeMs = 148L)
    val reversed = tracker.addSample(value = 0f, timeMs = 164L)
    assertTrue(reversed < 0f)

    // Pausing finger still decays velocity to 0 after stale timeout.
    val midDecay = tracker.currentVelocity(nowMs = 164L + 64L)
    assertTrue(kotlin.math.abs(midDecay) < kotlin.math.abs(reversed))
    assertEquals(0f, tracker.currentVelocity(nowMs = 164L + 100L), 0.0001f)

    tracker.clear()
    assertEquals(0f, tracker.currentVelocity(nowMs = 300L), 0.0001f)
  }

  @Test
  fun preBlurredWallpaperIsDisabledWheneverContentLocalBackdropVeilOrMotionIsActive() {
    assertTrue(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = false,
        hasLocalBackdrop = false,
        hasVeil = false,
        isMoving = false,
        blurRadiusPx = 12f,
      ),
    )
    assertFalse(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = true,
        hasLocalBackdrop = false,
        hasVeil = false,
        isMoving = false,
        blurRadiusPx = 12f,
      ),
    )
    assertFalse(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = false,
        hasLocalBackdrop = true,
        hasVeil = false,
        isMoving = false,
        blurRadiusPx = 12f,
      ),
    )
    assertFalse(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = false,
        hasLocalBackdrop = false,
        hasVeil = true,
        isMoving = false,
        blurRadiusPx = 12f,
      ),
    )
    assertFalse(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = false,
        hasLocalBackdrop = false,
        hasVeil = false,
        isMoving = true,
        blurRadiusPx = 12f,
      ),
    )
    assertFalse(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = false,
        hasLocalBackdrop = false,
        hasVeil = false,
        isMoving = false,
        blurRadiusPx = 0f,
      ),
    )
  }

  @Test
  fun materialStrengthScalingRemainsContinuousFromZeroToOne() {
    val full = GlassMaterial(
      frost = 8f,
      bend = 0.6f,
      dispersion = 0.4f,
      rim = 0.3f,
      shine = 0.25f,
      saturation = 1.4f,
      tint = 0.2f,
      reach = 1.5f,
    )
    val zero = scaleGlassMaterialByStrength(full, 0f)
    assertEquals(0f, zero.frost, 0.0001f)
    assertEquals(0f, zero.bend, 0.0001f)
    assertEquals(0f, zero.dispersion, 0.0001f)
    assertEquals(0f, zero.shine, 0.0001f)
    assertEquals(1f, zero.saturation, 0.0001f)

    val half = scaleGlassMaterialByStrength(full, 0.5f)
    assertEquals(4f, half.frost, 0.0001f)
    assertEquals(0.3f, half.bend, 0.0001f)
    assertEquals(0.2f, half.dispersion, 0.0001f)
    assertEquals(1.2f, half.saturation, 0.0001f)

    assertEquals(full, scaleGlassMaterialByStrength(full, 1f))
  }

  @Test
  fun composeDrawCacheNeverServesCachedFrameDuringMotionAndInvalidatesOnBackdropOrSubpixelChanges() {
    val cache = ComposeSurfaceDrawCache()
    val movingKey = ComposeBlurLayerCacheKey(
      isLocal = true,
      wallpaperVersion = 2L,
      contentVersion = 5L,
      localGeneration = 4,
      windowX = 100,
      windowY = 2000,
      width = 240,
      height = 120,
      settingsRevision = 1L,
      hasWallpaper = true,
      hasContent = true,
      isMoving = true,
    )

    // During motion, every frame must re-record even with identical key fields.
    assertTrue(cache.shouldRecordBlurLayer(movingKey))
    cache.markBlurLayerRecorded(movingKey, usedPreBlurredWallpaper = false)
    assertTrue(cache.shouldRecordBlurLayer(movingKey.copy()))

    // First static frame after motion ends must also record fresh; only subsequent static frames hit.
    val settledKey = movingKey.copy(isMoving = false)
    assertTrue(cache.shouldRecordBlurLayer(settledKey))
    cache.markBlurLayerRecorded(settledKey, usedPreBlurredWallpaper = false)
    assertFalse(cache.shouldRecordBlurLayer(settledKey.copy()))

    // Sub-pixel position, content toggle, wallpaper scroll, veil, and content version all invalidate.
    assertTrue(cache.shouldRecordBlurLayer(settledKey.copy(subPixelYBits = 0.25f.toRawBits())))
    assertTrue(cache.shouldRecordBlurLayer(settledKey.copy(hasContent = false)))
    assertTrue(cache.shouldRecordBlurLayer(settledKey.copy(wallpaperWindowY = -12)))
    assertTrue(cache.shouldRecordBlurLayer(settledKey.copy(veilColor = 0x33000000)))
    assertTrue(cache.shouldRecordBlurLayer(settledKey.copy(contentVersion = 6L)))
    assertTrue(cache.shouldRecordBlurLayer(settledKey.copy(priorSiblingSignature = 42L)))
    assertTrue(cache.shouldRecordBlurLayer(settledKey.copy(inScopeRevision = 1L)))
    assertTrue(cache.hasValidStaticLayer())
    cache.invalidateBlurLayer()
    assertFalse(cache.hasValidStaticLayer())
  }

  @Test
  fun floatingTabDensityAdaptsFromRegularToCompactAndIconOnlyForNarrowSidebars() {
    val regular = resolveFloatingTabDensity(pillWidthDp = 379f, tabCount = 5, textScale = 1f)
    assertTrue(regular.showLabels)
    assertEquals(10f, regular.labelFontSp, 0.001f)
    assertEquals(19.5f, regular.iconSizeDp, 0.001f)

    // 340dp sidebar -> ~308dp pill across 5 tabs -> compact labels keep "Settings" unclipped.
    val compact = resolveFloatingTabDensity(pillWidthDp = 308f, tabCount = 5, textScale = 1f)
    assertTrue(compact.showLabels)
    assertEquals(9.5f, compact.labelFontSp, 0.001f)
    assertEquals(18.5f, compact.iconSizeDp, 0.001f)
    assertTrue(compact.letterSpacingSp < 0f)

    // 240–280dp sidebar across 5 tabs -> icon-only avoids clipping right-most label.
    val narrow = resolveFloatingTabDensity(pillWidthDp = 220f, tabCount = 5, textScale = 1f)
    assertFalse(narrow.showLabels)
    assertEquals(4f, narrow.rowHorizontalPaddingDp, 0.001f)

    // High text scale steps down earlier.
    val scaledCompact = resolveFloatingTabDensity(pillWidthDp = 308f, tabCount = 5, textScale = 1.25f)
    assertFalse(scaledCompact.showLabels)
  }

  @Test
  fun verticalScrubberInterpolationTransposedStretchAndReleaseTargetBehaveConsistently() {
    val verticalSpans = uniformGlassPillSpans(trackLeft = 6f, trackWidth = 280f, count = 5)
    assertEquals(5, verticalSpans.size)
    assertEquals(6f, verticalSpans[0].left, 0.001f)
    assertEquals(56f, verticalSpans[0].width, 0.001f)
    assertEquals(34f, verticalSpans[0].center, 0.001f)
    assertEquals(230f, verticalSpans[4].left, 0.001f)

    // Midpoint vertical morph keeps constant row height and interpolates vertical center smoothly.
    val mid12 = interpolateGlassPillSpan(1.5f, verticalSpans)
    assertEquals(90f, mid12.left, 0.001f)
    assertEquals(56f, mid12.width, 0.001f)
    assertEquals(118f, mid12.center, 0.001f)

    // Soft vertical spring overshoot clamps cleanly past first and last row.
    val topOvershoot = interpolateGlassPillSpan(-0.2f, verticalSpans)
    assertTrue(topOvershoot.left < verticalSpans[0].left)
    assertEquals(56f, topOvershoot.width, 0.001f)
    val bottomOvershoot = interpolateGlassPillSpan(4.3f, verticalSpans)
    assertTrue(bottomOvershoot.left > verticalSpans[4].left)
    assertEquals(56f, bottomOvershoot.width, 0.001f)

    // Transposed stretch elongates along Y and gently squashes along X while preserving lens center.
    val verticalStretch = computeGlassStretchFromVelocity(
      velocityDpPerSec = 1050f,
      maxStretch = 0.16f,
      velocityReferenceDpPerSec = 1050f,
    ).transposed()
    assertTrue(verticalStretch.scaleY > 1.07f)
    assertTrue(verticalStretch.scaleX < 1f)
    val frame = computeLiquidLensFrame(
      centerX = 140f,
      centerY = mid12.center,
      baseWidth = 268f,
      baseHeight = 52f,
      lift = 1f,
      liftWidthAdd = 12f,
      liftHeightAdd = 12f,
      stretch = verticalStretch,
    )
    assertEquals(140f, frame.centerX, 0.001f)
    assertEquals(mid12.center, frame.centerY, 0.001f)
    assertTrue(frame.height > 64f)

    // Downward and upward vertical scrub flicks land cleanly on the intended section index.
    assertEquals(2, resolveGlassSegmentReleaseTarget(position = 1.25f, velocitySlotsPerSec = 9f, count = 5))
    assertEquals(1, resolveGlassSegmentReleaseTarget(position = 1.75f, velocitySlotsPerSec = -9f, count = 5))
    assertEquals(4, resolveGlassSegmentReleaseTarget(position = 3.85f, velocitySlotsPerSec = 15f, count = 5))
    assertEquals(0, resolveGlassSegmentReleaseTarget(position = 0.15f, velocitySlotsPerSec = -15f, count = 5))
  }

  @Test
  fun verticalSegmentItemParserPreservesOrderAndNormalizesBlankMetadata() {
    val parsed = parseGlassVerticalSegmentItems(
      listOf(
        mapOf("label" to "Overview", "subtitle" to "Profile & activity", "badge" to "", "icon" to "overview"),
        mapOf("label" to "Repositories", "subtitle" to "   ", "badge" to "42", "icon" to "folder"),
        mapOf("label" to "Widgets", "icon" to "widgets"),
      ),
    )
    assertEquals(3, parsed.size)
    assertEquals("Overview", parsed[0].label)
    assertEquals("Profile & activity", parsed[0].subtitle)
    assertNull(parsed[0].badge)
    assertEquals("overview", parsed[0].icon)
    assertNull(parsed[1].subtitle)
    assertEquals("42", parsed[1].badge)
    assertNull(parsed[2].subtitle)
    assertNull(parsed[2].badge)
    assertEquals("widgets", parsed[2].icon)
    assertTrue(parseGlassVerticalSegmentItems(null).isEmpty())
  }
}
