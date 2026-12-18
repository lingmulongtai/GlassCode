import { EnvironmentId, ThreadId, type OrchestrationV2ShellSnapshot } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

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
}));

vi.mock("expo-notifications", () => ({}));
vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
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
  return {
    environmentShell: {
      stateValueAtom: Atom.family((_environmentId: string) =>
        Atom.make(() => ({
          snapshot: Option.fromNullishOr(state.rawSnapshot),
          status: state.shellStatus,
          error: Option.none<string>(),
          generation: 1,
          removedAt: new Map(),
        })),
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
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/preferences", () => ({ mobilePreferencesAtom: {} }));
vi.mock("../../state/entities", () => ({ waitForThreadProjectIcon: async () => null }));
vi.mock("../../widgets/publishAgentActivityWidget", () => ({
  publishAndroidAgentActivitySources: () => {},
}));
vi.mock("./androidNotifications", () => ({
  setAndroidNotificationLargeIcon: async () => false,
  stopAndroidLocalBackgroundMonitor: () => {},
  syncAndroidAlertSound: () => {},
  updateAndroidLocalBackgroundMonitor: () => {},
}));
vi.mock("./localNotificationDelivery", () => ({ presentLocalNotification: async () => false }));
vi.mock("./notificationNavigation", () => ({
  getAgentNotificationDeepLinkOnScreen: () => null,
  subscribeAgentNotificationThreadOnScreen: () => () => {},
}));
vi.mock("./remoteRegistration", () => ({
  agentAwarenessNotificationsReady: () => false,
  subscribeAgentAwarenessRegistrationStatus: () => () => {},
}));

import { localThreadSourcesAtom } from "./localThreadNotifications";

describe("localThreadSourcesAtom", () => {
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
});
