package expo.modules.t3liquidglass

import android.graphics.Canvas
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Choreographer
import android.view.View
import android.view.ViewParent
import androidx.annotation.RequiresApi
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.math.roundToInt

internal data class BlurredWallpaperKey(
  val wallpaperVersion: Long,
  val blurRadiusCentiPx: Int,
  val width: Int,
  val height: Int,
) {
  companion object {
    fun from(wallpaperVersion: Long, blurRadiusPx: Float, width: Int, height: Int): BlurredWallpaperKey =
      BlurredWallpaperKey(
        wallpaperVersion = wallpaperVersion,
        blurRadiusCentiPx = (blurRadiusPx.coerceAtLeast(0f) * 100f).roundToInt(),
        width = width,
        height = height,
      )
  }
}

internal class BlurredWallpaperCache<TEntry : Any>(
  private val maxEntries: Int = 3,
  private val onEvict: (TEntry) -> Unit = {},
) {
  private val entries = LinkedHashMap<BlurredWallpaperKey, TEntry>(maxEntries + 1, 0.75f, true)
  private var activeWallpaperVersion: Long = Long.MIN_VALUE

  val size: Int
    get() = entries.size

  fun getOrCreate(
    key: BlurredWallpaperKey,
    isValid: (TEntry) -> Boolean = { true },
    create: () -> TEntry?,
  ): TEntry? {
    if (activeWallpaperVersion != key.wallpaperVersion) {
      clear()
      activeWallpaperVersion = key.wallpaperVersion
    }
    val existing = entries[key]
    if (existing != null) {
      if (isValid(existing)) return existing
      entries.remove(key)
      onEvict(existing)
    }
    val created = create() ?: return null
    entries[key] = created
    while (entries.size > maxEntries) {
      val iterator = entries.entries.iterator()
      if (!iterator.hasNext()) break
      val oldest = iterator.next()
      iterator.remove()
      onEvict(oldest.value)
    }
    return created
  }

  fun clear() {
    if (entries.isEmpty()) {
      activeWallpaperVersion = Long.MIN_VALUE
      return
    }
    for (entry in entries.values) {
      onEvict(entry)
    }
    entries.clear()
    activeWallpaperVersion = Long.MIN_VALUE
  }
}

enum class GlassBackdropChannel {
  NONE,
  WALLPAPER,
  CONTENT;

  companion object {
    fun fromKey(key: String?): GlassBackdropChannel = when (key?.lowercase()) {
      "wallpaper" -> WALLPAPER
      "content" -> CONTENT
      else -> NONE
    }
  }
}

/** Shared live runtime state pushed from JS preferences & Dev Glass Tuning. */
object T3GlassRuntimeState {
  var style by mutableStateOf(GlassStyle())
  var animationSpeed by mutableFloatStateOf(AppAnimationSpeed.DEFAULT)
  var hapticsEnabled by mutableStateOf(true)
  var livePagerPosition by mutableFloatStateOf(-1f)
    private set
  var revision by mutableLongStateOf(0L)
    private set

  private class ListenerEntry(val callback: () -> Unit)

  private val listeners = CopyOnWriteArrayList<ListenerEntry>()

  fun addListener(listener: () -> Unit): () -> Unit {
    val entry = ListenerEntry(listener)
    listeners.add(entry)
    return { listeners.remove(entry) }
  }

  fun updateStyle(next: GlassStyle) {
    val normalized = next.normalized()
    if (style == normalized) return
    style = normalized
    bumpRevision()
  }

  fun updateAnimationSpeed(next: Float) {
    val normalized = AppAnimationSpeed.normalize(next)
    if (animationSpeed == normalized) return
    animationSpeed = normalized
    bumpRevision()
  }

  fun updateHapticsEnabled(next: Boolean) {
    if (hapticsEnabled == next) return
    hapticsEnabled = next
  }

