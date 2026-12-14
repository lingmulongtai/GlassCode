package expo.modules.t3androidwidgets

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WidgetLayoutAndConfigTest {
  private val context: Context
    get() = RuntimeEnvironment.getApplication()

  @Test
  fun classifiesOneUiAndStockCellDimensions() {
    assertEquals(WidgetSizeBucket.MICRO, WidgetLayoutClassifier.classifySize(64f, 64f))
    assertEquals(WidgetSizeBucket.STRIP_COMPACT, WidgetLayoutClassifier.classifySize(150f, 64f))
    assertEquals(WidgetSizeBucket.STRIP_WIDE, WidgetLayoutClassifier.classifySize(310f, 70f))
    assertEquals(WidgetSizeBucket.COMPACT_SQUARE, WidgetLayoutClassifier.classifySize(150f, 150f))
    assertEquals(WidgetSizeBucket.MEDIUM, WidgetLayoutClassifier.classifySize(240f, 150f))
    assertEquals(WidgetSizeBucket.MEDIUM, WidgetLayoutClassifier.classifySize(320f, 162f))
    assertEquals(WidgetSizeBucket.EXPANDED, WidgetLayoutClassifier.classifySize(320f, 250f))
    assertEquals(WidgetSizeBucket.EXPANDED, WidgetLayoutClassifier.classifySize(320f, 340f))
  }

  @Test
  fun computesTightMetricsAcrossBuckets() {
    val micro = WidgetLayoutClassifier.computeMetrics(64f, 64f, "regular", showHeader = true)
    assertFalse(micro.showHeaderAllowed)
    assertEquals(1, micro.maxUsageProviders)
    assertEquals(1, micro.maxAgentRows)

    val expanded = WidgetLayoutClassifier.computeMetrics(320f, 320f, "compact", showHeader = true, requestedMaxRows = 6)
    assertTrue(expanded.showHeaderAllowed)
    assertTrue(expanded.twoColumnUsage)
    assertTrue(expanded.maxAgentRows in 4..6)

    val pixel4x2 = WidgetLayoutClassifier.computeMetrics(360f, 224f, "regular", showHeader = true, requestedMaxRows = 6, fontScale = 1f)
    assertTrue(pixel4x2.maxAgentRows <= 3)
    val pixel4x2LargeFont = WidgetLayoutClassifier.computeMetrics(360f, 224f, "regular", showHeader = true, requestedMaxRows = 6, fontScale = 1.25f)
    assertTrue(pixel4x2LargeFont.maxAgentRows <= pixel4x2.maxAgentRows)
  }

  @Test
  fun configRoundTripsAndClampsCorruptValues() {
    val malformed = """
      {
        "version": 1,
        "kind": "usage",
        "look": {
          "stylePreset": "unknownPreset",
          "cornerMode": "custom",
          "cornerRadiusDp": 999,
          "backgroundOpacity": -50,
          "backgroundColor": "not-a-color",
          "fontScale": 3.5
        },
        "usage": {
          "providerIds": ["claudeAgent", "antigravity", "claudeAgent"],
          "limitKinds": "session",
          "displayStyle": "rings",
          "valueMode": "used"
        }
      }
    """.trimIndent()
    val parsed = WidgetInstanceConfig.fromJson(malformed, WidgetKind.AGENTS)
    assertEquals(WidgetKind.USAGE, parsed.kind)
    assertEquals("liquidGlass", parsed.look.stylePreset)
    assertEquals(36, parsed.look.cornerRadiusDp)
    assertEquals(0, parsed.look.backgroundOpacity)
    assertEquals("#141C2E", parsed.look.backgroundColor)
    assertEquals(1.25f, parsed.look.fontScale, 0.001f)
    assertEquals(listOf("claudeAgent", "antigravity"), parsed.usage.providerIds)
    assertEquals("rings", parsed.usage.displayStyle)
    assertEquals("used", parsed.usage.valueMode)

    val roundTripped = WidgetInstanceConfig.fromJson(parsed.toJsonString(), WidgetKind.USAGE)
    assertEquals(parsed, roundTripped)
  }

  @Test
  fun perInstanceConfigsStayIsolatedInWidgetStore() {
    val savedA = WidgetStore.saveWidgetConfig(
      context,
      101,
      """{"kind":"usage","look":{"stylePreset":"transparent","backgroundOpacity":15},"usage":{"displayStyle":"rings"}}""",
      WidgetKind.USAGE,
    )
    val savedB = WidgetStore.saveWidgetConfig(
      context,
      202,
      """{"kind":"usage","look":{"stylePreset":"solid","backgroundOpacity":100},"usage":{"displayStyle":"compact"}}""",
      WidgetKind.USAGE,
    )
    assertEquals(15, WidgetStore.getWidgetConfig(context, 101, WidgetKind.USAGE).look.backgroundOpacity)
    assertEquals("rings", WidgetStore.getWidgetConfig(context, 101, WidgetKind.USAGE).usage.displayStyle)
    assertEquals(100, WidgetStore.getWidgetConfig(context, 202, WidgetKind.USAGE).look.backgroundOpacity)
    assertEquals("compact", WidgetStore.getWidgetConfig(context, 202, WidgetKind.USAGE).usage.displayStyle)
    assertEquals(savedA, WidgetStore.getWidgetConfig(context, 101, WidgetKind.USAGE))
    assertEquals(savedB, WidgetStore.getWidgetConfig(context, 202, WidgetKind.USAGE))

    WidgetStore.resetWidgetConfig(context, 101, WidgetKind.USAGE)
    assertEquals("liquidGlass", WidgetStore.getWidgetConfig(context, 101, WidgetKind.USAGE).look.stylePreset)
    assertEquals("solid", WidgetStore.getWidgetConfig(context, 202, WidgetKind.USAGE).look.stylePreset)
  }

  @Test
  fun filtersAndSortsAgentRowsByConfigAndStaleness() {
    val rows = listOf(
      AgentRowSnapshot("1", "env-a", "Workstation", "t1", "env-a:App", "App", "Done task", "completed", "Done", "claude-4", "claudeAgent", 2_000L, "1m", "", ""),
      AgentRowSnapshot("2", "env-a", "Workstation", "t2", "env-a:App", "App", "Needs input", "waiting_for_input", "Needs input", "gemini-4", "antigravity", 1_000L, "2m", "", ""),
      AgentRowSnapshot("3", "env-b", "Mac", "t3", "env-b:Web", "Web", "Working", "running", "Working", "claude-4", "claudeAgent", 3_000L, "now", "", ""),
    )

    val byPriority = WidgetLayoutClassifier.selectAgentRows(
      rows = rows,
      config = AgentContentConfig(sortOrder = "priority", maxRows = 4),
      staleAt = 10_000L,
      nowMs = 5_000L,
      outOfDateLabel = "Out of date",
    )
    assertEquals(listOf("2", "3", "1"), byPriority.map { it.id })

    val filteredEnv = WidgetLayoutClassifier.selectAgentRows(
      rows = rows,
      config = AgentContentConfig(
        environmentIds = listOf("env-a"),
        states = AgentStateFilters(working = true, waiting = true, needsInput = true, done = false, error = true),
      ),
      staleAt = 10_000L,
      nowMs = 5_000L,
      outOfDateLabel = "Out of date",
    )
    assertEquals(listOf("2"), filteredEnv.map { it.id })

    // When stale, running rows keep appearing with outOfDate status instead of disappearing.
    val staleRows = WidgetLayoutClassifier.selectAgentRows(
      rows = rows,
      config = AgentContentConfig(),
      staleAt = 4_000L,
      nowMs = 5_000L,
      outOfDateLabel = "Out of date",
    )
    val row3 = staleRows.first { it.id == "3" }
    assertEquals("stale", row3.phase)
    assertEquals("Out of date", row3.status)
  }

  @Test
  fun selectsMultiProviderUsageWindowsIncludingAntigravity() {
    val providers = listOf(
      UsageProviderSnapshot(
        driver = "claudeAgent",
        name = "Claude",
        colorLight = "#D97757",
        colorDark = "#E89275",
        detail = "",
        windows = listOf(
          UsageWindowSnapshot("weekly", "Weekly", 80, "in 3d", emptyList()),
          UsageWindowSnapshot("session", "Session", 45, "in 2h", emptyList()),
        ),
        expiresAt = 100L,
        totalWindows = 2,
      ),
      UsageProviderSnapshot(
        driver = "antigravity",
        name = "Antigravity",
        colorLight = "#38BDF8",
        colorDark = "#7DD3FC",
        detail = "",
        windows = listOf(UsageWindowSnapshot("session", "Session", 92, "in 4h", emptyList())),
        expiresAt = 100L,
        totalWindows = 1,
      ),
    )

    val all = WidgetLayoutClassifier.selectUsageProviders(providers, UsageContentConfig())
    assertEquals(listOf("claudeAgent", "antigravity"), all.map { it.driver })
    assertEquals(listOf("session", "weekly"), all[0].windows.map { it.kind })

    val onlyAntigravity = WidgetLayoutClassifier.selectUsageProviders(
      providers,
      UsageContentConfig(providerIds = listOf("antigravity"), limitKinds = "session"),
    )
    assertEquals(listOf("antigravity"), onlyAntigravity.map { it.driver })
    assertEquals(8, WidgetLayoutClassifier.formatPercentValue(92, "used"))
    assertEquals(92, WidgetLayoutClassifier.formatPercentValue(92, "remaining"))
  }

  @Test
  fun rendersSurfaceRingAndBarBitmapsSafely() {
    val theme = WidgetColors.resolve(context, WidgetLookConfig(stylePreset = "liquidGlass", backgroundOpacity = 74))
    val card = WidgetSurfaceBitmap.renderCardSurface(320f, 162f, theme)
    assertNotNull(card)
    assertTrue(card.width in 64..380)
    assertTrue(card.height in 64..380)

    val ring = WidgetSurfaceBitmap.renderProgressRing(80, 72, 0xFF6E9BFF.toInt(), 0x33FFFFFF)
    assertEquals(80, ring.width)

    val bar = WidgetSurfaceBitmap.renderUsageBar(200, 14, 65, 0xFF38BDF8.toInt(), 0x33FFFFFF, paceLeftFraction = 0.5f)
    assertEquals(200, bar.width)
  }

  @Test
  fun preservesPersistedUsageProvidersWhenEmptyColdStartSnapshotArrives() {
    val populated = """
      {
        "checkedAt": 1700000000000,
        "publishedAt": 1700000000000,
        "url": "glasscode://settings/usage",
        "text": { "usageTitle": "Usage" },
        "providers": [
          {
            "driver": "antigravity",
            "name": "Antigravity",
            "windows": [{ "kind": "session", "label": "Session", "remaining": 88, "reset": "4h" }]
          }
        ]
      }
    """.trimIndent()
    WidgetStore.saveUsageSnapshot(context, populated)

    val emptyColdStart = """
      {
        "checkedAt": 0,
        "publishedAt": 1700000500000,
        "text": { "usageTitle": "使用量" },
        "providers": []
      }
    """.trimIndent()
    WidgetStore.saveUsageSnapshot(context, emptyColdStart)

    val persisted = WidgetStore.getUsageSnapshot(context)
    assertNotNull(persisted)
    assertEquals(1, persisted!!.providers.size)
    assertEquals("Antigravity", persisted.providers[0].name)
    assertEquals("使用量", persisted.text.usageTitle)
    assertEquals(1700000000000L, persisted.publishedAt)
  }
}
