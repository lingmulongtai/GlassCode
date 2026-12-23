package expo.modules.t3nativecontrols

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipEntry
import java.util.zip.ZipException
import java.util.zip.ZipFile

internal class DownloadCancelledException : IOException("Download cancelled.")

internal class NonRetryableDownloadException(message: String) : IOException(message)

internal data class ParsedContentRange(
  val start: Long,
  val end: Long,
  val total: Long?,
)

private val CONTENT_RANGE_REGEX = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+|\\*)$", RegexOption.IGNORE_CASE)

internal fun parseContentRange(header: String?): ParsedContentRange? {
  if (header.isNullOrBlank()) return null
  val match = CONTENT_RANGE_REGEX.matchEntire(header.trim()) ?: return null
  val start = match.groupValues[1].toLongOrNull() ?: return null
  val end = match.groupValues[2].toLongOrNull() ?: return null
  val totalRaw = match.groupValues[3]
  val total = if (totalRaw == "*") null else totalRaw.toLongOrNull() ?: return null
  if (start < 0L || end < start) return null
  if (total != null && end >= total) return null
  return ParsedContentRange(start = start, end = end, total = total)
}

internal class DownloadCancellation {
  val cancelled = AtomicBoolean(false)

  @Volatile
  var connection: HttpURLConnection? = null
}

/**
 * Streams HTTP/HTTPS file downloads straight to disk via a `.part` file with throttled progress
 * callbacks, HTTP Range resume across transient IO retries, and prompt socket-level cancellation.
 */
