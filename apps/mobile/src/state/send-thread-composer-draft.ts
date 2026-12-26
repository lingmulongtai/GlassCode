import { isDirectUploadConnection } from "@t3tools/client-runtime/connection";
import {
  compactionBlocksSteering,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import { compactBeforeSendTokens } from "@t3tools/client-runtime/state/context-window";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import {
  deriveThreadActivityRun,
  deriveThreadRuntime,
} from "@t3tools/client-runtime/state/thread-execution";
import { parseCodexFeedbackCommand } from "@t3tools/client-runtime/state/threads";
import {
  runStopRequested,
  threadSteersDuringCompaction,
} from "@t3tools/client-runtime/state/thread-workflows";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  MessageId,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { isClearComposerCommand, parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";
import { makeQueuedMessageMetadata } from "../lib/commandMetadata";
import { composerContextSendBlockReason } from "../lib/composerContext";
import type { DraftComposerAttachment } from "../lib/composerImages";
import { DEFAULT_FOLLOW_UP_BEHAVIOR } from "../lib/followUpBehavior";
import {
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
} from "../lib/modelOptions";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
} from "./composer-attachment-uploads";
import { hasPreparingComposerAttachments } from "./composer-preparing-attachments";
import {
  pendingThreadCreationOutcomesAtom,
  selectThreadCreationDetail,
} from "./pending-thread-creation";
import { mobilePreferencesAtom } from "./preferences";
import { getQueuedRunEdit } from "./queued-run-edit";
import { environmentSession, readEnvironmentScope } from "./session";
import {
  dispatchThreadDraftToOutbox,
  fullHistoryThreadKeysAtom,
  resolveThreadFollowUpDispatchMode,
} from "./thread-draft-dispatch";
import { threadOutboxManager } from "./thread-outbox";
import { environmentThreadDetails, environmentThreadShells } from "./threads";
import {
  clearComposerDraftContent,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  isFreshSessionPending,
  setFreshSessionPending,
} from "./use-composer-drafts";
import { getEnvironmentRuntimeState } from "./use-remote-environment-registry";

export type SendThreadComposerDraftResult =
  | { readonly ok: true; readonly messageId: MessageId | null }
  | { readonly ok: false; readonly reason: string };

export interface DetachedThreadDraftSnapshot {
  readonly text: string;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly context?: OrchestrationMessageContext;
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
  readonly freshContext?: boolean;
}

/**
 * Sends a thread's current composer draft (or a detached snapshot captured at voice Stop time)
 * through the same validation and outbox dispatch path as `useThreadComposerState.onSendMessage`,
 * usable even when the thread screen is not mounted.
 */
export async function sendThreadComposerDraft(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly detachedDraft?: DetachedThreadDraftSnapshot;
  readonly followUpOverride?: ActiveTurnComposerAction;
  readonly resolve?: MessageResolver;
}): Promise<SendThreadComposerDraftResult> {
  const resolve = input.resolve ?? m;
  const isDetached = input.detachedDraft !== undefined;
  const ref = { environmentId: input.environmentId, threadId: input.threadId };
  const threadKey = scopedThreadKey(input.environmentId, input.threadId);
  const thread = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  if (!thread) {
    return { ok: false, reason: resolve(msg("This thread is no longer available.")) };
  }

  const environmentRuntime = getEnvironmentRuntimeState(input.environmentId);
  const connected = environmentRuntime?.connectionState === "connected";
  if (connected && !readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)) {
    return {
      ok: false,
      reason: resolve(msg("This connection cannot control this task.")),
    };
  }

  const queuedMessagesByThreadKey = appAtomRegistry.get(
    threadOutboxManager.queuedMessagesByThreadKeyAtom,
  );
  const creation = selectThreadCreationDetail({
    threadRef: ref,
    threadKey,
    queuedMessagesByThreadKey,
    outcomes: appAtomRegistry.get(pendingThreadCreationOutcomesAtom),
  });
  if (creation.pendingCreation !== null) {
    return { ok: false, reason: resolve(msg("Starting the task…")) };
  }

  if (getQueuedRunEdit(threadKey) !== null) {
    return {
      ok: false,
      reason: resolve(msg("Open the thread to save your queued message edit.")),
    };
  }

  const pendingRequests = appAtomRegistry.get(environmentThreadDetails.pendingRequestsAtom(ref));
  if (
    thread.source.pendingRuntimeRequest !== null ||
    (pendingRequests !== null &&
      (pendingRequests.approvals.length > 0 || pendingRequests.userInputs.length > 0))
  ) {
    return {
      ok: false,
      reason: resolve(msg("Open the thread to respond to the pending request.")),
    };
  }

  if (!isDetached && appAtomRegistry.get(composerContextImportsAtom)[threadKey]) {
    return { ok: false, reason: resolve(msg("Finishing context import…")) };
  }

  if (!isDetached && hasPreparingComposerAttachments(threadKey)) {
    return { ok: false, reason: resolve(msg("Preparing attachments…")) };
  }

  const draft = input.detachedDraft ?? getComposerDraftSnapshot(threadKey);
  const text = draft.text.trim();
  const attachments = draft.attachments;
  const serverConfig = environmentRuntime?.serverConfig ?? null;
  const directRoute = isDirectUploadConnection(
    Option.getOrNull(
      appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(input.environmentId)),
    ),
    serverConfig?.environment.capabilities.fileAttachments?.tailscalePeer,
  );

  const attachmentBlockReason = composerAttachmentUploadBlockReason(
    {
      environmentId: input.environmentId,
      attachments,
      connected,
      serverConfig,
      directRoute,
      states: appAtomRegistry.get(composerAttachmentUploadsAtom),
    },
    resolve,
  );
  if (attachmentBlockReason !== null) {
    return { ok: false, reason: attachmentBlockReason };
  }

  if (text.length === 0 && attachments.length === 0) {
    return { ok: false, reason: resolve(msg("Nothing to send.")) };
  }

  if (attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
    return {
      ok: false,
      reason: resolve(
        msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
      ),
    };
  }

  const contextBlockReason = composerContextSendBlockReason(draft.context);
  if (contextBlockReason) {
    return { ok: false, reason: contextBlockReason };
  }

  if (parseSideChatCommand(text)) {
    return { ok: false, reason: resolve(msg("Open the thread to start a side chat.")) };
  }

  if (attachments.length === 0 && isUsageLimitsCommand(text)) {
    return { ok: false, reason: resolve(msg("Open the thread to view usage limits.")) };
  }

  if (
    serverConfig?.environment.capabilities.freshContext === true &&
    thread.latestRun != null &&
    attachments.length === 0 &&
    draft.context === undefined &&
    isClearComposerCommand(text)
  ) {
    setFreshSessionPending(threadKey, true);
    if (!isDetached) clearComposerDraftContent(threadKey);
    return { ok: true, messageId: null };
  }

  const modelSelection = draft.modelSelection ?? thread.modelSelection;
  if (connected && isModelSelectionUnavailable(serverConfig, modelSelection, thread.projectId)) {
    const { title, detail } = describeUnavailableModelSelection(
      serverConfig,
      modelSelection,
      thread.projectId,
    );
    return { ok: false, reason: detail || title };
  }

  const provider = serverConfig?.providers.find(
    (entry) => entry.instanceId === modelSelection.instanceId,
  );
  if (attachments.length === 0 && provider?.driver === "codex" && parseCodexFeedbackCommand(text)) {
    return { ok: false, reason: resolve(msg("Open the thread to submit feedback.")) };
  }

  const preferencesResult = appAtomRegistry.get(mobilePreferencesAtom);
  const followUpBehavior = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR)
    : DEFAULT_FOLLOW_UP_BEHAVIOR;

  const threadDetail = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref));
  const projection = threadDetail?.projection ?? null;
  const visibleTurnItems = appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(ref));
  const queueWorkflow = appAtomRegistry.get(environmentThreadDetails.queueWorkflowAtom(ref));
  const threadRuntime = projection ? deriveThreadRuntime(projection) : (thread.runtime ?? null);
  const activityRun = projection
    ? deriveThreadActivityRun(projection, serverConfig?.providers)
    : (thread.latestRun ?? null);
  const activeThreadBusy = threadRuntimeIsActive(threadRuntime);
  const activeRunId =
    threadRuntime?.activeRunId && activeThreadBusy ? threadRuntime.activeRunId : null;
  const compactionRunning =
    activeRunId !== null &&
    visibleTurnItems.some(
      ({ item }) =>
        item.runId === activeRunId && item.type === "compaction" && item.status === "running",
    );
  const compactionBlocksSteer = compactionBlocksSteering({
    compactCommandIsActive: false,
    compactionRunning,
    steersDuringCompaction: threadSteersDuringCompaction(projection ?? undefined),
    run: projection?.runs.find((run) => run.id === activeRunId),
    messages: projection?.messages,
  });
  const canSteerActiveTurn =
    queueWorkflow?.canPromoteToSteer === true &&
    !compactionBlocksSteer &&
    !runStopRequested(projection ?? undefined, activeRunId);

  const followUpDispatchMode = resolveThreadFollowUpDispatchMode({
    activeThreadBusy,
    canSteerActiveTurn,
    followUpBehavior,
    ...(input.followUpOverride !== undefined ? { followUpOverride: input.followUpOverride } : {}),
    activityRunStatus: activityRun?.status,
    runtimeStatus: threadRuntime?.status,
  });

  const freshContext =
    input.detachedDraft !== undefined
      ? input.detachedDraft.freshContext === true
      : isFreshSessionPending(threadKey);
  const metadata = makeQueuedMessageMetadata();
  const threadQueuedMessages = (queuedMessagesByThreadKey[threadKey] ?? []).filter(
    (message) => message.creation === undefined,
  );
  const compactBeforeSend =
    connected &&
    projection !== null &&
    serverConfig !== null &&
    !freshContext &&
    followUpDispatchMode === null &&
    appAtomRegistry.get(fullHistoryThreadKeysAtom)[threadKey] !== true &&
    compactBeforeSendTokens({
      projection,
      visibleTurnItems,
      selection: modelSelection,
      providers: serverConfig.providers,
      settings: serverConfig.settings,
      text,
      threadIdle: !activeThreadBusy && !compactionRunning && threadQueuedMessages.length === 0,
      now: metadata.createdAt,
    }) !== null;

  const { settled } = dispatchThreadDraftToOutbox({
    threadKey,
    environmentId: input.environmentId,
    threadId: input.threadId,
    text,
    attachments,
    context: draft.context,
    modelSelection,
    runtimeMode: draft.runtimeMode ?? thread.runtimeMode,
    followUpDispatchMode,
    freshContext,
    compactBeforeSend,
    messageId: MessageId.make(metadata.messageId),
    commandId: CommandId.make(metadata.commandId),
    createdAt: metadata.createdAt,
    clearDraft: !isDetached,
    resolve,
  });
  return settled;
}
