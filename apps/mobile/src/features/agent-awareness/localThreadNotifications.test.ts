import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ShellSnapshot } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";

const envId = EnvironmentId.make("offline-env");
const threadId = ThreadId.make("thread-1");
const rawThread = makeRawThreadShell({ id: threadId, settledOverride: null, settledAt: null });
const settledThread = {
  ...rawThread,
  settledOverride: "settled" as const,
  settledAt: DateTime.makeUnsafe("2026-09-12T10:05:00.000Z"),
};

const state = vi.hoisted(() => ({
  shellStatus: "cached" as "empty" | "cached" | "synchronizing" | "live",
  rawSnapshot: null as OrchestrationV2ShellSnapshot | null,
  overlaidSnapshot: null as OrchestrationV2ShellSnapshot | null,
  appActive: true,
  deepLinkOnScreen: null as string | null,
  activeListeners: new Set<() => void>(),
  screenListeners: new Set<(deepLink: string | null) => void>(),
  presentLocalNotification: vi.fn((..._args: unknown[]) => Promise.resolve(true)),
  updateAndroidLocalBackgroundMonitor: vi.fn(),
  stopAndroidLocalBackgroundMonitor: vi.fn(),
  rawAtom: null as Atom.Writable<{
    snapshot: Option.Option<OrchestrationV2ShellSnapshot>;
    status: "empty" | "cached" | "synchronizing" | "live";
    error: Option.Option<string>;
    generation: number;
    removedAt: Map<string, number>;
  }> | null,
  prefsAtom: null as Atom.Writable<AsyncResult.AsyncResult<Record<string, unknown>>> | null,
  registry: null as AtomRegistry.AtomRegistry | null,
}));

vi.mock("expo-notifications", () => ({
  getPresentedNotificationsAsync: async () => [],
  dismissNotificationAsync: async () => {},
}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("../../lib/appState", () => ({
  isAppActive: () => state.appActive,
  subscribeAppActive: (listener: () => void) => {
    state.activeListeners.add(listener);
    return () => state.activeListeners.delete(listener);
  },
}));
vi.mock("../../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  state.registry = AtomRegistry.make();
  return { appAtomRegistry: state.registry };
});
vi.mock("../../connection/catalog", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make({
        isReady: true,
        entries: new Map([["offline-env", { enabled: true }]]),
      }),
    },
  };
});
vi.mock("../../state/shell", async () => {
  const { Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const writable = Atom.make({
    snapshot: Option.fromNullishOr(state.rawSnapshot),
    status: state.shellStatus,
    error: Option.none<string>(),
    generation: 1,
    removedAt: new Map<string, number>(),
  });
  state.rawAtom = writable;
  return {
    environmentShell: {
      stateValueAtom: Atom.family((_environmentId: string) =>
        Atom.make((get) => {
          const base = get(writable);
          return {
            ...base,
            snapshot: Option.fromNullishOr(state.rawSnapshot),
            status: state.shellStatus,
          };
        }),
      ),
    },
  };
});
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    threadEnvironment: {
      snapshotAtom: Atom.family((_environmentId: string) =>
        Atom.make(() => state.overlaidSnapshot),
      ),
    },
  };
});
vi.mock("@t3tools/client-runtime/state/runtime", () => ({
  runAtomCommand: vi.fn(async () => ({ _tag: "Success" })),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { refreshProviders: { label: "refresh-providers" } },
}));
vi.mock("../../state/preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const prefs = Atom.make<AsyncResult.AsyncResult<Record<string, unknown>>>(AsyncResult.initial());
  state.prefsAtom = prefs;
  return { mobilePreferencesAtom: prefs };
});
vi.mock("../../state/entities", () => ({ waitForThreadProjectIcon: async () => null }));
vi.mock("../../widgets/publishAgentActivityWidget", () => ({
  publishAndroidAgentActivitySources: () => {},
}));
vi.mock("./androidNotifications", () => ({
  setAndroidNotificationLargeIcon: async () => false,
  stopAndroidLocalBackgroundMonitor: () => state.stopAndroidLocalBackgroundMonitor(),
  syncAndroidAlertSound: () => {},
  updateAndroidLocalBackgroundMonitor: (payload: unknown) =>
    state.updateAndroidLocalBackgroundMonitor(payload),
}));
vi.mock("./localNotificationDelivery", () => ({
  presentLocalNotification: (...args: unknown[]) => state.presentLocalNotification(...args),
}));
vi.mock("./notificationNavigation", () => ({
  getAgentNotificationDeepLinkOnScreen: () => state.deepLinkOnScreen,
  subscribeAgentNotificationThreadOnScreen: (listener: (deepLink: string | null) => void) => {
    state.screenListeners.add(listener);
    return () => state.screenListeners.delete(listener);
  },
}));
vi.mock("./remoteRegistration", () => ({
  agentAwarenessNotificationsReady: () => false,
  subscribeAgentAwarenessRegistrationStatus: () => () => {},
}));

