package expo.modules.t3liquidglass

import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Outline
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.os.Build
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.lang.reflect.Method
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal const val MAX_UNSLICED_TRANSFORM_HEIGHT = 4096
internal const val MAX_CACHED_OUTPUT_LAYER_WIDTH = 4096
internal const val MAX_CACHED_OUTPUT_LAYER_HEIGHT = 2048
internal const val MAX_CACHED_OUTPUT_LAYER_AREA_PX = 3_500_000L
internal const val OUTPUT_LAYER_SETTLE_DELAY_MS = 450L
internal const val OUTPUT_LAYER_BURST_WINDOW_MS = 120L

internal fun shouldSubscribeGlassTiltLight(
  tuningGroup: GlassSurfaceGroup,
  nested: Boolean,
  backdropChannel: GlassBackdropChannel,
): Boolean =
  !nested &&
    backdropChannel != GlassBackdropChannel.NONE &&
    // Reserve 50Hz tilt specular updates for floating chrome (headers, controls/composer/tabs) so
    // dozens of scrolling list cards preserve their stationary GPU cachedOutputNode while handheld.
    tuningGroup != GlassSurfaceGroup.CONTAINERS

internal fun canCacheGlassOutputLayer(
  width: Int,
  sliceHeight: Int,
  hasRenderEffect: Boolean,
): Boolean =
  hasRenderEffect &&
    width in 1..MAX_CACHED_OUTPUT_LAYER_WIDTH &&
    sliceHeight in 1..MAX_CACHED_OUTPUT_LAYER_HEIGHT &&
    width.toLong() * sliceHeight.toLong() <= MAX_CACHED_OUTPUT_LAYER_AREA_PX

internal fun shouldUseCachedGlassOutputLayer(
  width: Int,
  sliceHeight: Int,
  hasRenderEffect: Boolean,
  isStationaryDraw: Boolean,
): Boolean =
  isStationaryDraw && canCacheGlassOutputLayer(width, sliceHeight, hasRenderEffect)

internal fun shouldUpdateGlassOutputLayerInPlace(
  width: Int,
  sliceHeight: Int,
  hasRenderEffect: Boolean,
  isStationaryDraw: Boolean,
  effectMatches: Boolean,
  sameGeometryAsCachedLens: Boolean,
  elapsedSinceLastLensRecordMs: Long,
  outputLayerActive: Boolean = true,
  isLiveAnimated: Boolean = false,
): Boolean {
  if (isLiveAnimated) return false
  if (!canCacheGlassOutputLayer(width, sliceHeight, hasRenderEffect)) return false
  if (isStationaryDraw) return true
  return outputLayerActive &&
    effectMatches &&
    sameGeometryAsCachedLens &&
    elapsedSinceLastLensRecordMs >= OUTPUT_LAYER_BURST_WINDOW_MS
}

internal fun shouldBakeCompositeGlassOutputLayer(
  width: Int,
  sliceHeight: Int,
  sliceTop: Int,
  hasRenderEffect: Boolean,
  isStationaryDraw: Boolean,
): Boolean =
  sliceTop == 0 &&
    shouldUseCachedGlassOutputLayer(
      width = width,
      sliceHeight = sliceHeight,
      hasRenderEffect = hasRenderEffect,
      isStationaryDraw = isStationaryDraw,
    )

internal fun shouldScheduleGlassOutputLayerPromotion(
  width: Int,
  sliceHeight: Int,
  hasRenderEffect: Boolean,
  isStationaryDraw: Boolean,
  outputLayerActive: Boolean,
  isLiveAnimated: Boolean = false,
): Boolean =
  !isLiveAnimated &&
    !isStationaryDraw &&
    !outputLayerActive &&
    canCacheGlassOutputLayer(width, sliceHeight, hasRenderEffect)

internal fun isUnitGlassScale(scaleX: Float, scaleY: Float): Boolean =
  abs(scaleX - 1f) <= 0.0005f && abs(scaleY - 1f) <= 0.0005f

internal fun shouldInvalidateWallpaperSurfaceOnPreDraw(
  becameVisible: Boolean,
  geometryOrAlphaChanged: Boolean,
  transformChanged: Boolean,
  hasWallpaperBounds: Boolean,
  newOverlapsWallpaper: Boolean,
  oldOverlapsWallpaper: Boolean,
): Boolean {
  if (geometryOrAlphaChanged || becameVisible) return true
  if (!transformChanged) return false
  return hasWallpaperBounds && (newOverlapsWallpaper || oldOverlapsWallpaper)
}

internal data class GlassViewportSlice(
  val sliceTop: Int,
  val sliceHeight: Int,
  val isSliced: Boolean,
)

internal fun computeQuantizedViewportSlice(
  viewWindowY: Int,
  viewHeight: Int,
  screenHeight: Int,
  bleedPx: Int,
  previousSliceTop: Int = -1,
  previousSliceHeight: Int = 0,
  quantumPx: Int = 128,
): GlassViewportSlice {
  if (viewHeight <= 0) return GlassViewportSlice(0, 0, false)
  val q = quantumPx.coerceAtLeast(1)
  val safeBleed = bleedPx.coerceAtLeast(0)
  val rawTop = (-viewWindowY - safeBleed).coerceIn(0, viewHeight)
  val rawBottom = (screenHeight - viewWindowY + safeBleed).coerceIn(0, viewHeight)
  val useViewportSlice = viewHeight > screenHeight + safeBleed * 2 + q * 2 && rawBottom > rawTop
  if (!useViewportSlice) {
    return GlassViewportSlice(0, viewHeight, false)
  }
  if (
    previousSliceTop >= 0 &&
    previousSliceHeight > 0 &&
    previousSliceTop + previousSliceHeight <= viewHeight &&
    rawTop >= previousSliceTop &&
    rawBottom <= previousSliceTop + previousSliceHeight
  ) {
    return GlassViewportSlice(previousSliceTop, previousSliceHeight, true)
  }
  val paddedTop = (rawTop - q).coerceAtLeast(0)
  val paddedBottom = (rawBottom + q).coerceAtMost(viewHeight)
  val qTop = ((paddedTop / q) * q).coerceIn(0, (viewHeight - 1).coerceAtLeast(0))
  val qBottom = (((paddedBottom + q - 1) / q) * q).coerceIn((qTop + 1).coerceAtMost(viewHeight), viewHeight)
  return GlassViewportSlice(
    sliceTop = qTop,
    sliceHeight = (qBottom - qTop).coerceAtLeast(1),
    isSliced = true,
  )
}

/**
 * Computes the local Y slice to record into the lens RenderNode.
 * Under pure translation, preserves quantized hysteresis slicing for tall scrolling cards.
 * Under non-identity scale or rotation, bypasses slicing for normal panels (and inverse-projects
 * viewport bounds only when a transformed view exceeds [MAX_UNSLICED_TRANSFORM_HEIGHT]).
 */
internal fun computeTransformAwareViewportSlice(
  viewToWindowMatrix: FloatArray,
  windowToViewMatrix: FloatArray,
  viewHeight: Int,
  screenWidth: Int,
  screenHeight: Int,
  bleedPx: Int,
  previousSliceTop: Int = -1,
  previousSliceHeight: Int = 0,
  quantumPx: Int = 128,
): GlassViewportSlice {
  if (viewHeight <= 0) return GlassViewportSlice(0, 0, false)
  if (isIdentityLinearTransform(viewToWindowMatrix)) {
    return computeQuantizedViewportSlice(
      viewWindowY = viewToWindowMatrix[5].roundToInt(),
      viewHeight = viewHeight,
      screenHeight = screenHeight,
      bleedPx = bleedPx,
      previousSliceTop = previousSliceTop,
      previousSliceHeight = previousSliceHeight,
      quantumPx = quantumPx,
    )
  }
  if (viewHeight <= MAX_UNSLICED_TRANSFORM_HEIGHT) {
    return GlassViewportSlice(0, viewHeight, false)
  }
  val q = quantumPx.coerceAtLeast(1)
  val b = bleedPx.coerceAtLeast(0).toFloat()
  val sw = screenWidth.coerceAtLeast(1).toFloat()
  val sh = screenHeight.coerceAtLeast(1).toFloat()
  val cornerXs = floatArrayOf(-b, sw + b, sw + b, -b)
  val cornerYs = floatArrayOf(-b, -b, sh + b, sh + b)
  val pt = FloatArray(2)
  var minY = Float.POSITIVE_INFINITY
  var maxY = Float.NEGATIVE_INFINITY
  for (i in 0 until 4) {
    if (!mapPoint3x3(windowToViewMatrix, cornerXs[i], cornerYs[i], pt)) {
      return GlassViewportSlice(0, min(viewHeight, MAX_UNSLICED_TRANSFORM_HEIGHT), true)
    }
    minY = min(minY, pt[1])
    maxY = max(maxY, pt[1])
  }
  val rawTop = floor(minY.toDouble()).toInt().coerceIn(0, viewHeight)
  val rawBottom = ceil(maxY.toDouble()).toInt().coerceIn(0, viewHeight)
  if (rawBottom <= rawTop) {
    return GlassViewportSlice(0, min(viewHeight, MAX_UNSLICED_TRANSFORM_HEIGHT), true)
  }
  val qTop = ((rawTop / q) * q).coerceIn(0, (viewHeight - 1).coerceAtLeast(0))
  val maxBottom = (qTop + MAX_UNSLICED_TRANSFORM_HEIGHT).coerceAtMost(viewHeight)
  val qBottom = (((rawBottom + q - 1) / q) * q).coerceIn((qTop + 1).coerceAtMost(maxBottom), maxBottom)
  return GlassViewportSlice(
    sliceTop = qTop,
    sliceHeight = (qBottom - qTop).coerceAtLeast(1),
    isSliced = qTop > 0 || qBottom < viewHeight,
  )
}

internal data class GlassCornerRadiiPx(
  val topLeft: Float = 0f,
  val topRight: Float = 0f,
  val bottomRight: Float = 0f,
  val bottomLeft: Float = 0f,
) {
  val isRectangular: Boolean
    get() = topLeft <= 0f && topRight <= 0f && bottomRight <= 0f && bottomLeft <= 0f
}

internal fun resolveGlassCornerRadiiPx(
  widthPx: Float,
  heightPx: Float,
  density: Float,
  fallbackCornerDp: Float,
  propTopLeftDp: Float?,
  propTopRightDp: Float?,
  propBottomRightDp: Float?,
  propBottomLeftDp: Float?,
  styleTopLeftDp: Float? = null,
  styleTopRightDp: Float? = null,
  styleBottomRightDp: Float? = null,
  styleBottomLeftDp: Float? = null,
  preferPropOverStyle: Boolean = false,
): GlassCornerRadiiPx {
  val maxCorner = min(widthPx, heightPx).coerceAtLeast(0f) * 0.5f
  val safeDensity = density.coerceAtLeast(0f)
  fun toPx(styleDp: Float?, propDp: Float?): Float {
    val dp = if (preferPropOverStyle) {
      propDp ?: fallbackCornerDp
    } else {
      styleDp ?: propDp ?: fallbackCornerDp
    }
    if (!dp.isFinite()) return 0f
    return (dp * safeDensity).coerceIn(0f, maxCorner)
  }
  return GlassCornerRadiiPx(
    topLeft = toPx(styleTopLeftDp, propTopLeftDp),
    topRight = toPx(styleTopRightDp, propTopRightDp),
    bottomRight = toPx(styleBottomRightDp, propBottomRightDp),
    bottomLeft = toPx(styleBottomLeftDp, propBottomLeftDp),
  )
}

/**
 * Tracks whether explicit `cornerRadius` props (including Reanimated `animatedProps`) or CSS
 * `borderRadius` style changed most recently so either animation path wins over static defaults.
 */
internal class GlassCornerRadiusTracker(initialUniformDp: Float = 24f) {
  var hasInitializedProp: Boolean = false
    private set
  private var lastPropUniformDp: Float = initialUniformDp
  private var lastPropTl: Float? = null
  private var lastPropTr: Float? = null
  private var lastPropBr: Float? = null
  private var lastPropBl: Float? = null
  private var hasObservedStyle: Boolean = false
  private val lastObservedStyleDp = FloatArray(4) { Float.NaN }

  var preferPropOverStyle: Boolean = false
    private set

  fun onPropUniformCornerRadius(valueDp: Float) {
    val sanitized = if (valueDp.isFinite()) valueDp.coerceAtLeast(0f) else return
    if (!hasInitializedProp) {
      hasInitializedProp = true
      lastPropUniformDp = sanitized
      return
    }
    if (abs(sanitized - lastPropUniformDp) > RADIUS_EPSILON_DP) {
      lastPropUniformDp = sanitized
      preferPropOverStyle = true
    }
  }

