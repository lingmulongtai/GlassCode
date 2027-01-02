package expo.modules.t3liquidglass

import kotlin.math.abs
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GlassLogicTest {
  @Test
  fun tabPositionIsUnclampedAndRespectsRtl() {
    assertEquals(-0.5f, glassTabPosition(0f, 300f, 3, rtl = false), 0.001f)
    assertEquals(1f, glassTabPosition(150f, 300f, 3, rtl = false), 0.001f)
    assertEquals(2.5f, glassTabPosition(300f, 300f, 3, rtl = false), 0.001f)
    assertEquals(2.5f, glassTabPosition(0f, 300f, 3, rtl = true), 0.001f)
    assertEquals(1f, glassTabPosition(150f, 300f, 3, rtl = true), 0.001f)
    assertEquals(-0.5f, glassTabPosition(300f, 300f, 3, rtl = true), 0.001f)
  }

  @Test
  fun grabOffsetFadeReachesEndTabsSmoothlyWithoutDeadZone() {
    fun fingerSteps(from: Float, to: Float, step: Float = 0.05f): List<Float> {
      val count = (abs(to - from) / step).roundToInt()
      return List(count) { i -> from + (to - from) * (i + 1) / count }
    }

    fun simulateDrag(
      startFinger: Float,
      startPill: Float,
      moves: List<Float>,
      count: Int,
    ): List<Float> {
      var prevFinger = startFinger
      var offset = startPill - startFinger
      var prevPill = glassTabClampedDragPosition(prevFinger, offset, count)
      val trace = mutableListOf(prevPill)
      for (nextFinger in moves) {
        offset = fadeGlassTabGrabOffset(offset, prevFinger, nextFinger, count)
        val nextPill = glassTabClampedDragPosition(nextFinger, offset, count)
        val fingerStep = nextFinger - prevFinger
        val pillStep = nextPill - prevPill
        assertTrue(abs(pillStep) <= abs(fingerStep) * 3f + 0.001f)
        assertTrue(pillStep * fingerStep >= 0f)
        trace.add(nextPill)
        prevFinger = nextFinger
        prevPill = nextPill
      }
      return trace
    }

    assertEquals(2f, simulateDrag(0.4f, 0f, fingerSteps(0.4f, 2.0f), 3).last(), 0.001f)
    assertEquals(0f, simulateDrag(2.6f, 3f, fingerSteps(2.6f, 0.0f), 4).last(), 0.001f)

    val toZero = fingerSteps(3.4f, 0.0f)
    val backToThree = fingerSteps(0.0f, 3.0f)
    val roundTrip = simulateDrag(3.4f, 3f, toZero + backToThree, 4)
    assertEquals(0f, roundTrip[toZero.size], 0.001f)
    assertEquals(3f, roundTrip.last(), 0.001f)

    assertEquals(2f, simulateDrag(2.2f, 1.7f, fingerSteps(2.2f, 2.4f), 3).last(), 0.001f)

    val toEnd = fingerSteps(0.6f, 2.0f)
    val turnaround = simulateDrag(0.6f, 1f, toEnd + listOf(1.95f), 3)
    assertEquals(2f, turnaround[toEnd.size], 0.001f)
    assertEquals(1.95f, turnaround.last(), 0.001f)
    assertTrue(turnaround.last() < 2f)

    assertEquals(0f, fadeGlassTabGrabOffset(-0.4f, 0f, 1f, 1), 0.001f)
    assertEquals(0f, fadeGlassTabGrabOffset(Float.NaN, 0f, 1f, 3), 0.001f)
    assertEquals(0f, fadeGlassTabGrabOffset(-0.4f, Float.POSITIVE_INFINITY, 1f, 3), 0.001f)
    assertEquals(0f, fadeGlassTabGrabOffset(-0.4f, 0f, Float.NEGATIVE_INFINITY, 3), 0.001f)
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
  fun segmentPendingReleaseHoldsUntilReactCommitsOrSupersedesIt() {
    val pending = GlassSegmentPendingRelease(targetIndex = 1, baseSelectedIndex = 0)
    fun reconcile(selectedIndex: Int, segmentCount: Int = 3) =
      reconcileGlassSegmentPendingRelease(pending, selectedIndex, segmentCount)

    assertEquals(pending, reconcile(selectedIndex = 0))
    assertEquals(null, reconcile(selectedIndex = 1))
    assertEquals(null, reconcile(selectedIndex = 2))
    assertEquals(null, reconcile(selectedIndex = 0, segmentCount = 1))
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
  fun glassTuningDefaultsStayUnmodifiedAndClampRanges() {
    val style = GlassStyle()
    val base = GlassMaterial(16f, 0.18f, 0.4f, 0.18f, 0.14f, 1.12f, 0.74f, 1f)
    val resolved = style.containers.resolve(base)
    assertEquals(base, resolved)

    val clamped = GlassTuning(frost = 999f, bend = -5f, reach = 0.01f).normalized()
    assertEquals(40f, clamped.frost!!, 0.001f)
    assertEquals(0f, clamped.bend!!, 0.001f)
    assertEquals(0.25f, clamped.reach!!, 0.001f)
  }

  @Test
  fun appAnimationSpeedCompensatesAndroidDeveloperDurationScale() {
    // OS scale 0.5x doubles Compose clock speed; compensating halves effective speed so real wall-clock duration stays 1.0x.
    assertEquals(0.5f, AppAnimationSpeed.compensateSystemScale(1.0f, 0.5f), 0.0001f)
    assertEquals(600L, AppAnimationSpeed.compensatedDurationMillis(300L, 1.0f, 0.5f))
    // 600ms * 0.5x OS scale = 300ms wall clock.
    assertEquals(250f, AppAnimationSpeed.compensatedStiffness(1000f, 1.0f, 0.5f), 0.01f)
    assertEquals(2.5f, AppAnimationSpeed.compensatedVelocity(5f, 0.5f), 0.0001f)

    // Slow app setting (0.25x) with fast OS (0.5x) must not clamp prematurely at MIN=0.25f.
    assertEquals(0.125f, AppAnimationSpeed.compensateSystemScale(0.25f, 0.5f), 0.0001f)
    assertEquals(2400L, AppAnimationSpeed.compensatedDurationMillis(300L, 0.25f, 0.5f))

    // Normal OS scale (1.0x) matches app speed directly; disabled/NaN OS scale falls back safely.
    assertEquals(1.5f, AppAnimationSpeed.compensateSystemScale(1.5f, 1.0f), 0.0001f)
    assertEquals(1.0f, AppAnimationSpeed.compensateSystemScale(1.0f, 0f), 0.0001f)
    assertEquals(1.0f, AppAnimationSpeed.compensateSystemScale(Float.NaN, Float.NaN), 0.0001f)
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
    assertTrue(
      GlassCodeApkUpdater.isTrustedDownloadUrl(
        "https://github.com/lingmulongtai/trine/releases/download/v3.1.0/trine-v3.1.0.apk",
      ),
    )
    assertFalse(
      GlassCodeApkUpdater.isTrustedDownloadUrl(
        "https://github.com/other/trine/releases/download/v3.1.0/trine-v3.1.0.apk",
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
    assertEquals("trine-update.apk", GlassCodeApkUpdater.sanitizeApkFileName("..."))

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
  fun apkDownloadNotificationThrottleEnforcesOneSecondIntervalAndFormatting() {
    var now = 1_000L
    val throttle = DownloadNotificationThrottle(minIntervalMs = 1_000L, clockMillis = { now })

    assertTrue(throttle.shouldPost(0))
    now += 400L
    assertFalse(throttle.shouldPost(15))
    now += 600L
    assertTrue(throttle.shouldPost(25))
    now += 2_000L
    assertFalse(throttle.shouldPost(25))
    assertTrue(throttle.shouldPost(80))

    throttle.reset()
    assertTrue(throttle.shouldPost(0))

    assertEquals(
      "Downloading trine v2.5.0\u2026 42%",
      formatDownloadProgressTitle(null, "2.5.0", 42),
    )
    assertEquals(
      "Downloading trine v2.5.0\u2026 100%",
      formatDownloadProgressTitle("Downloading trine v2.5.0\u2026 {percent}%", "2.5.0", 130),
    )
    assertEquals(
      "Update v2.5.0 ready",
      formatReadyNotificationTitle(null, "v2.5.0"),
    )
    assertEquals(
      "Custom ready",
      formatReadyNotificationTitle("Custom ready", "2.5.0"),
    )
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

  @Test
  fun dirtyRegionGatingRespectsExpandedConsumerBoundsVisibilityAndWindowToken() {
    val slot = T3GlassBackdropRegistry.Slot(GlassBackdropChannel.CONTENT)
    val mainWindow = Any()
    val dialogWindow = Any()
    var headerNotifications = 0
    var navNotifications = 0

    val header = slot.registerConsumer(visible = true) { headerNotifications += 1 }
    val navBar = slot.registerConsumer(visible = true) { navNotifications += 1 }
    // Before bounds are reported, visible consumers conservatively match any valid dirty rect.
    assertTrue(slot.intersectsVisibleConsumer(100, 900, 500, 1000, mainWindow))

    header.updateBounds(
      windowX = 0,
      windowY = 0,
      width = 1080,
      height = 220,
      bleedPx = 40,
      visible = true,
      windowToken = mainWindow,
    )
    navBar.updateBounds(
      windowX = 32,
      windowY = 2180,
      width = 1016,
      height = 148,
      bleedPx = 40,
      visible = true,
      windowToken = mainWindow,
    )

    // Mid-screen typing/cursor invalidation does not intersect either consumer.
    assertFalse(slot.intersectsVisibleConsumer(80, 900, 1000, 1020, mainWindow))
    // Bleed margin just below header (220..260) still intersects.
    assertTrue(slot.intersectsVisibleConsumer(100, 240, 400, 300, mainWindow))
    // Bleed margin just above bottom nav bar (2140..2180) still intersects.
    assertTrue(slot.intersectsVisibleConsumer(100, 2100, 400, 2150, mainWindow))
    // Different window token is isolated.
    assertFalse(slot.intersectsVisibleConsumer(0, 0, 1080, 220, dialogWindow))

    // Pausing visibility disables both intersection and publish callbacks.
    header.setVisible(false)
    assertTrue(slot.hasVisibleListeners())
    assertFalse(slot.intersectsVisibleConsumer(0, 0, 1080, 220, mainWindow))
    slot.notifyPublished()
    assertEquals(0, headerNotifications)
    assertEquals(1, navNotifications)

    navBar.setVisible(false)
    assertFalse(slot.hasVisibleListeners())
    assertFalse(slot.intersectsVisibleConsumer(32, 2180, 1048, 2328, mainWindow))

    header.setVisible(true)
    assertTrue(slot.hasVisibleListeners())
    assertTrue(slot.intersectsVisibleConsumer(0, 0, 1080, 220, mainWindow))

    header.dispose()
    navBar.dispose()
    assertFalse(slot.hasListeners())
  }

  @Test
  fun preBlurredWallpaperCacheInvalidatesOnBlurRadiusVersionSizeAndLru() {
    val evicted = mutableListOf<String>()
    val cache = BlurredWallpaperCache<String>(maxEntries = 2, onEvict = { evicted.add(it) })
    var createdCount = 0

    fun fetch(version: Long, blurPx: Float, w: Int = 1080, h: Int = 2400): String? =
      cache.getOrCreate(BlurredWallpaperKey.from(version, blurPx, w, h)) {
        createdCount += 1
        "node-$createdCount-v$version-b$blurPx-${w}x$h"
      }

    // 20 cards sharing the same wallpaper version and blur radius reuse 1 entry.
    val first = fetch(version = 1L, blurPx = 24f)
    repeat(19) {
      assertEquals(first, fetch(version = 1L, blurPx = 24f))
    }
    // Sub-half-pixel float drift shares the same cached blur FBO instead of evicting.
    assertEquals(first, fetch(version = 1L, blurPx = 24.18f))
    assertEquals(1, createdCount)
    assertEquals(1, cache.size)

    // Changing blurRadiusPx (Dev tuning FROST slider) misses and creates a distinct entry.
    val second = fetch(version = 1L, blurPx = 32f)
    assertEquals(2, createdCount)
    assertEquals(2, cache.size)
    assertTrue(evicted.isEmpty())

    // Third distinct blur radius evicts LRU entry (first).
    val third = fetch(version = 1L, blurPx = 40f)
    assertEquals(3, createdCount)
    assertEquals(2, cache.size)
    assertEquals(listOf(first), evicted)

    // Changing wallpaperVersion clears all previous entries for the old wallpaper.
    val nextVersion = fetch(version = 2L, blurPx = 40f)
    assertEquals(4, createdCount)
    assertEquals(1, cache.size)
    assertEquals(listOf(first, second, third), evicted)

    // Changing viewport dimensions misses cleanly.
    fetch(version = 2L, blurPx = 40f, w = 2400, h = 1080)
    assertEquals(5, createdCount)
    assertEquals(2, cache.size)
    assertTrue(nextVersion != null)

    // Separating onEvict from onClear ensures LRU capacity eviction never discards live RenderNodes,
    // while version changes and explicit clear() still dispose old GPU layers.
    val lruEvicted = mutableListOf<String>()
    val cleared = mutableListOf<String>()
    val separated = BlurredWallpaperCache<String>(
      maxEntries = 2,
      onEvict = { lruEvicted.add(it) },
      onClear = { cleared.add(it) },
    )
    separated.getOrCreate(BlurredWallpaperKey.from(1L, 4f, 2960, 1848)) { "a" }
    separated.getOrCreate(BlurredWallpaperKey.from(1L, 6f, 2960, 1848)) { "b" }
    separated.getOrCreate(BlurredWallpaperKey.from(1L, 8f, 2960, 1848)) { "c" }
    assertEquals(listOf("a"), lruEvicted)
    assertTrue(cleared.isEmpty())
    separated.clear()
    assertEquals(listOf("b", "c"), cleared)

    // 3K tablet regular blur uses half-res FBO (4x less VRAM/fill); crisp clear blur stays 1.0x.
    assertEquals(0.5f, computePreBlurredWallpaperScale(2960, 1848, 5.4f), 0.0001f)
    assertEquals(1.0f, computePreBlurredWallpaperScale(2960, 1848, 2.25f), 0.0001f)
    assertEquals(1.0f, computePreBlurredWallpaperScale(1080, 1200, 6.0f), 0.0001f)
  }

  @Test
  fun composeBlurLayerCacheReusesMatchingBackdropAndInvalidatesOnChange() {
    val cache = ComposeSurfaceDrawCache()
    val base = ComposeBlurLayerCacheKey(
      isLocal = false,
      wallpaperVersion = 3L,
      contentVersion = 10L,
      localGeneration = -1,
      windowX = 32,
      windowY = 2180,
      width = 1016,
      height = 148,
      settingsRevision = 1L,
      blurRadiusCentiPx = 900,
    )

    assertTrue(cache.shouldRecordBlurLayer(base))
    cache.markBlurLayerRecorded(base, usedPreBlurredWallpaper = true)
    // Identical key during Compose tab pill slide / icon tint animation hits cache.
    assertFalse(cache.shouldRecordBlurLayer(base.copy()))
    assertTrue(cache.lastUsedPreBlurredWallpaper)

    // Any backdrop version, geometry, settings revision, blur radius, or mode change misses.
    assertTrue(cache.shouldRecordBlurLayer(base.copy(wallpaperVersion = 4L)))
    assertTrue(cache.shouldRecordBlurLayer(base.copy(contentVersion = 11L)))
    assertTrue(cache.shouldRecordBlurLayer(base.copy(windowY = 2181)))
    assertTrue(cache.shouldRecordBlurLayer(base.copy(width = 1020)))
    assertTrue(cache.shouldRecordBlurLayer(base.copy(settingsRevision = 2L)))
    assertTrue(cache.shouldRecordBlurLayer(base.copy(blurRadiusCentiPx = 1200)))
    assertTrue(cache.shouldRecordBlurLayer(base.copy(isLocal = true, localGeneration = 1)))

    cache.invalidateBlurLayer()
    assertTrue(cache.shouldRecordBlurLayer(base))
    assertFalse(cache.lastUsedPreBlurredWallpaper)
  }

  @Test
  fun quantizedViewportSliceHysteresisAvoidsPerPixelRebuildsForTallCards() {
    // Short card stays unsliced.
    val shortSlice = computeQuantizedViewportSlice(
      viewWindowY = 200,
      viewHeight = 1200,
      screenHeight = 2400,
      bleedPx = 150,
    )
    assertFalse(shortSlice.isSliced)
    assertEquals(0, shortSlice.sliceTop)
    assertEquals(1200, shortSlice.sliceHeight)

    // Tall card slices to 128px-quantized bounds with hysteresis cushion.
    val initial = computeQuantizedViewportSlice(
      viewWindowY = -500,
      viewHeight = 5000,
      screenHeight = 2400,
      bleedPx = 150,
      quantumPx = 128,
    )
    assertTrue(initial.isSliced)
    assertEquals(0, initial.sliceTop % 128)
    assertTrue(initial.sliceTop <= 350)
    assertTrue(initial.sliceTop + initial.sliceHeight >= 3050)

    // Small scroll deltas (up and down within the 128px cushion) reuse the exact same slice.
    val scrolledDown = computeQuantizedViewportSlice(
      viewWindowY = -560,
      viewHeight = 5000,
      screenHeight = 2400,
      bleedPx = 150,
      previousSliceTop = initial.sliceTop,
      previousSliceHeight = initial.sliceHeight,
      quantumPx = 128,
    )
    assertEquals(initial, scrolledDown)

    val scrolledUp = computeQuantizedViewportSlice(
      viewWindowY = -440,
      viewHeight = 5000,
      screenHeight = 2400,
      bleedPx = 150,
      previousSliceTop = initial.sliceTop,
      previousSliceHeight = initial.sliceHeight,
      quantumPx = 128,
    )
    assertEquals(initial, scrolledUp)

    // Scrolling past the hysteresis cushion advances to a new slice covering the visible range.
    val scrolledFar = computeQuantizedViewportSlice(
      viewWindowY = -900,
      viewHeight = 5000,
      screenHeight = 2400,
      bleedPx = 150,
      previousSliceTop = initial.sliceTop,
      previousSliceHeight = initial.sliceHeight,
      quantumPx = 128,
    )
    assertTrue(scrolledFar.sliceTop > initial.sliceTop)
    assertTrue(scrolledFar.sliceTop <= 750)
    assertTrue(scrolledFar.sliceTop + scrolledFar.sliceHeight >= 3450)
  }

  @Test
  fun transitionStateDistinguishesNoOpMoveAndReRecordChanges() {
    val resting = ScopeTransitionState(windowX = 0, windowY = 0, width = 1080, height = 2400)
    assertFalse(resting.hasGeometryOrTransformChanged(resting.copy()))

    val slidHorizontally = resting.copy(windowX = -320)
    assertTrue(resting.hasGeometryOrTransformChanged(slidHorizontally))
    assertFalse(resting.requiresReRecord(slidHorizontally))

    val resized = resting.copy(height = 2000)
    assertTrue(resting.hasGeometryOrTransformChanged(resized))
    assertTrue(resting.requiresReRecord(resized))

    val scaled = resting.copy(scaleX = 0.96f)
    assertTrue(resting.hasGeometryOrTransformChanged(scaled))
    assertTrue(resting.requiresReRecord(scaled))
  }

  private class FakeNode(
    val isWebView: Boolean = false,
    var visible: Boolean = true,
    var attached: Boolean = true,
    val isGroup: Boolean = true,
  ) {
    var parent: FakeNode? = null
    val children = mutableListOf<FakeNode>()

    fun add(child: FakeNode): FakeNode {
      child.parent = this
      children.add(child)
      return child
    }

    fun remove(child: FakeNode) {
      children.remove(child)
      child.parent = null
      child.attached = false
    }
  }

  @Test
  fun incrementalWebViewTrackerAvoidsFullTreeDfsAndMaintainsSafety() {
    val root = FakeNode()
    val list = root.add(FakeNode())
    val existingMessages = List(50) {
      val row = list.add(FakeNode())
      row.add(FakeNode(isGroup = false))
      row
    }
    val textCursor = existingMessages[10].children[0]

    var discoveredCount = 0
    val tracker = GlassWebViewTracker<FakeNode>(
      isWebView = { it.isWebView },
      isVisibleAndAttached = { it.attached && it.visible },
      isStillInScope = { node ->
        var cur = node.parent
        var inside = false
        while (cur != null) {
          if (cur === root) {
            inside = true
            break
          }
          cur = cur.parent
        }
        inside
      },
      parentOf = { it.parent },
      childCountOf = { if (it.isGroup) it.children.size else -1 },
      childAt = { node, idx -> node.children.getOrNull(idx) },
      onWebViewDiscovered = { discoveredCount += 1 },
    )

    tracker.resetAndScan(root)
    assertFalse(tracker.hasTrackedWebViews())
    assertFalse(tracker.hasVisibleWebView())
    val scansAfterInit = tracker.subtreeScanCount

    // Typing / cursor invalidations on unchanged hierarchy trigger zero subtree scans.
    repeat(20) {
      tracker.onDescendantInvalidated(root, textCursor)
    }
    assertEquals(scansAfterInit, tracker.subtreeScanCount)

    // Adding 1 new message scans only the list header + new row, not the 50 existing rows.
    val newMessage = list.add(FakeNode())
    newMessage.add(FakeNode(isGroup = false))
    tracker.onDescendantInvalidated(root, list)
    assertTrue(tracker.subtreeScanCount - scansAfterInit <= 3)
    assertFalse(tracker.hasVisibleWebView())

    // Adding a hidden WebView deep inside a newly mounted wrapper is tracked immediately.
    val wrapper = newMessage.add(FakeNode())
    val webView = wrapper.add(FakeNode(isWebView = true, visible = false, isGroup = false))
    tracker.onDescendantInvalidated(root, newMessage)
    assertEquals(1, discoveredCount)
    assertTrue(tracker.hasTrackedWebViews())
    assertFalse(tracker.hasVisibleWebView())

    // Flipping visibility on the tracked WebView reports visible in O(1) without rescanning tree.
    val scansBeforeVisibility = tracker.subtreeScanCount
    webView.visible = true
    assertTrue(tracker.hasVisibleWebView())
    assertEquals(scansBeforeVisibility, tracker.subtreeScanCount)

    // Detaching / removing the WebView clears tracking and restores safe publishing.
    wrapper.remove(webView)
    tracker.onWebViewDetached(webView)
    assertFalse(tracker.hasTrackedWebViews())
    assertFalse(tracker.hasVisibleWebView())
  }

  @Test
  fun contentRecordingGuardBlocksNestedEntryAndRestoresOnExit() {
    val guard = ContentRecordingGuard()
    assertFalse(guard.isRecording)
    assertTrue(guard.enterIfIdle())
    assertTrue(guard.isRecording)
    assertFalse(guard.enterIfIdle())
    guard.exit()
    assertFalse(guard.isRecording)
    assertTrue(guard.enterIfIdle())
  }

  @Test
  fun ancestorCheckRejectsCycleCandidatesWhileAllowingSiblings() {
    val scope = FakeNode()
    val container = scope.add(FakeNode())
    val descendant = container.add(FakeNode(isGroup = false))
    val sibling = FakeNode()

    assertTrue(hasAncestorNode(descendant, scope) { it.parent })
    assertFalse(hasAncestorNode(scope, scope) { it.parent })
    assertFalse(hasAncestorNode(sibling, scope) { it.parent })
    assertFalse(hasAncestorNode<FakeNode>(null, scope) { it.parent })
  }

  @Test
  fun contentScopeSelectionSkipsContainingAndNestedScopes() {
    val pane = FakeNode()
    val feed = pane.add(FakeNode())
    val composer = pane.add(FakeNode(isGroup = false))
    val header = FakeNode(isGroup = false)
    val scopes = listOf(pane, feed)
    fun select(consumer: FakeNode, canDraw: (FakeNode) -> Boolean = { true }) =
      sampleableContentScopes(
        scopes = scopes,
        containsConsumer = { hasAncestorNode(consumer, it) { node -> node.parent } },
        isAncestorScope = { ancestor, scope -> hasAncestorNode(scope, ancestor) { node -> node.parent } },
        canDraw = canDraw,
      )

    // The composer lives in the pane scope, so it refracts only the sibling feed scope.
    assertEquals(listOf(feed), select(composer))
    // A header outside both draws the pane once; the feed is already inside that snapshot.
    assertEquals(listOf(pane), select(header))
    // When the pane cannot draw, the nested feed scope still backs the header.
    assertEquals(listOf(feed), select(header) { it !== pane })
  }

  @Test
  fun scrollTrackerIgnoresExternalScrollsAndDetectsInScopeScrollChanges() {
    class FakeScrollNode(
      val scrollable: Boolean,
      var inScope: Boolean = true,
      var scrollX: Int = 0,
      var scrollY: Int = 0,
      var firstChildTop: Int = 0,
      var firstChildLeft: Int = 0,
    )

    val tracker = GlassScrollTracker<FakeScrollNode>(
      isScrollable = { it.scrollable },
      isStillInScope = { it.inScope },
      scrollXOf = { it.scrollX },
      scrollYOf = { it.scrollY },
      firstChildTopOf = { it.firstChildTop },
      firstChildLeftOf = { it.firstChildLeft },
    )
    val feedScroll = FakeScrollNode(scrollable = true)
    val plainChild = FakeScrollNode(scrollable = false)
    tracker.observeNode(plainChild)
    tracker.observeNode(feedScroll)
    assertEquals(1, tracker.trackedCount)

    // Unrelated sibling scroll (e.g. composer EditText) does not change feedScroll's offsets.
    assertFalse(tracker.consumeScrollChange())

    // Scrolling the feed inside the scope triggers one update, then settles.
    feedScroll.scrollY = 240
    assertTrue(tracker.consumeScrollChange())
    assertFalse(tracker.consumeScrollChange())

    // RecyclerView-style child-top shifts are also detected.
    feedScroll.firstChildTop = -48
    assertTrue(tracker.consumeScrollChange())
    assertFalse(tracker.consumeScrollChange())

    // Detached scroll views are pruned automatically.
    feedScroll.inScope = false
    assertFalse(tracker.consumeScrollChange())
    assertEquals(0, tracker.trackedCount)
  }

  @Test
  fun scrollTrackerDetectsUnchangedScrollableShellAndInvalidatesOnRealChanges() {
    class FakeScrollShell(
      val scrollable: Boolean = true,
      var inScope: Boolean = true,
      var scrollX: Int = 0,
      var scrollY: Int = 0,
      var firstChildTop: Int = 0,
      var firstChildLeft: Int = 0,
      var firstChildHeight: Int = 4000,
      var firstChildTranslationY: Float = 0f,
      var width: Int = 1080,
      var height: Int = 2400,
      var paddingBottom: Int = 0,
      var childCount: Int = 1,
    )

    val tracker = GlassScrollTracker<FakeScrollShell>(
      isScrollable = { it.scrollable },
      isStillInScope = { it.inScope },
      scrollXOf = { it.scrollX },
      scrollYOf = { it.scrollY },
      firstChildTopOf = { it.firstChildTop },
      firstChildLeftOf = { it.firstChildLeft },
      firstChildHeightOf = { it.firstChildHeight },
      firstChildTranslationYOf = { it.firstChildTranslationY },
      widthOf = { it.width },
      heightOf = { it.height },
      paddingBottomOf = { it.paddingBottom },
      childCountOf = { it.childCount },
    )
    val scrollView = FakeScrollShell()
    // Unseen scroll views must not be skipped on their first invalidation.
    assertFalse(tracker.isUnchangedScrollableShell(scrollView))

    tracker.observeNode(scrollView)
    // Scrollbar-fade invalidation with identical scroll/layout/child state is treated as unchanged.
    assertTrue(tracker.isUnchangedScrollableShell(scrollView))

    // Real scroll, inset padding, child translation, or child count changes invalidate the backdrop.
    scrollView.scrollY = 48
    assertFalse(tracker.isUnchangedScrollableShell(scrollView))
    tracker.syncSnapshots()
    assertTrue(tracker.isUnchangedScrollableShell(scrollView))

    scrollView.paddingBottom = 180
    assertFalse(tracker.isUnchangedScrollableShell(scrollView))
    tracker.syncSnapshots()
    assertTrue(tracker.isUnchangedScrollableShell(scrollView))

    scrollView.firstChildTranslationY = 32f
    assertFalse(tracker.isUnchangedScrollableShell(scrollView))
    tracker.syncSnapshots()
    assertTrue(tracker.isUnchangedScrollableShell(scrollView))

    scrollView.childCount = 2
    assertFalse(tracker.isUnchangedScrollableShell(scrollView))
    tracker.syncSnapshots()
    assertTrue(tracker.isUnchangedScrollableShell(scrollView))
  }

  @Test
  fun dirtyBoundsOverlapFiltersOutUnrelatedTopHeaderSurfaces() {
    val composerDirty = GlassIntRect(left = 0, top = 1166, right = 1080, bottom = 1580)
    // Top header (y = 0..357 + bleed) does not overlap bottom composer dirtiness.
    assertFalse(
      T3GlassBackdropRegistry.glassRectOverlapsEntry(
        bounds = composerDirty,
        entryHasBounds = true,
        entryLeft = -64,
        entryTop = -64,
        entryRight = 1144,
        entryBottom = 421,
      ),
    )
    // Composer surface itself overlaps the dirty bounds.
    assertTrue(
      T3GlassBackdropRegistry.glassRectOverlapsEntry(
        bounds = composerDirty,
        entryHasBounds = true,
        entryLeft = -32,
        entryTop = 1191,
        entryRight = 1113,
        entryBottom = 1565,
      ),
    )
    // Full-scope dirty (null bounds) or consumers without measured bounds always match.
    assertTrue(
      T3GlassBackdropRegistry.glassRectOverlapsEntry(
        bounds = null,
        entryHasBounds = true,
        entryLeft = 0,
        entryTop = 0,
        entryRight = 1080,
        entryBottom = 357,
      ),
    )
    assertTrue(
      T3GlassBackdropRegistry.glassRectOverlapsEntry(
        bounds = composerDirty,
        entryHasBounds = false,
        entryLeft = 0,
        entryTop = 0,
        entryRight = 1080,
        entryBottom = 357,
      ),
    )
  }

  @Test
  fun cachedOutputLayerPolicyRespectsEffectSizeCapsAndStationaryState() {
    assertTrue(canCacheGlassOutputLayer(width = 1020, sliceHeight = 240, hasRenderEffect = true))
    assertTrue(canCacheGlassOutputLayer(width = 2960, sliceHeight = 240, hasRenderEffect = true))
    // 3K wide tablet header / tall narrow panel stay within the 3.5M px area budget.
    assertTrue(canCacheGlassOutputLayer(width = 3840, sliceHeight = 320, hasRenderEffect = true))
    assertTrue(canCacheGlassOutputLayer(width = 1600, sliceHeight = 1800, hasRenderEffect = true))
    assertFalse(canCacheGlassOutputLayer(width = 3200, sliceHeight = 1400, hasRenderEffect = true))
    assertFalse(canCacheGlassOutputLayer(width = 1020, sliceHeight = 240, hasRenderEffect = false))
    assertFalse(canCacheGlassOutputLayer(width = 0, sliceHeight = 240, hasRenderEffect = true))
    assertFalse(canCacheGlassOutputLayer(width = 1020, sliceHeight = 0, hasRenderEffect = true))
    assertFalse(
      canCacheGlassOutputLayer(
        width = MAX_CACHED_OUTPUT_LAYER_WIDTH + 1,
        sliceHeight = 240,
        hasRenderEffect = true,
      ),
    )
    assertFalse(
      canCacheGlassOutputLayer(
        width = 1020,
        sliceHeight = MAX_CACHED_OUTPUT_LAYER_HEIGHT + 1,
        hasRenderEffect = true,
      ),
    )
    assertTrue(
      shouldUseCachedGlassOutputLayer(
        width = 1020,
        sliceHeight = 240,
        hasRenderEffect = true,
        isStationaryDraw = true,
      ),
    )
    assertFalse(
      shouldUseCachedGlassOutputLayer(
        width = 1020,
        sliceHeight = 240,
        hasRenderEffect = true,
        isStationaryDraw = false,
      ),
    )
    assertTrue(
      shouldScheduleGlassOutputLayerPromotion(
        width = 1020,
        sliceHeight = 240,
        hasRenderEffect = true,
        isStationaryDraw = false,
        outputLayerActive = false,
      ),
    )
    assertFalse(
      shouldScheduleGlassOutputLayerPromotion(
        width = 1020,
        sliceHeight = 240,
        hasRenderEffect = true,
        isStationaryDraw = true,
        outputLayerActive = false,
      ),
    )
    assertFalse(
      shouldScheduleGlassOutputLayerPromotion(
        width = 1020,
        sliceHeight = 240,
        hasRenderEffect = true,
        isStationaryDraw = false,
        outputLayerActive = true,
      ),
    )
    assertFalse(
      shouldScheduleGlassOutputLayerPromotion(
        width = 1020,
        sliceHeight = 240,
        hasRenderEffect = false,
        isStationaryDraw = false,
        outputLayerActive = false,
      ),
    )
    assertTrue(
      shouldBakeCompositeGlassOutputLayer(
        width = 1020,
        sliceHeight = 240,
        sliceTop = 0,
        hasRenderEffect = true,
        isStationaryDraw = true,
      ),
    )
    assertFalse(
      shouldBakeCompositeGlassOutputLayer(
        width = 1020,
        sliceHeight = 240,
        sliceTop = 128,
        hasRenderEffect = true,
        isStationaryDraw = true,
      ),
    )
    assertFalse(
      shouldBakeCompositeGlassOutputLayer(
        width = 1020,
        sliceHeight = 240,
        sliceTop = 0,
        hasRenderEffect = true,
        isStationaryDraw = false,
      ),
    )
    assertTrue(GlassCornerRadiiPx(0f, 0f, 0f, 0f).isRectangular)
    assertFalse(GlassCornerRadiiPx(0f, 12f, 0f, 0f).isRectangular)
  }

  @Test
  fun backdropScrollContainerExcludesTextViewsAndBroadcastsOnlyUnscopedPublishes() {
    assertFalse(
      isBackdropScrollContainer(
        isTextView = true,
        isPlatformScrollView = false,
        scrollX = 0,
        scrollY = 48,
        className = "expo.modules.t3composereditor.SelectionAwareEditText",
      ),
    )
    assertTrue(
      isBackdropScrollContainer(
        isTextView = false,
        isPlatformScrollView = true,
        scrollX = 0,
        scrollY = 0,
        className = "com.facebook.react.views.scroll.ReactScrollView",
      ),
    )
    assertTrue(
      isBackdropScrollContainer(
        isTextView = false,
        isPlatformScrollView = false,
        scrollX = 0,
        scrollY = 0,
        className = "androidx.recyclerview.widget.RecyclerView",
      ),
    )
    assertFalse(
      isBackdropScrollContainer(
        isTextView = false,
        isPlatformScrollView = false,
        scrollX = 0,
        scrollY = 0,
        className = "com.facebook.react.views.view.ReactViewGroup",
      ),
    )

    // Bounded dirty updates already delivered synchronously to intersecting surfaces in OnPreDraw
    // skip broadcasting publishedSnapshotVersion to unrelated surfaces on the next frame.
    assertFalse(
      shouldBroadcastSnapshotPublish(
        wasRecordedBefore = true,
        boundedDirtyNotifiedBeforeDraw = true,
        hasAsyncOnlyListeners = false,
      ),
    )
    // First record, full-scope/transform updates, and async-only Compose consumers still broadcast.
    assertTrue(
      shouldBroadcastSnapshotPublish(
        wasRecordedBefore = false,
        boundedDirtyNotifiedBeforeDraw = true,
        hasAsyncOnlyListeners = false,
      ),
    )
    assertTrue(
      shouldBroadcastSnapshotPublish(
        wasRecordedBefore = true,
        boundedDirtyNotifiedBeforeDraw = false,
        hasAsyncOnlyListeners = false,
      ),
    )
    assertTrue(
      shouldBroadcastSnapshotPublish(
        wasRecordedBefore = true,
        boundedDirtyNotifiedBeforeDraw = true,
        hasAsyncOnlyListeners = true,
      ),
    )
  }

  @Test
  fun dirtyBoundsTargetWalksUpFromCollapsedZeroSizeDescendant() {
    class FakeViewNode(
      val width: Int,
      val height: Int,
      val parent: FakeViewNode? = null,
    )

    val scope = FakeViewNode(1080, 2400)
    val bubbleContainer = FakeViewNode(126, 126, parent = scope)
    val collapsedGlass = FakeViewNode(0, 0, parent = bubbleContainer)
    val emptyRootChild = FakeViewNode(0, 0, parent = scope)

    assertEquals(
      bubbleContainer,
      resolveNonEmptyDirtyBoundsTarget(
        target = collapsedGlass,
        root = scope,
        hasArea = { it.width > 0 && it.height > 0 },
        parentOf = { it.parent },
      ),
    )
    assertEquals(
      bubbleContainer,
      resolveNonEmptyDirtyBoundsTarget(
        target = bubbleContainer,
        root = scope,
        hasArea = { it.width > 0 && it.height > 0 },
        parentOf = { it.parent },
      ),
    )
    assertEquals(
      null,
      resolveNonEmptyDirtyBoundsTarget(
        target = emptyRootChild,
        root = scope,
        hasArea = { it.width > 0 && it.height > 0 },
        parentOf = { it.parent },
      ),
    )
  }

  @Test
  fun scopeBeforeDrawRoleSeparatesInScopeAndExternalSnapshotConsumers() {
    // In-scope-only invalidation must never invalidate external snapshot consumers (e.g. top header).
    assertFalse(
      shouldNotifyScopeBeforeDrawRole(
        consumerInsideScope = false,
        notifySnapshots = false,
        notifyInScope = true,
        needsInScopeUpdates = false,
      ),
    )
    assertTrue(
      shouldNotifyScopeBeforeDrawRole(
        consumerInsideScope = true,
        notifySnapshots = false,
        notifyInScope = true,
        needsInScopeUpdates = true,
      ),
    )
    assertFalse(
      shouldNotifyScopeBeforeDrawRole(
        consumerInsideScope = true,
        notifySnapshots = false,
        notifyInScope = true,
        needsInScopeUpdates = false,
      ),
    )
    // Snapshot-only recording notifies external consumers without forcing redundant in-scope updates.
    assertTrue(
      shouldNotifyScopeBeforeDrawRole(
        consumerInsideScope = false,
        notifySnapshots = true,
        notifyInScope = false,
        needsInScopeUpdates = false,
      ),
    )
    assertFalse(
      shouldNotifyScopeBeforeDrawRole(
        consumerInsideScope = true,
        notifySnapshots = true,
        notifyInScope = false,
        needsInScopeUpdates = true,
      ),
    )
  }

  @Test
  fun sampleableContentScopesPrefersCoveringNestedScopeOverOuterAncestor() {
    class FakeNode(val name: String, val parent: FakeNode? = null)

    val root = FakeNode("root")
    val paneScope = FakeNode("pane", parent = root)
    val feedScope = FakeNode("feed", parent = paneScope)
    val header = FakeNode("header", parent = root)
    val scopes = listOf(paneScope, feedScope)

    // When the nested feed scope completely covers the header, prefer feed so sibling updates
    // in the outer pane scope (e.g. composer typing) do not dirty the header backdrop graph.
    val settledHeader = sampleableContentScopes(
      scopes = scopes,
      containsConsumer = { hasAncestorNode(header, it) { node -> node.parent } },
      isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { node -> node.parent } },
      canDraw = { true },
      coversConsumer = { it === feedScope },
    )
    assertEquals(listOf(feedScope), settledHeader)

    // During a horizontal push/pop transition where feed no longer covers the full header,
    // seamlessly fall back to the outer pane scope so both incoming and outgoing pages refract.
    val slidingHeader = sampleableContentScopes(
      scopes = scopes,
      containsConsumer = { hasAncestorNode(header, it) { node -> node.parent } },
      isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { node -> node.parent } },
      canDraw = { true },
      coversConsumer = { false },
    )
    assertEquals(listOf(paneScope), slidingHeader)

    val full = GlassIntRect(0, 0, 1080, 2400)
    val headerRect = GlassIntRect(0, 0, 1080, 357)
    val sliding = GlassIntRect(24, 0, 1104, 2400)
    assertTrue(full.contains(headerRect))
    assertFalse(sliding.contains(headerRect))
    assertFalse(GlassIntRect().contains(headerRect))
  }

  @Test
  fun inScopeDirtySourceFilterRejectsSelfLaterDrawOrderAndNestedScopesEvenWithoutBounds() {
    // Self-invalidation (e.g. output-layer promotion) never triggers in-scope dirtying even when
    // the outer scope has no recorded snapshot display list or mapped bounds.
    assertFalse(
      matchesInScopeDirtySource(
        isSameView = true,
        dirtySourceInsideConsumer = false,
        consumerInsideDirtySource = false,
        dirtySourceDrawnAfterConsumer = false,
        dirtySourceCoveredByNestedScope = false,
        hasDirtyBounds = false,
        consumerHasBounds = false,
        boundsOverlap = false,
      ),
    )
    // Sibling editor drawn after the glass backdrop (typing keystrokes) never dirties the backdrop.
    assertFalse(
      matchesInScopeDirtySource(
        isSameView = false,
        dirtySourceInsideConsumer = false,
        consumerInsideDirtySource = false,
        dirtySourceDrawnAfterConsumer = true,
        dirtySourceCoveredByNestedScope = false,
        hasDirtyBounds = false,
        consumerHasBounds = true,
        boundsOverlap = true,
      ),
    )
    // Descendant covered by a nested feed scope never dirties outer-scope prior-sibling consumers.
    assertFalse(
      matchesInScopeDirtySource(
        isSameView = false,
        dirtySourceInsideConsumer = false,
        consumerInsideDirtySource = false,
        dirtySourceDrawnAfterConsumer = false,
        dirtySourceCoveredByNestedScope = true,
        hasDirtyBounds = false,
        consumerHasBounds = true,
        boundsOverlap = true,
      ),
    )
    // Real prior sibling overlapping the consumer still dirties it (with or without mapped bounds).
    assertTrue(
      matchesInScopeDirtySource(
        isSameView = false,
        dirtySourceInsideConsumer = false,
        consumerInsideDirtySource = false,
        dirtySourceDrawnAfterConsumer = false,
        dirtySourceCoveredByNestedScope = false,
        hasDirtyBounds = true,
        consumerHasBounds = true,
        boundsOverlap = true,
      ),
    )
    assertTrue(
      matchesInScopeDirtySource(
        isSameView = false,
        dirtySourceInsideConsumer = false,
        consumerInsideDirtySource = false,
        dirtySourceDrawnAfterConsumer = false,
        dirtySourceCoveredByNestedScope = false,
        hasDirtyBounds = false,
        consumerHasBounds = true,
        boundsOverlap = false,
      ),
    )
    // Non-overlapping prior sibling with valid bounds is skipped cleanly.
    assertFalse(
      matchesInScopeDirtySource(
        isSameView = false,
        dirtySourceInsideConsumer = false,
        consumerInsideDirtySource = false,
        dirtySourceDrawnAfterConsumer = false,
        dirtySourceCoveredByNestedScope = false,
        hasDirtyBounds = true,
        consumerHasBounds = true,
        boundsOverlap = false,
      ),
    )
  }

  @Test
  fun outputLayerUpdatesInPlaceForIsolatedBackdropChangesButDropsDuringBurstsAndResizes() {
    // Stationary draw always uses cached output layer.
    assertTrue(
      shouldUpdateGlassOutputLayerInPlace(
        width = 1080,
        sliceHeight = 357,
        hasRenderEffect = true,
        isStationaryDraw = true,
        effectMatches = true,
        sameGeometryAsCachedLens = true,
        elapsedSinceLastLensRecordMs = 0L,
      ),
    )
    // One-shot content update (e.g. composer inset settle) updates stationary header/buttons in
    // place without a second blur+AGSL pass later when the output layer is already active.
    assertTrue(
      shouldUpdateGlassOutputLayerInPlace(
        width = 1080,
        sliceHeight = 357,
        hasRenderEffect = true,
        isStationaryDraw = false,
        effectMatches = true,
        sameGeometryAsCachedLens = true,
        elapsedSinceLastLensRecordMs = OUTPUT_LAYER_BURST_WINDOW_MS,
        outputLayerActive = true,
      ),
    )
    // Slow hiccup frame (> 120ms) during an active scroll burst whose output layer was already
    // dropped must NOT allocate and immediately tear down a fresh GPU layer mid-fling.
    assertFalse(
      shouldUpdateGlassOutputLayerInPlace(
        width = 1080,
        sliceHeight = 357,
        hasRenderEffect = true,
        isStationaryDraw = false,
        effectMatches = true,
        sameGeometryAsCachedLens = true,
        elapsedSinceLastLensRecordMs = OUTPUT_LAYER_BURST_WINDOW_MS * 2,
        outputLayerActive = false,
      ),
    )
    // Consecutive-frame scroll bursts drop the output layer until motion settles.
    assertFalse(
      shouldUpdateGlassOutputLayerInPlace(
        width = 1080,
        sliceHeight = 357,
        hasRenderEffect = true,
        isStationaryDraw = false,
        effectMatches = true,
        sameGeometryAsCachedLens = true,
        elapsedSinceLastLensRecordMs = 16L,
        outputLayerActive = true,
      ),
    )
    // Resizing / morphing surfaces (e.g. composer height spring) drop the output layer.
    assertFalse(
      shouldUpdateGlassOutputLayerInPlace(
        width = 1017,
        sliceHeight = 289,
        hasRenderEffect = true,
        isStationaryDraw = false,
        effectMatches = false,
        sameGeometryAsCachedLens = false,
        elapsedSinceLastLensRecordMs = 500L,
        outputLayerActive = true,
      ),
    )
    assertFalse(
      shouldUpdateGlassOutputLayerInPlace(
        width = 1017,
        sliceHeight = 289,
        hasRenderEffect = true,
        isStationaryDraw = false,
        effectMatches = true,
        sameGeometryAsCachedLens = false,
        elapsedSinceLastLensRecordMs = 500L,
        outputLayerActive = true,
      ),
    )
  }

  @Test
  fun contentScopeSkipsReRecordOutsideDirtyUpdatesAndTracksGrandchildMotion() {
    assertFalse(
      shouldRecordContentScopeSnapshot(
        hasValidDisplayList = true,
        pendingContentRecord = false,
        transformUnchanged = true,
      ),
    )
    assertTrue(
      shouldRecordContentScopeSnapshot(
        hasValidDisplayList = false,
        pendingContentRecord = false,
        transformUnchanged = true,
      ),
    )
    assertTrue(
      shouldRecordContentScopeSnapshot(
        hasValidDisplayList = true,
        pendingContentRecord = true,
        transformUnchanged = true,
      ),
    )
    assertTrue(
      shouldRecordContentScopeSnapshot(
        hasValidDisplayList = true,
        pendingContentRecord = false,
        transformUnchanged = false,
      ),
    )

    class FakeScrollable(
      var scrollY: Int = 0,
      var grandchildTy: Float = 0f,
      var parentTy: Float = 0f,
      var parentAlpha: Float = 1f,
    )

    val scroller = FakeScrollable()
    val tracker = GlassScrollTracker<FakeScrollable>(
      isScrollable = { true },
      isStillInScope = { true },
      scrollXOf = { 0 },
      scrollYOf = { it.scrollY },
      firstChildTopOf = { 0 },
      firstChildLeftOf = { 0 },
      firstGrandchildTranslationYOf = { it.grandchildTy },
      parentTranslationYOf = { it.parentTy },
      parentAlphaOf = { it.parentAlpha },
    )
    tracker.observeNode(scroller)
    // Idle frames report no scroll/motion changes.
    assertTrue(tracker.consumeChangedScrollNodes().isEmpty())
    assertTrue(tracker.isUnchangedScrollableShell(scroller))

    // Reanimated composer-follow translationY on ScrollView's inner animated grandchild is detected.
    scroller.grandchildTy = -36f
    assertFalse(tracker.isUnchangedScrollableShell(scroller))
    assertEquals(listOf(scroller), tracker.consumeChangedScrollNodes())
    assertTrue(tracker.consumeChangedScrollNodes().isEmpty())

    // Feed reveal parent translationY/alpha change is detected cleanly and stops firing when settled.
    scroller.parentTy = 12f
    scroller.parentAlpha = 0.45f
    assertEquals(listOf(scroller), tracker.consumeChangedScrollNodes())
    assertTrue(tracker.consumeChangedScrollNodes().isEmpty())
  }

  @Test
  fun fullWorkspaceOverlaysConsistentlySampleOuterScopeAcrossSheetDragsWhileHeadersPreferNestedFeed() {
    class FakeNode(val name: String, val parent: FakeNode? = null)

    val root = FakeNode("root")
    val paneScope = FakeNode("pane", parent = root)
    val feedScope = FakeNode("feed", parent = paneScope)
    val sheet = FakeNode("sheet", parent = root)
    val header = FakeNode("header", parent = root)
    val scopes = listOf(paneScope, feedScope)

    val screenBounds = GlassIntRect(0, 0, 1080, 2400)
    val restingSheetBounds = GlassIntRect(0, 1200, 1080, 2400) // translateY == 0 (covered by feed)
    val pulledUpSheetBounds = GlassIntRect(0, 240, 1080, 2400) // expanded detent (covered by feed)
    val draggedDownSheetBounds = GlassIntRect(0, 1201, 1080, 2401) // translateY == 1px (protrudes past bottom)
    val headerBounds = GlassIntRect(0, 0, 1080, 357)
    val edgeProtrudingHeaderBounds = GlassIntRect(-2, 0, 1082, 357)
    val slidingFeedBounds = GlassIntRect(24, 0, 1104, 2400)

    fun selectScopes(
      consumer: FakeNode,
      consumerBounds: GlassIntRect,
      feedBounds: GlassIntRect,
      preferCoveringNestedScope: Boolean,
    ) = sampleableContentScopes(
      scopes = scopes,
      containsConsumer = { hasAncestorNode(consumer, it) { node -> node.parent } },
      isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { node -> node.parent } },
      canDraw = { true },
      preferCoveringNestedScope = preferCoveringNestedScope,
      coversConsumerInAncestor = { ancestor, child ->
        val ancestorBounds = if (ancestor === paneScope) screenBounds else feedBounds
        val childBounds = if (child === feedScope) feedBounds else screenBounds
        val clamped = clampConsumerBoundsToScope(consumerBounds, ancestorBounds)
        !clamped.isEmpty && childBounds.contains(clamped)
      },
    )

    // Bottom sheets sit above the entire workspace (feed + composer + floating pills) and must
    // keep sampling paneScope at translateY == 0, expanded detent, and translateY == 1px (no pop).
    assertEquals(
      listOf(paneScope),
      selectScopes(sheet, restingSheetBounds, screenBounds, preferCoveringNestedScope = false),
    )
    assertEquals(
      listOf(paneScope),
      selectScopes(sheet, pulledUpSheetBounds, screenBounds, preferCoveringNestedScope = false),
    )
    assertEquals(
      listOf(paneScope),
      selectScopes(sheet, draggedDownSheetBounds, screenBounds, preferCoveringNestedScope = false),
    )

    // Outer-scope dirty notifications and snapshot recording must NOT be suppressed for sheets.
    assertFalse(
      shouldExternalConsumerBeCoveredByNestedScope(
        preferCoveringNestedScope = false,
        hasBounds = true,
        activeScopeCount = 2,
        consumerBounds = restingSheetBounds,
        outerScopeBounds = screenBounds,
        nestedCoversBounds = { screenBounds.contains(it) },
      ),
    )
    assertFalse(
      shouldExternalConsumerBeCoveredByNestedScope(
        preferCoveringNestedScope = false,
        hasBounds = true,
        activeScopeCount = 2,
        consumerBounds = draggedDownSheetBounds,
        outerScopeBounds = screenBounds,
        nestedCoversBounds = { screenBounds.contains(it) },
      ),
    )

    // Top headers still prefer the covering nested feed scope so composer typing never dirties paneScope.
    assertEquals(
      listOf(feedScope),
      selectScopes(header, headerBounds, screenBounds, preferCoveringNestedScope = true),
    )
    assertTrue(
      shouldExternalConsumerBeCoveredByNestedScope(
        preferCoveringNestedScope = true,
        hasBounds = true,
        activeScopeCount = 2,
        consumerBounds = headerBounds,
        outerScopeBounds = screenBounds,
        nestedCoversBounds = { screenBounds.contains(it) },
      ),
    )
    // Edge-protruding header bounds clamp against the outer scope so slight edge overshoot does not flicker.
    assertEquals(
      listOf(feedScope),
      selectScopes(header, edgeProtrudingHeaderBounds, screenBounds, preferCoveringNestedScope = true),
    )
    assertTrue(
      shouldExternalConsumerBeCoveredByNestedScope(
        preferCoveringNestedScope = true,
        hasBounds = true,
        activeScopeCount = 2,
        consumerBounds = edgeProtrudingHeaderBounds,
        outerScopeBounds = screenBounds,
        nestedCoversBounds = { screenBounds.contains(it) },
      ),
    )
    // Unrecorded outer scope (empty bounds) still falls back to exact consumer bounds for headers.
    assertTrue(
      shouldExternalConsumerBeCoveredByNestedScope(
        preferCoveringNestedScope = true,
        hasBounds = true,
        activeScopeCount = 2,
        consumerBounds = headerBounds,
        outerScopeBounds = GlassIntRect(),
        nestedCoversBounds = { screenBounds.contains(it) },
      ),
    )
    // During horizontal swipe transitions where feed slides away from the left edge, header falls back to paneScope.
    assertEquals(
      listOf(paneScope),
      selectScopes(header, headerBounds, slidingFeedBounds, preferCoveringNestedScope = true),
    )
    assertFalse(
      shouldExternalConsumerBeCoveredByNestedScope(
        preferCoveringNestedScope = true,
        hasBounds = true,
        activeScopeCount = 2,
        consumerBounds = headerBounds,
        outerScopeBounds = screenBounds,
        nestedCoversBounds = { slidingFeedBounds.contains(it) },
      ),
    )

    // Surface classification: only header bars and their child buttons prefer covering nested scopes.
    assertTrue(shouldPreferCoveringNestedScope(GlassSurfaceGroup.HEADER, hasHeaderSurfaceAncestor = false))
    assertTrue(shouldPreferCoveringNestedScope(GlassSurfaceGroup.CONTROLS, hasHeaderSurfaceAncestor = true))
    assertFalse(shouldPreferCoveringNestedScope(GlassSurfaceGroup.CONTAINERS, hasHeaderSurfaceAncestor = false))
    assertFalse(shouldPreferCoveringNestedScope(GlassSurfaceGroup.CONTROLS, hasHeaderSurfaceAncestor = false))
    assertFalse(shouldPreferCoveringNestedScope(GlassSurfaceGroup.NAVIGATION, hasHeaderSurfaceAncestor = false))

    // Rect intersection and clamping invariants.
    assertEquals(headerBounds, screenBounds.intersect(edgeProtrudingHeaderBounds))
    assertEquals(GlassIntRect(), screenBounds.intersect(GlassIntRect(1200, 0, 1400, 300)))
    assertEquals(headerBounds, clampConsumerBoundsToScope(headerBounds, GlassIntRect()))
  }

  @Test
  fun computeViewToWindowValuesFromGlobalStripsMultiWindowScreenOffsetAndScale() {
    fun translateMatrix(tx: Float, ty: Float): FloatArray = floatArrayOf(
      1f, 0f, tx,
      0f, 1f, ty,
      0f, 0f, 1f,
    )

    fun scaleMatrix(sx: Float, sy: Float): FloatArray = floatArrayOf(
      sx, 0f, 0f,
      0f, sy, 0f,
      0f, 0f, 1f,
    )

    fun mul(a: FloatArray, b: FloatArray): FloatArray =
      FloatArray(9).also { multiplyMatrix3x3(a, b, it) }

    fun assertMatrixEquals(expected: FloatArray, actual: FloatArray, eps: Float = 0.001f) {
      for (i in 0 until 9) {
        assertEquals("index $i", expected[i], actual[i], eps)
      }
    }

    val out = FloatArray(9)
    val pt = FloatArray(2)

    // 1. Fullscreen identity root (0, 0) preserves child translation, scale, and rotation.
    val childTransform = FloatArray(9)
    composeHierarchyTransform(
      listOf(
        GlassViewTransformNode(
          left = 40f,
          top = 120f,
          scaleX = 1.25f,
          scaleY = 0.75f,
          rotationDeg = 30f,
          pivotX = 50f,
          pivotY = 25f,
        ),
      ),
      childTransform,
    )
    val identity = FloatArray(9).also { setIdentityMatrix3x3(it) }
    assertTrue(
      computeViewToWindowValuesFromGlobal(
        viewGlobalValues = childTransform,
        rootGlobalValues = identity,
        rootLocalValues = null,
        rootWindowX = 0,
        rootWindowY = 0,
        outValues = out,
      ),
    )
    assertMatrixEquals(childTransform, out)

    // 2. Freeform pop-up window offset (68, 465) strips screen offset completely -> (40, 120).
    val freeformRoot = translateMatrix(68f, 465f)
    val freeformView = mul(freeformRoot, translateMatrix(40f, 120f))
    assertTrue(
      computeViewToWindowValuesFromGlobal(
        viewGlobalValues = freeformView,
        rootGlobalValues = freeformRoot,
        rootLocalValues = null,
        rootWindowX = 0,
        rootWindowY = 0,
        outValues = out,
      ),
    )
    assertTrue(mapPoint3x3(out, 0f, 0f, pt))
    assertEquals(40f, pt[0], 0.001f)
    assertEquals(120f, pt[1], 0.001f)
    assertMatrixEquals(translateMatrix(40f, 120f), out)

    // 3. Right-half split-screen offset (1080, 0) -> exact (40, 80) window coordinates.
    val splitRoot = translateMatrix(1080f, 0f)
    val splitView = mul(splitRoot, translateMatrix(40f, 80f))
    assertTrue(
      computeViewToWindowValuesFromGlobal(
        viewGlobalValues = splitView,
        rootGlobalValues = splitRoot,
        rootLocalValues = null,
        rootWindowX = 0,
        rootWindowY = 0,
        outValues = out,
      ),
    )
    assertTrue(mapPoint3x3(out, 0f, 0f, pt))
    assertEquals(40f, pt[0], 0.001f)
    assertEquals(80f, pt[1], 0.001f)
    assertMatrixEquals(translateMatrix(40f, 80f), out)

    // 4. Scaled OEM Freeform window T(68, 465) * S(0.8) strips both offset and window scale
    // while preserving the child's own translation/scale/rotation.
    val scaledFreeformRoot = mul(translateMatrix(68f, 465f), scaleMatrix(0.8f, 0.8f))
    val scaledFreeformView = mul(scaledFreeformRoot, childTransform)
    assertTrue(
      computeViewToWindowValuesFromGlobal(
        viewGlobalValues = scaledFreeformView,
        rootGlobalValues = scaledFreeformRoot,
        rootLocalValues = null,
        rootWindowX = 0,
        rootWindowY = 0,
        outValues = out,
      ),
    )
    assertMatrixEquals(childTransform, out)

    // 5. adjustPan (rootWindow = (0, -200)) combined with Freeform offset (68, 265) -> (40, -80).
    val pannedFreeformRoot = translateMatrix(68f, 265f)
    val pannedFreeformView = mul(pannedFreeformRoot, translateMatrix(40f, 120f))
    assertTrue(
      computeViewToWindowValuesFromGlobal(
        viewGlobalValues = pannedFreeformView,
        rootGlobalValues = pannedFreeformRoot,
        rootLocalValues = null,
        rootWindowX = 0,
        rootWindowY = -200,
        outValues = out,
      ),
    )
    assertTrue(mapPoint3x3(out, 0f, 0f, pt))
    assertEquals(40f, pt[0], 0.001f)
    assertEquals(-80f, pt[1], 0.001f)
    assertMatrixEquals(translateMatrix(40f, -80f), out)

    // 6. Non-identity rootLocalValues (e.g. root scale/pivot animation) is preserved cleanly
    // even under a scaled Freeform window and projective row translation.
    val rootLocal = FloatArray(9)
    localNodeMatrix3x3(
      GlassViewTransformNode(scaleX = 0.9f, scaleY = 0.9f, pivotX = 500f, pivotY = 1000f),
      rootLocal,
    )
    val animatedRootGlobal = mul(scaledFreeformRoot, rootLocal)
    val childInRoot = translateMatrix(100f, 200f)
    val animatedViewGlobal = mul(animatedRootGlobal, childInRoot)
    val expectedWithRootLocal = mul(translateMatrix(0f, -50f), mul(rootLocal, childInRoot))
    assertTrue(
      computeViewToWindowValuesFromGlobal(
        viewGlobalValues = animatedViewGlobal,
        rootGlobalValues = animatedRootGlobal,
        rootLocalValues = rootLocal,
        rootWindowX = 0,
        rootWindowY = -50,
        outValues = out,
      ),
    )
    assertMatrixEquals(expectedWithRootLocal, out)
    assertTrue(mapPoint3x3(out, 0f, 0f, pt))
    assertEquals(140f, pt[0], 0.001f)
    assertEquals(230f, pt[1], 0.001f)

    // 7. Degenerate zero-scale rootGlobalValues returns false without crashing.
    val zeroScaleRoot = scaleMatrix(0f, 0f)
    assertFalse(
      computeViewToWindowValuesFromGlobal(
        viewGlobalValues = freeformView,
        rootGlobalValues = zeroScaleRoot,
        rootLocalValues = null,
        rootWindowX = 0,
        rootWindowY = 0,
        outValues = out,
      ),
    )
  }

  @Test
  fun wallpaperSurfaceInvalidatesOnVisibleTransformSlidesAndSkipsOffscreenMoves() {
    // Visible horizontal push (Home -> Thread), return slide (Thread -> Home), and swipe-back
    // must always invalidate so cards re-refract the live wallpaper instead of dragging stale output.
    assertTrue(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = false,
        geometryOrAlphaChanged = false,
        transformChanged = true,
        hasWallpaperBounds = true,
        newOverlapsWallpaper = true,
        oldOverlapsWallpaper = true,
      ),
    )
    // Entering viewport from off-screen or exiting viewport to off-screen must invalidate.
    assertTrue(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = false,
        geometryOrAlphaChanged = false,
        transformChanged = true,
        hasWallpaperBounds = true,
        newOverlapsWallpaper = true,
        oldOverlapsWallpaper = false,
      ),
    )
    assertTrue(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = false,
        geometryOrAlphaChanged = false,
        transformChanged = true,
        hasWallpaperBounds = true,
        newOverlapsWallpaper = false,
        oldOverlapsWallpaper = true,
      ),
    )
    // Returning from opacity=0 (Thread -> Home) or any geometry/alpha change always invalidates.
    assertTrue(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = true,
        geometryOrAlphaChanged = false,
        transformChanged = true,
        hasWallpaperBounds = true,
        newOverlapsWallpaper = true,
        oldOverlapsWallpaper = false,
      ),
    )
    assertTrue(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = true,
        geometryOrAlphaChanged = false,
        transformChanged = false,
        hasWallpaperBounds = false,
        newOverlapsWallpaper = false,
        oldOverlapsWallpaper = false,
      ),
    )
    assertTrue(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = false,
        geometryOrAlphaChanged = true,
        transformChanged = false,
        hasWallpaperBounds = false,
        newOverlapsWallpaper = false,
        oldOverlapsWallpaper = false,
      ),
    )
    // Completely off-screen moves, missing wallpaper bounds during pure moves, and stationary draws
    // skip invalidation cleanly.
    assertFalse(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = false,
        geometryOrAlphaChanged = false,
        transformChanged = true,
        hasWallpaperBounds = true,
        newOverlapsWallpaper = false,
        oldOverlapsWallpaper = false,
      ),
    )
    assertFalse(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = false,
        geometryOrAlphaChanged = false,
        transformChanged = true,
        hasWallpaperBounds = false,
        newOverlapsWallpaper = false,
        oldOverlapsWallpaper = false,
      ),
    )
    assertFalse(
      shouldInvalidateWallpaperSurfaceOnPreDraw(
        becameVisible = false,
        geometryOrAlphaChanged = false,
        transformChanged = false,
        hasWallpaperBounds = true,
        newOverlapsWallpaper = true,
        oldOverlapsWallpaper = true,
      ),
    )
  }

  @Test
  fun scopeDescendantMotionSignatureTracksStackSlidesTabTracksAndIgnoresDeepListNodes() {
    class FakeNode(
      val id: Int,
      val descend: Boolean = true,
      var visibility: Int = 0,
      var left: Int = 0,
      var top: Int = 0,
      var width: Int = 1080,
      var height: Int = 2400,
      var translationX: Float = 0f,
      var translationY: Float = 0f,
      var scaleX: Float = 1f,
      var scaleY: Float = 1f,
      var alpha: Float = 1f,
    ) {
      var parent: FakeNode? = null
      val children = ArrayList<FakeNode>()

      fun add(child: FakeNode): FakeNode {
        child.parent = this
        children.add(child)
        return child
      }
    }

    fun signatureOf(root: FakeNode, trackedScrolls: List<FakeNode>): Long =
      computeScopeDescendantMotionSignature(
        root = root,
        trackedScrollNodes = trackedScrolls,
        childCountOf = { it.children.size },
        childAt = { node, index -> node.children.getOrNull(index) },
        parentOf = { it.parent },
        shouldDescendInto = { it.descend },
        identityOf = { it.id },
        visibilityOf = { it.visibility },
        leftOf = { it.left },
        topOf = { it.top },
        widthOf = { it.width },
        heightOf = { it.height },
        translationXOf = { it.translationX },
        translationYOf = { it.translationY },
        scaleXOf = { it.scaleX },
        scaleYOf = { it.scaleY },
        alphaOf = { it.alpha },
      )

    val scope = FakeNode(id = 1)
    val stage = scope.add(FakeNode(id = 2))
    val homeSlot = stage.add(FakeNode(id = 3))
    val threadSlot = stage.add(FakeNode(id = 4, translationX = 1080f, alpha = 0f))
    // Build a deeper tab track (depth 6 > MAX_DESCENDANT_MOTION_SCAN_DEPTH) above a ScrollView.
    val homeFreeze = homeSlot.add(FakeNode(id = 5))
    val tabsOuter = homeFreeze.add(FakeNode(id = 6))
    val tabsTrack = tabsOuter.add(FakeNode(id = 7))
    val homePane = tabsTrack.add(FakeNode(id = 8))
    val homeScroll = homePane.add(FakeNode(id = 9, descend = false))
    val deepListRow = homeScroll.add(FakeNode(id = 10, descend = false))
    val threadScroll = threadSlot.add(FakeNode(id = 11, descend = false))

    val resting = signatureOf(scope, listOf(homeScroll, threadScroll))
    // Repeated stationary reads and reversed tracked-scroll iteration order produce the exact same value.
    assertEquals(resting, signatureOf(scope, listOf(homeScroll, threadScroll)))
    assertEquals(resting, signatureOf(scope, listOf(threadScroll, homeScroll)))

    // Home -> Thread slide on SettingsStackSlideSlot changes signature on every frame (including sub-pixel).
    homeSlot.translationX = -0.5f
    val slideStart = signatureOf(scope, listOf(homeScroll, threadScroll))
    assertFalse(resting == slideStart)
    homeSlot.translationX = -320f
    threadSlot.translationX = 760f
    threadSlot.alpha = 1f
    val slideMid = signatureOf(scope, listOf(homeScroll, threadScroll))
    assertFalse(slideStart == slideMid)

    // Landing on Thread (Home fades to opacity=0, Thread rests at 0) changes signature once more.
    homeSlot.translationX = -1080f
    homeSlot.alpha = 0f
    threadSlot.translationX = 0f
    val onThread = signatureOf(scope, listOf(homeScroll, threadScroll))
    assertFalse(slideMid == onThread)

    // Returning Thread -> Home flips Home opacity back to 1 and slides back to 0.
    homeSlot.alpha = 1f
    homeSlot.translationX = -600f
    val returnMid = signatureOf(scope, listOf(homeScroll, threadScroll))
    assertFalse(onThread == returnMid)

    // Returning to rest reproduces the original resting signature.
    homeSlot.translationX = 0f
    homeSlot.alpha = 1f
    threadSlot.translationX = 1080f
    threadSlot.alpha = 0f
    assertEquals(resting, signatureOf(scope, listOf(homeScroll, threadScroll)))

    // Deep tab track (> maxDepth) above a tracked ScrollView is still detected via upward ancestor walk.
    tabsTrack.translationX = -240f
    val tabSwipe = signatureOf(scope, listOf(homeScroll, threadScroll))
    assertFalse(resting == tabSwipe)
    tabsTrack.translationX = 0f
    assertEquals(resting, signatureOf(scope, listOf(homeScroll, threadScroll)))

    // Changes inside a pruned ScrollView subtree (e.g. list rows / composer text) never perturb the signature.
    deepListRow.translationX = 48f
    deepListRow.height = 192
    assertEquals(resting, signatureOf(scope, listOf(homeScroll, threadScroll)))

    // Non-finite float transforms never throw and remain stable.
    homeSlot.translationX = Float.NaN
    homeSlot.scaleX = Float.POSITIVE_INFINITY
    val nonFinite = signatureOf(scope, listOf(homeScroll, threadScroll))
    assertEquals(nonFinite, signatureOf(scope, listOf(homeScroll, threadScroll)))
  }

  @Test
  fun crossWindowOriginDeltaReturnsZeroForSameOrNullWindowAndExactDeltaAcrossWindows() {
    val activityToken = Any()
    val modalDialogToken = Any()

    // Same window always returns 0 regardless of screen origin values.
    assertEquals(
      0,
      computeCrossWindowOriginDelta(
        sourceWindowToken = activityToken,
        sourceScreenOrigin = 68,
        consumerWindowToken = activityToken,
        consumerScreenOrigin = 68,
      ),
    )
    assertEquals(
      0,
      computeCrossWindowOriginDelta(
        sourceWindowToken = activityToken,
        sourceScreenOrigin = 0,
        consumerWindowToken = activityToken,
        consumerScreenOrigin = 200,
      ),
    )

    // Null tokens conservatively return 0.
    assertEquals(
      0,
      computeCrossWindowOriginDelta(
        sourceWindowToken = null,
        sourceScreenOrigin = 0,
        consumerWindowToken = modalDialogToken,
        consumerScreenOrigin = 600,
      ),
    )
    assertEquals(
      0,
      computeCrossWindowOriginDelta(
        sourceWindowToken = activityToken,
        sourceScreenOrigin = 68,
        consumerWindowToken = null,
        consumerScreenOrigin = 600,
      ),
    )

    // Cross-window Modal/Dialog returns exact (sourceScreenOrigin - consumerScreenOrigin).
    assertEquals(
      -100,
      computeCrossWindowOriginDelta(
        sourceWindowToken = activityToken,
        sourceScreenOrigin = 68,
        consumerWindowToken = modalDialogToken,
        consumerScreenOrigin = 168,
      ),
    )
    assertEquals(
      -600,
      computeCrossWindowOriginDelta(
        sourceWindowToken = activityToken,
        sourceScreenOrigin = 0,
        consumerWindowToken = modalDialogToken,
        consumerScreenOrigin = 600,
      ),
    )
    assertEquals(
      120,
      computeCrossWindowOriginDelta(
        sourceWindowToken = activityToken,
        sourceScreenOrigin = 465,
        consumerWindowToken = modalDialogToken,
        consumerScreenOrigin = 345,
      ),
    )
  }

  @Test
  fun glassSurfaceViewportCullingRespectsBleedAndEmptyBounds() {
    // Fully inside viewport.
    assertTrue(
      isGlassSurfaceInViewport(
        windowBounds = GlassIntRect(32, 2180, 1048, 2328),
        viewportWidth = 1080,
        viewportHeight = 2400,
        bleedPx = 32,
      ),
    )
    // Completely offscreen in an adjacent horizontal pager tab (beyond bleed).
    assertFalse(
      isGlassSurfaceInViewport(
        windowBounds = GlassIntRect(1120, 200, 2100, 400),
        viewportWidth = 1080,
        viewportHeight = 2400,
        bleedPx = 32,
      ),
    )
    assertFalse(
      isGlassSurfaceInViewport(
        windowBounds = GlassIntRect(-1120, 200, -40, 400),
        viewportWidth = 1080,
        viewportHeight = 2400,
        bleedPx = 32,
      ),
    )
    // Within bleed margin of viewport edge stays active so blur pre-warms cleanly before entering.
    assertTrue(
      isGlassSurfaceInViewport(
        windowBounds = GlassIntRect(1100, 200, 1500, 400),
        viewportWidth = 1080,
        viewportHeight = 2400,
        bleedPx = 32,
      ),
    )
    // Empty bounds are always culled; unlaid-out viewport conservatively remains visible.
    assertFalse(isGlassSurfaceInViewport(GlassIntRect(), 1080, 2400, 32))
    assertTrue(isGlassSurfaceInViewport(GlassIntRect(0, 0, 100, 100), 0, 0, 32))
  }

  @Test
  fun glassSurfacePreDrawTrackingPrunesNestedAndNoneChannelViews() {
    // Nested glass and channel=NONE never register window-wide OnPreDrawListeners even when
    // followStyleBorderRadius is true.
    assertFalse(
      shouldTrackGlassPreDraw(
        isAttachedToWindow = true,
        nested = true,
        backdropChannel = GlassBackdropChannel.CONTENT,
        hasWallpaper = true,
        followStyleBorderRadius = true,
      ),
    )
    assertFalse(
      shouldTrackGlassPreDraw(
        isAttachedToWindow = true,
        nested = false,
        backdropChannel = GlassBackdropChannel.NONE,
        hasWallpaper = true,
        followStyleBorderRadius = true,
      ),
    )
    assertFalse(
      shouldTrackGlassPreDraw(
        isAttachedToWindow = false,
        nested = false,
        backdropChannel = GlassBackdropChannel.CONTENT,
        hasWallpaper = true,
        followStyleBorderRadius = true,
      ),
    )
    // Hidden off-tab panes detach OnPreDrawListeners completely so zero per-frame work runs.
    assertFalse(
      shouldTrackGlassPreDraw(
        isAttachedToWindow = true,
        nested = false,
        backdropChannel = GlassBackdropChannel.CONTENT,
        hasWallpaper = true,
        followStyleBorderRadius = true,
        isVisible = false,
      ),
    )
    // Live non-nested glass views still track OnPreDraw for content, wallpaper, or style radius.
    assertTrue(
      shouldTrackGlassPreDraw(
        isAttachedToWindow = true,
        nested = false,
        backdropChannel = GlassBackdropChannel.CONTENT,
        hasWallpaper = false,
        followStyleBorderRadius = false,
      ),
    )
    assertTrue(
      shouldTrackGlassPreDraw(
        isAttachedToWindow = true,
        nested = false,
        backdropChannel = GlassBackdropChannel.WALLPAPER,
        hasWallpaper = true,
        followStyleBorderRadius = false,
      ),
    )
    assertTrue(
      shouldTrackGlassPreDraw(
        isAttachedToWindow = true,
        nested = false,
        backdropChannel = GlassBackdropChannel.WALLPAPER,
        hasWallpaper = false,
        followStyleBorderRadius = true,
      ),
    )
    assertEquals(450L, OUTPUT_LAYER_SETTLE_DELAY_MS)
  }

  @Test
  fun glassTuningFastPathSkipsAllocationsWhenAlreadyNormalizedAndClampsOutOfRange() {
    val alreadyNormalized = GlassTuning(frost = 12f, bend = 0.8f, dispersion = 0.3f, reach = 1.2f)
    assertTrue(alreadyNormalized.normalized() === alreadyNormalized)

    val outOfRange = GlassTuning(frost = 99f, bend = Float.NaN, dispersion = -1f, reach = 5f)
    val base = GlassMaterial(16f, 0.2f, 0.4f, 0.2f, 0.14f, 1.1f, 0.5f, 1f)
    val resolvedFromRaw = outOfRange.resolve(base)
    val resolvedFromNorm = outOfRange.normalized().resolve(base)
    assertEquals(resolvedFromNorm, resolvedFromRaw)
    assertEquals(40f, resolvedFromRaw.frost, 0.001f)
    assertEquals(0.2f, resolvedFromRaw.bend, 0.001f)
    assertEquals(0f, resolvedFromRaw.dispersion, 0.001f)
    assertEquals(2f, resolvedFromRaw.reach, 0.001f)
  }

  @Test
  fun composeAsyncBackdropInvalidationSkipsRedundantFrameAfterSynchronousBeforeDraw() {
    // Before first draw, always invalidate.
    assertTrue(
      shouldApplyAsyncComposeBackdropInvalidation(
        hasEverDrawn = false,
        wallpaperVersion = 1L,
        lastWallpaperVersion = 1L,
        wallpaperPositionVersion = 1L,
        lastWallpaperPositionVersion = 1L,
        wantsContentBackdrop = true,
        sampledContentVersion = 5L,
        lastContentVersion = 5L,
      ),
    )
    // Matching versions after synchronous beforeDraw skip redundant Frame N+1 redraw.
    assertFalse(
      shouldApplyAsyncComposeBackdropInvalidation(
        hasEverDrawn = true,
        wallpaperVersion = 2L,
        lastWallpaperVersion = 2L,
        wallpaperPositionVersion = 3L,
        lastWallpaperPositionVersion = 3L,
        wantsContentBackdrop = true,
        sampledContentVersion = 11L,
        lastContentVersion = 11L,
      ),
    )
    // Any wallpaper, position, or sampled content version delta invalidates cleanly.
    assertTrue(
      shouldApplyAsyncComposeBackdropInvalidation(
        hasEverDrawn = true,
        wallpaperVersion = 3L,
        lastWallpaperVersion = 2L,
        wallpaperPositionVersion = 3L,
        lastWallpaperPositionVersion = 3L,
        wantsContentBackdrop = false,
        sampledContentVersion = -1L,
        lastContentVersion = -1L,
      ),
    )
    assertTrue(
      shouldApplyAsyncComposeBackdropInvalidation(
        hasEverDrawn = true,
        wallpaperVersion = 2L,
        lastWallpaperVersion = 2L,
        wallpaperPositionVersion = 4L,
        lastWallpaperPositionVersion = 3L,
        wantsContentBackdrop = false,
        sampledContentVersion = -1L,
        lastContentVersion = -1L,
      ),
    )
    assertTrue(
      shouldApplyAsyncComposeBackdropInvalidation(
        hasEverDrawn = true,
        wallpaperVersion = 2L,
        lastWallpaperVersion = 2L,
        wallpaperPositionVersion = 3L,
        lastWallpaperPositionVersion = 3L,
        wantsContentBackdrop = true,
        sampledContentVersion = 12L,
        lastContentVersion = 11L,
      ),
    )
  }

  @Test
  fun descendantRecordThrottleAllowsFirstAndSettledUpdatesWhileThrottlingBurstFrames() {
    assertEquals(0L, computeDescendantRecordThrottleDelayMs(nowUptimeMs = 1000L, lastRecordUptimeMs = Long.MIN_VALUE))
    assertEquals(25L, computeDescendantRecordThrottleDelayMs(nowUptimeMs = 1008L, lastRecordUptimeMs = 1000L))
    assertEquals(17L, computeDescendantRecordThrottleDelayMs(nowUptimeMs = 1016L, lastRecordUptimeMs = 1000L))
    assertEquals(0L, computeDescendantRecordThrottleDelayMs(nowUptimeMs = 1033L, lastRecordUptimeMs = 1000L))
    assertEquals(0L, computeDescendantRecordThrottleDelayMs(nowUptimeMs = 1200L, lastRecordUptimeMs = 1000L))
  }

  @Test
  fun twoScopeFastPathMatchesGeneralSampleableContentScopes() {
    class FakeScope(val name: String, val order: Int, val parent: FakeScope? = null)

    val root = FakeScope("root", 0)
    val pane = FakeScope("pane", 1, parent = root)
    val feed = FakeScope("feed", 2, parent = pane)
    val left = FakeScope("left", 1, parent = root)
    val right = FakeScope("right", 2, parent = root)

    // Nested pane + feed: prefers covering feed when preferCoveringNestedScope=true.
    assertEquals(
      listOf(feed),
      selectTwoSampleableContentScopes(
        first = pane,
        second = feed,
        canSampleFirst = true,
        canSampleSecond = true,
        isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { it.parent } },
        preferCoveringNestedScope = true,
        coversConsumerInAncestor = { anc, ch -> anc === pane && ch === feed },
        compareDrawOrder = { a, b -> a.order.compareTo(b.order) },
      ),
    )
    // Nested pane + feed: keeps outer pane when preferCoveringNestedScope=false (e.g. sheet).
    assertEquals(
      listOf(pane),
      selectTwoSampleableContentScopes(
        first = feed,
        second = pane,
        canSampleFirst = true,
        canSampleSecond = true,
        isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { it.parent } },
        preferCoveringNestedScope = false,
        coversConsumerInAncestor = { _, _ -> true },
        compareDrawOrder = { a, b -> a.order.compareTo(b.order) },
      ),
    )
    // Tablet split-view siblings: preserves draw order even if registered reversed.
    assertEquals(
      listOf(left, right),
      selectTwoSampleableContentScopes(
        first = right,
        second = left,
        canSampleFirst = true,
        canSampleSecond = true,
        isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { it.parent } },
        preferCoveringNestedScope = true,
        coversConsumerInAncestor = { _, _ -> false },
        compareDrawOrder = { a, b -> a.order.compareTo(b.order) },
      ),
    )
    // Only one sampleable or neither sampleable.
    assertEquals(
      listOf(right),
      selectTwoSampleableContentScopes(
        first = left,
        second = right,
        canSampleFirst = false,
        canSampleSecond = true,
        isAncestorScope = { _, _ -> false },
        preferCoveringNestedScope = true,
        coversConsumerInAncestor = { _, _ -> false },
        compareDrawOrder = { a, b -> a.order.compareTo(b.order) },
      ),
    )
    assertTrue(
      selectTwoSampleableContentScopes(
        first = left,
        second = right,
        canSampleFirst = false,
        canSampleSecond = false,
        isAncestorScope = { _, _ -> false },
        preferCoveringNestedScope = true,
        coversConsumerInAncestor = { _, _ -> false },
        compareDrawOrder = { a, b -> a.order.compareTo(b.order) },
      ).isEmpty(),
    )
  }

  @Test
  fun deferredDescendantDirtyRetainsUnrecordedStateWhenDroppedWithRecordedSnapshot() {
    assertTrue(
      shouldRetainDeferredDescendantDirtyAsUnrecorded(
        isAttachedToWindow = true,
        active = true,
        hostsWebView = false,
        hasRecordedDisplayList = true,
      ),
    )
    assertFalse(
      shouldRetainDeferredDescendantDirtyAsUnrecorded(
        isAttachedToWindow = false,
        active = true,
        hostsWebView = false,
        hasRecordedDisplayList = true,
      ),
    )
    assertFalse(
      shouldRetainDeferredDescendantDirtyAsUnrecorded(
        isAttachedToWindow = true,
        active = false,
        hostsWebView = false,
        hasRecordedDisplayList = true,
      ),
    )
    assertFalse(
      shouldRetainDeferredDescendantDirtyAsUnrecorded(
        isAttachedToWindow = true,
        active = true,
        hostsWebView = true,
        hasRecordedDisplayList = true,
      ),
    )
    assertFalse(
      shouldRetainDeferredDescendantDirtyAsUnrecorded(
        isAttachedToWindow = true,
        active = true,
        hostsWebView = false,
        hasRecordedDisplayList = false,
      ),
    )
  }

  @Test
  fun fallbackAlphaPreservesCallerOpacityInsteadOfLiveBackdropTuningTint() {
    assertEquals(null, GlassStyle().containers.tint)
    assertEquals(0.90f, resolveGlassFallbackAlpha(0.90f), 0.0001f)
    assertEquals(0.56f, resolveGlassFallbackAlpha(0.56f), 0.0001f)
    assertEquals(0.08f, resolveGlassFallbackAlpha(0.08f), 0.0001f)
    assertEquals(0f, resolveGlassFallbackAlpha(0f), 0.0001f)
    assertEquals(0.45f, resolveGlassFallbackAlpha(0.90f, materializedAlpha = 0.5f), 0.0001f)
    assertEquals(0f, resolveGlassFallbackAlpha(Float.NaN, materializedAlpha = 1f), 0.0001f)
    assertEquals(1f, resolveGlassFallbackAlpha(1.5f, materializedAlpha = 2f), 0.0001f)
  }

  @Test
  fun opaqueContentBackdropBaseFillsOnlyWhenSamplingContentWithoutWallpaperOrLocalBackdrop() {
    assertEquals(0xFF0A0C11.toInt(), ASCII_CONTENT_BACKDROP_BASE_COLOR)
    assertTrue(
      shouldFillOpaqueContentBackdropBase(
        hasWallpaper = false,
        hasContent = true,
        hasLocalBackdrop = false,
      ),
    )
    assertFalse(
      shouldFillOpaqueContentBackdropBase(
        hasWallpaper = true,
        hasContent = true,
        hasLocalBackdrop = false,
      ),
    )
    assertFalse(
      shouldFillOpaqueContentBackdropBase(
        hasWallpaper = false,
        hasContent = false,
        hasLocalBackdrop = false,
      ),
    )
    assertFalse(
      shouldFillOpaqueContentBackdropBase(
        hasWallpaper = false,
        hasContent = true,
        hasLocalBackdrop = true,
      ),
    )
  }

  @Test
  fun renderGraphGuardBlocksDirectTransitiveReentrantAndStaleCacheCycles() {
    val guard = GlassRenderGraphGuard<String, String>()
    val scopeWorkspace = "scope:workspace"
    val scopeDest = "scope:add-project-destination"
    val scopeThird = "scope:third"
    val destButton = "consumer:dest-button"
    val workspaceComposer = "consumer:workspace-composer"
    val thirdButton = "consumer:third-button"

    // Initially acyclic: destination button inside scopeDest may sample scopeWorkspace.
    assertFalse(guard.wouldCreateCycle(listOf(scopeDest), scopeWorkspace))
    guard.beginScopeRecording(scopeDest)
    // Re-entrant sampling of the scope currently being recorded is forbidden.
    assertTrue(guard.wouldCreateCycle(emptyList(), scopeDest))
    guard.updateConsumerDependencies(destButton, listOf(scopeDest), listOf(scopeWorkspace))
    guard.endScopeRecording(scopeDest, succeeded = true)

    // Now scopeDest -> scopeWorkspace exists: a consumer inside scopeWorkspace must NOT sample scopeDest
    // (this is the exact ThreadHandoff -> AddProjectDestination RenderNode cycle that crashed libhwui).
    assertTrue(guard.wouldCreateCycle(listOf(scopeWorkspace), scopeDest))
    assertTrue(guard.wouldConsumerCreateCycle(listOf(scopeWorkspace), destButton))
    // Self-sampling is also blocked.
    assertTrue(guard.wouldCreateCycle(listOf(scopeWorkspace), scopeWorkspace))

    // Even if scopeDest re-records without re-drawing the clean destButton child, consumer edges
    // stay linked to scopeDest so scopeWorkspace still cannot close the cycle.
    guard.beginScopeRecording(scopeDest)
    guard.endScopeRecording(scopeDest, succeeded = true)
    assertTrue(guard.wouldCreateCycle(listOf(scopeWorkspace), scopeDest))

    // Transitive 3-scope cycle: scopeThird -> scopeDest -> scopeWorkspace blocks scopeWorkspace -> scopeThird.
    assertFalse(guard.wouldCreateCycle(listOf(scopeThird), scopeDest))
    guard.updateConsumerDependencies(thirdButton, listOf(scopeThird), listOf(scopeDest))
    assertTrue(guard.wouldCreateCycle(listOf(scopeWorkspace), scopeThird))
    assertFalse(guard.wouldCreateCycle(listOf(scopeThird), scopeWorkspace))

    // Clearing scopeDest and later re-linking via a cache-hit refresh restores cycle protection.
    guard.clearScope(scopeDest)
    guard.refreshConsumerDependencies(destButton, listOf(scopeDest))
    assertTrue(guard.wouldCreateCycle(listOf(scopeWorkspace), scopeDest))

    // Pausing scopeWorkspace (clearScopeOutgoing) preserves incoming destButton -> scopeWorkspace
    // so reactivating scopeWorkspace still cannot close a cycle before destButton redraws.
    guard.clearScopeOutgoing(scopeWorkspace)
    assertTrue(guard.wouldCreateCycle(listOf(scopeWorkspace), scopeDest))

    // Detaching scopeWorkspace (clearScope) scrubs incoming references so detached scopes are not retained.
    guard.clearScope(scopeWorkspace)
    assertTrue(guard.consumerDependenciesOf(destButton).isEmpty())
    assertFalse(guard.wouldCreateCycle(listOf(scopeWorkspace), scopeDest))

    // Unenclosed overlay consumer (e.g. SheetGlassRoot / AppBar) can sample freely without closing a cycle.
    guard.updateConsumerDependencies(workspaceComposer, listOf(scopeWorkspace), listOf(scopeDest))
    assertFalse(guard.wouldCreateCycle(emptyList(), scopeWorkspace))
    assertFalse(guard.wouldCreateCycle(emptyList(), scopeDest))
    assertTrue(guard.wouldCreateCycle(listOf(scopeDest), scopeWorkspace))
    guard.clearConsumer(workspaceComposer)
    assertFalse(guard.wouldCreateCycle(listOf(scopeDest), scopeWorkspace))
  }

  @Test
  fun transitioningDetachedSiblingReturnsIndeterminateOrderAndIsExcludedFromSampling() {
    class TransitionNode(val name: String) {
      var parent: TransitionNode? = null
      val children = mutableListOf<TransitionNode>()
      fun attach(child: TransitionNode): TransitionNode {
        child.parent = this
        children.add(child)
        return child
      }
      // Mirrors Android ViewGroup.startViewTransition: removed from mChildren while mParent stays set.
      fun startViewTransition(child: TransitionNode) {
        children.remove(child)
      }
    }

    val stack = TransitionNode("ScreenStack")
    val baseScreen = stack.attach(TransitionNode("baseRoute"))
    val scopeWorkspace = baseScreen.attach(TransitionNode("scopeWorkspace"))
    val workspaceComposer = scopeWorkspace.attach(TransitionNode("workspaceComposer"))

    val destScreen = stack.attach(TransitionNode("AddProjectDestination"))
    val scopeDest = destScreen.attach(TransitionNode("scopeDest"))
    val destButton = scopeDest.attach(TransitionNode("destButton"))

    fun drawPos(parent: TransitionNode, child: TransitionNode): Int = parent.children.indexOf(child)
    fun order(a: TransitionNode, b: TransitionNode): Int =
      compareNodeDrawOrder(a, b, parentOf = { it.parent }, childDrawingPosition = ::drawPos)

    // Before pop transition: baseScreen strictly precedes destScreen.
    assertTrue(order(scopeWorkspace, destButton) < 0)
    assertTrue(order(scopeDest, workspaceComposer) > 0)

    // During pop transition: destScreen is in mTransitioningViews (mParent == stack, index == -1).
    stack.startViewTransition(destScreen)
    assertEquals(0, order(scopeDest, workspaceComposer))
    assertEquals(0, order(scopeWorkspace, destButton))

    // Strict `< 0` (excluding `>= 0`) prevents either screen from sampling the other while transitioning.
    val selectedForWorkspace = sampleableContentScopes(
      scopes = listOf(scopeWorkspace, scopeDest),
      containsConsumer = { hasAncestorNode(workspaceComposer, it) { n -> n.parent } },
      isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { n -> n.parent } },
      canDraw = { true },
      isConsumerAncestorOfScope = { hasAncestorNode(it, workspaceComposer) { n -> n.parent } },
      isDrawnAfterConsumer = { order(it, workspaceComposer) >= 0 },
      drawOrderComparator = Comparator { a, b -> order(a, b) },
    )
    assertTrue(selectedForWorkspace.isEmpty())

    // Intra-screen glass (dest AppBar above scopeDest inside destScreen) still has strict `< 0`.
    val destAppBar = destScreen.attach(TransitionNode("destAppBar"))
    assertTrue(order(scopeDest, destAppBar) < 0)
  }

  @Test
  fun deactivatingRecordedBackdropScopeWhileAttachedInvalidatesView() {
    assertTrue(
      shouldInvalidateScopeAfterDeactivate(
        isAttachedToWindow = true,
        hadRecordedDisplayList = true,
        discardedDisplayList = true,
      ),
    )
    assertTrue(
      shouldInvalidateScopeAfterDeactivate(
        isAttachedToWindow = true,
        hadRecordedDisplayList = false,
        discardedDisplayList = true,
      ),
    )
    assertFalse(
      shouldInvalidateScopeAfterDeactivate(
        isAttachedToWindow = false,
        hadRecordedDisplayList = true,
        discardedDisplayList = true,
      ),
    )
    assertFalse(
      shouldInvalidateScopeAfterDeactivate(
        isAttachedToWindow = true,
        hadRecordedDisplayList = false,
        discardedDisplayList = false,
      ),
    )
  }

  @Test
  fun nestedAndNoneChannelSurfacesPreserveFullFallbackMaterialAtZeroAncestorAlpha() {
    val base = GlassMaterial(
      frost = 10f,
      bend = 0.32f,
      dispersion = 0.4f,
      rim = 0.44f,
      shine = 0.28f,
      saturation = 1.12f,
      tint = 0.94f,
      reach = 1f,
    )

    // Nested and NONE-channel glass views have no OnPreDrawListener and rely on HWUI ancestor
    // alpha compositing: opening at ancestor alpha 0 must never zero out material or fallback rim.
    assertFalse(shouldMaterializeGlassAlpha(nested = true, backdropChannel = GlassBackdropChannel.CONTENT))
    assertFalse(shouldMaterializeGlassAlpha(nested = true, backdropChannel = GlassBackdropChannel.NONE))
    assertFalse(shouldMaterializeGlassAlpha(nested = false, backdropChannel = GlassBackdropChannel.NONE))
    assertTrue(shouldMaterializeGlassAlpha(nested = false, backdropChannel = GlassBackdropChannel.CONTENT))
    assertTrue(shouldMaterializeGlassAlpha(nested = false, backdropChannel = GlassBackdropChannel.WALLPAPER))

    assertEquals(
      base,
      resolveGlassSurfaceMaterial(
        baseMaterial = base,
        accumulatedAlpha = 0f,
        nested = true,
        backdropChannel = GlassBackdropChannel.NONE,
      ),
    )
    assertEquals(
      base,
      resolveGlassSurfaceMaterial(
        baseMaterial = base,
        accumulatedAlpha = 0f,
        nested = false,
        backdropChannel = GlassBackdropChannel.NONE,
      ),
    )

    // Live non-nested surfaces still materialize smoothly from 0 -> 1.
    val liveAtZero = resolveGlassSurfaceMaterial(
      baseMaterial = base,
      accumulatedAlpha = 0f,
      nested = false,
      backdropChannel = GlassBackdropChannel.CONTENT,
    )
    assertEquals(0f, liveAtZero.frost, 0.0001f)
    assertEquals(0f, liveAtZero.bend, 0.0001f)
    assertEquals(0f, liveAtZero.rim, 0.0001f)

    // Fallback draws always preserve full caller fallback alpha and rim shine boost.
    assertEquals(0.94f, resolveGlassFallbackAlpha(0.94f, 1f), 0.0001f)
    assertEquals(0.538f, resolveGlassFallbackRimAlpha(base), 0.0001f)
    assertEquals(0f, resolveGlassFallbackRimAlpha(base.copy(rim = 0f)), 0.0001f)
  }

  @Test
  fun kyantLiquidGlassOpticalBoundsClampCleanlyAndAvoidFoldover() {
    // circleMap boundary and monotonicity checks.
    assertEquals(0f, glassCircleMap(0f), 0.0001f)
    assertEquals(1f, glassCircleMap(1f), 0.0001f)
    assertEquals(0f, glassCircleMap(-0.5f), 0.0001f)
    assertEquals(1f, glassCircleMap(2f), 0.0001f)
    assertEquals(0f, glassCircleMap(Float.NaN), 0.0001f)
    assertTrue(glassCircleMap(0.5f) < glassCircleMap(0.8f))
    assertTrue(glassCircleMap(0.8f) < glassCircleMap(0.95f))

    // Refraction height stays physically bounded across tiny pills, buttons, wide headers, and tall cards.
    val density = 3f
    val tinyPillHeight = resolveGlassRefractionHeightPx(halfWidth = 40f, halfHeight = 18f, density = density, reach = 1.65f)
    assertTrue(tinyPillHeight in 1f..18f)

    val buttonHeight = resolveGlassRefractionHeightPx(halfWidth = 180f, halfHeight = 69f, density = density, reach = 1f)
    assertEquals(69f * 0.52f, buttonHeight, 0.01f)

    val tallCardHeight = resolveGlassRefractionHeightPx(halfWidth = 500f, halfHeight = 400f, density = density, reach = 1f)
    assertEquals(24f * density, tallCardHeight, 0.01f)

    // Extreme reach clamps cleanly into [0.35, 1.65].
    assertEquals(0.35f, clampGlassLensReach(0.05f), 0.0001f)
    assertEquals(1.65f, clampGlassLensReach(9f), 0.0001f)
    assertEquals(1f, clampGlassLensReach(Float.NaN), 0.0001f)

    // Refraction amount is strictly negative (inward convex lensing) and capped at -0.88 * refractionHeight.
    assertEquals(0f, clampGlassLensBend(-1f), 0.0001f)
    assertEquals(1.8f, clampGlassLensBend(5f), 0.0001f)
    val defaultAmount = resolveGlassRefractionAmountPx(refractionHeightPx = 48f, bend = 0.32f)
    assertEquals(-48f * 0.32f * 0.68f, defaultAmount, 0.01f)
    val maxAmount = resolveGlassRefractionAmountPx(refractionHeightPx = 48f, bend = 1.8f)
    assertEquals(-48f * 0.88f, maxAmount, 0.01f)

    // Inner bevel renders only on surfaces >= 24dp tall and wide with visible rim.
    assertTrue(shouldDrawGlassInnerBevel(widthPx = 120f, heightPx = 72f, density = 3f, rimAlpha = 0.32f))
    assertFalse(shouldDrawGlassInnerBevel(widthPx = 120f, heightPx = 60f, density = 3f, rimAlpha = 0.32f))
    assertFalse(shouldDrawGlassInnerBevel(widthPx = 120f, heightPx = 72f, density = 3f, rimAlpha = 0f))
    assertFalse(shouldDrawGlassInnerBevel(widthPx = Float.NaN, heightPx = 72f, density = 3f, rimAlpha = 0.3f))
  }

  @Test
  fun agslLensSourceEnforcesSyntaxSafetyAndDeclaresAllUniforms() {
    val src = GlassLens.SOURCE
    // AGSL rejects GLSL literal suffixes such as 1.0h / 0.5f.
    assertFalse(
      "AGSL source must not contain half/float literal suffixes",
      Regex("""\b\d+(?:\.\d+)?[hHfF]\b""").containsMatchIn(src),
    )
    // pow(x, y) must guard x > 0 to avoid NaN on Adreno/Mali GPUs.
    assertFalse(
      "AGSL source must guard pow() base away from zero",
      src.contains("pow(abs("),
    )
    for (uniform in listOf(
      "uniform shader backdrop;",
      "uniform float2 panelSize;",
      "uniform float2 nodeSize;",
      "uniform float coordOffsetY;",
      "uniform float4 corners;",
      "uniform float2 openEdges;",
      "uniform float density;",
      "uniform float4 refractParams;",
      "uniform float4 fillParams;",
      "uniform float4 toneParams;",
      "uniform float4 bleedParams;",
      "uniform float4 ringParams;",
      "uniform float4 rimParams;",
      "uniform float4 lightParams;",
      "uniform float4 lightGainParams;",
      "uniform float4 face0;",
      "uniform float4 bleed0;",
      "uniform float4 tint0;",
      "uniform float4 extraFlags;",
      "uniform float4 tiltLight;",
    )) {
      assertTrue("Missing uniform: $uniform", src.contains(uniform))
    }
    assertTrue(src.contains("appleCorner"))
    assertTrue(src.contains("sampleFillDisk"))
    assertTrue(src.contains("applyTone"))
    assertTrue(src.contains("applyTint"))
    assertTrue(src.contains("bend("))
    assertTrue(src.contains("lobe("))
    assertTrue(src.contains("shine("))
  }

  @Test
  fun quartzCoreRecipesMatchAppleSmallLargeClearAndLiftedOptics() {
    val smallDark = quartzCoreRegular(sideDp = 44f, dark = true, density = 3f)
    assertEquals(1.8f, smallDark.preBlurDp, 0.0001f)
    assertEquals(6.5f, smallDark.fillBlurDp, 0.0001f)
    assertEquals(0.9f, smallDark.fillDarken, 0.0001f)
    assertEquals(0f, smallDark.fillLighten, 0.0001f)
    assertEquals(0.46f, smallDark.maxLuma, 0.0001f)
    assertEquals(0f, smallDark.bleedOpacity, 0.0001f)
    assertEquals(-0.30f, smallDark.rimBias, 0.0001f)

    // 1-line (~64dp) and 2/3-line (~88-112dp) thread cards must keep identical luminance and zero bleed.
    val oneLineCard = quartzCoreRegular(sideDp = 64f, dark = true, density = 2f)
    val twoLineCard = quartzCoreRegular(sideDp = 96f, dark = true, density = 2f)
    val threeLineCard = quartzCoreRegular(sideDp = 116f, dark = true, density = 2f)
    assertEquals(oneLineCard.maxLuma, twoLineCard.maxLuma, 0.0001f)
    assertEquals(oneLineCard.maxLuma, threeLineCard.maxLuma, 0.0001f)
    assertEquals(oneLineCard.preBlurDp, twoLineCard.preBlurDp, 0.0001f)
    assertEquals(0f, twoLineCard.bleedOpacity, 0.0001f)
    assertEquals(0f, twoLineCard.ovalization, 0.0001f)
    assertEquals(
      quartzCoreClear(sideDp = 64f, density = 2f, dark = true).maxLuma,
      quartzCoreClear(sideDp = 112f, density = 2f, dark = true).maxLuma,
      0.0001f,
    )

    val largeDark = quartzCoreRegular(sideDp = 240f, dark = true, density = 3f)
    assertEquals(3.2f, largeDark.preBlurDp, 0.0001f)
    assertEquals(0.35f, largeDark.maxLuma, 0.0001f)
    assertEquals(0.80f, largeDark.bleedOpacity, 0.0001f)
    assertEquals(0.5f, largeDark.ovalization, 0.0001f)
    assertTrue(largeDark.fillDiskRadiusDp() > 5.5f)

    val smallLight = quartzCoreRegular(sideDp = 56f, dark = false, density = 3f)
    assertEquals(1.8f, smallLight.preBlurDp, 0.0001f)
    assertEquals(0f, smallLight.fillDarken, 0.0001f)
    assertEquals(0.9f, smallLight.fillLighten, 0.0001f)
    assertEquals(0.20f, smallLight.faceVeil, 0.0001f)
    assertEquals(0.94f, smallLight.maxLuma, 0.0001f)

    val clearDark = quartzCoreClear(sideDp = 56f, density = 3f, dark = true)
    assertEquals(0.75f, clearDark.preBlurDp, 0.0001f)
    assertEquals(0f, clearDark.fillNormal, 0.0001f)
    assertEquals(0.54f, clearDark.maxLuma, 0.0001f)
    assertEquals(0.02f, clearDark.faceBlack, 0.0001f)
    assertEquals(1.12f, clearDark.highlightGain, 0.0001f)
    assertEquals(0.135f, clearDark.highlightLift, 0.0001f)

    val clearLargeDark = quartzCoreClear(sideDp = 240f, density = 3f, dark = true)
    assertEquals(0.42f, clearLargeDark.maxLuma, 0.0001f)

    val clearLight = quartzCoreClear(sideDp = 56f, density = 3f, dark = false)
    assertEquals(0.95f, clearLight.maxLuma, 0.0001f)
    assertEquals(1.2667f, clearLight.highlightGain, 0.0001f)
    assertEquals(0.20f, clearLight.highlightLift, 0.0001f)

    val mid = resolveQuartzCoreRecipe(sideDp = 56f, dark = true, density = 3f, clarity = 0.5f)
    assertEquals(1.275f, mid.preBlurDp, 0.0001f)
    assertEquals(0.25f, mid.fillNormal, 0.0001f)
    assertEquals(0.50f, mid.maxLuma, 0.0001f)

    val liftedLens = quartzCoreLifted(sideDp = 52f, mode = QuartzCoreGlassMode.LIFTED_LENS, dark = true, density = 3f)
    assertEquals(0f, liftedLens.preBlurDp, 0.0001f)
    assertEquals(52f / 19f, liftedLens.fringe, 0.0001f)
    assertEquals(0f, liftedLens.ringOpacity, 0.0001f)

    val liftedKnob = quartzCoreLifted(sideDp = 30f, mode = QuartzCoreGlassMode.LIFTED_KNOB, dark = true, density = 3f)
    assertEquals(0f, liftedKnob.fringe, 0.0001f)
    assertEquals(0f, liftedKnob.ringOpacity, 0.0001f)

    // Tone and chromatic tint matrix checks.
    val identityTone = quartzCoreToneMatrix(white = 1f, black = 0f, saturation = 1f, veil = 0f)
    assertEquals(1f, identityTone[0], 0.0001f)
    assertEquals(0f, identityTone[3], 0.0001f)
    assertEquals(1f, identityTone[5], 0.0001f)
    assertEquals(1f, identityTone[10], 0.0001f)

    val blueTint = quartzCoreTintMatrix(red = 10f / 255f, green = 132f / 255f, blue = 255f / 255f, dark = true)
    assertTrue(blueTint[11] > blueTint[3])

    // Chromatic tint classifier rejects neutral grays/navies and accepts Apple blue/red.
    fun argb(a: Int, r: Int, g: Int, b: Int) = (a shl 24) or (r shl 16) or (g shl 8) or b
    assertFalse(isChromaticGlassTint(argb(204, 6, 10, 18)))
    assertFalse(isChromaticGlassTint(argb(180, 28, 28, 30)))
    assertFalse(isChromaticGlassTint(argb(180, 255, 255, 255)))
    assertEquals(0f, resolveChromaticGlassTintAmount(argb(204, 15, 23, 42)), 0.0001f)
    assertTrue(isChromaticGlassTint(argb(255, 10, 132, 255)))
    assertEquals(1f, resolveChromaticGlassTintAmount(argb(255, 10, 132, 255)), 0.0001f)
    assertTrue(isChromaticGlassTint(argb(230, 255, 69, 58)))
    assertEquals(1f, resolveChromaticGlassTintAmount(argb(230, 255, 69, 58)), 0.0001f)
    val softBlue = resolveChromaticGlassTintAmount(argb(76, 10, 132, 255))
    assertTrue(softBlue in 0.25f..0.45f)
  }

  @Test
  fun liveAnimatedBackdropBypassesPreBlurCacheAndOutputLayerThrashing() {
    assertTrue(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = false,
        hasLocalBackdrop = false,
        hasVeil = false,
        isMoving = false,
        blurRadiusPx = 6f,
        isLiveAnimated = false,
      ),
    )
    assertFalse(
      shouldUsePreBlurredWallpaper(
        hasWallpaper = true,
        hasContent = false,
        hasLocalBackdrop = false,
        hasVeil = false,
        isMoving = false,
        blurRadiusPx = 6f,
        isLiveAnimated = true,
      ),
    )
    assertTrue(
      shouldUpdateGlassOutputLayerInPlace(
        width = 360,
        sliceHeight = 120,
        hasRenderEffect = true,
        isStationaryDraw = true,
        effectMatches = true,
        sameGeometryAsCachedLens = true,
        elapsedSinceLastLensRecordMs = 500L,
        outputLayerActive = true,
        isLiveAnimated = false,
      ),
    )
    assertFalse(
      shouldUpdateGlassOutputLayerInPlace(
        width = 360,
        sliceHeight = 120,
        hasRenderEffect = true,
        isStationaryDraw = true,
        effectMatches = true,
        sameGeometryAsCachedLens = true,
        elapsedSinceLastLensRecordMs = 500L,
        outputLayerActive = true,
        isLiveAnimated = true,
      ),
    )
    assertFalse(
      shouldScheduleGlassOutputLayerPromotion(
        width = 360,
        sliceHeight = 120,
        hasRenderEffect = true,
        isStationaryDraw = false,
        outputLayerActive = false,
        isLiveAnimated = true,
      ),
    )
  }

  @Test
  fun tiltLightTracksRollPitchDisplayRotationAndDeadbandCleanly() {
    // Neutral upright handheld (~48 deg): Apple upper-left diagonal key light with quieter counter glint.
    val neutral = computeTiltLightState(gx = 0f, gy = 7.3f, gz = 6.5f, displayRotation = 0)
    assertTrue(neutral.lightX < -0.55f)
    assertTrue(neutral.lightY < -0.65f)
    assertEquals(1f, kotlin.math.hypot(neutral.lightX.toDouble(), neutral.lightY.toDouble()).toFloat(), 0.001f)
    assertTrue(neutral.primaryGain > neutral.counterGain)

    // Tilting left (+gx upward gravity): specular key light sweeps clockwise toward top-right (+X, -Y).
    val tiltedLeft = computeTiltLightState(gx = 6.8f, gy = 5.0f, gz = 5.0f, displayRotation = 0)
    assertTrue(tiltedLeft.lightX > 0.35f)
    assertTrue(tiltedLeft.lightY < -0.55f)

    // Tilting right (-gx upward gravity): specular key light wraps counterclockwise toward left bevel (-X).
    val tiltedRight = computeTiltLightState(gx = -4.5f, gy = 6.2f, gz = 6.0f, displayRotation = 0)
    assertTrue(tiltedRight.lightX < -0.80f)
    assertTrue(tiltedRight.lightY > neutral.lightY)

    // Flat on desk shifts luminous balance gently toward counter bevel while staying calm.
    val flat = computeTiltLightState(gx = 0f, gy = 0f, gz = 9.81f, displayRotation = 0)
    assertTrue(flat.counterGain > neutral.counterGain)
    assertTrue(flat.primaryGain < neutral.primaryGain)

    // Landscape 90 deg rotation remaps physical -gy -> screen +sx cleanly.
    val landscapeLeftTilt = computeTiltLightState(gx = 5.0f, gy = -6.8f, gz = 5.0f, displayRotation = 1)
    assertEquals(tiltedLeft.lightX, landscapeLeftTilt.lightX, 0.001f)
    assertEquals(tiltedLeft.lightY, landscapeLeftTilt.lightY, 0.001f)

    // Degenerate / NaN sensor inputs fall back to studio default.
    assertEquals(GlassTiltLightState.DEFAULT, computeTiltLightState(0f, 0f, 0f))
    assertEquals(GlassTiltLightState.DEFAULT, computeTiltLightState(Float.NaN, 7f, 6f))

    // Quantization deadband coalesces micro-jitter into identical states so idle phones sleep at 0 Hz.
    val a = quantizeTiltLightState(computeTiltLightState(gx = 0.01f, gy = 7.30f, gz = 6.50f))
    val b = quantizeTiltLightState(computeTiltLightState(gx = 0.012f, gy = 7.305f, gz = 6.498f))
    assertEquals(a, b)

    // dt-normalized gravity smoother converges monotonically without overshoot.
    val (sx, sy, sz) = smoothGravityVector(0f, 7f, 7f, 5f, 5f, 6f, 0.016f)
    assertTrue(sx > 0f && sx < 5f)
    assertTrue(sy < 7f && sy > 5f)
    assertTrue(sz < 7f && sz > 6f)

    // Hero chrome keeps live tilt specular rim; scrolling container cards stay cached at 0 Hz.
    assertTrue(shouldSubscribeGlassTiltLight(GlassSurfaceGroup.HEADER, false, GlassBackdropChannel.CONTENT))
    assertTrue(shouldSubscribeGlassTiltLight(GlassSurfaceGroup.CONTROLS, false, GlassBackdropChannel.WALLPAPER))
    assertFalse(shouldSubscribeGlassTiltLight(GlassSurfaceGroup.CONTAINERS, false, GlassBackdropChannel.WALLPAPER))
    assertFalse(shouldSubscribeGlassTiltLight(GlassSurfaceGroup.CONTROLS, true, GlassBackdropChannel.CONTENT))
    assertFalse(shouldSubscribeGlassTiltLight(GlassSurfaceGroup.HEADER, false, GlassBackdropChannel.NONE))
  }
}
