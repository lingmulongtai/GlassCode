package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RenderNode
import android.graphics.Shader
import android.net.Uri
import android.os.Build
import android.util.Log
import android.view.View
import android.view.ViewTreeObserver
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.max

/**
 * Renders CodexBar-android's Liquid Glass background (ambient gradient + daily Unsplash photo +
 * calibrated vertical scrim) and publishes a hardware RenderNode for frosted panels to refract.
 */
class T3GlassWallpaperView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var dark: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      markBackdropDirty()
    }

  var wallpaperEnabled: Boolean = true
    set(value) {
      if (field == value) return
      field = value
      markBackdropDirty()
    }

  var imageUri: String? = null
    set(value) {
      if (field == value) return
      field = value
      loadBitmapAsync(value)
    }

  private val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val cropMatrix = Matrix()
  private val windowLocation = IntArray(2)
  private val rootWindowLocation = IntArray(2)
  private val rootScreenLocation = IntArray(2)
  private val windowScreenOrigin = IntArray(2)
  private val backdropNode: RenderNode? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) RenderNode("T3GlassWallpaper") else null

  @Volatile
  private var decodedBitmap: Bitmap? = null

  @Volatile
  private var loadGeneration: Int = 0
  private var loadingUri: String? = null
  private var dirty: Boolean = true
  private var lastW: Int = 0
  private var lastH: Int = 0
  private var lastWindowX: Int = Int.MIN_VALUE
  private var lastWindowY: Int = Int.MIN_VALUE
  private var lastWindowScreenOriginX: Int = Int.MIN_VALUE
  private var lastWindowScreenOriginY: Int = Int.MIN_VALUE
  private var notifiedDirtyBeforeDraw: Boolean = false
  private var notifyPosted: Boolean = false
  private var preDrawRegistered: Boolean = false
  private val backdropInvalidator: () -> Unit = { post { markBackdropDirty() } }

  private val preDrawListener = ViewTreeObserver.OnPreDrawListener {
    if (
      !isViewEffectivelyVisible(this) ||
      width <= 0 ||
      height <= 0
    ) {
      return@OnPreDrawListener true
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return@OnPreDrawListener true
    }
    val node = backdropNode ?: return@OnPreDrawListener true
    if (dirty || lastW != width || lastH != height) {
      if (!notifiedDirtyBeforeDraw) {
        notifiedDirtyBeforeDraw = true
        // Invalidate overlapping glass views before performDraw so wallpaper updates land on the same frame.
        T3GlassBackdropRegistry.notifyWallpaperChangingBeforeDraw()
      }
    } else if (node.hasDisplayList() && T3GlassBackdropRegistry.wallpaper.renderNode === node) {
      getLocationInWindow(windowLocation)
      computeWindowScreenOrigin(this, rootWindowLocation, rootScreenLocation, windowScreenOrigin)
      val nextWindowX = windowLocation[0]
      val nextWindowY = windowLocation[1]
      val nextScreenOriginX = windowScreenOrigin[0]
      val nextScreenOriginY = windowScreenOrigin[1]
      val nextWindowToken = windowToken
      if (
        nextWindowX != lastWindowX ||
        nextWindowY != lastWindowY ||
        nextScreenOriginX != lastWindowScreenOriginX ||
        nextScreenOriginY != lastWindowScreenOriginY ||
        nextWindowToken != T3GlassBackdropRegistry.wallpaper.windowToken
      ) {
        lastWindowX = nextWindowX
        lastWindowY = nextWindowY
        lastWindowScreenOriginX = nextScreenOriginX
        lastWindowScreenOriginY = nextScreenOriginY
        T3GlassBackdropRegistry.wallpaper.updatePosition(
          node = node,
          x = nextWindowX,
          y = nextWindowY,
          windowToken = nextWindowToken,
          windowScreenOriginX = nextScreenOriginX,
          windowScreenOriginY = nextScreenOriginY,
        )
        T3GlassBackdropRegistry.notifyWallpaperChangingBeforeDraw()
      }
    }
    true
  }

  private val notifyRunnable = Runnable {
    notifyPosted = false
    T3GlassBackdropRegistry.wallpaper.notifyPublished()
  }

  init {
    setWillNotDraw(false)
  }

  private fun markBackdropDirty() {
    dirty = true
    notifiedDirtyBeforeDraw = false
    invalidate()
  }

  private fun releaseDecodedBitmap(discardDisplayList: Boolean) {
    decodedBitmap = null
    if (
      discardDisplayList &&
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
      !T3GlassBackdropRegistry.wallpaper.isRecording
    ) {
      backdropNode?.discardDisplayList()
    }
  }

  private fun scheduleNotifyPublished() {
    if (notifyPosted) return
    notifyPosted = true
    post(notifyRunnable)
  }

  private fun loadBitmapAsync(uri: String?) {
    val targetGeneration = ++loadGeneration
    if (uri.isNullOrBlank()) {
      loadingUri = null
      releaseDecodedBitmap(discardDisplayList = true)
      T3GlassBackdropRegistry.wallpaper.bumpVersion()
      markBackdropDirty()
      return
    }
    loadingUri = uri
    decodeExecutor.execute {
      val bitmap = decodeWallpaperBitmap(uri)
      if (targetGeneration != loadGeneration) {
        if (bitmap != null && !bitmap.isRecycled) {
          bitmap.recycle()
        }
        return@execute
      }
      val posted = post {
        if (targetGeneration != loadGeneration) {
          if (bitmap != null && !bitmap.isRecycled) {
            bitmap.recycle()
          }
          return@post
        }
        decodedBitmap = bitmap
        markBackdropDirty()
      }
      if (!posted && bitmap != null && !bitmap.isRecycled) {
        bitmap.recycle()
      }
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    if (!preDrawRegistered) {
      val observer = viewTreeObserver
      if (observer.isAlive) {
        observer.addOnPreDrawListener(preDrawListener)
        preDrawRegistered = true
      }
    }
    T3GlassBackdropRegistry.wallpaper.activeInvalidator = backdropInvalidator
    val uri = imageUri
    if (decodedBitmap == null && !uri.isNullOrBlank() && loadingUri != uri) {
      loadBitmapAsync(uri)
    } else {
      markBackdropDirty()
    }
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    markBackdropDirty()
  }

  override fun onDetachedFromWindow() {
    if (preDrawRegistered) {
      val observer = viewTreeObserver
      if (observer.isAlive) {
        observer.removeOnPreDrawListener(preDrawListener)
      }
      preDrawRegistered = false
    }
    ++loadGeneration
    loadingUri = null
    removeCallbacks(notifyRunnable)
    notifyPosted = false
    lastWindowX = Int.MIN_VALUE
    lastWindowY = Int.MIN_VALUE
    lastWindowScreenOriginX = Int.MIN_VALUE
    lastWindowScreenOriginY = Int.MIN_VALUE
    notifiedDirtyBeforeDraw = false
    if (T3GlassBackdropRegistry.wallpaper.activeInvalidator === backdropInvalidator) {
      T3GlassBackdropRegistry.wallpaper.activeInvalidator = null
    }
    releaseDecodedBitmap(discardDisplayList = true)
    super.onDetachedFromWindow()
    T3GlassBackdropRegistry.wallpaper.clear(backdropNode)
    T3GlassBackdropRegistry.wallpaper.notifyPublished()
  }

  override fun onDraw(canvas: Canvas) {
    if (width <= 0 || height <= 0) return
    val node = backdropNode
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && node != null && canvas.isHardwareAccelerated) {
      val needsRecord = dirty || lastW != width || lastH != height || !node.hasDisplayList()
      if (needsRecord) {
        getLocationInWindow(windowLocation)
        computeWindowScreenOrigin(this, rootWindowLocation, rootScreenLocation, windowScreenOrigin)
        lastW = width
        lastH = height
        dirty = false
        notifiedDirtyBeforeDraw = false
        val recordedOk = runCatching {
          T3GlassBackdropRegistry.wallpaper.isRecording = true
          try {
            node.setPosition(0, 0, width, height)
            val recording = node.beginRecording(width, height)
            drawWallpaperLayers(recording, width.toFloat(), height.toFloat())
            node.endRecording()
          } finally {
            T3GlassBackdropRegistry.wallpaper.isRecording = false
          }
          T3GlassBackdropRegistry.wallpaper.updateSnapshot(
            node = node,
            x = windowLocation[0],
            y = windowLocation[1],
            w = width,
            h = height,
            windowToken = windowToken,
            windowScreenOriginX = windowScreenOrigin[0],
            windowScreenOriginY = windowScreenOrigin[1],
          )
          true
        }.onFailure {
          Log.e("T3GlassWallpaper", "Failed to record wallpaper RenderNode", it)
        }.getOrDefault(false)
        if (recordedOk) {
          lastWindowX = windowLocation[0]
          lastWindowY = windowLocation[1]
          lastWindowScreenOriginX = windowScreenOrigin[0]
          lastWindowScreenOriginY = windowScreenOrigin[1]
          scheduleNotifyPublished()
        } else {
          drawWallpaperLayers(canvas, width.toFloat(), height.toFloat())
          return
        }
      }
      if (node.hasDisplayList()) {
        canvas.drawRenderNode(node)
      } else {
        drawWallpaperLayers(canvas, width.toFloat(), height.toFloat())
      }
    } else {
      lastW = width
      lastH = height
      dirty = false
      notifiedDirtyBeforeDraw = false
      drawWallpaperLayers(canvas, width.toFloat(), height.toFloat())
    }
  }

  private fun drawWallpaperLayers(canvas: Canvas, w: Float, h: Float) {
    val bitmap = if (wallpaperEnabled) decodedBitmap else null
    val hasFullOpaqueBitmap =
      bitmap != null && !bitmap.isRecycled && bitmap.width > 0 && bitmap.height > 0 && !bitmap.hasAlpha()
    if (!hasFullOpaqueBitmap) {
      // Base Liquid Glass gradient from CodexBarThemeProfile.kt.
      val gradientColors = if (dark) DARK_BG_COLORS else LIGHT_BG_COLORS
      bgPaint.shader = LinearGradient(0f, 0f, w, h, gradientColors, null, Shader.TileMode.CLAMP)
      canvas.drawRect(0f, 0f, w, h, bgPaint)
    }

    if (bitmap != null && !bitmap.isRecycled && bitmap.width > 0 && bitmap.height > 0) {
      val scale = max(w / bitmap.width.toFloat(), h / bitmap.height.toFloat())
      val dx = (w - bitmap.width * scale) * 0.5f
      val dy = (h - bitmap.height * scale) * 0.5f
      cropMatrix.reset()
      cropMatrix.setScale(scale, scale)
      cropMatrix.postTranslate(dx, dy)
      canvas.drawBitmap(bitmap, cropMatrix, bitmapPaint)
    }
  }

  private fun decodeWallpaperBitmap(uriString: String): Bitmap? = runCatching {
    val path = if (uriString.startsWith("file://")) Uri.parse(uriString).path else uriString
    val file = path?.let(::File) ?: return@runCatching null
    if (!file.isFile || file.length() <= 0L) return@runCatching null
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(file.absolutePath, bounds)
    if (bounds.outWidth !in 1..MAX_IMAGE_EDGE || bounds.outHeight !in 1..MAX_IMAGE_EDGE) {
      return@runCatching null
    }
    var sampleSize = 1
    while (max(bounds.outWidth, bounds.outHeight) / sampleSize > TARGET_MAX_EDGE) {
      sampleSize *= 2
    }
    BitmapFactory.decodeFile(
      file.absolutePath,
      BitmapFactory.Options().apply {
        inSampleSize = sampleSize
        inPreferredConfig = Bitmap.Config.ARGB_8888
      },
    )
  }.getOrNull()

  private companion object {
    const val MAX_IMAGE_EDGE = 8192
    const val TARGET_MAX_EDGE = 1440
    val DARK_BG_COLORS = intArrayOf(0xFF111B36.toInt(), 0xFF29234A.toInt(), 0xFF162C47.toInt())
    val LIGHT_BG_COLORS = intArrayOf(
      0xFFDCEBFF.toInt(),
      0xFFEEE7F8.toInt(),
      0xFFF7E9EF.toInt(),
      0xFFD8E9FC.toInt(),
    )
    val decodeExecutor = Executors.newSingleThreadExecutor()
  }
}
