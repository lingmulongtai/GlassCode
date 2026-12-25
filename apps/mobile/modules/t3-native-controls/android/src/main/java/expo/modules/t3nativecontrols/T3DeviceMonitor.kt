package expo.modules.t3nativecontrols

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.os.BatteryManager
import android.os.Build
import android.os.Debug
import android.os.Environment
import android.os.PowerManager
import android.os.Process
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import java.io.File
import java.net.Inet4Address
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal data class ProcMemInfoParsed(
  val totalBytes: Long,
  val availableBytes: Long?,
  val freeBytes: Long?,
  val cachedBytes: Long?,
  val swapUsedBytes: Long?,
)

internal data class ProcStatCpuTicks(
  val total: Long,
  val idle: Long,
  val kernel: Long,
)

internal data class ProcStatSnapshot(
  val aggregate: ProcStatCpuTicks,
  val cores: List<ProcStatCpuTicks>,
)

internal data class CpuLoadComputation(
  val totalPct: Double,
  val kernelPct: Double?,
  val corePcts: List<Double>,
)

internal class T3DeviceMonitor {
  private val lock = Any()
  private var prevProcStat: ProcStatSnapshot? = null
  private var prevProcCpuMs: Long = -1L
  private var prevWallMs: Long = -1L
  private var prevRxBytes: Long = -1L
  private var prevTxBytes: Long = -1L
  private var prevNetMs: Long = -1L

  fun readSample(context: Context): Map<String, Any?> {
    val startNs = System.nanoTime()
    val nowMs = System.currentTimeMillis()
    val coreCount = max(1, Runtime.getRuntime().availableProcessors())

    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    val memInfo = ActivityManager.MemoryInfo()
    am?.getMemoryInfo(memInfo)
    val procMem = runCatching { parseProcMemInfo(File("/proc/meminfo").readText()) }.getOrNull()

    val memTotal = max(memInfo.totalMem, procMem?.totalBytes ?: 0L)
    val memAvailable = procMem?.availableBytes ?: memInfo.availMem.coerceAtMost(memTotal)
    val memUsed = max(0L, memTotal - memAvailable)
    val memFree = procMem?.freeBytes?.coerceAtMost(memAvailable)
    val memCached = procMem?.cachedBytes
    val memSwapUsed = procMem?.swapUsedBytes

    val appMem = readAppMemoryBytes()
    val cpuReading = readCpuReading(coreCount, nowMs)
    val storage = readStorageBytes()
    val net = readNetworkSnapshot(context, nowMs)
    val battery = readBatterySnapshot(context)
    val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val thermalStatus = readThermalStatus(powerManager)
    val lowPowerMode = powerManager?.isPowerSaveMode == true

    val hostName = readDeviceDisplayName(context)
    val osLabel = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"
    val cpuName = readCpuName()
    val uptimeSec = (SystemClock.elapsedRealtime() / 1000L).toDouble()
    val sampleMs = max(1L, (System.nanoTime() - startNs) / 1_000_000L).toDouble()

    val sampleMap = linkedMapOf<String, Any?>(
      "v" to 7,
      "t" to nowMs.toDouble(),
      "static" to linkedMapOf<String, Any?>(
        "host" to hostName,
        "os" to osLabel,
        "cpuName" to cpuName,
        "cores" to coreCount,
        "threads" to coreCount,
        "memTotal" to memTotal.toDouble(),
        "baseMhz" to cpuReading.maxMhz,
      ),
      "uptime" to uptimeSec,
      "processes" to 1,
      "cpu" to linkedMapOf<String, Any?>(
        "total" to cpuReading.totalPct,
        "cores" to cpuReading.corePcts,
        "mhz" to cpuReading.currentMhz,
        "kernel" to cpuReading.kernelPct,
        "temp" to battery.tempC,
      ),
      "mem" to linkedMapOf<String, Any?>(
        "used" to memUsed.toDouble(),
        "total" to memTotal.toDouble(),
        "available" to memAvailable.toDouble(),
        "cached" to memCached?.toDouble(),
        "free" to memFree?.toDouble(),
        "swapUsed" to memSwapUsed?.toDouble(),
      ),
      "disk" to linkedMapOf<String, Any?>(
        "read" to 0.0,
        "write" to 0.0,
        "active" to 0.0,
        "volumes" to listOf(
          linkedMapOf<String, Any?>(
            "name" to "Internal",
            "label" to "Storage",
            "size" to storage.first.toDouble(),
            "free" to storage.second.toDouble(),
          ),
        ),
      ),
      "net" to linkedMapOf<String, Any?>(
        "down" to net.downBps,
        "up" to net.upBps,
        "adapters" to net.adapters,
      ),
      "gpu" to null,
      "battery" to battery.map,
      "top" to emptyList<Any>(),
      "sampleMs" to sampleMs,
    )

    val extraMap = linkedMapOf<String, Any?>(
      "appMemoryBytes" to appMem.totalPssBytes?.toDouble(),
      "appNativeHeapBytes" to appMem.nativePssBytes?.toDouble(),
      "appManagedHeapBytes" to appMem.dalvikPssBytes?.toDouble(),
      "thermalStatus" to thermalStatus,
      "batteryTempC" to battery.tempC,
      "lowMemory" to memInfo.lowMemory,
      "lowPowerMode" to lowPowerMode,
      "cpuLoadSource" to cpuReading.source,
    )

    return linkedMapOf(
      "sample" to sampleMap,
      "extra" to extraMap,
    )
  }

