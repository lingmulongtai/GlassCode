import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const hookHarness = vi.hoisted(() => ({
  platformOs: "ios" as "ios" | "android",
  appState: "active" as string,
  appStateListeners: new Set<(state: string) => void>(),
  splashHidden: true,
  splashListeners: new Set<() => void>(),
  prefetchCalls: [] as Array<{ readonly environmentId: string; readonly threadId: string }>,
  userOpenActive: false,
  userOpenListeners: new Set<() => void>(),
  cleanups: [] as Array<() => void>,
}));

vi.mock("react", () => ({
  useRef: <T>(initial: T) => ({ current: initial }),
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (typeof cleanup === "function") hookHarness.cleanups.push(cleanup);
  },
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return hookHarness.platformOs;
    },
  },
  AppState: {
    get currentState() {
      return hookHarness.appState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      hookHarness.appStateListeners.add(listener);
      return {
        remove: () => {
          hookHarness.appStateListeners.delete(listener);
        },
      };
    },
  },
}));

vi.mock("../features/home/home-launch-splash", () => ({
  isLaunchSplashHidden: () => hookHarness.splashHidden,
  subscribeLaunchSplashHidden: (listener: () => void) => {
    hookHarness.splashListeners.add(listener);
    return () => {
      hookHarness.splashListeners.delete(listener);
    };
  },
}));

vi.mock("../lib/afterInteractions", () => ({
  runAfterInteractions: (fn: () => void) => {
    let canceled = false;
    queueMicrotask(() => {
      if (!canceled) fn();
    });
    return {
      cancel: () => {
        canceled = true;
      },
    };
  },
}));

vi.mock("./threads", () => ({
  canStartLoadingEnvironmentThread: () => true,
  isUserThreadOpenActive: () => hookHarness.userOpenActive,
  subscribeUserThreadOpen: (listener: () => void) => {
    hookHarness.userOpenListeners.add(listener);
    return () => {
      hookHarness.userOpenListeners.delete(listener);
    };
  },
  environmentThreads: {
    getWarmThreadUpdatedAt: () => null,
    prefetchThreadSnapshot: (_registry: unknown, environmentId: string, threadId: string) => {
      hookHarness.prefetchCalls.push({ environmentId, threadId });
      return Promise.resolve({ _tag: "warmed-from-cache" as const });
    },
  },
}));

import { classifyPrefetchNetworkState, setPrefetchNetworkClass } from "../connection/network-class";
import {
  createThreadPrefetcher,
  createThreadPrefetchViewport,
  PREFETCH_CELLULAR_BUDGET,
  PREFETCH_WIFI_BUDGET,
  prefetchBudgetForState,
  selectThreadsToPrewarm,
  type PrefetchableThread,
} from "./thread-prefetcher";
import {
  resetThreadPrefetchHistoryForTests,
  usePrewarmVisibleThreads,
} from "./use-prewarm-visible-threads";

const env = EnvironmentId.make("env-1");

function thread(
  id: string,
  updatedAt: string,
  opts?: {
    archivedAt?: string | null;
    deletedAt?: string | null;
    pinnedAt?: string | null;
    settledAt?: string | null;
    hasPendingApprovals?: boolean;
    hasPendingUserInput?: boolean;
    lastVisitedAt?: string | null;
    running?: boolean;
  },
): PrefetchableThread {
  return {
    environmentId: env,
    id: ThreadId.make(id),
    updatedAt,
    archivedAt: opts?.archivedAt ?? null,
    deletedAt: opts?.deletedAt ?? null,
    pinnedAt: opts?.pinnedAt ?? null,
    settledAt: opts?.settledAt ?? null,
    hasPendingApprovals: opts?.hasPendingApprovals ?? false,
    hasPendingUserInput: opts?.hasPendingUserInput ?? false,
    lastVisitedAt: opts?.lastVisitedAt ?? null,
    runtime: opts?.running
      ? {
          status: "running",
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: null,
          lastError: null,
          updatedAt,
        }
      : null,
  };
}

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

