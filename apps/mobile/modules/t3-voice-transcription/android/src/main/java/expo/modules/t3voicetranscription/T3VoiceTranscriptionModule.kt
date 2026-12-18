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
  private var modelStore: OnDeviceModelStore? = null
  private var onDeviceEngine: OnDeviceSpeechEngine? = null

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

    Events("onPartialTranscript", "onLocalModelDownloadProgress")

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
      scope.launch {
        val outcome = runCatching {
          val spec = LocalModelSpec(
            id = modelId,
            url = url,
            filename = filename,
            size = size.toLong(),
            sha256 = sha256
          )
          getModelStore().download(spec, scope) { state, downloaded, total ->
            sendEvent(
              "onLocalModelDownloadProgress",
              mapOf(
                "modelId" to modelId,
                "state" to state,
                "downloaded" to downloaded.toDouble(),
                "total" to total.toDouble()
              )
            )
          }
          null
        }
        outcome.fold(
          onSuccess = { promise.resolve(null) },
          onFailure = { error ->
            val code = voiceTranscriptionErrorCode(error, "download-failed")
            promise.reject(code, error.message, error)
          }
        )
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

  private fun ModuleDefinitionBuilder.defineDecodeRecording() {
    AsyncFunction("decodeRecording").Coroutine { uri: String ->
      val context = requireNotNull(appContext.reactContext)
      withContext(Dispatchers.IO) {
        require(android.net.Uri.parse(uri).scheme == "file") { "Expected a local recording." }
        withRecordedPcm(context, uri) { pcm ->
          requireCompleteAudio(pcm.length() <= 16000L * 2 * 3601) {
            "Recording exceeds sixty minutes."
          }
          pcm.readBytes()
        }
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
      Function("record") { recorder: LiveVoiceRecorder, options: Map<String, Double> ->
        recorder.record(options["forDuration"] ?: 300.0, (options["previewOnly"] ?: 0.0) > 0.0)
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
