import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { ActivePreSendMachineUpdate } from "../../state/pre-send-machine-update";
import type { VoiceProcessingJobSnapshot } from "../voice-input/voiceInputSession";
import {
  buildPendingTailInlineSectionsKey,
  dashedPendingBubbleBorderClassName,
  INLINE_QUEUE_VISIBLE_ROWS,
  isVisibleVoicePendingJob,
  resolveVisibleQueuedRuns,
  resolveVoicePendingPresentation,
} from "./threadPendingFeedModel";

function makeVoiceJob(
  overrides: Partial<VoiceProcessingJobSnapshot> = {},
): VoiceProcessingJobSnapshot {
  return {
    id: overrides.id ?? "voice-job-1",
    ownerKey: overrides.ownerKey ?? "env:thread",
    label: overrides.label ?? "Thread",
    phase: overrides.phase ?? "transcribing",
    finishAction: overrides.finishAction ?? "done",
    ...(overrides.detached !== undefined ? { detached: overrides.detached } : {}),
    ...(overrides.previewText !== undefined ? { previewText: overrides.previewText } : {}),
    error: overrides.error ?? null,
    ...(overrides.errorCode !== undefined ? { errorCode: overrides.errorCode } : {}),
    errorAction: overrides.errorAction ?? null,
    canRetryAudio: overrides.canRetryAudio ?? false,
    autoStopMinutes: overrides.autoStopMinutes ?? null,
  };
}

describe("threadPendingFeedModel", () => {
  it("maps dashed bubble tones to expected Uniwind border classes", () => {
    expect(dashedPendingBubbleBorderClassName("default")).toBe("border-foreground-muted/45");
    expect(dashedPendingBubbleBorderClassName("editing")).toBe("border-primary/60");
    expect(dashedPendingBubbleBorderClassName("guest")).toContain("fuchsia");
    expect(dashedPendingBubbleBorderClassName("error")).toBe("border-danger-foreground/50");
  });

  it("collapses queued runs past INLINE_QUEUE_VISIBLE_ROWS like the web queue control", () => {
    expect(resolveVisibleQueuedRuns(["a", "b", "c"], false)).toEqual({
      visible: ["a", "b", "c"],
      collapsible: false,
      hiddenCount: 0,
    });
    expect(INLINE_QUEUE_VISIBLE_ROWS).toBe(3);
    expect(resolveVisibleQueuedRuns(["a", "b", "c", "d"], false)).toEqual({
      visible: ["a", "b"],
      collapsible: true,
      hiddenCount: 2,
    });
    expect(resolveVisibleQueuedRuns(["a", "b", "c", "d"], true)).toEqual({
      visible: ["a", "b", "c", "d"],
      collapsible: true,
      hiddenCount: 0,
    });
  });

  it("filters visible voice jobs and resolves cleanup, error, and auto-send controls", () => {
    expect(isVisibleVoicePendingJob(makeVoiceJob({ phase: "transcribing" }))).toBe(true);
    expect(isVisibleVoicePendingJob(makeVoiceJob({ phase: "post-processing" }))).toBe(true);
    expect(isVisibleVoicePendingJob(makeVoiceJob({ phase: "sending" }))).toBe(true);
    expect(isVisibleVoicePendingJob(makeVoiceJob({ phase: "error" }))).toBe(true);
    expect(isVisibleVoicePendingJob(makeVoiceJob({ phase: "sent" }))).toBe(false);
    expect(isVisibleVoicePendingJob(makeVoiceJob({ phase: "waiting" }))).toBe(false);

    expect(
      resolveVoicePendingPresentation({
        job: makeVoiceJob({
          phase: "post-processing",
          finishAction: "send",
          previewText: "  もっとリアルに  ",
        }),
      }),
    ).toEqual({
      isError: false,
      heardNothing: false,
      isCleaningUp: true,
      isSending: false,
      willAutoSend: true,
      previewText: "もっとリアルに",
      canSkipCleanup: true,
      canRetry: false,
      canCancelOrDismiss: true,
    });

    expect(
      resolveVoicePendingPresentation({
        job: makeVoiceJob({
          phase: "error",
          error: "No speech was detected.",
          errorCode: "no-speech",
        }),
      }),
    ).toMatchObject({
      isError: true,
      heardNothing: true,
      canRetry: false,
      canCancelOrDismiss: false,
    });

    expect(
      resolveVoicePendingPresentation({
        job: makeVoiceJob({
          phase: "error",
          error: "Network timeout",
          errorCode: "transcription-failed",
        }),
      }),
    ).toMatchObject({
      isError: true,
      heardNothing: false,
      canRetry: true,
      canCancelOrDismiss: true,
    });
  });

  it("builds a reactive inlineSectionsKey reflecting queue, pre-send update, and voice changes", () => {
    const preSendUpdate: ActivePreSendMachineUpdate = {
      scopeKey: "env:thread",
      environmentId: EnvironmentId.make("env-1"),
      machineLabel: "OMBP",
      stage: "updating",
      previewText: "Ship it",
      attachmentCount: 1,
      imagePreviewUris: ["file:///a.jpg"],
    };
    const key1 = buildPendingTailInlineSectionsKey({
      queuedCount: 1,
      editingRunId: null,
      isSavingQueuedEdit: false,
      preSendUpdate,
      preSendStageLabel: "Updating OMBP…",
      voiceJobs: [makeVoiceJob({ id: "v1", phase: "transcribing", previewText: "hi" })],
      foregroundVoicePhase: null,
      foregroundVoicePreview: null,
      voiceSendQueued: false,
    });
    const key2 = buildPendingTailInlineSectionsKey({
      queuedCount: 1,
      editingRunId: "run-1",
      isSavingQueuedEdit: false,
      preSendUpdate: { ...preSendUpdate, stage: "reconnecting" },
      preSendStageLabel: "Waiting for OMBP to reconnect…",
      voiceJobs: [makeVoiceJob({ id: "v1", phase: "post-processing", previewText: "hi there" })],
      foregroundVoicePhase: null,
      foregroundVoicePreview: null,
      voiceSendQueued: true,
    });
    expect(key1).not.toBe(key2);
    expect(key1).toContain("q:1:");
    expect(key1).toContain("u:updating:");
    expect(key1).toContain("v:v1:transcribing:");
    expect(key2).toContain("u:reconnecting:");
    expect(key2).toContain("v:v1:post-processing:");
  });
});
