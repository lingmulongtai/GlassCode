package expo.modules.t3nativecontrols

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class T3BackgroundTransferServiceTest {
  @Test
  fun registryTracksSingleAndConcurrentTransfersWithAggregateProgressAndRefCounting() {
    val registry = BackgroundTransferRegistry()
    assertTrue(registry.isEmpty())
    assertNull(registry.summarize())

    assertTrue(registry.begin("t-1", "report.pdf", titleOverride = null, cancelLabel = "Cancel"))
    assertEquals(1, registry.size())
    assertTrue(registry.contains("t-1"))

    val initial = registry.summarize()
    assertNotNull(initial)
    assertEquals("Downloading report.pdf", initial!!.title)
    assertTrue(initial.indeterminate)
    assertEquals("t-1", initial.singleTransferId)

    assertTrue(registry.update("t-1", 512L * 1024L, 1024L * 1024L))
    assertFalse(registry.update("t-1", 512L * 1024L, 1024L * 1024L))
    val half = registry.summarize()!!
    assertFalse(half.indeterminate)
    assertEquals(50, half.percent)
    assertEquals("512.0 KB / 1.0 MB \u00B7 50%", half.subtitle)

    // Starting a second transfer transitions to aggregate multi-file summary.
    assertFalse(registry.begin("t-2", "deck.pptx", titleOverride = null, cancelLabel = "Cancel"))
    assertEquals(2, registry.size())
    val multiIndeterminate = registry.summarize()!!
    assertEquals("Downloading 2 files\u2026", multiIndeterminate.title)
    assertTrue(multiIndeterminate.indeterminate)
    assertNull(multiIndeterminate.singleTransferId)

    registry.update("t-2", 256L * 1024L, 1024L * 1024L)
    val multiDeterminate = registry.summarize()!!
    assertEquals("Downloading 2 files\u2026", multiDeterminate.title)
    assertFalse(multiDeterminate.indeterminate)
    assertEquals(37, multiDeterminate.percent)

    // Finishing the first drops back to single-transfer summary until the last finishes.
    val removedFirst = registry.finish("t-1")
    assertNotNull(removedFirst)
    assertEquals(1, registry.size())
    val remaining = registry.summarize()!!
    assertEquals("Downloading deck.pptx", remaining.title)
    assertEquals("t-2", remaining.singleTransferId)
    assertEquals(25, remaining.percent)

    registry.finish("t-2")
    assertTrue(registry.isEmpty())
    assertNull(registry.summarize())
  }

  @Test
  fun registryIncludesFileNameInSubtitleWhenTitleOverrideOmitsIt() {
    val registry = BackgroundTransferRegistry()
    registry.begin("t-custom", "archive.zip", titleOverride = "Saving to Downloads\u2026")
    val starting = registry.summarize()!!
    assertEquals("Saving to Downloads\u2026", starting.title)
    assertEquals("archive.zip", starting.subtitle)

    registry.update("t-custom", 2L * 1024L * 1024L, 4L * 1024L * 1024L)
    val midway = registry.summarize()!!
    assertEquals("Saving to Downloads\u2026", midway.title)
    assertEquals("archive.zip \u00B7 2.0 MB / 4.0 MB \u00B7 50%", midway.subtitle)
  }

  @Test
  fun notificationThrottleEnforces750MsIntervalAndAllowsForcedUpdates() {
    var now = 1_000L
    val throttle = BackgroundTransferNotificationThrottle(minIntervalMs = 750L, clockMillis = { now })
    val first = BackgroundTransferNotificationSummary(
      activeCount = 1,
      title = "Downloading file.bin",
      subtitle = "10.0 KB / 100.0 KB \u00B7 10%",
      percent = 10,
      indeterminate = false,
      singleTransferId = "t-1",
      cancelLabel = "Cancel",
    )
    val second = first.copy(subtitle = "20.0 KB / 100.0 KB \u00B7 20%", percent = 20)

    assertTrue(throttle.shouldPost(first))
    now += 300L
    assertFalse(throttle.shouldPost(second))
    assertTrue(throttle.shouldPost(second, force = true))
    now += 1_000L
    assertFalse(throttle.shouldPost(second))
    assertTrue(throttle.shouldPost(second.copy(percent = 30, subtitle = "30.0 KB / 100.0 KB \u00B7 30%")))

    throttle.reset()
    assertTrue(throttle.shouldPost(first))
  }

  @Test
  fun completionNotificationIdsStayDistinctFromReservedOngoingIds() {
    val reservedIds = setOf(73001, 73002, 73101, 73102, 73201, 73202, 73301)
    val samples = listOf("a", "b", "dl-1234", "transfer-uuid-0001", "transfer-uuid-0002")
    for (id in samples) {
      val notifId = T3BackgroundTransferService.completionNotificationId(id)
      assertTrue(notifId >= T3BackgroundTransferService.COMPLETION_NOTIFICATION_ID_BASE)
      assertFalse(reservedIds.contains(notifId))
      assertEquals("glasscode-download:$id", T3BackgroundTransferService.completionNotificationTag(id))
    }
  }
}
