package expo.modules.t3mobilehost

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

class T3MobileHostForegroundService : Service() {

  companion object {
    const val CHANNEL_ID = "glasscode_mobile_host_silent"
    private const val LEGACY_CHANNEL_ID = "glasscode_mobile_host"
    const val CHANNEL_NAME = "Mobile Environment Host"
    const val NOTIFICATION_ID = 73041

    private const val ACTION_START = "expo.modules.t3mobilehost.ACTION_START"
    private const val ACTION_STOP = "expo.modules.t3mobilehost.ACTION_STOP"
    private const val EXTRA_PORT = "port"
    private const val EXTRA_CLIENTS = "clients"

    private val stateLock = Any()

    @Volatile
    var onStopRequested: (() -> Unit)? = null

    @Volatile
    var isRunning: Boolean = false
      private set

    private var pendingStart: Boolean = false
    private var stopRequestedWhilePending: Boolean = false
    private var lastPort: Int = T3MobileHostServer.DEFAULT_PORT
    private var lastClients: Int = 0

    val isActiveOrPending: Boolean
      get() = synchronized(stateLock) { isRunning || (pendingStart && !stopRequestedWhilePending) }

    fun start(context: Context, port: Int, connectedClients: Int = 0): Boolean {
      val appCtx = context.applicationContext
      val action = synchronized(stateLock) {
        lastPort = port
        lastClients = connectedClients
        stopRequestedWhilePending = false
        when {
          isRunning -> "update"
          pendingStart -> "pending"
          else -> {
            pendingStart = true
            "start"
          }
        }
      }
      if (action == "update") {
        updateStatus(appCtx, port, connectedClients)
        return true
      }
      if (action == "pending") {
        return true
      }
      val intent = Intent(appCtx, T3MobileHostForegroundService::class.java)
        .setAction(ACTION_START)
        .putExtra(EXTRA_PORT, port)
        .putExtra(EXTRA_CLIENTS, connectedClients)
      val started = runCatching {
        ContextCompat.startForegroundService(appCtx, intent)
        true
      }.getOrDefault(false)
      if (!started) {
        synchronized(stateLock) {
          pendingStart = false
          stopRequestedWhilePending = false
        }
      }
      return started
    }

    fun updateStatus(context: Context, port: Int, connectedClients: Int) {
      val shouldNotify = synchronized(stateLock) {
        lastPort = port
        lastClients = connectedClients
        isRunning
      }
      if (!shouldNotify) return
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
      val deferStopToOnStartCommand = synchronized(stateLock) {
        if (pendingStart && !isRunning) {
          stopRequestedWhilePending = true
          true
        } else {
          isRunning = false
          pendingStart = false
          stopRequestedWhilePending = false
          false
        }
      }
      if (deferStopToOnStartCommand) {
        return
      }
      runCatching {
        appCtx.stopService(Intent(appCtx, T3MobileHostForegroundService::class.java))
      }
      runCatching {
        val manager = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        manager?.cancel(NOTIFICATION_ID)
      }
    }

    fun openNotificationChannelSettings(context: Context): Boolean {
      val appCtx = context.applicationContext
      ensureNotificationChannel(appCtx)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val channelIntent = Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
          .putExtra(Settings.EXTRA_APP_PACKAGE, appCtx.packageName)
          .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL_ID)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (runCatching { appCtx.startActivity(channelIntent) }.isSuccess) {
          return true
        }
        val appNotifIntent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
          .putExtra(Settings.EXTRA_APP_PACKAGE, appCtx.packageName)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (runCatching { appCtx.startActivity(appNotifIntent) }.isSuccess) {
          return true
        }
      }
      val detailsIntent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
        .setData(Uri.fromParts("package", appCtx.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      return runCatching {
        appCtx.startActivity(detailsIntent)
        true
      }.getOrDefault(false)
    }

    private fun ensureNotificationChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        ?: return
      if (manager.getNotificationChannel(LEGACY_CHANNEL_ID) != null) {
        runCatching { manager.deleteNotificationChannel(LEGACY_CHANNEL_ID) }
      }
      if (manager.getNotificationChannel(CHANNEL_ID) != null) return
      val channel = NotificationChannel(
        CHANNEL_ID,
        CHANNEL_NAME,
        NotificationManager.IMPORTANCE_MIN,
      ).apply {
        description = "Keeps the GlassCode mobile environment server reachable on your network."
        setShowBadge(false)
        enableLights(false)
        enableVibration(false)
        setSound(null, null)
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
        .setShowWhen(false)
        .setPriority(NotificationCompat.PRIORITY_MIN)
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
    val isStopAction = intent?.action == ACTION_STOP
    val (port, clients) = synchronized(stateLock) {
      val resolvedPort =
        if (pendingStart || isRunning) {
          lastPort
        } else {
          intent?.getIntExtra(EXTRA_PORT, lastPort) ?: lastPort
        }
      val resolvedClients =
        if (pendingStart || isRunning) {
          lastClients
        } else {
          intent?.getIntExtra(EXTRA_CLIENTS, lastClients) ?: lastClients
        }
      resolvedPort to resolvedClients
    }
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

    val postState = synchronized(stateLock) {
      if (!started || stopRequestedWhilePending || isStopAction) {
        pendingStart = false
        isRunning = false
        stopRequestedWhilePending = false
        Triple(true, lastPort, lastClients)
      } else {
        pendingStart = false
        isRunning = true
        Triple(false, lastPort, lastClients)
      }
    }

    if (postState.first) {
      if (isStopAction) {
        runCatching { onStopRequested?.invoke() }
      }
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }

    if (postState.second != port || postState.third != clients) {
      updateStatus(this, postState.second, postState.third)
    }

    return START_NOT_STICKY
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    synchronized(stateLock) {
      pendingStart = false
      isRunning = false
      stopRequestedWhilePending = false
    }
    runCatching { onStopRequested?.invoke() }
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    stopSelf(startId)
  }

  override fun onDestroy() {
    synchronized(stateLock) {
      pendingStart = false
      isRunning = false
      stopRequestedWhilePending = false
    }
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }
}
