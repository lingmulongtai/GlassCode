import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  RelayConnectionTarget,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentRuntimeState } from "../../state/remote-runtime-types";
import {
  attemptTailscaleConnect,
  entryHasTailscaleRoute,
  evaluateTailscaleRequirement,
  TAILSCALE_CONNECT_VERIFY_MS,
  type TailscaleVpnStatus,
} from "./tailscaleVpn";

function makeBearerEntry(options: {
  readonly id: string;
  readonly label: string;
  readonly httpBaseUrl: string;
  readonly network?: "tailscale";
  readonly enabled?: boolean;
  readonly alternateHttpBaseUrls?: ReadonlyArray<{
    readonly url: string;
    readonly network?: "tailscale";
  }>;
}): ConnectionCatalogEntry {
  const environmentId = EnvironmentId.make(options.id);
  const target = new BearerConnectionTarget({
    connectionId: `${options.id}-primary`,
    environmentId,
    label: options.label,
  });
  const profile = new BearerConnectionProfile({
    connectionId: target.connectionId,
    environmentId,
    label: options.label,
    httpBaseUrl: options.httpBaseUrl,
    wsBaseUrl: options.httpBaseUrl.replace(/^http/, "ws"),
    ...(options.network ? { network: options.network } : {}),
  });

  const alternateRoutes = (options.alternateHttpBaseUrls ?? []).map((alt, index) => {
    const altTarget = new BearerConnectionTarget({
      connectionId: `${options.id}-alt-${index}`,
      environmentId,
      label: options.label,
    });
    const altProfile = new BearerConnectionProfile({
      connectionId: altTarget.connectionId,
      environmentId,
      label: options.label,
      httpBaseUrl: alt.url,
      wsBaseUrl: alt.url.replace(/^http/, "ws"),
      ...(alt.network ? { network: alt.network } : {}),
    });
    return { target: altTarget, profile: Option.some(altProfile) };
  });

  return {
    target,
    profile: Option.some(profile),
    enabled: options.enabled ?? true,
    ...(alternateRoutes.length > 0 ? { alternateRoutes } : {}),
  };
}

function makeRelayEntry(id: string, label: string): ConnectionCatalogEntry {
  return {
    target: new RelayConnectionTarget({
      environmentId: EnvironmentId.make(id),
      label,
    }),
    profile: Option.none(),
    enabled: true,
  };
}

function runtimeState(
  connectionState: EnvironmentRuntimeState["connectionState"],
): EnvironmentRuntimeState {
  return {
    connectionState,
    connectionError: null,
    connectionErrorTraceId: null,
    serverConfig: null,
  };
}

const TAILSCALE_OFF: TailscaleVpnStatus = {
  installed: true,
  vpnActive: false,
  tailscaleActive: false,
  otherVpnActive: false,
};

const TAILSCALE_ON: TailscaleVpnStatus = {
  installed: true,
  vpnActive: true,
  tailscaleActive: true,
  otherVpnActive: false,
};

const OTHER_VPN_ON: TailscaleVpnStatus = {
  installed: true,
  vpnActive: true,
  tailscaleActive: false,
  otherVpnActive: true,
};

const NOT_INSTALLED: TailscaleVpnStatus = {
  installed: false,
  vpnActive: false,
  tailscaleActive: false,
  otherVpnActive: false,
};

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { expo?: unknown }).expo;
});

