import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useEffect } from "react";
import { Platform } from "react-native";

import {
  isLaunchSplashHidden,
  subscribeLaunchSplashHidden,
} from "../features/home/home-launch-splash";
import { runAfterInteractions, type ScheduledIdleTask } from "../lib/afterInteractions";
import { scopedThreadKey } from "../lib/scopedEntities";
import { startOpeningEnvironmentThread } from "./threads";

const MAX_PREWARMED_THREADS = 2;
const PREWARM_SPLASH_FALLBACK_MS = 2_000;
const prewarmedThreadKeys = new Set<string>();

/** Picks the top non-archived active threads to warm into the local snapshot cache while idle. */
export function selectThreadsToPrewarm(
  threads: readonly Pick<
    EnvironmentThreadShell,
    "environmentId" | "id" | "archivedAt" | "deletedAt" | "pinnedAt" | "settledAt" | "updatedAt"
  >[],
  limit = MAX_PREWARMED_THREADS,
): readonly Pick<EnvironmentThreadShell, "environmentId" | "id">[] {
  if (limit <= 0 || threads.length === 0) return [];
  const candidates = threads.filter(
    (thread) => thread.archivedAt === null && thread.deletedAt === null,
  );
  if (candidates.length === 0) return [];
  const active = candidates.filter((thread) => thread.settledAt === null);
  const pool = active.length >= limit ? active : candidates;
  const sorted = [...pool].sort((a, b) => {
    const aPinned = a.pinnedAt !== null ? 1 : 0;
    const bPinned = b.pinnedAt !== null ? 1 : 0;
    if (aPinned !== bPinned) return bPinned - aPinned;
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  return sorted.slice(0, limit).map((thread) => ({
    environmentId: thread.environmentId,
    id: thread.id,
  }));
}

/**
 * Gently warms the top visible threads' snapshots after launch splash hides so tapping a thread on
 * Android phone or tablet split-view renders messages immediately instead of sitting on a loader.
 */
export function usePrewarmVisibleThreads(
  threads: readonly EnvironmentThreadShell[],
  enabled: boolean,
) {
  const targets = enabled && Platform.OS === "android" ? selectThreadsToPrewarm(threads) : [];
  const targetSignature = targets
    .map((thread) => `${String(thread.environmentId)}\0${String(thread.id)}`)
    .join("|");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- warms top visible thread snapshots post-splash idle so opening a thread renders immediately
  useEffect(() => {
    if (targetSignature === "") return;
    const pending = targetSignature
      .split("|")
      .map((entry) => {
        const [environmentId, threadId] = entry.split("\0");
        return environmentId && threadId
          ? { environmentId: EnvironmentId.make(environmentId), id: ThreadId.make(threadId) }
          : null;
      })
      .filter(
        (thread): thread is { readonly environmentId: EnvironmentId; readonly id: ThreadId } =>
          thread !== null &&
          !prewarmedThreadKeys.has(scopedThreadKey(thread.environmentId, thread.id)),
      );
    if (pending.length === 0) return;

    let interactionHandle: ScheduledIdleTask | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const warm = () => {
      if (interactionHandle !== null) return;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      interactionHandle = runAfterInteractions(() => {
        interactionHandle = null;
        for (const thread of pending) {
          const key = scopedThreadKey(thread.environmentId, thread.id);
          if (prewarmedThreadKeys.has(key)) continue;
          prewarmedThreadKeys.add(key);
          startOpeningEnvironmentThread(thread.environmentId, thread.id);
        }
      });
    };

    if (isLaunchSplashHidden()) {
      warm();
      return () => {
        interactionHandle?.cancel();
      };
    }

    const unsubscribe = subscribeLaunchSplashHidden(warm);
    fallbackTimer = setTimeout(warm, PREWARM_SPLASH_FALLBACK_MS);
    return () => {
      unsubscribe();
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      interactionHandle?.cancel();
    };
  }, [targetSignature]);
}
