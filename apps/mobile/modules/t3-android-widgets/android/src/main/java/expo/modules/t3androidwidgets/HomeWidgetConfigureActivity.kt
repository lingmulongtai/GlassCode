package expo.modules.t3androidwidgets

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.view.WindowCompat

/** Lets the user pick which agent-made widget a placed Home Screen widget displays. */
class HomeWidgetConfigureActivity : Activity() {
  private var widgetId = AppWidgetManager.INVALID_APPWIDGET_ID

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    widgetId = intent?.extras?.getInt(
      AppWidgetManager.EXTRA_APPWIDGET_ID,
      AppWidgetManager.INVALID_APPWIDGET_ID,
    ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
    if (widgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
      finish()
      return
    }
    // Backing out still places the widget, showing the newest agent widget. Before Android 12 the
    // host skips the first onUpdate for a configured widget, so draw it here.
    HomeWidgetProvider.update(this, AppWidgetManager.getInstance(this), widgetId)
    setResult(RESULT_OK, resultIntent())

    val payload = HomeWidgetStore.readPayload(this)
    val widgets = HomeWidgetStore.widgets(payload)
    val isDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
      Configuration.UI_MODE_NIGHT_YES
    val bgColor = if (isDark) Color.parseColor("#080D18") else Color.parseColor("#F3F7FE")
    val cardColor = if (isDark) Color.parseColor("#141C2E") else Color.parseColor("#FFFFFF")
    val borderColor = if (isDark) Color.parseColor("#2BFFFFFF") else Color.parseColor("#1A0F172A")
    val fgColor = if (isDark) Color.parseColor("#F8FAFC") else Color.parseColor("#111827")
    val secondaryColor = if (isDark) Color.parseColor("#94A3B8") else Color.parseColor("#475569")

    val horizontalPad = dp(20)
    val verticalPad = dp(24)
    val list = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(horizontalPad, verticalPad, horizontalPad, verticalPad)
    }
    list.addView(
      label(
        HomeWidgetStore.text(payload, "chooseWidget")
          ?: getString(R.string.glasscode_home_widget_choose),
        20f,
        fgColor,
        bold = true,
      ).apply {
        setPadding(0, 0, 0, dp(16))
      },
    )
    if (widgets.isEmpty()) {
      list.addView(
        label(
          HomeWidgetStore.text(payload, "empty") ?: getString(R.string.glasscode_home_widget_empty),
          15f,
          secondaryColor,
        ),
      )
    }
    for (widget in widgets) {
      val key = widget.optString("key")
      val rowBackground = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(16).toFloat()
        setColor(cardColor)
        setStroke(dp(1), borderColor)
      }
      val row = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(14))
        background = rowBackground
        isClickable = true
        setOnClickListener { choose(key) }
        layoutParams = LinearLayout.LayoutParams(
          ViewGroup.LayoutParams.MATCH_PARENT,
          ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply {
          bottomMargin = dp(10)
        }
      }
      row.addView(label(widget.optString("title"), 16f, fgColor, bold = true))
      val environment = widget.optString("environmentLabel")
      if (environment.isNotBlank()) {
        row.addView(label(environment, 13f, secondaryColor))
      }
      list.addView(row)
    }
    val scroll = ScrollView(this).apply {
      setBackgroundColor(bgColor)
      isFillViewport = true
      clipToPadding = false
      addView(list)
    }
    scroll.setOnApplyWindowInsetsListener { _, insets ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val bars = insets.getInsets(
          WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
        )
        list.setPadding(
          horizontalPad + bars.left,
          verticalPad + bars.top,
          horizontalPad + bars.right,
          verticalPad + bars.bottom,
        )
      } else {
        @Suppress("DEPRECATION")
        list.setPadding(
          horizontalPad + insets.systemWindowInsetLeft,
          verticalPad + insets.systemWindowInsetTop,
          horizontalPad + insets.systemWindowInsetRight,
          verticalPad + insets.systemWindowInsetBottom,
        )
      }
      insets
    }
    setContentView(scroll)
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !isDark
      isAppearanceLightNavigationBars = !isDark
    }
    scroll.requestApplyInsets()
  }

  private fun choose(key: String) {
    HomeWidgetStore.setSelection(this, widgetId, key)
    HomeWidgetProvider.update(this, AppWidgetManager.getInstance(this), widgetId)
    setResult(RESULT_OK, resultIntent())
    finish()
  }

  private fun resultIntent() =
    Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)

  private fun label(text: String, size: Float, color: Int, bold: Boolean = false) =
    TextView(this).apply {
      this.text = text
      setTextColor(color)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, size)
      if (bold) {
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, 0, 0, dp(4))
      }
      layoutParams = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
    }

  private fun dp(value: Int) =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics)
      .toInt()
}
