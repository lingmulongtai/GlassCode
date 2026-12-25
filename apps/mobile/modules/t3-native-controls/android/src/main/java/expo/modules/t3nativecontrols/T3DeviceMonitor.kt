package expo.modules.t3nativecontrols

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.BatteryManager
import android.os.Build
import android.os.Debug
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import android.os.StatFs
import android.os.SystemClock
import android.provider.Settings
import java.io.File
import java.io.FileFilter
import java.net.Inet4Address
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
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

internal data class ProcLoadAvgParsed(
  val load1m: Double,
  val load5m: Double,
  val load15m: Double,
)

internal data class ThermalZoneReading(
  val name: String,
  val category: String,
  val tempC: Double,
) {
  fun toMap(): Map<String, Any?> = linkedMapOf(
    "name" to name,
    "category" to category,
    "tempC" to tempC,
  )
}

internal data class ParsedThermalSnapshot(
  val cpuTempC: Double?,
  val gpuTempC: Double?,
  val skinTempC: Double?,
  val batteryTempC: Double?,
  val sensors: List<ThermalZoneReading>,
)

private const val THERMAL_HEADROOM_MIN_INTERVAL_MS = 11_000L
private const val CACHE_SCAN_INTERVAL_MS = 10_000L
private const val MAX_THERMAL_ZONES_TO_SCAN = 128
private const val MAX_REPORTED_THERMAL_SENSORS = 8
private const val TEMP_FILE_MIN_AGE_MS = 60_000L

private val SAFE_CACHE_DIR_NAMES = setOf(
  "image_manager_disk_cache",
  "image_cache",
  "http-cache",
  "okhttp-cache",
  "coil_cache",
  "fresco_cache",
  "expo-image-cache",
  "webview_cache",
)

private val SAFE_TEMP_FILE_EXTENSIONS = setOf(".tmp", ".temp", ".bak")

private val PROTECTED_BACKGROUND_PACKAGES = setOf(
  "android",
  "com.android.systemui",
  "com.android.phone",
  "com.android.settings",
  "com.android.gms",
  "com.google.android.gms",
  "com.google.android.gsf",
  "com.google.android.apps.nexuslauncher",
  "com.sec.android.app.launcher",
  "com.miui.home",
  "com.samsung.android.honeyboard",
)

private val PROTECTED_BACKGROUND_PREFIXES = listOf(
  "com.android.launcher",
  "com.android.inputmethod",
  "com.google.android.inputmethod",
  "com.android.providers.",
)

internal class T3DeviceMonitor {
  private val lock = Any()
  private var prevProcStat: ProcStatSnapshot? = null
  private var prevProcCpuMs: Long = -1L
  private var prevWallMs: Long = -1L
  private var prevRxBytes: Long = -1L
  private var prevTxBytes: Long = -1L
  private var prevNetMs: Long = -1L
  private var lastThermalHeadroom: Double? = null
  private var lastThermalHeadroomAtMs: Long = Long.MIN_VALUE
  private var cachedAppCacheBytes: Long? = null
  private var lastCacheScanAtMs: Long = Long.MIN_VALUE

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
    val appCacheBytes = readAppCacheBytesCached(context, nowMs)
    val runningProcessCount = runCatching { am?.runningAppProcesses?.size }.getOrNull()

    val cpuReading = readCpuReading(coreCount, nowMs)
    val loadAvg = runCatching { parseProcLoadAvg(File("/proc/loadavg").readText()) }.getOrNull()
    val cpuGovernor = readTrimmedTextFile("/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor")
    val cpuAbi = Build.SUPPORTED_ABIS.firstOrNull()?.takeIf { it.isNotBlank() }

    val storage = readStorageBytes()
    val net = readNetworkSnapshot(context, nowMs)
    val battery = readBatterySnapshot(context)
    val thermalZones = readThermalZones()
    val gpuReading = readGpuSnapshot(thermalZones.gpuTempC)

    val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val thermalStatus = readThermalStatus(powerManager)
    val thermalHeadroom = readThermalHeadroomCached(powerManager, nowMs)
    val lowPowerMode = powerManager?.isPowerSaveMode == true

    val effectiveBatteryTempC = battery.tempC ?: thermalZones.batteryTempC
    val effectiveCpuTempC = thermalZones.cpuTempC ?: effectiveBatteryTempC
    val cpuTempSource = when {
      thermalZones.cpuTempC != null -> "sensor"
      effectiveBatteryTempC != null -> "battery"
      else -> null
    }

