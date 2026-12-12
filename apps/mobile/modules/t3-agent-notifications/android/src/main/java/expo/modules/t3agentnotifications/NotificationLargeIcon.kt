package expo.modules.t3agentnotifications

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.util.Base64
import java.net.HttpURLConnection
import java.net.URL

/**
 * expo-notifications cannot attach a large icon to local content, so the posted
 * notification (tag = identifier, id 0) is rebuilt in place with one. Only a post at or
 * after postedSinceMs counts, so a replaced older notification is never patched.
 */
object NotificationLargeIcon {
  private const val MAX_BYTES = 2 * 1024 * 1024
  private const val POST_WAIT_ATTEMPTS = 20
  private const val POST_WAIT_MS = 100L

  fun apply(context: Context, tag: String, uri: String, postedSinceMs: Long): Boolean {
    val bitmap = decode(uri) ?: return false
    val manager = context.getSystemService(NotificationManager::class.java) ?: return false
    repeat(POST_WAIT_ATTEMPTS) {
      val posted = manager.activeNotifications.firstOrNull {
        it.tag == tag && it.id == 0 && it.postTime >= postedSinceMs
      }
      if (posted != null) {
        val rebuilt = Notification.Builder.recoverBuilder(context, posted.notification)
          .setLargeIcon(Icon.createWithBitmap(bitmap))
          .setOnlyAlertOnce(true)
          .build()
        manager.notify(tag, 0, rebuilt)
        return true
      }
      Thread.sleep(POST_WAIT_MS)
    }
    return false
  }

  private fun decode(uri: String): Bitmap? = runCatching {
    val bytes = when {
      uri.startsWith("data:image/") -> {
        val comma = uri.indexOf(',')
        if (comma < 0 || !uri.substring(0, comma).endsWith(";base64")) return null
        Base64.decode(uri.substring(comma + 1), Base64.DEFAULT)
      }
      uri.startsWith("https://") || uri.startsWith("http://") -> download(uri)
      else -> null
    } ?: return null
    if (bytes.size > MAX_BYTES) return null
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
  }.getOrNull()

  private fun download(uri: String): ByteArray? {
    val connection = URL(uri).openConnection() as HttpURLConnection
    return try {
      connection.connectTimeout = 5_000
      connection.readTimeout = 5_000
      if (connection.responseCode !in 200..299) return null
      connection.inputStream.use { input ->
        val bytes = input.readNBytesCompat(MAX_BYTES + 1)
        if (bytes.size > MAX_BYTES) null else bytes
      }
    } finally {
      connection.disconnect()
    }
  }

  private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
    val out = java.io.ByteArrayOutputStream()
    val buffer = ByteArray(8 * 1024)
    while (out.size() < limit) {
      val read = read(buffer, 0, minOf(buffer.size, limit - out.size()))
      if (read < 0) break
      out.write(buffer, 0, read)
    }
    return out.toByteArray()
  }
}
