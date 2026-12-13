package expo.modules.t3androidwidgets

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Launched by One UI / Android 12+ when the user long-presses a placed widget and taps "Settings".
 * Immediately returns RESULT_OK for that appWidgetId and routes into GlassCode's React Native
 * widget customization screen via deep link (`/settings/widgets/<appWidgetId>`).
 */
class WidgetConfigureActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)

    val appWidgetId = intent?.extras?.getInt(
      AppWidgetManager.EXTRA_APPWIDGET_ID,
      AppWidgetManager.INVALID_APPWIDGET_ID,
    ) ?: AppWidgetManager.INVALID_APPWIDGET_ID

    if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
      setResult(RESULT_CANCELED)
      finish()
      return
    }

    val kind = WidgetStore.resolveWidgetKind(this, appWidgetId)
    val (widthDp, heightDp) = WidgetStore.readWidgetSizeDp(this, appWidgetId, kind)
    WidgetStore.recordWidgetMetrics(this, appWidgetId, kind, widthDp, heightDp)

    // Ensure the launcher commits reconfiguration immediately even if the user leaves via Home/Back.
    val resultValue = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
    setResult(RESULT_OK, resultValue)

    val scheme = WidgetStore.getAppScheme(this)
    val uri = Uri.Builder()
      .scheme(scheme)
      .authority("settings")
      .appendPath("widgets")
      .appendPath(appWidgetId.toString())
      .appendQueryParameter("kind", kind.wire)
      .appendQueryParameter("widthDp", widthDp.toString())
      .appendQueryParameter("heightDp", heightDp.toString())
      .appendQueryParameter("fromConfigure", "1")
      .build()

    val launchIntent = WidgetDeepLinks.buildOpenIntent(this, uri.toString())
    runCatching { startActivity(launchIntent) }
    finish()
  }
}
