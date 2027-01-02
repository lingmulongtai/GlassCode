package expo.modules.t3liquidglass

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Exact 1:1 Kotlin port of Glass-HQ/liquid-glass (`optics/recipe.ts` & `optics/color.ts`),
 * derived from Apple's private QuartzCore `glassBackground` filter on iOS 26/27.
 *
 * All geometric lengths are in dp (equivalent to iOS points / CSS pixels).
 */
enum class QuartzCoreGlassMode {
  REGULAR,
  CLEAR,
  LIFTED_LENS,
  LIFTED_KNOB,
  LIFTED_THUMB,
}

data class QuartzCoreRecipe(
  val innerAmount: Float,
  val innerHeight: Float,
  val outerAmount: Float,
  val outerHeight: Float,
  val outerOpacity: Float,
  val preBlurDp: Float,
  val fillBlurDp: Float,
  val fillDarken: Float,
  val fillLighten: Float,
  val fillNormal: Float,
  val faceWhite: Float,
  val faceBlack: Float,
  val faceSaturation: Float,
  val faceVeil: Float,
  val maxLuma: Float,
  val bleed: Float,
  val bleedBlurDp: Float,
  val bleedOpacity: Float,
  val bleedWhite: Float,
  val bleedBlack: Float,
  val bleedSaturation: Float,
  val bleedDarkens: Float,
  val ovalization: Float,
  val ringWidth: Float,
  val ringBlur: Float,
  val ringOffset: Float,
  val ringOpacity: Float,
  val rimAmount: Float,
  val rimHeight: Float,
  val rimSpread: Float,
  val rimOffset: Float,
  val rimBias: Float,
  val highlight: Float,
  val highlightSpread: Float,
  val highlightSaturation: Float,
  val highlightGain: Float,
  val highlightLift: Float,
  val fringe: Float,
  val fringeBand: Float,
) {
  /** Residual disk radius in dp for fillBlur after the RenderEffect pre-blur pass. */
  fun fillDiskRadiusDp(appliedPreBlurDp: Float = preBlurDp): Float {
    if (fillNormal <= 0.001f || fillBlurDp <= 0.01f) return 0f
    val residualSq = fillBlurDp * fillBlurDp - appliedPreBlurDp * appliedPreBlurDp
    return if (residualSq > 0.25f) sqrt(residualSq) else 0f
  }

  /** Soft sample radius in dp for large-card edge color bleed. */
  fun bleedDiskRadiusDp(appliedPreBlurDp: Float = preBlurDp): Float {
    if (bleedOpacity <= 0.001f || bleedBlurDp <= 0.01f) return 0f
    val target = min(bleedBlurDp * 0.30f, 22f)
    val residualSq = target * target - appliedPreBlurDp * appliedPreBlurDp
    return if (residualSq > 0.25f) sqrt(residualSq) else 0f
  }
}

private const val PI_F = PI.toFloat()
private val LUMA_WEIGHTS = floatArrayOf(0.2126f, 0.7152f, 0.0722f)

private fun clamp01(value: Float): Float =
  if (value.isFinite()) value.coerceIn(0f, 1f) else 0f

private fun lerpF(a: Float, b: Float, t: Float): Float = a + (b - a) * t

private fun rimParams(density: Float): Triple<Float, Float, Float> {
  val safeDensity = density.coerceAtLeast(0.5f)
  val pixel = 1f / safeDensity
  return if (pixel < 0.5f) {
    Triple(1.6f * pixel, -1.6f * pixel, -0.30f)
  } else {
    Triple(pixel, -pixel, -0.25f)
  }
}

private fun highlightSpreadRad(sideDp: Float): Float =
  lerpF(58f * PI_F / 180f, 64f * PI_F / 180f, clamp01((sideDp - 96f) / 96f))

// Keep 1-line through 3-line list cards (<= 128dp short edge) on the small-glass tier so
// wrapping a title never darkens the card or splits pre-blurred wallpaper cache entries.
private fun largeGlassFactor(sideDp: Float): Float =
  clamp01((sideDp - 128f) / 112f)

