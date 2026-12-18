import { createChildThreadApprovalsAtom } from "@t3tools/client-runtime/state/thread-requests";
import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadShellAtoms,
  createEnvironmentThreadStateAtoms,
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  createOlderSettledThreadAtoms,
  createThreadEnvironmentAtoms,
  createThreadFamilyAtoms,
} from "@t3tools/client-runtime/state/threads";
import { createSteadyShellAtoms } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import {
  pendingThreadCreationOutcomesAtom,
  selectThreadCreationDetail,
} from "./pending-thread-creation";
import { serverEnvironment } from "./server";
import { environmentShell, registerTriageOutboxAtoms } from "./shell";
import { environmentPresentations } from "./presentation";
import { threadOutboxManager } from "./thread-outbox";

export const threadFamilies = createThreadFamilyAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
export const olderSettledThreads = createOlderSettledThreadAtoms(
  connectionAtomRuntime,
  environmentShell.stateAtom,
);
export const threadEnvironment = createThreadEnvironmentAtoms(
  connectionAtomRuntime,
  threadFamilies.snapshotAtom,
  environmentShell.statusAtom,
  environmentShell.commandHistoryAtom,
);
registerTriageOutboxAtoms({
  hydratedAtom: threadEnvironment.hydratedAtom,
  pendingEnvironmentIdsAtom: threadEnvironment.pendingTriageEnvironmentIdsAtom,
});
export const environmentThreads = createEnvironmentThreadStateAtoms(connectionAtomRuntime);
export const environmentThreadDetails = createEnvironmentThreadDetailAtoms(
  environmentThreads.stateAtom,
);
export const environmentThreadShells = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  snapshotAtom: threadEnvironment.snapshotAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
});
const steadyShells = createSteadyShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  snapshotAtom: threadEnvironment.snapshotAtom,
  shellStateAtom: environmentShell.stateValueAtom,
  rowActionsAtom: threadEnvironment.rowActionsAtom,
  connectionStateAtom: environmentCatalog.stateAtom,
});
/**
 * The threads that lists arrange. Rows wait while their environment synchronizes, so a list
 * changes once when environments connect, not once per environment.
 */
export const steadyShellsHoldingAtom = steadyShells.holdingAtom;
export const steadyNavigationThreadShellsAtom = createEnvironmentThreadShellAtoms({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  connectionPhaseAtom: environmentPresentations.connectionPhaseAtom,
  snapshotAtom: steadyShells.snapshotAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
}).navigationThreadShellsAtom;
export const childThreadApprovalsAtom = createChildThreadApprovalsAtom({
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
});

// Long enough for the opened or prewarmed screen to receive and retain the thread snapshot.
const OPENING_THREAD_HOLD_MS = 5_000;
const PRESS_IN_THREAD_HOLD_MS = 2_000;
const USER_THREAD_OPEN_YIELD_MS = 1_500;

interface OpeningThreadHold {
  readonly release: () => void;
  timer: ReturnType<typeof setTimeout>;
  expiresAt: number;
}

const activeOpeningHolds = new Map<string, OpeningThreadHold>();
let userThreadOpenYieldUntilMs = 0;
let userThreadOpenTimer: ReturnType<typeof setTimeout> | null = null;
const userThreadOpenListeners = new Set<() => void>();

function notifyUserThreadOpenListeners() {
  for (const listener of userThreadOpenListeners) {
    listener();
  }
}

function signalUserThreadOpen() {
  const wasActive = isUserThreadOpenActive();
  userThreadOpenYieldUntilMs = Math.max(
    userThreadOpenYieldUntilMs,
    Date.now() + USER_THREAD_OPEN_YIELD_MS,
  );
  if (userThreadOpenTimer !== null) clearTimeout(userThreadOpenTimer);
  const remainingMs = Math.max(1, userThreadOpenYieldUntilMs - Date.now());
  userThreadOpenTimer = setTimeout(() => {
    userThreadOpenTimer = null;
    userThreadOpenYieldUntilMs = 0;
    notifyUserThreadOpenListeners();
  }, remainingMs);
  if (!wasActive) notifyUserThreadOpenListeners();
}