internal class T3FileDownloadManager(
  private val maxTransientRetries: Int = DEFAULT_MAX_TRANSIENT_RETRIES,
  private val retryBackoffMs: Long = DEFAULT_RETRY_BACKOFF_MS,
) {
  private val activeDownloads = ConcurrentHashMap<String, DownloadCancellation>()

  fun downloadFile(
    url: String,
    destinationUri: String,
    downloadId: String,
    onProgress: (bytesWritten: Long, totalBytes: Long, done: Boolean) -> Unit,
  ) {
    require(downloadId.isNotBlank()) { "Download ID is required." }
    val destinationFile = resolveLocalFile(destinationUri)
    destinationFile.parentFile?.mkdirs()
    val partFile = File(destinationFile.parentFile, "${destinationFile.name}.part")
    if (partFile.exists()) {
      partFile.delete()
    }

    val cancellation = DownloadCancellation()
    activeDownloads[downloadId]?.let { previous ->
      previous.cancelled.set(true)
      previous.connection?.let(::disconnectAsync)
    }
    activeDownloads[downloadId] = cancellation

    var connection: HttpURLConnection? = null
    try {
      var knownTotalBytes = -1L
      var totalWritten = 0L
      var bytesSinceLastEmit = 0L
      var lastEmitNs = System.nanoTime()
      var emittedInitialProgress = false

      for (attempt in 0..maxTransientRetries) {
        checkNotCancelled(cancellation)
        val existingBytes = if (attempt > 0 && partFile.isFile) partFile.length() else 0L

        try {
          var opened = openFollowingRedirects(url, cancellation, rangeStart = existingBytes)
          if (existingBytes > 0L && opened.status == HTTP_RANGE_NOT_SATISFIABLE) {
            runCatching { opened.connection.disconnect() }
            cancellation.connection = null
            runCatching { partFile.delete() }
            opened = openFollowingRedirects(url, cancellation, rangeStart = 0L)
          }

          connection = opened.connection
          checkNotCancelled(cancellation)

          val status = opened.status
          val responseLength = connection.contentLengthLong.takeIf { it > 0L } ?: -1L
          val appendToPart: Boolean

          if (existingBytes > 0L && status == HttpURLConnection.HTTP_PARTIAL) {
            val parsedRange = parseContentRange(connection.getHeaderField("Content-Range"))
            when {
              parsedRange != null && parsedRange.start == existingBytes -> {
                appendToPart = true
                totalWritten = existingBytes
                knownTotalBytes = parsedRange.total
                  ?: if (responseLength > 0L) existingBytes + responseLength else knownTotalBytes
              }
              parsedRange == null -> {
                appendToPart = true
                totalWritten = existingBytes
                if (responseLength > 0L) {
                  knownTotalBytes = existingBytes + responseLength
                }
              }
              parsedRange.start == 0L -> {
                appendToPart = false
                totalWritten = 0L
                knownTotalBytes = parsedRange.total ?: responseLength
              }
              else -> {
                throw IOException(
                  "Unexpected Content-Range start ${parsedRange.start} (expected $existingBytes).",
                )
              }
            }
          } else {
            // Fresh download or server ignored Range and returned HTTP 200.
            appendToPart = false
            totalWritten = 0L
            knownTotalBytes = responseLength
          }

          if (!emittedInitialProgress) {
            emittedInitialProgress = true
            onProgress(totalWritten, knownTotalBytes, false)
          }

          var bytesThisAttempt = 0L
          BufferedInputStream(connection.inputStream).use { input ->
            FileOutputStream(partFile, appendToPart).use { output ->
              val buffer = ByteArray(TRANSFER_BUFFER_BYTES)
              while (true) {
                checkNotCancelled(cancellation)
                val read = try {
                  input.read(buffer)
                } catch (error: IOException) {
                  if (cancellation.cancelled.get()) {
                    throw DownloadCancelledException()
                  }
                  throw error
                }
                if (read < 0) break
                if (read == 0) continue
                checkNotCancelled(cancellation)

                output.write(buffer, 0, read)
                totalWritten += read
                bytesThisAttempt += read
                bytesSinceLastEmit += read

                val nowNs = System.nanoTime()
                if (
                  nowNs - lastEmitNs >= PROGRESS_EMIT_INTERVAL_NS ||
                  bytesSinceLastEmit >= PROGRESS_EMIT_BYTE_STEP
                ) {
                  lastEmitNs = nowNs
                  bytesSinceLastEmit = 0L
                  onProgress(totalWritten, knownTotalBytes, false)
                }
              }
              output.flush()
              runCatching { output.fd.sync() }
            }
          }

          checkNotCancelled(cancellation)

          if (responseLength > 0L && bytesThisAttempt < responseLength) {
            throw IOException(
              "Download stream ended prematurely ($bytesThisAttempt of $responseLength bytes).",
            )
          }
          if (knownTotalBytes > 0L && totalWritten < knownTotalBytes) {
            throw IOException(
              "Download ended prematurely ($totalWritten of $knownTotalBytes bytes).",
            )
          }

          runCatching { connection.disconnect() }
          connection = null
          cancellation.connection = null
          break
        } catch (error: IOException) {
          runCatching { connection?.disconnect() }
          connection = null
          cancellation.connection = null

          if (cancellation.cancelled.get() || error is DownloadCancelledException) {
            throw DownloadCancelledException()
          }
          if (error is NonRetryableDownloadException || attempt >= maxTransientRetries) {
            throw error
          }
          sleepCancelable(cancellation, retryBackoffMs * (attempt + 1))
        }
      }

      checkNotCancelled(cancellation)

      if (destinationFile.exists()) {
        destinationFile.delete()
      }
      if (!partFile.renameTo(destinationFile)) {
        partFile.copyTo(destinationFile, overwrite = true)
        partFile.delete()
      }

      val finalTotal = if (knownTotalBytes > 0L) knownTotalBytes else totalWritten
      onProgress(totalWritten, finalTotal, true)
    } catch (error: Throwable) {
      runCatching { partFile.delete() }
      if (cancellation.cancelled.get() && error !is DownloadCancelledException) {
        throw DownloadCancelledException()
      }
      throw error
    } finally {
      activeDownloads.remove(downloadId, cancellation)
      runCatching { connection?.disconnect() }
      cancellation.connection = null
    }
  }

  fun cancel(downloadId: String) {
    val entry = activeDownloads[downloadId] ?: return
    entry.cancelled.set(true)
    entry.connection?.let(::disconnectAsync)
  }

  fun cancelAll() {
    val entries = activeDownloads.values.toList()
    activeDownloads.clear()
    for (entry in entries) {
      entry.cancelled.set(true)
      entry.connection?.let(::disconnectAsync)
    }
  }

  private data class OpenedDownloadConnection(
    val connection: HttpURLConnection,
    val status: Int,
  )

  private fun openFollowingRedirects(
    initialUrl: String,
    cancellation: DownloadCancellation,
    rangeStart: Long = 0L,
  ): OpenedDownloadConnection {
    var currentUrl = initialUrl.trim()
    require(isHttpOrHttpsUrl(currentUrl)) { "Unsupported download URL scheme." }

    for (hop in 0..MAX_REDIRECTS) {
      checkNotCancelled(cancellation)
      val connection = (parseUrl(currentUrl).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = CONNECT_TIMEOUT_MS
        readTimeout = READ_TIMEOUT_MS
        requestMethod = "GET"
        if (rangeStart > 0L) {
          setRequestProperty("Range", "bytes=$rangeStart-")
        }
      }
      cancellation.connection = connection
      if (cancellation.cancelled.get()) {
        runCatching { connection.disconnect() }
        throw DownloadCancelledException()
      }

      val status = try {
        connection.responseCode
      } catch (error: IOException) {
        runCatching { connection.disconnect() }
        if (cancellation.cancelled.get()) {
          throw DownloadCancelledException()
        }
        throw error
      }

      if (status in REDIRECT_STATUS_CODES) {
        val location = connection.getHeaderField("Location")
        runCatching { connection.disconnect() }
        cancellation.connection = null
        if (hop == MAX_REDIRECTS) {
          throw NonRetryableDownloadException("Too many redirects while downloading file.")
        }
        require(!location.isNullOrBlank()) { "Redirect response missing Location header." }
        val resolved = resolveRedirectUrl(currentUrl, location.trim())
        require(isHttpOrHttpsUrl(resolved)) { "Refused unsupported redirect URL scheme." }
        currentUrl = resolved
        continue
      }

      if (status == HTTP_RANGE_NOT_SATISFIABLE && rangeStart > 0L) {
        return OpenedDownloadConnection(connection, status)
      }

      if (status !in 200..299) {
        runCatching { connection.disconnect() }
        cancellation.connection = null
        throw NonRetryableDownloadException("Download failed (HTTP $status).")
      }

      return OpenedDownloadConnection(connection, status)
    }

    throw NonRetryableDownloadException("Too many redirects while downloading file.")
  }

  private fun sleepCancelable(cancellation: DownloadCancellation, durationMs: Long) {
    if (durationMs <= 0L) return
    val deadline = System.nanoTime() + durationMs * 1_000_000L
    while (System.nanoTime() < deadline) {
      checkNotCancelled(cancellation)
      val remainingMs = ((deadline - System.nanoTime()) / 1_000_000L).coerceIn(1L, 25L)
      try {
        Thread.sleep(remainingMs)
      } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
        checkNotCancelled(cancellation)
        return
      }
    }
  }

  private fun checkNotCancelled(cancellation: DownloadCancellation) {
    if (cancellation.cancelled.get()) {
      throw DownloadCancelledException()
    }
  }

  private fun disconnectAsync(connection: HttpURLConnection) {
    Thread(
      { runCatching { connection.disconnect() } },
      "t3-download-cancel",
    ).apply {
      isDaemon = true
      start()
    }
  }

  companion object {
    private const val MAX_REDIRECTS = 5
    private const val DEFAULT_MAX_TRANSIENT_RETRIES = 2
    private const val DEFAULT_RETRY_BACKOFF_MS = 250L
    private const val HTTP_RANGE_NOT_SATISFIABLE = 416
    private const val CONNECT_TIMEOUT_MS = 30_000
    private const val READ_TIMEOUT_MS = 60_000
    private const val TRANSFER_BUFFER_BYTES = 64 * 1024
    private const val PROGRESS_EMIT_INTERVAL_NS = 80_000_000L
    private const val PROGRESS_EMIT_BYTE_STEP = 256L * 1024L
    private val REDIRECT_STATUS_CODES = setOf(301, 302, 303, 307, 308)

    @Suppress("DEPRECATION")
    private fun parseUrl(rawUrl: String): URL = URL(rawUrl)

    @Suppress("DEPRECATION")
    private fun resolveRedirectUrl(baseUrl: String, location: String): String =
      URL(URL(baseUrl), location).toString()

    internal fun isHttpOrHttpsUrl(rawUrl: String): Boolean = runCatching {
      val parsed = parseUrl(rawUrl.trim())
      val protocol = parsed.protocol.lowercase(Locale.ROOT)
      (protocol == "http" || protocol == "https") && !parsed.host.isNullOrBlank()
    }.getOrDefault(false)
  }
}

internal object T3AndroidDownloads {
  private const val TRANSFER_BUFFER_BYTES = 64 * 1024
  private const val MAX_FILENAME_UTF8_BYTES = 255
  private val EXTENSION_REGEX = Regex("\\.[A-Za-z0-9]{1,16}$")

