package expo.modules.t3mobilehost

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccessibilityTreeFormatterTest {

  @Test
  fun prunesEmptyNonInteractiveContainersWhilePreservingDescendants() {
    val root = RawUiNode(
      className = "android.widget.FrameLayout",
      children = listOf(
        RawUiNode(
          className = "android.widget.LinearLayout",
          children = listOf(
            RawUiNode(
              className = "android.widget.Button",
              text = "Continue",
              clickable = true,
              bounds = BoundsRect(left = 100, top = 200, right = 300, bottom = 260),
              nativeKey = "btn-ref",
            ),
            RawUiNode(
              className = "android.view.View",
              // Empty non-interactive leaf should also be pruned.
            ),
            RawUiNode(
              className = "android.widget.EditText",
              contentDescription = "Search apps",
              editable = true,
              bounds = BoundsRect(left = 20, top = 40, right = 420, bottom = 120),
            ),
          ),
        ),
      ),
    )

    val result = AccessibilityTreeFormatter.formatScreenTree(listOf(root))
    assertFalse(result.truncated)
    assertEquals(2, result.nodes.size)

    val button = result.nodes[0]
    assertEquals("n1", button.id)
    assertEquals("Continue", button.text)
    assertEquals(200, button.centerX)
    assertEquals(230, button.centerY)
    assertEquals(2, button.depth)
    assertEquals("btn-ref", result.nativeKeys["n1"])

    val edit = result.nodes[1]
    assertEquals("n2", edit.id)
    assertNull(edit.text)
    assertEquals("Search apps", edit.contentDescription)
    assertEquals(220, edit.centerX)
    assertEquals(80, edit.centerY)
    assertTrue(edit.editable)
  }

  @Test
  fun alwaysRedactsPasswordTextAndContentDescription() {
    val passwordWithTextAndDesc = RawUiNode(
      className = "android.widget.EditText",
      text = "SuperSecret123!",
      contentDescription = "SuperSecret123! password field",
      editable = true,
      password = true,
      bounds = BoundsRect(0, 0, 500, 100),
    )
    val passwordWithNullTextAndDesc = RawUiNode(
      className = "android.widget.EditText",
      text = null,
      contentDescription = null,
      editable = true,
      password = true,
      bounds = BoundsRect(0, 120, 500, 220),
    )

    val result = AccessibilityTreeFormatter.formatScreenTree(
      listOf(passwordWithTextAndDesc, passwordWithNullTextAndDesc),
    )
    assertEquals(2, result.nodes.size)
    assertEquals("[password]", result.nodes[0].text)
    assertEquals("[password]", result.nodes[0].contentDescription)
    assertTrue(result.nodes[0].password)
    assertEquals("[password]", result.nodes[1].text)
    assertNull(result.nodes[1].contentDescription)
  }

  @Test
  fun respectsMaxNodesAndMaxDepthAndClampsLongText() {
    val longText = "a".repeat(400)
    val longDesc = "b".repeat(350)
    val children = (1..10).map { idx ->
      RawUiNode(
        className = "android.widget.TextView",
        text = if (idx == 1) longText else "Item $idx",
        contentDescription = if (idx == 1) longDesc else null,
        bounds = BoundsRect(0, idx * 50, 200, idx * 50 + 40),
      )
    }

    val limitedNodes = AccessibilityTreeFormatter.formatScreenTree(children, maxNodes = 3, maxDepth = 10)
    assertTrue(limitedNodes.truncated)
    assertEquals(3, limitedNodes.nodes.size)
    assertEquals(AccessibilityTreeFormatter.MAX_TEXT_LENGTH, limitedNodes.nodes[0].text?.length)
    assertEquals(
      AccessibilityTreeFormatter.MAX_TEXT_LENGTH,
      limitedNodes.nodes[0].contentDescription?.length,
    )
    assertEquals("n3", limitedNodes.nodes[2].id)

    val deepLeaf = RawUiNode(className = "android.widget.TextView", text = "Deep")
    val level3 = RawUiNode(className = "android.widget.FrameLayout", text = "L3", children = listOf(deepLeaf))
    val level2 = RawUiNode(className = "android.widget.FrameLayout", text = "L2", children = listOf(level3))
    val level1 = RawUiNode(className = "android.widget.FrameLayout", text = "L1", children = listOf(level2))

    val limitedDepth = AccessibilityTreeFormatter.formatScreenTree(listOf(level1), maxNodes = 50, maxDepth = 2)
    assertTrue(limitedDepth.truncated)
    assertEquals(listOf("L1", "L2", "L3"), limitedDepth.nodes.map { it.text })
  }
}