fun quartzCoreRegular(sideDp: Float, dark: Boolean, density: Float): QuartzCoreRecipe {
  val side = sideDp.coerceAtLeast(1f)
  val large = largeGlassFactor(side)
  val (rimH, rimOff, rimBias) = rimParams(density)
  return QuartzCoreRecipe(
    innerAmount = -min(side * 0.5f, 60f),
    innerHeight = min(side * 0.25f, 20f).coerceAtLeast(1f),
    outerAmount = max(16f, side * 0.25f),
    outerHeight = max(16f, side * 0.20f),
    outerOpacity = 0.6f,
    // Subtle hardware Gaussian pre-blur (1.8dp small -> 3.2dp large) satisfies Nyquist sampling
    // for the 24-tap fillBlur Vogel disk over fine 2px text without softening outer bevel edges.
    preBlurDp = lerpF(1.8f, 3.2f, large),
    fillBlurDp = 6.5f,
    fillDarken = if (dark) 0.9f else 0f,
    fillLighten = if (dark) 0f else 0.9f,
    fillNormal = 0.5f,
    faceWhite = if (dark) 1.125f else 1.03f,
    faceBlack = if (dark) 0.125f else 0.40f,
    faceSaturation = if (dark) 1.3f else 1.2f,
    faceVeil = if (dark) 0f else 0.20f,
    maxLuma = if (dark) lerpF(0.46f, 0.35f, large) else 0.94f,
    bleed = 0.35f * side,
    bleedBlurDp = if (large > 0f) min(0.35f * side, 160f) else 0f,
    bleedOpacity = (if (dark) 0.8f else 0.5f) * large,
    bleedWhite = if (dark) 0.5f else 1f,
    bleedBlack = if (dark) 0.125f else 0.9f,
    bleedSaturation = if (dark) 1f else 1.2f,
    bleedDarkens = if (dark) 0f else 1f,
    ovalization = 0.5f * large,
    ringWidth = 4f,
    ringBlur = 5f,
    ringOffset = 8f,
    ringOpacity = 0.06f,
    rimAmount = 0.4f,
    rimHeight = rimH,
    rimSpread = if (dark) (5f * PI_F / 12f) else (106f * PI_F / 180f),
    rimOffset = rimOff,
    rimBias = rimBias,
    highlight = if (dark) 0.92f else 0.96f,
    highlightSpread = highlightSpreadRad(side),
    highlightSaturation = if (dark) 1.22f else 1.1765f,
    highlightGain = if (dark) 0.88f else 0.9118f,
    highlightLift = if (dark) 0.105f else 0.1471f,
    fringe = 0f,
    fringeBand = 1f,
  )
}

fun quartzCoreClear(sideDp: Float, density: Float, dark: Boolean = false): QuartzCoreRecipe {
  val side = sideDp.coerceAtLeast(1f)
  val large = largeGlassFactor(side)
  val (rimH, rimOff, rimBias) = rimParams(density)
  return QuartzCoreRecipe(
    innerAmount = -min(0.65f * side, 60f),
    innerHeight = min(0.36f * side, 20f).coerceAtLeast(1f),
    outerAmount = 0.20f * side,
    outerHeight = (0.125f * side).coerceAtLeast(1f),
    outerOpacity = 0f,
    preBlurDp = 0.75f,
    fillBlurDp = 0f,
    fillDarken = 0f,
    fillLighten = 0f,
    fillNormal = 0f,
    // Dark-mode Clear preserves razor-crisp crystal refraction while compressing blinding bright
    // photo highlights so white labels and icons stay readable without adding frost blur.
    faceWhite = if (dark) 0.92f else 1.05f,
    faceBlack = if (dark) 0.02f else 0.10f,
    faceSaturation = if (dark) 1.12f else 1.06f,
    faceVeil = 0f,
    maxLuma = if (dark) lerpF(0.54f, 0.42f, large) else 0.95f,
    bleed = 0f,
    bleedBlurDp = 0f,
    bleedOpacity = 0f,
    bleedWhite = 1f,
    bleedBlack = 0f,
    bleedSaturation = 1f,
    bleedDarkens = 0f,
    ovalization = 0f,
    ringWidth = 0f,
    ringBlur = 1f,
    ringOffset = 8f,
    ringOpacity = 0f,
    rimAmount = 0.4f,
    rimHeight = rimH,
    rimSpread = 5f * PI_F / 12f,
    rimOffset = rimOff,
    rimBias = rimBias,
    highlight = if (dark) 0.96f else 0.98f,
    highlightSpread = highlightSpreadRad(side),
    highlightSaturation = if (dark) 1.28f else 1.3333f,
    highlightGain = if (dark) 1.12f else 1.2667f,
    highlightLift = if (dark) 0.135f else 0.20f,
    fringe = 0f,
    fringeBand = 1f,
  )
}

