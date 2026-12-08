package expo.modules.t3voicetranscription

internal interface TranscribeNativeApi {
  fun isSupported(): Boolean
  fun version(): String
  fun loadModel(modelPath: String, nThreads: Int): Long
  fun abort(handle: Long)
  fun transcribePcm16(handle: Long, pcm16Path: String, language: String?, cleanStyle: Boolean): String
  fun freeModel(handle: Long)
}

internal object NativeTranscribeBridge : TranscribeNativeApi {
  private val libraryLoaded: Boolean by lazy {
    runCatching { System.loadLibrary("t3_transcribe_jni") }.isSuccess
  }

  override fun isSupported(): Boolean = libraryLoaded && runCatching { nativeIsSupported() }.getOrDefault(false)

  override fun version(): String =
    if (!libraryLoaded) "unavailable" else runCatching { nativeVersion() }.getOrDefault("unknown")

  override fun loadModel(modelPath: String, nThreads: Int): Long {
    if (!libraryLoaded) {
      throw VoiceTranscriptionException(
        "unavailable",
        "Native speech engine library is unavailable on this device."
      )
    }
    return nativeLoadModel(modelPath, nThreads)
  }

  override fun abort(handle: Long) {
    if (libraryLoaded && handle != 0L) {
      nativeAbort(handle)
    }
  }

  override fun transcribePcm16(
    handle: Long,
    pcm16Path: String,
    language: String?,
    cleanStyle: Boolean
  ): String {
    if (!libraryLoaded) {
      throw VoiceTranscriptionException(
        "unavailable",
        "Native speech engine library is unavailable on this device."
      )
    }
    return nativeTranscribePcm16(handle, pcm16Path, language, cleanStyle)
  }

  override fun freeModel(handle: Long) {
    if (libraryLoaded && handle != 0L) {
      nativeFreeModel(handle)
    }
  }

  private external fun nativeIsSupported(): Boolean
  private external fun nativeVersion(): String
  private external fun nativeLoadModel(modelPath: String, nThreads: Int): Long
  private external fun nativeAbort(handle: Long)
  private external fun nativeTranscribePcm16(
    handle: Long,
    pcm16Path: String,
    language: String?,
    cleanStyle: Boolean
  ): String
  private external fun nativeFreeModel(handle: Long)
}
