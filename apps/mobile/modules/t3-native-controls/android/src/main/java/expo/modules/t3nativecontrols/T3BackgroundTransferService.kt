package expo.modules.t3nativecontrols

import android.app.DownloadManager
import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import java.util.Locale

internal data class BackgroundTransferEntry(
  val transferId: String,
  val fileName: String,
  val bytesWritten: Long = 0L,
  val totalBytes: Long = -1L,
  val phase: String = "running",
  val titleOverride: String? = null,
  val cancelLabel: String? = null,
)

internal data class BackgroundTransferNotificationSummary(
  val activeCount: Int,
  val title: String,
  val subtitle: String?,
  val percent: Int,
  val indeterminate: Boolean,
  val singleTransferId: String?,
  val cancelLabel: String,
)

internal class BackgroundTransferNotificationThrottle(
  private val minIntervalMs: Long = 750L,
  private val clockMillis: () -> Long = { SystemClock.uptimeMillis() },
) {
  private var lastPostedMs: Long = Long.MIN_VALUE
  private var lastSignature: String? = null

  fun reset() {
    lastPostedMs = Long.MIN_VALUE
    lastSignature = null
  }

  fun shouldPost(summary: BackgroundTransferNotificationSummary, force: Boolean = false): Boolean {
    val signature =
      "${summary.activeCount}|${summary.title}|${summary.subtitle.orEmpty()}|${summary.percent}|${summary.indeterminate}"
    val now = clockMillis()
    if (!force && lastPostedMs != Long.MIN_VALUE) {
      if (signature == lastSignature) return false
      if (now - lastPostedMs < minIntervalMs) return false
    }
    lastPostedMs = now
    lastSignature = signature
    return true
  }
}

internal fun formatTransferBytesCompact(bytes: Long): String {
  if (bytes <= 0L) return "0 B"
  val units = arrayOf("B", "KB", "MB", "GB")
  var value = bytes.toDouble()
  var unitIndex = 0
  while (value >= 1024.0 && unitIndex < units.lastIndex) {
    value /= 1024.0
    unitIndex += 1
  }
  return if (unitIndex == 0) {
    "${bytes} B"
  } else {
    String.format(Locale.US, "%.1f %s", value, units[unitIndex])
  }
}

internal fun formatTransferProgressSubtitle(
  bytesWritten: Long,
  totalBytes: Long,
  percent: Int,
): String? {
  val safeWritten = bytesWritten.coerceAtLeast(0L)
  if (totalBytes > 0L) {
    val writtenLabel = formatTransferBytesCompact(safeWritten)
    val totalLabel = formatTransferBytesCompact(totalBytes)
    return "$writtenLabel / $totalLabel \u00B7 ${percent.coerceIn(0, 100)}%"
  }
  return if (safeWritten > 0L) formatTransferBytesCompact(safeWritten) else null
}

internal class BackgroundTransferRegistry {
  private val activeTransfers = LinkedHashMap<String, BackgroundTransferEntry>()

  fun begin(
    transferId: String,
    fileName: String,
    titleOverride: String? = null,
    cancelLabel: String? = null,
  ): Boolean {
    val cleanId = transferId.trim()
    if (cleanId.isEmpty()) return false
    val cleanName = fileName.trim().ifEmpty { "file" }
    val wasEmpty = activeTransfers.isEmpty()
    activeTransfers[cleanId] = BackgroundTransferEntry(
      transferId = cleanId,
      fileName = cleanName,
      bytesWritten = 0L,
      totalBytes = -1L,
      phase = "running",
      titleOverride = titleOverride?.trim()?.takeIf { it.isNotEmpty() },
      cancelLabel = cancelLabel?.trim()?.takeIf { it.isNotEmpty() },
    )
    return wasEmpty
  }