import {
  COMPLETION_CONFIRM_GRACE_MS,
  installLocalThreadNotifications,
  localThreadSourcesAtom,
} from "./localThreadNotifications";

function pushShell(
  status: "empty" | "cached" | "synchronizing" | "live",
  snapshot: OrchestrationV2ShellSnapshot | null,
) {
  state.shellStatus = status;
  state.rawSnapshot = snapshot;
  state.overlaidSnapshot = null;
  state.registry!.set(state.rawAtom!, {
    snapshot: Option.fromNullishOr(snapshot),
    status,
    error: Option.none(),
    generation: Math.random(),
    removedAt: new Map(),
  });
}

describe("localThreadSourcesAtom", () => {
  afterEach(() => {
    vi.useRealTimers();
    state.presentLocalNotification.mockClear();
    state.updateAndroidLocalBackgroundMonitor.mockClear();
    state.stopAndroidLocalBackgroundMonitor.mockClear();
    state.appActive = true;
    state.deepLinkOnScreen = null;
    state.overlaidSnapshot = null;
  });

  it("reflects offline-settled threads from threadEnvironment.snapshotAtom while keeping shell.status", () => {
    state.shellStatus = "cached";
    state.rawSnapshot = {
      snapshotSequence: 1,
      schemaVersion: 2,
      projects: [],
      archivedThreads: [],
      threads: [rawThread],
    };
    state.overlaidSnapshot = {
      ...state.rawSnapshot,
      threads: [settledThread],
    };

    const registry = AtomRegistry.make();
    try {
      const [source] = registry.get(localThreadSourcesAtom);
      expect(source?.environmentId).toBe(envId);
      expect(source?.shell.status).toBe("cached");
      expect(Option.getOrNull(source!.shell.snapshot)?.threads[0]?.settledOverride).toBe("settled");
    } finally {
      registry.dispose();
    }
  });

  it("does not swallow alerts raised while mobilePreferencesAtom is still loading", () => {
    const now = Date.parse("2026-04-01T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const runningThread = makeRawThreadShell({
      id: threadId,
      status: "running",
      latestRunId: RunId.make("run-1"),
      updatedAt: DateTime.makeUnsafe(now),
      pendingRuntimeRequest: null,
    });
    const approvalThread = makeRawThreadShell({
      id: threadId,
      status: "running",
      latestRunId: RunId.make("run-1"),
      updatedAt: DateTime.makeUnsafe(now + 100),
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("req-startup"),
        kind: "command",
        createdAt: DateTime.makeUnsafe(now + 100),
      },
    });

    state.registry!.set(state.prefsAtom!, AsyncResult.initial());
    pushShell("live", {
      snapshotSequence: 1,
      schemaVersion: 2,
      projects: [],
      archivedThreads: [],
      threads: [runningThread],
    });

    const dispose = installLocalThreadNotifications();
    try {
      // Transition happens before preferences finish loading.
      pushShell("live", {
        snapshotSequence: 2,
        schemaVersion: 2,
        projects: [],
        archivedThreads: [],
        threads: [approvalThread],
      });
      expect(state.presentLocalNotification).not.toHaveBeenCalled();

      // Once preferences resolve, the pending alert is delivered instead of dropped.
      state.registry!.set(state.prefsAtom!, AsyncResult.success({}));
      expect(state.presentLocalNotification).toHaveBeenCalledTimes(1);
    } finally {
      dispose();
    }
  });

  it("does not schedule a completion timer when the finished thread is already visible on screen", () => {
    const now = Date.parse("2026-04-01T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const runningThread = makeRawThreadShell({
      id: threadId,
      status: "running",
      latestRunId: RunId.make("run-on-screen"),
      updatedAt: DateTime.makeUnsafe(now),
      lastVisitedAt: null,
    });
    const completedThread = makeRawThreadShell({
      id: threadId,
      status: "completed",
      latestRunId: RunId.make("run-on-screen"),
      latestRunCompletedAt: DateTime.makeUnsafe(now + 500),
      updatedAt: DateTime.makeUnsafe(now + 500),
      lastVisitedAt: null,
    });

    state.appActive = true;
    state.deepLinkOnScreen = `/threads/${encodeURIComponent(envId)}/${encodeURIComponent(threadId)}`;
    state.registry!.set(state.prefsAtom!, AsyncResult.success({}));
    pushShell("live", {
      snapshotSequence: 1,
      schemaVersion: 2,
      projects: [],
      archivedThreads: [],
      threads: [runningThread],
    });

    const dispose = installLocalThreadNotifications();
    try {
      // Thread completes while user is viewing it on screen.
      pushShell("live", {
        snapshotSequence: 2,
        schemaVersion: 2,
        projects: [],
        archivedThreads: [],
        threads: [completedThread],
      });

      // User navigates away / locks phone 2s later: must NOT fire a stale completion notification.
      vi.advanceTimersByTime(2_000);
      state.appActive = false;
      state.deepLinkOnScreen = null;
      for (const listener of state.screenListeners) listener(null);
      for (const listener of state.activeListeners) listener();

      vi.advanceTimersByTime(COMPLETION_CONFIRM_GRACE_MS + 1_000);
      expect(state.presentLocalNotification).not.toHaveBeenCalled();
    } finally {
      dispose();
    }
  });

  it("ignores latestVisibleMessage-only shell deltas and deduplicates Android background monitor updates", () => {
    const now = Date.parse("2026-04-01T12:00:00.000Z");
    const runningThread = makeRawThreadShell({
      id: threadId,
      title: "Fix latency",
      status: "running",
      latestRunId: RunId.make("run-stream"),
      updatedAt: DateTime.makeUnsafe(now),
      latestVisibleMessage: {
        id: "msg-1" as never,
        role: "assistant",
        text: "Step 1",
        updatedAt: DateTime.makeUnsafe(now),
      },
    });
    state.registry!.set(state.prefsAtom!, AsyncResult.success({}));
    pushShell("live", {
      snapshotSequence: 1,
      schemaVersion: 2,
      projects: [],
      archivedThreads: [],
      threads: [runningThread],
    });

    const dispose = installLocalThreadNotifications();
    try {
      expect(state.updateAndroidLocalBackgroundMonitor).toHaveBeenCalledTimes(1);

      // Streaming text preview + sequence churn leaves alert fields identical -> no monitor bridge call.
      pushShell("live", {
        snapshotSequence: 2,
        schemaVersion: 2,
        projects: [],
        archivedThreads: [],
        threads: [
          {
            ...runningThread,
            updatedAt: DateTime.makeUnsafe(now + 100),
            latestVisibleMessage: {
              ...runningThread.latestVisibleMessage!,
              text: "Step 1, 2, 3",
              updatedAt: DateTime.makeUnsafe(now + 100),
            },
          },
        ],
      });
      expect(state.updateAndroidLocalBackgroundMonitor).toHaveBeenCalledTimes(1);

      // Real title change updates the background monitor notification once.
      pushShell("live", {
        snapshotSequence: 3,
        schemaVersion: 2,
        projects: [],
        archivedThreads: [],
        threads: [{ ...runningThread, title: "Fix latency (done soon)" }],
      });
      expect(state.updateAndroidLocalBackgroundMonitor).toHaveBeenCalledTimes(2);
    } finally {
      dispose();
    }
  });
});
