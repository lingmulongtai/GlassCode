import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useThreadShells } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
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
  enrichThreebotBots,
  groupThreebotBots,
  matchBotRoutines,
  suggestThreebotGatewayUrls,
  type GatewayUrlSuggestion,
} from "./threebotModel";
import { sanitizeThreebotAppearance, type ThreebotAppearanceSpec } from "./threebotAppearance";
import type {
  ThreebotAccessState,
  ThreebotAutoRefreshSeconds,
  ThreebotBot,
  ThreebotBotPatch,
  ThreebotConversationRef,
  ThreebotCreateBotInput,
  ThreebotDefaultSection,
  ThreebotDraftContent,
  ThreebotGatewayConfig,
  ThreebotGatewaySettings,
  ThreebotInstructionsFile,
  ThreebotMemoryFiles,
  ThreebotMemoryScope,
  ThreebotPendingDraft,
  ThreebotProbeResult,
  ThreebotReviewedAction,
  ThreebotSessionStatus,
} from "./threebotTypes";

export type ThreebotConnectionPhase =
  | "unconfigured"
  | "connecting"
  | "auth_required"
  | "connected"
  | "error";

export interface ProbedGatewaySuggestion extends GatewayUrlSuggestion {
  readonly probe: ThreebotProbeResult | null;
}

interface ThreebotGatewaySnapshot {
  readonly version: string | null;
  readonly session: ThreebotSessionStatus;
  readonly bots: readonly ThreebotBot[];
  readonly pendingDrafts: readonly ThreebotPendingDraft[];
  readonly draftDetailsById: ReadonlyMap<string, ThreebotReviewedAction>;
  readonly settings: ThreebotGatewaySettings | null;
  readonly access: ThreebotAccessState | null;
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
      pendingDrafts: [],
      draftDetailsById: new Map(),
      settings: null,
      access: null,
    };
  }
  const [bots, pendingDrafts, settings, access] = await Promise.all([
    client.fetchBots(),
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
    pendingDrafts,
    draftDetailsById,
    settings,
    access,
  };
}