fun quartzCoreLifted(
  sideDp: Float,
  mode: QuartzCoreGlassMode,
  dark: Boolean,
  density: Float,
): QuartzCoreRecipe {
  val side = sideDp.coerceAtLeast(1f)
  val knob = mode != QuartzCoreGlassMode.LIFTED_LENS
  val (_, _, rimBias) = rimParams(density)
  val safeDensity = density.coerceAtLeast(0.5f)
  return QuartzCoreRecipe(
    innerAmount = -min((if (knob) 0.30f else 0.15f) * side, 60f),
    innerHeight = min((if (knob) 0.18f else 0.10f) * side, 20f).coerceAtLeast(1f),
    outerAmount = 0f,
    outerHeight = 1f,
    outerOpacity = 0f,
    preBlurDp = 0f,
    fillBlurDp = 0f,
    fillDarken = 0f,
    fillLighten = 0f,
    fillNormal = 0f,
    faceWhite = 1f,
    faceBlack = if (knob) 0.10f else 0f,
    faceSaturation = 1f,
    faceVeil = 0f,
    maxLuma = 1f,
    bleed = 0f,
    bleedBlurDp = 0f,
    bleedOpacity = 0f,
    bleedWhite = 1f,
    bleedBlack = 0f,
    bleedSaturation = 1f,
    bleedDarkens = if (dark) 0f else 1f,
    ovalization = 0f,
    ringWidth = 0f,
    ringBlur = 1f,
    ringOffset = 8f,
    // In QuartzCore `lifted`, ringMask = 0 draws outside the lens (contact shadow, handled by View shadow).
    ringOpacity = 0f,
    rimAmount = 0.5f,
    rimHeight = 1f,
    rimSpread = 2f * PI_F / 3f,
    rimOffset = -2f / safeDensity,
    rimBias = rimBias,
    highlight = 1f,
    highlightSpread = highlightSpreadRad(side),
    highlightSaturation = if (dark) 1.22f else 1.1765f,
    highlightGain = if (dark) 0.92f else 0.95f,
    highlightLift = if (dark) 0.125f else 0.1471f,
    fringe = if (knob) 0f else side / 19f,
    fringeBand = 14f,
  )
}