  fun readMemorySnapshot(context: Context): MemoryTrimPoint {
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    val memInfo = ActivityManager.MemoryInfo()
    am?.getMemoryInfo(memInfo)
    val procMem = runCatching { parseProcMemInfo(File("/proc/meminfo").readText()) }.getOrNull()
    val total = max(memInfo.totalMem, procMem?.totalBytes ?: 0L)
    val available = procMem?.availableBytes ?: memInfo.availMem.coerceAtMost(total)
    val appMem = readAppMemoryBytes()
    return MemoryTrimPoint(
      availableBytes = available,
      appPssBytes = appMem.totalPssBytes,
    )
  }

  fun performNativeMemoryTrim(context: Context): Map<String, Any?> {
    val before = readMemorySnapshot(context)
    runCatching { Runtime.getRuntime().gc() }
    runCatching { System.runFinalization() }
    runCatching { System.gc() }
    try {
      Thread.sleep(120L)
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
    }
    runCatching { System.gc() }
    val after = readMemorySnapshot(context)
    val availableDelta = after.availableBytes - before.availableBytes
    val reclaimedApp =
      if (before.appPssBytes != null && after.appPssBytes != null) {
        max(0L, before.appPssBytes - after.appPssBytes)
      } else {
        0L
      }
    return linkedMapOf(
      "beforeAvailableBytes" to before.availableBytes.toDouble(),
      "afterAvailableBytes" to after.availableBytes.toDouble(),
      "availableDeltaBytes" to availableDelta.toDouble(),
      "beforeAppBytes" to before.appPssBytes?.toDouble(),
      "afterAppBytes" to after.appPssBytes?.toDouble(),
      "reclaimedAppBytes" to reclaimedApp.toDouble(),
    )
  }

  internal data class MemoryTrimPoint(
    val availableBytes: Long,
    val appPssBytes: Long?,
  )

  private data class AppMemoryBreakdown(
    val totalPssBytes: Long?,
    val nativePssBytes: Long?,
    val dalvikPssBytes: Long?,
  )

  private fun readAppMemoryBytes(): AppMemoryBreakdown {
    return runCatching {
      val info = Debug.MemoryInfo()
      Debug.getMemoryInfo(info)
      AppMemoryBreakdown(
        totalPssBytes = info.totalPss.toLong() * 1024L,
        nativePssBytes = info.nativePss.toLong() * 1024L,
        dalvikPssBytes = info.dalvikPss.toLong() * 1024L,
      )
    }.getOrElse {
      val rt = Runtime.getRuntime()
      val used = max(0L, rt.totalMemory() - rt.freeMemory())
      AppMemoryBreakdown(totalPssBytes = used, nativePssBytes = null, dalvikPssBytes = used)
    }
  }

