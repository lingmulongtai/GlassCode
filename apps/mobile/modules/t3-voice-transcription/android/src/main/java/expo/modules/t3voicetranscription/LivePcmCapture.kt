package expo.modules.t3voicetranscription

import java.io.File
import kotlin.math.abs
import kotlin.math.log10
import kotlin.time.Duration.Companion.milliseconds
import kotlin.time.Duration.Companion.seconds
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

private val MIC_STALL_LIMIT = 3.seconds
private val MIC_STALL_RETRY = 20.milliseconds

internal interface PcmCaptureSource {
  val capacityBytes: Int

  fun start()

  suspend fun read(buffer: ByteArray, blocking: Boolean): Int

  fun stop()

  fun release()
}

internal class LivePcmCapture(
  private val source: PcmCaptureSource,
  val file: File,
  private val output: PcmOutput,
  private val clock: TimeSource = TimeSource.Monotonic
) {
  @Volatile private var worker: Job? = null
  private val completion = CompletableDeferred<Result<Unit>>()
  private val microphoneStopped = CompletableDeferred<Result<Unit>>()

  @Volatile private var stopping = false
  private var sourceStopped = false
  private var sourceReleased = false

  @Volatile var bytes = 0L
    private set

  @Volatile var metering = -160.0
    private set
  val isFinished get() = completion.isCompleted

  @Volatile var inputExhausted = false
    private set
  @Volatile var isPreviewOnly = false
    private set
  @Volatile var isOutputDiscarded = false
    private set
  val hasStarted get() = worker != null
  val isRecording get() = hasStarted && !microphoneStopped.isCompleted

  fun discardOutput() {
    isOutputDiscarded = true
  }

  /**
   * With [previewOnly] the output only feeds a live preview: if it stops reading, capture keeps
   * recording the file, which another transcriber reads after Stop.
   */
  fun start(
    scope: CoroutineScope,
    seconds: Double,
    previewOnly: Boolean = false,
    onFinished: (Throwable?) -> Unit
  ) {
    check(worker == null && !sourceReleased) { "The microphone is not prepared." }
    isPreviewOnly = previewOnly
    worker = scope.launch {
      var result = runCatching {
        source.start()
        writeCapture(seconds, previewOnly, onFinished)
        requireCompleteAudio(bytes > 0 && file.length() == bytes) {
          "The microphone did not finish its captured audio."
        }
      }
      result = finishSource(result)
      inputExhausted = result.isSuccess
      result = runCatching { output.finish() }.fold(
        onSuccess = { result },
        onFailure = { failure ->
          if (previewOnly || isOutputDiscarded) result else mergeFailure(result, failure)
        }
      )
      if (microphoneStopped.complete(result)) onFinished(result.exceptionOrNull())
      completion.complete(result)
    }.also { job ->
      job.invokeOnCompletion { error ->
        if (!completion.isCompleted) {
          val result =
            finishSource(Result.failure(error ?: CancellationException("Capture stopped.")))
          completion.complete(result)
          microphoneStopped.complete(result)
          runCatching { output.finish() }
        }
      }
    }
  }

  private suspend fun writeCapture(
    seconds: Double,
    previewOnly: Boolean,
    onFinished: (Throwable?) -> Unit
  ) = coroutineScope {
    val started = clock.markNow()
    val chunks = Channel<ByteArray>(200)
    var sent = 0L
    var previewStopped = false
    val sender = launch {
      var deadline = 0L
      for (chunk in chunks) {
        if (previewStopped || isOutputDiscarded) continue
        deadline = maxOf(
          deadline + (chunk.size * 1000L + 31999) / 32000,
          started.elapsedNow().inWholeMilliseconds
        )
        delay((deadline - started.elapsedNow().inWholeMilliseconds).coerceAtLeast(0))
        if (isOutputDiscarded) continue
        try {
          output.write(chunk, chunk.size)
        } catch (error: VoiceTranscriptionException) {
          if (!previewOnly && !isOutputDiscarded) throw error
          previewStopped = true
          continue
        }
        deadline = started.elapsedNow().inWholeMilliseconds
        sent += chunk.size
      }
    }
    val result = finishSource(runCatching { captureChunks(seconds, chunks) })
    microphoneStopped.complete(result)
    if (result.exceptionOrNull() !is CancellationException) onFinished(result.exceptionOrNull())
    chunks.close()
    result.getOrThrow()
    sender.join()
    requireCompleteAudio(previewOnly || isOutputDiscarded || sent == bytes) {
      "Speech recognition did not receive all captured audio."
    }
  }

  private suspend fun captureChunks(seconds: Double, chunks: Channel<ByteArray>) {
    // 50ms chunks at 16kHz 16-bit mono (1600 bytes); hardware AudioRecord.read already paces audio.
    val buffer = ByteArray(1600)
    var drained = 0
    var starvedSince: TimeMark? = null
    file.outputStream().use { stream ->
      while (true) {
        currentCoroutineContext().ensureActive()
        val draining = stopping || bytes >= seconds * 32000
        val count = source.read(buffer, !draining)
        requireCompleteAudio(count in 0..buffer.size && count % 2 == 0) {
          "The microphone returned incomplete audio."
        }
        if (count == 0) {
          if (draining) break
          // A blocking read returns 0 while Android re-routes or briefly interrupts the input.
          val since = starvedSince ?: clock.markNow().also { starvedSince = it }
          requireCompleteAudio(since.elapsedNow() < MIC_STALL_LIMIT) {
            "The microphone stopped supplying audio."
          }
          delay(MIC_STALL_RETRY)
          continue
        }
        starvedSince = null
        if (draining) {
          drained += count
          requireCompleteAudio(drained <= source.capacityBytes + buffer.size) {
            "The microphone audio queue did not drain."
          }
        }
        stream.write(buffer, 0, count)
        // Keep draining the microphone while inference starts or applies backpressure.
        if (!isOutputDiscarded && !chunks.trySend(buffer.copyOf(count)).isSuccess) {
          throw VoiceTranscriptionException(
            "audio-overflow",
            "Speech recognition fell behind capture."
          )
        }
        bytes += count
        var peak = 0
        for (i in 0 until count step 2) {
          val sample = ((buffer[i].toInt() and 255) or (buffer[i + 1].toInt() shl 8)).toShort()
          peak = maxOf(peak, abs(sample.toInt()))
        }
        metering = if (peak == 0) -160.0 else 20 * log10(peak / 32768.0)
      }
    }
  }

  suspend fun stop() {
    stopping = true
    if (worker == null) {
      finishSource(Result.success(Unit)).getOrThrow()
      output.finish()
      return
    }
    try {
      withTimeout(2000) { microphoneStopped.await().getOrThrow() }
    } catch (error: TimeoutCancellationException) {
      cancel()
      throw VoiceTranscriptionException("incomplete-audio", "The microphone did not stop.", error)
    }
  }

  suspend fun awaitFinished() = completion.await().getOrThrow()

  suspend fun awaitMicrophoneStopped() {
    microphoneStopped.await()
  }

  fun abort() {
    stopping = true
    worker?.cancel()
    runCatching { stopSource() }
    runCatching { output.finish() }
    if (worker == null) {
      val result = finishSource(Result.failure(CancellationException("Capture was cancelled.")))
      completion.complete(result)
      microphoneStopped.complete(result)
    }
  }

  suspend fun cancel() = withContext(NonCancellable) {
    abort()
    worker?.join()
    finishSource(Result.success(Unit))
  }

  @Synchronized private fun stopSource() {
    if (sourceStopped) return
    sourceStopped = true
    source.stop()
  }

  @Synchronized private fun finishSource(result: Result<Unit>): Result<Unit> {
    if (sourceReleased) return result
    sourceReleased = true
    var outcome = runCatching { stopSource() }.fold(
      onSuccess = { result },
      onFailure = { mergeFailure(result, it) }
    )
    outcome = runCatching { source.release() }.fold(
      onSuccess = { outcome },
      onFailure = { mergeFailure(outcome, it) }
    )
    return outcome
  }
}

private fun mergeFailure(result: Result<Unit>, failure: Throwable): Result<Unit> {
  val original = result.exceptionOrNull() ?: return Result.failure(failure)
  if (original !== failure) original.addSuppressed(failure)
  return result
}
