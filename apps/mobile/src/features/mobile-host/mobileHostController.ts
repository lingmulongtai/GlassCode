import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, msg, type Msg } from "gt-react-native";
import { useSyncExternalStore } from "react";

import {
  testMobileProviderConnection,
  type TestMobileProviderConnectionResult,
} from "./llmStreamClient";
import { MobileHostEngine, type MobileHostSystemMonitorProvider } from "./mobileHostEngine";
import {
  completeAnthropicPkceAuth,
  completeOpenRouterPkceAuth,
  createMobileHostOAuthRefresher,
  enableGitHubCopilotModelPolicy,
  isMobileHostOAuthExpired,
  pollMobileHostDeviceAuth,
  startAnthropicPkceAuth,
  startMobileHostDeviceAuth,
  startOpenRouterPkceAuth,
  type AnthropicPkceAuthSession,
  type MobileHostDeviceOAuthProviderId,
  type OpenRouterPkceAuthSession,
} from "./mobileHostOAuth";
import {
  MobileHostStore,
  createExpoMobileHostPersistence,
  type MobileHostPersistenceAdapter,
} from "./mobileHostStore";
import {
  bindNativeMobileHostBridge,
  getActiveMobileHostEngine,
  setActiveMobileHostEngine,
  setMobileHostBootstrapPromise,
} from "./mobileHostTransport";
import {
  MOBILE_HOST_LOOPBACK_ORIGIN,
  MOBILE_HOST_PROVIDER_IDS,
  MOBILE_HOST_PROVIDER_META,
  buildMobileHostPairingUrl,
  createDefaultMobileHostConfig,
  generateMobileHostPairingCode,
  getMobileHostEffectiveAuthMode,
  getMobileHostSelectedModelSlug,
  hasMobileHostOAuthCredential,
  isMobileHostProviderConfigured,
  resolveMobileHostProviderModels,
  type MobileHostApprovalMode,
  type MobileHostAuthMode,
  type MobileHostConfig,
  type MobileHostDeviceKind,
  type MobileHostNetworkInfo,
  type MobileHostOAuthCredential,
  type MobileHostPlatform,
  type MobileHostProviderId,
  type MobileHostServerStatus,
  type NativeMobileHostBridge,
  type NativeMobileHostSubscription,
  type PhoneAutomationBackend,
} from "./types";

export interface MobileHostLanPairingUrl {
  readonly kind: "tailscale" | "lan";
  readonly label: string;
  readonly ip: string;
  readonly url: string;
}

export type MobileHostActiveOAuthFlow =
  | {
      readonly kind: "device_code";
      readonly providerId: MobileHostDeviceOAuthProviderId;
      readonly status: "starting" | "waiting" | "completing";
      readonly userCode: string;
      readonly verificationUri: string;
      readonly verificationUriComplete?: string | undefined;
      readonly enterpriseDomain?: string | undefined;
      readonly expiresAtMs: number;
    }
  | {
      readonly kind: "pkce_copy_code";
      readonly providerId: "anthropic";
      readonly status: "waiting" | "completing";
      readonly authorizeUrl: string;
      readonly redirectUri: string;
    }
  | {
      readonly kind: "pkce_redirect";
      readonly providerId: "openrouter";
      readonly status: "waiting" | "completing";
      readonly authorizeUrl: string;
      readonly callbackUrl: string;
    };

export interface MobileHostOAuthActionResult {
  readonly ok: boolean;
  readonly error?: string | undefined;
  readonly flow?: MobileHostActiveOAuthFlow | undefined;
}

export interface MobileHostControllerState {
  readonly ready: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly config: MobileHostConfig;
  readonly apiKeyPresence: Readonly<Record<MobileHostProviderId, boolean>>;
  readonly oauthPresence: Readonly<Record<MobileHostProviderId, boolean>>;
  readonly activeOAuthFlow: MobileHostActiveOAuthFlow | null;
  readonly oauthError: {
    readonly providerId: MobileHostProviderId;
    readonly message: string;
  } | null;
  readonly configuredProviderCount: number;
  readonly accessibilityEnabled: boolean;
  readonly serverStatus: MobileHostServerStatus;
  readonly networkInfo: MobileHostNetworkInfo;
  readonly lanPairingUrls: ReadonlyArray<MobileHostLanPairingUrl>;
  readonly primaryPairingUrl: string | null;
  readonly activeThreadCount: number;
  readonly totalThreadCount: number;
  readonly connectedClientCount: number;
}

export interface UpdateMobileHostDeviceMetaPatch {
  readonly label?: string | undefined;
  readonly deviceName?: string | undefined;
  readonly deviceKind?: MobileHostDeviceKind | undefined;
}

export interface SaveMobileHostProviderPatch {
  readonly enabled?: boolean | undefined;
  readonly apiKey?: string | undefined;
  readonly clearApiKey?: boolean | undefined;
  readonly authMode?: MobileHostAuthMode | undefined;
  readonly oauth?: MobileHostOAuthCredential | null | undefined;
  readonly clearOAuth?: boolean | undefined;
  readonly baseUrl?: string | undefined;
  readonly defaultModel?: string | undefined;
  readonly customModelSlug?: string | undefined;
}

export interface SetMobileHostPhoneAutomationPatch {
  readonly enabled?: boolean | undefined;
  readonly approvalMode?: MobileHostApprovalMode | undefined;
}

export interface TestMobileHostProviderOverride {
  readonly apiKey?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
}

export interface MobileHostNativeAdapter {
  readonly isAvailable: () => boolean;
  readonly startServer: (
    port: number,
  ) => Promise<MobileHostServerStatus & { readonly error?: string | null | undefined }>;
  readonly stopServer: () => Promise<void>;
  readonly getServerStatus: () => Promise<MobileHostServerStatus>;
  readonly getNetworkInfo: () => Promise<MobileHostNetworkInfo>;
  readonly isAccessibilityEnabled: () => Promise<boolean>;
  readonly openAccessibilitySettings: () => Promise<boolean>;
  readonly subscribeServerStatus: (
    listener: (status: MobileHostServerStatus) => void,
  ) => NativeMobileHostSubscription;
  readonly bindBridge: (engine: MobileHostEngine) => Promise<() => void> | (() => void);
  readonly getAutomationBackend: () => Promise<PhoneAutomationBackend | undefined>;
}

export interface MobileHostControllerDeps {
  readonly persistence: MobileHostPersistenceAdapter;
  readonly native: MobileHostNativeAdapter;
  readonly detectDeviceInfo: () => Promise<{
    readonly platform: MobileHostPlatform;
    readonly deviceKind: MobileHostDeviceKind;
  }>;
  readonly subscribeAppActive: (listener: () => void) => () => void;
  readonly hasCatalogEnvironment: (environmentId: EnvironmentId) => Promise<boolean>;
  readonly setCatalogEnvironmentEnabled: (
    environmentId: EnvironmentId,
    enabled: boolean,
  ) => Promise<void>;
  readonly pairEnvironment: (
    pairingUrl: string,
    expectedEnvironmentId: EnvironmentId,
  ) => Promise<{ readonly ok: boolean; readonly error: string | null }>;
  readonly emitManualConnectionWakeup: () => Promise<void> | void;
  readonly requestAndroidNotificationPermission?: (() => Promise<void>) | undefined;
  readonly systemMonitorProvider?: MobileHostSystemMonitorProvider | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
  readonly sleepFn?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
  readonly resolveMessage?: ((message: string | Msg) => Promise<string>) | undefined;
}

