import { useGT } from "gt-react-native";
import {
  createNavigatorFactory,
  NavigationContext,
  NavigationRouteContext,
  StackRouter,
  useNavigationBuilder,
  type NavigatorTypeBagBase,
  type ParamListBase,
  type StackActionHelpers,
  type StackNavigationState,
  type StackRouterOptions,
  type StaticConfig,
  type TypedNavigator,
} from "@react-navigation/native";
import {
  NativeStackView,
  type NativeStackNavigationEventMap,
  type NativeStackNavigationOptions,
  type NativeStackNavigatorProps,
  type NativeStackTypeBag,
} from "@react-navigation/native-stack";
import {
  createContext,
  Fragment,
  memo,
  use,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { withKnownPullRequestSummary } from "../../state/use-thread-pr";
import {
  currentWorkspaceSelections,
  workspaceSelectionCheck,
} from "./workspace/workspace-selection-store";
import { workspaceTabColumns, workspaceTabPage } from "./workspace/workspace-tab-navigation";
import { Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { Split, Stack, type SplitHostCommands } from "react-native-screens";
import { SafeAreaView } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { INSPECTOR_MIN_MAIN_WIDTH, nativeSidebarColumnWidth } from "../../lib/layout";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { WorkspaceTabsProvider, useWorkspaceTabs } from "./workspace/WorkspaceTabsContext";
import { WorkspaceNativeTabs } from "./workspace/WorkspaceNativeTabs.ios";
import { WorkspaceTabDock } from "./workspace/WorkspaceTabDock";
import { WorkspaceExtraTab } from "./workspace/WorkspaceExtraTab";
import { NAVIGATION_TAB_ORDER } from "./workspace/navigation-tab-order";
import {
  workspaceHasSectionSidebar,
  workspaceUsesColumns,
  type WorkspaceTab,
} from "./workspace/workspace-tabs-state";
import { useWorkspaceCompose } from "./workspace/useWorkspaceCompose";
import { selectedIssueKeyOf } from "../issues/issueParams";
import { isSettingsRoute, settingsOpenIn } from "../settings/settings-navigation";
import { workspaceRoutesOf } from "./workspace-overlay-routes";
import { setNativelyPoppingWorkspaceRoute } from "./workspace/workspace-detail-selection";
import { threadSelectionDeferral } from "./deferred-navigation";
import { useCollapsedSplitColumn } from "./useCollapsedSplitColumn";
import { useDeviceType, useNativeLayoutMetrics } from "../../native/native-layout-metrics";

import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "./AdaptiveWorkspaceLayout";
import { WorkspacePaneDivider } from "./workspace-pane-divider";
import { WorkspaceEmptyDetail } from "./WorkspaceEmptyDetail";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { NativeColumnContent as ColumnContent } from "../../native/NativeColumnContent.ios";
import {
  modalEnvelopeOptions,
  V5CardStackView,
  V5StackView,
} from "../../native/createV5StackNavigator.ios";
import {
  useNativeWorkspaceColumnsReady,
  useNativeWorkspaceColumnsSupported,
} from "../../native/NativeWorkspaceColumns";
import { V5StackHeader } from "../../native/V5StackHeader.ios";
import { InspectorColumnScreens } from "./inspector-host";
import { PaneContext } from "../../components/ui/Pane";
import {
  SplitHeaderAdjacentInspectorContext,
  SplitHeaderAdjacentSidebarContext,
  SplitHeaderSidebarFloatsContext,
  SplitHeaderSidebarSideContext,
} from "../../components/ui/splitHeaderCorners";
import { useWorkspaceSidebarHeaderItem } from "./useWorkspaceSidebarHeaderItem";
import type { AppNativeStackNavigationOptions } from "../../native/StackHeader";
import {
  detailScreenKey,
  nativeWorkspacePopAction,
  nextDetailScreenKeys,
  projectWorkspaceStack,
  partitionStackPresentations,
  reconcileStackScreens,
  isPresentedRoute,
} from "../../native/workspace-stack-projection";
import {
  NativePrimaryColumnContext,
  NativeWorkspaceInspectorContext,
  NativeWorkspaceModeContext,
  NativeWorkspaceTabActivityContext,
  WorkspaceColumnMetricsContext,
  WorkspaceSlotOptionsContext,
  slotScreenOptions,
} from "../../native/v5-workspace-context";

type ViewProps = ComponentProps<typeof NativeStackView>;
type Descriptor = ViewProps["descriptors"][string];
type Route = ViewProps["state"]["routes"][number];

const isPullRequestRoute = (route: Route) =>
  route.name === "PullRequest" ||
  route.name === "PullRequestFile" ||
  route.name === "PullRequestFiles";

const isIssueRoute = (route: Route) => route.name.startsWith("Issue");

type SectionSidebarTab = Extract<WorkspaceTab, "github" | "machines" | "usage" | "workflows">;

function asSectionSidebarTab(tab: WorkspaceTab | undefined): SectionSidebarTab | null {
  if (!tab || !workspaceHasSectionSidebar(tab)) return null;
  return tab === "github" || tab === "machines" || tab === "usage" || tab === "workflows"
    ? tab
    : null;
}

type SlotWorkspace = NonNullable<ReturnType<typeof useWorkspaceTabs>>;

interface WorkspaceStackSnapshot {
  readonly viewProps: ViewProps & { readonly nativeColumns: boolean };
  readonly primaryRoute: Route;
  readonly detail: Route[];
  readonly usesSplitView: boolean;
  readonly deviceType: ReturnType<typeof useDeviceType>;
  readonly onRootVisibilityChange: (visible: boolean) => void;
}

const WorkspaceStackSnapshotContext = createContext<WorkspaceStackSnapshot | null>(null);

const WorkspaceTabSlotBody = memo(function WorkspaceTabSlotBody(props: {
  readonly slotWorkspace: SlotWorkspace;
  readonly headerOnly: boolean;
  readonly snapshot: WorkspaceStackSnapshot;
}) {
  const { slotWorkspace, headerOnly, snapshot } = props;
  const { viewProps, primaryRoute, usesSplitView, deviceType, onRootVisibilityChange } = snapshot;
  const tab = slotWorkspace.settingsOpen ? "settings" : slotWorkspace.state.selectedTab;
  const page = headerOnly
    ? (workspaceTabPage(viewProps.state, tab, currentWorkspaceSelections(), {
        columns: workspaceTabColumns(Platform.OS, tab, usesSplitView),
        check: workspaceSelectionCheck,
        seedPullRequest: withKnownPullRequestSummary,
      }) as Route | undefined)
    : undefined;
  const detail = headerOnly ? (page ? [page] : []) : snapshot.detail;
  const slotDescriptors =
    page && !viewProps.descriptors[page.key]
      ? { ...viewProps.descriptors, [page.key]: viewProps.describe(page, true) }
      : viewProps.descriptors;
  const usesSplit =
    viewProps.nativeColumns &&
    (workspaceUsesColumns(slotWorkspace.state.selectedTab, slotWorkspace.settingsOpen) ||
      (deviceType === "pad" &&
        !slotWorkspace.settingsOpen &&
        workspaceHasSectionSidebar(slotWorkspace.state.selectedTab)));
  return usesSplit ? (
    <WorkspaceColumns
      {...viewProps}
      descriptors={slotDescriptors}
      primary={primaryRoute}
      detail={detail}
    />
  ) : (
    <V5CardStackView
      {...viewProps}
      onRootVisibilityChange={onRootVisibilityChange}
      onNativePopChange={followNativeCardPop}
      descriptors={slotDescriptors}
      state={{
        ...viewProps.state,
        routes: [primaryRoute, ...detail],
        index: detail.length,
        preloadedRoutes: [],
      }}
    />
  );
});

const WorkspaceTabSlot = memo(function WorkspaceTabSlot(props: {
  readonly slotWorkspace: SlotWorkspace;
  readonly headerOnly: boolean;
}) {
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const active = tabActivity?.active === true;
  const [retained, setRetained] = useState<WorkspaceStackSnapshot | null>(null);
  // Only subscribe the active tab (or an unseeded prewarmed tab) to live stack updates so push/pop
  // in one tab never re-renders hidden or prewarmed tabs, and inactive tabs keep their own routes.
  const live = active || retained === null ? use(WorkspaceStackSnapshotContext) : null;
  if (live !== null && retained !== live) {
    setRetained(live);
  }
  const snapshot = live ?? retained;
  if (snapshot === null) return null;

  return (
    <WorkspaceTabSlotBody
      slotWorkspace={props.slotWorkspace}
      headerOnly={props.headerOnly}
      snapshot={snapshot}
    />
  );
});

function renderWorkspaceTabSlot(slotWorkspace: SlotWorkspace, headerOnly: boolean) {
  return <WorkspaceTabSlot slotWorkspace={slotWorkspace} headerOnly={headerOnly} />;
}
function ColumnScreen(props: {
  readonly descriptor: Descriptor;
  readonly screenKey?: string;
  readonly primary?: boolean;
  readonly attached?: boolean;
  readonly animatesPush?: boolean;
  readonly columnWidth?: number;
  readonly backdropOffsetX?: number;
  readonly alignBackdropToWindow?: boolean;
  readonly disableAsciiWebView?: boolean;
  readonly selectedThreadKey?: string | null;
  readonly selectedPullRequestKey?: string | null;
  readonly selectedIssueKey?: string | null;
  readonly onDismiss: (routeKey: string, native: boolean) => void;
  readonly onAppearance: (
    type: "willAppear" | "didAppear" | "willDisappear" | "didDisappear",
    key: string,
  ) => void;
  readonly navigation: ViewProps["navigation"];
  readonly footer?: ReactNode;
}) {
  const { descriptor } = props;
  const { layout } = useAdaptiveWorkspaceLayout();
  // A collapsed split shows the primary column as the page itself, not as a sidebar.
  const sidebar = props.primary === true && layout.usesSplitView;
  // Options a screen set inside this workspace tab slot, over its route's.
  const options = slotScreenOptions(
    use(WorkspaceSlotOptionsContext),
    descriptor.route.key,
    descriptor.options,
  );
  const [presented, setPresented] = useState(false);
  const primaryColumn = props.primary
    ? {
        presented,
        selectedThreadKey: props.selectedThreadKey ?? null,
        selectedPullRequestKey: props.selectedPullRequestKey ?? null,
        selectedIssueKey: props.selectedIssueKey ?? null,
      }
    : null;
  const key = descriptor.route.key;
  return (
    <Stack.Screen
      screenKey={props.screenKey ?? key}
      activityMode={props.attached === false ? "detached" : "attached"}
      animatesPush={props.animatesPush}
      onDismiss={() => props.onDismiss(key, false)}
      onNativeDismiss={() => props.onDismiss(key, true)}
      onWillAppear={() => {
        props.onAppearance("willAppear", key);
        props.navigation.emit({ type: "transitionStart", target: key, data: { closing: false } });
      }}
      onDidAppear={() => {
        setPresented(true);
        props.onAppearance("didAppear", key);
        props.navigation.emit({ type: "transitionEnd", target: key, data: { closing: false } });
      }}
      onWillDisappear={() => {
        setPresented(false);
        props.onAppearance("willDisappear", key);
        props.navigation.emit({ type: "transitionStart", target: key, data: { closing: true } });
      }}
      onDidDisappear={() => {
        props.onAppearance("didDisappear", key);
        props.navigation.emit({ type: "transitionEnd", target: key, data: { closing: true } });
      }}
    >
      <PaneContext value={sidebar ? "sidebar" : "content"}>
        <NavigationContext value={descriptor.navigation}>
          <NavigationRouteContext value={descriptor.route}>
            <V5StackHeader
              options={options}
              canGoBack={!props.primary}
              column={props.primary ? "primary" : "detail"}
              columnWidth={props.columnWidth}
            />
            <ColumnContent
              primary={sidebar}
              column={props.primary ? "primary" : "detail"}
              backdropOffsetX={props.backdropOffsetX}
              alignBackdropToWindow={props.alignBackdropToWindow}
              disableAsciiWebView={props.disableAsciiWebView}
              showHeaderBackdrop={options.headerShown !== false}
              insetHorizontally={
                (options as AppNativeStackNavigationOptions).nativeContentInsetHorizontally
              }
            >
              <NativePrimaryColumnContext value={primaryColumn}>
                {/* The Settings slot swaps pages here; its column keeps its measured insets. */}
                <Fragment key={key}>{descriptor.render()}</Fragment>
              </NativePrimaryColumnContext>
            </ColumnContent>
            {props.footer}
          </NavigationRouteContext>
        </NavigationContext>
      </PaneContext>
    </Stack.Screen>
  );
}

function EmptyDetailHeader(props: { readonly columnWidth?: number }) {
  const sidebarItem = useWorkspaceSidebarHeaderItem();
  return (
    <V5StackHeader
      options={{
        headerShown: true,
        headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
        headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED ? { backgroundColor: "transparent" } : undefined,
        title: "",
        unstable_headerLeftItems: () => (sidebarItem ? [sidebarItem] : []),
      }}
      canGoBack={false}
      column="detail"
      columnWidth={props.columnWidth}
    />
  );
}

function WorkspaceColumns(
  props: ViewProps & { readonly primary: Route; readonly detail: Route[] },
) {
  const gt = useGT();
  const {
    layout,
    setPrimarySidebarVisible,
    toggleAuxiliaryPane,
    startNewTask,
    openWorkspaceTab,
    nativeInspectorWidth,
    setNativeInspectorWidth,
  } = useAdaptiveWorkspaceLayout();
  const { panes, sidebarByOrientation } = useWorkspacePaneState();
  const deviceType = useDeviceType();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const sharedColumns = use(WorkspaceColumnMetricsContext);
  const slotOptions = use(WorkspaceSlotOptionsContext);
  // UIKit can reserve a blank column if a rotation hides the inspector but still gives it a width.
  const inspectorWidth = panes.supportsAuxiliaryPane ? nativeInspectorWidth : 0;
  const resizeStartWidth = useRef(inspectorWidth);
  const settingsDetailIn = (detail: readonly Route[]) =>
    layout.usesSplitView && detail[0] && isSettingsRoute(detail[0].name) ? detail[0] : undefined;
  // Split screens must remain mounted while UIKit animates a detached route away.
  const [screens, setScreens] = useState({
    routes: props.detail,
    descriptors: props.descriptors,
    observedRoutes: props.detail,
    observedDescriptors: props.descriptors,
    completed: new Set<string>(),
    screenKeys: nextDetailScreenKeys(
      { slot: undefined, byRoute: {} },
      new Set(),
      props.detail,
      settingsDetailIn(props.detail)?.key,
    ),
  });
  const settingsSlot = settingsDetailIn(props.detail);
  if (
    screens.observedRoutes !== props.detail ||
    screens.observedDescriptors !== props.descriptors ||
    screens.screenKeys.slot !== settingsSlot?.key
  ) {
    const active = new Set(props.detail.map((route) => route.key));
    const routes = reconcileStackScreens(screens.routes, props.detail, screens.completed).filter(
      // The slot's native screen stays; the pages it showed, and any above them, just go.
      (route) => !settingsSlot || active.has(route.key) || !isSettingsRoute(route.name),
    );
    const retained = new Set(routes.map((route) => route.key));
    setScreens({
      routes,
      descriptors: Object.fromEntries(
        Object.entries({ ...screens.descriptors, ...props.descriptors }).filter(([key]) =>
          retained.has(key),
        ),
      ),
      observedRoutes: props.detail,
      observedDescriptors: props.descriptors,
      completed: new Set([...screens.completed].filter((key) => active.has(key))),
      screenKeys: nextDetailScreenKeys(
        screens.screenKeys,
        new Set(screens.routes.map((route) => route.key)),
        routes,
        settingsSlot?.key,
      ),
    });
  }

  const workspaceTabs = useWorkspaceTabs();
  const selectedTab = workspaceTabs?.state.selectedTab;
  const settingsOpen = workspaceTabs?.settingsOpen ?? false;
  const openNewTask = startNewTask;
  // The cover detail rail needs room for thread tools above the fixed tabs.
  const compose = useWorkspaceCompose();
  // Animating a detail change during prewarm can leave the columns at their pre-rotation size.
  // The page a tab opens with should also appear in place on first selection.
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const headerOnly = tabActivity?.headerOnly === true;
  const [shownPages, setShownPages] = useState({ headerOnly, keys: new Set<string>() });
  if (shownPages.headerOnly !== headerOnly)
    setShownPages({
      headerOnly,
      keys: headerOnly ? new Set() : new Set(props.detail.map((route) => route.key)),
    });
  const inspector = use(NativeWorkspaceInspectorContext);
  const activeDetailKey = props.detail.at(-1)?.key;
  // Every retained tab has its own split, and a column opened in a hidden one can stay open. The
  // page that registers an inspector is on top, and its tab keeps it until another page registers:
  // that happens after a push or pop commits, and letting go in between would close the column.
  const tabActive = tabActivity?.active === true;
  const [owned, setOwned] = useState<{ tabActive: boolean; routeKey: string | undefined }>({
    tabActive,
    routeKey: undefined,
  });
  let ownedRouteKey = owned.routeKey;
  if (activeDetailKey !== undefined && activeDetailKey === inspector.routeKey)
    ownedRouteKey = activeDetailKey;
  // A tab reopens on its own page, which may not be the one it owned.
  else if (tabActive && !owned.tabActive) ownedRouteKey = undefined;
  if (owned.tabActive !== tabActive || owned.routeKey !== ownedRouteKey)
    setOwned({ tabActive, routeKey: ownedRouteKey });
  const showInspector =
    tabActive &&
    inspector.visible &&
    ownedRouteKey !== undefined &&
    ownedRouteKey === inspector.routeKey;
  const hideInspector = () => {
    if (showInspector) toggleAuxiliaryPane();
  };
  const compactColumn = activeDetailKey ? "secondary" : "primary";
  const hostRef = useRef<SplitHostCommands>(null);
  const { followAppearance, onCollapse, onExpand } = useCollapsedSplitColumn({
    hostRef,
    usesSplitView: layout.usesSplitView,
    compactColumn,
    primaryKey: props.primary.key,
    navigation: props.navigation,
  });
  const threadParams = props.detail.findLast((route) => route.name === "Thread")?.params;
  const pullRequestParams = props.detail.findLast(isPullRequestRoute)?.params;
  const selectedPullRequestKey =
    pullRequestParams &&
    "environmentId" in pullRequestParams &&
    "host" in pullRequestParams &&
    "repository" in pullRequestParams &&
    "number" in pullRequestParams &&
    typeof pullRequestParams.environmentId === "string" &&
    typeof pullRequestParams.host === "string" &&
    typeof pullRequestParams.repository === "string" &&
    typeof pullRequestParams.number === "number"
      ? `${pullRequestParams.environmentId}:${pullRequestParams.host}:${pullRequestParams.repository}:${pullRequestParams.number}`
      : null;
  const selectedIssueKey = selectedIssueKeyOf(props.detail.findLast(isIssueRoute)?.params);
  const selectedThreadKey =
    threadParams &&
    "environmentId" in threadParams &&
    "threadId" in threadParams &&
    typeof threadParams.environmentId === "string" &&
    typeof threadParams.threadId === "string"
      ? scopedThreadKey(
          EnvironmentId.make(threadParams.environmentId),
          ThreadId.make(threadParams.threadId),
        )
      : null;
  const handleNativeDismiss = (key: string, native: boolean) => {
    setScreens((current) => ({
      ...current,
      routes: current.routes.filter((route) => route.key !== key),
      completed: new Set([...current.completed, key]),
    }));
    if (native) {
      const state = props.navigation.getState();
      const action = nativeWorkspacePopAction(state, key);
      if (action) props.navigation.dispatch(action);
    }
  };

  const primary = props.descriptors[props.primary.key];
  if (!primary) return null;
  const sectionSidebarTab =
    !settingsOpen && deviceType === "pad" ? asSectionSidebarTab(selectedTab) : null;
  const sectionDetailRoute = {
    ...props.primary,
    key: `${props.primary.key}:section-detail:${sectionSidebarTab ?? "none"}`,
  };
  const sectionDetailDefaults: NativeStackNavigationOptions = {
    headerShown: true,
    headerTransparent: NATIVE_LIQUID_GLASS_SUPPORTED,
    headerStyle: NATIVE_LIQUID_GLASS_SUPPORTED ? { backgroundColor: "transparent" } : undefined,
  };
  const sectionDetailOptions = slotScreenOptions(
    slotOptions,
    sectionDetailRoute.key,
    sectionDetailDefaults,
  );
  const primaryColumnWidth = nativeSidebarColumnWidth(layout);
  const portraitOverlay = sidebarByOrientation !== null && windowWidth < windowHeight;
  const sidebarFloats = portraitOverlay || (!sidebarByOrientation && layout.variant === "medium");
  const adjacentSidebarVisible =
    layout.usesSplitView &&
    !sidebarFloats &&
    (sidebarByOrientation ? sidebarByOrientation.landscape : panes.primarySidebarVisible);
  const adjacentInspectorVisible = layout.usesSplitView && showInspector;
  const measuredPrimaryWidth = sharedColumns?.byColumn.get("primary")?.width;
  const measuredInspectorWidth = sharedColumns?.byColumn.get("inspector")?.width;
  const effectivePrimaryWidth = measuredPrimaryWidth ?? primaryColumnWidth;
  const effectiveInspectorWidth = measuredInspectorWidth ?? inspectorWidth;
  const detailColumnWidth = layout.usesSplitView
    ? Math.max(
        INSPECTOR_MIN_MAIN_WIDTH,
        windowWidth -
          (adjacentSidebarVisible ? effectivePrimaryWidth : 0) -
          (adjacentInspectorVisible ? effectiveInspectorWidth : 0),
      )
    : undefined;
  const detailBackdropOffsetX = adjacentSidebarVisible ? effectivePrimaryWidth : 0;
  const inspectorBackdropOffsetX = Math.max(0, windowWidth - effectiveInspectorWidth);
  return (
    <SplitHeaderSidebarSideContext value="left">
      <SplitHeaderSidebarFloatsContext value={sidebarFloats}>
        <SplitHeaderAdjacentSidebarContext value={adjacentSidebarVisible}>
          <SplitHeaderAdjacentInspectorContext value={adjacentInspectorVisible}>
            <Split.Host
              ref={hostRef}
              testID="adaptive-workspace-layout"
              preferredSplitBehavior={
                !sidebarByOrientation && layout.variant === "medium" ? "overlay" : "tile"
              }
              portraitPreferredSplitBehavior={sidebarByOrientation ? "overlay" : undefined}
              portraitPreferredDisplayMode={
                sidebarByOrientation
                  ? sidebarDisplayMode(sidebarByOrientation.portrait, true)
                  : undefined
              }
              primaryBackgroundStyle={deviceType === "pad" ? "none" : "default"}
              topColumnForCollapsing={compactColumn}
              onCollapse={onCollapse}
              onExpand={() => {
                onExpand();
                // Native callbacks can outlive the render that created them, so decide from the live
                // router state. An expanded split has columns, so its tab gets a page beside the list.
                const live = props.navigation.getState();
                const { workspace } = workspaceRoutesOf(live.routes.slice(0, live.index + 1));
                if (workspace.some((route) => route.name !== "Home" && route.name !== "Settings"))
                  return;
                const tab = workspace.some((route) => route.name === "Settings")
                  ? "settings"
                  : NAVIGATION_TAB_ORDER.find((candidate) => workspaceTabs?.isTabActive(candidate));
                openWorkspaceTab(tab ?? "threads", { columns: true, keepPages: true });
              }}
              preferredDisplayMode={
                sidebarByOrientation
                  ? sidebarDisplayMode(sidebarByOrientation.landscape, false)
                  : sidebarDisplayMode(
                      // UIKit applies the mode as a collapsed split expands, before the new width reaches
                      // JS, so a collapsed split already carries the sidebar the expanded one will show.
                      (layout.usesSplitView
                        ? panes.primarySidebarVisible
                        : panes.primarySidebarWhenExpanded) ||
                        (!layout.usesSplitView && !activeDetailKey),
                      layout.variant === "medium",
                    )
              }
              onDisplayModeWillChange={({ nativeEvent }) => {
                if (layout.variant !== "medium") return;
                if (nativeEvent.nextDisplayMode === "oneOverSecondary")
                  setPrimarySidebarVisible(true);
                else if (nativeEvent.nextDisplayMode === "secondaryOnly")
                  setPrimarySidebarVisible(false);
              }}
              displayModeButtonVisibility="never"
              presentsWithGesture
              showInspector={showInspector}
              onInspectorHide={hideInspector}
              columnMetrics={{
                minimumPrimaryColumnWidth: layout.variant === "medium" ? primaryColumnWidth : 280,
                maximumPrimaryColumnWidth:
                  layout.variant === "medium"
                    ? primaryColumnWidth
                    : Math.max(380, primaryColumnWidth),
                preferredPrimaryColumnWidthOrFraction: primaryColumnWidth,
                minimumSecondaryColumnWidth: INSPECTOR_MIN_MAIN_WIDTH,
                // UIKit can retain its automatic width despite a new preference; constrain both edges.
                minimumInspectorColumnWidth: inspectorWidth,
                maximumInspectorColumnWidth: inspectorWidth,
                preferredInspectorColumnWidthOrFraction: inspectorWidth,
              }}
            >
              <Split.Column>
                <Stack.Host>
                  <ColumnScreen
                    descriptor={primary}
                    primary
                    columnWidth={layout.usesSplitView ? effectivePrimaryWidth : undefined}
                    backdropOffsetX={0}
                    alignBackdropToWindow={layout.usesSplitView}
                    disableAsciiWebView={layout.usesSplitView}
                    footer={
                      deviceType === "pad" ? <WorkspaceTabDock placement="column" /> : undefined
                    }
                    selectedThreadKey={selectedThreadKey}
                    selectedPullRequestKey={selectedPullRequestKey}
                    selectedIssueKey={selectedIssueKey}
                    onDismiss={handleNativeDismiss}
                    onAppearance={followAppearance}
                    navigation={props.navigation}
                  />
                </Stack.Host>
              </Split.Column>
              <Split.Column>
                <Stack.Host>
                  <Stack.Screen
                    screenKey="workspace-empty"
                    activityMode={
                      layout.usesSplitView && !activeDetailKey && sectionSidebarTab === null
                        ? "attached"
                        : "detached"
                    }
                  >
                    <PaneContext value="content">
                      <EmptyDetailHeader columnWidth={detailColumnWidth} />
                      <ColumnContent
                        column="empty-detail"
                        backdropOffsetX={detailBackdropOffsetX}
                        alignBackdropToWindow={layout.usesSplitView}
                        disableAsciiWebView={
                          !(layout.usesSplitView && !activeDetailKey && sectionSidebarTab === null)
                        }
                      >
                        <WorkspaceEmptyDetail
                          tab={settingsOpen ? "settings" : selectedTab}
                          onStartNewTask={
                            // The Duo's sidebar carries compose; iPad also offers the empty-state action.
                            deviceType === "duo-unfolded" && compose ? undefined : openNewTask
                          }
                        />
                      </ColumnContent>
                    </PaneContext>
                  </Stack.Screen>
                  {deviceType === "pad" && !settingsOpen ? (
                    <Stack.Screen
                      screenKey="workspace-section"
                      activityMode={
                        sectionSidebarTab !== null && layout.usesSplitView && !activeDetailKey
                          ? "attached"
                          : "detached"
                      }
                    >
                      <PaneContext value="content">
                        <NavigationContext value={primary.navigation}>
                          <NavigationRouteContext value={sectionDetailRoute}>
                            <V5StackHeader
                              options={sectionDetailOptions}
                              canGoBack={false}
                              column="detail"
                              columnWidth={detailColumnWidth}
                            />
                            <ColumnContent
                              column="detail"
                              backdropOffsetX={detailBackdropOffsetX}
                              alignBackdropToWindow={layout.usesSplitView}
                              disableAsciiWebView={
                                !(
                                  sectionSidebarTab !== null &&
                                  layout.usesSplitView &&
                                  !activeDetailKey
                                )
                              }
                              showHeaderBackdrop={sectionDetailOptions.headerShown !== false}
                            >
                              {sectionSidebarTab !== null && layout.usesSplitView ? (
                                <WorkspaceExtraTab
                                  key={sectionSidebarTab}
                                  tab={sectionSidebarTab}
                                />
                              ) : null}
                            </ColumnContent>
                          </NavigationRouteContext>
                        </NavigationContext>
                      </PaneContext>
                    </Stack.Screen>
                  ) : null}
                  {screens.routes.map((route) => {
                    const descriptor =
                      props.descriptors[route.key] ?? screens.descriptors[route.key];
                    const screenKey = detailScreenKey(screens.screenKeys, route.key);
                    const attached = props.detail.some((current) => current.key === route.key);
                    return descriptor ? (
                      <ColumnScreen
                        key={screenKey}
                        screenKey={screenKey}
                        descriptor={descriptor}
                        columnWidth={detailColumnWidth}
                        backdropOffsetX={detailBackdropOffsetX}
                        alignBackdropToWindow={layout.usesSplitView}
                        disableAsciiWebView={!attached || route.key !== activeDetailKey}
                        attached={attached}
                        animatesPush={!headerOnly && !shownPages.keys.has(route.key)}
                        onDismiss={handleNativeDismiss}
                        onAppearance={followAppearance}
                        navigation={props.navigation}
                      />
                    ) : null;
                  })}
                </Stack.Host>
              </Split.Column>
              <InspectorColumnScreens
                content={inspector.content}
                columnWidth={effectiveInspectorWidth}
                backdropOffsetX={inspectorBackdropOffsetX}
                alignBackdropToWindow={layout.usesSplitView}
                onClose={hideInspector}
                overlay={
                  showInspector ? (
                    <GestureHandlerRootView
                      style={[StyleSheet.absoluteFill, { zIndex: 100 }]}
                      pointerEvents="box-none"
                      collapsable={false}
                    >
                      <SafeAreaView
                        style={{ flex: 1 }}
                        edges={["left", "right"]}
                        pointerEvents="box-none"
                      >
                        <View className="flex-1" pointerEvents="box-none">
                          <View
                            className="absolute inset-y-0 left-0 w-[22px] flex-row"
                            pointerEvents="box-none"
                          >
                            <WorkspacePaneDivider
                              accessibilityLabel={gt`Resize inspector`}
                              currentWidth={inspectorWidth}
                              resizeDirection={-1}
                              onResizeStart={() => {
                                resizeStartWidth.current = inspectorWidth;
                              }}
                              onResizeBy={(delta) =>
                                setNativeInspectorWidth(resizeStartWidth.current + delta)
                              }
                            />
                          </View>
                        </View>
                      </SafeAreaView>
                    </GestureHandlerRootView>
                  ) : null
                }
              />
            </Split.Host>
          </SplitHeaderAdjacentInspectorContext>
        </SplitHeaderAdjacentSidebarContext>
      </SplitHeaderSidebarFloatsContext>
    </SplitHeaderSidebarSideContext>
  );
}

/**
 * Native Back takes a card off UIKit's stack when the pop starts. A selection that mounts before
 * the pop ends makes react-native-screens drop Home in that card's place, leaving the selection
 * with no Back, so thread selection waits until UIKit finishes or cancels the pop.
 */
function followNativeCardPop(key: string | null) {
  setNativelyPoppingWorkspaceRoute(key);
  threadSelectionDeferral.hold(key !== null);
}

function WorkspaceStackView(props: ViewProps & { readonly nativeColumns: boolean }) {
  const { describe, descriptors, nativeColumns, navigation, state } = props;
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const workspace = useWorkspaceTabs()!;
  // Native dismiss commits the route pop after the transition. Restore the dock
  // when the primary screen starts appearing, including interactive back gestures.
  const [primaryVisible, setPrimaryVisible] = useState(false);
  const metrics = useNativeLayoutMetrics();
  const projection = useMemo(
    () =>
      projectWorkspaceStack(state, (route) => {
        return isPresentedRoute(descriptors[route.key]?.options);
      }),
    [descriptors, state],
  );
  // The root's willDisappear reaches JS frames into the push, so hide the dock in the commit that
  // pushes; the native events still own every later change, including back gestures.
  const topDetailKey = projection.detail.at(-1)?.key;
  const [pushedDetailKey, setPushedDetailKey] = useState(topDetailKey);
  if (pushedDetailKey !== topDetailKey) {
    setPushedDetailKey(topDetailKey);
    if (topDetailKey !== undefined && primaryVisible) setPrimaryVisible(false);
  }
  const primaryRoute = projection.primary;
  const snapshot = useMemo<WorkspaceStackSnapshot | null>(
    () =>
      primaryRoute
        ? {
            viewProps: {
              describe,
              descriptors,
              nativeColumns,
              navigation,
              state,
            },
            primaryRoute,
            detail: projection.detail,
            usesSplitView: layout.usesSplitView,
            deviceType,
            onRootVisibilityChange: setPrimaryVisible,
          }
        : null,
    [
      describe,
      descriptors,
      deviceType,
      layout.usesSplitView,
      nativeColumns,
      navigation,
      primaryRoute,
      projection.detail,
      state,
    ],
  );
  // Detail-only histories must stay single-stack: placeholder descriptors cannot own sidebar actions or setOptions.
  if (!primaryRoute || !snapshot) return <V5StackView {...props} />;
  const primaryDescriptor = props.descriptors[primaryRoute.key]!;
  const baseRoute = { key: `${props.state.key}:workspace`, name: "Workspace" };
  const visibleRoute = projection.detail.at(-1) ?? primaryRoute;
  const usesSplitColumns = (tab: WorkspaceTab, settingsOpen: boolean) =>
    workspaceUsesColumns(tab, settingsOpen) ||
    (deviceType === "pad" && !settingsOpen && workspaceHasSectionSidebar(tab));
  const workspacePage = !usesSplitColumns(workspace.state.selectedTab, workspace.settingsOpen);
  const baseDescriptor: Descriptor = {
    ...primaryDescriptor,
    navigation: props.descriptors[visibleRoute.key]!.navigation,
    // Identify the real visible route under the stable envelope key, or useIsFocused closes media viewers.
    route: visibleRoute,
    // iOS takes the status bar style from this envelope screen, not from the screens inside the tabs.
    options: { headerShown: false, statusBarStyle: primaryDescriptor.options.statusBarStyle },
    render: () => (
      <WorkspaceStackSnapshotContext value={snapshot}>
        <WorkspaceNativeTabs
          tabsInSidebarColumn={props.nativeColumns && !workspacePage && deviceType === "pad"}
          hidden={
            projection.detail.length > 0 &&
            !primaryVisible &&
            !layout.usesSplitView &&
            (metrics?.verticalBarEdge ?? "none") === "none"
          }
        >
          {renderWorkspaceTabSlot}
        </WorkspaceNativeTabs>
      </WorkspaceStackSnapshotContext>
    ),
  };
  const overlays = partitionStackPresentations(projection.overlays, (route) => {
    return isPresentedRoute(props.descriptors[route.key]?.options);
  });
  const routes = [baseRoute, ...overlays.map((group) => group[0]!)];
  return (
    <NativeStackView
      presentationEnvelope
      {...props}
      state={{ ...props.state, routes, index: routes.length - 1, preloadedRoutes: [] }}
      descriptors={{
        ...Object.fromEntries(
          overlays.map((group) => {
            const route = group[0]!;
            const descriptor = props.descriptors[route.key]!;
            const visibleRoute = group.at(-1)!;
            return [
              route.key,
              {
                ...descriptor,
                navigation: props.descriptors[visibleRoute.key]!.navigation,
                route: visibleRoute,
                options: modalEnvelopeOptions(descriptor.options),
                // Before iOS 26 the JS columns wrap this whole navigator in the content pane.
                render: () => (
                  <PaneContext value={null}>
                    <V5CardStackView
                      {...props}
                      state={{
                        ...props.state,
                        routes: group,
                        index: group.length - 1,
                        preloadedRoutes: [],
                      }}
                    />
                  </PaneContext>
                ),
              },
            ];
          }),
        ),
        [baseRoute.key]: baseDescriptor,
      }}
    />
  );
}

function WorkspaceStackNavigator({
  id,
  initialRouteName,
  UNSTABLE_routeNamesChangeBehavior,
  children,
  layout,
  screenListeners,
  screenOptions,
  screenLayout,
  UNSTABLE_router,
  ...rest
}: NativeStackNavigatorProps) {
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const nativeWorkspaceColumnsReady = useNativeWorkspaceColumnsReady();
  const { state, describe, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    StackNavigationState<ParamListBase>,
    StackRouterOptions,
    StackActionHelpers<ParamListBase>,
    NativeStackNavigationOptions,
    NativeStackNavigationEventMap
  >(StackRouter, {
    id,
    initialRouteName,
    UNSTABLE_routeNamesChangeBehavior,
    children,
    layout,
    screenListeners,
    screenOptions,
    screenLayout,
    UNSTABLE_router,
  });
  if (!nativeWorkspaceColumnsReady) return null;
  const settingsOpen = settingsOpenIn(
    state.routes.slice(0, state.index + 1).filter((route) => {
      return !isPresentedRoute(descriptors[route.key]?.options);
    }),
  );
  return (
    <NativeWorkspaceModeContext value={usesNativeWorkspaceColumns}>
      <NavigationContent>
        <WorkspaceTabsProvider settingsOpen={settingsOpen}>
          <WorkspaceStackView
            nativeColumns={usesNativeWorkspaceColumns}
            {...rest}
            state={state}
            describe={describe}
            descriptors={descriptors}
            navigation={navigation}
          />
        </WorkspaceTabsProvider>
      </NavigationContent>
    </NativeWorkspaceModeContext>
  );
}

type WorkspaceTypeBag<
  ParamList extends ParamListBase,
  NavigatorID extends string | undefined,
> = Omit<NativeStackTypeBag<ParamList, NavigatorID>, "Navigator"> & {
  Navigator: typeof WorkspaceStackNavigator;
};

export function createWorkspaceStackNavigator<
  const ParamList extends ParamListBase,
  const NavigatorID extends string | undefined = string | undefined,
  const TypeBag extends NavigatorTypeBagBase = WorkspaceTypeBag<ParamList, NavigatorID>,
  const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config?: Config): TypedNavigator<TypeBag, Config> {
  return createNavigatorFactory(WorkspaceStackNavigator)(config);
}

function sidebarDisplayMode(visible: boolean, overlay: boolean) {
  if (!visible) return "secondaryOnly";
  return overlay ? "oneOverSecondary" : "oneBesideSecondary";
}
