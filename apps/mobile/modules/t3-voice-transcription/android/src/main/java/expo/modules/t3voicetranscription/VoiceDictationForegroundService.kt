package expo.modules.t3voicetranscription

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
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner

internal enum class VoiceSlotMode {
  RECORDING,
  PROCESSING,
}

internal fun parseVoiceSlotMode(phase: String): VoiceSlotMode =
  when (phase.trim().lowercase()) {
    "recording" -> VoiceSlotMode.RECORDING
    else -> VoiceSlotMode.PROCESSING
  }

internal data class VoiceWorkSlot(
  val mode: VoiceSlotMode,
  val title: String,
  val subtitle: String?,
  val stopLabel: String,
)

internal data class ModelDownloadWorkSlot(
  val modelId: String,
  val title: String,
  val subtitle: String?,
  val progressPercent: Int,
  val indeterminate: Boolean,
  val cancelLabel: String,
)

internal sealed class VoiceNotificationActionKind {
  data class StopVoice(val label: String) : VoiceNotificationActionKind()
  data class CancelModelDownload(val modelId: String, val label: String) : VoiceNotificationActionKind()
}

internal data class VoiceNotificationPresentation(
  val title: String,
  val subtitle: String?,
  val showProgress: Boolean,
  val progressPercent: Int,
  val indeterminate: Boolean,
  val action: VoiceNotificationActionKind?,
  val category: String,
)

internal const val VOICE_FGS_TYPE_DATA_SYNC = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
internal const val VOICE_FGS_TYPE_MICROPHONE = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE

internal fun resolveVoiceForegroundServiceType(
  sdkInt: Int,
  voiceMode: VoiceSlotMode?,
  hasModelDownload: Boolean,
): Int {
  if (sdkInt < Build.VERSION_CODES.R) return 0
  return when (voiceMode) {
    VoiceSlotMode.RECORDING -> {
      if (sdkInt >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE || hasModelDownload) {
        VOICE_FGS_TYPE_MICROPHONE or VOICE_FGS_TYPE_DATA_SYNC
      } else {
        VOICE_FGS_TYPE_MICROPHONE
      }
    }
    VoiceSlotMode.PROCESSING -> VOICE_FGS_TYPE_DATA_SYNC
    null -> if (hasModelDownload) VOICE_FGS_TYPE_DATA_SYNC else 0
  }
}

internal fun resolveMinimalPromoteForegroundServiceType(sdkInt: Int): Int =
  if (sdkInt >= Build.VERSION_CODES.R) VOICE_FGS_TYPE_DATA_SYNC else 0

internal class VoiceNotificationThrottle(
  private val minIntervalMs: Long = 750L,
  private val clockMillis: () -> Long = { SystemClock.uptimeMillis() },
) {
  private var lastPostedMs: Long = Long.MIN_VALUE
  private var lastPercent: Int = -1
  private var lastSubtitle: String? = null

  fun reset() {
    lastPostedMs = Long.MIN_VALUE
    lastPercent = -1
    lastSubtitle = null
  }

  fun shouldPost(percent: Int, subtitle: String?, force: Boolean = false): Boolean {
    val clamped = percent.coerceIn(0, 100)
    val now = clockMillis()
    if (force || lastPostedMs == Long.MIN_VALUE) {
      lastPostedMs = now
      lastPercent = clamped
      lastSubtitle = subtitle
      return true
    }
    if (clamped == lastPercent && subtitle == lastSubtitle) return false
    if (now - lastPostedMs < minIntervalMs) return false
    lastPostedMs = now
    lastPercent = clamped
    lastSubtitle = subtitle
    return true
  }
}

internal class VoiceBackgroundServiceState {
  companion object {
    const val DEFAULT_CHANNEL_NAME = "Voice dictation"
    const val DEFAULT_STOP_LABEL = "Stop"
    const val DEFAULT_CANCEL_LABEL = "Cancel"
    const val DEFAULT_RECORDING_TITLE = "Recording voice input"
    const val DEFAULT_PROCESSING_TITLE = "Processing voice input…"
  }

  var channelName: String = DEFAULT_CHANNEL_NAME
    private set

  var voiceSlot: VoiceWorkSlot? = null
    private set

