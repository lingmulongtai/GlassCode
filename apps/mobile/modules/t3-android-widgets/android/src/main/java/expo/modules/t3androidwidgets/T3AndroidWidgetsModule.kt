package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.Context
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class T3AndroidWidgetsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("T3AndroidWidgets")

    Events("onWidgetRefreshRequested", "onHomeWidgetAction")

    OnStartObserving("onWidgetRefreshRequested") {
      WidgetEvents.setRefreshListener { kind, appWidgetId ->
        sendEvent(
          "onWidgetRefreshRequested",
          mapOf(
            "kind" to kind,
            "appWidgetId" to appWidgetId,
          ),
        )
      }
    }

    OnStopObserving("onWidgetRefreshRequested") {
      WidgetEvents.setRefreshListener(null)
    }

    OnStartObserving("onHomeWidgetAction") {
      HomeWidgetActionBus.setListener { envelopeJson ->
        sendEvent(
          "onHomeWidgetAction",
          mapOf("envelopeJson" to envelopeJson),
        )
      }
    }

    OnStopObserving("onHomeWidgetAction") {
      HomeWidgetActionBus.setListener(null)
    }

    AsyncFunction("publishUsageSnapshot") { snapshotJson: String ->
      val context = requireContext()
      WidgetStore.saveUsageSnapshot(context, snapshotJson)
      WidgetStore.clearRefreshing(context)
      if (WidgetStore.getAllPlacedWidgetIds(context).isNotEmpty()) {
        WidgetRefreshWorker.ensurePeriodicScheduled(context)
      }
      WidgetUpdater.updateAllOfKindAsync(context, WidgetKind.USAGE)
    }

    AsyncFunction("publishAgentsSnapshot") { snapshotJson: String ->
      val context = requireContext()
      WidgetStore.saveAgentsSnapshot(context, snapshotJson)
      WidgetStore.clearRefreshing(context)
      if (WidgetStore.getAllPlacedWidgetIds(context).isNotEmpty()) {
        WidgetRefreshWorker.ensurePeriodicScheduled(context)
      }
      WidgetUpdater.updateAllOfKindAsync(context, WidgetKind.AGENTS)
    }

    AsyncFunction("setAppContextInfo") { scheme: String, accentHex: String? ->
      val context = requireContext()
      WidgetStore.setAppContextInfo(context, scheme, accentHex)
      WidgetUpdater.updateAllAsync(context)
      HomeWidgetProvider.updateAll(context)
    }

    AsyncFunction("getWidgetConfig") { appWidgetId: Int, fallbackKind: String? ->
      val context = requireContext()
      val kind = if (!fallbackKind.isNullOrBlank()) {
        WidgetKind.fromWire(fallbackKind)
      } else {
        WidgetStore.resolveWidgetKind(context, appWidgetId)
      }
      val cfg = WidgetStore.getWidgetConfig(context, appWidgetId, kind)
      val (w, h) = WidgetStore.readWidgetSizeDp(context, appWidgetId, kind)
      mapOf(
        "appWidgetId" to appWidgetId,
        "kind" to cfg.kind.wire,
        "widthDp" to w,
        "heightDp" to h,
        "configJson" to cfg.toJsonString(),
      )
    }

    AsyncFunction("saveWidgetConfig") { appWidgetId: Int, configJson: String, fallbackKind: String? ->
      val context = requireContext()
      val kind = if (!fallbackKind.isNullOrBlank()) {
        WidgetKind.fromWire(fallbackKind)
      } else {
        WidgetStore.resolveWidgetKind(context, appWidgetId)
      }
      val normalized = WidgetStore.saveWidgetConfig(context, appWidgetId, configJson, kind)
      WidgetUpdater.updateInstanceAsync(context, appWidgetId, normalized.kind)
      normalized.toJsonString()
    }

    AsyncFunction("resetWidgetConfig") { appWidgetId: Int, fallbackKind: String? ->
      val context = requireContext()
      val kind = if (!fallbackKind.isNullOrBlank()) {
        WidgetKind.fromWire(fallbackKind)
      } else {
        WidgetStore.resolveWidgetKind(context, appWidgetId)
      }
      val defaults = WidgetStore.resetWidgetConfig(context, appWidgetId, kind)
      WidgetUpdater.updateInstanceAsync(context, appWidgetId, kind)
      defaults.toJsonString()
    }

    AsyncFunction("listPlacedWidgets") {
      val context = requireContext()
      WidgetStore.listPlacedWidgetsJson(context)
    }

    AsyncFunction("getLatestSnapshots") {
      val context = requireContext()
      mapOf(
        "usageJson" to (WidgetStore.getUsageSnapshotJson(context) ?: ""),
        "agentsJson" to (WidgetStore.getAgentsSnapshotJson(context) ?: ""),
      )
    }

    AsyncFunction("requestPinWidget") { kindWire: String ->
      val context = requireContext()
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@AsyncFunction false
      val manager = AppWidgetManager.getInstance(context)
      if (!manager.isRequestPinAppWidgetSupported) return@AsyncFunction false
      val kind = WidgetKind.fromWire(kindWire)
      val receiver = WidgetStore.findWidgetReceivers(context, kind).firstOrNull()?.first
        ?: return@AsyncFunction false
      runCatching { manager.requestPinAppWidget(receiver, null, null) }.getOrDefault(false)
    }

    AsyncFunction("refreshWidget") { appWidgetId: Int, fallbackKind: String? ->
      val context = requireContext()
      val kind = if (!fallbackKind.isNullOrBlank()) {
        WidgetKind.fromWire(fallbackKind)
      } else {
        WidgetStore.resolveWidgetKind(context, appWidgetId)
      }
      WidgetUpdater.updateInstanceAsync(context, appWidgetId, kind)
    }

    AsyncFunction("refreshAllWidgets") {
      val context = requireContext()
      WidgetUpdater.updateAllAsync(context)
      HomeWidgetProvider.updateAll(context)
    }

    AsyncFunction("syncHomeWidgets") { json: String ->
      val context = requireContext()
      HomeWidgetStore.savePayload(context, json)
      HomeWidgetProvider.updateAll(context)
    }

    AsyncFunction("requestPinHomeWidget") { widgetKey: String ->
      val context = requireContext()
      HomeWidgetStore.requestPin(context, widgetKey)
    }

    AsyncFunction("readHomeWidgetEdits") {
      val context = requireContext()
      HomeWidgetStore.readEdits(context).toString()
    }

    AsyncFunction("removeHomeWidgetEdits") { keys: List<String>, revs: List<Double> ->
      val context = requireContext()
      HomeWidgetStore.removeEdits(context, keys, revs)
    }

    AsyncFunction("consumeHomeWidgetEdits") {
      val context = requireContext()
      HomeWidgetStore.consumeEdits(context)
    }

    AsyncFunction("getPinnedHomeWidgetKeys") {
      val context = requireContext()
      HomeWidgetStore.getPinnedKeys(context)
    }

    AsyncFunction("canPinHomeWidgets") {
      val context = requireContext()
      HomeWidgetStore.canPin(context)
    }

    AsyncFunction("consumePendingHomeWidgetActions") {
      HomeWidgetActionBus.consumePending()
    }
  }

  private fun requireContext(): Context =
    appContext.reactContext ?: throw IllegalStateException("React context is unavailable")
}
