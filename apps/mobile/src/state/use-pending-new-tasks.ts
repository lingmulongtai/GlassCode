import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react-native";
import { useMemo } from "react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import {
  buildPendingNewTasks,
  isQueuedCreationSending,
  type PendingNewTask,
  type ThreadOutboxSendGate,
} from "./pending-new-tasks-model";
import { pendingThreadCreationOutcomesAtom, withLaunchingThreads } from "./pending-thread-creation";
import { threadOutboxManager } from "./thread-outbox";
import { flattenQueuedThreadMessages } from "./thread-outbox-model";
import { environmentThreadShells } from "./threads";
import { newTaskComposerDraftsAtom } from "./use-composer-drafts";
import {
  editingQueuedMessageIdsAtom,
  retryingQueuedMessageIdsAtom,
  threadOutboxShellStatusesAtom,
} from "./use-thread-outbox";
import { environmentSession, sessionHasScope } from "./session";
import { workspaceConnections } from "./workspace";

export type {
  PendingDraftTask,
  PendingNewTask,
  PendingQueuedTask,
} from "./pending-new-tasks-model";

const threadOutboxSendGateAtom = Atom.make((get): ThreadOutboxSendGate => {
  const connected = get(workspaceConnections.environmentsAtom).flatMap((environment) =>
    environment.connectionState === "connected" ? [environment.environmentId] : [],
  );
  return {
    connectedEnvironmentIds: new Set(connected),
    operableEnvironmentIds: new Set(
      connected.filter((environmentId) =>
        sessionHasScope(
          get(environmentSession.sessionStateAtom(environmentId)),
          AuthOrchestrationOperateScope,
        ),
      ),
    ),
    shellStatuses: get(threadOutboxShellStatusesAtom),
    retryingMessageIds: get(retryingQueuedMessageIdsAtom),
    heldMessageIds: get(editingQueuedMessageIdsAtom),
  };
}).pipe(Atom.withLabel("mobile:pending-new-tasks:send-gate"));

export function usePendingNewTasks(visible = true): ReadonlyArray<PendingNewTask> {
  const resolve = useMessages();
  const queuedMessagesByThreadKey = useAtomValueWhileVisible(
    threadOutboxManager.queuedMessagesByThreadKeyAtom,
    visible,
  );
  const drafts = useAtomValueWhileVisible(newTaskComposerDraftsAtom, visible);
  const hiddenKeys = useAtomValueWhileVisible(
    environmentThreadShells.hiddenThreadKeysAtom,
    visible,
  );
  const sendGate = useAtomValueWhileVisible(threadOutboxSendGateAtom, visible);
  // A delivered creation can stay queued after its thread is live and hidden.
  const queuedMessages = flattenQueuedThreadMessages(queuedMessagesByThreadKey).filter(
    (message) => !hiddenKeys.has(threadKey(message)),
  );
  return buildPendingNewTasks(
    {
      queuedMessages,
      drafts,
      sendGate,
    },
    resolve,
  );
}

/** The list's threads, with creations the outbox is sending placed as working. */
export function useLaunchingThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  visible = true,
): ReadonlyArray<EnvironmentThreadShell> {
  const resolve = useMessages();
  const queuedMessagesByThreadKey = useAtomValueWhileVisible(
    threadOutboxManager.queuedMessagesByThreadKeyAtom,
    visible,
  );
  const outcomes = useAtomValueWhileVisible(pendingThreadCreationOutcomesAtom, visible);
  const hiddenThreadKeys = useAtomValueWhileVisible(
    environmentThreadShells.hiddenThreadKeysAtom,
    visible,
  );
  const sendGate = useAtomValueWhileVisible(threadOutboxSendGateAtom, visible);
  return useMemo(() => {
    const launches = [
      ...flattenQueuedThreadMessages(queuedMessagesByThreadKey).filter((message) =>
        isQueuedCreationSending(message, sendGate),
      ),
      ...Object.values(outcomes).flatMap((outcome) =>
        outcome.kind === "delivered" ? [outcome.message] : [],
      ),
    ];
    return withLaunchingThreads({ threads, launches, hiddenThreadKeys }, resolve);
  }, [threads, queuedMessagesByThreadKey, outcomes, hiddenThreadKeys, sendGate, resolve]);
}