  private val modelDownloads = LinkedHashMap<String, ModelDownloadWorkSlot>()
  private var latestModelId: String? = null

  val hasVoiceSlot: Boolean get() = voiceSlot != null
  val hasModelDownload: Boolean get() = modelDownloads.isNotEmpty()
  val isAnyActive: Boolean get() = voiceSlot != null || modelDownloads.isNotEmpty()
  val activeModelCount: Int get() = modelDownloads.size

  fun activeModelIds(): List<String> = modelDownloads.keys.toList()

  fun startVoice(
    mode: VoiceSlotMode,
    title: String,
    subtitle: String?,
    channelName: String?,
    stopLabel: String?,
  ) {
    channelName?.trim()?.takeIf { it.isNotEmpty() }?.let { this.channelName = it }
    val resolvedTitle = title.trim().takeIf { it.isNotEmpty() }
      ?: if (mode == VoiceSlotMode.RECORDING) DEFAULT_RECORDING_TITLE else DEFAULT_PROCESSING_TITLE
    val resolvedSubtitle = subtitle?.trim()?.takeIf { it.isNotEmpty() }
    val resolvedStopLabel = stopLabel?.trim()?.takeIf { it.isNotEmpty() } ?: DEFAULT_STOP_LABEL
    voiceSlot = VoiceWorkSlot(
      mode = mode,
      title = resolvedTitle,
      subtitle = resolvedSubtitle,
      stopLabel = resolvedStopLabel,
    )
  }

  fun updateVoice(mode: VoiceSlotMode, title: String, subtitle: String?): Boolean {
    val current = voiceSlot ?: return false
    val resolvedTitle = title.trim().takeIf { it.isNotEmpty() } ?: current.title
    val resolvedSubtitle = subtitle?.trim()?.takeIf { it.isNotEmpty() }
    voiceSlot = current.copy(
      mode = mode,
      title = resolvedTitle,
      subtitle = resolvedSubtitle,
    )
    return true
  }

  fun stopVoice(): Boolean {
    if (voiceSlot == null) return false
    voiceSlot = null
    return true
  }

  fun startModelDownload(
    modelId: String,
    title: String,
    subtitle: String?,
    channelName: String? = null,
    cancelLabel: String? = null,
  ) {
    channelName?.trim()?.takeIf { it.isNotEmpty() }?.let { this.channelName = it }
    val resolvedTitle = title.trim().takeIf { it.isNotEmpty() } ?: "Downloading speech model"
    val resolvedSubtitle = subtitle?.trim()?.takeIf { it.isNotEmpty() }
    val resolvedCancel = cancelLabel?.trim()?.takeIf { it.isNotEmpty() } ?: DEFAULT_CANCEL_LABEL
    modelDownloads[modelId] = ModelDownloadWorkSlot(
      modelId = modelId,
      title = resolvedTitle,
      subtitle = resolvedSubtitle,
      progressPercent = 0,
      indeterminate = true,
      cancelLabel = resolvedCancel,
    )
    latestModelId = modelId
  }

  fun updateModelDownload(
    modelId: String,
    progressPercent: Int,
    indeterminate: Boolean,
    subtitle: String?,
  ): Boolean {
    val current = modelDownloads[modelId] ?: return false
    modelDownloads[modelId] = current.copy(
      progressPercent = progressPercent.coerceIn(0, 100),
      indeterminate = indeterminate,
      subtitle = subtitle?.trim()?.takeIf { it.isNotEmpty() },
    )
    latestModelId = modelId
    return true
  }

  fun finishModelDownload(modelId: String): Boolean {
    val removed = modelDownloads.remove(modelId) != null
    if (latestModelId == modelId) {
      latestModelId = modelDownloads.keys.lastOrNull()
    }
    return removed
  }

  fun clearModelDownloads() {
    modelDownloads.clear()
    latestModelId = null
  }

  fun clearAll() {
    voiceSlot = null
    modelDownloads.clear()
    latestModelId = null
  }

  fun foregroundServiceType(sdkInt: Int): Int =
    resolveVoiceForegroundServiceType(sdkInt, voiceSlot?.mode, modelDownloads.isNotEmpty())