export function isUserThreadOpenActive(): boolean {
  return Date.now() < userThreadOpenYieldUntilMs;
}

export function subscribeUserThreadOpen(listener: () => void): () => void {
  userThreadOpenListeners.add(listener);
  return () => {
    userThreadOpenListeners.delete(listener);
  };
}

export function canStartLoadingEnvironmentThread(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): boolean {
  const { detailRef } = selectThreadCreationDetail({
    threadRef: { environmentId, threadId },
    threadKey: scopedThreadKey(environmentId, threadId),
    queuedMessagesByThreadKey: appAtomRegistry.get(
      threadOutboxManager.queuedMessagesByThreadKeyAtom,
    ),
    outcomes: appAtomRegistry.get(pendingThreadCreationOutcomesAtom),
  });
  return detailRef !== null;
}

function holdEnvironmentThread(environmentId: EnvironmentId, threadId: ThreadId, holdMs: number) {
  // A thread whose creation is still queued would load as not found and stay deleted;
  // the opened screen loads it once creation is delivered.
  if (!canStartLoadingEnvironmentThread(environmentId, threadId)) return;
  signalUserThreadOpen();
  const key = scopedThreadKey(environmentId, threadId);
  const targetExpiry = Date.now() + holdMs;
  const existing = activeOpeningHolds.get(key);
  if (existing !== undefined) {
    if (targetExpiry > existing.expiresAt) {
      clearTimeout(existing.timer);
      existing.expiresAt = targetExpiry;
      existing.timer = setTimeout(() => {
        if (activeOpeningHolds.get(key) === existing) {
          activeOpeningHolds.delete(key);
          existing.release();
        }
      }, holdMs);
    }
    return;
  }
  const release = appAtomRegistry.mount(environmentThreads.stateAtom(environmentId, threadId));
  const hold: OpeningThreadHold = {
    release,
    expiresAt: targetExpiry,
    timer: setTimeout(() => {
      if (activeOpeningHolds.get(key) === hold) {
        activeOpeningHolds.delete(key);
        release();
      }
    }, holdMs),
  };
  activeOpeningHolds.set(key, hold);
}

/**
 * Starts loading a thread being opened before its screen renders and subscribes, which
 * otherwise waits for navigation to commit.
 */
export function startOpeningEnvironmentThread(environmentId: EnvironmentId, threadId: ThreadId) {
  holdEnvironmentThread(environmentId, threadId, OPENING_THREAD_HOLD_MS);
}

/**
 * Begins hydrating a cold thread on finger-down so its cached projection lands during the
 * 80–150 ms before press-up. No-ops immediately if already warm in RAM.
 */
export function prewarmThreadOnPressIn(environmentId: EnvironmentId, threadId: ThreadId) {
  if (environmentThreads.hasWarmThreadSnapshot?.(appAtomRegistry, environmentId, threadId)) {
    return;
  }
  holdEnvironmentThread(environmentId, threadId, PRESS_IN_THREAD_HOLD_MS);
}

export function resetOpeningThreadHoldsForTests() {
  for (const hold of activeOpeningHolds.values()) {
    clearTimeout(hold.timer);
    hold.release();
  }
  activeOpeningHolds.clear();
  if (userThreadOpenTimer !== null) {
    clearTimeout(userThreadOpenTimer);
    userThreadOpenTimer = null;
  }
  userThreadOpenYieldUntilMs = 0;
}

const EMPTY_THREAD_STATE_ATOM = Atom.make(AsyncResult.success(EMPTY_ENVIRONMENT_THREAD_STATE)).pipe(
  Atom.withLabel("mobile-environment-thread:empty"),
);

export function useEnvironmentThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): EnvironmentThreadState {
  const result = useAtomValue(
    environmentId !== null && threadId !== null
      ? environmentThreads.stateAtom(environmentId, threadId)
      : EMPTY_THREAD_STATE_ATOM,
  );
  const state = AsyncResult.getOrElse(
    result,
    () => EMPTY_ENVIRONMENT_THREAD_STATE,
  ) as EnvironmentThreadState;
  return state;
}