  fun update(transferId: String, bytesWritten: Long, totalBytes: Long): Boolean {
    val existing = activeTransfers[transferId] ?: return false
    val safeWritten = bytesWritten.coerceAtLeast(0L)
    val safeTotal = if (totalBytes > 0L) totalBytes else existing.totalBytes
    if (existing.bytesWritten == safeWritten && existing.totalBytes == safeTotal) {
      return false
    }
    activeTransfers[transferId] = existing.copy(
      bytesWritten = safeWritten,
      totalBytes = safeTotal,
    )
    return true
  }

  fun finish(transferId: String): BackgroundTransferEntry? = activeTransfers.remove(transferId)

  fun cancelAll(): List<String> {
    val ids = activeTransfers.keys.toList()
    activeTransfers.clear()
    return ids
  }

  fun contains(transferId: String): Boolean = activeTransfers.containsKey(transferId)

  fun isEmpty(): Boolean = activeTransfers.isEmpty()

  fun size(): Int = activeTransfers.size

  fun activeIds(): List<String> = activeTransfers.keys.toList()

  fun summarize(defaultCancelLabel: String = "Cancel"): BackgroundTransferNotificationSummary? {
    val entries = activeTransfers.values.toList()
    if (entries.isEmpty()) return null
    val resolvedCancel = entries.firstNotNullOfOrNull { it.cancelLabel } ?: defaultCancelLabel

    if (entries.size == 1) {
      val entry = entries[0]
      val title = entry.titleOverride ?: "Downloading ${entry.fileName}"
      val hasTotal = entry.totalBytes > 0L
      val percent = if (hasTotal) {
        ((entry.bytesWritten.coerceAtMost(entry.totalBytes) * 100L) / entry.totalBytes)
          .toInt()
          .coerceIn(0, 100)
      } else {
        0
      }
      val progressText = formatTransferProgressSubtitle(entry.bytesWritten, entry.totalBytes, percent)
      val subtitle = if (entry.titleOverride != null && !entry.titleOverride.contains(entry.fileName)) {
        if (progressText != null) "${entry.fileName} \u00B7 $progressText" else entry.fileName
      } else {
        progressText
      }
      return BackgroundTransferNotificationSummary(
        activeCount = 1,
        title = title,
        subtitle = subtitle,
        percent = percent,
        indeterminate = !hasTotal,
        singleTransferId = entry.transferId,
        cancelLabel = resolvedCancel,
      )
    }

    val allKnownTotals = entries.all { it.totalBytes > 0L }
    val sumTotal = if (allKnownTotals) entries.sumOf { it.totalBytes } else -1L
    val sumWritten = if (allKnownTotals) {
      entries.sumOf { it.bytesWritten.coerceAtMost(it.totalBytes) }
    } else {
      entries.sumOf { it.bytesWritten.coerceAtLeast(0L) }
    }
    val percent = if (allKnownTotals && sumTotal > 0L) {
      ((sumWritten * 100L) / sumTotal).toInt().coerceIn(0, 100)
    } else {
      0
    }
    return BackgroundTransferNotificationSummary(
      activeCount = entries.size,
      title = "Downloading ${entries.size} files\u2026",
      subtitle = formatTransferProgressSubtitle(sumWritten, sumTotal, percent),
      percent = percent,
      indeterminate = !allKnownTotals,
      singleTransferId = null,
      cancelLabel = resolvedCancel,
    )
  }
}

class T3BackgroundTransferActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    when (intent?.action) {
      T3BackgroundTransferService.ACTION_CANCEL_TRANSFER -> {
        val transferId = intent.getStringExtra(T3BackgroundTransferService.EXTRA_TRANSFER_ID)
        T3BackgroundTransferService.handleNotificationCancel(context, transferId)
      }
      T3BackgroundTransferService.ACTION_CANCEL_ALL_TRANSFERS -> {
        T3BackgroundTransferService.handleNotificationCancel(context, null)
      }
    }
  }
}

/**
 * Ref-counted `dataSync` foreground service keeping Android file downloads, image saves, and
 * shares alive across backgrounding with throttled progress notifications and bounded wake locks.
 */
