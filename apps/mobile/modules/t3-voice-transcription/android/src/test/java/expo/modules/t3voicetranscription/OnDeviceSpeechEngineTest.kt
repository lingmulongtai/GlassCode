package expo.modules.t3voicetranscription

import android.content.Context
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.io.path.createTempDirectory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

@RunWith(RobolectricTestRunner::class)
class OnDeviceSpeechEngineTest {
  private class FakeNativeApi(
    var supported: Boolean = true
  ) : TranscribeNativeApi {
    val loadedPaths = mutableListOf<String>()
    val freedHandles = mutableListOf<Long>()
    val abortedHandles = mutableListOf<Long>()
    var lastLanguage: String? = null
    var lastCleanStyle: Boolean = false
    var nextHandle = 100L
    var transcribeLatch: CountDownLatch? = null
    var cancelledByAbort = false

    override fun isSupported(): Boolean = supported
    override fun version(): String = "0.6.0-test"

    override fun loadModel(modelPath: String, nThreads: Int): Long {
      loadedPaths.add(modelPath)
      nextHandle += 1
      return nextHandle
    }

    override fun abort(handle: Long) {
      abortedHandles.add(handle)
    }

    override fun transcribePcm16(
      handle: Long,
      pcm16Path: String,
      language: String?,
      cleanStyle: Boolean
    ): String {
      lastLanguage = language
      lastCleanStyle = cleanStyle
      transcribeLatch?.let { latch ->
        latch.countDown()
        val deadline = System.currentTimeMillis() + 2000L
        while (!abortedHandles.contains(handle) && System.currentTimeMillis() < deadline) {
          Thread.sleep(10)
        }
        if (abortedHandles.contains(handle)) {
          cancelledByAbort = true
          throw CancellationException("Aborted in native mock.")
        }
      }
      return "  テスト認識結果  "
    }

    override fun freeModel(handle: Long) {
      freedHandles.add(handle)
    }
  }

  private fun withTempFiles(block: (Context, File, File, File) -> Unit) {
    val dir = createTempDirectory("speech-engine-test-").toFile()
    val modelA = File(dir, "model-a.gguf").apply { writeText("a") }
    val modelB = File(dir, "model-b.gguf").apply { writeText("b") }
    val pcm = File(dir, "audio.pcm").apply { writeBytes(ByteArray(320)) }
    val context = RuntimeEnvironment.getApplication()
    try {
      block(context, modelA, modelB, pcm)
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun cachesLoadedModelSwitchesCleanlyAndUnloadsWhenIdle() = withTempFiles { context, modelA, modelB, pcm ->
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val api = FakeNativeApi()
    val engine = OnDeviceSpeechEngine(
      idleScope = scope,
      api = api,
      unloadDelayMs = 120L,
      pcmDecoder = { _, _, run -> run(pcm) }
    )
    try {
      runBlocking {
        engine.prepare(modelA)
        val text = engine.transcribe(context, "file:///audio.m4a", modelA, "ja", true)
        assertEquals("テスト認識結果", text)
        assertEquals("ja", api.lastLanguage)
        assertEquals(true, api.lastCleanStyle)
        assertEquals(listOf(modelA.absolutePath), api.loadedPaths)
        assertTrue(api.freedHandles.isEmpty())

        // Switching to a second model frees the first before loading the second.
        engine.prepare(modelB)
        assertEquals(listOf(101L), api.freedHandles)
        assertEquals(listOf(modelA.absolutePath, modelB.absolutePath), api.loadedPaths)

        // Idle timeout frees the second model automatically.
        delay(250)
        assertEquals(listOf(101L, 102L), api.freedHandles)
      }
    } finally {
      scope.cancel()
    }
  }

  @Test
  fun propagatesCancellationToNativeAbortAndGuardsUnsupportedDevices() = withTempFiles { context, modelA, modelB, pcm ->
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    val api = FakeNativeApi()
    val entered = CountDownLatch(1)
    api.transcribeLatch = entered
    val engine = OnDeviceSpeechEngine(
      idleScope = scope,
      api = api,
      unloadDelayMs = 0L,
      pcmDecoder = { _, _, run -> run(pcm) }
    )
    try {
      runBlocking {
        val job = async(Dispatchers.IO) {
          engine.transcribe(context, "file:///audio.m4a", modelA, null, false)
        }
        assertTrue(entered.await(2, TimeUnit.SECONDS))
        job.cancel()
        val outcome = runCatching { job.await() }
        assertTrue(outcome.exceptionOrNull() is CancellationException)
        assertTrue(api.cancelledByAbort)

        // Unloading for another path keeps current handle loaded.
        engine.unload(modelB.absolutePath)
        assertTrue(api.freedHandles.isEmpty())
        engine.unload(modelA.absolutePath)
        assertEquals(listOf(101L), api.freedHandles)

        api.supported = false
        val unsupported = runCatching { engine.prepare(modelA) }
        assertEquals("unavailable", (unsupported.exceptionOrNull() as VoiceTranscriptionException).code)
      }
    } finally {
      scope.cancel()
    }
  }
}