  private data class CpuReading(
    val totalPct: Double,
    val kernelPct: Double?,
    val corePcts: List<Double>,
    val currentMhz: Double,
    val maxMhz: Double?,
    val source: String,
  )

  private fun readCpuReading(coreCount: Int, nowMs: Long): CpuReading {
    val freqKhzList = readCoreFrequenciesKhz(coreCount)
    val maxKhzList = readCoreMaxFrequenciesKhz(coreCount)
    val validCurKhz = freqKhzList.filter { it > 0L }
    val validMaxKhz = maxKhzList.filter { it > 0L }
    val currentMhz = if (validCurKhz.isNotEmpty()) validCurKhz.average() / 1000.0 else 0.0
    val maxMhz = if (validMaxKhz.isNotEmpty()) validMaxKhz.max().toDouble() / 1000.0 else null

    // 1. Try /proc/stat for true system-wide CPU utilization (available on some kernels/builds).
    val procStat = runCatching { parseProcStat(File("/proc/stat").readText()) }.getOrNull()
    if (procStat != null) {
      val prev = synchronized(lock) {
        val old = prevProcStat
        prevProcStat = procStat
        old
      }
      val computed = if (prev != null) computeProcStatLoad(prev, procStat) else null
      if (computed != null) {
        return CpuReading(
          totalPct = computed.totalPct,
          kernelPct = computed.kernelPct,
          corePcts = computed.corePcts,
          currentMhz = currentMhz,
          maxMhz = maxMhz,
          source = "system",
        )
      }
    }

    // 2. Fall back to per-core CPU frequency scaling ratio (works on modern Android without SELinux denial).
    if (validCurKhz.isNotEmpty() && validMaxKhz.isNotEmpty()) {
      val coreRatios = List(coreCount) { idx ->
        val cur = freqKhzList.getOrElse(idx) { 0L }
        val maxVal = maxKhzList.getOrElse(idx) { 0L }
        if (cur > 0L && maxVal > 0L) {
          clampPct((cur.toDouble() / maxVal.toDouble()) * 100.0)
        } else {
          0.0
        }
      }
      val avgRatio = coreRatios.average()
      return CpuReading(
        totalPct = clampPct(avgRatio),
        kernelPct = null,
        corePcts = coreRatios,
        currentMhz = currentMhz,
        maxMhz = maxMhz,
        source = "frequency",
      )
    }

    // 3. Final fallback: GlassCode process CPU usage over elapsed wall time.
    val procCpuMs = Process.getElapsedCpuTime()
    val pct = synchronized(lock) {
      val result =
        if (prevProcCpuMs >= 0L && prevWallMs > 0L && nowMs > prevWallMs) {
          val deltaCpu = max(0L, procCpuMs - prevProcCpuMs).toDouble()
          val deltaWall = (nowMs - prevWallMs).toDouble()
          clampPct((deltaCpu / (deltaWall * coreCount)) * 100.0)
        } else {
          0.0
        }
      prevProcCpuMs = procCpuMs
      prevWallMs = nowMs
      result
    }
    return CpuReading(
      totalPct = pct,
      kernelPct = null,
      corePcts = List(coreCount) { pct },
      currentMhz = currentMhz,
      maxMhz = maxMhz,
      source = "process",
    )
  }

  private fun readCoreFrequenciesKhz(coreCount: Int): List<Long> =
    List(coreCount) { idx ->
      readLongFile("/sys/devices/system/cpu/cpu$idx/cpufreq/scaling_cur_freq") ?: 0L
    }