  internal fun sanitizeDownloadFileName(rawName: String): String {
    val basename = rawName.split('/', '\\').lastOrNull().orEmpty()
    val filtered = StringBuilder(basename.length)
    var index = 0
    while (index < basename.length) {
      val cp = Character.codePointAt(basename, index)
      val charCount = Character.charCount(cp)
      val isControl = cp < 0x20 || cp in 0x7F..0x9F
      val isLoneSurrogate = cp in 0xD800..0xDFFF
      val isSeparator = cp == '/'.code || cp == '\\'.code
      if (!isControl && !isLoneSurrogate && !isSeparator) {
        filtered.append(basename, index, index + charCount)
      }
      index += charCount
    }

    val cleaned = filtered.toString().trim()
    if (cleaned.isEmpty() || cleaned.all { it == '.' }) {
      return "download"
    }

    if (cleaned.toByteArray(StandardCharsets.UTF_8).size <= MAX_FILENAME_UTF8_BYTES) {
      return cleaned
    }

    val extMatch = EXTENSION_REGEX.find(cleaned)
    val extension = if (extMatch != null && extMatch.range.first > 0) extMatch.value else ""
    val stem = if (extension.isNotEmpty()) cleaned.dropLast(extension.length) else cleaned
    var remaining = MAX_FILENAME_UTF8_BYTES - extension.toByteArray(StandardCharsets.UTF_8).size
    val shortStem = StringBuilder()
    var stemIndex = 0
    while (stemIndex < stem.length) {
      val cp = Character.codePointAt(stem, stemIndex)
      val charCount = Character.charCount(cp)
      val chunk = stem.substring(stemIndex, stemIndex + charCount)
      val chunkBytes = chunk.toByteArray(StandardCharsets.UTF_8).size
      if (chunkBytes > remaining) break
      shortStem.append(chunk)
      remaining -= chunkBytes
      stemIndex += charCount
    }
    val boundedStem = shortStem.toString().trim()
    val candidate = "${boundedStem.ifEmpty { "download" }}$extension"
    return if (candidate.all { it == '.' }) "download" else candidate
  }

  internal fun normalizeMimeType(mimeType: String): String {
    val base = mimeType.substringBefore(';').trim()
    return if (base.contains('/') && base.length >= 3) base else "application/octet-stream"
  }

  @RequiresApi(Build.VERSION_CODES.Q)
  fun saveFileToDownloads(
    context: Context,
    uri: String,
    mimeType: String,
    name: String,
  ): String {
    val safeName = sanitizeDownloadFileName(name)
    val cleanMime = normalizeMimeType(mimeType)
    val resolver = context.contentResolver

    val values = ContentValues().apply {
      put(MediaStore.Downloads.DISPLAY_NAME, safeName)
      put(MediaStore.Downloads.MIME_TYPE, cleanMime)
      put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
      put(MediaStore.Downloads.IS_PENDING, 1)
    }

    val target = resolver.insert(
      MediaStore.Downloads.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
      values,
    ) ?: error("Could not create the file in Downloads.")

    runCatching {
      val input = openSourceInputStream(context, uri)
      input.use { from ->
        val output = resolver.openOutputStream(target) ?: error("Could not write to Downloads.")
        output.use { to ->
          val buffer = ByteArray(TRANSFER_BUFFER_BYTES)
          while (true) {
            val read = from.read(buffer)
            if (read < 0) break
            if (read > 0) to.write(buffer, 0, read)
          }
          to.flush()
        }
      }

      resolver.update(
        target,
        ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) },
        null,
        null,
      )
    }.onFailure {
      runCatching { resolver.delete(target, null, null) }
    }.getOrThrow()

    val savedDisplayName = runCatching {
      resolver.query(
        target,
        arrayOf(MediaStore.Downloads.DISPLAY_NAME),
        null,
        null,
        null,
      )?.use { cursor ->
        if (cursor.moveToFirst()) {
          val columnIndex = cursor.getColumnIndex(MediaStore.Downloads.DISPLAY_NAME)
          if (columnIndex >= 0) {
            cursor.getString(columnIndex)?.takeIf { it.isNotBlank() }
          } else {
            null
          }
        } else {
          null
        }
      }
    }.getOrNull()

    return savedDisplayName ?: safeName
  }

  private fun openSourceInputStream(context: Context, uri: String): InputStream {
    val trimmed = uri.trim()
    return when {
      trimmed.startsWith("file:", ignoreCase = true) -> File(URI(trimmed)).inputStream()
      trimmed.startsWith("content:", ignoreCase = true) ->
        context.contentResolver.openInputStream(Uri.parse(trimmed))
          ?: error("The file is no longer available.")
      else -> File(trimmed).inputStream()
    }
  }
}

internal data class ExtractedPptxMediaInfo(
  val uri: String,
  val mimeType: String,
  val width: Int?,
  val height: Int?,
)

internal data class ExtractedPptxEmbeddedMediaInfo(
  val entryPath: String,
  val mimeType: String,
  val sizeBytes: Long,
)

internal data class ExtractedPptxPackageResult(
  val encrypted: Boolean,
  val xmlEntries: Map<String, String>,
  val mediaEntries: Map<String, ExtractedPptxMediaInfo>,
  val embeddedMedia: Map<String, ExtractedPptxEmbeddedMediaInfo> = emptyMap(),
) {
  fun toBridgeMap(): Map<String, Any> = mapOf(
    "encrypted" to encrypted,
    "xmlEntries" to xmlEntries,
    "mediaEntries" to mediaEntries.mapValues { (_, info) ->
      mapOf(
        "uri" to info.uri,
        "mimeType" to info.mimeType,
        "width" to info.width,
        "height" to info.height,
      )
    },
    "embeddedMedia" to embeddedMedia.mapValues { (_, info) ->
      mapOf(
        "entryPath" to info.entryPath,
        "mimeType" to info.mimeType,
        "sizeBytes" to info.sizeBytes.toDouble(),
      )
    },
  )
}

internal fun interface PptxImageWriter {
  fun writeImage(
    inputStream: InputStream,
    outputDir: File,
    index: Int,
    extension: String,
    mimeType: String,
    maxImageDim: Int,
    maxEntryBytes: Long,
  ): ExtractedPptxMediaInfo?
}

/**
 * Extracts only the XML parts and referenced slide images from a `.pptx` archive on disk using
 * `java.util.zip.ZipFile`, keeping heap usage small even for 100–500 MB presentations.
 */
internal object T3PptxExtractor {
  private const val MAX_SINGLE_XML_BYTES = 2 * 1024 * 1024
  private const val MAX_TOTAL_XML_BYTES = 32 * 1024 * 1024
  private const val MAX_SINGLE_MEDIA_BYTES = 64L * 1024L * 1024L
  private const val MAX_SINGLE_EMBEDDED_MEDIA_BYTES = 512L * 1024L * 1024L
  private const val REENCODE_IMAGE_BYTES = 3L * 1024L * 1024L
  private const val FALLBACK_UNDECODED_IMAGE_MAX_BYTES = 8L * 1024L * 1024L
  private const val MAX_TOTAL_IMAGES = 512
  private const val MAX_IMAGES_PER_SLIDE = 32
  private const val TRANSFER_BUFFER_BYTES = 64 * 1024
  private const val XML_READ_BUFFER_BYTES = 16 * 1024

