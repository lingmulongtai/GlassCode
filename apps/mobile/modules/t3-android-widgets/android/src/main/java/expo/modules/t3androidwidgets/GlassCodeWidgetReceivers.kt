package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Bundle
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver

open class GlassCodeUsageWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = GlassCodeUsageGlanceWidget()

  override fun onEnabled(context: Context) {
    super.onEnabled(context)
    WidgetRefreshWorker.ensurePeriodicScheduled(context)
  }

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (id in appWidgetIds) {
      val (w, h) = WidgetStore.readWidgetSizeDp(context, id, WidgetKind.USAGE)
      WidgetStore.recordWidgetMetrics(context, id, WidgetKind.USAGE, w, h)
    }
    WidgetRefreshWorker.ensurePeriodicScheduled(context)
    super.onUpdate(context, appWidgetManager, appWidgetIds)
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle,
  ) {
    val (w, h) = WidgetStore.readWidgetSizeDp(context, appWidgetId, WidgetKind.USAGE)
    WidgetStore.recordWidgetMetrics(context, appWidgetId, WidgetKind.USAGE, w, h)
    super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
    WidgetUpdater.updateInstanceAsync(context, appWidgetId, WidgetKind.USAGE)
  }

  override fun onDeleted(context: Context, appWidgetIds: IntArray) {
    super.onDeleted(context, appWidgetIds)
    WidgetStore.deleteWidgetData(context, appWidgetIds)
    if (WidgetStore.getAllPlacedWidgetIds(context).isEmpty()) {
      WidgetRefreshWorker.cancelPeriodic(context)
    }
  }
}

open class GlassCodeAgentsWidgetReceiver : GlanceAppWidgetReceiver() {
  override val glanceAppWidget: GlanceAppWidget = GlassCodeAgentsGlanceWidget()

  override fun onEnabled(context: Context) {
    super.onEnabled(context)
    WidgetRefreshWorker.ensurePeriodicScheduled(context)
  }

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (id in appWidgetIds) {
      val (w, h) = WidgetStore.readWidgetSizeDp(context, id, WidgetKind.AGENTS)
      WidgetStore.recordWidgetMetrics(context, id, WidgetKind.AGENTS, w, h)
    }
    WidgetRefreshWorker.ensurePeriodicScheduled(context)
    super.onUpdate(context, appWidgetManager, appWidgetIds)
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle,
  ) {
    val (w, h) = WidgetStore.readWidgetSizeDp(context, appWidgetId, WidgetKind.AGENTS)
    WidgetStore.recordWidgetMetrics(context, appWidgetId, WidgetKind.AGENTS, w, h)
    super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
    WidgetUpdater.updateInstanceAsync(context, appWidgetId, WidgetKind.AGENTS)
  }

  override fun onDeleted(context: Context, appWidgetIds: IntArray) {
    super.onDeleted(context, appWidgetIds)
    WidgetStore.deleteWidgetData(context, appWidgetIds)
    if (WidgetStore.getAllPlacedWidgetIds(context).isEmpty()) {
      WidgetRefreshWorker.cancelPeriodic(context)
    }
  }
}
