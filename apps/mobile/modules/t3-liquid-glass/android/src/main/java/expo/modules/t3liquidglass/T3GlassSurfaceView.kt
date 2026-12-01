package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import android.os.Build
import android.view.View
import android.view.ViewTreeObserver
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import kotlin.math.min

/**
 * Native AGSL Liquid Glass container for React Native panels, cards, headers, composer, and pills.
 * Android 13+ uses real hardware RenderNode + Glisse AGSL refraction; Android 12 uses blur;
 * older versions and nested panels use a restrained flat tonal fill with directional specular rim.
 */
class T3GlassSurfaceView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var tuningGroup: GlassSurfaceGroup = GlassSurfaceGroup.CONTAINERS
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var backdropChannel: GlassBackdropChannel = GlassBackdropChannel.WALLPAPER
    set(value) {
      if (field == value) return
      field = value
      resubscribeBackdrop()
      invalidate()
    }

  var nested: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      updatePreDrawTracking()
      invalidate()
    }

  var headerScrim: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var allowAsymmetricCorners: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var cornerRadiusDp: Float = 26f
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var topLeftRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var topRightRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var bottomRightRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var bottomLeftRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var tintColor: Int = Color.argb(188, 28, 28, 30)
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var fallbackColor: Int = Color.argb(235, 28, 28, 30)
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var rimColor: Int = Color.argb(46, 255, 255, 255)
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var blurRadiusDp: Float = 16f
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var refraction: Float = 0.18f
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var dispersion: Float = 0.4f
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var bendReachScale: Float = 1f
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var shaderRimShine: Float = 0.14f
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  var saturation: Float = 1.12f
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val scrimPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val clipPath = Path()
  private val boundsRect = RectF()
  private val radii = FloatArray(8)
  private val windowLocation = IntArray(2)
  private val preDrawLocation = IntArray(2)
  private var lastDrawnWindowX: Int = Int.MIN_VALUE
  private var lastDrawnWindowY: Int = Int.MIN_VALUE
  private var preDrawRegistered: Boolean = false
  private val lensNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassSurfaceLens") else null
  private val lens: GlassLens? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) GlassLens() else null

  private var removeStyleListener: (() -> Unit)? = null
  private var removeWallpaperListener: (() -> Unit)? = null
  private var removeContentListener: (() -> Unit)? = null

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (!nested && backdropChannel != GlassBackdropChannel.NONE && width > 0 && height > 0 && isShown) {
      getLocationInWindow(preDrawLocation)
      if (preDrawLocation[0] != lastDrawnWindowX || preDrawLocation[1] != lastDrawnWindowY) {
        invalidate()
      }
    }
    true
  }

  init {
    setWillNotDraw(false)
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    lastDrawnWindowX = Int.MIN_VALUE
    lastDrawnWindowY = Int.MIN_VALUE
    disableAncestorStretchOverscroll()
    removeStyleListener = T3GlassRuntimeState.addListener { postInvalidate() }
    resubscribeBackdrop()
    updatePreDrawTracking()
  }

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
    unregisterPreDrawListener()
    lastDrawnWindowX = Int.MIN_VALUE
    lastDrawnWindowY = Int.MIN_VALUE
    super.onDetachedFromWindow()
    removeStyleListener?.invoke()
    removeStyleListener = null
    removeWallpaperListener?.invoke()
    removeWallpaperListener = null
    removeContentListener?.invoke()
    removeContentListener = null
  }

  private fun updatePreDrawTracking() {
    val shouldTrack = isAttachedToWindow && !nested && backdropChannel != GlassBackdropChannel.NONE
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

  private fun isInsideBackdropScope(): Boolean {
    var current = parent
    while (current != null) {
      if (current is T3GlassBackdropScopeView) return true
      current = current.parent
    }
    return false
  }

  private fun resubscribeBackdrop() {
    removeWallpaperListener?.invoke()
    removeWallpaperListener = null
    removeContentListener?.invoke()
    removeContentListener = null
    updatePreDrawTracking()
    if (!isAttachedToWindow) return
    if (backdropChannel == GlassBackdropChannel.NONE) return
    removeWallpaperListener = T3GlassBackdropRegistry.wallpaper.addListener { postInvalidate() }
    // Sibling overlays (pinned header, floating chrome) sit outside T3GlassBackdropScopeView and
    // safely subscribe to live CONTENT updates for scroll-driven refraction without forming a loop.
    if (backdropChannel == GlassBackdropChannel.CONTENT && !isInsideBackdropScope()) {
      removeContentListener = T3GlassBackdropRegistry.content.addListener { postInvalidate() }
    }
  }

  override fun onDraw(canvas: Canvas) {
    if (width <= 0 || height <= 0) return
    getLocationInWindow(windowLocation)
    lastDrawnWindowX = windowLocation[0]
    lastDrawnWindowY = windowLocation[1]
    val density = resources.displayMetrics.density
    val w = width.toFloat()
    val h = height.toFloat()
    val maxCorner = min(w, h) * 0.5f
    val tl = ((topLeftRadiusDp ?: cornerRadiusDp) * density).coerceIn(0f, maxCorner)
    val tr = ((topRightRadiusDp ?: cornerRadiusDp) * density).coerceIn(0f, maxCorner)
    val br = ((bottomRightRadiusDp ?: cornerRadiusDp) * density).coerceIn(0f, maxCorner)
    val bl = ((bottomLeftRadiusDp ?: cornerRadiusDp) * density).coerceIn(0f, maxCorner)
    updateClipPath(w, h, tl, tr, br, bl)

    val tuning = T3GlassRuntimeState.style.tuning(tuningGroup)
    val baseTintAlpha = Color.alpha(tintColor) / 255f
    val baseRimAlpha = Color.alpha(rimColor) / 255f
    val material = tuning.resolve(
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

    val effectiveTint = withAlpha(tintColor, material.tint)
    val effectiveFallback = withAlpha(fallbackColor, tuning.tint ?: (Color.alpha(fallbackColor) / 255f))
    val effectiveRim = withAlpha(rimColor, material.rim)

    val drewLiveBackdrop = drawLiveBackdropIfAvailable(
      canvas = canvas,
      w = w,
      h = h,
      tl = tl,
      tr = tr,
      br = br,
      bl = bl,
      density = density,
      material = material,
      effectiveTint = effectiveTint,
    )
    if (!drewLiveBackdrop) {
      if (Color.alpha(effectiveFallback) > 0) {
        fillPaint.color = effectiveFallback
        canvas.drawPath(clipPath, fillPaint)
      }
      if (headerScrim) drawHeaderScrim(canvas, h)
    }

    drawSpecularRim(canvas, w, h, density, effectiveRim)
  }

  private fun drawLiveBackdropIfAvailable(
    canvas: Canvas,
    w: Float,
    h: Float,
    tl: Float,
    tr: Float,
    br: Float,
    bl: Float,
    density: Float,
    material: GlassMaterial,
    effectiveTint: Int,
  ): Boolean {
    if (nested || Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !canvas.isHardwareAccelerated) {
      return false
    }
    val preferred = T3GlassBackdropRegistry.slotFor(backdropChannel) ?: return false
    val wallpaperSlot = T3GlassBackdropRegistry.wallpaper
    val contentSlot =
      if (preferred.channel == GlassBackdropChannel.CONTENT && !isInsideBackdropScope()) preferred else null
    val hasWallpaper = !wallpaperSlot.isRecording && wallpaperSlot.renderNode != null
    val hasContent = contentSlot != null && !contentSlot.isRecording && contentSlot.renderNode != null
    if (!hasWallpaper && !hasContent) return false
    val node = lensNode ?: return false

    // Skip recording when completely outside the wallpaper viewport (e.g. offscreen pager tab).
    if (hasWallpaper) {
      val wx = windowLocation[0]
      val wy = windowLocation[1]
      val overlapsWallpaper =
        wx + width > wallpaperSlot.windowX &&
          wx < wallpaperSlot.windowX + wallpaperSlot.width &&
          wy + height > wallpaperSlot.windowY &&
          wy < wallpaperSlot.windowY + wallpaperSlot.height
      if (!overlapsWallpaper && !hasContent) return false
    }

    return runCatching {
      node.setPosition(0, 0, width, height)
      val recording = node.beginRecording(width, height)
      val drawn = try {
        var anyDrawn = false
        // Pre-fill offscreen voids above y=0 or below screenHeight with opaque fallback so blur
        // and edge refraction never pull alpha-0 black seams into cards clipped at viewport edges.
        recording.drawColor(
          Color.rgb(
            Color.red(fallbackColor),
            Color.green(fallbackColor),
            Color.blue(fallbackColor),
          ),
        )
        // Always composite full-screen WALLPAPER first so headers and floating bars outside
        // CONTENT's vertical bounds still refract live wallpaper instead of blank black.
        if (hasWallpaper) {
          anyDrawn = wallpaperSlot.drawInto(recording, windowLocation[0], windowLocation[1]) || anyDrawn
        }
        if (hasContent && contentSlot != null) {
          anyDrawn = contentSlot.drawInto(recording, windowLocation[0], windowLocation[1]) || anyDrawn
        }
        anyDrawn
      } finally {
        node.endRecording()
      }
      if (!drawn || !node.hasDisplayList()) return@runCatching false

      val frostPx = (material.frost * density).coerceAtLeast(0f)
      val uniformCorners = tl == tr && tl == br && tl == bl
      val activeLens = lens
      val renderEffect = if (
        activeLens != null &&
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        material.bend > 0f &&
        (uniformCorners || allowAsymmetricCorners)
      ) {
        activeLens.androidEffect(
          width = w,
          height = h,
          topLeft = tl,
          topRight = tr,
          bottomRight = br,
          bottomLeft = bl,
          blur = frostPx,
          bend = material.bend * material.reach,
          dispersion = material.dispersion,
          rimShine = material.shine,
          saturation = material.saturation,
          density = density,
        )
      } else if (frostPx > 0f) {
        RenderEffect.createBlurEffect(frostPx, frostPx, Shader.TileMode.CLAMP)
      } else {
        null
      }
      node.setRenderEffect(renderEffect)

      canvas.save()
      canvas.clipPath(clipPath)
      canvas.drawRenderNode(node)
      if (Color.alpha(effectiveTint) > 0) {
        fillPaint.color = effectiveTint
        canvas.drawRect(0f, 0f, w, h, fillPaint)
      }
      if (headerScrim) drawHeaderScrim(canvas, h)
      canvas.restore()
      true
    }.getOrDefault(false)
  }

  private fun drawHeaderScrim(canvas: Canvas, h: Float) {
    // Exact CodexBar-android GlassTopBar vertical scrim: black top -> clear glass bottom.
    scrimPaint.shader = LinearGradient(
      0f,
      0f,
      0f,
      h,
      HEADER_SCRIM_COLORS,
      HEADER_SCRIM_STOPS,
      Shader.TileMode.CLAMP,
    )
    canvas.save()
    canvas.clipPath(clipPath)
    canvas.drawRect(0f, 0f, width.toFloat(), h, scrimPaint)
    canvas.restore()
  }

  private fun drawSpecularRim(canvas: Canvas, w: Float, h: Float, density: Float, rim: Int) {
    if (Color.alpha(rim) <= 0) return
    val baseAlpha = Color.alpha(rim) / 255f
    rimPaint.strokeWidth = 0.8f * density
    rimPaint.shader = LinearGradient(
      0f,
      0f,
      w,
      h,
      intArrayOf(
        withAlpha(rim, baseAlpha),
        withAlpha(rim, baseAlpha * 0.22f),
        withAlpha(rim, baseAlpha * 0.12f),
        withAlpha(rim, baseAlpha * 0.65f),
      ),
      floatArrayOf(0f, 0.36f, 0.64f, 1f),
      Shader.TileMode.CLAMP,
    )
    canvas.drawPath(clipPath, rimPaint)
  }

  private fun updateClipPath(w: Float, h: Float, tl: Float, tr: Float, br: Float, bl: Float) {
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

  private fun withAlpha(color: Int, alpha: Float): Int {
    val a = (alpha.coerceIn(0f, 1f) * 255f).toInt()
    return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
  }

  private companion object {
    // Matches CodexBar-android ThemedTopBar.kt GlassPageHeader vertical scrim over live refracted wallpaper.
    val HEADER_SCRIM_COLORS = intArrayOf(
      Color.argb(255, 0, 0, 0),
      Color.argb(250, 0, 0, 0),
      Color.argb(194, 0, 0, 0),
      Color.argb(41, 0, 0, 0),
    )
    val HEADER_SCRIM_STOPS = floatArrayOf(0f, 0.32f, 0.70f, 1f)
  }
}