class T3BackgroundTransferService : Service() {
  companion object {
    internal const val CHANNEL_ID = "glasscode-downloads"
    internal const val ONGOING_NOTIFICATION_ID = 73301
    internal const val COMPLETION_NOTIFICATION_ID_BASE = 73302
    internal const val COMPLETION_NOTIFICATION_TAG_PREFIX = "glasscode-download:"
    internal const val ACTION_START_OR_UPDATE =
      "expo.modules.t3nativecontrols.BACKGROUND_TRANSFER_UPDATE"
    internal const val ACTION_CANCEL_ALL_TRANSFERS =
      "expo.modules.t3nativecontrols.ACTION_CANCEL_ALL_TRANSFERS"
    internal const val ACTION_CANCEL_TRANSFER =
      "expo.modules.t3nativecontrols.ACTION_CANCEL_TRANSFER"
    internal const val EXTRA_TRANSFER_ID = "transferId"

    private const val DEFAULT_CHANNEL_NAME = "File downloads"
    private const val DEFAULT_CANCEL_LABEL = "Cancel"
    private const val WAKE_LOCK_TAG = "GlassCode:BackgroundTransfers"
    private const val WAKE_LOCK_TIMEOUT_MS = 15 * 60 * 1000L
    private const val WAKE_LOCK_REFRESH_INTERVAL_MS = 60 * 1000L
    private const val AUTO_STOP_MS = 60 * 60 * 1000L

    private val stateLock = Any()
    private val wakeLockMutex = Any()
    private val registry = BackgroundTransferRegistry()
    private val throttle = BackgroundTransferNotificationThrottle(minIntervalMs = 750L)

    @Volatile
    private var isForegroundStarted = false

    @Volatile
    private var serviceStartRequested = false

    private var currentChannelName: String = DEFAULT_CHANNEL_NAME
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastWakeLockAcquireMs: Long = Long.MIN_VALUE

    @Volatile
    internal var onCancelNativeDownload: ((transferId: String) -> Unit)? = null

    @Volatile
    internal var onCancelAllNativeDownloads: (() -> Unit)? = null

    @Volatile
    internal var onNotificationAction: ((payload: Map<String, Any?>) -> Unit)? = null

    internal fun completionNotificationId(transferId: String): Int =
      COMPLETION_NOTIFICATION_ID_BASE + ((transferId.hashCode() and 0x7fffffff) % 10_000)

    internal fun completionNotificationTag(transferId: String): String =
      "$COMPLETION_NOTIFICATION_TAG_PREFIX$transferId"

    fun isAppInForeground(): Boolean = runCatching {
      ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    }.getOrDefault(false)

    fun hasActiveTransfer(transferId: String): Boolean = synchronized(stateLock) {
      registry.contains(transferId)
    }

    fun beginTransfer(
      context: Context,
      transferId: String,
      fileName: String,
      channelName: String?,
      title: String?,
      cancelLabel: String?,
    ): Boolean {
      val appContext = context.applicationContext
      val resolvedChannelName: String
      val summary: BackgroundTransferNotificationSummary
      val alreadyStarted: Boolean
      synchronized(stateLock) {
        val cleanChannel = channelName?.trim()?.takeIf { it.isNotEmpty() }
        if (cleanChannel != null) {
          currentChannelName = cleanChannel
        }
        resolvedChannelName = currentChannelName
        val wasEmpty = registry.begin(
          transferId = transferId,
          fileName = fileName,
          titleOverride = title,
          cancelLabel = cancelLabel,
        )
        if (wasEmpty) {
          throttle.reset()
        }
        summary = registry.summarize(DEFAULT_CANCEL_LABEL) ?: return false
        alreadyStarted = isForegroundStarted || serviceStartRequested
        if (!alreadyStarted) {
          serviceStartRequested = true
        }
      }

      ensureChannel(appContext, resolvedChannelName)
      acquireOrRefreshWakeLock(appContext, force = true)

      if (alreadyStarted) {
        if (isForegroundStarted) {
          postOngoingNotification(appContext, summary, force = true)
        }
        return true
      }

      val intent = Intent(appContext, T3BackgroundTransferService::class.java)
        .setAction(ACTION_START_OR_UPDATE)
      return startServiceSafely(appContext, intent, alreadyForeground = false)
    }

    fun updateProgress(
      context: Context,
      transferId: String,
      bytesWritten: Long,
      totalBytes: Long,
    ) {
      val appContext = context.applicationContext
      val summary: BackgroundTransferNotificationSummary? = synchronized(stateLock) {
        if (!registry.update(transferId, bytesWritten, totalBytes)) {
          return@synchronized null
        }
        if (!isForegroundStarted) return@synchronized null
        val next = registry.summarize(DEFAULT_CANCEL_LABEL) ?: return@synchronized null
        if (!throttle.shouldPost(next, force = false)) return@synchronized null
        next
      }
      if (summary != null) {
        acquireOrRefreshWakeLock(appContext, force = false)
        runCatching {
          manager(appContext)?.notify(
            ONGOING_NOTIFICATION_ID,
            buildProgressNotification(appContext, summary),
          )
        }
      }
    }

    fun finishTransfer(
      context: Context,
      transferId: String,
      status: String,
      title: String?,
      body: String?,
    ) {
      val appContext = context.applicationContext
      val finishedEntry: BackgroundTransferEntry?
      val remainingSummary: BackgroundTransferNotificationSummary?
      val channelSnapshot: String
      val shouldStopService: Boolean
      synchronized(stateLock) {
        finishedEntry = registry.finish(transferId)
        remainingSummary = registry.summarize(DEFAULT_CANCEL_LABEL)
        channelSnapshot = currentChannelName
        shouldStopService = remainingSummary == null && (isForegroundStarted || serviceStartRequested)
        if (remainingSummary == null) {
          throttle.reset()
          isForegroundStarted = false
          serviceStartRequested = false
        }
      }

      if (remainingSummary != null) {
        if (isForegroundStarted) {
          postOngoingNotification(appContext, remainingSummary, force = true)
        }
      } else {
        releaseWakeLock()
        if (shouldStopService) {
          runCatching {
            appContext.stopService(Intent(appContext, T3BackgroundTransferService::class.java))
          }
        }
        runCatching { manager(appContext)?.cancel(ONGOING_NOTIFICATION_ID) }
      }

      if (status != "cancelled" && !isAppInForeground()) {
        postOutcomeNotification(
          context = appContext,
          channelName = channelSnapshot,
          transferId = transferId,
          fileName = finishedEntry?.fileName ?: "file",
          status = status,
          title = title,
          body = body,
        )
      }
    }

    internal fun handleNotificationCancel(context: Context, transferId: String?) {
      val appContext = context.applicationContext
      if (!transferId.isNullOrBlank()) {
        val remainingSummary: BackgroundTransferNotificationSummary?
        val shouldStop: Boolean
        synchronized(stateLock) {
          registry.finish(transferId)
          remainingSummary = registry.summarize(DEFAULT_CANCEL_LABEL)
          shouldStop = remainingSummary == null && (isForegroundStarted || serviceStartRequested)
          if (remainingSummary == null) {
            throttle.reset()
            isForegroundStarted = false
            serviceStartRequested = false
          }
        }

        runCatching { onCancelNativeDownload?.invoke(transferId) }
        runCatching {
          onNotificationAction?.invoke(
            mapOf(
              "action" to "cancel",
              "transferId" to transferId,
            ),
          )
        }

        if (remainingSummary != null && isForegroundStarted) {
          postOngoingNotification(appContext, remainingSummary, force = true)
        } else if (remainingSummary == null) {
          releaseWakeLock()
          if (shouldStop) {
            runCatching {
              appContext.stopService(Intent(appContext, T3BackgroundTransferService::class.java))
            }
          }
          runCatching { manager(appContext)?.cancel(ONGOING_NOTIFICATION_ID) }
        }
        return
      }

      val cancelledIds: List<String>
      val shouldStop: Boolean
      synchronized(stateLock) {
        cancelledIds = registry.cancelAll()
        throttle.reset()
        shouldStop = isForegroundStarted || serviceStartRequested
        isForegroundStarted = false
        serviceStartRequested = false
      }

      runCatching { onCancelAllNativeDownloads?.invoke() }
      runCatching {
        onNotificationAction?.invoke(
          mapOf(
            "action" to "cancel-all",
            "transferIds" to cancelledIds,
          ),
        )
      }
      releaseWakeLock()
      if (shouldStop) {
        runCatching {
          appContext.stopService(Intent(appContext, T3BackgroundTransferService::class.java))
        }
      }
      runCatching { manager(appContext)?.cancel(ONGOING_NOTIFICATION_ID) }
    }

    private fun handleTimeout(context: Context) {
      val cancelledIds: List<String>
      synchronized(stateLock) {
        cancelledIds = registry.cancelAll()
        throttle.reset()
        isForegroundStarted = false
        serviceStartRequested = false
      }
      runCatching { onCancelAllNativeDownloads?.invoke() }
      runCatching {
        onNotificationAction?.invoke(
          mapOf(
            "action" to "timeout",
            "transferIds" to cancelledIds,
          ),
        )
      }
      releaseWakeLock()
      runCatching { manager(context.applicationContext)?.cancel(ONGOING_NOTIFICATION_ID) }
    }

    private fun startServiceSafely(
      appContext: Context,
      intent: Intent,
      alreadyForeground: Boolean,
    ): Boolean {
      return try {
        if (alreadyForeground) {
          appContext.startService(intent)
        } else {
          ContextCompat.startForegroundService(appContext, intent)
        }
        true
      } catch (error: IllegalStateException) {
        synchronized(stateLock) {
          serviceStartRequested = false
        }
        if (
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          error is ForegroundServiceStartNotAllowedException
        ) {
          false
        } else {
          false
        }
      } catch (_: SecurityException) {
        synchronized(stateLock) {
          serviceStartRequested = false
        }
        false
      }
    }

    private fun postOngoingNotification(
      context: Context,
      summary: BackgroundTransferNotificationSummary,
      force: Boolean,
    ) {
      val shouldPost = synchronized(stateLock) {
        throttle.shouldPost(summary, force = force)
      }
      if (!shouldPost) return
      runCatching {
        manager(context)?.notify(
          ONGOING_NOTIFICATION_ID,
          buildProgressNotification(context, summary),
        )
      }
    }

    private fun postOutcomeNotification(
      context: Context,
      channelName: String,
      transferId: String,
      fileName: String,
      status: String,
      title: String?,
      body: String?,
    ) {
      ensureChannel(context, channelName)
      val isSavedToDownloads = status == "saved"
      val isFailed = status == "failed"
      val resolvedTitle = title?.trim()?.takeIf { it.isNotEmpty() } ?: when {
        isSavedToDownloads -> "Saved to Downloads: $fileName"
        isFailed -> "Download failed: $fileName"
        else -> fileName
      }
      val resolvedBody = body?.trim()?.takeIf { it.isNotEmpty() }
      val notifId = completionNotificationId(transferId)
      val tapIntent = if (isSavedToDownloads) {
        openDownloadsPendingIntent(context, notifId) ?: launchAppPendingIntent(context, notifId)
      } else {
        launchAppPendingIntent(context, notifId)
      }

      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(if (isFailed) NotificationCompat.CATEGORY_ERROR else NotificationCompat.CATEGORY_STATUS)
        .setOngoing(false)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setSmallIcon(R.drawable.glasscode_download_mark)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentTitle(resolvedTitle)
      if (resolvedBody != null) {
        builder.setContentText(resolvedBody)
      }
      if (tapIntent != null) {
        builder.setContentIntent(tapIntent)
      }
      runCatching {
        manager(context)?.notify(completionNotificationTag(transferId), notifId, builder.build())
      }
    }

    private fun acquireOrRefreshWakeLock(context: Context, force: Boolean) {
      synchronized(wakeLockMutex) {
        val now = SystemClock.uptimeMillis()
        val existing = wakeLock
        if (
          !force &&
          existing != null &&
          existing.isHeld &&
          lastWakeLockAcquireMs != Long.MIN_VALUE &&
          now - lastWakeLockAcquireMs < WAKE_LOCK_REFRESH_INTERVAL_MS
        ) {
          return
        }
        runCatching {
          val lock = existing ?: context.applicationContext
            .getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
            ?.apply { setReferenceCounted(false) }
          if (lock != null) {
            wakeLock = lock
            lock.acquire(WAKE_LOCK_TIMEOUT_MS)
            lastWakeLockAcquireMs = now
          }
        }
      }
    }

    private fun releaseWakeLock() {
      synchronized(wakeLockMutex) {
        val lock = wakeLock
        lastWakeLockAcquireMs = Long.MIN_VALUE
        if (lock != null && lock.isHeld) {
          runCatching { lock.release() }
        }
      }
    }

    private fun manager(context: Context): NotificationManager? =
      context.getSystemService(NotificationManager::class.java)

    private fun ensureChannel(context: Context, channelName: String) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val notificationManager = manager(context) ?: return
      val channel = NotificationChannel(
        CHANNEL_ID,
        channelName,
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        setSound(null, null)
        enableVibration(false)
      }
      notificationManager.createNotificationChannel(channel)
    }

