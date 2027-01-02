import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useCallback, useEffect, useMemo } from "react";

import { useThreadShells } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { sanitizeThreebotAppearance, type ThreebotAppearanceSpec } from "./threebotAppearance";
import {
  isInQuietHours,
  sanitizeThreebotQuietHours,
  type ThreebotQuietHoursConfig,
} from "./threebotCaptains";
import {
  createThreebotClient,
  isThreebotApiError,
  normalizeThreebotGatewayUrl,
  probeThreebotGateway,
  ThreebotApiError,
} from "./threebotClient";
import { loadThreebotSessionCookie, saveThreebotSessionCookie } from "./threebotCredentials";
import {
  buildNeedsYouItems,
  cachedThreebotBotsSignature,
  enrichThreebotBots,
  groupThreebotBots,
  hydrateCachedThreebotBots,
  matchBotRoutines,
  serializeCachedThreebotBots,
  suggestThreebotGatewayUrls,
  type GatewayUrlSuggestion,
} from "./threebotModel";
import {
  getThreebotStoreState,
  resetThreebotStoreState,
  setThreebotStoreState,
  useThreebotStoreState,
  type ThreebotConnectionPhase,
} from "./threebotStore";
import type {
  ThreebotAccessState,
  ThreebotAdoptableProject,
  ThreebotAutoRefreshSeconds,
  ThreebotBot,
  ThreebotBotPatch,
  ThreebotCompanionDockAnchor,
  ThreebotConversationRef,
  ThreebotCreateBotInput,
  ThreebotDefaultSection,
  ThreebotDraftContent,
  ThreebotGatewayConfig,
  ThreebotGatewaySettings,
  ThreebotInstructionsFile,
  ThreebotMachineInfo,
  ThreebotMemoryFiles,
  ThreebotMemoryScope,
  ThreebotMemoryTidyResult,
  ThreebotOpenTask,
  ThreebotPendingDraft,
  ThreebotProbeResult,
  ThreebotReviewedAction,
  ThreebotSessionStatus,
} from "./threebotTypes";

export type { ThreebotConnectionPhase };

export interface ProbedGatewaySuggestion extends GatewayUrlSuggestion {
  readonly probe: ThreebotProbeResult | null;
}

interface ThreebotGatewaySnapshot {
  readonly version: string | null;
  readonly session: ThreebotSessionStatus;
  readonly bots: readonly ThreebotBot[];
  readonly machines: readonly ThreebotMachineInfo[];
  readonly pendingDrafts: readonly ThreebotPendingDraft[];
  readonly draftDetailsById: ReadonlyMap<string, ThreebotReviewedAction>;
  readonly settings: ThreebotGatewaySettings | null;
  readonly access: ThreebotAccessState | null;
}

let cookieHydrationStarted = false;
let activeRefreshSeq = 0;
let activeScanSeq = 0;
let inFlightRefreshKey: string | null = null;
let inFlightRefreshPromise: Promise<void> | null = null;
let lastPersistedCachedBotsSig: string | null = null;

function beginScanSeq(): number {
  activeScanSeq += 1;
  return activeScanSeq;
}

function isLatestScanSeq(seq: number): boolean {
  return activeScanSeq === seq;
}

function beginRefreshSeq(): number {
  activeRefreshSeq += 1;
  return activeRefreshSeq;
}

function isLatestRefreshSeq(seq: number): boolean {
  return activeRefreshSeq === seq;
}

function clearInFlightRefresh() {
  inFlightRefreshKey = null;
  inFlightRefreshPromise = null;
}

function getInFlightRefresh(key: string): Promise<void> | null {
  return inFlightRefreshKey === key ? inFlightRefreshPromise : null;
}

function setInFlightRefresh(key: string, promise: Promise<void>) {
  inFlightRefreshKey = key;
  inFlightRefreshPromise = promise;
}

function clearInFlightRefreshIfKey(key: string) {
  if (inFlightRefreshKey === key) {
    clearInFlightRefresh();
  }
}

function shouldPersistCachedBots(nextSig: string, savedSig: string): boolean {
  if (nextSig === savedSig || nextSig === lastPersistedCachedBotsSig) return false;
  lastPersistedCachedBotsSig = nextSig;
  return true;
}

function resetPersistedCachedBotsSig() {
  lastPersistedCachedBotsSig = null;
}

