package expo.modules.t3androidwidgets

import android.app.WallpaperManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color as AndroidColor
import android.os.Build
import androidx.compose.ui.graphics.Color
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils

data class ResolvedWidgetTheme(
  val isDark: Boolean,
  val baseBackgroundRgb: Int,
  val backgroundAlpha: Float,
  val foregroundArgb: Int,
  val secondaryArgb: Int,
  val accentArgb: Int,
  val trackArgb: Int,
  val borderArgb: Int,
  val cornerRadiusDp: Float,
  val isLiquidGlass: Boolean,
  val showBorder: Boolean,
) {
  val foregroundColor: Color get() = Color(foregroundArgb)
  val secondaryColor: Color get() = Color(secondaryArgb)
  val accentColor: Color get() = Color(accentArgb)
  val dangerColor: Color get() = Color(if (isDark) 0xFFFF8A84.toInt() else 0xFFDC2626.toInt())
  val amberDotColor: Color get() = Color(if (isDark) 0xFFFBBF24.toInt() else 0xFFD97706.toInt())
  val amberBgColor: Color get() = Color(if (isDark) 0x3DFBBF24 else 0x26D97706)
  val blueDotColor: Color get() = Color(if (isDark) 0xFF60A5FA.toInt() else 0xFF2563EB.toInt())
  val blueBgColor: Color get() = Color(if (isDark) 0x3860A5FA else 0x222563EB)
  val redDotColor: Color get() = Color(if (isDark) 0xFFF87171.toInt() else 0xFFDC2626.toInt())
  val redBgColor: Color get() = Color(if (isDark) 0x38F87171 else 0x22DC2626)
  val greenDotColor: Color get() = Color(if (isDark) 0xFF34D399.toInt() else 0xFF059669.toInt())
  val greenBgColor: Color get() = Color(if (isDark) 0x3334D399 else 0x22059669)
}

object WidgetColors {
  fun resolve(context: Context, look: WidgetLookConfig): ResolvedWidgetTheme {
    val systemDark =
      (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES
    val isDark = when (look.colorScheme) {
      "dark" -> true
      "light" -> false
      else -> systemDark
    }

    val baseBg = when (look.backgroundMode) {
      "solid" -> parseHexRgb(look.backgroundColor, if (isDark) 0x141C2E else 0xF5F7FC)
      "dynamic" -> resolveDynamicSurfaceRgb(context, isDark)
      "wallpaperTint" -> resolveWallpaperTintedSurfaceRgb(context, isDark)
      else -> if (isDark) 0x121A2C else 0xF5F7FC
    }

    val fgArgb = if (look.textColorMode == "custom") {
      parseHexArgb(look.textColor, if (isDark) 0xFFFFFFFF.toInt() else 0xFF111827.toInt())
    } else {
      if (isDark) 0xFFFFFFFF.toInt() else 0xFF111827.toInt()
    }

    val secArgb = if (look.textColorMode == "custom") {
      ColorUtils.setAlphaComponent(fgArgb, 184)
    } else {
      if (isDark) 0xC2E2E8F0.toInt() else 0xB81E293B.toInt()
    }

    val accentArgb = when (look.accentColorMode) {
      "custom" -> parseHexArgb(look.accentColor, if (isDark) 0xFF6E9BFF.toInt() else 0xFF2F6BFF.toInt())
      "dynamic" -> resolveDynamicAccentArgb(context, isDark)
      else -> parseHexArgb(
        WidgetStore.getAppAccentHex(context),
        if (isDark) 0xFF6E9BFF.toInt() else 0xFF2F6BFF.toInt(),
      )
    }

    val trackArgb = if (isDark) 0x29FFFFFF else 0x1F0F172A
    val isLiquidGlass = look.stylePreset == "liquidGlass"
    val borderAlpha = when {
      !look.showBorder -> 0
      isLiquidGlass && isDark -> 74
      isLiquidGlass && !isDark -> 124
      isDark -> 44
      else -> 36
    }
    val borderBase = if (isDark) 0xFFFFFF else 0x0F172A
    val borderArgb = (borderAlpha shl 24) or borderBase

    val radiusDp = when (look.cornerMode) {
      "square" -> 4f
      "custom" -> look.cornerRadiusDp.coerceIn(0, 36).toFloat()
      else -> 24f
    }

    return ResolvedWidgetTheme(
      isDark = isDark,
      baseBackgroundRgb = baseBg and 0xFFFFFF,
      backgroundAlpha = look.backgroundOpacity.coerceIn(0, 100) / 100f,
      foregroundArgb = fgArgb,
      secondaryArgb = secArgb,
      accentArgb = accentArgb,
      trackArgb = trackArgb,
      borderArgb = borderArgb,
      cornerRadiusDp = radiusDp,
      isLiquidGlass = isLiquidGlass,
      showBorder = look.showBorder,
    )
  }

  fun parseHexArgb(hex: String?, fallback: Int): Int {
    if (hex.isNullOrBlank()) return fallback
    return runCatching {
      val cleaned = if (hex.startsWith("#")) hex else "#$hex"
      AndroidColor.parseColor(cleaned)
    }.getOrDefault(fallback)
  }

  private fun parseHexRgb(hex: String?, fallbackRgb: Int): Int =
    parseHexArgb(hex, 0xFF000000.toInt() or fallbackRgb) and 0xFFFFFF

  private fun resolveDynamicSurfaceRgb(context: Context, isDark: Boolean): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val resId = if (isDark) android.R.color.system_neutral1_900 else android.R.color.system_neutral1_50
      return runCatching { ContextCompat.getColor(context, resId) and 0xFFFFFF }
        .getOrDefault(if (isDark) 0x1C1F2A else 0xEEF2FA)
    }
    return if (isDark) 0x1C1F2A else 0xEEF2FA
  }

  private fun resolveDynamicAccentArgb(context: Context, isDark: Boolean): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val resId = if (isDark) android.R.color.system_accent1_200 else android.R.color.system_accent1_600
      return runCatching { ContextCompat.getColor(context, resId) }
        .getOrDefault(if (isDark) 0xFF93C5FD.toInt() else 0xFF2563EB.toInt())
    }
    return if (isDark) 0xFF93C5FD.toInt() else 0xFF2563EB.toInt()
  }

  private fun resolveWallpaperTintedSurfaceRgb(context: Context, isDark: Boolean): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      val wpColor = runCatching {
        WallpaperManager.getInstance(context)
          .getWallpaperColors(WallpaperManager.FLAG_SYSTEM)
          ?.primaryColor
          ?.toArgb()
      }.getOrNull()
      if (wpColor != null) {
        val anchor = if (isDark) 0xFF0B1120.toInt() else 0xFFF4F7FC.toInt()
        val blended = ColorUtils.blendARGB(anchor, wpColor, if (isDark) 0.32f else 0.22f)
        return blended and 0xFFFFFF
      }
    }
    return resolveDynamicSurfaceRgb(context, isDark)
  }
}
