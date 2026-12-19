package expo.modules.t3liquidglass

import android.app.ForegroundServiceStartNotAllowedException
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
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner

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
    private const val WAKE_LOCK_TAG = "GlassCode:ApkUpdateDownload"
    private const val WAKE_LOCK_TIMEOUT_MS = 15 * 60 * 1000L
    private const val WAKE_LOCK_REFRESH_INTERVAL_MS = 60 * 1000L
    private const val AUTO_STOP_MS = 30 * 60 * 1000L

    private val stateLock = Any()
    private val wakeLockMutex = Any()

    @Volatile
    private var activeSessionId: Long = 0L

    @Volatile
    private var preparedSessionId: Long = 0L

    @Volatile
    private var isDownloadActive: Boolean = false

    @Volatile
    private var isForegroundStarted: Boolean = false

    @Volatile
    private var serviceStartRequested: Boolean = false

    private var currentVersion: String? = null
    private var currentChannelName: String = DEFAULT_CHANNEL_NAME
    private var currentProgressTemplate: String? = null
    private var currentPercent: Int = 0
    private var currentIndeterminate: Boolean = true
    private val throttle = DownloadNotificationThrottle(minIntervalMs = 1_000L)
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastWakeLockAcquireMs: Long = Long.MIN_VALUE

    fun isAppInForeground(): Boolean = runCatching {
      ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    }.getOrDefault(false)

    fun isAppInForeground(@Suppress("UNUSED_PARAMETER") context: Context): Boolean =
      isAppInForeground()

    /**
     * Starts the foreground service lease immediately while the user is still in the foreground,
     * before async pre-download steps such as fetching `SHA256SUMS.txt`.
     */
    fun prepareDownload(
      context: Context,
      version: String?,
      channelName: String? = null,
      progressTitleTemplate: String? = null,
    ): Long {
      val appContext = context.applicationContext
      val sessionId: Long
      val resolvedChannelName: String
      val shouldStartService: Boolean
      val alreadyStarted: Boolean
      synchronized(stateLock) {
        val cleanVersion = version?.trim()?.takeIf { it.isNotEmpty() }
        val cleanChannel = channelName?.trim()?.takeIf { it.isNotEmpty() }
        val cleanTemplate = progressTitleTemplate?.trim()?.takeIf { it.isNotEmpty() }
        if (isDownloadActive && preparedSessionId == activeSessionId && activeSessionId > 0L) {
          if (cleanVersion != null) currentVersion = cleanVersion
          if (cleanChannel != null) currentChannelName = cleanChannel
          if (cleanTemplate != null) currentProgressTemplate = cleanTemplate
          sessionId = activeSessionId
          resolvedChannelName = currentChannelName
          alreadyStarted = isForegroundStarted || serviceStartRequested
          shouldStartService = !alreadyStarted && isAppInForeground()
          if (shouldStartService) {
            serviceStartRequested = true
          }
        } else {
          sessionId = activeSessionId + 1L
          activeSessionId = sessionId
          preparedSessionId = sessionId
          isDownloadActive = true
          currentVersion = cleanVersion
          resolvedChannelName = cleanChannel ?: DEFAULT_CHANNEL_NAME
          currentChannelName = resolvedChannelName
          currentProgressTemplate = cleanTemplate
          currentPercent = 0
          currentIndeterminate = true
          throttle.reset()
          alreadyStarted = isForegroundStarted || serviceStartRequested
          shouldStartService = alreadyStarted || isAppInForeground()
          if (shouldStartService && !alreadyStarted) {
            serviceStartRequested = true
          }
        }
      }

      cancelReadyNotification(appContext)
      ensureChannel(appContext, resolvedChannelName)
      acquireOrRefreshWakeLock(appContext, force = true)
      if (shouldStartService && !(alreadyStarted && !isForegroundStarted)) {
        startServiceSafely(appContext, sessionId)
      }
      return sessionId
    }

    fun cancelPreparedDownload(context: Context) {
      val appContext = context.applicationContext
      val stopNow: Boolean
      synchronized(stateLock) {
        if (preparedSessionId <= 0L || preparedSessionId != activeSessionId) return
        preparedSessionId = 0L
        isDownloadActive = false
        stopNow = isForegroundStarted || serviceStartRequested
        isForegroundStarted = false
        serviceStartRequested = false
      }
      releaseWakeLock()
      if (stopNow) {
        runCatching {
          appContext.stopService(Intent(appContext, GlassCodeApkDownloadService::class.java))
        }
        runCatching { manager(appContext)?.cancel(DOWNLOAD_NOTIFICATION_ID) }
      }
    }

    fun startDownload(
      context: Context,
      version: String?,
      channelName: String?,
      progressTitleTemplate: String?,
    ): Long {
      val appContext = context.applicationContext
      val sessionId: Long
      val resolvedChannelName: String
      val shouldStartService: Boolean
      val reusingPrepared: Boolean
      synchronized(stateLock) {
        val cleanVersion = version?.trim()?.takeIf { it.isNotEmpty() }
        val cleanChannel = channelName?.trim()?.takeIf { it.isNotEmpty() }
        val cleanTemplate = progressTitleTemplate?.trim()?.takeIf { it.isNotEmpty() }

        if (isDownloadActive && preparedSessionId == activeSessionId && activeSessionId > 0L) {
          reusingPrepared = true
          sessionId = activeSessionId
          preparedSessionId = 0L
          if (cleanVersion != null) currentVersion = cleanVersion
          if (cleanChannel != null) currentChannelName = cleanChannel
          if (cleanTemplate != null) currentProgressTemplate = cleanTemplate
          resolvedChannelName = currentChannelName
          shouldStartService = !isForegroundStarted && !serviceStartRequested && isAppInForeground()
          if (shouldStartService) {
            serviceStartRequested = true
          }
        } else {
          reusingPrepared = false
          sessionId = activeSessionId + 1L
          activeSessionId = sessionId
          preparedSessionId = 0L
          isDownloadActive = true
          currentVersion = cleanVersion
          resolvedChannelName = cleanChannel ?: DEFAULT_CHANNEL_NAME
          currentChannelName = resolvedChannelName
          currentProgressTemplate = cleanTemplate
          currentPercent = 0
          currentIndeterminate = true
          throttle.reset()
          val canStart = isForegroundStarted || serviceStartRequested || isAppInForeground()
          shouldStartService = canStart && !(serviceStartRequested && !isForegroundStarted)
          if (canStart && !isForegroundStarted && !serviceStartRequested) {
            serviceStartRequested = true
          }
        }
      }

      cancelReadyNotification(appContext)
      ensureChannel(appContext, resolvedChannelName)
      acquireOrRefreshWakeLock(appContext, force = true)
      if (shouldStartService) {
        startServiceSafely(appContext, sessionId)
      } else if (reusingPrepared && isForegroundStarted) {
        val notification = synchronized(stateLock) {
          if (!isDownloadActive || activeSessionId != sessionId) return@synchronized null
          buildProgressNotification(
            context = appContext,
            template = currentProgressTemplate,
            version = currentVersion,
            percent = currentPercent,
            indeterminate = currentIndeterminate,
          )
        }
        if (notification != null) {
          runCatching { manager(appContext)?.notify(DOWNLOAD_NOTIFICATION_ID, notification) }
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
        acquireOrRefreshWakeLock(appContext, force = false)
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
        preparedSessionId = 0L
        versionSnapshot = currentVersion
        channelNameSnapshot = currentChannelName
        stopNow = isForegroundStarted || serviceStartRequested
        isForegroundStarted = false
        serviceStartRequested = false
      }
      releaseWakeLock()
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
        preparedSessionId = 0L
        stopNow = isForegroundStarted || serviceStartRequested
        isForegroundStarted = false
        serviceStartRequested = false
      }
      releaseWakeLock()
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

    private fun startServiceSafely(appContext: Context, sessionId: Long) {
      val intent = Intent(appContext, GlassCodeApkDownloadService::class.java)
        .setAction(ACTION_START)
        .putExtra(EXTRA_SESSION_ID, sessionId)
      try {
        if (isForegroundStarted) {
          appContext.startService(intent)
        } else {
          ContextCompat.startForegroundService(appContext, intent)
        }
      } catch (error: IllegalStateException) {
        synchronized(stateLock) {
          serviceStartRequested = false
        }
        if (
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          error is ForegroundServiceStartNotAllowedException
        ) {
          // Graceful fallback if app transitioned to background before FGS start.
        }
      } catch (_: SecurityException) {
        synchronized(stateLock) {
          serviceStartRequested = false
        }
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

  private fun promoteMinimalForeground(): Boolean {
    val channelName = synchronized(stateLock) { currentChannelName }
    ensureChannel(this, channelName)
    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setSmallIcon(R.drawable.glasscode_update_mark)
      .setShowWhen(false)
      .build()
    val started = try {
      ServiceCompat.startForeground(this, DOWNLOAD_NOTIFICATION_ID, notification, foregroundServiceType())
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

    val notification = buildProgressNotification(
      context = this,
      template = snapshot.template,
      version = snapshot.version,
      percent = snapshot.percent,
      indeterminate = snapshot.indeterminate,
    )
    val started = try {
      ServiceCompat.startForeground(this, DOWNLOAD_NOTIFICATION_ID, notification, foregroundServiceType())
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
      if (isDownloadActive) {
        isForegroundStarted = true
        serviceStartRequested = false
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
    GlassCodeApkUpdater.cancelActiveDownload()
    synchronized(stateLock) {
      isDownloadActive = false
      preparedSessionId = 0L
      isForegroundStarted = false
      serviceStartRequested = false
    }
    releaseWakeLock()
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
