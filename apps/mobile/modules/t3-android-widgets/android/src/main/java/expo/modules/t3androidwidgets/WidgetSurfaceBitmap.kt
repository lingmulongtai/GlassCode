package expo.modules.t3androidwidgets

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import androidx.core.graphics.ColorUtils
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * Renders compact, high-clarity ARGB bitmaps for Glance RemoteViews surfaces, progress rings,
 * and multi-account progress bars while staying well inside Binder's RemoteViews bitmap budget.
 */
object WidgetSurfaceBitmap {
  fun renderCardSurface(
    widthDp: Float,
    heightDp: Float,
    theme: ResolvedWidgetTheme,
  ): Bitmap {
    // Keep pixel area compact (<= ~320x260) so multiple widgets never trigger RemoteViews OOM.
    val scale = min(1.5f, 300f / max(widthDp, heightDp).coerceAtLeast(1f)).coerceAtLeast(1.0f)
    val w = (widthDp.coerceAtLeast(48f) * scale).roundToInt().coerceIn(64, 380)
    val h = (heightDp.coerceAtLeast(48f) * scale).roundToInt().coerceIn(64, 380)
    val radiusPx = (theme.cornerRadiusDp * scale).coerceIn(0f, min(w, h) / 2f)

    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val strokePx = if (theme.showBorder) max(1.5f, 1.15f * scale) else 0f
    val inset = strokePx / 2f
    val rect = RectF(inset, inset, w - inset, h - inset)

    val alphaInt = (theme.backgroundAlpha * 255f).roundToInt().coerceIn(0, 255)
    if (alphaInt > 0) {
      val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
      if (theme.isLiquidGlass) {
        val topTint = if (theme.isDark) {
          ColorUtils.blendARGB(0xFF000000.toInt() or theme.baseBackgroundRgb, 0xFFFFFFFF.toInt(), 0.14f)
        } else {
          ColorUtils.blendARGB(0xFF000000.toInt() or theme.baseBackgroundRgb, 0xFFFFFFFF.toInt(), 0.25f)
        }
        val mid = 0xFF000000.toInt() or theme.baseBackgroundRgb
        val bottom = if (theme.isDark) {
          ColorUtils.blendARGB(mid, 0xFF000000.toInt(), 0.22f)
        } else {
          ColorUtils.blendARGB(mid, 0xFFCBD5E1.toInt(), 0.18f)
        }
        fillPaint.shader = LinearGradient(
          0f,
          0f,
          w.toFloat(),
          h.toFloat(),
          intArrayOf(
            ColorUtils.setAlphaComponent(topTint, (alphaInt * 0.95f).roundToInt().coerceIn(0, 255)),
            ColorUtils.setAlphaComponent(mid, alphaInt),
            ColorUtils.setAlphaComponent(bottom, (alphaInt * 1.05f).roundToInt().coerceIn(0, 255)),
          ),
          floatArrayOf(0f, 0.45f, 1f),
          Shader.TileMode.CLAMP,
        )
      } else {
        fillPaint.color = (alphaInt shl 24) or theme.baseBackgroundRgb
      }
      canvas.drawRoundRect(rect, radiusPx, radiusPx, fillPaint)

      if (theme.isLiquidGlass) {
        val sheenPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          style = Paint.Style.FILL
          shader = LinearGradient(
            0f,
            0f,
            0f,
            h * 0.55f,
            intArrayOf(
              if (theme.isDark) 0x26FFFFFF else 0x52FFFFFF,
              0x00FFFFFF,
            ),
            floatArrayOf(0f, 1f),
            Shader.TileMode.CLAMP,
          )
        }
        canvas.drawRoundRect(rect, radiusPx, radiusPx, sheenPaint)
      }
    }

    if (theme.showBorder && strokePx > 0f) {
      val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = strokePx
        if (theme.isLiquidGlass) {
          val hi = if (theme.isDark) 0x6BFFFFFF else 0xB8FFFFFF.toInt()
          val lo = if (theme.isDark) 0x1AFFFFFF else 0x260F172A
          shader = LinearGradient(
            0f,
            0f,
            w.toFloat(),
            h.toFloat(),
            intArrayOf(hi, theme.borderArgb, lo),
            floatArrayOf(0f, 0.5f, 1f),
            Shader.TileMode.CLAMP,
          )
        } else {
          color = theme.borderArgb
        }
      }
      canvas.drawRoundRect(rect, radiusPx, radiusPx, borderPaint)
    }

    return bitmap
  }

  fun renderProgressRing(
    sizePx: Int,
    percent: Int,
    fillArgb: Int,
    trackArgb: Int,
    strokeRatio: Float = 0.14f,
  ): Bitmap {
    val dim = sizePx.coerceIn(48, 144)
    val bitmap = Bitmap.createBitmap(dim, dim, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val stroke = (dim * strokeRatio).coerceAtLeast(5f)
    val pad = stroke / 2f + 2f
    val oval = RectF(pad, pad, dim - pad, dim - pad)

    val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = stroke
      color = trackArgb
      strokeCap = Paint.Cap.ROUND
    }
    canvas.drawArc(oval, 0f, 360f, false, trackPaint)

    val sweep = (percent.coerceIn(0, 100) / 100f) * 360f
    if (sweep > 0.5f) {
      val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = stroke
        color = fillArgb
        strokeCap = Paint.Cap.ROUND
      }
      canvas.drawArc(oval, -90f, sweep, false, arcPaint)
    }

    return bitmap
  }

  fun renderUsageBar(
    widthPx: Int,
    heightPx: Int,
    percent: Int,
    fillArgb: Int,
    trackArgb: Int,
    paceLeftFraction: Float? = null,
    paceTickArgb: Int = 0xFFFFFFFF.toInt(),
  ): Bitmap {
    val w = widthPx.coerceIn(60, 360)
    val h = heightPx.coerceIn(10, 32)
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val radius = h / 2f

    val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = trackArgb
    }
    canvas.drawRoundRect(RectF(0f, 0f, w.toFloat(), h.toFloat()), radius, radius, trackPaint)

    val clamped = percent.coerceIn(0, 100)
    if (clamped > 0) {
      val fillW = max(h.toFloat(), (w * clamped) / 100f).coerceAtMost(w.toFloat())
      val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = fillArgb
      }
      canvas.drawRoundRect(RectF(0f, 0f, fillW, h.toFloat()), radius, radius, fillPaint)
    }

    if (paceLeftFraction != null && paceLeftFraction in 0.03f..0.97f) {
      val tickX = w * paceLeftFraction
      val tickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = paceTickArgb
      }
      val tickW = max(2.5f, h * 0.22f)
      canvas.drawRoundRect(
        RectF(tickX - tickW / 2f, 1f, tickX + tickW / 2f, h - 1f),
        tickW / 2f,
        tickW / 2f,
        tickPaint,
      )
    }

    return bitmap
  }
}