    val reportedSensors = buildReportedThermalSensors(thermalZones.sensors, effectiveBatteryTempC)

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
      "processes" to (runningProcessCount ?: 1),
      "cpu" to linkedMapOf<String, Any?>(
        "total" to cpuReading.totalPct,
        "cores" to cpuReading.corePcts,
        "mhz" to cpuReading.currentMhz,
        "kernel" to cpuReading.kernelPct,
        "temp" to effectiveCpuTempC,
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
      "gpu" to gpuReading?.toMap(),
      "battery" to battery.map,
      "top" to emptyList<Any>(),
      "sampleMs" to sampleMs,
    )

    val extraMap = linkedMapOf<String, Any?>(
      "appMemoryBytes" to appMem.totalPssBytes?.toDouble(),
      "appNativeHeapBytes" to appMem.nativePssBytes?.toDouble(),
      "appManagedHeapBytes" to appMem.dalvikPssBytes?.toDouble(),
      "appCacheBytes" to appCacheBytes?.toDouble(),
      "lowMemoryThresholdBytes" to memInfo.threshold.takeIf { it > 0L }?.toDouble(),
      "runningProcessCount" to runningProcessCount,
      "thermalStatus" to thermalStatus,
      "thermalHeadroom" to thermalHeadroom,
      "cpuTempC" to thermalZones.cpuTempC,
      "cpuTempSource" to cpuTempSource,
      "gpuTempC" to thermalZones.gpuTempC,
      "skinTempC" to thermalZones.skinTempC,
      "batteryTempC" to effectiveBatteryTempC,
      "thermalSensors" to reportedSensors.map { it.toMap() },
      "lowMemory" to memInfo.lowMemory,
      "lowPowerMode" to lowPowerMode,
      "cpuLoadSource" to cpuReading.source,
      "cpuGovernor" to cpuGovernor,
      "cpuAbi" to cpuAbi,
      "loadAvg1m" to loadAvg?.load1m,
      "loadAvg5m" to loadAvg?.load5m,
      "loadAvg15m" to loadAvg?.load15m,
      "batteryVoltageMv" to battery.voltageMv,
      "batteryCurrentMa" to battery.currentMa,
      "batteryChargeCounterMah" to battery.chargeCounterMah,
      "batteryHealth" to battery.healthLabel,
      "batteryPluggedSource" to battery.pluggedSource,
      "batteryTechnology" to battery.technology,
      "wifiRssiDbm" to net.wifiRssiDbm,
      "wifiFrequencyMhz" to net.wifiFrequencyMhz,
      "wifiLinkSpeedMbps" to net.wifiLinkSpeedMbps,
    )

    val memPct = if (memTotal > 0L) clampPct((memUsed.toDouble() / memTotal.toDouble()) * 100.0) else 0.0
    val historyPoint = DeviceHistoryPoint(
      t = nowMs,
      cpu = cpuReading.totalPct,
      mem = memPct,
      gpu = gpuReading?.util,
      cpuTemp = effectiveCpuTempC,
      gpuTemp = gpuReading?.tempC ?: thermalZones.gpuTempC,
      batteryPct = battery.percent,
      batteryTemp = effectiveBatteryTempC,
      read = 0L,
      write = 0L,
      down = max(0L, net.downBps.toLong()),
      up = max(0L, net.upBps.toLong()),
    )
    runCatching {
      T3DeviceMonitorHistory.appendPointIfDue(
        context = context,
        point = historyPoint,
        minIntervalMs = DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS,
      )
    }

