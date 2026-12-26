import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  createMobileHostController,
  type MobileHostControllerDeps,
  type MobileHostNativeAdapter,
} from "./mobileHostController";
import { encodeBase64Url } from "./mobileHostOAuth";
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
  readonly now?: () => number;
  readonly sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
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
});
