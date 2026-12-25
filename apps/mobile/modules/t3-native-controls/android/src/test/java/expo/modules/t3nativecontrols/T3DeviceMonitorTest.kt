package expo.modules.t3nativecontrols

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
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
  fun computeBatteryWattsNormalizesMicroampsMilliampsAndSign() {
    // 4000 mV * 1,500,000 uA = 6.0 W discharging -> -6.0
    assertEquals(-6.0, computeBatteryWatts(4000, -1_500_000, charging = false)!!, 0.01)
    // 4200 mV * 3,000,000 uA = 12.6 W charging -> +12.6
    assertEquals(12.6, computeBatteryWatts(4200, 3_000_000, charging = true)!!, 0.01)
    // Milliamp reporting OEM: 4000 mV * 500 mA = 2.0 W
    assertEquals(-2.0, computeBatteryWatts(4000, 500, charging = false)!!, 0.01)
    assertNull(computeBatteryWatts(0, 1_000_000, charging = false))
    assertNull(computeBatteryWatts(4000, 0, charging = false))
  }
}
