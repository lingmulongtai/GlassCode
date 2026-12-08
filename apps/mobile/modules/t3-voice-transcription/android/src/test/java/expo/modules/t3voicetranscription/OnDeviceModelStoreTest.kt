package expo.modules.t3voicetranscription

import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class OnDeviceModelStoreTest {
  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  private fun withTempDir(block: (File) -> Unit) {
    val dir = createTempDirectory("model-store-test-").toFile()
    try {
      block(dir)
    } finally {
      dir.deleteRecursively()
    }
  }

  @Test
  fun validatesAllowlistedHuggingFaceUrlsAndSafeFilenames() {
    assertTrue(
      OnDeviceModelStore.isAllowedModelUrl(
        "https://huggingface.co/handy-computer/cohere-transcribe-2.0-nano-gguf/resolve/main/cohere.gguf"
      )
    )
    assertFalse(OnDeviceModelStore.isAllowedModelUrl("http://huggingface.co/model.gguf"))
    assertFalse(OnDeviceModelStore.isAllowedModelUrl("https://evil.example/model.gguf"))

    withTempDir { dir ->
      val store = OnDeviceModelStore(dir, freeSpaceMarginBytes = 0L)
      val badName = LocalModelSpec(
        id = "bad",
        url = "https://huggingface.co/a/b/resolve/main/a.gguf",
        filename = "../escape.gguf",
        size = 4L,
        sha256 = "0".repeat(64)
      )
      assertTrue(runCatching { store.listModelStates(listOf(badName)) }.isFailure)
    }
  }

  @Test
  fun downloadsVerifiesResumesCancelsAndRemovesModels() = withTempDir { dir ->
    val payload = "mock-gguf-payload-for-resumable-verification-0123456789".encodeToByteArray()
    val expectedHash = sha256(payload)
    val server = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
    val executor = Executors.newCachedThreadPool()
    val running = AtomicBoolean(true)
    val sawRange = AtomicBoolean(false)

    val acceptThread = Thread {
      while (running.get()) {
        val socket = runCatching { server.accept() }.getOrNull() ?: break
        executor.execute {
          runCatching {
            socket.use { sock ->
              val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
              val requestLine = reader.readLine() ?: return@execute
              val path = requestLine.split(" ").getOrNull(1) ?: "/"
              var rangeHeader: String? = null
              while (true) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
                if (line.startsWith("Range:", ignoreCase = true)) {
                  rangeHeader = line.substringAfter(":").trim()
                }
              }
              val out = sock.getOutputStream()
              if (path == "/slow.gguf") {
                val headers =
                  "HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                out.write(headers.toByteArray())
                out.write(payload, 0, 8)
                out.flush()
                Thread.sleep(600)
              } else if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                sawRange.set(true)
                val start = rangeHeader.removePrefix("bytes=").removeSuffix("-").toInt()
                val slice = payload.copyOfRange(start, payload.size)
                val headers =
                  "HTTP/1.1 206 Partial Content\r\n" +
                    "Content-Range: bytes $start-${payload.size - 1}/${payload.size}\r\n" +
                    "Content-Length: ${slice.size}\r\n" +
                    "Connection: close\r\n\r\n"
                out.write(headers.toByteArray())
                out.write(slice)
                out.flush()
              } else {
                val headers =
                  "HTTP/1.1 200 OK\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n"
                out.write(headers.toByteArray())
                out.write(payload)
                out.flush()
              }
            }
          }
        }
      }
    }
    acceptThread.isDaemon = true
    acceptThread.start()

    try {
      val baseUrl = "http://127.0.0.1:${server.localPort}"
      val store = OnDeviceModelStore(
        modelsDir = dir,
        urlValidator = { it.startsWith(baseUrl) },
        freeSpaceMarginBytes = 0L,
        allowInsecureRedirect = true
      )
      val spec = LocalModelSpec(
        id = "nano-q4",
        url = "$baseUrl/model.gguf",
        filename = "nano-q4.gguf",
        size = payload.size.toLong(),
        sha256 = expectedHash
      )

      // Seed a partial prefix to verify HTTP Range resume behavior.
      File(dir, "${spec.filename}.part").writeBytes(payload.copyOfRange(0, 12))

      val downloadScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
      try {
        val events = mutableListOf<String>()
        runBlocking {
          val file = store.download(spec, downloadScope) { state, _, _ -> events.add(state) }
          assertTrue(sawRange.get())
          assertTrue(file.isFile)
          assertEquals(payload.toList(), file.readBytes().toList())
          assertTrue(events.contains("downloading"))
          assertTrue(events.contains("verifying"))
          assertEquals("installed", events.last())

          val listed = store.listModelStates(listOf(spec))
          assertEquals(LocalModelState.INSTALLED, listed.single().state)
          assertEquals(payload.size.toLong(), listed.single().downloaded)

          // Missing .verified marker still re-verifies SHA-256 seamlessly.
          File(dir, "${spec.filename}.verified").delete()
          val verified = store.installedVerifiedFile(spec.filename, spec.size, spec.sha256)
          assertEquals(file.absolutePath, verified.absolutePath)

          // Removing deletes model and metadata.
          store.remove(spec.id, spec.filename)
          assertFalse(file.exists())
          assertEquals(LocalModelState.DOWNLOADABLE, store.listModelStates(listOf(spec)).single().state)
        }

        // Checksum mismatch fails cleanly and deletes partial file.
        val badHashSpec = spec.copy(id = "bad-hash", sha256 = "f".repeat(64))
        runBlocking {
          val outcome = runCatching { store.download(badHashSpec, downloadScope) { _, _, _ -> } }
          val ex = outcome.exceptionOrNull() as VoiceTranscriptionException
          assertEquals("download-failed", ex.code)
          assertFalse(File(dir, "${spec.filename}.part").exists())
        }

        // Cancelling an active download cleans up the partial file.
        val slowSpec = spec.copy(id = "slow", url = "$baseUrl/slow.gguf", filename = "slow.gguf")
        runBlocking {
          val job = async(Dispatchers.IO) {
            runCatching { store.download(slowSpec, downloadScope) { _, _, _ -> } }
          }
          delay(80)
          store.cancelDownloadAndDeletePartial(slowSpec.id, slowSpec.filename)
          val outcome = job.await()
          assertTrue(outcome.exceptionOrNull() is CancellationException)
          assertFalse(File(dir, "${slowSpec.filename}.part").exists())
        }
      } finally {
        downloadScope.cancel()
      }
    } finally {
      running.set(false)
      runCatching { server.close() }
      executor.shutdownNow()
    }
  }
}