  private val OLE2_MAGIC = byteArrayOf(
    0xD0.toByte(),
    0xCF.toByte(),
    0x11,
    0xE0.toByte(),
    0xA1.toByte(),
    0xB1.toByte(),
    0x1A,
    0xE1.toByte(),
  )

  private val IMAGE_MIME_BY_EXTENSION = mapOf(
    ".png" to "image/png",
    ".jpg" to "image/jpeg",
    ".jpeg" to "image/jpeg",
    ".gif" to "image/gif",
    ".webp" to "image/webp",
    ".bmp" to "image/bmp",
    ".svg" to "image/svg+xml",
  )

  private val EMBEDDED_MEDIA_MIME_BY_EXTENSION = mapOf(
    ".mp4" to "video/mp4",
    ".m4v" to "video/x-m4v",
    ".mov" to "video/quicktime",
    ".webm" to "video/webm",
    ".mkv" to "video/x-matroska",
    ".3gp" to "video/3gpp",
    ".mp3" to "audio/mpeg",
    ".m4a" to "audio/mp4",
    ".wav" to "audio/wav",
    ".aac" to "audio/aac",
    ".ogg" to "audio/ogg",
  )

  private val XML_COMMENT_REGEX = Regex("<!--.*?-->", setOf(RegexOption.DOT_MATCHES_ALL))
  private val RELATIONSHIP_TAG_REGEX =
    Regex("<(?:[A-Za-z_][\\w.-]*:)?Relationship\\b([^>]*)/?>")
  private val SLIDE_ID_TAG_REGEX =
    Regex("<(?:[A-Za-z_][\\w.-]*:)?sldId\\b([^>]*)/?>")
  private val BLIP_TAG_REGEX =
    Regex("<(?:[A-Za-z_][\\w.-]*:)?(?:blip|svgBlip)\\b([^>]*)/?>")
  private val XML_ATTR_REGEX =
    Regex("([A-Za-z_][\\w:.-]*)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')")
  private val XML_ENTITY_REGEX =
    Regex("&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);")
  private val SCHEME_PREFIX_REGEX = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:")
  private val LEADING_DOT_SLASH_REGEX = Regex("^\\./+")
  private val SLIDE_FALLBACK_REGEX = Regex("^ppt/slides/slide(\\d+)\\.xml$")
  private val NOTES_TARGET_REGEX =
    Regex("notesslides/notesslide\\d+\\.xml$", RegexOption.IGNORE_CASE)
  private val SLIDE_LAYOUT_TARGET_REGEX =
    Regex("slidelayouts/slidelayout\\d+\\.xml$", RegexOption.IGNORE_CASE)
  private val SLIDE_MASTER_TARGET_REGEX =
    Regex("slidemasters/slidemaster\\d+\\.xml$", RegexOption.IGNORE_CASE)
  private val THEME_TARGET_REGEX =
    Regex("theme/theme(?:override)?\\d*\\.xml$", RegexOption.IGNORE_CASE)

  private data class OoxmlRel(
    val id: String,
    val type: String,
    val target: String,
    val external: Boolean,
  )

  val plainStreamImageWriter = PptxImageWriter {
      inputStream,
      outputDir,
      index,
      extension,
      mimeType,
      _,
      maxEntryBytes,
    ->
    val outFile = File(outputDir, "img_$index$extension")
    val written = copyBoundedToFile(inputStream, outFile, maxEntryBytes)
    if (written <= 0L) {
      null
    } else {
      ExtractedPptxMediaInfo(
        uri = outFile.toURI().toString(),
        mimeType = mimeType,
        width = null,
        height = null,
      )
    }
  }

  val androidBitmapImageWriter = PptxImageWriter {
      inputStream,
      outputDir,
      index,
      extension,
      mimeType,
      maxImageDim,
      maxEntryBytes,
    ->
    val rawFile = File(outputDir, "img_$index$extension")
    val rawBytes = copyBoundedToFile(inputStream, rawFile, maxEntryBytes)
    if (rawBytes <= 0L) {
      return@PptxImageWriter null
    }

    if (mimeType == "image/svg+xml") {
      return@PptxImageWriter ExtractedPptxMediaInfo(
        uri = rawFile.toURI().toString(),
        mimeType = mimeType,
        width = null,
        height = null,
      )
    }

    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(rawFile.absolutePath, bounds)
    val origWidth = bounds.outWidth.takeIf { it > 0 }
    val origHeight = bounds.outHeight.takeIf { it > 0 }

    val safeMaxDim = maxImageDim.coerceIn(256, 4096)
    val isGif = mimeType == "image/gif"
    val exceedsDim =
      (origWidth != null && origWidth > safeMaxDim) ||
        (origHeight != null && origHeight > safeMaxDim)
    val exceedsSize = rawBytes > REENCODE_IMAGE_BYTES

    if ((!exceedsDim && !exceedsSize) || (isGif && !exceedsSize)) {
      return@PptxImageWriter ExtractedPptxMediaInfo(
        uri = rawFile.toURI().toString(),
        mimeType = mimeType,
        width = origWidth,
        height = origHeight,
      )
    }

    val sampleSize = computeInSampleSize(origWidth, origHeight, safeMaxDim)
    val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
    val bitmap = try {
      BitmapFactory.decodeFile(rawFile.absolutePath, decodeOpts)
    } catch (_: OutOfMemoryError) {
      runCatching { rawFile.delete() }
      return@PptxImageWriter null
    }

    if (bitmap == null) {
      if (rawBytes <= FALLBACK_UNDECODED_IMAGE_MAX_BYTES) {
        return@PptxImageWriter ExtractedPptxMediaInfo(
          uri = rawFile.toURI().toString(),
          mimeType = mimeType,
          width = origWidth,
          height = origHeight,
        )
      }
      runCatching { rawFile.delete() }
      return@PptxImageWriter null
    }

    try {
      val keepPng = (mimeType == "image/png" || mimeType == "image/webp") && bitmap.hasAlpha()
      val outExt = if (keepPng) ".png" else ".jpg"
      val outMime = if (keepPng) "image/png" else "image/jpeg"
      val format = if (keepPng) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG
      val scaledFile = File(outputDir, "img_${index}_scaled$outExt")
      val ok = FileOutputStream(scaledFile).use { out ->
        bitmap.compress(format, 85, out)
      }
      if (!ok) {
        runCatching { scaledFile.delete() }
        runCatching { rawFile.delete() }
        return@PptxImageWriter null
      }
      val finalWidth = bitmap.width.takeIf { it > 0 }
      val finalHeight = bitmap.height.takeIf { it > 0 }
      runCatching { rawFile.delete() }
      ExtractedPptxMediaInfo(
        uri = scaledFile.toURI().toString(),
        mimeType = outMime,
        width = finalWidth,
        height = finalHeight,
      )
    } finally {
      bitmap.recycle()
    }
  }

