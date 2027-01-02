package expo.modules.t3liquidglass

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.RenderEffect
import android.graphics.RenderNode
import android.graphics.Shader
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.Choreographer
import android.view.View
import android.view.ViewGroup
import android.view.ViewParent
import androidx.annotation.RequiresApi
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.Collections
import java.util.IdentityHashMap
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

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
        // Quantize to 0.5px buckets so subtle radius variance shares one pre-blurred wallpaper FBO.
        blurRadiusCentiPx = (blurRadiusPx.coerceAtLeast(0f) * 2f).roundToInt() * 50,
        width = width,
        height = height,
      )
  }
}

internal fun computePreBlurredWallpaperScale(
  width: Int,
  height: Int,
  blurRadiusPx: Float,
): Float =
  if (max(width, height) > 1280 && blurRadiusPx >= 3f) 0.5f else 1f

internal class BlurredWallpaperCache<TEntry : Any>(
  private val maxEntries: Int = 3,
  private val onEvict: (TEntry) -> Unit = {},
  private val onClear: (TEntry) -> Unit = onEvict,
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
      onClear(existing)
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
      onClear(entry)
    }
    entries.clear()
    activeWallpaperVersion = Long.MIN_VALUE
  }
}

internal const val GLASS_MIN_INVERTIBLE_DET = 1e-6f

internal data class GlassIntRect(
  val left: Int = 0,
  val top: Int = 0,
  val right: Int = 0,
  val bottom: Int = 0,
) {
  val width: Int
    get() = (right - left).coerceAtLeast(0)

  val height: Int
    get() = (bottom - top).coerceAtLeast(0)

  val isEmpty: Boolean
    get() = right <= left || bottom <= top

  fun overlaps(other: GlassIntRect): Boolean =
    !isEmpty &&
      !other.isEmpty &&
      left < other.right &&
      right > other.left &&
      top < other.bottom &&
      bottom > other.top

  fun contains(other: GlassIntRect): Boolean =
    !isEmpty &&
      !other.isEmpty &&
      left <= other.left &&
      top <= other.top &&
      right >= other.right &&
      bottom >= other.bottom

  fun intersect(other: GlassIntRect): GlassIntRect {
    if (isEmpty || other.isEmpty) return GlassIntRect()
    val l = max(left, other.left)
    val t = max(top, other.top)
    val r = min(right, other.right)
    val b = min(bottom, other.bottom)
    return if (r > l && b > t) GlassIntRect(l, t, r, b) else GlassIntRect()
  }

  fun overlaps(ox: Int, oy: Int, ow: Int, oh: Int): Boolean =
    !isEmpty &&
      ow > 0 &&
      oh > 0 &&
      left < ox + ow &&
      right > ox &&
      top < oy + oh &&
      bottom > oy
}

internal data class GlassTransformKey(
  val m0: Int = 2048,
  val m1: Int = 0,
  val m2: Int = 0,
  val m3: Int = 0,
  val m4: Int = 2048,
  val m5: Int = 0,
  val m6: Int = 0,
  val m7: Int = 0,
  val m8: Int = 2048,
) {
  companion object {
    fun fromMatrixValues(m: FloatArray): GlassTransformKey =
      GlassTransformKey(
        m0 = (m[0] * 2048f).roundToInt(),
        m1 = (m[1] * 2048f).roundToInt(),
        m2 = (m[2] * 4f).roundToInt(),
        m3 = (m[3] * 2048f).roundToInt(),
        m4 = (m[4] * 2048f).roundToInt(),
        m5 = (m[5] * 4f).roundToInt(),
        m6 = (m[6] * 4096f).roundToInt(),
        m7 = (m[7] * 4096f).roundToInt(),
        m8 = (m[8] * 2048f).roundToInt(),
      )
  }
}

internal data class GlassViewTransformNode(
  val left: Float = 0f,
  val top: Float = 0f,
  val scrollX: Float = 0f,
  val scrollY: Float = 0f,
  val translationX: Float = 0f,
  val translationY: Float = 0f,
  val scaleX: Float = 1f,
  val scaleY: Float = 1f,
  val rotationDeg: Float = 0f,
  val pivotX: Float = 0f,
  val pivotY: Float = 0f,
  val alpha: Float = 1f,
)

internal fun setIdentityMatrix3x3(out: FloatArray) {
  out[0] = 1f; out[1] = 0f; out[2] = 0f
  out[3] = 0f; out[4] = 1f; out[5] = 0f
  out[6] = 0f; out[7] = 0f; out[8] = 1f
}

internal fun multiplyMatrix3x3(a: FloatArray, b: FloatArray, out: FloatArray) {
  val r0 = a[0] * b[0] + a[1] * b[3] + a[2] * b[6]
  val r1 = a[0] * b[1] + a[1] * b[4] + a[2] * b[7]
  val r2 = a[0] * b[2] + a[1] * b[5] + a[2] * b[8]
  val r3 = a[3] * b[0] + a[4] * b[3] + a[5] * b[6]
  val r4 = a[3] * b[1] + a[4] * b[4] + a[5] * b[7]
  val r5 = a[3] * b[2] + a[4] * b[5] + a[5] * b[8]
  val r6 = a[6] * b[0] + a[7] * b[3] + a[8] * b[6]
  val r7 = a[6] * b[1] + a[7] * b[4] + a[8] * b[7]
  val r8 = a[6] * b[2] + a[7] * b[5] + a[8] * b[8]
  out[0] = r0; out[1] = r1; out[2] = r2
  out[3] = r3; out[4] = r4; out[5] = r5
  out[6] = r6; out[7] = r7; out[8] = r8
}

internal fun localNodeMatrix3x3(node: GlassViewTransformNode, out: FloatArray) {
  val rad = node.rotationDeg.toDouble() * (PI / 180.0)
  val c = cos(rad).toFloat()
  val s = sin(rad).toFloat()
  val m0 = c * node.scaleX
  val m1 = -s * node.scaleY
  val m3 = s * node.scaleX
  val m4 = c * node.scaleY
  out[0] = m0
  out[1] = m1
  out[2] = node.translationX + node.pivotX - (m0 * node.pivotX + m1 * node.pivotY)
  out[3] = m3
  out[4] = m4
  out[5] = node.translationY + node.pivotY - (m3 * node.pivotX + m4 * node.pivotY)
  out[6] = 0f
  out[7] = 0f
  out[8] = 1f
}

/**
 * Composes a root-to-leaf View hierarchy into a 3x3 view->window matrix matching Android's
 * View.transformMatrixToGlobal, and returns the accumulated alpha product along the chain.
 */
internal fun composeHierarchyTransform(
  rootToLeaf: List<GlassViewTransformNode>,
  outMatrix: FloatArray,
): Float {
  setIdentityMatrix3x3(outMatrix)
  if (rootToLeaf.isEmpty()) return 1f
  val step = FloatArray(9)
  val local = FloatArray(9)
  var alphaProduct = 1f
  for (i in rootToLeaf.indices) {
    val node = rootToLeaf[i]
    alphaProduct *= if (node.alpha.isFinite()) node.alpha.coerceIn(0f, 1f) else 1f
    val tx = node.left - if (i > 0) rootToLeaf[i - 1].scrollX else 0f
    val ty = node.top - if (i > 0) rootToLeaf[i - 1].scrollY else 0f
    if (tx != 0f || ty != 0f) {
      setIdentityMatrix3x3(step)
      step[2] = tx
      step[5] = ty
      multiplyMatrix3x3(outMatrix, step, outMatrix)
    }
    localNodeMatrix3x3(node, local)
    multiplyMatrix3x3(outMatrix, local, outMatrix)
  }
  return alphaProduct
}

internal fun invertMatrix3x3(src: FloatArray, dst: FloatArray): Boolean {
  val a = src[0]; val b = src[1]; val c = src[2]
  val d = src[3]; val e = src[4]; val f = src[5]
  val g = src[6]; val h = src[7]; val i = src[8]

  val c00 = e * i - f * h
  val c01 = -(d * i - f * g)
  val c02 = d * h - e * g
  val det = a * c00 + b * c01 + c * c02
  if (!det.isFinite() || abs(det) < GLASS_MIN_INVERTIBLE_DET) {
    return false
  }
  val invDet = 1f / det
  val r0 = c00 * invDet
  val r1 = -(b * i - c * h) * invDet
  val r2 = (b * f - c * e) * invDet
  val r3 = c01 * invDet
  val r4 = (a * i - c * g) * invDet
  val r5 = -(a * f - c * d) * invDet
  val r6 = c02 * invDet
  val r7 = -(a * h - b * g) * invDet
  val r8 = (a * e - b * d) * invDet
  if (
    !r0.isFinite() || !r1.isFinite() || !r2.isFinite() ||
    !r3.isFinite() || !r4.isFinite() || !r5.isFinite() ||
    !r6.isFinite() || !r7.isFinite() || !r8.isFinite()
  ) {
    return false
  }
  dst[0] = r0; dst[1] = r1; dst[2] = r2
  dst[3] = r3; dst[4] = r4; dst[5] = r5
  dst[6] = r6; dst[7] = r7; dst[8] = r8
  return true
}

internal fun isIdentityLinearTransform(m: FloatArray): Boolean =
  abs(m[0] - 1f) <= 0.0005f &&
    abs(m[1]) <= 0.0005f &&
    abs(m[3]) <= 0.0005f &&
    abs(m[4] - 1f) <= 0.0005f &&
    abs(m[6]) <= 0.00001f &&
    abs(m[7]) <= 0.00001f &&
    abs(m[8] - 1f) <= 0.0005f

internal fun mapPoint3x3(m: FloatArray, x: Float, y: Float, out: FloatArray): Boolean {
  val w = m[6] * x + m[7] * y + m[8]
  if (!w.isFinite() || abs(w) < GLASS_MIN_INVERTIBLE_DET) return false
  val invW = 1f / w
  out[0] = (m[0] * x + m[1] * y + m[2]) * invW
  out[1] = (m[3] * x + m[4] * y + m[5]) * invW
  return out[0].isFinite() && out[1].isFinite()
}

