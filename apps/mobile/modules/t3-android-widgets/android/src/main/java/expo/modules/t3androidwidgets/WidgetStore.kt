package expo.modules.t3androidwidgets

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import org.json.JSONArray
import org.json.JSONObject

object WidgetStore {
  private const val PREFS_NAME = "glasscode_android_widgets_v2"
  private const val KEY_USAGE_SNAPSHOT = "snapshot_usage"
  private const val KEY_AGENTS_SNAPSHOT = "snapshot_agents"
  private const val KEY_APP_SCHEME = "app_scheme"
  private const val KEY_APP_ACCENT = "app_accent_hex"
  private const val KEY_CONFIG_PREFIX = "widget_config_"
  private const val KEY_SIZE_W_PREFIX = "widget_width_dp_"
  private const val KEY_SIZE_H_PREFIX = "widget_height_dp_"
  private const val KEY_KIND_PREFIX = "widget_kind_"
  private const val KEY_REFRESHING_UNTIL_PREFIX = "widget_refreshing_until_"
  const val META_WIDGET_KIND = "com.glasscode.widgets.KIND"

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun saveUsageSnapshot(context: Context, json: String) {
    val merged = mergePreservingUsageSnapshot(getUsageSnapshotJson(context), json)
    prefs(context).edit().putString(KEY_USAGE_SNAPSHOT, merged).commit()
  }

  /**
   * Preserves last-known-good usage providers when the app cold-starts, opens widget settings
   * offline, or fails a background/headless refresh before remote environments reconnect.
   */
  internal fun mergePreservingUsageSnapshot(existingJson: String?, incomingJson: String): String {
    if (existingJson.isNullOrBlank()) return incomingJson
    return runCatching {
      val incoming = JSONObject(incomingJson)
      val incomingProviders = incoming.optJSONArray("providers")
      if (incomingProviders != null && incomingProviders.length() > 0) {
        return incomingJson
      }
      val existing = JSONObject(existingJson)
      val existingProviders = existing.optJSONArray("providers")
      if (existingProviders == null || existingProviders.length() == 0) {
        return incomingJson
      }
      val incomingText = incoming.optJSONObject("text")
      if (incomingText != null) {
        existing.put("text", incomingText)
      }
      val incomingTheme = incoming.optJSONObject("theme")
      if (incomingTheme != null) {
        existing.put("theme", incomingTheme)
      }
      existing.toString()
    }.getOrDefault(incomingJson)
  }

  fun getUsageSnapshotJson(context: Context): String? =
    prefs(context).getString(KEY_USAGE_SNAPSHOT, null)

  fun getUsageSnapshot(context: Context): UsageSnapshotData? =
    UsageSnapshotData.fromJson(getUsageSnapshotJson(context))

  fun saveAgentsSnapshot(context: Context, json: String) {
    prefs(context).edit().putString(KEY_AGENTS_SNAPSHOT, json).commit()
  }

  fun getAgentsSnapshotJson(context: Context): String? =
    prefs(context).getString(KEY_AGENTS_SNAPSHOT, null)

  fun getAgentsSnapshot(context: Context): AgentsSnapshotData? =
    AgentsSnapshotData.fromJson(getAgentsSnapshotJson(context))

  fun setAppContextInfo(context: Context, scheme: String, accentHex: String?) {
    prefs(context).edit().apply {
      if (scheme.isNotBlank()) putString(KEY_APP_SCHEME, scheme.trim())
      if (accentHex.isNullOrBlank()) remove(KEY_APP_ACCENT)
      else putString(KEY_APP_ACCENT, WidgetInstanceConfig.normalizeHex(accentHex, "#6E9BFF"))
    }.commit()
  }

  fun getAppScheme(context: Context): String {
    val stored = prefs(context).getString(KEY_APP_SCHEME, null)
    if (!stored.isNullOrBlank()) return stored
    val pkg = context.packageName
    return when {
      pkg.endsWith(".dev") -> "glasscode-dev"
      pkg.endsWith(".preview") -> "glasscode-preview"
      else -> "glasscode"
    }
  }