  private fun readCoreMaxFrequenciesKhz(coreCount: Int): List<Long> =
    List(coreCount) { idx ->
      readLongFile("/sys/devices/system/cpu/cpu$idx/cpufreq/cpuinfo_max_freq")
        ?: readLongFile("/sys/devices/system/cpu/cpu$idx/cpufreq/scaling_max_freq")
        ?: 0L
    }

  private fun readLongFile(path: String): Long? =
    runCatching { File(path).readText().trim().toLongOrNull() }.getOrNull()

  private fun readStorageBytes(): Pair<Long, Long> {
    return runCatching {
      val stat = StatFs(Environment.getDataDirectory().path)
      stat.totalBytes to stat.availableBytes
    }.getOrDefault(0L to 0L)
  }

  private data class NetworkSnapshot(
    val downBps: Double,
    val upBps: Double,
    val adapters: List<Map<String, Any?>>,
  )

  private fun readNetworkSnapshot(context: Context, nowMs: Long): NetworkSnapshot {
    val rx = TrafficStats.getTotalRxBytes()
    val tx = TrafficStats.getTotalTxBytes()
    var downBps = 0.0
    var upBps = 0.0
    synchronized(lock) {
      if (
        rx != TrafficStats.UNSUPPORTED.toLong() &&
        tx != TrafficStats.UNSUPPORTED.toLong() &&
        prevNetMs > 0L &&
        nowMs > prevNetMs &&
        prevRxBytes >= 0L &&
        prevTxBytes >= 0L
      ) {
        val dtSec = (nowMs - prevNetMs) / 1000.0
        if (dtSec > 0.0) {
          downBps = max(0L, rx - prevRxBytes) / dtSec
          upBps = max(0L, tx - prevTxBytes) / dtSec
        }
      }
      if (rx != TrafficStats.UNSUPPORTED.toLong() && tx != TrafficStats.UNSUPPORTED.toLong()) {
        prevRxBytes = rx
        prevTxBytes = tx
        prevNetMs = nowMs
      }
    }

    val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    val active = runCatching { cm?.activeNetwork }.getOrNull()
    val caps = active?.let { runCatching { cm?.getNetworkCapabilities(it) }.getOrNull() }
    val linkProps = active?.let { runCatching { cm?.getLinkProperties(it) }.getOrNull() }
    val ipv4 = linkProps?.linkAddresses
      ?.map { it.address }
      ?.firstOrNull { it is Inet4Address && !it.isLoopbackAddress }
      ?.hostAddress

    val kind = when {
      caps == null -> "other"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "virtual"
      else -> "other"
    }
    val name = when {
      caps == null -> "Network"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
      else -> linkProps?.interfaceName ?: "Network"
    }
    val linkKbps = caps?.linkDownstreamBandwidthKbps ?: 0
    val linkMbps: Double? = if (linkKbps > 0) (linkKbps / 1000.0) else null

    val adapter = linkedMapOf<String, Any?>(
      "id" to (linkProps?.interfaceName ?: kind),
      "name" to name,
      "kind" to kind,
      "linkMbps" to linkMbps,
      "ipv4" to ipv4,
      "down" to downBps,
      "up" to upBps,
    )
    return NetworkSnapshot(downBps = downBps, upBps = upBps, adapters = listOf(adapter))
  }

  private data class BatterySnapshot(
    val map: Map<String, Any?>?,
    val tempC: Double?,
  )

  private fun readBatterySnapshot(context: Context): BatterySnapshot {
    val intent = runCatching {
      context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    }.getOrNull() ?: return BatterySnapshot(null, null)

    val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
    if (level < 0 || scale <= 0) return BatterySnapshot(null, null)

    val percent = clampPct((level.toDouble() / scale.toDouble()) * 100.0)
    val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
    val charging =
      status == BatteryManager.BATTERY_STATUS_CHARGING ||
        status == BatteryManager.BATTERY_STATUS_FULL
    val rawTemp = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
    val tempC = if (rawTemp > -400 && rawTemp < 1500) rawTemp / 10.0 else null
    val voltageMv = intent.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0)