export interface MobileHostController {
  readonly getState: () => MobileHostControllerState;
  readonly subscribe: (listener: () => void) => () => void;
  readonly install: () => () => void;
  readonly ensureReady: () => Promise<void>;
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly updateDeviceMeta: (patch: UpdateMobileHostDeviceMetaPatch) => Promise<void>;
  readonly saveProviderConfig: (
    providerId: MobileHostProviderId,
    patch: SaveMobileHostProviderPatch,
  ) => Promise<void>;
  readonly startProviderOAuth: (
    providerId: MobileHostProviderId,
    options?: {
      readonly enterpriseDomain?: string | undefined;
      readonly callbackUrl?: string | undefined;
    },
  ) => Promise<MobileHostOAuthActionResult>;
  readonly completeProviderOAuthCode: (
    providerId: "anthropic" | "openrouter",
    rawInput: string,
  ) => Promise<MobileHostOAuthActionResult>;
  readonly cancelProviderOAuth: () => void;
  readonly signOutProviderOAuth: (providerId: MobileHostProviderId) => Promise<void>;
  readonly testProvider: (
    providerId: MobileHostProviderId,
    override?: TestMobileHostProviderOverride,
  ) => Promise<TestMobileProviderConnectionResult>;
  readonly setPhoneAutomation: (patch: SetMobileHostPhoneAutomationPatch) => Promise<void>;
  readonly openAccessibilitySettings: () => Promise<boolean>;
  readonly setLanServerEnabled: (enabled: boolean, port?: number) => Promise<void>;
  readonly regeneratePairingCode: () => Promise<void>;
  readonly refreshRuntimeStatus: () => Promise<void>;
}

const EMPTY_SERVER_STATUS: MobileHostServerStatus = {
  running: false,
  port: 0,
  clientCount: 0,
};

const EMPTY_NETWORK_INFO: MobileHostNetworkInfo = {
  lanAddresses: [],
  tailscaleAddresses: [],
  port: 0,
};

const MIN_LAN_PORT = 1024;
const MAX_LAN_PORT = 65535;
const DEFAULT_OPENROUTER_CALLBACK_URL = "http://127.0.0.1:37799/oauth/openrouter";

function isDeviceOAuthProvider(
  providerId: MobileHostProviderId,
): providerId is MobileHostDeviceOAuthProviderId {
  return (
    providerId === "openai" ||
    providerId === "copilot" ||
    providerId === "xai" ||
    providerId === "kimi"
  );
}

async function defaultResolveMessage(message: string | Msg): Promise<string> {
  const m = await getMessages();
  return m(message);
}

function buildApiKeyPresence(
  config: MobileHostConfig,
): Readonly<Record<MobileHostProviderId, boolean>> {
  return {
    openai: config.providers.openai.apiKey.trim().length > 0,
    anthropic: config.providers.anthropic.apiKey.trim().length > 0,
    copilot: config.providers.copilot.apiKey.trim().length > 0,
    gemini: config.providers.gemini.apiKey.trim().length > 0,
    xai: config.providers.xai.apiKey.trim().length > 0,
    kimi: config.providers.kimi.apiKey.trim().length > 0,
    openrouter: config.providers.openrouter.apiKey.trim().length > 0,
    custom: config.providers.custom.apiKey.trim().length > 0,
  };
}

function buildOAuthPresence(
  config: MobileHostConfig,
): Readonly<Record<MobileHostProviderId, boolean>> {
  return {
    openai: hasMobileHostOAuthCredential(config.providers.openai),
    anthropic: hasMobileHostOAuthCredential(config.providers.anthropic),
    copilot: hasMobileHostOAuthCredential(config.providers.copilot),
    gemini: hasMobileHostOAuthCredential(config.providers.gemini),
    xai: hasMobileHostOAuthCredential(config.providers.xai),
    kimi: hasMobileHostOAuthCredential(config.providers.kimi),
    openrouter: hasMobileHostOAuthCredential(config.providers.openrouter),
    custom: hasMobileHostOAuthCredential(config.providers.custom),
  };
}

function countConfiguredProviders(config: MobileHostConfig): number {
  let count = 0;
  for (const id of MOBILE_HOST_PROVIDER_IDS) {
    if (isMobileHostProviderConfigured(config.providers[id])) {
      count += 1;
    }
  }
  return count;
}

function buildLanPairingUrls(
  config: MobileHostConfig,
  serverStatus: MobileHostServerStatus,
  networkInfo: MobileHostNetworkInfo,
): ReadonlyArray<MobileHostLanPairingUrl> {
  const port =
    serverStatus.running && serverStatus.port > 0
      ? serverStatus.port
      : networkInfo.port > 0
        ? networkInfo.port
        : config.port;
  const seen = new Set<string>();
  const urls: Array<MobileHostLanPairingUrl> = [];

  for (const rawIp of networkInfo.tailscaleAddresses) {
    const ip = rawIp.trim();
    if (!ip || seen.has(ip)) continue;
    seen.add(ip);
    urls.push({
      kind: "tailscale",
      label: "Tailscale",
      ip,
      url: buildMobileHostPairingUrl(`http://${ip}:${port}`, config.pairingCode),
    });
  }

  for (const rawIp of networkInfo.lanAddresses) {
    const ip = rawIp.trim();
    if (!ip || seen.has(ip)) continue;
    seen.add(ip);
    urls.push({
      kind: "lan",
      label: "LAN",
      ip,
      url: buildMobileHostPairingUrl(`http://${ip}:${port}`, config.pairingCode),
    });
  }

  return urls;
}

function formatHttpOriginForIp(ip: string, port: number): string {
  const host = ip.includes(":") && !ip.startsWith("[") ? `[${ip}]` : ip;
  return `http://${host}:${port}`;
}

function buildEngineDirectEndpoints(
  config: MobileHostConfig,
  serverStatus: MobileHostServerStatus,
  networkInfo: MobileHostNetworkInfo,
): ReadonlyArray<{ readonly kind: "lan" | "tailnet"; readonly httpBaseUrl: string }> {
  if (!serverStatus.running) return [];
  const port =
    serverStatus.port > 0
      ? serverStatus.port
      : networkInfo.port > 0
        ? networkInfo.port
        : config.port;
  if (port <= 0) return [];
  const seen = new Set<string>();
  const endpoints: Array<{ readonly kind: "lan" | "tailnet"; readonly httpBaseUrl: string }> = [];

  for (const rawIp of networkInfo.tailscaleAddresses) {
    const ip = rawIp.trim();
    if (!ip || seen.has(ip)) continue;
    seen.add(ip);
    endpoints.push({ kind: "tailnet", httpBaseUrl: formatHttpOriginForIp(ip, port) });
  }

  for (const rawIp of networkInfo.lanAddresses) {
    const ip = rawIp.trim();
    if (!ip || seen.has(ip)) continue;
    seen.add(ip);
    endpoints.push({ kind: "lan", httpBaseUrl: formatHttpOriginForIp(ip, port) });
  }

  return endpoints;
}

