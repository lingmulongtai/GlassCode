import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { mSource } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import {
  resolvePendingDictationSend,
  resolveVoiceComposerPresentation,
} from "./voiceInputPresentation";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const PREPARING_STATE: VoiceInputState = { phase: "preparing", error: null, errorAction: null };
const RECORDING_STATE: VoiceInputState = { phase: "recording", error: null, errorAction: null };
const TRANSCRIBING_STATE: VoiceInputState = {
  phase: "transcribing",
  error: null,
  errorAction: null,
};
const POST_PROCESSING_STATE: VoiceInputState = {
  phase: "post-processing",
  error: null,
  errorAction: null,
};
const ERROR_STATE: VoiceInputState = {
  phase: "error",
  error: "Microphone permission denied",
  errorAction: "settings",
  errorCode: "microphone-blocked",
};

describe("resolveVoiceComposerPresentation", () => {
  it("resolves idle, error, and preparing phases", () => {
    expect(resolveVoiceComposerPresentation(IDLE_STATE, mSource)).toEqual({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: null,
      statusLabel: null,
      confirmationEnabled: false,
    });

    expect(resolveVoiceComposerPresentation(ERROR_STATE, mSource)).toEqual({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: "error",
      statusLabel: "Microphone permission denied",
      confirmationEnabled: false,
    });

    expect(resolveVoiceComposerPresentation(PREPARING_STATE, mSource)).toEqual({
      leadingAction: "cancel",
      trailingAction: "confirm",
      showsSend: false,
      statusKind: "active",
      statusLabel: "Preparing",
      confirmationEnabled: false,
    });
  });

  it("formats recording elapsed time and falls back when elapsedSeconds is omitted", () => {
    expect(resolveVoiceComposerPresentation(RECORDING_STATE, mSource)).toEqual({
      leadingAction: "cancel",
      trailingAction: "confirm",
      showsSend: false,
      statusKind: "active",
      statusLabel: "Recording",
      confirmationEnabled: true,
    });

    expect(resolveVoiceComposerPresentation(RECORDING_STATE, 0, mSource).statusLabel).toBe(
      "Recording 0:00",
    );
    expect(resolveVoiceComposerPresentation(RECORDING_STATE, 5, mSource).statusLabel).toBe(
      "Recording 0:05",
    );
    expect(resolveVoiceComposerPresentation(RECORDING_STATE, 65.9, mSource).statusLabel).toBe(
      "Recording 1:05",
    );
    expect(resolveVoiceComposerPresentation(RECORDING_STATE, -4, mSource).statusLabel).toBe(
      "Recording 0:00",
    );
    expect(resolveVoiceComposerPresentation(RECORDING_STATE, 125, mSource, true).statusLabel).toBe(
      "Recording 2:05",
    );
  });

  it("keeps the composer free for background transcribing and post-processing when rawAudio is false", () => {
    expect(resolveVoiceComposerPresentation(TRANSCRIBING_STATE, mSource)).toEqual({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: null,
      statusLabel: "Transcribing",
      confirmationEnabled: false,
    });

    expect(resolveVoiceComposerPresentation(POST_PROCESSING_STATE, mSource)).toEqual({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: null,
      statusLabel: "Cleaning up…",
      confirmationEnabled: false,
    });

    expect(resolveVoiceComposerPresentation(TRANSCRIBING_STATE, 12, mSource, false)).toEqual({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: null,
      statusLabel: "Transcribing",
      confirmationEnabled: false,
    });

    expect(resolveVoiceComposerPresentation(POST_PROCESSING_STATE, 12, mSource, false)).toEqual({
      leadingAction: null,
      trailingAction: "mic",
      showsSend: true,
      statusKind: null,
      statusLabel: "Cleaning up…",
      confirmationEnabled: false,
    });
  });

  it("keeps the dictation toolbar active while saving raw audio across both overloads", () => {
    const expectedSaving = {
      leadingAction: "cancel",
      trailingAction: "confirm",
      showsSend: false,
      statusKind: "active",
      statusLabel: "Saving…",
      confirmationEnabled: false,
    };

    expect(resolveVoiceComposerPresentation(TRANSCRIBING_STATE, mSource, true)).toEqual(
      expectedSaving,
    );
    expect(resolveVoiceComposerPresentation(POST_PROCESSING_STATE, mSource, true)).toEqual(
      expectedSaving,
    );
    expect(resolveVoiceComposerPresentation(TRANSCRIBING_STATE, undefined, true)).toEqual(
      expectedSaving,
    );
    expect(resolveVoiceComposerPresentation(TRANSCRIBING_STATE, 18, mSource, true)).toEqual(
      expectedSaving,
    );
    expect(resolveVoiceComposerPresentation(POST_PROCESSING_STATE, 18, mSource, true)).toEqual(
      expectedSaving,
    );
    expect(resolveVoiceComposerPresentation(TRANSCRIBING_STATE, 18, undefined, true)).toEqual(
      expectedSaving,
    );
  });
});

describe("resolvePendingDictationSend", () => {
  it("clears when ownership changed or dictation errored", () => {
    expect(resolvePendingDictationSend({ phase: "idle", committed: true, sameOwner: false })).toBe(
      "clear",
    );
    expect(
      resolvePendingDictationSend({ phase: "recording", committed: false, sameOwner: false }),
    ).toBe("clear");
    expect(resolvePendingDictationSend({ phase: "error", committed: true, sameOwner: true })).toBe(
      "clear",
    );
  });

  it("waits while active phases finish for the same owner", () => {
    for (const phase of ["preparing", "recording", "transcribing", "post-processing"] as const) {
      expect(resolvePendingDictationSend({ phase, committed: false, sameOwner: true })).toBe(
        "wait",
      );
    }
  });

  it("sends only when idle with a committed transcript for the same owner", () => {
    expect(resolvePendingDictationSend({ phase: "idle", committed: true, sameOwner: true })).toBe(
      "send",
    );
    expect(resolvePendingDictationSend({ phase: "idle", committed: false, sameOwner: true })).toBe(
      "clear",
    );
  });
});
