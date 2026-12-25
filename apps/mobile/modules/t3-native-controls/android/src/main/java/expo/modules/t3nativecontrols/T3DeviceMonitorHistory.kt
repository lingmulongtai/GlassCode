package expo.modules.t3nativecontrols

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.ProcessLifecycleOwner
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.max
import kotlin.math.roundToInt

internal const val DEVICE_HISTORY_FILENAME = "device-monitor-history.jsonl"
internal const val DEVICE_HISTORY_MAX_POINTS = 2000
internal const val DEVICE_HISTORY_COMPACT_THRESHOLD = 2200
internal const val DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS = 15_000L
internal const val DEVICE_HISTORY_FOREGROUND_TICK_MS = 60_000L
internal const val DEVICE_HISTORY_BACKGROUND_JOB_INTERVAL_MS = 15L * 60L * 1000L
private const val DEVICE_HISTORY_MAX_FILE_BYTES = 512L * 1024L
private const val DEVICE_MONITOR_JOB_ID = 73_901

internal data class DeviceHistoryPoint(
  val t: Long,
  val cpu: Double,
  val mem: Double,
  val gpu: Double? = null,
  val cpuTemp: Double? = null,
  val gpuTemp: Double? = null,
  val batteryPct: Double? = null,
  val batteryTemp: Double? = null,
  val read: Long = 0L,
  val write: Long = 0L,
  val down: Long = 0L,
  val up: Long = 0L,
) {
  fun toMap(): Map<String, Any?> = linkedMapOf(
    "t" to t.toDouble(),
    "cpu" to cpu,
    "mem" to mem,
    "gpu" to gpu,
    "cpuTemp" to (cpuTemp ?: batteryTemp),
    "gpuTemp" to gpuTemp,
    "read" to read.toDouble(),
    "write" to write.toDouble(),
    "down" to down.toDouble(),
    "up" to up.toDouble(),
    "top" to emptyList<Any>(),
  )
}

private val NDJSON_FIELD_REGEX =
  Regex("\"([a-zA-Z0-9_]+)\"\\s*:\\s*(null|-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)")

internal fun formatHistoryJsonDouble(value: Double?): String {
  if (value == null || !value.isFinite()) return "null"
  val rounded = (value * 10.0).roundToInt() / 10.0
  val normalized = if (rounded == 0.0) 0.0 else rounded
  return if (normalized == normalized.toLong().toDouble()) {
    normalized.toLong().toString()
  } else {
    String.format(Locale.US, "%.1f", normalized)
  }
}

internal fun serializeDeviceHistoryPoint(point: DeviceHistoryPoint): String {
  val sb = StringBuilder(160)
  sb.append("{\"t\":").append(point.t)
  sb.append(",\"cpu\":").append(formatHistoryJsonDouble(clampPct(point.cpu)))
  sb.append(",\"mem\":").append(formatHistoryJsonDouble(clampPct(point.mem)))
  sb.append(",\"gpu\":").append(formatHistoryJsonDouble(point.gpu?.let(::clampPct)))
  sb.append(",\"cpuTemp\":").append(formatHistoryJsonDouble(point.cpuTemp))
  sb.append(",\"gpuTemp\":").append(formatHistoryJsonDouble(point.gpuTemp))
  sb.append(",\"bat\":").append(formatHistoryJsonDouble(point.batteryPct?.let(::clampPct)))
  sb.append(",\"batTemp\":").append(formatHistoryJsonDouble(point.batteryTemp))
  sb.append(",\"read\":").append(max(0L, point.read))
  sb.append(",\"write\":").append(max(0L, point.write))
  sb.append(",\"down\":").append(max(0L, point.down))
  sb.append(",\"up\":").append(max(0L, point.up))
  sb.append('}')
  return sb.toString()
}

internal fun serializeDeviceHistoryNdjson(points: List<DeviceHistoryPoint>): String {
  if (points.isEmpty()) return ""
  return points.joinToString(
    separator = "\n",
    postfix = "\n",
    transform = ::serializeDeviceHistoryPoint,
  )
}

