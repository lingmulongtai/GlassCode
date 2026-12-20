package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Binds a newly pinned Home Screen widget to the agent widget requested via `requestPinHomeWidget`.
 * Pinned widgets skip the configure screen. Not exported: only our pin callback reaches it.
 */
class HomeWidgetPinnedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val key = intent.getStringExtra(HomeWidgetStore.EXTRA_PINNED_WIDGET_KEY) ?: return
    val widgetId = intent.getIntExtra(
      AppWidgetManager.EXTRA_APPWIDGET_ID,
      AppWidgetManager.INVALID_APPWIDGET_ID,
    )
    if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return
    HomeWidgetStore.setSelection(context, widgetId, key)
    HomeWidgetProvider.update(context, AppWidgetManager.getInstance(context), widgetId)
  }
}
