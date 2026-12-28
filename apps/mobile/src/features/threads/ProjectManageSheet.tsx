import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import { sessionDeniesScope } from "@t3tools/client-runtime/state/session";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import type { UsageModelPriceOverride } from "@t3tools/contracts/settings";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { formatPercent, formatTokens, formatUsd, makeWindow } from "@t3tools/shared/usageFormat";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT } from "gt-react-native";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetGlassRoot } from "../../components/ui/SheetGlassRoot";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentSession, sessionHasScope } from "../../state/session";
import {
  canStartLoadingEnvironmentThread,
  environmentThreadDetails,
  environmentThreads,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { useUsage } from "../../state/usage";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useThreadListActions } from "../home/useThreadListActions";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { KNOWN_BASE_MODEL_RATES } from "../usage/usagePriceOverrides";
import { isTemporaryChatProject } from "./temporaryChat";
import { ensureTemporaryChatProject } from "./temporaryChatProvisioning";
import {
  aggregateProjectTokenUsage,
  aggregateThreadTokenUsage,
  buildModelRateMapFromUsageSummary,
  classifyProjectThreadStatus,
  MAX_PROJECT_USAGE_THREADS,
  PROJECT_USAGE_FETCH_CONCURRENCY,
  selectInactiveThreadsToSettle,
  sortProjectThreadsForUsageFetch,
  type ProjectThreadUsageInput,
} from "./threadTokenUsage";
import { useThreadListNow } from "./use-thread-list-now";
import { useThreadListShelfPreferences } from "./use-thread-list-shelf-preferences";

export type ProjectManageRouteParams = {
  readonly folderKey: string;
  readonly title: string;
  readonly environmentIds: readonly EnvironmentId[];
  readonly projectRefs: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }>;
};

interface LoadedThreadTurnsRecord {
  readonly providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "status" | "turnTokenUsage" | "model" | "promptDropped">
  >;
  readonly fallbackModel: string | null;
}

const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();
const FALLBACK_DETAIL_SUBSCRIBE_TIMEOUT_MS = 4_000;

function readThreadTurnsIfWarm(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): LoadedThreadTurnsRecord | null {
  const ref = scopeThreadRef(environmentId, threadId);
  const rawAtom = environmentThreads.stateAtom(environmentId, threadId);
  const alreadyMounted = appAtomRegistry.getNodes().has(rawAtom);
  if (
    !alreadyMounted &&
    !environmentThreads.hasWarmThreadSnapshot(appAtomRegistry, environmentId, threadId)
  ) {
    return null;
  }
  const detailAtom = environmentThreadDetails.stateAtom(ref);
  const unmount = alreadyMounted ? null : appAtomRegistry.mount(detailAtom);
  try {
    const projection = Option.getOrNull(appAtomRegistry.get(detailAtom).data);
    if (projection === null) return null;
    return {
      providerTurns: projection.providerTurns,
      fallbackModel: projection.thread.modelSelection.model,
    };
  } finally {
    unmount?.();
  }
}

async function fetchThreadTurnsOnDemand(
  thread: EnvironmentThreadShell,
  signal: AbortSignal,
): Promise<LoadedThreadTurnsRecord | null> {
  if (signal.aborted) return null;
  const warm = readThreadTurnsIfWarm(thread.environmentId, thread.id);
  if (warm !== null) return warm;
  if (!canStartLoadingEnvironmentThread(thread.environmentId, thread.id)) return null;

  const prefetchResult = await environmentThreads.prefetchThreadSnapshot(
    appAtomRegistry,
    thread.environmentId,
    thread.id,
    {
      expectedUpdatedAt: thread.updatedAt,
      allowNetwork: true,
      signal,
    },
  );
  if (signal.aborted) return null;

  const afterPrefetch = readThreadTurnsIfWarm(thread.environmentId, thread.id);
  if (afterPrefetch !== null) return afterPrefetch;

  if (prefetchResult._tag !== "skipped" || thread.connectionPhase !== "connected") {
    return null;
  }

  // Fallback for older servers without HTTP snapshot pagination: mount briefly until snapshot arrives.
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const detailAtom = environmentThreadDetails.stateAtom(ref);
  return await new Promise<LoadedThreadTurnsRecord | null>((resolve) => {
    let settled = false;
    let unmount: (() => void) | null = null;
    let unsubscribe: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (value: LoadedThreadTurnsRecord | null) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      unsubscribe?.();
      unmount?.();
      resolve(value);
    };

    const onAbort = () => finish(null);
    signal.addEventListener("abort", onAbort, { once: true });

    const inspect = () => {
      const state = appAtomRegistry.get(detailAtom);
      const projection = Option.getOrNull(state.data);
      if (projection !== null) {
        finish({
          providerTurns: projection.providerTurns,
          fallbackModel: projection.thread.modelSelection.model,
        });
        return true;
      }
      if (state.status === "deleted" || Option.isSome(state.error)) {
        finish(null);
        return true;
      }
      return false;
    };

    unmount = appAtomRegistry.mount(detailAtom);
    if (inspect()) return;
    unsubscribe = appAtomRegistry.subscribe(detailAtom, () => {
      inspect();
    });
    timer = setTimeout(() => finish(null), FALLBACK_DETAIL_SUBSCRIBE_TIMEOUT_MS);
  });
}

