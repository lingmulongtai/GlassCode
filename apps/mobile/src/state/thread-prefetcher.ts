import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { PrefetchThreadSnapshotResult } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

import type { PrefetchNetworkClass } from "../connection/network-class";
import type { ScheduledIdleTask } from "../lib/afterInteractions";
import { scopedThreadKey } from "../lib/scopedEntities";

export const PREFETCH_WIFI_BUDGET = 10;
export const PREFETCH_CELLULAR_BUDGET = 4;
export const PREFETCH_UNKNOWN_NETWORK_BUDGET = 4;
export const PREFETCH_THREAD_COOLDOWN_MS = 30_000;

export type PrefetchableThread = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "archivedAt" | "deletedAt" | "pinnedAt" | "settledAt" | "updatedAt"
> & {
  readonly hasPendingApprovals?: boolean | undefined;
  readonly hasPendingUserInput?: boolean | undefined;
  readonly pendingSubagentRequest?: EnvironmentThreadShell["pendingSubagentRequest"];
  readonly lastVisitedAt?: string | null | undefined;
  readonly runtime?: EnvironmentThreadShell["runtime"];
};

export interface SelectThreadsToPrewarmOptions {
  readonly limit?: number;
  readonly visibleThreadKeys?: ReadonlyArray<string>;
}

export function prefetchBudgetForState(input: {
  readonly networkClass: PrefetchNetworkClass;
  readonly appState: string;
}): number {
  if (input.appState !== "active") return 0;
  switch (input.networkClass) {
    case "wifi":
      return PREFETCH_WIFI_BUDGET;
    case "cellular":
      return PREFETCH_CELLULAR_BUDGET;
    case "offline":
      return 0;
    case "unknown":
      return PREFETCH_UNKNOWN_NETWORK_BUDGET;
  }
}

function hasPendingRequest(thread: PrefetchableThread): boolean {
  return (
    thread.hasPendingApprovals === true ||
    thread.hasPendingUserInput === true ||
    thread.pendingSubagentRequest != null
  );
}

function isUnreadThread(thread: PrefetchableThread): boolean {
  return (
    thread.settledAt === null &&
    thread.lastVisitedAt != null &&
    thread.lastVisitedAt < thread.updatedAt
  );
}

function threadPriorityRank(thread: PrefetchableThread): number {
  if (hasPendingRequest(thread)) return 1;
  if (threadRuntimeIsActive(thread.runtime)) return 2;
  if (isUnreadThread(thread)) return 3;
  if (thread.pinnedAt !== null) return 4;
  if (thread.settledAt === null) return 5;
  return 6;
}

/**
 * Picks non-archived threads to warm in priority order:
 * 1. Currently visible rows in the viewport (preserving top-to-bottom order)
 * 2. Threads with pending approval/input, active work, unread updates, or pins
 * 3. Most recently updated active, then settled threads
 */
