import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useEffect, useRef } from "react";
import { AppState } from "react-native";

import {
  getPrefetchNetworkClass,
  subscribePrefetchNetworkClass,
} from "../connection/network-class";
import {
  isLaunchSplashHidden,
  subscribeLaunchSplashHidden,
} from "../features/home/home-launch-splash";
import { runAfterInteractions } from "../lib/afterInteractions";
import { appAtomRegistry } from "./atom-registry";
import {
  createThreadPrefetcher,
  createThreadPrefetchViewport,
  selectThreadsToPrewarm,
  type ThreadPrefetchRecord,
  type ThreadPrefetchViewport,
} from "./thread-prefetcher";
import {
  canStartLoadingEnvironmentThread,
  environmentThreads,
  isUserThreadOpenActive,
  subscribeUserThreadOpen,
} from "./threads";

export { createThreadPrefetchViewport, selectThreadsToPrewarm, type ThreadPrefetchViewport };

const PREWARM_SPLASH_FALLBACK_MS = 2_000;
const sharedPrefetchHistory = new Map<string, ThreadPrefetchRecord>();

export function resetThreadPrefetchHistoryForTests(): void {
  sharedPrefetchHistory.clear();
}

export interface UsePrewarmVisibleThreadsOptions {
  readonly viewport?: ThreadPrefetchViewport;
  readonly paused?: boolean;
}

interface PrefetchSyncInput {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly enabled: boolean;
  readonly externalPaused: boolean;
  readonly viewport: ThreadPrefetchViewport | undefined;
}

/**
 * Gently warms visible and high-priority threads into RAM (Stage 1: Disk→RAM, Stage 2: one-shot
 * bounded HTTP snapshot without opening WS subscriptions) on both iOS and Android while idle.
 */
export function usePrewarmVisibleThreads(
  threads: readonly EnvironmentThreadShell[],
  enabled: boolean,
  options?: UsePrewarmVisibleThreadsOptions,
) {
  const viewport = options?.viewport;
  const externalPaused = options?.paused ?? false;
  const syncInputRef = useRef<((next: PrefetchSyncInput) => void) | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives background thread prefetching from external splash, AppState, network, viewport, and user-open signals
  useEffect(() => {
    const prefetcher = createThreadPrefetcher({
      prefetchThread: (environmentId, threadId, prefetchOptions) =>
        environmentThreads.prefetchThreadSnapshot(
          appAtomRegistry,
          environmentId,
          threadId,
          prefetchOptions,
        ),
      getWarmUpdatedAt: (environmentId, threadId) =>
        environmentThreads.getWarmThreadUpdatedAt(appAtomRegistry, environmentId, threadId),
      canPrefetchThread: canStartLoadingEnvironmentThread,
      scheduleIdle: runAfterInteractions,
      history: sharedPrefetchHistory,
    });

    let latest: PrefetchSyncInput = {
      threads: [],
      enabled: false,
      externalPaused: false,
      viewport: undefined,
    };
    let splashReady = isLaunchSplashHidden();
    let activeViewport: ThreadPrefetchViewport | undefined;
    let unsubscribeViewport: (() => void) | null = null;

    const sync = () => {
      prefetcher.update({
        threads: latest.threads,
        visibleThreadKeys: latest.viewport?.getVisibleThreadKeys() ?? [],
        enabled: latest.enabled && splashReady,
        paused: latest.externalPaused || (latest.viewport?.isPaused() ?? false),
        userOpenActive: isUserThreadOpenActive(),
        networkClass: getPrefetchNetworkClass(),
        appState: AppState.currentState ?? "active",
      });
    };

    syncInputRef.current = (next) => {
      latest = next;
      if (next.viewport !== activeViewport) {
        unsubscribeViewport?.();
        activeViewport = next.viewport;
        unsubscribeViewport = next.viewport ? next.viewport.subscribe(sync) : null;
      }
      sync();
    };

    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let unsubscribeSplash: (() => void) | null = null;
    if (!splashReady) {
      const markReady = () => {
        if (splashReady) return;
        splashReady = true;
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        sync();
      };
      unsubscribeSplash = subscribeLaunchSplashHidden(markReady);
      fallbackTimer = setTimeout(markReady, PREWARM_SPLASH_FALLBACK_MS);
    }

    const appStateSubscription = AppState.addEventListener("change", sync);
    const unsubscribeNetwork = subscribePrefetchNetworkClass(sync);
    const unsubscribeUserOpen = subscribeUserThreadOpen(sync);

    return () => {
      syncInputRef.current = null;
      unsubscribeSplash?.();
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      appStateSubscription.remove();
      unsubscribeNetwork();
      unsubscribeUserOpen();
      unsubscribeViewport?.();
      prefetcher.dispose();
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes latest thread shells and visibility into the external background prefetcher without recreating subscriptions
  useEffect(() => {
    syncInputRef.current?.({ threads, enabled, externalPaused, viewport });
  }, [threads, enabled, externalPaused, viewport]);
}
