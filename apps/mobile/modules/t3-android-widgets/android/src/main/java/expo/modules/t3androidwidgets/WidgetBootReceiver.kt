package expo.modules.t3androidwidgets

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class WidgetBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
      return
    }
    if (WidgetStore.getAllPlacedWidgetIds(context).isNotEmpty()) {
      WidgetRefreshWorker.ensurePeriodicScheduled(context)
      WidgetUpdater.updateAllAsync(context)
    }
    HomeWidgetProvider.updateAll(context)
  }
}