function createDefaultMobileHostControllerDeps(): MobileHostControllerDeps {
  const loadNative = () => import("../../native/mobileHost");
  const loadDeviceMonitor = () => import("../../native/deviceMonitor");

  const systemMonitorProvider: MobileHostSystemMonitorProvider = {
    readSample: async () => (await loadDeviceMonitor()).readClientDeviceSystemSample(),
    readHistory: async () => (await loadDeviceMonitor()).readClientDeviceHistory(),
    ensureHistoryRecording: async () =>
      (await loadDeviceMonitor()).ensureClientDeviceHistoryRecording(),
  };

  const native: MobileHostNativeAdapter = {
    isAvailable: () => true,
    startServer: async (port) => (await loadNative()).startNativeMobileHostServer(port),
    stopServer: async () => {
      await (await loadNative()).stopNativeMobileHostServer();
    },
    getServerStatus: async () => (await loadNative()).getNativeMobileHostServerStatus(),
    getNetworkInfo: async () => (await loadNative()).getNativeMobileHostNetworkInfo(),
    isAccessibilityEnabled: async () => (await loadNative()).isPhoneAccessibilityEnabled(),
    openAccessibilitySettings: async () => (await loadNative()).openPhoneAccessibilitySettings(),
    subscribeServerStatus: (listener) => {
      let disposed = false;
      let inner: NativeMobileHostSubscription | null = null;
      void loadNative().then((mod) => {
        if (disposed) return;
        inner = mod.subscribeNativeMobileHostServerStatus(listener);
      });
      return {
        remove: () => {
          disposed = true;
          inner?.remove();
          inner = null;
        },
      };
    },
    bindBridge: (engine) => bindNativeMobileHostBridge(engine),
    getAutomationBackend: async () => (await loadNative()) as PhoneAutomationBackend,
  };

  return {
    persistence: createExpoMobileHostPersistence(),
    native,
    systemMonitorProvider,
    detectDeviceInfo: async () => {
      try {
        const rn = await import("react-native");
        const platform = rn.Platform;
        if (platform.OS === "ios") {
          return { platform: "ios", deviceKind: platform.isPad ? "tablet" : "phone" };
        }
        const windowDims =
          typeof rn.Dimensions?.get === "function" ? rn.Dimensions.get("window") : null;
        const shortestSide = windowDims ? Math.min(windowDims.width, windowDims.height) : 0;
        return {
          platform: "android",
          deviceKind: shortestSide >= 600 ? "tablet" : "phone",
        };
      } catch {
        return { platform: "android", deviceKind: "phone" };
      }
    },
    subscribeAppActive: (listener) => {
      let disposed = false;
      let removeSub: (() => void) | null = null;
      void import("react-native").then((rn) => {
        if (disposed || typeof rn.AppState?.addEventListener !== "function") return;
        const subscription = rn.AppState.addEventListener("change", (nextState) => {
          if (nextState === "active") {
            listener();
          }
        });
        removeSub = () => subscription.remove();
      });
      return () => {
        disposed = true;
        removeSub?.();
        removeSub = null;
      };
    },
    hasCatalogEnvironment: async (environmentId) => {
      const [{ appAtomRegistry }, { environmentCatalog }] = await Promise.all([
        import("../../state/atom-registry"),
        import("../../connection/catalog"),
      ]);
      const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
      return catalog.entries.has(environmentId);
    },
    setCatalogEnvironmentEnabled: async (environmentId, enabled) => {
      const [{ runAtomCommand }, { appAtomRegistry }, { environmentCatalog }] = await Promise.all([
        import("@t3tools/client-runtime/state/runtime"),
        import("../../state/atom-registry"),
        import("../../connection/catalog"),
      ]);
      await runAtomCommand(
        appAtomRegistry,
        environmentCatalog.setEnabled,
        { environmentId, enabled },
        { reportFailure: false },
      );
    },
    pairEnvironment: async (pairingUrl, expectedEnvironmentId) => {
      const { pairEnvironment } = await import("../../state/use-remote-environment-registry");
      return await pairEnvironment(pairingUrl, expectedEnvironmentId);
    },
    emitManualConnectionWakeup: async () => {
      const { emitManualConnectionWakeup } = await import("../../connection/platform");
      emitManualConnectionWakeup();
    },
    requestAndroidNotificationPermission: async () => {
      try {
        const rn = await import("react-native");
        if (rn.Platform.OS !== "android") return;
        const apiLevel =
          typeof rn.Platform.Version === "number"
            ? rn.Platform.Version
            : Number.parseInt(String(rn.Platform.Version), 10);
        if (!Number.isFinite(apiLevel) || apiLevel < 33) return;
        const permission = rn.PermissionsAndroid?.PERMISSIONS?.POST_NOTIFICATIONS;
        if (!permission || typeof rn.PermissionsAndroid?.request !== "function") return;
        await rn.PermissionsAndroid.request(permission);
      } catch {
        // Non-blocking: gracefully ignore refusal or unavailable permission APIs.
      }
    },
  };
}

