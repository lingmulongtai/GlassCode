import type { ActivePreSendMachineUpdate } from "../../state/pre-send-machine-update";
import type { VoiceProcessingJobSnapshot } from "../voice-input/voiceInputSession";

export const INLINE_QUEUE_VISIBLE_ROWS = 3;

export type DashedPendingBubbleTone = "default" | "editing" | "guest" | "error";

export function dashedPendingBubbleBorderClassName(tone: DashedPendingBubbleTone): string {
  switch (tone) {
    case "editing":
      return "border-primary/60";
    case "guest":
      return "border-adaptive-fuchsia-500-a50-300-a40";
    case "error":
      return "border-danger-foreground/50";
    case "default":
    default:
      return "border-foreground-muted/45";
  }
}

export function resolveVisibleQueuedRuns<T>(
  runs: ReadonlyArray<T>,
  showAll: boolean,
): {
  readonly visible: ReadonlyArray<T>;
  readonly collapsible: boolean;
  readonly hiddenCount: number;
} {
  const collapsible = runs.length > INLINE_QUEUE_VISIBLE_ROWS;
  const visible = collapsible && !showAll ? runs.slice(0, INLINE_QUEUE_VISIBLE_ROWS - 1) : runs;
  return {
    visible,
    collapsible,
    hiddenCount: runs.length - visible.length,
  };
}

export function isVisibleVoicePendingJob(job: VoiceProcessingJobSnapshot): boolean {
  return (
    job.phase === "transcribing" ||
    job.phase === "post-processing" ||
    job.phase === "sending" ||
    job.phase === "error"
  );
}

export interface VoicePendingPresentation {
  readonly isError: boolean;
  readonly heardNothing: boolean;
  readonly isCleaningUp: boolean;
  readonly isSending: boolean;
  readonly willAutoSend: boolean;
  readonly previewText: string | null;
  readonly canSkipCleanup: boolean;
  readonly canRetry: boolean;
  readonly canCancelOrDismiss: boolean;
}

export function resolveVoicePendingPresentation(input: {
  readonly job: VoiceProcessingJobSnapshot;
  readonly sendQueued?: boolean;
}): VoicePendingPresentation {
  const { job } = input;
  const isError = job.phase === "error";
  const heardNothing = isError && job.errorCode === "no-speech";
  const isCleaningUp = job.phase === "post-processing";
  const isSending = job.phase === "sending";
  const willAutoSend = job.finishAction === "send" || input.sendQueued === true;
  const previewText = job.previewText?.trim() ? job.previewText.trim() : null;
  return {
    isError,
    heardNothing,
    isCleaningUp,
    isSending,
    willAutoSend,
    previewText,
    canSkipCleanup: isCleaningUp,
    canRetry: isError && !heardNothing,
    canCancelOrDismiss: !isSending && !heardNothing,
  };
}

export function buildPendingTailInlineSectionsKey(input: {
  readonly queuedCount: number;
  readonly editingRunId: string | null;
  readonly isSavingQueuedEdit: boolean;
  readonly preSendUpdate: ActivePreSendMachineUpdate | null;
  readonly preSendStageLabel: string | null;
  readonly voiceJobs: ReadonlyArray<VoiceProcessingJobSnapshot>;
  readonly foregroundVoicePhase: "transcribing" | "post-processing" | null;
  readonly foregroundVoicePreview: string | null;
  readonly voiceSendQueued: boolean;
}): string {
  const parts: string[] = [];
  if (input.queuedCount > 0) {
    parts.push(
      `q:${input.queuedCount}:${input.editingRunId ?? ""}:${input.isSavingQueuedEdit ? 1 : 0}`,
    );
  }
  if (input.preSendUpdate !== null) {
    parts.push(
      `u:${input.preSendUpdate.stage}:${input.preSendUpdate.previewText.length}:${input.preSendUpdate.attachmentCount}:${input.preSendStageLabel ?? ""}`,
    );
  }
  for (const job of input.voiceJobs) {
    if (!isVisibleVoicePendingJob(job)) continue;
    parts.push(
      `v:${job.id}:${job.phase}:${job.finishAction}:${job.previewText?.length ?? 0}:${job.error ?? ""}:${input.voiceSendQueued ? 1 : 0}`,
    );
  }
  if (input.foregroundVoicePhase !== null) {
    parts.push(
      `vf:${input.foregroundVoicePhase}:${input.foregroundVoicePreview?.length ?? 0}:${input.voiceSendQueued ? 1 : 0}`,
    );
  }
  return parts.join("|");
}
