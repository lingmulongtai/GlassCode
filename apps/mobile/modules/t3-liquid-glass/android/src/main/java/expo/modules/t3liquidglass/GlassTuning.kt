package expo.modules.t3liquidglass

import org.json.JSONObject
import kotlin.math.roundToInt
import kotlin.math.roundToLong

enum class GlassSurfaceGroup {
  CONTAINERS,
  HEADER,
  NAVIGATION,
  CONTROLS;

  companion object {
    fun fromKey(key: String?): GlassSurfaceGroup = when (key?.lowercase()) {
      "header" -> HEADER
      "navigation", "tabbar", "tabs" -> NAVIGATION
      "controls", "control" -> CONTROLS
      else -> CONTAINERS
    }
  }
}

enum class GlassParameter(val min: Float, val max: Float) {
  FROST(0f, 40f),
  BEND(0f, 2f),
  DISPERSION(0f, 1f),
  RIM(0f, 1f),
  SHINE(0f, 1f),
  SATURATION(0f, 2f),
  TINT(0f, 1f),
  REACH(0.25f, 2f),
}

object AppAnimationSpeed {
  const val DEFAULT = 1f
  const val MIN = 0.25f
  const val MAX = 3f
  const val MIN_COMPENSATED = 0.05f
  const val MAX_COMPENSATED = 6f

  fun normalize(value: Float): Float =
    if (value.isFinite()) value.coerceIn(MIN, MAX) else DEFAULT

  fun normalizeSystemDurationScale(value: Float): Float =
    if (value.isFinite() && value > 0f) value.coerceIn(0.05f, 10f) else 1f

  /**
   * Compensates for Android Developer Options' global animator duration scale so Jetpack Compose
   * animations run at `appSpeed` in real wall-clock time regardless of OS scale.
   */
  fun compensateSystemScale(appSpeed: Float, systemDurationScale: Float): Float {
    val normalizedApp = normalize(appSpeed)
    val scale = normalizeSystemDurationScale(systemDurationScale)
    return (normalizedApp * scale).coerceIn(MIN_COMPENSATED, MAX_COMPENSATED)
  }

  fun durationScale(speed: Float): Float = 1f / normalize(speed)

  fun durationMillis(base: Long, speed: Float): Long =
    (base * durationScale(speed)).roundToLong()

  fun compensatedDurationMillis(base: Long, appSpeed: Float, systemDurationScale: Float): Long =
    (base / compensateSystemScale(appSpeed, systemDurationScale)).roundToLong().coerceAtLeast(16L)

  fun stiffness(base: Float, speed: Float): Float {
    val s = normalize(speed)
    return base * s * s
  }

  fun compensatedStiffness(base: Float, appSpeed: Float, systemDurationScale: Float): Float {
    val s = compensateSystemScale(appSpeed, systemDurationScale)
    return base * s * s
  }

  fun compensatedVelocity(velocity: Float, systemDurationScale: Float): Float {
    if (!velocity.isFinite()) return 0f
    return velocity * normalizeSystemDurationScale(systemDurationScale)
  }
}