afterEach(() => {
  for (const cleanup of hookHarness.cleanups.splice(0)) cleanup();
  vi.useRealTimers();
  hookHarness.platformOs = "ios";
  hookHarness.appState = "active";
  hookHarness.appStateListeners.clear();
  hookHarness.splashHidden = true;
  hookHarness.splashListeners.clear();
  hookHarness.prefetchCalls.length = 0;
  hookHarness.userOpenActive = false;
  hookHarness.userOpenListeners.clear();
  setPrefetchNetworkClass("unknown");
  resetThreadPrefetchHistoryForTests();
});

describe("selectThreadsToPrewarm & prefetchBudgetForState", () => {
  it("orders visible rows first, then pending/active/unread/pinned, then recent active and settled", () => {
    const picked = selectThreadsToPrewarm(
      [
        thread("archived", "2026-12-14T12:00:00Z", { archivedAt: "2026-12-14T12:00:00Z" }),
        thread("deleted", "2026-12-14T12:00:00Z", { deletedAt: "2026-12-14T12:00:00Z" }),
        thread("settled", "2026-12-14T11:00:00Z", { settledAt: "2026-12-14T11:00:00Z" }),
        thread("recent-active", "2026-12-14T10:30:00Z"),
        thread("pinned", "2026-12-14T08:00:00Z", { pinnedAt: "2026-12-14T08:00:00Z" }),
        thread("unread", "2026-12-14T09:00:00Z", { lastVisitedAt: "2026-12-14T08:00:00Z" }),
        thread("working", "2026-12-14T07:00:00Z", { running: true }),
        thread("approval", "2026-12-14T06:00:00Z", { hasPendingApprovals: true }),
        thread("visible-b", "2026-12-14T05:00:00Z"),
        thread("visible-a", "2026-12-14T04:00:00Z"),
      ],
      {
        limit: 10,
        visibleThreadKeys: [`${env}:visible-a`, `${env}:visible-b`],
      },
    );

    expect(picked.map((item) => item.id)).toEqual([
      ThreadId.make("visible-a"),
      ThreadId.make("visible-b"),
      ThreadId.make("approval"),
      ThreadId.make("working"),
      ThreadId.make("unread"),
      ThreadId.make("pinned"),
      ThreadId.make("recent-active"),
      ThreadId.make("settled"),
    ]);
  });

  it("caps budget to 10 on Wi-Fi, 4 on cellular, and 0 when offline or backgrounded", () => {
    expect(prefetchBudgetForState({ networkClass: "wifi", appState: "active" })).toBe(
      PREFETCH_WIFI_BUDGET,
    );
    expect(prefetchBudgetForState({ networkClass: "cellular", appState: "active" })).toBe(
      PREFETCH_CELLULAR_BUDGET,
    );
    expect(prefetchBudgetForState({ networkClass: "offline", appState: "active" })).toBe(0);
    expect(prefetchBudgetForState({ networkClass: "wifi", appState: "background" })).toBe(0);
    expect(prefetchBudgetForState({ networkClass: "cellular", appState: "inactive" })).toBe(0);
    expect(classifyPrefetchNetworkState({ isConnected: true, type: "WIFI" })).toBe("wifi");
    expect(classifyPrefetchNetworkState({ isConnected: true, type: "ETHERNET" })).toBe("wifi");
    expect(classifyPrefetchNetworkState({ isConnected: true, type: "CELLULAR" })).toBe("cellular");
    expect(classifyPrefetchNetworkState({ isConnected: false, type: "WIFI" })).toBe("offline");
  });
});

