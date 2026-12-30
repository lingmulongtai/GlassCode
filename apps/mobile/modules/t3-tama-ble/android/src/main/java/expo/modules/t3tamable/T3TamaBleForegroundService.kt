package expo.modules.t3tamable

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

class T3TamaBleForegroundService : Service() {

  companion object {
    const val CHANNEL_ID = "glasscode_tama3code_ble_silent"
    const val CHANNEL_NAME = "Tama3code Companion Link"
    const val NOTIFICATION_ID = 73052

    private const val ACTION_START = "expo.modules.t3tamable.ACTION_START"
    private const val ACTION_STOP = "expo.modules.t3tamable.ACTION_STOP"
    private const val EXTRA_DEVICE_NAME = "deviceName"
    private const val EXTRA_STATUS_TEXT = "statusText"

    private val stateLock = Any()

    @Volatile
    var onStopRequested: (() -> Unit)? = null

    @Volatile
    var isRunning: Boolean = false
      private set

    private var pendingStart: Boolean = false
    private var stopRequestedWhilePending: Boolean = false
    private var lastDeviceName: String = "Tama3code"
    private var lastStatusText: String = "Connected"

    val isActiveOrPending: Boolean
      get() = synchronized(stateLock) { isRunning || (pendingStart && !stopRequestedWhilePending) }

    fun start(context: Context, deviceName: String, statusText: String): Boolean {
      val appCtx = context.applicationContext
      val action = synchronized(stateLock) {
        lastDeviceName = deviceName.ifBlank { "Tama3code" }
        lastStatusText = statusText.ifBlank { "Connected" }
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
        updateStatus(appCtx, lastDeviceName, lastStatusText)
        return true
      }
      if (action == "pending") {
        return true
      }
      val intent = Intent(appCtx, T3TamaBleForegroundService::class.java)
        .setAction(ACTION_START)
        .putExtra(EXTRA_DEVICE_NAME, lastDeviceName)
        .putExtra(EXTRA_STATUS_TEXT, lastStatusText)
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

    fun updateStatus(context: Context, deviceName: String, statusText: String) {
      val shouldNotify = synchronized(stateLock) {
        lastDeviceName = deviceName.ifBlank { "Tama3code" }
        lastStatusText = statusText.ifBlank { "Connected" }
        isRunning
      }
      if (!shouldNotify) return
      val appCtx = context.applicationContext
      runCatching {
        ensureNotificationChannel(appCtx)
        val manager = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
          ?: return
        manager.notify(NOTIFICATION_ID, buildNotification(appCtx, lastDeviceName, lastStatusText))
      }
    }

    fun stop(context: Context) {
      val appCtx = context.applicationContext
      val deferStop = synchronized(stateLock) {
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
      if (deferStop) return
      runCatching { appCtx.stopService(Intent(appCtx, T3TamaBleForegroundService::class.java)) }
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
        NotificationManager.IMPORTANCE_MIN,
      ).apply {
        description = "Keeps the Bluetooth link to your Tama3code companion active in the background."
        setShowBadge(false)
        enableLights(false)
        enableVibration(false)
        setSound(null, null)
      }
      manager.createNotificationChannel(channel)
    }

    private fun buildNotification(
      context: Context,
      deviceName: String,
      statusText: String,
    ): Notification {
      ensureNotificationChannel(context)
      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
        ?.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      val contentPendingIntent = launchIntent?.let {
        PendingIntent.getActivity(
          context,
          101,
          it,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      }
      val stopIntent = Intent(context, T3TamaBleForegroundService::class.java).setAction(ACTION_STOP)
      val stopPendingIntent = PendingIntent.getService(
        context,
        102,
        stopIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      return NotificationCompat.Builder(context, CHANNEL_ID)
        .setContentTitle(deviceName)
        .setContentText(statusText)
        .setSmallIcon(context.applicationInfo.icon)
        .setOngoing(true)
        .setSilent(true)
        .setPriority(NotificationCompat.PRIORITY_MIN)
        .setCategory(NotificationCompat.CATEGORY_SERVICE)
        .apply {
          if (contentPendingIntent != null) setContentIntent(contentPendingIntent)
          addAction(0, "Disconnect", stopPendingIntent)
        }
        .build()
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      synchronized(stateLock) {
        isRunning = false
        pendingStart = false
        stopRequestedWhilePending = false
      }
      onStopRequested?.invoke()
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }

    val (deviceName, statusText, shouldAbort) = synchronized(stateLock) {
      val name = intent?.getStringExtra(EXTRA_DEVICE_NAME) ?: lastDeviceName
      val status = intent?.getStringExtra(EXTRA_STATUS_TEXT) ?: lastStatusText
      lastDeviceName = name
      lastStatusText = status
      Triple(name, status, stopRequestedWhilePending)
    }

    val notification = buildNotification(this, deviceName, statusText)
    val startedForeground = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        ServiceCompat.startForeground(
          this,
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      true
    }.getOrDefault(false)

    if (!startedForeground || shouldAbort) {
      synchronized(stateLock) {
        isRunning = false
        pendingStart = false
        stopRequestedWhilePending = false
      }
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }

    synchronized(stateLock) {
      isRunning = true
      pendingStart = false
      stopRequestedWhilePending = false
    }
    return START_STICKY
  }

  override fun onDestroy() {
    synchronized(stateLock) {
      isRunning = false
      pendingStart = false
      stopRequestedWhilePending = false
    }
    super.onDestroy()
  }
}
