import { useGT, useMessages } from "gt-react-native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as Dialog from "../../components/ui/Dialog";
import {
  WorkspaceColumnsRendererContext,
  WorkspacePresentationHostContext,
  WorkspaceVisibleRouteContext,
} from "./workspace-presentation-context";
import {
  SplitHeaderAdjacentInspectorContext,
  SplitHeaderAdjacentSidebarContext,
  SplitHeaderSidebarFloatsContext,
  SplitHeaderSidebarSideContext,
} from "../../components/ui/splitHeaderCorners";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
  useTabletNavigationSide,
} from "../settings/appearance/AppearancePreferencesProvider";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AdaptiveWorkspaceContext,
  WorkspacePaneStateContext,
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
  type AdaptiveWorkspaceActions,
} from "./adaptive-workspace-context";
import { threadSelectionDeferral } from "./deferred-navigation";
import { uuidv4 } from "../../lib/uuid";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { SidebarProjectGroupingMode } from "@t3tools/contracts/settings";
import { useAtomValue } from "@effect/atom-react";
import {
  CommonActions,
  NavigationContext,
  NavigationRouteContext,
  useNavigation,
} from "@react-navigation/native";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { BackHandler, Platform, Pressable, useWindowDimensions, View } from "react-native";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import {
  constrainAuxiliaryPaneWidth,
  deriveFileInspectorPaneLayout,
  alignListPaneToHinge,
  deriveLayout,
  type VerticalHinge,
  deriveWorkspacePaneLayout,
  isPrimarySidebarPinned,
  isWorkspaceListPath,
  nativeInspectorColumnWidth,
} from "../../lib/layout";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import type { TabletPaneWidths, ThreadListFilters } from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { readNewThreadProject } from "../../state/new-thread-project";
import { environmentThreadShells } from "../../state/threads";
import { withKnownPullRequestSummary } from "../../state/use-thread-pr";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { workspaceConnections } from "../../state/workspace";
import {
  DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS,
  resolveMobileProjectGroupingSettings,
} from "../../state/project-grouping";
import {
  parseActiveThreadPath,
  useHardwareKeyboardCommand,
} from "../keyboard/hardwareKeyboardCommands";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useEnabledNavigationTabs } from "./workspace/navigation-tabs";
import { showsCompactAndroidFloatingTabs } from "./workspace/android-workspace-tabs";
import { floatingTabsMetrics } from "./workspace/floating-workspace-tabs";
import {
  AndroidWorkspaceNavigation,
  FloatingWorkspaceTabs,
  ANDROID_WORKSPACE_RAIL_WIDTH,
} from "./workspace/AndroidWorkspaceNavigation";
import {
  selectWorkspaceDetail,
  type WorkspaceDetail,
  type WorkspaceDetailSheet,
} from "./workspace/workspace-detail-selection";
import { startOpeningDetail } from "./workspace/useSelectWorkspaceDetail";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "./workspace/WorkspaceTabsContext";
import { HomeListOptionsProvider } from "../home/home-list-options";
import { buildHomeProjectScopes, resolveHomeProjectFilterScope } from "../home/homeThreadList";
import {
  newTaskDestination,
  newTaskFilteredProject,
  newTaskListEnvironmentId,
  resolveNewTaskScratchTarget,
} from "../threads/new-task-project-selection";
import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import { PaneContext } from "../../components/ui/Pane";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { WORKSPACE_PANE_SPRING, WORKSPACE_PANE_TIMING } from "./workspace-pane-animation";
import {
  clampResizedPaneWidth,
  readPersistedPaneWidth,
  resolveSidebarResizeBounds,
  tabletOrientationOf,
  updatePersistedPaneWidth,
} from "./tablet-pane-sizing";
import { WorkspaceInspectorPane } from "./workspace-inspector-pane";
import { WorkspaceInspectorSheet } from "./workspace-inspector-sheet";
import { WorkspacePaneDivider } from "./workspace-pane-divider";
import type { InspectorContent } from "./inspector-panes";
import {
  WorkspaceContentWidthContext,
  WorkspaceSettledContentWidthContext,
} from "./workspace-content-width";
import {
  NativeWorkspaceModeContext,
  NativeWorkspaceInspectorContext,
} from "../../native/v5-workspace-context";

import { useNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { AndroidHingeObserver } from "../../native/AndroidHingeObserver";
import { WindowHingeContext } from "../../native/window-hinge-context";
import {
  useAndroidWorkspaceActions,
  useAndroidWorkspaceRoot,
} from "./workspace/AndroidWorkspaceTabsProvider";
import { dispatchRootStackReset, rootStackState } from "../../lib/root-stack-reset";
import {
  currentWorkspaceSelections,
  markWorkspaceThreadReopened,
  workspaceSelectionCheck,
} from "./workspace/workspace-selection-store";
import {
  threadReopenedByTab,
  workspaceTabColumns,
  workspaceTabNavigationState,
} from "./workspace/workspace-tab-navigation";
import {
  workspaceHasSectionSidebar,
  workspaceTabOf,
  type WorkspaceTab,
} from "./workspace/workspace-tabs-state";
import { workspaceRoutesOf, workspaceTabRoutesOf } from "./workspace-overlay-routes";
import {
  AndroidSplitSettingsOverlay,
  SettingsWorkspaceLayout,
} from "../settings/SettingsWorkspaceLayout";
import { WorkspaceThreadSidebar } from "./workspace/WorkspaceThreadSidebar";

export { useAdaptiveWorkspaceLayout, useWorkspacePaneState };

/**
 * Shows these panes in the workspace's inspector while this screen is focused. Register on focus
 * events because frozen blurred screens may never clean up.
 */
export function Inspector(props: {
  readonly content: InspectorContent;
  /** Opens the column the first time this key registers while its route stays on the stack. */
  readonly revealKey?: string;
}) {
  const { registerWorkspaceInspector } = useAdaptiveWorkspaceLayout();
  const navigation = use(NavigationContext);
  const route = use(NavigationRouteContext);
  const visibleWorkspaceRoute = use(WorkspaceVisibleRouteContext);
  const content: InspectorContent = {
    ...props.content,
    resetKeys: [route?.key, ...(props.content.resetKeys ?? [])],
    panes: props.content.panes.map((pane) => ({
      ...pane,
      render: () => (
        <NavigationContext.Provider value={navigation}>
          <NavigationRouteContext.Provider value={route}>
            {pane.render()}
          </NavigationRouteContext.Provider>
        </NavigationContext.Provider>
      ),
    })),
  };
  const focusedRef = useRef(false);
  const deactivateRef = useRef<(() => void) | null>(null);

  const syncRegistration = useEffectEvent(() => {
    if (!focusedRef.current) {
      deactivateRef.current?.();
      return;
    }
    deactivateRef.current = registerWorkspaceInspector(content, route?.key, props.revealKey);
  });
  // An overlay (a maximized thread, a sheet) blurs the route but leaves it the visible workspace
  // page, so the column stays registered and the sidebar doesn't shift behind the overlay.
  const handleBlur = useEffectEvent(() => {
    if (route !== undefined && visibleWorkspaceRoute === route.key) return;
    focusedRef.current = false;
    syncRegistration();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Navigation focus events own the inspector registration lifetime.
  useEffect(() => {
    if (navigation === undefined) return;
    const focus = () => {
      if (focusedRef.current) return;
      focusedRef.current = true;
      syncRegistration();
    };
    if (navigation.isFocused()) focus();
    const unsubscribeFocus = navigation.addListener("focus", focus);
    const unsubscribeBlur = navigation.addListener("blur", handleBlur);
    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
      focusedRef.current = false;
      deactivateRef.current?.();
      deactivateRef.current = null;
    };
  }, [navigation]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Changed column content replaces the focused inspector registration.
  useEffect(() => {
    if (focusedRef.current) {
      syncRegistration();
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Changed column content replaces its existing native workspace registration.
  }, [props.content, props.revealKey]);
  return null;
}

/**
 * Actions whose identities never change, so a pane toggle doesn't re-render every screen that
 * holds one. Each call runs the latest render's handler.
 */
function useStableActions(actions: Required<AdaptiveWorkspaceActions>): AdaptiveWorkspaceActions {
  const latest = useRef(actions);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- points the stable actions at the handlers this commit rendered
  useLayoutEffect(() => {
    latest.current = actions;
  });
  const [stable] = useState((): AdaptiveWorkspaceActions => ({
    startNewTask: () => latest.current.startNewTask(),
    selectDetail: (detail, sheet) => latest.current.selectDetail(detail, sheet),
    registerWorkspaceInspector: (content, routeKey, revealKey) =>
      latest.current.registerWorkspaceInspector(content, routeKey, revealKey),
    setPrimarySidebarSearchQuery: (query) => latest.current.setPrimarySidebarSearchQuery(query),
    showInspector: () => latest.current.showInspector(),
    toggleAuxiliaryPane: () => latest.current.toggleAuxiliaryPane(),
    togglePrimarySidebar: () => latest.current.togglePrimarySidebar(),
    revealPrimarySidebar: () => latest.current.revealPrimarySidebar(),
    setPrimarySidebarVisible: (visible) => latest.current.setPrimarySidebarVisible(visible),
    openWorkspaceTab: (tab, options) => latest.current.openWorkspaceTab(tab, options),
    setAuxiliaryPaneWidth: (width) => latest.current.setAuxiliaryPaneWidth(width),
    resetAuxiliaryPaneWidth: () => latest.current.resetAuxiliaryPaneWidth(),
    setPrimarySidebarWidth: (width) => latest.current.setPrimarySidebarWidth(width),
    resetPrimarySidebarWidth: () => latest.current.resetPrimarySidebarWidth(),
    setNativeInspectorWidth: (width) => latest.current.setNativeInspectorWidth(width),
  }));
  return stable;
}

export function AdaptiveWorkspaceLayout(props: {
  readonly children: ReactNode;
  readonly pathname: string;
  readonly workspaceRouteKey: string | undefined;
  readonly workspaceRouteName: string | undefined;
}) {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferencesResult)) {
    return AsyncResult.isFailure(preferencesResult) ? (
      <AdaptiveWorkspaceLayoutContent
        {...props}
        projectGroupingMode={DEFAULT_MOBILE_PROJECT_GROUPING_SETTINGS.sidebarProjectGroupingMode}
      />
    ) : null;
  }
  const groupingSettings = resolveMobileProjectGroupingSettings(preferencesResult.value);
  return (
    <AdaptiveWorkspaceLayoutContent
      {...props}
      projectGroupingMode={groupingSettings.sidebarProjectGroupingMode}
      savedThreadListFilters={preferencesResult.value.threadListFilters}
      savedTabletPaneWidths={preferencesResult.value.tabletPaneWidths}
    />
  );
}

function AdaptiveWorkspaceLayoutContent(
  props: {
    readonly children: ReactNode;
    readonly pathname: string;
    readonly workspaceRouteKey: string | undefined;
    readonly workspaceRouteName: string | undefined;
  } & {
    readonly projectGroupingMode: SidebarProjectGroupingMode;
    readonly savedThreadListFilters?: ThreadListFilters | undefined;
    readonly savedTabletPaneWidths?: TabletPaneWidths | undefined;
  },
) {
  const gt = useGT();
  const m = useMessages();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { themeAppearance } = useAppearancePreferences();
  const projectGroupingMode = props.projectGroupingMode;
  const nativeWorkspace = use(NativeWorkspaceModeContext);
  const usesPresentationHost = use(WorkspacePresentationHostContext);
  const windowDimensions = useWindowDimensions();
  const nativeMetrics = useNativeLayoutMetrics();
  const { width: viewportWidth, height } = nativeMetrics ?? windowDimensions;
  const pathname = props.pathname;
  const workspace = useWorkspaceTabControls();
  // Split-view Android hosts Settings in AndroidSplitSettingsOverlay above the workspace columns
  // so opening/closing Settings never re-renders AdaptiveWorkspaceLayout or re-layouts columns.
  const androidActions = useAndroidWorkspaceActions();
  const safeAreaInsets = useSafeAreaInsets();
  const workspacePage = false;
  const navigation = useNavigation();
  const [primarySidebarPreferredVisible, setPrimarySidebarPreferredVisible] = useState(true);
  const [fileInspectorPreferredVisible, setFileInspectorPreferredVisible] = useState(true);
  const [nativeInspectorWidthFraction, setNativeInspectorWidthFraction] = useState(0.4);
  const horizontalSafeArea =
    (nativeMetrics?.safeArea.left ?? 0) + (nativeMetrics?.safeArea.right ?? 0);
  const inspectorWidthFor = (fraction: number) =>
    nativeInspectorColumnWidth({ viewportWidth, horizontalSafeArea, fraction });
  const nativeInspectorWidth = inspectorWidthFor(nativeInspectorWidthFraction);
  const orientation = tabletOrientationOf(viewportWidth, height);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const [paneWidthOverrides, setPaneWidthOverrides] = useState<TabletPaneWidths | undefined>(
    () => props.savedTabletPaneWidths,
  );
  const effectivePaneWidths = paneWidthOverrides ?? props.savedTabletPaneWidths;
  const persistedSidebarWidth = readPersistedPaneWidth(effectivePaneWidths, "sidebar", orientation);
  const persistedInspectorWidth = readPersistedPaneWidth(
    effectivePaneWidths,
    "inspector",
    orientation,
  );
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [inspectorResizing, setInspectorResizing] = useState(false);
  const anyPaneResizing = sidebarResizing || inspectorResizing;
  const [primarySidebarSearchQuery, setPrimarySidebarSearchQuery] = useState("");
  const [railOverlay, setRailOverlay] = useState(false);
  // The compiler can't memoize these derivations: they stay live across later hook calls. Fresh
  // objects here change the workspace context on every render, so every workspace screen
  // re-renders on any layout state change, and the inspector registration then loops: each
  // re-register re-renders its screen, which hands over a new inspector renderer.
  const baseLayout = useMemo(
    () => deriveLayout({ width: viewportWidth, height, nativeMetrics, nativeWorkspace }),
    [height, viewportWidth, nativeMetrics, nativeWorkspace],
  );
  // Split-view Android overlays Settings over the workspace; keep underlying column pinning
  // stable across /settings/* commits so paneState never churns hidden Home/GitHub/Thread screens.
  const columnsPathname =
    Platform.OS === "android" && baseLayout.usesSplitView && pathname.startsWith("/settings")
      ? "/"
      : pathname;
  // The overlay sidebar closes when a page opens from it, and stays open on a list or on the
  // page a tab switch opened (`keepOpenFor`, set by that switch). UIKit opens or resizes the
  // native split with the overlay closed.
  const [overlaySidebar, setOverlaySidebar] = useState({
    active: baseLayout.variant === "medium",
    pathname: columnsPathname,
    visible: !nativeWorkspace && isWorkspaceListPath(columnsPathname),
    keepOpenFor: null as string | null,
  });
  const overlayFlipped = overlaySidebar.active !== (baseLayout.variant === "medium");
  if (overlayFlipped || (overlaySidebar.active && overlaySidebar.pathname !== columnsPathname)) {
    setOverlaySidebar({
      active: baseLayout.variant === "medium",
      pathname: columnsPathname,
      visible:
        !(nativeWorkspace && overlayFlipped) &&
        (isWorkspaceListPath(columnsPathname) ||
          (overlaySidebar.keepOpenFor !== null &&
            overlaySidebar.keepOpenFor === props.workspaceRouteKey)),
      keepOpenFor: null,
    });
  }
  const preferredSidebarVisible =
    baseLayout.variant === "medium" ? overlaySidebar.visible : primarySidebarPreferredVisible;
  const baseSidebarPinned = isPrimarySidebarPinned({
    pathname: columnsPathname,
    nativeWorkspace,
    usesSplitView: baseLayout.usesSplitView,
  });
  // Only subscribe to section-sidebar unpinning when it changes layout visibility or floating
  // behavior (medium windows or a collapsed expanded sidebar). On expanded tablets with a visible
  // sidebar, Chats <-> GitHub <-> Usage keep AdaptiveWorkspaceLayout out of the re-render path.
  const needsReactiveSectionUnpin =
    baseSidebarPinned &&
    Platform.OS === "android" &&
    (baseLayout.variant === "medium" || !primarySidebarPreferredVisible);
  const selectedTabHasSectionSidebar = useWorkspaceTabsSelector(
    (state) => needsReactiveSectionUnpin && workspaceHasSectionSidebar(state.selectedTab),
  );
  const primarySidebarPinned = !selectedTabHasSectionSidebar && baseSidebarPinned;
  const isSelectedTabSectionSidebarNow = () =>
    Platform.OS === "android" &&
    workspace !== null &&
    workspaceHasSectionSidebar(appAtomRegistry.get(workspace.stateAtom).selectedTab);
  const showPrimarySidebar = !workspacePage && (primarySidebarPinned || preferredSidebarVisible);
  // Medium windows float the sidebar over a page; beside a list it keeps its room.
  const sidebarFloats =
    baseLayout.variant === "medium" &&
    (nativeWorkspace || (!primarySidebarPinned && !workspacePage));
  const shouldRenderNavigationRail =
    Platform.OS === "android" && baseLayout.usesSplitView && !floatingTabsEnabled;
  const enabledTabs = useEnabledNavigationTabs();
  const { scale, fabSize } = useAndroidControlSizing();
  const floatingTabs = floatingTabsMetrics(enabledTabs.length + 1, scale, fabSize);
  // The rail stays whether or not the sidebar shows; only the list pane comes and goes.
  const navigationRailWidth = shouldRenderNavigationRail ? ANDROID_WORKSPACE_RAIL_WIDTH : 0;
  const [hinge, setHinge] = useState<VerticalHinge | null>(null);
  const [windowHinge, setWindowHinge] = useState<VerticalHinge | null>(null);
  const handleHingeChange = (next: VerticalHinge | null, nextWindow: VerticalHinge | null) => {
    setHinge(next);
    setWindowHinge(nextWindow);
  };
  // The rail keeps its room even while the sidebar floats; only the list pane overlays the page.
  const width = viewportWidth - navigationRailWidth;
  const alignedBaseLayout = useMemo(() => {
    const aligned = alignListPaneToHinge({
      layout: baseLayout,
      hinge,
      viewportWidth,
      leadingWidth: navigationRailWidth,
    });
    if (
      !floatingTabsEnabled ||
      !aligned.usesSplitView ||
      aligned.listPaneGap !== undefined ||
      aligned.listPaneWidth === null ||
      aligned.listPaneWidth >= floatingTabs.row ||
      viewportWidth - floatingTabs.row < 320
    )
      return aligned;
    return { ...aligned, listPaneWidth: floatingTabs.row };
  }, [
    baseLayout,
    hinge,
    navigationRailWidth,
    viewportWidth,
    floatingTabs.row,
    floatingTabsEnabled,
  ]);
  const sidebarResizeBounds = useMemo(
    () =>
      alignedBaseLayout.usesSplitView &&
      alignedBaseLayout.listPaneGap === undefined &&
      alignedBaseLayout.listPaneWidth !== null
        ? resolveSidebarResizeBounds({
            availableWidth: width,
            defaultWidth: alignedBaseLayout.listPaneWidth,
            minContentFloor: floatingTabsEnabled ? floatingTabs.row : undefined,
          })
        : null,
    [alignedBaseLayout, floatingTabs.row, floatingTabsEnabled, width],
  );
  const layout = useMemo(() => {
    if (
      !alignedBaseLayout.usesSplitView ||
      alignedBaseLayout.listPaneGap !== undefined ||
      alignedBaseLayout.listPaneWidth === null ||
      sidebarResizeBounds === null ||
      persistedSidebarWidth === null
    ) {
      return alignedBaseLayout;
    }
    const clampedWidth = clampResizedPaneWidth(persistedSidebarWidth, sidebarResizeBounds);
    return clampedWidth === alignedBaseLayout.listPaneWidth
      ? alignedBaseLayout
      : { ...alignedBaseLayout, listPaneWidth: clampedWidth };
  }, [alignedBaseLayout, persistedSidebarWidth, sidebarResizeBounds]);
  // The sidebar stays mounted under a workspace page, so its list is ready on the way back.
  const shouldRenderPrimarySidebar = layout.usesSplitView;
  const fileInspector = useMemo(
    () =>
      deriveFileInspectorPaneLayout({
        layout,
        viewportWidth: width,
        preferredWidth: persistedInspectorWidth ?? undefined,
      }),
    [persistedInspectorWidth, layout, width],
  );
  const persistPaneWidth = (pane: "sidebar" | "inspector", nextWidth: number | null) => {
    const nextWidths = updatePersistedPaneWidth(effectivePaneWidths, pane, orientation, nextWidth);
    setPaneWidthOverrides(nextWidths);
    void savePreferences({ tabletPaneWidths: nextWidths });
  };
  const setPrimarySidebarWidth = (preferredWidth: number) => {
    if (!sidebarResizeBounds) return;
    persistPaneWidth("sidebar", clampResizedPaneWidth(preferredWidth, sidebarResizeBounds));
  };
  const resetPrimarySidebarWidth = () => {
    persistPaneWidth("sidebar", null);
  };
  const setInspectorWidth = (preferredWidth: number) => {
    persistPaneWidth(
      "inspector",
      constrainAuxiliaryPaneWidth({ preferredWidth, viewportWidth: width }),
    );
  };
  const resetInspectorWidth = () => {
    persistPaneWidth("inspector", null);
  };
  useHardwareKeyboardCommand("panePresetFocus", () => {
    if (!sidebarResizeBounds) return false;
    setPrimarySidebarWidth(sidebarResizeBounds.minWidth);
    return true;
  });
  useHardwareKeyboardCommand("panePresetBalanced", () => {
    if (!sidebarResizeBounds) return false;
    resetPrimarySidebarWidth();
    resetInspectorWidth();
    return true;
  });
  useHardwareKeyboardCommand("panePresetReview", () => {
    if (!sidebarResizeBounds) return false;
    setPrimarySidebarWidth(sidebarResizeBounds.maxWidth);
    return true;
  });
  const [workspaceInspector, setWorkspaceInspector] = useState<{
    readonly content: InspectorContent;
    readonly active: boolean;
    readonly routeKey: string | undefined;
  } | null>(null);
  // Without a column the inspector is a sheet, opened only on request for the route on top, and
  // shown again when that route returns to the top.
  const [inspectorSheetRoute, setInspectorSheetRoute] = useState<string | null>(null);
  const inspectorSheetOpen =
    !fileInspector.supported &&
    !workspacePage &&
    inspectorSheetRoute !== null &&
    workspaceInspector?.active === true &&
    workspaceInspector.routeKey === inspectorSheetRoute;
  const inspectorActive = workspaceInspector?.active ?? false;
  const panes = useMemo(
    () =>
      deriveWorkspacePaneLayout({
        layout,
        viewportWidth: width,
        horizontalSafeArea,
        nativeWorkspace,
        primarySidebarFloats: sidebarFloats,
        primarySidebarPreferredVisible: showPrimarySidebar,
        // Only a column a screen fills makes room, so a stale preference can't hide the sidebar.
        auxiliaryPanePreferredVisible:
          !workspacePage && inspectorActive && fileInspectorPreferredVisible,
        auxiliaryPanePreferredWidth: persistedInspectorWidth ?? undefined,
        nativeInspectorWidth,
      }),
    [
      nativeInspectorWidth,
      horizontalSafeArea,
      fileInspectorPreferredVisible,
      persistedInspectorWidth,
      inspectorActive,
      layout,
      nativeWorkspace,
      showPrimarySidebar,
      sidebarFloats,
      width,
      workspacePage,
    ],
  );
  // Routes still on the stack remember their reveal, so going back to one keeps the user's choice.
  const revealedInspectors = useRef<ReadonlyMap<string, string>>(new Map());
  const workspaceInspectorOwner = useRef<symbol | null>(null);
  const registerWorkspaceInspector = (
    content: InspectorContent,
    routeKey: string | undefined,
    revealKey?: string,
  ) => {
    const owner = Symbol("workspace-inspector");
    workspaceInspectorOwner.current = owner;
    setWorkspaceInspector({ content, active: true, routeKey });
    if (
      routeKey !== undefined &&
      revealKey !== undefined &&
      revealedInspectors.current.get(routeKey) !== revealKey
    ) {
      const state = rootStackState(navigation);
      const live = new Set(state?.routes.slice(0, state.index + 1).map((route) => route.key));
      revealedInspectors.current = new Map(
        [...revealedInspectors.current, [routeKey, revealKey] as const].filter(
          ([key]) => live.has(key) || key === routeKey,
        ),
      );
      setFileInspectorPreferredVisible(true);
    }

    return () => {
      // Outgoing screens deactivate after incoming registration; only the current owner may deactivate.
      if (workspaceInspectorOwner.current !== owner) {
        return;
      }
      setWorkspaceInspector((current) => (current === null ? null : { ...current, active: false }));
    };
  };
  const handleWorkspaceInspectorClosed = () => {
    setWorkspaceInspector((current) => (current !== null && !current.active ? null : current));
  };
  const setPrimarySidebarVisible = (visible: boolean) => {
    if (layout.variant === "medium") {
      setOverlaySidebar((current) => ({ ...current, visible }));
    } else {
      setPrimarySidebarPreferredVisible(visible);
    }
  };
  const togglePrimarySidebar = () => {
    if (primarySidebarPinned && !isSelectedTabSectionSidebarNow()) {
      return;
    }
    if (!panes.primarySidebarVisible && panes.primarySidebarSuppressedByAuxiliary) {
      setFileInspectorPreferredVisible(false);
      setPrimarySidebarPreferredVisible(true);
      return;
    }
    setPrimarySidebarVisible(!preferredSidebarVisible);
  };
  const revealPrimarySidebar = () => {
    if (panes.primarySidebarSuppressedByAuxiliary) {
      setFileInspectorPreferredVisible(false);
    }
    setPrimarySidebarVisible(true);
  };
  const handleToggleSidebarCommand = () => {
    if (primarySidebarPinned && !isSelectedTabSectionSidebarNow()) {
      return false;
    }
    togglePrimarySidebar();
    return true;
  };
  const sidebarCommands =
    primarySidebarPinned && Platform.OS !== "android" ? [] : (["toggleSidebar"] as const);
  useHardwareKeyboardCommand(sidebarCommands, handleToggleSidebarCommand);
  // Resizing into a column closes the sheet without this, so the inspector moves into the column.
  const dismissInspectorSheet = () => {
    setFileInspectorPreferredVisible(false);
    setInspectorSheetRoute(null);
  };
  const showInspector = () => {
    setFileInspectorPreferredVisible(true);
    if (fileInspector.supported) {
      setInspectorSheetRoute(null);
      return;
    }
    const state = rootStackState(navigation);
    const top = workspaceRoutesOf(state?.routes.slice(0, state.index + 1) ?? []).workspace.at(-1);
    setInspectorSheetRoute(top?.key ?? null);
  };
  const handleOpenFilesCommand = () => {
    const activeThread = parseActiveThreadPath(pathname);
    if (!layout.usesSplitView || !fileInspector.supported || activeThread === null) {
      return false;
    }
    showInspector();
    if (props.workspaceRouteName === "ThreadFiles" || props.workspaceRouteName === "ThreadFile") {
      return true;
    }
    navigation.navigate("ThreadFiles", activeThread);
    return true;
  };
  useHardwareKeyboardCommand("files", handleOpenFilesCommand);
  const toggleAuxiliaryPane = () => {
    if (fileInspector.supported) {
      setFileInspectorPreferredVisible((current) => !current);
      setInspectorSheetRoute(null);
    } else if (inspectorSheetOpen) dismissInspectorSheet();
    else showInspector();
  };
  /**
   * The one way to open a workspace tab: replaces the workspace with the tab's list and, when the
   * window has columns, the page it last showed, keeping any sheet on top. An overlay sidebar
   * stays open over that page.
   */
  const openWorkspaceTab = (
    tab: WorkspaceTab | "settings",
    options?: { readonly columns?: boolean; readonly keepPages?: boolean },
  ) => {
    const state = rootStackState(navigation);
    if (!state) return;
    const { workspace, overlays } = workspaceTabRoutesOf(
      state.routes.slice(0, state.index + 1),
      options?.keepPages,
    );
    if (Platform.OS === "android" && !layout.usesSplitView) {
      androidActions?.setCompactSettingsTab(tab === "settings");
      if (workspace.length === 1 && workspace[0]?.name === "Home" && overlays.length === 0) {
        return;
      }
      const next = workspaceTabNavigationState(
        { ...state, routes: workspace },
        tab === "settings" ? "threads" : tab,
        currentWorkspaceSelections(),
        {
          columns: false,
          check: workspaceSelectionCheck,
          overlays,
          seedPullRequest: withKnownPullRequestSummary,
        },
      );
      dispatchRootStackReset(navigation, state, next);
      return;
    }
    const next = workspaceTabNavigationState(
      { ...state, routes: workspace },
      tab,
      currentWorkspaceSelections(),
      {
        columns: workspaceTabColumns(Platform.OS, tab, options?.columns ?? layout.usesSplitView),
        check: workspaceSelectionCheck,
        overlays,
        seedPullRequest: withKnownPullRequestSummary,
      },
    );
    if (tab === "threads") {
      const reopened = threadReopenedByTab(workspace, next.routes, currentWorkspaceSelections());
      if (reopened !== "unchanged") markWorkspaceThreadReopened(reopened);
    }
    if (layout.variant === "medium") {
      const opened = next.routes.at(-1 - overlays.length)?.key ?? null;
      setOverlaySidebar((current) => ({ ...current, visible: true, keepOpenFor: opened }));
    }
    dispatchRootStackReset(navigation, state, next);
  };
  const handleOpenSettings = () => openWorkspaceTab("settings");

  /** The one way to show a page in the detail column; see `selectWorkspaceDetail`. */
  function handleSelectDetail(detail: WorkspaceDetail, sheet?: WorkspaceDetailSheet) {
    threadSelectionDeferral.run(() => {
      if (Platform.OS === "android") dismissKeyboardSafely();
      setFileInspectorPreferredVisible(false);
      setInspectorSheetRoute(null);
      if (layout.variant === "medium") setPrimarySidebarVisible(false);
      androidActions?.setCompactSettingsTab(false);
      workspace?.dispatch({ type: "select", tab: workspaceTabOf(detail.name) });
      // A chat the user selects is theirs, also when the app had reopened that same chat.
      if (detail.name === "Thread") markWorkspaceThreadReopened(undefined);
      startOpeningDetail(detail);
      navigation.dispatch(selectWorkspaceDetail(detail, sheet));
    });
  }
  const handleSelectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) =>
    handleSelectDetail({ name: "Thread", params });

  const projects = useProjects();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const pendingScratchRef = useRef(false);
  const compactAndroidOnHomeOrSettings =
    Platform.OS === "android" &&
    showsCompactAndroidFloatingTabs(layout.usesSplitView, props.workspaceRouteName);
  // Reads the open page when pressed, so the layout context doesn't change on every navigation.
  const handleStartNewTask = () => {
    const state = rootStackState(navigation);
    const currentRoute = workspaceRoutesOf(
      state?.routes.slice(0, state.index + 1) ?? [],
    ).workspace.at(-1);
    const params =
      currentRoute?.name === "Thread"
        ? (currentRoute.params as ReactNavigation.RootParamList["Thread"])
        : undefined;
    const first = (value: string | string[] | undefined) =>
      Array.isArray(value) ? value[0] : value;
    const environmentId = first(params?.environmentId);
    const threadId = first(params?.threadId);
    // The full index, not the sidebar list: subagent and archived threads are current threads too.
    const projectId =
      environmentId && threadId
        ? appAtomRegistry
            .get(
              environmentThreadShells.environmentThreadIndexAtom(EnvironmentId.make(environmentId)),
            )
            .get(ThreadId.make(threadId))?.projectId
        : undefined;
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
    const listFilters = saved?.threadListFilters;
    const environments = appAtomRegistry.get(workspaceConnections.environmentsAtom);
    const listEnvironmentId = newTaskListEnvironmentId(listFilters?.environmentId, environments);

    if (saved?.useLastProjectForNewThreads !== true) {
      const lastUsedEnvironmentId = environmentId
        ? EnvironmentId.make(environmentId)
        : (listEnvironmentId ??
          (saved?.lastThreadProject
            ? EnvironmentId.make(saved.lastThreadProject.environmentId)
            : null));
      const target = resolveNewTaskScratchTarget({
        environments,
        serverConfigs: appAtomRegistry.get(environmentServerConfigsAtom),
        projects,
        preferredEnvironmentId: saved?.newThreadEnvironmentId ?? null,
        lastUsedEnvironmentId,
      });
      if (target.kind === "draft") {
        handleSelectThreadRoute({
          draft: {
            requestId: uuidv4(),
            environmentId: String(target.project.environmentId),
            projectId: String(target.project.id),
          },
        });
        return;
      }
      if (target.kind === "pick") {
        navigation.dispatch(CommonActions.navigate("NewTaskProject"));
        return;
      }
      if (pendingScratchRef.current) return;
      pendingScratchRef.current = true;
      void openScratch({ environmentId: target.environmentId, input: {} }).then(
        (result) => {
          pendingScratchRef.current = false;
          if (result._tag === "Failure") {
            if (!isAtomCommandInterrupted(result)) {
              const error = squashAtomCommandFailure(result);
              Dialog.alert(
                gt`Could not start without a project`,
                errorDisplayMessage(error, m) ??
                  gt`The folder for threads without a project could not be created.`,
              );
            }
            return;
          }
          handleSelectThreadRoute({
            draft: {
              requestId: uuidv4(),
              environmentId: String(result.value.environmentId),
              projectId: String(result.value.id),
            },
          });
        },
        () => {
          pendingScratchRef.current = false;
        },
      );
      return;
    }
    const filteredScope = resolveHomeProjectFilterScope(
      buildHomeProjectScopes({ projects, environmentId: listEnvironmentId, projectGroupingMode }),
      projects,
      { selectedProjectKey: listFilters?.projectKey ?? null, projectGroupingMode },
    );
    const connectedEnvironmentIds = new Set(
      environments
        .filter((environment) => environment.connectionState === "connected")
        .map((environment) => environment.environmentId),
    );
    const destination = newTaskDestination({
      projects,
      requestId: uuidv4(),
      useLastProject: saved.useLastProjectForNewThreads,
      currentProject: environmentId && projectId ? { environmentId, projectId } : undefined,
      filteredProject: filteredScope
        ? newTaskFilteredProject(
            filteredScope,
            listEnvironmentId,
            connectedEnvironmentIds,
            saved.lastThreadProject,
          )
        : undefined,
      lastProject: saved.lastThreadProject,
      onReadyMachine: readNewThreadProject,
    });
    // Without a project the draft would only push the picker over itself a frame later; open it directly.
    if (destination.draft.projectId === undefined) {
      navigation.dispatch(CommonActions.navigate("NewTaskProject"));
      return;
    }
    handleSelectThreadRoute(destination);
  };

  useHardwareKeyboardCommand("newTask", () => {
    handleStartNewTask();
    return true;
  });

  const inspectorColumnTargetWidth = panes.auxiliaryPaneVisible
    ? (panes.auxiliaryPaneWidth ?? 0)
    : 0;
  // Android's split content is a rounded card: keep it off the screen edge like the list card.
  const contentEndGap = 0;
  // Android's split is one strip: a sidebar slot of fixed width, then the detail pane. The
  // sidebar never resizes on toggle; both slide by one offset. During interactive divider drags,
  // disable the strip so both panes track the pointer 1:1 on the UI thread.
  const stripSidebar =
    Platform.OS === "android" &&
    layout.usesSplitView &&
    layout.listPaneWidth !== null &&
    !workspacePage &&
    !sidebarFloats &&
    !anyPaneResizing;
  const sidebarSlotWidth = (layout.listPaneWidth ?? 0) + (layout.listPaneGap ?? 0);
  // The pane takes its new width in the commit that starts the sidebar moving, so it rewraps as
  // the strip starts to slide rather than after it lands.
  const contentSpansSidebar = stripSidebar && !panes.primarySidebarVisible;
  const contentTargetWidth = !layout.usesSplitView
    ? null
    : Math.max(
        0,
        (contentSpansSidebar ? width : panes.contentPaneWidth) -
          inspectorColumnTargetWidth -
          contentEndGap,
      );
  const settledDetailContentWidth =
    Platform.OS === "android" && layout.usesSplitView && contentTargetWidth !== null
      ? Math.max(0, contentTargetWidth - (workspacePage ? sidebarSlotWidth : 0))
      : null;
  // Android section-sidebar tabs (GitHub, Usage, Workflows) size naturally inside contentColumn
  // so they follow live 1:1 sidebar resizing; iOS keeps pre-measured workspacePageWidth.
  const workspacePageWidth =
    !layout.usesSplitView || Platform.OS === "android"
      ? null
      : workspacePage
        ? contentTargetWidth
        : Math.max(
            0,
            viewportWidth -
              (shouldRenderNavigationRail ? ANDROID_WORKSPACE_RAIL_WIDTH : 0) -
              contentEndGap,
          );
  const [listPaneSizing, setListPaneSizing] = useState({
    viewportWidth,
    workspacePage,
    sidebarVisible: panes.primarySidebarVisible,
    listPaneTarget: layout.listPaneWidth,
    listPaneFloor: layout.listPaneWidth,
    listPaneCeiling: layout.listPaneWidth,
    revision: 0,
  });
  if (
    Platform.OS === "android" &&
    (listPaneSizing.viewportWidth !== viewportWidth ||
      listPaneSizing.workspacePage !== workspacePage ||
      listPaneSizing.sidebarVisible !== panes.primarySidebarVisible ||
      listPaneSizing.listPaneTarget !== layout.listPaneWidth)
  ) {
    // A book-posture hinge resizes the visible list pane instead of revealing it.
    const resizingSidebar =
      listPaneSizing.viewportWidth === viewportWidth &&
      listPaneSizing.workspacePage === workspacePage &&
      listPaneSizing.sidebarVisible &&
      panes.primarySidebarVisible &&
      listPaneSizing.listPaneTarget !== layout.listPaneWidth;
    setListPaneSizing({
      viewportWidth,
      workspacePage,
      sidebarVisible: panes.primarySidebarVisible,
      listPaneTarget: layout.listPaneWidth,
      // Retargets widen the list-width span because the animated hinge edge may still be inside it.
      listPaneFloor: resizingSidebar
        ? Math.min(listPaneSizing.listPaneFloor ?? 0, layout.listPaneWidth ?? 0)
        : layout.listPaneWidth,
      listPaneCeiling: resizingSidebar
        ? Math.max(listPaneSizing.listPaneCeiling ?? 0, layout.listPaneWidth ?? 0)
        : layout.listPaneWidth,
      revision: listPaneSizing.revision + 1,
    });
  }
  const settleListPane = (revision: number) => {
    setListPaneSizing((current) =>
      current.revision !== revision ||
      (current.listPaneFloor === current.listPaneTarget &&
        current.listPaneCeiling === current.listPaneTarget)
        ? current
        : {
            ...current,
            listPaneFloor: current.listPaneTarget,
            listPaneCeiling: current.listPaneTarget,
          },
    );
  };
  const listPaneFloor = listPaneSizing.listPaneFloor ?? 0;
  const listPaneCeiling = listPaneSizing.listPaneCeiling ?? 0;
  const listPaneRevision = listPaneSizing.revision;
  // Android lays the content out at its new width as soon as a pane toggles, then holds it
  // against the edge that stays put while the other one slides, so nothing reflows after the
  // panes land. A sliding sidebar uncovers the strip it is about to fill, or covers the content
  // until it is gone.
  const contentLeftTarget = sidebarFloats
    ? navigationRailWidth
    : navigationRailWidth +
      (shouldRenderPrimarySidebar && !workspacePage && panes.primarySidebarVisible
        ? (layout.listPaneWidth ?? 0) + (layout.listPaneGap ?? 0)
        : 0);
  const [contentAnchor, setContentAnchor] = useState({
    viewportWidth,
    left: contentLeftTarget,
    inspector: inspectorColumnTargetWidth,
    end: false,
  });
  if (
    Platform.OS === "android" &&
    (contentAnchor.viewportWidth !== viewportWidth ||
      contentAnchor.left !== contentLeftTarget ||
      contentAnchor.inspector !== inspectorColumnTargetWidth)
  ) {
    setContentAnchor({
      viewportWidth,
      left: contentLeftTarget,
      inspector: inspectorColumnTargetWidth,
      end:
        contentAnchor.viewportWidth === viewportWidth &&
        contentAnchor.inspector === inspectorColumnTargetWidth,
    });
  }

  const tabletSide = useTabletNavigationSide();
  const renderedSidebarWidth = useSharedValue(
    panes.primarySidebarVisible ? (layout.listPaneWidth ?? 0) + (layout.listPaneGap ?? 0) : 0,
  );
  const renderedRailWidth = useSharedValue(navigationRailWidth);
  const rightSidebar = Platform.OS === "android" && layout.usesSplitView && tabletSide === "right";
  const rightSidebarSv = useSharedValue(rightSidebar);
  const leavingWorkspacePage = useRef(false);
  const animationSpeed = useAppAnimationSpeed();
  // The slide starts after the commit that lays the pane out, not in the press handler: Reanimated
  // commits the shadow tree every frame, and that starves a large React commit until it stops.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps tablet navigation side synced for Reanimated sidebar/content worklets
  useEffect(() => {
    rightSidebarSv.set(rightSidebar);
  }, [rightSidebar, rightSidebarSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the Reanimated rail and sidebar width shared values toward the layout's targets
  useEffect(() => {
    if (nativeWorkspace) return;
    renderedRailWidth.set(
      withTiming(navigationRailWidth, {
        ...WORKSPACE_PANE_TIMING,
        duration: scaleAnimationDuration(WORKSPACE_PANE_TIMING.duration, animationSpeed),
      }),
    );
    // A workspace page hides the sidebar through React instead, in the same commit that mounts
    // the page. Animating it here would hide it a few frames before the page appears.
    if (workspacePage) {
      leavingWorkspacePage.current = true;
      return;
    }
    if (sidebarResizing) return;
    const snap = leavingWorkspacePage.current;
    leavingWorkspacePage.current = false;
    const targetWidth = panes.primarySidebarVisible
      ? (layout.listPaneWidth ?? 0) + (layout.listPaneGap ?? 0)
      : 0;
    // The content beside it already took its final width when the page closed.
    renderedSidebarWidth.set(
      snap
        ? targetWidth
        : withSpring(
            targetWidth,
            scaleSpringConfig(WORKSPACE_PANE_SPRING, animationSpeed),
            (finished) => {
              // Only a hinge resize widens the list's span; a toggle has nothing to settle.
              if (finished && Platform.OS === "android" && listPaneFloor !== listPaneCeiling) {
                runOnJS(settleListPane)(listPaneRevision);
              }
            },
          ),
    );
  }, [
    animationSpeed,
    nativeWorkspace,
    navigationRailWidth,
    layout.listPaneWidth,
    layout.listPaneGap,
    panes.primarySidebarVisible,
    renderedSidebarWidth,
    renderedRailWidth,
    settleListPane,
    listPaneFloor,
    listPaneCeiling,
    listPaneRevision,
    sidebarResizing,
    workspacePage,
  ]);
  const railAnimatedStyle = useAnimatedStyle(() => ({ width: renderedRailWidth.value }));
  const floatingSidebarAnimatedStyle = useAnimatedStyle(() => {
    if (!sidebarFloats) {
      return { left: 0, right: "auto" as const };
    }
    return rightSidebarSv.value
      ? { left: "auto" as const, right: renderedRailWidth.value }
      : { left: renderedRailWidth.value, right: "auto" as const };
  });
  const floatingSidebarOpen = sidebarFloats && panes.primarySidebarVisible;
  // Its own value, so a sidebar that was beside a list doesn't dim the page as it leaves.
  const scrimOpacity = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the Reanimated scrim with the floating sidebar
  useEffect(() => {
    scrimOpacity.set(
      withTiming(floatingSidebarOpen ? 0.32 : 0, {
        ...WORKSPACE_PANE_TIMING,
        duration: scaleAnimationDuration(WORKSPACE_PANE_TIMING.duration, animationSpeed),
      }),
    );
  }, [animationSpeed, floatingSidebarOpen, scrimOpacity]);
  const scrimAnimatedStyle = useAnimatedStyle(() => ({ opacity: scrimOpacity.value }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Back closes a floating sidebar before it leaves the page
  useEffect(() => {
    if (!floatingSidebarOpen || nativeWorkspace) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // A sheet or modal over the workspace takes Back first.
      const state = rootStackState(navigation);
      if (state && workspaceRoutesOf(state.routes.slice(0, state.index + 1)).overlays.length > 0) {
        return false;
      }
      setPrimarySidebarVisible(false);
      return true;
    });
    return () => subscription.remove();
  }, [floatingSidebarOpen, nativeWorkspace, navigation, setPrimarySidebarVisible]);
  // Showing or hiding the sidebar clips a fixed-width list. A hinge resize instead tracks the
  // animated edge, so the header actions slide with it rather than jumping or being covered.
  const listPaneGap = layout.listPaneGap ?? 0;
  const sidebarMinWidth = sidebarResizeBounds?.minWidth ?? 240;
  const listPaneAnimatedStyle = useAnimatedStyle(() => ({
    width: sidebarResizing
      ? Math.max(sidebarMinWidth, renderedSidebarWidth.value - listPaneGap)
      : Math.min(
          listPaneCeiling,
          Math.max(
            listPaneFloor,
            (stripSidebar ? sidebarSlotWidth : renderedSidebarWidth.value) - listPaneGap,
          ),
        ),
  }));
  // How far the strip has slid: 0 with the sidebar shown, minus its width with it gone.
  const stripOffset = useDerivedValue(() =>
    stripSidebar ? renderedSidebarWidth.value - sidebarSlotWidth : 0,
  );
  const sidebarAnimatedStyle = useAnimatedStyle(() => ({
    // Fading a UIKit glass ancestor can leave remounted header effects missing.
    // Hide the retained sidebar under transparent Android workspace pages (Settings, Usage, Workflows).
    opacity: workspacePage
      ? 0
      : sidebarResizing
        ? Math.min(1, Math.max(0.5, renderedSidebarWidth.value / Math.max(1, sidebarMinWidth)))
        : stripSidebar || Platform.OS === "ios" || floatingTabsEnabled
          ? 1
          : Math.min(1, renderedSidebarWidth.value / 80),
    width: stripSidebar ? sidebarSlotWidth : renderedSidebarWidth.value,
    flexShrink: stripSidebar ? 0 : 1,
    transform: [{ translateX: rightSidebarSv.value ? -stripOffset.value : stripOffset.value }],
  }));

  // Clip the navigator at its settled width so native headers and markdown reflow only once per pane toggle.
  const renderedInspectorWidth = useSharedValue(inspectorColumnTargetWidth);
  const renderedContentWidth = useDerivedValue(() =>
    Math.max(
      0,
      viewportWidth -
        renderedRailWidth.value -
        (workspacePage || sidebarFloats ? 0 : renderedSidebarWidth.value) -
        renderedInspectorWidth.value,
    ),
  );
  // Android can resize the native row before React removes its split panes on a fold.
  const androidSplit = Platform.OS === "android" && layout.usesSplitView;
  // In the strip the column itself slides with the sidebar: Android only delivers touches inside a
  // parent's bounds, so content may not slide out of its column. Every branch sets every key:
  // Reanimated keeps a key a branch drops, so a fold mid-slide would leave the column shifted.
  const androidContentSlotStyle = useAnimatedStyle(() =>
    !androidSplit
      ? { width: "100%" as const, marginRight: 0, transform: [{ translateX: 0 }] }
      : stripSidebar
        ? rightSidebarSv.value
          ? {
              width: Math.max(
                0,
                viewportWidth - renderedRailWidth.value - renderedInspectorWidth.value,
              ),
              marginRight: -sidebarSlotWidth,
              transform: [{ translateX: 0 }],
            }
          : {
              // Wide enough for the pane at either width; the margin gives the sidebar's share
              // back to the row, so a column after it stays put while the strip slides.
              width: Math.max(
                0,
                viewportWidth - renderedRailWidth.value - renderedInspectorWidth.value,
              ),
              marginRight: -sidebarSlotWidth,
              transform: [{ translateX: stripOffset.value }],
            }
        : { width: renderedContentWidth.value, marginRight: 0, transform: [{ translateX: 0 }] },
  );
  // While the sidebar animates, clip the settled navigator instead of reflowing its text every frame.
  // In the strip it lifts entirely: the content outgrows its column, and a cap that follows
  // React's width would clip the wider layout for the frame it lands.
  const androidNavigatorLimit = useAnimatedStyle(() => ({
    maxWidth: stripSidebar
      ? viewportWidth
      : anyPaneResizing
        ? ("100%" as const)
        : androidSplit &&
            contentTargetWidth !== null &&
            renderedContentWidth.value < contentTargetWidth
          ? contentTargetWidth
          : ("100%" as const),
  }));

  // Rotating flips the overlay; until the new size reaches JS, predict the reset above.
  const sidebarOverRotates =
    nativeWorkspace && nativeMetrics?.hasHinge === true && layout.usesSplitView;
  // The current orientation's panes already account for an inspector that needs the sidebar's room.
  const sidebarInLandscape =
    baseLayout.variant === "medium"
      ? primarySidebarPinned || primarySidebarPreferredVisible
      : panes.primarySidebarVisible;
  const sidebarInPortrait =
    primarySidebarPinned || (baseLayout.variant === "medium" && overlaySidebar.visible);
  const sidebarByOrientation = useMemo(
    () =>
      sidebarOverRotates ? { landscape: sidebarInLandscape, portrait: sidebarInPortrait } : null,
    [sidebarInLandscape, sidebarInPortrait, sidebarOverRotates],
  );

  const actions = useStableActions({
    startNewTask: handleStartNewTask,
    selectDetail: handleSelectDetail,
    registerWorkspaceInspector,
    setPrimarySidebarSearchQuery,
    showInspector,
    toggleAuxiliaryPane,
    togglePrimarySidebar,
    revealPrimarySidebar,
    setPrimarySidebarVisible,
    openWorkspaceTab,
    setAuxiliaryPaneWidth: setInspectorWidth,
    resetAuxiliaryPaneWidth: resetInspectorWidth,
    setPrimarySidebarWidth,
    resetPrimarySidebarWidth,
    setNativeInspectorWidth: (width: number) =>
      setNativeInspectorWidthFraction(inspectorWidthFor(width / viewportWidth) / viewportWidth),
  });
  const contextValue = useMemo(
    () => ({ ...actions, layout, nativeInspectorWidth, sidebarResizeBounds, workspacePageWidth }),
    [actions, layout, nativeInspectorWidth, sidebarResizeBounds, workspacePageWidth],
  );
  const sidebarToggleable = layout.usesSplitView && !primarySidebarPinned && !workspacePage;
  const paneState = useMemo(
    () => ({
      panes,
      fileInspector,
      primarySidebarSearchQuery,
      sidebarToggleable,
      sidebarByOrientation,
    }),
    [panes, fileInspector, primarySidebarSearchQuery, sidebarToggleable, sidebarByOrientation],
  );

  const inspectorSheet = (
    <WorkspaceInspectorSheet
      open={inspectorSheetOpen}
      onClose={dismissInspectorSheet}
      content={workspaceInspector?.content}
    />
  );
  if (nativeWorkspace) {
    return (
      <HomeListOptionsProvider
        projectGroupingMode={projectGroupingMode}
        savedFilters={props.savedThreadListFilters}
      >
        <AdaptiveWorkspaceContext value={contextValue}>
          <WorkspacePaneStateContext value={paneState}>
            <NativeWorkspaceInspectorContext
              value={{
                routeKey: workspaceInspector?.routeKey,
                // Without a column the sheet shows it; the hidden native column must not mount it too.
                content: fileInspector.supported ? workspaceInspector?.content : undefined,
                visible: inspectorColumnTargetWidth > 0,
              }}
            >
              {props.children}
              {inspectorSheet}
            </NativeWorkspaceInspectorContext>
          </WorkspacePaneStateContext>
        </AdaptiveWorkspaceContext>
      </HomeListOptionsProvider>
    );
  }
  const renderColumns = (children: ReactNode, sidebar?: ReactNode) => {
    const sidebarColumn =
      shouldRenderPrimarySidebar && layout.listPaneWidth !== null ? (
        <Animated.View
          key="primary-sidebar"
          className="self-stretch overflow-hidden android:shrink"
          accessibilityElementsHidden={workspacePage || !panes.primarySidebarVisible}
          collapsable={false}
          importantForAccessibility={
            !workspacePage && panes.primarySidebarVisible ? "auto" : "no-hide-descendants"
          }
          pointerEvents={!workspacePage && panes.primarySidebarVisible ? "auto" : "none"}
          // Under a workspace page the sidebar leaves the row but keeps its size, so its
          // lists never lay out at zero size and are ready, unchanged, on the way back. The
          // content pane, laid out after it, covers it, in the same mount as the page.
          style={[
            workspacePage
              ? rightSidebar
                ? { position: "absolute", top: 0, bottom: 0, right: 0 }
                : { position: "absolute", top: 0, bottom: 0, left: 0 }
              : null,
            sidebarFloats
              ? {
                  position: "absolute",
                  top: 0,
                  bottom: 0,
                  zIndex: 2,
                  elevation: 8,
                  ...(Platform.OS === "android"
                    ? {
                        backgroundColor:
                          themeAppearance === "dark"
                            ? "rgba(11, 16, 30, 0.78)"
                            : "rgba(241, 245, 252, 0.84)",
                      }
                    : null),
                }
              : null,
            floatingSidebarAnimatedStyle,
            sidebarAnimatedStyle,
            workspacePage ? { opacity: 0 } : null,
          ]}
        >
          <Animated.View className="flex-1" style={listPaneAnimatedStyle}>
            <PaneContext value="sidebar">
              <RenderErrorBoundary
                renderFallback={(fallback) => (
                  <RenderFailureView
                    {...fallback}
                    title={gt`The sidebar couldn't be displayed`}
                    exit={{ label: gt`Open settings`, onPress: handleOpenSettings }}
                  />
                )}
              >
                {/* Without a sidebar route (iPadOS before 26) the columns draw the thread list. */}
                {sidebar ?? <WorkspaceThreadSidebar />}
              </RenderErrorBoundary>
            </PaneContext>
          </Animated.View>
        </Animated.View>
      ) : null;

    const contentColumn = (
      <Animated.View
        key="primary-content"
        className={
          Platform.OS === "android"
            ? "max-w-full shrink-0 overflow-hidden bg-transparent"
            : "flex-1 overflow-hidden bg-transparent"
        }
        style={Platform.OS === "android" ? androidContentSlotStyle : undefined}
        collapsable={false}
        importantForAccessibility={floatingSidebarOpen ? "no-hide-descendants" : "auto"}
        accessibilityElementsHidden={floatingSidebarOpen}
      >
        <Animated.View
          collapsable={false}
          style={[
            contentTargetWidth !== null && !anyPaneResizing
              ? {
                  flex: 1,
                  width: contentTargetWidth,
                  // The strip's column is wider than the pane; the pane sits at its start.
                  alignSelf:
                    contentAnchor.end && !stripSidebar && !rightSidebar ? "flex-end" : "flex-start",
                  marginRight:
                    contentAnchor.end && !stripSidebar && !rightSidebar ? contentEndGap : 0,
                }
              : { flex: 1, width: "100%" as const },
            Platform.OS === "android" ? androidNavigatorLimit : undefined,
          ]}
        >
          {/* Android holds the content still, so its floating controls keep its width. */}
          <WorkspaceContentWidthContext
            value={layout.usesSplitView && Platform.OS !== "android" ? renderedContentWidth : null}
          >
            {/* Keep the detail content width, safe-area insets, and adjacent-sidebar context
                constant while Settings overlays the split workspace so hidden Home/GitHub/Usage
                screens never re-render or re-layout on every Settings tab switch. */}
            <WorkspaceSettledContentWidthContext value={settledDetailContentWidth}>
              <SafeAreaInsetsContext value={safeAreaInsets}>
                <View className="flex-1">
                  <PaneContext value="content">
                    <SplitHeaderAdjacentSidebarContext
                      value={
                        Platform.OS === "android" &&
                        layout.usesSplitView &&
                        !sidebarFloats &&
                        (workspacePage || panes.primarySidebarVisible)
                      }
                    >
                      <SplitHeaderAdjacentInspectorContext
                        value={
                          Platform.OS === "android" &&
                          layout.usesSplitView &&
                          !workspacePage &&
                          inspectorColumnTargetWidth > 0
                        }
                      >
                        <SettingsWorkspaceLayout
                          compactFloatingTabs={
                            Platform.OS === "android" &&
                            !layout.usesSplitView &&
                            floatingTabsEnabled ? (
                              <FloatingWorkspaceTabs fillWidth onNewThread={handleStartNewTask} />
                            ) : undefined
                          }
                        >
                          {children}
                        </SettingsWorkspaceLayout>
                      </SplitHeaderAdjacentInspectorContext>
                    </SplitHeaderAdjacentSidebarContext>
                  </PaneContext>
                </View>
              </SafeAreaInsetsContext>
              {!floatingTabsEnabled && compactAndroidOnHomeOrSettings ? (
                <AndroidWorkspaceNavigation onNewThread={handleStartNewTask} />
              ) : null}
            </WorkspaceSettledContentWidthContext>
          </WorkspaceContentWidthContext>
        </Animated.View>
      </Animated.View>
    );

    const sidebarDivider =
      layout.usesSplitView &&
      !workspacePage &&
      !sidebarFloats &&
      panes.primarySidebarVisible &&
      layout.listPaneWidth !== null &&
      sidebarResizeBounds !== null ? (
        <PrimarySidebarDivider
          key="primary-sidebar-divider"
          testID="workspace-sidebar-divider"
          accessibilityLabel={gt`Resize sidebar`}
          currentWidth={layout.listPaneWidth}
          renderedWidth={renderedSidebarWidth}
          bounds={sidebarResizeBounds}
          resizeDirection={rightSidebar ? -1 : 1}
          baseCollapsible={!primarySidebarPinned}
          onDragActiveChange={setSidebarResizing}
          onCommitWidth={setPrimarySidebarWidth}
          onResetWidth={resetPrimarySidebarWidth}
          onCollapse={() => setPrimarySidebarVisible(false)}
        />
      ) : null;

    const inspectorColumn = (
      <PaneContext value="inspector">
        <SplitHeaderAdjacentSidebarContext
          value={
            Platform.OS === "android" &&
            layout.usesSplitView &&
            !workspacePage &&
            !sidebarFloats &&
            panes.primarySidebarVisible
          }
        >
          <WorkspaceInspectorPane
            renderedInspectorWidth={renderedInspectorWidth}
            availableWidth={width}
            active={workspaceInspector?.active ?? false}
            panes={panes}
            content={workspaceInspector?.content}
            setAuxiliaryPaneWidth={setInspectorWidth}
            onResetAuxiliaryPaneWidth={resetInspectorWidth}
            onResizeActiveChange={setInspectorResizing}
            onClose={() => setFileInspectorPreferredVisible(false)}
            onClosed={handleWorkspaceInspectorClosed}
          />
        </SplitHeaderAdjacentSidebarContext>
      </PaneContext>
    );

    const railSpacer = shouldRenderNavigationRail ? (
      <Animated.View key="rail-spacer" className="shrink self-stretch" style={railAnimatedStyle} />
    ) : null;

    const floatingScrim = sidebarFloats ? (
      <Animated.View
        className="absolute inset-0 bg-black"
        pointerEvents={floatingSidebarOpen ? "auto" : "none"}
        style={[{ zIndex: 1 }, scrimAnimatedStyle]}
      >
        <Pressable
          accessibilityLabel={gt`Hide sidebar`}
          className="flex-1"
          onPress={() => setPrimarySidebarVisible(false)}
        />
      </Animated.View>
    ) : null;
    const usesAndroidSplitSettingsOverlay = Platform.OS === "android" && layout.usesSplitView;

    return (
      <SplitHeaderSidebarSideContext value={rightSidebar ? "right" : "left"}>
        <SplitHeaderSidebarFloatsContext value={sidebarFloats}>
          <View
            testID="adaptive-workspace-layout"
            className={
              Platform.OS === "android" ? "flex-1 flex-row bg-transparent" : "flex-1 flex-row"
            }
          >
            <AndroidHingeObserver onChange={handleHingeChange} />
            {rightSidebar ? (
              <>
                <AndroidWorkspaceColumnsShell enabled={usesAndroidSplitSettingsOverlay}>
                  {contentColumn}
                  {inspectorColumn}
                  {sidebarDivider}
                  {sidebarColumn}
                  {floatingScrim}
                </AndroidWorkspaceColumnsShell>
                {railSpacer}
              </>
            ) : (
              <>
                {railSpacer}
                <AndroidWorkspaceColumnsShell enabled={usesAndroidSplitSettingsOverlay}>
                  {sidebarColumn}
                  {sidebarDivider}
                  {contentColumn}
                  {inspectorColumn}
                  {floatingScrim}
                </AndroidWorkspaceColumnsShell>
              </>
            )}
            {inspectorSheet}
            {usesAndroidSplitSettingsOverlay ? (
              <AndroidSplitSettingsOverlay navigationRailWidth={navigationRailWidth} />
            ) : null}
            {/* Keep one persistent floating tab pill on split-view Android across Chats/GitHub/Settings switches. */}
            {floatingTabsEnabled && layout.usesSplitView && layout.listPaneWidth !== null ? (
              <SplitFloatingTabsHost
                listPaneWidth={layout.listPaneWidth}
                primarySidebarVisible={panes.primarySidebarVisible}
                rightSidebar={rightSidebar}
                onNewThread={handleStartNewTask}
                onRevealSidebar={revealPrimarySidebar}
              />
            ) : null}
            {shouldRenderNavigationRail && navigationRailWidth > 0 ? (
              // Its trailing inset clips the old rail as soon as Android fits the workspace to a cover display.
              <View
                className={
                  rightSidebar
                    ? "absolute inset-y-0 right-0 overflow-hidden"
                    : "absolute inset-y-0 left-0 overflow-hidden"
                }
                style={[
                  rightSidebar
                    ? railOverlay
                      ? { left: 0 }
                      : { left: viewportWidth - navigationRailWidth, maxWidth: navigationRailWidth }
                    : railOverlay
                      ? { right: 0 }
                      : {
                          right: viewportWidth - navigationRailWidth,
                          maxWidth: navigationRailWidth,
                        },
                  railOverlay
                    ? { zIndex: 7, elevation: 8 }
                    : sidebarFloats
                      ? { zIndex: 6, elevation: 8 }
                      : { zIndex: 6 },
                ]}
              >
                <AndroidWorkspaceNavigation
                  onNewThread={handleStartNewTask}
                  rail
                  onSelect={revealPrimarySidebar}
                  onOverlayChange={setRailOverlay}
                />
              </View>
            ) : null}
          </View>
        </SplitHeaderSidebarFloatsContext>
      </SplitHeaderSidebarSideContext>
    );
  };

  return (
    <HomeListOptionsProvider
      projectGroupingMode={projectGroupingMode}
      savedFilters={props.savedThreadListFilters}
    >
      <AdaptiveWorkspaceContext value={contextValue}>
        <WorkspacePaneStateContext value={paneState}>
          <WindowHingeContext value={windowHinge}>
            {usesPresentationHost ? (
              <WorkspaceColumnsRendererContext value={renderColumns}>
                {props.children}
              </WorkspaceColumnsRendererContext>
            ) : (
              renderColumns(props.children)
            )}
          </WindowHingeContext>
        </WorkspacePaneStateContext>
      </AdaptiveWorkspaceContext>
    </HomeListOptionsProvider>
  );
}

function AndroidWorkspaceColumnsShell(props: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  const settingsOpen = useAndroidWorkspaceRoot()?.settingsOpen === true;
  if (!props.enabled) return props.children;
  return (
    <View
      collapsable={false}
      className="flex-1 flex-row"
      pointerEvents={settingsOpen ? "none" : "auto"}
      accessibilityElementsHidden={settingsOpen}
      importantForAccessibility={settingsOpen ? "no-hide-descendants" : "auto"}
      style={settingsOpen ? { opacity: 0 } : undefined}
    >
      {props.children}
    </View>
  );
}

function SplitFloatingTabsHost(props: {
  readonly listPaneWidth: number;
  readonly primarySidebarVisible: boolean;
  readonly rightSidebar: boolean;
  readonly onNewThread: () => void;
  readonly onRevealSidebar: () => void;
}) {
  const settingsOpen = useAndroidWorkspaceRoot()?.settingsOpen === true;
  const visible = settingsOpen || props.primarySidebarVisible;
  return (
    <View
      collapsable={false}
      pointerEvents={visible ? "box-none" : "none"}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      style={[
        {
          position: "absolute",
          top: 0,
          bottom: 0,
          width: props.listPaneWidth,
          opacity: visible ? 1 : 0,
          zIndex: 8,
        },
        props.rightSidebar ? { right: 0 } : { left: 0 },
      ]}
    >
      <FloatingWorkspaceTabs
        paneWidth={props.listPaneWidth}
        onNewThread={props.onNewThread}
        onSelect={settingsOpen ? undefined : props.onRevealSidebar}
      />
    </View>
  );
}

type LiveWorkspacePaneDividerProps = Extract<
  ComponentProps<typeof WorkspacePaneDivider>,
  { readonly renderedWidth: unknown }
>;

function PrimarySidebarDivider(
  props: Omit<LiveWorkspacePaneDividerProps, "collapsible"> & {
    readonly baseCollapsible: boolean;
  },
) {
  const { baseCollapsible, ...rest } = props;
  const sectionSidebarCollapsible = useWorkspaceTabsSelector(
    (state) =>
      !baseCollapsible &&
      Platform.OS === "android" &&
      workspaceHasSectionSidebar(state.selectedTab),
  );
  return (
    <WorkspacePaneDivider
      {...rest}
      collapsible={baseCollapsible || Boolean(sectionSidebarCollapsible)}
    />
  );
}