    return linkedMapOf(
      "sample" to sampleMap,
      "extra" to extraMap,
    )
  }

  fun captureHistoryPoint(context: Context): DeviceHistoryPoint {
    val nowMs = System.currentTimeMillis()
    val coreCount = max(1, Runtime.getRuntime().availableProcessors())
    val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    val memInfo = ActivityManager.MemoryInfo()
    am?.getMemoryInfo(memInfo)
    val procMem = runCatching { parseProcMemInfo(File("/proc/meminfo").readText()) }.getOrNull()
    val memTotal = max(memInfo.totalMem, procMem?.totalBytes ?: 0L)
    val memAvailable = procMem?.availableBytes ?: memInfo.availMem.coerceAtMost(memTotal)
    val memUsed = max(0L, memTotal - memAvailable)
    val memPct = if (memTotal > 0L) clampPct((memUsed.toDouble() / memTotal.toDouble()) * 100.0) else 0.0

    val cpuReading = readCpuReading(coreCount, nowMs)
    val net = readNetworkSnapshot(context, nowMs)
    val battery = readBatterySnapshot(context)
    val thermalZones = readThermalZones()
    val gpuReading = readGpuSnapshot(thermalZones.gpuTempC)
    val effectiveBatteryTempC = battery.tempC ?: thermalZones.batteryTempC
    val effectiveCpuTempC = thermalZones.cpuTempC ?: effectiveBatteryTempC

    return DeviceHistoryPoint(
      t = nowMs,
      cpu = cpuReading.totalPct,
      mem = memPct,
      gpu = gpuReading?.util,
      cpuTemp = effectiveCpuTempC,
      gpuTemp = gpuReading?.tempC ?: thermalZones.gpuTempC,
      batteryPct = battery.percent,
      batteryTemp = effectiveBatteryTempC,
      read = 0L,
      write = 0L,
      down = max(0L, net.downBps.toLong()),
      up = max(0L, net.upBps.toLong()),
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
    val appContext = context.applicationContext
    val before = readMemorySnapshot(appContext)
    val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    val androidSystemKillRestricted = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE

    // 1. Best-effort background process trim on Android <= 13 where KILL_BACKGROUND_PROCESSES applies.
    var killedBackgroundPackages = 0
    if (am != null && !androidSystemKillRestricted) {
      val launchablePackages = queryLaunchablePackages(appContext)
      val targets = filterKillableBackgroundPackages(launchablePackages, appContext.packageName)
      for (pkg in targets) {
        val killed = runCatching {
          am.killBackgroundProcesses(pkg)
          true
        }.getOrDefault(false)
        if (killed) {
          killedBackgroundPackages += 1
        }
      }
    }

    // 2. Ask registered Application/framework caches (Fresco, Coil, OkHttp, RN, AndroidX) to trim.
    dispatchApplicationTrimMemory(appContext)

    // 3. Remove safe temporary cache directories & stale temp files inside app cache dirs.
    val nowMs = System.currentTimeMillis()
    val clearedCacheBytes =
      clearSafeCacheDirectory(appContext.cacheDir, nowMs) +
        clearSafeCacheDirectory(appContext.externalCacheDir, nowMs)
    synchronized(lock) {
      lastCacheScanAtMs = Long.MIN_VALUE
    }

    // 4. Trigger ART garbage collection & finalization.
    runCatching { Runtime.getRuntime().gc() }
    runCatching { System.runFinalization() }
    runCatching { System.gc() }
    try {
      Thread.sleep(120L)
    } catch (_: InterruptedException) {
      Thread.currentThread().interrupt()
    }
    runCatching { System.gc() }

    val after = readMemorySnapshot(appContext)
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
      "killedBackgroundPackages" to killedBackgroundPackages,
      "clearedCacheBytes" to clearedCacheBytes.toDouble(),
      "androidSystemKillRestricted" to androidSystemKillRestricted,
    )
  }

  fun openSystemMemorySettings(context: Context): Boolean {
    val actions = listOf(
      Settings.ACTION_INTERNAL_STORAGE_SETTINGS,
      Settings.ACTION_MANAGE_ALL_APPLICATIONS_SETTINGS,
      Settings.ACTION_SETTINGS,
    )
    for (action in actions) {
      val opened = runCatching {
        val intent = Intent(action).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
        true
      }.getOrDefault(false)
      if (opened) return true
    }
    return false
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

  private fun queryLaunchablePackages(context: Context): List<String> {
    val pm = context.packageManager
    val launcherIntent = Intent(Intent.ACTION_MAIN).apply {
      addCategory(Intent.CATEGORY_LAUNCHER)
    }
    val resolved = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.queryIntentActivities(launcherIntent, PackageManager.ResolveInfoFlags.of(0L))
      } else {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(launcherIntent, 0)
      }
    }.getOrDefault(emptyList())
    return resolved.mapNotNull { it.activityInfo?.packageName }
  }

  private fun dispatchApplicationTrimMemory(appContext: Context) {
    val callbacks = appContext as? ComponentCallbacks2 ?: return
    val latch = CountDownLatch(1)
    val posted = runCatching {
      Handler(Looper.getMainLooper()).post {
        runCatching {
          @Suppress("DEPRECATION")
          callbacks.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL)
        }
        latch.countDown()
      }
    }.getOrDefault(false)
    if (posted) {
      runCatching { latch.await(300L, TimeUnit.MILLISECONDS) }
    }
  }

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

  private fun readAppCacheBytesCached(context: Context, nowMs: Long): Long? {
    synchronized(lock) {
      if (lastCacheScanAtMs > 0L && nowMs - lastCacheScanAtMs < CACHE_SCAN_INTERVAL_MS) {
        return cachedAppCacheBytes
      }
    }
    val appContext = context.applicationContext
    val dirs = listOfNotNull(appContext.cacheDir, appContext.codeCacheDir, appContext.externalCacheDir)
    val budget = intArrayOf(2000)
    var total = 0L
    for (dir in dirs) {
      total += computeBoundedDirectoryBytes(dir, depth = 0, remainingFiles = budget)
    }
    synchronized(lock) {
      cachedAppCacheBytes = total
      lastCacheScanAtMs = nowMs
    }
    return total
  }

  private fun computeBoundedDirectoryBytes(dir: File?, depth: Int, remainingFiles: IntArray): Long {
    if (dir == null || !dir.exists() || depth > 6 || remainingFiles[0] <= 0) return 0L
    if (dir.isFile) {
      remainingFiles[0] -= 1
      return max(0L, dir.length())
    }
    val children = runCatching { dir.listFiles() }.getOrNull() ?: return 0L
    var total = 0L
    for (child in children) {
      if (remainingFiles[0] <= 0) break
      if (child.isFile) {
        remainingFiles[0] -= 1
        total += max(0L, child.length())
      } else if (child.isDirectory) {
        total += computeBoundedDirectoryBytes(child, depth + 1, remainingFiles)
      }
    }
    return total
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

  private fun readTrimmedTextFile(path: String): String? =
    runCatching { File(path).readText().trim().takeIf { it.isNotEmpty() } }.getOrNull()

  private fun readThermalZones(): ParsedThermalSnapshot {
    val thermalDir = File("/sys/class/thermal")
    val zones = runCatching {
      thermalDir.listFiles(FileFilter { file -> file.name.startsWith("thermal_zone") })
    }.getOrNull() ?: return ParsedThermalSnapshot(null, null, null, null, emptyList())

    val sortedZones = zones
      .sortedBy { it.name.removePrefix("thermal_zone").toIntOrNull() ?: Int.MAX_VALUE }
      .take(MAX_THERMAL_ZONES_TO_SCAN)

    val entries = ArrayList<Pair<String, String>>(sortedZones.size)
    for (zone in sortedZones) {
      val type = runCatching { File(zone, "type").readText().trim() }.getOrNull()
      if (type.isNullOrEmpty()) continue
      val rawTemp = runCatching { File(zone, "temp").readText().trim() }.getOrNull()
      if (rawTemp.isNullOrEmpty()) continue
      entries.add(type to rawTemp)
    }
    return parseThermalZones(entries)
  }

  private data class GpuReading(
    val name: String,
    val util: Double?,
    val clockMhz: Double?,
    val tempC: Double?,
  ) {
    fun toMap(): Map<String, Any?> = linkedMapOf(
      "name" to name,
      "util" to util,
      "memUtil" to null,
      "memUsed" to null,
      "memTotal" to null,
      "temp" to tempC,
      "power" to null,
      "clockMhz" to clockMhz,
    )
  }

  private fun readGpuSnapshot(thermalGpuTempC: Double?): GpuReading? {
    // 1. Qualcomm Adreno sysfs
    val adrenoBase = "/sys/class/kgsl/kgsl-3d0"
    val adrenoBusy = readTrimmedTextFile("$adrenoBase/gpubusy")?.let(::parseAdrenoGpuBusy)
      ?: readTrimmedTextFile("$adrenoBase/gpu_busy_percentage")?.let(::parseGpuPercentage)
    val adrenoCurMhz = (readLongFile("$adrenoBase/devfreq/cur_freq") ?: readLongFile("$adrenoBase/gpuclk"))
      ?.let(::normalizeFreqMhz)
    val adrenoMaxMhz = (readLongFile("$adrenoBase/devfreq/max_freq") ?: readLongFile("$adrenoBase/max_gpuclk"))
      ?.let(::normalizeFreqMhz)
    val adrenoModel = readTrimmedTextFile("$adrenoBase/gpu_model")

    if (adrenoBusy != null || adrenoCurMhz != null || adrenoModel != null) {
      val util = adrenoBusy ?: computeFreqRatioPct(adrenoCurMhz, adrenoMaxMhz)
      if (util != null || adrenoCurMhz != null || thermalGpuTempC != null) {
        return GpuReading(
          name = adrenoModel ?: "Adreno GPU",
          util = util,
          clockMhz = adrenoCurMhz,
          tempC = thermalGpuTempC,
        )
      }
    }

    // 2. ARM Mali / generic devfreq GPU sysfs
    var maliUtil = readTrimmedTextFile("/sys/class/misc/mali0/device/utilisation")
      ?.let(::parseGpuPercentage)
    var maliCurMhz: Double? = null
    var maliMaxMhz: Double? = null
    var maliName = "Mali GPU"

    val devfreqDirs = runCatching {
      File("/sys/class/devfreq").listFiles(
        FileFilter { file ->
          val lower = file.name.lowercase(Locale.ROOT)
          lower.contains("gpu") || lower.contains("mali") || lower.contains("kgsl") || lower.contains("g3d")
        },
      )
    }.getOrNull()?.take(8) ?: emptyList<File>()

    for (dir in devfreqDirs) {
      val cur = readLongFile(File(dir, "cur_freq").path)?.let(::normalizeFreqMhz)
      val maxFreq = readLongFile(File(dir, "max_freq").path)?.let(::normalizeFreqMhz)
      if (cur != null) {
        maliCurMhz = cur
        maliMaxMhz = maxFreq
        if (maliUtil == null) {
          maliUtil = readTrimmedTextFile(File(dir, "load").path)?.let(::parseGpuPercentage)
        }
        val lower = dir.name.lowercase(Locale.ROOT)
        maliName = when {
          lower.contains("kgsl") -> "Adreno GPU"
          lower.contains("mali") -> "Mali GPU"
          else -> "Mobile GPU"
        }
        break
      }
    }

    val effectiveUtil = maliUtil ?: computeFreqRatioPct(maliCurMhz, maliMaxMhz)
    if (effectiveUtil != null || maliCurMhz != null || thermalGpuTempC != null) {
      return GpuReading(
        name = if (maliUtil != null || maliCurMhz != null) maliName else "Mobile GPU",
        util = effectiveUtil,
        clockMhz = maliCurMhz,
        tempC = thermalGpuTempC,
      )
    }

    return null
  }

  private fun computeFreqRatioPct(curMhz: Double?, maxMhz: Double?): Double? {
    if (curMhz == null || maxMhz == null || curMhz <= 0.0 || maxMhz <= 0.0) return null
    return clampPct((curMhz / maxMhz) * 100.0)
  }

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
    val wifiRssiDbm: Int?,
    val wifiFrequencyMhz: Int?,
    val wifiLinkSpeedMbps: Int?,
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

    val isWifi = caps?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
    val wifiInfo = if (isWifi) readWifiInfo(context, caps) else null
    val wifiRssiDbm = wifiInfo?.rssi?.takeIf { it in -120..-1 }
    val wifiFrequencyMhz = wifiInfo?.frequency?.takeIf { it in 2000..7500 }
    val wifiLinkSpeedMbps = wifiInfo?.linkSpeed?.takeIf { it > 0 }

    val kind = when {
      caps == null -> "other"
      isWifi -> "wifi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "virtual"
      else -> "other"
    }
    val name = when {
      caps == null -> "Network"
      isWifi -> "Wi-Fi"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "Cellular"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "Ethernet"
      caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
      else -> linkProps?.interfaceName ?: "Network"
    }
    val linkKbps = caps?.linkDownstreamBandwidthKbps ?: 0
    val linkMbps: Double? =
      wifiLinkSpeedMbps?.toDouble() ?: if (linkKbps > 0) (linkKbps / 1000.0) else null

    val adapter = linkedMapOf<String, Any?>(
      "id" to (linkProps?.interfaceName ?: kind),
      "name" to name,
      "kind" to kind,
      "linkMbps" to linkMbps,
      "ipv4" to ipv4,
      "down" to downBps,
      "up" to upBps,
    )
    return NetworkSnapshot(
      downBps = downBps,
      upBps = upBps,
      adapters = listOf(adapter),
      wifiRssiDbm = wifiRssiDbm,
      wifiFrequencyMhz = wifiFrequencyMhz,
      wifiLinkSpeedMbps = wifiLinkSpeedMbps,
    )
  }

  private fun readWifiInfo(context: Context, caps: NetworkCapabilities?): WifiInfo? {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val transportInfo = runCatching { caps?.transportInfo as? WifiInfo }.getOrNull()
      if (transportInfo != null) return transportInfo
    }
    return runCatching {
      val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
      @Suppress("DEPRECATION")
      wm?.connectionInfo
    }.getOrNull()
  }

  private data class BatterySnapshot(
    val map: Map<String, Any?>?,
    val percent: Double?,
    val tempC: Double?,
    val voltageMv: Int?,
    val currentMa: Double?,
    val chargeCounterMah: Double?,
    val healthLabel: String?,
    val pluggedSource: String?,
    val technology: String?,
  )

  private fun readBatterySnapshot(context: Context): BatterySnapshot {
    val intent = runCatching {
      context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    }.getOrNull() ?: return BatterySnapshot(null, null, null, null, null, null, null, null, null)

    val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
    if (level < 0 || scale <= 0) {
      return BatterySnapshot(null, null, null, null, null, null, null, null, null)
    }

    val percent = clampPct((level.toDouble() / scale.toDouble()) * 100.0)
    val status = intent.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
    val charging =
      status == BatteryManager.BATTERY_STATUS_CHARGING ||
        status == BatteryManager.BATTERY_STATUS_FULL
    val rawTemp = intent.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
    val tempC = if (rawTemp > -400 && rawTemp < 1500) rawTemp / 10.0 else null
    val rawVoltageMv = intent.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0)
    val voltageMv = rawVoltageMv.takeIf { it > 0 }

    val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    val rawCurrentNow = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CURRENT_NOW) ?: Int.MIN_VALUE
    val watts = computeBatteryWatts(
      voltageMv = rawVoltageMv,
      rawCurrentNow = rawCurrentNow,
      charging = charging,
    )
    val currentMa = normalizeBatteryCurrentMa(rawCurrentNow, charging)

    val rawChargeCounterUah =
      bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CHARGE_COUNTER) ?: Int.MIN_VALUE
    val chargeCounterMah =
      if (rawChargeCounterUah > 0 && rawChargeCounterUah != Int.MIN_VALUE) {
        (rawChargeCounterUah / 1000.0).roundToInt().toDouble()
      } else {
        null
      }

    val remainingSec: Double? =
      if (charging && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        val ms = runCatching { bm?.computeChargeTimeRemaining() ?: -1L }.getOrDefault(-1L)
        if (ms > 0L) (ms / 1000L).toDouble() else null
      } else {
        null
      }

    val cycles: Int? =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        intent.getIntExtra(BatteryManager.EXTRA_CYCLE_COUNT, -1).takeIf { it >= 0 }
      } else {
        null
      }

    val healthLabel = when (intent.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN)) {
      BatteryManager.BATTERY_HEALTH_GOOD -> "good"
      BatteryManager.BATTERY_HEALTH_OVERHEAT -> "overheat"
      BatteryManager.BATTERY_HEALTH_DEAD -> "dead"
      BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "over_voltage"
      BatteryManager.BATTERY_HEALTH_COLD -> "cold"
      BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE -> "failure"
      else -> null
    }

    val plugged = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0)
    val pluggedSource = when {
      plugged == BatteryManager.BATTERY_PLUGGED_AC -> "ac"
      plugged == BatteryManager.BATTERY_PLUGGED_USB -> "usb"
      plugged == BatteryManager.BATTERY_PLUGGED_WIRELESS -> "wireless"
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        plugged == BatteryManager.BATTERY_PLUGGED_DOCK -> "dock"
      else -> null
    }

    val technology = intent.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY)
      ?.trim()
      ?.takeIf { it.isNotEmpty() }

    val map = linkedMapOf<String, Any?>(
      "percent" to percent,
      "charging" to charging,
      "watts" to watts,
      "remainingSec" to remainingSec,
      "cycles" to cycles,
    )
    return BatterySnapshot(
      map = map,
      percent = percent,
      tempC = tempC,
      voltageMv = voltageMv,
      currentMa = currentMa,
      chargeCounterMah = chargeCounterMah,
      healthLabel = healthLabel,
      pluggedSource = pluggedSource,
      technology = technology,
    )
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

  // PowerManager.getThermalHeadroom rate-limits calls faster than ~10 s by returning NaN.
  private fun readThermalHeadroomCached(pm: PowerManager?, nowMs: Long): Double? {
    if (pm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null
    synchronized(lock) {
      if (lastThermalHeadroomAtMs > 0L && nowMs - lastThermalHeadroomAtMs < THERMAL_HEADROOM_MIN_INTERVAL_MS) {
        return lastThermalHeadroom
      }
    }
    val raw = runCatching { pm.getThermalHeadroom(10) }.getOrDefault(Float.NaN)
    val parsed = computeThermalHeadroomPercent(raw)
    synchronized(lock) {
      lastThermalHeadroomAtMs = nowMs
      if (parsed != null) {
        lastThermalHeadroom = parsed
      }
      return lastThermalHeadroom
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

internal fun computeThermalHeadroomPercent(rawHeadroom: Float): Double? {
  if (!rawHeadroom.isFinite() || rawHeadroom < 0f) return null
  return clampPct((1.0 - rawHeadroom.toDouble()) * 100.0)
}

internal fun normalizeThermalRawTemp(rawText: String): Double? {
  val trimmed = rawText.trim()
  if (trimmed.isEmpty()) return null
  val rawLong = trimmed.toLongOrNull()
  val tempC = if (rawLong != null) {
    when {
      abs(rawLong) >= 1000L -> rawLong / 1000.0
      abs(rawLong) > 200L -> rawLong / 10.0
      else -> rawLong.toDouble()
    }
  } else {
    val rawDouble = trimmed.toDoubleOrNull()?.takeIf { it.isFinite() } ?: return null
    when {
      abs(rawDouble) >= 1000.0 -> rawDouble / 1000.0
      abs(rawDouble) > 200.0 -> rawDouble / 10.0
      else -> rawDouble
    }
  }
  if (!tempC.isFinite() || tempC <= 0.0 || tempC > 130.0) return null
  return (tempC * 10.0).roundToInt() / 10.0
}

internal fun classifyThermalZoneType(rawType: String): String {
  val lower = rawType.trim().lowercase(Locale.ROOT)
  return when {
    lower.contains("gpu") || lower.contains("g3d") || lower.contains("kgsl") ||
      lower.contains("mali") || lower.contains("adreno") -> "gpu"
    lower.contains("batt") || lower.contains("bms") || lower.contains("chg") -> "battery"
    lower.contains("skin") || lower.contains("quiet") || lower.contains("xo-therm") ||
      lower.contains("xo_therm") || lower.contains("board") || lower.contains("pcb") ||
      lower.contains("shell") || lower.contains("case") || lower.contains("display") ||
      lower.contains("back") || lower.contains("front") -> "skin"
    lower.contains("cpu") || lower.contains("soc") || lower.contains("tsens") ||
      lower.contains("big") || lower.contains("little") || lower.contains("prime") ||
      lower.contains("cluster") || lower.contains("gold") || lower.contains("silver") ||
      lower.contains("mtktscpu") || lower.contains("exynos") || lower.contains("tensor") ||
      lower.startsWith("ap-") || lower.startsWith("ap_") || lower == "ap" -> "cpu"
    else -> "other"
  }
}

internal fun parseThermalZones(entries: List<Pair<String, String>>): ParsedThermalSnapshot {
  var cpuTemp: Double? = null
  var gpuTemp: Double? = null
  var skinTemp: Double? = null
  var batteryTemp: Double? = null
  val dedup = LinkedHashMap<String, ThermalZoneReading>()

  for ((rawType, rawTemp) in entries) {
    val name = rawType.trim()
    if (name.isEmpty()) continue
    val tempC = normalizeThermalRawTemp(rawTemp) ?: continue
    val category = classifyThermalZoneType(name)
    when (category) {
      "cpu" -> cpuTemp = if (cpuTemp == null) tempC else max(cpuTemp, tempC)
      "gpu" -> gpuTemp = if (gpuTemp == null) tempC else max(gpuTemp, tempC)
      "skin" -> skinTemp = if (skinTemp == null) tempC else max(skinTemp, tempC)
      "battery" -> batteryTemp = if (batteryTemp == null) tempC else max(batteryTemp, tempC)
    }
    val key = name.lowercase(Locale.ROOT)
    val prev = dedup[key]
    if (prev == null || tempC > prev.tempC) {
      dedup[key] = ThermalZoneReading(name = name, category = category, tempC = tempC)
    }
  }

  val priority = mapOf("cpu" to 0, "gpu" to 1, "skin" to 2, "battery" to 3, "other" to 4)
  val orderedSensors = dedup.values
    .sortedWith(compareBy<ThermalZoneReading> { priority[it.category] ?: 5 }.thenByDescending { it.tempC })
    .take(MAX_REPORTED_THERMAL_SENSORS)

  return ParsedThermalSnapshot(
    cpuTempC = cpuTemp,
    gpuTempC = gpuTemp,
    skinTempC = skinTemp,
    batteryTempC = batteryTemp,
    sensors = orderedSensors,
  )
}

internal fun buildReportedThermalSensors(
  zoneSensors: List<ThermalZoneReading>,
  batteryTempC: Double?,
): List<ThermalZoneReading> {
  if (batteryTempC == null || zoneSensors.any { it.category == "battery" }) {
    return zoneSensors
  }
  val combined = ArrayList<ThermalZoneReading>(min(MAX_REPORTED_THERMAL_SENSORS, zoneSensors.size + 1))
  combined.addAll(zoneSensors.take(MAX_REPORTED_THERMAL_SENSORS - 1))
  combined.add(ThermalZoneReading(name = "Battery", category = "battery", tempC = batteryTempC))
  return combined
}

internal fun parseProcLoadAvg(content: String): ProcLoadAvgParsed? {
  val parts = content.trim().split(Regex("\\s+"))
  if (parts.size < 3) return null
  val l1 = parts[0].toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 } ?: return null
  val l5 = parts[1].toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 } ?: return null
  val l15 = parts[2].toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 } ?: return null
  return ProcLoadAvgParsed(
    load1m = (l1 * 100.0).roundToInt() / 100.0,
    load5m = (l5 * 100.0).roundToInt() / 100.0,
    load15m = (l15 * 100.0).roundToInt() / 100.0,
  )
}