  fun updateLivePagerPosition(next: Float) {
    val normalized = if (next.isFinite()) next else -1f
    val previous = livePagerPosition
    if (previous == normalized) return
    livePagerPosition = normalized
    if (normalized >= 0f || previous >= 0f) {
      T3GlassBackdropRegistry.pulseTransitionFrames(if (normalized < 0f) 420L else 240L)
    }
  }

  private fun bumpRevision() {
    revision += 1L
    notifyListeners()
  }

  private fun notifyListeners() {
    for (entry in listeners) {
      entry.callback()
    }
  }
}

internal class ContentRecordingGuard {
  private var depth: Int = 0

  val isRecording: Boolean
    get() = depth > 0

  fun enterIfIdle(): Boolean {
    if (depth > 0) return false
    depth = 1
    return true
  }

  fun exit() {
    if (depth > 0) depth -= 1
  }
}

internal inline fun <TNode : Any> hasAncestorNode(
  candidate: TNode?,
  ancestor: TNode,
  parentOf: (TNode) -> TNode?,
): Boolean {
  var current = candidate?.let(parentOf)
  while (current != null) {
    if (current === ancestor) return true
    current = parentOf(current)
  }
  return false
}

/**
 * Scopes a CONTENT consumer may sample: never one that contains the consumer (it would record
 * itself), and never a scope nested in another sampled scope, whose snapshot already includes it.
 */
internal inline fun <TScope : Any> sampleableContentScopes(
  scopes: Iterable<TScope>,
  containsConsumer: (TScope) -> Boolean,
  isAncestorScope: (ancestor: TScope, scope: TScope) -> Boolean,
  canDraw: (TScope) -> Boolean,
): List<TScope> {
  val candidates = scopes.filter { !containsConsumer(it) && canDraw(it) }
  if (candidates.size < 2) return candidates
  return candidates.filter { scope -> candidates.none { it !== scope && isAncestorScope(it, scope) } }
}

/**
 * Dual-channel hardware RenderNode backdrop registry:
 * - WALLPAPER: daily Unsplash photo + Liquid Glass scrim (sampled by cards, composer, sheets)
 * - CONTENT: wallpaper + scrolling page body (sampled by pinned GlassTopBar & floating GlassNavigationBar)
 *
 * IMPORTANT: Never mutate Compose Snapshot state synchronously during View.onDraw/dispatchDraw,
 * and never draw a RenderNode while its slot is actively recording.
 */
object T3GlassBackdropRegistry {
  class Slot(val channel: GlassBackdropChannel) {
    @Volatile
    var renderNode: Any? = null
      private set

    @Volatile
    var windowX: Int = 0
      private set

    @Volatile
    var windowY: Int = 0
      private set

    @Volatile
    var width: Int = 0
      private set

    @Volatile
    var height: Int = 0
      private set

    @Volatile
    var isRecording: Boolean = false

    @Volatile
    var version: Long = 0L
      private set

    @Volatile
    var veilColor: Int = 0

    @Volatile
    var activeInvalidator: (() -> Unit)? = null

    internal class ListenerEntry(
      val callback: () -> Unit,
      @Volatile var visible: Boolean = true,
      @Volatile var hasBounds: Boolean = false,
      @Volatile var left: Int = 0,
      @Volatile var top: Int = 0,
      @Volatile var right: Int = 0,
      @Volatile var bottom: Int = 0,
      @Volatile var windowToken: Any? = null,
    )