describe("createThreadPrefetcher", () => {
  it("runs strictly serially (concurrency=1), pauses & aborts on scroll/offline/background/user-open, respects cellular vs Wi-Fi cap, and enforces cooldown", async () => {
    let clock = 10_000;
    let activeCount = 0;
    let maxConcurrency = 0;
    const resolvers = new Map<
      string,
      (value: { readonly _tag: "warmed-from-cache" | "prefetched" | "skipped" }) => void
    >();
    const abortedKeys: string[] = [];
    const started: string[] = [];
    const warmMap = new Map<string, string>();

    const prefetcher = createThreadPrefetcher({
      prefetchThread: (_environmentId, threadId, options) => {
        activeCount += 1;
        maxConcurrency = Math.max(maxConcurrency, activeCount);
        started.push(String(threadId));
        return new Promise((resolve) => {
          options.signal.addEventListener("abort", () => {
            abortedKeys.push(String(threadId));
            activeCount -= 1;
            resolve({ _tag: "skipped" });
          });
          resolvers.set(String(threadId), (result) => {
            activeCount -= 1;
            if (result._tag !== "skipped") {
              warmMap.set(String(threadId), options.expectedUpdatedAt);
            }
            resolve(result);
          });
        });
      },
      getWarmUpdatedAt: (_envId, threadId) => warmMap.get(String(threadId)) ?? null,
      scheduleIdle: (cb) => {
        let canceled = false;
        queueMicrotask(() => {
          if (!canceled) cb();
        });
        return {
          cancel: () => {
            canceled = true;
          },
        };
      },
      now: () => clock,
      cooldownMs: 30_000,
    });

    const threads = Array.from({ length: 12 }, (_, index) =>
      thread(`t-${index}`, `2026-12-14T10:${String(59 - index).padStart(2, "0")}:00Z`),
    );

    // Offline and backgrounded do nothing.
    prefetcher.update({
      threads,
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "offline",
      appState: "active",
    });
    await flushMicrotasks();
    expect(started).toEqual([]);

    prefetcher.update({
      threads,
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "wifi",
      appState: "background",
    });
    await flushMicrotasks();
    expect(started).toEqual([]);

    // Cellular runs serially and caps at 4 threads.
    prefetcher.update({
      threads,
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "cellular",
      appState: "active",
    });
    await flushMicrotasks();
    expect(started).toEqual(["t-0"]);
    expect(maxConcurrency).toBe(1);

    // Scrolling pauses and immediately aborts in-flight prefetch.
    prefetcher.update({
      threads,
      enabled: true,
      paused: true,
      userOpenActive: false,
      networkClass: "cellular",
      appState: "active",
    });
    expect(abortedKeys).toEqual(["t-0"]);

    // User-initiated thread open also keeps prefetcher paused.
    prefetcher.update({
      threads,
      enabled: true,
      paused: false,
      userOpenActive: true,
      networkClass: "cellular",
      appState: "active",
    });
    await flushMicrotasks();
    expect(started).toEqual(["t-0"]);

    // Resume on cellular: completes 4 threads serially and stops at cellular budget (4).
    prefetcher.update({
      threads,
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "cellular",
      appState: "active",
    });
    await flushMicrotasks();
    for (const id of ["t-0", "t-1", "t-2", "t-3"]) {
      expect(resolvers.has(id)).toBe(true);
      resolvers.get(id)!({ _tag: "warmed-from-cache" });
      resolvers.delete(id);
      await flushMicrotasks();
    }
    expect(maxConcurrency).toBe(1);
    expect(started).toEqual(["t-0", "t-0", "t-1", "t-2", "t-3"]);

    // Switching to Wi-Fi expands budget to 10 (warms t-4..t-9, skipping already-warm t-0..t-3).
    prefetcher.update({
      threads,
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "wifi",
      appState: "active",
    });
    await flushMicrotasks();
    for (const id of ["t-4", "t-5", "t-6", "t-7", "t-8", "t-9"]) {
      expect(resolvers.has(id)).toBe(true);
      resolvers.get(id)!({ _tag: "prefetched" });
      resolvers.delete(id);
      await flushMicrotasks();
    }
    // t-10 and t-11 stay outside the 10-thread Wi-Fi budget.
    expect(started.includes("t-10")).toBe(false);

    // Updating t-0 within 30s cooldown does NOT thrash; after 30s it re-warms.
    const updatedThreads = [thread("t-0", "2026-12-14T11:30:00Z"), ...threads.slice(1)];
    clock += 5_000;
    prefetcher.update({
      threads: updatedThreads,
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "cellular",
      appState: "active",
    });
    await flushMicrotasks();
    expect(started.at(-1)).toBe("t-9");

    clock += 30_000;
    prefetcher.update({
      threads: updatedThreads,
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "cellular",
      appState: "active",
    });
    await flushMicrotasks();
    expect(started.at(-1)).toBe("t-0");
    resolvers.get("t-0")!({ _tag: "prefetched" });
    await flushMicrotasks();

    prefetcher.dispose();
  });

  it("skips threads already warm and up-to-date in RAM with zero disk or network calls", async () => {
    const started: string[] = [];
    const prefetcher = createThreadPrefetcher({
      prefetchThread: (_envId, threadId) => {
        started.push(String(threadId));
        return Promise.resolve({ _tag: "warmed-from-cache" });
      },
      getWarmUpdatedAt: (_envId, threadId) =>
        String(threadId) === "warm-thread" ? "2026-12-14T10:00:00Z" : null,
      scheduleIdle: (cb) => {
        queueMicrotask(cb);
        return { cancel: () => {} };
      },
    });

    prefetcher.update({
      threads: [
        thread("warm-thread", "2026-12-14T10:00:00Z"),
        thread("cold-thread", "2026-12-14T09:00:00Z"),
      ],
      enabled: true,
      paused: false,
      userOpenActive: false,
      networkClass: "wifi",
      appState: "active",
    });
    await flushMicrotasks();
    expect(started).toEqual(["cold-thread"]);
    prefetcher.dispose();
  });

  it("notifies viewport listeners only when visible keys or pause state actually change", () => {
    const viewport = createThreadPrefetchViewport();
    const notifications = vi.fn();
    const unsubscribe = viewport.subscribe(notifications);

    viewport.setPaused(false);
    expect(notifications).toHaveBeenCalledTimes(0);

    viewport.setPaused(true);
    viewport.setPaused(true);
    expect(notifications).toHaveBeenCalledTimes(1);

    viewport.setVisibleThreadKeys(["a", "b"]);
    viewport.setVisibleThreadKeys(["a", "b"]);
    expect(notifications).toHaveBeenCalledTimes(2);

    viewport.setVisibleThreadKeys(["b", "a"]);
    expect(notifications).toHaveBeenCalledTimes(3);

    unsubscribe();
    viewport.setPaused(false);
    expect(notifications).toHaveBeenCalledTimes(3);
  });
});

describe("usePrewarmVisibleThreads", () => {
  it.each(["ios", "android"] as const)(
    "runs on %s, waits while viewport is scrolling, and warms visible rows first once settled",
    async (os) => {
      hookHarness.platformOs = os;
      setPrefetchNetworkClass("wifi");
      const viewport = createThreadPrefetchViewport();
      const threads = [
        thread("first", "2026-12-14T10:00:00Z"),
        thread("second", "2026-12-14T09:00:00Z"),
      ] as unknown as Parameters<typeof usePrewarmVisibleThreads>[0];

      viewport.setPaused(true);
      usePrewarmVisibleThreads(threads, true, { viewport });
      await flushMicrotasks();
      expect(hookHarness.prefetchCalls).toEqual([]);

      viewport.setVisibleThreadKeys([`${env}:second`]);
      viewport.setPaused(false);
      await flushMicrotasks();
      expect(hookHarness.prefetchCalls.map((call) => call.threadId)).toEqual(["second", "first"]);
    },
  );
});
