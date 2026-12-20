package expo.modules.t3androidwidgets

import android.content.Context
import android.content.Intent
import android.graphics.Color
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class HomeWidgetTest {
  private val context: Context
    get() = RuntimeEnvironment.getApplication()

  @Test
  fun paletteAttenuatesSecondaryWhenMatchingForeground() {
    val darkTheme = JSONObject(
      """
      {
        "mode": "dark",
        "dark": {
          "background": "#182033",
          "foreground": "#FFFFFF",
          "secondary": "#FFFFFF",
          "danger": "#FF8A84"
        }
      }
      """.trimIndent(),
    )
    val darkPalette = HomeWidgetProvider.Palette.from(context, darkTheme)
    assertTrue(darkPalette.isDark)
    assertEquals(Color.parseColor("#FFFFFF"), darkPalette.foreground)
    assertNotEquals(darkPalette.foreground, darkPalette.secondary)
    assertEquals(180, Color.alpha(darkPalette.secondary))

    val lightTheme = JSONObject(
      """
      {
        "mode": "light",
        "light": {
          "background": "#FFFFFF",
          "foreground": "#000000",
          "secondary": "#000000",
          "danger": "#A82018"
        }
      }
      """.trimIndent(),
    )
    val lightPalette = HomeWidgetProvider.Palette.from(context, lightTheme)
    assertNotEquals(lightPalette.foreground, lightPalette.secondary)
    assertEquals(180, Color.alpha(lightPalette.secondary))
  }

  @Test
  fun parseSafeHttpsUriRejectsMalformedAndNonHttpsUrls() {
    val valid = HomeWidgetProvider.parseSafeHttpsUri("https://github.com/org/repo/pull/42")
    assertNotNull(valid)
    assertEquals("https", valid?.scheme)
    assertEquals("github.com", valid?.host)

    assertNull(HomeWidgetProvider.parseSafeHttpsUri("http://example.com"))
    assertNull(HomeWidgetProvider.parseSafeHttpsUri("https://"))
    assertNull(HomeWidgetProvider.parseSafeHttpsUri("https:///no-host"))
    assertNull(HomeWidgetProvider.parseSafeHttpsUri("https://example.com/has space"))
    assertNull(HomeWidgetProvider.parseSafeHttpsUri("javascript:alert(1)"))
    assertNull(HomeWidgetProvider.parseSafeHttpsUri(""))
  }

  @Test
  fun editReceiverIgnoresInvalidActionOrMissingItemWithoutBumpingRev() {
    HomeWidgetStore.consumeEdits(context)
    HomeWidgetStore.updateEdits(context) { edits ->
      edits.put("env-a/w1", JSONObject().put("rev", 5L))
    }

    val receiver = HomeWidgetEditReceiver()
    receiver.onReceive(
      context,
      Intent("expo.modules.t3androidwidgets.UNKNOWN_ACTION")
        .putExtra("key", "env-a/w1")
        .putExtra("element", 0)
        .putExtra("name", "Ship"),
    )
    receiver.onReceive(
      context,
      Intent("expo.modules.t3androidwidgets.HOME_WIDGET_TOGGLE")
        .putExtra("key", "env-a/w1")
        .putExtra("element", 0)
        .putExtra("name", "Ship"),
    )

    val stored = HomeWidgetStore.readEdits(context).optJSONObject("env-a/w1")
    assertNotNull(stored)
    assertEquals(5L, stored?.optLong("rev"))
  }

  @Test
  fun actionBusQueuesBeforeListenerAttachesAndFlushesOnceSubscribed() {
    HomeWidgetActionBus.setListener(null)
    HomeWidgetActionBus.consumePending()

    HomeWidgetActionBus.emit("""{"action":"runScheduledTask","environmentId":"env-a","taskId":"t1"}""")
    val received = mutableListOf<String>()
    HomeWidgetActionBus.setListener { envelope -> received.add(envelope) }
    assertEquals(1, received.size)
    assertTrue(HomeWidgetActionBus.consumePending().isEmpty())

    HomeWidgetActionBus.setListener(null)
  }
}
