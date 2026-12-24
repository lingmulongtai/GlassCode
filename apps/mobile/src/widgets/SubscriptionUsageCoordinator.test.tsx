import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  os: "ios" as "ios" | "android",
  installed: false,
  published: [] as unknown[],
  republishedActivity: 0,
  presenceListeners: new Set<() => void>(),
  presentationsAtom: null as unknown,
  setInstalled(next: boolean) {
    if (next === this.installed) return;
    this.installed = next;
    for (const listener of this.presenceListeners) listener();
  },
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.os;
    },
  },
  AppRegistry: { registerHeadlessTask: vi.fn() },
}));

vi.mock("./androidWidgetBridge", () => ({
  isAndroidWidgetsNativeAvailable: () => true,
  refreshNativeWidget: async () => {},
  subscribeAndroidWidgetRefreshRequests: () => () => {},
  syncNativeWidgetAppContext: async () => {},
}));

vi.mock("./useSubscriptionUsage", () => ({
  triggerImmediateSubscriptionUsageRefresh: async () => {},
}));

vi.mock("expo-linking", () => ({
  createURL: (path: string) => `t3://${path}`,
}));

vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeMode: "dark",
    themeAppearance: "dark",
    themeVariablesByAppearance: {
      light: {
        "--color-background": "#ffffff",
        "--color-card": "#f8f8f8",
        "--color-foreground": "#111111",
        "--color-muted-foreground": "#666666",
        "--color-border": "#dddddd",
      },
      dark: {
        "--color-background": "#111111",
        "--color-card": "#1a1a1a",
        "--color-foreground": "#f8f8f8",
        "--color-muted-foreground": "#999999",
        "--color-border": "#333333",
      },
    },
    isReady: true,
  }),
}));

vi.mock("../connection/catalog", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make({ isReady: true }),
    },
  };
});

vi.mock("../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  const atom = Atom.make<ReadonlyMap<string, unknown>>(new Map());
  harness.presentationsAtom = atom;
  return {
    environmentPresentations: {
      presentationsWithProvidersAtom: atom,
    },
  };
});

vi.mock("./publishAgentActivityWidget", () => ({
  republishAgentActivityWidget: async () => {
    harness.republishedActivity += 1;
  },
}));

vi.mock("./publishSubscriptionUsage", () => ({
  publishSubscriptionUsage: async (snapshot: unknown) => {
    harness.published.push(snapshot);
  },
}));

vi.mock("./subscriptionUsageWidgetPresence", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useSubscriptionUsageWidgetInstalled: () =>
      useSyncExternalStore(
        (listener) => {
          harness.presenceListeners.add(listener);
          return () => harness.presenceListeners.delete(listener);
        },
        () => harness.installed,
      ),
  };
});

import { SubscriptionUsageCoordinator } from "./SubscriptionUsageCoordinator";

describe("SubscriptionUsageCoordinator", () => {
  it("skips publishing while no widget is installed and publishes immediately when presence transitions false -> true", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    harness.installed = false;
    harness.published = [];
    harness.republishedActivity = 0;

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<SubscriptionUsageCoordinator />);
      });
      await Promise.resolve();
      expect(harness.published).toEqual([]);

      // Newly adding the widget mounts the publisher and immediately publishes a snapshot.
      await act(async () => {
        harness.setInstalled(true);
      });
      await Promise.resolve();
      expect(harness.published).toHaveLength(1);

      // Removing and re-adding the widget publishes immediately again on false -> true.
      await act(async () => {
        harness.setInstalled(false);
      });
      await Promise.resolve();
      expect(harness.published).toHaveLength(1);

      await act(async () => {
        harness.setInstalled(true);
      });
      await Promise.resolve();
      expect(harness.published).toHaveLength(2);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("does not publish on Android while no usage widget is installed", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    harness.os = "android";
    harness.installed = false;
    harness.published = [];

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<SubscriptionUsageCoordinator />);
      });
      await Promise.resolve();
      expect(harness.published).toEqual([]);
    } finally {
      harness.os = "ios";
      await act(async () => root.unmount());
    }
  });

  it("ignores checkedAt-only refreshes without republishing to the widget", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const { appAtomRegistry } = await import("../state/atom-registry");
    const presentationsAtom =
      harness.presentationsAtom as import("effect/reactivity").Atom.Writable<
        ReadonlyMap<string, unknown>
      >;
    const makePresentation = (checkedAt: string) => ({
      entry: { target: { label: "Mac" } },
      connection: { phase: "connected", error: null, traceId: null },
      serverConfig: {
        providers: [
          {
            instanceId: "codex",
            driver: "codex",
            enabled: true,
            status: "ready",
            displayName: "Codex",
            auth: { email: "user@example.test", workspaceId: null },
            usageLimits: {
              checkedAt,
              windows: [{ id: "5h", label: "5h", usedPercent: 30 }],
            },
          },
        ],
      },
    });
    harness.os = "ios";
    harness.installed = true;
    harness.published = [];
    appAtomRegistry.set(
      presentationsAtom,
      new Map([["env-1", makePresentation("2026-10-25T00:00:00.000Z")]]),
    );

    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(<SubscriptionUsageCoordinator />);
      });
      await Promise.resolve();
      expect(harness.published).toHaveLength(1);

      await act(async () => {
        appAtomRegistry.set(
          presentationsAtom,
          new Map([["env-1", makePresentation("2026-10-25T00:05:00.000Z")]]),
        );
      });
      await Promise.resolve();
      expect(harness.published).toHaveLength(1);
    } finally {
      appAtomRegistry.set(presentationsAtom, new Map());
      await act(async () => root.unmount());
    }
  });
});