export function createMobileHostController(
  customDeps?: Partial<MobileHostControllerDeps>,
): MobileHostController {
  const defaultDeps = customDeps ? undefined : createDefaultMobileHostControllerDeps();
  const deps: MobileHostControllerDeps = {
    ...(defaultDeps ?? createDefaultMobileHostControllerDeps()),
    ...customDeps,
  };
  const resolveMessage = deps.resolveMessage ?? defaultResolveMessage;

  let store: MobileHostStore = new MobileHostStore({
    initialConfig: createDefaultMobileHostConfig({ enabled: false }),
    persistence: deps.persistence,
    now: deps.now,
  });
  let engine: MobileHostEngine | null = null;
  let unbindNativeBridge: (() => void) | null = null;
  let unsubShell: (() => void) | null = null;
  let unsubConfig: (() => void) | null = null;
  let unsubAppActive: (() => void) | null = null;
  let unsubNativeServerStatus: NativeMobileHostSubscription | null = null;

  let installed = false;
  let disposed = false;
  let startingLanServer = false;
  let bootstrapPromise: Promise<void> | null = null;
  let resolveBootstrapDeferred: (() => void) | null = null;

  let ready = false;
  let busy = false;
  let error: string | null = null;
  let accessibilityEnabled = false;
  let serverStatus: MobileHostServerStatus = EMPTY_SERVER_STATUS;
  let networkInfo: MobileHostNetworkInfo = EMPTY_NETWORK_INFO;
  let activeOAuthFlow: MobileHostActiveOAuthFlow | null = null;
  let oauthError: { readonly providerId: MobileHostProviderId; readonly message: string } | null =
    null;
  let oauthFlowGeneration = 0;
  let activeOAuthAbortController: AbortController | null = null;
  let activeAnthropicPkceSession: AnthropicPkceAuthSession | null = null;
  let activeOpenRouterPkceSession: OpenRouterPkceAuthSession | null = null;
  const oauthRefresher = createMobileHostOAuthRefresher();

  const listeners = new Set<() => void>();

  const computeState = (): MobileHostControllerState => {
    const config = store.config;
    const lanPairingUrls = buildLanPairingUrls(config, serverStatus, networkInfo);
    return {
      ready,
      busy,
      error,
      config,
      apiKeyPresence: buildApiKeyPresence(config),
      oauthPresence: buildOAuthPresence(config),
      activeOAuthFlow,
      oauthError,
      configuredProviderCount: countConfiguredProviders(config),
      accessibilityEnabled,
      serverStatus,
      networkInfo,
      lanPairingUrls,
      primaryPairingUrl: lanPairingUrls[0]?.url ?? null,
      activeThreadCount: store.countActiveRuns(),
      totalThreadCount: store.listThreadRecords().length,
      connectedClientCount: Math.max(
        engine?.getConnectedClientCount() ?? 0,
        serverStatus.clientCount,
      ),
    };
  };

  let snapshot: MobileHostControllerState = computeState();

  const emit = () => {
    snapshot = computeState();
    for (const listener of listeners) {
      listener();
    }
  };

  const attachStoreListeners = (targetStore: MobileHostStore) => {
    unsubShell?.();
    unsubConfig?.();
    unsubShell = targetStore.subscribeShell(() => {
      emit();
    });
    unsubConfig = targetStore.subscribeConfig(() => {
      emit();
    });
  };

  const detachNativeBridge = () => {
    unbindNativeBridge?.();
    unbindNativeBridge = null;
  };

  const syncEngineDirectEndpoints = (targetEngine: MobileHostEngine | null = engine) => {
    if (!targetEngine) return;
    targetEngine.setDirectEndpoints(
      buildEngineDirectEndpoints(store.config, serverStatus, networkInfo),
    );
  };

  const ensureEngineRunning = async (): Promise<MobileHostEngine> => {
    if (engine) {
      setActiveMobileHostEngine(engine);
      syncEngineDirectEndpoints(engine);
      return engine;
    }
    const automationBackend = await deps.native.getAutomationBackend().catch(() => undefined);
    const nextEngine = new MobileHostEngine({
      store,
      automationBackend,
      systemMonitorProvider: deps.systemMonitorProvider,
      fetchFn: deps.fetchFn,
      now: deps.now,
      getNetworkInfo: () => deps.native.getNetworkInfo(),
      getServerStatus: () => deps.native.getServerStatus(),
    });
    engine = nextEngine;
    setActiveMobileHostEngine(nextEngine);
    syncEngineDirectEndpoints(nextEngine);
    return nextEngine;
  };

  const stopEngine = () => {
    if (!engine) return;
    const currentEngine = engine;
    engine = null;
    if (getActiveMobileHostEngine() === currentEngine) {
      setActiveMobileHostEngine(null);
    }
    currentEngine.dispose();
  };

  const refreshNativeStatus = async (): Promise<void> => {
    const [nextNetworkInfo, nextAccessibility, nextServerStatus] = await Promise.all([
      deps.native.getNetworkInfo().catch(() => EMPTY_NETWORK_INFO),
      deps.native.isAccessibilityEnabled().catch(() => false),
      deps.native.getServerStatus().catch(() => EMPTY_SERVER_STATUS),
    ]);
    if (disposed) return;
    networkInfo = nextNetworkInfo;
    accessibilityEnabled = nextAccessibility;
    serverStatus = nextServerStatus;
    syncEngineDirectEndpoints();
    emit();
  };

  const startLanServerInternal = async (
    activeEngine: MobileHostEngine,
    port: number,
  ): Promise<boolean> => {
    detachNativeBridge();
    startingLanServer = true;
    try {
      const unbind = await deps.native.bindBridge(activeEngine);
      if (disposed) {
        unbind();
        return false;
      }
      unbindNativeBridge = unbind;

      const status = await deps.native.startServer(port);
      if (disposed) {
        detachNativeBridge();
        void deps.native.stopServer().catch(() => undefined);
        return false;
      }
      serverStatus = {
        running: status.running,
        port: status.port,
        clientCount: status.clientCount,
      };
      if (!status.running) {
        detachNativeBridge();
        syncEngineDirectEndpoints(activeEngine);
        error =
          status.error ?? (await resolveMessage(msg("Could not start the local network server.")));
        return false;
      }
      networkInfo = await deps.native.getNetworkInfo().catch(() => networkInfo);
      syncEngineDirectEndpoints(activeEngine);
      return true;
    } catch (caught) {
      detachNativeBridge();
      serverStatus = EMPTY_SERVER_STATUS;
      syncEngineDirectEndpoints(activeEngine);
      error =
        caught instanceof Error && caught.message.length > 0
          ? caught.message
          : await resolveMessage(msg("Could not start the local network server."));
      return false;
    } finally {
      startingLanServer = false;
    }
  };

  const stopLanServerInternal = async (): Promise<void> => {
    detachNativeBridge();
    await deps.native.stopServer().catch(() => undefined);
    serverStatus = EMPTY_SERVER_STATUS;
    syncEngineDirectEndpoints();
  };

  const handleNativeServerStatusEvent = (nextStatus: MobileHostServerStatus) => {
    if (disposed) return;
    const wasRunning = serverStatus.running;
    serverStatus = nextStatus;

    if (wasRunning && !nextStatus.running && !startingLanServer) {
      detachNativeBridge();
      if (store.config.remoteAccessEnabled) {
        store.updateConfig((current) => ({
          ...current,
          remoteAccessEnabled: false,
        }));
        void store.save().catch(() => undefined);
      }
    }
    syncEngineDirectEndpoints();
    emit();
  };

  const runBootstrap = async (): Promise<void> => {
    try {
      const deviceInfo = await deps.detectDeviceInfo();
      const loadedStore = new MobileHostStore({
        initialConfig: createDefaultMobileHostConfig({
          enabled: false,
          platform: deviceInfo.platform,
          deviceKind: deviceInfo.deviceKind,
        }),
        persistence: deps.persistence,
        now: deps.now,
      });
      await loadedStore.load();
      if (disposed) return;

      store = loadedStore;
      attachStoreListeners(loadedStore);

      await refreshNativeStatus();
      if (disposed) return;

      if (store.config.enabled) {
        const activeEngine = await ensureEngineRunning();
        if (disposed) return;
        await deps.emitManualConnectionWakeup();
        if (store.config.remoteAccessEnabled && store.config.platform === "android") {
          const started = await startLanServerInternal(activeEngine, store.config.port);
          if (!started && !disposed) {
            store.updateConfig((current) => ({
              ...current,
              remoteAccessEnabled: false,
            }));
            await store.save().catch(() => undefined);
          }
        }
      }
    } catch (caught) {
      error =
        caught instanceof Error && caught.message.length > 0
          ? caught.message
          : await resolveMessage(msg("Could not initialize on-device hosting."));
    } finally {
      if (!disposed) {
        ready = true;
        emit();
      }
    }
  };

  const startBootstrap = (): Promise<void> => {
    if (bootstrapPromise) return bootstrapPromise;
    let resolveDeferred!: () => void;
    const deferred = new Promise<void>((resolve) => {
      resolveDeferred = resolve;
    });
    resolveBootstrapDeferred = resolveDeferred;
    bootstrapPromise = deferred;
    setMobileHostBootstrapPromise(deferred);
    void runBootstrap().finally(() => {
      if (resolveBootstrapDeferred === resolveDeferred) {
        resolveBootstrapDeferred = null;
      }
      resolveDeferred();
      if (!disposed) {
        setMobileHostBootstrapPromise(null);
      }
    });
    return deferred;
  };

  const ensureReady = async (): Promise<void> => {
    if (ready) return;
    await startBootstrap();
  };

  const install = (): (() => void) => {
    if (installed && !disposed) {
      return () => undefined;
    }
    installed = true;
    disposed = false;

    unsubAppActive = deps.subscribeAppActive(() => {
      void refreshNativeStatus();
    });
    unsubNativeServerStatus = deps.native.subscribeServerStatus(handleNativeServerStatusEvent);

    startBootstrap();

    return () => {
      disposed = true;
      installed = false;
      resolveBootstrapDeferred?.();
      resolveBootstrapDeferred = null;
      bootstrapPromise = null;
      setMobileHostBootstrapPromise(null);
      unsubAppActive?.();
      unsubAppActive = null;
      unsubNativeServerStatus?.remove();
      unsubNativeServerStatus = null;
      unsubShell?.();
      unsubShell = null;
      unsubConfig?.();
      unsubConfig = null;
      oauthFlowGeneration += 1;
      activeOAuthAbortController?.abort();
      activeOAuthAbortController = null;
      activeAnthropicPkceSession = null;
      activeOpenRouterPkceSession = null;
      activeOAuthFlow = null;
      detachNativeBridge();
      if (serverStatus.running) {
        void deps.native.stopServer().catch(() => undefined);
      }
      stopEngine();
    };
  };

  const setEnabled = async (enabled: boolean): Promise<void> => {
    await ensureReady();
    if (disposed) return;
    busy = true;
    error = null;
    emit();

    try {
      if (enabled) {
        store.updateConfig((current) => ({
          ...current,
          enabled: true,
        }));
        await store.save();

        const activeEngine = await ensureEngineRunning();
        if (store.config.remoteAccessEnabled && store.config.platform === "android") {
          await startLanServerInternal(activeEngine, store.config.port);
        }

        const environmentId = store.config.environmentId;
        const alreadySaved = await deps.hasCatalogEnvironment(environmentId).catch(() => false);
        if (alreadySaved) {
          await deps.setCatalogEnvironmentEnabled(environmentId, true);
          await deps.emitManualConnectionWakeup();
        } else {
          const pairingUrl = buildMobileHostPairingUrl(
            MOBILE_HOST_LOOPBACK_ORIGIN,
            store.config.pairingCode,
          );
          const outcome = await deps.pairEnvironment(pairingUrl, environmentId);
          if (!outcome.ok && outcome.error) {
            error = outcome.error;
          } else if (outcome.ok) {
            await deps.emitManualConnectionWakeup();
          }
        }
      } else {
        await stopLanServerInternal();
        store.updateConfig((current) => ({
          ...current,
          enabled: false,
          remoteAccessEnabled: false,
        }));
        await store.save();
        stopEngine();

        const environmentId = store.config.environmentId;
        const alreadySaved = await deps.hasCatalogEnvironment(environmentId).catch(() => false);
        if (alreadySaved) {
          await deps.setCatalogEnvironmentEnabled(environmentId, false);
        }
      }
    } catch (caught) {
      error =
        caught instanceof Error && caught.message.length > 0
          ? caught.message
          : await resolveMessage(msg("Could not update on-device hosting state."));
    } finally {
      busy = false;
      emit();
    }
  };

  const updateDeviceMeta = async (patch: UpdateMobileHostDeviceMetaPatch): Promise<void> => {
    await ensureReady();
    if (disposed) return;
    error = null;
    const rawName = patch.deviceName ?? patch.label;
    const trimmedName = rawName?.trim();

    store.updateConfig((current) => ({
      ...current,
      ...(trimmedName && trimmedName.length > 0 ? { deviceName: trimmedName } : {}),
      ...(patch.deviceKind !== undefined ? { deviceKind: patch.deviceKind } : {}),
    }));
    await store.save();
    emit();
  };

  const saveProviderConfig = async (
    providerId: MobileHostProviderId,
    patch: SaveMobileHostProviderPatch,
  ): Promise<void> => {
    await ensureReady();
    if (disposed) return;
    error = null;

    store.updateConfig((current) => {
      const existing = current.providers[providerId];
      const nextApiKey =
        patch.clearApiKey === true
          ? ""
          : patch.apiKey !== undefined
            ? patch.apiKey.trim()
            : existing.apiKey;
      const nextOAuth =
        patch.clearOAuth === true ? null : patch.oauth !== undefined ? patch.oauth : existing.oauth;
      const nextBaseUrl =
        patch.baseUrl !== undefined
          ? patch.baseUrl.trim() ||
            (providerId === "custom" ? "" : MOBILE_HOST_PROVIDER_META[providerId].defaultBaseUrl)
          : nextOAuth?.apiBaseUrl && (patch.oauth !== undefined || patch.authMode === "oauth")
            ? nextOAuth.apiBaseUrl
            : existing.baseUrl;
      const rawCustomModel =
        patch.customModelSlug !== undefined
          ? patch.customModelSlug
          : patch.defaultModel !== undefined
            ? patch.defaultModel
            : undefined;
      const nextCustomModel =
        rawCustomModel !== undefined ? rawCustomModel.trim() || undefined : existing.customModel;

      let nextAuthMode = existing.authMode;
      if (patch.authMode !== undefined) {
        nextAuthMode = patch.authMode;
      } else if (patch.oauth !== undefined && patch.oauth !== null) {
        nextAuthMode = "oauth";
      } else if (patch.apiKey !== undefined && nextApiKey.length > 0) {
        nextAuthMode = "apiKey";
      } else if (patch.clearOAuth === true || patch.oauth === null) {
        nextAuthMode = nextApiKey.length > 0 ? "apiKey" : existing.authMode;
      } else if (
        patch.clearApiKey === true &&
        nextOAuth &&
        (nextOAuth.accessToken.trim().length > 0 || nextOAuth.refreshToken.trim().length > 0)
      ) {
        nextAuthMode = "oauth";
      }

      const candidateConfig = {
        ...existing,
        apiKey: nextApiKey,
        oauth: nextOAuth,
        authMode: nextAuthMode,
        baseUrl: nextBaseUrl,
        customModel: nextCustomModel,
      };
      const effectiveAuthMode = getMobileHostEffectiveAuthMode(candidateConfig);
      const hasOAuth = hasMobileHostOAuthCredential(candidateConfig);

      let nextEnabled = existing.enabled;
      if (patch.enabled !== undefined) {
        nextEnabled = patch.enabled;
      } else if (patch.apiKey !== undefined && nextApiKey.length > 0) {
        nextEnabled = true;
      } else if (patch.oauth !== undefined && hasOAuth) {
        nextEnabled = true;
      } else if (patch.clearApiKey === true && providerId !== "custom") {
        nextEnabled = effectiveAuthMode === "oauth" && hasOAuth;
      } else if ((patch.clearOAuth === true || patch.oauth === null) && providerId !== "custom") {
        nextEnabled = effectiveAuthMode === "apiKey" && nextApiKey.length > 0;
      } else if (
        providerId === "custom" &&
        patch.baseUrl !== undefined &&
        (nextBaseUrl ?? "").trim().length > 0
      ) {
        nextEnabled = true;
      }

      return {
        ...current,
        providers: {
          ...current.providers,
          [providerId]: {
            ...candidateConfig,
            enabled: nextEnabled,
          },
        },
      };
    });

    await store.save();
    emit();
  };

  const abortActiveOAuthInternal = () => {
    oauthFlowGeneration += 1;
    activeOAuthAbortController?.abort();
    activeOAuthAbortController = null;
    activeAnthropicPkceSession = null;
    activeOpenRouterPkceSession = null;
  };

  const cancelProviderOAuth = (): void => {
    abortActiveOAuthInternal();
    if (activeOAuthFlow !== null || oauthError !== null) {
      activeOAuthFlow = null;
      oauthError = null;
      emit();
    }
  };

  const startProviderOAuth = async (
    providerId: MobileHostProviderId,
    options?: {
      readonly enterpriseDomain?: string | undefined;
      readonly callbackUrl?: string | undefined;
    },
  ): Promise<MobileHostOAuthActionResult> => {
    await ensureReady();
    if (disposed) {
      return {
        ok: false,
        error: await resolveMessage(msg("Sign-in cancelled.")),
      };
    }

    abortActiveOAuthInternal();
    const flowGen = oauthFlowGeneration;
    oauthError = null;

    if (isDeviceOAuthProvider(providerId)) {
      const abortController = new AbortController();
      activeOAuthAbortController = abortController;
      const nowMs = deps.now ? deps.now() : Date.now();
      const enterpriseDomain = options?.enterpriseDomain?.trim() || undefined;
      activeOAuthFlow = {
        kind: "device_code",
        providerId,
        status: "starting",
        userCode: "",
        verificationUri: "",
        ...(enterpriseDomain !== undefined ? { enterpriseDomain } : {}),
        expiresAtMs: nowMs,
      };
      emit();

      try {
        const deviceSession = await startMobileHostDeviceAuth(providerId, {
          fetchFn: deps.fetchFn,
          signal: abortController.signal,
          now: deps.now,
          enterpriseDomain,
        });
        if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
          return {
            ok: false,
            error: await resolveMessage(msg("Sign-in cancelled.")),
          };
        }
        const currentNow = deps.now ? deps.now() : Date.now();
        const flow: MobileHostActiveOAuthFlow = {
          kind: "device_code",
          providerId,
          status: "waiting",
          userCode: deviceSession.userCode,
          verificationUri: deviceSession.verificationUri,
          ...(deviceSession.verificationUriComplete !== undefined
            ? { verificationUriComplete: deviceSession.verificationUriComplete }
            : {}),
          ...(deviceSession.enterpriseDomain !== undefined
            ? { enterpriseDomain: deviceSession.enterpriseDomain }
            : {}),
          expiresAtMs: currentNow + deviceSession.expiresInSeconds * 1000,
        };
        activeOAuthFlow = flow;
        emit();

        void (async () => {
          try {
            const credential = await pollMobileHostDeviceAuth(deviceSession, {
              fetchFn: deps.fetchFn,
              signal: abortController.signal,
              now: deps.now,
              sleepFn: deps.sleepFn,
            });
            if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
              return;
            }
            if (activeOAuthFlow?.kind === "device_code") {
              activeOAuthFlow = { ...activeOAuthFlow, status: "completing" };
              emit();
            }
            store.updateConfig((current) => ({
              ...current,
              providers: {
                ...current.providers,
                [providerId]: {
                  ...current.providers[providerId],
                  enabled: true,
                  authMode: "oauth",
                  oauth: credential,
                  ...(credential.apiBaseUrl ? { baseUrl: credential.apiBaseUrl } : {}),
                },
              },
            }));
            await store.save();
            if (disposed || flowGen !== oauthFlowGeneration) {
              return;
            }
            activeOAuthAbortController = null;
            activeOAuthFlow = null;
            oauthError = null;
            if (store.config.enabled) {
              await ensureEngineRunning();
            }
            emit();
          } catch (caught) {
            if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
              return;
            }
            const message =
              caught instanceof Error && caught.message.length > 0
                ? caught.message
                : await resolveMessage(msg("Sign-in failed."));
            activeOAuthAbortController = null;
            activeOAuthFlow = null;
            oauthError = { providerId, message };
            emit();
          }
        })();

        return { ok: true, flow };
      } catch (caught) {
        if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
          return {
            ok: false,
            error: await resolveMessage(msg("Sign-in cancelled.")),
          };
        }
        const message =
          caught instanceof Error && caught.message.length > 0
            ? caught.message
            : await resolveMessage(msg("Could not start sign-in."));
        activeOAuthAbortController = null;
        activeOAuthFlow = null;
        oauthError = { providerId, message };
        emit();
        return { ok: false, error: message };
      }
    }

    if (providerId === "anthropic") {
      try {
        const session = startAnthropicPkceAuth();
        activeAnthropicPkceSession = session;
        const flow: MobileHostActiveOAuthFlow = {
          kind: "pkce_copy_code",
          providerId: "anthropic",
          status: "waiting",
          authorizeUrl: session.authorizeUrl,
          redirectUri: session.redirectUri,
        };
        activeOAuthFlow = flow;
        emit();
        return { ok: true, flow };
      } catch (caught) {
        const message =
          caught instanceof Error && caught.message.length > 0
            ? caught.message
            : await resolveMessage(msg("Could not start sign-in."));
        activeOAuthFlow = null;
        oauthError = { providerId, message };
        emit();
        return { ok: false, error: message };
      }
    }

    if (providerId === "openrouter") {
      try {
        const callbackUrl = options?.callbackUrl?.trim() || DEFAULT_OPENROUTER_CALLBACK_URL;
        const session = startOpenRouterPkceAuth(callbackUrl);
        activeOpenRouterPkceSession = session;
        const flow: MobileHostActiveOAuthFlow = {
          kind: "pkce_redirect",
          providerId: "openrouter",
          status: "waiting",
          authorizeUrl: session.authorizeUrl,
          callbackUrl: session.callbackUrl,
        };
        activeOAuthFlow = flow;
        emit();
        return { ok: true, flow };
      } catch (caught) {
        const message =
          caught instanceof Error && caught.message.length > 0
            ? caught.message
            : await resolveMessage(msg("Could not start sign-in."));
        activeOAuthFlow = null;
        oauthError = { providerId, message };
        emit();
        return { ok: false, error: message };
      }
    }

    const unsupportedMessage = await resolveMessage(
      msg("Subscription sign-in is not supported for this provider."),
    );
    activeOAuthFlow = null;
    oauthError = { providerId, message: unsupportedMessage };
    emit();
    return { ok: false, error: unsupportedMessage };
  };

  const completeProviderOAuthCode = async (
    providerId: "anthropic" | "openrouter",
    rawInput: string,
  ): Promise<MobileHostOAuthActionResult> => {
    await ensureReady();
    if (disposed) {
      return {
        ok: false,
        error: await resolveMessage(msg("Sign-in cancelled.")),
      };
    }

    if (providerId === "anthropic") {
      const session = activeAnthropicPkceSession;
      if (
        !session ||
        activeOAuthFlow?.kind !== "pkce_copy_code" ||
        activeOAuthFlow.providerId !== "anthropic"
      ) {
        const message = await resolveMessage(
          msg("No active sign-in session. Start sign-in again."),
        );
        oauthError = { providerId, message };
        emit();
        return { ok: false, error: message };
      }
      const flowGen = oauthFlowGeneration;
      const abortController = new AbortController();
      activeOAuthAbortController = abortController;
      activeOAuthFlow = { ...activeOAuthFlow, status: "completing" };
      oauthError = null;
      emit();

      try {
        const credential = await completeAnthropicPkceAuth(session, rawInput, {
          fetchFn: deps.fetchFn,
          signal: abortController.signal,
          now: deps.now,
        });
        if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
          return {
            ok: false,
            error: await resolveMessage(msg("Sign-in cancelled.")),
          };
        }
        store.updateConfig((current) => ({
          ...current,
          providers: {
            ...current.providers,
            anthropic: {
              ...current.providers.anthropic,
              enabled: true,
              authMode: "oauth",
              oauth: credential,
            },
          },
        }));
        await store.save();
        if (disposed || flowGen !== oauthFlowGeneration) {
          return {
            ok: false,
            error: await resolveMessage(msg("Sign-in cancelled.")),
          };
        }
        activeAnthropicPkceSession = null;
        activeOAuthAbortController = null;
        activeOAuthFlow = null;
        oauthError = null;
        if (store.config.enabled) {
          await ensureEngineRunning();
        }
        emit();
        return { ok: true };
      } catch (caught) {
        if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
          return {
            ok: false,
            error: await resolveMessage(msg("Sign-in cancelled.")),
          };
        }
        const message =
          caught instanceof Error && caught.message.length > 0
            ? caught.message
            : await resolveMessage(msg("Could not complete sign-in."));
        activeOAuthAbortController = null;
        activeOAuthFlow = {
          kind: "pkce_copy_code",
          providerId: "anthropic",
          status: "waiting",
          authorizeUrl: session.authorizeUrl,
          redirectUri: session.redirectUri,
        };
        oauthError = { providerId, message };
        emit();
        return { ok: false, error: message };
      }
    }

    const session = activeOpenRouterPkceSession;
    if (
      !session ||
      activeOAuthFlow?.kind !== "pkce_redirect" ||
      activeOAuthFlow.providerId !== "openrouter"
    ) {
      const message = await resolveMessage(msg("No active sign-in session. Start sign-in again."));
      oauthError = { providerId, message };
      emit();
      return { ok: false, error: message };
    }
    const flowGen = oauthFlowGeneration;
    const abortController = new AbortController();
    activeOAuthAbortController = abortController;
    activeOAuthFlow = { ...activeOAuthFlow, status: "completing" };
    oauthError = null;
    emit();

    try {
      const { apiKey } = await completeOpenRouterPkceAuth(session, rawInput, {
        fetchFn: deps.fetchFn,
        signal: abortController.signal,
        now: deps.now,
      });
      if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
        return {
          ok: false,
          error: await resolveMessage(msg("Sign-in cancelled.")),
        };
      }
      store.updateConfig((current) => ({
        ...current,
        providers: {
          ...current.providers,
          openrouter: {
            ...current.providers.openrouter,
            enabled: true,
            authMode: "apiKey",
            apiKey,
          },
        },
      }));
      await store.save();
      if (disposed || flowGen !== oauthFlowGeneration) {
        return {
          ok: false,
          error: await resolveMessage(msg("Sign-in cancelled.")),
        };
      }
      activeOpenRouterPkceSession = null;
      activeOAuthAbortController = null;
      activeOAuthFlow = null;
      oauthError = null;
      if (store.config.enabled) {
        await ensureEngineRunning();
      }
      emit();
      return { ok: true };
    } catch (caught) {
      if (disposed || flowGen !== oauthFlowGeneration || abortController.signal.aborted) {
        return {
          ok: false,
          error: await resolveMessage(msg("Sign-in cancelled.")),
        };
      }
      const message =
        caught instanceof Error && caught.message.length > 0
          ? caught.message
          : await resolveMessage(msg("Could not complete sign-in."));
      activeOAuthAbortController = null;
      activeOAuthFlow = {
        kind: "pkce_redirect",
        providerId: "openrouter",
        status: "waiting",
        authorizeUrl: session.authorizeUrl,
        callbackUrl: session.callbackUrl,
      };
      oauthError = { providerId, message };
      emit();
      return { ok: false, error: message };
    }
  };

  const signOutProviderOAuth = async (providerId: MobileHostProviderId): Promise<void> => {
    await ensureReady();
    if (disposed) return;
    if (activeOAuthFlow?.providerId === providerId) {
      abortActiveOAuthInternal();
      activeOAuthFlow = null;
    }
    if (oauthError?.providerId === providerId) {
      oauthError = null;
    }

    store.updateConfig((current) => {
      const existing = current.providers[providerId];
      const hasApiKey = existing.apiKey.trim().length > 0;
      const canFallbackToApiKey = !MOBILE_HOST_PROVIDER_META[providerId].oauthOnly && hasApiKey;
      return {
        ...current,
        providers: {
          ...current.providers,
          [providerId]: {
            ...existing,
            oauth: null,
            authMode: canFallbackToApiKey
              ? "apiKey"
              : existing.authMode === "oauth"
                ? "apiKey"
                : existing.authMode,
            enabled: canFallbackToApiKey,
            ...(providerId === "copilot"
              ? { baseUrl: MOBILE_HOST_PROVIDER_META.copilot.defaultBaseUrl }
              : {}),
          },
        },
      };
    });

    await store.save();
    emit();
  };

  const testProvider = async (
    providerId: MobileHostProviderId,
    override?: TestMobileHostProviderOverride,
  ): Promise<TestMobileProviderConnectionResult> => {
    await ensureReady();
    const providerCfg = store.config.providers[providerId];
    const meta = MOBILE_HOST_PROVIDER_META[providerId];
    const hasOverrideApiKey = override?.apiKey !== undefined;
    const effectiveAuthMode = hasOverrideApiKey
      ? "apiKey"
      : getMobileHostEffectiveAuthMode(providerCfg);
    const model =
      override?.model !== undefined && override.model.trim().length > 0
        ? override.model.trim()
        : getMobileHostSelectedModelSlug(providerCfg);

    if (effectiveAuthMode === "oauth") {
      let cred = providerCfg.oauth;
      if (!cred || !hasMobileHostOAuthCredential(providerCfg)) {
        return {
          ok: false,
          latencyMs: 0,
          error: await resolveMessage(msg("Sign in to your subscription first.")),
        };
      }
      const nowMs = deps.now ? deps.now() : Date.now();
      let token = cred.accessToken;
      let resolvedBaseUrl = cred.apiBaseUrl;
      let accountId = cred.accountId;

      if (engine !== null) {
        try {
          const resolved = await engine.resolveProviderAuth(providerId);
          token = resolved.token;
          resolvedBaseUrl = resolved.baseUrl;
          accountId = resolved.accountId;
        } catch (caught) {
          return {
            ok: false,
            latencyMs: 0,
            error:
              caught instanceof Error && caught.message.length > 0
                ? caught.message
                : await resolveMessage(msg("Could not refresh subscription token.")),
          };
        }
      } else if (
        (!cred.accessToken || isMobileHostOAuthExpired(cred, nowMs)) &&
        cred.refreshToken
      ) {
        try {
          cred = await oauthRefresher.refresh(providerId, cred, {
            fetchFn: deps.fetchFn,
            now: deps.now,
            onRefreshed: async (nextCred) => {
              store.updateConfig((current) => ({
                ...current,
                providers: {
                  ...current.providers,
                  [providerId]: {
                    ...current.providers[providerId],
                    oauth: nextCred,
                    ...(nextCred.apiBaseUrl ? { baseUrl: nextCred.apiBaseUrl } : {}),
                  },
                },
              }));
              await store.save().catch(() => undefined);
            },
          });
          token = cred.accessToken;
          resolvedBaseUrl = cred.apiBaseUrl;
          accountId = cred.accountId;
        } catch (caught) {
          return {
            ok: false,
            latencyMs: 0,
            error:
              caught instanceof Error && caught.message.length > 0
                ? caught.message
                : await resolveMessage(msg("Could not refresh subscription token.")),
          };
        }
      }

      const baseUrl = override?.baseUrl?.trim() || resolvedBaseUrl?.trim() || undefined;
      if (providerId === "copilot" && token) {
        await enableGitHubCopilotModelPolicy(
          token,
          model,
          baseUrl ?? MOBILE_HOST_PROVIDER_META.copilot.defaultBaseUrl,
          { fetchFn: deps.fetchFn },
        ).catch(() => false);
      }

      const latestProviderCfg = store.config.providers[providerId];
      const matchedPreset = resolveMobileHostProviderModels(latestProviderCfg).find(
        (preset) => preset.slug === model,
      );

      return await testMobileProviderConnection({
        provider: providerId,
        authMode: "oauth",
        apiKey: token,
        ...(accountId !== undefined ? { oauthAccountId: accountId } : {}),
        ...(baseUrl !== undefined ? { baseUrl } : {}),
        model,
        ...(matchedPreset?.supportedEndpoints !== undefined
          ? { supportedEndpoints: matchedPreset.supportedEndpoints }
          : {}),
        fetchFn: deps.fetchFn,
      });
    }

    const apiKey =
      override?.apiKey !== undefined ? override.apiKey.trim() : providerCfg.apiKey.trim();
    const baseUrl =
      override?.baseUrl !== undefined
        ? override.baseUrl.trim() || meta.defaultBaseUrl
        : providerCfg.baseUrl?.trim() || meta.defaultBaseUrl;

    if (meta.requiresApiKey && apiKey.length === 0) {
      return {
        ok: false,
        latencyMs: 0,
        error: await resolveMessage(msg("Enter an API key first.")),
      };
    }

    if (providerId === "custom" && baseUrl.length === 0) {
      return {
        ok: false,
        latencyMs: 0,
        error: await resolveMessage(msg("Enter an endpoint URL first.")),
      };
    }

    const matchedPreset = resolveMobileHostProviderModels(providerCfg).find(
      (preset) => preset.slug === model,
    );

    return await testMobileProviderConnection({
      provider: providerId,
      authMode: "apiKey",
      apiKey,
      baseUrl,
      model,
      ...(matchedPreset?.supportedEndpoints !== undefined
        ? { supportedEndpoints: matchedPreset.supportedEndpoints }
        : {}),
      fetchFn: deps.fetchFn,
    });
  };

  const setPhoneAutomation = async (patch: SetMobileHostPhoneAutomationPatch): Promise<void> => {
    await ensureReady();
    if (disposed) return;
    error = null;

    store.updateConfig((current) => ({
      ...current,
      ...(patch.enabled !== undefined ? { phoneAutomationEnabled: patch.enabled } : {}),
      ...(patch.approvalMode !== undefined ? { approvalMode: patch.approvalMode } : {}),
    }));
    await store.save();
    emit();
  };

  const openAccessibilitySettings = async (): Promise<boolean> => {
    return await deps.native.openAccessibilitySettings().catch(() => false);
  };

  const setLanServerEnabled = async (enabled: boolean, port?: number): Promise<void> => {
    await ensureReady();
    if (disposed) return;

    const targetPort = port ?? store.config.port;
    if (!Number.isInteger(targetPort) || targetPort < MIN_LAN_PORT || targetPort > MAX_LAN_PORT) {
      error = await resolveMessage(msg("Port must be a number between 1024 and 65535."));
      emit();
      return;
    }

    if (enabled && store.config.platform !== "android") {
      error = await resolveMessage(msg("LAN and Tailscale server hosting requires Android."));
      emit();
      return;
    }

    busy = true;
    error = null;
    emit();

    try {
      if (enabled) {
        await deps.requestAndroidNotificationPermission?.().catch(() => undefined);
        if (disposed) return;

        if (!store.config.enabled) {
          store.updateConfig((current) => ({
            ...current,
            enabled: true,
            port: targetPort,
            remoteAccessEnabled: true,
          }));
          await store.save();
          const activeEngine = await ensureEngineRunning();
          const environmentId = store.config.environmentId;
          const alreadySaved = await deps.hasCatalogEnvironment(environmentId).catch(() => false);
          if (alreadySaved) {
            await deps.setCatalogEnvironmentEnabled(environmentId, true);
            await deps.emitManualConnectionWakeup();
          } else {
            const pairingUrl = buildMobileHostPairingUrl(
              MOBILE_HOST_LOOPBACK_ORIGIN,
              store.config.pairingCode,
            );
            const outcome = await deps.pairEnvironment(pairingUrl, environmentId);
            if (outcome.ok) {
              await deps.emitManualConnectionWakeup();
            }
          }
          const started = await startLanServerInternal(activeEngine, targetPort);
          if (!started) {
            store.updateConfig((current) => ({
              ...current,
              remoteAccessEnabled: false,
            }));
            await store.save();
          }
        } else {
          store.updateConfig((current) => ({
            ...current,
            port: targetPort,
            remoteAccessEnabled: true,
          }));
          await store.save();
          const activeEngine = await ensureEngineRunning();
          const started = await startLanServerInternal(activeEngine, targetPort);
          if (!started) {
            store.updateConfig((current) => ({
              ...current,
              remoteAccessEnabled: false,
            }));
            await store.save();
          }
        }
      } else {
        await stopLanServerInternal();
        store.updateConfig((current) => ({
          ...current,
          port: targetPort,
          remoteAccessEnabled: false,
        }));
        await store.save();
      }
      await refreshNativeStatus();
    } catch (caught) {
      error =
        caught instanceof Error && caught.message.length > 0
          ? caught.message
          : await resolveMessage(msg("Could not update local network hosting."));
    } finally {
      busy = false;
      emit();
    }
  };

  const regeneratePairingCode = async (): Promise<void> => {
    await ensureReady();
    if (disposed) return;
    error = null;
    const nextCode = generateMobileHostPairingCode();
    store.updateConfig((current) => ({
      ...current,
      pairingCode: nextCode,
    }));
    await store.save();
    emit();
  };

  const refreshRuntimeStatus = async (): Promise<void> => {
    await ensureReady();
    await refreshNativeStatus();
  };

  return {
    getState: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    install,
    ensureReady,
    setEnabled,
    updateDeviceMeta,
    saveProviderConfig,
    startProviderOAuth,
    completeProviderOAuthCode,
    cancelProviderOAuth,
    signOutProviderOAuth,
    testProvider,
    setPhoneAutomation,
    openAccessibilitySettings,
    setLanServerEnabled,
    regeneratePairingCode,
    refreshRuntimeStatus,
  };
}

