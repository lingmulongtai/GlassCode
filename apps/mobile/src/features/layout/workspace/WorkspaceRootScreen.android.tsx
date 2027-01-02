import { useGT } from "gt-react-native";
import { AndroidHomeFabLayout } from "../../home/AndroidHomeFab";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { useEnabledNavigationTabs } from "./navigation-tabs";
import { NAVIGATION_TAB_ORDER } from "./navigation-tab-order";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { use, useCallback, useMemo, type ReactNode } from "react";
import { View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { AppBar } from "../../../components/ui/AppBar";
import { WorkspaceEmptyDetail } from "../WorkspaceEmptyDetail";
import { SplitHeaderAdjacentSidebarContext } from "../../../components/ui/splitHeaderContexts";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { HomeRouteScreen } from "../../home/HomeRouteScreen";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { SettingsListScreen } from "../../settings/SettingsRouteScreen";
import { ListSearchToolbar } from "./ListSearchToolbar.android";
import { IssuesScreen } from "../../issues/IssuesScreen";
import { useAdaptiveWorkspaceLayout } from "../AdaptiveWorkspaceLayout";
import { WorkspaceSettledContentWidthContext } from "../workspace-content-width";
import { AndroidWorkspaceNavigation, FloatingWorkspaceTabs } from "./AndroidWorkspaceNavigation";
import { useAndroidWorkspaceRoot } from "./AndroidWorkspaceTabsProvider";
import type { AndroidWorkspaceNavigationTab } from "./android-workspace-tabs";
import { FLOATING_TABS } from "./floating-workspace-tabs";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "./WorkspaceTabsContext";
import { WorkspaceTabPanes } from "./WorkspaceTabPanes";
import { AndroidTabPagerProvider } from "./AndroidTabPagerContext";
import { useHiddenNavigationTabs, useNavigationTabOrder } from "./navigation-tabs";
import { visibleNavigationTabs } from "./navigation-tab-order";
import {
  useHasOuterWorkspaceAppBarScope,
  WorkspaceAppBarScope,
} from "../../../components/ui/WorkspaceAppBar.android";
import { usePaneRole } from "../../../components/ui/Pane";
import { AndroidWorkspaceSidebar } from "./AndroidWorkspaceSidebar.android";
import { workspaceUsesColumns, type WorkspaceTab } from "./workspace-tabs-state";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useHardwareBack } from "../../../lib/backHandler";
import { dismissKeyboardSafely } from "../../../lib/dismissKeyboard";

const TABS: readonly WorkspaceTab[] = [...NAVIGATION_TAB_ORDER, "workflows"];
const COMPACT_TABS: readonly AndroidWorkspaceNavigationTab[] = [...TABS, "settings"];

export function WorkspaceRootScreen() {
  return usePaneRole() === "sidebar" ? <AndroidWorkspaceSidebar /> : <WorkspaceRoot />;
}

