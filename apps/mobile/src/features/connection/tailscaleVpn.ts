import {
  connectionRouteKind,
  usableRoutes,
  type ConnectionCatalogEntry,
  type NetworkStatus,
} from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import type { EnvironmentRuntimeState } from "../../state/remote-runtime-types";

export const TAILSCALE_ANDROID_PACKAGE = "com.tailscale.ipn";
export const TAILSCALE_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.tailscale.ipn";
export const TAILSCALE_IOS_URL_SCHEME = "tailscale://";
export const TAILSCALE_APP_STORE_URL = "https://apps.apple.com/app/tailscale/id1470499037";
export const TAILSCALE_CONNECT_VERIFY_MS = 3_000;

const TAILSCALE_CONNECT_MIDPOINT_POLL_MS = 1_200;

export interface TailscaleVpnStatus {
  readonly installed: boolean;
  readonly vpnActive: boolean;
  readonly tailscaleActive: boolean;
  readonly otherVpnActive: boolean;
}

export interface TailscaleRequirement {
  readonly needsTailscale: boolean;
  readonly affectedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly affectedLabels: ReadonlyArray<string>;
  readonly otherVpnActive: boolean;
}

export type TailscaleConnectOutcome =
  | "connected"
  | "other-vpn"
  | "needs-app"
  | "not-installed"
  | "unsupported";

export type TailscaleAppLaunchResult = "app" | "fallback" | "unavailable";

interface T3NativeTailscaleControls {
  readonly getTailscaleVpnStatus?: () => Promise<unknown>;
  readonly requestTailscaleConnect?: () => Promise<boolean>;
  readonly openAndroidVpnSettings?: () => Promise<boolean>;
  readonly openExternalApp?: (
    packageName: string,
    fallbackUrl?: string | null,
  ) => Promise<TailscaleAppLaunchResult>;
  readonly addListener?: (
    eventName: "onTailscaleVpnStateChange",
    listener: (event: unknown) => void,
  ) => { remove(): void };
}

interface ExpoGlobalWithNativeControls {
  readonly expo?: {
    readonly modules?: {
      readonly T3NativeControls?: T3NativeTailscaleControls;
    };
  };
}

let cachedNativeControls: T3NativeTailscaleControls | null | undefined;
let inFlightConnectPromise: Promise<TailscaleConnectOutcome> | null = null;

function hasAndroidTailscaleMethods(
  module: T3NativeTailscaleControls | null | undefined,
): module is T3NativeTailscaleControls {
  return typeof module?.getTailscaleVpnStatus === "function";
}

function getNativeTailscaleControlsSync(): T3NativeTailscaleControls | null {
  const jsiModule = (globalThis as ExpoGlobalWithNativeControls).expo?.modules?.T3NativeControls;
  if (hasAndroidTailscaleMethods(jsiModule)) {
    return jsiModule;
  }
  if (cachedNativeControls !== undefined) return cachedNativeControls;
  return null;
}

async function isAndroidRuntime(): Promise<boolean> {
  try {
    const { Platform } = await import("react-native");
    return Platform.OS === "android";
  } catch {
    return false;
  }
}

async function resolveNativeTailscaleControls(): Promise<T3NativeTailscaleControls | null> {
  const sync = getNativeTailscaleControlsSync();
  if (sync !== null) return sync;
  if (!(await isAndroidRuntime())) return null;
  try {
    // Load expo lazily so Node/Vitest pure unit suites never evaluate Expo's RN setup.
    const { requireOptionalNativeModule } = await import("expo");
    const native = requireOptionalNativeModule<T3NativeTailscaleControls>("T3NativeControls");
    cachedNativeControls = hasAndroidTailscaleMethods(native) ? native : null;
    return cachedNativeControls;
  } catch {
    return null;
  }
}

function parseTailscaleVpnStatus(raw: unknown): TailscaleVpnStatus | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.installed !== "boolean" ||
    typeof record.vpnActive !== "boolean" ||
    typeof record.tailscaleActive !== "boolean" ||
    typeof record.otherVpnActive !== "boolean"
  ) {
    return null;
  }
  return {
    installed: record.installed,
    vpnActive: record.vpnActive,
    tailscaleActive: record.tailscaleActive,
    otherVpnActive: record.otherVpnActive,
  };
}

export function entryHasTailscaleRoute(entry: ConnectionCatalogEntry): boolean {
  return usableRoutes(entry).some((route) => {
    const kind = connectionRouteKind(route);
    return kind === "tailnet" || kind === "vpn";
  });
}