    val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val watts = computeBatteryWatts(
      voltageMv = voltageMv,
      rawCurrentNow = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW) ?: Int.MIN_VALUE,
      charging = charging,
    )

    val map = linkedMapOf<String, Any?>(
      "percent" to percent,
      "charging" to charging,
      "watts" to watts,
    )
    return BatterySnapshot(map = map, tempC = tempC)
  }

  private fun readThermalStatus(pm: PowerManager?): String? {
    if (pm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
    return when (pm.currentThermalStatus) {
      PowerManager.THERMAL_STATUS_NONE -> "nominal"
      PowerManager.THERMAL_STATUS_LIGHT -> "fair"
      PowerManager.THERMAL_STATUS_MODERATE -> "serious"
      PowerManager.THERMAL_STATUS_SEVERE,
      PowerManager.THERMAL_STATUS_CRITICAL,
      PowerManager.THERMAL_STATUS_EMERGENCY,
      PowerManager.THERMAL_STATUS_SHUTDOWN,
      -> "critical"
      else -> null
    }
  }

  private fun readDeviceDisplayName(context: Context): String {
    val globalName = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1) {
      runCatching {
        Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)
      }.getOrNull()?.trim()
    } else {
      null
    }
    if (!globalName.isNullOrEmpty()) return globalName
    val manufacturer = Build.MANUFACTURER.orEmpty().trim()
    val model = Build.MODEL.orEmpty().trim()
    return when {
      model.isEmpty() -> manufacturer.ifEmpty { "Android" }
      manufacturer.isEmpty() || model.startsWith(manufacturer, ignoreCase = true) -> model
      else -> "${manufacturer.replaceFirstChar { it.uppercaseChar() }} $model"
    }
  }

  private fun readCpuName(): String {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val socModel = Build.SOC_MODEL.orEmpty().trim()
      val socMfr = Build.SOC_MANUFACTURER.orEmpty().trim()
      if (socModel.isNotEmpty() && !socModel.equals("unknown", ignoreCase = true)) {
        return if (
          socMfr.isNotEmpty() &&
          !socMfr.equals("unknown", ignoreCase = true) &&
          !socModel.startsWith(socMfr, ignoreCase = true)
        ) {
          "$socMfr $socModel"
        } else {
          socModel
        }
      }
    }
    val hw = Build.HARDWARE.orEmpty().trim()
    val abi = Build.SUPPORTED_ABIS.firstOrNull().orEmpty()
    return listOf(hw, abi).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { "ARM CPU" }
  }
}

internal fun clampPct(value: Double): Double =
  if (value.isFinite()) min(100.0, max(0.0, (value * 10.0).roundToInt() / 10.0)) else 0.0

internal fun computeBatteryWatts(voltageMv: Int, rawCurrentNow: Int, charging: Boolean): Double? {
  if (voltageMv <= 0 || rawCurrentNow == Int.MIN_VALUE || rawCurrentNow == 0) return null
  val absRaw = abs(rawCurrentNow.toDouble())
  // Android OEMs mostly report microamperes, though a few report milliamperes.
  val amps = if (absRaw >= 10_000.0) absRaw / 1_000_000.0 else absRaw / 1_000.0
  val volts = voltageMv / 1000.0
  val magnitude = volts * amps
  if (!magnitude.isFinite() || magnitude > 250.0) return null
  val rounded = (magnitude * 10.0).roundToInt() / 10.0
  return if (charging) rounded else -rounded
}