export function selectThreadsToPrewarm(
  threads: readonly PrefetchableThread[],
  limitOrOptions?: number | SelectThreadsToPrewarmOptions,
): readonly Pick<PrefetchableThread, "environmentId" | "id" | "updatedAt">[] {
  const limit =
    typeof limitOrOptions === "number"
      ? limitOrOptions
      : (limitOrOptions?.limit ?? PREFETCH_WIFI_BUDGET);
  const visibleThreadKeys =
    typeof limitOrOptions === "object" ? limitOrOptions.visibleThreadKeys : undefined;
  if (limit <= 0 || threads.length === 0) return [];
  const candidates = threads.filter(
    (thread) => thread.archivedAt === null && thread.deletedAt === null,
  );
  if (candidates.length === 0) return [];

  const visibleIndex = new Map<string, number>();
  if (visibleThreadKeys !== undefined) {
    for (let index = 0; index < visibleThreadKeys.length; index += 1) {
      const key = visibleThreadKeys[index]!;
      if (!visibleIndex.has(key)) visibleIndex.set(key, index);
    }
  }

  const sorted = [...candidates].sort((a, b) => {
    const aKey = scopedThreadKey(a.environmentId, a.id);
    const bKey = scopedThreadKey(b.environmentId, b.id);
    const aVisible = visibleIndex.get(aKey);
    const bVisible = visibleIndex.get(bKey);
    if (aVisible !== undefined && bVisible !== undefined) return aVisible - bVisible;
    if (aVisible !== undefined) return -1;
    if (bVisible !== undefined) return 1;

    const aRank = threadPriorityRank(a);
    const bRank = threadPriorityRank(b);
    if (aRank !== bRank) return aRank - bRank;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return sorted.slice(0, limit).map((thread) => ({
    environmentId: thread.environmentId,
    id: thread.id,
    updatedAt: thread.updatedAt,
  }));
}

export interface ThreadPrefetchViewport {
  readonly getVisibleThreadKeys: () => ReadonlyArray<string>;
  readonly isPaused: () => boolean;
  readonly setVisibleThreadKeys: (keys: ReadonlyArray<string>) => void;
  readonly setPaused: (paused: boolean) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function stringArraysEqual(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function createThreadPrefetchViewport(): ThreadPrefetchViewport {
  let visibleKeys: ReadonlyArray<string> = [];
  let paused = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  return {
    getVisibleThreadKeys: () => visibleKeys,
    isPaused: () => paused,
    setVisibleThreadKeys: (keys) => {
      if (stringArraysEqual(visibleKeys, keys)) return;
      visibleKeys = keys;
      notify();
    },
    setPaused: (next) => {
      if (paused === next) return;
      paused = next;
      notify();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export interface ThreadPrefetchRecord {
  readonly updatedAt: string;
  readonly fetchedAt: number;
}

export interface ThreadPrefetcherInput {
  readonly threads: readonly PrefetchableThread[];
  readonly visibleThreadKeys?: ReadonlyArray<string>;
  readonly enabled: boolean;
  readonly paused: boolean;
  readonly userOpenActive: boolean;
  readonly networkClass: PrefetchNetworkClass;
  readonly appState: string;
}

export interface ThreadPrefetcherDeps {
  readonly prefetchThread: (
    environmentId: EnvironmentId,
    threadId: ThreadId,
    options: {
      readonly expectedUpdatedAt: string;
      readonly signal: AbortSignal;
    },
  ) => Promise<PrefetchThreadSnapshotResult>;
  readonly getWarmUpdatedAt: (environmentId: EnvironmentId, threadId: ThreadId) => string | null;
  readonly canPrefetchThread?: (environmentId: EnvironmentId, threadId: ThreadId) => boolean;
  readonly scheduleIdle: (callback: () => void) => ScheduledIdleTask;
  readonly history?: Map<string, ThreadPrefetchRecord>;
  readonly now?: () => number;
  readonly cooldownMs?: number;
}

export function createThreadPrefetcher(deps: ThreadPrefetcherDeps) {
  const history = deps.history ?? new Map<string, ThreadPrefetchRecord>();
  const now = deps.now ?? (() => Date.now());
  const cooldownMs = deps.cooldownMs ?? PREFETCH_THREAD_COOLDOWN_MS;

  let currentInput: ThreadPrefetcherInput = {
    threads: [],
    visibleThreadKeys: [],
    enabled: false,
    paused: false,
    userOpenActive: false,
    networkClass: "unknown",
    appState: "active",
  };
  let disposed = false;
  let idleTask: ScheduledIdleTask | null = null;
  let cooldownTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: { readonly key: string; readonly controller: AbortController } | null = null;

  const clearScheduled = () => {
    if (idleTask !== null) {
      idleTask.cancel();
      idleTask = null;
    }
    if (cooldownTimer !== null) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
  };

  const abortInFlight = () => {
    if (inFlight !== null) {
      inFlight.controller.abort();
      inFlight = null;
    }
  };

  const currentBudget = () => {
    if (disposed || !currentInput.enabled || currentInput.paused || currentInput.userOpenActive) {
      return 0;
    }
    return prefetchBudgetForState({
      networkClass: currentInput.networkClass,
      appState: currentInput.appState,
    });
  };

  const scheduleDrain = () => {
    if (disposed || inFlight !== null || idleTask !== null || currentBudget() <= 0) return;
    if (cooldownTimer !== null) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
    idleTask = deps.scheduleIdle(() => {
      idleTask = null;
      void runNext();
    });
  };

  const runNext = async () => {
    const budget = currentBudget();
    if (budget <= 0 || inFlight !== null) return;

    const candidates = selectThreadsToPrewarm(currentInput.threads, {
      limit: budget,
      visibleThreadKeys: currentInput.visibleThreadKeys,
    });
    const timestamp = now();
    let nextCandidate: (typeof candidates)[number] | null = null;
    let earliestCooldownRemainingMs: number | null = null;

    for (const candidate of candidates) {
      if (
        deps.canPrefetchThread &&
        !deps.canPrefetchThread(candidate.environmentId, candidate.id)
      ) {
        continue;
      }
      const warmUpdatedAt = deps.getWarmUpdatedAt(candidate.environmentId, candidate.id);
      if (warmUpdatedAt !== null && warmUpdatedAt >= candidate.updatedAt) {
        continue;
      }
      const key = scopedThreadKey(candidate.environmentId, candidate.id);
      const record = history.get(key);
      if (record !== undefined) {
        if (record.updatedAt >= candidate.updatedAt) continue;
        const elapsed = timestamp - record.fetchedAt;
        if (elapsed < cooldownMs) {
          const remaining = cooldownMs - elapsed;
          if (earliestCooldownRemainingMs === null || remaining < earliestCooldownRemainingMs) {
            earliestCooldownRemainingMs = remaining;
          }
          continue;
        }
      }
      nextCandidate = candidate;
      break;
    }

    if (nextCandidate === null) {
      if (earliestCooldownRemainingMs !== null && cooldownTimer === null && !disposed) {
        cooldownTimer = setTimeout(
          () => {
            cooldownTimer = null;
            scheduleDrain();
          },
          Math.max(1, earliestCooldownRemainingMs),
        );
      }
      return;
    }

    const key = scopedThreadKey(nextCandidate.environmentId, nextCandidate.id);
    const controller = new AbortController();
    inFlight = { key, controller };
    try {
      const result = await deps.prefetchThread(nextCandidate.environmentId, nextCandidate.id, {
        expectedUpdatedAt: nextCandidate.updatedAt,
        signal: controller.signal,
      });
      if (!controller.signal.aborted && !disposed) {
        history.set(key, {
          updatedAt:
            result._tag === "skipped"
              ? (history.get(key)?.updatedAt ?? "")
              : nextCandidate.updatedAt,
          fetchedAt: now(),
        });
      }
    } catch {
      if (!controller.signal.aborted && !disposed) {
        history.set(key, {
          updatedAt: history.get(key)?.updatedAt ?? "",
          fetchedAt: now(),
        });
      }
    } finally {
      if (inFlight?.controller === controller) {
        inFlight = null;
      }
    }

    if (!disposed && currentBudget() > 0) {
      scheduleDrain();
    }
  };

  return {
    update: (next: ThreadPrefetcherInput) => {
      currentInput = next;
      if (currentBudget() <= 0) {
        clearScheduled();
        abortInFlight();
        return;
      }
      scheduleDrain();
    },
    dispose: () => {
      disposed = true;
      clearScheduled();
      abortInFlight();
    },
  };
}
