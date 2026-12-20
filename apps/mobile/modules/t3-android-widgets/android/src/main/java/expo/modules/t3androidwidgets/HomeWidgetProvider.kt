package expo.modules.t3androidwidgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import org.json.JSONArray
import org.json.JSONObject

/** Draws an agent-made widget (packages/contracts/src/homeWidget.ts) from the synced snapshot. */
class HomeWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (widgetId in appWidgetIds) {
      update(context, appWidgetManager, widgetId)
    }
  }

  override fun onDeleted(context: Context, appWidgetIds: IntArray) {
    HomeWidgetStore.removeSelections(context, appWidgetIds)
  }

  companion object {
    private const val MAX_ELEMENT_VIEWS = 12
    private const val MAX_LIST_ITEMS = 8

    /** A counter's pending value when it was tapped under the same label. */
    fun counterEdit(counters: JSONObject?, element: Int, label: String): Long? =
      counters?.optJSONObject("$element")
        ?.takeIf { it.optString("label") == label && it.has("value") }
        ?.optLong("value")

    fun updateAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      val ids = runCatching {
        manager.getAppWidgetIds(ComponentName(context, HomeWidgetProvider::class.java))
      }.getOrDefault(IntArray(0))
      for (id in ids) {
        update(context, manager, id)
      }
    }

    fun update(context: Context, manager: AppWidgetManager, widgetId: Int) {
      val views = RemoteViews(context.packageName, R.layout.widget_home)
      val payload = HomeWidgetStore.readPayload(context)
      val colors = Palette.from(context, payload?.optJSONObject("theme"))

      val fillColor = Color.argb(
        if (colors.isDark) 216 else 238,
        Color.red(colors.background),
        Color.green(colors.background),
        Color.blue(colors.background),
      )
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        views.setColorStateList(
          R.id.home_widget_bg_fill,
          "setBackgroundTintList",
          ColorStateList.valueOf(fillColor),
        )
      } else {
        views.setInt(
          R.id.home_widget_bg_fill,
          "setBackgroundResource",
          if (colors.isDark) R.drawable.widget_home_card_fill else R.drawable.widget_home_card_fill_light,
        )
      }
      views.setInt(
        R.id.home_widget_bg_rim,
        "setBackgroundResource",
        if (colors.isDark) R.drawable.widget_home_card_rim else R.drawable.widget_home_card_rim_light,
      )

      val all = HomeWidgetStore.widgets(payload)
      val selectedKey = HomeWidgetStore.getSelection(context, widgetId)
      val widget = if (selectedKey != null) {
        all.firstOrNull { it.optString("key") == selectedKey }
      } else {
        all.maxByOrNull { it.optString("updatedAt") }
      }

      views.removeAllViews(R.id.home_widget_elements)
      if (widget == null) {
        val message = when {
          selectedKey != null && payload != null ->
            HomeWidgetStore.text(payload, "deleted")
              ?: context.getString(R.string.glasscode_home_widget_deleted)
          else ->
            HomeWidgetStore.text(payload, "empty")
              ?: context.getString(R.string.glasscode_home_widget_empty)
        }
        views.setViewVisibility(R.id.home_widget_title, View.GONE)
        views.setViewVisibility(R.id.home_widget_elements, View.GONE)
        views.setViewVisibility(R.id.home_widget_message, View.VISIBLE)
        views.setTextViewText(R.id.home_widget_message, message)
        views.setTextColor(R.id.home_widget_message, colors.secondary)
        // Android 8-11 can't reconfigure a placed widget, so a deleted choice opens the chooser.
        views.setOnClickPendingIntent(
          R.id.home_widget_root,
          if (selectedKey != null) chooser(context, widgetId) else openApp(context, widgetId, null),
        )
        manager.updateAppWidget(widgetId, views)
        return
      }

      views.setViewVisibility(R.id.home_widget_message, View.GONE)
      views.setViewVisibility(R.id.home_widget_elements, View.VISIBLE)
      views.setViewVisibility(R.id.home_widget_title, View.VISIBLE)
      views.setTextViewText(R.id.home_widget_title, widget.optString("title"))
      views.setTextColor(R.id.home_widget_title, colors.secondary)

      val elements = widget.optJSONArray("elements") ?: JSONArray()
      val target = Target.of(context, widgetId, widget)
      var budget = MAX_ELEMENT_VIEWS
      for (i in 0 until elements.length()) {
        if (budget <= 0) break
        val element = elements.optJSONObject(i) ?: continue
        when (element.optString("type")) {
          "list" -> {
            val items = element.optJSONArray("items") ?: continue
            for (j in 0 until minOf(items.length(), MAX_LIST_ITEMS)) {
              if (budget <= 0) break
              val item = items.optJSONObject(j) ?: continue
              val toggle = if (element.optBoolean("toggleable")) i to j else null
              views.addView(R.id.home_widget_elements, listItem(context, item, colors, target, toggle))
              budget--
            }
          }
          "row" -> {
            val cells = element.optJSONArray("items") ?: continue
            val row = RemoteViews(context.packageName, R.layout.widget_home_row)
            var added = 0
            for (j in 0 until minOf(cells.length(), 4)) {
              val view = cells.optJSONObject(j)?.let { leaf(context, it, colors, target, "$i.$j") }
                ?: continue
              val cell = RemoteViews(context.packageName, R.layout.widget_home_cell)
              cell.addView(R.id.home_cell, view)
              row.addView(R.id.home_row, cell)
              added++
            }
            if (added > 0) {
              views.addView(R.id.home_widget_elements, row)
              budget--
            }
          }
          "counter" -> {
            views.addView(R.id.home_widget_elements, counter(context, element, colors, target, i))
            budget--
          }
          else -> {
            val view = leaf(context, element, colors, target, "$i") ?: continue
            views.addView(R.id.home_widget_elements, view)
            budget--
          }
        }
      }

      views.setOnClickPendingIntent(
        R.id.home_widget_root,
        openApp(context, widgetId, widget.optString("link").takeIf { it.isNotBlank() }),
      )
      manager.updateAppWidget(widgetId, views)
    }

    private fun leaf(
      context: Context,
      element: JSONObject,
      colors: Palette,
      target: Target,
      path: String,
    ): RemoteViews? =
      when (element.optString("type")) {
        "text" -> textView(context, element, colors)
        "gauge" -> gauge(context, element, colors)
        "button" -> button(context, element, colors, target, path)
        else -> null
      }

    private fun button(
      context: Context,
      element: JSONObject,
      colors: Palette,
      target: Target,
      path: String,
    ): RemoteViews {
      val view = RemoteViews(context.packageName, R.layout.widget_home_button)
      view.setTextViewText(R.id.home_button, element.optString("label"))
      val action = element.optJSONObject("action")
      val pending = action?.let { buttonIntent(context, it, target, path) }
      val tint = colors.tone(element.optString("tone", "accent"))
      view.setTextColor(R.id.home_button, if (pending != null) tint else colors.secondary)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        view.setColorStateList(
          R.id.home_button,
          "setBackgroundTintList",
          ColorStateList.valueOf(Color.argb(46, Color.red(tint), Color.green(tint), Color.blue(tint))),
        )
      }
      if (pending != null) view.setOnClickPendingIntent(R.id.home_button, pending)
      return view
    }

    /** Null when the action cannot run here, such as a prompt on a widget with no thread. */
    private fun buttonIntent(
      context: Context,
      action: JSONObject,
      target: Target,
      path: String,
    ): PendingIntent? {
      val requestCode = "${target.widgetId}:button:$path".hashCode()
      return when (action.optString("type")) {
        "url" -> {
          val uri = parseSafeHttpsUri(action.optString("url")) ?: return null
          PendingIntent.getActivity(
            context,
            requestCode,
            Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
          )
        }
        "prompt" -> {
          val threadId = target.threadId ?: return null
          val environmentId = target.environmentId ?: return null
          val text = action.optString("text").takeIf { it.isNotBlank() } ?: return null
          HomeWidgetActionActivity.pendingIntent(
            context,
            requestCode,
            JSONObject()
              .put("action", "sendMessage")
              .put("environmentId", environmentId)
              .put("threadId", threadId)
              .put("text", text),
          )
        }
        "runTask" -> {
          val environmentId = target.environmentId ?: return null
          val taskId = action.optString("scheduledTaskId").takeIf { it.isNotBlank() } ?: return null
          HomeWidgetActionActivity.pendingIntent(
            context,
            requestCode,
            JSONObject()
              .put("action", "runScheduledTask")
              .put("environmentId", environmentId)
              .put("taskId", taskId),
          )
        }
        else -> null
      }
    }

    private fun counter(
      context: Context,
      element: JSONObject,
      colors: Palette,
      target: Target,
      index: Int,
    ): RemoteViews {
      val view = RemoteViews(context.packageName, R.layout.widget_home_counter)
      val stored = element.optLong("value", 0L)
      val label = element.optString("label")
      val value = target.counterValue(index, label, stored)
      val step = element.optLong("step", 1L).coerceAtLeast(1L)
      view.setTextViewText(R.id.home_counter_label, label)
      view.setTextColor(R.id.home_counter_label, colors.secondary)
      view.setTextViewText(R.id.home_counter_value, value.toString())
      view.setTextColor(R.id.home_counter_value, colors.tone(element.optString("tone", "primary")))
      view.setTextColor(R.id.home_counter_minus, colors.foreground)
      view.setTextColor(R.id.home_counter_plus, colors.foreground)
      view.setOnClickPendingIntent(
        R.id.home_counter_minus,
        HomeWidgetEditReceiver.counterIntent(context, target, index, label, stored, -step),
      )
      view.setOnClickPendingIntent(
        R.id.home_counter_plus,
        HomeWidgetEditReceiver.counterIntent(context, target, index, label, stored, step),
      )
      return view
    }

    private fun textView(context: Context, element: JSONObject, colors: Palette): RemoteViews {
      val style = element.optString("style", "body")
      val strong = style == "title" || style == "metric"
      val view = RemoteViews(
        context.packageName,
        if (strong) R.layout.widget_home_text_strong else R.layout.widget_home_text,
      )
      val size = when (style) {
        "metric" -> 26f
        "title" -> 15f
        "caption" -> 11f
        else -> 13f
      }
      val defaultTone = if (style == "caption") "secondary" else "primary"
      view.setTextViewText(R.id.home_text, element.optString("text"))
      view.setTextViewTextSize(R.id.home_text, TypedValue.COMPLEX_UNIT_SP, size)
      view.setTextColor(R.id.home_text, colors.tone(element.optString("tone", defaultTone)))
      return view
    }

    private fun gauge(context: Context, element: JSONObject, colors: Palette): RemoteViews {
      val view = RemoteViews(context.packageName, R.layout.widget_home_gauge)
      val value = element.optDouble("value", 0.0).let { if (it.isNaN()) 0.0 else it }
        .coerceIn(0.0, 1.0)
      val tint = colors.tone(element.optString("tone", "accent"))
      view.setTextViewText(R.id.home_gauge_label, element.optString("label"))
      view.setTextColor(R.id.home_gauge_label, colors.secondary)
      val valueText = element.optString("valueText").takeIf { it.isNotBlank() }
        ?: "${Math.round(value * 100)}%"
      view.setTextViewText(R.id.home_gauge_value, valueText)
      view.setTextColor(R.id.home_gauge_value, colors.foreground)
      view.setProgressBar(R.id.home_gauge_progress, 1000, Math.round(value * 1000).toInt(), false)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        view.setColorStateList(
          R.id.home_gauge_progress,
          "setProgressTintList",
          ColorStateList.valueOf(tint),
        )
      }
      return view
    }

    private fun listItem(
      context: Context,
      item: JSONObject,
      colors: Palette,
      target: Target,
      toggle: Pair<Int, Int>?,
    ): RemoteViews {
      val view = RemoteViews(context.packageName, R.layout.widget_home_list_item)
      val text = item.optString("text")
      val stored = if (item.has("done")) item.optBoolean("done") else null
      val done = if (toggle != null) {
        target.itemDone(toggle.first, toggle.second, text, stored ?: false)
      } else {
        stored
      }
      if (toggle != null) {
        view.setOnClickPendingIntent(
          R.id.home_item_root,
          HomeWidgetEditReceiver.toggleIntent(
            context,
            target,
            toggle.first,
            toggle.second,
            text,
            done != true,
          ),
        )
      }
      if (done != null) {
        view.setViewVisibility(R.id.home_item_check, View.VISIBLE)
        view.setTextViewText(R.id.home_item_check, if (done) "☑" else "☐")
        view.setTextColor(R.id.home_item_check, if (done) colors.secondary else colors.foreground)
      }
      view.setTextViewText(R.id.home_item_text, text)
      view.setTextColor(R.id.home_item_text, if (done == true) colors.secondary else colors.foreground)
      val detail = item.optString("detail").takeIf { it.isNotBlank() }
      if (detail != null) {
        view.setViewVisibility(R.id.home_item_detail, View.VISIBLE)
        view.setTextViewText(R.id.home_item_detail, detail)
        view.setTextColor(R.id.home_item_detail, colors.secondary)
      }
      return view
    }

    private fun chooser(context: Context, widgetId: Int): PendingIntent =
      PendingIntent.getActivity(
        context,
        widgetId + 30_000,
        Intent(context, HomeWidgetConfigureActivity::class.java)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    fun parseSafeHttpsUri(raw: String?): Uri? {
      if (raw.isNullOrBlank() || raw.any(Char::isWhitespace)) return null
      val uri = runCatching { Uri.parse(raw) }.getOrNull() ?: return null
      return uri.takeIf { it.scheme.equals("https", ignoreCase = true) && !it.host.isNullOrBlank() }
    }

    private fun openApp(context: Context, widgetId: Int, link: String?): PendingIntent {
      val scheme = WidgetStore.getAppScheme(context)
      val url = if (link != null && link.startsWith("/") && !link.startsWith("//")) {
        "$scheme://${link.removePrefix("/")}"
      } else {
        "$scheme://"
      }
      val intent = WidgetDeepLinks.buildOpenIntent(context, url)
      return PendingIntent.getActivity(
        context,
        widgetId + 20_000,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    }
  }

  /** The placed widget's entry, with taps the app has not synced yet. */
  class Target(
    val widgetId: Int,
    val key: String,
    val environmentId: String?,
    val threadId: String?,
    private val edits: JSONObject?,
  ) {
    fun itemDone(element: Int, item: Int, text: String, stored: Boolean): Boolean =
      edits?.optJSONObject("items")?.optJSONObject("$element.$item")
        ?.takeIf { it.optString("text") == text && it.has("done") }
        ?.optBoolean("done")
        ?: stored

    fun counterValue(element: Int, label: String, stored: Long): Long =
      counterEdit(edits?.optJSONObject("counters"), element, label) ?: stored

    companion object {
      fun of(context: Context, widgetId: Int, widget: JSONObject): Target {
        val key = widget.optString("key")
        return Target(
          widgetId = widgetId,
          key = key,
          environmentId = widget.optString("environmentId").takeIf { it.isNotBlank() },
          threadId = widget.optString("threadId").takeIf { it.isNotBlank() },
          edits = HomeWidgetStore.readEdits(context).optJSONObject(key),
        )
      }
    }
  }

  class Palette(
    val background: Int,
    val foreground: Int,
    val secondary: Int,
    private val accent: Int,
    private val danger: Int,
    val isDark: Boolean,
  ) {
    fun tone(name: String): Int = when (name) {
      "secondary" -> secondary
      "danger" -> danger
      "accent" -> accent
      "success" -> Color.parseColor(if (isDark) "#34D399" else "#059669")
      "warning" -> Color.parseColor(if (isDark) "#FBBF24" else "#D97706")
      else -> foreground
    }

    companion object {
      fun from(context: Context, theme: JSONObject?): Palette {
        val night = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
          Configuration.UI_MODE_NIGHT_YES
        val appearance = when (theme?.optString("mode", "auto")) {
          "light" -> "light"
          "dark" -> "dark"
          else -> if (night) "dark" else "light"
        }
        val palette = theme?.optJSONObject(appearance)
        val isDark = appearance == "dark"
        val defaultAccent = WidgetStore.getAppAccentHex(context)
          ?: if (isDark) "#6E9BFF" else "#2F6BFF"
        val background = parse(palette?.optString("background"), if (isDark) "#121A2C" else "#F5F7FC")
        val foreground = parse(palette?.optString("foreground"), if (isDark) "#F8FAFC" else "#111827")
        val rawSecondary = parse(palette?.optString("secondary"), if (isDark) "#B0BCD0" else "#475569")
        val secondary = if (rawSecondary == foreground) {
          Color.argb(180, Color.red(foreground), Color.green(foreground), Color.blue(foreground))
        } else {
          rawSecondary
        }
        return Palette(
          background = background,
          foreground = foreground,
          secondary = secondary,
          accent = parse(defaultAccent, if (isDark) "#6E9BFF" else "#2F6BFF"),
          danger = parse(palette?.optString("danger"), if (isDark) "#F87171" else "#DC2626"),
          isDark = isDark,
        )
      }

      private fun parse(hex: String?, fallback: String): Int {
        if (!hex.isNullOrBlank()) runCatching { return Color.parseColor(hex) }
        return Color.parseColor(fallback)
      }
    }
  }
}