internal fun parseAdrenoGpuBusy(content: String): Double? {
  val parts = content.trim().split(Regex("\\s+"))
  if (parts.size < 2) return null
  val busy = parts[0].toLongOrNull() ?: return null
  val total = parts[1].toLongOrNull() ?: return null
  if (busy < 0L || total <= 0L) return null
  return clampPct((busy.toDouble() / total.toDouble()) * 100.0)
}

internal fun parseGpuPercentage(content: String): Double? {
  val token = content.trim().substringBefore('%').trim().substringBefore(' ').trim()
  val value = token.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0.0 } ?: return null
  return clampPct(value)
}

internal fun normalizeFreqMhz(raw: Long): Double? {
  if (raw <= 0L) return null
  val mhz = when {
    raw >= 10_000_000L -> raw / 1_000_000.0
    raw >= 10_000L -> raw / 1_000.0
    else -> raw.toDouble()
  }
  return if (mhz.isFinite() && mhz > 0.0) (mhz * 10.0).roundToInt() / 10.0 else null
}

internal fun normalizeBatteryCurrentMa(rawCurrentNow: Int, charging: Boolean): Double? {
  if (rawCurrentNow == Int.MIN_VALUE || rawCurrentNow == 0) return null
  val absRaw = abs(rawCurrentNow.toDouble())
  val ma = if (absRaw >= 10_000.0) absRaw / 1_000.0 else absRaw
  if (!ma.isFinite() || ma > 50_000.0) return null
  val rounded = (ma * 10.0).roundToInt() / 10.0
  return if (charging) rounded else -rounded
}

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

