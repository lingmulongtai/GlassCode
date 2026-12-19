package expo.modules.t3voicetranscription

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

internal data class LocalModelSpec(
  val id: String,
  val url: String,
  val filename: String,
  val size: Long,
  val sha256: String
)

internal enum class LocalModelState(val wire: String) {
  INSTALLED("installed"),
  DOWNLOADING("downloading"),
  VERIFYING("verifying"),
  DOWNLOADABLE("downloadable")
}

internal data class LocalModelStatus(
  val id: String,
  val state: LocalModelState,
  val downloaded: Long
)

private data class ActiveModelDownload(
  val totalBytes: Long,
  @Volatile var downloadedBytes: Long,
  @Volatile var verifying: Boolean,
  @Volatile var connection: HttpURLConnection?,
  val deferred: Deferred<File>
)

private val SAFE_GGUF_FILENAME = Regex("^[A-Za-z0-9][A-Za-z0-9._-]*\\.gguf$")
private val SHA256_HEX = Regex("^[0-9a-fA-F]{64}$")

internal class OnDeviceModelStore(
  private val modelsDir: File,
  private val urlValidator: (String) -> Boolean = ::isAllowedModelUrl,
  private val openConnection: (URL) -> HttpURLConnection = {
    it.openConnection() as HttpURLConnection
  },
  private val freeSpaceMarginBytes: Long = 64L * 1024L * 1024L,
  private val allowInsecureRedirect: Boolean = false,
  private val maxTransientRetries: Int = 2,
  private val retryDelayMillis: Long = 1_500L
) {
  private val downloads = ConcurrentHashMap<String, ActiveModelDownload>()

  fun modelFile(filename: String): File {
    requireValidFilename(filename)
    return File(modelsDir, filename)
  }

  private fun partFile(filename: String): File = File(modelsDir, "$filename.part")

  private fun verifiedFile(filename: String): File = File(modelsDir, "$filename.verified")

  fun listModelStates(specs: List<LocalModelSpec>): List<LocalModelStatus> = specs.map { spec ->
    validateSpec(spec)
    val active = downloads[spec.id]
    if (active != null) {
      LocalModelStatus(
        id = spec.id,
        state = if (active.verifying) LocalModelState.VERIFYING else LocalModelState.DOWNLOADING,
        downloaded = if (active.verifying) spec.size else active.downloadedBytes
      )
    } else if (isInstalledFast(spec)) {
      LocalModelStatus(id = spec.id, state = LocalModelState.INSTALLED, downloaded = spec.size)
    } else {
      LocalModelStatus(id = spec.id, state = LocalModelState.DOWNLOADABLE, downloaded = 0L)
    }
  }

  suspend fun installedVerifiedFile(filename: String, expectedSize: Long, expectedSha256: String): File {
    requireValidFilename(filename)
    require(expectedSize > 0L) { "Model size must be positive." }
    require(SHA256_HEX.matches(expectedSha256)) { "Invalid model checksum." }
    val target = modelFile(filename)
    if (!target.isFile || target.length() != expectedSize) {
      throw VoiceTranscriptionException("unavailable", "The selected on-device model is not installed.")
    }
    val expectedHash = expectedSha256.lowercase()
    val marker = verifiedFile(filename)
    val expectedMarker = verificationMarker(expectedSize, expectedHash, target.lastModified())
    val recorded = runCatching { if (marker.isFile) marker.readText().trim() else null }.getOrNull()
    if (recorded == expectedMarker) {
      return target
    }
    val actualHash = withContext(Dispatchers.IO) { computeSha256(target) }
    if (actualHash != expectedHash || target.length() != expectedSize) {
      target.delete()
      marker.delete()
      throw VoiceTranscriptionException(
        "unavailable",
        "The installed speech model failed verification and was removed."
      )
    }
    writeVerifiedMarker(marker, target, expectedSize, expectedHash)
    return target
  }

  suspend fun download(
    spec: LocalModelSpec,
    scope: CoroutineScope,
    onProgress: (state: String, downloaded: Long, total: Long) -> Unit
  ): File {
    validateSpec(spec)
    val expectedHash = spec.sha256.lowercase()
    val target = modelFile(spec.filename)

    if (isInstalledFast(spec)) {
      onProgress(LocalModelState.INSTALLED.wire, spec.size, spec.size)
      return target
    }

    modelsDir.mkdirs()

    var activeTracking: ActiveModelDownload? = null
    val deferred = scope.async(Dispatchers.IO, start = CoroutineStart.LAZY) {
      val part = partFile(spec.filename)
      var existing = if (part.isFile) part.length() else 0L
      if (existing > spec.size) {
        part.delete()
        existing = 0L
      }
      val remaining = spec.size - existing
      if (modelsDir.usableSpace < remaining + freeSpaceMarginBytes) {
        throw VoiceTranscriptionException(
          "storage",
          "Not enough storage to download this speech model."
        )
      }

      if (existing < spec.size) {
        existing = streamWithTransientRetries(spec, part, existing, activeTracking, onProgress)
      }
      currentCoroutineContext().ensureActive()
      if (existing != spec.size) {
        part.delete()
        throw VoiceTranscriptionException(
          "download-failed",
          "Speech model download finished with unexpected size."
        )
      }

      activeTracking?.verifying = true
      onProgress(LocalModelState.VERIFYING.wire, spec.size, spec.size)

      val digest = computeSha256(part)
      if (digest != expectedHash) {
        part.delete()
        throw VoiceTranscriptionException(
          "download-failed",
          "Downloaded speech model failed checksum verification."
        )
      }

      if (target.exists() && !target.delete()) {
        part.delete()
        throw VoiceTranscriptionException("download-failed", "Could not replace existing speech model.")
      }
      if (!part.renameTo(target)) {
        part.delete()
        throw VoiceTranscriptionException("download-failed", "Could not finalize downloaded speech model.")
      }
      writeVerifiedMarker(verifiedFile(spec.filename), target, spec.size, expectedHash)
      onProgress(LocalModelState.INSTALLED.wire, spec.size, spec.size)
      target
    }

    val tracking = ActiveModelDownload(
      totalBytes = spec.size,
      downloadedBytes = 0L,
      verifying = false,
      connection = null,
      deferred = deferred
    )
    activeTracking = tracking
    if (downloads.putIfAbsent(spec.id, tracking) != null) {
      deferred.cancel()
      throw VoiceTranscriptionException("busy", "This model is already downloading.")
    }

    return try {
      deferred.await()
    } finally {
      downloads.remove(spec.id, tracking)
    }
  }

  suspend fun cancelDownload(modelId: String) {
    val active = downloads.remove(modelId) ?: return
    active.deferred.cancel()
    runCatching { active.connection?.disconnect() }
    active.deferred.cancelAndJoin()
  }

  suspend fun cancelDownloadAndDeletePartial(modelId: String, filename: String? = null) {
    cancelDownload(modelId)
    if (filename != null && SAFE_GGUF_FILENAME.matches(filename)) {
      partFile(filename).delete()
    }
  }

  suspend fun remove(modelId: String, filename: String) {
    requireValidFilename(filename)
    cancelDownload(modelId)
    modelFile(filename).delete()
    verifiedFile(filename).delete()
    partFile(filename).delete()
  }

  fun cancelAll() {
    val entries = downloads.entries.toList()
    downloads.clear()
    for ((_, active) in entries) {
      active.deferred.cancel()
      runCatching { active.connection?.disconnect() }
    }
  }

  private fun isInstalledFast(spec: LocalModelSpec): Boolean {
    val target = File(modelsDir, spec.filename)
    if (!target.isFile || target.length() != spec.size) return false
    val marker = verifiedFile(spec.filename)
    val expected = verificationMarker(spec.size, spec.sha256.lowercase(), target.lastModified())
    return runCatching { marker.isFile && marker.readText().trim() == expected }.getOrDefault(false)
  }

  private suspend fun streamWithTransientRetries(
    spec: LocalModelSpec,
    part: File,
    initialOffset: Long,
    tracking: ActiveModelDownload?,
    onProgress: (state: String, downloaded: Long, total: Long) -> Unit
  ): Long {
    var existing = initialOffset
    var attempt = 0
    while (existing < spec.size) {
      currentCoroutineContext().ensureActive()
      try {
        existing = streamIntoPartFile(spec, part, existing, tracking, onProgress)
        if (existing >= spec.size) return existing
        if (attempt >= maxTransientRetries) return existing
      } catch (error: IOException) {
        currentCoroutineContext().ensureActive()
        existing = if (part.isFile) {
          val length = part.length()
          if (length > spec.size) {
            part.delete()
            0L
          } else {
            length
          }
        } else {
          0L
        }
        if (attempt >= maxTransientRetries) throw error
      }
      attempt += 1
      if (retryDelayMillis > 0L) {
        delay(retryDelayMillis * attempt)
      }
    }
    return existing
  }

  private suspend fun streamIntoPartFile(
    spec: LocalModelSpec,
    part: File,
    initialOffset: Long,
    tracking: ActiveModelDownload?,
    onProgress: (state: String, downloaded: Long, total: Long) -> Unit
  ): Long {
    val conn = openWithRedirects(spec.url, initialOffset)
    tracking?.connection = conn
    try {
      currentCoroutineContext().ensureActive()
      val code = conn.responseCode
      val resumed = initialOffset > 0L && code == HttpURLConnection.HTTP_PARTIAL
      if (!resumed && code != HttpURLConnection.HTTP_OK) {
        throw VoiceTranscriptionException(
          "download-failed",
          "Model download failed with HTTP $code."
        )
      }
      var downloaded = if (resumed) initialOffset else 0L
      if (resumed) {
        val contentRange = conn.getHeaderField("Content-Range").orEmpty()
        if (!contentRange.startsWith("bytes $initialOffset-")) {
          downloaded = 0L
        }
      }
      val appendMode = resumed && downloaded > 0L
      tracking?.downloadedBytes = downloaded
      onProgress(LocalModelState.DOWNLOADING.wire, downloaded, spec.size)

      var lastEmittedBytes = downloaded
      var lastEmittedMs = System.currentTimeMillis()
      val buffer = ByteArray(65536)

      try {
        conn.inputStream.use { input ->
          FileOutputStream(part, appendMode).use { output ->
            while (true) {
              currentCoroutineContext().ensureActive()
              val read = input.read(buffer)
              if (read == -1) break
              downloaded += read
              if (downloaded > spec.size) {
                throw VoiceTranscriptionException(
                  "download-failed",
                  "Downloaded speech model exceeded expected size."
                )
              }
              output.write(buffer, 0, read)
              tracking?.downloadedBytes = downloaded

              val now = System.currentTimeMillis()
              if (downloaded == spec.size ||
                downloaded - lastEmittedBytes >= 524_288L ||
                now - lastEmittedMs >= 250L
              ) {
                lastEmittedBytes = downloaded
                lastEmittedMs = now
                onProgress(LocalModelState.DOWNLOADING.wire, downloaded, spec.size)
              }
            }
            output.fd.sync()
          }
        }
      } catch (error: IOException) {
        currentCoroutineContext().ensureActive()
        throw error
      }
      return downloaded
    } finally {
      tracking?.connection = null
      conn.disconnect()
    }
  }

  private fun openWithRedirects(initialUrl: String, rangeOffset: Long): HttpURLConnection {
    var currentUrl = initialUrl
    for (hop in 0 until 8) {
      val url = URL(currentUrl)
      val conn = openConnection(url)
      conn.instanceFollowRedirects = false
      conn.connectTimeout = 15_000
      conn.readTimeout = 30_000
      conn.setRequestProperty("User-Agent", "GlassCode-Android")
      if (rangeOffset > 0L) {
        conn.setRequestProperty("Range", "bytes=$rangeOffset-")
      }
      val code = conn.responseCode
      if (code == HttpURLConnection.HTTP_MOVED_PERM ||
        code == HttpURLConnection.HTTP_MOVED_TEMP ||
        code == HttpURLConnection.HTTP_SEE_OTHER ||
        code == 307 ||
        code == 308
      ) {
        val location = conn.getHeaderField("Location")
        conn.disconnect()
        if (location.isNullOrBlank()) {
          throw VoiceTranscriptionException("download-failed", "Redirect missing Location header.")
        }
        val nextUrl = URI(currentUrl).resolve(location).toString()
        if (!allowInsecureRedirect && !nextUrl.startsWith("https://", ignoreCase = true)) {
          throw VoiceTranscriptionException("download-failed", "Refused non-HTTPS model redirect.")
        }
        currentUrl = nextUrl
        continue
      }
      return conn
    }
    throw VoiceTranscriptionException("download-failed", "Too many redirects while downloading model.")
  }

  private suspend fun computeSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(65536)
    file.inputStream().use { input ->
      while (true) {
        currentCoroutineContext().ensureActive()
        val read = input.read(buffer)
        if (read == -1) break
        digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  private fun verificationMarker(size: Long, sha256Lower: String, mtime: Long): String =
    "$size:$sha256Lower:$mtime"

  private fun writeVerifiedMarker(marker: File, target: File, size: Long, sha256Lower: String) {
    marker.writeText(verificationMarker(size, sha256Lower, target.lastModified()))
  }

  private fun validateSpec(spec: LocalModelSpec) {
    require(spec.id.isNotBlank()) { "Model id must not be blank." }
    requireValidFilename(spec.filename)
    require(spec.size > 0L) { "Model size must be positive." }
    require(SHA256_HEX.matches(spec.sha256)) { "Invalid model SHA-256." }
    if (!urlValidator(spec.url)) {
      throw VoiceTranscriptionException("download-failed", "Disallowed speech model download URL.")
    }
  }

  private fun requireValidFilename(filename: String) {
    if (!SAFE_GGUF_FILENAME.matches(filename)) {
      throw IllegalArgumentException("Invalid speech model filename: $filename")
    }
  }

  companion object {
    fun isAllowedModelUrl(url: String): Boolean {
      val parsed = runCatching { URI(url) }.getOrNull() ?: return false
      return parsed.scheme.equals("https", ignoreCase = true) &&
        parsed.host.equals("huggingface.co", ignoreCase = true) &&
        !parsed.path.isNullOrBlank()
    }
  }
}
