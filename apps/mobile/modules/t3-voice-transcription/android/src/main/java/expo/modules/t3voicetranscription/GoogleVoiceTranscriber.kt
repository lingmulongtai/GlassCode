package expo.modules.t3voicetranscription

import android.content.Context
import com.google.mlkit.genai.common.DownloadStatus
import com.google.mlkit.genai.common.FeatureStatus
import com.google.mlkit.genai.common.GenAiException
import com.google.mlkit.genai.speechrecognition.SpeechRecognition
import com.google.mlkit.genai.speechrecognition.SpeechRecognizerOptions
import com.google.mlkit.genai.speechrecognition.SpeechRecognizerResponse
import com.google.mlkit.genai.speechrecognition.speechRecognizerOptions
import com.google.mlkit.genai.speechrecognition.speechRecognizerRequest
import java.io.Closeable
import java.util.Locale
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext

internal class VoiceTranscriptionException(
  val code: String,
  message: String,
  cause: Throwable? = null
) : Exception(message, cause)

// ML Kit reports every mode UNAVAILABLE for tags with Unicode extensions, which Android adds
// for regional preferences such as the temperature unit (en-US-u-mu-celsius).
internal fun speechLocale(systemLocale: Locale): Locale {
  val locale = systemLocale.stripExtensions()
  // ML Kit accepts cmn-Hans-CN for Simplified Chinese, not zh-CN or zh-Hans-CN.
  val simplifiedChinese = locale.language == "zh" &&
    (locale.script == "Hans" || (locale.script.isEmpty() && locale.country == "CN"))
  return if (simplifiedChinese) Locale.forLanguageTag("cmn-Hans-CN") else locale
}

internal fun resolveSpeechLocale(languageTag: String?, systemLocale: Locale): Locale {
  val requested = languageTag?.trim().orEmpty()
  val base = if (requested.isNotEmpty() && !requested.equals("auto", ignoreCase = true)) {
    Locale.forLanguageTag(requested)
  } else {
    systemLocale
  }
  return speechLocale(base)
}

private val recognitionModes = listOf(
  SpeechRecognizerOptions.Mode.MODE_ADVANCED,
  SpeechRecognizerOptions.Mode.MODE_BASIC
)

internal suspend fun isGoogleVoiceTranscriptionSupported(
  createClient: (Int) -> GoogleSpeechClient
): Boolean {
  for (mode in recognitionModes) {
    createClient(mode).use { client ->
      when (checkModelSupport(client)) {
        FeatureStatus.AVAILABLE,
        FeatureStatus.DOWNLOADABLE,
        FeatureStatus.DOWNLOADING -> return true
      }
    }
  }
  return false
}

internal data class PreparedGoogleSpeechClient<T : GoogleSpeechClient>(
  val mode: Int,
  val client: T
)

internal suspend fun prepareGoogleVoiceTranscription(
  createClient: (Int) -> GoogleSpeechClient
): Int {
  val prepared = prepareGoogleVoiceTranscriptionClient(createClient)
  prepared.client.close()
  return prepared.mode
}

internal suspend fun <T : GoogleSpeechClient> prepareGoogleVoiceTranscriptionClient(
  createClient: (Int) -> T
): PreparedGoogleSpeechClient<T> {
  for (mode in recognitionModes) {
    val client = createClient(mode)
    var keepOpen = false
    try {
      if (prepareModel(client)) {
        keepOpen = true
        return PreparedGoogleSpeechClient(mode, client)
      }
    } finally {
      if (!keepOpen) client.close()
    }
  }
  throw VoiceTranscriptionException(
    "unavailable",
    "On-device voice transcription is not available for this device language."
  )
}

private suspend fun prepareModel(client: GoogleSpeechClient): Boolean = try {
  when (client.checkStatus()) {
    FeatureStatus.AVAILABLE -> true
    FeatureStatus.UNAVAILABLE -> false
    FeatureStatus.DOWNLOADABLE,
    FeatureStatus.DOWNLOADING -> {
      client.download()
      when (client.checkStatus()) {
        FeatureStatus.UNAVAILABLE -> false
        FeatureStatus.AVAILABLE -> true
        else -> throw VoiceTranscriptionException(
          "preparation-failed",
          "Voice transcription could not prepare this language."
        )
      }
    }
    else -> throw VoiceTranscriptionException(
      "preparation-failed",
      "Voice transcription could not prepare this language."
    )
  }
} catch (error: GenAiException) {
  if (!isModelUnavailable(error)) throw error
  false
}