internal fun filterKillableBackgroundPackages(
  candidatePackages: Iterable<String>,
  selfPackage: String,
): List<String> {
  val seen = LinkedHashSet<String>()
  for (raw in candidatePackages) {
    val pkg = raw.trim()
    if (pkg.isEmpty() || pkg == selfPackage) continue
    if (pkg in PROTECTED_BACKGROUND_PACKAGES) continue
    if (PROTECTED_BACKGROUND_PREFIXES.any { pkg.startsWith(it) }) continue
    seen.add(pkg)
  }
  return seen.toList()
}

internal fun isSafeTempCacheEntry(name: String, isDirectory: Boolean, ageMs: Long): Boolean {
  val lower = name.trim().lowercase(Locale.ROOT)
  if (lower.isEmpty()) return false
  if (isDirectory) {
    return lower in SAFE_CACHE_DIR_NAMES
  }
  return ageMs >= TEMP_FILE_MIN_AGE_MS && SAFE_TEMP_FILE_EXTENSIONS.any { lower.endsWith(it) }
}

internal fun clearSafeCacheDirectory(dir: File?, nowMs: Long): Long {
  if (dir == null || !dir.isDirectory) return 0L
  val children = runCatching { dir.listFiles() }.getOrNull() ?: return 0L
  var freed = 0L
  for (child in children) {
    val ageMs = max(0L, nowMs - child.lastModified())
    if (!isSafeTempCacheEntry(child.name, child.isDirectory, ageMs)) continue
    freed += deleteRecursivelyCountingBytes(child)
  }
  return freed
}

private fun deleteRecursivelyCountingBytes(target: File): Long {
  if (!target.exists()) return 0L
  if (target.isFile) {
    val size = max(0L, target.length())
    return if (runCatching { target.delete() }.getOrDefault(false)) size else 0L
  }
  var freed = 0L
  val children = runCatching { target.listFiles() }.getOrNull() ?: emptyArray<File>()
  for (child in children) {
    freed += deleteRecursivelyCountingBytes(child)
  }
  runCatching { target.delete() }
  return freed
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