fun mixQuartzCoreRecipes(a: QuartzCoreRecipe, b: QuartzCoreRecipe, amount: Float): QuartzCoreRecipe {
  val t = clamp01(amount)
  if (t <= 0.0001f) return a
  if (t >= 0.9999f) return b
  return QuartzCoreRecipe(
    innerAmount = lerpF(a.innerAmount, b.innerAmount, t),
    innerHeight = lerpF(a.innerHeight, b.innerHeight, t),
    outerAmount = lerpF(a.outerAmount, b.outerAmount, t),
    outerHeight = lerpF(a.outerHeight, b.outerHeight, t),
    outerOpacity = lerpF(a.outerOpacity, b.outerOpacity, t),
    preBlurDp = lerpF(a.preBlurDp, b.preBlurDp, t),
    fillBlurDp = lerpF(a.fillBlurDp, b.fillBlurDp, t),
    fillDarken = lerpF(a.fillDarken, b.fillDarken, t),
    fillLighten = lerpF(a.fillLighten, b.fillLighten, t),
    fillNormal = lerpF(a.fillNormal, b.fillNormal, t),
    faceWhite = lerpF(a.faceWhite, b.faceWhite, t),
    faceBlack = lerpF(a.faceBlack, b.faceBlack, t),
    faceSaturation = lerpF(a.faceSaturation, b.faceSaturation, t),
    faceVeil = lerpF(a.faceVeil, b.faceVeil, t),
    maxLuma = lerpF(a.maxLuma, b.maxLuma, t),
    bleed = lerpF(a.bleed, b.bleed, t),
    bleedBlurDp = lerpF(a.bleedBlurDp, b.bleedBlurDp, t),
    bleedOpacity = lerpF(a.bleedOpacity, b.bleedOpacity, t),
    bleedWhite = lerpF(a.bleedWhite, b.bleedWhite, t),
    bleedBlack = lerpF(a.bleedBlack, b.bleedBlack, t),
    bleedSaturation = lerpF(a.bleedSaturation, b.bleedSaturation, t),
    bleedDarkens = lerpF(a.bleedDarkens, b.bleedDarkens, t),
    ovalization = lerpF(a.ovalization, b.ovalization, t),
    ringWidth = lerpF(a.ringWidth, b.ringWidth, t),
    ringBlur = lerpF(a.ringBlur, b.ringBlur, t),
    ringOffset = lerpF(a.ringOffset, b.ringOffset, t),
    ringOpacity = lerpF(a.ringOpacity, b.ringOpacity, t),
    rimAmount = lerpF(a.rimAmount, b.rimAmount, t),
    rimHeight = lerpF(a.rimHeight, b.rimHeight, t),
    rimSpread = lerpF(a.rimSpread, b.rimSpread, t),
    rimOffset = lerpF(a.rimOffset, b.rimOffset, t),
    rimBias = lerpF(a.rimBias, b.rimBias, t),
    highlight = lerpF(a.highlight, b.highlight, t),
    highlightSpread = lerpF(a.highlightSpread, b.highlightSpread, t),
    highlightSaturation = lerpF(a.highlightSaturation, b.highlightSaturation, t),
    highlightGain = lerpF(a.highlightGain, b.highlightGain, t),
    highlightLift = lerpF(a.highlightLift, b.highlightLift, t),
    fringe = lerpF(a.fringe, b.fringe, t),
    fringeBand = lerpF(a.fringeBand, b.fringeBand, t),
  )
}

fun resolveQuartzCoreRecipe(
  sideDp: Float,
  dark: Boolean,
  density: Float,
  clarity: Float,
  mode: QuartzCoreGlassMode = QuartzCoreGlassMode.REGULAR,
): QuartzCoreRecipe = when (mode) {
  QuartzCoreGlassMode.CLEAR -> quartzCoreClear(sideDp, density, dark)
  QuartzCoreGlassMode.REGULAR -> {
    val c = clamp01(clarity)
    when {
      c <= 0.001f -> quartzCoreRegular(sideDp, dark, density)
      c >= 0.999f -> quartzCoreClear(sideDp, density, dark)
      else -> mixQuartzCoreRecipes(
        quartzCoreRegular(sideDp, dark, density),
        quartzCoreClear(sideDp, density, dark),
        c,
      )
    }
  }
  QuartzCoreGlassMode.LIFTED_LENS,
  QuartzCoreGlassMode.LIFTED_KNOB,
  QuartzCoreGlassMode.LIFTED_THUMB,
  -> quartzCoreLifted(sideDp, mode, dark, density)
}

