import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  createMobileHostController,
  type MobileHostControllerDeps,
  type MobileHostNativeAdapter,
} from "./mobileHostController";
import {
  MobileHostStore,
  createMemoryMobileHostPersistence,
  type MobileHostPersistenceAdapter,
} from "./mobileHostStore";
import {
  createMobileHostFetch,
  getActiveMobileHostEngine,
  setActiveMobileHostEngine,
  setMobileHostBootstrapPromise,
} from "./mobileHostTransport";
import {
  MOBILE_HOST_LOOPBACK_ORIGIN,
  createDefaultMobileHostConfig,
  type MobileHostDeviceKind,
  type MobileHostNetworkInfo,
  type MobileHostPlatform,
  type MobileHostServerStatus,
} from "./types";

interface FakeHarness {
  readonly persistence: MobileHostPersistenceAdapter;
  readonly catalog: Map<EnvironmentId, boolean>;
  readonly pairCalls: Array<{ readonly url: string; readonly expectedId: EnvironmentId }>;
  readonly wakeupCalls: Array<number>;
  readonly startServerCalls: Array<number>;
  stopServerCount: number;
  bindCount: number;
  unbindCount: number;
  openAccessibilityCount: number;
  notificationPermissionRequestCount: number;
  notificationPermissionShouldReject: boolean;
  accessibilityEnabled: boolean;
  networkInfo: MobileHostNetworkInfo;
  serverStatus: MobileHostServerStatus;
  startServerShouldFail: string | null;
  readonly triggerAppActive: () => void;
  readonly emitNativeServerStatus: (status: MobileHostServerStatus) => void;
  deps: MobileHostControllerDeps;
}

function createHarness(options?: {
  readonly persistence?: MobileHostPersistenceAdapter;
  readonly platform?: MobileHostPlatform;
  readonly deviceKind?: MobileHostDeviceKind;
  readonly fetchFn?: typeof fetch;
}): FakeHarness {
  const persistence = options?.persistence ?? createMemoryMobileHostPersistence();
  const platform = options?.platform ?? "android";
  const deviceKind = options?.deviceKind ?? "phone";
  const catalog = new Map<EnvironmentId, boolean>();
  const pairCalls: Array<{ readonly url: string; readonly expectedId: EnvironmentId }> = [];
  const wakeupCalls: Array<number> = [];
  const startServerCalls: Array<number> = [];
  const appActiveListeners = new Set<() => void>();
  const statusListeners = new Set<(status: MobileHostServerStatus) => void>();

  const harness: FakeHarness = {
    persistence,
    catalog,
    pairCalls,
    wakeupCalls,
    startServerCalls,
    stopServerCount: 0,
    bindCount: 0,
    unbindCount: 0,
    openAccessibilityCount: 0,
    notificationPermissionRequestCount: 0,
    notificationPermissionShouldReject: false,
    accessibilityEnabled: false,
    networkInfo: {
      lanAddresses: ["192.168.1.42"],
      tailscaleAddresses: ["100.90.12.34"],
      port: 3774,
    },
    serverStatus: {
      running: false,
      port: 0,
      clientCount: 0,
    },
    startServerShouldFail: null,
    triggerAppActive: () => {
      for (const listener of appActiveListeners) {
        listener();
      }
    },
    emitNativeServerStatus: (status) => {
      harness.serverStatus = status;
      for (const listener of statusListeners) {
        listener(status);
      }
    },
    deps: {} as MobileHostControllerDeps,
  };

  const native: MobileHostNativeAdapter = {
    isAvailable: () => true,
    startServer: async (port) => {
      startServerCalls.push(port);
      if (harness.startServerShouldFail) {
        harness.serverStatus = { running: false, port: 0, clientCount: 0 };
        return {
          ...harness.serverStatus,
          error: harness.startServerShouldFail,
        };
      }
      harness.serverStatus = { running: true, port, clientCount: 0 };
      harness.networkInfo = { ...harness.networkInfo, port };
      return harness.serverStatus;
    },
    stopServer: async () => {
      harness.stopServerCount += 1;
      harness.serverStatus = { running: false, port: 0, clientCount: 0 };
    },
    getServerStatus: async () => harness.serverStatus,
    getNetworkInfo: async () => harness.networkInfo,
    isAccessibilityEnabled: async () => harness.accessibilityEnabled,
    openAccessibilitySettings: async () => {
      harness.openAccessibilityCount += 1;
      return true;
    },
    subscribeServerStatus: (listener) => {
      statusListeners.add(listener);
      return {
        remove: () => {
          statusListeners.delete(listener);
        },
      };
    },
    bindBridge: () => {
      harness.bindCount += 1;
      return () => {
        harness.unbindCount += 1;
      };
    },
    getAutomationBackend: async () => undefined,
  };

  const deps: MobileHostControllerDeps = {
    persistence,
    native,
    detectDeviceInfo: async () => ({ platform, deviceKind }),
    subscribeAppActive: (listener) => {
      appActiveListeners.add(listener);
      return () => {
        appActiveListeners.delete(listener);
      };
    },
    hasCatalogEnvironment: async (id) => catalog.has(id),
    setCatalogEnvironmentEnabled: async (id, enabled) => {
      catalog.set(id, enabled);
    },
    pairEnvironment: async (url, expectedId) => {
      pairCalls.push({ url, expectedId });
      catalog.set(expectedId, true);
      return { ok: true, error: null };
    },
    emitManualConnectionWakeup: () => {
      wakeupCalls.push(wakeupCalls.length + 1);
    },
    requestAndroidNotificationPermission: async () => {
      harness.notificationPermissionRequestCount += 1;
      if (harness.notificationPermissionShouldReject) {
        throw new Error("Permission refused");
      }
    },
    fetchFn: options?.fetchFn,
  };

  harness.deps = deps;
  return harness;
}