  fun extractPptxPackageAndroid(
    context: Context,
    localUri: String,
    outputDirUri: String,
    maxSlides: Int,
    maxImageDim: Int,
  ): Map<String, Any> {
    val outputDir = resolveLocalFile(outputDirUri)
    outputDir.mkdirs()

    val trimmed = localUri.trim()
    if (trimmed.startsWith("content:", ignoreCase = true)) {
      val tempSource = File(outputDir, ".pptx-source.tmp")
      try {
        val input = context.contentResolver.openInputStream(Uri.parse(trimmed))
          ?: error("The presentation file is no longer available.")
        input.use { from ->
          FileOutputStream(tempSource).use { to ->
            val buffer = ByteArray(TRANSFER_BUFFER_BYTES)
            while (true) {
              val read = from.read(buffer)
              if (read < 0) break
              if (read > 0) to.write(buffer, 0, read)
            }
            to.flush()
          }
        }
        return extractPptxPackageFromFile(
          zipFile = tempSource,
          outputDir = outputDir,
          maxSlides = maxSlides,
          maxImageDim = maxImageDim,
          imageWriter = androidBitmapImageWriter,
        ).toBridgeMap()
      } finally {
        runCatching { tempSource.delete() }
      }
    }

    val zipFile = resolveLocalFile(trimmed)
    return extractPptxPackageFromFile(
      zipFile = zipFile,
      outputDir = outputDir,
      maxSlides = maxSlides,
      maxImageDim = maxImageDim,
      imageWriter = androidBitmapImageWriter,
    ).toBridgeMap()
  }

  fun extractPptxMediaEntryAndroid(
    context: Context,
    localUri: String,
    entryPath: String,
    destFileUri: String,
  ): String {
    val destFile = resolveLocalFile(destFileUri)
    val trimmed = localUri.trim()
    if (trimmed.startsWith("content:", ignoreCase = true)) {
      val normalizedTarget = validateRequestedMediaEntryPath(entryPath)
      val input = context.contentResolver.openInputStream(Uri.parse(trimmed))
        ?: error("The presentation file is no longer available.")
      input.use { stream ->
        java.util.zip.ZipInputStream(BufferedInputStream(stream)).use { zis ->
          while (true) {
            val entry = zis.nextEntry ?: break
            if (!entry.isDirectory && normalizeZipPath(entry.name) == normalizedTarget) {
              if (entry.size > MAX_SINGLE_EMBEDDED_MEDIA_BYTES) {
                throw IllegalStateException("Embedded media entry exceeds the 512 MB safety limit.")
              }
              if (destFile.isFile && entry.size > 0L && destFile.length() == entry.size) {
                return destFile.toURI().toString()
              }
              return writeEntryAtomically(zis, destFile, MAX_SINGLE_EMBEDDED_MEDIA_BYTES)
            }
          }
        }
      }
      throw IllegalArgumentException("Embedded media entry not found: $entryPath")
    }

    return extractPptxMediaEntryFromFile(
      zipFile = resolveLocalFile(trimmed),
      entryPath = entryPath,
      destFile = destFile,
    )
  }

  internal fun extractPptxMediaEntryFromFile(
    zipFile: File,
    entryPath: String,
    destFile: File,
  ): String {
    require(zipFile.isFile) { "Presentation file does not exist." }
    val normalizedTarget = validateRequestedMediaEntryPath(entryPath)

    ZipFile(zipFile).use { archive ->
      var matched: ZipEntry? = null
      val entries = archive.entries()
      while (entries.hasMoreElements()) {
        val candidate = entries.nextElement()
        if (!candidate.isDirectory && normalizeZipPath(candidate.name) == normalizedTarget) {
          matched = candidate
          break
        }
      }
      val entry = matched
        ?: throw IllegalArgumentException("Embedded media entry not found: $entryPath")

      if (entry.size > MAX_SINGLE_EMBEDDED_MEDIA_BYTES) {
        throw IllegalStateException("Embedded media entry exceeds the 512 MB safety limit.")
      }
      if (destFile.isFile && entry.size > 0L && destFile.length() == entry.size) {
        return destFile.toURI().toString()
      }

      return archive.getInputStream(entry).use { input ->
        writeEntryAtomically(input, destFile, MAX_SINGLE_EMBEDDED_MEDIA_BYTES)
      }
    }
  }

  private fun validateRequestedMediaEntryPath(entryPath: String): String {
    val trimmed = entryPath.trim()
    require(trimmed.isNotEmpty()) { "Media entry path is required." }
    require(!SCHEME_PREFIX_REGEX.containsMatchIn(trimmed)) { "Unsupported media entry path." }
    val slashNormalized = trimmed.replace('\\', '/')
    val rawSegments = slashNormalized.split('/')
    require(rawSegments.none { it == ".." }) { "Invalid media entry path traversal." }
    val normalized = normalizeZipPath(slashNormalized)
    require(normalized.isNotEmpty()) { "Media entry path is empty." }
    require(
      embeddedMediaMimeForPath(normalized) != null || imageMimeForPath(normalized) != null,
    ) { "Unsupported embedded media entry type: $entryPath" }
    return normalized
  }

  private fun writeEntryAtomically(
    input: InputStream,
    destFile: File,
    maxBytes: Long,
  ): String {
    destFile.parentFile?.mkdirs()
    val partFile = File(destFile.parentFile, "${destFile.name}.part")
    if (partFile.exists()) {
      partFile.delete()
    }
    try {
      var written = 0L
      FileOutputStream(partFile).use { output ->
        val buffer = ByteArray(TRANSFER_BUFFER_BYTES)
        while (true) {
          val read = input.read(buffer)
          if (read < 0) break
          if (read == 0) continue
          written += read
          if (written > maxBytes) {
            throw IllegalStateException("Embedded media entry exceeds the 512 MB safety limit.")
          }
          output.write(buffer, 0, read)
        }
        output.flush()
        runCatching { output.fd.sync() }
      }
      if (destFile.exists()) {
        destFile.delete()
      }
      if (!partFile.renameTo(destFile)) {
        partFile.copyTo(destFile, overwrite = true)
        partFile.delete()
      }
      return destFile.toURI().toString()
    } catch (error: Throwable) {
      runCatching { partFile.delete() }
      throw error
    }
  }

