package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.state.PreferencesGlanceStateDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

object WidgetEvents {
  @Volatile
  private var refreshListener: ((kind: String, appWidgetId: Int) -> Unit)? = null

  fun setRefreshListener(listener: ((kind: String, appWidgetId: Int) -> Unit)?) {
    refreshListener = listener
  }

  fun notifyRefreshRequested(kind: String, appWidgetId: Int): Boolean {
    val listener = refreshListener ?: return false
    listener(kind, appWidgetId)
    return true
  }
}

object WidgetUpdater {
  val REVISION_KEY = longPreferencesKey("glasscode_widget_rev")
  private val scope = CoroutineScope(Dispatchers.Default + SupervisorJob())

  fun updateAllOfKindAsync(context: Context, kind: WidgetKind) {
    val appContext = context.applicationContext
    scope.launch {
      updateAllOfKind(appContext, kind)
    }
  }

  fun updateAllAsync(context: Context) {
    val appContext = context.applicationContext
    scope.launch {
      updateAllOfKind(appContext, WidgetKind.USAGE)
      updateAllOfKind(appContext, WidgetKind.AGENTS)
    }
  }

  fun updateInstanceAsync(context: Context, appWidgetId: Int, fallbackKind: WidgetKind? = null) {
    val appContext = context.applicationContext
    scope.launch {
      updateInstance(appContext, appWidgetId, fallbackKind)
    }
  }

  suspend fun updateAllOfKind(context: Context, kind: WidgetKind) {
    val manager = GlanceAppWidgetManager(context)
    val widget = when (kind) {
      WidgetKind.USAGE -> GlassCodeUsageGlanceWidget()
      WidgetKind.AGENTS -> GlassCodeAgentsGlanceWidget()
    }
    val ids = runCatching {
      when (kind) {
        WidgetKind.USAGE -> manager.getGlanceIds(GlassCodeUsageGlanceWidget::class.java)
        WidgetKind.AGENTS -> manager.getGlanceIds(GlassCodeAgentsGlanceWidget::class.java)
      }
    }.getOrDefault(emptyList())
    for (glanceId in ids) {
      bumpRevision(context, glanceId)
      runCatching { widget.update(context, glanceId) }
    }
  }

  suspend fun updateInstance(context: Context, appWidgetId: Int, fallbackKind: WidgetKind? = null) {
    if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return
    val kind = fallbackKind ?: WidgetStore.resolveWidgetKind(context, appWidgetId)
    val manager = GlanceAppWidgetManager(context)
    val glanceId = runCatching { manager.getGlanceIdBy(appWidgetId) }.getOrNull() ?: return
    val widget = when (kind) {
      WidgetKind.USAGE -> GlassCodeUsageGlanceWidget()
      WidgetKind.AGENTS -> GlassCodeAgentsGlanceWidget()
    }
    bumpRevision(context, glanceId)
    runCatching { widget.update(context, glanceId) }
  }

  // Bumping PreferencesGlanceState forces warm Glance sessions to recompose immediately on rapid edits.
  private suspend fun bumpRevision(context: Context, glanceId: GlanceId) {
    runCatching {
      updateAppWidgetState(context, PreferencesGlanceStateDefinition, glanceId) { prefs ->
        prefs.toMutablePreferences().apply {
          this[REVISION_KEY] = System.nanoTime()
        }
      }
    }
  }
}

object WidgetDeepLinks {
  fun openAppAction(context: Context, url: String?): Action {
    val scheme = WidgetStore.getAppScheme(context)
    val targetUrl = url?.takeIf { it.isNotBlank() } ?: "$scheme://"
    val intent = buildOpenIntent(context, targetUrl)
    return actionStartActivity(intent)
  }

  fun buildOpenIntent(context: Context, url: String?): Intent {
    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val intent = if (launchIntent != null) {
      Intent(launchIntent)
    } else {
      Intent(Intent.ACTION_VIEW).setPackage(context.packageName)
    }
    if (!url.isNullOrBlank()) {
      intent.action = Intent.ACTION_VIEW
      intent.removeCategory(Intent.CATEGORY_LAUNCHER)
      intent.data = Uri.parse(url)
    }
    intent.setPackage(context.packageName)
    intent.addFlags(
      Intent.FLAG_ACTIVITY_NEW_TASK or
        Intent.FLAG_ACTIVITY_CLEAR_TOP or
        Intent.FLAG_ACTIVITY_SINGLE_TOP,
    )
    return intent
  }
}

class RefreshWidgetAction : ActionCallback {
  override suspend fun onAction(
    context: Context,
    glanceId: GlanceId,
    parameters: ActionParameters,
  ) {
    val appContext = context.applicationContext
    val kindWire = parameters[PARAM_KIND] ?: WidgetKind.USAGE.wire
    val kind = WidgetKind.fromWire(kindWire)
    val appWidgetId = runCatching {
      GlanceAppWidgetManager(appContext).getAppWidgetId(glanceId)
    }.getOrDefault(AppWidgetManager.INVALID_APPWIDGET_ID)

    if (appWidgetId != AppWidgetManager.INVALID_APPWIDGET_ID) {
      WidgetStore.markRefreshing(appContext, appWidgetId, durationMs = 6_000L)
      WidgetUpdater.updateInstance(appContext, appWidgetId, kind)
    }

    val handledInProcess = WidgetEvents.notifyRefreshRequested(kind.wire, appWidgetId)
    if (!handledInProcess) {
      tryStartHeadlessRefresh(appContext, kind.wire, appWidgetId)
    }
    WidgetRefreshWorker.enqueueImmediate(appContext, kind, appWidgetId)
  }

  private fun tryStartHeadlessRefresh(context: Context, kind: String, appWidgetId: Int) {
    val serviceIntent = Intent(context, WidgetHeadlessRefreshService::class.java)
      .putExtra(WidgetHeadlessRefreshService.EXTRA_KIND, kind)
      .putExtra(WidgetHeadlessRefreshService.EXTRA_WIDGET_ID, appWidgetId)
    // Android 12+ may restrict background service starts in strict Doze/OEM modes; fail gracefully.
    runCatching {
      context.startService(serviceIntent)
    }
  }

  companion object {
    val PARAM_KIND = ActionParameters.Key<String>("widget_kind")

    fun action(kind: WidgetKind): Action = actionRunCallback<RefreshWidgetAction>(
      actionParametersOf(PARAM_KIND to kind.wire),
    )
  }
}
