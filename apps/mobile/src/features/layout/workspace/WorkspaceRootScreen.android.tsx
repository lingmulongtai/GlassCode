import { useGT } from "gt-react-native";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import { useEnabledNavigationTabs } from "./navigation-tabs";
import { NAVIGATION_TAB_ORDER } from "./navigation-tab-order";
import { WorkspaceExtraTab } from "./WorkspaceExtraTab";
import { use, useCallback, useMemo, type ReactNode } from "react";
import { Keyboard, View } from "react-native";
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
  useHasWorkspaceAppBar,
  WorkspaceAppBarScope,
} from "../../../components/ui/WorkspaceAppBar.android";
import { usePaneRole } from "../../../components/ui/Pane";
import { AndroidWorkspaceSidebar } from "./AndroidWorkspaceSidebar.android";
import { workspaceUsesColumns, type WorkspaceTab } from "./workspace-tabs-state";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";
import { useHardwareBack } from "../../../lib/backHandler";

const TABS: readonly WorkspaceTab[] = NAVIGATION_TAB_ORDER;
const COMPACT_TABS: readonly AndroidWorkspaceNavigationTab[] = [...TABS, "settings"];

export function WorkspaceRootScreen() {
  return usePaneRole() === "sidebar" ? <AndroidWorkspaceSidebar /> : <WorkspaceRoot />;
}

function WorkspaceRoot() {
  const gt = useGT();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const hasOuterAppBarScope = useHasOuterWorkspaceAppBarScope();
  const hasActiveOuterAppBar = useHasWorkspaceAppBar();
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
  // Each pane gets values for its own tab, so switching tabs leaves every pane's context alone
  // and hidden panes do not re-render.
  const panes = useMemo(() => {
    const paneFor = (paneTab: AndroidWorkspaceNavigationTab) => {
      const bottomClearance = layout.usesSplitView
        ? controls.bottomClearance
        : floatingTabsEnabled
          ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize
          : paneTab === "threads"
            ? fabClearance + 16
            : 16;
      return {
        context: { ...controls, bottomClearance },
        insets: layout.usesSplitView
          ? insets
          : floatingTabsEnabled
            ? paneTab === "settings" || !workspaceUsesColumns(paneTab)
              ? { ...insets, bottom: bottomClearance }
              : insets
            : { ...insets, bottom: 0 },
      };
    };
    return Object.fromEntries(COMPACT_TABS.map((paneTab) => [paneTab, paneFor(paneTab)])) as Record<
      AndroidWorkspaceNavigationTab,
      ReturnType<typeof paneFor>
    >;
  }, [controls, layout.usesSplitView, floatingTabsEnabled, insets, fabClearance, fabSize]);
  const selectTab = useSelectWorkspaceTab();
  const handleSelectPaneTab = (next: AndroidWorkspaceNavigationTab) => {
    if (next === "settings") {
      if (compact) {
        Keyboard.dismiss();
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
      <WorkspaceTabsContext value={panes[paneTab].context}>
        <SafeAreaInsetsContext value={panes[paneTab].insets}>
          {paneTab === "settings" ? (
            <SettingsListScreen sidebar={false} selected={null} workspaceRoot />
          ) : paneTab === "threads" ? (
            <HomeRouteScreen />
          ) : paneTab === "usage" || paneTab === "workflows" || paneTab === "github" ? (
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
                      ? gt("Issues", { $context: "screen title, list of issues" })
                      : gt("Pull requests")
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
        </SafeAreaInsetsContext>
      </WorkspaceTabsContext>
    ),
    [adjacentSidebar, gt, layout.usesSplitView, panes, workspacePageWidth],
  );

  return (
    <AndroidTabPagerProvider>
      <WorkspaceTabsContext value={panes[activeTab].context}>
        <View className="flex-1 bg-transparent">
          {!layout.usesSplitView ? (
            <NativeStackScreenOptions options={{ headerShown: false }} />
          ) : null}
          {enabled.length === 0 && activeTab !== "settings" ? (
            <SafeAreaInsetsContext value={panes[activeTab].insets}>
              {layout.usesSplitView ? (
                <View className="flex-1 bg-transparent" />
              ) : (
                <WorkspaceNoTabs />
              )}
            </SafeAreaInsetsContext>
          ) : (
            <WorkspaceAppBarScope enabled={!layout.usesSplitView && !hasActiveOuterAppBar}>
              <WorkspaceTabPanes
                tabs={compact ? COMPACT_TABS : TABS}
                preloadTabs={swipeTabs}
                swipeTabs={swipeTabs}
                swipeEnabled={compact && searchResting === true}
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
