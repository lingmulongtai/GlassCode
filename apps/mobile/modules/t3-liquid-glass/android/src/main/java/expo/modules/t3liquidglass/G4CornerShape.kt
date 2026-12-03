package expo.modules.t3liquidglass

import android.graphics.Path
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.asComposePath
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import kotlin.math.min
import kotlin.math.pow

/**
 * Provides resolved per-corner radii in pixels so ComposeGlassSurface can keep AGSL GlassLens
 * refraction active for Outline.Generic G4 superellipse shapes.
 */
interface G4CornerRadiiProvider {
  fun cornerRadiiPx(
    size: Size,
    layoutDirection: LayoutDirection,
    density: Density,
  ): FloatArray
}

/**
 * G4-continuous (L^5 quintic superellipse: |x|^5 + |y|^5 = 1) rounded rectangle path builder.
 * At straight-edge joins, y'(0)=y''(0)=y'''(0)=y^(4)(0)=0 for curvature continuity without
 * abrupt transitions, and adjacent edge shoulders clamp proportionally to avoid overlaps.
 */
object G4CornerPath {
  private const val SHOULDER_FACTOR = 1.28f
  private const val MID_U = 0.87055056f // 2^(-1/5)

  // Normalized samples along the first half of u^5 + v^5 = 1 (u in [0, 2^(-1/5)]),
  // converted via Hermite cubic Beziers for zero per-frame allocations during onDraw.
  private val SEGMENT_U = floatArrayOf(0f, 0.25f, 0.50f, 0.72f, MID_U)
  private val SEG_AX: FloatArray
  private val SEG_AY: FloatArray
  private val SEG_BX: FloatArray
  private val SEG_BY: FloatArray
  private val SEG_END_X: FloatArray
  private val SEG_END_Y: FloatArray

  init {
    val count = SEGMENT_U.size - 1
    SEG_AX = FloatArray(count)
    SEG_AY = FloatArray(count)
    SEG_BX = FloatArray(count)
    SEG_BY = FloatArray(count)
    SEG_END_X = FloatArray(count)
    SEG_END_Y = FloatArray(count)

    fun vAt(u: Float): Float = (1f - u.pow(5)).coerceAtLeast(0f).pow(0.2f)
    fun dvduAt(u: Float): Float {
      if (u <= 0f) return 0f
      val v = vAt(u).coerceAtLeast(1e-4f)
      return -(u.pow(4)) / v.pow(4)
    }

    for (i in 0 until count) {
      val u0 = SEGMENT_U[i]
      val u1 = SEGMENT_U[i + 1]
      val du = u1 - u0
      val v0 = vAt(u0)
      val v1 = vAt(u1)
      val d0 = dvduAt(u0)
      val d1 = dvduAt(u1)

      SEG_AX[i] = u0 + du / 3f
      SEG_AY[i] = v0 + d0 * (du / 3f)
      SEG_BX[i] = u1 - du / 3f
      SEG_BY[i] = v1 - d1 * (du / 3f)
      SEG_END_X[i] = u1
      SEG_END_Y[i] = v1
    }
  }

  data class ResolvedShoulders(
    val tl: Float,
    val tr: Float,
    val br: Float,
    val bl: Float,
  )

  fun resolveShoulders(
    width: Float,
    height: Float,
    topLeft: Float,
    topRight: Float,
    bottomRight: Float,
    bottomLeft: Float,
  ): ResolvedShoulders {
    if (width <= 0f || height <= 0f) return ResolvedShoulders(0f, 0f, 0f, 0f)
    var tl = topLeft.coerceAtLeast(0f) * SHOULDER_FACTOR
    var tr = topRight.coerceAtLeast(0f) * SHOULDER_FACTOR
    var br = bottomRight.coerceAtLeast(0f) * SHOULDER_FACTOR
    var bl = bottomLeft.coerceAtLeast(0f) * SHOULDER_FACTOR

    val topScale = if (tl + tr > 0f) min(1f, width / (tl + tr)) else 1f
    val rightScale = if (tr + br > 0f) min(1f, height / (tr + br)) else 1f
    val bottomScale = if (br + bl > 0f) min(1f, width / (br + bl)) else 1f
    val leftScale = if (bl + tl > 0f) min(1f, height / (bl + tl)) else 1f

    tl *= min(topScale, leftScale)
    tr *= min(topScale, rightScale)
    br *= min(bottomScale, rightScale)
    bl *= min(bottomScale, leftScale)
    return ResolvedShoulders(tl = tl, tr = tr, br = br, bl = bl)
  }