/** Exact port of `color.ts` `toneMatrix`: 3 rows of (r, g, b, bias). */
fun quartzCoreToneMatrix(
  white: Float,
  black: Float,
  saturation: Float,
  veil: Float,
): FloatArray {
  val keep = 1f - veil
  val matrix = FloatArray(12)
  for (row in 0 until 3) {
    for (col in 0 until 3) {
      val diag = if (row == col) saturation else 0f
      matrix[row * 4 + col] = keep * (LUMA_WEIGHTS[col] * (white - black - saturation) + diag)
    }
    matrix[row * 4 + 3] = keep * black + veil
  }
  return matrix
}

private fun hslShifted(color: FloatArray, vividness: Float, lightness: Float): FloatArray {
  val high = max(color[0], max(color[1], color[2]))
  val low = min(color[0], min(color[1], color[2]))
  val light = (high + low) * 0.5f
  val chroma = high - low
  fun range(at: Float) = 1f - abs(2f * at - 1f)
  val goal = light * lightness
  val scale = (vividness * range(goal)) / max(range(light), 1e-6f)
  return FloatArray(3) { i ->
    goal + if (chroma > 0f) (color[i] - light) * scale else 0f
  }
}

/** Exact port of `color.ts` `tintMatrix`: 3 rows of (r, g, b, bias). */
fun quartzCoreTintMatrix(red: Float, green: Float, blue: Float, dark: Boolean): FloatArray {
  val color = floatArrayOf(clamp01(red), clamp01(green), clamp01(blue))
  val high = max(color[0], max(color[1], color[2]))
  val low = min(color[0], min(color[1], color[2]))
  val matrix = FloatArray(12)
  if (high - low < 1f / 512f) {
    val white = max(high + (1f - high) * 0.8f, 1f / 256f)
    val black = min(high * 0.2f, 255f / 256f)
    for (row in 0 until 3) {
      matrix[row * 5] = 0.25f / white / (1f - black)
      matrix[row * 4 + 3] = ((0.75f * high) / white + 1f - 1f / white) / (1f - black)
    }
    return matrix
  }
  val from = 0.15f
  val to = if (dark) 0.75f else 1f
  val deep = if (dark) {
    color
  } else {
    hslShifted(color, 1.2f, 0.6f).also { arr ->
      for (i in 0 until 3) arr[i] = arr[i].coerceIn(0f, 1f)
    }
  }
  val pale = if (dark) hslShifted(color, 0.95f, 1.1f) else color
  for (row in 0 until 3) {
    val slope = (pale[row] - deep[row]) / (to - from)
    for (col in 0 until 3) {
      matrix[row * 4 + col] = slope * LUMA_WEIGHTS[col]
    }
    matrix[row * 4 + 3] = deep[row] - slope * from
  }
  return matrix
}

/**
 * Distinguishes intentional chromatic button tints (e.g. Apple blue Submit, red Stop, accent pills)
 * from legacy neutral dark/white gray tint overlays, so neutral glass stays pure QuartzCore tone.
 */
fun isChromaticGlassTint(argb: Int): Boolean {
  val alpha = ((argb ushr 24) and 0xFF) / 255f
  if (alpha < 0.20f) return false
  val r = ((argb ushr 16) and 0xFF) / 255f
  val g = ((argb ushr 8) and 0xFF) / 255f
  val b = (argb and 0xFF) / 255f
  val chroma = max(r, max(g, b)) - min(r, min(g, b))
  return chroma >= 0.18f
}

/**
 * Resolves the QuartzCore `tintAmount` for a chromatic tint color (0 for neutral grays/blacks/whites,
 * 1.0 for opaque/strong chromatic CTA tints like Apple blue Submit or red Stop, proportional for pills).
 */
fun resolveChromaticGlassTintAmount(argb: Int): Float {
  if (!isChromaticGlassTint(argb)) return 0f
  val alpha = ((argb ushr 24) and 0xFF) / 255f
  return if (alpha >= 0.72f) 1f else (alpha * 1.18f).coerceIn(0f, 1f)
}
