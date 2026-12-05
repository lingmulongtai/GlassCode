package expo.modules.t3agentnotifications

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
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner

class AgentLocalMonitorDismissReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AgentLocalMonitorService.dismiss(context)
  }
}

/**
 * Keeps the Android process alive only while agents are actively running on a
 * direct-connection or non-FCM build, then tears down as soon as runs become idle.
 */
class AgentLocalMonitorService : Service() {
  companion object {
    internal const val LOCAL_MONITOR_ID = 73002
    private const val AUTO_STOP_MS = 90 * 60 * 1000L
    internal const val ACTION_UPDATE = "expo.modules.t3agentnotifications.LOCAL_MONITOR_UPDATE"
    internal const val ACTION_STOP = "expo.modules.t3agentnotifications.LOCAL_MONITOR_STOP"
    private const val EXTRA_TITLE = "title"
    private const val EXTRA_BODY = "body"
    private const val EXTRA_PATH = "path"
    private const val EXTRA_SCHEME = "scheme"
    private const val EXTRA_DISMISS_LABEL = "dismissLabel"

    @Volatile
    internal var isRunning = false
      private set

    @Volatile
    internal var dismissedUntilIdle = false
      private set

    fun update(
      context: Context,
      activeCount: Int,
      title: String,
      body: String,
      path: String?,
      scheme: String,
      dismissLabel: String
    ): Boolean {
      if (activeCount <= 0) {
        stop(context, resetDismissed = true)
        return false
      }
      if (dismissedUntilIdle) return false
      if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
        stop(context, resetDismissed = false)
        return false
      }
      val canStart = isRunning ||
        ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
      if (!canStart) return false

      val intent = Intent(context, AgentLocalMonitorService::class.java)
        .setAction(ACTION_UPDATE)
        .putExtra(EXTRA_TITLE, title.take(120))
        .putExtra(EXTRA_BODY, body.take(240))
        .putExtra(EXTRA_PATH, path)
        .putExtra(EXTRA_SCHEME, scheme)
        .putExtra(EXTRA_DISMISS_LABEL, dismissLabel.ifBlank { "Dismiss" }.take(40))
      return runCatching {
        if (isRunning) {
          context.startService(intent)
        } else {
          ContextCompat.startForegroundService(context, intent)
        }
        true
      }.getOrDefault(false)
    }

    fun dismiss(context: Context) {
      dismissedUntilIdle = true
      stop(context, resetDismissed = false)
    }

    fun stop(context: Context, resetDismissed: Boolean = true) {
      if (resetDismissed) {
        dismissedUntilIdle = false
      }
      if (isRunning) {
        runCatching { context.stopService(Intent(context, AgentLocalMonitorService::class.java)) }
      }
      isRunning = false
      context.getSystemService(NotificationManager::class.java)?.cancel(LOCAL_MONITOR_ID)
    }

    internal fun resetForTest(context: Context) {
      stop(context, resetDismissed = true)
    }
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private val autoStopRunnable = Runnable { stopSelf() }
  private var isInForeground = false

  override fun onBind(intent: Intent?): IBinder? = null

  private fun foregroundServiceType(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
    } else {
      0
    }

  private fun promoteMinimalForeground() {
    AgentNotifications.channels(this)
    val notification = NotificationCompat.Builder(this, AgentNotifications.ACTIVITY_CHANNEL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setSmallIcon(R.drawable.agent_activity_mark)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setShowWhen(false)
      .build()
    val started = runCatching {
      ServiceCompat.startForeground(this, LOCAL_MONITOR_ID, notification, foregroundServiceType())
    }.isSuccess
    if (started) {
      isInForeground = true
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null || intent.action != ACTION_UPDATE || dismissedUntilIdle) {
      if (!isInForeground) {
        promoteMinimalForeground()
      }
      isRunning = false
      stopSelf()
      return START_NOT_STICKY
    }

    AgentNotifications.channels(this)
    val title = intent.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "Agent running"
    val body = intent.getStringExtra(EXTRA_BODY).orEmpty()
    val path = intent.getStringExtra(EXTRA_PATH)
    val scheme = intent.getStringExtra(EXTRA_SCHEME)?.takeIf { it.isNotBlank() } ?: "t3code"
    val dismissLabel = intent.getStringExtra(EXTRA_DISMISS_LABEL)?.takeIf { it.isNotBlank() }
      ?: "Dismiss"

    val dismissIntent = PendingIntent.getBroadcast(
      this,
      LOCAL_MONITOR_ID,
      Intent(this, AgentLocalMonitorDismissReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val openIntent = AgentNotifications.contentIntent(this, scheme, path, LOCAL_MONITOR_ID)
    val builder = NotificationCompat.Builder(this, AgentNotifications.ACTIVITY_CHANNEL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setSmallIcon(R.drawable.agent_activity_mark)
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setShowWhen(false)
      .setContentTitle(title)
      .setContentIntent(openIntent)
      .addAction(0, dismissLabel, dismissIntent)
    if (body.isNotBlank()) {
      builder.setContentText(body)
    }

    val started = runCatching {
      ServiceCompat.startForeground(this, LOCAL_MONITOR_ID, builder.build(), foregroundServiceType())
    }.isSuccess
    if (!started) {
      stopSelf()
      return START_NOT_STICKY
    }

    isInForeground = true
    isRunning = true
    mainHandler.removeCallbacks(autoStopRunnable)
    mainHandler.postDelayed(autoStopRunnable, AUTO_STOP_MS)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    mainHandler.removeCallbacks(autoStopRunnable)
    isRunning = false
    isInForeground = false
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }
}
