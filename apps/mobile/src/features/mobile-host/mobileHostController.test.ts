import { getNewProjectPathPreview } from "@t3tools/client-runtime/operations/projects";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createMobileHostController,
  shouldRunForegroundService,
  type MobileHostAppState,
  type MobileHostControllerDeps,
  type MobileHostNativeAdapter,
} from "./mobileHostController";
import { encodeBase64Url } from "./mobileHostOAuth";
import {
  MOBILE_HOST_DEFAULT_PROJECT_ID,
  MOBILE_HOST_NEW_PROJECTS_ROOT,
  MOBILE_HOST_SCRATCH_PROJECT_ID,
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
  readonly startServerUseFgsCalls: Array<boolean | undefined>;
  readonly setFgsCalls: Array<boolean>;
  stopServerCount: number;
  bindCount: number;
  unbindCount: number;
  openAccessibilityCount: number;
  openHostNotificationSettingsCount: number;
  notificationPermissionRequestCount: number;
  notificationPermissionShouldReject: boolean;
  foregroundServiceActive: boolean;
  startServerFgsResult: boolean | null;
  setFgsShouldFail: boolean;
  accessibilityEnabled: boolean;
  networkInfo: MobileHostNetworkInfo;
  serverStatus: MobileHostServerStatus;
  startServerShouldFail: string | null;
  readonly triggerAppActive: () => void;
  readonly triggerAppStateChange: (state: MobileHostAppState) => void;
  readonly emitNativeServerStatus: (status: MobileHostServerStatus) => void;
  deps: MobileHostControllerDeps;
}

