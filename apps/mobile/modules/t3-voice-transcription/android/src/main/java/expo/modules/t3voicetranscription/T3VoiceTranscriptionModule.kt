package expo.modules.t3voicetranscription

import android.content.Context
import android.content.res.Resources
import android.os.Build
import com.google.mlkit.genai.common.GenAiException
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.modules.ModuleDefinitionBuilder
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

class T3VoiceTranscriptionModule : Module() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val lock = Any()
  private val operations = ConcurrentHashMap<Int, Job>()
  private val mlKitMutex = Mutex()
  private val validatedModes = ConcurrentHashMap<String, Int>()
  private var preparedClient: Triple<String, Int, MlKitSpeechClient>? = null
  private val recorders = ConcurrentHashMap<String, LiveVoiceRecorder>()
  private val activeModelFilenames = ConcurrentHashMap<String, String>()
  private var modelStore: OnDeviceModelStore? = null
  private var onDeviceEngine: OnDeviceSpeechEngine? = null
  @Volatile private var destroyed = false

  private val onVoiceNotificationAction: (String) -> Unit = { action ->
    if (!destroyed) {
      runCatching {
        sendEvent("onVoiceNotificationAction", mapOf("action" to action))
      }
    }
  }

  private val onCancelModelDownloadFromNotification: (String?) -> Unit = { modelId ->
    if (!destroyed) {
      scope.launch {
        if (destroyed) return@launch
        if (modelId != null) {
          getModelStore().cancelDownloadAndDeletePartial(modelId, activeModelFilenames[modelId])
        } else {
          val snapshot = activeModelFilenames.entries.toList()
          for ((id, filename) in snapshot) {
            getModelStore().cancelDownloadAndDeletePartial(id, filename)
          }
        }
      }
    }
  }

  private fun displayNameForModel(modelId: String): String = when (modelId) {
    "cohere-transcribe-2.0-nano-q4" -> "Cohere Transcribe 2 Nano"
    "cohere-transcribe-2.0-nano-q8" -> "Cohere Transcribe 2 Nano (Q8)"
    "sensevoice-small" -> "SenseVoice Small"
    "canary-180m-flash" -> "Canary 180M Flash"
    "funasr-mlt-nano" -> "Fun-ASR Nano Multilingual"
    else -> modelId.ifBlank { "speech model" }
  }

  private fun requireContext(): Context = requireNotNull(appContext.reactContext)

  private fun getModelStore(): OnDeviceModelStore {
    synchronized(lock) {
      return modelStore ?: OnDeviceModelStore(
        File(requireContext().filesDir, "speech-models")
      ).also { modelStore = it }
    }
  }

  private fun getOnDeviceEngine(): OnDeviceSpeechEngine {
    synchronized(lock) {
      return onDeviceEngine ?: OnDeviceSpeechEngine(scope).also { onDeviceEngine = it }
    }
  }

  private fun parseModelSpecs(specs: List<Map<String, Any>>): List<LocalModelSpec> =
    specs.map { item ->
      LocalModelSpec(
        id = item["id"] as String,
        url = item["url"] as String,
        filename = item["filename"] as String,
        size = (item["size"] as Number).toLong(),
        sha256 = item["sha256"] as String
      )
    }

  private fun stashPreparedClient(localeTag: String, mode: Int, client: MlKitSpeechClient) {
    val previous = synchronized(lock) {
      val old = preparedClient
      preparedClient = Triple(localeTag, mode, client)
      old
    }
    previous?.third?.close()
  }

  private fun takePreparedClient(
    localeTag: String,
    mode: Int,
    create: () -> MlKitSpeechClient
  ): MlKitSpeechClient {
    val reused = synchronized(lock) {
      val current = preparedClient
      if (current != null && current.first == localeTag && current.second == mode) {
        preparedClient = null
        current.third
      } else {
        null
      }
    }
    return reused ?: create()
  }

  private fun clearPreparedClient() {
    val stale = synchronized(lock) {
      val old = preparedClient
      preparedClient = null
      old
    }
    stale?.third?.close()
  }

  override fun definition() = ModuleDefinition {
    Name("T3VoiceTranscription")

    Events("onPartialTranscript", "onLocalModelDownloadProgress", "onVoiceNotificationAction")

    OnCreate {
      VoiceDictationForegroundService.setListeners(
        onVoiceAction = onVoiceNotificationAction,
        onCancelModelDownload = onCancelModelDownloadFromNotification,
      )
    }

    AsyncFunction("startVoiceBackgroundSession") {
        phase: String,
        title: String,
        subtitle: String?,
        channelName: String,
        stopLabel: String?,
      ->
      VoiceDictationForegroundService.startVoiceSession(
        context = requireContext(),
        phase = phase,
        title = title,
        subtitle = subtitle,
        channelName = channelName,
        stopLabel = stopLabel,
      )
    }

    AsyncFunction("updateVoiceBackgroundSession") {
        phase: String,
        title: String,
        subtitle: String?,
      ->
      VoiceDictationForegroundService.updateVoiceSession(
        context = requireContext(),
        phase = phase,
        title = title,
        subtitle = subtitle,
      )
    }

    AsyncFunction("stopVoiceBackgroundSession") {
      VoiceDictationForegroundService.stopVoiceSession(requireContext())
    }

    defineDecodeRecording()

    Function("isLocalModelEngineSupported") {
      NativeTranscribeBridge.isSupported()
    }

    AsyncFunction("listLocalModels").Coroutine { specs: List<Map<String, Any>> ->
      withContext(Dispatchers.IO) {
        getModelStore().listModelStates(parseModelSpecs(specs)).map { status ->
          mapOf(
            "id" to status.id,
            "state" to status.state.wire,
            "downloaded" to status.downloaded.toDouble()
          )
        }
      }
    }

    AsyncFunction("downloadLocalModel") {
        modelId: String,
        url: String,
        filename: String,
        size: Double,
        sha256: String,
        promise: Promise
      ->
      if (destroyed) return@AsyncFunction
      val context = requireContext().applicationContext
      val modelName = displayNameForModel(modelId)
      if (activeModelFilenames.putIfAbsent(modelId, filename) != null) {
        promise.reject("busy", "This model is already downloading.", null)
      } else {
        VoiceDictationForegroundService.startModelDownload(
          context = context,
          modelId = modelId,
          title = "Downloading $modelName",
          subtitle = "0%",
        )
        scope.launch {
          if (destroyed) {
            activeModelFilenames.remove(modelId, filename)
            return@launch
          }
          val spec = LocalModelSpec(
            id = modelId,
            url = url,
            filename = filename,
            size = size.toLong(),
            sha256 = sha256
          )
          val outcome = runCatching {
            getModelStore().download(spec, scope) { state, downloaded, total ->
              handleModelDownloadProgress(context, modelId, state, downloaded, total)
            }
            Unit
          }
          activeModelFilenames.remove(modelId, filename)
          val failure = outcome.exceptionOrNull()
          if (destroyed) {
            if (failure is CancellationException) throw failure
            return@launch
          }
          if (failure is CancellationException && !isActive) {
            throw failure
          }
          finishLocalModelDownload(context, spec, outcome, promise)
        }
      }
    }

    AsyncFunction("cancelLocalModelDownload").Coroutine { modelId: String, filename: String? ->
      withContext(Dispatchers.IO) {
        getModelStore().cancelDownloadAndDeletePartial(modelId, filename)
      }
    }

    AsyncFunction("removeLocalModel").Coroutine { modelId: String, filename: String ->
      withContext(Dispatchers.IO) {
        val store = getModelStore()
        getOnDeviceEngine().unload(store.modelFile(filename).absolutePath)
        store.remove(modelId, filename)
      }
    }

    AsyncFunction("unloadLocalModel").Coroutine<Unit> {
      getOnDeviceEngine().unload()
    }

    AsyncFunction("prepareLocalModel") {
        id: Int,
        filename: String,
        expectedSize: Double,
        expectedSha256: String,
        promise: Promise
      ->
      runOperation(id, promise, "preparation-failed") {
        val store = getModelStore()
        val file = store.installedVerifiedFile(filename, expectedSize.toLong(), expectedSha256)
        getOnDeviceEngine().prepare(file)
        null
      }
    }

    AsyncFunction("transcribeLocalModel") {
        id: Int,
        uri: String,
        filename: String,
        expectedSize: Double,
        expectedSha256: String,
        language: String?,
        cleanStyle: Boolean,
        promise: Promise
      ->
      runOperation(id, promise, "transcription-failed") {
        val store = getModelStore()
        val file = store.installedVerifiedFile(filename, expectedSize.toLong(), expectedSha256)
        getOnDeviceEngine().transcribe(requireContext(), uri, file, language, cleanStyle)
      }
    }

    AsyncFunction("checkAvailability").Coroutine { language: String? ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        false
      } else {
        withContext(Dispatchers.IO) {
          val context = requireNotNull(appContext.reactContext)
          val locale = resolveSpeechLocale(language, Resources.getSystem().configuration.locales[0])
          isGoogleVoiceTranscriptionSupported { MlKitSpeechClient(context, locale, it) }
        }
      }
    }

    AsyncFunction("getSystemSpeechDiagnostics").Coroutine { language: String? ->
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        mapOf(
          "mode" to "unsupported",
          "locale" to "",
          "advancedStatus" to "unavailable",
          "basicStatus" to "unavailable",
          "cached" to false
        )
      } else {
        withContext(Dispatchers.IO) {
          val context = requireNotNull(appContext.reactContext)
          val locale = resolveSpeechLocale(language, Resources.getSystem().configuration.locales[0])
          val localeTag = locale.toLanguageTag()
          val diagnostics = probeGoogleVoiceDiagnostics(validatedModes[localeTag]) {
            MlKitSpeechClient(context, locale, it)
          }
          mapOf(
            "mode" to diagnostics.mode,
            "locale" to localeTag,
            "advancedStatus" to diagnostics.advancedStatus,
            "basicStatus" to diagnostics.basicStatus,
            "cached" to diagnostics.cached
          )
        }
      }
    }

    AsyncFunction("prepare") { id: Int, language: String?, promise: Promise ->
      runOperation(id, promise, "preparation-failed") {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
          throw VoiceTranscriptionException(
            "unavailable",
            "Voice transcription requires Android 12 or later."
          )
        }
        val context = requireNotNull(appContext.reactContext)
        val locale = resolveSpeechLocale(language, Resources.getSystem().configuration.locales[0])
        val localeTag = locale.toLanguageTag()
        val cachedMode = validatedModes[localeTag]
        val mode = if (cachedMode != null) {
          val alreadyPrepared = synchronized(lock) {
            preparedClient?.let { it.first == localeTag && it.second == cachedMode } == true
          }
          if (!alreadyPrepared) {
            stashPreparedClient(localeTag, cachedMode, MlKitSpeechClient(context, locale, cachedMode))
          }
          cachedMode
        } else {
          val prepared = prepareGoogleVoiceTranscriptionClient {
            MlKitSpeechClient(context, locale, it)
          }
          validatedModes[localeTag] = prepared.mode
          stashPreparedClient(localeTag, prepared.mode, prepared.client)
          prepared.mode
        }
        mapOf("locale" to localeTag, "mode" to mode)
      }
    }

    AsyncFunction("transcribe") {
        id: Int,
        uri: String,
        language: String,
        mode: Int,
        promise: Promise
      ->
      runOperation(id, promise, "transcription-failed") {
        mlKitMutex.withLock {
          val context = requireNotNull(appContext.reactContext)
          val client = takePreparedClient(language, mode) {
            MlKitSpeechClient(context, Locale.forLanguageTag(language), mode)
          }
          try {
            client.use { it.transcribe(uri) }
          } catch (error: GenAiException) {
            if (isGoogleModelUnavailable(error)) validatedModes.remove(language)
            throw error
          }
        }
      }
    }

    AsyncFunction("startLive") {
        id: Int,
        uri: String,
        language: String,
        mode: Int,
        previewOnly: Boolean?,
        promise: Promise
      ->
      val isPreviewOnly = previewOnly == true
      runOperation(id, promise, "transcription-failed") {
        val recorder = recorders.values.firstOrNull { it.hasCapture(uri) }
          ?: error("The voice recording is no longer available.")
        if (!mlKitMutex.tryLock()) {
          recorder.discardPipe(uri)
          if (isPreviewOnly) return@runOperation ""
          throw VoiceTranscriptionException(
            "busy",
            "Another voice transcription is already active."
          )
        }
        try {
          val context = requireNotNull(appContext.reactContext)
          val client = takePreparedClient(language, mode) {
            MlKitSpeechClient(context, Locale.forLanguageTag(language), mode)
          }
          try {
            client.use {
              recorder.transcribe(uri, it) { partial ->
                sendEvent("onPartialTranscript", mapOf("id" to id, "text" to partial))
              }
            }
          } catch (error: GenAiException) {
            if (isGoogleModelUnavailable(error)) validatedModes.remove(language)
            if (isPreviewOnly && error.errorCode == GenAiException.ErrorCode.BUSY) {
              return@runOperation ""
            }
            throw error
          }
        } finally {
          mlKitMutex.unlock()
        }
      }
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      defineLiveRecorder()
    }

    AsyncFunction("cancel") { id: Int, promise: Promise ->
      scope.launch {
        val job = operations[id]
        job?.cancelAndJoin()
        promise.resolve(null)
      }
    }

    OnDestroy {
      destroyed = true
      VoiceDictationForegroundService.clearListeners(
        onVoiceAction = onVoiceNotificationAction,
        onCancelModelDownload = onCancelModelDownloadFromNotification,
      )
      appContext.reactContext?.let { VoiceDictationForegroundService.stopAll(it) }
      activeModelFilenames.clear()
      operations.values.forEach { it.cancel() }
      operations.clear()
      clearPreparedClient()
      recorders.values.toList().forEach { it.sharedObjectDidRelease() }
      modelStore?.cancelAll()
      val engine = onDeviceEngine
      if (engine != null) {
        scope.launch {
          try {
            withContext(NonCancellable) { engine.destroy() }
          } finally {
            scope.cancel()
          }
        }
      } else {
        scope.cancel()
      }
    }
  }

  private fun handleModelDownloadProgress(
    context: Context,
    modelId: String,
    state: String,
    downloaded: Long,
    total: Long
  ) {
    if (destroyed) return
    sendEvent(
      "onLocalModelDownloadProgress",
      mapOf(
        "modelId" to modelId,
        "state" to state,
        "downloaded" to downloaded.toDouble(),
        "total" to total.toDouble()
      )
    )
    when (state) {
      LocalModelState.DOWNLOADING.wire -> {
        val percent = if (total > 0L) {
          ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
        } else {
          0
        }
        VoiceDictationForegroundService.updateModelDownload(
          context = context,
          modelId = modelId,
          progressPercent = percent,
          indeterminate = total <= 0L,
          subtitle = "$percent%",
        )
      }
      LocalModelState.VERIFYING.wire -> {
        VoiceDictationForegroundService.updateModelDownload(
          context = context,
          modelId = modelId,
          progressPercent = 100,
          indeterminate = true,
          subtitle = "Verifying…",
          force = true,
        )
      }
    }
  }

  private fun finishLocalModelDownload(
    context: Context,
    spec: LocalModelSpec,
    outcome: Result<Unit>,
    promise: Promise
  ) {
    if (destroyed) return
    val modelName = displayNameForModel(spec.id)
    outcome.fold(
      onSuccess = {
        VoiceDictationForegroundService.finishModelDownload(
          context = context,
          modelId = spec.id,
          postCompletionWhenBackgrounded = true,
          completionTitle = "Speech model ready",
          completionBody = "$modelName is ready for offline dictation.",
        )
        promise.resolve(null)
      },
      onFailure = { error ->
        val code = voiceTranscriptionErrorCode(error, "download-failed")
        val cancelled = code == "cancelled"
        if (cancelled) {
          runCatching {
            sendEvent(
              "onLocalModelDownloadProgress",
              mapOf(
                "modelId" to spec.id,
                "state" to LocalModelState.DOWNLOADABLE.wire,
                "downloaded" to 0.0,
                "total" to spec.size.toDouble()
              )
            )
          }
        }
        VoiceDictationForegroundService.finishModelDownload(
          context = context,
          modelId = spec.id,
          postCompletionWhenBackgrounded = !cancelled,
          completionTitle = "Speech model download failed",
          completionBody = "Open GlassCode to retry downloading $modelName.",
        )
        promise.reject(code, error.message, error)
      }
    )
  }

  private fun ModuleDefinitionBuilder.defineDecodeRecording() {
    AsyncFunction("decodeRecording").Coroutine { uri: String ->
      val context = requireNotNull(appContext.reactContext)
      withContext(Dispatchers.IO) {
        require(android.net.Uri.parse(uri).scheme == "file") { "Expected a local recording." }
        withRecordedPcm(context, uri) { pcm -> pcm.readBytes() }
      }
    }
  }

  private fun ModuleDefinitionBuilder.defineLiveRecorder() {
    Class(LiveVoiceRecorder::class) {
      Constructor {
        check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
        LiveVoiceRecorder(requireNotNull(appContext.reactContext), appContext, scope) {
          recorders.remove(it)
        }.also { recorders[it.id] = it }
      }
      Property("uri") { recorder -> recorder.uri }
      AsyncFunction("prepareToRecordAsync") Coroutine { recorder: LiveVoiceRecorder ->
        withContext(Dispatchers.IO) { recorder.prepare() }
      }
      Function("record") { recorder: LiveVoiceRecorder, options: Map<String, Any?>? ->
        val duration = (options?.get("forDuration") as? Number)?.toDouble()
          ?.takeIf { it.isFinite() && it > 0.0 }
          ?: Double.POSITIVE_INFINITY
        val previewOnly = when (val raw = options?.get("previewOnly")) {
          is Boolean -> raw
          is Number -> raw.toDouble() > 0.0
          else -> false
        }
        recorder.record(duration, previewOnly)
      }
      AsyncFunction("stop") Coroutine { recorder: LiveVoiceRecorder -> recorder.stop() }
      Function("getStatus") { recorder: LiveVoiceRecorder -> recorder.status() }
      Function("getAvailableInputs") { recorder: LiveVoiceRecorder -> recorder.inputs() }
      AsyncFunction("setInput") Coroutine { recorder: LiveVoiceRecorder, uid: String ->
        recorder.setInput(uid)
      }
      Function("cancelInputSelection") { recorder: LiveVoiceRecorder ->
        recorder.cancelInputSelection()
      }
    }
  }

  private fun runOperation(
    id: Int,
    promise: Promise,
    errorCode: String,
    block: suspend () -> Any?
  ) {
    var result: Result<Any?>? = null
    val job = scope.launch(start = CoroutineStart.LAZY) {
      result = runCatching { block() }
    }
    if (operations.putIfAbsent(id, job) != null) {
      job.cancel()
      promise.reject("busy", "Another voice transcription is already active.", null)
      return
    }
    job.invokeOnCompletion { cause ->
      operations.remove(id, job)
      val outcome = cause?.let { Result.failure<Any?>(it) } ?: result
        ?: Result.failure(CancellationException("Voice transcription was cancelled."))
      outcome.fold(
        onSuccess = { promise.resolve(it) },
        onFailure = { error ->
          val code = voiceTranscriptionErrorCode(error, errorCode)
          promise.reject(code, error.message, error)
        }
      )
    }
    job.start()
  }
}