  fun getAppAccentHex(context: Context): String? =
    prefs(context).getString(KEY_APP_ACCENT, null)

  fun getWidgetConfig(context: Context, appWidgetId: Int, fallbackKind: WidgetKind): WidgetInstanceConfig {
    val raw = prefs(context).getString("$KEY_CONFIG_PREFIX$appWidgetId", null)
    return WidgetInstanceConfig.fromJson(raw, fallbackKind)
  }

  fun saveWidgetConfig(context: Context, appWidgetId: Int, configJson: String, fallbackKind: WidgetKind): WidgetInstanceConfig {
    val normalized = WidgetInstanceConfig.fromJson(configJson, fallbackKind)
    prefs(context).edit()
      .putString("$KEY_CONFIG_PREFIX$appWidgetId", normalized.toJsonString())
      .putString("$KEY_KIND_PREFIX$appWidgetId", normalized.kind.wire)
      .commit()
    return normalized
  }

  fun resetWidgetConfig(context: Context, appWidgetId: Int, kind: WidgetKind): WidgetInstanceConfig {
    val defaults = WidgetInstanceConfig.defaults(kind)
    prefs(context).edit()
      .remove("$KEY_CONFIG_PREFIX$appWidgetId")
      .putString("$KEY_KIND_PREFIX$appWidgetId", kind.wire)
      .commit()
    return defaults
  }

  fun recordWidgetMetrics(context: Context, appWidgetId: Int, kind: WidgetKind, widthDp: Int, heightDp: Int) {
    prefs(context).edit()
      .putString("$KEY_KIND_PREFIX$appWidgetId", kind.wire)
      .putInt("$KEY_SIZE_W_PREFIX$appWidgetId", widthDp.coerceAtLeast(40))
      .putInt("$KEY_SIZE_H_PREFIX$appWidgetId", heightDp.coerceAtLeast(40))
      .commit()
  }

  fun getStoredKind(context: Context, appWidgetId: Int): WidgetKind? {
    val raw = prefs(context).getString("$KEY_KIND_PREFIX$appWidgetId", null) ?: return null
    return WidgetKind.fromWire(raw)
  }

  fun markRefreshing(context: Context, appWidgetId: Int, durationMs: Long = 10_000L) {
    prefs(context).edit()
      .putLong("$KEY_REFRESHING_UNTIL_PREFIX$appWidgetId", System.currentTimeMillis() + durationMs)
      .commit()
  }

  fun clearRefreshing(context: Context, appWidgetId: Int? = null) {
    val p = prefs(context)
    val editor = p.edit()
    if (appWidgetId != null) {
      editor.remove("$KEY_REFRESHING_UNTIL_PREFIX$appWidgetId")
    } else {
      for (key in p.all.keys) {
        if (key.startsWith(KEY_REFRESHING_UNTIL_PREFIX)) editor.remove(key)
      }
    }
    editor.commit()
  }

  fun isRefreshing(context: Context, appWidgetId: Int, nowMs: Long = System.currentTimeMillis()): Boolean =
    prefs(context).getLong("$KEY_REFRESHING_UNTIL_PREFIX$appWidgetId", 0L) > nowMs

  fun deleteWidgetData(context: Context, appWidgetIds: IntArray) {
    val editor = prefs(context).edit()
    for (id in appWidgetIds) {
      editor.remove("$KEY_CONFIG_PREFIX$id")
      editor.remove("$KEY_SIZE_W_PREFIX$id")
      editor.remove("$KEY_SIZE_H_PREFIX$id")
      editor.remove("$KEY_KIND_PREFIX$id")
      editor.remove("$KEY_REFRESHING_UNTIL_PREFIX$id")
    }
    editor.commit()
  }