  fun computePresentation(): VoiceNotificationPresentation? {
    val voice = voiceSlot
    if (voice != null && voice.mode == VoiceSlotMode.RECORDING) {
      return VoiceNotificationPresentation(
        title = voice.title,
        subtitle = voice.subtitle,
        showProgress = false,
        progressPercent = 0,
        indeterminate = false,
        action = VoiceNotificationActionKind.StopVoice(voice.stopLabel),
        category = NotificationCompat.CATEGORY_SERVICE,
      )
    }

    val activeDownload = latestModelId?.let { modelDownloads[it] } ?: modelDownloads.values.lastOrNull()
    if (activeDownload != null) {
      return VoiceNotificationPresentation(
        title = activeDownload.title,
        subtitle = activeDownload.subtitle ?: voice?.title,
        showProgress = true,
        progressPercent = activeDownload.progressPercent,
        indeterminate = activeDownload.indeterminate,
        action = VoiceNotificationActionKind.CancelModelDownload(
          modelId = activeDownload.modelId,
          label = activeDownload.cancelLabel,
        ),
        category = NotificationCompat.CATEGORY_PROGRESS,
      )
    }

    if (voice != null) {
      return VoiceNotificationPresentation(
        title = voice.title,
        subtitle = voice.subtitle,
        showProgress = false,
        progressPercent = 0,
        indeterminate = false,
        action = null,
        category = NotificationCompat.CATEGORY_SERVICE,
      )
    }

    return null
  }
}

/**
 * Ref-counted Android foreground service backing both background voice dictation
 * (live capture + post-stop transcription/cleanup/send) and on-device GGUF speech model downloads.
 */
class VoiceDictationForegroundService : Service() {
  private data class SyncSnapshot(
    val active: Boolean,
    val channelName: String,
    val presentation: VoiceNotificationPresentation?,
    val fgsType: Int,
  )

