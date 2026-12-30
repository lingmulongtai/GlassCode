import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  resolveComposerDispatchMode,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import {
  CommandId,
  MessageId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";
import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import type { DraftComposerAttachment } from "../lib/composerImages";
import type { FollowUpBehavior } from "../lib/followUpBehavior";
import { appAtomRegistry } from "./atom-registry";
import { clearThreadComposerError, setThreadComposerError } from "./thread-composer-error";
import { enqueueThreadOutboxMessage, type QueuedThreadMessage } from "./thread-outbox";
import {
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  flushComposerDrafts,
  mergeComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
  setFreshSessionPending,
} from "./use-composer-drafts";

// Threads whose next send keeps the full history instead of compacting first.
export const fullHistoryThreadKeysAtom = Atom.make<Readonly<Record<string, true>>>({}).pipe(
  Atom.keepAlive,
);

export function setKeepFullHistory(threadKey: string, keep: boolean): void {
  const { [threadKey]: kept, ...rest } = appAtomRegistry.get(fullHistoryThreadKeysAtom);
  if ((kept === true) === keep) return;
  appAtomRegistry.set(fullHistoryThreadKeysAtom, keep ? { ...rest, [threadKey]: true } : rest);
}

export function resolveThreadFollowUpDispatchMode(input: {
  readonly activeThreadBusy: boolean;
  readonly canSteerActiveTurn: boolean;
  readonly followUpBehavior: FollowUpBehavior;
  readonly followUpOverride?: ActiveTurnComposerAction;
  readonly redirectsApproval?: boolean;
  readonly activityRunStatus?: string | null;
  readonly runtimeStatus?: string | null;
}): "queue" | "steer" | "restart" | null {
  const activeTurnDefault = input.redirectsApproval === true ? "steer" : input.followUpBehavior;
  const followUpAction = resolveComposerDispatchMode({
    running: input.activeThreadBusy && input.canSteerActiveTurn,
    alternateModifier:
      input.followUpOverride !== undefined && input.followUpOverride !== activeTurnDefault,
    activeTurnDefault,
  });
  const setupRunning = [input.activityRunStatus, input.runtimeStatus].some(
    (status) => status === "preparing" || status === "starting",
  );
  return setupRunning ? "queue" : followUpAction === "auto" ? null : followUpAction;
}

export function dispatchThreadDraftToOutbox(input: {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly text: string;
  /** Optional un-wrapped draft text restored if outbox enqueue fails. */
  readonly restoreText?: string;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly context: QueuedThreadMessage["context"];
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly followUpDispatchMode: "queue" | "steer" | "restart" | null;
  readonly freshContext: boolean;
  readonly compactBeforeSend: boolean;
  readonly keptFullHistory?: boolean;
  readonly createdAt?: string;
  readonly messageId?: MessageId;
  readonly commandId?: CommandId;
  readonly clearDraft?: boolean;
  readonly onWillEnqueue?: () => void;
  readonly resolve?: MessageResolver;
}): {
  readonly messageId: MessageId;
  readonly settled: Promise<
    | { readonly ok: true; readonly messageId: MessageId }
    | { readonly ok: false; readonly reason: string }
  >;
} {
  const resolve = input.resolve ?? m;
  const metadata =
    input.messageId !== undefined && input.commandId !== undefined && input.createdAt !== undefined
      ? { messageId: input.messageId, commandId: input.commandId, createdAt: input.createdAt }
      : makeQueuedMessageMetadata();
  const messageId = MessageId.make(metadata.messageId);
  input.onWillEnqueue?.();
  clearThreadComposerError(input.threadKey);
  const enqueuePromise = enqueueThreadOutboxMessage({
    environmentId: input.environmentId,
    threadId: input.threadId,
    messageId,
    commandId: CommandId.make(metadata.commandId),
    text: input.text,
    attachments: input.attachments,
    context: input.context,
    modelSelection: input.modelSelection,
    runtimeMode: input.runtimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    ...(input.compactBeforeSend
      ? { compactBeforeSend: true, dispatchMode: "queue" as const }
      : input.followUpDispatchMode === null
        ? {}
        : { dispatchMode: input.followUpDispatchMode }),
    ...(input.freshContext ? { freshContext: true } : {}),
    createdAt: metadata.createdAt,
  });
  if (input.clearDraft !== false) {
    clearComposerDraftContent(input.threadKey, { deferAttachmentCleanup: true });
    if (input.freshContext) setFreshSessionPending(input.threadKey, false);
  }
  const keptFullHistory =
    input.keptFullHistory ??
    appAtomRegistry.get(fullHistoryThreadKeysAtom)[input.threadKey] === true;
  const settled = enqueuePromise.then(
    () => {
      // A toggle made while this send was in flight belongs to the next message.
      if (keptFullHistory) setKeepFullHistory(input.threadKey, false);
      // The outbox now holds the message; a kill before the debounced save would bring the draft back.
      void flushComposerDrafts().catch((error) => {
        console.warn("[composer-drafts] failed to persist a sent draft", error);
      });
      scheduleUnusedComposerAttachmentCleanup(input.attachments);
      return { ok: true as const, messageId };
    },
    (error: unknown) => {
      // Restore with uncapped append; capped merge could drop attachments added during the failed write.
      void mergeComposerDraftContent(input.threadKey, {
        text: input.restoreText ?? input.text,
        context: input.context,
        attachments: [],
      });
      appendComposerDraftAttachments(input.threadKey, input.attachments, { restore: true });
      if (input.freshContext) setFreshSessionPending(input.threadKey, true);
      const reason =
        errorDisplayMessage(error, resolve) ?? resolve(msg("Failed to save the queued message."));
      setThreadComposerError(input.threadKey, reason);
      return { ok: false as const, reason };
    },
  );
  return { messageId, settled };
}
