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
    assertEquals(1.4f, resolved.saturation, 0.001f)
    assertEquals(0.2f, resolved.tint, 0.001f)

    val clamped = GlassTuning(frost = 999f, bend = -5f, reach = 0.01f).normalized()
    assertEquals(40f, clamped.frost!!, 0.001f)
    assertEquals(0f, clamped.bend!!, 0.001f)
    assertEquals(0.25f, clamped.reach!!, 0.001f)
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

  @Test
  fun apkUpdaterDetectsSelfInstallerOwnership() {
    val pkg = "com.lingmulongtai.glasscode"
    assertTrue(GlassCodeApkUpdater.isSelfInstallerPackage(pkg, pkg, null))
    assertTrue(GlassCodeApkUpdater.isSelfInstallerPackage(pkg, "com.android.packageinstaller", pkg))
    assertFalse(
      GlassCodeApkUpdater.isSelfInstallerPackage(
        pkg,
        "com.google.android.packageinstaller",
        "com.sec.android.app.myfiles",
      ),
    )
    assertFalse(GlassCodeApkUpdater.isSelfInstallerPackage(pkg, null, null))
  }

  @Test
  fun backdropScopeOverlapHandlesFullscreenAndSplitViewBounds() {
    // Fullscreen scope overlaps pinned header and bottom tab bar.
    assertTrue(T3GlassBackdropRegistry.scopesOverlap(0, 0, 1080, 2400, 0, 0, 1080, 220))
    assertTrue(T3GlassBackdropRegistry.scopesOverlap(0, 0, 1080, 2400, 32, 2180, 1016, 148))
    // Split-view sidebar (left column) overlaps floating tabs anchored in sidebar, not content column.
    assertTrue(T3GlassBackdropRegistry.scopesOverlap(72, 0, 360, 1800, 88, 1620, 328, 130))
    assertFalse(T3GlassBackdropRegistry.scopesOverlap(72, 0, 360, 1800, 440, 0, 800, 220))
    // Degenerate zero bounds never overlap.
    assertFalse(T3GlassBackdropRegistry.scopesOverlap(0, 0, 0, 2400, 0, 0, 1080, 220))
  }

  @Test
  fun backdropWindowTokenIsolationRejectsCrossWindowSampling() {
    val activityWindow = Any()
    val sheetDialogWindow = Any()
    assertTrue(T3GlassBackdropRegistry.isSameWindow(activityWindow, activityWindow))
    assertFalse(T3GlassBackdropRegistry.isSameWindow(activityWindow, sheetDialogWindow))
    assertFalse(T3GlassBackdropRegistry.isSameWindow(activityWindow, null))
    assertFalse(T3GlassBackdropRegistry.isSameWindow(null, sheetDialogWindow))
    assertFalse(T3GlassBackdropRegistry.isSameWindow(null, null))
  }

  @Test
  fun backdropSlotRetainsListenerUntilDisposed() {
    val slot = T3GlassBackdropRegistry.Slot(GlassBackdropChannel.CONTENT)
    var notifications = 0
    val dispose = slot.addListener { notifications += 1 }
    assertTrue(slot.hasListeners())
    slot.notifyPublished()
    assertEquals(1, notifications)
    dispose()
    assertFalse(slot.hasListeners())
    slot.notifyPublished()
    assertEquals(1, notifications)
  }

  @Test
  fun unitGlassScaleUsesTightToleranceAroundOne() {
    assertTrue(isUnitGlassScale(1f, 1f))
    assertTrue(isUnitGlassScale(1.0002f, 0.9998f))
    assertFalse(isUnitGlassScale(0.76f, 0.76f))
    assertFalse(isUnitGlassScale(1.02f, 1.02f))
    assertFalse(isUnitGlassScale(1f, 0.98f))
  }
}