describe("entryHasTailscaleRoute", () => {
  it("detects tailnet (.ts.net and tailscale-tagged) and CGNAT vpn routes", () => {
    expect(
      entryHasTailscaleRoute(
        makeBearerEntry({
          id: "env-ts-dns",
          label: "Workstation",
          httpBaseUrl: "https://workstation.tail1a2b.ts.net",
        }),
      ),
    ).toBe(true);

    expect(
      entryHasTailscaleRoute(
        makeBearerEntry({
          id: "env-cgnat",
          label: "Server",
          httpBaseUrl: "http://100.88.12.34:3773",
        }),
      ),
    ).toBe(true);

    expect(
      entryHasTailscaleRoute(
        makeBearerEntry({
          id: "env-lan-with-ts-alt",
          label: "Laptop",
          httpBaseUrl: "http://192.168.1.20:3773",
          alternateHttpBaseUrls: [{ url: "https://laptop.tail1a2b.ts.net", network: "tailscale" }],
        }),
      ),
    ).toBe(true);
  });

  it("returns false for pure LAN, relay, and public HTTPS routes", () => {
    expect(
      entryHasTailscaleRoute(
        makeBearerEntry({
          id: "env-lan",
          label: "Home LAN",
          httpBaseUrl: "http://192.168.1.40:3773",
        }),
      ),
    ).toBe(false);

    expect(entryHasTailscaleRoute(makeRelayEntry("env-relay", "Cloud Host"))).toBe(false);

    expect(
      entryHasTailscaleRoute(
        makeBearerEntry({
          id: "env-public",
          label: "Public Host",
          httpBaseUrl: "https://dev.example.com",
        }),
      ),
    ).toBe(false);
  });
});

describe("evaluateTailscaleRequirement", () => {
  const tsEntry = makeBearerEntry({
    id: "env-ts",
    label: "MacBook",
    httpBaseUrl: "http://192.168.1.10:3773",
    alternateHttpBaseUrls: [{ url: "https://macbook.tail1a2b.ts.net", network: "tailscale" }],
  });
  const tsOnlyEntry = makeBearerEntry({
    id: "env-ts-2",
    label: "Desktop",
    httpBaseUrl: "http://100.101.20.5:3773",
  });
  const lanEntry = makeBearerEntry({
    id: "env-lan",
    label: "Local Box",
    httpBaseUrl: "http://192.168.1.50:3773",
  });
  const disabledTsEntry = makeBearerEntry({
    id: "env-disabled",
    label: "Paused Box",
    httpBaseUrl: "https://paused.tail1a2b.ts.net",
    enabled: false,
  });

  it("does not prompt when a Tailscale-capable environment is already connected over LAN", () => {
    const result = evaluateTailscaleRequirement({
      entries: [tsEntry, lanEntry],
      runtimeStates: new Map([
        [tsEntry.target.environmentId, runtimeState("connected")],
        [lanEntry.target.environmentId, runtimeState("reconnecting")],
      ]),
      vpnStatus: TAILSCALE_OFF,
    });

    expect(result).toEqual({
      needsTailscale: false,
      affectedEnvironmentIds: [],
      affectedLabels: [],
      otherVpnActive: false,
    });
  });

  it("prompts for disconnected enabled Tailscale environments and skips disabled or LAN-only ones", () => {
    const result = evaluateTailscaleRequirement({
      entries: [tsEntry, tsOnlyEntry, lanEntry, disabledTsEntry],
      runtimeStates: new Map([
        [tsEntry.target.environmentId, runtimeState("reconnecting")],
        [tsOnlyEntry.target.environmentId, runtimeState("error")],
        [lanEntry.target.environmentId, runtimeState("error")],
        [disabledTsEntry.target.environmentId, runtimeState("offline")],
      ]),
      vpnStatus: TAILSCALE_OFF,
    });

    expect(result).toEqual({
      needsTailscale: true,
      affectedEnvironmentIds: [tsEntry.target.environmentId, tsOnlyEntry.target.environmentId],
      affectedLabels: ["MacBook", "Desktop"],
      otherVpnActive: false,
    });
  });

  it("does not prompt when Tailscale is already active or not installed", () => {
    const runtimeStates = new Map([[tsOnlyEntry.target.environmentId, runtimeState("connecting")]]);

    expect(
      evaluateTailscaleRequirement({
        entries: [tsOnlyEntry],
        runtimeStates,
        vpnStatus: TAILSCALE_ON,
      }).needsTailscale,
    ).toBe(false);

    expect(
      evaluateTailscaleRequirement({
        entries: [tsOnlyEntry],
        runtimeStates,
        vpnStatus: NOT_INSTALLED,
      }).needsTailscale,
    ).toBe(false);

    expect(
      evaluateTailscaleRequirement({
        entries: [tsOnlyEntry],
        runtimeStates,
        vpnStatus: null,
      }).needsTailscale,
    ).toBe(false);
  });

  it("surfaces otherVpnActive when another VPN is holding the Android VPN slot", () => {
    const result = evaluateTailscaleRequirement({
      entries: [tsOnlyEntry],
      runtimeStates: new Map([[tsOnlyEntry.target.environmentId, runtimeState("reconnecting")]]),
      vpnStatus: OTHER_VPN_ON,
    });

    expect(result).toEqual({
      needsTailscale: true,
      affectedEnvironmentIds: [tsOnlyEntry.target.environmentId],
      affectedLabels: ["Desktop"],
      otherVpnActive: true,
    });
  });

  it("suppresses prompting when the device or affected environments are offline", () => {
    const offlineNetwork = evaluateTailscaleRequirement({
      entries: [tsEntry, tsOnlyEntry],
      runtimeStates: new Map([
        [tsEntry.target.environmentId, runtimeState("reconnecting")],
        [tsOnlyEntry.target.environmentId, runtimeState("error")],
      ]),
      vpnStatus: TAILSCALE_OFF,
      networkStatus: "offline",
    });

    expect(offlineNetwork).toEqual({
      needsTailscale: false,
      affectedEnvironmentIds: [],
      affectedLabels: [],
      otherVpnActive: false,
    });

    const partialOffline = evaluateTailscaleRequirement({
      entries: [tsEntry, tsOnlyEntry],
      runtimeStates: new Map([
        [tsEntry.target.environmentId, runtimeState("offline")],
        [tsOnlyEntry.target.environmentId, runtimeState("reconnecting")],
      ]),
      vpnStatus: TAILSCALE_OFF,
      networkStatus: "online",
    });

    expect(partialOffline).toEqual({
      needsTailscale: true,
      affectedEnvironmentIds: [tsOnlyEntry.target.environmentId],
      affectedLabels: ["Desktop"],
      otherVpnActive: false,
    });
  });
});