internal fun computeTransformedWindowBounds(m: FloatArray, width: Float, height: Float): GlassIntRect {
  if (width <= 0f || height <= 0f) return GlassIntRect()
  val m0 = m[0]; val m1 = m[1]; val m2 = m[2]
  val m3 = m[3]; val m4 = m[4]; val m5 = m[5]
  val m6 = m[6]; val m7 = m[7]; val m8 = m[8]

  // Unrolled 4-corner perspective projection avoids per-frame array allocations in OnPreDraw.
  val w0 = m8
  if (!w0.isFinite() || abs(w0) < GLASS_MIN_INVERTIBLE_DET) return GlassIntRect()
  val x0 = m2 / w0
  val y0 = m5 / w0

  val w1 = m6 * width + m8
  if (!w1.isFinite() || abs(w1) < GLASS_MIN_INVERTIBLE_DET) return GlassIntRect()
  val x1 = (m0 * width + m2) / w1
  val y1 = (m3 * width + m5) / w1

  val w2 = m6 * width + m7 * height + m8
  if (!w2.isFinite() || abs(w2) < GLASS_MIN_INVERTIBLE_DET) return GlassIntRect()
  val x2 = (m0 * width + m1 * height + m2) / w2
  val y2 = (m3 * width + m4 * height + m5) / w2

  val w3 = m7 * height + m8
  if (!w3.isFinite() || abs(w3) < GLASS_MIN_INVERTIBLE_DET) return GlassIntRect()
  val x3 = (m1 * height + m2) / w3
  val y3 = (m4 * height + m5) / w3

  val minX = min(min(x0, x1), min(x2, x3))
  val minY = min(min(y0, y1), min(y2, y3))
  val maxX = max(max(x0, x1), max(x2, x3))
  val maxY = max(max(y0, y1), max(y2, y3))
  if (!minX.isFinite() || !minY.isFinite() || !maxX.isFinite() || !maxY.isFinite()) {
    return GlassIntRect()
  }
  return GlassIntRect(
    left = floor(minX.toDouble()).toInt(),
    top = floor(minY.toDouble()).toInt(),
    right = ceil(maxX.toDouble()).toInt(),
    bottom = ceil(maxY.toDouble()).toInt(),
  )
}

private class ViewToWindowMathScratch {
  val invRoot = FloatArray(9)
  val rel = FloatArray(9)
}

private val viewToWindowMathScratch = object : ThreadLocal<ViewToWindowMathScratch>() {
  override fun initialValue(): ViewToWindowMathScratch = ViewToWindowMathScratch()
}

private class ViewToWindowMatrixScratch {
  val viewChain = ArrayList<View>(24)
  val rootLocalValues = FloatArray(9)
}

private val viewToWindowMatrixScratch = object : ThreadLocal<ViewToWindowMatrixScratch>() {
  override fun initialValue(): ViewToWindowMatrixScratch = ViewToWindowMatrixScratch()
}

internal fun isViewEffectivelyVisible(
  view: View,
  windowVisibilityOverride: Int = view.windowVisibility,
): Boolean {
  if (!view.isAttachedToWindow || windowVisibilityOverride != View.VISIBLE || !view.isShown) {
    return false
  }
  var cur: View? = view
  while (cur != null) {
    if (cur.alpha <= 0.001f) return false
    cur = cur.parent as? View
  }
  return true
}

internal fun hasSubOpaqueAlphaAncestor(view: View, threshold: Float = 0.98f): Boolean {
  var cur: View? = view
  while (cur != null) {
    if (cur.alpha < threshold) return true
    cur = cur.parent as? View
  }
  return false
}

internal fun computeCrossWindowOriginDelta(
  sourceWindowToken: Any?,
  sourceScreenOrigin: Int,
  consumerWindowToken: Any?,
  consumerScreenOrigin: Int,
): Int =
  if (
    sourceWindowToken != null &&
    consumerWindowToken != null &&
    sourceWindowToken != consumerWindowToken
  ) {
    sourceScreenOrigin - consumerScreenOrigin
  } else {
    0
  }

internal fun computeWindowScreenOrigin(
  view: View,
  outWindow: IntArray,
  outScreen: IntArray,
  outOrigin: IntArray,
) {
  val root = view.rootView ?: view
  root.getLocationInWindow(outWindow)
  root.getLocationOnScreen(outScreen)
  outOrigin[0] = outScreen[0] - outWindow[0]
  outOrigin[1] = outScreen[1] - outWindow[1]
}

/**
 * Converts Android's API 29+ screen-space global matrices into window coordinates by removing
 * ViewRootImpl's screen origin offset and any OEM Freeform window scale, then reapplying the
 * root view's local transform and untransformed window origin (e.g. adjustPan).
 */
internal fun computeViewToWindowValuesFromGlobal(
  viewGlobalValues: FloatArray,
  rootGlobalValues: FloatArray,
  rootLocalValues: FloatArray?,
  rootWindowX: Int,
  rootWindowY: Int,
  outValues: FloatArray,
): Boolean {
  val scratch = viewToWindowMathScratch.get()!!
  val invRoot = scratch.invRoot
  if (!invertMatrix3x3(rootGlobalValues, invRoot)) {
    return false
  }
  val rel = scratch.rel
  multiplyMatrix3x3(invRoot, viewGlobalValues, rel)
  if (rootLocalValues != null) {
    multiplyMatrix3x3(rootLocalValues, rel, rel)
  }
  val tx = rootWindowX.toFloat()
  val ty = rootWindowY.toFloat()
  val m6 = rel[6]
  val m7 = rel[7]
  val m8 = rel[8]
  val r0 = rel[0] + tx * m6
  val r1 = rel[1] + tx * m7
  val r2 = rel[2] + tx * m8
  val r3 = rel[3] + ty * m6
  val r4 = rel[4] + ty * m7
  val r5 = rel[5] + ty * m8
  if (
    !r0.isFinite() || !r1.isFinite() || !r2.isFinite() ||
    !r3.isFinite() || !r4.isFinite() || !r5.isFinite() ||
    !m6.isFinite() || !m7.isFinite() || !m8.isFinite()
  ) {
    return false
  }
  outValues[0] = r0; outValues[1] = r1; outValues[2] = r2
  outValues[3] = r3; outValues[4] = r4; outValues[5] = r5
  outValues[6] = m6; outValues[7] = m7; outValues[8] = m8
  return true
}

internal fun computeViewToWindowMatrix(
  view: View,
  outMatrix: Matrix,
  outValues: FloatArray,
  rootWindowLocation: IntArray,
): Float {
  val scratch = viewToWindowMatrixScratch.get()!!
  val chain = scratch.viewChain
  chain.clear()
  var alphaProduct = 1f
  var current: View = view
  try {
    while (true) {
      chain.add(current)
      alphaProduct *= current.alpha.coerceIn(0f, 1f)
      val parentView = current.parent as? View ?: break
      current = parentView
    }
    val rootView = current
    // Compose the view->root matrix directly in window space to avoid ViewRootImpl's screen-space
    // Freeform/split-screen origin and OEM scale without paying for global matrix inversion.
    outMatrix.reset()
    for (i in chain.size - 1 downTo 0) {
      val node = chain[i]
      if (i < chain.size - 1) {
        val parent = chain[i + 1]
        val sx = parent.scrollX
        val sy = parent.scrollY
        if (sx != 0 || sy != 0) {
          outMatrix.preTranslate(-sx.toFloat(), -sy.toFloat())
        }
      }
      val l = node.left
      val t = node.top
      if (l != 0 || t != 0) {
        outMatrix.preTranslate(l.toFloat(), t.toFloat())
      }
      val vm = node.matrix
      if (!vm.isIdentity) {
        outMatrix.preConcat(vm)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val animMatrix = node.animationMatrix
        if (animMatrix != null && !animMatrix.isIdentity) {
          outMatrix.preConcat(animMatrix)
        }
      }
    }
    // Align with getLocationInWindow() (handles ViewRootImpl pan like adjustPan).
    rootView.getLocationInWindow(rootWindowLocation)
    var rootOriginWindowX = rootWindowLocation[0]
    var rootOriginWindowY = rootWindowLocation[1]
    val rootMatrix = rootView.matrix
    if (!rootMatrix.isIdentity) {
      rootMatrix.getValues(scratch.rootLocalValues)
      val w0 = scratch.rootLocalValues[8]
      if (w0.isFinite() && abs(w0) >= GLASS_MIN_INVERTIBLE_DET) {
        val originX = scratch.rootLocalValues[2] / w0
        val originY = scratch.rootLocalValues[5] / w0
        if (originX.isFinite() && originY.isFinite()) {
          // getLocationInWindow() already includes rootView.matrix(0, 0); subtract to avoid double-counting.
          rootOriginWindowX = (rootWindowLocation[0] - originX).roundToInt()
          rootOriginWindowY = (rootWindowLocation[1] - originY).roundToInt()
        }
      }
    }
    val rootDeltaX = rootOriginWindowX - rootView.left
    val rootDeltaY = rootOriginWindowY - rootView.top
    if (rootDeltaX != 0 || rootDeltaY != 0) {
      outMatrix.postTranslate(rootDeltaX.toFloat(), rootDeltaY.toFloat())
    }
    outMatrix.getValues(outValues)
    return alphaProduct
  } finally {
    chain.clear()
  }
}

/**
 * Orders child indices in Android ViewGroup painter's order: ascending Z (elevation + translationZ),
 * breaking ties by child index. On React Native 0.88 Fabric, zIndex is already sorted into child order.
 */
internal fun resolveChildDrawingOrder(
  childCount: Int,
  zOf: (Int) -> Float,
): IntArray {
  if (childCount <= 0) return IntArray(0)
  var sorted = true
  var prevZ = zOf(0)
  for (i in 1 until childCount) {
    val z = zOf(i)
    if (z < prevZ) {
      sorted = false
      break
    }
    prevZ = z
  }
  if (sorted) {
    return IntArray(childCount) { it }
  }
  val indices = Array(childCount) { it }
  indices.sortWith(compareBy<Int> { zOf(it) }.thenBy { it })
  return IntArray(childCount) { indices[it] }
}

/**
 * Compares painter's order of two nodes in the same tree:
 * negative if [a] draws before [b], positive if after, 0 if identical/ancestor/unrelated.
 */
internal fun <TNode : Any> compareNodeDrawOrder(
  a: TNode,
  b: TNode,
  parentOf: (TNode) -> TNode?,
  childDrawingPosition: (parent: TNode, child: TNode) -> Int,
): Int {
  if (a === b) return 0
  val pathA = ArrayList<TNode>(16)
  var cur: TNode? = a
  while (cur != null) {
    pathA.add(cur)
    cur = parentOf(cur)
  }
  val pathB = ArrayList<TNode>(16)
  cur = b
  while (cur != null) {
    pathB.add(cur)
    cur = parentOf(cur)
  }
  var ia = pathA.size - 1
  var ib = pathB.size - 1
  if (ia < 0 || ib < 0 || pathA[ia] !== pathB[ib]) return 0
  while (ia >= 0 && ib >= 0 && pathA[ia] === pathB[ib]) {
    ia -= 1
    ib -= 1
  }
  if (ia < 0 || ib < 0) return 0
  val lca = pathA[ia + 1]
  val posA = childDrawingPosition(lca, pathA[ia])
  val posB = childDrawingPosition(lca, pathB[ib])
  if (posA < 0 || posB < 0) return 0
  return posA.compareTo(posB)
}