    private fun launchAppPendingIntent(context: Context, requestCode: Int): PendingIntent? {
      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?: return null
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      return PendingIntent.getActivity(
        context,
        requestCode,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    private fun openDownloadsPendingIntent(context: Context, requestCode: Int): PendingIntent? {
      val downloadsIntent = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      if (downloadsIntent.resolveActivity(context.packageManager) == null) {
        return null
      }
      return PendingIntent.getActivity(
        context,
        requestCode,
        downloadsIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    private fun buildCancelPendingIntent(
      context: Context,
      singleTransferId: String?,
    ): PendingIntent {
      val intent = Intent(context, T3BackgroundTransferActionReceiver::class.java).apply {
        if (singleTransferId != null) {
          action = ACTION_CANCEL_TRANSFER
          putExtra(EXTRA_TRANSFER_ID, singleTransferId)
        } else {
          action = ACTION_CANCEL_ALL_TRANSFERS
        }
      }
      return PendingIntent.getBroadcast(
        context,
        ONGOING_NOTIFICATION_ID,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }

    private fun buildProgressNotification(
      context: Context,
      summary: BackgroundTransferNotificationSummary,
    ): Notification {
      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setShowWhen(false)
        .setSmallIcon(R.drawable.glasscode_download_mark)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentTitle(summary.title)
        .setProgress(100, summary.percent.coerceIn(0, 100), summary.indeterminate)
        .addAction(
          0,
          summary.cancelLabel,
          buildCancelPendingIntent(context, summary.singleTransferId),
        )
      if (!summary.subtitle.isNullOrBlank()) {
        builder.setContentText(summary.subtitle)
      }
      launchAppPendingIntent(context, ONGOING_NOTIFICATION_ID)?.let {
        builder.setContentIntent(it)
      }
      return builder.build()
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val autoStopRunnable = Runnable { stopSelf() }
  private var isInForeground = false

  override fun onBind(intent: Intent?): IBinder? = null

  private fun foregroundServiceType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
    } else {
      0
    }

  private fun promoteMinimalForeground(): Boolean {
    val channelName = synchronized(stateLock) { currentChannelName }
    ensureChannel(this, channelName)
    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setSmallIcon(R.drawable.glasscode_download_mark)
      .setShowWhen(false)
      .build()
    val started = try {
      ServiceCompat.startForeground(
        this,
        ONGOING_NOTIFICATION_ID,
        notification,
        foregroundServiceType(),
      )
      true
    } catch (_: IllegalStateException) {
      false
    } catch (_: SecurityException) {
      false
    }
    if (started) {
      isInForeground = true
    }
    return started
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Always promote before inspecting active state so fast completions never trigger
    // ForegroundServiceDidNotStartInTimeException after ContextCompat.startForegroundService.
    if (!isInForeground) {
      val promoted = promoteMinimalForeground()
      if (!promoted) {
        synchronized(stateLock) {
          isForegroundStarted = false
          serviceStartRequested = false
        }
        releaseWakeLock()
        stopSelf()
        return START_NOT_STICKY
      }
    }

    if (
      intent?.action == ACTION_CANCEL_TRANSFER ||
      intent?.action == ACTION_CANCEL_ALL_TRANSFERS
    ) {
      val targetId = if (intent.action == ACTION_CANCEL_TRANSFER) {
        intent.getStringExtra(EXTRA_TRANSFER_ID)
      } else {
        null
      }
      handleNotificationCancel(this, targetId)
      val stillHasTransfers = synchronized(stateLock) { !registry.isEmpty() }
      if (!stillHasTransfers) {
        if (isInForeground) {
          runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
          isInForeground = false
        }
        stopSelf()
      }
      return START_NOT_STICKY
    }

    val summary: BackgroundTransferNotificationSummary?
    val channelName: String
    synchronized(stateLock) {
      channelName = currentChannelName
      summary = registry.summarize(DEFAULT_CANCEL_LABEL)
    }

    ensureChannel(this, channelName)
    if (summary == null) {
      synchronized(stateLock) {
        isForegroundStarted = false
        serviceStartRequested = false
      }
      releaseWakeLock()
      if (isInForeground) {
        runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
        isInForeground = false
      }
      stopSelf()
      return START_NOT_STICKY
    }

    val notification = buildProgressNotification(this, summary)
    val started = try {
      ServiceCompat.startForeground(
        this,
        ONGOING_NOTIFICATION_ID,
        notification,
        foregroundServiceType(),
      )
      true
    } catch (_: IllegalStateException) {
      false
    } catch (_: SecurityException) {
      false
    }
    if (!started) {
      synchronized(stateLock) {
        isForegroundStarted = false
        serviceStartRequested = false
      }
      releaseWakeLock()
      stopSelf()
      return START_NOT_STICKY
    }

    isInForeground = true
    val stillActive = synchronized(stateLock) {
      if (!registry.isEmpty()) {
        isForegroundStarted = true
        serviceStartRequested = false
        throttle.shouldPost(summary, force = true)
        true
      } else {
        isForegroundStarted = false
        serviceStartRequested = false
        false
      }
    }
    if (!stillActive) {
      releaseWakeLock()
      runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
      isInForeground = false
      stopSelf()
      return START_NOT_STICKY
    }

    acquireOrRefreshWakeLock(this, force = false)
    mainHandler.removeCallbacks(autoStopRunnable)
    mainHandler.postDelayed(autoStopRunnable, AUTO_STOP_MS)
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    handleTimeout(this)
    if (isInForeground) {
      runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
      isInForeground = false
    }
    stopSelf(startId)
  }

  override fun onDestroy() {
    mainHandler.removeCallbacks(autoStopRunnable)
    synchronized(stateLock) {
      isForegroundStarted = false
      serviceStartRequested = false
    }
    releaseWakeLock()
    if (isInForeground) {
      runCatching { ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE) }
      isInForeground = false
    }
    super.onDestroy()
  }
}