internal fun parseDeviceHistoryLine(line: String): DeviceHistoryPoint? {
  val trimmed = line.trim()
  if (trimmed.length < 2 || trimmed.first() != '{' || trimmed.last() != '}') return null

  var t: Long? = null
  var cpu: Double? = null
  var mem: Double? = null
  var gpu: Double? = null
  var cpuTemp: Double? = null
  var gpuTemp: Double? = null
  var batteryPct: Double? = null
  var batteryTemp: Double? = null
  var read = 0L
  var write = 0L
  var down = 0L
  var up = 0L

  for (match in NDJSON_FIELD_REGEX.findAll(trimmed)) {
    val key = match.groupValues[1]
    val rawVal = match.groupValues[2]
    if (rawVal == "null") continue
    when (key) {
      "t" -> t = rawVal.toLongOrNull() ?: rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }?.toLong()
      "cpu" -> cpu = rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }?.let(::clampPct)
      "mem" -> mem = rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }?.let(::clampPct)
      "gpu" -> gpu = rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }?.let(::clampPct)
      "cpuTemp" -> cpuTemp = rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }
      "gpuTemp" -> gpuTemp = rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }
      "bat", "batteryPct" ->
        batteryPct = rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }?.let(::clampPct)
      "batTemp", "batteryTemp" ->
        batteryTemp = rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }
      "read" -> read = max(0L, parseJsonLong(rawVal) ?: 0L)
      "write" -> write = max(0L, parseJsonLong(rawVal) ?: 0L)
      "down" -> down = max(0L, parseJsonLong(rawVal) ?: 0L)
      "up" -> up = max(0L, parseJsonLong(rawVal) ?: 0L)
    }
  }

  val validT = t?.takeIf { it > 0L } ?: return null
  val validCpu = cpu ?: return null
  val validMem = mem ?: return null
  return DeviceHistoryPoint(
    t = validT,
    cpu = validCpu,
    mem = validMem,
    gpu = gpu,
    cpuTemp = cpuTemp,
    gpuTemp = gpuTemp,
    batteryPct = batteryPct,
    batteryTemp = batteryTemp,
    read = read,
    write = write,
    down = down,
    up = up,
  )
}

private fun parseJsonLong(rawVal: String): Long? =
  rawVal.toLongOrNull() ?: rawVal.toDoubleOrNull()?.takeIf { it.isFinite() }?.toLong()

internal fun parseDeviceHistoryNdjson(content: String): List<DeviceHistoryPoint> {
  if (content.isBlank()) return emptyList()
  val result = mutableListOf<DeviceHistoryPoint>()
  for (line in content.lineSequence()) {
    if (line.isBlank()) continue
    val parsed = parseDeviceHistoryLine(line)
    if (parsed != null) {
      result.add(parsed)
    }
  }
  return result
}

internal fun compactDeviceHistoryPoints(
  points: List<DeviceHistoryPoint>,
  maxPoints: Int = DEVICE_HISTORY_MAX_POINTS,
  minIntervalMs: Long = DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS,
): List<DeviceHistoryPoint> {
  if (points.isEmpty() || maxPoints <= 0) return emptyList()
  val sorted = points.sortedBy { it.t }
  val kept = ArrayList<DeviceHistoryPoint>(minOf(sorted.size, maxPoints))
  for (pt in sorted) {
    if (kept.isEmpty()) {
      kept.add(pt)
      continue
    }
    val last = kept[kept.lastIndex]
    if (pt.t == last.t) {
      kept[kept.lastIndex] = pt
    } else if (minIntervalMs <= 0L || pt.t - last.t >= minIntervalMs) {
      kept.add(pt)
    }
  }
  return if (kept.size > maxPoints) kept.takeLast(maxPoints) else kept
}

internal object T3DeviceMonitorHistory {
  private val ioLock = Any()
  private val lifecycleLock = Any()
  private val lifecycleRegistered = AtomicBoolean(false)