export function useThreebotGateway(
  options: {
    readonly enabled?: boolean;
    readonly autoProbe?: boolean;
  } = {},
) {
  const enabled = options.enabled ?? true;
  const autoProbe = options.autoProbe ?? false;
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const { connectedEnvironments } = useRemoteConnections();
  const threadShells = useThreadShells();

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
      companionAppearance: sanitizeThreebotAppearance(raw.companionAppearance) ?? null,
    };
  }, [preferencesResult]);

  const suggestions = useMemo(
    () => suggestThreebotGatewayUrls(connectedEnvironments),
    [connectedEnvironments],
  );

  const [cookieHeader, setCookieHeader] = useState<string | null>(null);
  const [cookieLoaded, setCookieLoaded] = useState(false);
  const [phase, setPhase] = useState<ThreebotConnectionPhase>(
    savedConfig ? "connecting" : "unconfigured",
  );
  const [gatewayVersion, setGatewayVersion] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<ThreebotSessionStatus | null>(null);
  const [gatewaySettings, setGatewaySettings] = useState<ThreebotGatewaySettings | null>(null);
  const [accessState, setAccessState] = useState<ThreebotAccessState | null>(null);
  const [bots, setBots] = useState<readonly ThreebotBot[]>([]);
  const [pendingDrafts, setPendingDrafts] = useState<readonly ThreebotPendingDraft[]>([]);
  const [draftDetailsById, setDraftDetailsById] = useState<
    ReadonlyMap<string, ThreebotReviewedAction>
  >(() => new Map());
  const [probeByUrl, setProbeByUrl] = useState<ReadonlyMap<string, ThreebotProbeResult>>(
    () => new Map(),
  );
  const [isScanning, setIsScanning] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const refreshSeqRef = useRef(0);
  const scanSeqRef = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates the encrypted session cookie once from Expo SecureStore
  useEffect(() => {
    let active = true;
    void loadThreebotSessionCookie().then((stored) => {
      if (!active) return;
      setCookieHeader(stored);
      setCookieLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const scanGateways = useCallback(async () => {
    const seq = ++scanSeqRef.current;
    if (suggestions.length === 0) {
      setProbeByUrl(new Map());
      setIsScanning(false);
      return;
    }
    setIsScanning(true);
    const results = await Promise.all(
      suggestions.map((suggestion) => probeThreebotGateway(suggestion.url, { cookieHeader })),
    );
    if (scanSeqRef.current !== seq) return;
    const nextMap = new Map<string, ThreebotProbeResult>();
    for (const result of results) {
      nextMap.set(result.url, result);
    }
    setProbeByUrl(nextMap);
    setIsScanning(false);
  }, [cookieHeader, suggestions]);

  const refresh = useCallback(
    async (overrides?: {
      readonly config?: ThreebotGatewayConfig | null;
      readonly cookie?: string | null;
    }) => {
      const target = overrides && "config" in overrides ? overrides.config : savedConfig;
      const activeCookie = overrides && "cookie" in overrides ? overrides.cookie : cookieHeader;
      const seq = ++refreshSeqRef.current;

      if (!target?.baseUrl) {
        setPhase("unconfigured");
        setBots([]);
        setPendingDrafts([]);
        setDraftDetailsById(new Map());
        setGatewaySettings(null);
        setAccessState(null);
        setErrorMessage(null);
        setIsRefreshing(false);
        return;
      }

      setIsRefreshing(true);
      setErrorMessage(null);
      await fetchGatewaySnapshot(target.baseUrl, activeCookie ?? null).then(
        (snapshot) => {
          if (refreshSeqRef.current !== seq) return;
          setGatewayVersion(snapshot.version);
          setSessionStatus(snapshot.session);
          setBots(snapshot.bots);
          setPendingDrafts(snapshot.pendingDrafts);
          setDraftDetailsById(snapshot.draftDetailsById);
          setGatewaySettings(snapshot.settings);
          setAccessState(snapshot.access);
          if (!snapshot.session.authenticated) {
            setPhase("auth_required");
          } else {
            setPhase("connected");
            setLastSyncedAt(Date.now());
          }
          setIsRefreshing(false);
        },
        (error: unknown) => {
          if (refreshSeqRef.current !== seq) return;
          const message = isThreebotApiError(error)
            ? error.message
            : error instanceof Error
              ? error.message
              : "Could not reach Threebot gateway";
          setPhase(isThreebotApiError(error) && error.status === 401 ? "auth_required" : "error");
          setErrorMessage(message);
          setIsRefreshing(false);
        },
      );
    },
    [cookieHeader, savedConfig],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches remote Threebot gateway state when config or tab visibility changes
  useEffect(() => {
    if (!enabled || !cookieLoaded) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, cookieLoaded, refresh]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes candidate Tailscale/LAN hosts during setup or settings discovery
  useEffect(() => {
    if (!enabled || !cookieLoaded) return;
    if (!autoProbe && savedConfig?.baseUrl) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) void scanGateways();
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, cookieLoaded, autoProbe, savedConfig?.baseUrl, scanGateways]);

  const autoRefreshSeconds = savedConfig?.autoRefreshSeconds ?? 60;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs user-configured periodic gateway sync while the screen is active
  useEffect(() => {
    if (!enabled || phase !== "connected" || autoRefreshSeconds <= 0) return;
    const handle = setInterval(() => {
      void refresh();
    }, autoRefreshSeconds * 1_000);
    return () => clearInterval(handle);
  }, [enabled, phase, autoRefreshSeconds, refresh]);

  const persistConfig = useCallback(
    async (next: ThreebotGatewayConfig) => {
      await savePreferences({
        threebotGateway: {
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
          ...(next.companionAppearance ? { companionAppearance: next.companionAppearance } : {}),
        },
      });
    },
    [savePreferences],
  );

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
      const client = createThreebotClient({
        baseUrl: normalized,
        cookieHeader: input.password ? null : cookieHeader,
      });

      let nextCookie = input.password ? null : cookieHeader;
      if (input.password && input.password.length > 0) {
        const loginResult = await client.login(input.password);
        nextCookie = loginResult.cookieHeader;
        setCookieHeader(nextCookie);
        await saveThreebotSessionCookie(nextCookie);
      } else {
        const session = await client.fetchSession();
        setSessionStatus(session);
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
        companionAppearance: savedConfig?.companionAppearance ?? null,
      };
      await persistConfig(nextConfig);
      await refresh({ config: nextConfig, cookie: nextCookie });
      return nextConfig;
    },
    [cookieHeader, persistConfig, refresh, savedConfig],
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
      readonly companionAppearance?: ThreebotAppearanceSpec | null;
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
      setCookieHeader(result.cookieHeader);
      await saveThreebotSessionCookie(result.cookieHeader);
      await refresh({ config: savedConfig, cookie: result.cookieHeader });
    },
    [refresh, savedConfig],
  );

  const disconnectGateway = useCallback(async () => {
    setCookieHeader(null);
    await saveThreebotSessionCookie(null);
    await savePreferences({ threebotGateway: null });
    setPhase("unconfigured");
    setBots([]);
    setPendingDrafts([]);
    setDraftDetailsById(new Map());
    setGatewaySettings(null);
    setAccessState(null);
    setGatewayVersion(null);
    setErrorMessage(null);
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
        cookieHeader,
      });
      const updated = await client.updateSettings(patch);
      setGatewaySettings(updated);
      return updated;
    },
    [cookieHeader, savedConfig],
  );

  const createBot = useCallback(
    async (input: ThreebotCreateBotInput) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader,
      });
      const created = await client.createBot(input);
      await refresh();
      return created;
    },
    [cookieHeader, refresh, savedConfig],
  );

  const updateBot = useCallback(
    async (slug: string, patch: ThreebotBotPatch) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader,
      });
      const updated = await client.updateBot(slug, patch);
      await refresh();
      return updated;
    },
    [cookieHeader, refresh, savedConfig],
  );

  const deleteBot = useCallback(
    async (slug: string) => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader,
      });
      await client.deleteBot(slug);
      await refresh();
    },
    [cookieHeader, refresh, savedConfig],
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
        cookieHeader,
      });
      const updated = await client.decideDraft({
        source: draft.source,
        draftId: draft.id,
        revision: draft.revision,
        decision,
        ...(content ? { content } : {}),
      });
      await refresh();
      return updated;
    },
    [cookieHeader, refresh, savedConfig],
  );

  const fetchBotMemory = useCallback(
    async (slug: string): Promise<ThreebotMemoryFiles> => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader,
      });
      return client.fetchBotMemory(slug);
    },
    [cookieHeader, savedConfig],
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
        cookieHeader,
      });
      return client.saveBotMemory(input);
    },
    [cookieHeader, savedConfig],
  );

  const fetchBotInstructions = useCallback(
    async (slug: string): Promise<ThreebotInstructionsFile> => {
      if (!savedConfig?.baseUrl) {
        throw new ThreebotApiError({ message: "Connect a Threebot gateway first", status: 400 });
      }
      const client = createThreebotClient({
        baseUrl: savedConfig.baseUrl,
        cookieHeader,
      });
      return client.fetchBotInstructions(slug);
    },
    [cookieHeader, savedConfig],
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
        cookieHeader,
      });
      return client.saveBotInstructions(input);
    },
    [cookieHeader, savedConfig],
  );

  const probedSuggestions: readonly ProbedGatewaySuggestion[] = useMemo(() => {
    const items = suggestions.map((item) => ({
      ...item,
      probe: probeByUrl.get(item.url) ?? null,
    }));
    // Surface reachable gateways first so one-tap setup is always at the top.
    return [...items].sort((a, b) => {
      const aScore = a.probe?.reachable ? (a.probe.authenticated ? 2 : 1) : 0;
      const bScore = b.probe?.reachable ? (b.probe.authenticated ? 2 : 1) : 0;
      return bScore - aScore;
    });
  }, [probeByUrl, suggestions]);

  const resolvedGatewayEnvironmentId: EnvironmentId | null = useMemo(() => {
    if (savedConfig?.environmentId) return savedConfig.environmentId;
    if (savedConfig?.baseUrl) {
      const matched = suggestions.find((s) => s.url === savedConfig.baseUrl);
      if (matched) return matched.environmentId;
    }
    return connectedEnvironments[0]?.environmentId ?? null;
  }, [connectedEnvironments, savedConfig, suggestions]);

  const scheduledTasksQuery = useEnvironmentQuery(
    resolvedGatewayEnvironmentId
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

  const enrichedBots = useMemo(
    () =>
      enrichThreebotBots({
        bots,
        pendingDrafts,
        threadShells,
        gatewayEnvironmentId: resolvedGatewayEnvironmentId,
        environments: connectedEnvironments,
        includeHidden: savedConfig?.showHiddenBots === true,
      }),
    [
      bots,
      connectedEnvironments,
      pendingDrafts,
      resolvedGatewayEnvironmentId,
      savedConfig?.showHiddenBots,
      threadShells,
    ],
  );

  const botGroups = useMemo(() => groupThreebotBots(enrichedBots), [enrichedBots]);

  const needsYouItems = useMemo(
    () =>
      buildNeedsYouItems({
        bots: enrichedBots,
        pendingDrafts,
        draftDetailsById,
      }),
    [draftDetailsById, enrichedBots, pendingDrafts],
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

  return {
    config: savedConfig,
    cookieHeader,
    gatewayVersion,
    sessionStatus,
    gatewaySettings,
    accessState,
    phase,
    isRefreshing,
    isScanning,
    errorMessage,
    lastSyncedAt,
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
    toggleRoutineEnabled,
    runRoutineNow,
  };
}