  fun onPropPerCornerRadius(index: Int, valueDp: Float?) {
    val sanitized = valueDp?.takeIf { it.isFinite() }?.coerceAtLeast(0f)
    val previous = when (index) {
      0 -> lastPropTl
      1 -> lastPropTr
      2 -> lastPropBr
      3 -> lastPropBl
      else -> return
    }
    if (nullableDpEquals(previous, sanitized)) return
    when (index) {
      0 -> lastPropTl = sanitized
      1 -> lastPropTr = sanitized
      2 -> lastPropBr = sanitized
      3 -> lastPropBl = sanitized
    }
    if (hasObservedStyle || sanitized != null) {
      preferPropOverStyle = true
    }
  }

  fun observeStyleRadii(tl: Float?, tr: Float?, br: Float?, bl: Float?): Boolean {
    val nextTl = tl ?: Float.NaN
    val nextTr = tr ?: Float.NaN
    val nextBr = br ?: Float.NaN
    val nextBl = bl ?: Float.NaN
    if (!hasObservedStyle) {
      hasObservedStyle = true
      lastObservedStyleDp[0] = nextTl
      lastObservedStyleDp[1] = nextTr
      lastObservedStyleDp[2] = nextBr
      lastObservedStyleDp[3] = nextBl
      return false
    }
    val changed =
      !styleDpEquals(lastObservedStyleDp[0], nextTl) ||
        !styleDpEquals(lastObservedStyleDp[1], nextTr) ||
        !styleDpEquals(lastObservedStyleDp[2], nextBr) ||
        !styleDpEquals(lastObservedStyleDp[3], nextBl)
    if (changed) {
      lastObservedStyleDp[0] = nextTl
      lastObservedStyleDp[1] = nextTr
      lastObservedStyleDp[2] = nextBr
      lastObservedStyleDp[3] = nextBl
      preferPropOverStyle = false
    }
    return changed
  }

  private fun nullableDpEquals(a: Float?, b: Float?): Boolean {
    if (a == null && b == null) return true
    if (a == null || b == null) return false
    return abs(a - b) <= RADIUS_EPSILON_DP
  }

  private fun styleDpEquals(a: Float, b: Float): Boolean {
    if (a.isNaN() && b.isNaN()) return true
    if (a.isNaN() || b.isNaN()) return false
    return abs(a - b) <= RADIUS_EPSILON_DP
  }

  private companion object {
    const val RADIUS_EPSILON_DP = 0.01f
  }
}

internal fun isGlassSurfaceInViewport(
  windowBounds: GlassIntRect,
  viewportWidth: Int,
  viewportHeight: Int,
  bleedPx: Int = 0,
): Boolean {
  if (windowBounds.isEmpty) return false
  if (viewportWidth <= 0 || viewportHeight <= 0) return true
  val safeBleed = bleedPx.coerceAtLeast(0)
  return windowBounds.overlaps(
    ox = -safeBleed,
    oy = -safeBleed,
    ow = viewportWidth + safeBleed * 2,
    oh = viewportHeight + safeBleed * 2,
  )
}

internal fun shouldTrackGlassPreDraw(
  isAttachedToWindow: Boolean,
  nested: Boolean,
  backdropChannel: GlassBackdropChannel,
  hasWallpaper: Boolean,
  followStyleBorderRadius: Boolean,
  isVisible: Boolean = true,
): Boolean {
  if (!isAttachedToWindow || !isVisible || nested || backdropChannel == GlassBackdropChannel.NONE) {
    return false
  }
  return backdropChannel.samplesContent || hasWallpaper || followStyleBorderRadius
}

internal fun shouldUseAgslLens(material: GlassMaterial): Boolean =
  material.bend > 0f || material.shine > 0f || abs(material.saturation - 1f) > 0.001f

/**
 * Only top header chrome (and its child pill/icon buttons) may let a covering nested feed scope
 * supersede an outer workspace scope; sheets and other full-workspace overlays sample the outer
 * scope so siblings outside the feed (composer, floating pills) stay consistent across drags.
 */
internal fun shouldPreferCoveringNestedScope(
  tuningGroup: GlassSurfaceGroup,
  hasHeaderSurfaceAncestor: Boolean,
): Boolean = tuningGroup == GlassSurfaceGroup.HEADER || hasHeaderSurfaceAncestor

/**
 * Reads live React Native borderRadius style properties (including Reanimated UI-thread animations)
 * without requiring a compile-time dependency on react-android or triggering React re-renders.
 */
private object ReactBorderRadiusReader {
  private var initialized = false
  private var available = false
  private var compositeDrawableClass: Class<*>? = null
  private var getBorderRadiusMethod: Method? = null
  private var resolveLengthMethod: Method? = null
  private var propUniform: Any? = null
  private var propTopLeft: Any? = null
  private var propTopRight: Any? = null
  private var propBottomRight: Any? = null
  private var propBottomLeft: Any? = null
  private var propTopStart: Any? = null
  private var propTopEnd: Any? = null
  private var propBottomStart: Any? = null
  private var propBottomEnd: Any? = null

  private fun ensureInitialized() {
    if (initialized) return
    initialized = true
    runCatching {
      val applicator = Class.forName("com.facebook.react.uimanager.BackgroundStyleApplicator")
      val propClass = Class.forName("com.facebook.react.uimanager.style.BorderRadiusProp")
      val lengthClass = Class.forName("com.facebook.react.uimanager.LengthPercentage")
      compositeDrawableClass =
        Class.forName("com.facebook.react.uimanager.drawable.CompositeBackgroundDrawable")
      getBorderRadiusMethod = applicator.getMethod("getBorderRadius", View::class.java, propClass)
      resolveLengthMethod = lengthClass.getMethod("resolve", Float::class.javaPrimitiveType)
      val byName = HashMap<String, Any>()
      for (constant in propClass.enumConstants.orEmpty()) {
        byName[(constant as Enum<*>).name] = constant
      }
      propUniform = byName["BORDER_RADIUS"]
      propTopLeft = byName["BORDER_TOP_LEFT_RADIUS"]
      propTopRight = byName["BORDER_TOP_RIGHT_RADIUS"]
      propBottomRight = byName["BORDER_BOTTOM_RIGHT_RADIUS"]
      propBottomLeft = byName["BORDER_BOTTOM_LEFT_RADIUS"]
      propTopStart = byName["BORDER_TOP_START_RADIUS"]
      propTopEnd = byName["BORDER_TOP_END_RADIUS"]
      propBottomStart = byName["BORDER_BOTTOM_START_RADIUS"]
      propBottomEnd = byName["BORDER_BOTTOM_END_RADIUS"]
      available = getBorderRadiusMethod != null && resolveLengthMethod != null && propUniform != null
    }.onFailure {
      available = false
    }
  }

  private fun readPropDp(view: View, prop: Any?, refLengthDp: Float): Float? {
    val propObj = prop ?: return null
    val raw = getBorderRadiusMethod?.invoke(null, view, propObj) ?: return null
    val resolved = resolveLengthMethod?.invoke(raw, refLengthDp) as? Float ?: return null
    return resolved.takeIf { it.isFinite() && it >= 0f }
  }

  /**
   * Writes [tl, tr, br, bl] in dp into [outDp] (using [Float.NaN] for unspecified corners).
   * Returns true if at least one corner radius was read from the view's live style/outline.
   */
  fun readViewBorderRadiiDp(
    view: View,
    widthPx: Float,
    heightPx: Float,
    density: Float,
    workOutline: Outline,
    outDp: FloatArray,
  ): Boolean {
    val bg = view.background ?: return false
    ensureInitialized()
    val safeDensity = density.coerceAtLeast(0.01f)
    if (available && compositeDrawableClass?.isInstance(bg) == true) {
      val refLengthDp = min(widthPx, heightPx).coerceAtLeast(0f) / safeDensity
      return runCatching {
        val uniform = readPropDp(view, propUniform, refLengthDp)
        val rawTl = readPropDp(view, propTopLeft, refLengthDp)
        val rawTr = readPropDp(view, propTopRight, refLengthDp)
        val rawBr = readPropDp(view, propBottomRight, refLengthDp)
        val rawBl = readPropDp(view, propBottomLeft, refLengthDp)
        val topStart = readPropDp(view, propTopStart, refLengthDp)
        val topEnd = readPropDp(view, propTopEnd, refLengthDp)
        val bottomStart = readPropDp(view, propBottomStart, refLengthDp)
        val bottomEnd = readPropDp(view, propBottomEnd, refLengthDp)
        val isRtl = view.layoutDirection == View.LAYOUT_DIRECTION_RTL
        val tl = (if (isRtl) topEnd else topStart) ?: rawTl ?: uniform
        val tr = (if (isRtl) topStart else topEnd) ?: rawTr ?: uniform
        val br = (if (isRtl) bottomStart else bottomEnd) ?: rawBr ?: uniform
        val bl = (if (isRtl) bottomEnd else bottomStart) ?: rawBl ?: uniform
        if (tl == null && tr == null && br == null && bl == null) {
          false
        } else {
          outDp[0] = tl ?: Float.NaN
          outDp[1] = tr ?: Float.NaN
          outDp[2] = br ?: Float.NaN
          outDp[3] = bl ?: Float.NaN
          true
        }
      }.getOrDefault(false)
    }
    workOutline.setEmpty()
    bg.getOutline(workOutline)
    val outlineRadiusPx = workOutline.radius
    if (outlineRadiusPx >= 0f && outlineRadiusPx.isFinite()) {
      val dp = outlineRadiusPx / safeDensity
      outDp[0] = dp
      outDp[1] = dp
      outDp[2] = dp
      outDp[3] = dp
      return true
    }
    return false
  }
}

/**
 * Native AGSL Liquid Glass container for React Native panels, cards, headers, composer, and pills.
 * Android 13+ uses real hardware RenderNode + Glisse AGSL refraction; Android 12 uses blur;
 * older versions and nested panels use a restrained flat tonal fill with directional specular rim.
 */