  @Volatile
  private var monitorRef: T3DeviceMonitor = T3DeviceMonitor()
  private var lastRecordedAtMs: Long = Long.MIN_VALUE
  private var approxLineCount: Int = -1
  private var foregroundTicker: ScheduledFuture<*>? = null

  private val executor: ScheduledExecutorService by lazy {
    Executors.newSingleThreadScheduledExecutor { runnable ->
      Thread(runnable, "t3-device-history").apply { isDaemon = true }
    }
  }

  fun historyFile(context: Context): File =
    File(context.applicationContext.filesDir, DEVICE_HISTORY_FILENAME)

  fun submitBackgroundTask(task: Runnable): Future<*> = executor.submit(task)

  fun appendPointIfDue(
    context: Context,
    point: DeviceHistoryPoint,
    minIntervalMs: Long = DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS,
  ): Boolean {
    val file = historyFile(context)
    synchronized(ioLock) {
      ensureCacheInitializedLocked(file)
      if (minIntervalMs > 0L && lastRecordedAtMs > 0L && point.t - lastRecordedAtMs < minIntervalMs) {
        return false
      }
      runCatching {
        file.parentFile?.mkdirs()
        file.appendText(serializeDeviceHistoryPoint(point) + "\n", Charsets.UTF_8)
      }.onFailure {
        return false
      }
      lastRecordedAtMs = max(lastRecordedAtMs, point.t)
      approxLineCount = max(0, approxLineCount) + 1
      if (approxLineCount >= DEVICE_HISTORY_COMPACT_THRESHOLD || file.length() > DEVICE_HISTORY_MAX_FILE_BYTES) {
        compactFileLocked(file)
      }
      return true
    }
  }

  fun readHistory(context: Context): List<Map<String, Any?>> {
    val file = historyFile(context)
    val points: List<DeviceHistoryPoint> = synchronized(ioLock) {
      if (!file.isFile) {
        lastRecordedAtMs = 0L
        approxLineCount = 0
        return@synchronized emptyList<DeviceHistoryPoint>()
      }
      val raw = runCatching { file.readText(Charsets.UTF_8) }.getOrDefault("")
      val parsed = parseDeviceHistoryNdjson(raw)
      val compacted = compactDeviceHistoryPoints(
        points = parsed,
        maxPoints = DEVICE_HISTORY_MAX_POINTS,
        minIntervalMs = 0L,
      )
      lastRecordedAtMs = compacted.lastOrNull()?.t ?: 0L
      approxLineCount = parsed.size
      compacted
    }
    return points.map { it.toMap() }
  }

  fun ensureRecording(context: Context, monitor: T3DeviceMonitor): Boolean {
    val appContext = context.applicationContext
    monitorRef = monitor
    val scheduled = scheduleBackgroundJob(appContext)
    registerProcessLifecycleObserver(appContext)
    runCatching {
      executor.execute {
        runCatching {
          recordNow(appContext, minIntervalMs = DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS)
        }
      }
    }
    return scheduled
  }

  fun recordBackgroundSample(context: Context) {
    val appContext = context.applicationContext
    recordNow(appContext, minIntervalMs = DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS)
  }

  private fun recordNow(appContext: Context, minIntervalMs: Long) {
    val point = monitorRef.captureHistoryPoint(appContext)
    appendPointIfDue(appContext, point, minIntervalMs = minIntervalMs)
  }

  private fun registerProcessLifecycleObserver(appContext: Context) {
    if (!lifecycleRegistered.compareAndSet(false, true)) return
    Handler(Looper.getMainLooper()).post {
      runCatching {
        val lifecycle = ProcessLifecycleOwner.get().lifecycle
        lifecycle.addObserver(
          LifecycleEventObserver { _, event ->
            when (event) {
              Lifecycle.Event.ON_START -> startForegroundTicker(appContext)
              Lifecycle.Event.ON_STOP -> stopForegroundTicker()
              else -> Unit
            }
          },
        )
      }.onFailure {
        lifecycleRegistered.set(false)
      }
    }
  }

