import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import {
  createListedThreadGroupsCache,
  createThreadGroupDestinationsCache,
} from "@t3tools/client-runtime/state/thread-groups";
import {
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  threadGroupHeadingPermissions,
} from "@t3tools/client-runtime/state/thread-list";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useActiveNewTask } from "../../state/active-new-task";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { useAndroidFloatingTabs } from "../settings/appearance/AppearancePreferencesProvider";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { threadSearchMatchKey } from "@t3tools/client-runtime/state/thread-search";
import {
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import type { OpenThread } from "../home/HostPressurePill";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { THREAD_LIST_ROW_LAYOUT } from "./threadListAnimations";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { use, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { FLOATING_TABS } from "../layout/workspace/floating-workspace-tabs";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useBarInset } from "../../components/ui/useBarInset";
import { emitManualConnectionWakeup } from "../../connection/platform";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import { useProjects } from "../../state/entities";
import {
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../../state/threads";
import { useThreadListShelfPreferences } from "./use-thread-list-shelf-preferences";
import { isTemporaryChatProject, isTemporaryChatScope } from "./temporaryChat";
import { ensureTemporaryChatProject } from "./temporaryChatProvisioning";
import { useThreadListNow } from "./use-thread-list-now";
import { usePendingThreadOrder } from "../../state/thread-order";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { DEFAULT_THREAD_ROW_PERMISSIONS } from "../../state/thread-row-permissions";
import {
  useLaunchingThreads,
  usePendingNewTasks,
  type PendingNewTask,
} from "../../state/use-pending-new-tasks";
import { useQueuedThreadKeys } from "../../state/use-thread-outbox";
import { useWorkspaceState } from "../../state/workspace";
import {
  createThreadPrefetchViewport,
  usePrewarmVisibleThreads,
} from "../../state/use-prewarm-visible-threads";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import {
  useThreadListProjectFolders,
  useThreadList,
  useThreadListSnoozePresets,
} from "./useThreadList";
import { useSidebarRowThreadKey } from "./useSidebarRowThreadKey";
import { ThreadJumpHintBadge } from "../keyboard/ThreadJumpHintBadge";
import { useThreadJumpShortcuts } from "../keyboard/threadKeyboardShortcuts";
import { requestThreadMessageJump } from "@t3tools/client-runtime/thread-message-jump";
import { useThreadListSearchMatches } from "./useThreadListSearchMatches";
import { useHomeListOptions } from "../home/home-list-options";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import {
  buildHomeListFilterMenuItems,
  homeListFilterEnvironments,
} from "../home/home-list-filter-menu";
import {
  buildHomeAgentFilterOptions,
  matchesPendingTaskHomeAgentFilter,
  matchesThreadHomeAgentFilter,
  resolveHomeAgentFilterLabel,
} from "../home/homeAgentFilter";
import {
  buildHomeProjectScopes,
  homeProjectDisplayNamesByKey,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
  type HomeProjectScope,
} from "../home/homeThreadList";
import { createSwipeRowActivation } from "../home/swipe-row-activation";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { usePendingTaskListActions } from "../home/usePendingTaskListActions";
import { useThreadListActions } from "../home/useThreadListActions";
import { useFabScroll } from "../home/FabScrollContext";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { WorkspaceSidebarColumn } from "../layout/workspace/WorkspaceSidebarColumn";
import { useThreadRowLayout, useThreadSwipes } from "./thread-row-layout";
import {
  renderThreadListProjectFolderRow,
  ThreadListGroupHeader,
  ThreadListPendingRow,
  ThreadListPinnedHeader,
  ThreadListRow,
  ThreadListSettledShelfHeader,
  ThreadListShowMoreRow,
  ThreadListSnoozedShelfHeader,
  ThreadListWorkingShelfHeader,
} from "./thread-list-items";
import { useThreadRowProviderInstanceResolver } from "./thread-provider-instance";
import type { ThreadPrPresentation } from "../../state/thread-pr-presentation";
import { ThreadPrDemandProvider } from "../../state/thread-pr-demand";
import { showMoreOlderSettled } from "../../state/olderSettledShelf";
import { isThreadListRowItem, threadListRowsAreEqual, type ThreadListRowItem } from "./threadList";
import {
  insertThreadListShelfSpacer,
  ThreadListShelfSpacer,
  useThreadListShelfAnchor,
  type ThreadListShelfSpacerItem,
} from "./thread-list-shelf-anchor";
import { useThreadListScrollAnchor } from "./thread-list-scroll-anchor";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { RecentSearchList } from "../home/RecentSearchList";
import { useRememberThreadSearch } from "../home/useThreadSearchHistory";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { mobilePreferencesAtom } from "../../state/preferences";
import { HomeThreebotDock } from "../threebot/HomeThreebotDock";
import { filterHomeThreebotItems, hydrateCachedThreebotBots } from "../threebot/threebotModel";
import { useThreebotStoreState } from "../threebot/threebotStore";
import { useThreadListSelection } from "./ThreadListSelectionBar";

type SidebarListItem =
  | ThreadListRowItem
  | ThreadListShelfSpacerItem
  | {
      readonly type: "list-show-more";
      readonly key: string;
      readonly hiddenCount: number;
      readonly state?: "loading" | "failed";
    };

interface ThreadNavigationSidebarProps {
  readonly width: number;
  readonly visible: boolean;
  readonly selectedThreadKey: string | null;
  readonly onStartNewTask?: () => void;
  readonly onOpenAgentBoard?: () => void;
  readonly onOpenWorkflows?: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenEnvironmentSettings: () => void;
  readonly onNewThreadOnBranch: (thread: EnvironmentThreadShell) => void;
  readonly onNewThreadInProject: (project: EnvironmentProject) => void;
  readonly onNewThreadInGroup: (group: ThreadGroup, projectRef: ScopedProjectRef) => void;
  readonly onOpenPendingTask: (pendingTask: PendingNewTask) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSelectThread: (thread: EnvironmentThreadShell) => void;
  /** Opens a thread by id, such as one named in a warning whose shell is not loaded. */
  readonly onOpenThread: OpenThread;
  readonly onOpenThreadPullRequests: (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => void;
  readonly onRequestVisibility: () => void;
  readonly searchQuery: string;
}

export function ThreadNavigationSidebar(props: ThreadNavigationSidebarProps) {
  return (
    <ThreadPrDemandProvider visible={props.visible}>
      <WorkspaceSidebarColumn width={props.width}>
        <ThreadNavigationSidebarPane {...props} />
      </WorkspaceSidebarColumn>
    </ThreadPrDemandProvider>
  );
}

function ThreadNavigationSidebarPane(props: ThreadNavigationSidebarProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const rememberSearch = useRememberThreadSearch();
  const [searchActive, setSearchActive] = useState(false);
  const [refreshingSidebar, setRefreshingSidebar] = useState(false);
  const handleRefreshSidebar = () => {
    setRefreshingSidebar(true);
    emitManualConnectionWakeup();
    setTimeout(() => setRefreshingSidebar(false), 450);
  };
  const rowLayout = useThreadRowLayout();
  const threadSwipes = useThreadSwipes();
  const messages = useMessages();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const glassHeaderTopInset = useGlassHeaderTopInset();

  const insets = useSafeAreaInsets();
  const barInset = useBarInset();
  const { fabSize } = useAndroidControlSizing();
  const workspace = useWorkspaceTabControls();
  const listRef = useRef<LegendListRef>(null);
  const rawProjects = useProjects();
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const searching = props.searchQuery.trim().length > 0;
  // The workspace keeps a hidden sidebar mounted. Search results read live rows, so the held
  // list is off screen and catches up meanwhile.
  useThreadListOnScreen(tabActive && props.visible && !searching);
  const rawThreads = useAtomValueWhileVisible(
    searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
    tabActive,
  );
  const preferencesResult = useAtomValueWhileVisible(mobilePreferencesAtom, tabActive);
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
  const { threads, projects } = useMemo(
    () =>
      filterHomeThreebotItems({
        threads: rawThreads,
        projects: rawProjects,
        bots: knownThreebotBots,
      }),
    [knownThreebotBots, rawProjects, rawThreads],
  );
  const [prefetchViewport] = useState(createThreadPrefetchViewport);
  usePrewarmVisibleThreads(threads, props.visible, { viewport: prefetchViewport });
  const visiblePrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the sidebar visible-range settle timer on unmount
  useEffect(() => () => clearTimeout(visiblePrefetchTimerRef.current), []);
  const selectedThreadKey = useSidebarRowThreadKey(props.selectedThreadKey);
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const environmentLabelsById = useSavedEnvironmentLabels();
  const openSwipeableRef = useRef<SwipeableMethods | null>(null);
  const sidebarScrollGesture = useNativeGesture();
  const threadListActions = useThreadListActions();
  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    unsettleThread,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
  } = threadListActions;
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const sidebarVisible = tabActive && props.visible;
  const pendingTasks = usePendingNewTasks(sidebarVisible);
  const launchingThreads = useLaunchingThreads(threads, sidebarVisible);
  const activeNewTask = useActiveNewTask();
  const queuedThreadKeys = useQueuedThreadKeys();
  const selectDetail = useSelectWorkspaceDetail();
  const { confirmDeletePendingTask } = usePendingTaskListActions((params) =>
    selectDetail({ name: "Thread", params }),
  );
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const environments = homeListFilterEnvironments(
    workspaceEnvironments,
    listEnvironments.machineByEnvironmentId,
  );
  const availableEnvironmentIds = new Set(
    environments.map((environment) => environment.environmentId),
  );
  const { options, setSelectedEnvironmentId, setSelectedProjectKey, setSelectedAgentKey } =
    useHomeListOptions(availableEnvironmentIds);
  const {
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    snoozePresetsByEnvironmentId,
    pinningEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
    titleRegenerationEnvironmentIds,
  } = listEnvironments;
  const rowPermissionsByEnvironmentId = useAtomValue(threadRowPermissionsAtom);
  const searchEnvironmentIds =
    options.selectedEnvironmentId === null
      ? workspaceEnvironments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId)
      : workspaceEnvironments.some(
            (environment) =>
              environment.environmentId === options.selectedEnvironmentId &&
              environment.connectionState === "connected",
          )
        ? [options.selectedEnvironmentId]
        : [];
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects,
          environmentId: options.selectedEnvironmentId,
          projectGroupingMode: options.projectGroupingMode,
        },
        messages,
      ),
    [projects, options.selectedEnvironmentId, options.projectGroupingMode, messages],
  );
  const temporaryScopeCount = projectScopes.filter(isTemporaryChatScope).length;
  const formatProjectScopeLabel = (scope: HomeProjectScope) => {
    if (!isTemporaryChatScope(scope)) return scope.title;
    const base = gt`Temporary Chats`;
    if (temporaryScopeCount <= 1) return base;
    const environmentLabel = environmentLabelsById.get(scope.representative.environmentId);
    return environmentLabel ? `${base} · ${environmentLabel}` : base;
  };
  const projectFilterOptions = pickableProjectGroups(
    sortHomeProjectScopes({
      scopes: projectScopes,
      threads,
      pendingTasks: [],
      projectSortOrder: "updated_at",
    }),
  ).map((scope) => ({
    key: scope.key,
    label: formatProjectScopeLabel(scope),
  }));
  const projectIconFallbacksByKey = useMemo(
    () => homeProjectIconFallbacksByKey(projectScopes),
    [projectScopes],
  );
  const projectDisplayNameByKey = useMemo(
    () => homeProjectDisplayNamesByKey(projects, projectScopes),
    [projects, projectScopes],
  );
  const selectedProjectScope = resolveHomeProjectFilterScope(projectScopes, projects, options);
  const selectedAgentKey = options.selectedAgentKey;
  const agentFilterOptions = useMemo(
    () =>
      buildHomeAgentFilterOptions({
        threads: launchingThreads,
        pendingTasks,
        environmentId: options.selectedEnvironmentId,
        projectRefs: selectedProjectScope?.projectRefs ?? null,
        providersByEnvironmentId,
      }),
    [
      launchingThreads,
      options.selectedEnvironmentId,
      pendingTasks,
      providersByEnvironmentId,
      selectedProjectScope,
    ],
  );
  const selectedAgentLabel = resolveHomeAgentFilterLabel(selectedAgentKey, agentFilterOptions);
  // This map reaches LegendList's extraData, which re-renders every row whenever it changes
  // identity; the hook keeps it stable.
  const {
    search: threadSearch,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    environmentLabelById: searchEnvironmentLabelById,
  } = useThreadListSearchMatches({
    threads,
    projects,
    projectDisplayNameByKey,
    environmentLabelsById,
    environmentIds: searchEnvironmentIds,
    projectRefs: selectedProjectScope?.projectRefs ?? null,
    query: props.searchQuery,
    selectedThreadKey,
  });
  const selectedProjectKey = selectedProjectScope?.key ?? null;
  const projectByKey = useMemo(() => {
    const map = new Map<string, EnvironmentProject>();
    for (const project of projects) {
      map.set(scopedProjectKey(project.environmentId, project.id), project);
    }
    return map;
  }, [projects]);

  const [noticeClearance, setNoticeClearance] = useState(0);
  const [settledVisibleCount, setSettledVisibleCount] = useState(THREAD_LIST_SETTLED_INITIAL_COUNT);
  const listActive = tabActive && props.visible;
  const settledResetKey = `${options.selectedEnvironmentId ?? "all"}:${selectedProjectKey ?? "all"}:${selectedAgentKey ?? "all"}:${props.searchQuery.trim()}`;
  const [lastSettledResetKey, setLastSettledResetKey] = useState(settledResetKey);
  const resetSelection = lastSettledResetKey !== settledResetKey;
  if (resetSelection) {
    setLastSettledResetKey(settledResetKey);
    setSettledVisibleCount(THREAD_LIST_SETTLED_INITIAL_COUNT);
  }
  const effectiveSelection =
    (resetSelection || !listActive) && selection.active ? exitThreadSelection() : selection;
  if (effectiveSelection !== selection) {
    setSelection(effectiveSelection);
  }
  const showMoreSettled = () =>
    setSettledVisibleCount((count) => count + THREAD_LIST_SETTLED_PAGE_COUNT);
  const {
    loaded: shelfPreferencesLoaded,
    pinnedSectionCollapsed,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    projectFoldersEnabled,
    collapsedProjectFolderKeys,
    expandedTemporaryFolderKeys,
    toggledGroupKeys,
    togglePinnedSection,
    toggleThreadGroup,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
    toggleProjectFolders,
    toggleProjectFolder,
    toggleTemporaryProjectFolder,
  } = useThreadListShelfPreferences();
  const [readListedThreadGroups] = useState(createListedThreadGroupsCache);
  const listedThreadGroups = readListedThreadGroups(launchingThreads);
  const filteredLaunchingThreads = useMemo(
    () =>
      selectedAgentKey === null
        ? launchingThreads
        : launchingThreads.filter((thread) =>
            matchesThreadHomeAgentFilter(
              thread,
              selectedAgentKey,
              providersByEnvironmentId.get(thread.environmentId),
            ),
          ),
    [launchingThreads, providersByEnvironmentId, selectedAgentKey],
  );
  const filteredPendingTasks = useMemo(
    () =>
      selectedAgentKey === null
        ? pendingTasks
        : pendingTasks.filter((task) =>
            matchesPendingTaskHomeAgentFilter(
              task,
              selectedAgentKey,
              providersByEnvironmentId.get(task.environmentId),
            ),
          ),
    [pendingTasks, providersByEnvironmentId, selectedAgentKey],
  );
  const {
    projectFolders,
    scopeByKey: folderScopeByKey,
    preferredProjectKey: preferredFolderProjectKey,
    toggleShowAll: toggleProjectFolderShowAll,
    resolveNewThreadProject,
  } = useThreadListProjectFolders({
    enabled: projectFoldersEnabled,
    projectScopes,
    threads: filteredLaunchingThreads,
    filterScope: selectedProjectScope,
    collapsedKeys: collapsedProjectFolderKeys,
    expandedTemporaryFolderKeys,
    selectedThreadKey,
  });
  const handleToggleProjectFolder = (folderKey: string) => {
    const scope = folderScopeByKey.get(folderKey);
    if (isTemporaryChatScope(scope)) {
      if (selectedProjectScope?.key === folderKey) return;
      toggleTemporaryProjectFolder(folderKey);
    } else {
      toggleProjectFolder(folderKey);
    }
  };
  const deletableTemporaryThreadsByFolderKey = useMemo(() => {
    const map = new Map<string, ReadonlyArray<EnvironmentThreadShell>>();
    if (!projectFoldersEnabled) return map;
    for (const [folderKey, scope] of folderScopeByKey) {
      if (!isTemporaryChatScope(scope)) continue;
      const projectKeys = new Set(
        scope.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
      );
      const matching = filteredLaunchingThreads.filter(
        (thread) =>
          thread.archivedAt === null &&
          projectKeys.has(scopedProjectKey(thread.environmentId, thread.projectId)) &&
          rowPermissionsByEnvironmentId.get(thread.environmentId)?.canOperateThread === true,
      );
      if (matching.length > 0) {
        map.set(folderKey, matching);
      }
    }
    return map;
  }, [
    filteredLaunchingThreads,
    folderScopeByKey,
    projectFoldersEnabled,
    rowPermissionsByEnvironmentId,
  ]);
  const now = useThreadListNow(threads);
  const [readGroupDestinations] = useState(createThreadGroupDestinationsCache);
  const groupDestinationsOf = readGroupDestinations({
    threads: threads,
    projectLabel: (projectRef) => {
      const key = scopedProjectKey(projectRef.environmentId, projectRef.projectId);
      const project = projectByKey.get(key);
      return project &&
        project.archivedAt == null &&
        environments.some(
          (environment) =>
            environment.environmentId === projectRef.environmentId &&
            environment.connectionState === "connected",
        ) &&
        rowPermissionsByEnvironmentId.get(projectRef.environmentId)?.canGroupThreads === true
        ? (projectDisplayNameByKey.get(key) ?? project.title)
        : null;
    },
    environmentLabel: (environmentId) => environmentLabelsById.get(environmentId) ?? null,
  });
  const {
    locale: snoozeMenuLocale,
    minute: snoozePresetMinute,
    presetsByEnvironment: resolvedSnoozePresets,
  } = useThreadListSnoozePresets(snoozePresetsByEnvironmentId, now);
  const resolveProviderInstance = useThreadRowProviderInstanceResolver(providersByEnvironmentId);
  const pendingOrder = usePendingThreadOrder();
  const {
    layout: threadListLayout,
    items: threadListItems,
    contentOnlyThreadKeys,
    olderSettledShelf,
    olderSettledFailed,
  } = useThreadList({
    threads: filteredLaunchingThreads,
    pendingTasks: filteredPendingTasks,
    environmentId: options.selectedEnvironmentId,
    projectRefs: selectedProjectScope === null ? null : selectedProjectScope.projectRefs,
    searchQuery: props.searchQuery,
    searchMatches: threadSearchMatchByKey,
    projectTitleByKey: searchProjectTitleByKey,
    ...(searchEnvironmentLabelById === undefined
      ? {}
      : { environmentLabelById: searchEnvironmentLabelById }),
    settlementEnvironmentIds,
    pinReorderEnvironmentIds,
    activeReorderEnvironmentIds,
    queuedThreadKeys,
    settledLimit: settledVisibleCount,
    now,
    pendingOrder,
    shelfPreferencesLoaded,
    pinnedCollapsed: pinnedSectionCollapsed,
    workingShelfEnabled,
    workingShelfExpanded,
    projectFolders,
    snoozedShelfExpanded,
    settledShelfExpanded,
    selectedThreadKey,
    toggledGroupKeys,
  });
  const visibleThreads = threadListItems.flatMap((item) =>
    item.type === "list-thread" ? [item.item.thread] : [],
  );
  const { selectionMode, selectedThreadKeys, startSelection, toggleSelection, selectionBar } =
    useThreadListSelection({
      selection: effectiveSelection,
      onSelectionChange: setSelection,
      visibleThreads,
      active: listActive,
      now,
      listEnvironments,
      rowPermissionsByEnvironmentId,
      resolvedSnoozePresets,
      queuedThreadKeys,
      actions: threadListActions,
      onBeforeEnterSelection: () => openSwipeableRef.current?.close(),
    });
  const baseListItems: readonly Exclude<SidebarListItem, ThreadListShelfSpacerItem>[] =
    settledShelfExpanded && threadListLayout.hiddenSettledCount > 0
      ? [
          ...threadListItems,
          {
            type: "list-show-more",
            key: "list-show-more",
            hiddenCount: threadListLayout.hiddenSettledCount,
            ...(olderSettledShelf.loading
              ? { state: "loading" as const }
              : olderSettledFailed
                ? { state: "failed" as const }
                : {}),
          },
        ]
      : threadListItems;
  const listItems: readonly SidebarListItem[] = insertThreadListShelfSpacer(baseListItems);
  const iosListPaddingBottom = Math.max(noticeClearance, Math.max(insets.bottom, 16) + 16);
  const androidListPaddingBottom = Math.max(
    // The list ends this inset above the bottom the notice measures from.
    noticeClearance - insets.bottom,
    floatingTabsEnabled
      ? (workspace?.bottomClearance ??
          insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize) - insets.bottom
      : 16,
  );
  const shelfAnchor = useThreadListShelfAnchor({
    listRef,
    listMounted: Platform.OS === "ios" || listItems.length > 0,
    estimatedItemSize: 64,
    nativeTopInset: Platform.OS === "ios" ? barInset : 0,
    paddingBottom: Platform.OS === "ios" ? iosListPaddingBottom : androidListPaddingBottom,
    hasShelves: listItems !== baseListItems,
  });
  const { bindContainer, maintainVisibleContentPosition } = useThreadListScrollAnchor(
    listItems,
    tabActive &&
      props.visible &&
      !searching &&
      pendingOrder === null &&
      activeNewTask === null &&
      shelfPreferencesLoaded,
    options.selectedEnvironmentId,
    selectedProjectKey,
    () => listRef.current?.getState(),
  );

  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current !== methods) {
      openSwipeableRef.current?.close();
      openSwipeableRef.current = methods;
    }
  };
  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeableRef.current === methods) {
      openSwipeableRef.current = null;
    }
  };
  // Destructure callback props; capturing all props would invalidate these row-closing handlers on unrelated changes.
  const { onSelectThread, onOpenThreadPullRequests, onNewThreadInProject, searchQuery } = props;
  const handleNewThreadInProject = (project: EnvironmentProject) => {
    if (isTemporaryChatProject(project)) {
      void ensureTemporaryChatProject(project.environmentId).catch(() => undefined);
    }
    onNewThreadInProject(project);
  };
  // A row listed for a message match opens the thread at that message, by
  // tap or by shortcut.
  const handleSelectThread = (thread: EnvironmentThreadShell) => {
    const key = threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const messageId = contentOnlyThreadKeys.has(key)
      ? threadSearchMatchByKey.get(key)?.messageId
      : undefined;
    if (messageId) {
      requestThreadMessageJump(scopedThreadKey(thread.environmentId, thread.id), messageId);
    }
    rememberSearch(searchQuery);
    onSelectThread(thread);
    openSwipeableRef.current?.close();
  };
  const handleOpenThreadPullRequests = (
    thread: EnvironmentThreadShell,
    pr: ThreadPrPresentation,
  ) => {
    onOpenThreadPullRequests(thread, pr);
    openSwipeableRef.current?.close();
  };
  const handleScrollBeginDrag = () => {
    openSwipeableRef.current?.close();
    prefetchViewport.setPaused(true);
  };
  const onFabScroll = useFabScroll();
  const autoShowMoreSettledRef = useRef<{ resetKey: string; count: number }>({
    resetKey: "",
    count: 0,
  });
  const [swipeRowActivation] = useState(createSwipeRowActivation);
  const reportVisibleSidebarRows = (rows: ReadonlyArray<SidebarListItem>) => {
    const state = listRef.current?.getState();
    if (state === undefined || !(state.end >= 0)) return;
    swipeRowActivation.activate(
      rows.slice(Math.max(0, state.start - 2), state.end + 3).map((row) => row.key),
    );
    const visibleKeys: string[] = [];
    for (const row of rows.slice(Math.max(0, state.start), state.end + 1)) {
      if (row.type === "list-thread") {
        visibleKeys.push(scopedThreadKey(row.item.thread.environmentId, row.item.thread.id));
      }
    }
    prefetchViewport.setVisibleThreadKeys(visibleKeys);
  };
  const trackListTouches = (event: GestureResponderEvent, started: boolean) => {
    const { changedTouches, touches } = event.nativeEvent;
    swipeRowActivation.trackTouches(
      started ? changedTouches.map((touch) => String(touch.identifier)) : [],
      touches.map((touch) => String(touch.identifier)),
    );
  };
  const handleSidebarScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onFabScroll?.(event);
    clearTimeout(visiblePrefetchTimerRef.current);
    visiblePrefetchTimerRef.current = setTimeout(
      () => reportVisibleSidebarRows(listRef.current?.getState().data ?? []),
      200,
    );
    if (autoShowMoreSettledRef.current.resetKey !== settledResetKey) {
      autoShowMoreSettledRef.current = { resetKey: settledResetKey, count: 0 };
    }
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceFromBottom = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    if (
      settledShelfExpanded &&
      threadListLayout.hiddenSettledCount > 0 &&
      !olderSettledShelf.loading &&
      !olderSettledFailed &&
      layoutMeasurement.height > 0 &&
      distanceFromBottom <= Math.max(layoutMeasurement.height * 1.25, 640) &&
      autoShowMoreSettledRef.current.count !== settledVisibleCount
    ) {
      autoShowMoreSettledRef.current = { resetKey: settledResetKey, count: settledVisibleCount };
      showMoreSettled();
    }
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: handleSidebarScroll,
    onScrollBeginDrag: handleScrollBeginDrag,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses background prefetch while scrolling and updates visible sidebar rows when settled
  useEffect(() => {
    prefetchViewport.setPaused(!swipeEnabled);
    if (swipeEnabled) reportVisibleSidebarRows(listItems);
  }, [listItems, prefetchViewport, reportVisibleSidebarRows, swipeEnabled]);
  const jumpHintByKey = useThreadJumpShortcuts(
    threadListItems,
    listActive,
    handleSelectThread,
    props.onOpenPendingTask,
  );
  // Recycle equality needs project/search data for titles and favicons; keep reorder support on items and the snooze minute in rows to limit updates.
  const listExtraData = {
    jumpHintByKey,
    snoozeMenuLocale,
    activeNewTask,
    selectedThreadKey: selectedThreadKey ?? "",
    selectionMode,
    selectedThreadKeys,
    preferredFolderProjectKey,
    folderScopeByKey,
    temporaryScopeCount,
    deletableTemporaryThreadsByFolderKey,
    projectByKey,
    projectIconFallbacksByKey,
    projectDisplayNameByKey,
    environmentLabelsById,
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    pinningEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    titleRegenerationEnvironmentIds,
    snoozePresetsByEnvironmentId,
    rowPermissionsByEnvironmentId,
    threadSearchMatchByKey,
    rowLayout,
    threadSwipes,
    listedThreadGroups,
  };
  const sidebarItemsAreEqual = (previous: SidebarListItem, item: SidebarListItem): boolean => {
    if (previous.type === "list-shelf-spacer" && item.type === "list-shelf-spacer") {
      return true;
    }
    if (isThreadListRowItem(previous) && isThreadListRowItem(item)) {
      return threadListRowsAreEqual(previous, item);
    }
    if (previous.type === "list-show-more" && item.type === "list-show-more") {
      return previous.hiddenCount === item.hiddenCount && previous.state === item.state;
    }
    return false;
  };
  const renderListItem = ({ item }: { readonly item: SidebarListItem }) => {
    // Pending rows place their own hint, below the section divider they may start with.
    const jumpHint = item.type === "list-pending" ? undefined : jumpHintByKey?.get(item.key);
    // Always a fragment, so the hint coming and going never remounts the row under it.
    return (
      <>
        {renderListRow(item)}
        {jumpHint ? <ThreadJumpHintBadge label={jumpHint} /> : null}
      </>
    );
  };
  const renderListRow = (item: SidebarListItem) => {
    switch (item.type) {
      case "list-shelf-spacer":
        return <ThreadListShelfSpacer store={shelfAnchor.store} />;
      case "list-pending": {
        const pendingScopeKey = scopedProjectKey(
          item.pendingTask.environmentId,
          item.pendingTask.projectId,
        );
        return (
          <ThreadListPendingRow
            pendingTask={item.pendingTask}
            rowLayout={rowLayout}
            selected={
              activeNewTask?.pendingKey === item.pendingTask.key ||
              (item.pendingTask.kind === "pending" &&
                scopedThreadKey(
                  item.pendingTask.environmentId,
                  item.pendingTask.message.threadId,
                ) === selectedThreadKey)
            }
            project={projectByKey.get(pendingScopeKey) ?? null}
            projectDisplayName={projectDisplayNameByKey.get(pendingScopeKey) ?? null}
            projectIconFallbacks={projectIconFallbacksByKey.get(pendingScopeKey)}
            environmentLabel={
              environmentLabelsById.size > 1
                ? (environmentLabelsById.get(item.pendingTask.environmentId) ?? null)
                : null
            }
            environmentMachine={machineByEnvironmentId.get(item.pendingTask.environmentId)}
            pane="sidebar"
            showPendingDivider={item.showPendingDivider}
            jumpHint={jumpHintByKey?.get(item.key)}
            onSelectPendingTask={props.onOpenPendingTask}
            onDeletePendingTask={confirmDeletePendingTask}
            fullSwipeWidth={props.width - 20}
            onSwipeableClose={handleSwipeableClose}
            onSwipeableWillOpen={handleSwipeableWillOpen}
            simultaneousSwipeGesture={sidebarScrollGesture}
          />
        );
      }
      case "list-thread": {
        const thread = item.item.thread;
        const threadKey = scopedThreadKey(thread.environmentId, thread.id);
        const searchMatchKey = threadSearchMatchKey({
          environmentId: thread.environmentId,
          threadId: thread.id,
        });
        // Only rows listed for their messages show one and open at it.
        const searchMatch = contentOnlyThreadKeys.has(searchMatchKey)
          ? threadSearchMatchByKey.get(searchMatchKey)
          : undefined;
        const scopeKey = scopedProjectKey(thread.environmentId, thread.projectId);
        const rowPermissions =
          rowPermissionsByEnvironmentId.get(thread.environmentId) ?? DEFAULT_THREAD_ROW_PERMISSIONS;
        return (
          <ThreadListRow
            threadSwipes={threadSwipes}
            rowLayout={rowLayout}
            selectionMode={selectionMode}
            multiSelected={selectedThreadKeys.has(threadKey)}
            onStartMultiSelect={startSelection}
            onToggleMultiSelect={toggleSelection}
            onNewThreadOnBranch={props.onNewThreadOnBranch}
            thread={thread}
            variant={item.item.variant}
            outline={item.item.outline}
            groupEnd={item.item.groupEnd}
            groupActive={item.item.groupActive}
            canGroupThreads={rowPermissions.canGroupThreads}
            threadGroups={listedThreadGroups}
            hasQueuedMessages={item.hasQueuedMessages}
            snoozed={item.item.snoozed}
            pinned={item.item.pinned}
            wokeAt={item.item.wokeAt}
            snoozePresetMinute={snoozePresetMinute}
            resolvedSnoozePresets={resolvedSnoozePresets.get(thread.environmentId)}
            snoozeWakeLabelText={item.snoozeWakeLabelText}
            timeLabel={item.timeLabel}
            project={projectByKey.get(scopeKey) ?? null}
            projectDisplayName={projectDisplayNameByKey.get(scopeKey) ?? null}
            projectIconFallbacks={projectIconFallbacksByKey.get(scopeKey)}
            providerInstance={resolveProviderInstance(thread)}
            providers={providersByEnvironmentId.get(thread.environmentId)}
            environmentLabel={
              environmentLabelsById.size > 1
                ? (environmentLabelsById.get(thread.environmentId) ?? null)
                : null
            }
            environmentMachine={machineByEnvironmentId.get(thread.environmentId)}
            searchMatch={searchMatch}
            // Only rows that show the query get it, so a new one does not render the others.
            searchQuery={searchMatch ? threadSearch.query : ""}
            pane="sidebar"
            selected={
              !activeNewTask &&
              scopedThreadKey(thread.environmentId, thread.id) === selectedThreadKey
            }
            fullSwipeWidth={props.width - 20}
            onSelectThread={handleSelectThread}
            onOpenThreadPullRequests={handleOpenThreadPullRequests}
            onDeleteThread={confirmDeleteThread}
            onArchiveThread={archiveThread}
            onRenameThread={renameThread}
            onRegenerateThreadTitle={regenerateThreadTitle}
            titleRegenerationSupported={titleRegenerationEnvironmentIds.has(thread.environmentId)}
            canOperateThread={rowPermissions.canOperateThread}
            triageOnly={rowPermissions.triageOnly}
            canShareWithGuest={rowPermissions.canShareWithGuest}
            canMoveThreads={rowPermissions.canMoveThreads}
            settlementSupported={settlementEnvironmentIds.has(thread.environmentId)}
            onSettleThread={settleThread}
            snoozeSupported={snoozeEnvironmentIds.has(thread.environmentId)}
            snoozePresets={snoozePresetsByEnvironmentId.get(thread.environmentId)}
            pinningSupported={pinningEnvironmentIds.has(thread.environmentId)}
            autoSettleOptOutSupported={autoSettleOptOutEnvironmentIds.has(thread.environmentId)}
            reorderSupported={item.reorderSupported}
            canMoveUp={item.canMoveUp}
            canMoveDown={item.canMoveDown}
            onSnoozeThread={snoozeThread}
            onUnsnoozeThread={unsnoozeThread}
            onUnsettleThread={unsettleThread}
            onPinThread={pinThread}
            onUnpinThread={unpinThread}
            onSetThreadAutoSettle={setThreadAutoSettle}
            onMoveThread={moveThread}
            onSwipeableClose={handleSwipeableClose}
            onSwipeableWillOpen={handleSwipeableWillOpen}
            simultaneousSwipeGesture={sidebarScrollGesture}
          />
        );
      }
      case "list-pinned-header":
        return (
          <ThreadListPinnedHeader
            count={item.count}
            collapsed={item.collapsed}
            dot={item.dot}
            disabled={item.disabled}
            onToggle={togglePinnedSection}
            pane="sidebar"
          />
        );
      case "list-group":
        return (
          <ThreadListGroupHeader
            heading={item.heading}
            sharedWakeLabelText={item.sharedWakeLabelText}
            {...threadGroupHeadingPermissions({
              heading: item.heading,
              canOperate: (id) => rowPermissionsByEnvironmentId.get(id)?.canOperateThread === true,
              canTriage: (id) => {
                const permissions = rowPermissionsByEnvironmentId.get(id);
                return permissions?.canOperateThread === true || permissions?.triageOnly === true;
              },
              pinningEnvironmentIds,
              settlementEnvironmentIds,
              snoozeEnvironmentIds,
            })}
            snoozePresets={resolvedSnoozePresets.get(item.heading.environmentIds[0]!)}
            snoozePresetSettings={snoozePresetsByEnvironmentId.get(item.heading.environmentIds[0]!)}
            actions={threadListActions}
            newThreadDestinations={groupDestinationsOf(item.heading.group.id)}
            onNewThreadInGroup={props.onNewThreadInGroup}
            onToggle={toggleThreadGroup}
            pane="sidebar"
          />
        );
      case "list-project-folder":
      case "list-project-folder-more": {
        const folderScope =
          item.type === "list-project-folder" ? folderScopeByKey.get(item.folderKey) : undefined;
        const folderTitleOverride =
          folderScope && isTemporaryChatScope(folderScope)
            ? formatProjectScopeLabel(folderScope)
            : undefined;
        const temporaryThreads =
          item.type === "list-project-folder"
            ? deletableTemporaryThreadsByFolderKey.get(item.folderKey)
            : undefined;
        return renderThreadListProjectFolderRow({
          item,
          scopeByKey: folderScopeByKey,
          folderTitleOverride,
          resolveNewThreadProject: (scope) =>
            resolveNewThreadProject(
              scope,
              (id) => rowPermissionsByEnvironmentId.get(id)?.canOperateThread ?? false,
            ),
          onNewThreadInProject: handleNewThreadInProject,
          onDeleteAllInFolder:
            temporaryThreads && temporaryThreads.length > 0
              ? () => threadListActions.confirmDeleteThreads(temporaryThreads)
              : undefined,
          onToggle: handleToggleProjectFolder,
          onLongPress: (scope) => {
            navigation.navigate("ProjectManage", {
              folderKey: scope.key,
              title: formatProjectScopeLabel(scope),
              environmentIds: [...new Set(scope.projectRefs.map((ref) => ref.environmentId))],
              projectRefs: scope.projectRefs.map((ref) => ({
                environmentId: ref.environmentId,
                projectId: ref.projectId,
              })),
            });
          },
          onToggleShowAll: toggleProjectFolderShowAll,
          pane: "sidebar",
        });
      }
      case "list-working-shelf":
        return (
          <ThreadListWorkingShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={toggleWorkingShelf}
            pane="sidebar"
          />
        );
      case "list-snoozed-shelf":
        return (
          <ThreadListSnoozedShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={toggleSnoozedShelf}
            pane="sidebar"
          />
        );
      case "list-settled-shelf":
        return (
          <ThreadListSettledShelfHeader
            count={item.count}
            disabled={item.disabled}
            expanded={item.expanded}
            onToggle={toggleSettledShelf}
            pane="sidebar"
          />
        );
      case "list-show-more":
        return (
          <ThreadListShowMoreRow
            pane="sidebar"
            hiddenCount={item.hiddenCount}
            {...(item.state === undefined ? {} : { state: item.state })}
            onPress={() =>
              showMoreOlderSettled(olderSettledShelf, olderSettledFailed, showMoreSettled)
            }
          />
        );
    }
  };
  const header = (
    <WorkspaceListHeader
      accessibilityLabel={gt`${{ appName: "trine" }}, Threads`}
      onOpenEnvironments={props.onOpenEnvironmentSettings}
      onOpenSettings={props.onOpenSettings}
      onStartNewTask={props.onStartNewTask}
      search={{
        value: props.searchQuery,
        onChangeText: props.onSearchQueryChange,
        onActiveChange: setSearchActive,
        placeholder: gt({ context: "search field placeholder" })`Search`,
        accessibilityLabel: gt`Search threads`,
      }}
      filter={{
        customized:
          options.selectedEnvironmentId !== null ||
          selectedProjectKey !== null ||
          selectedAgentKey !== null,
        items: [
          ...buildHomeListFilterMenuItems(
            {
              environments,
              projects: projectFilterOptions,
              agents: agentFilterOptions,
              selectedEnvironmentId: options.selectedEnvironmentId,
              selectedProjectKey,
              selectedAgentKey,
              groupByProject: projectFoldersEnabled,
              onEnvironmentChange: setSelectedEnvironmentId,
              onProjectChange: setSelectedProjectKey,
              onAgentChange: setSelectedAgentKey,
              onToggleGroupByProject: toggleProjectFolders,
              ...(props.onOpenAgentBoard ? { onOpenAgentBoard: props.onOpenAgentBoard } : {}),
              ...(visibleThreads.length > 0 && !selectionMode
                ? { onSelectThreads: () => startSelection() }
                : {}),
            },
            messages,
          ),
          ...(props.onOpenWorkflows
            ? [
                {
                  id: "open-workflows-board",
                  title: gt`Workflows`,
                  icon: "square.grid.2x2" as const,
                  onPress: props.onOpenWorkflows,
                },
              ]
            : []),
          ...(projects.length > 0
            ? [
                {
                  id: "magic-compose-projects",
                  title: gt`New thread in project`,
                  icon: "square.and.pencil" as const,
                  items: projects.slice(0, 8).map((project) => ({
                    id: `magic-compose:${project.environmentId}:${project.id}`,
                    title: project.title,
                    icon: "folder" as const,
                    onPress: () => props.onNewThreadInProject(project),
                  })),
                },
              ]
            : []),
        ],
      }}
      sidebar={{
        width: props.width,
        visible: props.visible,
        onRequestVisibility: props.onRequestVisibility,
      }}
    />
  );
  const showAddEnvironment =
    !catalogState.isLoadingConnections &&
    !catalogState.hasReadyEnvironment &&
    !catalogState.hasConnectingEnvironment;
  const listEmpty = (
    <View>
      <Text
        className={
          Platform.OS === "android"
            ? "px-4 py-4 text-center text-sm text-drawer-foreground-muted"
            : "px-2 py-4 text-sm text-drawer-foreground-muted"
        }
      >
        {catalogState.isLoadingConnections
          ? gt`Loading threads…`
          : showAddEnvironment
            ? gt`No environments connected`
            : props.searchQuery.trim().length > 0
              ? threadSearch.isPending
                ? gt`Searching thread messages…`
                : threadSearch.failed
                  ? gt`Couldn't search thread messages`
                  : gt`No matching threads`
              : selectedAgentLabel !== null
                ? gt`No threads for ${{ agent: selectedAgentLabel }}`
                : selectedProjectScope !== null
                  ? gt`No threads in ${{
                      project: formatProjectScopeLabel(selectedProjectScope),
                    }}`
                  : gt`No threads yet`}
      </Text>
      {showAddEnvironment ? (
        <View className={Platform.OS === "android" ? "self-center" : "px-2"}>
          <Button
            tone="primary"
            size="compact"
            icon="plus"
            label={gt`Add environment`}
            onPress={props.onOpenEnvironmentSettings}
          />
        </View>
      ) : null}
    </View>
  );

  const recentSearchesOverlay = (
    <RecentSearchList
      active={searchActive && !searching}
      onSelect={props.onSearchQueryChange}
      surface="drawer"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerStyle={{
        paddingTop: (Platform.OS === "android" ? glassHeaderTopInset : 0) + 6,
        paddingBottom: Platform.OS === "ios" ? iosListPaddingBottom : androidListPaddingBottom,
      }}
    />
  );

  useHardwareKeyboardCommand(["previousThread", "nextThread"], (command) => {
    if (!props.visible || visibleThreads.length === 0) return false;
    const currentIndex = visibleThreads.findIndex(
      (thread) => scopedThreadKey(thread.environmentId, thread.id) === props.selectedThreadKey,
    );
    const delta = command === "previousThread" ? -1 : 1;
    const nextIndex =
      currentIndex < 0
        ? command === "previousThread"
          ? visibleThreads.length - 1
          : 0
        : Math.max(0, Math.min(visibleThreads.length - 1, currentIndex + delta));
    const target = visibleThreads[nextIndex];
    if (!target) return false;
    props.onSelectThread(target);
    return true;
  });

  const floatingCompanionOverlay = (
    <HomeThreebotDock
      visible={sidebarVisible && !searching && !searchActive && !selectionMode}
      topOffset={(Platform.OS === "android" ? glassHeaderTopInset : barInset) + 5}
      rightOffset={Platform.OS === "android" ? 14 : 12}
      bottomClearance={
        (Platform.OS === "ios" ? iosListPaddingBottom : androidListPaddingBottom + insets.bottom) +
        12
      }
      defaultSize={56}
      containerWidth={props.width > 0 ? props.width : undefined}
    />
  );

  if (Platform.OS === "ios") {
    return (
      <>
        {header}
        <View ref={bindContainer} className="flex-1">
          <SwipeableScrollGateProvider enabled={swipeEnabled} activation={swipeRowActivation}>
            <GestureDetector gesture={sidebarScrollGesture}>
              <AnimatedLegendList
                ref={listRef}
                onLayout={shelfAnchor.sync}
                onLoad={() => {
                  shelfAnchor.sync();
                  reportVisibleSidebarRows(listItems);
                }}
                onTouchStart={(event) => trackListTouches(event, true)}
                onTouchEnd={(event) => trackListTouches(event, false)}
                onTouchCancel={(event) => trackListTouches(event, false)}
                renderScrollComponent={NativeScrollView}
                itemLayoutAnimation={sidebarVisible ? THREAD_LIST_ROW_LAYOUT : undefined}
                data={listItems}
                drawDistance={500}
                estimatedItemSize={64}
                maintainVisibleContentPosition={maintainVisibleContentPosition}
                extraData={listExtraData}
                getItemType={(item) =>
                  item.type === "list-thread" ? `list-thread:${item.item.variant}` : item.type
                }
                itemsAreEqual={sidebarItemsAreEqual}
                keyExtractor={(item) => item.key}
                renderItem={renderListItem}
                automaticallyAdjustsScrollIndicatorInsets
                // The column lays the list under its bar, glass or solid; UIKit insets it past both.
                contentInsetAdjustmentBehavior="automatic"
                contentContainerStyle={[
                  styles.threadListContent,
                  {
                    paddingBottom: iosListPaddingBottom,
                    paddingTop: 6,
                  },
                ]}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                recycleItems
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                style={styles.threadList}
                refreshControl={
                  <RefreshControl refreshing={refreshingSidebar} onRefresh={handleRefreshSidebar} />
                }
                ListEmptyComponent={listEmpty}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
          {floatingCompanionOverlay}
          {recentSearchesOverlay}
          <ThreadUndoNotice
            visible={props.visible}
            onOpenThread={props.onOpenThread}
            onClearanceChange={setNoticeClearance}
            selectionBar={selectionBar}
          />
        </View>
      </>
    );
  }

  // Android: the bar floats over transparent glass backdrop.
  return (
    <View testID="thread-navigation-sidebar" className="flex-1 bg-transparent">
      <View
        ref={bindContainer}
        className="flex-1"
        style={{
          marginHorizontal: 4,
          paddingBottom: insets.bottom,
        }}
      >
        {listItems.length === 0 ? (
          <View
            className="flex-1 items-center justify-center px-3"
            style={{ paddingTop: glassHeaderTopInset }}
          >
            <GlassSurface
              tuningGroup="containers"
              backdropChannel="wallpaper"
              cornerRadius={26}
              blurRadius={16}
              refraction={0.18}
              className="items-center px-5 py-6"
            >
              {listEmpty}
            </GlassSurface>
          </View>
        ) : (
          <SwipeableScrollGateProvider enabled={swipeEnabled} activation={swipeRowActivation}>
            <GestureDetector gesture={sidebarScrollGesture}>
              {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- The Android sidebar has no native header to register with. */}
              <AnimatedLegendList
                ref={listRef}
                onLayout={shelfAnchor.sync}
                onLoad={() => {
                  shelfAnchor.sync();
                  reportVisibleSidebarRows(listItems);
                }}
                onTouchStart={(event) => trackListTouches(event, true)}
                onTouchEnd={(event) => trackListTouches(event, false)}
                onTouchCancel={(event) => trackListTouches(event, false)}
                itemLayoutAnimation={sidebarVisible ? THREAD_LIST_ROW_LAYOUT : undefined}
                data={listItems}
                drawDistance={260}
                estimatedItemSize={64}
                maintainVisibleContentPosition={maintainVisibleContentPosition}
                extraData={listExtraData}
                getItemType={(item) =>
                  item.type === "list-thread" ? `list-thread:${item.item.variant}` : item.type
                }
                itemsAreEqual={sidebarItemsAreEqual}
                keyExtractor={(item) => item.key}
                renderItem={renderListItem}
                contentContainerStyle={{
                  paddingBottom: androidListPaddingBottom,
                  paddingTop: glassHeaderTopInset + 6,
                }}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                recycleItems
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                style={styles.threadList}
                refreshControl={
                  <RefreshControl refreshing={refreshingSidebar} onRefresh={handleRefreshSidebar} />
                }
                ListEmptyComponent={listEmpty}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
        )}
        {recentSearchesOverlay}
      </View>
      {floatingCompanionOverlay}
      {header}
      <ThreadUndoNotice
        visible={props.visible}
        onOpenThread={props.onOpenThread}
        onClearanceChange={setNoticeClearance}
        selectionBar={selectionBar}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  threadList: {
    flex: 1,
  },
  threadListContent: {
    paddingHorizontal: 8,
  },
});