    class ConsumerRegistration internal constructor(
      private val slot: Slot,
      private val entry: ListenerEntry,
    ) {
      @Volatile
      private var disposed = false

      fun updateBounds(
        windowX: Int,
        windowY: Int,
        width: Int,
        height: Int,
        bleedPx: Int,
        visible: Boolean,
        windowToken: Any? = null,
      ) {
        if (disposed) return
        val safeBleed = bleedPx.coerceAtLeast(0)
        val wasVisible = entry.visible
        if (width > 0 && height > 0) {
          entry.left = windowX - safeBleed
          entry.top = windowY - safeBleed
          entry.right = windowX + width + safeBleed
          entry.bottom = windowY + height + safeBleed
          entry.hasBounds = true
        } else {
          entry.hasBounds = false
        }
        entry.windowToken = windowToken
        entry.visible = visible
        if (!wasVisible && visible) {
          slot.onVisibleListenerAdded()
        }
      }

      fun setVisible(visible: Boolean) {
        if (disposed || entry.visible == visible) return
        entry.visible = visible
        if (visible) {
          slot.onVisibleListenerAdded()
        }
      }

      fun dispose() {
        if (disposed) return
        disposed = true
        entry.visible = false
        slot.removeEntry(entry)
      }
    }

    private val listeners = CopyOnWriteArrayList<ListenerEntry>()

    fun registerConsumer(visible: Boolean = true, listener: () -> Unit): ConsumerRegistration {
      val hadVisible = hasVisibleListeners()
      val entry = ListenerEntry(callback = listener, visible = visible)
      listeners.add(entry)
      if (visible) {
        if (renderNode == null && (channel != GlassBackdropChannel.CONTENT || activeContentScopes.isEmpty())) {
          activeInvalidator?.invoke()
        }
        if (!hadVisible && channel == GlassBackdropChannel.CONTENT) {
          requestAllContentScopesRepublishIfStale()
        }
      }
      return ConsumerRegistration(this, entry)
    }

    fun addListener(listener: () -> Unit): () -> Unit {
      val registration = registerConsumer(visible = true, listener = listener)
      return { registration.dispose() }
    }

    internal fun removeEntry(entry: ListenerEntry) {
      listeners.remove(entry)
    }

    internal fun onVisibleListenerAdded() {
      if (channel == GlassBackdropChannel.CONTENT) {
        requestAllContentScopesRepublishIfStale()
      } else if (renderNode == null) {
        activeInvalidator?.invoke()
      }
    }

    fun hasListeners(): Boolean = listeners.isNotEmpty()

    fun hasVisibleListeners(): Boolean {
      for (entry in listeners) {
        if (entry.visible) return true
      }
      return false
    }

    fun intersectsVisibleConsumer(
      left: Int,
      top: Int,
      right: Int,
      bottom: Int,
      scopeWindowToken: Any? = null,
    ): Boolean {
      if (right <= left || bottom <= top) return false
      for (entry in listeners) {
        if (!entry.visible) continue
        if (scopeWindowToken != null && entry.windowToken != null && entry.windowToken != scopeWindowToken) {
          continue
        }
        if (!entry.hasBounds) return true
        if (left < entry.right && right > entry.left && top < entry.bottom && bottom > entry.top) {
          return true
        }
      }
      return false
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private class BlurredWallpaperNodePair(
      val innerBlurNode: RenderNode,
      val cachedLayerNode: RenderNode,
    ) {
      fun hasDisplayList(): Boolean =
        innerBlurNode.hasDisplayList() && cachedLayerNode.hasDisplayList()

      fun dispose() {
        cachedLayerNode.setUseCompositingLayer(false, null)
        cachedLayerNode.discardDisplayList()
        innerBlurNode.setRenderEffect(null)
        innerBlurNode.discardDisplayList()
      }
    }

    private val blurredWallpaperCache: BlurredWallpaperCache<Any>? =
      if (channel == GlassBackdropChannel.WALLPAPER && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        BlurredWallpaperCache(maxEntries = MAX_CACHED_BLUR_VARIANTS) { entry ->
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (entry as? BlurredWallpaperNodePair)?.dispose()
          }
        }
      } else {
        null
      }

