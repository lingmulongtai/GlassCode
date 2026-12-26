import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import { getMessages, msg } from "gt-react-native";

import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import {
  confirmThreadOutboxMessageQueued,
  threadOutboxManager,
  threadOutboxRevision,
  type QueuedThreadMessage,
} from "./thread-outbox";
import { removeThreadOutboxMessage } from "./thread-outbox-removal";
import {
  flushComposerDrafts,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  undoComposerDraftMerge,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "./use-composer-drafts";
import {
  cancelQueuedMessageUploadWait,
  dispatchingQueuedMessageIdsAtom,
  editingQueuedMessageIdsAtom,
  holdEditingQueuedMessage,
  releaseEditingQueuedMessage,
  uploadingQueuedMessageIdsAtom,
} from "./use-thread-outbox";

/** Take delivery ownership before any await; the durable draft then takes ownership of the files. */
export async function editPendingThreadMessage(message: QueuedThreadMessage): Promise<boolean> {
  const isDispatching = Boolean(
    appAtomRegistry.get(dispatchingQueuedMessageIdsAtom)[message.messageId],
  );
  const isUploading = Boolean(
    appAtomRegistry.get(uploadingQueuedMessageIdsAtom)[message.messageId],
  );
  if (
    message.creation ||
    (isDispatching && !isUploading) ||
    appAtomRegistry.get(editingQueuedMessageIdsAtom)[message.messageId]
  ) {
    return false;
  }
  holdEditingQueuedMessage(message.messageId);
  const draftKey = scopedThreadKey(message.environmentId, message.threadId);
  let rollback: {
    snapshot: ReturnType<typeof getComposerDraftSnapshot>;
    merged: ReturnType<typeof getComposerDraftSnapshot>;
  } | null = null;
  try {
    if (isUploading) {
      await cancelQueuedMessageUploadWait(message.messageId);
    }
    const queuedByThread = appAtomRegistry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom);
    const latestMessage =
      queuedByThread[draftKey]?.find((candidate) => candidate.messageId === message.messageId) ??
      message;
    if (!(await confirmThreadOutboxMessageQueued(latestMessage))) return false;
    const revision = threadOutboxRevision(latestMessage.messageId);
    await waitForComposerDraftsLoaded();
    const snapshot = getComposerDraftSnapshot(draftKey);
    const attachmentIds = new Set(snapshot.attachments.map((attachment) => attachment.id));
    for (const attachment of latestMessage.attachments) attachmentIds.add(attachment.id);
    if (attachmentIds.size > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      throw new Error(
        (await getMessages())(
          msg("Remove attachments from the composer before editing this message."),
        ),
      );
    }
    try {
      await mergeComposerDraftContent(draftKey, latestMessage);
    } finally {
      rollback = { snapshot, merged: getComposerDraftSnapshot(draftKey) };
    }
    updateComposerDraftSettings(draftKey, {
      ...(latestMessage.modelSelection ? { modelSelection: latestMessage.modelSelection } : {}),
      ...(latestMessage.runtimeMode ? { runtimeMode: latestMessage.runtimeMode } : {}),
      ...(latestMessage.interactionMode ? { interactionMode: latestMessage.interactionMode } : {}),
      ...(latestMessage.freshContext ? { freshContext: true } : {}),
    });
    rollback = { snapshot, merged: getComposerDraftSnapshot(draftKey) };
    await flushComposerDrafts();
    if (!(await removeThreadOutboxMessage(latestMessage, revision))) return false;
    rollback = null;
    return true;
  } finally {
    try {
      if (rollback) await undoComposerDraftMerge(draftKey, rollback.snapshot, rollback.merged);
    } finally {
      releaseEditingQueuedMessage(message.messageId);
    }
  }
}