function ProjectGlassCard(props: { readonly className?: string; readonly children: ReactNode }) {
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="content"
        cornerRadius={24}
        blurRadius={18}
        refraction={0.18}
        className={props.className}
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    <View className={cn("rounded-[24px] border-continuous bg-grouped-card", props.className)}>
      {props.children}
    </View>
  );
}

function ProjectStatTile(props: {
  readonly label: string;
  readonly value: string;
  readonly subline: string;
  readonly isDark: boolean;
}) {
  return (
    <View
      className="min-w-0 flex-1 gap-1 rounded-2xl px-3.5 py-3"
      style={{
        borderCurve: "continuous",
        backgroundColor: props.isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(15, 23, 42, 0.045)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: props.isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.08)",
      }}
    >
      <Text className="text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
        {props.label}
      </Text>
      <Text className="text-lg font-t3-bold tabular-nums text-foreground" numberOfLines={1}>
        {props.value}
      </Text>
      <Text className="text-xs tabular-nums text-foreground-secondary" numberOfLines={1}>
        {props.subline}
      </Text>
    </View>
  );
}

export function ProjectManageSheet({ route }: StaticScreenProps<ProjectManageRouteParams>) {
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const locale = useFormattingLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const { folderKey, title, environmentIds, projectRefs } = route.params;
  const allProjects = useProjects();
  const allThreads = useAtomValue(environmentThreadShells.liveNavigationThreadShellsAtom);
  const serverConfigs = useAtomValue(environmentServerConfigsAtom);
  const environmentLabelsById = useSavedEnvironmentLabels();
  const threadListActions = useThreadListActions();
  const settleMutation = useAtomCommand(threadEnvironment.settle, { reportFailure: false });
  const {
    collapsedProjectFolderKeys,
    expandedTemporaryFolderKeys,
    toggleProjectFolder,
    toggleTemporaryProjectFolder,
  } = useThreadListShelfPreferences();

  const projectKeySet = useMemo(
    () => new Set(projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId))),
    [projectRefs],
  );

  const memberProjects = useMemo(
    () =>
      allProjects.filter((project) =>
        projectKeySet.has(scopedProjectKey(project.environmentId, project.id)),
      ),
    [allProjects, projectKeySet],
  );

  const representativeProject: EnvironmentProject | null = memberProjects[0] ?? null;
  const isTemporaryFolder =
    memberProjects.length > 0 && memberProjects.every((project) => isTemporaryChatProject(project));

  const projectThreads = useMemo(
    () =>
      allThreads.filter(
        (thread) =>
          thread.archivedAt === null &&
          projectKeySet.has(scopedProjectKey(thread.environmentId, thread.projectId)),
      ),
    [allThreads, projectKeySet],
  );

  const now = useThreadListNow(projectThreads);

  const fetchTargets = useMemo(
    () => sortProjectThreadsForUsageFetch(projectThreads, MAX_PROJECT_USAGE_THREADS),
    [projectThreads],
  );
  const fetchTargetKeys = useMemo(
    () => fetchTargets.map((thread) => scopedThreadKey(thread.environmentId, thread.id)),
    [fetchTargets],
  );
  const fetchTargetsKey = fetchTargetKeys.join("|");

  const [fetchedBatch, setFetchedBatch] = useState<{
    readonly targetsKey: string;
    readonly records: ReadonlyMap<string, LoadedThreadTurnsRecord>;
    readonly settledCount: number;
    readonly done: boolean;
  }>(() => ({
    targetsKey: "",
    records: new Map(),
    settledCount: 0,
    done: false,
  }));

  const activeFetchedRecords = useMemo(
    () => (fetchedBatch.targetsKey === fetchTargetsKey ? fetchedBatch.records : null),
    [fetchedBatch.records, fetchedBatch.targetsKey, fetchTargetsKey],
  );

  const resolvedTurnsByKey = useMemo(() => {
    const map = new Map<string, LoadedThreadTurnsRecord>();
    for (const thread of fetchTargets) {
      const key = scopedThreadKey(thread.environmentId, thread.id);
      const fetched = activeFetchedRecords?.get(key);
      if (fetched !== undefined) {
        map.set(key, fetched);
        continue;
      }
      const warm = readThreadTurnsIfWarm(thread.environmentId, thread.id);
      if (warm !== null) {
        map.set(key, warm);
      }
    }
    return map;
  }, [activeFetchedRecords, fetchTargets]);

  const uncachedCount = fetchTargets.length - resolvedTurnsByKey.size;
  const loadProgress =
    fetchTargets.length === 0
      ? { completed: 0, total: 0, loading: false }
      : fetchedBatch.targetsKey === fetchTargetsKey && fetchedBatch.done
        ? { completed: fetchTargets.length, total: fetchTargets.length, loading: false }
        : uncachedCount === 0
          ? { completed: fetchTargets.length, total: fetchTargets.length, loading: false }
          : {
              completed: Math.max(
                resolvedTurnsByKey.size,
                fetchedBatch.targetsKey === fetchTargetsKey ? fetchedBatch.settledCount : 0,
              ),
              total: fetchTargets.length,
              loading: true,
            };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- progressively fetches up to 25 uncached project thread projections in bounded parallel batches and cancels on unmount
  useEffect(() => {
    if (fetchTargetsKey.length === 0) return;
    const controller = new AbortController();
    const targetKeySet = new Set(fetchTargetsKey.split("|"));
    const liveThreads = appAtomRegistry.get(environmentThreadShells.liveNavigationThreadShellsAtom);
    const liveByKey = new Map<string, EnvironmentThreadShell>();
    for (const thread of liveThreads) {
      const key = scopedThreadKey(thread.environmentId, thread.id);
      if (targetKeySet.has(key)) liveByKey.set(key, thread);
    }

    const warmEntries = new Map<string, LoadedThreadTurnsRecord>();
    const pending: EnvironmentThreadShell[] = [];
    for (const key of targetKeySet) {
      const thread = liveByKey.get(key);
      if (!thread) continue;
      const warm = readThreadTurnsIfWarm(thread.environmentId, thread.id);
      if (warm !== null) {
        warmEntries.set(key, warm);
      } else {
        pending.push(thread);
      }
    }

    if (pending.length === 0) {
      return () => controller.abort();
    }

    let settledCount = warmEntries.size;
    let cursor = 0;
    const totalCount = targetKeySet.size;
    const workerCount = Math.min(PROJECT_USAGE_FETCH_CONCURRENCY, pending.length);

    const runWorker = async () => {
      while (!controller.signal.aborted) {
        const index = cursor;
        cursor += 1;
        if (index >= pending.length) break;
        const thread = pending[index]!;
        const key = scopedThreadKey(thread.environmentId, thread.id);
        const record = await fetchThreadTurnsOnDemand(thread, controller.signal).catch(() => null);
        if (controller.signal.aborted) break;
        settledCount += 1;
        const currentSettled = settledCount;
        setFetchedBatch((previous) => {
          const base =
            previous.targetsKey === fetchTargetsKey
              ? new Map(previous.records)
              : new Map(warmEntries);
          if (record !== null) base.set(key, record);
          return {
            targetsKey: fetchTargetsKey,
            records: base,
            settledCount: currentSettled,
            done: currentSettled >= totalCount,
          };
        });
      }
    };

    void Promise.all(Array.from({ length: workerCount }, runWorker)).finally(() => {
      if (controller.signal.aborted) return;
      setFetchedBatch((previous) => ({
        targetsKey: fetchTargetsKey,
        records: previous.targetsKey === fetchTargetsKey ? previous.records : new Map(warmEntries),
        settledCount: totalCount,
        done: true,
      }));
    });

    return () => {
      controller.abort();
    };
  }, [fetchTargetsKey]);

  const usageWindow = useMemo(() => makeWindow(30), []);
  const selectedEnvironmentIds = useMemo(
    () => (environmentIds.length > 0 ? new Set(environmentIds) : null),
    [environmentIds],
  );
  const { selectedEnvironments } = useUsage(
    usageWindow,
    selectedEnvironmentIds,
    NO_HIDDEN_PROVIDERS,
    true,
  );

  const rateMap = useMemo(() => {
    const buckets = selectedEnvironments.flatMap((env) => env.summary?.buckets ?? []);
    const mergedOverrides: Record<string, UsageModelPriceOverride> = {};
    const mergedAliases: Record<string, string> = {};
    for (const envId of environmentIds) {
      const settings = serverConfigs.get(envId)?.settings;
      if (!settings) continue;
      Object.assign(mergedOverrides, settings.usagePriceOverrides);
      Object.assign(mergedAliases, settings.usageModelAliases);
    }
    return buildModelRateMapFromUsageSummary({
      buckets,
      priceOverrides: mergedOverrides,
      modelAliases: mergedAliases,
      fallbackBaseRates: KNOWN_BASE_MODEL_RATES,
    });
  }, [environmentIds, selectedEnvironments, serverConfigs]);

  const projectSummary = useMemo(() => {
    const inputs: ProjectThreadUsageInput[] = projectThreads.map((thread) => {
      const key = scopedThreadKey(thread.environmentId, thread.id);
      const record = resolvedTurnsByKey.get(key);
      const usage =
        record === undefined
          ? null
          : aggregateThreadTokenUsage({
              providerTurns: record.providerTurns,
              fallbackModel: record.fallbackModel ?? thread.modelSelection.model,
              rateMap,
            });
      return {
        environmentId: thread.environmentId,
        threadId: thread.id,
        title: thread.title,
        status: classifyProjectThreadStatus(thread, now),
        updatedAt: thread.updatedAt,
        usage,
      };
    });
    return aggregateProjectTokenUsage({ threads: inputs, topThreadsLimit: 5 });
  }, [now, projectThreads, rateMap, resolvedTurnsByKey]);

  const scopedEnvironmentIds = useMemo(() => {
    const ids = new Set<EnvironmentId>(environmentIds);
    for (const project of memberProjects) ids.add(project.environmentId);
    for (const thread of projectThreads) ids.add(thread.environmentId);
    return [...ids];
  }, [environmentIds, memberProjects, projectThreads]);

  const operateScopeStateAtom = useMemo(
    () =>
      Atom.make((get) => {
        const granted = new Set<EnvironmentId>();
        const denied = new Set<EnvironmentId>();
        for (const environmentId of scopedEnvironmentIds) {
          const result = get(environmentSession.sessionStateAtom(environmentId));
          if (sessionHasScope(result, AuthOrchestrationOperateScope)) {
            granted.add(environmentId);
          }
          if (sessionDeniesScope(result, AuthOrchestrationOperateScope)) {
            denied.add(environmentId);
          }
        }
        return { granted, denied };
      }),
    [scopedEnvironmentIds],
  );
  const operateScopeState = useAtomValue(operateScopeStateAtom);

  const targetNewChatProject = useMemo(
    () =>
      memberProjects.find(
        (project) =>
          project.archivedAt == null && operateScopeState.granted.has(project.environmentId),
      ) ?? null,
    [memberProjects, operateScopeState.granted],
  );

  const inactiveSettleableThreads = useMemo(
    () =>
      selectInactiveThreadsToSettle(projectThreads, now).filter(
        (thread) => !operateScopeState.denied.has(thread.environmentId),
      ),
    [now, operateScopeState.denied, projectThreads],
  );

  const deletableTemporaryThreads = useMemo(
    () =>
      isTemporaryFolder
        ? projectThreads.filter((thread) => operateScopeState.granted.has(thread.environmentId))
        : [],
    [isTemporaryFolder, operateScopeState.granted, projectThreads],
  );

  const isCollapsed = isTemporaryFolder
    ? !expandedTemporaryFolderKeys.has(folderKey)
    : collapsedProjectFolderKeys.has(folderKey);

  const [settlingInactive, setSettlingInactive] = useState(false);

  const handleNewChat = () => {
    if (!targetNewChatProject) return;
    void Haptics.selectionAsync();
    if (isTemporaryChatProject(targetNewChatProject)) {
      void ensureTemporaryChatProject(targetNewChatProject.environmentId).catch(() => undefined);
    }
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId: uuidv4(),
          environmentId: String(targetNewChatProject.environmentId),
          projectId: String(targetNewChatProject.id),
          title: targetNewChatProject.title,
        },
      },
    });
  };

  const handleOpenThread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    void Haptics.selectionAsync();
    selectDetail({
      name: "Thread",
      params: {
        environmentId: String(environmentId),
        threadId: String(threadId),
      },
    });
  };

  const handleSettleInactive = () => {
    const targets = inactiveSettleableThreads;
    if (targets.length === 0 || settlingInactive) return;
    const count = targets.length;
    Dialog.confirm({
      title: gt`${plural(
        { count },
        {
          one: part`Settle ${{ count }} inactive thread?`,
          other: part`Settle ${{ count }} inactive threads?`,
        },
      )}`,
      message: gt`Working, waiting, and snoozed threads will stay active.`,
      confirmText: gt({ context: "verb, confirms settling threads" })`Settle`,
      onConfirm: () => {
        setSettlingInactive(true);
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        void Promise.all(
          targets.map((thread) =>
            settleMutation({
              environmentId: thread.environmentId,
              input: { threadId: thread.id },
            }),
          ),
        )
          .then((results) => {
            const failed = results.filter((result) => result._tag === "Failure").length;
            if (failed > 0) {
              Dialog.alert(
                gt`Could not settle all threads`,
                gt`${plural(
                  { count: failed },
                  {
                    one: part`${{ count: failed }} thread could not be settled.`,
                    other: part`${{ count: failed }} threads could not be settled.`,
                  },
                )}`,
              );
            }
          })
          .finally(() => {
            setSettlingInactive(false);
          });
      },
    });
  };

  const handleToggleCollapse = () => {
    void Haptics.selectionAsync();
    if (isTemporaryFolder) {
      toggleTemporaryProjectFolder(folderKey);
    } else {
      toggleProjectFolder(folderKey);
    }
  };

  const statusParts: string[] = [
    gt`${plural(
      { count: projectSummary.totalThreads },
      {
        one: part`${{ count: projectSummary.totalThreads }} thread`,
        other: part`${{ count: projectSummary.totalThreads }} threads`,
      },
    )}`,
  ];
  if (projectSummary.statusCounts.working > 0) {
    statusParts.push(gt`${{ count: projectSummary.statusCounts.working }} working`);
  }
  if (projectSummary.statusCounts.waiting > 0) {
    statusParts.push(gt`${{ count: projectSummary.statusCounts.waiting }} waiting`);
  }
  if (projectSummary.statusCounts.active > 0) {
    statusParts.push(gt`${{ count: projectSummary.statusCounts.active }} active`);
  }
  if (projectSummary.statusCounts.settled > 0) {
    statusParts.push(gt`${{ count: projectSummary.statusCounts.settled }} settled`);
  }
  const statusSummaryLine = statusParts.join(" · ");

  const topModel = projectSummary.byModel[0] ?? null;
  const topModelName = topModel
    ? topModel.isUnknown
      ? gt`Unknown model`
      : topModel.displayName
    : gt({ context: "no top model available yet" })`None`;
  const otherModelsCount = Math.max(0, projectSummary.byModel.length - 1);
  const topModelSubline =
    topModel === null
      ? loadProgress.loading
        ? gt`Loading models…`
        : gt`No usage yet`
      : otherModelsCount > 0
        ? gt`${{ percent: Math.round(topModel.tokenShare * 100) }}% share · +${{ count: otherModelsCount }} more`
        : gt`${{ percent: Math.round(topModel.tokenShare * 100) }}% share`;

  const workspacePaths = useMemo(() => {
    const unique = new Set<string>();
    for (const project of memberProjects) {
      if (project.workspaceRoot.trim().length > 0) unique.add(project.workspaceRoot.trim());
    }
    return [...unique];
  }, [memberProjects]);

  const connectedEnvironmentLabels = useMemo(
    () => environmentIds.map((id) => environmentLabelsById.get(id) ?? String(id)),
    [environmentIds, environmentLabelsById],
  );

  const sampledTotal = fetchTargets.length;
  const totalThreadsTileSubline = loadProgress.loading
    ? gt`Loading ${{ loaded: loadProgress.completed }}/${{ total: sampledTotal }}…`
    : gt`${{ measured: projectSummary.measuredThreads }}/${{ total: sampledTotal }} threads`;

  const displayTitle = isTemporaryFolder ? gt`Temporary Chats` : title;

  return (
    <SheetGlassRoot>
      <SheetHeader
        title={gt({ context: "sheet title for project management and usage" })`Project`}
        onClose={() => navigation.goBack()}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-4 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 20 }}
        >
          {/* Project Header & KPI Card */}
          <ProjectGlassCard className="gap-4 p-4">
            <View className="flex-row items-center gap-3">
              <View
                className="size-11 items-center justify-center rounded-2xl"
                style={{
                  borderCurve: "continuous",
                  backgroundColor: isTemporaryFolder
                    ? isDark
                      ? "rgba(148, 163, 184, 0.16)"
                      : "rgba(100, 116, 139, 0.12)"
                    : isDark
                      ? "rgba(251, 191, 36, 0.16)"
                      : "rgba(217, 119, 6, 0.12)",
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: isTemporaryFolder
                    ? isDark
                      ? "rgba(148, 163, 184, 0.28)"
                      : "rgba(100, 116, 139, 0.22)"
                    : isDark
                      ? "rgba(251, 191, 36, 0.30)"
                      : "rgba(217, 119, 6, 0.24)",
                }}
              >
                {isTemporaryFolder ? (
                  <SymbolView
                    name="eye.slash"
                    size={20}
                    tintColorClassName="accent-foreground-secondary"
                    type="monochrome"
                  />
                ) : representativeProject ? (
                  <ProjectFavicon
                    environmentId={representativeProject.environmentId}
                    faviconPath={representativeProject.faviconPath}
                    projectIcon={representativeProject.projectIcon}
                    size={24}
                    projectTitle={representativeProject.title}
                    workspaceRoot={representativeProject.workspaceRoot}
                    fallbackProjects={groupIconFallbacks(memberProjects, representativeProject)}
                  />
                ) : (
                  <SymbolView
                    name="folder.fill"
                    size={20}
                    tintColorClassName="accent-adaptive-amber-700-300"
                    type="monochrome"
                  />
                )}
              </View>

              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-lg font-t3-bold text-foreground" numberOfLines={1}>
                  {displayTitle}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {statusSummaryLine}
                </Text>
              </View>

              {projectSummary.estimatedCostUsd !== null ? (
                <View
                  className="shrink-0 rounded-full px-2.5 py-1"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(52, 211, 153, 0.16)"
                      : "rgba(5, 150, 105, 0.12)",
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: isDark ? "rgba(52, 211, 153, 0.32)" : "rgba(5, 150, 105, 0.28)",
                  }}
                >
                  <Text className="text-xs font-t3-semibold tabular-nums text-adaptive-emerald-700-300">
                    {`~${formatUsd(projectSummary.estimatedCostUsd, locale)}`}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Live Progress / Coverage Row */}
            {sampledTotal > 0 ? (
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-row items-center gap-2">
                  {loadProgress.loading ? (
                    <AppActivityIndicator size="small" />
                  ) : (
                    <SymbolView
                      name="chart.bar.xaxis"
                      size={13}
                      tintColorClassName="accent-adaptive-emerald-700-300"
                      type="monochrome"
                    />
                  )}
                  <Text className="text-xs font-t3-medium tabular-nums text-foreground-secondary">
                    {loadProgress.loading
                      ? gt`Loading usage ${{ loaded: loadProgress.completed }}/${{ total: loadProgress.total }}…`
                      : projectThreads.length > sampledTotal
                        ? gt`${{ measured: projectSummary.measuredThreads }}/${{ sampled: sampledTotal }} recent threads measured (${{ all: projectThreads.length }} total)`
                        : gt`${{ measured: projectSummary.measuredThreads }}/${{ total: sampledTotal }} threads measured`}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* 2-Column KPI Tiles */}
            <View className="flex-row gap-2.5">
              <ProjectStatTile
                label={gt`Total tokens`}
                value={gt`${{ tokens: formatTokens(projectSummary.totalTokens, locale) }} tok`}
                subline={totalThreadsTileSubline}
                isDark={isDark}
              />
              <ProjectStatTile
                label={gt`Top model`}
                value={topModelName}
                subline={topModelSubline}
                isDark={isDark}
              />
            </View>
          </ProjectGlassCard>

          {/* Top Threads Card */}
          {projectSummary.topThreads.length > 0 ? (
            <ProjectGlassCard className="overflow-hidden">
              <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-3">
                <Text className="text-sm font-t3-semibold text-foreground">
                  <T>Top threads</T>
                </Text>
                <Text className="text-xs text-foreground-muted">
                  <T>By tokens</T>
                </Text>
              </View>
              {projectSummary.topThreads.map((row, index) => {
                const isLast = index === projectSummary.topThreads.length - 1;
                const turnsText = gt`${plural(
                  { count: row.measuredTurns },
                  {
                    one: part`${{ count: row.measuredTurns }} turn`,
                    other: part`${{ count: row.measuredTurns }} turns`,
                  },
                )}`;
                const subtitle = row.primaryModelName
                  ? `${row.primaryModelName} · ${turnsText}`
                  : turnsText;
                return (
                  <RowPressable
                    key={scopedThreadKey(row.environmentId, row.threadId)}
                    accessibilityRole="button"
                    accessibilityLabel={row.title}
                    onPress={() => handleOpenThread(row.environmentId, row.threadId)}
                    className={cn(
                      "flex-row items-center gap-3 px-4 py-3 active:opacity-65",
                      !isLast && "border-b border-border-subtle",
                    )}
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
                        {row.title}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {subtitle}
                      </Text>
                    </View>
                    <View className="items-end gap-0.5">
                      <Text className="text-sm font-t3-bold tabular-nums text-foreground">
                        {formatTokens(row.totalTokens, locale)}
                      </Text>
                      {row.estimatedCostUsd !== null ? (
                        <Text className="text-xs font-t3-medium tabular-nums text-adaptive-emerald-700-300">
                          {`~${formatUsd(row.estimatedCostUsd, locale)}`}
                        </Text>
                      ) : null}
                    </View>
                    <SymbolView
                      name="chevron.right"
                      size={12}
                      tintColorClassName="accent-foreground-tertiary"
                      type="monochrome"
                    />
                  </RowPressable>
                );
              })}
            </ProjectGlassCard>
          ) : null}

          {/* By Model Breakdown Card */}
          {projectSummary.byModel.length > 0 ? (
            <ProjectGlassCard className="overflow-hidden">
              <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-3">
                <Text className="text-sm font-t3-semibold text-foreground">
                  <T>By model</T>
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {gt`${plural(
                    { count: projectSummary.byModel.length },
                    {
                      one: part`${{ count: projectSummary.byModel.length }} model`,
                      other: part`${{ count: projectSummary.byModel.length }} models`,
                    },
                  )}`}
                </Text>
              </View>
              {projectSummary.byModel.map((row, index) => {
                const isLast = index === projectSummary.byModel.length - 1;
                const modelTitle = row.isUnknown ? gt`Unknown model` : row.displayName;
                return (
                  <View
                    key={row.modelKey}
                    className={cn(
                      "flex-row items-center gap-3 px-4 py-3",
                      !isLast && "border-b border-border-subtle",
                    )}
                  >
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
                        {modelTitle}
                      </Text>
                      <Text
                        className="text-xs tabular-nums text-foreground-muted"
                        numberOfLines={1}
                      >
                        {gt`${{ share: formatPercent(row.tokenShare, 0, locale) }} · ${{ turns: row.turns }} turns`}
                      </Text>
                    </View>
                    <View className="items-end gap-0.5">
                      <Text className="text-sm font-t3-bold tabular-nums text-foreground">
                        {formatTokens(row.totalTokens, locale)}
                      </Text>
                      {row.estimatedCostUsd !== null ? (
                        <Text className="text-xs font-t3-medium tabular-nums text-adaptive-emerald-700-300">
                          {`~${formatUsd(row.estimatedCostUsd, locale)}`}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </ProjectGlassCard>
          ) : null}

          {/* Project Management Actions Card */}
          <ProjectGlassCard className="overflow-hidden">
            <View className="border-b border-border-subtle px-4 py-3">
              <Text className="text-sm font-t3-semibold text-foreground">
                <T>Actions</T>
              </Text>
            </View>

            <ListActionRow
              icon="plus.bubble"
              label={isTemporaryFolder ? gt`New temporary chat` : gt`New chat`}
              disabled={targetNewChatProject === null}
              onPress={handleNewChat}
            />
            {!isTemporaryFolder && representativeProject !== null ? (
              <>
                <View className="border-t border-border-subtle" />
                <ListActionRow
                  icon="robot"
                  label={gt`Agent Board`}
                  description={gt`Multi-agent discussion and collaborative review`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    navigation.dispatch(
                      StackActions.replace("AgentBoard", {
                        environmentId: String(representativeProject.environmentId),
                        projectId: String(representativeProject.id),
                      }),
                    );
                  }}
                />
              </>
            ) : null}
            <View className="border-t border-border-subtle" />

            <ListActionRow
              icon="checkmark.circle"
              label={
                inactiveSettleableThreads.length > 0
                  ? gt`Settle inactive threads (${{ count: inactiveSettleableThreads.length }})`
                  : gt`Settle inactive threads`
              }
              description={
                inactiveSettleableThreads.length === 0
                  ? gt`No idle unsettled threads in this project`
                  : undefined
              }
              disabled={inactiveSettleableThreads.length === 0}
              loading={settlingInactive}
              onPress={handleSettleInactive}
            />
            <View className="border-t border-border-subtle" />

            <ListActionRow
              icon={isCollapsed ? "chevron.down" : "chevron.up"}
              label={isCollapsed ? gt`Expand folder` : gt`Collapse folder`}
              onPress={handleToggleCollapse}
            />

            {isTemporaryFolder && deletableTemporaryThreads.length > 0 ? (
              <>
                <View className="border-t border-border-subtle" />
                <ListActionRow
                  icon="trash"
                  tone="danger"
                  label={gt`Delete all temporary chats (${{ count: deletableTemporaryThreads.length }})`}
                  onPress={() => {
                    threadListActions.confirmDeleteThreads(deletableTemporaryThreads, () => {
                      navigation.goBack();
                    });
                  }}
                />
              </>
            ) : null}
          </ProjectGlassCard>

          {/* Workspace Path & Connected Environments Metadata Card */}
          {workspacePaths.length > 0 || connectedEnvironmentLabels.length > 0 ? (
            <ProjectGlassCard className="gap-3 p-4">
              {workspacePaths.length > 0 ? (
                <View className="gap-1.5">
                  <Text className="text-xs font-t3-semibold text-foreground-muted">
                    <T>Workspace</T>
                  </Text>
                  {workspacePaths.map((workspacePath) => (
                    <Pressable
                      key={workspacePath}
                      accessibilityRole="button"
                      accessibilityLabel={gt`Copy workspace path`}
                      onPress={() => copyTextWithHaptic(workspacePath)}
                      className="flex-row items-center gap-2 active:opacity-65"
                    >
                      <SymbolView
                        name="folder"
                        size={13}
                        tintColorClassName="accent-foreground-muted"
                        type="monochrome"
                      />
                      <Text
                        className="min-w-0 flex-1 text-xs text-foreground-secondary"
                        numberOfLines={2}
                      >
                        {workspacePath}
                      </Text>
                      <SymbolView
                        name="doc.on.doc"
                        size={12}
                        tintColorClassName="accent-foreground-tertiary"
                        type="monochrome"
                      />
                    </Pressable>
                  ))}
                </View>
              ) : null}

              {connectedEnvironmentLabels.length > 0 ? (
                <View className="gap-1.5">
                  <Text className="text-xs font-t3-semibold text-foreground-muted">
                    {gt`${plural(
                      { count: connectedEnvironmentLabels.length },
                      {
                        one: part`Environment`,
                        other: part`Environments`,
                      },
                    )}`}
                  </Text>
                  <View className="flex-row flex-wrap gap-1.5">
                    {connectedEnvironmentLabels.map((label) => (
                      <View
                        key={label}
                        className="flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
                        style={{
                          backgroundColor: isDark
                            ? "rgba(255, 255, 255, 0.08)"
                            : "rgba(15, 23, 42, 0.06)",
                        }}
                      >
                        <SymbolView
                          name="desktopcomputer"
                          size={11}
                          tintColorClassName="accent-foreground-secondary"
                          type="monochrome"
                        />
                        <Text className="text-xs font-t3-medium text-foreground-secondary">
                          {label}
                        </Text>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </ProjectGlassCard>
          ) : null}
        </ScrollView>
      </ScreenContent>
    </SheetGlassRoot>
  );
}
