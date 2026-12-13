package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Headless React Native task invoked when the user taps Refresh on a home-screen widget
 * while the app process is not open, letting JS reconnect briefly and publish fresh snapshots.
 */
class WidgetHeadlessRefreshService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig {
    val kind = intent?.getStringExtra(EXTRA_KIND) ?: "all"
    val appWidgetId = intent?.getIntExtra(EXTRA_WIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
      ?: AppWidgetManager.INVALID_APPWIDGET_ID
    val data = Arguments.createMap().apply {
      putString("kind", kind)
      putInt("appWidgetId", appWidgetId)
    }
    return HeadlessJsTaskConfig(
      TASK_NAME,
      data,
      15_000L,
      true,
    )
  }

  companion object {
    const val TASK_NAME = "GlassCodeWidgetRefresh"
    const val EXTRA_KIND = "glasscode.widgets.extra.KIND"
    const val EXTRA_WIDGET_ID = "glasscode.widgets.extra.WIDGET_ID"
  }
}
