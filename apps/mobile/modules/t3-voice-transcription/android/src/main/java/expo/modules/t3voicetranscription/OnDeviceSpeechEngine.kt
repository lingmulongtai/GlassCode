package expo.modules.t3voicetranscription

import android.content.Context
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal class OnDeviceSpeechEngine(
  private val idleScope: CoroutineScope,
  private val api: TranscribeNativeApi = NativeTranscribeBridge,
  private val unloadDelayMs: Long = 180_000L,
  private val threadCountProvider: () -> Int = ::defaultInferenceThreads,
  private val pcmDecoder: suspend (Context, String, suspend (File) -> String) -> String =
    { context, uri, block -> withRecordedPcm(context, uri, block) }
) {
  private val mutex = Mutex()
  private val inferenceExecutor = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "t3-ondevice-speech").apply { isDaemon = true }
  }
  @Volatile private var loadedPath: String? = null
  @Volatile private var loadedHandle: Long = 0L
  private var idleUnloadJob: Job? = null

  fun isSupported(): Boolean = api.isSupported()

  suspend fun prepare(modelFile: File) {
    if (!api.isSupported()) {
      throw VoiceTranscriptionException(
        "unavailable",
        "On-device GGUF speech models require a 64-bit Android device."
      )
    }
    if (!modelFile.isFile) {
      throw VoiceTranscriptionException(
        "unavailable",
        "The selected on-device model is not installed."
      )
    }
    if (loadedPath == modelFile.absolutePath && loadedHandle != 0L) {
      return
    }
    if (mutex.isLocked) {
      return
    }
    withContext(Dispatchers.IO) {
      if (!mutex.tryLock()) {
        return@withContext
      }
      try {
        cancelIdleUnloadLocked()
        try {
          ensureLoadedLocked(modelFile.absolutePath)
        } finally {
          scheduleIdleUnloadLocked()
        }
      } finally {
        mutex.unlock()
      }
    }
  }

  suspend fun transcribe(
    context: Context,
    uri: String,
    modelFile: File,
    language: String?,
    cleanStyle: Boolean
  ): String {
    if (!api.isSupported()) {
      throw VoiceTranscriptionException(
        "unavailable",
        "On-device GGUF speech models require a 64-bit Android device."
      )
    }
    if (!modelFile.isFile) {
      throw VoiceTranscriptionException(
        "unavailable",
        "The selected on-device model is not installed."
      )
    }
    return withContext(Dispatchers.IO) {
      pcmDecoder(context, uri) { pcmFile ->
        mutex.withLock {
          cancelIdleUnloadLocked()
          try {
            val handle = ensureLoadedLocked(modelFile.absolutePath)
            val completed = AtomicBoolean(false)
            val workerFinished = CompletableDeferred<Unit>()
            try {
              suspendCancellableCoroutine { cont ->
                cont.invokeOnCancellation {
                  if (!completed.get()) {
                    api.abort(handle)
                  }
                }
                inferenceExecutor.execute {
                  try {
                    val text = api.transcribePcm16(
                      handle,
                      pcmFile.absolutePath,
                      language,
                      cleanStyle
                    ).trim()
                    completed.set(true)
                    if (cont.isActive) cont.resume(text)
                  } catch (error: CancellationException) {
                    completed.set(true)
                    if (cont.isActive) cont.resumeWithException(error)
                  } catch (error: VoiceTranscriptionException) {
                    completed.set(true)
                    if (cont.isActive) cont.resumeWithException(error)
                  } catch (error: Throwable) {
                    completed.set(true)
                    if (cont.isActive) {
                      cont.resumeWithException(
                        VoiceTranscriptionException(
                          "transcription-failed",
                          error.message ?: "On-device voice transcription failed.",
                          error
                        )
                      )
                    }
                  } finally {
                    workerFinished.complete(Unit)
                  }
                }
              }
            } finally {
              // Keep the model mutex held until the aborted native call exits cleanly.
              withContext(NonCancellable) {
                workerFinished.await()
              }
            }
          } finally {
            scheduleIdleUnloadLocked()
          }
        }
      }
    }
  }

  suspend fun unload(onlyIfPath: String? = null) {
    withContext(Dispatchers.IO) {
      mutex.withLock {
        cancelIdleUnloadLocked()
        if (onlyIfPath != null && loadedPath != onlyIfPath) {
          return@withLock
        }
        unloadLocked()
      }
    }
  }

  suspend fun destroy() {
    unload()
    inferenceExecutor.shutdownNow()
  }

  private fun ensureLoadedLocked(path: String): Long {
    if (loadedPath == path && loadedHandle != 0L) {
      return loadedHandle
    }
    unloadLocked()
    val handle = try {
      api.loadModel(path, threadCountProvider())
    } catch (error: VoiceTranscriptionException) {
      throw error
    } catch (error: Throwable) {
      throw VoiceTranscriptionException(
        "preparation-failed",
        error.message ?: "Could not load the on-device speech model.",
        error
      )
    }
    loadedPath = path
    loadedHandle = handle
    return handle
  }

  private fun unloadLocked() {
    val handle = loadedHandle
    loadedHandle = 0L
    loadedPath = null
    if (handle != 0L) {
      api.freeModel(handle)
    }
  }

  private fun cancelIdleUnloadLocked() {
    idleUnloadJob?.cancel()
    idleUnloadJob = null
  }

  private fun scheduleIdleUnloadLocked() {
    cancelIdleUnloadLocked()
    if (unloadDelayMs <= 0L || loadedHandle == 0L) return
    val expectedHandle = loadedHandle
    idleUnloadJob = idleScope.launch {
      delay(unloadDelayMs)
      mutex.withLock {
        if (loadedHandle == expectedHandle) {
          unloadLocked()
        }
      }
    }
  }

  companion object {
    internal fun defaultInferenceThreads(): Int =
      Runtime.getRuntime().availableProcessors().div(2).coerceIn(2, 4)
  }
}