internal fun childDrawingPosition(parent: ViewGroup, child: View): Int {
  val count = parent.childCount
  var childIndex = -1
  for (i in 0 until count) {
    if (parent.getChildAt(i) === child) {
      childIndex = i
      break
    }
  }
  if (childIndex < 0) return -1
  val targetZ = child.z
  var position = 0
  for (i in 0 until count) {
    if (i == childIndex) continue
    val other = parent.getChildAt(i) ?: continue
    val otherZ = other.z
    if (otherZ < targetZ || (otherZ == targetZ && i < childIndex)) {
      position += 1
    }
  }
  return position
}

private val comparePathA = ArrayList<View>(24)
private val comparePathB = ArrayList<View>(24)
private var compareBuffersInUse = false

internal fun compareViewDrawOrder(a: View, b: View): Int {
  if (a === b) return 0
  if (Looper.getMainLooper() != null && Looper.myLooper() == Looper.getMainLooper() && !compareBuffersInUse) {
    compareBuffersInUse = true
    try {
      comparePathA.clear()
      var cur: View? = a
      while (cur != null) {
        comparePathA.add(cur)
        cur = cur.parent as? View
      }
      comparePathB.clear()
      cur = b
      while (cur != null) {
        comparePathB.add(cur)
        cur = cur.parent as? View
      }
      var ia = comparePathA.size - 1
      var ib = comparePathB.size - 1
      if (ia < 0 || ib < 0 || comparePathA[ia] !== comparePathB[ib]) return 0
      while (ia >= 0 && ib >= 0 && comparePathA[ia] === comparePathB[ib]) {
        ia -= 1
        ib -= 1
      }
      if (ia < 0 || ib < 0) return 0
      val lca = comparePathA[ia + 1] as? ViewGroup ?: return 0
      val posA = childDrawingPosition(lca, comparePathA[ia])
      val posB = childDrawingPosition(lca, comparePathB[ib])
      if (posA < 0 || posB < 0) return 0
      return posA.compareTo(posB)
    } finally {
      comparePathA.clear()
      comparePathB.clear()
      compareBuffersInUse = false
    }
  }
  return compareNodeDrawOrder(
    a = a,
    b = b,
    parentOf = { it.parent as? View },
    childDrawingPosition = { parent, child ->
      val group = parent as? ViewGroup ?: return@compareNodeDrawOrder -1
      childDrawingPosition(group, child)
    },
  )
}

enum class GlassBackdropChannel {
  NONE,
  WALLPAPER,
  CONTENT,
  BENEATH;

  val samplesContent: Boolean
    get() = this == CONTENT || this == BENEATH

  companion object {
    fun fromKey(key: String?): GlassBackdropChannel = when (key?.lowercase()) {
      "wallpaper" -> WALLPAPER
      "content" -> CONTENT
      "beneath" -> BENEATH
      else -> NONE
    }
  }
}

/** Shared live runtime state pushed from JS preferences & Dev Glass Tuning. */
object T3GlassRuntimeState {
  var style by mutableStateOf(GlassStyle())
  /** Global Regular (0f) to Clear (1f) QuartzCore glass clarity mix. */
  var clarity by mutableFloatStateOf(0f)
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