function ensureCookieHydrated() {
  if (cookieHydrationStarted || getThreebotStoreState().cookieLoaded) return;
  cookieHydrationStarted = true;
  void loadThreebotSessionCookie().then((stored) => {
    setThreebotStoreState({
      cookieHeader: stored,
      cookieLoaded: true,
    });
  });
}

async function fetchGatewaySnapshot(
  baseUrl: string,
  cookieHeader: string | null,
): Promise<ThreebotGatewaySnapshot> {
  const client = createThreebotClient({ baseUrl, cookieHeader });
  const [health, session] = await Promise.all([
    client.fetchHealth().catch(() => ({ ok: true, version: null })),
    client.fetchSession(),
  ]);
  if (!session.authenticated) {
    return {
      version: health.version,
      session,
      bots: [],
      machines: [],
      pendingDrafts: [],
      draftDetailsById: new Map(),
      settings: null,
      access: null,
    };
  }
  const [bots, machines, pendingDrafts, settings, access] = await Promise.all([
    client.fetchBots(),
    client.fetchMachines().catch(() => [] as readonly ThreebotMachineInfo[]),
    client.fetchPendingDrafts().catch(() => [] as readonly ThreebotPendingDraft[]),
    client.fetchSettings().catch(() => null),
    client.fetchAccess().catch(() => null),
  ]);
  const uniqueSources = new Map<string, ThreebotConversationRef>();
  for (const draft of pendingDrafts) {
    uniqueSources.set(`${draft.source.environmentId}:${draft.source.threadId}`, draft.source);
  }
  const draftDetailsById = new Map<string, ThreebotReviewedAction>();
  if (uniqueSources.size > 0) {
    const fetched = await Promise.all(
      [...uniqueSources.values()].map((source) =>
        client.fetchConversationDrafts(source).catch(() => [] as readonly ThreebotReviewedAction[]),
      ),
    );
    for (const list of fetched) {
      for (const action of list) {
        draftDetailsById.set(action.id, action);
      }
    }
  }
  return {
    version: health.version,
    session,
    bots,
    machines,
    pendingDrafts,
    draftDetailsById,
    settings,
    access,
  };
}

function buildStoredGatewayPatch(next: ThreebotGatewayConfig) {
  return {
    baseUrl: next.baseUrl,
    ...(next.label ? { label: next.label } : {}),
    ...(next.environmentId ? { environmentId: next.environmentId } : {}),
    ...(next.autoRefreshSeconds !== undefined
      ? { autoRefreshSeconds: next.autoRefreshSeconds }
      : {}),
    ...(next.showHiddenBots !== undefined ? { showHiddenBots: next.showHiddenBots } : {}),
    ...(next.defaultSection !== undefined ? { defaultSection: next.defaultSection } : {}),
    ...(next.primaryBotSlug ? { primaryBotSlug: next.primaryBotSlug } : {}),
    ...(typeof next.companionSize === "number" && Number.isFinite(next.companionSize)
      ? { companionSize: Math.min(96, Math.max(44, Math.round(next.companionSize))) }
      : {}),
    ...(next.companionDock
      ? {
          companionDock: {
            side: next.companionDock.side,
            yRatio:
              Math.round(Math.max(0, Math.min(1, next.companionDock.yRatio)) * 10_000) / 10_000,
          },
        }
      : {}),
    ...(next.companionAppearance ? { companionAppearance: next.companionAppearance } : {}),
    ...(next.quietHours ? { quietHours: next.quietHours } : {}),
    ...(next.escalationLadderEnabled !== undefined
      ? { escalationLadderEnabled: next.escalationLadderEnabled }
      : {}),
    ...(next.cachedBots && next.cachedBots.length > 0
      ? { cachedBots: serializeCachedThreebotBots(next.cachedBots) }
      : {}),
  };
}

