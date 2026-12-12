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
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

internal fun isUnitGlassScale(scaleX: Float, scaleY: Float): Boolean =
  abs(scaleX - 1f) <= 0.0005f && abs(scaleY - 1f) <= 0.0005f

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
 * Native AGSL Liquid Glass container for React Native panels, cards, headers, composer, and pills.
 * Android 13+ uses real hardware RenderNode + Glisse AGSL refraction; Android 12 uses blur;
 * older versions and nested panels use a restrained flat tonal fill with directional specular rim.
 */
class T3GlassSurfaceView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var tuningGroup: GlassSurfaceGroup = GlassSurfaceGroup.CONTAINERS
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var backdropChannel: GlassBackdropChannel = GlassBackdropChannel.WALLPAPER
    set(value) {
      if (field == value) return
      field = value
      resubscribeBackdrop()
      markVisualDirty()
    }

  /** Sample CONTENT from non-ancestor scopes even inside a pane-wide scope (the thread composer). */
  var sampleSiblingScopes: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      if (isAttachedToWindow) insideBackdropScopeCached = computeIsInsideBackdropScope()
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

  var headerScrim: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var allowAsymmetricCorners: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var cornerRadiusDp: Float = 24f
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var topLeftRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var topRightRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var bottomRightRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
    }

  var bottomLeftRadiusDp: Float? = null
    set(value) {
      if (field == value) return
      field = value
      markVisualDirty()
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

  private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val ambientFillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val scrimPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val rimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val clipPath = Path()
  private val rimPath = Path()
  private val boundsRect = RectF()
  private val rimRect = RectF()
  private val radii = FloatArray(8)
  private val rimRadii = FloatArray(8)
  private val windowLocation = IntArray(2)
  private val preDrawLocation = IntArray(2)
  private val rootWindowLocation = IntArray(2)
  private var lastDrawnWindowX: Int = Int.MIN_VALUE
  private var lastDrawnWindowY: Int = Int.MIN_VALUE
  private var preDrawRegistered: Boolean = false
  private var localPropRevision: Long = 0L
  private var insideBackdropScopeCached: Boolean = false
  private var cachedLensValid: Boolean = false
  private var cachedLensWindowX: Int = Int.MIN_VALUE
  private var cachedLensWindowY: Int = Int.MIN_VALUE
  private var cachedLensW: Int = -1
  private var cachedLensH: Int = -1
  private var cachedWallpaperVersion: Long = -1L
  private var cachedContentVersion: Long = -1L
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
  private var cachedEffectStyleRevision: Long = -1L
  private var cachedEffectPropRevision: Long = -1L
  private var cachedEffectSliceH: Int = -1
  private var cachedEffectSliceTop: Int = -1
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
  private var lastConsumerBleedPx: Int = 32
  private val lensNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassSurfaceLens") else null
  private val lens: GlassLens? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) GlassLens() else null

  private var removeStyleListener: (() -> Unit)? = null
  private var wallpaperConsumer: T3GlassBackdropRegistry.Slot.ConsumerRegistration? = null
  private var contentConsumer: T3GlassBackdropRegistry.Slot.ConsumerRegistration? = null

  private fun markVisualDirty() {
    localPropRevision += 1L
    cachedLensValid = false
    cachedEffectValid = false
    cachedRenderEffect = null
    invalidate()
  }

  private fun isConsumerVisible(): Boolean =
    isAttachedToWindow && isShown && windowVisibility == View.VISIBLE

  private fun syncConsumerVisibility() {
    val visible = isConsumerVisible()
    wallpaperConsumer?.setVisible(visible)
    contentConsumer?.setVisible(visible)
  }

  // Single ancestor walk combining scale detection and window-location accumulation so
  // OnPreDrawListener avoids walking the View hierarchy twice per frame.
  private fun resolveBackdropWindowLocation(out: IntArray) {
    var x = 0f
    var y = 0f
    var hasScale = !isUnitGlassScale(scaleX, scaleY)
    var hasRotation = rotation != 0f || rotationX != 0f || rotationY != 0f
    var current: View = this
    while (true) {
      val parentView = current.parent as? View ?: break
      val unitScale = isUnitGlassScale(current.scaleX, current.scaleY)
      if (!unitScale) hasScale = true
      if (current.rotation != 0f || current.rotationX != 0f || current.rotationY != 0f) {
        hasRotation = true
      }
      x += current.left - parentView.scrollX
      y += current.top - parentView.scrollY
      if (unitScale) {
        x += current.translationX
        y += current.translationY
      }
      current = parentView
    }
    if (!isUnitGlassScale(current.scaleX, current.scaleY)) hasScale = true
    if (current.rotation != 0f || current.rotationX != 0f || current.rotationY != 0f) {
      hasRotation = true
    }
    if (hasRotation && !hasScale) {
      getLocationInWindow(out)
      return
    }
    current.getLocationInWindow(rootWindowLocation)
    out[0] = (x + rootWindowLocation[0]).roundToInt()
    out[1] = (y + rootWindowLocation[1]).roundToInt()
  }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (!isAttachedToWindow || !isShown || windowVisibility != View.VISIBLE) {
      return@OnPreDrawListener true
    }
    if (!nested && backdropChannel != GlassBackdropChannel.NONE && width > 0 && height > 0) {
      resolveBackdropWindowLocation(preDrawLocation)
      val newX = preDrawLocation[0]
      val newY = preDrawLocation[1]
      if (newX != lastDrawnWindowX || newY != lastDrawnWindowY) {
        if (backdropChannel == GlassBackdropChannel.CONTENT && !insideBackdropScopeCached) {
          contentConsumer?.updateBounds(
            windowX = newX,
            windowY = newY,
            width = width,
            height = height,
            bleedPx = lastConsumerBleedPx,
            visible = true,
            windowToken = windowToken,
          )
          invalidate()
        } else {
          val wp = T3GlassBackdropRegistry.wallpaper
          if (wp.renderNode != null && wp.width > 0 && wp.height > 0) {
            val newVisible =
              newX + width > wp.windowX &&
                newX < wp.windowX + wp.width &&
                newY + height > wp.windowY &&
                newY < wp.windowY + wp.height
            val oldVisible =
              lastDrawnWindowX != Int.MIN_VALUE &&
                lastDrawnWindowX + width > wp.windowX &&
                lastDrawnWindowX < wp.windowX + wp.width &&
                lastDrawnWindowY + height > wp.windowY &&
                lastDrawnWindowY < wp.windowY + wp.height
            if (newVisible || oldVisible) {
              invalidate()
            } else {
              lastDrawnWindowX = newX
              lastDrawnWindowY = newY
            }
          } else {
            lastDrawnWindowX = newX
            lastDrawnWindowY = newY
          }
        }
      }
    }
    true
  }

  init {
    setWillNotDraw(false)
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    syncConsumerVisibility()
    if (visibility == View.VISIBLE && isAttachedToWindow && isShown) {
      invalidate()
    }
  }

  override fun onVisibilityChanged(changedView: View, visibility: Int) {
    super.onVisibilityChanged(changedView, visibility)
    syncConsumerVisibility()
    if (visibility == View.VISIBLE && isAttachedToWindow && windowVisibility == View.VISIBLE && isShown) {
      invalidate()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    lastDrawnWindowX = Int.MIN_VALUE
    lastDrawnWindowY = Int.MIN_VALUE
    cachedLensValid = false
    insideBackdropScopeCached = computeIsInsideBackdropScope()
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
    T3GlassBackdropRegistry.clearActiveHeader(this)
    unregisterPreDrawListener()
    lastDrawnWindowX = Int.MIN_VALUE
    lastDrawnWindowY = Int.MIN_VALUE
    cachedLensValid = false
    cachedEffectValid = false
    cachedRenderEffect = null
    insideBackdropScopeCached = false
    super.onDetachedFromWindow()
    removeStyleListener?.invoke()
    removeStyleListener = null
    wallpaperConsumer?.dispose()
    wallpaperConsumer = null
    contentConsumer?.dispose()
    contentConsumer = null
  }

  private fun updatePreDrawTracking() {
    val hasWallpaper = T3GlassBackdropRegistry.wallpaper.renderNode != null
    val needsContentTracking = backdropChannel == GlassBackdropChannel.CONTENT && !insideBackdropScopeCached
    val shouldTrack =
      isAttachedToWindow &&
        !nested &&
        (needsContentTracking || (backdropChannel != GlassBackdropChannel.NONE && hasWallpaper))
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

  private fun findAncestorBackdropVeilColor(): Int {
    var current = parent
    while (current != null) {
      if (current is T3GlassBackdropScopeView) return current.veilColor
      current = current.parent
    }
    return 0
  }

  private fun computeIsInsideBackdropScope(): Boolean {
    if (sampleSiblingScopes) return false
    var current = parent
    while (current != null) {
      if (current is T3GlassBackdropScopeView) return true
      current = current.parent
    }
    return false
  }

  private fun resubscribeBackdrop() {
    wallpaperConsumer?.dispose()
    wallpaperConsumer = null
    contentConsumer?.dispose()
    contentConsumer = null
    updatePreDrawTracking()
    if (!isAttachedToWindow) return
    if (backdropChannel == GlassBackdropChannel.NONE) return
    val visible = isConsumerVisible()
    wallpaperConsumer = T3GlassBackdropRegistry.wallpaper.registerConsumer(visible = visible) {
      post {
        updatePreDrawTracking()
        invalidate()
      }
    }
    // Sibling overlays (pinned header, floating chrome) sit outside T3GlassBackdropScopeView and
    // safely subscribe to live CONTENT updates for scroll-driven refraction without forming a loop.
    if (backdropChannel == GlassBackdropChannel.CONTENT && !insideBackdropScopeCached) {
      contentConsumer = T3GlassBackdropRegistry.content.registerConsumer(visible = visible) {
        postInvalidate()
      }
    }
  }

  override fun onDraw(canvas: Canvas) {
    if (width <= 0 || height <= 0) return
    resolveBackdropWindowLocation(windowLocation)
    lastDrawnWindowX = windowLocation[0]
    lastDrawnWindowY = windowLocation[1]
    if (headerScrim && isShown && height > 0) {
      T3GlassBackdropRegistry.updateActiveHeader(this, windowLocation[1], height)
    } else if (!headerScrim) {
      T3GlassBackdropRegistry.clearActiveHeader(this)
    }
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
        drawAmbientGlassFill(canvas, w, h, effectiveFallback)
      }
      if (headerScrim) drawHeaderScrim(canvas, h)
    }

    val effectiveRimAlpha =
      if (drewLiveBackdrop) material.rim else (material.rim + material.shine * 0.35f).coerceIn(0f, 1f)
    drawSpecularRim(canvas, w, h, density, withAlpha(rimColor, effectiveRimAlpha))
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
    if (backdropChannel == GlassBackdropChannel.NONE) return false
    val wallpaperSlot = T3GlassBackdropRegistry.wallpaper
    val sampleContent = backdropChannel == GlassBackdropChannel.CONTENT && !insideBackdropScopeCached
    val hasWallpaper = !wallpaperSlot.isRecording && wallpaperSlot.renderNode != null
    val hasContent =
      sampleContent &&
        T3GlassBackdropRegistry.hasDrawableContent(
          consumerWindowX = windowLocation[0],
          consumerWindowY = windowLocation[1],
          consumerWidth = width,
          consumerHeight = height,
          consumerWindowToken = windowToken,
          consumerView = this,
        )
    if (!hasWallpaper && !hasContent) {
      return false
    }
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

    val frostPx = (material.frost * density).coerceAtLeast(0f)
    val consumerBleedPx = (frostPx * 2.5f).toInt().coerceAtLeast(32)
    lastConsumerBleedPx = consumerBleedPx
    contentConsumer?.updateBounds(
      windowX = windowLocation[0],
      windowY = windowLocation[1],
      width = width,
      height = height,
      bleedPx = consumerBleedPx,
      visible = isConsumerVisible(),
      windowToken = windowToken,
    )

    return runCatching {
      val wallpaperVersion = if (hasWallpaper) wallpaperSlot.version else -1L
      val contentVersion = if (hasContent) T3GlassBackdropRegistry.content.version else -1L
      val styleRevision = T3GlassRuntimeState.revision
      val effectiveVeilColor =
        if (!hasContent && insideBackdropScopeCached) findAncestorBackdropVeilColor() else 0
      val bleedPx = (frostPx * 2.5f + 56f * density).toInt().coerceAtLeast(64)
      val viewportH = wallpaperSlot.height.takeIf { it > 0 } ?: resources.displayMetrics.heightPixels
      val screenH = resources.displayMetrics.heightPixels.coerceAtLeast(viewportH)
      // Record only the quantized visible viewport slice (+ bleed + hysteresis padding) for tall
      // cards so scrolling does not rebuild RenderEffect on every 1px scroll frame.
      val slice = computeQuantizedViewportSlice(
        viewWindowY = windowLocation[1],
        viewHeight = height,
        screenHeight = screenH,
        bleedPx = bleedPx,
        previousSliceTop = if (cachedLensValid && cachedLensH == height) cachedSliceTop else -1,
        previousSliceHeight = if (cachedLensValid && cachedLensH == height) cachedSliceH else 0,
        quantumPx = SLICE_QUANTUM_PX,
      )
      val sliceTop = slice.sliceTop
      val sliceH = slice.sliceHeight.coerceAtLeast(1)
      val sampleWindowY = windowLocation[1] + sliceTop
      val canPreBlurWallpaper =
        hasWallpaper && !hasContent && frostPx > 0f && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

      val cacheMatches =
        cachedLensValid &&
          node.hasDisplayList() &&
          cachedLensWindowX == windowLocation[0] &&
          cachedLensWindowY == windowLocation[1] &&
          cachedLensW == width &&
          cachedLensH == height &&
          cachedSliceTop == sliceTop &&
          cachedSliceH == sliceH &&
          cachedWallpaperVersion == wallpaperVersion &&
          cachedContentVersion == contentVersion &&
          cachedStyleRevision == styleRevision &&
          cachedPropRevision == localPropRevision &&
          cachedVeilColor == effectiveVeilColor &&
          (!canPreBlurWallpaper || cachedUsedPreBlurredWallpaper)

      if (!cacheMatches) {
        var usedPreBlurredWallpaper = false
        node.setPosition(0, 0, width, sliceH)
        val recording = node.beginRecording(width, sliceH)
        val drawn = try {
          var anyDrawn = false
          // Always composite full-screen WALLPAPER first so headers and floating bars outside
          // CONTENT's vertical bounds still refract live wallpaper instead of blank black.
          if (hasWallpaper) {
            // Pre-fill offscreen voids above y=0 or below screenHeight with opaque fallback so blur
            // and edge refraction never pull alpha-0 black seams into cards clipped at viewport edges.
            recording.drawColor(
              Color.rgb(
                Color.red(fallbackColor),
                Color.green(fallbackColor),
                Color.blue(fallbackColor),
              ),
            )
            if (canPreBlurWallpaper && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
              usedPreBlurredWallpaper =
                wallpaperSlot.drawBlurredInto(recording, windowLocation[0], sampleWindowY, frostPx)
            }
            if (usedPreBlurredWallpaper) {
              anyDrawn = true
            } else {
              anyDrawn = wallpaperSlot.drawInto(recording, windowLocation[0], sampleWindowY) || anyDrawn
            }
          } else if (hasContent && !headerScrim) {
            // In ASCII Animals mode keep a subtle directional sheen behind foreground content so
            // AGSL rimShine still catches borders where no scrolled card sits underneath.
            ambientFillPaint.shader = LinearGradient(
              0f,
              0f,
              w,
              sliceH.toFloat(),
              intArrayOf(
                Color.argb(24, 255, 255, 255),
                Color.argb(10, 14, 18, 30),
                Color.argb(20, 255, 255, 255),
              ),
              AMBIENT_STOPS,
              Shader.TileMode.CLAMP,
            )
            cachedAmbientW = -1f
            recording.drawRect(0f, 0f, w, sliceH.toFloat(), ambientFillPaint)
            anyDrawn = true
          }
          if (Color.alpha(effectiveVeilColor) > 0) {
            recording.drawColor(effectiveVeilColor)
            anyDrawn = true
          }
          if (hasContent) {
            anyDrawn = T3GlassBackdropRegistry.drawContentInto(
              canvas = recording,
              consumerWindowX = windowLocation[0],
              consumerWindowY = sampleWindowY,
              consumerWidth = width,
              consumerHeight = sliceH,
              consumerWindowToken = windowToken,
              consumerView = this,
            ) || anyDrawn
          }
          anyDrawn
        } finally {
          node.endRecording()
        }
        if (!drawn || !node.hasDisplayList()) {
          cachedLensValid = false
          return@runCatching false
        }

        val lensBlurPx = if (usedPreBlurredWallpaper) 0f else frostPx
        val effectMatches =
          cachedEffectValid &&
            cachedEffectW == w &&
            cachedEffectH == h &&
            cachedEffectTl == tl &&
            cachedEffectTr == tr &&
            cachedEffectBr == br &&
            cachedEffectBl == bl &&
            cachedEffectDensity == density &&
            cachedEffectReach == material.reach &&
            cachedEffectBlur == lensBlurPx &&
            cachedEffectStyleRevision == styleRevision &&
            cachedEffectPropRevision == localPropRevision &&
            cachedEffectSliceH == sliceH &&
            cachedEffectSliceTop == sliceTop

        if (!effectMatches) {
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
              blur = lensBlurPx,
              bend = material.bend,
              dispersion = material.dispersion,
              rimShine = material.shine,
              saturation = material.saturation,
              density = density,
              nodeHeight = sliceH.toFloat(),
              coordOffsetY = sliceTop.toFloat(),
              reach = material.reach,
            )
          } else if (lensBlurPx > 0f) {
            RenderEffect.createBlurEffect(lensBlurPx, lensBlurPx, Shader.TileMode.CLAMP)
          } else {
            null
          }
          cachedRenderEffect = renderEffect
          cachedEffectW = w
          cachedEffectH = h
          cachedEffectTl = tl
          cachedEffectTr = tr
          cachedEffectBr = br
          cachedEffectBl = bl
          cachedEffectDensity = density
          cachedEffectReach = material.reach
          cachedEffectBlur = lensBlurPx
          cachedEffectStyleRevision = styleRevision
          cachedEffectPropRevision = localPropRevision
          cachedEffectSliceH = sliceH
          cachedEffectSliceTop = sliceTop
          cachedEffectValid = true
          node.setRenderEffect(renderEffect)
        }

        cachedLensWindowX = windowLocation[0]
        cachedLensWindowY = windowLocation[1]
        cachedLensW = width
        cachedLensH = height
        cachedSliceTop = sliceTop
        cachedSliceH = sliceH
        cachedWallpaperVersion = wallpaperVersion
        cachedContentVersion = contentVersion
        cachedStyleRevision = styleRevision
        cachedPropRevision = localPropRevision
        cachedVeilColor = effectiveVeilColor
        cachedUsedPreBlurredWallpaper = usedPreBlurredWallpaper
        cachedLensValid = true
      }

      canvas.save()
      canvas.clipPath(clipPath)
      if (sliceTop != 0) {
        canvas.save()
        canvas.translate(0f, sliceTop.toFloat())
        canvas.drawRenderNode(node)
        canvas.restore()
      } else {
        canvas.drawRenderNode(node)
      }
      if (Color.alpha(effectiveTint) > 0) {
        fillPaint.color = effectiveTint
        canvas.drawRect(0f, 0f, w, h, fillPaint)
      }
      if (headerScrim) drawHeaderScrim(canvas, h)
      canvas.restore()
      true
    }.getOrDefault(false)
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

  private fun drawHeaderScrim(canvas: Canvas, h: Float) {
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
    canvas.save()
    canvas.clipPath(clipPath)
    canvas.drawRect(0f, 0f, width.toFloat(), h, scrimPaint)
    canvas.restore()
  }

  private fun drawSpecularRim(canvas: Canvas, w: Float, h: Float, density: Float, rim: Int) {
    if (Color.alpha(rim) <= 0) return
    val strokeWidth = 1.0f * density
    rimPaint.strokeWidth = strokeWidth
    if (rimPaint.shader == null || cachedRimW != w || cachedRimH != h || cachedRimColor != rim) {
      cachedRimW = w
      cachedRimH = h
      cachedRimColor = rim
      val baseAlpha = Color.alpha(rim) / 255f
      rimPaint.shader = LinearGradient(
        0f,
        0f,
        w,
        h,
        intArrayOf(
          withAlpha(rim, baseAlpha),
          withAlpha(rim, baseAlpha * 0.58f),
          withAlpha(rim, baseAlpha * 0.48f),
          withAlpha(rim, baseAlpha * 0.82f),
        ),
        RIM_STOPS,
        Shader.TileMode.CLAMP,
      )
    }
    val halfStroke = strokeWidth * 0.5f
    rimRect.set(
      halfStroke,
      halfStroke,
      (w - halfStroke).coerceAtLeast(halfStroke),
      (h - halfStroke).coerceAtLeast(halfStroke),
    )
    for (i in rimRadii.indices) {
      rimRadii[i] = (radii[i] - halfStroke).coerceAtLeast(0f)
    }
    rimPath.reset()
    rimPath.addRoundRect(rimRect, rimRadii, Path.Direction.CW)
    canvas.drawPath(rimPath, rimPaint)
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
    val RIM_STOPS = floatArrayOf(0f, 0.36f, 0.64f, 1f)
  }
}