  fun updateClarity(next: Float) {
    val normalized = if (next.isFinite()) next.coerceIn(0f, 1f) else 0f
    if (abs(clarity - normalized) < 0.0005f) return
    clarity = normalized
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

/**
 * Tracks live directed RenderNode references between [T3GlassBackdropScopeView] instances so
 * sampling can never close a cycle in Android HWUI's RenderNode display-list graph (which causes
 * infinite recursion / SIGSEGV stack overflow in libhwui's DamageAccumulator::computeTransformImpl).
 */
internal class GlassRenderGraphGuard<TScope : Any, TConsumer : Any> {
  // Direct scope -> scope references captured during a scope's own recording pass (e.g. nested scopes).
  private val directScopeEdges = IdentityHashMap<TScope, MutableSet<TScope>>()
  // Live consumer -> target scopes currently baked into that consumer's lens RenderNode / GraphicsLayer.
  private val consumerEdges = IdentityHashMap<TConsumer, MutableSet<TScope>>()
  // Reverse index: enclosing scope -> consumers currently inside it that reference external scopes.
  private val scopeConsumers = IdentityHashMap<TScope, MutableSet<TConsumer>>()
  // Enclosing scopes currently linked to each consumer (for O(1) updates and cleanup).
  private val consumerEnclosingScopes = IdentityHashMap<TConsumer, MutableList<TScope>>()
  // Stack of scopes currently inside RenderNode.beginRecording() .. endRecording().
  private val recordingScopes = ArrayList<TScope>(4)
  private val recordingDeps = ArrayList<MutableSet<TScope>>(4)
  // Reusable BFS scratch collections (guarded by external lock / UI thread).
  private val visitQueue = ArrayList<TScope>(8)
  private val visited = Collections.newSetFromMap(IdentityHashMap<TScope, Boolean>())

  private fun newScopeSet(): MutableSet<TScope> =
    Collections.newSetFromMap(IdentityHashMap<TScope, Boolean>())

  private fun newConsumerSet(): MutableSet<TConsumer> =
    Collections.newSetFromMap(IdentityHashMap<TConsumer, Boolean>())

  fun isRecording(scope: TScope): Boolean {
    for (i in 0 until recordingScopes.size) {
      if (recordingScopes[i] === scope) return true
    }
    return false
  }

  private fun isSourceOrRecording(candidate: TScope, sourceScopes: List<TScope>): Boolean {
    for (i in 0 until sourceScopes.size) {
      if (sourceScopes[i] === candidate) return true
    }
    for (i in 0 until recordingScopes.size) {
      if (recordingScopes[i] === candidate) return true
    }
    return false
  }

  /**
   * Returns true if adding an edge from every scope in [sourceScopes] (and any currently-recording
   * scope) to [targetScope] could create a cycle in the live HWUI RenderNode graph.
   */
  fun wouldCreateCycle(sourceScopes: List<TScope>, targetScope: TScope): Boolean {
    if (isRecording(targetScope)) return true
    if (sourceScopes.isEmpty() && recordingScopes.isEmpty()) return false
    for (i in 0 until sourceScopes.size) {
      if (sourceScopes[i] === targetScope) return true
    }
    val hasDirect = !directScopeEdges[targetScope].isNullOrEmpty()
    val hasConsumers = !scopeConsumers[targetScope].isNullOrEmpty()
    if (!hasDirect && !hasConsumers) return false

    visitQueue.clear()
    visited.clear()
    visited.add(targetScope)
    visitQueue.add(targetScope)
    var head = 0
    try {
      while (head < visitQueue.size) {
        val current = visitQueue[head++]
        val direct = directScopeEdges[current]
        if (direct != null) {
          for (next in direct) {
            if (isSourceOrRecording(next, sourceScopes)) return true
            if (visited.add(next)) visitQueue.add(next)
          }
        }
        val consumers = scopeConsumers[current]
        if (consumers != null) {
          for (consumer in consumers) {
            val targets = consumerEdges[consumer] ?: continue
            for (next in targets) {
              if (isSourceOrRecording(next, sourceScopes)) return true
              if (visited.add(next)) visitQueue.add(next)
            }
          }
        }
        for (r in 0 until recordingScopes.size) {
          if (recordingScopes[r] === current) {
            for (next in recordingDeps[r]) {
              if (isSourceOrRecording(next, sourceScopes)) return true
              if (visited.add(next)) visitQueue.add(next)
            }
          }
        }
      }
      return false
    } finally {
      visitQueue.clear()
      visited.clear()
    }
  }

  /**
   * Returns true if drawing [cachedConsumer]'s already-recorded lens into [sourceScopes] could
   * create a cycle via any scope baked inside [cachedConsumer].
   */
  fun wouldConsumerCreateCycle(sourceScopes: List<TScope>, cachedConsumer: TConsumer): Boolean {
    val targets = consumerEdges[cachedConsumer] ?: return false
    if (targets.isEmpty()) return false
    for (target in targets) {
      if (wouldCreateCycle(sourceScopes, target)) return true
    }
    return false
  }

  fun consumerDependenciesOf(consumer: TConsumer): Set<TScope> =
    consumerEdges[consumer]?.toSet() ?: emptySet()

  fun beginScopeRecording(scope: TScope) {
    recordingScopes.add(scope)
    recordingDeps.add(newScopeSet())
  }

  fun recordActiveRecordingDependency(targetScope: TScope) {
    for (i in 0 until recordingScopes.size) {
      val rec = recordingScopes[i]
      if (rec !== targetScope) {
        recordingDeps[i].add(targetScope)
      }
    }
  }

  fun endScopeRecording(scope: TScope, succeeded: Boolean) {
    var idx = -1
    for (i in recordingScopes.size - 1 downTo 0) {
      if (recordingScopes[i] === scope) {
        idx = i
        break
      }
    }
    if (idx < 0) return
    val deps = recordingDeps.removeAt(idx)
    recordingScopes.removeAt(idx)
    if (succeeded) {
      if (deps.isEmpty()) {
        directScopeEdges.remove(scope)
      } else {
        directScopeEdges[scope] = deps
      }
      for (i in 0 until recordingScopes.size) {
        val outer = recordingScopes[i]
        if (outer !== scope) {
          recordingDeps[i].add(scope)
        }
      }
    } else {
      directScopeEdges.remove(scope)
    }
  }

  fun updateConsumerDependencies(
    consumer: TConsumer,
    enclosingScopes: List<TScope>,
    targetScopes: Collection<TScope>,
  ) {
    val prevEnclosing = consumerEnclosingScopes.remove(consumer)
    if (prevEnclosing != null) {
      for (i in 0 until prevEnclosing.size) {
        val scope = prevEnclosing[i]
        val set = scopeConsumers[scope]
        if (set != null) {
          set.remove(consumer)
          if (set.isEmpty()) scopeConsumers.remove(scope)
        }
      }
    }
    if (targetScopes.isEmpty()) {
      consumerEdges.remove(consumer)
      return
    }
    val nextTargets = newScopeSet()
    for (target in targetScopes) {
      nextTargets.add(target)
      recordActiveRecordingDependency(target)
    }
    consumerEdges[consumer] = nextTargets
    if (enclosingScopes.isEmpty()) return
    val retainedEnclosing = ArrayList<TScope>(enclosingScopes.size)
    for (i in 0 until enclosingScopes.size) {
      val scope = enclosingScopes[i]
      retainedEnclosing.add(scope)
      val set = scopeConsumers[scope] ?: newConsumerSet().also { scopeConsumers[scope] = it }
      set.add(consumer)
    }
    consumerEnclosingScopes[consumer] = retainedEnclosing
  }

  fun refreshConsumerDependencies(
    consumer: TConsumer,
    enclosingScopes: List<TScope>,
  ) {
    val targets = consumerEdges[consumer]
    if (targets.isNullOrEmpty()) return
    for (target in targets) {
      recordActiveRecordingDependency(target)
    }
    if (enclosingScopes.isEmpty()) return
    val existing = consumerEnclosingScopes[consumer]
    val retained = existing ?: ArrayList<TScope>(enclosingScopes.size).also {
      consumerEnclosingScopes[consumer] = it
    }
    for (i in 0 until enclosingScopes.size) {
      val scope = enclosingScopes[i]
      if (!retained.any { it === scope }) {
        retained.add(scope)
      }
      val set = scopeConsumers[scope] ?: newConsumerSet().also { scopeConsumers[scope] = it }
      set.add(consumer)
    }
  }

  fun clearConsumer(consumer: TConsumer) {
    consumerEdges.remove(consumer)
    val prevEnclosing = consumerEnclosingScopes.remove(consumer) ?: return
    for (i in 0 until prevEnclosing.size) {
      val scope = prevEnclosing[i]
      val set = scopeConsumers[scope]
      if (set != null) {
        set.remove(consumer)
        if (set.isEmpty()) scopeConsumers.remove(scope)
      }
    }
  }

  /**
   * Clears only [scope]'s outgoing edges while its display list is empty (e.g. inactive or
   * WebView-hosting), preserving incoming references from other consumers that may still hold
   * a reference to the same [RenderNode] instance if [scope] later reactivates.
   */
  fun clearScopeOutgoing(scope: TScope) {
    directScopeEdges.remove(scope)
  }

  /** Fully removes a detached [scope] from both outgoing and incoming reference sets. */
  fun clearScope(scope: TScope) {
    directScopeEdges.remove(scope)
    val directIter = directScopeEdges.entries.iterator()
    while (directIter.hasNext()) {
      val entry = directIter.next()
      entry.value.remove(scope)
      if (entry.value.isEmpty()) directIter.remove()
    }
    val consumerIter = consumerEdges.entries.iterator()
    while (consumerIter.hasNext()) {
      val entry = consumerIter.next()
      entry.value.remove(scope)
      if (entry.value.isEmpty()) {
        val consumer = entry.key
        consumerIter.remove()
        val encList = consumerEnclosingScopes.remove(consumer)
        if (encList != null) {
          for (i in 0 until encList.size) {
            val enc = encList[i]
            val set = scopeConsumers[enc]
            if (set != null) {
              set.remove(consumer)
              if (set.isEmpty()) scopeConsumers.remove(enc)
            }
          }
        }
      }
    }
    val consumers = scopeConsumers.remove(scope)
    if (consumers != null) {
      for (consumer in consumers) {
        val list = consumerEnclosingScopes[consumer]
        if (list != null) {
          list.removeAll { it === scope }
          if (list.isEmpty()) consumerEnclosingScopes.remove(consumer)
        }
      }
    }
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

internal fun clampConsumerBoundsToScope(
  consumerBounds: GlassIntRect,
  ancestorBounds: GlassIntRect,
): GlassIntRect {
  if (consumerBounds.isEmpty) return GlassIntRect()
  if (ancestorBounds.isEmpty) return consumerBounds
  return consumerBounds.intersect(ancestorBounds)
}

internal inline fun shouldExternalConsumerBeCoveredByNestedScope(
  preferCoveringNestedScope: Boolean,
  hasBounds: Boolean,
  activeScopeCount: Int,
  consumerBounds: GlassIntRect,
  outerScopeBounds: GlassIntRect,
  nestedCoversBounds: (GlassIntRect) -> Boolean,
): Boolean {
  if (!preferCoveringNestedScope || !hasBounds || activeScopeCount <= 1) return false
  val effectiveBounds = clampConsumerBoundsToScope(consumerBounds, outerScopeBounds)
  if (effectiveBounds.isEmpty) return false
  return nestedCoversBounds(effectiveBounds)
}

/**
 * Scopes a CONTENT/BENEATH consumer may sample: never one that contains the consumer (self-sample),
 * never one inside the consumer's own subtree, never one drawn strictly after the consumer, and
 * never a scope nested in another sampled scope whose snapshot already includes it.
 */
internal inline fun <TScope : Any> sampleableContentScopes(
  scopes: Iterable<TScope>,
  containsConsumer: (TScope) -> Boolean,
  isAncestorScope: (ancestor: TScope, scope: TScope) -> Boolean,
  canDraw: (TScope) -> Boolean,
  isConsumerAncestorOfScope: (TScope) -> Boolean = { false },
  isDrawnAfterConsumer: (TScope) -> Boolean = { false },
  drawOrderComparator: Comparator<TScope>? = null,
  preferCoveringNestedScope: Boolean = true,
  coversConsumer: (TScope) -> Boolean = { false },
  coversConsumerInAncestor: (ancestor: TScope, child: TScope) -> Boolean = { _, _ -> false },
): List<TScope> {
  val candidates = scopes.filter {
    canDraw(it) &&
      !containsConsumer(it) &&
      !isConsumerAncestorOfScope(it) &&
      !isDrawnAfterConsumer(it)
  }
  if (candidates.size < 2) return candidates
  // Prefer a narrower nested scope for header chrome when it fully covers the consumer so sibling
  // controls outside that nested scope (e.g. the composer inside a pane scope) do not dirty it.
  // Sheets and other full-workspace overlays opt out so outer-scope siblings never pop in/out.
  val withoutSupersededAncestors = if (preferCoveringNestedScope) {
    candidates.filter { ancestor ->
      candidates.none { child ->
        child !== ancestor &&
          isAncestorScope(ancestor, child) &&
          (coversConsumer(child) || coversConsumerInAncestor(ancestor, child))
      }
    }
  } else {
    candidates
  }
  val deduped = withoutSupersededAncestors.filter { scope ->
    withoutSupersededAncestors.none { it !== scope && isAncestorScope(it, scope) }
  }
  return if (drawOrderComparator != null && deduped.size > 1) {
    deduped.sortedWith(drawOrderComparator)
  } else {
    deduped
  }
}

internal class TwoScopeList<T>(
  private val first: T,
  private val second: T,
) : AbstractList<T>(), RandomAccess {
  override val size: Int
    get() = 2

  override fun get(index: Int): T = when (index) {
    0 -> first
    1 -> second
    else -> throw IndexOutOfBoundsException("Index $index out of bounds for length 2")
  }
}

/** Allocation-light 2-scope fast path equivalent to [sampleableContentScopes]. */
internal inline fun <TScope : Any> selectTwoSampleableContentScopes(
  first: TScope,
  second: TScope,
  canSampleFirst: Boolean,
  canSampleSecond: Boolean,
  isAncestorScope: (ancestor: TScope, scope: TScope) -> Boolean,
  preferCoveringNestedScope: Boolean,
  coversConsumerInAncestor: (ancestor: TScope, child: TScope) -> Boolean,
  compareDrawOrder: (TScope, TScope) -> Int,
  singletonOf: (TScope) -> List<TScope> = { Collections.singletonList(it) },
  pairOf: (TScope, TScope) -> List<TScope> = { a, b -> TwoScopeList(a, b) },
): List<TScope> {
  if (!canSampleFirst && !canSampleSecond) return emptyList()
  if (canSampleFirst && !canSampleSecond) return singletonOf(first)
  if (!canSampleFirst && canSampleSecond) return singletonOf(second)
  if (isAncestorScope(first, second)) {
    return if (preferCoveringNestedScope && coversConsumerInAncestor(first, second)) {
      singletonOf(second)
    } else {
      singletonOf(first)
    }
  }
  if (isAncestorScope(second, first)) {
    return if (preferCoveringNestedScope && coversConsumerInAncestor(second, first)) {
      singletonOf(first)
    } else {
      singletonOf(second)
    }
  }
  return if (compareDrawOrder(first, second) <= 0) {
    pairOf(first, second)
  } else {
    pairOf(second, first)
  }
}

/**
 * Computes a deterministic version token for the scopes a consumer actually samples.
 * Returns -1L when no external scopes are sampled so unrelated scope publishes never cause
 * in-scope consumers to repaint.
 */
internal fun computeSampledScopesVersion(scopeVersions: List<Long>): Long {
  if (scopeVersions.isEmpty()) return -1L
  var acc = 17L
  for (version in scopeVersions) {
    acc = acc * 31L + version
  }
  return if (acc == -1L) 0L else acc
}

internal fun shouldNotifyScopeBeforeDrawRole(
  consumerInsideScope: Boolean,
  notifySnapshots: Boolean,
  notifyInScope: Boolean,
  needsInScopeUpdates: Boolean,
): Boolean =
  if (consumerInsideScope) {
    notifyInScope && needsInScopeUpdates
  } else {
    notifySnapshots
  }

internal fun matchesInScopeDirtySource(
  isSameView: Boolean,
  dirtySourceInsideConsumer: Boolean,
  consumerInsideDirtySource: Boolean,
  dirtySourceDrawnAfterConsumer: Boolean,
  dirtySourceCoveredByNestedScope: Boolean,
  hasDirtyBounds: Boolean,
  consumerHasBounds: Boolean,
  boundsOverlap: Boolean,
): Boolean {
  if (
    isSameView ||
    dirtySourceInsideConsumer ||
    consumerInsideDirtySource ||
    dirtySourceDrawnAfterConsumer ||
    dirtySourceCoveredByNestedScope
  ) {
    return false
  }
  return !hasDirtyBounds || !consumerHasBounds || boundsOverlap
}

internal fun shouldNotifyScopeSnapshotConsumer(
  visible: Boolean,
  needsScopeSnapshot: Boolean,
  sameWindow: Boolean,
  consumerInsideScope: Boolean,
  scopeInsideConsumer: Boolean,
  scopeDrawnAfterConsumer: Boolean,
  boundsOverlap: Boolean,
): Boolean =
  visible &&
    needsScopeSnapshot &&
    sameWindow &&
    !consumerInsideScope &&
    !scopeInsideConsumer &&
    !scopeDrawnAfterConsumer &&
    boundsOverlap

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
    var windowToken: Any? = null
      private set

    @Volatile
    var windowScreenOriginX: Int = 0
      private set

    @Volatile
    var windowScreenOriginY: Int = 0
      private set

    @Volatile
    var isRecording: Boolean = false

    @Volatile
    var isLiveAnimated: Boolean = false

    @Volatile
    var version: Long = 0L
      private set

    @Volatile
    var positionVersion: Long = 0L
      private set

    @Volatile
    var veilColor: Int = 0

    @Volatile
    var activeInvalidator: (() -> Unit)? = null

    internal class ListenerEntry(
      val callback: () -> Unit,
      val beforeDrawCallback: ((dirtySource: View?) -> Unit)? = null,
      val consumerView: View? = null,
      @Volatile var visible: Boolean = true,
      @Volatile var needsScopeSnapshot: Boolean = true,
      @Volatile var needsInScopeUpdates: Boolean = false,
      @Volatile var preferCoveringNestedScope: Boolean = true,
      @Volatile var hasBounds: Boolean = false,
      @Volatile var left: Int = 0,
      @Volatile var top: Int = 0,
      @Volatile var right: Int = 0,
      @Volatile var bottom: Int = 0,
      @Volatile var rawLeft: Int = 0,
      @Volatile var rawTop: Int = 0,
      @Volatile var rawRight: Int = 0,
      @Volatile var rawBottom: Int = 0,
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
        val prevHasBounds = entry.hasBounds
        val prevLeft = entry.left
        val prevTop = entry.top
        val prevRight = entry.right
        val prevBottom = entry.bottom
        val nextHasBounds = width > 0 && height > 0
        val nextLeft = if (nextHasBounds) windowX - safeBleed else 0
        val nextTop = if (nextHasBounds) windowY - safeBleed else 0
        val nextRight = if (nextHasBounds) windowX + width + safeBleed else 0
        val nextBottom = if (nextHasBounds) windowY + height + safeBleed else 0
        val boundsChanged =
          prevHasBounds != nextHasBounds ||
            prevLeft != nextLeft ||
            prevTop != nextTop ||
            prevRight != nextRight ||
            prevBottom != nextBottom
        if (nextHasBounds) {
          entry.left = nextLeft
          entry.top = nextTop
          entry.right = nextRight
          entry.bottom = nextBottom
          entry.rawLeft = windowX
          entry.rawTop = windowY
          entry.rawRight = windowX + width
          entry.rawBottom = windowY + height
          entry.hasBounds = true
        } else {
          entry.hasBounds = false
        }
        entry.windowToken = windowToken
        entry.visible = visible
        if (!wasVisible && visible) {
          slot.onVisibleListenerAdded()
        }
        if (
          slot.channel == GlassBackdropChannel.CONTENT &&
          visible &&
          entry.needsScopeSnapshot &&
          nextHasBounds &&
          (!wasVisible || boundsChanged)
        ) {
          requestRepublishScopesOverlapping(
            left = nextLeft,
            top = nextTop,
            right = nextRight,
            bottom = nextBottom,
            consumerWindowToken = windowToken,
          )
        }
      }

      fun setSamplingRoles(
        needsScopeSnapshot: Boolean,
        needsInScopeUpdates: Boolean,
        preferCoveringNestedScope: Boolean = entry.preferCoveringNestedScope,
      ) {
        if (disposed) return
        val gainedSnapshotNeed = !entry.needsScopeSnapshot && needsScopeSnapshot
        val broadenedScopePreference = entry.preferCoveringNestedScope && !preferCoveringNestedScope
        entry.needsScopeSnapshot = needsScopeSnapshot
        entry.needsInScopeUpdates = needsInScopeUpdates
        entry.preferCoveringNestedScope = preferCoveringNestedScope
        if ((gainedSnapshotNeed || broadenedScopePreference) && entry.visible && entry.needsScopeSnapshot) {
          slot.onVisibleListenerAdded()
        }
      }

      fun setPreferCoveringNestedScope(preferCoveringNestedScope: Boolean) {
        if (disposed || entry.preferCoveringNestedScope == preferCoveringNestedScope) return
        val broadened = entry.preferCoveringNestedScope && !preferCoveringNestedScope
        entry.preferCoveringNestedScope = preferCoveringNestedScope
        if (broadened && entry.visible && entry.needsScopeSnapshot) {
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

    fun registerConsumer(
      visible: Boolean = true,
      consumerView: View? = null,
      needsScopeSnapshot: Boolean = true,
      needsInScopeUpdates: Boolean = false,
      preferCoveringNestedScope: Boolean = true,
      beforeDrawCallback: ((dirtySource: View?) -> Unit)? = null,
      listener: () -> Unit,
    ): ConsumerRegistration {
      val hadVisible = hasVisibleListeners()
      val entry = ListenerEntry(
        callback = listener,
        beforeDrawCallback = beforeDrawCallback,
        consumerView = consumerView,
        visible = visible,
        needsScopeSnapshot = needsScopeSnapshot,
        needsInScopeUpdates = needsInScopeUpdates,
        preferCoveringNestedScope = preferCoveringNestedScope,
      )
      listeners.add(entry)
      if (visible) {
        if (renderNode == null && (channel != GlassBackdropChannel.CONTENT || activeContentScopes.isEmpty())) {
          activeInvalidator?.invoke()
        }
        if (channel == GlassBackdropChannel.CONTENT && (!hadVisible || needsScopeSnapshot)) {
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

    fun hasVisibleSnapshotListenersForScope(scope: T3GlassBackdropScopeView): Boolean {
      val scopeToken = scope.windowToken
      val scopeBounds = scope.publishedWindowBounds
      for (entry in listeners) {
        if (!entry.visible || !entry.needsScopeSnapshot) continue
        if (scopeToken != null && entry.windowToken != null && entry.windowToken != scopeToken) {
          continue
        }
        val consumer = entry.consumerView
        if (consumer != null && (isDescendantOf(consumer, scope) || isDescendantOf(scope, consumer))) {
          continue
        }
        if (
          !scopeBounds.isEmpty &&
          entry.hasBounds &&
          (
            scopeBounds.left >= entry.right ||
              scopeBounds.right <= entry.left ||
              scopeBounds.top >= entry.bottom ||
              scopeBounds.bottom <= entry.top
            )
        ) {
          continue
        }
        if (isExternalConsumerCoveredByNestedScope(scope, entry)) {
          continue
        }
        return true
      }
      return false
    }

    fun hasVisibleInScopeListenersForScope(scope: View): Boolean {
      val scopeToken = scope.windowToken
      for (entry in listeners) {
        if (!entry.visible || !entry.needsInScopeUpdates) continue
        if (scopeToken != null && entry.windowToken != null && entry.windowToken != scopeToken) {
          continue
        }
        val consumer = entry.consumerView ?: continue
        if (isDescendantOf(consumer, scope)) {
          return true
        }
      }
      return false
    }

    fun hasVisibleAsyncOnlyListeners(): Boolean {
      for (entry in listeners) {
        if (entry.visible && entry.beforeDrawCallback == null) return true
      }
      return false
    }

    internal fun notifyBeforeDraw(
      dirtySource: View? = null,
      predicate: (ListenerEntry) -> Boolean,
    ) {
      for (entry in listeners) {
        if (!entry.visible) continue
        val beforeDraw = entry.beforeDrawCallback ?: continue
        if (predicate(entry)) {
          beforeDraw(dirtySource)
        }
      }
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

    fun intersectsVisibleConsumerForScope(
      left: Int,
      top: Int,
      right: Int,
      bottom: Int,
      scopeWindowToken: Any?,
      scope: View,
      dirtySource: View?,
      snapshotOnly: Boolean,
      hasDirtyBounds: Boolean = true,
    ): Boolean {
      if (hasDirtyBounds && (right <= left || bottom <= top)) return false
      for (entry in listeners) {
        if (!entry.visible) continue
        if (scopeWindowToken != null && entry.windowToken != null && entry.windowToken != scopeWindowToken) {
          continue
        }
        val consumer = entry.consumerView
        val insideScope = consumer != null && isDescendantOf(consumer, scope)
        val boundsOverlap =
          hasDirtyBounds &&
            entry.hasBounds &&
            left < entry.right &&
            right > entry.left &&
            top < entry.bottom &&
            bottom > entry.top
        if (snapshotOnly) {
          if (!entry.needsScopeSnapshot || insideScope) continue
          if (consumer != null && isDescendantOf(scope, consumer)) continue
          if (scope is T3GlassBackdropScopeView && isExternalConsumerCoveredByNestedScope(scope, entry)) {
            continue
          }
          if (!hasDirtyBounds || !entry.hasBounds || boundsOverlap) {
            return true
          }
        } else {
          if (!insideScope || !entry.needsInScopeUpdates) continue
          val matches =
            if (dirtySource != null) {
              matchesInScopeDirtySource(
                isSameView = dirtySource === consumer,
                dirtySourceInsideConsumer = isDescendantOf(dirtySource, consumer),
                consumerInsideDirtySource = isDescendantOf(consumer, dirtySource),
                dirtySourceDrawnAfterConsumer = compareViewDrawOrder(dirtySource, consumer) > 0,
                dirtySourceCoveredByNestedScope = isDirtySourceCoveredByNestedScope(dirtySource, scope, consumer),
                hasDirtyBounds = hasDirtyBounds,
                consumerHasBounds = entry.hasBounds,
                boundsOverlap = boundsOverlap,
              )
            } else {
              !hasDirtyBounds || !entry.hasBounds || boundsOverlap
            }
          if (matches) {
            return true
          }
        }
      }
      return false
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private class BlurredWallpaperNodePair(
      val innerBlurNode: RenderNode,
      val cachedLayerNode: RenderNode,
      val invScaleX: Float = 1f,
      val invScaleY: Float = 1f,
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
        // Never synchronously discardDisplayList() on LRU eviction: earlier cards in the same frame
        // (or stationary lensNodes) may still reference that RenderNode; only dispose on version change/trim.
        BlurredWallpaperCache(
          maxEntries = MAX_CACHED_BLUR_VARIANTS,
          onEvict = {},
          onClear = { entry ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
              (entry as? BlurredWallpaperNodePair)?.dispose()
            }
          },
        )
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
    fun updateSnapshot(
      node: RenderNode,
      x: Int,
      y: Int,
      w: Int,
      h: Int,
      windowToken: Any? = null,
      windowScreenOriginX: Int = 0,
      windowScreenOriginY: Int = 0,
    ) {
      renderNode = node
      windowX = x
      windowY = y
      width = w
      height = h
      this.windowToken = windowToken
      this.windowScreenOriginX = windowScreenOriginX
      this.windowScreenOriginY = windowScreenOriginY
      version += 1L
      positionVersion += 1L
      clearBlurredCache()
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun updatePosition(
      node: RenderNode,
      x: Int,
      y: Int,
      windowToken: Any? = null,
      windowScreenOriginX: Int = 0,
      windowScreenOriginY: Int = 0,
    ) {
      if (renderNode !== node) return
      if (
        windowX == x &&
        windowY == y &&
        this.windowToken == windowToken &&
        this.windowScreenOriginX == windowScreenOriginX &&
        this.windowScreenOriginY == windowScreenOriginY
      ) {
        return
      }
      windowX = x
      windowY = y
      this.windowToken = windowToken
      this.windowScreenOriginX = windowScreenOriginX
      this.windowScreenOriginY = windowScreenOriginY
      positionVersion += 1L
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

    internal fun notifyPublishedForScopes(publishedScopes: Collection<T3GlassBackdropScopeView>?) {
      if (publishedScopes == null) {
        for (entry in listeners) {
          if (entry.visible && entry.needsScopeSnapshot) {
            entry.callback()
          }
        }
        return
      }
      if (publishedScopes.isEmpty()) return
      for (entry in listeners) {
        if (!entry.visible || !entry.needsScopeSnapshot) continue
        val consumer = entry.consumerView
        var shouldNotify = false
        for (scope in publishedScopes) {
          val scopeToken = scope.windowToken
          val sameWindow =
            scopeToken == null || entry.windowToken == null || entry.windowToken == scopeToken
          val scopeBounds = scope.publishedWindowBounds
          val boundsOverlap =
            scopeBounds.isEmpty ||
              !entry.hasBounds ||
              (
                scopeBounds.left < entry.right &&
                  scopeBounds.right > entry.left &&
                  scopeBounds.top < entry.bottom &&
                  scopeBounds.bottom > entry.top
                )
          val consumerInside = consumer != null && isDescendantOf(consumer, scope)
          val scopeInside = consumer != null && isDescendantOf(scope, consumer)
          val notStrictlyBefore =
            consumer != null && !consumerInside && !scopeInside && compareViewDrawOrder(scope, consumer) >= 0
          if (
            shouldNotifyScopeSnapshotConsumer(
              visible = entry.visible,
              needsScopeSnapshot = entry.needsScopeSnapshot,
              sameWindow = sameWindow,
              consumerInsideScope = consumerInside,
              scopeInsideConsumer = scopeInside,
              scopeDrawnAfterConsumer = notStrictlyBefore,
              boundsOverlap = boundsOverlap,
            ) &&
            !isExternalConsumerCoveredByNestedScope(scope, entry)
          ) {
            shouldNotify = true
            break
          }
        }
        if (shouldNotify) {
          entry.callback()
        }
      }
    }

    fun clear(node: Any?) {
      if (renderNode !== node) return
      renderNode = null
      windowToken = null
      windowScreenOriginX = 0
      windowScreenOriginY = 0
      veilColor = 0
      version += 1L
      positionVersion += 1L
      clearBlurredCache()
    }

    internal fun originDeltaXFor(consumerWindowToken: Any?, consumerScreenOriginX: Int): Int =
      computeCrossWindowOriginDelta(windowToken, windowScreenOriginX, consumerWindowToken, consumerScreenOriginX)

    internal fun originDeltaYFor(consumerWindowToken: Any?, consumerScreenOriginY: Int): Int =
      computeCrossWindowOriginDelta(windowToken, windowScreenOriginY, consumerWindowToken, consumerScreenOriginY)

    @RequiresApi(Build.VERSION_CODES.S)
    fun drawBlurredInto(
      canvas: Canvas,
      consumerWindowX: Int,
      consumerWindowY: Int,
      blurRadiusPx: Float,
      consumerWindowToken: Any? = null,
      consumerScreenOriginX: Int = 0,
      consumerScreenOriginY: Int = 0,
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
              val blurScale = computePreBlurredWallpaperScale(w, h, blurRadiusPx)
              val bw = max(1, (w * blurScale).roundToInt())
              val bh = max(1, (h * blurScale).roundToInt())
              val sx = bw.toFloat() / w.toFloat()
              val sy = bh.toFloat() / h.toFloat()
              val inner = RenderNode("T3GlassWallpaperBlurInner")
              inner.setPosition(0, 0, bw, bh)
              val innerCanvas = inner.beginRecording(bw, bh)
              try {
                if (bw != w || bh != h) {
                  innerCanvas.scale(sx, sy)
                }
                innerCanvas.drawRenderNode(rawNode)
              } finally {
                inner.endRecording()
              }
              if (!inner.hasDisplayList()) {
                return@getOrCreate null
              }
              inner.setRenderEffect(
                RenderEffect.createBlurEffect(
                  (blurRadiusPx * sx).coerceAtLeast(0.5f),
                  (blurRadiusPx * sy).coerceAtLeast(0.5f),
                  Shader.TileMode.CLAMP,
                ),
              )

              // Bake the blurred wallpaper into an outer compositing layer so scrolling cards blit
              // a cached GPU texture instead of re-running Gaussian blur per card per frame.
              val outer = RenderNode("T3GlassWallpaperBlurLayer")
              outer.setPosition(0, 0, bw, bh)
              outer.setUseCompositingLayer(true, null)
              val outerCanvas = outer.beginRecording(bw, bh)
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
              BlurredWallpaperNodePair(
                innerBlurNode = inner,
                cachedLayerNode = outer,
                invScaleX = w.toFloat() / bw.toFloat(),
                invScaleY = h.toFloat() / bh.toFloat(),
              )
            },
          ) as? BlurredWallpaperNodePair
        } ?: return@runCatching false

        val dx = (
          windowX - consumerWindowX + originDeltaXFor(consumerWindowToken, consumerScreenOriginX)
        ).toFloat()
        val dy = (
          windowY - consumerWindowY + originDeltaYFor(consumerWindowToken, consumerScreenOriginY)
        ).toFloat()
        canvas.save()
        canvas.translate(dx, dy)
        if (pair.invScaleX != 1f || pair.invScaleY != 1f) {
          canvas.scale(pair.invScaleX, pair.invScaleY)
        }
        canvas.drawRenderNode(pair.cachedLayerNode)
        canvas.restore()
        true
      }.onFailure {
        Log.e(LOG_TAG, "Failed to draw pre-blurred wallpaper RenderNode", it)
      }.getOrDefault(false)
    }

    internal fun overlapsWindowBounds(
      bounds: GlassIntRect,
      consumerWindowToken: Any? = null,
      consumerScreenOriginX: Int = 0,
      consumerScreenOriginY: Int = 0,
    ): Boolean {
      if (bounds.isEmpty || width <= 0 || height <= 0) return false
      val wx = windowX + originDeltaXFor(consumerWindowToken, consumerScreenOriginX)
      val wy = windowY + originDeltaYFor(consumerWindowToken, consumerScreenOriginY)
      return bounds.overlaps(wx, wy, width, height)
    }

    internal fun coversWindowBounds(
      bounds: GlassIntRect,
      consumerWindowToken: Any? = null,
      consumerScreenOriginX: Int = 0,
      consumerScreenOriginY: Int = 0,
    ): Boolean {
      if (bounds.isEmpty || width <= 0 || height <= 0) return false
      val wx = windowX + originDeltaXFor(consumerWindowToken, consumerScreenOriginX)
      val wy = windowY + originDeltaYFor(consumerWindowToken, consumerScreenOriginY)
      return wx <= bounds.left &&
        wy <= bounds.top &&
        wx + width >= bounds.right &&
        wy + height >= bounds.bottom
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    fun drawInto(
      canvas: Canvas,
      consumerWindowX: Int,
      consumerWindowY: Int,
      consumerWindowToken: Any? = null,
      consumerScreenOriginX: Int = 0,
      consumerScreenOriginY: Int = 0,
    ): Boolean {
      if (isRecording) return false
      val node = renderNode as? RenderNode ?: return false
      if (!node.hasDisplayList() || width <= 0 || height <= 0) return false
      return runCatching {
        val dx = (
          windowX - consumerWindowX + originDeltaXFor(consumerWindowToken, consumerScreenOriginX)
        ).toFloat()
        val dy = (
          windowY - consumerWindowY + originDeltaYFor(consumerWindowToken, consumerScreenOriginY)
        ).toFloat()
        canvas.save()
        canvas.translate(dx, dy)
        canvas.drawRenderNode(node)
        canvas.restore()
        true
      }.onFailure {
        Log.e(LOG_TAG, "Failed to draw wallpaper RenderNode", it)
      }.getOrDefault(false)
    }
  }

  val wallpaper = Slot(GlassBackdropChannel.WALLPAPER)
  val content = Slot(GlassBackdropChannel.CONTENT)

  private val activeContentScopes = CopyOnWriteArrayList<T3GlassBackdropScopeView>()
  private val contentRecordingGuard = ContentRecordingGuard()
  private val renderGraphLock = Any()
  private val renderGraphGuard = GlassRenderGraphGuard<T3GlassBackdropScopeView, Any>()
  private val enclosingScopeScratch = ThreadLocal.withInitial { ArrayList<T3GlassBackdropScopeView>(4) }
  private val priorSiblingSourceScopes = ArrayList<T3GlassBackdropScopeView>(4)
  private val priorSiblingCapturedScopes =
    Collections.newSetFromMap(IdentityHashMap<T3GlassBackdropScopeView, Boolean>())
  private val mainHandler by lazy {
    Handler(Looper.getMainLooper())
  }

  // Prevents nested glass views from re-recording lenses when drawn as prior-sibling backdrop.
  @Volatile
  internal var isRecordingPriorSiblingBackdrop: Boolean = false

  internal fun collectEnclosingBackdropScopes(
    view: View?,
    out: MutableList<T3GlassBackdropScopeView>,
  ) {
    out.clear()
    var current = view?.parent
    while (current != null) {
      if (current is T3GlassBackdropScopeView) {
        out.add(current)
      }
      current = current.parent
    }
  }

  internal fun beginScopeRenderRecording(scope: T3GlassBackdropScopeView) {
    synchronized(renderGraphLock) {
      renderGraphGuard.beginScopeRecording(scope)
    }
  }

  internal fun endScopeRenderRecording(scope: T3GlassBackdropScopeView, succeeded: Boolean) {
    synchronized(renderGraphLock) {
      renderGraphGuard.endScopeRecording(scope, succeeded)
    }
  }

  internal fun clearScopeOutgoingRenderDependencies(scope: T3GlassBackdropScopeView) {
    synchronized(renderGraphLock) {
      renderGraphGuard.clearScopeOutgoing(scope)
    }
  }

  internal fun clearScopeRenderDependencies(scope: T3GlassBackdropScopeView) {
    synchronized(renderGraphLock) {
      renderGraphGuard.clearScope(scope)
    }
  }

  internal fun wouldSamplingCreateCycle(
    consumerView: View?,
    targetScope: T3GlassBackdropScopeView,
  ): Boolean {
    val scratch = enclosingScopeScratch.get()!!
    collectEnclosingBackdropScopes(consumerView, scratch)
    return try {
      synchronized(renderGraphLock) {
        renderGraphGuard.wouldCreateCycle(scratch, targetScope)
      }
    } finally {
      scratch.clear()
    }
  }

  internal fun updateConsumerRenderDependencies(
    consumerToken: Any,
    consumerView: View?,
    drawnScopes: Collection<T3GlassBackdropScopeView>,
  ) {
    val scratch = enclosingScopeScratch.get()!!
    collectEnclosingBackdropScopes(consumerView, scratch)
    try {
      synchronized(renderGraphLock) {
        renderGraphGuard.updateConsumerDependencies(consumerToken, scratch, drawnScopes)
      }
    } finally {
      scratch.clear()
    }
  }

  internal fun refreshConsumerRenderDependencies(
    consumerToken: Any,
    consumerView: View?,
  ) {
    val scratch = enclosingScopeScratch.get()!!
    collectEnclosingBackdropScopes(consumerView, scratch)
    try {
      synchronized(renderGraphLock) {
        renderGraphGuard.refreshConsumerDependencies(consumerToken, scratch)
      }
    } finally {
      scratch.clear()
    }
  }

  internal fun clearConsumerRenderDependencies(consumerToken: Any) {
    synchronized(renderGraphLock) {
      renderGraphGuard.clearConsumer(consumerToken)
    }
  }

  internal fun beginPriorSiblingRenderRecording(consumerView: View?) {
    synchronized(renderGraphLock) {
      collectEnclosingBackdropScopes(consumerView, priorSiblingSourceScopes)
      priorSiblingCapturedScopes.clear()
    }
  }

  internal fun endPriorSiblingRenderRecording(): Set<T3GlassBackdropScopeView> {
    synchronized(renderGraphLock) {
      val result =
        if (priorSiblingCapturedScopes.isEmpty()) {
          emptySet()
        } else {
          val copy = Collections.newSetFromMap(IdentityHashMap<T3GlassBackdropScopeView, Boolean>())
          copy.addAll(priorSiblingCapturedScopes)
          copy
        }
      priorSiblingSourceScopes.clear()
      priorSiblingCapturedScopes.clear()
      return result
    }
  }

  internal fun tryRecordPriorSiblingScopeDraw(scope: T3GlassBackdropScopeView): Boolean {
    synchronized(renderGraphLock) {
      if (renderGraphGuard.wouldCreateCycle(priorSiblingSourceScopes, scope)) {
        return false
      }
      priorSiblingCapturedScopes.add(scope)
      renderGraphGuard.recordActiveRecordingDependency(scope)
      return true
    }
  }

  internal fun tryRecordPriorSiblingConsumerDraw(consumerToken: Any): Boolean {
    synchronized(renderGraphLock) {
      if (renderGraphGuard.wouldConsumerCreateCycle(priorSiblingSourceScopes, consumerToken)) {
        return false
      }
      val deps = renderGraphGuard.consumerDependenciesOf(consumerToken)
      if (deps.isNotEmpty()) {
        priorSiblingCapturedScopes.addAll(deps)
        for (dep in deps) {
          renderGraphGuard.recordActiveRecordingDependency(dep)
        }
      }
      return true
    }
  }

  @Volatile
  private var contentFrameCallbackScheduled = false

  private val pendingPublishedScopes =
    Collections.newSetFromMap(IdentityHashMap<T3GlassBackdropScopeView, Boolean>())

  @Volatile
  private var pendingBroadcastAllScopes = false

  @Volatile
  private var pulseDeadlineUptimeMs: Long = 0L

  @Volatile
  private var pulseScheduled = false

  private val transitionSettleCallbacks = CopyOnWriteArrayList<() -> Unit>()

  fun isTransitionPulseActive(): Boolean {
    val deadline = pulseDeadlineUptimeMs
    return deadline > 0L && SystemClock.uptimeMillis() < deadline
  }

  internal fun addTransitionSettleCallback(callback: () -> Unit) {
    if (!transitionSettleCallbacks.contains(callback)) {
      transitionSettleCallbacks.add(callback)
    }
  }

  internal fun removeTransitionSettleCallback(callback: () -> Unit) {
    transitionSettleCallbacks.remove(callback)
  }

  internal fun notifyTransitionPulseEnded() {
    if (transitionSettleCallbacks.isEmpty()) return
    val callbacks = ArrayList(transitionSettleCallbacks)
    transitionSettleCallbacks.clear()
    for (cb in callbacks) {
      cb()
    }
  }

  private val contentFrameCallback by lazy(LazyThreadSafetyMode.NONE) {
    Choreographer.FrameCallback {
      contentFrameCallbackScheduled = false
      val broadcastAll: Boolean
      val scopesSnapshot: List<T3GlassBackdropScopeView>
      synchronized(pendingPublishedScopes) {
        broadcastAll = pendingBroadcastAllScopes
        pendingBroadcastAllScopes = false
        scopesSnapshot = if (broadcastAll || pendingPublishedScopes.isEmpty()) {
          emptyList()
        } else {
          ArrayList(pendingPublishedScopes)
        }
        pendingPublishedScopes.clear()
      }
      if (broadcastAll) {
        content.notifyPublishedForScopes(null)
      } else if (scopesSnapshot.isNotEmpty()) {
        content.notifyPublishedForScopes(scopesSnapshot)
      }
    }
  }

  private val transitionPulseCallback by lazy(LazyThreadSafetyMode.NONE) {
    Choreographer.FrameCallback {
      pulseScheduled = false
      val now = SystemClock.uptimeMillis()
      val hasContentWork = activeContentScopes.isNotEmpty() && content.hasVisibleListeners()
      if (hasContentWork) {
        var refreshedScopes: ArrayList<T3GlassBackdropScopeView>? = null
        for (scope in activeContentScopes) {
          if (scope.refreshTransitionFrame()) {
            val list =
              refreshedScopes ?: ArrayList<T3GlassBackdropScopeView>(activeContentScopes.size).also {
                refreshedScopes = it
              }
            list.add(scope)
          }
        }
        // refreshTransitionFrame already notifies synchronous beforeDraw consumers for this frame.
        if (refreshedScopes != null && content.hasVisibleAsyncOnlyListeners()) {
          content.notifyPublishedForScopes(refreshedScopes)
        }
      }
      val shouldContinue =
        now < pulseDeadlineUptimeMs &&
          (hasContentWork || transitionSettleCallbacks.isNotEmpty() || wallpaper.hasVisibleListeners())
      if (shouldContinue) {
        scheduleTransitionPulseFrame()
      } else {
        pulseDeadlineUptimeMs = 0L
        notifyTransitionPulseEnded()
      }
    }
  }

  private fun requestAllContentScopesRepublishIfStale() {
    for (scope in activeContentScopes) {
      scope.requestRepublishIfStale()
    }
  }

  internal fun requestRepublishScopesOverlapping(
    left: Int,
    top: Int,
    right: Int,
    bottom: Int,
    consumerWindowToken: Any?,
  ) {
    if (activeContentScopes.isEmpty()) return
    for (scope in activeContentScopes) {
      scope.requestRepublishIfUnrecordedOverlaps(left, top, right, bottom, consumerWindowToken)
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

  fun scheduleNotifyContentPublished(sourceScope: T3GlassBackdropScopeView? = null) {
    if (!content.hasVisibleListeners()) return
    synchronized(pendingPublishedScopes) {
      if (sourceScope == null) {
        pendingBroadcastAllScopes = true
      } else if (!pendingBroadcastAllScopes) {
        pendingPublishedScopes.add(sourceScope)
      }
    }
    if (contentFrameCallbackScheduled) return
    contentFrameCallbackScheduled = true
    Choreographer.getInstance().postFrameCallback(contentFrameCallback)
  }

  fun pulseTransitionFrames(durationMs: Long = 480L) {
    if (
      activeContentScopes.isEmpty() &&
      !content.hasVisibleListeners() &&
      !wallpaper.hasVisibleListeners()
    ) {
      return
    }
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
    if (pulseScheduled || pulseDeadlineUptimeMs <= 0L) return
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
    detached: Boolean = false,
  ) {
    val removed = activeContentScopes.remove(scope)
    if (detached) {
      clearScopeRenderDependencies(scope)
    } else {
      clearScopeOutgoingRenderDependencies(scope)
    }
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

  fun notifyWallpaperChangingBeforeDraw() {
    wallpaper.notifyBeforeDraw { true }
  }

  internal fun glassRectOverlapsEntry(
    bounds: GlassIntRect?,
    entryHasBounds: Boolean,
    entryLeft: Int,
    entryTop: Int,
    entryRight: Int,
    entryBottom: Int,
  ): Boolean {
    if (bounds == null || bounds.isEmpty || !entryHasBounds) return true
    return bounds.left < entryRight &&
      bounds.right > entryLeft &&
      bounds.top < entryBottom &&
      bounds.bottom > entryTop
  }

  internal fun isDirtySourceCoveredByNestedScope(
    dirtySource: View,
    outerScope: View,
    consumer: View,
  ): Boolean {
    var current: View? = dirtySource
    while (current != null && current !== outerScope) {
      if (
        current is T3GlassBackdropScopeView &&
        current.active &&
        !current.hostsWebView &&
        !isDescendantOf(consumer, current) &&
        !isDescendantOf(current, consumer) &&
        compareViewDrawOrder(current, consumer) < 0
      ) {
        return true
      }
      current = current.parent as? View
    }
    return false
  }

  internal fun isExternalConsumerCoveredByNestedScope(
    outerScope: T3GlassBackdropScopeView,
    entry: Slot.ListenerEntry,
  ): Boolean {
    if (!entry.preferCoveringNestedScope || !entry.hasBounds || activeContentScopes.size <= 1) {
      return false
    }
    val rawConsumerBounds = GlassIntRect(
      left = entry.rawLeft,
      top = entry.rawTop,
      right = entry.rawRight,
      bottom = entry.rawBottom,
    )
    val consumer = entry.consumerView
    val consumerToken = entry.windowToken ?: outerScope.windowToken
    return shouldExternalConsumerBeCoveredByNestedScope(
      preferCoveringNestedScope = entry.preferCoveringNestedScope,
      hasBounds = entry.hasBounds,
      activeScopeCount = activeContentScopes.size,
      consumerBounds = rawConsumerBounds,
      outerScopeBounds = outerScope.publishedWindowBounds,
    ) { effectiveBounds ->
      var covered = false
      for (nested in activeContentScopes) {
        if (nested === outerScope) continue
        if (!isDescendantOf(nested, outerScope)) continue
        if (consumer != null && (isDescendantOf(consumer, nested) || isDescendantOf(nested, consumer))) {
          continue
        }
        if (consumer != null && compareViewDrawOrder(nested, consumer) >= 0) {
          continue
        }
        if (nested.coversConsumerBounds(effectiveBounds, consumerToken)) {
          covered = true
          break
        }
      }
      covered
    }
  }

  internal fun notifyContentChangingBeforeDraw(
    scope: T3GlassBackdropScopeView,
    dirtySource: View? = null,
    dirtyBounds: GlassIntRect? = null,
    notifySnapshots: Boolean = true,
    notifyInScope: Boolean = true,
  ) {
    if (!notifySnapshots && !notifyInScope) return
    val scopeToken = scope.windowToken
    val scopeBounds = scope.publishedWindowBounds
    content.notifyBeforeDraw(dirtySource = dirtySource) { entry ->
      if (scopeToken != null && entry.windowToken != null && entry.windowToken != scopeToken) {
        return@notifyBeforeDraw false
      }
      if (
        !glassRectOverlapsEntry(
          bounds = scopeBounds,
          entryHasBounds = entry.hasBounds,
          entryLeft = entry.left,
          entryTop = entry.top,
          entryRight = entry.right,
          entryBottom = entry.bottom,
        )
      ) {
        return@notifyBeforeDraw false
      }
      if (
        !glassRectOverlapsEntry(
          bounds = dirtyBounds,
          entryHasBounds = entry.hasBounds,
          entryLeft = entry.left,
          entryTop = entry.top,
          entryRight = entry.right,
          entryBottom = entry.bottom,
        )
      ) {
        return@notifyBeforeDraw false
      }
      val consumer = entry.consumerView ?: return@notifyBeforeDraw notifySnapshots
      if (dirtySource === consumer || isDescendantOf(scope, consumer)) {
        return@notifyBeforeDraw false
      }
      val consumerInside = isDescendantOf(consumer, scope)
      if (
        !shouldNotifyScopeBeforeDrawRole(
          consumerInsideScope = consumerInside,
          notifySnapshots = notifySnapshots,
          notifyInScope = notifyInScope,
          needsInScopeUpdates = entry.needsInScopeUpdates,
        )
      ) {
        return@notifyBeforeDraw false
      }
      if (consumerInside) {
        if (dirtySource != null) {
          if (
            isDescendantOf(dirtySource, consumer) ||
            isDescendantOf(consumer, dirtySource) ||
            compareViewDrawOrder(dirtySource, consumer) > 0 ||
            isDirtySourceCoveredByNestedScope(dirtySource, scope, consumer)
          ) {
            return@notifyBeforeDraw false
          }
        }
        return@notifyBeforeDraw true
      }
      if (isExternalConsumerCoveredByNestedScope(scope, entry)) {
        return@notifyBeforeDraw false
      }
      compareViewDrawOrder(scope, consumer) < 0
    }
  }

  fun hasVisibleSnapshotListeners(scope: T3GlassBackdropScopeView): Boolean =
    content.hasVisibleSnapshotListenersForScope(scope)

  fun hasVisibleInScopeListeners(scope: T3GlassBackdropScopeView): Boolean =
    content.hasVisibleInScopeListenersForScope(scope)

  private fun canSampleScope(
    scope: T3GlassBackdropScopeView,
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
    consumerView: View?,
  ): Boolean {
    if (
      !scope.canDrawIntoBackdrop(
        consumerWindowX = consumerBounds.left,
        consumerWindowY = consumerBounds.top,
        consumerWidth = consumerBounds.width,
        consumerHeight = consumerBounds.height,
        consumerWindowToken = consumerWindowToken,
      )
    ) {
      return false
    }
    if (
      consumerView != null &&
      (
        isDescendantOf(consumerView, scope) ||
          isDescendantOf(scope, consumerView) ||
          compareViewDrawOrder(scope, consumerView) >= 0 ||
          wouldSamplingCreateCycle(consumerView, scope)
        )
    ) {
      return false
    }
    return true
  }

  internal fun findSampleableScopes(
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
    consumerView: View?,
    preferCoveringNestedScope: Boolean = true,
  ): List<T3GlassBackdropScopeView> {
    if (activeContentScopes.isEmpty()) return emptyList()
    val snapshot = activeContentScopes.toTypedArray()
    val count = snapshot.size
    if (count == 0) return emptyList()
    if (count == 1) {
      val single = snapshot[0]
      return if (canSampleScope(single, consumerBounds, consumerWindowToken, consumerView)) {
        single.singletonList
      } else {
        emptyList()
      }
    }
    if (count == 2) {
      val s0 = snapshot[0]
      val s1 = snapshot[1]
      return selectTwoSampleableContentScopes(
        first = s0,
        second = s1,
        canSampleFirst = canSampleScope(s0, consumerBounds, consumerWindowToken, consumerView),
        canSampleSecond = canSampleScope(s1, consumerBounds, consumerWindowToken, consumerView),
        isAncestorScope = { ancestor, scope -> isDescendantOf(scope, ancestor) },
        preferCoveringNestedScope = preferCoveringNestedScope,
        coversConsumerInAncestor = { ancestor, child ->
          val effectiveBounds = clampConsumerBoundsToScope(consumerBounds, ancestor.publishedWindowBounds)
          !effectiveBounds.isEmpty && child.coversConsumerBounds(effectiveBounds, consumerWindowToken)
        },
        compareDrawOrder = { a, b -> compareViewDrawOrder(a, b) },
        singletonOf = { it.singletonList },
      )
    }
    return sampleableContentScopes(
      scopes = snapshot.asList(),
      containsConsumer = { scope -> consumerView != null && isDescendantOf(consumerView, scope) },
      isAncestorScope = { ancestor, scope -> isDescendantOf(scope, ancestor) },
      canDraw = { scope ->
        scope.canDrawIntoBackdrop(
          consumerWindowX = consumerBounds.left,
          consumerWindowY = consumerBounds.top,
          consumerWidth = consumerBounds.width,
          consumerHeight = consumerBounds.height,
          consumerWindowToken = consumerWindowToken,
        ) && !wouldSamplingCreateCycle(consumerView, scope)
      },
      isConsumerAncestorOfScope = { scope -> consumerView != null && isDescendantOf(scope, consumerView) },
      isDrawnAfterConsumer = { scope -> consumerView != null && compareViewDrawOrder(scope, consumerView) >= 0 },
      drawOrderComparator = Comparator { a, b -> compareViewDrawOrder(a, b) },
      preferCoveringNestedScope = preferCoveringNestedScope,
      coversConsumerInAncestor = { ancestor, child ->
        val effectiveBounds = clampConsumerBoundsToScope(consumerBounds, ancestor.publishedWindowBounds)
        !effectiveBounds.isEmpty && child.coversConsumerBounds(effectiveBounds, consumerWindowToken)
      },
    )
  }

  /**
   * Reading veil behind [consumerView] from a scope that is not sampled because it hosts a WebView;
   * without it the lens shows the bare wallpaper and turns bright over a dark chat.
   */
  internal fun findUnsampledScopeVeilColor(
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
    consumerView: View,
  ): Int {
    if (activeContentScopes.none { it.hostsWebView }) return 0
    val location = IntArray(2)
    return sampleableContentScopes(
      scopes = activeContentScopes,
      containsConsumer = { scope -> isDescendantOf(consumerView, scope) },
      isAncestorScope = { ancestor, scope -> isDescendantOf(scope, ancestor) },
      canDraw = { scope ->
        scope.getLocationInWindow(location)
        scope.hostsWebView &&
          scope.isShown &&
          Color.alpha(scope.veilColor) > 0 &&
          isSameWindow(scope.windowToken, consumerWindowToken) &&
          consumerBounds.overlaps(location[0], location[1], scope.width, scope.height)
      },
      isConsumerAncestorOfScope = { scope -> isDescendantOf(scope, consumerView) },
      isDrawnAfterConsumer = { scope -> compareViewDrawOrder(scope, consumerView) >= 0 },
      drawOrderComparator = Comparator { a, b -> compareViewDrawOrder(a, b) },
    ).lastOrNull()?.veilColor ?: 0
  }

  internal fun sampledScopesVersion(scopes: List<T3GlassBackdropScopeView>): Long {
    if (scopes.isEmpty()) return -1L
    var acc = 17L
    for (i in 0 until scopes.size) {
      val scope = scopes[i]
      val entryVersion = scope.publishedSnapshotVersion * 31L + System.identityHashCode(scope).toLong()
      acc = acc * 31L + entryVersion
    }
    return if (acc == -1L) 0L else acc
  }

  internal fun sampledScopesVersionFor(
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
    consumerView: View?,
    preferCoveringNestedScope: Boolean = true,
  ): Long {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || consumerBounds.isEmpty) return -1L
    val scopes = findSampleableScopes(
      consumerBounds = consumerBounds,
      consumerWindowToken = consumerWindowToken,
      consumerView = consumerView,
      preferCoveringNestedScope = preferCoveringNestedScope,
    )
    return sampledScopesVersion(scopes)
  }

  private fun sampleableScopes(
    consumerWindowX: Int,
    consumerWindowY: Int,
    consumerWidth: Int,
    consumerHeight: Int,
    consumerWindowToken: Any?,
    consumerView: View?,
    preferCoveringNestedScope: Boolean = true,
  ): List<T3GlassBackdropScopeView> =
    findSampleableScopes(
      consumerBounds = GlassIntRect(
        left = consumerWindowX,
        top = consumerWindowY,
        right = consumerWindowX + consumerWidth,
        bottom = consumerWindowY + consumerHeight,
      ),
      consumerWindowToken = consumerWindowToken,
      consumerView = consumerView,
      preferCoveringNestedScope = preferCoveringNestedScope,
    )

  fun hasDrawableContent(
    consumerWindowX: Int,
    consumerWindowY: Int,
    consumerWidth: Int,
    consumerHeight: Int,
    consumerWindowToken: Any?,
    consumerView: View? = null,
    preferCoveringNestedScope: Boolean = true,
  ): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    return sampleableScopes(
      consumerWindowX,
      consumerWindowY,
      consumerWidth,
      consumerHeight,
      consumerWindowToken,
      consumerView,
      preferCoveringNestedScope,
    ).isNotEmpty()
  }

  internal fun hasDrawableContent(
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
    consumerView: View? = null,
    preferCoveringNestedScope: Boolean = true,
  ): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return false
    return findSampleableScopes(
      consumerBounds = consumerBounds,
      consumerWindowToken = consumerWindowToken,
      consumerView = consumerView,
      preferCoveringNestedScope = preferCoveringNestedScope,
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
    preferCoveringNestedScope: Boolean = true,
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
      preferCoveringNestedScope,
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

  internal fun drawContentIntoWindowCanvas(
    canvas: Canvas,
    scopes: List<T3GlassBackdropScopeView>,
    consumerBounds: GlassIntRect,
    consumerWindowToken: Any?,
    consumerView: View? = null,
    drawnOut: MutableCollection<T3GlassBackdropScopeView>? = null,
  ): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || scopes.isEmpty()) return false
    var anyDrawn = false
    for (scope in scopes) {
      if (consumerView != null && wouldSamplingCreateCycle(consumerView, scope)) {
        continue
      }
      if (scope.drawSnapshotIntoWindowCanvas(canvas, consumerBounds, consumerWindowToken)) {
        anyDrawn = true
        drawnOut?.add(scope)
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
    GlassBackdropChannel.CONTENT, GlassBackdropChannel.BENEATH -> content
    GlassBackdropChannel.NONE -> null
  }

  /** Releases regenerable blurred RenderNode caches during manual memory trim. */
  fun trimMemoryCaches() {
    wallpaper.clearBlurredCache()
    content.clearBlurredCache()
  }

  private const val LOG_TAG = "T3GlassBackdrop"
  private const val MAX_CACHED_BLUR_VARIANTS = 8
  private const val MAX_CACHED_BLUR_EDGE = 4096
}
