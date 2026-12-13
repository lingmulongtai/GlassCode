package expo.modules.t3liquidglass

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class GlassMotionMathTest {
  @Test
  fun hierarchyTransformIncludesAncestorTranslationUnderScalePivotAndScroll() {
    // Root scrolled down 120px -> container at (40, 200) translated by (30, -25) scaled 0.76
    // around top-right pivot (200, 0) -> glass child at (0, 0).
    val nodes = listOf(
      GlassViewTransformNode(scrollX = 0f, scrollY = 120f),
      GlassViewTransformNode(
        left = 40f,
        top = 200f,
        translationX = 30f,
        translationY = -25f,
        scaleX = 0.76f,
        scaleY = 0.76f,
        pivotX = 200f,
        pivotY = 0f,
        alpha = 0.8f,
      ),
      GlassViewTransformNode(left = 0f, top = 0f, alpha = 0.5f),
    )
    val viewToWin = FloatArray(9)
    val alpha = composeHierarchyTransform(nodes, viewToWin)
    assertEquals(0.4f, alpha, 0.0001f)

    // Pivot (200, 0) stays at (40 + 30 + 200, 200 - 120 - 25) = (270, 55).
    val pivotWin = FloatArray(2)
    assertTrue(mapPoint3x3(viewToWin, 200f, 0f, pivotWin))
    assertEquals(270f, pivotWin[0], 0.001f)
    assertEquals(55f, pivotWin[1], 0.001f)

    // Top-left (0, 0) moves inward toward pivot: 270 - 0.76 * 200 = 118, y = 55.
    val tlWin = FloatArray(2)
    assertTrue(mapPoint3x3(viewToWin, 0f, 0f, tlWin))
    assertEquals(118f, tlWin[0], 0.001f)
    assertEquals(55f, tlWin[1], 0.001f)

    // Bottom-right (200, 300): x = 270, y = 55 + 0.76 * 300 = 283.
    val brWin = FloatArray(2)
    assertTrue(mapPoint3x3(viewToWin, 200f, 300f, brWin))
    assertEquals(270f, brWin[0], 0.001f)
    assertEquals(283f, brWin[1], 0.001f)

    val bounds = computeTransformedWindowBounds(viewToWin, 200f, 300f)
    assertEquals(GlassIntRect(118, 55, 270, 283), bounds)
  }

  @Test
  fun inverseMatrixScreenLocksBackdropAcrossScalePivotTranslationAndRotation() {
    val testPoints = listOf(
      150f to 420f,
      290f to 510f,
      195.5f to 612.25f,
    )
    val scales = floatArrayOf(0.76f, 0.88f, 1.02f, 1.0f)
    val rotations = floatArrayOf(0f, 15f, -12f, 90f)
    val viewToWin = FloatArray(9)
    val winToView = FloatArray(9)
    val localPt = FloatArray(2)
    val screenPt = FloatArray(2)

    for (scale in scales) {
      for (rot in rotations) {
        val nodes = listOf(
          GlassViewTransformNode(left = 20f, top = 50f, scrollY = 80f),
          GlassViewTransformNode(
            left = 100f,
            top = 400f,
            translationX = -18.5f,
            translationY = 24.25f,
            scaleX = scale,
            scaleY = scale,
            rotationDeg = rot,
            pivotX = 120f,
            pivotY = 40f,
          ),
        )
        composeHierarchyTransform(nodes, viewToWin)
        assertTrue(invertMatrix3x3(viewToWin, winToView))

        // Every screen backdrop pixel recorded through M^-1 and drawn by hwui through M
        // must land back on its exact screen coordinate.
        for ((wx, wy) in testPoints) {
          assertTrue(mapPoint3x3(winToView, wx, wy, localPt))
          assertTrue(mapPoint3x3(viewToWin, localPt[0], localPt[1], screenPt))
          assertEquals(wx, screenPt[0], 0.001f)
          assertEquals(wy, screenPt[1], 0.001f)
        }
      }
    }
  }

  @Test
  fun singularZeroScaleMatrixRejectsInversionCleanly() {
    val zeroScale = FloatArray(9)
    composeHierarchyTransform(
      listOf(GlassViewTransformNode(left = 50f, top = 100f, scaleX = 0f, scaleY = 1f)),
      zeroScale,
    )
    val inv = FloatArray(9)
    assertFalse(invertMatrix3x3(zeroScale, inv))
  }

  @Test
  fun transformKeyDetectsMotionAndStabilizesWhenStationary() {
    val m1 = FloatArray(9)
    val m2 = FloatArray(9)
    composeHierarchyTransform(
      listOf(GlassViewTransformNode(left = 100f, top = 200f, scaleX = 0.80f, scaleY = 0.80f)),
      m1,
    )
    composeHierarchyTransform(
      listOf(GlassViewTransformNode(left = 100f, top = 200f, scaleX = 0.80f, scaleY = 0.80f)),
      m2,
    )
    assertEquals(GlassTransformKey.fromMatrixValues(m1), GlassTransformKey.fromMatrixValues(m2))

    // Sub-pixel 0.5px translation change invalidates cache key.
    composeHierarchyTransform(
      listOf(GlassViewTransformNode(left = 100f, top = 200.5f, scaleX = 0.80f, scaleY = 0.80f)),
      m2,
    )
    assertNotEquals(GlassTransformKey.fromMatrixValues(m1), GlassTransformKey.fromMatrixValues(m2))

    // Scale change invalidates cache key even with unchanged origin.
    composeHierarchyTransform(
      listOf(GlassViewTransformNode(left = 100f, top = 200f, scaleX = 0.81f, scaleY = 0.81f)),
      m2,
    )
    assertNotEquals(GlassTransformKey.fromMatrixValues(m1), GlassTransformKey.fromMatrixValues(m2))
  }

  @Test
  fun transformAwareSlicePreservesPureTranslationAndBypassesNormalScaledOrRotatedPanels() {
    // Pure translation on a tall card still quantizes with hysteresis.
    val trans = FloatArray(9)
    val invTrans = FloatArray(9)
    composeHierarchyTransform(listOf(GlassViewTransformNode(left = 0f, top = -500f)), trans)
    assertTrue(invertMatrix3x3(trans, invTrans))
    assertTrue(isIdentityLinearTransform(trans))
    val pureSlice = computeTransformAwareViewportSlice(
      viewToWindowMatrix = trans,
      windowToViewMatrix = invTrans,
      viewHeight = 5000,
      screenWidth = 1080,
      screenHeight = 2400,
      bleedPx = 150,
    )
    assertTrue(pureSlice.isSliced)
    assertEquals(0, pureSlice.sliceTop % 128)

    // Scaled or rotated normal panel bypasses slicing so rotated/scaled corners never clip.
    val scaled = FloatArray(9)
    val invScaled = FloatArray(9)
    composeHierarchyTransform(
      listOf(GlassViewTransformNode(left = 100f, top = 300f, scaleX = 0.76f, scaleY = 0.76f, rotationDeg = 8f)),
      scaled,
    )
    assertTrue(invertMatrix3x3(scaled, invScaled))
    assertFalse(isIdentityLinearTransform(scaled))
    val scaledSlice = computeTransformAwareViewportSlice(
      viewToWindowMatrix = scaled,
      windowToViewMatrix = invScaled,
      viewHeight = 3200,
      screenWidth = 1080,
      screenHeight = 2400,
      bleedPx = 150,
    )
    assertFalse(scaledSlice.isSliced)
    assertEquals(0, scaledSlice.sliceTop)
    assertEquals(3200, scaledSlice.sliceHeight)

    // Ultra-tall transformed panel safely inverse-projects within MAX_UNSLICED_TRANSFORM_HEIGHT.
    val tallScaled = FloatArray(9)
    val invTallScaled = FloatArray(9)
    composeHierarchyTransform(
      listOf(GlassViewTransformNode(left = 0f, top = -1000f, scaleX = 0.8f, scaleY = 0.8f)),
      tallScaled,
    )
    assertTrue(invertMatrix3x3(tallScaled, invTallScaled))
    val tallSlice = computeTransformAwareViewportSlice(
      viewToWindowMatrix = tallScaled,
      windowToViewMatrix = invTallScaled,
      viewHeight = 8000,
      screenWidth = 1080,
      screenHeight = 2400,
      bleedPx = 100,
    )
    assertTrue(tallSlice.isSliced)
    assertTrue(tallSlice.sliceHeight <= MAX_UNSLICED_TRANSFORM_HEIGHT)
    assertTrue(tallSlice.sliceTop <= 1250)
    assertTrue(tallSlice.sliceTop + tallSlice.sliceHeight >= 4250)
  }

  @Test
  fun alphaMaterializationCurveQuantizesAndEasesOpticalParamsWithoutDesaturating() {
    assertEquals(0, quantizeGlassAlpha(-0.2f))
    assertEquals(0, quantizeGlassAlpha(0f))
    assertEquals(16, quantizeGlassAlpha(0.25f))
    assertEquals(32, quantizeGlassAlpha(0.5f))
    assertEquals(64, quantizeGlassAlpha(1f))
    assertEquals(64, quantizeGlassAlpha(1.5f))
    assertEquals(64, quantizeGlassAlpha(Float.NaN))

    assertEquals(0f, glassSmoothstep(0f), 0.0001f)
    assertEquals(0.15625f, glassSmoothstep(0.25f), 0.0001f)
    assertEquals(0.5f, glassSmoothstep(0.5f), 0.0001f)
    assertEquals(0.84375f, glassSmoothstep(0.75f), 0.0001f)
    assertEquals(1f, glassSmoothstep(1f), 0.0001f)

    // Monotonic across all 64 quantization steps.
    var prev = -1f
    for (step in 0..GLASS_ALPHA_QUANTUM_STEPS) {
      val value = glassSmoothstep(step / GLASS_ALPHA_QUANTUM_STEPS.toFloat())
      assertTrue(value >= prev)
      prev = value
    }

    val base = GlassMaterial(
      frost = 16f,
      bend = 0.32f,
      dispersion = 0.4f,
      rim = 0.24f,
      shine = 0.16f,
      saturation = 1.4f,
      tint = 0.40f,
      reach = 2.5f,
    )

    // Full opacity is exact identity.
    assertEquals(base, materializeGlassMaterial(base, 1f))

    // Zero opacity drops optical distortion to zero and keeps neutral saturation 1.0 (not grayscale).
    val atZero = materializeGlassMaterial(base, 0f)
    assertEquals(0f, atZero.frost, 0.0001f)
    assertEquals(0f, atZero.bend, 0.0001f)
    assertEquals(0f, atZero.dispersion, 0.0001f)
    assertEquals(0f, atZero.rim, 0.0001f)
    assertEquals(0f, atZero.shine, 0.0001f)
    assertEquals(1f, atZero.saturation, 0.0001f)
    assertEquals(0f, atZero.tint, 0.0001f)
    assertEquals(base.reach, atZero.reach, 0.0001f)
    assertFalse(shouldUseAgslLens(atZero))

    // At alpha = 0.25, optical properties use smoothstep (0.15625) while tint scales linearly (0.25).
    val atQuarter = materializeGlassMaterial(base, 0.25f)
    val e25 = 0.15625f
    assertEquals(base.frost * e25, atQuarter.frost, 0.0001f)
    assertEquals(base.bend * e25, atQuarter.bend, 0.0001f)
    assertEquals(base.dispersion * e25, atQuarter.dispersion, 0.0001f)
    assertEquals(base.rim * e25, atQuarter.rim, 0.0001f)
    assertEquals(base.shine * e25, atQuarter.shine, 0.0001f)
    assertEquals(1f + (base.saturation - 1f) * e25, atQuarter.saturation, 0.0001f)
    assertEquals(base.tint * 0.25f, atQuarter.tint, 0.0001f)
    assertTrue(shouldUseAgslLens(atQuarter))

    // Zero bend with active shine or saturation still uses AGSL lens on Android 13+.
    assertTrue(shouldUseAgslLens(base.copy(bend = 0f, shine = 0.12f, saturation = 1f)))
    assertTrue(shouldUseAgslLens(base.copy(bend = 0f, shine = 0f, saturation = 1.3f)))
  }

  @Test
  fun backdropChannelAliasesAndDrawOrderScopeSelectionWorkTruthfully() {
    assertEquals(GlassBackdropChannel.BENEATH, GlassBackdropChannel.fromKey("beneath"))
    assertEquals(GlassBackdropChannel.CONTENT, GlassBackdropChannel.fromKey("content"))
    assertEquals(GlassBackdropChannel.WALLPAPER, GlassBackdropChannel.fromKey("wallpaper"))
    assertEquals(GlassBackdropChannel.NONE, GlassBackdropChannel.fromKey("none"))
    assertEquals(GlassBackdropChannel.NONE, GlassBackdropChannel.fromKey(null))
    assertTrue(GlassBackdropChannel.BENEATH.samplesContent)
    assertTrue(GlassBackdropChannel.CONTENT.samplesContent)
    assertFalse(GlassBackdropChannel.WALLPAPER.samplesContent)
    assertFalse(GlassBackdropChannel.NONE.samplesContent)
    assertEquals(T3GlassBackdropRegistry.content, T3GlassBackdropRegistry.slotFor(GlassBackdropChannel.BENEATH))
    assertEquals(T3GlassBackdropRegistry.content, T3GlassBackdropRegistry.slotFor(GlassBackdropChannel.CONTENT))
    assertEquals(T3GlassBackdropRegistry.wallpaper, T3GlassBackdropRegistry.slotFor(GlassBackdropChannel.WALLPAPER))
    assertEquals(null, T3GlassBackdropRegistry.slotFor(GlassBackdropChannel.NONE))

    // Painter's order respects ascending Z with child-index tie-breaking.
    assertArrayEquals(intArrayOf(0, 1, 2), resolveChildDrawingOrder(3) { 0f })
    assertArrayEquals(intArrayOf(1, 2, 0), resolveChildDrawingOrder(3) { idx -> if (idx == 0) 10f else 0f })

    class TreeNode(val z: Float = 0f) {
      var parent: TreeNode? = null
      val children = mutableListOf<TreeNode>()
      fun add(child: TreeNode): TreeNode {
        child.parent = this
        children.add(child)
        return child
      }
    }

    fun drawPos(parent: TreeNode, child: TreeNode): Int {
      val order = resolveChildDrawingOrder(parent.children.size) { parent.children[it].z }
      for (pos in order.indices) {
        if (parent.children[order[pos]] === child) return pos
      }
      return -1
    }

    fun compareOrder(a: TreeNode, b: TreeNode): Int =
      compareNodeDrawOrder(a, b, parentOf = { it.parent }, childDrawingPosition = ::drawPos)

    val root = TreeNode()
    val scopeBottom = root.add(TreeNode())
    val scopeMid = root.add(TreeNode())
    val menu = root.add(TreeNode())
    val scopeInsideMenu = menu.add(TreeNode())
    val scopeAboveMenu = root.add(TreeNode())

    assertTrue(compareOrder(scopeBottom, menu) < 0)
    assertTrue(compareOrder(scopeAboveMenu, menu) > 0)
    assertEquals(0, compareOrder(menu, scopeInsideMenu))

    // Menu samples only scopes below it, in bottom-to-top painter's order, never its own subtree or scopes above it.
    val selected = sampleableContentScopes(
      scopes = listOf(scopeMid, scopeAboveMenu, scopeInsideMenu, scopeBottom),
      containsConsumer = { hasAncestorNode(menu, it) { n -> n.parent } },
      isAncestorScope = { anc, sc -> hasAncestorNode(sc, anc) { n -> n.parent } },
      canDraw = { true },
      isConsumerAncestorOfScope = { hasAncestorNode(it, menu) { n -> n.parent } },
      isDrawnAfterConsumer = { compareOrder(it, menu) > 0 },
      drawOrderComparator = Comparator { a, b -> compareOrder(a, b) },
    )
    assertEquals(listOf(scopeBottom, scopeMid), selected)
  }

  @Test
  fun cornerRadiiResolutionPrefersLiveStyleAndClampsToHalfMinEdge() {
    // Explicit uniform prop fallback when no live style is present.
    val uniform = resolveGlassCornerRadiiPx(
      widthPx = 300f,
      heightPx = 120f,
      density = 2f,
      fallbackCornerDp = 24f,
      propTopLeftDp = null,
      propTopRightDp = null,
      propBottomRightDp = null,
      propBottomLeftDp = null,
    )
    assertEquals(GlassCornerRadiiPx(48f, 48f, 48f, 48f), uniform)

    // Live style overrides per-corner without React re-render and clamps to half min(w, h).
    val animated = resolveGlassCornerRadiiPx(
      widthPx = 100f,
      heightPx = 80f,
      density = 2f,
      fallbackCornerDp = 24f,
      propTopLeftDp = 28f,
      propTopRightDp = 28f,
      propBottomRightDp = 0f,
      propBottomLeftDp = 0f,
      styleTopLeftDp = 30f, // 60px -> clamped to 40px
      styleTopRightDp = 18f, // 36px
      styleBottomRightDp = null, // falls back to prop 0dp
      styleBottomLeftDp = 10f, // 20px
    )
    assertEquals(GlassCornerRadiiPx(40f, 36f, 0f, 20f), animated)

    // When animatedProps updates cornerRadius, preferPropOverStyle wins over static style.borderRadius.
    val fromAnimatedProp = resolveGlassCornerRadiiPx(
      widthPx = 200f,
      heightPx = 100f,
      density = 2f,
      fallbackCornerDp = 14f,
      propTopLeftDp = null,
      propTopRightDp = null,
      propBottomRightDp = null,
      propBottomLeftDp = null,
      styleTopLeftDp = 24f,
      styleTopRightDp = 24f,
      styleBottomRightDp = 24f,
      styleBottomLeftDp = 24f,
      preferPropOverStyle = true,
    )
    assertEquals(GlassCornerRadiiPx(28f, 28f, 28f, 28f), fromAnimatedProp)
  }

  @Test
  fun cornerRadiusTrackerLetsMostRecentPropOrStyleAnimationWin() {
    val tracker = GlassCornerRadiusTracker(24f)

    // Initial mount: prop initializes to 24dp, style has 20dp -> style wins on mount.
    tracker.onPropUniformCornerRadius(24f)
    tracker.observeStyleRadii(20f, 20f, 20f, 20f)
    assertFalse(tracker.preferPropOverStyle)

    // Reanimated animatedProps drives cornerRadius -> 14dp while static style stays 20dp.
    tracker.onPropUniformCornerRadius(14f)
    assertTrue(tracker.preferPropOverStyle)
    tracker.observeStyleRadii(20f, 20f, 20f, 20f)
    assertTrue(tracker.preferPropOverStyle)

    // Subsequent animatedStyle updates borderRadius -> 18dp -> live style takes priority.
    tracker.observeStyleRadii(18f, 18f, 18f, 18f)
    assertFalse(tracker.preferPropOverStyle)

    // Next animatedProps tick drives cornerRadius -> 22dp -> prop takes priority again.
    tracker.onPropUniformCornerRadius(22f)
    assertTrue(tracker.preferPropOverStyle)

    // Non-finite values are ignored without flipping priority.
    tracker.observeStyleRadii(16f, 16f, 16f, 16f)
    assertFalse(tracker.preferPropOverStyle)
    tracker.onPropUniformCornerRadius(Float.NaN)
    assertFalse(tracker.preferPropOverStyle)
  }

  @Test
  fun sampledScopesVersionAndSnapshotNotificationGuardPreventInScopeRepaintLoops() {
    // Empty sampleable scopes always yield -1L so unrelated scope publishes never look dirty.
    assertEquals(-1L, computeSampledScopesVersion(emptyList()))
    val v1 = computeSampledScopesVersion(listOf(1L))
    val v2 = computeSampledScopesVersion(listOf(2L))
    assertNotEquals(-1L, v1)
    assertNotEquals(v1, v2)

    // External overlapping consumer in the same window drawn after the scope gets notified.
    assertTrue(
      shouldNotifyScopeSnapshotConsumer(
        visible = true,
        needsScopeSnapshot = true,
        sameWindow = true,
        consumerInsideScope = false,
        scopeInsideConsumer = false,
        scopeDrawnAfterConsumer = false,
        boundsOverlap = true,
      ),
    )
    // A consumer inside the publishing scope must never be asynchronously notified by its own scope.
    assertFalse(
      shouldNotifyScopeSnapshotConsumer(
        visible = true,
        needsScopeSnapshot = true,
        sameWindow = true,
        consumerInsideScope = true,
        scopeInsideConsumer = false,
        scopeDrawnAfterConsumer = false,
        boundsOverlap = true,
      ),
    )
    // A scope drawn after the consumer, in another window, or non-overlapping must never notify it.
    assertFalse(
      shouldNotifyScopeSnapshotConsumer(
        visible = true,
        needsScopeSnapshot = true,
        sameWindow = true,
        consumerInsideScope = false,
        scopeInsideConsumer = false,
        scopeDrawnAfterConsumer = true,
        boundsOverlap = true,
      ),
    )
    assertFalse(
      shouldNotifyScopeSnapshotConsumer(
        visible = true,
        needsScopeSnapshot = true,
        sameWindow = false,
        consumerInsideScope = false,
        scopeInsideConsumer = false,
        scopeDrawnAfterConsumer = false,
        boundsOverlap = true,
      ),
    )
    assertFalse(
      shouldNotifyScopeSnapshotConsumer(
        visible = true,
        needsScopeSnapshot = true,
        sameWindow = true,
        consumerInsideScope = false,
        scopeInsideConsumer = false,
        scopeDrawnAfterConsumer = false,
        boundsOverlap = false,
      ),
    )
  }
}
