import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { getMessages, msg, type Msg } from "gt-react-native";
import { useSyncExternalStore } from "react";

import {
  testMobileProviderConnection,
  type TestMobileProviderConnectionResult,
} from "./llmStreamClient";
import { MobileHostEngine } from "./mobileHostEngine";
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
  getMobileHostSelectedModelSlug,
  isMobileHostProviderConfigured,
  type MobileHostApprovalMode,
  type MobileHostConfig,
  type MobileHostDeviceKind,
  type MobileHostNetworkInfo,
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

export interface MobileHostControllerState {
  readonly ready: boolean;
  readonly busy: boolean;
  readonly error: string | null;
  readonly config: MobileHostConfig;
  readonly apiKeyPresence: Readonly<Record<MobileHostProviderId, boolean>>;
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
  readonly fetchFn?: typeof fetch | undefined;
  readonly now?: (() => number) | undefined;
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

async function defaultResolveMessage(message: string | Msg): Promise<string> {
  const m = await getMessages();
  return m(message);
}

function buildApiKeyPresence(
  config: MobileHostConfig,
): Readonly<Record<MobileHostProviderId, boolean>> {
  return {
    gemini: config.providers.gemini.apiKey.trim().length > 0,
    openai: config.providers.openai.apiKey.trim().length > 0,
    anthropic: config.providers.anthropic.apiKey.trim().length > 0,
    openrouter: config.providers.openrouter.apiKey.trim().length > 0,
    custom: config.providers.custom.apiKey.trim().length > 0,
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
      const nextBaseUrl =
        patch.baseUrl !== undefined
          ? patch.baseUrl.trim() ||
            (providerId === "custom" ? "" : MOBILE_HOST_PROVIDER_META[providerId].defaultBaseUrl)
          : existing.baseUrl;
      const rawCustomModel =
        patch.customModelSlug !== undefined
          ? patch.customModelSlug
          : patch.defaultModel !== undefined
            ? patch.defaultModel
            : undefined;
      const nextCustomModel =
        rawCustomModel !== undefined ? rawCustomModel.trim() || undefined : existing.customModel;

      let nextEnabled = existing.enabled;
      if (patch.enabled !== undefined) {
        nextEnabled = patch.enabled;
      } else if (patch.clearApiKey === true && providerId !== "custom") {
        nextEnabled = false;
      } else if (patch.apiKey !== undefined && nextApiKey.length > 0) {
        nextEnabled = true;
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
            ...existing,
            enabled: nextEnabled,
            apiKey: nextApiKey,
            baseUrl: nextBaseUrl,
            customModel: nextCustomModel,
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
    const apiKey =
      override?.apiKey !== undefined ? override.apiKey.trim() : providerCfg.apiKey.trim();
    const baseUrl =
      override?.baseUrl !== undefined
        ? override.baseUrl.trim() || meta.defaultBaseUrl
        : providerCfg.baseUrl?.trim() || meta.defaultBaseUrl;
    const model =
      override?.model !== undefined && override.model.trim().length > 0
        ? override.model.trim()
        : getMobileHostSelectedModelSlug(providerCfg);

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

    return await testMobileProviderConnection({
      provider: providerId,
      apiKey,
      baseUrl,
      model,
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