afterEach(() => {
  setMobileHostBootstrapPromise(null);
  setActiveMobileHostEngine(null);
});

describe("mobileHostController", () => {
  it("stays disabled on a fresh install and pairs/toggles loopback environment reversibly", async () => {
    const harness = createHarness({ platform: "android", deviceKind: "phone" });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.ensureReady();
      expect(controller.getState().ready).toBe(true);
      expect(controller.getState().config.enabled).toBe(false);
      expect(getActiveMobileHostEngine()).toBeNull();

      // Turning ON activates the engine and pairs loopback once.
      await controller.setEnabled(true);
      const enabledState = controller.getState();
      expect(enabledState.config.enabled).toBe(true);
      expect(getActiveMobileHostEngine()).not.toBeNull();
      expect(harness.pairCalls).toHaveLength(1);
      expect(harness.pairCalls[0]!.expectedId).toBe(enabledState.config.environmentId);
      expect(harness.pairCalls[0]!.url).toBe(
        `${MOBILE_HOST_LOOPBACK_ORIGIN}#token=${encodeURIComponent(enabledState.config.pairingCode)}`,
      );
      expect(harness.catalog.get(enabledState.config.environmentId)).toBe(true);
      expect(harness.wakeupCalls.length).toBeGreaterThanOrEqual(1);

      // Turning OFF stops the engine and disables the saved catalog entry without losing it.
      await controller.setEnabled(false);
      expect(controller.getState().config.enabled).toBe(false);
      expect(getActiveMobileHostEngine()).toBeNull();
      expect(harness.catalog.get(enabledState.config.environmentId)).toBe(false);

      // Turning ON again re-enables the existing catalog entry instead of pairing twice.
      const wakeupsBefore = harness.wakeupCalls.length;
      await controller.setEnabled(true);
      expect(harness.pairCalls).toHaveLength(1);
      expect(harness.catalog.get(enabledState.config.environmentId)).toBe(true);
      expect(harness.wakeupCalls.length).toBeGreaterThan(wakeupsBefore);
    } finally {
      dispose();
    }
  });

  it("bootstraps active engine and Android LAN server automatically when persisted enabled", async () => {
    const persistence = createMemoryMobileHostPersistence();
    const seededStore = new MobileHostStore({
      initialConfig: createDefaultMobileHostConfig({
        enabled: true,
        platform: "android",
        deviceKind: "phone",
        deviceName: "Pixel 9 Pro",
        port: 3780,
        remoteAccessEnabled: true,
      }),
      persistence,
    });
    await seededStore.save();

    const harness = createHarness({ persistence, platform: "android", deviceKind: "phone" });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.ensureReady();
      const state = controller.getState();
      expect(state.config.enabled).toBe(true);
      expect(state.config.deviceName).toBe("Pixel 9 Pro");
      expect(getActiveMobileHostEngine()).not.toBeNull();
      expect(harness.wakeupCalls).toHaveLength(1);
      expect(harness.bindCount).toBe(1);
      expect(harness.startServerCalls).toEqual([3780]);
      expect(state.serverStatus.running).toBe(true);
      expect(state.lanPairingUrls.map((entry) => entry.kind)).toEqual(["tailscale", "lan"]);
      expect(state.primaryPairingUrl).toContain("http://100.90.12.34:3780#token=");
    } finally {
      dispose();
    }
  });

  it("persists device metadata, SecureStore API keys, model choices, and runs connection tests", async () => {
    const fakeFetch: typeof fetch = (async () =>
      new Response(
        'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        { status: 200, headers: { "content-type": "text/event-stream" } },
      )) as typeof fetch;

    const harness = createHarness({ fetchFn: fakeFetch });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.setEnabled(true);
      await controller.updateDeviceMeta({ label: "Galaxy Tab S10", deviceKind: "tablet" });
      expect(controller.getState().config.deviceName).toBe("Galaxy Tab S10");
      expect(controller.getState().config.deviceKind).toBe("tablet");
      expect(getActiveMobileHostEngine()?.buildServerConfig().environment.platform.machine).toBe(
        "tablet",
      );

      await controller.saveProviderConfig("openai", {
        apiKey: "sk-test-1234",
        defaultModel: "gpt-5.4-mini",
      });
      expect(controller.getState().apiKeyPresence.openai).toBe(true);
      expect(controller.getState().configuredProviderCount).toBe(1);
      expect(await harness.persistence.readSecret("provider-key.openai")).toBe("sk-test-1234");

      const openaiProvider = getActiveMobileHostEngine()
        ?.buildServerConfig()
        .providers.find((provider) => provider.instanceId === "mobile_openai");
      expect(openaiProvider?.status).toBe("ready");
      expect(openaiProvider?.models.find((m) => m.isDefault)?.slug).toBe("gpt-5.4-mini");

      const okResult = await controller.testProvider("openai");
      expect(okResult.ok).toBe(true);

      const missingKeyResult = await controller.testProvider("anthropic");
      expect(missingKeyResult.ok).toBe(false);

      await controller.saveProviderConfig("openai", { clearApiKey: true });
      expect(controller.getState().apiKeyPresence.openai).toBe(false);
      expect(controller.getState().configuredProviderCount).toBe(0);
      expect(await harness.persistence.readSecret("provider-key.openai")).toBeNull();
    } finally {
      dispose();
    }
  });

  it("refreshes Accessibility status on AppState active and syncs Android notification Stop", async () => {
    const harness = createHarness({ platform: "android", deviceKind: "phone" });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.setEnabled(true);
      expect(controller.getState().accessibilityEnabled).toBe(false);

      await controller.openAccessibilitySettings();
      expect(harness.openAccessibilityCount).toBe(1);

      harness.accessibilityEnabled = true;
      const accessibilityRefreshed = new Promise<void>((resolve) => {
        const unsubscribe = controller.subscribe(() => {
          if (controller.getState().accessibilityEnabled) {
            unsubscribe();
            resolve();
          }
        });
      });
      harness.triggerAppActive();
      await accessibilityRefreshed;
      expect(controller.getState().accessibilityEnabled).toBe(true);

      await controller.setPhoneAutomation({ enabled: false, approvalMode: "always" });
      expect(controller.getState().config.phoneAutomationEnabled).toBe(false);
      expect(controller.getState().config.approvalMode).toBe("always");
      expect(
        getActiveMobileHostEngine()?.buildServerConfig().environment.capabilities
          .mobilePhoneAutomation,
      ).toBe(false);

      await controller.setLanServerEnabled(true, 3779);
      expect(controller.getState().serverStatus.running).toBe(true);
      expect(controller.getState().config.remoteAccessEnabled).toBe(true);

      const previousCode = controller.getState().config.pairingCode;
      await controller.regeneratePairingCode();
      expect(controller.getState().config.pairingCode).not.toBe(previousCode);
      expect(controller.getState().primaryPairingUrl).toContain(
        encodeURIComponent(controller.getState().config.pairingCode),
      );

      // Simulate user tapping Stop on the Android Foreground Service notification.
      harness.emitNativeServerStatus({ running: false, port: 0, clientCount: 0 });
      expect(controller.getState().serverStatus.running).toBe(false);
      expect(controller.getState().config.remoteAccessEnabled).toBe(false);
      expect(harness.unbindCount).toBeGreaterThanOrEqual(1);
    } finally {
      dispose();
    }
  });

  it("validates LAN port bounds and guards iOS from starting a LAN server", async () => {
    const androidHarness = createHarness({ platform: "android", deviceKind: "phone" });
    const androidController = createMobileHostController(androidHarness.deps);
    const disposeAndroid = androidController.install();
    try {
      await androidController.setLanServerEnabled(true, 80);
      expect(androidController.getState().error).toBeTruthy();
      expect(androidHarness.startServerCalls).toEqual([]);
    } finally {
      disposeAndroid();
    }

    const iosHarness = createHarness({ platform: "ios", deviceKind: "tablet" });
    const iosController = createMobileHostController(iosHarness.deps);
    const disposeIos = iosController.install();
    try {
      await iosController.ensureReady();
      expect(iosController.getState().config.deviceName).toBe("This iPad");
      await iosController.setLanServerEnabled(true, 3774);
      expect(iosController.getState().error).toBeTruthy();
      expect(iosHarness.startServerCalls).toEqual([]);
      expect(iosHarness.notificationPermissionRequestCount).toBe(0);
    } finally {
      disposeIos();
    }
  });

  it("gates cold-start loopback requests until bootstrap finishes instead of returning 503", async () => {
    const persistence = createMemoryMobileHostPersistence();
    const seededConfig = createDefaultMobileHostConfig({
      enabled: true,
      platform: "android",
      deviceKind: "phone",
      deviceName: "Cold Boot Phone",
    });
    const seededStore = new MobileHostStore({
      initialConfig: seededConfig,
      persistence,
    });
    await seededStore.save();

    let releaseDeviceInfo!: () => void;
    const deviceInfoGate = new Promise<void>((resolve) => {
      releaseDeviceInfo = resolve;
    });

    const harness = createHarness({ persistence, platform: "android", deviceKind: "phone" });
    const controller = createMobileHostController({
      ...harness.deps,
      detectDeviceInfo: async () => {
        await deviceInfoGate;
        return { platform: "android", deviceKind: "phone" };
      },
    });

    const dispose = controller.install();
    try {
      let fetchSettled = false;
      const wrappedFetch = createMobileHostFetch((async () => {
        throw new Error("Should not fall through to baseFetch for loopback URL");
      }) as typeof fetch);

      const responsePromise = wrappedFetch(
        `${MOBILE_HOST_LOOPBACK_ORIGIN}/.well-known/t3/environment`,
      ).then((res) => {
        fetchSettled = true;
        return res;
      });

      await Promise.resolve();
      await Promise.resolve();
      expect(fetchSettled).toBe(false);

      releaseDeviceInfo();
      const response = await responsePromise;
      expect(response.status).toBe(200);
      const descriptor = (await response.json()) as { readonly environmentId: string };
      expect(descriptor.environmentId).toBe(seededConfig.environmentId);
    } finally {
      dispose();
    }
  });

  it("awaits async native bridge binding before starting server, syncs directEndpoints, and tolerates notification permission refusal", async () => {
    const events: Array<string> = [];
    const harness = createHarness({ platform: "android", deviceKind: "phone" });
    harness.notificationPermissionShouldReject = true;

    let releaseBridge!: () => void;
    let markBridgeStarted!: () => void;
    const bridgeStarted = new Promise<void>((resolve) => {
      markBridgeStarted = resolve;
    });
    const bridgeGate = new Promise<void>((resolve) => {
      releaseBridge = resolve;
    });

    const controller = createMobileHostController({
      ...harness.deps,
      native: {
        ...harness.deps.native,
        bindBridge: async () => {
          events.push("bindBridge:start");
          markBridgeStarted();
          await bridgeGate;
          events.push("bindBridge:resolved");
          harness.bindCount += 1;
          return () => {
            harness.unbindCount += 1;
          };
        },
        startServer: async (port) => {
          events.push("startServer:called");
          return await harness.deps.native.startServer(port);
        },
      },
    });

    const dispose = controller.install();
    try {
      await controller.setEnabled(true);
      expect(getActiveMobileHostEngine()?.buildServerConfig().directEndpoints ?? []).toEqual([]);

      const startPromise = controller.setLanServerEnabled(true, 3779);
      await bridgeStarted;
      expect(events).toEqual(["bindBridge:start"]);

      releaseBridge();
      await startPromise;

      expect(events).toEqual(["bindBridge:start", "bindBridge:resolved", "startServer:called"]);
      expect(harness.notificationPermissionRequestCount).toBe(1);
      expect(controller.getState().serverStatus.running).toBe(true);
      expect(getActiveMobileHostEngine()?.buildServerConfig().directEndpoints).toEqual([
        { kind: "tailnet", httpBaseUrl: "http://100.90.12.34:3779" },
        { kind: "lan", httpBaseUrl: "http://192.168.1.42:3779" },
      ]);

      // Network update refreshes directEndpoints on the active engine.
      harness.networkInfo = {
        lanAddresses: ["192.168.1.99"],
        tailscaleAddresses: ["100.90.12.88"],
        port: 3779,
      };
      await controller.refreshRuntimeStatus();
      expect(getActiveMobileHostEngine()?.buildServerConfig().directEndpoints).toEqual([
        { kind: "tailnet", httpBaseUrl: "http://100.90.12.88:3779" },
        { kind: "lan", httpBaseUrl: "http://192.168.1.99:3779" },
      ]);

      // Stopping LAN server clears directEndpoints and does not re-request notification permission.
      await controller.setLanServerEnabled(false);
      expect(harness.notificationPermissionRequestCount).toBe(1);
      expect(getActiveMobileHostEngine()?.buildServerConfig().directEndpoints ?? []).toEqual([]);
    } finally {
      dispose();
    }
  });
});