export function evaluateTailscaleRequirement(input: {
  readonly entries: ReadonlyArray<ConnectionCatalogEntry>;
  readonly runtimeStates: ReadonlyMap<
    EnvironmentId,
    Pick<EnvironmentRuntimeState, "connectionState"> | null
  >;
  readonly vpnStatus: TailscaleVpnStatus | null;
  readonly networkStatus?: NetworkStatus;
}): TailscaleRequirement {
  const otherVpnActive = Boolean(input.vpnStatus?.otherVpnActive);
  if (
    input.networkStatus === "offline" ||
    !input.vpnStatus ||
    !input.vpnStatus.installed ||
    input.vpnStatus.tailscaleActive
  ) {
    return {
      needsTailscale: false,
      affectedEnvironmentIds: [],
      affectedLabels: [],
      otherVpnActive,
    };
  }

  const affectedEnvironmentIds: EnvironmentId[] = [];
  const affectedLabels: string[] = [];
  for (const entry of input.entries) {
    if (entry.enabled === false) continue;
    if (!entryHasTailscaleRoute(entry)) continue;
    const connectionState = input.runtimeStates.get(entry.target.environmentId)?.connectionState;
    if (connectionState === "connected" || connectionState === "offline") {
      continue;
    }
    affectedEnvironmentIds.push(entry.target.environmentId);
    affectedLabels.push(entry.target.label);
  }

  return {
    needsTailscale: affectedEnvironmentIds.length > 0,
    affectedEnvironmentIds,
    affectedLabels,
    otherVpnActive,
  };
}

export async function getTailscaleVpnStatus(): Promise<TailscaleVpnStatus | null> {
  const native = await resolveNativeTailscaleControls();
  if (typeof native?.getTailscaleVpnStatus !== "function") return null;
  try {
    return parseTailscaleVpnStatus(await native.getTailscaleVpnStatus());
  } catch {
    return null;
  }
}

export function subscribeTailscaleVpnStatus(
  listener: (status: TailscaleVpnStatus) => void,
): () => void {
  let disposed = false;
  let subscription: { remove(): void } | null = null;

  const attach = (native: T3NativeTailscaleControls | null) => {
    if (disposed || typeof native?.addListener !== "function") return;
    try {
      subscription = native.addListener("onTailscaleVpnStateChange", (raw) => {
        if (disposed) return;
        const parsed = parseTailscaleVpnStatus(raw);
        if (parsed !== null) listener(parsed);
      });
    } catch {
      // Ignore native subscription failures when module is unavailable.
    }
  };

  const sync = getNativeTailscaleControlsSync();
  if (sync !== null) {
    attach(sync);
  } else {
    void resolveNativeTailscaleControls().then(attach);
  }

  return () => {
    disposed = true;
    const current = subscription;
    subscription = null;
    if (current) {
      try {
        current.remove();
      } catch {
        // Native module teardown may already have detached listeners.
      }
    }
  };
}

export async function requestTailscaleConnect(): Promise<boolean> {
  const native = await resolveNativeTailscaleControls();
  if (typeof native?.requestTailscaleConnect !== "function") return false;
  try {
    return Boolean(await native.requestTailscaleConnect());
  } catch {
    return false;
  }
}

export async function openTailscaleApp(): Promise<TailscaleAppLaunchResult> {
  if (!(await isAndroidRuntime())) {
    try {
      const { Linking, Platform } = await import("react-native");
      if (Platform.OS !== "ios") return "unavailable";
      if (await Linking.canOpenURL(TAILSCALE_IOS_URL_SCHEME).catch(() => false)) {
        await Linking.openURL(TAILSCALE_IOS_URL_SCHEME);
        return "app";
      }
      await Linking.openURL(TAILSCALE_APP_STORE_URL);
      return "fallback";
    } catch {
      return "unavailable";
    }
  }
  const native = await resolveNativeTailscaleControls();
  if (typeof native?.openExternalApp === "function") {
    try {
      const result = await native.openExternalApp(
        TAILSCALE_ANDROID_PACKAGE,
        TAILSCALE_PLAY_STORE_URL,
      );
      if (result === "app" || result === "fallback") return result;
    } catch {
      // Fall through to Linking fallback below.
    }
  }
  try {
    const { Linking } = await import("react-native");
    await Linking.openURL(TAILSCALE_PLAY_STORE_URL);
    return "fallback";
  } catch {
    return "unavailable";
  }
}