/** Null keeps each component's base material, including pressed/resting transitions. */
data class GlassTuning(
  val frost: Float? = null,
  val bend: Float? = null,
  val dispersion: Float? = null,
  val rim: Float? = null,
  val shine: Float? = null,
  val saturation: Float? = null,
  val tint: Float? = null,
  val reach: Float? = null,
) {
  private val isAlreadyNormalized: Boolean =
    isParamNormalized(frost, GlassParameter.FROST) &&
      isParamNormalized(bend, GlassParameter.BEND) &&
      isParamNormalized(dispersion, GlassParameter.DISPERSION) &&
      isParamNormalized(rim, GlassParameter.RIM) &&
      isParamNormalized(shine, GlassParameter.SHINE) &&
      isParamNormalized(saturation, GlassParameter.SATURATION) &&
      isParamNormalized(tint, GlassParameter.TINT) &&
      isParamNormalized(reach, GlassParameter.REACH)

  fun value(parameter: GlassParameter): Float? = when (parameter) {
    GlassParameter.FROST -> frost
    GlassParameter.BEND -> bend
    GlassParameter.DISPERSION -> dispersion
    GlassParameter.RIM -> rim
    GlassParameter.SHINE -> shine
    GlassParameter.SATURATION -> saturation
    GlassParameter.TINT -> tint
    GlassParameter.REACH -> reach
  }

  fun withValue(parameter: GlassParameter, value: Float?): GlassTuning {
    val safe = sanitizeParam(value, parameter)
    return when (parameter) {
      GlassParameter.FROST -> copy(frost = safe)
      GlassParameter.BEND -> copy(bend = safe)
      GlassParameter.DISPERSION -> copy(dispersion = safe)
      GlassParameter.RIM -> copy(rim = safe)
      GlassParameter.SHINE -> copy(shine = safe)
      GlassParameter.SATURATION -> copy(saturation = safe)
      GlassParameter.TINT -> copy(tint = safe)
      GlassParameter.REACH -> copy(reach = safe)
    }
  }

  fun normalized(): GlassTuning {
    if (isAlreadyNormalized) return this
    return GlassTuning(
      frost = sanitizeParam(frost, GlassParameter.FROST),
      bend = sanitizeParam(bend, GlassParameter.BEND),
      dispersion = sanitizeParam(dispersion, GlassParameter.DISPERSION),
      rim = sanitizeParam(rim, GlassParameter.RIM),
      shine = sanitizeParam(shine, GlassParameter.SHINE),
      saturation = sanitizeParam(saturation, GlassParameter.SATURATION),
      tint = sanitizeParam(tint, GlassParameter.TINT),
      reach = sanitizeParam(reach, GlassParameter.REACH),
    )
  }

  fun resolve(base: GlassMaterial): GlassMaterial {
    val safeFrost = if (isAlreadyNormalized) frost else sanitizeParam(frost, GlassParameter.FROST)
    val safeBend = if (isAlreadyNormalized) bend else sanitizeParam(bend, GlassParameter.BEND)
    val safeDispersion = if (isAlreadyNormalized) dispersion else sanitizeParam(dispersion, GlassParameter.DISPERSION)
    val safeRim = if (isAlreadyNormalized) rim else sanitizeParam(rim, GlassParameter.RIM)
    val safeShine = if (isAlreadyNormalized) shine else sanitizeParam(shine, GlassParameter.SHINE)
    val safeSaturation = if (isAlreadyNormalized) saturation else sanitizeParam(saturation, GlassParameter.SATURATION)
    val safeTint = if (isAlreadyNormalized) tint else sanitizeParam(tint, GlassParameter.TINT)
    val safeReach = if (isAlreadyNormalized) reach else sanitizeParam(reach, GlassParameter.REACH)
    val effectiveBaseBend = if (safeBend != null && base.bend <= 0.02f) 0.24f else base.bend
    return GlassMaterial(
      frost = safeFrost ?: base.frost,
      bend = effectiveBaseBend * (safeBend ?: 1f),
      dispersion = safeDispersion ?: base.dispersion,
      rim = safeRim ?: base.rim,
      shine = safeShine ?: base.shine,
      saturation = safeSaturation ?: base.saturation,
      tint = safeTint ?: base.tint,
      reach = base.reach * (safeReach ?: 1f),
    )
  }

  companion object {
    private fun isParamNormalized(value: Float?, parameter: GlassParameter): Boolean =
      value == null || (value.isFinite() && value >= parameter.min && value <= parameter.max)

    private fun sanitizeParam(value: Float?, parameter: GlassParameter): Float? =
      value?.takeIf { it.isFinite() }?.coerceIn(parameter.min, parameter.max)

    fun fromJson(obj: JSONObject?): GlassTuning {
      if (obj == null) return GlassTuning()
      fun optFloat(key: String): Float? =
        if (obj.has(key) && !obj.isNull(key)) obj.optDouble(key, Double.NaN).toFloat() else null
      return GlassTuning(
        frost = optFloat("frost"),
        bend = optFloat("bend"),
        dispersion = optFloat("dispersion"),
        rim = optFloat("rim"),
        shine = optFloat("shine"),
        saturation = optFloat("saturation"),
        tint = optFloat("tint"),
        reach = optFloat("reach"),
      ).normalized()
    }
  }
}

data class GlassMaterial(
  val frost: Float,
  val bend: Float,
  val dispersion: Float,
  val rim: Float,
  val shine: Float,
  val saturation: Float,
  val tint: Float,
  val reach: Float,
)

internal const val GLASS_ALPHA_QUANTUM_STEPS = 64

// Matches AsciiAnimalsBackdrop's dark canvas (#0a0c11) so live content lenses stay opaque over
// ASCII Animals instead of letting crisp unblurred text bleed through a translucent veil.
internal val ASCII_CONTENT_BACKDROP_BASE_COLOR: Int = 0xFF0A0C11.toInt()

/**
 * Fallback fill alpha when no live blurred backdrop is drawn. Preserves the caller's fallback
 * opacity instead of overriding it with the live-backdrop `tuning.tint` (which defaults to 0.2).
 */
internal fun resolveGlassFallbackAlpha(
  fallbackAlpha: Float,
  materializedAlpha: Float = 1f,
): Float {
  val safeFallback = if (fallbackAlpha.isFinite()) fallbackAlpha.coerceIn(0f, 1f) else 0f
  val safeMaterialized =
    if (materializedAlpha.isFinite()) materializedAlpha.coerceIn(0f, 1f) else 1f
  return (safeFallback * safeMaterialized).coerceIn(0f, 1f)
}

/**
 * Only non-nested surfaces sampling a live backdrop materialize optical parameters with ancestor
 * View alpha; nested and `NONE`-channel surfaces have no `OnPreDrawListener` and rely on HWUI's
 * ancestor alpha compositing so opening from opacity 0 never freezes an empty DisplayList.
 */
internal fun shouldMaterializeGlassAlpha(
  nested: Boolean,
  backdropChannel: GlassBackdropChannel,
): Boolean = !nested && backdropChannel != GlassBackdropChannel.NONE