  fun build(
    path: Path,
    width: Float,
    height: Float,
    topLeft: Float,
    topRight: Float,
    bottomRight: Float,
    bottomLeft: Float,
  ) {
    path.reset()
    if (width <= 0f || height <= 0f) return

    val s = resolveShoulders(width, height, topLeft, topRight, bottomRight, bottomLeft)
    val count = SEG_END_X.size

    path.moveTo(s.tl, 0f)

    // Top edge -> Top-Right corner
    path.lineTo(width - s.tr, 0f)
    if (s.tr > 0.01f) {
      val cx = width - s.tr
      val cy = s.tr
      // u grows along +X (0..MID_U), v drops from 1..MID_U along -Y
      for (i in 0 until count) {
        path.cubicTo(
          cx + SEG_AX[i] * s.tr,
          cy - SEG_AY[i] * s.tr,
          cx + SEG_BX[i] * s.tr,
          cy - SEG_BY[i] * s.tr,
          cx + SEG_END_X[i] * s.tr,
          cy - SEG_END_Y[i] * s.tr,
        )
      }
      // Mirror: swap (u, v) in reverse along right half toward (width, s.tr)
      for (i in count - 1 downTo 0) {
        val px = if (i == 0) 0f else SEG_END_X[i - 1]
        val py = if (i == 0) 1f else SEG_END_Y[i - 1]
        path.cubicTo(
          cx + SEG_BY[i] * s.tr,
          cy - SEG_BX[i] * s.tr,
          cx + SEG_AY[i] * s.tr,
          cy - SEG_AX[i] * s.tr,
          cx + py * s.tr,
          cy - px * s.tr,
        )
      }
    }

    // Right edge -> Bottom-Right corner
    path.lineTo(width, height - s.br)
    if (s.br > 0.01f) {
      val cx = width - s.br
      val cy = height - s.br
      for (i in 0 until count) {
        path.cubicTo(
          cx + SEG_AY[i] * s.br,
          cy + SEG_AX[i] * s.br,
          cx + SEG_BY[i] * s.br,
          cy + SEG_BX[i] * s.br,
          cx + SEG_END_Y[i] * s.br,
          cy + SEG_END_X[i] * s.br,
        )
      }
      for (i in count - 1 downTo 0) {
        val px = if (i == 0) 0f else SEG_END_X[i - 1]
        val py = if (i == 0) 1f else SEG_END_Y[i - 1]
        path.cubicTo(
          cx + SEG_BX[i] * s.br,
          cy + SEG_BY[i] * s.br,
          cx + SEG_AX[i] * s.br,
          cy + SEG_AY[i] * s.br,
          cx + px * s.br,
          cy + py * s.br,
        )
      }
    }

    // Bottom edge -> Bottom-Left corner
    path.lineTo(s.bl, height)
    if (s.bl > 0.01f) {
      val cx = s.bl
      val cy = height - s.bl
      for (i in 0 until count) {
        path.cubicTo(
          cx - SEG_AX[i] * s.bl,
          cy + SEG_AY[i] * s.bl,
          cx - SEG_BX[i] * s.bl,
          cy + SEG_BY[i] * s.bl,
          cx - SEG_END_X[i] * s.bl,
          cy + SEG_END_Y[i] * s.bl,
        )
      }
      for (i in count - 1 downTo 0) {
        val px = if (i == 0) 0f else SEG_END_X[i - 1]
        val py = if (i == 0) 1f else SEG_END_Y[i - 1]
        path.cubicTo(
          cx - SEG_BY[i] * s.bl,
          cy + SEG_BX[i] * s.bl,
          cx - SEG_AY[i] * s.bl,
          cy + SEG_AX[i] * s.bl,
          cx - py * s.bl,
          cy + px * s.bl,
        )
      }
    }

    // Left edge -> Top-Left corner
    path.lineTo(0f, s.tl)
    if (s.tl > 0.01f) {
      val cx = s.tl
      val cy = s.tl
      for (i in 0 until count) {
        path.cubicTo(
          cx - SEG_AY[i] * s.tl,
          cy - SEG_AX[i] * s.tl,
          cx - SEG_BY[i] * s.tl,
          cy - SEG_BX[i] * s.tl,
          cx - SEG_END_Y[i] * s.tl,
          cy - SEG_END_X[i] * s.tl,
        )
      }
      for (i in count - 1 downTo 0) {
        val px = if (i == 0) 0f else SEG_END_X[i - 1]
        val py = if (i == 0) 1f else SEG_END_Y[i - 1]
        path.cubicTo(
          cx - SEG_BX[i] * s.tl,
          cy - SEG_BY[i] * s.tl,
          cx - SEG_AX[i] * s.tl,
          cy - SEG_AY[i] * s.tl,
          cx - px * s.tl,
          cy - py * s.tl,
        )
      }
    }

    path.close()
  }
}

