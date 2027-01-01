import * as Atom from "effect/reactivity/Atom";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import { uuidv4 } from "../../lib/uuid";
import { use, useEffect } from "react";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useMemo, useState } from "react";
import { Platform } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import {
  enterThreadSelection,
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import { useRememberThreadSearch } from "./useThreadSearchHistory";

import { emitManualConnectionWakeup } from "../../connection/platform";
import { readNewThreadProject } from "../../state/new-thread-project";
import {
  buildPendingNewTasks,
  isQueuedCreationSending,
  type ThreadOutboxSendGate,
} from "../../state/pending-new-tasks-model";
import {
  pendingThreadCreationOutcomesAtom,
  withLaunchingThreads,
} from "../../state/pending-thread-creation";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { environmentSession, sessionHasScope } from "../../state/session";
import { threadOutboxManager } from "../../state/thread-outbox";
import { flattenQueuedThreadMessages } from "../../state/thread-outbox-model";
import {
  environmentThreadShells,
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../../state/threads";
import { newTaskComposerDraftsAtom } from "../../state/use-composer-drafts";
import {
  editingQueuedMessageIdsAtom,
  retryingQueuedMessageIdsAtom,
  threadOutboxShellStatusesAtom,
} from "../../state/use-thread-outbox";
import {
  createThreadPrefetchViewport,
  usePrewarmVisibleThreads,
} from "../../state/use-prewarm-visible-threads";
import { workspaceConnections, workspaceStateAtom } from "../../state/workspace";
import {
  useRemoteConnections,
  useSavedEnvironmentLabels,
} from "../../state/use-remote-environment-registry";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { reviewPrompt } from "../app-store/reviewPrompt";
import { HomeScreen } from "./HomeScreen";
import { useHomeListOptions } from "./home-list-options";
import {
  runWhenHomeCovered,
  useAtomValueWhileVisible,
  useHomeRouteVisible,
} from "./home-route-visibility";
import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";
import { buildHomeAgentFilterOptions } from "./homeAgentFilter";
import { isTemporaryChatProject, isTemporaryChatScope } from "../threads/temporaryChat";
import { ensureTemporaryChatProject } from "../threads/temporaryChatProvisioning";
import { useThreadListShelfPreferences } from "../threads/use-thread-list-shelf-preferences";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom } from "../../state/preferences";
import { filterHomeThreebotItems, hydrateCachedThreebotBots } from "../threebot/threebotModel";
import { useThreebotStoreState } from "../threebot/threebotStore";

const homePendingOutboxAtom = Atom.make((get) => {
  const connected = get(workspaceConnections.environmentsAtom).flatMap((environment) =>
    environment.connectionState === "connected" ? [environment.environmentId] : [],
  );
  const sendGate: ThreadOutboxSendGate = {
    connectedEnvironmentIds: new Set(connected),
    operableEnvironmentIds: new Set(
      connected.filter((environmentId) =>
        sessionHasScope(
          get(environmentSession.sessionStateAtom(environmentId)),
          AuthOrchestrationOperateScope,
        ),
      ),
    ),
    shellStatuses: get(threadOutboxShellStatusesAtom),
    retryingMessageIds: get(retryingQueuedMessageIdsAtom),
    heldMessageIds: get(editingQueuedMessageIdsAtom),
  };
  return {
    queuedMessagesByThreadKey: get(threadOutboxManager.queuedMessagesByThreadKeyAtom),
    drafts: get(newTaskComposerDraftsAtom),
    outcomes: get(pendingThreadCreationOutcomesAtom),
    hiddenThreadKeys: get(environmentThreadShells.hiddenThreadKeysAtom),
    sendGate,
  };
}).pipe(Atom.withLabel("mobile:home:pending-outbox"));

export function HomeRouteScreen() {
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout } = useAdaptiveWorkspaceLayout();
  if (layout.usesSplitView && !nativePrimaryColumn) {
    return <HomeEmptyDetailRouteScreen />;
  }
  return <HomeListRouteScreen hasNativePrimaryColumn={Boolean(nativePrimaryColumn)} />;
}

function HomeEmptyDetailRouteScreen() {
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const navigation = useNavigation();
  const visible = useHomeRouteVisible();
  const catalogState = useAtomValueWhileVisible(workspaceStateAtom, visible);
  return (
    <WorkspaceListEmptyDetail
      hasConnections={catalogState.hasConnections}
      onAddConnection={() => navigation.navigate("SettingsEnvironmentNew")}
      onStartNewTask={startNewTask}
    />
  );
}