  internal fun extractPptxPackageFromFile(
    zipFile: File,
    outputDir: File,
    maxSlides: Int,
    maxImageDim: Int,
    imageWriter: PptxImageWriter = plainStreamImageWriter,
  ): ExtractedPptxPackageResult {
    require(zipFile.isFile) { "Presentation file does not exist." }

    if (hasOle2MagicHeader(zipFile)) {
      return ExtractedPptxPackageResult(
        encrypted = true,
        xmlEntries = emptyMap(),
        mediaEntries = emptyMap(),
      )
    }

    val zip = try {
      ZipFile(zipFile)
    } catch (error: ZipException) {
      if (isEncryptedZipException(error)) {
        return ExtractedPptxPackageResult(
          encrypted = true,
          xmlEntries = emptyMap(),
          mediaEntries = emptyMap(),
        )
      }
      throw error
    }

    return zip.use { archive ->
      try {
        extractFromOpenZip(
          zip = archive,
          outputDir = outputDir,
          maxSlides = maxSlides.coerceIn(1, 200),
          maxImageDim = maxImageDim.coerceIn(256, 4096),
          imageWriter = imageWriter,
        )
      } catch (error: ZipException) {
        if (isEncryptedZipException(error)) {
          ExtractedPptxPackageResult(
            encrypted = true,
            xmlEntries = emptyMap(),
            mediaEntries = emptyMap(),
          )
        } else {
          throw error
        }
      }
    }
  }

  private fun extractFromOpenZip(
    zip: ZipFile,
    outputDir: File,
    maxSlides: Int,
    maxImageDim: Int,
    imageWriter: PptxImageWriter,
  ): ExtractedPptxPackageResult {
    val entriesByPath = LinkedHashMap<String, ZipEntry>()
    val enumeration = zip.entries()
    while (enumeration.hasMoreElements()) {
      val entry = enumeration.nextElement()
      if (entry.isDirectory) continue
      val normalized = normalizeZipPath(entry.name)
      if (normalized.isNotEmpty() && !entriesByPath.containsKey(normalized)) {
        entriesByPath[normalized] = entry
      }
    }

    val xmlEntries = LinkedHashMap<String, String>()
    var remainingXmlBytes = MAX_TOTAL_XML_BYTES

    fun readXmlIfPresent(path: String): String? {
      xmlEntries[path]?.let { return it }
      val entry = entriesByPath[path] ?: return null
      if (entry.size > MAX_SINGLE_XML_BYTES) {
        throw IllegalStateException("Presentation XML entry exceeds the 2 MB safety limit.")
      }
      if (entry.size > remainingXmlBytes) {
        throw IllegalStateException("Presentation XML content exceeds the 32 MB safety limit.")
      }
      val bytes = zip.getInputStream(entry).use { input ->
        readBoundedEntryBytes(input, MAX_SINGLE_XML_BYTES, remainingXmlBytes)
      }
      remainingXmlBytes -= bytes.size
      val text = String(bytes, StandardCharsets.UTF_8)
      xmlEntries[path] = text
      return text
    }

    val presentationXml = readXmlIfPresent("ppt/presentation.xml")
    val presentationRelsXml = readXmlIfPresent("ppt/_rels/presentation.xml.rels")
    val presentationRels = presentationRelsXml?.let(::parseRelationships).orEmpty()

    val orderedSlidePaths = discoverSlidePaths(presentationXml, presentationRels, entriesByPath.keys)
      .filter { entriesByPath.containsKey(it) }
      .take(maxSlides)

    val selectedMediaPaths = LinkedHashSet<String>()
    val embeddedMedia = LinkedHashMap<String, ExtractedPptxEmbeddedMediaInfo>()
    val slideLayoutPaths = LinkedHashSet<String>()
    val slideMasterPaths = LinkedHashSet<String>()
    val themePaths = LinkedHashSet<String>()

    fun collectPartImages(
      partPath: String,
      partXml: String,
      partRels: Map<String, OoxmlRel>,
      maxPerPart: Int,
    ) {
      var partImageCount = 0
      val seenPartMedia = HashSet<String>()

      fun considerImageTarget(rel: OoxmlRel) {
        if (partImageCount >= maxPerPart) return
        if (rel.external) return
        val mediaPath = resolveOoxmlTarget(partPath, rel.target) ?: return
        if (!entriesByPath.containsKey(mediaPath)) return
        if (imageMimeForPath(mediaPath) == null) return
        if (!seenPartMedia.add(mediaPath)) return
        if (selectedMediaPaths.contains(mediaPath)) {
          partImageCount += 1
          return
        }
        if (selectedMediaPaths.size >= MAX_TOTAL_IMAGES) return
        selectedMediaPaths.add(mediaPath)
        partImageCount += 1
      }

      val cleaned = stripXmlComments(partXml)
      for (match in BLIP_TAG_REGEX.findAll(cleaned)) {
        if (partImageCount >= maxPerPart) break
        val attrs = parseXmlAttributes(match.groupValues[1])
        val embedId = attrs["r:embed"] ?: attrs["embed"] ?: continue
        val rel = partRels[embedId] ?: continue
        considerImageTarget(rel)
      }

      for (rel in partRels.values) {
        if (partImageCount >= maxPerPart) break
        considerImageTarget(rel)
      }
    }

    fun collectEmbeddedMedia(partPath: String, partRels: Map<String, OoxmlRel>) {
      for (rel in partRels.values) {
        if (rel.external) continue
        val mediaPath = resolveOoxmlTarget(partPath, rel.target) ?: continue
        val entry = entriesByPath[mediaPath] ?: continue
        val mimeType = embeddedMediaMimeForPath(mediaPath) ?: continue
        if (!embeddedMedia.containsKey(mediaPath)) {
          embeddedMedia[mediaPath] = ExtractedPptxEmbeddedMediaInfo(
            entryPath = mediaPath,
            mimeType = mimeType,
            sizeBytes = entry.size.coerceAtLeast(0L),
          )
        }
      }
    }

    for (rel in presentationRels.values) {
      if (rel.external) continue
      val relTypeLower = rel.type.lowercase(Locale.ROOT)
      val targetPath = resolveOoxmlTarget("ppt/presentation.xml", rel.target) ?: continue
      if (!entriesByPath.containsKey(targetPath)) continue
      when {
        relTypeLower.endsWith("/slidemaster") || SLIDE_MASTER_TARGET_REGEX.containsMatchIn(rel.target) ->
          slideMasterPaths.add(targetPath)
        relTypeLower.endsWith("/theme") || THEME_TARGET_REGEX.containsMatchIn(rel.target) ->
          themePaths.add(targetPath)
      }
    }

    for (slidePath in orderedSlidePaths) {
      val slideXml = readXmlIfPresent(slidePath) ?: continue
      val slideRelsPath = relsPathForPart(slidePath)
      val slideRelsXml = readXmlIfPresent(slideRelsPath)
      val slideRels = slideRelsXml?.let(::parseRelationships).orEmpty()

      for (rel in slideRels.values) {
        if (rel.external) continue
        val relTypeLower = rel.type.lowercase(Locale.ROOT)
        val resolvedTarget = resolveOoxmlTarget(slidePath, rel.target) ?: continue
        if (!entriesByPath.containsKey(resolvedTarget)) continue
        when {
          relTypeLower.endsWith("/notesslide") || NOTES_TARGET_REGEX.containsMatchIn(rel.target) ->
            readXmlIfPresent(resolvedTarget)
          relTypeLower.endsWith("/slidelayout") || SLIDE_LAYOUT_TARGET_REGEX.containsMatchIn(rel.target) ->
            slideLayoutPaths.add(resolvedTarget)
          relTypeLower.endsWith("/themeoverride") || relTypeLower.endsWith("/theme") ||
            THEME_TARGET_REGEX.containsMatchIn(rel.target) ->
            themePaths.add(resolvedTarget)
        }
      }

      collectPartImages(slidePath, slideXml, slideRels, MAX_IMAGES_PER_SLIDE)
      collectEmbeddedMedia(slidePath, slideRels)
    }

    for (layoutPath in slideLayoutPaths) {
      val layoutXml = readXmlIfPresent(layoutPath) ?: continue
      val layoutRelsXml = readXmlIfPresent(relsPathForPart(layoutPath))
      val layoutRels = layoutRelsXml?.let(::parseRelationships).orEmpty()
      for (rel in layoutRels.values) {
        if (rel.external) continue
        val relTypeLower = rel.type.lowercase(Locale.ROOT)
        val resolvedTarget = resolveOoxmlTarget(layoutPath, rel.target) ?: continue
        if (!entriesByPath.containsKey(resolvedTarget)) continue
        when {
          relTypeLower.endsWith("/slidemaster") || SLIDE_MASTER_TARGET_REGEX.containsMatchIn(rel.target) ->
            slideMasterPaths.add(resolvedTarget)
          relTypeLower.endsWith("/themeoverride") || relTypeLower.endsWith("/theme") ||
            THEME_TARGET_REGEX.containsMatchIn(rel.target) ->
            themePaths.add(resolvedTarget)
        }
      }
      collectPartImages(layoutPath, layoutXml, layoutRels, MAX_IMAGES_PER_SLIDE)
    }

    for (masterPath in slideMasterPaths) {
      val masterXml = readXmlIfPresent(masterPath) ?: continue
      val masterRelsXml = readXmlIfPresent(relsPathForPart(masterPath))
      val masterRels = masterRelsXml?.let(::parseRelationships).orEmpty()
      for (rel in masterRels.values) {
        if (rel.external) continue
        val relTypeLower = rel.type.lowercase(Locale.ROOT)
        val resolvedTarget = resolveOoxmlTarget(masterPath, rel.target) ?: continue
        if (!entriesByPath.containsKey(resolvedTarget)) continue
        if (
          relTypeLower.endsWith("/theme") ||
          relTypeLower.endsWith("/themeoverride") ||
          THEME_TARGET_REGEX.containsMatchIn(rel.target)
        ) {
          themePaths.add(resolvedTarget)
        }
      }
      collectPartImages(masterPath, masterXml, masterRels, MAX_IMAGES_PER_SLIDE)
    }

    if (themePaths.isEmpty() && entriesByPath.containsKey("ppt/theme/theme1.xml")) {
      themePaths.add("ppt/theme/theme1.xml")
    }
    for (themePath in themePaths) {
      readXmlIfPresent(themePath)
    }

    val mediaEntries = LinkedHashMap<String, ExtractedPptxMediaInfo>()
    if (selectedMediaPaths.isNotEmpty()) {
      outputDir.mkdirs()
      var imageIndex = 0
      for (mediaPath in selectedMediaPaths) {
        val entry = entriesByPath[mediaPath] ?: continue
        val mimeType = imageMimeForPath(mediaPath) ?: continue
        if (entry.size > MAX_SINGLE_MEDIA_BYTES) continue
        val extension = mediaPath.substring(mediaPath.lastIndexOf('.'))
        val written = zip.getInputStream(entry).use { input ->
          imageWriter.writeImage(
            inputStream = input,
            outputDir = outputDir,
            index = imageIndex,
            extension = extension,
            mimeType = mimeType,
            maxImageDim = maxImageDim,
            maxEntryBytes = MAX_SINGLE_MEDIA_BYTES,
          )
        }
        if (written != null) {
          mediaEntries[mediaPath] = written
          imageIndex += 1
        }
      }
    }

    return ExtractedPptxPackageResult(
      encrypted = false,
      xmlEntries = xmlEntries,
      mediaEntries = mediaEntries,
      embeddedMedia = embeddedMedia,
    )
  }

