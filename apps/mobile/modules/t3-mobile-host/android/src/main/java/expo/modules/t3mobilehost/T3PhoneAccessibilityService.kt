package expo.modules.t3mobilehost

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.provider.Settings
import android.util.Base64
import android.util.DisplayMetrics
import android.view.Display
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.io.ByteArrayOutputStream
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max

class T3PhoneAccessibilityService : AccessibilityService() {

  companion object {
    @Volatile
    var activeInstance: T3PhoneAccessibilityService? = null
      private set

    private const val MAX_RAW_VISIT_NODES = 2500
    private const val MAX_CLICKABLE_ANCESTOR_HOPS = 8
    private const val MAX_CACHED_NODES = 1000

    fun isServiceEnabledInSettings(context: Context): Boolean {
      if (activeInstance != null) return true
      val enabled = runCatching {
        Settings.Secure.getString(
          context.contentResolver,
          Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
        )
      }.getOrNull() ?: return false
      if (enabled.isBlank()) return false
      val expected = ComponentName(context, T3PhoneAccessibilityService::class.java)
      return enabled.split(':').any { token ->
        val parsed = ComponentName.unflattenFromString(token.trim())
        parsed != null && parsed == expected
      }
    }
  }

  private val nodeCacheLock = Any()
  private val nodeCache = ConcurrentHashMap<String, AccessibilityNodeInfo>()
  private val screenshotExecutor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "T3PhoneA11y-Screenshot").apply { isDaemon = true }
  }

  @Volatile
  private var lastForegroundPackage: String? = null

  @Volatile
  private var lastWindowClassName: String? = null

  override fun onServiceConnected() {
    super.onServiceConnected()
    activeInstance = this
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event == null) return
    if (event.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) {
      val pkg = event.packageName?.toString()?.trim()?.takeIf { it.isNotEmpty() }
      val className = event.className?.toString()?.trim()?.takeIf { it.isNotEmpty() }
      val isTransientOverlay = className != null && (
        className.contains("Toast", ignoreCase = true) ||
          className.contains("InputMethod", ignoreCase = true)
        )
      if (isTransientOverlay) return

      val previousPkg = lastForegroundPackage
      val previousClass = lastWindowClassName
      if (pkg != null) {
        lastForegroundPackage = pkg
      }
      if (className != null) {
        lastWindowClassName = className
      }

      val paneChanged = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && (
        (event.contentChangeTypes and AccessibilityEvent.CONTENT_CHANGE_TYPE_PANE_APPEARED) != 0 ||
          (event.contentChangeTypes and AccessibilityEvent.CONTENT_CHANGE_TYPE_PANE_DISAPPEARED) != 0
        )
      val packageSwitched = pkg != null && previousPkg != null && pkg != previousPkg
      val windowClassChanged = className != null && previousClass != null && className != previousClass
      if (packageSwitched || windowClassChanged || paneChanged) {
        clearNodeCache()
      }
    }
  }

  override fun onInterrupt() {
    // No ongoing audio/visual feedback to interrupt.
  }

  override fun onUnbind(intent: Intent?): Boolean {
    clearNodeCache()
    lastWindowClassName = null
    if (activeInstance === this) {
      activeInstance = null
    }
    return super.onUnbind(intent)
  }

  override fun onDestroy() {
    clearNodeCache()
    lastWindowClassName = null
    screenshotExecutor.shutdownNow()
    if (activeInstance === this) {
      activeInstance = null
    }
    super.onDestroy()
  }

  fun currentForegroundPackage(): String? {
    val activeRootPkg = runCatching { rootInActiveWindow?.packageName?.toString()?.trim() }
      .getOrNull()
      ?.takeIf { it.isNotEmpty() }
    return activeRootPkg ?: lastForegroundPackage
  }

  fun getScreenTree(
    maxNodes: Int = AccessibilityTreeFormatter.DEFAULT_MAX_NODES,
    maxDepth: Int = AccessibilityTreeFormatter.DEFAULT_MAX_DEPTH,
  ): Map<String, Any?> {
    val (screenWidth, screenHeight) = readScreenSize()
    val root = resolveActiveRoot()
    if (root == null) {
      clearNodeCache()
      return mapOf(
        "ok" to false,
        "packageName" to lastForegroundPackage,
        "screenWidth" to screenWidth,
        "screenHeight" to screenHeight,
        "nodeCount" to 0,
        "nodes" to emptyList<Map<String, Any?>>(),
        "truncated" to false,
        "error" to "No active window root available.",
      )
    }

    val rawRoot = runCatching {
      val visited = IntArray(1)
      buildRawNode(root, depth = 0, maxCrawlDepth = maxDepth.coerceIn(1, 64) + 8, visited = visited)
    }.getOrElse { err ->
      clearNodeCache()
      return mapOf(
        "ok" to false,
        "packageName" to lastForegroundPackage,
        "screenWidth" to screenWidth,
        "screenHeight" to screenHeight,
        "nodeCount" to 0,
        "nodes" to emptyList<Map<String, Any?>>(),
        "truncated" to false,
        "error" to (err.message ?: "Failed to read accessibility tree."),
      )
    }

    val formatted = AccessibilityTreeFormatter.formatScreenTree(
      roots = listOf(rawRoot),
      maxNodes = maxNodes,
      maxDepth = maxDepth,
    )

    replaceNodeCache(formatted.nativeKeys)

    val pkg = runCatching { root.packageName?.toString()?.trim() }
      .getOrNull()
      ?.takeIf { it.isNotEmpty() }
      ?: lastForegroundPackage
    if (pkg != null) {
      lastForegroundPackage = pkg
    }

    return mapOf(
      "ok" to true,
      "packageName" to pkg,
      "screenWidth" to screenWidth,
      "screenHeight" to screenHeight,
      "nodeCount" to formatted.nodes.size,
      "nodes" to formatted.nodes.map { it.toMap() },
      "truncated" to formatted.truncated,
    )
  }

  fun takeScreenshot(
    maxWidth: Int = 720,
    quality: Int = 70,
    callback: (Map<String, Any?>) -> Unit,
  ) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      callback(
        mapOf(
          "ok" to false,
          "error" to "Accessibility screenshot requires Android 11 (API 30) or higher.",
        ),
      )
      return
    }

    val effectiveMaxWidth = maxWidth.coerceIn(120, 2160)
    val effectiveQuality = quality.coerceIn(20, 100)
    val completed = AtomicBoolean(false)
    val deliver: (Map<String, Any?>) -> Unit = { result ->
      if (completed.compareAndSet(false, true)) {
        callback(result)
      }
    }

    try {
      takeScreenshot(
        Display.DEFAULT_DISPLAY,
        mainExecutor,
        object : TakeScreenshotCallback {
          override fun onSuccess(screenshot: ScreenshotResult) {
            try {
              screenshotExecutor.execute {
                val hwBuffer = screenshot.hardwareBuffer
                var hwBitmap: Bitmap? = null
                var softwareBitmap: Bitmap? = null
                var scaledBitmap: Bitmap? = null
                try {
                  hwBitmap = Bitmap.wrapHardwareBuffer(hwBuffer, screenshot.colorSpace)
                  if (hwBitmap == null) {
                    deliver(
                      mapOf("ok" to false, "error" to "Failed to wrap screenshot hardware buffer."),
                    )
                    return@execute
                  }
                  softwareBitmap = hwBitmap.copy(Bitmap.Config.ARGB_8888, false)
                  if (softwareBitmap == null) {
                    deliver(mapOf("ok" to false, "error" to "Failed to copy screenshot bitmap."))
                    return@execute
                  }

                  val srcW = softwareBitmap.width
                  val srcH = softwareBitmap.height
                  val targetBitmap = if (srcW > effectiveMaxWidth && srcW > 0 && srcH > 0) {
                    val dstH = max(1, ((srcH.toLong() * effectiveMaxWidth) / srcW).toInt())
                    scaledBitmap = Bitmap.createScaledBitmap(
                      softwareBitmap,
                      effectiveMaxWidth,
                      dstH,
                      true,
                    )
                    scaledBitmap
                  } else {
                    softwareBitmap
                  }

                  val out = ByteArrayOutputStream()
                  val compressed = targetBitmap.compress(
                    Bitmap.CompressFormat.JPEG,
                    effectiveQuality,
                    out,
                  )
                  if (!compressed) {
                    deliver(mapOf("ok" to false, "error" to "Failed to encode screenshot JPEG."))
                    return@execute
                  }

                  val encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
                  deliver(
                    mapOf(
                      "ok" to true,
                      "mimeType" to "image/jpeg",
                      "base64" to encoded,
                      "width" to targetBitmap.width,
                      "height" to targetBitmap.height,
                    ),
                  )
                } catch (err: Throwable) {
                  deliver(
                    mapOf(
                      "ok" to false,
                      "error" to (err.message ?: "Screenshot processing failed."),
                    ),
                  )
                } finally {
                  if (scaledBitmap != null && scaledBitmap !== softwareBitmap) {
                    scaledBitmap.recycle()
                  }
                  softwareBitmap?.recycle()
                  hwBitmap?.recycle()
                  runCatching { hwBuffer.close() }
                }
              }
            } catch (_: RejectedExecutionException) {
              runCatching { screenshot.hardwareBuffer.close() }
              deliver(mapOf("ok" to false, "error" to "Accessibility service is shutting down."))
            } catch (err: Throwable) {
              runCatching { screenshot.hardwareBuffer.close() }
              deliver(
                mapOf(
                  "ok" to false,
                  "error" to (err.message ?: "Failed to schedule screenshot processing."),
                ),
              )
            }
          }

          override fun onFailure(errorCode: Int) {
            val message = when (errorCode) {
              ERROR_TAKE_SCREENSHOT_NO_ACCESSIBILITY_ACCESS ->
                "Accessibility service does not have screenshot permission."
              ERROR_TAKE_SCREENSHOT_INTERVAL_TIME_SHORT ->
                "Screenshot requested too quickly; wait a moment and retry."
              ERROR_TAKE_SCREENSHOT_INVALID_DISPLAY ->
                "Default display is unavailable for screenshot capture."
              else ->
                "Screenshot capture failed with error code $errorCode."
            }
            deliver(mapOf("ok" to false, "error" to message))
          }
        },
      )
    } catch (err: Throwable) {
      deliver(mapOf("ok" to false, "error" to (err.message ?: "Unable to capture screenshot.")))
    }
  }

  fun performTap(
    x: Float,
    y: Float,
    callback: (Map<String, Any?>) -> Unit,
  ) {
    if (!x.isFinite() || !y.isFinite()) {
      callback(mapOf("ok" to false, "error" to "Tap coordinates must be finite numbers."))
      return
    }
    val (clampedX, clampedY) = clampPoint(x, y)
    val path = Path().apply { moveTo(clampedX, clampedY) }
    dispatchSingleStroke(path, durationMs = 50L, label = "Tap", callback = callback)
  }

  fun performLongPress(
    x: Float,
    y: Float,
    durationMs: Long = 800L,
    callback: (Map<String, Any?>) -> Unit,
  ) {
    if (!x.isFinite() || !y.isFinite()) {
      callback(mapOf("ok" to false, "error" to "Long-press coordinates must be finite numbers."))
      return
    }
    val (clampedX, clampedY) = clampPoint(x, y)
    val clampedDuration = durationMs.coerceIn(400L, 5000L)
    val path = Path().apply { moveTo(clampedX, clampedY) }
    dispatchSingleStroke(path, durationMs = clampedDuration, label = "Long press", callback = callback)
  }

  fun performSwipe(
    x1: Float,
    y1: Float,
    x2: Float,
    y2: Float,
    durationMs: Long = 300L,
    callback: (Map<String, Any?>) -> Unit,
  ) {
    if (!x1.isFinite() || !y1.isFinite() || !x2.isFinite() || !y2.isFinite()) {
      callback(mapOf("ok" to false, "error" to "Swipe coordinates must be finite numbers."))
      return
    }
    val (sx, sy) = clampPoint(x1, y1)
    val (ex, ey) = clampPoint(x2, y2)
    val clampedDuration = durationMs.coerceIn(50L, 5000L)
    val path = Path().apply {
      moveTo(sx, sy)
      if (sx != ex || sy != ey) {
        lineTo(ex, ey)
      }
    }
    dispatchSingleStroke(path, durationMs = clampedDuration, label = "Swipe", callback = callback)
  }

  fun clickNode(
    nodeId: String?,
    text: String?,
    resourceId: String?,
    callback: (Map<String, Any?>) -> Unit,
  ) {
    val target = findTargetNode(nodeId = nodeId, text = text, resourceId = resourceId)
    if (target == null) {
      callback(mapOf("ok" to false, "error" to "Target UI node not found."))
      return
    }

    var clickableCandidate: AccessibilityNodeInfo? = target
    var hops = 0
    while (clickableCandidate != null && !clickableCandidate.isClickable && hops < MAX_CLICKABLE_ANCESTOR_HOPS) {
      clickableCandidate = runCatching { clickableCandidate.parent }.getOrNull()
      hops += 1
    }

    val clickedViaAction = clickableCandidate?.let { node ->
      runCatching { node.performAction(AccessibilityNodeInfo.ACTION_CLICK) }.getOrDefault(false)
    } ?: false

    if (clickedViaAction) {
      callback(mapOf("ok" to true, "message" to "Clicked UI node.", "detail" to "Clicked UI node."))
      return
    }

    val bounds = Rect()
    runCatching { target.getBoundsInScreen(bounds) }
    if (!bounds.isEmpty) {
      performTap(bounds.centerX().toFloat(), bounds.centerY().toFloat(), callback)
    } else {
      callback(mapOf("ok" to false, "error" to "Node is not clickable and has empty screen bounds."))
    }
  }

  fun setText(
    text: String,
    nodeId: String?,
    clearFirst: Boolean = true,
    callback: (Map<String, Any?>) -> Unit,
  ) {
    val trimmedNodeId = nodeId?.trim()?.takeIf { it.isNotEmpty() }
    val target = if (trimmedNodeId != null) {
      val cached = nodeCache[trimmedNodeId]
      if (cached == null || !runCatching { cached.refresh() }.getOrDefault(false)) {
        callback(
          mapOf(
            "ok" to false,
            "error" to "Target UI node '$trimmedNodeId' is no longer present. Refresh the screen tree and try again.",
          ),
        )
        return
      }
      cached
    } else {
      resolveDefaultEditableNode()
    }
    if (target == null) {
      callback(mapOf("ok" to false, "error" to "No editable text field found."))
      return
    }

    runCatching {
      target.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
      if (!target.isFocused) {
        target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
      }
    }

    val isPasswordField = runCatching { target.isPassword }.getOrDefault(false)
    val finalText = if (clearFirst || isPasswordField) {
      text
    } else {
      target.text?.toString().orEmpty() + text
    }

    val args = Bundle().apply {
      putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, finalText)
    }
    val setDirectly = runCatching {
      target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }.getOrDefault(false)

    if (setDirectly) {
      callback(mapOf("ok" to true, "message" to "Text updated.", "detail" to "Text updated."))
      return
    }

    if (isPasswordField) {
      callback(
        mapOf(
          "ok" to false,
          "error" to "Direct text entry failed on password field; clipboard fallback is disabled for password fields.",
        ),
      )
      return
    }

    val pasted = runCatching {
      if (clearFirst) {
        val currentLen = target.text?.length ?: 0
        if (currentLen > 0) {
          val selectionArgs = Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, 0)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, currentLen)
          }
          target.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selectionArgs)
        }
      }
      val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        ?: return@runCatching false
      val clip = ClipData.newPlainText("GlassCode", finalText)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        clip.description.extras = PersistableBundle().apply {
          putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
        }
      }
      clipboard.setPrimaryClip(clip)
      target.performAction(AccessibilityNodeInfo.ACTION_PASTE)
    }.getOrDefault(false)

    if (pasted) {
      callback(
        mapOf(
          "ok" to true,
          "message" to "Text pasted into input.",
          "detail" to "Text pasted into input.",
        ),
      )
    } else {
      callback(mapOf("ok" to false, "error" to "Failed to set text on target node."))
    }
  }

  fun performNamedGlobalAction(action: String): Map<String, Any?> {
    val code = when (action) {
      "back" -> GLOBAL_ACTION_BACK
      "home" -> GLOBAL_ACTION_HOME
      "recents" -> GLOBAL_ACTION_RECENTS
      "notifications" -> GLOBAL_ACTION_NOTIFICATIONS
      "quickSettings" -> GLOBAL_ACTION_QUICK_SETTINGS
      "lockScreen" -> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
          return mapOf(
            "ok" to false,
            "error" to "lockScreen requires Android 9 (API 28) or higher.",
          )
        }
        GLOBAL_ACTION_LOCK_SCREEN
      }
      else -> return mapOf("ok" to false, "error" to "Unsupported global action: $action")
    }

    val ok = runCatching { performGlobalAction(code) }.getOrDefault(false)
    return if (ok) {
      val msg = "Performed global action: $action"
      mapOf("ok" to true, "message" to msg, "detail" to msg)
    } else {
      mapOf("ok" to false, "error" to "System rejected global action: $action")
    }
  }

  private fun dispatchSingleStroke(
    path: Path,
    durationMs: Long,
    label: String,
    callback: (Map<String, Any?>) -> Unit,
  ) {
    val completed = AtomicBoolean(false)
    val deliver: (Map<String, Any?>) -> Unit = { result ->
      if (completed.compareAndSet(false, true)) {
        callback(result)
      }
    }

    try {
      val gesture = GestureDescription.Builder()
        .addStroke(GestureDescription.StrokeDescription(path, 0L, durationMs))
        .build()

      val accepted = dispatchGesture(
        gesture,
        object : GestureResultCallback() {
          override fun onCompleted(gestureDescription: GestureDescription?) {
            val msg = "$label completed."
            deliver(mapOf("ok" to true, "message" to msg, "detail" to msg))
          }

          override fun onCancelled(gestureDescription: GestureDescription?) {
            deliver(mapOf("ok" to false, "error" to "$label was cancelled by the system."))
          }
        },
        null,
      )
      if (!accepted) {
        deliver(mapOf("ok" to false, "error" to "$label could not be dispatched."))
      }
    } catch (err: Throwable) {
      deliver(mapOf("ok" to false, "error" to (err.message ?: "$label failed.")))
    }
  }

  private fun resolveActiveRoot(): AccessibilityNodeInfo? {
    val direct = runCatching { rootInActiveWindow }.getOrNull()
    if (direct != null) return direct
    val windowsList = runCatching { windows }.getOrNull() ?: return null
    val activeWindow = windowsList.firstOrNull { it.isActive && it.root != null }
      ?: windowsList.firstOrNull { it.root != null }
    return runCatching { activeWindow?.root }.getOrNull()
  }

  private fun buildRawNode(
    node: AccessibilityNodeInfo,
    depth: Int,
    maxCrawlDepth: Int,
    visited: IntArray,
  ): RawUiNode {
    visited[0] += 1
    val rect = Rect()
    runCatching { node.getBoundsInScreen(rect) }

    val children = ArrayList<RawUiNode>()
    if (depth < maxCrawlDepth && visited[0] < MAX_RAW_VISIT_NODES) {
      val childCount = runCatching { node.childCount }.getOrDefault(0)
      for (index in 0 until childCount) {
        if (visited[0] >= MAX_RAW_VISIT_NODES) break
        val child = runCatching { node.getChild(index) }.getOrNull() ?: continue
        children.add(buildRawNode(child, depth + 1, maxCrawlDepth, visited))
      }
    }

    return RawUiNode(
      className = runCatching { node.className?.toString().orEmpty() }.getOrDefault(""),
      text = runCatching { node.text?.toString() }.getOrNull(),
      contentDescription = runCatching { node.contentDescription?.toString() }.getOrNull(),
      resourceId = runCatching { node.viewIdResourceName }.getOrNull(),
      packageName = runCatching { node.packageName?.toString() }.getOrNull(),
      bounds = BoundsRect(rect.left, rect.top, rect.right, rect.bottom),
      clickable = runCatching { node.isClickable }.getOrDefault(false),
      editable = runCatching { node.isEditable }.getOrDefault(false),
      scrollable = runCatching { node.isScrollable }.getOrDefault(false),
      checkable = runCatching { node.isCheckable }.getOrDefault(false),
      checked = runCatching {
        @Suppress("DEPRECATION")
        node.isChecked
      }.getOrDefault(false),
      enabled = runCatching { node.isEnabled }.getOrDefault(true),
      focused = runCatching { node.isFocused }.getOrDefault(false),
      selected = runCatching { node.isSelected }.getOrDefault(false),
      password = runCatching { node.isPassword }.getOrDefault(false),
      visibleToUser = runCatching { node.isVisibleToUser }.getOrDefault(true),
      children = children,
      nativeKey = node,
    )
  }

  private fun findTargetNode(
    nodeId: String?,
    text: String?,
    resourceId: String?,
  ): AccessibilityNodeInfo? {
    val trimmedNodeId = nodeId?.trim()?.takeIf { it.isNotEmpty() }
    if (trimmedNodeId != null) {
      val cached = nodeCache[trimmedNodeId]
      if (cached != null && runCatching { cached.refresh() }.getOrDefault(false)) {
        return cached
      }
    }

    val root = resolveActiveRoot() ?: return null
    val trimmedResourceId = resourceId?.trim()?.takeIf { it.isNotEmpty() }
    if (trimmedResourceId != null) {
      val direct = runCatching {
        root.findAccessibilityNodeInfosByViewId(trimmedResourceId)?.firstOrNull()
      }.getOrNull()
      if (direct != null) return direct
      val matched = searchLiveTree(root) { candidate ->
        val id = runCatching { candidate.viewIdResourceName }.getOrNull() ?: return@searchLiveTree false
        id == trimmedResourceId || id.endsWith(":id/$trimmedResourceId")
      }
      if (matched != null) return matched
    }

    val trimmedText = text?.trim()?.takeIf { it.isNotEmpty() }
    if (trimmedText != null) {
      val exact = searchLiveTree(root) { candidate ->
        if (runCatching { candidate.isPassword }.getOrDefault(false)) return@searchLiveTree false
        val candidateText = runCatching { candidate.text?.toString()?.trim() }.getOrNull()
        val candidateDesc = runCatching { candidate.contentDescription?.toString()?.trim() }.getOrNull()
        candidateText.equals(trimmedText, ignoreCase = true) ||
          candidateDesc.equals(trimmedText, ignoreCase = true)
      }
      if (exact != null) return exact

      val needle = trimmedText.lowercase(Locale.ROOT)
      return searchLiveTree(root) { candidate ->
        if (runCatching { candidate.isPassword }.getOrDefault(false)) return@searchLiveTree false
        val candidateText = runCatching { candidate.text?.toString()?.lowercase(Locale.ROOT) }.getOrNull()
        val candidateDesc = runCatching { candidate.contentDescription?.toString()?.lowercase(Locale.ROOT) }
          .getOrNull()
        (candidateText != null && candidateText.contains(needle)) ||
          (candidateDesc != null && candidateDesc.contains(needle))
      }
    }

    return null
  }

  private fun resolveDefaultEditableNode(): AccessibilityNodeInfo? {
    val root = resolveActiveRoot() ?: return null
    val focused = runCatching { root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) }.getOrNull()
    if (focused != null) return focused

    return searchLiveTree(root) { candidate ->
      runCatching { candidate.isEditable && candidate.isVisibleToUser && candidate.isEnabled }
        .getOrDefault(false)
    }
  }

  private fun clearNodeCache() {
    val evicted: List<AccessibilityNodeInfo>
    synchronized(nodeCacheLock) {
      if (nodeCache.isEmpty()) return
      evicted = ArrayList(nodeCache.values)
      nodeCache.clear()
    }
    recycleNodes(evicted)
  }

  private fun replaceNodeCache(nativeKeys: Map<String, Any>) {
    val evicted: List<AccessibilityNodeInfo>
    synchronized(nodeCacheLock) {
      evicted = ArrayList(nodeCache.values)
      nodeCache.clear()
      var count = 0
      for ((nodeId, ref) in nativeKeys) {
        if (count >= MAX_CACHED_NODES) break
        val nodeInfo = ref as? AccessibilityNodeInfo ?: continue
        nodeCache[nodeId] = nodeInfo
        count += 1
      }
    }
    recycleNodes(evicted)
  }

  private fun recycleNodes(nodes: List<AccessibilityNodeInfo>) {
    // recycle() is a no-op from API 33 onward.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
    for (node in nodes) {
      @Suppress("DEPRECATION")
      runCatching { node.recycle() }
    }
  }

  private fun searchLiveTree(
    root: AccessibilityNodeInfo,
    predicate: (AccessibilityNodeInfo) -> Boolean,
  ): AccessibilityNodeInfo? {
    val queue = ArrayDeque<AccessibilityNodeInfo>()
    queue.add(root)
    var visited = 0
    while (queue.isNotEmpty() && visited < MAX_RAW_VISIT_NODES) {
      val current = queue.removeFirst()
      visited += 1
      if (predicate(current)) return current
      val count = runCatching { current.childCount }.getOrDefault(0)
      for (i in 0 until count) {
        val child = runCatching { current.getChild(i) }.getOrNull() ?: continue
        queue.add(child)
      }
    }
    return null
  }

  private fun clampPoint(x: Float, y: Float): Pair<Float, Float> {
    val (width, height) = readScreenSize()
    val maxX = if (width > 1) (width - 1).toFloat() else Float.MAX_VALUE
    val maxY = if (height > 1) (height - 1).toFloat() else Float.MAX_VALUE
    return x.coerceIn(0f, maxX) to y.coerceIn(0f, maxY)
  }

  private fun readScreenSize(): Pair<Int, Int> {
    val wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    if (wm != null) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val bounds = runCatching { wm.currentWindowMetrics.bounds }.getOrNull()
        if (bounds != null && bounds.width() > 0 && bounds.height() > 0) {
          return bounds.width() to bounds.height()
        }
      } else {
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        runCatching { wm.defaultDisplay?.getRealMetrics(metrics) }
        if (metrics.widthPixels > 0 && metrics.heightPixels > 0) {
          return metrics.widthPixels to metrics.heightPixels
        }
      }
    }
    val dm = resources.displayMetrics
    return dm.widthPixels to dm.heightPixels
  }
}
