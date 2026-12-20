package expo.modules.t3androidwidgets

import android.app.Activity
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Bundle
import org.json.JSONObject

/**
 * Hands a widget button's prompt or scheduled task action to JS, then brings GlassCode forward.
 * Not exported: an exported entry point would let other apps dispatch agent prompts.
 */
class HomeWidgetActionActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    intent.getStringExtra(EXTRA_REQUEST)?.let(HomeWidgetActionBus::emit)
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    }
    if (launchIntent != null) {
      runCatching { startActivity(launchIntent) }
    }
    finish()
  }

  companion object {
    private const val EXTRA_REQUEST = "expo.modules.t3androidwidgets.WIDGET_ACTION_REQUEST"

    fun pendingIntent(context: Context, requestCode: Int, request: JSONObject): PendingIntent =
      PendingIntent.getActivity(
        context,
        requestCode,
        Intent(context, HomeWidgetActionActivity::class.java)
          .putExtra(EXTRA_REQUEST, request.toString())
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
  }
}
