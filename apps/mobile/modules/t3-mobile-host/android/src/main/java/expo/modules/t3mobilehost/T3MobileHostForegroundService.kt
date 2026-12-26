package expo.modules.t3mobilehost

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

class T3MobileHostForegroundService : Service() {

  companion object {
    const val CHANNEL_ID = "glasscode_mobile_host"
    const val CHANNEL_NAME = "Mobile Environment Host"
    const val NOTIFICATION_ID = 73041

    private const val ACTION_START = "expo.modules.t3mobilehost.ACTION_START"
    private const val ACTION_STOP = "expo.modules.t3mobilehost.ACTION_STOP"
    private const val EXTRA_PORT = "port"
    private const val EXTRA_CLIENTS = "clients"

    @Volatile
    var onStopRequested: (() -> Unit)? = null

    @Volatile
    var isRunning: Boolean = false
      private set

    fun start(context: Context, port: Int, connectedClients: Int = 0): Boolean {
      val appCtx = context.applicationContext
      if (isRunning) {
        updateStatus(appCtx, port, connectedClients)
        return true
      }
      val intent = Intent(appCtx, T3MobileHostForegroundService::class.java)
        .setAction(ACTION_START)
        .putExtra(EXTRA_PORT, port)
        .putExtra(EXTRA_CLIENTS, connectedClients)
      return runCatching {
        ContextCompat.startForegroundService(appCtx, intent)
        true
      }.getOrDefault(false)
    }

    fun updateStatus(context: Context, port: Int, connectedClients: Int) {
      if (!isRunning) return
      val appCtx = context.applicationContext
      runCatching {
        ensureNotificationChannel(appCtx)
        val manager = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
          ?: return
        manager.notify(NOTIFICATION_ID, buildNotification(appCtx, port, connectedClients))
      }
    }

    fun stop(context: Context) {
      val appCtx = context.applicationContext
      isRunning = false
      runCatching {
        appCtx.stopService(Intent(appCtx, T3MobileHostForegroundService::class.java))
      }
      runCatching {
        val manager = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        manager?.cancel(NOTIFICATION_ID)
      }
    }

    private fun ensureNotificationChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        ?: return
      if (manager.getNotificationChannel(CHANNEL_ID) != null) return
      val channel = NotificationChannel(
        CHANNEL_ID,
        CHANNEL_NAME,
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Keeps the GlassCode mobile environment server reachable on your network."
        setShowBadge(false)
      }
      manager.createNotificationChannel(channel)
    }

    private fun buildNotification(
      context: Context,
      port: Int,
      connectedClients: Int,
    ): Notification {
      ensureNotificationChannel(context)

      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      val contentIntent = launchIntent?.let { intent ->
        PendingIntent.getActivity(
          context,
          NOTIFICATION_ID,
          intent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      }

      val stopIntent = PendingIntent.getService(
        context,
        NOTIFICATION_ID + 1,
        Intent(context, T3MobileHostForegroundService::class.java).setAction(ACTION_STOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

      val clientLabel = when {
        connectedClients <= 0 -> "Waiting for connections"
        connectedClients == 1 -> "1 client connected"
        else -> "$connectedClients clients connected"
      }

      val smallIcon = resolveSmallIcon(context)

      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(smallIcon)
        .setContentTitle("GlassCode Host running")
        .setContentText("Port $port · $clientLabel")
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .addAction(0, "Stop", stopIntent)

      if (contentIntent != null) {
        builder.setContentIntent(contentIntent)
      }

      return builder.build()
    }

    private fun resolveSmallIcon(context: Context): Int {
      val notifIcon = context.resources.getIdentifier(
        "notification_icon",
        "drawable",
        context.packageName,
      )
      if (notifIcon != 0) return notifIcon
      return android.R.drawable.stat_notify_sync
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      isRunning = false
      runCatching { onStopRequested?.invoke() }
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }

    val port = intent?.getIntExtra(EXTRA_PORT, T3MobileHostServer.DEFAULT_PORT)
      ?: T3MobileHostServer.DEFAULT_PORT
    val clients = intent?.getIntExtra(EXTRA_CLIENTS, 0) ?: 0
    val notification = buildNotification(this, port, clients)

    val started = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    }.isSuccess

    if (!started) {
      isRunning = false
      stopSelf()
      return START_NOT_STICKY
    }

    isRunning = true
    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    isRunning = false
    runCatching { onStopRequested?.invoke() }
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf(startId)
  }

  override fun onDestroy() {
    isRunning = false
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }
}
