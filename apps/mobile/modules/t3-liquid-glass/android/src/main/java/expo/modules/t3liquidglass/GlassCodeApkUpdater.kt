package expo.modules.t3liquidglass

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.MessageDigest

data class DownloadedApkResult(
  val filePath: String,
  val fileUri: String,
  val sha256: String,
  val bytes: Long,
  val cached: Boolean,
)

/**
 * Handles background HTTPS APK downloads with streaming SHA-256 verification, cache reuse,
 * and Android PackageInstaller installation (with UPDATE_PACKAGES_WITHOUT_USER_ACTION on API 31+).
 */
object GlassCodeApkUpdater {
  private const val UPDATES_SUBDIR = "glasscode-updates"
  private const val TRUSTED_PREFIX = "/lingmulongtai/GlassCode/releases/download/"
  private const val MAX_APK_BYTES = 250L * 1024L * 1024L
  private const val MAX_REDIRECTS = 5
  private const val CONNECT_TIMEOUT_MS = 20_000
  private const val READ_TIMEOUT_MS = 60_000
  private const val PROGRESS_EMIT_INTERVAL_MS = 120L
  private val SHA256_REGEX = Regex("^[0-9a-f]{64}$")
  private val downloadLock = Any()

  fun isTrustedDownloadUrl(rawUrl: String): Boolean = runCatching {
    val uri = URI(rawUrl.trim())
    uri.scheme.equals("https", ignoreCase = true) &&
      uri.host.equals("github.com", ignoreCase = true) &&
      (uri.port == -1 || uri.port == 443) &&
      uri.userInfo == null &&
      uri.query == null &&
      uri.fragment == null &&
      uri.path != null &&
      uri.path.startsWith(TRUSTED_PREFIX) &&
      !uri.path.contains("..") &&
      uri.path.endsWith(".apk", ignoreCase = true)
  }.getOrDefault(false)

  fun isAllowedRedirectUrl(rawUrl: String): Boolean = runCatching {
    val uri = URI(rawUrl.trim())
    uri.scheme.equals("https", ignoreCase = true) &&
      !uri.host.isNullOrBlank() &&
      uri.userInfo == null
  }.getOrDefault(false)

  fun sanitizeApkFileName(rawName: String): String {
    val base = rawName.substringAfterLast('/').substringAfterLast('\\')
    val cleaned = base.replace(Regex("[^A-Za-z0-9._-]"), "_").trim('.')
    val withSuffix = if (cleaned.endsWith(".apk", ignoreCase = true)) cleaned else "$cleaned.apk"
    return if (withSuffix.length <= 4) "GlassCode-update.apk" else withSuffix
  }

  fun normalizeSha256(raw: String?): String? {
    val trimmed = raw?.trim()?.removePrefix("sha256:")?.lowercase() ?: return null
    return trimmed.takeIf { SHA256_REGEX.matches(it) }
  }