  internal fun normalizeZipPath(path: String): String =
    path
      .replace('\\', '/')
      .replace(LEADING_DOT_SLASH_REGEX, "")
      .trimStart('/')
      .lowercase(Locale.ROOT)

  internal fun relsPathForPart(partPath: String): String {
    val normalized = partPath.replace('\\', '/').trimStart('/')
    val slash = normalized.lastIndexOf('/')
    return if (slash < 0) {
      "_rels/$normalized.rels".lowercase(Locale.ROOT)
    } else {
      val dir = normalized.substring(0, slash)
      val name = normalized.substring(slash + 1)
      "$dir/_rels/$name.rels".lowercase(Locale.ROOT)
    }
  }

  internal fun resolveOoxmlTarget(sourcePartPath: String, target: String): String? {
    val trimmed = target.trim()
    if (trimmed.isEmpty() || SCHEME_PREFIX_REGEX.containsMatchIn(trimmed)) return null
    val normalizedTarget = trimmed
      .replace('\\', '/')
      .substringBefore('#')
      .substringBefore('?')
    val segments = ArrayList<String>()
    if (!normalizedTarget.startsWith("/")) {
      val sourceParts = sourcePartPath.replace('\\', '/').trimStart('/').split('/')
      if (sourceParts.size > 1) {
        for (i in 0 until sourceParts.size - 1) {
          segments.add(sourceParts[i])
        }
      }
    }
    for (part in normalizedTarget.split('/')) {
      if (part.isEmpty() || part == ".") continue
      if (part == "..") {
        if (segments.isEmpty()) return null
        segments.removeAt(segments.size - 1)
        continue
      }
      segments.add(part)
    }
    return if (segments.isEmpty()) null else segments.joinToString("/").lowercase(Locale.ROOT)
  }