export function useThreebotGateway(
  options: {
    readonly enabled?: boolean;
    readonly autoProbe?: boolean;
    readonly includeThreadShells?: boolean;
    readonly includeRoutines?: boolean;
  } = {},
) {
  const enabled = options.enabled ?? true;
  const autoProbe = options.autoProbe ?? false;
  const includeThreadShells = options.includeThreadShells ?? true;
  const includeRoutines = options.includeRoutines ?? true;
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const { connectedEnvironments } = useRemoteConnections();
  const store = useThreebotStoreState();

  const savedConfig: ThreebotGatewayConfig | null = useMemo(() => {
    if (!AsyncResult.isSuccess(preferencesResult)) return null;
    const raw = preferencesResult.value.threebotGateway;
    if (!raw?.baseUrl) return null;
    return {
      baseUrl: raw.baseUrl,
      label: raw.label ?? null,
      environmentId: raw.environmentId ?? null,
      autoRefreshSeconds: raw.autoRefreshSeconds ?? 60,
      showHiddenBots: raw.showHiddenBots ?? false,
      defaultSection: raw.defaultSection ?? "bots",
      primaryBotSlug: raw.primaryBotSlug ?? null,
      companionSize: raw.companionSize ?? null,
      companionDock: raw.companionDock ?? null,
      companionAppearance: sanitizeThreebotAppearance(raw.companionAppearance) ?? null,
      quietHours: sanitizeThreebotQuietHours(raw.quietHours) ?? null,
      escalationLadderEnabled: raw.escalationLadderEnabled ?? true,
      cachedBots: hydrateCachedThreebotBots(raw.cachedBots),
    };
  }, [preferencesResult]);

  // Only subscribe to global thread shells when a Threebot gateway is configured and the caller
  // renders live bot activity badges, keeping ThreadDetailScreen immune to unrelated thread updates.
  const threadShells = useThreadShells(enabled && includeThreadShells && savedConfig !== null);

  const suggestions = useMemo(
    () => suggestThreebotGatewayUrls(connectedEnvironments),
    [connectedEnvironments],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates the shared encrypted session cookie once across all Threebot hooks
  useEffect(() => {
    ensureCookieHydrated();
  }, []);

  const persistConfig = useCallback(
    async (next: ThreebotGatewayConfig) => {
      await savePreferences({
        threebotGateway: buildStoredGatewayPatch(next),
      });
    },
    [savePreferences],
  );

  const scanGateways = useCallback(async () => {
    const seq = beginScanSeq();
    if (suggestions.length === 0) {
      setThreebotStoreState({ probeByUrl: new Map(), isScanning: false });
      return;
    }
    setThreebotStoreState({ isScanning: true });
    const activeCookie = getThreebotStoreState().cookieHeader;
    const results = await Promise.all(
      suggestions.map((suggestion) =>
        probeThreebotGateway(suggestion.url, { cookieHeader: activeCookie }),
      ),
    );
    if (!isLatestScanSeq(seq)) return;
    const nextMap = new Map<string, ThreebotProbeResult>();
    for (const result of results) {
      nextMap.set(result.url, result);
    }
    setThreebotStoreState({ probeByUrl: nextMap, isScanning: false });
  }, [suggestions]);

  const refresh = useCallback(
    async (overrides?: {
      readonly config?: ThreebotGatewayConfig | null;
      readonly cookie?: string | null;
      readonly force?: boolean;
    }) => {
      const target = overrides && "config" in overrides ? overrides.config : savedConfig;
      const activeCookie =
        overrides && "cookie" in overrides
          ? overrides.cookie
          : getThreebotStoreState().cookieHeader;

      if (!target?.baseUrl) {
        beginRefreshSeq();
        clearInFlightRefresh();
        setThreebotStoreState({
          baseUrl: null,
          phase: "unconfigured",
          bots: [],
          machines: [],
          pendingDrafts: [],
          draftDetailsById: new Map(),
          gatewaySettings: null,
          accessState: null,
          errorMessage: null,
          isRefreshing: false,
        });
        return;
      }

      const requestKey = `${target.baseUrl}|${activeCookie ?? ""}`;
      const existingRefresh = !overrides?.force ? getInFlightRefresh(requestKey) : null;
      if (existingRefresh) {
        await existingRefresh;
        return;
      }

      const seq = beginRefreshSeq();
      const prevState = getThreebotStoreState();
      const baseChanged = prevState.baseUrl !== target.baseUrl;
      setThreebotStoreState({
        baseUrl: target.baseUrl,
        ...(baseChanged ? { phase: "connecting" as const } : {}),
        isRefreshing: true,
        errorMessage: null,
      });

      const task = fetchGatewaySnapshot(target.baseUrl, activeCookie ?? null)
        .then(
          (snapshot) => {
            if (!isLatestRefreshSeq(seq)) return;
            const nextPhase: ThreebotConnectionPhase = snapshot.session.authenticated
              ? "connected"
              : "auth_required";
            setThreebotStoreState({
              baseUrl: target.baseUrl,
              gatewayVersion: snapshot.version,
              sessionStatus: snapshot.session,
              bots: snapshot.bots,
              machines: snapshot.machines,
              pendingDrafts: snapshot.pendingDrafts,
              draftDetailsById: snapshot.draftDetailsById,
              gatewaySettings: snapshot.settings,
              accessState: snapshot.access,
              phase: nextPhase,
              lastSyncedAt: snapshot.session.authenticated
                ? Date.now()
                : getThreebotStoreState().lastSyncedAt,
              isRefreshing: false,
            });
            if (snapshot.session.authenticated) {
              const nextSig = cachedThreebotBotsSignature(snapshot.bots);
              const savedSig = cachedThreebotBotsSignature(target.cachedBots ?? []);
              if (shouldPersistCachedBots(nextSig, savedSig)) {
                void persistConfig({
                  ...target,
                  cachedBots: snapshot.bots,
                });
              }
            }
          },
          (error: unknown) => {
            if (!isLatestRefreshSeq(seq)) return;
            const message = isThreebotApiError(error)
              ? error.message
              : error instanceof Error
                ? error.message
                : "Could not reach Threebot gateway";
            setThreebotStoreState({
              phase: isThreebotApiError(error) && error.status === 401 ? "auth_required" : "error",
              errorMessage: message,
              isRefreshing: false,
            });
          },
        )
        .finally(() => {
          clearInFlightRefreshIfKey(requestKey);
        });

      setInFlightRefresh(requestKey, task);
      await task;
    },
    [persistConfig, savedConfig],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs shared gateway state on config change while skipping redundant fetches when already fresh
  useEffect(() => {
    if (!enabled || !store.cookieLoaded) return;
    if (!savedConfig?.baseUrl) {
      if (store.phase !== "unconfigured" || store.baseUrl !== null) {
        void refresh({ config: null });
      }
      return;
    }
    const isFreshForSameHost =
      store.baseUrl === savedConfig.baseUrl &&
      store.phase === "connected" &&
      store.lastSyncedAt !== null &&
      Date.now() - store.lastSyncedAt < 8_000;
    if (isFreshForSameHost) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    store.cookieLoaded,
    savedConfig?.baseUrl,
    refresh,
    store.baseUrl,
    store.phase,
    store.lastSyncedAt,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes candidate Tailscale/LAN hosts during setup or settings discovery
  useEffect(() => {
    if (!enabled || !store.cookieLoaded) return;
    if (!autoProbe && savedConfig?.baseUrl) return;
    if (savedConfig?.baseUrl && store.phase === "connected") return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void scanGateways();
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, store.cookieLoaded, autoProbe, savedConfig?.baseUrl, store.phase, scanGateways]);

  const autoRefreshSeconds = savedConfig?.autoRefreshSeconds ?? 60;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs user-configured periodic gateway sync while the screen is active
  useEffect(() => {
    if (!enabled || store.phase !== "connected" || autoRefreshSeconds <= 0) return;
    const handle = setInterval(() => {
      void refresh();
    }, autoRefreshSeconds * 1_000);
    return () => clearInterval(handle);
  }, [enabled, store.phase, autoRefreshSeconds, refresh]);

  const configureGateway = useCallback(
    async (input: {
      readonly url: string;
      readonly label?: string | null;
      readonly environmentId?: EnvironmentId | null;
      readonly password?: string;
    }) => {
      const normalized = normalizeThreebotGatewayUrl(input.url);
      if (!normalized) {
        throw new ThreebotApiError({
          message: "Enter a valid http(s) Threebot gateway URL",
          status: 400,
        });
      }
      const currentCookie = getThreebotStoreState().cookieHeader;
      const client = createThreebotClient({
        baseUrl: normalized,
        cookieHeader: input.password ? null : currentCookie,
      });

      let nextCookie = input.password ? null : currentCookie;
      if (input.password && input.password.length > 0) {
        const loginResult = await client.login(input.password);
        nextCookie = loginResult.cookieHeader;
        setThreebotStoreState({ cookieHeader: nextCookie });
        await saveThreebotSessionCookie(nextCookie);
      } else {
        const session = await client.fetchSession();
        setThreebotStoreState({ sessionStatus: session });
      }

      const nextConfig: ThreebotGatewayConfig = {
        baseUrl: normalized,
        label: input.label?.trim() || null,
        environmentId: input.environmentId ?? null,
        autoRefreshSeconds: savedConfig?.autoRefreshSeconds ?? 60,
        showHiddenBots: savedConfig?.showHiddenBots ?? false,
        defaultSection: savedConfig?.defaultSection ?? "bots",
        primaryBotSlug: savedConfig?.primaryBotSlug ?? null,
        companionSize: savedConfig?.companionSize ?? null,
        companionDock: savedConfig?.companionDock ?? null,
        companionAppearance: savedConfig?.companionAppearance ?? null,
        quietHours: savedConfig?.quietHours ?? null,
        escalationLadderEnabled: savedConfig?.escalationLadderEnabled ?? true,
        cachedBots: savedConfig?.cachedBots ?? [],
      };
      await persistConfig(nextConfig);
      await refresh({ config: nextConfig, cookie: nextCookie, force: true });
      return nextConfig;
    },
    [persistConfig, refresh, savedConfig],
  );

  const updateLocalOptions = useCallback(
    async (patch: {
      readonly autoRefreshSeconds?: ThreebotAutoRefreshSeconds;
      readonly showHiddenBots?: boolean;
      readonly defaultSection?: ThreebotDefaultSection;
      readonly environmentId?: EnvironmentId | null;
      readonly label?: string | null;
      readonly primaryBotSlug?: string | null;
      readonly companionSize?: number | null;
      readonly companionDock?: ThreebotCompanionDockAnchor | null;
      readonly companionAppearance?: ThreebotAppearanceSpec | null;
      readonly quietHours?: ThreebotQuietHoursConfig | null;
      readonly escalationLadderEnabled?: boolean;
    }) => {
      if (!savedConfig) return;
      await persistConfig({
        ...savedConfig,
        ...patch,
      });
    },
    [persistConfig, savedConfig],
  );

  const loginWithPassword = useCallback(
    async (password: string) => {
      if (!savedConfig?.baseUrl) return;
      const client = createThreebotClient({ baseUrl: savedConfig.baseUrl });
      const result = await client.login(password);
      setThreebotStoreState({ cookieHeader: result.cookieHeader });
      await saveThreebotSessionCookie(result.cookieHeader);
      await refresh({ config: savedConfig, cookie: result.cookieHeader, force: true });
    },
    [refresh, savedConfig],
  );

  const disconnectGateway = useCallback(async () => {
    resetPersistedCachedBotsSig();
    await saveThreebotSessionCookie(null);
    await savePreferences({ threebotGateway: null });
    resetThreebotStoreState();
  }, [savePreferences]);

  const updateGatewaySettings = useCallback(
    async (
      patch: Partial<Omit<ThreebotGatewaySettings, "rules">> & {
        readonly rules?: { readonly alwaysAsk?: readonly string[] };
      },
    ) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      const updated = await client.updateSettings(patch);
      setThreebotStoreState({ gatewaySettings: updated });
      return updated;
    },
    [savedConfig],
  );

  const createBot = useCallback(
    async (input: ThreebotCreateBotInput) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      const created = await client.createBot(input);
      await refresh({ force: true });
      return created;
    },
    [refresh, savedConfig],
  );

  const updateBot = useCallback(
    async (slug: string, patch: ThreebotBotPatch) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      const updated = await client.updateBot(slug, patch);
      await refresh({ force: true });
      return updated;
    },
    [refresh, savedConfig],
  );

  const deleteBot = useCallback(
    async (slug: string) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      await client.deleteBot(slug);
      await refresh({ force: true });
    },
    [refresh, savedConfig],
  );

  const decideDraft = useCallback(
    async (
      draft: ThreebotReviewedAction,
      decision: "send" | "decline" | "edit",
      content?: ThreebotDraftContent,
    ) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      const updated = await client.decideDraft({
        source: draft.source,
        draftId: draft.id,
        revision: draft.revision,
        decision,
        ...(content ? { content } : {}),
      });
      await refresh({ force: true });
      return updated;
    },
    [refresh, savedConfig],
  );

  const fetchBotMemory = useCallback(
    async (slug: string): Promise<ThreebotMemoryFiles> => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      return client.fetchBotMemory(slug);
    },
    [savedConfig],
  );

  const saveBotMemory = useCallback(
    async (input: {
      readonly slug: string;
      readonly scope: ThreebotMemoryScope;
      readonly text: string;
      readonly expectedRevision: string;
    }) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      return client.saveBotMemory(input);
    },
    [savedConfig],
  );

  const fetchBotInstructions = useCallback(
    async (slug: string): Promise<ThreebotInstructionsFile> => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      return client.fetchBotInstructions(slug);
    },
    [savedConfig],
  );

  const saveBotInstructions = useCallback(
    async (input: {
      readonly slug: string;
      readonly text: string;
      readonly expectedRevision: string;
    }) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      return client.saveBotInstructions(input);
    },
    [savedConfig],
  );

  const fetchBotOpenTasks = useCallback(
    async (slug: string): Promise<readonly ThreebotOpenTask[]> => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      return client.fetchBotOpenTasks(slug);
    },
    [savedConfig],
  );

  const updateBotOpenTask = useCallback(
    async (
      slug: string,
      taskId: string,
      patch: {
        readonly status?: "open" | "done" | "snoozed";
        readonly owner?: "user" | "bot" | "other";
        readonly note?: string | null;
      },
    ): Promise<ThreebotOpenTask> => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      return client.updateBotOpenTask(slug, taskId, patch);
    },
    [savedConfig],
  );

  const setMainBot = useCallback(
    async (slug: string) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      await client.setMainBot(slug).catch(() => undefined);
      await persistConfig({ ...savedConfig, primaryBotSlug: slug });
      await refresh({ force: true });
    },
    [persistConfig, refresh, savedConfig],
  );

  const tidyBotMemory = useCallback(
    async (input: {
      readonly slug: string;
      readonly scope?: ThreebotMemoryScope;
    }): Promise<ThreebotMemoryTidyResult> => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      return client.tidyBotMemory(input);
    },
    [savedConfig],
  );

  const fetchAdoptableProjects = useCallback(async (): Promise<
    readonly ThreebotAdoptableProject[]
  > => {
    if (!savedConfig?.baseUrl) return [];
    const client = createThreebotClient({
      baseUrl: savedConfig.baseUrl,
      cookieHeader: getThreebotStoreState().cookieHeader,
    });
    return client.fetchAdoptableProjects().catch(() => []);
  }, [savedConfig]);

  const adoptProjectAsBot = useCallback(
    async (input: {
      readonly projectId: string;
      readonly name?: string;
      readonly environmentId?: string | null;
    }) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader: getThreebotStoreState().cookieHeader,
      });
      const created = await client.adoptProjectAsBot(input);
      await refresh({ force: true });
      return created;
    },
    [refresh, savedConfig],
  );

  const probedSuggestions: readonly ProbedGatewaySuggestion[] = useMemo(() => {
    const items = suggestions.map((item) => ({
      ...item,
      probe: store.probeByUrl.get(item.url) ?? null,
    }));
    return [...items].sort((a, b) => {
      const aScore = a.probe?.reachable ? (a.probe.authenticated ? 2 : 1) : 0;
      const bScore = b.probe?.reachable ? (b.probe.authenticated ? 2 : 1) : 0;
      return bScore - aScore;
    });
  }, [store.probeByUrl, suggestions]);

  const resolvedGatewayEnvironmentId: EnvironmentId | null = useMemo(() => {
    if (savedConfig?.environmentId) return savedConfig.environmentId;
    if (savedConfig?.baseUrl) {
      const matched = suggestions.find((s) => s.url === savedConfig.baseUrl);
      if (matched) return matched.environmentId;
    }
    return connectedEnvironments[0]?.environmentId ?? null;
  }, [connectedEnvironments, savedConfig, suggestions]);

  const scheduledTasksQuery = useEnvironmentQuery(
    enabled && includeRoutines && savedConfig !== null && resolvedGatewayEnvironmentId
      ? serverEnvironment.scheduledTasksLive({
          environmentId: resolvedGatewayEnvironmentId,
          input: {},
        })
      : null,
  );
  const setScheduledTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "threebot routine enabled",
    reportFailure: false,
  });
  const runScheduledTaskNow = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "threebot routine run",
    reportFailure: false,
  });

  // Use live gateway bots when synced for this host, falling back to cached bots on frame 0 so
  // Threebot threads never flash normal layout while the first sync settles.
  const effectiveRawBots: readonly ThreebotBot[] = useMemo(() => {
    if (store.baseUrl === savedConfig?.baseUrl && store.bots.length > 0) {
      return store.bots;
    }
    return savedConfig?.cachedBots ?? [];
  }, [savedConfig?.baseUrl, savedConfig?.cachedBots, store.baseUrl, store.bots]);

  const enrichedBots = useMemo(
    () =>
      enrichThreebotBots({
        bots: effectiveRawBots,
        pendingDrafts: store.pendingDrafts,
        threadShells,
        gatewayEnvironmentId: resolvedGatewayEnvironmentId,
        environments: connectedEnvironments,
        includeHidden: savedConfig?.showHiddenBots === true,
      }),
    [
      connectedEnvironments,
      effectiveRawBots,
      resolvedGatewayEnvironmentId,
      savedConfig?.showHiddenBots,
      store.pendingDrafts,
      threadShells,
    ],
  );

  const botGroups = useMemo(() => groupThreebotBots(enrichedBots), [enrichedBots]);

  const needsYouItems = useMemo(
    () =>
      buildNeedsYouItems({
        bots: enrichedBots,
        pendingDrafts: store.pendingDrafts,
        draftDetailsById: store.draftDetailsById,
      }),
    [enrichedBots, store.draftDetailsById, store.pendingDrafts],
  );

  const routines = useMemo(() => {
    if (!resolvedGatewayEnvironmentId) return [];
    const tasks: ReadonlyArray<ScheduledTask> = scheduledTasksQuery.data?.tasks ?? [];
    return matchBotRoutines({
      tasks,
      environmentId: resolvedGatewayEnvironmentId,
      bots: enrichedBots,
    });
  }, [enrichedBots, resolvedGatewayEnvironmentId, scheduledTasksQuery.data?.tasks]);

  const toggleRoutineEnabled = useCallback(
    async (task: ScheduledTask, nextEnabled: boolean) => {
      if (!resolvedGatewayEnvironmentId) return;
      await setScheduledTaskEnabled({
        environmentId: resolvedGatewayEnvironmentId,
        input: { id: task.id, enabled: nextEnabled },
      });
    },
    [resolvedGatewayEnvironmentId, setScheduledTaskEnabled],
  );

  const runRoutineNow = useCallback(
    async (task: ScheduledTask) => {
      if (!resolvedGatewayEnvironmentId) return;
      await runScheduledTaskNow({
        environmentId: resolvedGatewayEnvironmentId,
        input: { id: task.id },
      });
    },
    [resolvedGatewayEnvironmentId, runScheduledTaskNow],
  );

  const effectivePhase: ThreebotConnectionPhase = !savedConfig?.baseUrl
    ? "unconfigured"
    : store.baseUrl === savedConfig.baseUrl
      ? store.phase
      : effectiveRawBots.length > 0
        ? "connected"
        : "connecting";

  const quietHoursActive = isInQuietHours(savedConfig?.quietHours);
  const activeWorkingCount = useMemo(
    () => enrichedBots.filter((item) => item.activity === "working").length,
    [enrichedBots],
  );

  return {
    config: savedConfig,
    cookieHeader: store.cookieHeader,
    gatewayVersion: store.gatewayVersion,
    sessionStatus: store.sessionStatus,
    gatewaySettings: store.gatewaySettings,
    accessState: store.accessState,
    machines: store.machines,
    phase: effectivePhase,
    isRefreshing: store.isRefreshing,
    isScanning: store.isScanning,
    errorMessage: store.errorMessage,
    lastSyncedAt: store.lastSyncedAt,
    quietHoursActive,
    activeWorkingCount,
    suggestions,
    probedSuggestions,
    resolvedGatewayEnvironmentId,
    bots: enrichedBots,
    botGroups,
    needsYouItems,
    routines,
    refresh,
    scanGateways,
    configureGateway,
    updateLocalOptions,
    updateGatewaySettings,
    loginWithPassword,
    disconnectGateway,
    createBot,
    updateBot,
    deleteBot,
    decideDraft,
    fetchBotMemory,
    saveBotMemory,
    fetchBotInstructions,
    saveBotInstructions,
    fetchBotOpenTasks,
    updateBotOpenTask,
    setMainBot,
    tidyBotMemory,
    fetchAdoptableProjects,
    adoptProjectAsBot,
    toggleRoutineEnabled,
    runRoutineNow,
  };
}
