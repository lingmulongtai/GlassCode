package expo.modules.t3nativecontrols

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class T3DeviceMonitorTest {
  @Test
  fun parseProcMemInfoExtractsBytesCachedAndSwap() {
    val raw = """
      MemTotal:       12288000 kB
      MemFree:         1024000 kB
      MemAvailable:    5120000 kB
      Buffers:          128000 kB
      Cached:          2048000 kB
      SReclaimable:     256000 kB
      SwapTotal:       4096000 kB
      SwapFree:        3072000 kB
    """.trimIndent()
    val parsed = parseProcMemInfo(raw)
    assertNotNull(parsed)
    assertEquals(12288000L * 1024L, parsed!!.totalBytes)
    assertEquals(5120000L * 1024L, parsed.availableBytes)
    assertEquals(1024000L * 1024L, parsed.freeBytes)
    assertEquals((128000L + 2048000L + 256000L) * 1024L, parsed.cachedBytes)
    assertEquals(1024000L * 1024L, parsed.swapUsedBytes)
  }

  @Test
  fun parseProcStatAndComputeLoadHandlesTotalKernelAndCores() {
    val prev = parseProcStat(
      """
      cpu  100 0 50 350 0 0 0 0
      cpu0 50 0 25 175 0 0 0 0
      cpu1 50 0 25 175 0 0 0 0
      """.trimIndent(),
    )!!
    val curr = parseProcStat(
      """
      cpu  160 0 70 370 0 0 0 0
      cpu0 90 0 35 175 0 0 0 0
      cpu1 70 0 35 195 0 0 0 0
      """.trimIndent(),
    )!!
    val load = computeProcStatLoad(prev, curr)
    assertNotNull(load)
    // Aggregate delta: total=100, idle=20 -> 80% active, kernel=20 -> 20%
    assertEquals(80.0, load!!.totalPct, 0.1)
    assertEquals(20.0, load.kernelPct!!, 0.1)
    assertEquals(2, load.corePcts.size)
    // cpu0: dTotal=50, dIdle=0 -> 100%; cpu1: dTotal=50, dIdle=20 -> 60%
    assertEquals(100.0, load.corePcts[0], 0.1)
    assertEquals(60.0, load.corePcts[1], 0.1)
  }

  @Test
  fun computeBatteryWattsAndCurrentNormalizeUnitsAndSign() {
    // 4000 mV * 1,500,000 uA = 6.0 W discharging -> -6.0
    assertEquals(-6.0, computeBatteryWatts(4000, -1_500_000, charging = false)!!, 0.01)
    // 4200 mV * 3,000,000 uA = 12.6 W charging -> +12.6
    assertEquals(12.6, computeBatteryWatts(4200, 3_000_000, charging = true)!!, 0.01)
    // Milliamp reporting OEM: 4000 mV * 500 mA = 2.0 W
    assertEquals(-2.0, computeBatteryWatts(4000, 500, charging = false)!!, 0.01)
    assertNull(computeBatteryWatts(0, 1_000_000, charging = false))
    assertNull(computeBatteryWatts(4000, 0, charging = false))

    assertEquals(-1500.0, normalizeBatteryCurrentMa(-1_500_000, charging = false)!!, 0.01)
    assertEquals(3000.0, normalizeBatteryCurrentMa(3_000_000, charging = true)!!, 0.01)
    assertEquals(-450.0, normalizeBatteryCurrentMa(450, charging = false)!!, 0.01)
    assertNull(normalizeBatteryCurrentMa(0, charging = false))
  }

  @Test
  fun parseThermalZonesNormalizesUnitsClassifiesAndFiltersSentinels() {
    val snapshot = parseThermalZones(
      listOf(
        "cpu-0-0-usr" to "46500",
        "cpu-1-0-usr" to "51200",
        "gpuss-0-usr" to "44000",
        "xo-therm" to "360",
        "battery" to "34",
        "dummy-zero" to "0",
        "bad-sentinel" to "-273000",
        "too-hot" to "260000",
      ),
    )
    assertEquals(51.2, snapshot.cpuTempC!!, 0.05)
    assertEquals(44.0, snapshot.gpuTempC!!, 0.05)
    assertEquals(36.0, snapshot.skinTempC!!, 0.05)
    assertEquals(34.0, snapshot.batteryTempC!!, 0.05)
    assertEquals(5, snapshot.sensors.size)
    assertEquals("cpu", snapshot.sensors[0].category)
    assertEquals(51.2, snapshot.sensors[0].tempC, 0.05)
  }

  @Test
  fun computeThermalHeadroomPercentMapsRangeCleanly() {
    assertEquals(100.0, computeThermalHeadroomPercent(0.0f)!!, 0.1)
    assertEquals(65.0, computeThermalHeadroomPercent(0.35f)!!, 0.1)
    assertEquals(0.0, computeThermalHeadroomPercent(1.0f)!!, 0.1)
    assertEquals(0.0, computeThermalHeadroomPercent(1.25f)!!, 0.1)
    assertNull(computeThermalHeadroomPercent(Float.NaN))
    assertNull(computeThermalHeadroomPercent(-0.1f))
  }

  @Test
  fun parseProcLoadAvgExtractsThreeWindows() {
    val parsed = parseProcLoadAvg("1.42 1.18 0.95 2/412 12345\n")
    assertNotNull(parsed)
    assertEquals(1.42, parsed!!.load1m, 0.001)
    assertEquals(1.18, parsed.load5m, 0.001)
    assertEquals(0.95, parsed.load15m, 0.001)
    assertNull(parseProcLoadAvg("not-valid"))
  }

  @Test
  fun parseAdrenoGpuBusyAndFreqNormalizeCorrectly() {
    assertEquals(42.5, parseAdrenoGpuBusy("  425000  1000000\n")!!, 0.1)
    assertNull(parseAdrenoGpuBusy("100 0"))
    assertNull(parseAdrenoGpuBusy("bad"))

    assertEquals(38.0, parseGpuPercentage("38 %")!!, 0.1)
    assertEquals(587.0, normalizeFreqMhz(587_000_000L)!!, 0.1)
    assertEquals(587.0, normalizeFreqMhz(587_000L)!!, 0.1)
    assertEquals(587.0, normalizeFreqMhz(587L)!!, 0.1)
    assertNull(normalizeFreqMhz(0L))
  }

  @Test
  fun historyNdjsonRoundTripsAndCompactsRingBuffer() {
    val base = 1_700_000_000_000L
    val p1 = DeviceHistoryPoint(
      t = base,
      cpu = 28.4,
      mem = 56.2,
      gpu = 12.0,
      cpuTemp = 43.5,
      gpuTemp = 39.2,
      batteryPct = 82.0,
      batteryTemp = 34.1,
      read = 0L,
      write = 0L,
      down = 420_000L,
      up = 85_000L,
    )
    val p2 = DeviceHistoryPoint(
      t = base + 5_000L,
      cpu = 31.0,
      mem = 57.0,
    )
    val p3 = DeviceHistoryPoint(
      t = base + 15_000L,
      cpu = 45.0,
      mem = 58.0,
      cpuTemp = 45.0,
    )
    val raw = serializeDeviceHistoryNdjson(listOf(p3, p1, p2)) + "{corrupted line\n"
    val parsed = parseDeviceHistoryNdjson(raw)
    assertEquals(3, parsed.size)

    // Compaction sorts by t and drops p2 (only 5 s after p1 < 15 s minIntervalMs).
    val compacted = compactDeviceHistoryPoints(parsed, maxPoints = 2000, minIntervalMs = 15_000L)
    assertEquals(2, compacted.size)
    assertEquals(base, compacted[0].t)
    assertEquals(28.4, compacted[0].cpu, 0.05)
    assertEquals(43.5, compacted[0].cpuTemp!!, 0.05)
    assertEquals(39.2, compacted[0].gpuTemp!!, 0.05)
    assertEquals(420_000L, compacted[0].down)
    assertEquals(base + 15_000L, compacted[1].t)

    // Cap to maxPoints keeps the newest entries.
    val many = (0 until 25).map { idx ->
      DeviceHistoryPoint(t = base + idx * 15_000L, cpu = idx.toDouble(), mem = 50.0)
    }
    val capped = compactDeviceHistoryPoints(many, maxPoints = 10, minIntervalMs = 15_000L)
    assertEquals(10, capped.size)
    assertEquals(base + 15 * 15_000L, capped.first().t)
    assertEquals(base + 24 * 15_000L, capped.last().t)
  }

  @Test
  fun backgroundPackageAndSafeCacheFiltersProtectSystemAndActiveFiles() {
    val targets = filterKillableBackgroundPackages(
      candidatePackages = listOf(
        "com.t3tools.glasscode",
        "com.android.systemui",
        "com.google.android.inputmethod.latin",
        "com.android.providers.media",
        "com.spotify.music",
        "com.spotify.music",
        "com.discord",
      ),
      selfPackage = "com.t3tools.glasscode",
    )
    assertEquals(listOf("com.spotify.music", "com.discord"), targets)

    assertTrue(isSafeTempCacheEntry("image_manager_disk_cache", isDirectory = true, ageMs = 0L))
    assertFalse(isSafeTempCacheEntry("voice-drafts", isDirectory = true, ageMs = 999_999L))
    assertTrue(isSafeTempCacheEntry("download.tmp", isDirectory = false, ageMs = 120_000L))
    assertFalse(isSafeTempCacheEntry("active.tmp", isDirectory = false, ageMs = 5_000L))
    assertFalse(isSafeTempCacheEntry("important.json", isDirectory = false, ageMs = 999_999L))
  }
}
