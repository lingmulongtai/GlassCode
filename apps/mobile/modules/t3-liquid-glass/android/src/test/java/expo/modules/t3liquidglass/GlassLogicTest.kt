package expo.modules.t3liquidglass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GlassLogicTest {
  @Test
  fun tabPositionClampsAndRespectsRtl() {
    assertEquals(0f, glassTabPosition(0f, 300f, 3, rtl = false), 0.001f)
    assertEquals(1f, glassTabPosition(150f, 300f, 3, rtl = false), 0.001f)
    assertEquals(2f, glassTabPosition(300f, 300f, 3, rtl = false), 0.001f)
    assertEquals(2f, glassTabPosition(0f, 300f, 3, rtl = true), 0.001f)
    assertEquals(0f, glassTabPosition(300f, 300f, 3, rtl = true), 0.001f)
  }

  @Test
  fun dragPositionPreservesAnchorAndReversesInRtl() {
    assertEquals(1.5f, glassTabDragPosition(1f, 50f, 100f, 4, rtl = false), 0.001f)
    assertEquals(0.5f, glassTabDragPosition(1f, 50f, 100f, 4, rtl = true), 0.001f)
    assertEquals(3f, glassTabDragPosition(2f, 500f, 100f, 4, rtl = false), 0.001f)
  }

  @Test
  fun logicalTabPositionFollowsExternalPagerAndUpdatesHighlightAtMidpoint() {
    val duringSwipe = resolveGlassTabLogicalPosition(
      dragPosition = null,
      releasedTab = null,
      externalPager = 0.72f,
      animatedPosition = 0f,
      tabCount = 4,
    )
    assertEquals(0.72f, duringSwipe, 0.001f)
    assertEquals(1, resolveGlassTabHighlightIndex(duringSwipe, 4))

    val beforeMidpoint = resolveGlassTabLogicalPosition(
      dragPosition = null,
      releasedTab = null,
      externalPager = 0.42f,
      animatedPosition = 0f,
      tabCount = 4,
    )
    assertEquals(0, resolveGlassTabHighlightIndex(beforeMidpoint, 4))

    // Active finger drag owns the logical position 1:1 regardless of animatedPosition lag.
    val activeDrag = resolveGlassTabLogicalPosition(
      dragPosition = 2.34f,
      releasedTab = null,
      externalPager = 0.5f,
      animatedPosition = 0f,
      tabCount = 4,
    )
    assertEquals(2.34f, activeDrag, 0.001f)
    assertEquals(2, resolveGlassTabHighlightIndex(activeDrag, 4))

    // Bar-controlled release holds the bar animation until the pager catches up.
    val barRelease = resolveGlassTabLogicalPosition(
      dragPosition = null,
      releasedTab = 3,
      externalPager = 0.2f,
      animatedPosition = 2.8f,
      tabCount = 4,
    )
    assertEquals(2.8f, barRelease, 0.001f)
    assertEquals(3, resolveGlassTabHighlightIndex(barRelease, 4))
  }

  @Test
  fun tabLandingReleaseWaitsForSelectedIndexCommitAndSpringSettle() {
    // Still holds releasedTab=0 (Chats) while React selectedIndex lags on 3 (Settings), even if settled=0f and externalPager=null.
    assertFalse(
      canReleaseGlassTabLanding(
        releasedTab = 0,
        selectedIndex = 3,
        settledPosition = 0f,
        externalPager = null,
      ),
    )
    assertFalse(
      canReleaseGlassTabLanding(
        releasedTab = 1,
        selectedIndex = 3,
        settledPosition = 1f,
        externalPager = null,
      ),
    )
    // Holds while Animatable is still converging or stale pager disagrees.
    assertFalse(
      canReleaseGlassTabLanding(
        releasedTab = 0,
        selectedIndex = 0,
        settledPosition = 0.12f,
        externalPager = null,
      ),
    )
    assertFalse(
      canReleaseGlassTabLanding(
        releasedTab = 1,
        selectedIndex = 1,
        settledPosition = 1f,
        externalPager = 1.25f,
      ),
    )
    // Releases once React commits selectedIndex and settled/external positions agree.
    assertTrue(
      canReleaseGlassTabLanding(
        releasedTab = 0,
        selectedIndex = 0,
        settledPosition = 0.004f,
        externalPager = null,
      ),
    )
    assertTrue(
      canReleaseGlassTabLanding(
        releasedTab = 1,
        selectedIndex = 1,
        settledPosition = 1.005f,
        externalPager = 1.01f,
      ),
    )
    assertFalse(
      canReleaseGlassTabLanding(
        releasedTab = null,
        selectedIndex = 0,
        settledPosition = 0f,
        externalPager = null,
      ),
    )
  }

  @Test
  fun activeTabGrabAndClampedDragPreserveOffsetAndBounds() {
    assertTrue(shouldGrabActiveGlassTab(1.45f, 1.0f))
    assertFalse(shouldGrabActiveGlassTab(2.1f, 1.0f))
    assertEquals(1.85f, glassTabClampedDragPosition(2.0f, -0.15f, 4), 0.001f)
    assertEquals(0f, glassTabClampedDragPosition(0.1f, -0.35f, 4), 0.001f)
    assertEquals(3f, glassTabClampedDragPosition(2.9f, 0.45f, 4), 0.001f)
  }

  @Test
  fun switchAndSliderGeometryClampAndSnap() {
    assertEquals(1f, glassSwitchPosition(0f, 40f, 20f, rtl = false), 0.001f)
    assertEquals(0.5f, glassSwitchPosition(1f, 10f, 20f, rtl = true), 0.001f)
    assertEquals(0.5f, glassSliderValue(0.46f, 0f..1f, steps = 3), 0.001f)
    assertEquals(1f, glassSliderValue(1.8f, 0f..1f, steps = 0), 0.001f)
  }

  @Test
  fun glassTuningResolvesCodexBarDefaultsAndClampsRanges() {
    val style = GlassStyle()
    val base = GlassMaterial(16f, 0.18f, 0.4f, 0.18f, 0.14f, 1.12f, 0.74f, 1f)
    val resolved = style.containers.resolve(base)
    assertEquals(8f, resolved.frost, 0.001f)
    assertEquals(0.18f * 0.7f, resolved.bend, 0.001f)
    assertEquals(0.3f, resolved.dispersion, 0.001f)
    assertEquals(1.15f, resolved.saturation, 0.001f)
    assertEquals(0.74f, resolved.tint, 0.001f)

    val clamped = GlassTuning(frost = 999f, bend = -5f, reach = 0.01f).normalized()
    assertEquals(40f, clamped.frost!!, 0.001f)
    assertEquals(0f, clamped.bend!!, 0.001f)
    assertEquals(0.25f, clamped.reach!!, 0.001f)
  }

  @Test
  fun g4CornerShouldersPreserveAsymmetryAndClampCapsules() {
    val symmetric = G4CornerPath.resolveShoulders(200f, 100f, 20f, 20f, 20f, 20f)
    assertEquals(25.6f, symmetric.tl, 0.001f)
    assertEquals(25.6f, symmetric.tr, 0.001f)
    assertEquals(25.6f, symmetric.br, 0.001f)
    assertEquals(25.6f, symmetric.bl, 0.001f)

    val capsule = G4CornerPath.resolveShoulders(44f, 44f, 22f, 22f, 22f, 22f)
    assertEquals(22f, capsule.tl, 0.001f)
    assertEquals(22f, capsule.tr, 0.001f)
    assertEquals(22f, capsule.br, 0.001f)
    assertEquals(22f, capsule.bl, 0.001f)

    val header = G4CornerPath.resolveShoulders(400f, 96f, 0f, 0f, 28f, 28f)
    assertEquals(0f, header.tl, 0.001f)
    assertEquals(0f, header.tr, 0.001f)
    assertEquals(35.84f, header.br, 0.001f)
    assertEquals(35.84f, header.bl, 0.001f)

    val empty = G4CornerPath.resolveShoulders(0f, 50f, 20f, 20f, 20f, 20f)
    assertEquals(0f, empty.tl, 0.001f)
  }

  @Test
  fun hapticGateCoalescesWithin80MsAndRespectsEnabled() {
    var now = 1000L
    var enabled = true
    val gate = GlassHapticGate(enabled = { enabled }, clockMillis = { now })

    assertTrue(gate.shouldEmit())
    now += 40L
    assertFalse(gate.shouldEmit())
    now += 40L
    assertTrue(gate.shouldEmit())

    enabled = false
    now += 200L
    assertFalse(gate.shouldEmit())
  }

  @Test
  fun apkUpdaterValidatesUrlsSanitizesNamesAndNormalizesSha256() {
    assertTrue(
      GlassCodeApkUpdater.isTrustedDownloadUrl(
        "https://github.com/lingmulongtai/GlassCode/releases/download/v2.4.5/GlassCode-v2.4.5.apk",
      ),
    )
    assertFalse(
      GlassCodeApkUpdater.isTrustedDownloadUrl(
        "http://github.com/lingmulongtai/GlassCode/releases/download/v2.4.5/GlassCode-v2.4.5.apk",
      ),
    )
    assertFalse(
      GlassCodeApkUpdater.isTrustedDownloadUrl(
        "https://github.com/other/GlassCode/releases/download/v2.4.5/GlassCode-v2.4.5.apk",
      ),
    )
    assertFalse(
      GlassCodeApkUpdater.isTrustedDownloadUrl(
        "https://github.com/lingmulongtai/GlassCode/releases/download/v2.4.5/../secret.apk",
      ),
    )
    assertFalse(
      GlassCodeApkUpdater.isTrustedDownloadUrl(
        "https://github.com/lingmulongtai/GlassCode/releases/download/v2.4.5/GlassCode-v2.4.5.apk?token=1",
      ),
    )

    assertTrue(
      GlassCodeApkUpdater.isAllowedRedirectUrl("https://objects.githubusercontent.com/github-production/release.apk"),
    )
    assertFalse(
      GlassCodeApkUpdater.isAllowedRedirectUrl("http://objects.githubusercontent.com/release.apk"),
    )
    assertFalse(
      GlassCodeApkUpdater.isAllowedRedirectUrl("https://user@objects.githubusercontent.com/release.apk"),
    )

    assertEquals("GlassCode-v2.4.5.apk", GlassCodeApkUpdater.sanitizeApkFileName("GlassCode-v2.4.5.apk"))
    assertEquals("evil_name.apk", GlassCodeApkUpdater.sanitizeApkFileName("../../evil name.apk"))
    assertEquals("GlassCode-update.apk", GlassCodeApkUpdater.sanitizeApkFileName("..."))

    val hex = "a".repeat(64)
    assertEquals(hex, GlassCodeApkUpdater.normalizeSha256("sha256:" + "A".repeat(64)))
    assertEquals(hex, GlassCodeApkUpdater.normalizeSha256("  $hex  "))
    assertEquals(null, GlassCodeApkUpdater.normalizeSha256("sha256:short"))
    assertEquals(null, GlassCodeApkUpdater.normalizeSha256("g".repeat(64)))
  }
}
