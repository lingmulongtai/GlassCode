package expo.modules.t3composereditor

import android.text.Layout
import android.view.View
import android.view.ViewGroup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.floor

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], manifest = Config.NONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComposerContentWidthTest {
  private val editor = SelectionAwareEditText(RuntimeEnvironment.getApplication()).apply {
    layoutParams = ViewGroup.LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.WRAP_CONTENT,
    )
    textSize = 16f
    setPadding(0, 0, 0, 0)
  }

  private fun layoutAt(width: Int): Layout {
    editor.measure(
      View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
      View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED),
    )
    editor.layout(0, 0, width, editor.measuredHeight)
    return editor.layout
  }

  // JS keeps the compact row when the reported width is at most the compact slot's.
  @Test
  fun reportedWidthStillFitsOnOneLine() {
    editor.setText("I know t3 code exposes a websocket")
    val wide = layoutAt(10_000)
    val natural = wide.getLineMax(0)
    assertNotEquals("the draft needs a fractional width", floor(natural), natural)

    val reported = singleLineContentWidth(wide)
    assertEquals(1, layoutAt(reported).lineCount)
  }

  @Test
  fun verticalScrollLockKeepsScrollYAtZeroUntilEnabled() {
    editor.verticalScrollEnabled = false
    editor.scrollTo(0, 120)
    assertEquals(0, editor.scrollY)

    editor.verticalScrollEnabled = true
    editor.scrollTo(0, 120)
    assertEquals(120, editor.scrollY)

    editor.verticalScrollEnabled = false
    assertEquals(0, editor.scrollY)
  }

  @Test
  fun selectionTrackerSuppressesDuplicatePostCommitSelectionAndAllowsRealCaretMoves() {
    val tracker = EmittedComposerSelectionTracker()
    tracker.record("hello", 5, 5)
    assertFalse(tracker.shouldEmitSelectionChange("hello", 5, 5))

    // Real caret move on unchanged text must emit once, then suppress identical repeats.
    assertTrue(tracker.shouldEmitSelectionChange("hello", 2, 2))
    assertFalse(tracker.shouldEmitSelectionChange("hello", 2, 2))

    // Range selection normalization matches start..end regardless of drag direction.
    assertTrue(tracker.shouldEmitSelectionChange("hello", 4, 1))
    assertFalse(tracker.shouldEmitSelectionChange("hello", 1, 4))

    // Controlled update updates the baseline so follow-up echoes are suppressed.
    tracker.record("world", 5, 5)
    assertFalse(tracker.shouldEmitSelectionChange("world", 5, 5))
  }

  @Test
  fun chipSpansMatchTokensDetectsUnchangedAndShiftedChipsWithoutRedraw() {
    val mention = ComposerToken(
      type = "mention",
      source = "@app.ts",
      label = "app.ts",
      detail = "",
      accent = "#3b82f6",
      iconUri = "",
      tintsIcon = false,
      start = 3,
      end = 10,
    )
    val shiftedMention = mention.copy(start = 5, end = 12)
    assertTrue(
      chipSpansMatchTokens(
        rendered = listOf(RenderedChipSpanSnapshot(token = mention, start = 5, end = 12)),
        expected = listOf(shiftedMention),
      ),
    )
    assertFalse(
      chipSpansMatchTokens(
        rendered = listOf(RenderedChipSpanSnapshot(token = mention, start = 3, end = 10)),
        expected = listOf(shiftedMention),
      ),
    )
    assertFalse(
      chipSpansMatchTokens(
        rendered = listOf(RenderedChipSpanSnapshot(token = mention, start = 3, end = 10)),
        expected = listOf(mention.copy(label = "renamed.ts")),
      ),
    )
    assertFalse(
      chipSpansMatchTokens(
        rendered = emptyList(),
        expected = listOf(mention),
      ),
    )
  }
}