class T3GlassSurfaceView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var tuningGroup: GlassSurfaceGroup = GlassSurfaceGroup.CONTAINERS
    set(value) {
      if (field == value) return
      val wasHeader = field == GlassSurfaceGroup.HEADER
      field = value
      if (wasHeader != (value == GlassSurfaceGroup.HEADER)) {
        syncBackdropScopePreferenceTree()
      }
      markVisualDirty()
    }

  var backdropChannel: GlassBackdropChannel = GlassBackdropChannel.BENEATH
    set(value) {
      if (field == value) return
      field = value
      resubscribeBackdrop()
      markVisualDirty()
    }

  /** Retained for prop compatibility; BENEATH/CONTENT automatically sample sibling scopes. */
  var sampleSiblingScopes: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      resubscribeBackdrop()
      markVisualDirty()
    }

  var nested: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      updatePreDrawTracking()
      markVisualDirty()
    }

  var dark: Boolean? = null
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var glassMaterial: String = "regular"
    set(value) {
      val normalized = if (value.equals("clear", ignoreCase = true)) "clear" else "regular"
      if (field == normalized) return
      field = normalized
      markVisualDirty()
    }

  private fun resolveDarkMode(): Boolean =
    dark ?: ((resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES)

  var headerScrim: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  /** Retained for prop compatibility; AGSL lens supports asymmetric corners natively on Android 13+. */
  var allowAsymmetricCorners: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  /** Reads live style borderRadius from this view on every draw/pre-draw. */
  var followStyleBorderRadius: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      styleBorderRadiusDirty = true
      updatePreDrawTracking()
      markCornerGeometryDirty()
    }

  var clipChildrenToRoundedBounds: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var pointerEventsMode: String = "auto"
    set(value) {
      if (field == value) return
      field = value
      isEnabled = value != "none" && value != "box-none"
    }

  private val cornerRadiusTracker = GlassCornerRadiusTracker(24f)

  var cornerRadiusDp: Float = 24f
    set(value) {
      if (!value.isFinite()) return
      val clamped = value.coerceAtLeast(0f)
      val wasInitialized = cornerRadiusTracker.hasInitializedProp
      cornerRadiusTracker.onPropUniformCornerRadius(clamped)
      if (field == clamped && wasInitialized) return
      field = clamped
      markCornerGeometryDirty()
    }

  var topLeftRadiusDp: Float? = null
    set(value) {
      val sanitized = value?.takeIf { it.isFinite() }?.coerceAtLeast(0f)
      cornerRadiusTracker.onPropPerCornerRadius(0, sanitized)
      if (field == sanitized) return
      field = sanitized
      markCornerGeometryDirty()
    }

  var topRightRadiusDp: Float? = null
    set(value) {
      val sanitized = value?.takeIf { it.isFinite() }?.coerceAtLeast(0f)
      cornerRadiusTracker.onPropPerCornerRadius(1, sanitized)
      if (field == sanitized) return
      field = sanitized
      markCornerGeometryDirty()
    }

  var bottomRightRadiusDp: Float? = null
    set(value) {
      val sanitized = value?.takeIf { it.isFinite() }?.coerceAtLeast(0f)
      cornerRadiusTracker.onPropPerCornerRadius(2, sanitized)
      if (field == sanitized) return
      field = sanitized
      markCornerGeometryDirty()
    }

  var bottomLeftRadiusDp: Float? = null
    set(value) {
      val sanitized = value?.takeIf { it.isFinite() }?.coerceAtLeast(0f)
      cornerRadiusTracker.onPropPerCornerRadius(3, sanitized)
      if (field == sanitized) return
      field = sanitized
      markCornerGeometryDirty()
    }

  var tintColor: Int = Color.argb(188, 28, 28, 30)
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var fallbackColor: Int = Color.argb(235, 28, 28, 30)
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var rimColor: Int = Color.argb(46, 255, 255, 255)
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var blurRadiusDp: Float = 16f
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var refraction: Float = 0.18f
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var dispersion: Float = 0.4f
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var bendReachScale: Float = 1f
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var shaderRimShine: Float = 0.14f
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var saturation: Float = 1.12f
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var openLeftEdge: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var openRightEdge: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val ambientFillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val scrimPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.BUTT
  }
  private val innerBevelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.BUTT
  }
  private val clipPath = Path()
  private val rimPath = Path()
  private val innerBevelPath = Path()
  private val boundsRect = RectF()
  private val rimRect = RectF()
  private val innerBevelRect = RectF()
  private val rimArcRect = RectF()
  private val radii = FloatArray(8)
  private val rimRadii = FloatArray(8)
  private val innerBevelRadii = FloatArray(8)
  private val rootWindowLocation = IntArray(2)
  private val rootScreenLocation = IntArray(2)
  private val windowScreenOrigin = IntArray(2)
  private val preDrawMatrix = Matrix()
  private val preDrawMatrixValues = FloatArray(9)
  private val drawMatrix = Matrix()
  private val drawMatrixValues = FloatArray(9)
  private val windowToViewMatrix = Matrix()
  private val windowToViewValues = FloatArray(9)
  private val workOutline = Outline()
  private val ownStyleRadiiDp = FloatArray(4)
  private var styleBorderRadiusDirty: Boolean = true
  private var cachedStyleTl: Float? = null
  private var cachedStyleTr: Float? = null
  private var cachedStyleBr: Float? = null
  private var cachedStyleBl: Float? = null
  private var lastStyleReadWidth: Float = -1f
  private var lastStyleReadHeight: Float = -1f
  private var lastStyleReadDensity: Float = -1f
  private val priorSiblingBackdrop = GlassPriorSiblingBackdrop()
  private val recordedScopeDependencies = ArrayList<T3GlassBackdropScopeView>(4)

  private var lastDrawnTransformKey: GlassTransformKey? = null
  private var lastDrawnWindowBounds: GlassIntRect = GlassIntRect()
  private var lastDrawnAlphaQuantized: Int = -1
  private var lastDrawnWidth: Int = -1
  private var lastDrawnHeight: Int = -1
  private var lastDrawnCorners: GlassCornerRadiiPx? = null
  private var lastDrawnWallpaperPositionVersion: Long = -1L
  private var lastDrawnWallpaperOriginDeltaX: Int = 0
  private var lastDrawnWallpaperOriginDeltaY: Int = 0
  private var preDrawRegistered: Boolean = false
  private var localPropRevision: Long = 0L

  private var cachedLensValid: Boolean = false
  private var cachedLensTransformKey: GlassTransformKey? = null
  private var cachedLensAlphaQuantized: Int = -1
  private var cachedLensW: Int = -1
  private var cachedLensH: Int = -1
  private var cachedWallpaperVersion: Long = -1L
  private var cachedWallpaperPositionVersion: Long = -1L
  private var cachedWallpaperOriginDeltaX: Int = 0
  private var cachedWallpaperOriginDeltaY: Int = 0
  private var cachedContentVersion: Long = -1L
  private var cachedScopeLocalVersion: Long = -1L
  private var cachedPriorSiblingSignature: Long = 0L
  private var cachedStyleRevision: Long = -1L
  private var cachedPropRevision: Long = -1L
  private var cachedVeilColor: Int = 0
  private var cachedAmbientW: Float = -1f
  private var cachedAmbientH: Float = -1f
  private var cachedAmbientColor: Int = 0
  private var cachedSliceTop: Int = 0
  private var cachedSliceH: Int = 0
  private var cachedUsedPreBlurredWallpaper: Boolean = false

  private var cachedEffectValid: Boolean = false
  private var cachedEffectUsedQuartzCore: Boolean = false
  private var cachedRenderEffect: RenderEffect? = null
  private var cachedEffectW: Float = -1f
  private var cachedEffectH: Float = -1f
  private var cachedEffectTl: Float = -1f
  private var cachedEffectTr: Float = -1f
  private var cachedEffectBr: Float = -1f
  private var cachedEffectBl: Float = -1f
  private var cachedEffectDensity: Float = -1f
  private var cachedEffectReach: Float = -1f
  private var cachedEffectBlur: Float = -1f
  private var cachedEffectAlreadyBlurredPx: Float = -1f
  private var cachedEffectDark: Boolean = true
  private var cachedEffectClarity: Float = -1f
  private var cachedEffectGlassMode: QuartzCoreGlassMode = QuartzCoreGlassMode.REGULAR
  private var cachedEffectChromaticTintArgb: Int = 0
  private var cachedEffectOpenLeft: Boolean = false
  private var cachedEffectOpenRight: Boolean = false
  private var cachedEffectHeaderScrim: Boolean = false
  private var cachedEffectAlphaQuantized: Int = -1
  private var cachedEffectStyleRevision: Long = -1L
  private var cachedEffectPropRevision: Long = -1L
  private var cachedEffectSliceH: Int = -1
  private var cachedEffectSliceTop: Int = -1
  private var cachedEffectTiltX: Float = Float.NaN
  private var cachedEffectTiltY: Float = Float.NaN
  private var cachedEffectTiltPrimary: Float = Float.NaN
  private var cachedEffectTiltCounter: Float = Float.NaN

  private var cachedClipW: Float = -1f
  private var cachedClipH: Float = -1f
  private var cachedClipTl: Float = -1f
  private var cachedClipTr: Float = -1f
  private var cachedClipBr: Float = -1f
  private var cachedClipBl: Float = -1f
  private var cachedScrimH: Float = -1f
  private var cachedRimW: Float = -1f
  private var cachedRimH: Float = -1f
  private var cachedRimColor: Int = 0
  private var cachedRimHasOpenEdge: Boolean = false
  private var cachedInnerBevelH: Float = -1f
  private var cachedInnerBevelAlpha: Int = -1
  private var lastConsumerBleedPx: Int = 32
  private val lensNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassSurfaceLens") else null
  private val cachedOutputNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) RenderNode("T3GlassSurfaceOutput") else null
  private var cachedOutputValid: Boolean = false
  private var cachedOutputLayerActive: Boolean = false
  private var cachedOutputIncludesChrome: Boolean = false
  private var cachedOutputUsedQuartzCore: Boolean = false
  private var cachedOutputTint: Int = 0
  private var cachedOutputRim: Int = 0
  private var cachedOutputHeaderScrim: Boolean = false
  private var cachedOutputOpenLeft: Boolean = false
  private var cachedOutputOpenRight: Boolean = false
  private var lastLensRecordUptimeMs: Long = Long.MIN_VALUE
  private var outputLayerPromotePending: Boolean = false
  private val promoteOutputLayerRunnable = Runnable {
    outputLayerPromotePending = false
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
      cachedOutputNode != null &&
      !cachedOutputLayerActive &&
      cachedLensValid &&
      cachedEffectValid &&
      cachedRenderEffect != null &&
      isConsumerVisible()
    ) {
      invalidate()
    }
  }
  private val lens: GlassLens? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) GlassLens() else null

  private var removeStyleListener: (() -> Unit)? = null
  private var removeTiltListener: (() -> Unit)? = null
  private var wallpaperConsumer: T3GlassBackdropRegistry.Slot.ConsumerRegistration? = null
  private var contentConsumer: T3GlassBackdropRegistry.Slot.ConsumerRegistration? = null
  private var lastSyncedConsumerVisible: Boolean = false
  private var lastInViewport: Boolean = true
  private var cachedHasHeaderSurfaceAncestor: Boolean = false
  private var hasHeaderSurfaceAncestorCached: Boolean = false

  private fun resolveConsumerScreenOriginFor(wallpaperSlot: T3GlassBackdropRegistry.Slot) {
    val wpToken = wallpaperSlot.windowToken
    val ownToken = windowToken
    if (wpToken != null && ownToken != null && wpToken != ownToken) {
      computeWindowScreenOrigin(this, rootWindowLocation, rootScreenLocation, windowScreenOrigin)
    } else {
      windowScreenOrigin[0] = 0
      windowScreenOrigin[1] = 0
    }
  }

  private fun cancelPendingOutputLayerPromotion() {
    if (!outputLayerPromotePending) return
    outputLayerPromotePending = false
    removeCallbacks(promoteOutputLayerRunnable)
  }

  private fun scheduleOutputLayerPromotion() {
    if (outputLayerPromotePending) {
      removeCallbacks(promoteOutputLayerRunnable)
    }
    outputLayerPromotePending = true
    postDelayed(promoteOutputLayerRunnable, OUTPUT_LAYER_SETTLE_DELAY_MS)
  }

  private fun clearCachedOutputLayer() {
    cachedOutputValid = false
    cachedOutputLayerActive = false
    cachedOutputIncludesChrome = false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      cachedOutputNode?.let { out ->
        out.setUseCompositingLayer(false, null)
        out.discardDisplayList()
      }
    }
  }

  private fun markVisualDirty() {
    localPropRevision += 1L
    cachedLensValid = false
    cachedEffectValid = false
    cachedRenderEffect = null
    cachedOutputValid = false
    invalidate()
  }

  private fun markCornerGeometryDirty() {
    cachedEffectValid = false
    cachedRenderEffect = null
    cachedOutputValid = false
    invalidate()
  }

  private fun isConsumerVisible(winVisibility: Int = windowVisibility): Boolean =
    width > 0 && height > 0 && isViewEffectivelyVisible(this, winVisibility)

  private fun syncConsumerVisibility(winVisibility: Int = windowVisibility) {
    val visible = isConsumerVisible(winVisibility)
    val becameVisible = !lastSyncedConsumerVisible && visible
    lastSyncedConsumerVisible = visible
    val effectiveVisible = visible && (!backdropChannel.samplesContent || lastInViewport)
    if (becameVisible && backdropChannel.samplesContent) {
      cachedLensValid = false
      cachedOutputValid = false
    }
    wallpaperConsumer?.setVisible(effectiveVisible)
    contentConsumer?.setVisible(effectiveVisible)
    syncTiltLightRegistration(effectiveVisible)
    if (visible && !preDrawRegistered) {
      updatePreDrawTracking()
    }
  }

  private fun syncTiltLightRegistration(visible: Boolean) {
    val shouldListen =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        isAttachedToWindow &&
        visible &&
        shouldSubscribeGlassTiltLight(tuningGroup, nested, backdropChannel)
    if (shouldListen && removeTiltListener == null) {
      removeTiltListener = T3GlassTiltLight.addListener(context) {
        if (isConsumerVisible() && (!backdropChannel.samplesContent || lastInViewport)) {
          // Only invalidate the AGSL RenderEffect uniform; keep backdrop lensNode cached.
          cachedEffectValid = false
          cachedOutputValid = false
          invalidate()
        }
      }
    } else if (!shouldListen && removeTiltListener != null) {
      removeTiltListener?.invoke()
      removeTiltListener = null
    }
  }

  override fun setAlpha(alpha: Float) {
    super.setAlpha(alpha)
    syncConsumerVisibility()
  }

  private fun invalidateForBackdropBeforeDraw() {
    if (!preDrawRegistered) {
      updatePreDrawTracking()
    }
    if (!isViewEffectivelyVisible(this)) return
    cachedLensValid = false
    cachedOutputValid = false
    invalidate()
  }

  private fun invalidateForWallpaperAsync() {
    val action = {
      updatePreDrawTracking()
      val wp = T3GlassBackdropRegistry.wallpaper
      if (
        cachedWallpaperVersion != wp.version ||
        cachedWallpaperPositionVersion != wp.positionVersion ||
        !cachedLensValid
      ) {
        cachedLensValid = false
        cachedOutputValid = false
        invalidate()
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      action()
    } else {
      post(action)
    }
  }

  private fun computeHasHeaderSurfaceAncestor(): Boolean {
    var current = parent
    while (current != null) {
      if (current is T3GlassSurfaceView && current.tuningGroup == GlassSurfaceGroup.HEADER) {
        return true
      }
      current = current.parent
    }
    return false
  }

  private fun hasHeaderSurfaceAncestor(): Boolean {
    if (!hasHeaderSurfaceAncestorCached) {
      cachedHasHeaderSurfaceAncestor = computeHasHeaderSurfaceAncestor()
      if (isAttachedToWindow) {
        hasHeaderSurfaceAncestorCached = true
      }
    }
    return cachedHasHeaderSurfaceAncestor
  }

  private fun shouldPreferCoveringNestedScope(): Boolean =
    shouldPreferCoveringNestedScope(
      tuningGroup = tuningGroup,
      hasHeaderSurfaceAncestor = hasHeaderSurfaceAncestor(),
    )

  private fun syncBackdropScopePreferenceTree() {
    val selfHasHeaderAncestor = hasHeaderSurfaceAncestor()
    contentConsumer?.setPreferCoveringNestedScope(
      shouldPreferCoveringNestedScope(
        tuningGroup = tuningGroup,
        hasHeaderSurfaceAncestor = selfHasHeaderAncestor,
      ),
    )
    syncChildBackdropScopePreferences(
      group = this,
      hasHeaderAncestor = tuningGroup == GlassSurfaceGroup.HEADER || selfHasHeaderAncestor,
    )
  }

  private fun syncChildBackdropScopePreferences(group: ViewGroup, hasHeaderAncestor: Boolean) {
    for (i in 0 until group.childCount) {
      val child = group.getChildAt(i) ?: continue
      if (child is T3GlassSurfaceView) {
        child.cachedHasHeaderSurfaceAncestor = hasHeaderAncestor
        child.hasHeaderSurfaceAncestorCached = child.isAttachedToWindow
        child.contentConsumer?.setPreferCoveringNestedScope(child.shouldPreferCoveringNestedScope())
        child.markVisualDirty()
        syncChildBackdropScopePreferences(
          group = child,
          hasHeaderAncestor = hasHeaderAncestor || child.tuningGroup == GlassSurfaceGroup.HEADER,
        )
      } else if (child is ViewGroup) {
        syncChildBackdropScopePreferences(child, hasHeaderAncestor)
      }
    }
  }

  private fun invalidateForContentAsync() {
    val action = {
      val nextVersion = if (isAttachedToWindow && !lastDrawnWindowBounds.isEmpty) {
        T3GlassBackdropRegistry.sampledScopesVersionFor(
          consumerBounds = lastDrawnWindowBounds,
          consumerWindowToken = windowToken,
          consumerView = this,
          preferCoveringNestedScope = shouldPreferCoveringNestedScope(),
        )
      } else {
        -1L
      }
      if (!cachedLensValid || cachedContentVersion != nextVersion) {
        cachedLensValid = false
        cachedOutputValid = false
        invalidate()
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      action()
    } else {
      post(action)
    }
  }

  private fun resolveCurrentCornerRadiiPx(w: Float, h: Float, density: Float): GlassCornerRadiiPx {
    if (followStyleBorderRadius) {
      val sizeOrDensityNeedsStyleRead =
        !cornerRadiusTracker.preferPropOverStyle &&
          (w != lastStyleReadWidth || h != lastStyleReadHeight || density != lastStyleReadDensity)
      if (styleBorderRadiusDirty || sizeOrDensityNeedsStyleRead) {
        styleBorderRadiusDirty = false
        lastStyleReadWidth = w
        lastStyleReadHeight = h
        lastStyleReadDensity = density
        if (ReactBorderRadiusReader.readViewBorderRadiiDp(this, w, h, density, workOutline, ownStyleRadiiDp)) {
          cachedStyleTl = ownStyleRadiiDp[0].takeIf { !it.isNaN() }
          cachedStyleTr = ownStyleRadiiDp[1].takeIf { !it.isNaN() }
          cachedStyleBr = ownStyleRadiiDp[2].takeIf { !it.isNaN() }
          cachedStyleBl = ownStyleRadiiDp[3].takeIf { !it.isNaN() }
        } else {
          cachedStyleTl = null
          cachedStyleTr = null
          cachedStyleBr = null
          cachedStyleBl = null
        }
        cornerRadiusTracker.observeStyleRadii(cachedStyleTl, cachedStyleTr, cachedStyleBr, cachedStyleBl)
      }
    } else if (
      cachedStyleTl != null ||
      cachedStyleTr != null ||
      cachedStyleBr != null ||
      cachedStyleBl != null
    ) {
      cachedStyleTl = null
      cachedStyleTr = null
      cachedStyleBr = null
      cachedStyleBl = null
      cornerRadiusTracker.observeStyleRadii(null, null, null, null)
    }
    return resolveGlassCornerRadiiPx(
      widthPx = w,
      heightPx = h,
      density = density,
      fallbackCornerDp = cornerRadiusDp,
      propTopLeftDp = topLeftRadiusDp,
      propTopRightDp = topRightRadiusDp,
      propBottomRightDp = bottomRightRadiusDp,
      propBottomLeftDp = bottomLeftRadiusDp,
      styleTopLeftDp = cachedStyleTl,
      styleTopRightDp = cachedStyleTr,
      styleBottomRightDp = cachedStyleBr,
      styleBottomLeftDp = cachedStyleBl,
      preferPropOverStyle = cornerRadiusTracker.preferPropOverStyle,
    )
  }

  @Suppress("DEPRECATION")
  override fun setBackgroundDrawable(background: Drawable?) {
    super.setBackgroundDrawable(background)
    styleBorderRadiusDirty = true
  }

  override fun invalidateDrawable(drawable: Drawable) {
    if (drawable === background) {
      styleBorderRadiusDirty = true
    }
    super.invalidateDrawable(drawable)
  }

  override fun onRtlPropertiesChanged(layoutDirection: Int) {
    super.onRtlPropertiesChanged(layoutDirection)
    styleBorderRadiusDirty = true
  }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (width <= 0 || height <= 0 || !isViewEffectivelyVisible(this)) {
      if (lastSyncedConsumerVisible) {
        lastSyncedConsumerVisible = false
        wallpaperConsumer?.setVisible(false)
        syncTiltLightRegistration(false)
        contentConsumer?.updateBounds(
          windowX = lastDrawnWindowBounds.left,
          windowY = lastDrawnWindowBounds.top,
          width = lastDrawnWindowBounds.width,
          height = lastDrawnWindowBounds.height,
          bleedPx = lastConsumerBleedPx,
          visible = false,
          windowToken = windowToken,
        )
      }
      return@OnPreDrawListener true
    }
    val becameVisible = !lastSyncedConsumerVisible
    if (becameVisible) {
      lastSyncedConsumerVisible = true
      if (!backdropChannel.samplesContent) {
        wallpaperConsumer?.setVisible(true)
        syncTiltLightRegistration(true)
      } else {
        cachedLensValid = false
        cachedOutputValid = false
      }
    }
    val density = resources.displayMetrics.density
    val nextCorners = resolveCurrentCornerRadiiPx(width.toFloat(), height.toFloat(), density)

    val accumulatedAlpha = computeViewToWindowMatrix(
      this,
      preDrawMatrix,
      preDrawMatrixValues,
      rootWindowLocation,
    )
    val nextTransformKey = GlassTransformKey.fromMatrixValues(preDrawMatrixValues)
    val nextAlphaQuantized = quantizeGlassAlpha(accumulatedAlpha)
    val nextBounds = computeTransformedWindowBounds(
      preDrawMatrixValues,
      width.toFloat(),
      height.toFloat(),
    )

    var viewportChanged = false
    if (backdropChannel.samplesContent) {
      val root = rootView
      val viewportW = if (isAttachedToWindow) root?.width ?: 0 else 0
      val viewportH = if (isAttachedToWindow) root?.height ?: 0 else 0
      val oldInViewport = lastInViewport
      val newInViewport = isGlassSurfaceInViewport(
        windowBounds = nextBounds,
        viewportWidth = viewportW,
        viewportHeight = viewportH,
        bleedPx = lastConsumerBleedPx,
      )
      viewportChanged = newInViewport != oldInViewport
      if (!newInViewport) {
        lastInViewport = false
        if (oldInViewport || becameVisible) {
          wallpaperConsumer?.setVisible(false)
          syncTiltLightRegistration(false)
          contentConsumer?.updateBounds(
            windowX = nextBounds.left,
            windowY = nextBounds.top,
            width = nextBounds.width,
            height = nextBounds.height,
            bleedPx = lastConsumerBleedPx,
            visible = false,
            windowToken = windowToken,
          )
        }
        if (nextTransformKey != lastDrawnTransformKey) {
          lastDrawnTransformKey = nextTransformKey
          lastDrawnWindowBounds = nextBounds
        }
        return@OnPreDrawListener true
      }
      lastInViewport = true
      if (becameVisible || viewportChanged) {
        wallpaperConsumer?.setVisible(true)
        syncTiltLightRegistration(true)
        if (viewportChanged) {
          cachedLensValid = false
          cachedOutputValid = false
        }
      }
    }

    val wp = T3GlassBackdropRegistry.wallpaper
    resolveConsumerScreenOriginFor(wp)
    val consumerOriginX = windowScreenOrigin[0]
    val consumerOriginY = windowScreenOrigin[1]
    val nextWallpaperOriginDeltaX = wp.originDeltaXFor(windowToken, consumerOriginX)
    val nextWallpaperOriginDeltaY = wp.originDeltaYFor(windowToken, consumerOriginY)
    val wallpaperPositionChanged =
      wp.renderNode != null &&
        (
          wp.positionVersion != lastDrawnWallpaperPositionVersion ||
            nextWallpaperOriginDeltaX != lastDrawnWallpaperOriginDeltaX ||
            nextWallpaperOriginDeltaY != lastDrawnWallpaperOriginDeltaY
          )

    val transformChanged = nextTransformKey != lastDrawnTransformKey
    val geometryOrAlphaChanged =
      nextAlphaQuantized != lastDrawnAlphaQuantized ||
        width != lastDrawnWidth ||
        height != lastDrawnHeight ||
        nextCorners != lastDrawnCorners ||
        wallpaperPositionChanged

    if (becameVisible || viewportChanged || transformChanged || geometryOrAlphaChanged) {
      if (backdropChannel.samplesContent) {
        contentConsumer?.updateBounds(
          windowX = nextBounds.left,
          windowY = nextBounds.top,
          width = nextBounds.width,
          height = nextBounds.height,
          bleedPx = lastConsumerBleedPx,
          visible = true,
          windowToken = windowToken,
        )
        invalidate()
      } else {
        // Re-refract visible wallpaper cards every slide frame using the shared pre-blurred
        // wallpaper texture instead of dragging a stale baked layer across the background.
        val hasWallpaperBounds = wp.renderNode != null && wp.width > 0 && wp.height > 0
        val newVisible =
          hasWallpaperBounds &&
            wp.overlapsWindowBounds(nextBounds, windowToken, consumerOriginX, consumerOriginY)
        val oldVisible =
          hasWallpaperBounds &&
            wp.overlapsWindowBounds(lastDrawnWindowBounds, windowToken, consumerOriginX, consumerOriginY)
        if (
          shouldInvalidateWallpaperSurfaceOnPreDraw(
            becameVisible = becameVisible,
            geometryOrAlphaChanged = geometryOrAlphaChanged,
            transformChanged = transformChanged,
            hasWallpaperBounds = hasWallpaperBounds,
            newOverlapsWallpaper = newVisible,
            oldOverlapsWallpaper = oldVisible,
          )
        ) {
          invalidate()
        } else {
          lastDrawnTransformKey = nextTransformKey
          lastDrawnWindowBounds = nextBounds
        }
      }
    }
    true
  }

  init {
    setWillNotDraw(false)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(
      MeasureSpec.getSize(widthMeasureSpec),
      MeasureSpec.getSize(heightMeasureSpec),
    )
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    // Yoga/Fabric lays out React children directly; keep LinearLayout from stacking children.
  }

  override fun clipToPaddingBox(canvas: Canvas) {
    // Handled in dispatchDraw via clipPath so animated cornerRadius props and borderRadius stay synced.
  }

  override fun dispatchDraw(canvas: Canvas) {
    if (childCount == 0 || width <= 0 || height <= 0 || !clipChildrenToRoundedBounds) {
      super.dispatchDraw(canvas)
      return
    }
    val density = resources.displayMetrics.density
    val w = width.toFloat()
    val h = height.toFloat()
    val corners = resolveCurrentCornerRadiiPx(w, h, density)
    updateClipPath(w, h, corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft)
    val save = canvas.save()
    applyClip(canvas, w, h, corners)
    try {
      super.dispatchDraw(canvas)
    } finally {
      canvas.restoreToCount(save)
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (!cornerRadiusTracker.preferPropOverStyle) {
      styleBorderRadiusDirty = true
    }
    cachedLensValid = false
    cachedEffectValid = false
    cachedRenderEffect = null
    cachedOutputValid = false
    if (w <= 0 || h <= 0) {
      cancelPendingOutputLayerPromotion()
      clearCachedOutputLayer()
    }
    syncConsumerVisibility()
    invalidate()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    syncConsumerVisibility(visibility)
    updatePreDrawTracking()
    if (visibility == View.VISIBLE && isConsumerVisible(visibility)) {
      invalidate()
    } else if (visibility != View.VISIBLE) {
      cancelPendingOutputLayerPromotion()
      clearCachedOutputLayer()
    }
  }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    syncConsumerVisibility()
    updatePreDrawTracking()
    if (visibility == View.VISIBLE && isConsumerVisible()) {
      invalidate()
    } else if (!isConsumerVisible()) {
      cancelPendingOutputLayerPromotion()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    cachedHasHeaderSurfaceAncestor = computeHasHeaderSurfaceAncestor()
    hasHeaderSurfaceAncestorCached = true
    styleBorderRadiusDirty = true
    lastDrawnTransformKey = null
    lastDrawnWindowBounds = GlassIntRect()
    lastDrawnAlphaQuantized = -1
    lastDrawnWidth = -1
    lastDrawnHeight = -1
    lastDrawnCorners = null
    lastDrawnWallpaperPositionVersion = -1L
    lastDrawnWallpaperOriginDeltaX = 0
    lastDrawnWallpaperOriginDeltaY = 0
    lastInViewport = true
    cachedLensValid = false
    disableAncestorStretchOverscroll()
    removeStyleListener = T3GlassRuntimeState.addListener { postInvalidate() }
    resubscribeBackdrop()
    updatePreDrawTracking()
  }

  // Android 12+ stretch overscroll warps ScrollView visuals outside View.getMatrix(), desyncing glass.
  private fun disableAncestorStretchOverscroll() {
    if (nested || backdropChannel == GlassBackdropChannel.NONE) return
    var current = parent
    while (current is View) {
      val name = current.javaClass.name
      if (
        current is ScrollView ||
        current is HorizontalScrollView ||
        name.contains("ScrollView") ||
        name.contains("RecyclerView")
      ) {
        if (current.overScrollMode != View.OVER_SCROLL_NEVER) {
          current.overScrollMode = View.OVER_SCROLL_NEVER
        }
      }
      current = current.parent
    }
  }

  override fun onDetachedFromWindow() {
    T3GlassBackdropRegistry.clearActiveHeader(this)
    unregisterPreDrawListener()
    cachedHasHeaderSurfaceAncestor = false
    hasHeaderSurfaceAncestorCached = false
    lastDrawnTransformKey = null
    lastDrawnWindowBounds = GlassIntRect()
    lastDrawnAlphaQuantized = -1
    lastDrawnWidth = -1
    lastDrawnHeight = -1
    lastDrawnCorners = null
    lastDrawnWallpaperPositionVersion = -1L
    lastDrawnWallpaperOriginDeltaX = 0
    lastDrawnWallpaperOriginDeltaY = 0
    cachedLensValid = false
    cachedEffectValid = false
    cachedRenderEffect = null
    lastLensRecordUptimeMs = Long.MIN_VALUE
    cancelPendingOutputLayerPromotion()
    clearCachedOutputLayer()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      lensNode?.discardDisplayList()
    }
    T3GlassBackdropRegistry.clearConsumerRenderDependencies(this)
    priorSiblingBackdrop.clear()
    super.onDetachedFromWindow()
    removeStyleListener?.invoke()
    removeStyleListener = null
    removeTiltListener?.invoke()
    removeTiltListener = null
    wallpaperConsumer?.dispose()
    wallpaperConsumer = null
    contentConsumer?.dispose()
    contentConsumer = null
    lastSyncedConsumerVisible = false
    lastInViewport = true
  }

  private fun updatePreDrawTracking() {
    val hasWallpaper = T3GlassBackdropRegistry.wallpaper.renderNode != null
    val shouldTrack = shouldTrackGlassPreDraw(
      isAttachedToWindow = isAttachedToWindow,
      nested = nested,
      backdropChannel = backdropChannel,
      hasWallpaper = hasWallpaper,
      followStyleBorderRadius = followStyleBorderRadius,
      isVisible = isConsumerVisible(),
    )
    if (shouldTrack && !preDrawRegistered) {
      val observer = viewTreeObserver
      if (observer.isAlive) {
        observer.addOnPreDrawListener(preDrawListener)
        preDrawRegistered = true
      }
    } else if (!shouldTrack && preDrawRegistered) {
      unregisterPreDrawListener()
    }
  }

  private fun unregisterPreDrawListener() {
    if (!preDrawRegistered) return
    val observer = viewTreeObserver
    if (observer.isAlive) {
      observer.removeOnPreDrawListener(preDrawListener)
    }
    preDrawRegistered = false
  }

  private fun resubscribeBackdrop() {
    wallpaperConsumer?.dispose()
    wallpaperConsumer = null
    contentConsumer?.dispose()
    contentConsumer = null
    updatePreDrawTracking()
    if (!isAttachedToWindow) {
      lastSyncedConsumerVisible = false
      syncTiltLightRegistration(false)
      return
    }
    if (backdropChannel == GlassBackdropChannel.NONE) {
      lastSyncedConsumerVisible = false
      syncTiltLightRegistration(false)
      return
    }
    val visible = isConsumerVisible()
    lastSyncedConsumerVisible = visible
    syncTiltLightRegistration(visible && (!backdropChannel.samplesContent || lastInViewport))
    wallpaperConsumer = T3GlassBackdropRegistry.wallpaper.registerConsumer(
      visible = visible,
      consumerView = this,
      needsScopeSnapshot = false,
      needsInScopeUpdates = false,
      beforeDrawCallback = { invalidateForBackdropBeforeDraw() },
    ) {
      invalidateForWallpaperAsync()
    }
    if (backdropChannel.samplesContent) {
      val insideScope = GlassPriorSiblingBackdrop.findOutermostBackdropScope(this) != null
      contentConsumer = T3GlassBackdropRegistry.content.registerConsumer(
        visible = visible,
        consumerView = this,
        needsScopeSnapshot = true,
        needsInScopeUpdates = insideScope,
        preferCoveringNestedScope = shouldPreferCoveringNestedScope(),
        beforeDrawCallback = { invalidateForBackdropBeforeDraw() },
      ) {
        invalidateForContentAsync()
      }
    }
  }

  override fun onDraw(canvas: Canvas) {
    if (width <= 0 || height <= 0) return
    val density = resources.displayMetrics.density
    val w = width.toFloat()
    val h = height.toFloat()
    val corners = resolveCurrentCornerRadiiPx(w, h, density)
    updateClipPath(w, h, corners.topLeft, corners.topRight, corners.bottomRight, corners.bottomLeft)

    val tuning = T3GlassRuntimeState.style.tuning(tuningGroup)
    val baseTintAlpha = Color.alpha(tintColor) / 255f
    val baseRimAlpha = Color.alpha(rimColor) / 255f
    val baseMaterial = tuning.resolve(
      GlassMaterial(
        frost = blurRadiusDp,
        bend = refraction,
        dispersion = dispersion,
        rim = baseRimAlpha,
        shine = shaderRimShine,
        saturation = saturation,
        tint = baseTintAlpha,
        reach = bendReachScale,
      ),
    )

    // Re-entrancy guard when a floating glass panel samples a prior sibling containing this card:
    // blit our already-recorded lens without recursing or mutating our own frame tracking state.
    if (T3GlassBackdropRegistry.isRecordingPriorSiblingBackdrop) {
      val effectiveTint = withAlpha(tintColor, baseMaterial.tint)
      val effectiveFallback = withAlpha(
        fallbackColor,
        resolveGlassFallbackAlpha(Color.alpha(fallbackColor) / 255f),
      )
      val node = lensNode
      val drewCached =
        !nested &&
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          canvas.isHardwareAccelerated &&
          node != null &&
          cachedLensValid &&
          node.hasDisplayList() &&
          T3GlassBackdropRegistry.tryRecordPriorSiblingConsumerDraw(this)
      if (drewCached) {
        canvas.save()
        applyClip(canvas, w, h, corners)
        if (cachedSliceTop != 0) {
          canvas.save()
          canvas.translate(0f, cachedSliceTop.toFloat())
          canvas.drawRenderNode(node)
          canvas.restore()
        } else {
          canvas.drawRenderNode(node)
        }
        if (!cachedEffectUsedQuartzCore && Color.alpha(effectiveTint) > 0) {
          fillPaint.color = effectiveTint
          canvas.drawRect(0f, 0f, w, h, fillPaint)
        }
        if (headerScrim) drawHeaderScrim(canvas, h, corners, alreadyClipped = true)
        canvas.restore()
      } else {
        if (Color.alpha(effectiveFallback) > 0) {
          drawAmbientGlassFill(canvas, w, h, effectiveFallback)
        }
        if (headerScrim) drawHeaderScrim(canvas, h, corners)
      }
      if (!drewCached || !cachedEffectUsedQuartzCore) {
        val rimAlpha =
          if (drewCached) baseMaterial.rim else resolveGlassFallbackRimAlpha(baseMaterial)
        drawSpecularRim(canvas, w, h, density, withAlpha(rimColor, rimAlpha))
      }
      return
    }

    val materializeLiveBackdrop = shouldMaterializeGlassAlpha(nested, backdropChannel)
    val accumulatedAlpha = computeViewToWindowMatrix(
      this,
      drawMatrix,
      drawMatrixValues,
      rootWindowLocation,
    )
    val transformKey = GlassTransformKey.fromMatrixValues(drawMatrixValues)
    val windowBounds = computeTransformedWindowBounds(drawMatrixValues, w, h)
    val quantizedAlpha =
      if (materializeLiveBackdrop) quantizeGlassAlpha(accumulatedAlpha) else GLASS_ALPHA_QUANTUM_STEPS
    val material = resolveGlassSurfaceMaterial(
      baseMaterial = baseMaterial,
      accumulatedAlpha = accumulatedAlpha,
      nested = nested,
      backdropChannel = backdropChannel,
    )

    lastDrawnTransformKey = transformKey
    lastDrawnWindowBounds = windowBounds
    lastDrawnAlphaQuantized = quantizedAlpha
    lastDrawnWidth = width
    lastDrawnHeight = height
    lastDrawnCorners = corners

    if (headerScrim && isShown && height > 0) {
      T3GlassBackdropRegistry.updateActiveHeader(this, windowBounds.top, windowBounds.height)
    } else if (!headerScrim) {
      T3GlassBackdropRegistry.clearActiveHeader(this)
    }

    val effectiveTint = withAlpha(tintColor, material.tint)
    // Fallback fills are already composited with ancestor alpha by HWUI; never scale by
    // materializedAlpha or nested views opening from alpha 0 record an empty DisplayList.
    val effectiveFallback = withAlpha(
      fallbackColor,
      resolveGlassFallbackAlpha(Color.alpha(fallbackColor) / 255f, 1f),
    )

    val liveBackdropResult = drawLiveBackdropIfAvailable(
      canvas = canvas,
      w = w,
      h = h,
      corners = corners,
      density = density,
      tuning = tuning,
      material = material,
      effectiveTint = effectiveTint,
      effectiveRimColor = withAlpha(rimColor, material.rim),
      transformKey = transformKey,
      windowBounds = windowBounds,
      quantizedAlpha = quantizedAlpha,
    )
    if (liveBackdropResult == LiveBackdropDrawResult.COMPOSITE_WITH_RIM) {
      return
    }
    val drewLiveBackdrop = liveBackdropResult != LiveBackdropDrawResult.NONE
    if (!drewLiveBackdrop) {
      if (Color.alpha(effectiveFallback) > 0) {
        drawAmbientGlassFill(canvas, w, h, effectiveFallback)
      }
      if (headerScrim) drawHeaderScrim(canvas, h, corners)
    }

    val effectiveRimAlpha =
      if (drewLiveBackdrop) material.rim else resolveGlassFallbackRimAlpha(baseMaterial)
    drawSpecularRim(canvas, w, h, density, withAlpha(rimColor, effectiveRimAlpha))
  }

  private enum class LiveBackdropDrawResult {
    NONE,
    BACKDROP_ONLY,
    COMPOSITE_WITH_RIM,
  }

  private fun applyClip(canvas: Canvas, w: Float, h: Float, corners: GlassCornerRadiiPx) {
    if (corners.isRectangular) {
      canvas.clipRect(0f, 0f, w, h)
    } else {
      canvas.clipPath(clipPath)
    }
  }

  private fun drawLiveBackdropIfAvailable(
    canvas: Canvas,
    w: Float,
    h: Float,
    corners: GlassCornerRadiiPx,
    density: Float,
    tuning: GlassTuning,
    material: GlassMaterial,
    effectiveTint: Int,
    effectiveRimColor: Int,
    transformKey: GlassTransformKey,
    windowBounds: GlassIntRect,
    quantizedAlpha: Int,
  ): LiveBackdropDrawResult {
    if (nested || Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !canvas.isHardwareAccelerated) {
      if (cachedLensValid) {
        cachedLensValid = false
        clearCachedOutputLayer()
        lensNode?.discardDisplayList()
      }
      T3GlassBackdropRegistry.clearConsumerRenderDependencies(this)
      return LiveBackdropDrawResult.NONE
    }
    if (backdropChannel == GlassBackdropChannel.NONE) {
      if (cachedLensValid) {
        cachedLensValid = false
        clearCachedOutputLayer()
        lensNode?.discardDisplayList()
      }
      T3GlassBackdropRegistry.clearConsumerRenderDependencies(this)
      return LiveBackdropDrawResult.NONE
    }
    if (!invertMatrix3x3(drawMatrixValues, windowToViewValues)) {
      cachedLensValid = false
      clearCachedOutputLayer()
      lensNode?.discardDisplayList()
      T3GlassBackdropRegistry.clearConsumerRenderDependencies(this)
      return LiveBackdropDrawResult.NONE
    }
    windowToViewMatrix.setValues(windowToViewValues)

    val wallpaperSlot = T3GlassBackdropRegistry.wallpaper
    val hasWallpaper = !wallpaperSlot.isRecording && wallpaperSlot.renderNode != null
    val outermostScope = GlassPriorSiblingBackdrop.findOutermostBackdropScope(this)
    val sampleContent = backdropChannel.samplesContent
    val preferCoveringNested = shouldPreferCoveringNestedScope()
    val rawScopes = if (sampleContent) {
      T3GlassBackdropRegistry.findSampleableScopes(
        consumerBounds = windowBounds,
        consumerWindowToken = windowToken,
        consumerView = this,
        preferCoveringNestedScope = preferCoveringNested,
      )
    } else {
      emptyList()
    }
    val priorSiblingSignature = if (sampleContent && outermostScope != null) {
      priorSiblingBackdrop.collect(this, outermostScope, windowBounds, rawScopes)
    } else {
      priorSiblingBackdrop.clear()
      0L
    }
    val drawableScopes = priorSiblingBackdrop.filterUncoveredScopes(rawScopes)
    val hasContentScopes = drawableScopes.isNotEmpty()
    val hasPriorSiblings = priorSiblingBackdrop.isNotEmpty
    val hasContent = hasContentScopes || hasPriorSiblings

    val useQuartzCoreAgsl =
      lens != null &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        shouldUseAgslLens(material)
    val isDark = resolveDarkMode()
    val clarity = T3GlassRuntimeState.clarity
    val glassMode =
      if (glassMaterial.equals("clear", ignoreCase = true) || headerScrim) {
        QuartzCoreGlassMode.CLEAR
      } else {
        QuartzCoreGlassMode.REGULAR
      }
    val recipe = if (useQuartzCoreAgsl) {
      resolveQuartzCoreRecipe(
        sideDp = min(w, h) / density.coerceAtLeast(0.5f),
        dark = isDark,
        density = density,
        clarity = clarity,
        mode = glassMode,
      )
    } else {
      null
    }
    val alphaScale = quantizedAlpha / GLASS_ALPHA_QUANTUM_STEPS.toFloat()
    val frostPx = if (recipe != null && tuning.frost == null) {
      (recipe.preBlurDp * density * alphaScale).coerceAtLeast(0f)
    } else {
      (material.frost * density).coerceAtLeast(0f)
    }
    val consumerBleedPx = (frostPx * 2.5f).toInt().coerceAtLeast(32)
    lastConsumerBleedPx = consumerBleedPx
    val drawRoot = if (isAttachedToWindow) rootView else null
    val inViewport =
      !sampleContent ||
        isGlassSurfaceInViewport(
          windowBounds = windowBounds,
          viewportWidth = drawRoot?.width ?: 0,
          viewportHeight = drawRoot?.height ?: 0,
          bleedPx = consumerBleedPx,
        )
    lastInViewport = inViewport
    contentConsumer?.setSamplingRoles(
      needsScopeSnapshot = sampleContent,
      needsInScopeUpdates = outermostScope != null && hasPriorSiblings,
      preferCoveringNestedScope = preferCoveringNested,
    )
    contentConsumer?.updateBounds(
      windowX = windowBounds.left,
      windowY = windowBounds.top,
      width = windowBounds.width,
      height = windowBounds.height,
      bleedPx = consumerBleedPx,
      visible = isConsumerVisible() && inViewport,
      windowToken = windowToken,
    )
    if (sampleContent && !inViewport) {
      return LiveBackdropDrawResult.NONE
    }

    if (!hasWallpaper && !hasContent) {
      if (cachedLensValid) {
        cachedLensValid = false
        clearCachedOutputLayer()
        lensNode?.discardDisplayList()
      }
      T3GlassBackdropRegistry.clearConsumerRenderDependencies(this)
      return LiveBackdropDrawResult.NONE
    }
    val node = lensNode ?: return LiveBackdropDrawResult.NONE

    // Skip GPU recording when completely outside the wallpaper viewport (e.g. offscreen pager tab).
    resolveConsumerScreenOriginFor(wallpaperSlot)
    val consumerOriginX = windowScreenOrigin[0]
    val consumerOriginY = windowScreenOrigin[1]
    val wallpaperOriginDeltaX = wallpaperSlot.originDeltaXFor(windowToken, consumerOriginX)
    val wallpaperOriginDeltaY = wallpaperSlot.originDeltaYFor(windowToken, consumerOriginY)
    if (hasWallpaper && !hasContent) {
      val overlapsWallpaper = wallpaperSlot.overlapsWindowBounds(
        bounds = windowBounds,
        consumerWindowToken = windowToken,
        consumerScreenOriginX = consumerOriginX,
        consumerScreenOriginY = consumerOriginY,
      )
      if (!overlapsWallpaper) return LiveBackdropDrawResult.NONE
    }

    return runCatching {
      val wallpaperVersion = if (hasWallpaper) wallpaperSlot.version else -1L
      val wallpaperPositionVersion = if (hasWallpaper) wallpaperSlot.positionVersion else -1L
      val contentVersion =
        if (hasContentScopes) T3GlassBackdropRegistry.sampledScopesVersion(drawableScopes) else -1L
      // Descendant in-scope dirtying is delivered per-consumer via notifyContentChangingBeforeDraw;
      // only whole-scope structural changes invalidate every in-scope glass cache together.
      val scopeLocalVersion =
        if (hasPriorSiblings && outermostScope != null) outermostScope.structuralLocalVersion else -1L
      val styleRevision = T3GlassRuntimeState.revision
      val effectiveVeilColor =
        if (!hasContentScopes) {
          val ancestorVeil = GlassPriorSiblingBackdrop.findAncestorBackdropVeilColor(this)
          if (ancestorVeil == 0 && sampleContent) {
            T3GlassBackdropRegistry.findUnsampledScopeVeilColor(windowBounds, windowToken, this)
          } else {
            ancestorVeil
          }
        } else {
          0
        }
      val bleedPx = (frostPx * 2.5f + 56f * density).toInt().coerceAtLeast(64)
      val windowW = rootView?.width?.takeIf { it > 0 } ?: resources.displayMetrics.widthPixels
      val windowH = rootView?.height?.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels
      val viewportW = wallpaperSlot.width.takeIf { it > 0 } ?: windowW
      val viewportH = wallpaperSlot.height.takeIf { it > 0 } ?: windowH
      val screenW = windowW.coerceAtLeast(viewportW)
      val screenH = windowH.coerceAtLeast(viewportH)
      val slice = computeTransformAwareViewportSlice(
        viewToWindowMatrix = drawMatrixValues,
        windowToViewMatrix = windowToViewValues,
        viewHeight = height,
        screenWidth = screenW,
        screenHeight = screenH,
        bleedPx = bleedPx,
        previousSliceTop = if (cachedLensValid && cachedLensH == height) cachedSliceTop else -1,
        previousSliceHeight = if (cachedLensValid && cachedLensH == height) cachedSliceH else 0,
        quantumPx = SLICE_QUANTUM_PX,
      )
      val sliceTop = slice.sliceTop
      val sliceH = slice.sliceHeight.coerceAtLeast(1)
      // Shared blurred wallpaper cache avoids per-card Gaussian blur on resting cards; bypass while
      // alpha-fading, when QuartzCore recipe requires zero pre-blur, or while an animated live
      // wallpaper (ASCII Animals) is streaming frames so we never rebuild a full-screen blur FBO 30x/sec.
      val wallpaperLiveAnimated = hasWallpaper && wallpaperSlot.isLiveAnimated
      val canPreBlurWallpaper =
        hasWallpaper &&
          !wallpaperLiveAnimated &&
          !hasContent &&
          quantizedAlpha == GLASS_ALPHA_QUANTUM_STEPS &&
          frostPx > 0.25f &&
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

      val sameNonTransformState =
        cachedLensValid &&
          node.hasDisplayList() &&
          cachedLensW == width &&
          cachedLensH == height &&
          cachedSliceTop == sliceTop &&
          cachedSliceH == sliceH &&
          cachedLensAlphaQuantized == quantizedAlpha &&
          cachedWallpaperVersion == wallpaperVersion &&
          cachedWallpaperPositionVersion == wallpaperPositionVersion &&
          cachedWallpaperOriginDeltaX == wallpaperOriginDeltaX &&
          cachedWallpaperOriginDeltaY == wallpaperOriginDeltaY &&
          cachedContentVersion == contentVersion &&
          cachedScopeLocalVersion == scopeLocalVersion &&
          cachedPriorSiblingSignature == priorSiblingSignature &&
          cachedStyleRevision == styleRevision &&
          cachedPropRevision == localPropRevision &&
          cachedVeilColor == effectiveVeilColor &&
          (canPreBlurWallpaper || !cachedUsedPreBlurredWallpaper)

      val sameGeometryAsCachedLens =
        cachedLensW == width &&
          cachedLensH == height &&
          cachedSliceTop == sliceTop &&
          cachedSliceH == sliceH &&
          cachedLensTransformKey == transformKey &&
          cachedLensAlphaQuantized == quantizedAlpha
      val nowUptimeMs = SystemClock.uptimeMillis()
      val elapsedSinceLastLensRecordMs =
        if (lastLensRecordUptimeMs == Long.MIN_VALUE) {
          OUTPUT_LAYER_BURST_WINDOW_MS
        } else {
          (nowUptimeMs - lastLensRecordUptimeMs).coerceAtLeast(0L)
        }

      val cacheMatches = sameNonTransformState && cachedLensTransformKey == transformKey
      val outNode = cachedOutputNode

      var usedPreBlurredWallpaper = cachedUsedPreBlurredWallpaper
      if (!cacheMatches) {
        cachedOutputValid = false
        usedPreBlurredWallpaper = false
        recordedScopeDependencies.clear()
        node.setPosition(0, 0, width, sliceH)
        val recording = node.beginRecording(width, sliceH)
        val drawn = try {
          var anyDrawn = false
          if (hasWallpaper) {
            // Pre-fill offscreen voids with opaque fallback only when the lens extends beyond
            // the opaque wallpaper viewport; skip redundant full-FBO overdraw when fully covered.
            if (
              !wallpaperSlot.coversWindowBounds(
                bounds = windowBounds,
                consumerWindowToken = windowToken,
                consumerScreenOriginX = consumerOriginX,
                consumerScreenOriginY = consumerOriginY,
              )
            ) {
              recording.drawColor(
                Color.rgb(
                  Color.red(fallbackColor),
                  Color.green(fallbackColor),
                  Color.blue(fallbackColor),
                ),
              )
            }
          } else if (
            shouldFillOpaqueContentBackdropBase(
              hasWallpaper = false,
              hasContent = hasContent,
            )
          ) {
            recording.drawColor(ASCII_CONTENT_BACKDROP_BASE_COLOR)
          }

          // Concatenate inverse view->window transform so wallpaper and content drawn at window
          // coordinates stay screen-locked after hwui applies this view's forward transform.
          recording.save()
          if (sliceTop != 0) {
            recording.translate(0f, -sliceTop.toFloat())
          }
          recording.concat(windowToViewMatrix)

          if (hasWallpaper) {
            if (canPreBlurWallpaper && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
              usedPreBlurredWallpaper = wallpaperSlot.drawBlurredInto(
                canvas = recording,
                consumerWindowX = 0,
                consumerWindowY = 0,
                blurRadiusPx = frostPx,
                consumerWindowToken = windowToken,
                consumerScreenOriginX = consumerOriginX,
                consumerScreenOriginY = consumerOriginY,
              )
            }
            if (usedPreBlurredWallpaper) {
              anyDrawn = true
            } else {
              anyDrawn = wallpaperSlot.drawInto(
                canvas = recording,
                consumerWindowX = 0,
                consumerWindowY = 0,
                consumerWindowToken = windowToken,
                consumerScreenOriginX = consumerOriginX,
                consumerScreenOriginY = consumerOriginY,
              ) || anyDrawn
            }
          }
          if (Color.alpha(effectiveVeilColor) > 0) {
            recording.drawColor(effectiveVeilColor)
            anyDrawn = true
          }
          if (hasContentScopes) {
            anyDrawn = T3GlassBackdropRegistry.drawContentIntoWindowCanvas(
              canvas = recording,
              scopes = drawableScopes,
              consumerBounds = windowBounds,
              consumerWindowToken = windowToken,
              consumerView = this,
              drawnOut = recordedScopeDependencies,
            ) || anyDrawn
          }
          if (hasPriorSiblings) {
            T3GlassBackdropRegistry.beginPriorSiblingRenderRecording(this)
            val priorDrawn = try {
              priorSiblingBackdrop.drawIntoWindowCanvas(recording, outermostScope)
            } finally {
              recordedScopeDependencies.addAll(T3GlassBackdropRegistry.endPriorSiblingRenderRecording())
            }
            anyDrawn = priorDrawn || anyDrawn
          }
          recording.restore()
          anyDrawn
        } finally {
          node.endRecording()
        }
        if (!drawn || !node.hasDisplayList()) {
          cachedLensValid = false
          recordedScopeDependencies.clear()
          T3GlassBackdropRegistry.clearConsumerRenderDependencies(this)
          return@runCatching LiveBackdropDrawResult.NONE
        }
        T3GlassBackdropRegistry.updateConsumerRenderDependencies(
          consumerToken = this,
          consumerView = this,
          drawnScopes = recordedScopeDependencies,
        )
        recordedScopeDependencies.clear()

        cachedLensTransformKey = transformKey
        cachedLensAlphaQuantized = quantizedAlpha
        cachedLensW = width
        cachedLensH = height
        cachedSliceTop = sliceTop
        cachedSliceH = sliceH
        cachedWallpaperVersion = wallpaperVersion
        cachedWallpaperPositionVersion = wallpaperPositionVersion
        cachedWallpaperOriginDeltaX = wallpaperOriginDeltaX
        cachedWallpaperOriginDeltaY = wallpaperOriginDeltaY
        cachedContentVersion = contentVersion
        cachedScopeLocalVersion = scopeLocalVersion
        cachedPriorSiblingSignature = priorSiblingSignature
        cachedStyleRevision = styleRevision
        cachedPropRevision = localPropRevision
        cachedVeilColor = effectiveVeilColor
        cachedUsedPreBlurredWallpaper = usedPreBlurredWallpaper
        cachedLensValid = true
        lastLensRecordUptimeMs = nowUptimeMs
      } else if (hasContent) {
        T3GlassBackdropRegistry.refreshConsumerRenderDependencies(
          consumerToken = this,
          consumerView = this,
        )
      }
      lastDrawnWallpaperPositionVersion = wallpaperPositionVersion
      lastDrawnWallpaperOriginDeltaX = wallpaperOriginDeltaX
      lastDrawnWallpaperOriginDeltaY = wallpaperOriginDeltaY

      // Evaluate RenderEffect outside display-list recording so live borderRadius animations
      // update the AGSL SDF on the same frame without re-recording the backdrop RenderNode.
      val lensBlurPx = if (usedPreBlurredWallpaper) 0f else frostPx
      val alreadyPreBlurredPx = if (usedPreBlurredWallpaper) frostPx else 0f
      val chromaticTintAmount = resolveChromaticGlassTintAmount(tintColor)
      val chromaticTintArgb = if (chromaticTintAmount > 0.001f) tintColor else 0
      val bendScale = tuning.bend ?: 1f
      val reachScale = tuning.reach ?: 1f
      val tiltLight = if (useQuartzCoreAgsl) T3GlassTiltLight.current else GlassTiltLightState.DEFAULT
      val effectMatches =
        cachedEffectValid &&
          cachedEffectUsedQuartzCore == useQuartzCoreAgsl &&
          cachedEffectW == w &&
          cachedEffectH == h &&
          cachedEffectTl == corners.topLeft &&
          cachedEffectTr == corners.topRight &&
          cachedEffectBr == corners.bottomRight &&
          cachedEffectBl == corners.bottomLeft &&
          cachedEffectDensity == density &&
          cachedEffectReach == reachScale &&
          cachedEffectBlur == lensBlurPx &&
          cachedEffectAlreadyBlurredPx == alreadyPreBlurredPx &&
          cachedEffectDark == isDark &&
          cachedEffectClarity == clarity &&
          cachedEffectGlassMode == glassMode &&
          cachedEffectChromaticTintArgb == chromaticTintArgb &&
          cachedEffectOpenLeft == openLeftEdge &&
          cachedEffectOpenRight == openRightEdge &&
          cachedEffectHeaderScrim == headerScrim &&
          cachedEffectAlphaQuantized == quantizedAlpha &&
          cachedEffectStyleRevision == styleRevision &&
          cachedEffectPropRevision == localPropRevision &&
          cachedEffectSliceH == sliceH &&
          cachedEffectSliceTop == sliceTop &&
          cachedEffectTiltX == tiltLight.lightX &&
          cachedEffectTiltY == tiltLight.lightY &&
          cachedEffectTiltPrimary == tiltLight.primaryGain &&
          cachedEffectTiltCounter == tiltLight.counterGain

      if (!effectMatches) {
        cachedOutputValid = false
        val activeLens = lens
        val renderEffect = if (
          activeLens != null &&
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
          useQuartzCoreAgsl
        ) {
          activeLens.androidEffect(
            width = w,
            height = h,
            topLeft = corners.topLeft,
            topRight = corners.topRight,
            bottomRight = corners.bottomRight,
            bottomLeft = corners.bottomLeft,
            density = density,
            dark = isDark,
            clarity = clarity,
            mode = glassMode,
            chromaticTintArgb = chromaticTintArgb,
            chromaticTintAmount = chromaticTintAmount,
            preBlurOverridePx = lensBlurPx,
            alreadyPreBlurredPx = alreadyPreBlurredPx,
            bendScale = bendScale,
            reachScale = reachScale,
            openLeft = openLeftEdge,
            openRight = openRightEdge,
            headerScrim = headerScrim,
            alphaScale = alphaScale,
            nodeHeight = sliceH.toFloat(),
            coordOffsetY = sliceTop.toFloat(),
            tiltLight = tiltLight,
          )
        } else if (lensBlurPx > 0.25f) {
          RenderEffect.createBlurEffect(lensBlurPx, lensBlurPx, Shader.TileMode.CLAMP)
        } else {
          null
        }
        cachedRenderEffect = renderEffect
        cachedEffectUsedQuartzCore = useQuartzCoreAgsl && renderEffect != null
        cachedEffectW = w
        cachedEffectH = h
        cachedEffectTl = corners.topLeft
        cachedEffectTr = corners.topRight
        cachedEffectBr = corners.bottomRight
        cachedEffectBl = corners.bottomLeft
        cachedEffectDensity = density
        cachedEffectReach = reachScale
        cachedEffectBlur = lensBlurPx
        cachedEffectAlreadyBlurredPx = alreadyPreBlurredPx
        cachedEffectDark = isDark
        cachedEffectClarity = clarity
        cachedEffectGlassMode = glassMode
        cachedEffectChromaticTintArgb = chromaticTintArgb
        cachedEffectOpenLeft = openLeftEdge
        cachedEffectOpenRight = openRightEdge
        cachedEffectHeaderScrim = headerScrim
        cachedEffectAlphaQuantized = quantizedAlpha
        cachedEffectStyleRevision = styleRevision
        cachedEffectPropRevision = localPropRevision
        cachedEffectSliceH = sliceH
        cachedEffectSliceTop = sliceTop
        cachedEffectTiltX = tiltLight.lightX
        cachedEffectTiltY = tiltLight.lightY
        cachedEffectTiltPrimary = tiltLight.primaryGain
        cachedEffectTiltCounter = tiltLight.counterGain
        cachedEffectValid = true
        node.setRenderEffect(renderEffect)
      }

      val quartzCoreRendered = cachedEffectUsedQuartzCore

      // Promote stationary post-RenderEffect glass to a GPU compositing layer. When unsliced,
      // bake the rounded clip, tint, header scrim, and specular rim into the layer too so steady
      // typing frames blit one unclipped texture instead of issuing per-surface CircularRRectOps.
      val isStationaryDraw = cacheMatches && effectMatches
      val useCachedOutput =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          outNode != null &&
          shouldUpdateGlassOutputLayerInPlace(
            width = width,
            sliceHeight = sliceH,
            hasRenderEffect = cachedRenderEffect != null,
            isStationaryDraw = isStationaryDraw,
            effectMatches = effectMatches,
            sameGeometryAsCachedLens = sameGeometryAsCachedLens,
            elapsedSinceLastLensRecordMs = elapsedSinceLastLensRecordMs,
            outputLayerActive = cachedOutputLayerActive,
            isLiveAnimated = wallpaperLiveAnimated,
          )
      val bakeComposite = useCachedOutput && sliceTop == 0
      if (bakeComposite) {
        cancelPendingOutputLayerPromotion()
        val outputMatches =
          cachedOutputValid &&
            outNode.hasDisplayList() &&
            cachedOutputIncludesChrome &&
            cachedOutputUsedQuartzCore == quartzCoreRendered &&
            cachedOutputTint == effectiveTint &&
            cachedOutputRim == effectiveRimColor &&
            cachedOutputHeaderScrim == headerScrim &&
            cachedOutputOpenLeft == openLeftEdge &&
            cachedOutputOpenRight == openRightEdge
        if (!outputMatches) {
          outNode.setPosition(0, 0, width, sliceH)
          outNode.setUseCompositingLayer(true, null)
          cachedOutputLayerActive = true
          val outputRecording = outNode.beginRecording(width, sliceH)
          try {
            outputRecording.save()
            applyClip(outputRecording, w, h, corners)
            outputRecording.drawRenderNode(node)
            if (!quartzCoreRendered && Color.alpha(effectiveTint) > 0) {
              fillPaint.color = effectiveTint
              outputRecording.drawRect(0f, 0f, w, h, fillPaint)
            }
            if (headerScrim) drawHeaderScrim(outputRecording, h, corners, alreadyClipped = true)
            outputRecording.restore()
            if (!quartzCoreRendered) {
              drawSpecularRim(outputRecording, w, h, density, effectiveRimColor)
            }
          } finally {
            outNode.endRecording()
          }
          cachedOutputValid = outNode.hasDisplayList()
          cachedOutputIncludesChrome = cachedOutputValid
          cachedOutputUsedQuartzCore = quartzCoreRendered
          cachedOutputTint = effectiveTint
          cachedOutputRim = effectiveRimColor
          cachedOutputHeaderScrim = headerScrim
          cachedOutputOpenLeft = openLeftEdge
          cachedOutputOpenRight = openRightEdge
        }
        if (cachedOutputValid && outNode.hasDisplayList()) {
          canvas.drawRenderNode(outNode)
          return@runCatching LiveBackdropDrawResult.COMPOSITE_WITH_RIM
        }
      }

      val drawNode = if (useCachedOutput) {
        cancelPendingOutputLayerPromotion()
        if (!cachedOutputValid || !outNode.hasDisplayList() || cachedOutputIncludesChrome) {
          outNode.setPosition(0, 0, width, sliceH)
          outNode.setUseCompositingLayer(true, null)
          cachedOutputLayerActive = true
          val outputRecording = outNode.beginRecording(width, sliceH)
          try {
            outputRecording.drawRenderNode(node)
          } finally {
            outNode.endRecording()
          }
          cachedOutputValid = outNode.hasDisplayList()
          cachedOutputIncludesChrome = false
        }
        if (cachedOutputValid && outNode.hasDisplayList()) outNode else node
      } else {
        if (cachedOutputValid || cachedOutputLayerActive) {
          clearCachedOutputLayer()
        }
        if (
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
          outNode != null &&
          shouldScheduleGlassOutputLayerPromotion(
            width = width,
            sliceHeight = sliceH,
            hasRenderEffect = cachedRenderEffect != null,
            isStationaryDraw = isStationaryDraw,
            outputLayerActive = cachedOutputLayerActive,
            isLiveAnimated = wallpaperLiveAnimated,
          )
        ) {
          scheduleOutputLayerPromotion()
        } else {
          cancelPendingOutputLayerPromotion()
        }
        node
      }

      canvas.save()
      applyClip(canvas, w, h, corners)
      if (sliceTop != 0) {
        canvas.save()
        canvas.translate(0f, sliceTop.toFloat())
        canvas.drawRenderNode(drawNode)
        canvas.restore()
      } else {
        canvas.drawRenderNode(drawNode)
      }
      if (!quartzCoreRendered && Color.alpha(effectiveTint) > 0) {
        fillPaint.color = effectiveTint
        canvas.drawRect(0f, 0f, w, h, fillPaint)
      }
      if (headerScrim) drawHeaderScrim(canvas, h, corners, alreadyClipped = true)
      canvas.restore()
      if (quartzCoreRendered) {
        LiveBackdropDrawResult.COMPOSITE_WITH_RIM
      } else {
        LiveBackdropDrawResult.BACKDROP_ONLY
      }
    }.onFailure {
      Log.e(LOG_TAG, "Failed to draw live glass backdrop", it)
    }.getOrDefault(LiveBackdropDrawResult.NONE)
  }

  private fun drawAmbientGlassFill(canvas: Canvas, w: Float, h: Float, fallback: Int) {
    if (
      ambientFillPaint.shader == null ||
      cachedAmbientW != w ||
      cachedAmbientH != h ||
      cachedAmbientColor != fallback
    ) {
      cachedAmbientW = w
      cachedAmbientH = h
      cachedAmbientColor = fallback
      val baseAlpha = (Color.alpha(fallback) / 255f).coerceIn(0f, 1f)
      val topLight = blendRgb(fallback, Color.WHITE, 0.16f)
      val bottomDeep = blendRgb(fallback, Color.BLACK, 0.14f)
      ambientFillPaint.shader = LinearGradient(
        0f,
        0f,
        w,
        h,
        intArrayOf(
          withAlpha(topLight, (baseAlpha * 0.90f).coerceIn(0f, 1f)),
          withAlpha(fallback, baseAlpha),
          withAlpha(bottomDeep, baseAlpha),
        ),
        AMBIENT_STOPS,
        Shader.TileMode.CLAMP,
      )
    }
    canvas.drawPath(clipPath, ambientFillPaint)
  }

  private fun drawHeaderScrim(
    canvas: Canvas,
    h: Float,
    corners: GlassCornerRadiiPx,
    alreadyClipped: Boolean = false,
  ) {
    // Exact CodexBar-android GlassTopBar vertical scrim: black top -> clear glass bottom.
    if (scrimPaint.shader == null || cachedScrimH != h) {
      cachedScrimH = h
      scrimPaint.shader = LinearGradient(
        0f,
        0f,
        0f,
        h,
        HEADER_SCRIM_COLORS,
        HEADER_SCRIM_STOPS,
        Shader.TileMode.CLAMP,
      )
    }
    if (alreadyClipped) {
      canvas.drawRect(0f, 0f, width.toFloat(), h, scrimPaint)
      return
    }
    canvas.save()
    applyClip(canvas, width.toFloat(), h, corners)
    canvas.drawRect(0f, 0f, width.toFloat(), h, scrimPaint)
    canvas.restore()
  }

  private fun drawSpecularRim(canvas: Canvas, w: Float, h: Float, density: Float, rim: Int) {
    val rimAlphaInt = Color.alpha(rim)
    if (rimAlphaInt <= 0) return
    val baseAlpha = rimAlphaInt / 255f
    val strokeWidth = 1.0f * density
    rimPaint.strokeWidth = strokeWidth
    val hasOpenEdge = openLeftEdge || openRightEdge
    if (
      rimPaint.shader == null ||
      cachedRimW != w ||
      cachedRimH != h ||
      cachedRimColor != rim ||
      cachedRimHasOpenEdge != hasOpenEdge
    ) {
      cachedRimW = w
      cachedRimH = h
      cachedRimColor = rim
      cachedRimHasOpenEdge = hasOpenEdge
      // Vertical gradient keeps top/bottom rim alpha identical across flush split pane headers.
      val gradientEndX = if (hasOpenEdge) 0f else w
      val topHighlight = blendRgb(rim, Color.WHITE, 0.28f)
      val warmBounce = blendRgb(rim, WARM_RIM_BOUNCE, 0.14f)
      rimPaint.shader = LinearGradient(
        0f,
        0f,
        gradientEndX,
        h,
        intArrayOf(
          withAlpha(topHighlight, (baseAlpha * 1.08f).coerceIn(0f, 1f)),
          withAlpha(rim, baseAlpha * 0.54f),
          withAlpha(rim, baseAlpha * 0.30f),
          withAlpha(rim, baseAlpha * 0.58f),
          withAlpha(warmBounce, (baseAlpha * 0.86f).coerceIn(0f, 1f)),
        ),
        RIM_STOPS,
        Shader.TileMode.CLAMP,
      )
    }
    buildRimPath(
      path = rimPath,
      rect = rimRect,
      outRadii = rimRadii,
      w = w,
      h = h,
      inset = strokeWidth * 0.5f,
      hasOpenEdge = hasOpenEdge,
    )
    canvas.drawPath(rimPath, rimPaint)

    if (shouldDrawGlassInnerBevel(w, h, density, baseAlpha)) {
      val innerStrokeWidth = 0.75f * density
      innerBevelPaint.strokeWidth = innerStrokeWidth
      if (
        innerBevelPaint.shader == null ||
        cachedInnerBevelH != h ||
        cachedInnerBevelAlpha != rimAlphaInt
      ) {
        cachedInnerBevelH = h
        cachedInnerBevelAlpha = rimAlphaInt
        val intensity = (baseAlpha * 2.2f).coerceIn(0f, 1f)
        innerBevelPaint.shader = LinearGradient(
          0f,
          0f,
          0f,
          h,
          intArrayOf(
            withAlpha(Color.WHITE, (0.14f * intensity).coerceIn(0f, 0.18f)),
            Color.TRANSPARENT,
            Color.TRANSPARENT,
            withAlpha(Color.BLACK, (0.22f * intensity).coerceIn(0f, 0.24f)),
          ),
          INNER_BEVEL_STOPS,
          Shader.TileMode.CLAMP,
        )
      }
      buildRimPath(
        path = innerBevelPath,
        rect = innerBevelRect,
        outRadii = innerBevelRadii,
        w = w,
        h = h,
        inset = strokeWidth + innerStrokeWidth * 0.5f,
        hasOpenEdge = hasOpenEdge,
      )
      canvas.drawPath(innerBevelPath, innerBevelPaint)
    }
  }

  private fun buildRimPath(
    path: Path,
    rect: RectF,
    outRadii: FloatArray,
    w: Float,
    h: Float,
    inset: Float,
    hasOpenEdge: Boolean,
  ) {
    val left = inset
    val top = inset
    val right = (w - inset).coerceAtLeast(inset)
    val bottom = (h - inset).coerceAtLeast(inset)
    rect.set(left, top, right, bottom)
    for (i in outRadii.indices) {
      outRadii[i] = (radii[i] - inset).coerceAtLeast(0f)
    }
    path.reset()
    if (!hasOpenEdge) {
      path.addRoundRect(rect, outRadii, Path.Direction.CW)
      return
    }
    val maxCorner = minOf((right - left) * 0.5f, (bottom - top) * 0.5f).coerceAtLeast(0f)
    val tl = if (openLeftEdge) 0f else outRadii[0].coerceAtMost(maxCorner)
    val tr = if (openRightEdge) 0f else outRadii[2].coerceAtMost(maxCorner)
    val br = if (openRightEdge) 0f else outRadii[4].coerceAtMost(maxCorner)
    val bl = if (openLeftEdge) 0f else outRadii[6].coerceAtMost(maxCorner)
    when {
      openLeftEdge && openRightEdge -> {
        path.moveTo(0f, top)
        path.lineTo(w, top)
        path.moveTo(0f, bottom)
        path.lineTo(w, bottom)
      }
      openLeftEdge -> {
        path.moveTo(0f, top)
        path.lineTo(right - tr, top)
        if (tr > 0f) {
          rimArcRect.set(right - 2f * tr, top, right, top + 2f * tr)
          path.arcTo(rimArcRect, -90f, 90f, false)
        }
        path.lineTo(right, bottom - br)
        if (br > 0f) {
          rimArcRect.set(right - 2f * br, bottom - 2f * br, right, bottom)
          path.arcTo(rimArcRect, 0f, 90f, false)
        }
        path.lineTo(0f, bottom)
      }
      else -> {
        path.moveTo(w, bottom)
        path.lineTo(left + bl, bottom)
        if (bl > 0f) {
          rimArcRect.set(left, bottom - 2f * bl, left + 2f * bl, bottom)
          path.arcTo(rimArcRect, 90f, 90f, false)
        }
        path.lineTo(left, top + tl)
        if (tl > 0f) {
          rimArcRect.set(left, top, left + 2f * tl, top + 2f * tl)
          path.arcTo(rimArcRect, 180f, 90f, false)
        }
        path.lineTo(w, top)
      }
    }
  }

  private fun updateClipPath(w: Float, h: Float, tl: Float, tr: Float, br: Float, bl: Float) {
    if (
      cachedClipW == w &&
      cachedClipH == h &&
      cachedClipTl == tl &&
      cachedClipTr == tr &&
      cachedClipBr == br &&
      cachedClipBl == bl
    ) {
      return
    }
    cachedClipW = w
    cachedClipH = h
    cachedClipTl = tl
    cachedClipTr = tr
    cachedClipBr = br
    cachedClipBl = bl
    boundsRect.set(0f, 0f, w, h)
    radii[0] = tl
    radii[1] = tl
    radii[2] = tr
    radii[3] = tr
    radii[4] = br
    radii[5] = br
    radii[6] = bl
    radii[7] = bl
    clipPath.reset()
    clipPath.addRoundRect(boundsRect, radii, Path.Direction.CW)
  }

  private fun blendRgb(base: Int, target: Int, ratio: Float): Int {
    val t = ratio.coerceIn(0f, 1f)
    val inv = 1f - t
    val r = (Color.red(base) * inv + Color.red(target) * t).toInt().coerceIn(0, 255)
    val g = (Color.green(base) * inv + Color.green(target) * t).toInt().coerceIn(0, 255)
    val b = (Color.blue(base) * inv + Color.blue(target) * t).toInt().coerceIn(0, 255)
    return Color.argb(Color.alpha(base), r, g, b)
  }

  private fun withAlpha(color: Int, alpha: Float): Int {
    val a = (alpha.coerceIn(0f, 1f) * 255f).toInt()
    return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
  }

  private companion object {
    const val LOG_TAG = "T3GlassSurface"
    const val SLICE_QUANTUM_PX = 128
    // Matches CodexBar-android ThemedTopBar.kt GlassPageHeader vertical scrim over live refracted wallpaper.
    val HEADER_SCRIM_COLORS = intArrayOf(
      Color.argb(255, 0, 0, 0),
      Color.argb(248, 0, 0, 0),
      Color.argb(188, 0, 0, 0),
      Color.argb(36, 0, 0, 0),
    )
    val HEADER_SCRIM_STOPS = floatArrayOf(0f, 0.32f, 0.70f, 1f)
    val AMBIENT_STOPS = floatArrayOf(0f, 0.5f, 1f)
    val RIM_STOPS = floatArrayOf(0f, 0.30f, 0.56f, 0.82f, 1f)
    val INNER_BEVEL_STOPS = floatArrayOf(0f, 0.38f, 0.66f, 1f)
    val WARM_RIM_BOUNCE = Color.rgb(255, 244, 230)
  }
}
