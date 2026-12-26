import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { directFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import type { AttachmentUploadStatus } from "@t3tools/client-runtime/state/attachment-uploads";
import { mSource, msg } from "gt-react-native";
import type { MessageResolver } from "../i18n/messages";

import { parseLegacyNewTaskDraftKey } from "../state/new-task-draft-key";
import type { DraftComposerAttachment } from "./composerImages";

export interface ComposerAttachmentUploadRequest {
  readonly environmentId: EnvironmentId;
  readonly attachment: DraftComposerAttachment;
}

export type ComposerAttachmentUploadState = AttachmentUploadStatus;

/** Coarse upload status without numeric progress, so composer chrome ignores progress ticks. */
export type ComposerAttachmentUploadPhase =
  | { readonly status: "queued"; readonly retrying?: true }
  | { readonly status: "uploading"; readonly retrying?: true }
  | { readonly status: "ready" }
  | { readonly status: "failed"; readonly reason: string };

export type ComposerAttachmentUploadStatusMap = Readonly<
  Record<string, ComposerAttachmentUploadPhase | ComposerAttachmentUploadState>
>;

export function composerAttachmentUploadKey(
  environmentId: EnvironmentId,
  attachmentId: string,
): string {
  return `${environmentId}:${attachmentId}`;
}

/** Environment and thread ids may both contain colons, so a thread draft key resolves to the longest known environment it starts with. */
export function composerDraftEnvironmentId(
  draftKey: string,
  environmentIds: Iterable<EnvironmentId>,
  queuedMessages: ReadonlyArray<{
    readonly messageId: string;
    readonly environmentId: EnvironmentId;
  }>,
  draft?: { readonly project?: { readonly environmentId: EnvironmentId } },
): EnvironmentId | null {
  if (draftKey.startsWith("pending-task:")) {
    return (
      queuedMessages.find((message) => `pending-task:${message.messageId}` === draftKey)
        ?.environmentId ?? null
    );
  }
  if (draftKey.startsWith("new-task:")) {
    if (draft?.project) {
      return draft.project.environmentId;
    }
    const legacy = parseLegacyNewTaskDraftKey(draftKey);
    return legacy === null ? null : EnvironmentId.make(legacy.environmentId);
  }
  let match: EnvironmentId | null = null;
  for (const environmentId of environmentIds) {
    if (
      draftKey.startsWith(`${environmentId}:`) &&
      (match === null || environmentId.length > match.length)
    ) {
      match = environmentId;
    }
  }
  return match;
}

type UploadServerConfig = {
  readonly environment: {
    readonly capabilities: Pick<ServerConfig["environment"]["capabilities"], "fileAttachments">;
  };
};

export function canUploadComposerAttachment(
  attachment: DraftComposerAttachment,
  config: UploadServerConfig | null | undefined,
  directRoute = false,
): boolean {
  const capabilities = config?.environment.capabilities;
  return (
    capabilities !== undefined &&
    (attachment.type === "image" ||
      (capabilities.fileAttachments !== undefined &&
        attachment.sizeBytes <=
          directFileAttachmentUploadBytes(capabilities.fileAttachments.maxUploadBytes, directRoute)))
  );
}

/** Render callers pass `useMessages()` so the reason follows a language switch. */
export function composerAttachmentUploadBlockReason(
  input: {
    readonly environmentId: EnvironmentId;
    readonly attachments: ReadonlyArray<DraftComposerAttachment>;
    readonly connected: boolean;
    readonly serverConfig: UploadServerConfig | null;
    readonly directRoute?: boolean;
    readonly states: ComposerAttachmentUploadStatusMap;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (!input.connected) return null;
  for (const attachment of input.attachments) {
    if (!canUploadComposerAttachment(attachment, input.serverConfig, input.directRoute)) continue;
    const state = input.states[composerAttachmentUploadKey(input.environmentId, attachment.id)];
    if (state?.status === "failed") return resolve(msg("Retry or remove the failed attachment"));
  }
  return null;
}

export function composerAttachmentsStillUploading(input: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly serverConfig: UploadServerConfig | null;
  readonly directRoute?: boolean;
  readonly states: ComposerAttachmentUploadStatusMap;
}): boolean {
  return input.attachments.some((attachment) => {
    if (!canUploadComposerAttachment(attachment, input.serverConfig, input.directRoute)) return false;
    const state = input.states[composerAttachmentUploadKey(input.environmentId, attachment.id)];
    return state?.status !== "ready" && state?.status !== "failed";
  });
}