function HomeListRouteScreen(props: { readonly hasNativePrimaryColumn: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const { hasNativePrimaryColumn } = props;
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  // Stop rebuilding the thread list and workspace metadata while Thread covers Home.
  const visible = useHomeRouteVisible();
  const rawProjects = useAtomValueWhileVisible(environmentProjects.projectsAtom, visible);
  const preferencesResult = useAtomValueWhileVisible(mobilePreferencesAtom, visible);
  const threebotStore = useThreebotStoreState();
  const knownThreebotBots = useMemo(() => {
    const cached = AsyncResult.isSuccess(preferencesResult)
      ? hydrateCachedThreebotBots(preferencesResult.value.threebotGateway?.cachedBots)
      : [];
    if (threebotStore.bots.length === 0) return cached;
    if (cached.length === 0) return threebotStore.bots;
    const bySlug = new Map(cached.map((bot) => [bot.slug, bot]));
    for (const bot of threebotStore.bots) bySlug.set(bot.slug, bot);
    return [...bySlug.values()];
  }, [preferencesResult, threebotStore.bots]);
  // Split views keep the thread open beside the list, so nothing marks the end of reading it.
  const listAlone = visible && !layout.usesSplitView;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the store for its rating sheet when a finished thread closes, and drops the ask if the list is covered first
  useEffect(() => (listAlone ? reviewPrompt.threadListShown() : undefined), [listAlone]);
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const [androidSearchActive, setAndroidSearchActive] = useState(false);
  const searchQuery =
    Platform.OS === "android" ? primarySidebarSearchQuery : (threadsTab?.query ?? localSearchQuery);
  const searchActive =
    Platform.OS === "android"
      ? threadsTab !== undefined
        ? threadsTab.searchMode !== "resting"
        : androidSearchActive
      : threadsTab?.searchMode === "active";
  // From the query, not its setters, which the native search bar and recents bypass. Results
  // read live rows, so the held list is off screen and catches up meanwhile.
  const searching = searchQuery.trim().length > 0;
  useThreadListOnScreen(visible && !searching && (!layout.usesSplitView || hasNativePrimaryColumn));
  const rawThreads = useAtomValueWhileVisible(
    searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
    visible,
  );
  const pendingOutbox = useAtomValueWhileVisible(homePendingOutboxAtom, visible);
  const rawLaunchedThreads = useMemo(() => {
    const launches = [
      ...flattenQueuedThreadMessages(pendingOutbox.queuedMessagesByThreadKey).filter((message) =>
        isQueuedCreationSending(message, pendingOutbox.sendGate),
      ),
      ...Object.values(pendingOutbox.outcomes).flatMap((outcome) =>
        outcome.kind === "delivered" ? [outcome.message] : [],
      ),
    ];
    return withLaunchingThreads(
      {
        threads: rawThreads,
        launches,
        hiddenThreadKeys: pendingOutbox.hiddenThreadKeys,
      },
      m,
    );
  }, [m, pendingOutbox, rawThreads]);
  const { threads, projects } = useMemo(
    () =>
      filterHomeThreebotItems({
        threads: rawLaunchedThreads,
        projects: rawProjects,
        bots: knownThreebotBots,
      }),
    [knownThreebotBots, rawLaunchedThreads, rawProjects],
  );
  const [prefetchViewport] = useState(createThreadPrefetchViewport);
  usePrewarmVisibleThreads(threads, visible, { viewport: prefetchViewport });
  const workspaceEnvironments = useAtomValueWhileVisible(
    workspaceConnections.environmentsAtom,
    visible,
  );
  const catalogState = useAtomValueWhileVisible(workspaceStateAtom, visible);
  const { onReconnectEnvironment } = useRemoteConnections();
  const environmentLabelsById = useSavedEnvironmentLabels();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabControls();
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const [hasSelectableThreads, setHasSelectableThreads] = useState(false);
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  const rememberQuery = useRememberThreadSearch();
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    if (searchActive || searching) {
      dismissKeyboardSafely();
    }
    rememberQuery(searchQuery);
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    selectDetail({ name: "Thread", params });
  };
  const handleSelectThread = (thread: EnvironmentThreadShell) =>
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
  const handleNewThreadOnBranch = (thread: EnvironmentThreadShell) => {
    selectThreadRoute({
      draft: {
        requestId: uuidv4(),
        environmentId: String(thread.environmentId),
        projectId: String(thread.projectId),
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    });
  };

  const threadListActions = useThreadListActions();
  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
    unsettleThread,
  } = threadListActions;
  const pendingTasks = useMemo(() => {
    const queuedMessages = flattenQueuedThreadMessages(
      pendingOutbox.queuedMessagesByThreadKey,
    ).filter((message) => !pendingOutbox.hiddenThreadKeys.has(threadKey(message)));
    return buildPendingNewTasks(
      {
        queuedMessages,
        drafts: pendingOutbox.drafts,
        sendGate: pendingOutbox.sendGate,
      },
      m,
    );
  }, [m, pendingOutbox]);
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const threadListEnvironments = useAtomValueWhileVisible(threadListEnvironmentsAtom, visible);
  const machines = threadListEnvironments.machineByEnvironmentId;
  const environments = homeListFilterEnvironments(workspaceEnvironments, machines);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    setSelectedAgentKey,
  } = useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const selectedAgentKey = listOptions.selectedAgentKey;
  const { providersByEnvironmentId } = threadListEnvironments;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: selectedEnvironmentId,
          projectGroupingMode: listOptions.projectGroupingMode,
        },
        m,
      ),
    [listOptions.projectGroupingMode, projects, selectedEnvironmentId, m],
  );
  const temporaryScopeCount = useMemo(
    () => projectScopes.filter(isTemporaryChatScope).length,
    [projectScopes],
  );
  const projectFilterOptions = useMemo(
    () =>
      pickableProjectGroups(
        sortHomeProjectScopes({
          scopes: projectScopes,
          threads,
          pendingTasks: [],
          projectSortOrder: "updated_at",
        }),
      ).map((scope) => {
        if (!isTemporaryChatScope(scope)) {
          return { key: scope.key, label: scope.title };
        }
        const base = gt`Temporary Chats`;
        const environmentLabel =
          temporaryScopeCount > 1
            ? environmentLabelsById.get(scope.representative.environmentId)
            : undefined;
        return {
          key: scope.key,
          label: environmentLabel ? `${base} · ${environmentLabel}` : base,
        };
      }),
    [environmentLabelsById, gt, projectScopes, temporaryScopeCount, threads],
  );
  const selectedProjectScope = useMemo(
    () => resolveHomeProjectFilterScope(projectScopes, projects, listOptions),
    [listOptions, projectScopes, projects],
  );
  const selectedProjectKey = selectedProjectScope?.key ?? null;
  const selectedProjectRefs = selectedProjectScope?.projectRefs ?? null;
  const agentFilterOptions = useMemo(
    () =>
      buildHomeAgentFilterOptions({
        threads,
        pendingTasks,
        environmentId: selectedEnvironmentId,
        projectRefs: selectedProjectRefs,
        providersByEnvironmentId,
      }),
    [pendingTasks, providersByEnvironmentId, selectedEnvironmentId, selectedProjectRefs, threads],
  );
  const selectionResetKey = `${selectedEnvironmentId ?? "all"}:${selectedProjectKey ?? "all"}:${selectedAgentKey ?? "all"}:${searchQuery.trim()}`;
  const [lastSelectionResetKey, setLastSelectionResetKey] = useState(selectionResetKey);
  const resetSelection = lastSelectionResetKey !== selectionResetKey;
  if (resetSelection) {
    setLastSelectionResetKey(selectionResetKey);
  }
  const effectiveSelection =
    (resetSelection || !visible) && selection.active ? exitThreadSelection() : selection;
  if (effectiveSelection !== selection) {
    setSelection(effectiveSelection);
  }

  const { projectFoldersEnabled, toggleProjectFolders } = useThreadListShelfPreferences();
  const handleRefreshThreads = async () => {
    emitManualConnectionWakeup();
    for (const environment of workspaceEnvironments) {
      if (environment.isEnabled && environment.connectionState !== "connected") {
        onReconnectEnvironment(environment.environmentId);
      }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 450));
  };

  return (
    <>
      <WorkspaceListHeader
        accessibilityLabel={gt`${{ product: "trine" }}, ${{ title: gt`Threads` }}`}
        onOpenEnvironments={() => navigation.navigate("SettingsEnvironments")}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          onActiveChange: setAndroidSearchActive,
          placeholder: gt({ context: "search field placeholder" })`Search`,
          accessibilityLabel: gt`Search threads`,
        }}
        filter={{
          customized:
            selectedEnvironmentId !== null ||
            selectedProjectKey !== null ||
            selectedAgentKey !== null,
          items: buildHomeListFilterMenuItems(
            {
              environments,
              projects: projectFilterOptions,
              agents: agentFilterOptions,
              selectedEnvironmentId,
              selectedProjectKey,
              selectedAgentKey,
              groupByProject: projectFoldersEnabled,
              onEnvironmentChange: setSelectedEnvironmentId,
              onProjectChange: setSelectedProjectKey,
              onAgentChange: setSelectedAgentKey,
              onToggleGroupByProject: toggleProjectFolders,
              onOpenAgentBoard: () => {
                const scopedProject =
                  selectedProjectScope?.representative &&
                  !isTemporaryChatProject(selectedProjectScope.representative)
                    ? selectedProjectScope.representative
                    : null;
                const environmentId =
                  selectedEnvironmentId ?? scopedProject?.environmentId ?? undefined;
                const projectId =
                  scopedProject &&
                  (environmentId === undefined || scopedProject.environmentId === environmentId)
                    ? scopedProject.id
                    : undefined;
                navigation.dispatch(
                  StackActions.push("AgentBoard", {
                    ...(environmentId ? { environmentId: String(environmentId) } : {}),
                    ...(projectId ? { projectId: String(projectId) } : {}),
                  }),
                );
              },
              ...(hasSelectableThreads && !effectiveSelection.active
                ? { onSelectThreads: () => setSelection(enterThreadSelection()) }
                : {}),
            },
            m,
          ),
        }}
      />

      <HomeScreen
        agentFilterOptions={agentFilterOptions}
        bulkActions={threadListActions}
        catalogState={catalogState}
        environments={environments}
        onAddConnection={() => navigation.navigate("SettingsEnvironmentNew")}
        onArchiveThread={archiveThread}
        onDeleteThread={confirmDeleteThread}
        onSettleThread={settleThread}
        onSnoozeThread={snoozeThread}
        onUnsnoozeThread={unsnoozeThread}
        onUnsettleThread={unsettleThread}
        onPinThread={pinThread}
        onUnpinThread={unpinThread}
        onSetThreadAutoSettle={setThreadAutoSettle}
        onMoveThread={moveThread}
        onRenameThread={renameThread}
        onRegenerateThreadTitle={regenerateThreadTitle}
        onAgentChange={setSelectedAgentKey}
        onEnvironmentChange={setSelectedEnvironmentId}
        onProjectChange={setSelectedProjectKey}
        onOpenSettings={() => selectTab("settings")}
        onOpenThread={selectThreadRoute}
        onRefresh={handleRefreshThreads}
        onSearchQueryChange={setSearchQuery}
        onSelectThread={handleSelectThread}
        onSelectPendingTask={openPendingTask}
        onDeletePendingTask={confirmDeletePendingTask}
        onNewThreadOnBranch={handleNewThreadOnBranch}
        onNewThreadInGroup={(group, projectRef) =>
          selectThreadRoute({
            draft: {
              requestId: uuidv4(),
              environmentId: String(projectRef.environmentId),
              projectId: String(projectRef.projectId),
              group,
            },
          })
        }
        onNewThreadInProject={(folderProject) => {
          const project = readNewThreadProject(folderProject);
          if (isTemporaryChatProject(project)) {
            void ensureTemporaryChatProject(project.environmentId).catch(() => undefined);
          }
          selectThreadRoute({
            draft: {
              requestId: uuidv4(),
              environmentId: String(project.environmentId),
              projectId: String(project.id),
              title: project.title,
            },
          });
        }}
        onSelectionChange={setSelection}
        onHasSelectableThreadsChange={setHasSelectableThreads}
        onStartNewTask={startNewTask}
        pendingTasks={pendingTasks}
        prefetchViewport={prefetchViewport}
        projectGroupingMode={listOptions.projectGroupingMode}
        projects={projects}
        projectSortOrder={listOptions.projectSortOrder}
        searchActive={searchActive}
        searchQuery={searchQuery}
        selectedAgentKey={selectedAgentKey}
        selectedEnvironmentId={selectedEnvironmentId}
        selectedProjectKey={selectedProjectKey}
        selection={effectiveSelection}
        threads={threads}
        visible={visible}
      />
    </>
  );
}