  private fun startForegroundTicker(appContext: Context) {
    synchronized(lifecycleLock) {
      val existing = foregroundTicker
      if (existing != null && !existing.isCancelled && !existing.isDone) return
      runCatching {
        executor.execute {
          runCatching {
            recordNow(appContext, minIntervalMs = DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS)
          }
        }
        foregroundTicker = executor.scheduleWithFixedDelay(
          {
            runCatching {
              recordNow(appContext, minIntervalMs = DEVICE_HISTORY_FOREGROUND_TICK_MS - 5_000L)
            }
          },
          DEVICE_HISTORY_FOREGROUND_TICK_MS,
          DEVICE_HISTORY_FOREGROUND_TICK_MS,
          TimeUnit.MILLISECONDS,
        )
      }
    }
  }

  private fun stopForegroundTicker() {
    synchronized(lifecycleLock) {
      foregroundTicker?.cancel(false)
      foregroundTicker = null
    }
  }

  private fun scheduleBackgroundJob(context: Context): Boolean {
    return runCatching {
      val scheduler = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
        ?: return@runCatching false
      if (scheduler.getPendingJob(DEVICE_MONITOR_JOB_ID) != null) {
        return@runCatching true
      }
      val component = ComponentName(context, T3DeviceMonitorJobService::class.java)
      val intervalMs = max(DEVICE_HISTORY_BACKGROUND_JOB_INTERVAL_MS, JobInfo.getMinPeriodMillis())
      val jobInfo = JobInfo.Builder(DEVICE_MONITOR_JOB_ID, component)
        .setPeriodic(intervalMs)
        .setPersisted(false)
        .build()
      scheduler.schedule(jobInfo) == JobScheduler.RESULT_SUCCESS
    }.getOrDefault(false)
  }

  private fun ensureCacheInitializedLocked(file: File) {
    if (approxLineCount >= 0) return
    if (!file.isFile) {
      lastRecordedAtMs = 0L
      approxLineCount = 0
      return
    }
    val raw = runCatching { file.readText(Charsets.UTF_8) }.getOrDefault("")
    val parsed = parseDeviceHistoryNdjson(raw)
    lastRecordedAtMs = parsed.maxOfOrNull { it.t } ?: 0L
    approxLineCount = parsed.size
  }

  private fun compactFileLocked(file: File) {
    val raw = runCatching { file.readText(Charsets.UTF_8) }.getOrDefault("")
    val parsed = parseDeviceHistoryNdjson(raw)
    val compacted = compactDeviceHistoryPoints(
      points = parsed,
      maxPoints = DEVICE_HISTORY_MAX_POINTS,
      minIntervalMs = DEVICE_HISTORY_FOREGROUND_POLL_BUCKET_MS,
    )
    val payload = serializeDeviceHistoryNdjson(compacted)
    val tmp = File(file.parentFile, "$DEVICE_HISTORY_FILENAME.tmp")
    val replaced = runCatching {
      tmp.writeText(payload, Charsets.UTF_8)
      if (!tmp.renameTo(file)) {
        file.writeText(payload, Charsets.UTF_8)
        tmp.delete()
      }
      true
    }.getOrDefault(false)
    if (replaced) {
      approxLineCount = compacted.size
      lastRecordedAtMs = compacted.lastOrNull()?.t ?: 0L
    } else {
      runCatching { tmp.delete() }
    }
  }
}

class T3DeviceMonitorJobService : JobService() {
  private val activeTask = AtomicReference<Future<*>?>(null)

  override fun onStartJob(params: JobParameters?): Boolean {
    val jobParams = params ?: return false
    val appCtx = applicationContext
    val task = T3DeviceMonitorHistory.submitBackgroundTask {
      try {
        T3DeviceMonitorHistory.recordBackgroundSample(appCtx)
      } finally {
        activeTask.set(null)
        runCatching { jobFinished(jobParams, false) }
      }
    }
    activeTask.set(task)
    return true
  }

  override fun onStopJob(params: JobParameters?): Boolean {
    activeTask.getAndSet(null)?.cancel(true)
    return false
  }
}
