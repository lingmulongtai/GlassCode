package expo.modules.t3voicetranscription

import com.google.mlkit.genai.speechrecognition.SpeechRecognizerResponse
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LivePcmCaptureTest {
  private class Source : PcmCaptureSource {
    override val capacityBytes = 32000
    val chunks = Channel<ByteArray>(Channel.UNLIMITED)
    val reading = Channel<Unit>(Channel.UNLIMITED)
    var released = false
    private var remainder = ByteArray(0)

    override fun start() = Unit

    override suspend fun read(buffer: ByteArray, blocking: Boolean): Int {
      reading.send(Unit)
      val chunk = if (remainder.isNotEmpty()) {
        remainder.also { remainder = ByteArray(0) }
      } else if (blocking) {
        chunks.receive()
      } else {
        chunks.tryReceive().getOrNull() ?: return 0
      }
      val count = minOf(chunk.size, buffer.size)
      chunk.copyInto(buffer, endIndex = count)
      if (count < chunk.size) remainder = chunk.copyOfRange(count, chunk.size)
      return count
    }

    override fun stop() = Unit

    override fun release() {
      released = true
    }
  }

  private class Output(private val gate: CompletableDeferred<Unit>? = null) : PcmOutput {
    val bytes = ByteArrayOutputStream()
    val first = CompletableDeferred<Unit>()
    val writing = CompletableDeferred<Unit>()
    val ended = CompletableDeferred<Unit>()
    var unread = false

    override suspend fun write(buffer: ByteArray, count: Int) {
      writing.complete(Unit)
      gate?.await()
      bytes.write(buffer, 0, count)
      first.complete(Unit)
    }

    override fun finish() {
      ended.complete(Unit)
    }

    override fun verifyConsumed() = requireCompleteAudio(!unread) { "Unread captured audio." }

    override fun close() = Unit
  }

  @Test fun previewOnlyCaptureKeepsRecordingWhenThePreviewStopsReading() = runTest {
    val source = Source()
    val output = object : PcmOutput {
      override suspend fun write(buffer: ByteArray, count: Int) =
        throw VoiceTranscriptionException("incomplete-audio", "Preview stopped.")
      override fun finish() = Unit
      override fun verifyConsumed() = Unit
      override fun close() = Unit
    }
    val file = File.createTempFile("live-capture-preview-test-", ".pcm")
    val chunk = ByteArray(1600) { (it % 7).toByte() }
    val finished = CompletableDeferred<Throwable?>()
    val capture = LivePcmCapture(source, file, output, testScheduler.timeSource)
    try {
      capture.start(this, 300.0, previewOnly = true) { finished.complete(it) }
      source.chunks.send(chunk)
      source.reading.receive()
      source.reading.receive()
      val stopped = async(start = CoroutineStart.UNDISPATCHED) { capture.stop() }
      source.chunks.send(chunk)
      stopped.await()
      capture.awaitFinished()
      assertEquals(null, finished.await())
      assertEquals(3200L, file.length())
    } finally {
      capture.cancel()
      file.delete()
    }
  }

  @Test fun transcribesDuringCaptureAndDrainsTheShortTailAfterStop() = runTest {
    val source = Source()
    val output = Output()
    val file = File.createTempFile("live-capture-test-", ".pcm")
    val first = ByteArray(1600) { (it % 251).toByte() }
    val tail = byteArrayOf(1, 2, 3, 4, 5, 6)
    val capture = LivePcmCapture(source, file, output, testScheduler.timeSource)
    try {
      capture.start(this, 300.0) {}
      source.chunks.send(first)
      output.first.await()
      assertTrue(capture.isRecording)
      assertFalse(output.ended.isCompleted)
      assertArrayEquals(first, output.bytes.toByteArray())
      source.reading.receive()
      source.reading.receive()

      val stopped = async(start = CoroutineStart.UNDISPATCHED) { capture.stop() }
      source.chunks.send(tail)
      stopped.await()
      assertTrue(source.released)
      assertFalse(capture.isRecording)
      val text = collectGoogleVoiceTranscript(
        livePcmResponses(capture, output) {
          flow {
            output.ended.await()
            emit(
              SpeechRecognizerResponse.FinalTextResponse("Opening. Repeat. Repeat.", emptyList())
            )
            emit(SpeechRecognizerResponse.FinalTextResponse(" 中間。", emptyList()))
            emit(SpeechRecognizerResponse.PartialTextResponse(" An unfinished ending"))
            emit(SpeechRecognizerResponse.PartialTextResponse(" End."))
            emit(SpeechRecognizerResponse.CompletedResponse)
          }
        }
      )
      assertEquals("Opening. Repeat. Repeat. 中間。 End.", text)
      assertArrayEquals(first + tail, output.bytes.toByteArray())
      assertArrayEquals(first + tail, file.readBytes())
    } finally {
      capture.cancel()
      file.delete()
    }
  }

  @Test fun allowsLiveSessionsLongerThanFiveMinutesWithoutPrematureTimeout() = runTest {
    val source = Source()
    val output = Output()
    val file = File.createTempFile("live-capture-long-", ".pcm")
    val capture = LivePcmCapture(source, file, output, testScheduler.timeSource)
    try {
      capture.start(this, 1800.0) {}
      val transcript = async {
        collectGoogleVoiceTranscript(
          livePcmResponses(capture, output) {
            flow {
              output.ended.await()
              emit(SpeechRecognizerResponse.FinalTextResponse("Long dictation.", emptyList()))
              emit(SpeechRecognizerResponse.CompletedResponse)
            }
          }
        )
      }
      source.chunks.send(ByteArray(3200))
      output.first.await()
      // Advance virtual time beyond the previous 330s hard timeout while capture is still active.
      delay(600_000L)
      val stopping = async(start = CoroutineStart.UNDISPATCHED) { capture.stop() }
      source.chunks.send(ByteArray(3200))
      stopping.await()
      assertEquals("Long dictation.", transcript.await())
    } finally {
      capture.cancel()
      file.delete()
    }
  }

  @Test fun rejectsIncompleteRecognitionAndUnreadCapturedAudio() = runTest {
    for (failure in listOf("early", "unread", "timeout")) {
      val early = failure == "early"
      val source = Source()
      val output = Output().apply { unread = failure == "unread" }
      val file = File.createTempFile("live-capture-test-", ".pcm")
      val capture = LivePcmCapture(source, file, output, testScheduler.timeSource)
      try {
        capture.start(this, if (early) 300.0 else 0.1) {}
        source.chunks.send(ByteArray(3200))
        val result = runCatching {
          collectGoogleVoiceTranscript(
            livePcmResponses(capture, output) {
              flow {
                if (!early) output.ended.await()
                if (failure == "timeout") awaitCancellation()
                emit(SpeechRecognizerResponse.FinalTextResponse("Incomplete.", emptyList()))
                emit(SpeechRecognizerResponse.CompletedResponse)
              }
            }
          )
        }
        assertEquals(
          "incomplete-audio",
          (result.exceptionOrNull() as VoiceTranscriptionException).code
        )
        assertTrue(source.released)
      } finally {
        capture.cancel()
        file.delete()
      }
    }
  }

  @Test fun durationLimitDrainsQueuedPcmBeforeReleasingTheMicrophone() = runTest {
    val source = Source()
    val output = Output()
    val file = File.createTempFile("live-capture-test-", ".pcm")
    val expected = ByteArray(6400) { (it % 251).toByte() } + byteArrayOf(42, 0)
    val capture = LivePcmCapture(source, file, output, testScheduler.timeSource)
    val stopped = CompletableDeferred<Unit>()
    try {
      source.chunks.send(expected.copyOfRange(0, 3200))
      source.chunks.send(expected.copyOfRange(3200, 6400))
      source.chunks.send(expected.copyOfRange(6400, expected.size))
      capture.start(this, 0.1) { stopped.complete(Unit) }
      stopped.await()
      assertTrue(source.released)
      assertEquals(expected.size.toLong(), file.length())
      capture.awaitFinished()
      assertArrayEquals(expected, output.bytes.toByteArray())
    } finally {
      capture.cancel()
      file.delete()
    }
  }

  @Test fun cancellationWaitsForCaptureAndFeederCleanup() = runTest {
    for (phase in listOf("prepared", "reading", "writing")) {
      val source = Source()
      val output = Output(if (phase == "writing") CompletableDeferred() else null)
      val file = File.createTempFile("live-capture-test-", ".pcm")
      val capture = LivePcmCapture(source, file, output, testScheduler.timeSource)
      try {
        if (phase != "prepared") {
          capture.start(this, 300.0) {}
          source.reading.receive()
          if (phase == "writing") {
            source.chunks.send(ByteArray(3200))
            output.writing.await()
          }
        }
        capture.cancel()
        assertTrue(source.released)
        assertTrue(output.ended.isCompleted)
        assertTrue(capture.isFinished)
        assertTrue(runCatching { capture.awaitFinished() }.isFailure)
      } finally {
        file.delete()
      }
    }
  }
  @Test fun briefZeroReadsKeepRecordingButAStalledMicrophoneFails() = runTest {
    for (stalled in listOf(false, true)) {
      var gaps = if (stalled) Int.MAX_VALUE else 5
      var pending = ByteArray(3200) { (it % 251).toByte() }
      val source = object : PcmCaptureSource {
        override val capacityBytes = 32000
        override fun start() = Unit
        override suspend fun read(buffer: ByteArray, blocking: Boolean): Int {
          if (blocking && gaps-- > 0) return 0
          val count = minOf(pending.size, buffer.size)
          pending.copyInto(buffer, endIndex = count)
          pending = if (count < pending.size) pending.copyOfRange(count, pending.size) else ByteArray(0)
          return count
        }
        override fun stop() = Unit
        override fun release() = Unit
      }
      val output = Output()
      val file = File.createTempFile("live-capture-test-", ".pcm")
      val capture = LivePcmCapture(source, file, output, testScheduler.timeSource)
      try {
        val finished = CompletableDeferred<Throwable?>()
        capture.start(this, 0.1) { finished.complete(it) }
        val error = finished.await()
        if (stalled) {
          assertEquals("The microphone stopped supplying audio.", error?.message)
        } else {
          assertEquals(null, error)
          capture.awaitFinished()
          assertEquals(3200L, file.length())
        }
      } finally {
        capture.cancel()
        file.delete()
      }
    }
  }
}
