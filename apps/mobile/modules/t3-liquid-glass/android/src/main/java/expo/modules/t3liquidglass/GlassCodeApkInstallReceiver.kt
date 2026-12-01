package expo.modules.t3liquidglass

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

/**
 * Receives Android PackageInstaller session commit callbacks and launches the system confirmation
 * activity when Android requires user confirmation (STATUS_PENDING_USER_ACTION).
 */
class GlassCodeApkInstallReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
    when (status) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirmIntent = extractConfirmationIntent(intent)
        if (confirmIntent == null) {
          onInstallStatus?.invoke("failed", "Missing installer confirmation intent.")
          return
        }
        confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val launched = runCatching {
          context.startActivity(confirmIntent)
          true
        }.getOrElse { error ->
          onInstallStatus?.invoke("failed", error.message ?: "Failed to open Android installer.")
          false
        }
        if (launched) {
          onInstallStatus?.invoke("pending-user-action", null)
        }
      }

      PackageInstaller.STATUS_SUCCESS -> {
        onInstallStatus?.invoke("installed", null)
      }

      PackageInstaller.STATUS_FAILURE_ABORTED -> {
        onInstallStatus?.invoke("cancelled", message)
      }

      else -> {
        onInstallStatus?.invoke("failed", message ?: "Android installer failed (status $status).")
      }
    }
  }

  private fun extractConfirmationIntent(intent: Intent): Intent? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
    } else {
      @Suppress("DEPRECATION")
      intent.getParcelableExtra(Intent.EXTRA_INTENT)
    }

  companion object {
    @Volatile
    var onInstallStatus: ((status: String, message: String?) -> Unit)? = null
  }
}
