package expo.modules.t3liquidglass

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

internal class DownloadNotificationThrottle(
  private val minIntervalMs: Long = 1_000L,
  private val clockMillis: () -> Long = { SystemClock.uptimeMillis() },
) {
  private var lastPostedMs: Long = Long.MIN_VALUE
  private var lastPostedPercent: Int = -1

  fun reset() {
    lastPostedMs = Long.MIN_VALUE
    lastPostedPercent = -1
  }

  fun shouldPost(percent: Int): Boolean {
    val clamped = percent.coerceIn(0, 100)
    if (lastPostedMs != Long.MIN_VALUE && clamped == lastPostedPercent) return false
    val now = clockMillis()
    if (lastPostedMs != Long.MIN_VALUE && now - lastPostedMs < minIntervalMs) return false
    lastPostedMs = now
    lastPostedPercent = clamped
    return true
  }
}

internal fun formatDownloadProgressTitle(
  template: String?,
  version: String?,
  percent: Int,
): String {
  val clamped = percent.coerceIn(0, 100)
  if (!template.isNullOrBlank()) {
    return template.replace("{percent}", clamped.toString())
  }
  val versionLabel = version?.trim()?.takeIf { it.isNotEmpty() }?.let { "v${it.removePrefix("v")}" }
  return if (versionLabel != null) {
    "Downloading GlassCode $versionLabel\u2026 $clamped%"
  } else {
    "Downloading GlassCode update\u2026 $clamped%"
  }
}

internal fun formatReadyNotificationTitle(title: String?, version: String?): String {
  if (!title.isNullOrBlank()) return title
  val versionLabel = version?.trim()?.takeIf { it.isNotEmpty() }?.let { "v${it.removePrefix("v")}" }
  return if (versionLabel != null) {
    "Update $versionLabel ready"
  } else {
    "Update ready"
  }
}

/**
 * Keeps the Android process alive while a user-initiated GlassCode APK update downloads
 * and shows a throttled progress notification; posts a tappable ready notification if the
 * download finishes while the app is backgrounded.
 */
class GlassCodeApkDownloadService : Service() {
  private data class ServiceSnapshot(
    val active: Boolean,
    val channelName: String,
    val template: String?,
    val version: String?,
    val percent: Int,
    val indeterminate: Boolean,
  )

