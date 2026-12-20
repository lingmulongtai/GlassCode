package expo.modules.t3androidwidgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

/**
 * Persists agent-authored Home Screen widget snapshots, per-instance widget selections, and
 * pending interactive checklist/counter taps until React Native reconciles them with the server.
 */
object HomeWidgetStore {
  private const val PREFS_NAME = "glasscode_home_widgets_v1"
  private const val KEY_PAYLOAD = "home_widgets_payload"
  private const val KEY_EDITS = "home_widgets_edits"
  private const val KEY_SELECTION_PREFIX = "selection_"
  const val EXTRA_PINNED_WIDGET_KEY = "expo.modules.t3androidwidgets.PINNED_WIDGET_KEY"

  private val editsLock = Any()
  private val pinRequestSeq = AtomicInteger(1000)

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun savePayload(context: Context, json: String) {
    prefs(context).edit().putString(KEY_PAYLOAD, json).commit()
  }

  fun readPayload(context: Context): JSONObject? =
    prefs(context).getString(KEY_PAYLOAD, null)?.let { raw ->
      runCatching { JSONObject(raw) }.getOrNull()
    }

  fun widgets(payload: JSONObject?): List<JSONObject> {
    val array = payload?.optJSONArray("widgets") ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
      .filter { it.optString("key").isNotBlank() }
  }

  fun text(payload: JSONObject?, key: String): String? =
    payload?.optJSONObject("text")?.optString(key)?.takeIf { it.isNotBlank() }

  fun getSelection(context: Context, appWidgetId: Int): String? =
    prefs(context).getString("$KEY_SELECTION_PREFIX$appWidgetId", null)?.takeIf { it.isNotBlank() }

  fun setSelection(context: Context, appWidgetId: Int, widgetKey: String) {
    prefs(context).edit().putString("$KEY_SELECTION_PREFIX$appWidgetId", widgetKey).commit()
  }

  fun removeSelections(context: Context, appWidgetIds: IntArray) {
    val editor = prefs(context).edit()
    for (widgetId in appWidgetIds) {
      editor.remove("$KEY_SELECTION_PREFIX$widgetId")
    }
    editor.commit()
  }

  fun readEdits(context: Context): JSONObject = synchronized(editsLock) {
    prefs(context).getString(KEY_EDITS, null)
      ?.let { runCatching { JSONObject(it) }.getOrNull() }
      ?: JSONObject()
  }

  fun updateEdits(context: Context, change: (JSONObject) -> Unit) = synchronized(editsLock) {
    val p = prefs(context)
    val edits = p.getString(KEY_EDITS, null)
      ?.let { runCatching { JSONObject(it) }.getOrNull() }
      ?: JSONObject()
    change(edits)
    p.edit().putString(KEY_EDITS, edits.toString()).commit()
  }

  fun removeEdits(context: Context, keys: List<String>, revs: List<Double>) = synchronized(editsLock) {
    val p = prefs(context)
    val edits = p.getString(KEY_EDITS, null)
      ?.let { runCatching { JSONObject(it) }.getOrNull() }
      ?: return@synchronized
    var changed = false
    keys.forEachIndexed { index, key ->
      val stored = edits.optJSONObject(key)?.optDouble("rev", 0.0) ?: return@forEachIndexed
      if (stored == revs.getOrNull(index)) {
        edits.remove(key)
        changed = true
      }
    }
    if (changed) {
      p.edit().putString(KEY_EDITS, edits.toString()).commit()
    }
  }

  fun consumeEdits(context: Context): String = synchronized(editsLock) {
    val p = prefs(context)
    val raw = p.getString(KEY_EDITS, null) ?: "{}"
    p.edit().remove(KEY_EDITS).commit()
    raw
  }

  fun canPin(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    val manager = AppWidgetManager.getInstance(context)
    return runCatching { manager.isRequestPinAppWidgetSupported }.getOrDefault(false)
  }

  fun requestPin(context: Context, widgetKey: String): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    val manager = AppWidgetManager.getInstance(context)
    if (!runCatching { manager.isRequestPinAppWidgetSupported }.getOrDefault(false)) return false
    val provider = ComponentName(context, HomeWidgetProvider::class.java)
    val pinnedIntent = Intent(context, HomeWidgetPinnedReceiver::class.java)
      .putExtra(EXTRA_PINNED_WIDGET_KEY, widgetKey)
    // Mutable so the launcher can attach EXTRA_APPWIDGET_ID; explicit so only our receiver gets it.
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
    val callback = PendingIntent.getBroadcast(
      context,
      pinRequestSeq.incrementAndGet(),
      pinnedIntent,
      flags,
    )
    return runCatching { manager.requestPinAppWidget(provider, null, callback) }.getOrDefault(false)
  }

  fun getPinnedKeys(context: Context): List<String> {
    val manager = AppWidgetManager.getInstance(context)
    val provider = ComponentName(context, HomeWidgetProvider::class.java)
    val ids = runCatching { manager.getAppWidgetIds(provider) }.getOrDefault(IntArray(0))
    if (ids.isEmpty()) return emptyList()
    val payload = readPayload(context)
    val fallbackKey = widgets(payload).maxByOrNull { it.optString("updatedAt") }?.optString("key")
    val keys = LinkedHashSet<String>()
    for (widgetId in ids) {
      val selected = getSelection(context, widgetId) ?: fallbackKey
      if (!selected.isNullOrBlank()) {
        keys.add(selected)
      }
    }
    return keys.toList()
  }
}

/**
 * In-process queue forwarding widget button actions (`sendMessage` / `runScheduledTask`) to JS
 * without losing taps triggered during cold launch.
 */
object HomeWidgetActionBus {
  private val lock = Any()
  private var listener: ((envelopeJson: String) -> Unit)? = null
  private val pending = mutableListOf<String>()

  fun emit(requestJson: String) {
    val request = runCatching { JSONObject(requestJson) }.getOrNull() ?: return
    val envelope = JSONObject()
      .put("id", UUID.randomUUID().toString())
      .put("request", request)
      .toString()
    val target = synchronized(lock) {
      val current = listener
      if (current == null) {
        pending.add(envelope)
        null
      } else {
        current
      }
    }
    target?.invoke(envelope)
  }

  fun setListener(next: ((envelopeJson: String) -> Unit)?) {
    val queued = synchronized(lock) {
      listener = next
      if (next == null || pending.isEmpty()) emptyList()
      else pending.toList().also { pending.clear() }
    }
    if (next != null) {
      for (envelope in queued) next(envelope)
    }
  }

  fun consumePending(): List<String> = synchronized(lock) {
    if (pending.isEmpty()) emptyList()
    else pending.toList().also { pending.clear() }
  }
}