// Any probe failure for one mode means "try the next mode"; prepare surfaces the real error.
private suspend fun checkModelSupport(client: GoogleSpeechClient): Int = try {
  client.checkStatus()
} catch (_: GenAiException) {
  FeatureStatus.UNAVAILABLE
}

internal fun isGoogleModelUnavailable(error: GenAiException): Boolean = when (error.errorCode) {
  GenAiException.ErrorCode.NOT_AVAILABLE,
  GenAiException.ErrorCode.NOT_SUPPORTED,
  GenAiException.ErrorCode.AICORE_INCOMPATIBLE,
  GenAiException.ErrorCode.NEEDS_SYSTEM_UPDATE -> true
  else -> false
}

private fun isModelUnavailable(error: GenAiException): Boolean = isGoogleModelUnavailable(error)

internal suspend fun collectGoogleVoiceTranscript(
  responses: Flow<SpeechRecognizerResponse>,
  onPartialText: (String) -> Unit = {}
): String {
  val text = StringBuilder()
  var partial = ""
  var lastEmitted = ""
  var completed = false
  fun emitUpdate() {
    val current = if (partial.isEmpty()) text.toString().trim() else "${text}$partial".trim()
    if (current.isNotEmpty() && current != lastEmitted) {
      lastEmitted = current
      onPartialText(current)
    }
  }
  responses.collect { response ->
    when (response) {
      // Separators between final utterances are supplied by the SDK.
      is SpeechRecognizerResponse.FinalTextResponse -> {
        text.append(response.text)
        partial = ""
        emitUpdate()
      }
      is SpeechRecognizerResponse.PartialTextResponse -> {
        partial = response.text
        emitUpdate()
      }
      is SpeechRecognizerResponse.ErrorResponse -> throw response.e
      is SpeechRecognizerResponse.CompletedResponse -> completed = true
      else -> Unit
    }
  }
  requireCompleteAudio(completed) { "Speech recognition did not complete the recording." }
  // Some sessions complete with a trailing partial instead of another final event.
  return text.append(partial).toString().trim()
}

internal interface GoogleSpeechClient : Closeable {
  suspend fun checkStatus(): Int
  suspend fun download()
}

internal class MlKitSpeechClient(context: Context, locale: Locale, mode: Int) : GoogleSpeechClient {
  private val context = context.applicationContext
  private val recognizer = SpeechRecognition.getClient(
    speechRecognizerOptions {
      this.locale = locale
      preferredMode = mode
    }
  )

  override suspend fun checkStatus() = recognizer.checkStatus()

  override suspend fun download() {
    val result = recognizer.download().first {
      it is DownloadStatus.DownloadCompleted || it is DownloadStatus.DownloadFailed
    }
    if (result is DownloadStatus.DownloadFailed) throw result.e
  }

  suspend fun transcribe(uri: String): String = withRecordedPcm(context, uri) { pcm ->
    PcmPipe.open().use { pipe ->
      val request = speechRecognizerRequest { audioSource = pipe.source }
      try {
        collectGoogleVoiceTranscript(
          pacedRecordedResponses(pcm, pipe) {
            recognizer.startRecognition(request)
          }
        )
      } finally {
        // Stop inference before closing the SDK-owned descriptor, including cancellation.
        withContext(NonCancellable) { runCatching { recognizer.stopRecognition() } }
      }
    }
  }

  suspend fun transcribeLive(
    capture: LivePcmCapture,
    pipe: PcmPipe,
    onPartialText: (String) -> Unit = {}
  ): String = pipe.use {
    val request = speechRecognizerRequest { audioSource = pipe.source }
    try {
      collectGoogleVoiceTranscript(
        livePcmResponses(capture, pipe) { recognizer.startRecognition(request) },
        onPartialText
      )
    } finally {
      withContext(NonCancellable) { runCatching { recognizer.stopRecognition() } }
    }
  }

  override fun close() = recognizer.close()
}