internal fun parseProcMemInfo(content: String): ProcMemInfoParsed? {
  var totalKb: Long? = null
  var availableKb: Long? = null
  var freeKb: Long? = null
  var buffersKb = 0L
  var cachedKb = 0L
  var reclaimableKb = 0L
  var swapTotalKb: Long? = null
  var swapFreeKb: Long? = null
  var sawCached = false

  for (line in content.lineSequence()) {
    val colon = line.indexOf(':')
    if (colon <= 0) continue
    val key = line.substring(0, colon).trim()
    val valueToken = line.substring(colon + 1).trim().substringBefore(' ')
    val kb = valueToken.toLongOrNull() ?: continue
    when (key) {
      "MemTotal" -> totalKb = kb
      "MemAvailable" -> availableKb = kb
      "MemFree" -> freeKb = kb
      "Buffers" -> {
        buffersKb = kb
        sawCached = true
      }
      "Cached" -> {
        cachedKb = kb
        sawCached = true
      }
      "SReclaimable" -> {
        reclaimableKb = kb
        sawCached = true
      }
      "SwapTotal" -> swapTotalKb = kb
      "SwapFree" -> swapFreeKb = kb
    }
  }
  val total = totalKb ?: return null
  val swapUsed =
    if (swapTotalKb != null && swapFreeKb != null && swapTotalKb > 0L) {
      max(0L, swapTotalKb - swapFreeKb) * 1024L
    } else {
      null
    }
  return ProcMemInfoParsed(
    totalBytes = total * 1024L,
    availableBytes = availableKb?.times(1024L),
    freeBytes = freeKb?.times(1024L),
    cachedBytes = if (sawCached) (buffersKb + cachedKb + reclaimableKb) * 1024L else null,
    swapUsedBytes = swapUsed,
  )
}

internal fun parseProcStat(content: String): ProcStatSnapshot? {
  var aggregate: ProcStatCpuTicks? = null
  val cores = mutableListOf<ProcStatCpuTicks>()
  for (line in content.lineSequence()) {
    if (!line.startsWith("cpu")) continue
    val parts = line.trim().split(Regex("\\s+"))
    if (parts.size < 5) continue
    val label = parts[0]
    val nums = parts.drop(1).mapNotNull { it.toLongOrNull() }
    if (nums.size < 4) continue
    val user = nums[0]
    val nice = nums[1]
    val system = nums[2]
    val idle = nums[3]
    val iowait = nums.getOrElse(4) { 0L }
    val irq = nums.getOrElse(5) { 0L }
    val softirq = nums.getOrElse(6) { 0L }
    val steal = nums.getOrElse(7) { 0L }
    val total = user + nice + system + idle + iowait + irq + softirq + steal
    val ticks = ProcStatCpuTicks(
      total = total,
      idle = idle + iowait,
      kernel = system + irq + softirq,
    )
    if (label == "cpu") {
      aggregate = ticks
    } else if (label.length > 3 && label.substring(3).all { it.isDigit() }) {
      cores.add(ticks)
    }
  }
  val agg = aggregate ?: return null
  return ProcStatSnapshot(aggregate = agg, cores = cores)
}

internal fun computeProcStatLoad(
  prev: ProcStatSnapshot,
  curr: ProcStatSnapshot,
): CpuLoadComputation? {
  val dTotal = curr.aggregate.total - prev.aggregate.total
  if (dTotal <= 0L) return null
  val dIdle = max(0L, curr.aggregate.idle - prev.aggregate.idle)
  val dKernel = max(0L, curr.aggregate.kernel - prev.aggregate.kernel)
  val totalPct = clampPct(((dTotal - dIdle).toDouble() / dTotal.toDouble()) * 100.0)
  val kernelPct = clampPct((dKernel.toDouble() / dTotal.toDouble()) * 100.0)
  val count = min(prev.cores.size, curr.cores.size)
  val corePcts = List(count) { i ->
    val cdTotal = curr.cores[i].total - prev.cores[i].total
    if (cdTotal <= 0L) {
      0.0
    } else {
      val cdIdle = max(0L, curr.cores[i].idle - prev.cores[i].idle)
      clampPct(((cdTotal - cdIdle).toDouble() / cdTotal.toDouble()) * 100.0)
    }
  }
  return CpuLoadComputation(
    totalPct = totalPct,
    kernelPct = kernelPct,
    corePcts = corePcts,
  )
}