class G4RoundedCornerShape(
  private val topStart: Dp = 0.dp,
  private val topEnd: Dp = 0.dp,
  private val bottomEnd: Dp = 0.dp,
  private val bottomStart: Dp = 0.dp,
  private val capsule: Boolean = false,
) : Shape, G4CornerRadiiProvider {
  override fun cornerRadiiPx(
    size: Size,
    layoutDirection: LayoutDirection,
    density: Density,
  ): FloatArray {
    if (size.width <= 0f || size.height <= 0f) return floatArrayOf(0f, 0f, 0f, 0f)
    if (capsule) {
      val cap = min(size.width, size.height) * 0.5f
      return floatArrayOf(cap, cap, cap, cap)
    }
    val maxCorner = min(size.width, size.height) * 0.5f
    return with(density) {
      val ts = topStart.toPx().coerceIn(0f, maxCorner)
      val te = topEnd.toPx().coerceIn(0f, maxCorner)
      val be = bottomEnd.toPx().coerceIn(0f, maxCorner)
      val bs = bottomStart.toPx().coerceIn(0f, maxCorner)
      if (layoutDirection == LayoutDirection.Ltr) {
        floatArrayOf(ts, te, be, bs)
      } else {
        floatArrayOf(te, ts, bs, be)
      }
    }
  }

  override fun createOutline(
    size: Size,
    layoutDirection: LayoutDirection,
    density: Density,
  ): Outline {
    val radii = cornerRadiiPx(size, layoutDirection, density)
    val tl = radii[0]
    val tr = radii[1]
    val br = radii[2]
    val bl = radii[3]
    if (tl <= 0.01f && tr <= 0.01f && br <= 0.01f && bl <= 0.01f) {
      return Outline.Rectangle(
        androidx.compose.ui.geometry.Rect(0f, 0f, size.width, size.height),
      )
    }
    val androidPath = Path()
    G4CornerPath.build(androidPath, size.width, size.height, tl, tr, br, bl)
    return Outline.Generic(androidPath.asComposePath())
  }
}

fun g4RoundedCornerShape(radius: Dp): G4RoundedCornerShape =
  G4RoundedCornerShape(topStart = radius, topEnd = radius, bottomEnd = radius, bottomStart = radius)

fun g4RoundedCornerShape(
  topStart: Dp = 0.dp,
  topEnd: Dp = 0.dp,
  bottomEnd: Dp = 0.dp,
  bottomStart: Dp = 0.dp,
): G4RoundedCornerShape = G4RoundedCornerShape(
  topStart = topStart,
  topEnd = topEnd,
  bottomEnd = bottomEnd,
  bottomStart = bottomStart,
)

fun g4CapsuleShape(): G4RoundedCornerShape = G4RoundedCornerShape(capsule = true)