describe("attemptTailscaleConnect", () => {
  it("resolves immediately via subscription event when Tailscale comes up", async () => {
    vi.useFakeTimers();
    let emit: ((status: TailscaleVpnStatus) => void) | null = null;
    let unsubscribed = false;
    const requestConnect = vi.fn(async () => true);

    const outcomePromise = attemptTailscaleConnect({
      initialStatus: TAILSCALE_OFF,
      getStatus: async () => TAILSCALE_OFF,
      subscribe: (listener) => {
        emit = listener;
        return () => {
          unsubscribed = true;
        };
      },
      requestConnect,
      timeoutMs: TAILSCALE_CONNECT_VERIFY_MS,
    });

    await Promise.resolve();
    expect(requestConnect).toHaveBeenCalledTimes(1);
    expect(emit).not.toBeNull();

    emit!(TAILSCALE_ON);
    await expect(outcomePromise).resolves.toBe("connected");
    expect(unsubscribed).toBe(true);
  });

  it("resolves via midpoint status poll when broadcast succeeds without an event", async () => {
    vi.useFakeTimers();
    let current = TAILSCALE_OFF;
    let unsubscribed = false;
    const getStatus = vi.fn(async () => current);

    const outcomePromise = attemptTailscaleConnect({
      initialStatus: TAILSCALE_OFF,
      getStatus,
      subscribe: () => () => {
        unsubscribed = true;
      },
      requestConnect: async () => true,
      timeoutMs: 3_000,
    });

    await Promise.resolve();
    current = TAILSCALE_ON;
    await vi.advanceTimersByTimeAsync(1_200);

    await expect(outcomePromise).resolves.toBe("connected");
    expect(getStatus).toHaveBeenCalledTimes(1);
    expect(unsubscribed).toBe(true);
  });

  it("falls back to needs-app after timeout when Tailscale stays off", async () => {
    vi.useFakeTimers();
    let unsubscribed = false;
    const getStatus = vi.fn(async () => TAILSCALE_OFF);

    const outcomePromise = attemptTailscaleConnect({
      initialStatus: TAILSCALE_OFF,
      getStatus,
      subscribe: () => () => {
        unsubscribed = true;
      },
      requestConnect: async () => true,
      timeoutMs: 3_000,
    });

    await vi.advanceTimersByTimeAsync(3_000);
    await expect(outcomePromise).resolves.toBe("needs-app");
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(unsubscribed).toBe(true);
  });

  it("returns needs-app immediately when requestConnect broadcast fails", async () => {
    const subscribe = vi.fn(() => () => {});
    const outcome = await attemptTailscaleConnect({
      initialStatus: TAILSCALE_OFF,
      getStatus: async () => TAILSCALE_OFF,
      subscribe,
      requestConnect: async () => false,
    });
    expect(outcome).toBe("needs-app");
  });

  it("short-circuits without broadcasting for other-vpn, not-installed, unsupported, and already-connected", async () => {
    const requestConnect = vi.fn(async () => true);

    await expect(
      attemptTailscaleConnect({
        initialStatus: OTHER_VPN_ON,
        requestConnect,
      }),
    ).resolves.toBe("other-vpn");

    await expect(
      attemptTailscaleConnect({
        initialStatus: NOT_INSTALLED,
        requestConnect,
      }),
    ).resolves.toBe("not-installed");

    await expect(
      attemptTailscaleConnect({
        initialStatus: null,
        requestConnect,
      }),
    ).resolves.toBe("unsupported");

    await expect(
      attemptTailscaleConnect({
        initialStatus: TAILSCALE_ON,
        requestConnect,
      }),
    ).resolves.toBe("connected");

    expect(requestConnect).not.toHaveBeenCalled();
  });

  it("deduplicates concurrent default-native connect attempts and resets after settlement", async () => {
    vi.useFakeTimers();
    let emit: ((event: unknown) => void) | null = null;
    const remove = vi.fn();
    const getTailscaleVpnStatus = vi.fn(async () => TAILSCALE_OFF);
    const requestTailscaleConnect = vi.fn(async () => true);
    const addListener = vi.fn((_eventName: string, listener: (event: unknown) => void) => {
      emit = listener;
      return { remove };
    });

    (globalThis as { expo?: unknown }).expo = {
      modules: {
        T3NativeControls: {
          getTailscaleVpnStatus,
          requestTailscaleConnect,
          addListener,
        },
      },
    };

    const first = attemptTailscaleConnect();
    const second = attemptTailscaleConnect();

    expect(first).toBe(second);
    await vi.advanceTimersByTimeAsync(0);
    expect(getTailscaleVpnStatus).toHaveBeenCalledTimes(1);
    expect(requestTailscaleConnect).toHaveBeenCalledTimes(1);
    expect(addListener).toHaveBeenCalledTimes(1);

    emit!(TAILSCALE_ON);
    await expect(Promise.all([first, second])).resolves.toEqual(["connected", "connected"]);
    expect(remove).toHaveBeenCalledTimes(1);

    // After settlement, a subsequent attempt starts a fresh check.
    getTailscaleVpnStatus.mockResolvedValueOnce(TAILSCALE_ON);
    await expect(attemptTailscaleConnect()).resolves.toBe("connected");
    expect(getTailscaleVpnStatus).toHaveBeenCalledTimes(2);
    expect(requestTailscaleConnect).toHaveBeenCalledTimes(1);
  });
});