  private fun discoverSlidePaths(
    presentationXml: String?,
    presentationRels: Map<String, OoxmlRel>,
    entryPaths: Collection<String>,
  ): List<String> {
    val slidePaths = ArrayList<String>()
    if (presentationXml != null) {
      val cleaned = stripXmlComments(presentationXml)
      val seen = HashSet<String>()
      for (match in SLIDE_ID_TAG_REGEX.findAll(cleaned)) {
        val attrs = parseXmlAttributes(match.groupValues[1])
        val relId = attrs["r:id"] ?: attrs["id"] ?: continue
        val rel = presentationRels[relId] ?: continue
        if (rel.external) continue
        val resolved = resolveOoxmlTarget("ppt/presentation.xml", rel.target) ?: continue
        if (seen.add(resolved)) {
          slidePaths.add(resolved)
        }
      }
    }

    if (slidePaths.isEmpty()) {
      entryPaths
        .mapNotNull { path ->
          val match = SLIDE_FALLBACK_REGEX.matchEntire(path) ?: return@mapNotNull null
          val order = match.groupValues[1].toIntOrNull() ?: return@mapNotNull null
          order to path
        }
        .sortedBy { it.first }
        .forEach { slidePaths.add(it.second) }
    }

    return slidePaths
  }

  private fun parseRelationships(relsXml: String): Map<String, OoxmlRel> {
    val rels = LinkedHashMap<String, OoxmlRel>()
    val cleaned = stripXmlComments(relsXml)
    for (match in RELATIONSHIP_TAG_REGEX.findAll(cleaned)) {
      val attrs = parseXmlAttributes(match.groupValues[1])
      val id = attrs["Id"] ?: continue
      val target = attrs["Target"] ?: continue
      if (id.isEmpty() || target.isEmpty()) continue
      rels[id] = OoxmlRel(
        id = id,
        type = attrs["Type"].orEmpty(),
        target = target,
        external = attrs["TargetMode"]?.equals("external", ignoreCase = true) == true,
      )
    }
    return rels
  }

  private fun stripXmlComments(xml: String): String = XML_COMMENT_REGEX.replace(xml, "")

  private fun parseXmlAttributes(rawAttrs: String): Map<String, String> {
    val attrs = LinkedHashMap<String, String>()
    for (match in XML_ATTR_REGEX.findAll(rawAttrs)) {
      val name = match.groupValues[1]
      if (name.isEmpty()) continue
      val rawValue = match.groups[2]?.value ?: match.groups[3]?.value ?: ""
      val decoded = decodeXmlEntities(rawValue)
      attrs[name] = decoded
      val colon = name.indexOf(':')
      if (colon >= 0) {
        attrs[name.substring(colon + 1)] = decoded
      }
    }
    return attrs
  }

  private fun decodeXmlEntities(text: String): String =
    XML_ENTITY_REGEX.replace(text) { match ->
      when (val entity = match.groupValues[1]) {
        "amp" -> "&"
        "lt" -> "<"
        "gt" -> ">"
        "quot" -> "\""
        "apos" -> "'"
        else -> {
          val codePoint = if (entity.startsWith("#x")) {
            entity.substring(2).toIntOrNull(16)
          } else {
            entity.substring(1).toIntOrNull(10)
          }
          if (codePoint == null || codePoint < 0 || codePoint > 0x10FFFF) {
            match.value
          } else {
            runCatching { String(Character.toChars(codePoint)) }.getOrDefault(match.value)
          }
        }
      }
    }

  private fun imageMimeForPath(normalizedPath: String): String? {
    val dot = normalizedPath.lastIndexOf('.')
    if (dot <= 0) return null
    return IMAGE_MIME_BY_EXTENSION[normalizedPath.substring(dot)]
  }

  private fun embeddedMediaMimeForPath(normalizedPath: String): String? {
    val dot = normalizedPath.lastIndexOf('.')
    if (dot <= 0) return null
    return EMBEDDED_MEDIA_MIME_BY_EXTENSION[normalizedPath.substring(dot)]
  }

  private fun hasOle2MagicHeader(file: File): Boolean {
    if (file.length() < OLE2_MAGIC.size) return false
    val header = ByteArray(OLE2_MAGIC.size)
    val read = FileInputStream(file).use { input ->
      var offset = 0
      while (offset < header.size) {
        val count = input.read(header, offset, header.size - offset)
        if (count < 0) break
        offset += count
      }
      offset
    }
    return read == OLE2_MAGIC.size && header.contentEquals(OLE2_MAGIC)
  }

  private fun isEncryptedZipException(error: ZipException): Boolean =
    error.message?.contains("encrypt", ignoreCase = true) == true

  internal fun readBoundedEntryBytes(
    input: InputStream,
    maxSingleBytes: Int,
    remainingTotalBytes: Int,
  ): ByteArray {
    val buffer = ByteArray(XML_READ_BUFFER_BYTES)
    val out = ByteArrayOutputStream()
    var readTotal = 0
    while (true) {
      val read = input.read(buffer)
      if (read < 0) break
      if (read == 0) continue
      readTotal += read
      if (readTotal > maxSingleBytes) {
        throw IllegalStateException("Presentation XML entry exceeds the 2 MB safety limit.")
      }
      if (readTotal > remainingTotalBytes) {
        throw IllegalStateException("Presentation XML content exceeds the 32 MB safety limit.")
      }
      out.write(buffer, 0, read)
    }
    return out.toByteArray()
  }

  private fun copyBoundedToFile(input: InputStream, targetFile: File, maxBytes: Long): Long {
    var written = 0L
    val ok = try {
      FileOutputStream(targetFile).use { output ->
        val buffer = ByteArray(TRANSFER_BUFFER_BYTES)
        while (true) {
          val read = input.read(buffer)
          if (read < 0) break
          if (read == 0) continue
          written += read
          if (written > maxBytes) {
            return@use false
          }
          output.write(buffer, 0, read)
        }
        output.flush()
        written > 0L
      }
    } catch (_: Throwable) {
      false
    }
    if (!ok) {
      runCatching { targetFile.delete() }
      return -1L
    }
    return written
  }

  private fun computeInSampleSize(width: Int?, height: Int?, maxDim: Int): Int {
    if (width == null || height == null || width <= 0 || height <= 0) return 1
    var sampleSize = 1
    var w = width
    var h = height
    while (w / 2 >= maxDim || h / 2 >= maxDim) {
      w /= 2
      h /= 2
      sampleSize *= 2
    }
    if (width / sampleSize > maxDim || height / sampleSize > maxDim) {
      sampleSize *= 2
    }
    return sampleSize.coerceAtLeast(1)
  }
}

internal fun resolveLocalFile(uriOrPath: String): File {
  val trimmed = uriOrPath.trim()
  require(trimmed.isNotEmpty()) { "File URI is empty." }
  return if (trimmed.startsWith("file:", ignoreCase = true)) {
    File(URI(trimmed))
  } else {
    File(trimmed)
  }
}