  fun canRequestPackageInstalls(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()

  fun openUnknownSourcesSettings(context: Context) {
    val intent = Intent(
      Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
      Uri.parse("package:${context.packageName}"),
    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }

  fun downloadApk(
    context: Context,
    url: String,
    fileName: String,
    expectedSize: Long,
    expectedSha256: String?,
    onProgress: (bytesWritten: Long, totalBytes: Long, progress: Double) -> Unit,
  ): DownloadedApkResult {
    require(isTrustedDownloadUrl(url)) { "Refused untrusted APK download URL." }
    require(expectedSize <= MAX_APK_BYTES) { "APK size exceeds safety limit." }
    val normalizedExpectedSha = normalizeSha256(expectedSha256)
    val safeName = sanitizeApkFileName(fileName)

    synchronized(downloadLock) {
      val updatesDir = File(context.cacheDir, UPDATES_SUBDIR).apply { mkdirs() }
      val finalFile = File(updatesDir, safeName)

      if (finalFile.isFile && finalFile.length() > 0L) {
        val sizeMatches = expectedSize <= 0L || finalFile.length() == expectedSize
        if (sizeMatches) {
          val cachedSha = computeFileSha256(finalFile)
          if (normalizedExpectedSha == null || cachedSha == normalizedExpectedSha) {
            onProgress(finalFile.length(), finalFile.length(), 1.0)
            return DownloadedApkResult(
              filePath = finalFile.absolutePath,
              fileUri = finalFile.toURI().toString(),
              sha256 = cachedSha,
              bytes = finalFile.length(),
              cached = true,
            )
          }
        }
        finalFile.delete()
      }

      val partFile = File(updatesDir, "$safeName.part")
      if (partFile.exists()) partFile.delete()

      val connection = openFollowingHttpsRedirects(url)
      try {
        val contentLength = connection.contentLengthLong.takeIf { it > 0L } ?: expectedSize.coerceAtLeast(0L)
        if (contentLength > MAX_APK_BYTES) {
          error("Downloaded APK exceeds maximum supported size.")
        }

        val digest = MessageDigest.getInstance("SHA-256")
        var totalWritten = 0L
        var lastEmitMs = 0L
        onProgress(0L, contentLength, 0.0)

        BufferedInputStream(connection.inputStream).use { input ->
          FileOutputStream(partFile).use { output ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
              val read = input.read(buffer)
              if (read < 0) break
              if (read == 0) continue
              totalWritten += read
              if (totalWritten > MAX_APK_BYTES) {
                error("Downloaded APK exceeded maximum supported size.")
              }
              output.write(buffer, 0, read)
              digest.update(buffer, 0, read)
              val now = SystemClock.uptimeMillis()
              if (now - lastEmitMs >= PROGRESS_EMIT_INTERVAL_MS) {
                lastEmitMs = now
                val progress =
                  if (contentLength > 0L) (totalWritten.toDouble() / contentLength.toDouble()).coerceIn(0.0, 0.99)
                  else 0.0
                onProgress(totalWritten, contentLength, progress)
              }
            }
            output.fd.sync()
          }
        }

        if (totalWritten <= 0L) {
          partFile.delete()
          error("Downloaded APK file is empty.")
        }
        if (expectedSize > 0L && totalWritten != expectedSize) {
          partFile.delete()
          error("Downloaded APK size did not match GitHub Release metadata.")
        }
        val actualSha = digest.digest().joinToString("") { "%02x".format(it) }
        if (normalizedExpectedSha != null && actualSha != normalizedExpectedSha) {
          partFile.delete()
          error("Downloaded APK SHA-256 checksum mismatch.")
        }

        if (finalFile.exists()) finalFile.delete()
        if (!partFile.renameTo(finalFile)) {
          partFile.copyTo(finalFile, overwrite = true)
          partFile.delete()
        }
        pruneOldUpdates(updatesDir, keepName = finalFile.name)
        onProgress(totalWritten, totalWritten, 1.0)

        return DownloadedApkResult(
          filePath = finalFile.absolutePath,
          fileUri = finalFile.toURI().toString(),
          sha256 = actualSha,
          bytes = totalWritten,
          cached = false,
        )
      } catch (error: Throwable) {
        partFile.delete()
        throw error
      } finally {
        connection.disconnect()
      }
    }
  }

  internal fun isSelfInstallerPackage(
    packageName: String,
    installingPackage: String?,
    initiatingPackage: String?,
  ): Boolean = installingPackage == packageName || initiatingPackage == packageName

  private fun isSelfInstallerOfRecord(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return false
    val sourceInfo = runCatching {
      context.packageManager.getInstallSourceInfo(context.packageName)
    }.getOrNull() ?: return false
    return isSelfInstallerPackage(
      packageName = context.packageName,
      installingPackage = sourceInfo.installingPackageName,
      initiatingPackage = sourceInfo.initiatingPackageName,
    )
  }

  fun installApk(context: Context, filePathOrUri: String): String {
    if (!canRequestPackageInstalls(context)) {
      openUnknownSourcesSettings(context)
      return "needs-permission"
    }

    val apkFile = resolveCachedApkFile(context, filePathOrUri)
    if (isSelfInstallerOfRecord(context)) {
      val packageInstallerOk = runCatching {
        commitWithPackageInstaller(context, apkFile)
        true
      }.getOrDefault(false)
      if (packageInstallerOk) {
        return "installing"
      }
    }

    // Without self-installer ownership, Android ignores USER_ACTION_NOT_REQUIRED and routes
    // confirmation through a BroadcastReceiver where Android 14+ BAL can block it silently.
    return launchSystemPackageInstaller(context, apkFile)
  }

  private fun launchSystemPackageInstaller(context: Context, apkFile: File): String {
    val contentUri = FileProvider.getUriForFile(
      context,
      "${context.packageName}.FileSystemFileProvider",
      apkFile,
    )
    val intent = Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(contentUri, "application/vnd.android.package-archive")
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      if (context !is Activity) {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
    }
    context.startActivity(intent)
    return "launched"
  }

  private fun resolveCachedApkFile(context: Context, filePathOrUri: String): File {
    val rawFile = if (filePathOrUri.startsWith("file:", ignoreCase = true)) {
      File(URI(filePathOrUri))
    } else {
      File(filePathOrUri)
    }
    val canonicalFile = rawFile.canonicalFile
    val canonicalCache = context.cacheDir.canonicalFile
    val cachePrefix = canonicalCache.path.trimEnd(File.separatorChar) + File.separatorChar
    require(
      canonicalFile.isFile &&
        canonicalFile.length() > 0L &&
        canonicalFile.name.endsWith(".apk", ignoreCase = true) &&
        canonicalFile.path.startsWith(cachePrefix),
    ) {
      "Downloaded APK file is missing or outside cache."
    }
    return canonicalFile
  }

  private fun commitWithPackageInstaller(context: Context, apkFile: File) {
    val installer = context.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      setAppPackageName(context.packageName)
      setSize(apkFile.length())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        setPackageSource(PackageInstaller.PACKAGE_SOURCE_OTHER)
      }
    }
    val sessionId = installer.createSession(params)
    var session: PackageInstaller.Session? = null
    try {
      session = installer.openSession(sessionId)
      FileInputStream(apkFile).use { input ->
        session.openWrite("glasscode-update.apk", 0L, apkFile.length()).use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            if (read > 0) output.write(buffer, 0, read)
          }
          session.fsync(output)
        }
      }
      val callbackIntent = Intent(context, GlassCodeApkInstallReceiver::class.java)
      val flags =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
          PendingIntent.FLAG_UPDATE_CURRENT
        }
      val pendingIntent = PendingIntent.getBroadcast(context, sessionId, callbackIntent, flags)
      session.commit(pendingIntent.intentSender)
    } catch (error: Throwable) {
      runCatching { session?.abandon() }
      throw error
    } finally {
      runCatching { session?.close() }
    }
  }

  private fun openFollowingHttpsRedirects(initialUrl: String): HttpURLConnection {
    var currentUrl = initialUrl
    for (hop in 0..MAX_REDIRECTS) {
      val connection = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = CONNECT_TIMEOUT_MS
        readTimeout = READ_TIMEOUT_MS
        requestMethod = "GET"
        setRequestProperty("Accept", "application/octet-stream")
        setRequestProperty("User-Agent", "GlassCode-Android-Updater")
      }
      val status = connection.responseCode
      if (status in 300..399) {
        val location = connection.getHeaderField("Location")
        connection.disconnect()
        require(!location.isNullOrBlank()) { "Redirect response missing Location header." }
        val resolved = URL(URL(currentUrl), location).toString()
        require(isAllowedRedirectUrl(resolved)) { "Refused non-HTTPS APK redirect." }
        currentUrl = resolved
        continue
      }
      if (status != HttpURLConnection.HTTP_OK) {
        connection.disconnect()
        error("GitHub APK download failed (HTTP $status).")
      }
      return connection
    }
    error("Too many redirects while downloading APK.")
  }

  private fun computeFileSha256(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        if (read > 0) digest.update(buffer, 0, read)
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  private fun pruneOldUpdates(dir: File, keepName: String) {
    runCatching {
      dir.listFiles()?.forEach { entry ->
        if (entry.isFile && entry.name != keepName) {
          entry.delete()
        }
      }
    }
  }
}