function WorkspaceRoot() {
  const gt = useGT();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const hasOuterAppBarScope = useHasOuterWorkspaceAppBarScope();
  const { layout, startNewTask, workspacePageWidth } = useAdaptiveWorkspaceLayout();
  const adjacentSidebar = use(SplitHeaderAdjacentSidebarContext);
  const root = useAndroidWorkspaceRoot();
  const controls = useWorkspaceTabControls()!;
  const tab = useWorkspaceTabsSelector((state) => state.selectedTab)!;
  const compact = !layout.usesSplitView;
  const activeTab: AndroidWorkspaceNavigationTab =
    compact && root?.compactSettingsTab ? "settings" : tab;
  const searchResting = useWorkspaceTabsSelector(
    (state) => state.tabs[activeTab].searchMode === "resting",
  );
  const enabled = useEnabledNavigationTabs();
  const tabOrder = useNavigationTabOrder();
  const hiddenTabs = useHiddenNavigationTabs();
  const visibleWorkspaceTabs = visibleNavigationTabs(tabOrder, hiddenTabs, 4);
  const swipeTabs: readonly AndroidWorkspaceNavigationTab[] = compact
    ? [...visibleWorkspaceTabs, "settings"]
    : visibleWorkspaceTabs;
  const insets = useSafeAreaInsets();
  const { fabClearance, fabSize } = useAndroidControlSizing();
  const paneInsets = useMemo(
    () => (layout.usesSplitView || floatingTabsEnabled ? insets : { ...insets, bottom: 0 }),
    [layout.usesSplitView, floatingTabsEnabled, insets],
  );
  // Keep context references stable across tab switches so hidden panes do not re-render.
  const paneContext = useMemo(() => {
    const bottomClearance = layout.usesSplitView
      ? controls.bottomClearance
      : floatingTabsEnabled
        ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + Math.max(60, fabSize) + 12
        : fabClearance + 16;
    return { ...controls, bottomClearance };
  }, [controls, layout.usesSplitView, floatingTabsEnabled, insets.bottom, fabClearance, fabSize]);
  const selectTab = useSelectWorkspaceTab();
  const handleSelectPaneTab = (next: AndroidWorkspaceNavigationTab) => {
    if (next === "settings") {
      if (compact) {
        dismissKeyboardSafely();
        root?.setCompactSettingsTab(true);
      } else {
        selectTab("settings");
      }
      return;
    }
    root?.setCompactSettingsTab(false);
    selectTab(next);
  };
  // Tabs are panes of Home, not routes, so Back has nothing to pop and would leave the app.
  // An open search keeps Back for itself.
  useHardwareBack(
    activeTab !== "threads" && enabled.includes("threads") && searchResting === true,
    () => {
      handleSelectPaneTab("threads");
      return true;
    },
  );

  const renderTab = useCallback(
    (paneTab: AndroidWorkspaceNavigationTab) => (
      <WorkspaceTabsContext value={paneContext}>
        <SafeAreaInsetsContext value={paneInsets}>
          <AndroidHomeFabLayout
            disabled={layout.usesSplitView || paneTab !== "threads"}
            reserveSafeAreaBottom={paneTab === "settings" || !workspaceUsesColumns(paneTab)}
            onStartNewTask={startNewTask}
          >
            {paneTab === "settings" ? (
              <SettingsListScreen sidebar={false} selected={null} workspaceRoot />
            ) : paneTab === "threads" ? (
              <HomeRouteScreen />
            ) : paneTab === "usage" ||
              paneTab === "workflows" ||
              paneTab === "github" ||
              paneTab === "machines" ? (
              <WorkspacePageFrame width={workspacePageWidth ?? null}>
                <WorkspaceExtraTab tab={paneTab} />
              </WorkspacePageFrame>
            ) : layout.usesSplitView ? (
              <>
                <NativeStackScreenOptions options={{ headerShown: false }} />
                <AppBar
                  embedded
                  title={
                    adjacentSidebar
                      ? ""
                      : paneTab === "issues"
                        ? gt({ context: "screen title, list of issues" })`Issues`
                        : gt`Pull requests`
                  }
                />
                <WorkspaceEmptyDetail tab={paneTab} />
              </>
            ) : paneTab === "issues" ? (
              <IssuesScreen
                renderFrame={(filters, list) => (
                  <>
                    <ListSearchToolbar tab="issues" filters={filters} />
                    <ScreenContent>{list}</ScreenContent>
                  </>
                )}
              />
            ) : (
              <PullRequestsScreen
                renderFrame={(filters, list) => (
                  <>
                    <ListSearchToolbar tab="pullRequests" filters={filters} />
                    <ScreenContent>{list}</ScreenContent>
                  </>
                )}
              />
            )}
          </AndroidHomeFabLayout>
        </SafeAreaInsetsContext>
      </WorkspaceTabsContext>
    ),
    [
      adjacentSidebar,
      gt,
      layout.usesSplitView,
      paneContext,
      paneInsets,
      startNewTask,
      workspacePageWidth,
    ],
  );

  return (
    <AndroidTabPagerProvider>
      <WorkspaceTabsContext value={paneContext}>
        <View className="flex-1 bg-transparent">
          {!layout.usesSplitView ? (
            <NativeStackScreenOptions options={{ headerShown: false }} />
          ) : null}
          {enabled.length === 0 && activeTab !== "settings" ? (
            <SafeAreaInsetsContext value={paneInsets}>
              {layout.usesSplitView ? (
                <View className="flex-1 bg-transparent" />
              ) : (
                <WorkspaceNoTabs />
              )}
            </SafeAreaInsetsContext>
          ) : (
            <WorkspaceAppBarScope enabled={!layout.usesSplitView && !hasOuterAppBarScope}>
              <WorkspaceTabPanes
                tabs={compact ? COMPACT_TABS : TABS}
                preloadTabs={compact ? swipeTabs : []}
                swipeTabs={swipeTabs}
                swipeEnabled={compact}
                swipeGestureEnabled={compact && searchResting === true}
                deferActivity={true}
                selected={activeTab}
                onSelectTab={handleSelectPaneTab}
                renderTab={renderTab}
              />
            </WorkspaceAppBarScope>
          )}
          {layout.usesSplitView || hasOuterAppBarScope ? null : floatingTabsEnabled ? (
            <FloatingWorkspaceTabs fillWidth onNewThread={startNewTask} />
          ) : (
            <AndroidWorkspaceNavigation onNewThread={startNewTask} />
          )}
        </View>
      </WorkspaceTabsContext>
    </AndroidTabPagerProvider>
  );
}

// Hidden, the page sits in the narrower pane beside the list; laying it out at the width it opens
// at keeps measured bars and breakpoints from catching up a frame after it appears.
function WorkspacePageFrame(props: {
  readonly width: number | null;
  readonly children: ReactNode;
}) {
  if (props.width === null) return props.children;
  return (
    <WorkspaceSettledContentWidthContext value={props.width}>
      <View style={{ flex: 1, width: props.width }}>{props.children}</View>
    </WorkspaceSettledContentWidthContext>
  );
}
