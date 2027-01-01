package expo.modules.t3liquidglass

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RenderNode
import android.graphics.Shader
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.webkit.WebMessage
import android.webkit.WebMessagePort
import android.webkit.WebView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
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

  var liveFrameMode: Boolean = false
    set(value) {
      if (field == value) return
      field = value
      if (isAttachedToWindow) {
        if (value) {
          liveFrameViews.add(this)
        } else {
          liveFrameViews.remove(this)
          closeDirectBridge()
        }
        syncLiveAnimatedState()
      }
      markBackdropDirty()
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
  private var directBridgeWebViewRef: WeakReference<WebView>? = null
  private var directBridgePort: WebMessagePort? = null
  private var lastDirectBridgeAttemptMs: Long = 0L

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

  private fun findSiblingWebView(): WebView? {
    val container = parent as? ViewGroup ?: return null
    fun search(group: ViewGroup): WebView? {
      for (i in 0 until group.childCount) {
        val child = group.getChildAt(i) ?: continue
        if (child === this) continue
        if (child is WebView) return child
        if (child is ViewGroup) {
          search(child)?.let { return it }
        }
      }
      return null
    }
    return search(container)
  }

  private fun closeDirectBridge() {
    val port = directBridgePort
    directBridgePort = null
    directBridgeWebViewRef = null
    if (port != null) {
      runCatching { port.close() }
    }
  }

  /**
   * Establishes a direct native WebMessagePort to the sibling ASCII Animals WebView so 30fps
   * backdrop snapshots bypass the React Native JS thread completely once the page is ready.
   */
  private fun ensureDirectWebMessageBridge() {
    if (!liveFrameMode || !isAttachedToWindow) return
    val webView = findSiblingWebView() ?: return
    val now = SystemClock.uptimeMillis()
    val boundWebView = directBridgeWebViewRef?.get()
    if (boundWebView === webView && directBridgePort != null && now - lastDirectBridgeAttemptMs < DIRECT_BRIDGE_RETRY_MS) {
      return
    }
    lastDirectBridgeAttemptMs = now
    closeDirectBridge()
    runCatching {
      val ports = webView.createWebMessageChannel()
      if (ports.size < 2) return
      val nativePort = ports[0]
      val pagePort = ports[1]
      nativePort.setWebMessageCallback(
        object : WebMessagePort.WebMessageCallback() {
          override fun onMessage(port: WebMessagePort, message: WebMessage?) {
            val payload = message?.data ?: return
            if (payload.isNotEmpty()) {
              pushLiveFrameBase64(payload, fromDirectPort = true)
            }
          }
        },
        directBridgeHandler,
      )
      webView.postWebMessage(WebMessage(DIRECT_PORT_INIT_MESSAGE, arrayOf(pagePort)), Uri.EMPTY)
      directBridgePort = nativePort
      directBridgeWebViewRef = WeakReference(webView)
    }.onFailure {
      closeDirectBridge()
    }
  }

  /**
   * Records a decoded ASCII frame directly into backdropNode on the UI thread and notifies glass
   * consumers before the upcoming draw pass, avoiding an extra onPreDraw + post() frame delay
   * and skipping full-screen overdraw of this view behind the opaque WebView.
   */
  private fun applyLiveFrameOnUiThread() {
    if (!liveFrameMode || !isAttachedToWindow) {
      markBackdropDirty()
      return
    }
    val node = backdropNode
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
      node != null &&
      width > 0 &&
      height > 0 &&
      isViewEffectivelyVisible(this)
    ) {
      val recordedOk = recordBackdropNode(node, updateLocation = true)
      if (recordedOk) {
        dirty = false
        notifiedDirtyBeforeDraw = true
        T3GlassBackdropRegistry.notifyWallpaperChangingBeforeDraw()
        if (T3GlassBackdropRegistry.wallpaper.hasVisibleAsyncOnlyListeners()) {
          T3GlassBackdropRegistry.wallpaper.notifyPublished()
        }
        return
      }
    }
    markBackdropDirty()
  }

  private fun recordBackdropNode(node: RenderNode, updateLocation: Boolean): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    if (updateLocation || lastWindowX == Int.MIN_VALUE || lastW != width || lastH != height) {
      getLocationInWindow(windowLocation)
      computeWindowScreenOrigin(this, rootWindowLocation, rootScreenLocation, windowScreenOrigin)
    }
    val targetW = width
    val targetH = height
    lastW = targetW
    lastH = targetH
    val recordedOk = runCatching {
      T3GlassBackdropRegistry.wallpaper.isRecording = true
      try {
        node.setPosition(0, 0, targetW, targetH)
        val recording = node.beginRecording(targetW, targetH)
        drawWallpaperLayers(recording, targetW.toFloat(), targetH.toFloat())
        node.endRecording()
      } finally {
        T3GlassBackdropRegistry.wallpaper.isRecording = false
      }
      T3GlassBackdropRegistry.wallpaper.updateSnapshot(
        node = node,
        x = windowLocation[0],
        y = windowLocation[1],
        w = targetW,
        h = targetH,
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
    }
    return recordedOk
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
    if (liveFrameMode) {
      liveFrameViews.add(this)
      syncLiveAnimatedState()
    }
    val uri = imageUri
    if (!liveFrameMode && decodedBitmap == null && !uri.isNullOrBlank() && loadingUri != uri) {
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
    liveFrameViews.remove(this)
    closeDirectBridge()
    syncLiveAnimatedState()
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
        val alreadyNotified = notifiedDirtyBeforeDraw
        dirty = false
        notifiedDirtyBeforeDraw = false
        val recordedOk = recordBackdropNode(node, updateLocation = true)
        if (recordedOk) {
          if (!liveFrameMode || !alreadyNotified || T3GlassBackdropRegistry.wallpaper.hasVisibleAsyncOnlyListeners()) {
            scheduleNotifyPublished()
          }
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
    if (liveFrameMode) {
      val liveBitmap = liveFrameBitmap
      val hasLive =
        liveBitmap != null && !liveBitmap.isRecycled && liveBitmap.width > 0 && liveBitmap.height > 0
      if (!hasLive) {
        canvas.drawColor(ASCII_BASE_COLOR)
        return
      }
      val scale = max(w / liveBitmap!!.width.toFloat(), h / liveBitmap.height.toFloat())
      val dx = (w - liveBitmap.width * scale) * 0.5f
      val dy = (h - liveBitmap.height * scale) * 0.5f
      cropMatrix.reset()
      cropMatrix.setScale(scale, scale)
      cropMatrix.postTranslate(dx, dy)
      canvas.drawBitmap(liveBitmap, cropMatrix, bitmapPaint)
      return
    }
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

  internal companion object {
    const val MAX_IMAGE_EDGE = 8192
    const val TARGET_MAX_EDGE = 1440
    const val ASCII_BASE_COLOR = 0xFF0A0C11.toInt()
    private const val DIRECT_PORT_INIT_MESSAGE = "t3AsciiPortInit"
    private const val DIRECT_BRIDGE_RETRY_MS = 1_500L
    private const val LIVE_FRAME_BUFFER_COUNT = 3
    val DARK_BG_COLORS = intArrayOf(0xFF111B36.toInt(), 0xFF29234A.toInt(), 0xFF162C47.toInt())
    val LIGHT_BG_COLORS = intArrayOf(
      0xFFDCEBFF.toInt(),
      0xFFEEE7F8.toInt(),
      0xFFF7E9EF.toInt(),
      0xFFD8E9FC.toInt(),
    )
    val decodeExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val directBridgeHandler: Handler by lazy {
      val thread = HandlerThread("T3AsciiFrameBridge").apply { start() }
      Handler(thread.looper)
    }
    private val liveFrameViews = CopyOnWriteArraySet<T3GlassWallpaperView>()
    private val pendingLiveFrameBase64 = AtomicReference<String?>(null)
    private val liveFrameDecodeInFlight = AtomicBoolean(false)
    private val liveFrameGeneration = AtomicInteger(0)
    // Triple-buffered mutable bitmaps prevent overwriting a slot still being sampled by RenderThread.
    private val liveFrameRing = arrayOfNulls<Bitmap>(LIVE_FRAME_BUFFER_COUNT)
    private var liveFrameRingIndex: Int = 0

    @Volatile
    private var liveFrameBitmap: Bitmap? = null

    private fun syncLiveAnimatedState() {
      T3GlassBackdropRegistry.wallpaper.isLiveAnimated = liveFrameViews.isNotEmpty()
    }

    fun pushLiveFrameBase64(base64Jpeg: String, fromDirectPort: Boolean = false) {
      if (base64Jpeg.isEmpty() || liveFrameViews.isEmpty()) return
      pendingLiveFrameBase64.set(base64Jpeg)
      scheduleLiveFrameDecode()
      if (!fromDirectPort) {
        mainHandler.post {
          for (view in liveFrameViews) {
            view.ensureDirectWebMessageBridge()
          }
        }
      }
    }

    fun clearLiveFrame() {
      liveFrameGeneration.incrementAndGet()
      pendingLiveFrameBase64.set(null)
      liveFrameBitmap = null
      decodeExecutor.execute {
        for (i in liveFrameRing.indices) {
          liveFrameRing[i] = null
        }
        liveFrameRingIndex = 0
      }
      mainHandler.post {
        for (view in liveFrameViews) {
          view.closeDirectBridge()
          view.markBackdropDirty()
        }
      }
    }

    private fun decodeLiveFrameBitmap(bytes: ByteArray): Bitmap? {
      val slotIndex = liveFrameRingIndex % LIVE_FRAME_BUFFER_COUNT
      val reusable = liveFrameRing[slotIndex]?.takeIf { !it.isRecycled && it.isMutable }
      val decoded = if (reusable != null) {
        runCatching {
          BitmapFactory.decodeByteArray(
            bytes,
            0,
            bytes.size,
            BitmapFactory.Options().apply {
              inPreferredConfig = Bitmap.Config.ARGB_8888
              inMutable = true
              inBitmap = reusable
            },
          )
        }.getOrNull()
      } else {
        null
      } ?: runCatching {
        BitmapFactory.decodeByteArray(
          bytes,
          0,
          bytes.size,
          BitmapFactory.Options().apply {
            inPreferredConfig = Bitmap.Config.ARGB_8888
            inMutable = true
          },
        )
      }.getOrNull()
      if (decoded != null) {
        liveFrameRing[slotIndex] = decoded
        liveFrameRingIndex = (slotIndex + 1) % LIVE_FRAME_BUFFER_COUNT
      }
      return decoded
    }

    private fun scheduleLiveFrameDecode() {
      if (!liveFrameDecodeInFlight.compareAndSet(false, true)) return
      val generation = liveFrameGeneration.get()
      decodeExecutor.execute {
        try {
          while (true) {
            val payload = pendingLiveFrameBase64.getAndSet(null) ?: break
            if (generation != liveFrameGeneration.get() || liveFrameViews.isEmpty()) break
            val decoded = runCatching {
              val bytes = Base64.decode(payload, Base64.DEFAULT)
              decodeLiveFrameBitmap(bytes)
            }.getOrNull() ?: continue
            if (generation != liveFrameGeneration.get()) break
            liveFrameBitmap = decoded
            mainHandler.post {
              if (generation != liveFrameGeneration.get()) return@post
              for (view in liveFrameViews) {
                view.applyLiveFrameOnUiThread()
              }
            }
          }
        } finally {
          liveFrameDecodeInFlight.set(false)
          if (pendingLiveFrameBase64.get() != null && liveFrameViews.isNotEmpty()) {
            scheduleLiveFrameDecode()
          }
        }
      }
    }
  }
}
