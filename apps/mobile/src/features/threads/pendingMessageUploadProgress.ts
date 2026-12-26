import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import {
  composerAttachmentUploadKey,
  type ComposerAttachmentUploadState,
} from "../../lib/composerAttachmentUploadQueue";
import type { DraftComposerAttachment } from "../../lib/composerImages";

export type PendingMessageUploadSummary =
  | {
      readonly status: "uploading";
      readonly percent: number;
      readonly uploadedBytes: number;
      readonly totalBytes: number;
    }
  | {
      readonly status: "queued";
      readonly totalBytes: number;
    }
  | {
      readonly status: "failed";
      readonly reason: string;
      readonly failedAttachmentIds: ReadonlyArray<string>;
    }
  | null;

/**
 * Summarizes upload state across all attachments on a pending outbox message so the bubble footer
 * can show aggregate progress without subscribing the whole feed to progress ticks.
 */
export function summarizePendingMessageUpload(input: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly states: Readonly<Record<string, ComposerAttachmentUploadState>>;
}): PendingMessageUploadSummary {
  if (input.attachments.length === 0) return null;

  let totalBytes = 0;
  let uploadedBytes = 0;
  let hasUploading = false;
  let hasQueued = false;
  let firstFailedReason: string | null = null;
  const failedAttachmentIds: string[] = [];

  for (const attachment of input.attachments) {
    const size = Math.max(0, attachment.sizeBytes);
    totalBytes += size;
    const state = input.states[composerAttachmentUploadKey(input.environmentId, attachment.id)];

    if (attachment.uploadedAttachmentId !== undefined || state?.status === "ready") {
      uploadedBytes += size;
      continue;
    }
    if (state?.status === "uploading") {
      hasUploading = true;
      const progress = Number.isFinite(state.progress)
        ? Math.max(0, Math.min(1, state.progress))
        : 0;
      uploadedBytes += Math.round(size * progress);
      continue;
    }
    if (state?.status === "queued") {
      hasQueued = true;
      continue;
    }
    if (state?.status === "failed") {
      if (firstFailedReason === null) firstFailedReason = state.reason;
      failedAttachmentIds.push(attachment.id);
    }
  }

  if (hasUploading) {
    const clampedUploaded = Math.min(totalBytes, uploadedBytes);
    const percent =
      totalBytes > 0 ? Math.min(100, Math.round((clampedUploaded / totalBytes) * 100)) : 0;
    return {
      status: "uploading",
      percent,
      uploadedBytes: clampedUploaded,
      totalBytes,
    };
  }
  if (firstFailedReason !== null) {
    return {
      status: "failed",
      reason: firstFailedReason,
      failedAttachmentIds,
    };
  }
  if (hasQueued) {
    return { status: "queued", totalBytes };
  }
  return null;
}