export async function openAndroidVpnSettings(): Promise<boolean> {
  const native = await resolveNativeTailscaleControls();
  if (typeof native?.openAndroidVpnSettings !== "function") return false;
  try {
    return Boolean(await native.openAndroidVpnSettings());
  } catch {
    return false;
  }
}

export interface AttemptTailscaleConnectOptions {
  readonly initialStatus?: TailscaleVpnStatus | null;
  readonly getStatus?: () => Promise<TailscaleVpnStatus | null>;
  readonly subscribe?: (listener: (status: TailscaleVpnStatus) => void) => () => void;
  readonly requestConnect?: () => Promise<boolean>;
  readonly timeoutMs?: number;
}

export function attemptTailscaleConnect(
  options?: AttemptTailscaleConnectOptions,
): Promise<TailscaleConnectOutcome> {
  const usesDefaultNative =
    options?.getStatus === undefined &&
    options?.subscribe === undefined &&
    options?.requestConnect === undefined &&
    options?.initialStatus === undefined;

  if (usesDefaultNative) {
    if (inFlightConnectPromise !== null) return inFlightConnectPromise;
    const attempt = runAttemptTailscaleConnect(options);
    const tracked = attempt.finally(() => {
      if (inFlightConnectPromise === tracked) {
        inFlightConnectPromise = null;
      }
    });
    inFlightConnectPromise = tracked;
    return tracked;
  }

  return runAttemptTailscaleConnect(options);
}

async function runAttemptTailscaleConnect(
  options?: AttemptTailscaleConnectOptions,
): Promise<TailscaleConnectOutcome> {
  const getStatus = options?.getStatus ?? getTailscaleVpnStatus;
  const subscribe = options?.subscribe ?? subscribeTailscaleVpnStatus;
  const requestConnect = options?.requestConnect ?? requestTailscaleConnect;
  const timeoutMs = options?.timeoutMs ?? TAILSCALE_CONNECT_VERIFY_MS;

  const currentStatus =
    options?.initialStatus !== undefined
      ? options.initialStatus
      : await getStatus().catch(() => null);
  if (!currentStatus) return "unsupported";
  if (!currentStatus.installed) return "not-installed";
  if (currentStatus.tailscaleActive) return "connected";
  if (currentStatus.otherVpnActive) return "other-vpn";

  let settled = false;
  let connectedBeforeAwait = false;
  let resolveOutcome: ((outcome: TailscaleConnectOutcome) => void) | null = null;
  let midpointTimer: ReturnType<typeof setTimeout> | null = null;
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    if (midpointTimer !== null) {
      clearTimeout(midpointTimer);
      midpointTimer = null;
    }
    if (timeoutTimer !== null) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    unsubscribe();
  };

  const finish = (outcome: TailscaleConnectOutcome) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolveOutcome?.(outcome);
  };

  // Subscribe before broadcasting so a rapid VPN bring-up cannot race past the listener.
  const unsubscribe = subscribe((status) => {
    if (!status.tailscaleActive) return;
    if (resolveOutcome) {
      finish("connected");
    } else {
      connectedBeforeAwait = true;
    }
  });

  const sent = await requestConnect().catch(() => false);
  if (connectedBeforeAwait) {
    cleanup();
    return "connected";
  }
  if (!sent) {
    cleanup();
    return "needs-app";
  }

  return await new Promise<TailscaleConnectOutcome>((resolve) => {
    resolveOutcome = resolve;
    if (connectedBeforeAwait) {
      finish("connected");
      return;
    }

    const pollOnce = (fallbackOnInactive: boolean) => {
      void getStatus()
        .then((polled) => {
          if (settled) return;
          if (polled?.tailscaleActive) {
            finish("connected");
          } else if (fallbackOnInactive) {
            finish("needs-app");
          }
        })
        .catch(() => {
          if (fallbackOnInactive) finish("needs-app");
        });
    };

    const midpointDelayMs = Math.min(TAILSCALE_CONNECT_MIDPOINT_POLL_MS, Math.floor(timeoutMs / 2));
    if (midpointDelayMs > 0 && midpointDelayMs < timeoutMs) {
      midpointTimer = setTimeout(() => {
        midpointTimer = null;
        pollOnce(false);
      }, midpointDelayMs);
    }

    timeoutTimer = setTimeout(
      () => {
        timeoutTimer = null;
        pollOnce(true);
      },
      Math.max(0, timeoutMs),
    );
  });
}