  companion object {
    internal const val CHANNEL_ID = "glasscode-app-updates"
    internal const val DOWNLOAD_NOTIFICATION_ID = 73101
    internal const val READY_NOTIFICATION_ID = 73102
    private const val DEFAULT_CHANNEL_NAME = "App updates"
    private const val DEFAULT_READY_BODY = "Tap to install"
    private const val ACTION_START = "expo.modules.t3liquidglass.APK_DOWNLOAD_START"
    private const val EXTRA_SESSION_ID = "sessionId"
    private const val AUTO_STOP_MS = 30 * 60 * 1000L

    private val stateLock = Any()

    @Volatile
    private var activeSessionId: Long = 0L

    @Volatile
    private var isDownloadActive: Boolean = false

    @Volatile
    private var isForegroundStarted: Boolean = false

    private var currentVersion: String? = null
    private var currentChannelName: String = DEFAULT_CHANNEL_NAME
    private var currentProgressTemplate: String? = null
    private var currentPercent: Int = 0
    private var currentIndeterminate: Boolean = true
    private val throttle = DownloadNotificationThrottle(minIntervalMs = 1_000L)

    fun isAppInForeground(context: Context): Boolean = runCatching {
      val info = ActivityManager.RunningAppProcessInfo()
      ActivityManager.getMyMemoryState(info)
      info.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }.getOrDefault(false)

    fun startDownload(
      context: Context,
      version: String?,
      channelName: String?,
      progressTitleTemplate: String?,
      hasActiveActivity: Boolean = false,
    ): Long {
      val appContext = context.applicationContext
      val sessionId: Long
      val resolvedChannelName: String
      val shouldStartService: Boolean
      synchronized(stateLock) {
        sessionId = activeSessionId + 1L
        activeSessionId = sessionId
        isDownloadActive = true
        currentVersion = version?.trim()?.takeIf { it.isNotEmpty() }
        resolvedChannelName = channelName?.trim()?.takeIf { it.isNotEmpty() } ?: DEFAULT_CHANNEL_NAME
        currentChannelName = resolvedChannelName
        currentProgressTemplate = progressTitleTemplate?.trim()?.takeIf { it.isNotEmpty() }
        currentPercent = 0
        currentIndeterminate = true
        throttle.reset()
        shouldStartService = hasActiveActivity || isAppInForeground(appContext)
      }

      cancelReadyNotification(appContext)
      ensureChannel(appContext, resolvedChannelName)
      if (shouldStartService) {
        val intent = Intent(appContext, GlassCodeApkDownloadService::class.java)
          .setAction(ACTION_START)
          .putExtra(EXTRA_SESSION_ID, sessionId)
        runCatching {
          if (isForegroundStarted) {
            appContext.startService(intent)
          } else {
            ContextCompat.startForegroundService(appContext, intent)
          }
        }
      }
      return sessionId
    }

    fun updateProgress(
      context: Context,
      sessionId: Long,
      progress: Double,
      totalBytes: Long,
    ) {
      val appContext = context.applicationContext
      val notification: Notification? = synchronized(stateLock) {
        if (!isDownloadActive || activeSessionId != sessionId) return@synchronized null
        val percent = (progress * 100.0).toInt().coerceIn(0, 100)
        val indeterminate = totalBytes <= 0L && percent == 0
        currentPercent = percent
        currentIndeterminate = indeterminate
        if (!isForegroundStarted) return@synchronized null
        if (!throttle.shouldPost(percent)) return@synchronized null
        buildProgressNotification(
          context = appContext,
          template = currentProgressTemplate,
          version = currentVersion,
          percent = percent,
          indeterminate = indeterminate,
        )
      }
      if (notification != null) {
        runCatching {
          manager(appContext)?.notify(DOWNLOAD_NOTIFICATION_ID, notification)
        }
      }
    }

    fun finishDownload(
      context: Context,
      sessionId: Long,
      showReadyNotification: Boolean,
      readyTitle: String?,
      readyBody: String?,
    ) {
      val appContext = context.applicationContext
      val versionSnapshot: String?
      val channelNameSnapshot: String
      val stopNow: Boolean
      synchronized(stateLock) {
        if (activeSessionId != sessionId) return
        isDownloadActive = false
        versionSnapshot = currentVersion
        channelNameSnapshot = currentChannelName
        stopNow = isForegroundStarted
      }
      if (stopNow) {
        runCatching {
          appContext.stopService(Intent(appContext, GlassCodeApkDownloadService::class.java))
        }
        runCatching { manager(appContext)?.cancel(DOWNLOAD_NOTIFICATION_ID) }
      }
      if (showReadyNotification) {
        ensureChannel(appContext, channelNameSnapshot)
        val notification = buildReadyNotification(
          context = appContext,
          version = versionSnapshot,
          title = readyTitle,
          body = readyBody,
        )
        runCatching { manager(appContext)?.notify(READY_NOTIFICATION_ID, notification) }
      }
    }

    fun failDownload(context: Context, sessionId: Long) {
      val appContext = context.applicationContext
      val stopNow: Boolean
      synchronized(stateLock) {
        if (activeSessionId != sessionId) return
        isDownloadActive = false
        stopNow = isForegroundStarted
      }
      if (stopNow) {
        runCatching {
          appContext.stopService(Intent(appContext, GlassCodeApkDownloadService::class.java))
        }
        runCatching { manager(appContext)?.cancel(DOWNLOAD_NOTIFICATION_ID) }
      }
      cancelReadyNotification(appContext)
    }

    fun cancelReadyNotification(context: Context) {
      runCatching { manager(context.applicationContext)?.cancel(READY_NOTIFICATION_ID) }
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
      )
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

    private fun buildProgressNotification(
      context: Context,
      template: String?,
      version: String?,
      percent: Int,
      indeterminate: Boolean,
    ): Notification {
      val title = formatDownloadProgressTitle(template, version, percent)
      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setShowWhen(false)
        .setSmallIcon(R.drawable.glasscode_update_mark)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentTitle(title)
        .setProgress(100, percent.coerceIn(0, 100), indeterminate)
      launchAppPendingIntent(context, DOWNLOAD_NOTIFICATION_ID)?.let {
        builder.setContentIntent(it)
      }
      return builder.build()
    }

    private fun buildReadyNotification(
      context: Context,
      version: String?,
      title: String?,
      body: String?,
    ): Notification {
      val resolvedTitle = formatReadyNotificationTitle(title, version)
      val resolvedBody = body?.trim()?.takeIf { it.isNotEmpty() } ?: DEFAULT_READY_BODY
      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setOngoing(false)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setSmallIcon(R.drawable.glasscode_update_mark)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentTitle(resolvedTitle)
        .setContentText(resolvedBody)
      launchAppPendingIntent(context, READY_NOTIFICATION_ID)?.let {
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

  private fun promoteMinimalForeground() {
    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setSmallIcon(R.drawable.glasscode_update_mark)
      .setShowWhen(false)
      .build()
    val started = runCatching {
      ServiceCompat.startForeground(this, DOWNLOAD_NOTIFICATION_ID, notification, foregroundServiceType())
      true
    }.getOrDefault(false)
    if (started) {
      isInForeground = true
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val snapshot = synchronized(stateLock) {
      ServiceSnapshot(
        active = isDownloadActive && intent?.action == ACTION_START,
        channelName = currentChannelName,
        template = currentProgressTemplate,
        version = currentVersion,
        percent = currentPercent,
        indeterminate = currentIndeterminate,
      )
    }

    ensureChannel(this, snapshot.channelName)
    if (!snapshot.active) {
      if (!isInForeground) {
        promoteMinimalForeground()
      }
      synchronized(stateLock) {
        isForegroundStarted = false
      }
      stopSelf()
      return START_NOT_STICKY
    }

    val notification = buildProgressNotification(
      context = this,
      template = snapshot.template,
      version = snapshot.version,
      percent = snapshot.percent,
      indeterminate = snapshot.indeterminate,
    )
    val started = runCatching {
      ServiceCompat.startForeground(this, DOWNLOAD_NOTIFICATION_ID, notification, foregroundServiceType())
      true
    }.getOrDefault(false)
    if (!started) {
      synchronized(stateLock) {
        isForegroundStarted = false
      }
      stopSelf()
      return START_NOT_STICKY
    }

    isInForeground = true
    val stillActive = synchronized(stateLock) {
      if (isDownloadActive) {
        isForegroundStarted = true
        true
      } else {
        isForegroundStarted = false
        false
      }
    }
    if (!stillActive) {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
      stopSelf()
      return START_NOT_STICKY
    }

    mainHandler.removeCallbacks(autoStopRunnable)
    mainHandler.postDelayed(autoStopRunnable, AUTO_STOP_MS)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    mainHandler.removeCallbacks(autoStopRunnable)
    synchronized(stateLock) {
      isForegroundStarted = false
    }
    if (isInForeground) {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
    }
    super.onDestroy()
  }
}