  companion object {
    internal const val CHANNEL_ID = "glasscode-voice-dictation"
    internal const val ONGOING_NOTIFICATION_ID = 73201
    internal const val COMPLETION_NOTIFICATION_ID = 73202
    private const val STOP_VOICE_REQUEST_CODE = 73211
    private const val CANCEL_MODEL_REQUEST_CODE = 73212
    private const val ACTION_SYNC = "expo.modules.t3voicetranscription.VOICE_BACKGROUND_SYNC"
    internal const val ACTION_STOP_VOICE = "expo.modules.t3voicetranscription.VOICE_BACKGROUND_STOP"
    internal const val ACTION_CANCEL_MODEL_DOWNLOAD =
      "expo.modules.t3voicetranscription.MODEL_DOWNLOAD_CANCEL"
    private const val EXTRA_MODEL_ID = "modelId"
    private const val WAKE_LOCK_TAG = "GlassCode:VoiceBackgroundWork"
    private const val WAKE_LOCK_TIMEOUT_MS = 15 * 60 * 1000L

    private val stateLock = Any()
    private val wakeLockLock = Any()
    private val state = VoiceBackgroundServiceState()
    private val modelThrottle = VoiceNotificationThrottle(minIntervalMs = 750L)

    @Volatile
    private var isForegroundStarted: Boolean = false

    @Volatile
    private var pendingForegroundStart: Boolean = false

    @Volatile
    private var currentFgsType: Int = 0

    @Volatile
    private var wakeLock: PowerManager.WakeLock? = null

    @Volatile
    private var voiceActionListener: ((String) -> Unit)? = null

    @Volatile
    private var cancelModelDownloadListener: ((String?) -> Unit)? = null

    fun setListeners(
      onVoiceAction: (String) -> Unit,
      onCancelModelDownload: (String?) -> Unit,
    ) {
      voiceActionListener = onVoiceAction
      cancelModelDownloadListener = onCancelModelDownload
    }

    fun clearListeners(
      onVoiceAction: (String) -> Unit,
      onCancelModelDownload: (String?) -> Unit,
    ) {
      if (voiceActionListener === onVoiceAction) {
        voiceActionListener = null
      }
      if (cancelModelDownloadListener === onCancelModelDownload) {
        cancelModelDownloadListener = null
      }
    }

    fun isAppInForeground(): Boolean = runCatching {
      ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
    }.getOrDefault(false)

    fun startVoiceSession(
      context: Context,
      phase: String,
      title: String,
      subtitle: String?,
      channelName: String,
      stopLabel: String?,
    ): Boolean {
      val appContext = context.applicationContext
      val mode = parseVoiceSlotMode(phase)
      val resolvedChannelName: String
      val needsServiceStart: Boolean
      val needsTypeSync: Boolean
      val presentation: VoiceNotificationPresentation?
      synchronized(stateLock) {
        state.startVoice(mode, title, subtitle, channelName, stopLabel)
        resolvedChannelName = state.channelName
        val desiredType = state.foregroundServiceType(Build.VERSION.SDK_INT)
        needsServiceStart = !isForegroundStarted && !pendingForegroundStart
        needsTypeSync = isForegroundStarted && desiredType != currentFgsType
        presentation = state.computePresentation()
      }
      ensureChannel(appContext, resolvedChannelName)
      val started = dispatchSyncOrNotify(
        appContext = appContext,
        needsServiceStart = needsServiceStart,
        needsTypeSync = needsTypeSync,
        presentation = presentation,
      )
      if (!started && needsServiceStart) {
        synchronized(stateLock) {
          if (!isForegroundStarted && !pendingForegroundStart) {
            state.stopVoice()
          }
        }
      }
      return started
    }

    fun updateVoiceSession(
      context: Context,
      phase: String,
      title: String,
      subtitle: String?,
    ) {
      val appContext = context.applicationContext
      val mode = parseVoiceSlotMode(phase)
      val resolvedChannelName: String
      val needsTypeSync: Boolean
      val presentation: VoiceNotificationPresentation?
      val shouldUpdate: Boolean
      synchronized(stateLock) {
        if (!state.updateVoice(mode, title, subtitle)) return
        resolvedChannelName = state.channelName
        val desiredType = state.foregroundServiceType(Build.VERSION.SDK_INT)
        needsTypeSync = isForegroundStarted && desiredType != currentFgsType
        shouldUpdate = isForegroundStarted || pendingForegroundStart
        presentation = state.computePresentation()
      }
      if (!shouldUpdate) return
      ensureChannel(appContext, resolvedChannelName)
      dispatchSyncOrNotify(
        appContext = appContext,
        needsServiceStart = false,
        needsTypeSync = needsTypeSync,
        presentation = presentation,
      )
    }

    fun stopVoiceSession(context: Context) {
      val appContext = context.applicationContext
      val stillActive: Boolean
      val needsTypeSync: Boolean
      val shouldStopService: Boolean
      val presentation: VoiceNotificationPresentation?
      synchronized(stateLock) {
        state.stopVoice()
        stillActive = state.isAnyActive
        val desiredType = state.foregroundServiceType(Build.VERSION.SDK_INT)
        needsTypeSync = stillActive && isForegroundStarted && desiredType != currentFgsType
        shouldStopService = !stillActive && isForegroundStarted
        presentation = state.computePresentation()
      }
      if (stillActive) {
        dispatchSyncOrNotify(
          appContext = appContext,
          needsServiceStart = false,
          needsTypeSync = needsTypeSync,
          presentation = presentation,
        )
      } else {
        releaseWakeLock()
        if (shouldStopService) {
          runCatching {
            appContext.stopService(Intent(appContext, VoiceDictationForegroundService::class.java))
          }
          runCatching { manager(appContext)?.cancel(ONGOING_NOTIFICATION_ID) }
        }
      }
    }

    fun startModelDownload(
      context: Context,
      modelId: String,
      title: String,
      subtitle: String?,
      channelName: String? = null,
      cancelLabel: String? = null,
    ): Boolean {
      val appContext = context.applicationContext
      val resolvedChannelName: String
      val needsServiceStart: Boolean
      val needsTypeSync: Boolean
      val presentation: VoiceNotificationPresentation?
      synchronized(stateLock) {
        state.startModelDownload(modelId, title, subtitle, channelName, cancelLabel)
        modelThrottle.reset()
        resolvedChannelName = state.channelName
        val desiredType = state.foregroundServiceType(Build.VERSION.SDK_INT)
        needsServiceStart = !isForegroundStarted && !pendingForegroundStart
        needsTypeSync = isForegroundStarted && desiredType != currentFgsType
        presentation = state.computePresentation()
      }
      cancelCompletionNotification(appContext)
      ensureChannel(appContext, resolvedChannelName)
      val started = dispatchSyncOrNotify(
        appContext = appContext,
        needsServiceStart = needsServiceStart,
        needsTypeSync = needsTypeSync,
        presentation = presentation,
      )
      if (!started && needsServiceStart) {
        synchronized(stateLock) {
          if (!isForegroundStarted && !pendingForegroundStart) {
            state.finishModelDownload(modelId)
          }
        }
      }
      return started
    }

    fun updateModelDownload(
      context: Context,
      modelId: String,
      progressPercent: Int,
      indeterminate: Boolean,
      subtitle: String?,
      force: Boolean = false,
    ) {
      val appContext = context.applicationContext
      val presentation: VoiceNotificationPresentation?
      synchronized(stateLock) {
        if (!state.updateModelDownload(modelId, progressPercent, indeterminate, subtitle)) return
        if (!isForegroundStarted) return
        if (state.voiceSlot?.mode == VoiceSlotMode.RECORDING) return
        if (!modelThrottle.shouldPost(progressPercent, subtitle, force = force)) return
        presentation = state.computePresentation()
      }
      if (presentation != null) {
        acquireOrRefreshWakeLock(appContext)
        postOngoingNotification(appContext, presentation)
      }
    }

    fun finishModelDownload(
      context: Context,
      modelId: String,
      postCompletionWhenBackgrounded: Boolean,
      completionTitle: String?,
      completionBody: String?,
    ) {
      val appContext = context.applicationContext
      val stillActive: Boolean
      val needsTypeSync: Boolean
      val shouldStopService: Boolean
      val channelNameSnapshot: String
      val presentation: VoiceNotificationPresentation?
      synchronized(stateLock) {
        state.finishModelDownload(modelId)
        stillActive = state.isAnyActive
        channelNameSnapshot = state.channelName
        val desiredType = state.foregroundServiceType(Build.VERSION.SDK_INT)
        needsTypeSync = stillActive && isForegroundStarted && desiredType != currentFgsType
        shouldStopService = !stillActive && isForegroundStarted
        presentation = state.computePresentation()
      }
      if (stillActive) {
        dispatchSyncOrNotify(
          appContext = appContext,
          needsServiceStart = false,
          needsTypeSync = needsTypeSync,
          presentation = presentation,
        )
      } else {
        releaseWakeLock()
        if (shouldStopService) {
          runCatching {
            appContext.stopService(Intent(appContext, VoiceDictationForegroundService::class.java))
          }
          runCatching { manager(appContext)?.cancel(ONGOING_NOTIFICATION_ID) }
        }
      }
      if (postCompletionWhenBackgrounded && !isAppInForeground()) {
        ensureChannel(appContext, channelNameSnapshot)
        val title = completionTitle?.trim()?.takeIf { it.isNotEmpty() } ?: return
        val body = completionBody?.trim()?.takeIf { it.isNotEmpty() }
        val notification = buildCompletionNotification(appContext, title, body)
        runCatching { manager(appContext)?.notify(COMPLETION_NOTIFICATION_ID, notification) }
      }
    }

    fun stopAll(context: Context) {
      val appContext = context.applicationContext
      val shouldStopService: Boolean
      synchronized(stateLock) {
        state.clearAll()
        shouldStopService = isForegroundStarted
      }
      releaseWakeLock()
      if (shouldStopService) {
        runCatching {
          appContext.stopService(Intent(appContext, VoiceDictationForegroundService::class.java))
        }
        runCatching { manager(appContext)?.cancel(ONGOING_NOTIFICATION_ID) }
      }
    }

    fun cancelCompletionNotification(context: Context) {
      runCatching { manager(context.applicationContext)?.cancel(COMPLETION_NOTIFICATION_ID) }
    }

    private fun dispatchSyncOrNotify(
      appContext: Context,
      needsServiceStart: Boolean,
      needsTypeSync: Boolean,
      presentation: VoiceNotificationPresentation?,
    ): Boolean {
      if (needsServiceStart) {
        val intent = Intent(appContext, VoiceDictationForegroundService::class.java)
          .setAction(ACTION_SYNC)
        val started = runCatching {
          ContextCompat.startForegroundService(appContext, intent)
          true
        }.getOrDefault(false)
        if (started) {
          synchronized(stateLock) {
            if (state.isAnyActive && !isForegroundStarted) {
              pendingForegroundStart = true
            }
          }
          acquireOrRefreshWakeLock(appContext)
          return true
        }
        return false
      }

      if (needsTypeSync) {
        val intent = Intent(appContext, VoiceDictationForegroundService::class.java)
          .setAction(ACTION_SYNC)
        val synced = runCatching {
          appContext.startService(intent)
          true
        }.getOrDefault(false)
        if (synced) {
          acquireOrRefreshWakeLock(appContext)
          return true
        }
        return false
      }

      if (isForegroundStarted && presentation != null) {
        acquireOrRefreshWakeLock(appContext)
        postOngoingNotification(appContext, presentation)
        return true
      }

      return pendingForegroundStart
    }

    private fun acquireOrRefreshWakeLock(context: Context) {
      synchronized(wakeLockLock) {
        runCatching {
          val powerManager = context.getSystemService(PowerManager::class.java) ?: return
          val lock = wakeLock ?: powerManager
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
            .apply { setReferenceCounted(false) }
            .also { wakeLock = it }
          lock.acquire(WAKE_LOCK_TIMEOUT_MS)
        }
      }
    }

    private fun releaseWakeLock() {
      synchronized(wakeLockLock) {
        runCatching {
          val lock = wakeLock ?: return
          if (lock.isHeld) {
            lock.release()
          }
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
        setShowBadge(false)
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

    private fun buildOngoingNotification(
      context: Context,
      presentation: VoiceNotificationPresentation,
    ): Notification {
      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(presentation.category)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setShowWhen(false)
        .setSmallIcon(R.drawable.glasscode_voice_mark)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentTitle(presentation.title)

      presentation.subtitle?.let { builder.setContentText(it) }

      if (presentation.showProgress) {
        builder.setProgress(100, presentation.progressPercent.coerceIn(0, 100), presentation.indeterminate)
      }

      launchAppPendingIntent(context, ONGOING_NOTIFICATION_ID)?.let {
        builder.setContentIntent(it)
      }

      when (val action = presentation.action) {
        is VoiceNotificationActionKind.StopVoice -> {
          val stopIntent = Intent(context, VoiceDictationForegroundService::class.java)
            .setAction(ACTION_STOP_VOICE)
          val stopPendingIntent = PendingIntent.getService(
            context,
            STOP_VOICE_REQUEST_CODE,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
          )
          builder.addAction(0, action.label, stopPendingIntent)
        }
        is VoiceNotificationActionKind.CancelModelDownload -> {
          val cancelIntent = Intent(context, VoiceDictationForegroundService::class.java)
            .setAction(ACTION_CANCEL_MODEL_DOWNLOAD)
            .putExtra(EXTRA_MODEL_ID, action.modelId)
          val cancelPendingIntent = PendingIntent.getService(
            context,
            CANCEL_MODEL_REQUEST_CODE,
            cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
          )
          builder.addAction(0, action.label, cancelPendingIntent)
        }
        null -> Unit
      }

      return builder.build()
    }

    private fun postOngoingNotification(
      context: Context,
      presentation: VoiceNotificationPresentation,
    ) {
      val notification = buildOngoingNotification(context, presentation)
      runCatching { manager(context)?.notify(ONGOING_NOTIFICATION_ID, notification) }
    }

    private fun buildCompletionNotification(
      context: Context,
      title: String,
      body: String?,
    ): Notification {
      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setOngoing(false)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setSmallIcon(R.drawable.glasscode_voice_mark)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentTitle(title)
      body?.let { builder.setContentText(it) }
      launchAppPendingIntent(context, COMPLETION_NOTIFICATION_ID)?.let {
        builder.setContentIntent(it)
      }
      return builder.build()
    }
  }

  private var isInForeground = false

  override fun onBind(intent: Intent?): IBinder? = null

  private fun promoteMinimalForeground() {
    ensureChannel(this, synchronized(stateLock) { state.channelName })
    val notification = NotificationCompat.Builder(this, CHANNEL_ID)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setSmallIcon(R.drawable.glasscode_voice_mark)
      .setShowWhen(false)
      .build()
    val started = runCatching {
      ServiceCompat.startForeground(
        this,
        ONGOING_NOTIFICATION_ID,
        notification,
        resolveMinimalPromoteForegroundServiceType(Build.VERSION.SDK_INT),
      )
      true
    }.getOrDefault(false)
    if (started) {
      isInForeground = true
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val action = intent?.action
    if (action == ACTION_STOP_VOICE) {
      if (!isInForeground) {
        promoteMinimalForeground()
      }
      synchronized(stateLock) {
        pendingForegroundStart = false
      }
      val listener = voiceActionListener
      if (listener != null) {
        listener("stop")
      } else {
        stopVoiceSession(this)
      }
      return START_NOT_STICKY
    }

    if (action == ACTION_CANCEL_MODEL_DOWNLOAD) {
      if (!isInForeground) {
        promoteMinimalForeground()
      }
      synchronized(stateLock) {
        pendingForegroundStart = false
      }
      val modelId = intent.getStringExtra(EXTRA_MODEL_ID)
      val listener = cancelModelDownloadListener
      if (listener != null) {
        listener(modelId)
      } else {
        synchronized(stateLock) {
          if (modelId != null) state.finishModelDownload(modelId) else state.clearModelDownloads()
        }
        syncCurrentState()
      }
      return START_NOT_STICKY
    }

    syncCurrentState()
    return START_NOT_STICKY
  }

  private fun syncCurrentState() {
    val snapshot = synchronized(stateLock) {
      pendingForegroundStart = false
      SyncSnapshot(
        active = state.isAnyActive,
        channelName = state.channelName,
        presentation = state.computePresentation(),
        fgsType = state.foregroundServiceType(Build.VERSION.SDK_INT),
      )
    }

    ensureChannel(this, snapshot.channelName)
    if (!snapshot.active || snapshot.presentation == null) {
      if (!isInForeground) {
        promoteMinimalForeground()
      } else {
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        isInForeground = false
      }
      synchronized(stateLock) {
        isForegroundStarted = false
        currentFgsType = 0
      }
      releaseWakeLock()
      stopSelf()
      return
    }

    val notification = buildOngoingNotification(this, snapshot.presentation)
    val started = runCatching {
      ServiceCompat.startForeground(this, ONGOING_NOTIFICATION_ID, notification, snapshot.fgsType)
      true
    }.getOrDefault(false)
    if (!started) {
      if (!isInForeground) {
        promoteMinimalForeground()
      }
      synchronized(stateLock) {
        isForegroundStarted = false
        currentFgsType = 0
      }
      releaseWakeLock()
      stopSelf()
      return
    }

    isInForeground = true
    acquireOrRefreshWakeLock(applicationContext)
    val stillActive = synchronized(stateLock) {
      if (state.isAnyActive) {
        isForegroundStarted = true
        currentFgsType = snapshot.fgsType
        true
      } else {
        isForegroundStarted = false
        currentFgsType = 0
        false
      }
    }
    if (!stillActive) {
      releaseWakeLock()
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
      stopSelf()
    }
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    handleTimeout()
  }

  private fun handleTimeout() {
    val hadModelDownloads: Boolean
    synchronized(stateLock) {
      hadModelDownloads = state.hasModelDownload
      state.clearAll()
      isForegroundStarted = false
      pendingForegroundStart = false
      currentFgsType = 0
    }
    voiceActionListener?.invoke("timeout")
    if (hadModelDownloads) {
      cancelModelDownloadListener?.invoke(null)
    }
    releaseWakeLock()
    if (isInForeground) {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
    }
    stopSelf()
  }

  override fun onDestroy() {
    synchronized(stateLock) {
      isForegroundStarted = false
      pendingForegroundStart = false
      currentFgsType = 0
    }
    releaseWakeLock()
    if (isInForeground) {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      isInForeground = false
    }
    super.onDestroy()
  }
}
