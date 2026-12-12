package expo.modules.t3agentnotifications

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.google.firebase.FirebaseApp
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AgentNotificationsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3AgentNotifications")

    OnDestroy {
      NotificationSoundPreviewPlayer.stop()
    }

    Function("isPushConfigured") {
      runCatching {
        appContext.reactContext?.let { context ->
          FirebaseApp.getApps(context).any { it.name == FirebaseApp.DEFAULT_APP_NAME }
        } ?: false
      }.getOrDefault(false)
    }

    Function("updateLocalMonitor") {
        activeCount: Int,
        title: String,
        body: String,
        path: String?,
        scheme: String,
        dismissLabel: String
      ->
      appContext.reactContext?.let {
        AgentLocalMonitorService.update(it, activeCount, title, body, path, scheme, dismissLabel)
      } ?: false
    }

    Function("stopLocalMonitor") {
      appContext.reactContext?.let { AgentLocalMonitorService.stop(it, resetDismissed = true) }
    }

    Function("configure") {
        deviceId: String,
        userId: String,
        scheme: String,
        ongoingEnabled: Boolean
      ->
      appContext.reactContext?.let {
        AgentNotifications.configure(it, deviceId, userId, scheme, ongoingEnabled)
      }
    }

    AsyncFunction("setNotificationLargeIcon") { tag: String, uri: String, postedSinceMs: Double ->
      appContext.reactContext?.let {
        NotificationLargeIcon.apply(it, tag, uri, postedSinceMs.toLong())
      } ?: false
    }

    Function("clear") {
      appContext.reactContext?.let { AgentNotifications.clear(it) }
    }

    Function("showShowcaseActivity") { scheme: String, data: Map<String, String> ->
      appContext.reactContext?.let { AgentNotifications.showcase(it, scheme, data) }
    }

    Function("setThreadOnScreen") { path: String? ->
      AgentNotifications.setThreadOnScreen(path)
    }

    Function("openLiveUpdateSettings") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < 36) {
        false
      } else {
        try {
          context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
          true
        } catch (_: ActivityNotFoundException) {
          false
        }
      }
    }

    Function("setAlertSound") { soundId: String ->
      appContext.reactContext?.let { AgentNotifications.setAlertSound(it, soundId) }
        ?: NotificationSoundCatalog.DEFAULT_CHANNEL_ID
    }

    Function("getActiveAlertChannelId") {
      appContext.reactContext?.let { AgentNotifications.activeAlertChannelId(it) }
        ?: NotificationSoundCatalog.DEFAULT_CHANNEL_ID
    }

    Function("previewAlertSound") { soundId: String ->
      appContext.reactContext?.let { NotificationSoundPreviewPlayer.play(it, soundId) } ?: false
    }

    Function("stopAlertSoundPreview") {
      NotificationSoundPreviewPlayer.stop()
    }

    Function("openNotificationChannelSettings") { channelId: String? ->
      val context = appContext.reactContext ?: return@Function false
      AgentNotifications.channels(context)
      val targetChannel = channelId?.takeIf { it.isNotBlank() }
        ?: AgentNotifications.activeAlertChannelId(context)
      val candidates = buildList {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          add(
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
              .putExtra(Settings.EXTRA_CHANNEL_ID, targetChannel)
          )
          add(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
              .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
          )
        }
        add(
          Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
            .setData(Uri.fromParts("package", context.packageName, null))
        )
      }
      candidates.any { intent ->
        runCatching {
          context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
          true
        }.getOrDefault(false)
      }
    }
  }
}
