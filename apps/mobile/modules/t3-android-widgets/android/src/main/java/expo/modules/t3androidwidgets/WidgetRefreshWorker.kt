package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.delay
import java.util.concurrent.TimeUnit

/**
 * Periodically refreshes placed Android widgets while the app is backgrounded or closed:
 * recomputes live relative timestamps and reset countdowns from persisted snapshots, updates
 * stale status without erasing readings, and nudges any live JS runtime to re-poll environments.
 */
class WidgetRefreshWorker(
  appContext: Context,
  params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

  override suspend fun doWork(): Result {
    val context = applicationContext
    val placed = WidgetStore.getAllPlacedWidgetIds(context)
    if (placed.isEmpty()) {
      cancelPeriodic(context)
      return Result.success()
    }

    val immediate = inputData.getBoolean(KEY_IMMEDIATE, false)
    val targetWidgetId = inputData.getInt(KEY_WIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val kindWire = inputData.getString(KEY_KIND)

    if (immediate) {
      // Allow an in-process or headless JS refresh a brief moment to push fresh data before clearing the spinner.
      delay(1_800L)
      if (targetWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
        WidgetStore.clearRefreshing(context, targetWidgetId)
      } else {
        WidgetStore.clearRefreshing(context)
      }
    } else {
      WidgetEvents.notifyRefreshRequested("all", AppWidgetManager.INVALID_APPWIDGET_ID)
    }

    if (targetWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID && kindWire != null) {
      WidgetUpdater.updateInstance(context, targetWidgetId, WidgetKind.fromWire(kindWire))
    } else {
      WidgetUpdater.updateAllOfKind(context, WidgetKind.USAGE)
      WidgetUpdater.updateAllOfKind(context, WidgetKind.AGENTS)
    }
    return Result.success()
  }

  companion object {
    private const val PERIODIC_WORK_NAME = "glasscode_widgets_periodic_refresh"
    private const val IMMEDIATE_WORK_NAME = "glasscode_widgets_immediate_refresh"
    private const val KEY_IMMEDIATE = "immediate"
    private const val KEY_KIND = "kind"
    private const val KEY_WIDGET_ID = "widget_id"

    fun ensurePeriodicScheduled(context: Context) {
      val request = PeriodicWorkRequestBuilder<WidgetRefreshWorker>(15, TimeUnit.MINUTES)
        .build()
      runCatching {
        WorkManager.getInstance(context.applicationContext).enqueueUniquePeriodicWork(
          PERIODIC_WORK_NAME,
          ExistingPeriodicWorkPolicy.KEEP,
          request,
        )
      }
    }

    fun cancelPeriodic(context: Context) {
      runCatching {
        WorkManager.getInstance(context.applicationContext).cancelUniqueWork(PERIODIC_WORK_NAME)
      }
    }

    fun enqueueImmediate(context: Context, kind: WidgetKind, appWidgetId: Int) {
      val data = Data.Builder()
        .putBoolean(KEY_IMMEDIATE, true)
        .putString(KEY_KIND, kind.wire)
        .putInt(KEY_WIDGET_ID, appWidgetId)
        .build()
      val request = OneTimeWorkRequestBuilder<WidgetRefreshWorker>()
        .setInputData(data)
        .build()
      runCatching {
        WorkManager.getInstance(context.applicationContext).enqueueUniqueWork(
          IMMEDIATE_WORK_NAME,
          ExistingWorkPolicy.REPLACE,
          request,
        )
      }
    }
  }
}
