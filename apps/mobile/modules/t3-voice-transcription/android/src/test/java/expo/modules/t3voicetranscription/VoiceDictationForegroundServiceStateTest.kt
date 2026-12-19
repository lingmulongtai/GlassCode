package expo.modules.t3voicetranscription

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VoiceDictationForegroundServiceStateTest {
  @Test
  fun resolvesForegroundServiceTypesAcrossAndroidApiLevels() {
    // Below API 30: no typed foreground service flags.
    assertEquals(0, resolveVoiceForegroundServiceType(29, VoiceSlotMode.RECORDING, false))
    assertEquals(0, resolveVoiceForegroundServiceType(29, VoiceSlotMode.PROCESSING, true))
    assertEquals(0, resolveMinimalPromoteForegroundServiceType(29))

    // API 30-33: microphone alone for recording unless model download also needs dataSync.
    assertEquals(
      VOICE_FGS_TYPE_MICROPHONE,
      resolveVoiceForegroundServiceType(31, VoiceSlotMode.RECORDING, false),
    )
    assertEquals(
      VOICE_FGS_TYPE_MICROPHONE or VOICE_FGS_TYPE_DATA_SYNC,
      resolveVoiceForegroundServiceType(31, VoiceSlotMode.RECORDING, true),
    )
    assertEquals(
      VOICE_FGS_TYPE_DATA_SYNC,
      resolveVoiceForegroundServiceType(31, VoiceSlotMode.PROCESSING, false),
    )
    assertEquals(
      VOICE_FGS_TYPE_DATA_SYNC,
      resolveVoiceForegroundServiceType(31, null, true),
    )
    assertEquals(0, resolveVoiceForegroundServiceType(31, null, false))
    assertEquals(VOICE_FGS_TYPE_DATA_SYNC, resolveMinimalPromoteForegroundServiceType(31))

    // API 34+: recording includes MICROPHONE | DATA_SYNC so background stop downgrades cleanly to DATA_SYNC.
    for (sdk in listOf(34, 35, 36)) {
      assertEquals(
        VOICE_FGS_TYPE_MICROPHONE or VOICE_FGS_TYPE_DATA_SYNC,
        resolveVoiceForegroundServiceType(sdk, VoiceSlotMode.RECORDING, false),
      )
      assertEquals(
        VOICE_FGS_TYPE_MICROPHONE or VOICE_FGS_TYPE_DATA_SYNC,
        resolveVoiceForegroundServiceType(sdk, VoiceSlotMode.RECORDING, true),
      )
      assertEquals(
        VOICE_FGS_TYPE_DATA_SYNC,
        resolveVoiceForegroundServiceType(sdk, VoiceSlotMode.PROCESSING, false),
      )
      assertEquals(
        VOICE_FGS_TYPE_DATA_SYNC,
        resolveVoiceForegroundServiceType(sdk, VoiceSlotMode.PROCESSING, true),
      )
      assertEquals(
        VOICE_FGS_TYPE_DATA_SYNC,
        resolveVoiceForegroundServiceType(sdk, null, true),
      )
      assertEquals(0, resolveVoiceForegroundServiceType(sdk, null, false))
      assertEquals(VOICE_FGS_TYPE_DATA_SYNC, resolveMinimalPromoteForegroundServiceType(sdk))
    }
  }

  @Test
  fun refCountsIndependentVoiceAndModelDownloadSlotsWithoutClobbering() {
    val state = VoiceBackgroundServiceState()
    assertFalse(state.isAnyActive)
    assertNull(state.computePresentation())

    // Start voice recording.
    state.startVoice(
      mode = VoiceSlotMode.RECORDING,
      title = "Recording voice input",
      subtitle = "Main thread",
      channelName = "Voice dictation",
      stopLabel = "Stop",
    )
    assertTrue(state.isAnyActive)
    assertEquals(
      VOICE_FGS_TYPE_MICROPHONE or VOICE_FGS_TYPE_DATA_SYNC,
      state.foregroundServiceType(35),
    )
    val recordingView = state.computePresentation()
    assertNotNull(recordingView)
    assertEquals("Recording voice input", recordingView!!.title)
    assertEquals("Main thread", recordingView.subtitle)
    assertFalse(recordingView.showProgress)
    assertEquals(VoiceNotificationActionKind.StopVoice("Stop"), recordingView.action)

    // Start a model download alongside recording — recording keeps notification priority & mic type.
    state.startModelDownload(
      modelId = "cohere-transcribe-2.0-nano-q4",
      title = "Downloading Cohere Transcribe 2 Nano",
      subtitle = "0%",
    )
    state.updateModelDownload(
      modelId = "cohere-transcribe-2.0-nano-q4",
      progressPercent = 42,
      indeterminate = false,
      subtitle = "42%",
    )
    assertEquals(
      VOICE_FGS_TYPE_MICROPHONE or VOICE_FGS_TYPE_DATA_SYNC,
      state.foregroundServiceType(31),
    )
    assertEquals(
      VoiceNotificationActionKind.StopVoice("Stop"),
      state.computePresentation()!!.action,
    )

    // Downgrade voice recording to processing: mic type drops immediately; active model download shows progress.
    assertTrue(state.updateVoice(VoiceSlotMode.PROCESSING, "Transcribing…", "Main thread"))
    assertEquals(VOICE_FGS_TYPE_DATA_SYNC, state.foregroundServiceType(35))
    val processingWithDownload = state.computePresentation()!!
    assertEquals("Downloading Cohere Transcribe 2 Nano", processingWithDownload.title)
    assertTrue(processingWithDownload.showProgress)
    assertEquals(42, processingWithDownload.progressPercent)
    assertEquals(
      VoiceNotificationActionKind.CancelModelDownload("cohere-transcribe-2.0-nano-q4", "Cancel"),
      processingWithDownload.action,
    )

    // Stop voice completely: model download keeps service active.
    assertTrue(state.stopVoice())
    assertTrue(state.isAnyActive)
    assertFalse(state.hasVoiceSlot)
    assertTrue(state.hasModelDownload)
    assertEquals(VOICE_FGS_TYPE_DATA_SYNC, state.foregroundServiceType(35))

    // Updating an inactive voice slot is ignored.
    assertFalse(state.updateVoice(VoiceSlotMode.PROCESSING, "Stale", null))
    assertFalse(state.hasVoiceSlot)

    // Finish model download: now fully idle.
    assertTrue(state.finishModelDownload("cohere-transcribe-2.0-nano-q4"))
    assertFalse(state.isAnyActive)
    assertEquals(0, state.foregroundServiceType(35))
    assertNull(state.computePresentation())
  }

  @Test
  fun tracksMultipleConcurrentModelDownloadsAndVoiceProcessingFallback() {
    val state = VoiceBackgroundServiceState()
    state.startModelDownload("model-a", "Downloading Model A", "10%")
    state.startModelDownload("model-b", "Downloading Model B", "0%")
    assertEquals(2, state.activeModelCount)

    state.updateModelDownload("model-b", 55, false, "55%")
    assertEquals("Downloading Model B", state.computePresentation()!!.title)
    assertEquals(55, state.computePresentation()!!.progressPercent)

    state.finishModelDownload("model-b")
    assertTrue(state.isAnyActive)
    assertEquals(1, state.activeModelCount)
    assertEquals("Downloading Model A", state.computePresentation()!!.title)

    state.startVoice(
      mode = VoiceSlotMode.PROCESSING,
      title = "Cleaning up transcript…",
      subtitle = "Release notes",
      channelName = null,
      stopLabel = null,
    )
    state.finishModelDownload("model-a")
    assertTrue(state.isAnyActive)
    val processingOnly = state.computePresentation()!!
    assertEquals("Cleaning up transcript…", processingOnly.title)
    assertEquals("Release notes", processingOnly.subtitle)
    assertFalse(processingOnly.showProgress)
    assertNull(processingOnly.action)

    state.clearAll()
    assertFalse(state.isAnyActive)
    assertNull(state.computePresentation())
  }

  @Test
  fun throttlesProgressNotificationsAt750msWhileAllowingForcedPhaseUpdates() {
    var nowMs = 1_000L
    val throttle = VoiceNotificationThrottle(minIntervalMs = 750L, clockMillis = { nowMs })

    // Initial update passes immediately.
    assertTrue(throttle.shouldPost(0, "0%"))
    // Rapid updates inside 750ms window are suppressed.
    nowMs += 200L
    assertFalse(throttle.shouldPost(10, "10%"))
    nowMs += 549L
    assertFalse(throttle.shouldPost(20, "20%"))
    // At 750ms elapsed with changed percent, update passes.
    nowMs += 1L
    assertTrue(throttle.shouldPost(20, "20%"))
    // Identical percent+subtitle is suppressed even after 750ms.
    nowMs += 1_000L
    assertFalse(throttle.shouldPost(20, "20%"))
    // Forced update (e.g. Verifying) always passes immediately.
    assertTrue(throttle.shouldPost(100, "Verifying…", force = true))
    // Reset re-arms initial immediate post.
    throttle.reset()
    assertTrue(throttle.shouldPost(0, "0%"))
  }

  @Test
  fun parsesVoiceSlotModesSafely() {
    assertEquals(VoiceSlotMode.RECORDING, parseVoiceSlotMode("recording"))
    assertEquals(VoiceSlotMode.RECORDING, parseVoiceSlotMode(" RECORDING "))
    assertEquals(VoiceSlotMode.PROCESSING, parseVoiceSlotMode("processing"))
    assertEquals(VoiceSlotMode.PROCESSING, parseVoiceSlotMode("unknown"))
  }
}