  /**
   * Resolves all widget provider receivers registered in this package (works even with applicationIdSuffix).
   */
  fun findWidgetReceivers(context: Context, kindFilter: WidgetKind? = null): List<Pair<ComponentName, WidgetKind>> {
    val intent = Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE).setPackage(context.packageName)
    val pm = context.packageManager
    val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.queryBroadcastReceivers(intent, PackageManager.ResolveInfoFlags.of(PackageManager.GET_META_DATA.toLong()))
    } else {
      @Suppress("DEPRECATION")
      pm.queryBroadcastReceivers(intent, PackageManager.GET_META_DATA)
    }

    return resolved.mapNotNull { info ->
      val activityInfo = info.activityInfo ?: return@mapNotNull null
      val metaKind = activityInfo.metaData?.getString(META_WIDGET_KIND) ?: return@mapNotNull null
      val kind = WidgetKind.fromWire(metaKind)
      if (kindFilter != null && kind != kindFilter) return@mapNotNull null
      ComponentName(context.packageName, activityInfo.name) to kind
    }
  }

  fun resolveWidgetKind(context: Context, appWidgetId: Int): WidgetKind {
    val manager = AppWidgetManager.getInstance(context)
    val info = runCatching { manager.getAppWidgetInfo(appWidgetId) }.getOrNull()
    val providerName = info?.provider?.className
    if (providerName != null) {
      val match = findWidgetReceivers(context).firstOrNull { it.first.className == providerName }
      if (match != null) return match.second
      if (providerName.contains("Usage", ignoreCase = true)) return WidgetKind.USAGE
      if (providerName.contains("Agent", ignoreCase = true)) return WidgetKind.AGENTS
    }
    return getStoredKind(context, appWidgetId) ?: WidgetKind.AGENTS
  }

  fun readWidgetSizeDp(context: Context, appWidgetId: Int, fallbackKind: WidgetKind): Pair<Int, Int> {
    val storedW = prefs(context).getInt("$KEY_SIZE_W_PREFIX$appWidgetId", 0)
    val storedH = prefs(context).getInt("$KEY_SIZE_H_PREFIX$appWidgetId", 0)
    val options: Bundle? = runCatching {
      AppWidgetManager.getInstance(context).getAppWidgetOptions(appWidgetId)
    }.getOrNull()
    if (options != null) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        @Suppress("DEPRECATION")
        val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)
        val first = sizes?.firstOrNull()
        if (first != null && first.width >= 40f && first.height >= 40f) {
          return first.width.toInt() to first.height.toInt()
        }
      }
      val minW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0)
      val maxH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 0)
      val minH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0)
      val h = if (minH >= 40) minH else maxH
      if (minW >= 40 && h >= 40) {
        return minW to h
      }
    }
    if (storedW >= 40 && storedH >= 40) return storedW to storedH
    return if (fallbackKind == WidgetKind.USAGE) 320 to 162 else 320 to 162
  }

  fun getAllPlacedWidgetIds(context: Context): List<Pair<Int, WidgetKind>> {
    val manager = AppWidgetManager.getInstance(context)
    val out = mutableListOf<Pair<Int, WidgetKind>>()
    for ((component, kind) in findWidgetReceivers(context)) {
      val ids = runCatching { manager.getAppWidgetIds(component) }.getOrDefault(IntArray(0))
      for (id in ids) {
        out.add(id to kind)
      }
    }
    return out
  }

  fun listPlacedWidgetsJson(context: Context): String {
    val array = JSONArray()
    for ((appWidgetId, kind) in getAllPlacedWidgetIds(context)) {
      val (w, h) = readWidgetSizeDp(context, appWidgetId, kind)
      val cfg = getWidgetConfig(context, appWidgetId, kind)
      array.put(
        JSONObject().apply {
          put("appWidgetId", appWidgetId)
          put("kind", kind.wire)
          put("widthDp", w)
          put("heightDp", h)
          put("configJson", cfg.toJsonString())
        },
      )
    }
    return array.toString()
  }
}