    fun clearBlurredCache() {
      val cache = blurredWallpaperCache ?: return
      synchronized(cache) {
        cache.clear()
      }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun updateSnapshot(node: RenderNode, x: Int, y: Int, w: Int, h: Int) {
      renderNode = node
      windowX = x
      windowY = y
      width = w
      height = h
      version += 1L
      clearBlurredCache()
    }

    fun bumpVersion() {
      version += 1L
      clearBlurredCache()
    }

    fun notifyPublished() {
      for (entry in listeners) {
        if (entry.visible) {
          entry.callback()
        }
      }
    }

    fun clear(node: Any?) {
      if (renderNode !== node) return
      renderNode = null
      veilColor = 0
      version += 1L
      clearBlurredCache()
    }

    @RequiresApi(Build.VERSION_CODES.S)
    fun drawBlurredInto(
      canvas: Canvas,
      consumerWindowX: Int,
      consumerWindowY: Int,
      blurRadiusPx: Float,
    ): Boolean {
      if (channel != GlassBackdropChannel.WALLPAPER || isRecording || blurRadiusPx <= 0f) return false
      val rawNode = renderNode as? RenderNode ?: return false
      val w = width
      val h = height
      if (!rawNode.hasDisplayList() || w !in 1..MAX_CACHED_BLUR_EDGE || h !in 1..MAX_CACHED_BLUR_EDGE) {
        return false
      }
      val cache = blurredWallpaperCache ?: return false
      val key = BlurredWallpaperKey.from(version, blurRadiusPx, w, h)
      return runCatching {
        val pair = synchronized(cache) {
          cache.getOrCreate(
            key = key,
            isValid = { (it as? BlurredWallpaperNodePair)?.hasDisplayList() == true },
            create = {
              val inner = RenderNode("T3GlassWallpaperBlurInner")
              inner.setPosition(0, 0, w, h)
              val innerCanvas = inner.beginRecording(w, h)
              try {
                innerCanvas.drawRenderNode(rawNode)
              } finally {
                inner.endRecording()
              }
              if (!inner.hasDisplayList()) {
                return@getOrCreate null
              }
              inner.setRenderEffect(
                RenderEffect.createBlurEffect(blurRadiusPx, blurRadiusPx, Shader.TileMode.CLAMP),
              )

              // Bake the blurred wallpaper into an outer compositing layer so scrolling cards blit
              // a cached GPU texture instead of re-running Gaussian blur per card per frame.
              val outer = RenderNode("T3GlassWallpaperBlurLayer")
              outer.setPosition(0, 0, w, h)
              outer.setUseCompositingLayer(true, null)
              val outerCanvas = outer.beginRecording(w, h)
              try {
                outerCanvas.drawRenderNode(inner)
              } finally {
                outer.endRecording()
              }
              if (!outer.hasDisplayList()) {
                outer.setUseCompositingLayer(false, null)
                inner.setRenderEffect(null)
                inner.discardDisplayList()
                return@getOrCreate null
              }
              BlurredWallpaperNodePair(inner, outer)
            },
          ) as? BlurredWallpaperNodePair
        } ?: return@runCatching false

        val dx = (windowX - consumerWindowX).toFloat()
        val dy = (windowY - consumerWindowY).toFloat()
        canvas.save()
        canvas.translate(dx, dy)
        canvas.drawRenderNode(pair.cachedLayerNode)
        canvas.restore()
        true
      }.getOrDefault(false)
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun drawInto(canvas: Canvas, consumerWindowX: Int, consumerWindowY: Int): Boolean {
      if (isRecording) return false
      val node = renderNode as? RenderNode ?: return false
      if (!node.hasDisplayList() || width <= 0 || height <= 0) return false
      return runCatching {
        val dx = (windowX - consumerWindowX).toFloat()
        val dy = (windowY - consumerWindowY).toFloat()
        canvas.save()
        canvas.translate(dx, dy)
        canvas.drawRenderNode(node)
        canvas.restore()
        true
      }.getOrDefault(false)
    }
  }

  val wallpaper = Slot(GlassBackdropChannel.WALLPAPER)
  val content = Slot(GlassBackdropChannel.CONTENT)

  private val activeContentScopes = CopyOnWriteArrayList<T3GlassBackdropScopeView>()
  private val contentRecordingGuard = ContentRecordingGuard()
  private val mainHandler by lazy {
    Handler(Looper.getMainLooper())
  }

  @Volatile
  private var contentFrameCallbackScheduled = false

  @Volatile
  private var pulseDeadlineUptimeMs: Long = 0L

  @Volatile
  private var pulseScheduled = false

  private val contentFrameCallback by lazy(LazyThreadSafetyMode.NONE) {
    Choreographer.FrameCallback {
      contentFrameCallbackScheduled = false
      content.notifyPublished()
    }
  }

  private val transitionPulseCallback by lazy(LazyThreadSafetyMode.NONE) {
    Choreographer.FrameCallback {
      pulseScheduled = false
      if (activeContentScopes.isEmpty() || !content.hasVisibleListeners()) {
        pulseDeadlineUptimeMs = 0L
        return@FrameCallback
      }
      var anyRefreshed = false
      for (scope in activeContentScopes) {
        if (scope.refreshTransitionFrame()) {
          anyRefreshed = true
        }
      }
      if (anyRefreshed) {
        content.bumpVersion()
        content.notifyPublished()
      }
      if (
        SystemClock.uptimeMillis() < pulseDeadlineUptimeMs &&
        activeContentScopes.isNotEmpty() &&
        content.hasVisibleListeners()
      ) {
        scheduleTransitionPulseFrame()
      }
    }
  }

  private fun requestAllContentScopesRepublishIfStale() {
    for (scope in activeContentScopes) {
      scope.requestRepublishIfStale()
    }
  }

  internal fun scopesOverlap(
    ax: Int,
    ay: Int,
    aw: Int,
    ah: Int,
    bx: Int,
    by: Int,
    bw: Int,
    bh: Int,
  ): Boolean {
    if (aw <= 0 || ah <= 0 || bw <= 0 || bh <= 0) return false
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by
  }

  internal fun isSameWindow(scopeWindowToken: Any?, consumerWindowToken: Any?): Boolean =
    scopeWindowToken != null && consumerWindowToken != null && scopeWindowToken == consumerWindowToken

  fun scheduleNotifyContentPublished() {
    if (contentFrameCallbackScheduled || !content.hasVisibleListeners()) return
    contentFrameCallbackScheduled = true
    Choreographer.getInstance().postFrameCallback(contentFrameCallback)
  }

  fun pulseTransitionFrames(durationMs: Long = 480L) {
    if (activeContentScopes.isEmpty() || !content.hasVisibleListeners()) return
    val safeDuration = durationMs.coerceIn(16L, 2_000L)
    val deadline = SystemClock.uptimeMillis() + safeDuration
    if (deadline > pulseDeadlineUptimeMs) {
      pulseDeadlineUptimeMs = deadline
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      scheduleTransitionPulseFrame()
    } else {
      mainHandler.post { scheduleTransitionPulseFrame() }
    }
  }

  private fun scheduleTransitionPulseFrame() {
    if (pulseScheduled || activeContentScopes.isEmpty() || !content.hasVisibleListeners()) return
    pulseScheduled = true
    Choreographer.getInstance().postFrameCallback(transitionPulseCallback)
  }

  fun registerContentScope(scope: T3GlassBackdropScopeView) {
    if (!activeContentScopes.contains(scope)) {
      activeContentScopes.add(scope)
    }
    scope.requestRepublish()
    pulseTransitionFrames(240L)
  }

  fun unregisterContentScope(
    scope: T3GlassBackdropScopeView,
    invalidator: () -> Unit,
    node: Any?,
  ) {
    val removed = activeContentScopes.remove(scope)
    if (content.activeInvalidator === invalidator) {
      content.activeInvalidator = null
      content.veilColor = 0
    }
    content.clear(node)
    if (removed) {
      content.bumpVersion()
      if (content.hasVisibleListeners()) {
        scheduleNotifyContentPublished()
      }
    }
  }

  internal fun isAnyContentScopeRecording(): Boolean = contentRecordingGuard.isRecording

  internal fun beginContentRecording(): Boolean = contentRecordingGuard.enterIfIdle()

  internal fun endContentRecording() {
    contentRecordingGuard.exit()
  }

  internal fun isDescendantOf(candidate: View?, ancestor: View): Boolean =
    hasAncestorNode<Any>(candidate, ancestor) { node ->
      when (node) {
        is View -> node.parent
        is ViewParent -> node.parent
        else -> null
      }
    }

  private fun sampleableScopes(
    consumerWindowX: Int,
    consumerWindowY: Int,
    consumerWidth: Int,
    consumerHeight: Int,
    consumerWindowToken: Any?,
    consumerView: View?,
  ): List<T3GlassBackdropScopeView> =
    sampleableContentScopes(
      scopes = activeContentScopes,
      containsConsumer = { scope -> consumerView != null && isDescendantOf(consumerView, scope) },
      isAncestorScope = { ancestor, scope -> isDescendantOf(scope, ancestor) },
      canDraw = { scope ->
        scope.canDrawIntoBackdrop(
          consumerWindowX,
          consumerWindowY,
          consumerWidth,
          consumerHeight,
          consumerWindowToken,
        )
      },
    )

  fun hasDrawableContent(
    consumerWindowX: Int,
    consumerWindowY: Int,
    consumerWidth: Int,
    consumerHeight: Int,
    consumerWindowToken: Any?,
    consumerView: View? = null,
  ): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    return sampleableScopes(
      consumerWindowX,
      consumerWindowY,
      consumerWidth,
      consumerHeight,
      consumerWindowToken,
      consumerView,
    ).isNotEmpty()
  }