let defaultController: MobileHostController | null = null;

function getDefaultController(): MobileHostController {
  if (!defaultController) {
    defaultController = createMobileHostController();
  }
  return defaultController;
}

export function getMobileHostState(): MobileHostControllerState {
  return getDefaultController().getState();
}

export function subscribeMobileHostState(listener: () => void): () => void {
  return getDefaultController().subscribe(listener);
}

export function useMobileHostState(): MobileHostControllerState {
  return useSyncExternalStore(subscribeMobileHostState, getMobileHostState, getMobileHostState);
}

export function installMobileHostRuntime(): () => void {
  return getDefaultController().install();
}

export function setMobileHostEnabled(enabled: boolean): Promise<void> {
  return getDefaultController().setEnabled(enabled);
}

export function updateMobileHostDeviceMeta(patch: UpdateMobileHostDeviceMetaPatch): Promise<void> {
  return getDefaultController().updateDeviceMeta(patch);
}

export function saveMobileHostProviderConfig(
  providerId: MobileHostProviderId,
  patch: SaveMobileHostProviderPatch,
): Promise<void> {
  return getDefaultController().saveProviderConfig(providerId, patch);
}

export function startMobileHostProviderOAuth(
  providerId: MobileHostProviderId,
  options?: {
    readonly enterpriseDomain?: string | undefined;
    readonly callbackUrl?: string | undefined;
  },
): Promise<MobileHostOAuthActionResult> {
  return getDefaultController().startProviderOAuth(providerId, options);
}