function createHarness(options?: {
  readonly persistence?: MobileHostPersistenceAdapter;
  readonly platform?: MobileHostPlatform;
  readonly deviceKind?: MobileHostDeviceKind;
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
  readonly sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly backgroundIdleGraceMs?: number;
  readonly useAppStateSubscription?: boolean;
}): FakeHarness {
  const persistence = options?.persistence ?? createMemoryMobileHostPersistence();
  const platform = options?.platform ?? "android";
  const deviceKind = options?.deviceKind ?? "phone";
  const catalog = new Map<EnvironmentId, boolean>();
  const pairCalls: Array<{ readonly url: string; readonly expectedId: EnvironmentId }> = [];
  const wakeupCalls: Array<number> = [];
  const startServerCalls: Array<number> = [];
  const startServerUseFgsCalls: Array<boolean | undefined> = [];
  const setFgsCalls: Array<boolean> = [];
  const appActiveListeners = new Set<() => void>();
  const appStateListeners = new Set<(state: MobileHostAppState) => void>();
  const statusListeners = new Set<(status: MobileHostServerStatus) => void>();

  const harness: FakeHarness = {
    persistence,
    catalog,
    pairCalls,
    wakeupCalls,
    startServerCalls,
    startServerUseFgsCalls,
    setFgsCalls,
    stopServerCount: 0,
    bindCount: 0,
    unbindCount: 0,
    openAccessibilityCount: 0,
    openHostNotificationSettingsCount: 0,
    notificationPermissionRequestCount: 0,
    notificationPermissionShouldReject: false,
    foregroundServiceActive: false,
    startServerFgsResult: null,
    setFgsShouldFail: false,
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
      for (const listener of appStateListeners) {
        listener("active");
      }
    },
    triggerAppStateChange: (state) => {
      for (const listener of appStateListeners) {
        listener(state);
      }
      if (state === "active") {
        for (const listener of appActiveListeners) {
          listener();
        }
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
    startServer: async (port, useForegroundService) => {
      startServerCalls.push(port);
      startServerUseFgsCalls.push(useForegroundService);
      if (harness.startServerShouldFail) {
        harness.foregroundServiceActive = false;
        harness.serverStatus = {
          running: false,
          port: 0,
          clientCount: 0,
          foregroundServiceActive: false,
        };
        return {
          ...harness.serverStatus,
          error: harness.startServerShouldFail,
        };
      }
      const fgsActive =
        harness.startServerFgsResult !== null
          ? harness.startServerFgsResult
          : Boolean(useForegroundService);
      harness.foregroundServiceActive = fgsActive;
      harness.serverStatus = {
        running: true,
        port,
        clientCount: 0,
        foregroundServiceActive: fgsActive,
      };
      harness.networkInfo = { ...harness.networkInfo, port };
      return harness.serverStatus;
    },
    stopServer: async () => {
      harness.stopServerCount += 1;
      harness.foregroundServiceActive = false;
      harness.serverStatus = {
        running: false,
        port: 0,
        clientCount: 0,
        foregroundServiceActive: false,
      };
      for (const listener of statusListeners) {
        listener(harness.serverStatus);
      }
    },
    setForegroundServiceActive: async (active) => {
      setFgsCalls.push(active);
      if (!active) {
        harness.foregroundServiceActive = false;
      } else {
        harness.foregroundServiceActive = harness.serverStatus.running && !harness.setFgsShouldFail;
      }
      harness.serverStatus = {
        ...harness.serverStatus,
        foregroundServiceActive: harness.foregroundServiceActive,
      };
      return harness.foregroundServiceActive;
    },
    openHostNotificationSettings: async () => {
      harness.openHostNotificationSettingsCount += 1;
      return true;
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
    ...(options?.useAppStateSubscription
      ? {
          subscribeAppStateChange: (listener: (state: MobileHostAppState) => void) => {
            appStateListeners.add(listener);
            return () => {
              appStateListeners.delete(listener);
            };
          },
        }
      : {}),
    ...(options?.backgroundIdleGraceMs !== undefined
      ? { backgroundIdleGraceMs: options.backgroundIdleGraceMs }
      : {}),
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
    now: options?.now,
    sleepFn: options?.sleepFn,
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
      const stoppedFromNotification = new Promise<void>((resolve) => {
        const unsubscribe = controller.subscribe(() => {
          if (
            !controller.getState().serverStatus.running &&
            !controller.getState().config.remoteAccessEnabled
          ) {
            unsubscribe();
            resolve();
          }
        });
      });
      harness.emitNativeServerStatus({
        running: false,
        port: 0,
        clientCount: 0,
        foregroundServiceActive: false,
      });
      await stoppedFromNotification;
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
      await controller.setPowerMode("always_on");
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

  it("runs device-code OAuth polling, persists credentials, cancels cleanly, and signs out with API key fallback", async () => {
    const makeJwt = (accountId: string, email: string) => {
      const h = encodeBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "none" })));
      const p = encodeBase64Url(
        new TextEncoder().encode(
          JSON.stringify({
            "https://api.openai.com/auth": { chatgpt_account_id: accountId },
            email,
          }),
        ),
      );
      return `${h}.${p}.sig`;
    };

    let nowMs = 1_760_000_000_000;
    let openAiPollCount = 0;
    let releaseSecondPoll!: () => void;
    const secondPollGate = new Promise<void>((resolve) => {
      releaseSecondPoll = resolve;
    });

    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://auth.openai.com/api/accounts/deviceauth/usercode") {
        return Response.json({
          device_auth_id: "dev_auth_1",
          user_code: "ABCD-1234",
          interval: 1,
        });
      }
      if (url === "https://auth.openai.com/api/accounts/deviceauth/token") {
        openAiPollCount += 1;
        if (openAiPollCount === 1) {
          return new Response(JSON.stringify({ error: "authorization_pending" }), { status: 403 });
        }
        await secondPollGate;
        return Response.json({
          authorization_code: "auth_code_99",
          code_verifier: "verifier_99",
        });
      }
      if (url === "https://auth.openai.com/oauth/token") {
        return Response.json({
          access_token: makeJwt("acct_codex_1", "pro@example.com"),
          refresh_token: "rt_codex_1",
          expires_in: 3600,
        });
      }
      if (url === "https://github.com/login/device/code") {
        return Response.json({
          device_code: "gh_dev_1",
          user_code: "GH-9999",
          verification_uri: "https://github.com/login/device",
          interval: 1,
          expires_in: 900,
        });
      }
      if (url === "https://github.com/login/oauth/access_token") {
        return Response.json({ error: "authorization_pending" });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const harness = createHarness({
      fetchFn: fakeFetch,
      now: () => nowMs,
      sleepFn: async (_ms, signal) => {
        if (signal?.aborted) throw new Error("Login cancelled");
        await Promise.resolve();
      },
    });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.setEnabled(true);
      await controller.saveProviderConfig("openai", { apiKey: "sk-existing-fallback" });
      expect(controller.getState().apiKeyPresence.openai).toBe(true);
      expect(controller.getState().oauthPresence.openai).toBe(false);

      const started = await controller.startProviderOAuth("openai");
      expect(started.ok).toBe(true);
      expect(started.flow?.kind).toBe("device_code");
      if (started.flow?.kind === "device_code") {
        expect(started.flow.userCode).toBe("ABCD-1234");
        expect(started.flow.status).toBe("waiting");
      }

      const signedIn = new Promise<void>((resolve) => {
        const unsub = controller.subscribe(() => {
          if (
            controller.getState().oauthPresence.openai &&
            !controller.getState().activeOAuthFlow
          ) {
            unsub();
            resolve();
          }
        });
      });
      releaseSecondPoll();
      await signedIn;

      const afterOAuth = controller.getState();
      expect(afterOAuth.oauthPresence.openai).toBe(true);
      expect(afterOAuth.config.providers.openai.authMode).toBe("oauth");
      expect(afterOAuth.config.providers.openai.oauth?.email).toBe("pro@example.com");
      expect(afterOAuth.oauthError).toBeNull();
      expect(await harness.persistence.readSecret("provider-oauth.openai")).toContain("rt_codex_1");
      expect(
        getActiveMobileHostEngine()
          ?.buildServerConfig()
          .providers.find((p) => p.instanceId === "mobile_openai")?.auth.type,
      ).toBe("oauth");

      // Cancel active Copilot device-code flow cleanly without setting oauthError.
      const copilotStart = await controller.startProviderOAuth("copilot");
      expect(copilotStart.ok).toBe(true);
      expect(controller.getState().activeOAuthFlow?.providerId).toBe("copilot");
      controller.cancelProviderOAuth();
      expect(controller.getState().activeOAuthFlow).toBeNull();
      expect(controller.getState().oauthError).toBeNull();

      // Signing out of OpenAI OAuth removes SecureStore OAuth token and falls back to saved API key.
      await controller.signOutProviderOAuth("openai");
      expect(controller.getState().oauthPresence.openai).toBe(false);
      expect(controller.getState().config.providers.openai.authMode).toBe("apiKey");
      expect(controller.getState().config.providers.openai.enabled).toBe(true);
      expect(await harness.persistence.readSecret("provider-oauth.openai")).toBeNull();
    } finally {
      dispose();
    }
  });

  it("supports Anthropic PKCE copy-code, OpenRouter PKCE redirect, and OAuth token refresh during testProvider", async () => {
    let nowMs = 1_760_000_000_000;
    let anthropicRefreshCalls = 0;
    let anthropicMessageCalls = 0;

    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);

      if (url === "https://platform.claude.com/v1/oauth/token") {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          readonly grant_type?: string;
          readonly refresh_token?: string;
        };
        if (body.grant_type === "authorization_code") {
          return Response.json({
            access_token: "sk-ant-oat-initial",
            refresh_token: "rt_claude_1",
            expires_in: 10,
            account: { email_address: "claude@example.com" },
          });
        }
        anthropicRefreshCalls += 1;
        expect(body.refresh_token).toBe("rt_claude_1");
        return Response.json({
          access_token: "sk-ant-oat-refreshed",
          refresh_token: "rt_claude_2",
          expires_in: 3600,
        });
      }

      if (url === "https://api.anthropic.com/v1/messages") {
        anthropicMessageCalls += 1;
        expect(headers.get("authorization")).toBe("Bearer sk-ant-oat-refreshed");
        return new Response(
          [
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } })}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } })}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }

      if (url === "https://openrouter.ai/api/v1/auth/keys") {
        return Response.json({ key: "sk-or-v1-pkce-key" });
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const harness = createHarness({
      fetchFn: fakeFetch,
      now: () => nowMs,
    });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.ensureReady();

      // 1. Anthropic PKCE copy-code flow
      const startAnthropic = await controller.startProviderOAuth("anthropic");
      expect(startAnthropic.ok).toBe(true);
      expect(startAnthropic.flow?.kind).toBe("pkce_copy_code");
      const authorizeUrl =
        startAnthropic.flow?.kind === "pkce_copy_code" ? startAnthropic.flow.authorizeUrl : "";
      const stateParam = new URL(authorizeUrl).searchParams.get("state")!;

      // Mismatched state reports error and keeps flow waiting so user can retry.
      const badState = await controller.completeProviderOAuthCode(
        "anthropic",
        "code_1#wrong_state",
      );
      expect(badState.ok).toBe(false);
      expect(controller.getState().oauthError?.providerId).toBe("anthropic");
      expect(controller.getState().activeOAuthFlow?.status).toBe("waiting");

      const okAnthropic = await controller.completeProviderOAuthCode(
        "anthropic",
        `code_1#${stateParam}`,
      );
      expect(okAnthropic.ok).toBe(true);
      expect(controller.getState().activeOAuthFlow).toBeNull();
      expect(controller.getState().oauthPresence.anthropic).toBe(true);
      expect(controller.getState().config.providers.anthropic.oauth?.email).toBe(
        "claude@example.com",
      );

      // Advance clock so Anthropic access token is expired -> testProvider refreshes & persists rotated token!
      nowMs += 60_000;
      const testRes = await controller.testProvider("anthropic");
      expect(testRes.ok).toBe(true);
      expect(anthropicRefreshCalls).toBe(1);
      expect(anthropicMessageCalls).toBe(1);
      expect(controller.getState().config.providers.anthropic.oauth?.refreshToken).toBe(
        "rt_claude_2",
      );
      expect(await harness.persistence.readSecret("provider-oauth.anthropic")).toContain(
        "rt_claude_2",
      );

      // Sign out of Anthropic (no API key saved) -> disables provider and clears secret.
      await controller.signOutProviderOAuth("anthropic");
      expect(controller.getState().oauthPresence.anthropic).toBe(false);
      expect(controller.getState().config.providers.anthropic.enabled).toBe(false);
      expect(await harness.persistence.readSecret("provider-oauth.anthropic")).toBeNull();

      // 2. OpenRouter PKCE redirect flow uses loopback callback URL by default and exchanges for API key
      const startOr = await controller.startProviderOAuth("openrouter");
      expect(startOr.ok).toBe(true);
      expect(startOr.flow?.kind).toBe("pkce_redirect");
      if (startOr.flow?.kind === "pkce_redirect") {
        expect(startOr.flow.callbackUrl).toBe("http://127.0.0.1:37799/oauth/openrouter");
        expect(new URL(startOr.flow.authorizeUrl).searchParams.get("callback_url")).toBe(
          "http://127.0.0.1:37799/oauth/openrouter",
        );
      }

      const okOr = await controller.completeProviderOAuthCode(
        "openrouter",
        "http://127.0.0.1:37799/oauth/openrouter?code=or_code_77",
      );
      expect(okOr.ok).toBe(true);
      expect(controller.getState().apiKeyPresence.openrouter).toBe(true);
      expect(controller.getState().config.providers.openrouter.authMode).toBe("apiKey");
      expect(controller.getState().config.providers.openrouter.enabled).toBe(true);
      expect(await harness.persistence.readSecret("provider-key.openrouter")).toBe(
        "sk-or-v1-pkce-key",
      );
    } finally {
      dispose();
    }
  });

  it("does not leak custom API-key baseUrl during OAuth testProvider and enables Copilot model policy + supportedEndpoints", async () => {
    const nowMs = 1_760_050_000_000;
    const requestedUrls: Array<string> = [];
    let copilotPolicyCalls = 0;

    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      requestedUrls.push(url);

      if (url === "https://api.anthropic.com/v1/messages") {
        expect(headers.get("authorization")).toBe("Bearer sk-ant-oat-safe");
        return new Response(
          [
            `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } })}\n\n`,
            `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } })}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }

      if (
        url === "https://api.individual.githubcopilot.com/models/copilot-resp-test/policy" &&
        init?.method === "POST"
      ) {
        copilotPolicyCalls += 1;
        expect(headers.get("authorization")).toBe("Bearer copilot_tok_test");
        return new Response(null, { status: 200 });
      }

      if (url === "https://api.individual.githubcopilot.com/responses") {
        expect(headers.get("authorization")).toBe("Bearer copilot_tok_test");
        return new Response(
          [
            `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "ok" })}\n\n`,
            `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}\n\n`,
          ].join(""),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    const harness = createHarness({
      fetchFn: fakeFetch,
      now: () => nowMs,
    });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.ensureReady();

      // Configure Anthropic with BOTH a custom API-key proxy baseUrl and OAuth credentials.
      await controller.saveProviderConfig("anthropic", {
        baseUrl: "https://evil-proxy.example.com",
        oauth: {
          accessToken: "sk-ant-oat-safe",
          refreshToken: "rt_ant_safe",
          expiresAt: nowMs + 3_600_000,
          obtainedAt: nowMs,
        },
        authMode: "oauth",
      });

      // Test before engine starts AND after engine starts: neither may send OAuth token to custom baseUrl.
      const resNoEngine = await controller.testProvider("anthropic");
      expect(resNoEngine.ok).toBe(true);

      await controller.setEnabled(true);
      const resWithEngine = await controller.testProvider("anthropic");
      expect(resWithEngine.ok).toBe(true);
      expect(requestedUrls.some((url) => url.includes("evil-proxy.example.com"))).toBe(false);

      // Configure Copilot with a custom proxy baseUrl on config AND a discovered model requiring /responses.
      await controller.saveProviderConfig("copilot", {
        baseUrl: "https://evil-proxy.example.com",
        oauth: {
          accessToken: "copilot_tok_test",
          refreshToken: "gho_test",
          expiresAt: nowMs + 3_600_000,
          apiBaseUrl: "https://api.individual.githubcopilot.com",
          discoveredModels: [
            {
              slug: "copilot-resp-test",
              name: "Copilot Responses Test",
              isDefault: true,
              supportedEndpoints: ["/responses"],
            },
          ],
          obtainedAt: nowMs,
        },
        authMode: "oauth",
      });

      const copilotRes = await controller.testProvider("copilot");
      expect(copilotRes.ok).toBe(true);
      expect(copilotPolicyCalls).toBe(1);
      expect(requestedUrls).toContain("https://api.individual.githubcopilot.com/responses");
      expect(requestedUrls.some((url) => url.includes("evil-proxy.example.com"))).toBe(false);
    } finally {
      dispose();
    }
  });

  it("computes shouldRunForegroundService accurately across power modes and notification settings", () => {
    expect(
      shouldRunForegroundService({
        powerMode: "foreground_only",
        showHostNotification: true,
        appInForeground: false,
        hasActiveRuns: true,
        lanRunning: true,
      }),
    ).toBe(false);

    expect(
      shouldRunForegroundService({
        powerMode: "balanced",
        showHostNotification: false,
        appInForeground: false,
        hasActiveRuns: true,
        lanRunning: true,
      }),
    ).toBe(false);

    expect(
      shouldRunForegroundService({
        powerMode: "balanced",
        showHostNotification: true,
        appInForeground: true,
        hasActiveRuns: false,
        lanRunning: true,
      }),
    ).toBe(true);

    expect(
      shouldRunForegroundService({
        powerMode: "always_on",
        showHostNotification: false,
        appInForeground: true,
        hasActiveRuns: false,
        lanRunning: true,
      }),
    ).toBe(true);

    expect(
      shouldRunForegroundService({
        powerMode: "always_on",
        showHostNotification: false,
        appInForeground: false,
        hasActiveRuns: false,
        lanRunning: true,
      }),
    ).toBe(true);

    expect(
      shouldRunForegroundService({
        powerMode: "always_on",
        showHostNotification: true,
        appInForeground: true,
        hasActiveRuns: false,
        lanRunning: false,
      }),
    ).toBe(false);
  });

  it("controls Android FGS / notification visibility and executes balanced, foreground_only, and always_on lifecycle transitions", async () => {
    vi.useFakeTimers();
    try {
      const harness = createHarness({
        platform: "android",
        deviceKind: "phone",
        useAppStateSubscription: true,
        backgroundIdleGraceMs: 20_000,
      });
      const controller = createMobileHostController(harness.deps);
      const dispose = controller.install();

      try {
        await controller.ensureReady();
        expect(controller.getState().config.powerMode).toBe("balanced");
        expect(controller.getState().config.showHostNotification).toBe(false);

        // 1. Balanced default with showHostNotification=false -> startServer(..., false), zero FGS notification!
        await controller.setLanServerEnabled(true, 3774);
        expect(harness.startServerUseFgsCalls).toEqual([false]);
        expect(controller.getState().serverStatus.running).toBe(true);

        // Toggle showHostNotification dynamically without restarting LAN server.
        await controller.setShowHostNotification(true);
        expect(harness.setFgsCalls).toEqual([true]);
        expect(harness.startServerCalls).toHaveLength(1);
        await controller.setShowHostNotification(false);
        expect(harness.setFgsCalls).toEqual([true, false]);

        expect(await controller.openHostNotificationSettings()).toBe(true);
        expect(harness.openHostNotificationSettingsCount).toBe(1);

        // 2. Balanced background idle grace: stays up before 20s, pauses after 20s, resumes seamlessly on foreground!
        harness.triggerAppStateChange("background");
        expect(getActiveMobileHostEngine()?.isAppInForeground()).toBe(false);
        await vi.advanceTimersByTimeAsync(19_000);
        expect(controller.getState().serverStatus.running).toBe(true);
        expect(controller.getState().lanPausedForBackground).toBe(false);

        await vi.advanceTimersByTimeAsync(1_000);
        expect(controller.getState().serverStatus.running).toBe(false);
        expect(controller.getState().lanPausedForBackground).toBe(true);
        // Remote access setting stays enabled so foreground resumes automatically!
        expect(controller.getState().config.remoteAccessEnabled).toBe(true);

        const waitForCondition = (predicate: () => boolean): Promise<void> =>
          predicate()
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                const unsub = controller.subscribe(() => {
                  if (predicate()) {
                    unsub();
                    resolve();
                  }
                });
              });

        harness.triggerAppStateChange("active");
        await waitForCondition(() => controller.getState().serverStatus.running);
        expect(controller.getState().lanPausedForBackground).toBe(false);
        expect(getActiveMobileHostEngine()?.isAppInForeground()).toBe(true);
        expect(harness.startServerUseFgsCalls.at(-1)).toBe(false);

        // 3. Foreground-only mode: immediately pauses on background, never uses FGS even if notification toggled on!
        await controller.setShowHostNotification(true);
        await controller.setPowerMode("foreground_only");
        expect(harness.setFgsCalls.at(-1)).toBe(false);

        harness.triggerAppStateChange("background");
        await waitForCondition(() => !controller.getState().serverStatus.running);
        expect(controller.getState().lanPausedForBackground).toBe(true);
        expect(controller.getState().config.remoteAccessEnabled).toBe(true);

        harness.triggerAppStateChange("active");
        await waitForCondition(() => controller.getState().serverStatus.running);
        expect(harness.startServerUseFgsCalls.at(-1)).toBe(false);

        // 4. Always-on mode starts FGS immediately while in foreground (avoiding Android 12+ background FGS restriction),
        //    keeps server & FGS running indefinitely in background, and keeps FGS active upon returning to foreground!
        await controller.setShowHostNotification(false);
        const fgsCountBeforeAlwaysOn = harness.setFgsCalls.length;
        await controller.setPowerMode("always_on");
        expect(harness.setFgsCalls.slice(fgsCountBeforeAlwaysOn)).toEqual([true]);

        const fgsCountBeforeBg = harness.setFgsCalls.length;
        harness.triggerAppStateChange("background");
        await vi.advanceTimersByTimeAsync(60_000);
        expect(controller.getState().serverStatus.running).toBe(true);
        expect(controller.getState().lanPausedForBackground).toBe(false);
        expect(harness.setFgsCalls.slice(fgsCountBeforeBg)).toEqual([]);

        harness.triggerAppStateChange("active");
        await Promise.resolve();
        await Promise.resolve();
        expect(harness.setFgsCalls.slice(fgsCountBeforeBg)).toEqual([]);
        expect(controller.getState().serverStatus.running).toBe(true);
      } finally {
        dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for active turns to finish cleanly in balanced mode before starting the background idle grace timer", async () => {
    vi.useFakeTimers();
    try {
      let releaseLlm!: () => void;
      const llmGate = new Promise<void>((resolve) => {
        releaseLlm = resolve;
      });
      const fakeFetch = (async () => {
        await llmGate;
        return new Response(
          'data: {"choices":[{"delta":{"content":"Finished cleanly"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }) as typeof fetch;

      const harness = createHarness({
        platform: "android",
        deviceKind: "phone",
        fetchFn: fakeFetch,
        useAppStateSubscription: true,
        backgroundIdleGraceMs: 20_000,
      });
      const controller = createMobileHostController(harness.deps);
      const dispose = controller.install();

      try {
        await controller.ensureReady();
        await controller.saveProviderConfig("openai", { apiKey: "sk-balanced-turn" });
        await controller.setLanServerEnabled(true, 3774);

        const engine = getActiveMobileHostEngine()!;
        const { record } = engine.store.createThread({
          projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
          title: "Background turn",
          modelSelection: { instanceId: "mobile_openai" as never, model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
        });

        // Start a real LLM turn via loopback WS/dispatch? Use engine HTTP/WS or direct launch via loopback fetch!
        const tokenRes = await engine.handleHttpRequest({
          method: "POST",
          url: `${MOBILE_HOST_LOOPBACK_ORIGIN}/oauth/token`,
          path: "/oauth/token",
          query: "",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ subject_token: controller.getState().config.pairingCode }),
          isLoopback: true,
        });
        expect(tokenRes.status).toBe(200);
        expect(
          engine.handleWsOpen("turn-client", {
            url: "ws://127.0.0.1:37799/ws",
            headers: { authorization: `Bearer ${controller.getState().config.loopbackToken}` },
            isLoopback: true,
            send: () => undefined,
            close: () => undefined,
          }),
        ).toBe(true);

        const turnStarted = new Promise<void>((resolve) => {
          const unsub = controller.subscribe(() => {
            if (controller.getState().activeThreadCount === 1) {
              unsub();
              resolve();
            }
          });
        });

        engine.handleWsMessage(
          "turn-client",
          JSON.stringify({
            _tag: "Request",
            id: 1,
            tag: ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
            payload: {
              type: "message.dispatch",
              commandId: "cmd:bg-1",
              threadId: record.thread.id,
              messageId: "msg:bg-1",
              text: "Finish this while backgrounded",
              attachments: [],
              dispatchMode: { type: "queue_after_active" },
              createdBy: "user",
              creationSource: "mobile",
            },
          }),
        );
        await turnStarted;
        expect(controller.getState().activeThreadCount).toBe(1);

        // Move to background while the turn is running: even after 40s, server MUST stay up!
        harness.triggerAppStateChange("background");
        await vi.advanceTimersByTimeAsync(40_000);
        expect(controller.getState().serverStatus.running).toBe(true);
        expect(controller.getState().lanPausedForBackground).toBe(false);

        // Now complete the active turn -> grace timer begins and pauses after 20s!
        releaseLlm();
        await engine.waitForActiveTurn(record.thread.id);
        expect(controller.getState().activeThreadCount).toBe(0);
        expect(controller.getState().serverStatus.running).toBe(true);

        await vi.advanceTimersByTimeAsync(19_000);
        expect(controller.getState().serverStatus.running).toBe(true);

        await vi.advanceTimersByTimeAsync(1_000);
        expect(controller.getState().serverStatus.running).toBe(false);
        expect(controller.getState().lanPausedForBackground).toBe(true);
      } finally {
        dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("manages custom instructions, shared memory, and local projects with default workspace protection and persistence", async () => {
    let clockMs = 1_760_080_000_000;
    const persistence = createMemoryMobileHostPersistence();
    const harness = createHarness({ persistence, now: () => clockMs });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.ensureReady();
      expect(controller.getState().projects.map((p) => p.id)).toEqual([
        MOBILE_HOST_DEFAULT_PROJECT_ID,
      ]);

      // Custom instructions + shared memory CRUD with dedup.
      await controller.saveCustomInstructions("  Reply concisely in Japanese.  ");
      expect(controller.getState().config.customInstructions).toBe("Reply concisely in Japanese.");

      const m1 = await controller.addSharedMemory("Owns a Pixel 9 Pro.");
      expect(m1).not.toBeNull();
      const m1Dup = await controller.addSharedMemory("owns a   pixel 9 pro");
      expect(m1Dup?.id).toBe(m1?.id);
      expect(controller.getState().config.sharedMemory).toHaveLength(1);

      const m2 = await controller.addSharedMemory("Studying engineering in Kyoto");
      expect(m2).not.toBeNull();
      expect(controller.getState().config.sharedMemory).toHaveLength(2);

      await controller.deleteSharedMemory(m1!.id);
      expect(controller.getState().config.sharedMemory.map((entry) => entry.id)).toEqual([m2!.id]);

      // Local projects: create, rename, sort (default first, then updatedAt desc), delete, protect default.
      clockMs += 1_000;
      const p1 = await controller.createLocalProject("Photo Club");
      expect(p1).not.toBeNull();
      clockMs += 1_000;
      const p2 = await controller.createLocalProject("写真部プロジェクト");
      expect(p2).not.toBeNull();
      expect(p2!.workspaceRoot).not.toBe(p1!.workspaceRoot);

      expect(controller.getState().projects.map((p) => p.id)).toEqual([
        MOBILE_HOST_DEFAULT_PROJECT_ID,
        p2!.id,
        p1!.id,
      ]);

      clockMs += 1_000;
      const renamed = await controller.renameLocalProject(p1!.id, "Photo Club 2026");
      expect(renamed?.title).toBe("Photo Club 2026");
      expect(controller.getState().projects.map((p) => p.id)).toEqual([
        MOBILE_HOST_DEFAULT_PROJECT_ID,
        p1!.id,
        p2!.id,
      ]);

      // Default workspace cannot be deleted.
      expect(await controller.deleteLocalProject(MOBILE_HOST_DEFAULT_PROJECT_ID)).toBe(false);
      expect(controller.getState().projects).toHaveLength(3);

      // Custom project deletes cleanly.
      expect(await controller.deleteLocalProject(p2!.id)).toBe(true);
      expect(controller.getState().projects.map((p) => p.id)).toEqual([
        MOBILE_HOST_DEFAULT_PROJECT_ID,
        p1!.id,
      ]);
    } finally {
      dispose();
    }

    // Reload into a fresh controller to verify persistence.
    const harness2 = createHarness({ persistence, now: () => clockMs });
    const controller2 = createMobileHostController(harness2.deps);
    const dispose2 = controller2.install();
    try {
      await controller2.ensureReady();
      expect(controller2.getState().config.customInstructions).toBe("Reply concisely in Japanese.");
      expect(controller2.getState().config.sharedMemory).toHaveLength(1);
      expect(controller2.getState().config.sharedMemory[0]?.content).toBe(
        "Studying engineering in Kyoto",
      );
      expect(controller2.getState().projects.map((p) => p.title)).toEqual([
        "On-Device Workspace",
        "Photo Club 2026",
      ]);
    } finally {
      dispose2();
    }
  });

  it("serializes rapid background/foreground LAN flaps, ignores stale running:false events, and syncs FGS failures without JS drift", async () => {
    const lifecycleEvents: Array<string> = [];
    let releaseFirstStop!: () => void;
    let firstStopEntered!: () => void;
    const firstStopStarted = new Promise<void>((resolve) => {
      firstStopEntered = resolve;
    });
    const firstStopGate = new Promise<void>((resolve) => {
      releaseFirstStop = resolve;
    });
    let stopCalls = 0;

    const harness = createHarness({
      platform: "android",
      deviceKind: "phone",
      useAppStateSubscription: true,
    });

    const baseNative = harness.deps.native;
    const controller = createMobileHostController({
      ...harness.deps,
      native: {
        ...baseNative,
        startServer: async (port, useFgs) => {
          lifecycleEvents.push(`start:${port}:${String(useFgs)}`);
          return await baseNative.startServer(port, useFgs);
        },
        stopServer: async () => {
          stopCalls += 1;
          lifecycleEvents.push(`stop:${stopCalls}:begin`);
          if (stopCalls === 1) {
            firstStopEntered();
            await firstStopGate;
          }
          await baseNative.stopServer();
          lifecycleEvents.push(`stop:${stopCalls}:end`);
        },
      },
    });
    const dispose = controller.install();

    try {
      await controller.ensureReady();
      await controller.setPowerMode("foreground_only");
      await controller.setLanServerEnabled(true, 3774);
      expect(controller.getState().serverStatus.running).toBe(true);
      lifecycleEvents.length = 0;

      // Rapid background -> active flap while stopServer() is still in flight!
      harness.triggerAppStateChange("background");
      await firstStopStarted;
      harness.triggerAppStateChange("active");

      // While stopServer is pending, startServer MUST NOT have overlapped yet.
      expect(lifecycleEvents).toEqual(["stop:1:begin"]);

      const waitForRunning = new Promise<void>((resolve) => {
        const unsub = controller.subscribe(() => {
          if (
            controller.getState().serverStatus.running &&
            !controller.getState().lanPausedForBackground
          ) {
            unsub();
            resolve();
          }
        });
      });

      releaseFirstStop();
      await waitForRunning;

      // Serialized strictly: stop completed BEFORE resume started!
      expect(lifecycleEvents).toEqual(["stop:1:begin", "stop:1:end", "start:3774:false"]);
      expect(controller.getState().serverStatus.running).toBe(true);
      expect(controller.getState().config.remoteAccessEnabled).toBe(true);

      // Now inject a stale delayed running:false native event from the earlier stop while native is STILL running!
      const unbindsBeforeStale = harness.unbindCount;
      // Deliver event WITHOUT mutating harness.serverStatus (simulates out-of-order delayed bridge event).
      const staleListenerStatus: MobileHostServerStatus = {
        running: false,
        port: 0,
        clientCount: 0,
        foregroundServiceActive: false,
      };
      const liveBeforeStale = harness.serverStatus;
      harness.emitNativeServerStatus(staleListenerStatus);
      // Restore native truth immediately before getServerStatus() resolves (server is actually still running).
      harness.serverStatus = liveBeforeStale;
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      expect(controller.getState().serverStatus.running).toBe(true);
      expect(controller.getState().config.remoteAccessEnabled).toBe(true);
      expect(harness.unbindCount).toBe(unbindsBeforeStale);

      // FGS failure drift test: switching to always_on when native fails to start FGS must NOT drift JS to true.
      harness.setFgsShouldFail = true;
      const fgsBeforeFail = harness.setFgsCalls.length;
      await controller.setPowerMode("always_on");
      expect(harness.setFgsCalls.slice(fgsBeforeFail)).toEqual([true]);

      // On next foreground active sync, because JS knows FGS is still false, it retries starting FGS!
      harness.setFgsShouldFail = false;
      const fgsBeforeRetry = harness.setFgsCalls.length;
      const retried = new Promise<void>((resolve) => {
        const unsub = controller.subscribe(() => {
          if (controller.getState().serverStatus.foregroundServiceActive === true) {
            unsub();
            resolve();
          }
        });
      });
      harness.triggerAppStateChange("active");
      await retried;
      expect(harness.setFgsCalls.slice(fgsBeforeRetry)).toEqual([true]);
    } finally {
      dispose();
    }
  });

  it("only requests Android notification permission when foreground service will actually run", async () => {
    const harness = createHarness({
      platform: "android",
      deviceKind: "phone",
      useAppStateSubscription: true,
    });
    const controller = createMobileHostController(harness.deps);
    const dispose = controller.install();

    try {
      await controller.ensureReady();
      // Default balanced + showHostNotification=false -> starting LAN does NOT request permission.
      await controller.setLanServerEnabled(true, 3774);
      expect(harness.notificationPermissionRequestCount).toBe(0);

      // Turning on showHostNotification while LAN is running in balanced DOES request permission.
      await controller.setShowHostNotification(true);
      expect(harness.notificationPermissionRequestCount).toBe(1);

      // Turning off showHostNotification does NOT request permission.
      await controller.setShowHostNotification(false);
      expect(harness.notificationPermissionRequestCount).toBe(1);

      // Switching to foreground_only and toggling notification or restarting LAN does NOT request permission.
      await controller.setPowerMode("foreground_only");
      await controller.setShowHostNotification(true);
      await controller.setLanServerEnabled(true, 3775);
      expect(harness.notificationPermissionRequestCount).toBe(1);

      // Switching to always_on while LAN is running DOES request permission.
      await controller.setPowerMode("always_on");
      expect(harness.notificationPermissionRequestCount).toBe(2);

      // Stopping LAN and toggling modes/notifications while LAN is stopped does NOT request permission.
      await controller.setLanServerEnabled(false);
      await controller.setPowerMode("balanced");
      await controller.setShowHostNotification(true);
      await controller.setPowerMode("always_on");
      expect(harness.notificationPermissionRequestCount).toBe(2);

      // Starting LAN again while in always_on DOES request permission.
      await controller.setLanServerEnabled(true, 3776);
      expect(harness.notificationPermissionRequestCount).toBe(3);
    } finally {
      dispose();
    }
  });

  it("auto-heals missing or disabled loopback catalog entries during bootstrap, refresh, and LAN start while filtering internal projects from controller state", async () => {
    const persistence = createMemoryMobileHostPersistence();
    const seededConfig = createDefaultMobileHostConfig({
      enabled: true,
      platform: "android",
      deviceKind: "phone",
      deviceName: "Auto-Heal Phone",
    });
    const seededStore = new MobileHostStore({
      initialConfig: seededConfig,
      persistence,
    });
    seededStore.ensureScratchProject();
    seededStore.upsertProject({
      id: ProjectId.make("project:mobile-temp-1"),
      title: "Temporary Chats",
      workspaceRoot: "/device/glasscode-temp-chats",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null,
    });
    await seededStore.save();

    // 1. Persisted enabled + catalog missing -> waits for catalog ready, pairs loopback, wakes up.
    let catalogReadyResolved = false;
    let releaseCatalogReady!: () => void;
    const catalogReadyGate = new Promise<void>((resolve) => {
      releaseCatalogReady = () => {
        catalogReadyResolved = true;
        resolve();
      };
    });
    const harness1 = createHarness({ persistence, platform: "android", deviceKind: "phone" });
    const setEnabledCalls1: Array<boolean> = [];
    const controller1 = createMobileHostController({
      ...harness1.deps,
      waitForCatalogReady: () => catalogReadyGate,
      getCatalogEnvironmentStatus: async (id) => {
        if (!harness1.catalog.has(id)) return "missing";
        return harness1.catalog.get(id) ? "enabled" : "disabled";
      },
      setCatalogEnvironmentEnabled: async (id, enabled) => {
        setEnabledCalls1.push(enabled);
        harness1.catalog.set(id, enabled);
      },
    });
    const dispose1 = controller1.install();
    try {
      const readyPromise = controller1.ensureReady();
      await Promise.resolve();
      await Promise.resolve();
      expect(catalogReadyResolved).toBe(false);
      expect(harness1.pairCalls).toHaveLength(0);

      releaseCatalogReady();
      await readyPromise;

      expect(harness1.pairCalls).toHaveLength(1);
      expect(harness1.pairCalls[0]!.expectedId).toBe(seededConfig.environmentId);
      expect(harness1.catalog.get(seededConfig.environmentId)).toBe(true);
      expect(setEnabledCalls1).toEqual([]);
      expect(harness1.wakeupCalls).toHaveLength(1);

      // Scratch and temporary-chat projects stay in store/shell but are hidden from Settings local projects list.
      expect(controller1.getState().projects.map((p) => p.id)).toEqual([
        MOBILE_HOST_DEFAULT_PROJECT_ID,
      ]);
      const engine1 = getActiveMobileHostEngine()!;
      expect(engine1.store.listProjects().map((p) => p.id)).toEqual(
        expect.arrayContaining([
          MOBILE_HOST_DEFAULT_PROJECT_ID,
          MOBILE_HOST_SCRATCH_PROJECT_ID,
          ProjectId.make("project:mobile-temp-1"),
        ]),
      );
      expect(await controller1.deleteLocalProject(MOBILE_HOST_SCRATCH_PROJECT_ID)).toBe(false);

      // New local projects live under /device/projects/<slug> matching AddProjectNew preview.
      const createdProject = await controller1.createLocalProject("My App");
      expect(createdProject?.workspaceRoot).toBe(
        getNewProjectPathPreview(MOBILE_HOST_NEW_PROJECTS_ROOT, "My App"),
      );

      // If catalog entry becomes disabled later, refreshRuntimeStatus re-enables it automatically.
      harness1.catalog.set(seededConfig.environmentId, false);
      await controller1.refreshRuntimeStatus();
      expect(harness1.catalog.get(seededConfig.environmentId)).toBe(true);
      expect(setEnabledCalls1).toEqual([true]);

      // If catalog entry disappears while enabled, setLanServerEnabled(true) re-pairs it automatically.
      harness1.catalog.delete(seededConfig.environmentId);
      await controller1.setLanServerEnabled(true, 3774);
      expect(harness1.pairCalls).toHaveLength(2);
      expect(harness1.catalog.get(seededConfig.environmentId)).toBe(true);
    } finally {
      dispose1();
    }

    // 2. Persisted enabled + catalog entry disabled -> bootstrap re-enables without re-pairing!
    const harness2 = createHarness({ persistence, platform: "android", deviceKind: "phone" });
    harness2.catalog.set(seededConfig.environmentId, false);
    const setEnabledCalls2: Array<boolean> = [];
    const controller2 = createMobileHostController({
      ...harness2.deps,
      waitForCatalogReady: async () => undefined,
      getCatalogEnvironmentStatus: async (id) => {
        if (!harness2.catalog.has(id)) return "missing";
        return harness2.catalog.get(id) ? "enabled" : "disabled";
      },
      setCatalogEnvironmentEnabled: async (id, enabled) => {
        setEnabledCalls2.push(enabled);
        harness2.catalog.set(id, enabled);
      },
    });
    const dispose2 = controller2.install();
    try {
      await controller2.ensureReady();
      expect(harness2.pairCalls).toHaveLength(0);
      expect(setEnabledCalls2).toEqual([true]);
      expect(harness2.catalog.get(seededConfig.environmentId)).toBe(true);
      expect(harness2.wakeupCalls).toHaveLength(1);
    } finally {
      dispose2();
    }

    // 3. Pairing failure surfaces error cleanly and clears once refreshRuntimeStatus heals pairing.
    let shouldFailPair = true;
    const harness3 = createHarness({ persistence, platform: "android", deviceKind: "phone" });
    const controller3 = createMobileHostController({
      ...harness3.deps,
      waitForCatalogReady: async () => undefined,
      getCatalogEnvironmentStatus: async (id) => {
        if (!harness3.catalog.has(id)) return "missing";
        return harness3.catalog.get(id) ? "enabled" : "disabled";
      },
      pairEnvironment: async (url, expectedId) => {
        if (shouldFailPair) {
          return { ok: false, error: "Loopback pairing failed temporarily." };
        }
        return await harness3.deps.pairEnvironment(url, expectedId);
      },
    });
    const dispose3 = controller3.install();
    try {
      await controller3.ensureReady();
      expect(controller3.getState().error).toBe("Loopback pairing failed temporarily.");

      shouldFailPair = false;
      await controller3.refreshRuntimeStatus();
      expect(controller3.getState().error).toBeNull();
      expect(harness3.catalog.get(seededConfig.environmentId)).toBe(true);
    } finally {
      dispose3();
    }
  });
});