  fun drawContentInto(
    canvas: Canvas,
    consumerWindowX: Int,
    consumerWindowY: Int,
    consumerWidth: Int,
    consumerHeight: Int,
    consumerWindowToken: Any?,
    consumerView: View? = null,
  ): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    var anyDrawn = false
    for (scope in sampleableScopes(
      consumerWindowX,
      consumerWindowY,
      consumerWidth,
      consumerHeight,
      consumerWindowToken,
      consumerView,
    )) {
      if (
        scope.drawSnapshotInto(
          canvas,
          consumerWindowX,
          consumerWindowY,
          consumerWidth,
          consumerHeight,
          consumerWindowToken,
        )
      ) {
        anyDrawn = true
      }
    }
    return anyDrawn
  }

  @Volatile
  var activeHeaderWindowY: Int = 0
    private set

  @Volatile
  var activeHeaderHeight: Int = 0
    private set

  @Volatile
  var activeHeaderActive: Boolean = false
    private set

  private var activeHeaderOwner: Any? = null

  fun updateActiveHeader(owner: Any, windowY: Int, height: Int) {
    if (height <= 0) return
    activeHeaderOwner = owner
    activeHeaderWindowY = windowY
    activeHeaderHeight = height
    activeHeaderActive = true
  }

  fun clearActiveHeader(owner: Any) {
    if (activeHeaderOwner !== owner) return
    activeHeaderOwner = null
    activeHeaderWindowY = 0
    activeHeaderHeight = 0
    activeHeaderActive = false
  }

  fun slotFor(channel: GlassBackdropChannel): Slot? = when (channel) {
    GlassBackdropChannel.WALLPAPER -> wallpaper
    GlassBackdropChannel.CONTENT -> content
    GlassBackdropChannel.NONE -> null
  }

  private const val MAX_CACHED_BLUR_VARIANTS = 3
  private const val MAX_CACHED_BLUR_EDGE = 4096
}