export function completeMobileHostProviderOAuthCode(
  providerId: "anthropic" | "openrouter",
  rawInput: string,
): Promise<MobileHostOAuthActionResult> {
  return getDefaultController().completeProviderOAuthCode(providerId, rawInput);
}

export function cancelMobileHostProviderOAuth(): void {
  getDefaultController().cancelProviderOAuth();
}

export function signOutMobileHostProviderOAuth(providerId: MobileHostProviderId): Promise<void> {
  return getDefaultController().signOutProviderOAuth(providerId);
}

export function testMobileHostProvider(
  providerId: MobileHostProviderId,
  override?: TestMobileHostProviderOverride,
): Promise<TestMobileProviderConnectionResult> {
  return getDefaultController().testProvider(providerId, override);
}

export function setMobileHostPhoneAutomation(
  patch: SetMobileHostPhoneAutomationPatch,
): Promise<void> {
  return getDefaultController().setPhoneAutomation(patch);
}

export function openMobileHostAccessibilitySettings(): Promise<boolean> {
  return getDefaultController().openAccessibilitySettings();
}

export function setMobileHostLanServerEnabled(enabled: boolean, port?: number): Promise<void> {
  return getDefaultController().setLanServerEnabled(enabled, port);
}

export function regenerateMobileHostPairingCode(): Promise<void> {
  return getDefaultController().regeneratePairingCode();
}

export function refreshMobileHostRuntimeStatus(): Promise<void> {
  return getDefaultController().refreshRuntimeStatus();
}

export type NativeMobileHostAdapterBridgeCheck = NativeMobileHostBridge extends unknown
  ? true
  : never;