internal fun resolveGlassSurfaceMaterial(
  baseMaterial: GlassMaterial,
  accumulatedAlpha: Float,
  nested: Boolean,
  backdropChannel: GlassBackdropChannel,
): GlassMaterial {
  if (!shouldMaterializeGlassAlpha(nested, backdropChannel)) return baseMaterial
  val materializedAlpha = quantizeGlassAlpha(accumulatedAlpha) / GLASS_ALPHA_QUANTUM_STEPS.toFloat()
  return materializeGlassMaterial(baseMaterial, materializedAlpha)
}

internal fun resolveGlassFallbackRimAlpha(baseMaterial: GlassMaterial): Float {
  if (!baseMaterial.rim.isFinite() || baseMaterial.rim <= 0f) return 0f
  val shine = if (baseMaterial.shine.isFinite()) baseMaterial.shine.coerceAtLeast(0f) else 0f
  return (baseMaterial.rim + shine * 0.35f).coerceIn(0f, 1f)
}

internal fun shouldDrawGlassInnerBevel(
  widthPx: Float,
  heightPx: Float,
  density: Float,
  rimAlpha: Float,
): Boolean {
  if (!widthPx.isFinite() || !heightPx.isFinite() || !density.isFinite() || !rimAlpha.isFinite()) {
    return false
  }
  if (density <= 0f || rimAlpha <= 0.01f) return false
  val minDimensionPx = 24f * density
  return widthPx >= minDimensionPx && heightPx >= minDimensionPx
}

internal fun shouldFillOpaqueContentBackdropBase(
  hasWallpaper: Boolean,
  hasContent: Boolean,
  hasLocalBackdrop: Boolean = false,
): Boolean = !hasWallpaper && hasContent && !hasLocalBackdrop

/** Quantizes accumulated view alpha [0..1] to 1/64 steps for stable cache keys. */
internal fun quantizeGlassAlpha(alpha: Float): Int {
  if (!alpha.isFinite()) return GLASS_ALPHA_QUANTUM_STEPS
  return (alpha.coerceIn(0f, 1f) * GLASS_ALPHA_QUANTUM_STEPS)
    .roundToInt()
    .coerceIn(0, GLASS_ALPHA_QUANTUM_STEPS)
}

/** Hermite smoothstep on [0..1] with zero slope at both ends. */
internal fun glassSmoothstep(t: Float): Float {
  if (!t.isFinite()) return 1f
  val c = t.coerceIn(0f, 1f)
  return c * c * (3f - 2f * c)
}

/**
 * Scales optical parameters by accumulated alpha so fading glass materializes cleanly from
 * the live backdrop instead of ghosting two offset images.
 */
internal fun materializeGlassMaterial(material: GlassMaterial, alpha: Float): GlassMaterial {
  val a = if (alpha.isFinite()) alpha.coerceIn(0f, 1f) else 1f
  if (a >= 1f) return material
  val eased = glassSmoothstep(a)
  return GlassMaterial(
    frost = material.frost * eased,
    bend = material.bend * eased,
    dispersion = material.dispersion * eased,
    rim = material.rim * eased,
    shine = material.shine * eased,
    saturation = 1f + (material.saturation - 1f) * eased,
    tint = material.tint * a,
    reach = material.reach,
  )
}

/** Matches CodexBar-android v0.16.6 Liquid Glass default material presets. */
data class GlassStyle(
  val containers: GlassTuning = GlassTuning(
    frost = 8f,
    bend = 0.7f,
    dispersion = 0.3f,
    shine = 0.15f,
    saturation = 1.4f,
    tint = 0.2f,
    reach = 1f,
  ),
  val header: GlassTuning = GlassTuning(),
  val navigation: GlassTuning = GlassTuning(),
  val controls: GlassTuning = GlassTuning(),
) {
  fun tuning(group: GlassSurfaceGroup): GlassTuning = when (group) {
    GlassSurfaceGroup.CONTAINERS -> containers
    GlassSurfaceGroup.HEADER -> header
    GlassSurfaceGroup.NAVIGATION -> navigation
    GlassSurfaceGroup.CONTROLS -> controls
  }

  fun normalized(): GlassStyle = copy(
    containers = containers.normalized(),
    header = header.normalized(),
    navigation = navigation.normalized(),
    controls = controls.normalized(),
  )

  companion object {
    fun fromJson(raw: String?): GlassStyle {
      if (raw.isNullOrBlank()) return GlassStyle()
      return runCatching {
        val root = JSONObject(raw)
        GlassStyle(
          containers = if (root.has("containers")) {
            GlassTuning.fromJson(root.optJSONObject("containers"))
          } else {
            GlassStyle().containers
          },
          header = GlassTuning.fromJson(root.optJSONObject("header")),
          navigation = GlassTuning.fromJson(root.optJSONObject("navigation")),
          controls = GlassTuning.fromJson(root.optJSONObject("controls")),
        ).normalized()
      }.getOrElse { GlassStyle() }
    }
  }
}
