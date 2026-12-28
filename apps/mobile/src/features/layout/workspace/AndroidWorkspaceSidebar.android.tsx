import { useCallback, useMemo, type ReactNode } from "react";
import { useAndroidFloatingTabs } from "../../settings/appearance/AppearancePreferencesProvider";
import { WorkspaceNoTabs } from "./WorkspaceNoTabs";
import {
  useEnabledNavigationTabs,
  useHiddenNavigationTabs,
  useNavigationTabOrder,
} from "./navigation-tabs";
import { NAVIGATION_TAB_ORDER, visibleNavigationTabs } from "./navigation-tab-order";
import { useNavigationState } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { FLOATING_TABS } from "./floating-workspace-tabs";
import { View } from "react-native";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { PullRequestsScreen } from "../../pull-requests/PullRequestsScreen";
import { ListSearchToolbar } from "./ListSearchToolbar.android";
import { IssuesScreen } from "../../issues/IssuesScreen";
import { selectedIssueKey } from "../../issues/issueParams";
import { selectedPullRequestKey } from "../../pull-requests/pullRequestSelection";
import { AndroidHomeFabLayout } from "../../home/AndroidHomeFab";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useAndroidWorkspaceRoot } from "./AndroidWorkspaceTabsProvider";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "./WorkspaceTabsContext";
import { WorkspaceTabPanes } from "./WorkspaceTabPanes";
import { WorkspaceSectionSidebar } from "./WorkspaceSectionSidebar";
import { GitHubSlotSwitcher } from "./GitHubSlotSwitcher";
import { WorkspaceThreadSidebar } from "./WorkspaceThreadSidebar";
import type { WorkspaceTab } from "./workspace-tabs-state";
import { WorkspaceAppBarScope } from "../../../components/ui/WorkspaceAppBar.android";

function SidebarFabShell(props: {
  readonly disabled?: boolean;
  readonly onStartNewTask: () => void;
  readonly children: ReactNode;
}) {
  // Settings replaces the workspace with its own two-pane shell; top-level tabs keep the sidebar.
  const coveredByPage = useAndroidWorkspaceRoot()?.settingsOpen ?? false;
  return (
    <AndroidHomeFabLayout
      sidebar
      disabled={coveredByPage || props.disabled}
      onStartNewTask={props.onStartNewTask}
    >
      {props.children}
    </AndroidHomeFabLayout>
  );
}

/** The Home route in the sidebar column: the selected tab's list. */
export function AndroidWorkspaceSidebar() {
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const controls = useWorkspaceTabControls()!;
  const selectedTab = useWorkspaceTabsSelector((state) => state.selectedTab)!;
  const enabled = useEnabledNavigationTabs();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const preloadTabs = visibleNavigationTabs(order, hidden, 4);
  const insets = useSafeAreaInsets();
  const { fabSize } = useAndroidControlSizing();
  const { revealPrimarySidebar, startNewTask } = useAdaptiveWorkspaceLayout();
  const selectedPullRequest = useNavigationState(selectedPullRequestKey);
  const selectedIssue = useNavigationState(selectedIssueKey);
  const bottomClearance = floatingTabsEnabled
    ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize
    : 16;
  const context = useMemo(() => ({ ...controls, bottomClearance }), [controls, bottomClearance]);
  const renderTab = useCallback(
    (tab: WorkspaceTab) =>
      tab === "threads" ? (
        <WorkspaceThreadSidebar />
      ) : tab === "usage" || tab === "workflows" || tab === "github" || tab === "machines" ? (
        <WorkspaceSectionSidebar tab={tab} />
      ) : tab === "issues" ? (
        <IssuesScreen
          sidebar
          selectedIssueKey={selectedIssue}
          listHeaderTop={<GitHubSlotSwitcher active="issues" className="px-3 pt-1.5" />}
          renderFrame={(filters, list) => (
            <View className="flex-1 bg-transparent">
              <ListSearchToolbar
                tab="issues"
                filters={filters}
                onRequestVisibility={revealPrimarySidebar}
              />
              <ScreenContent insetHorizontal>{list}</ScreenContent>
            </View>
          )}
        />
      ) : (
        <PullRequestsScreen
          sidebar
          selectedPullRequestKey={selectedPullRequest}
          listHeaderTop={<GitHubSlotSwitcher active="pullRequests" className="px-3 pt-1.5" />}
          renderFrame={(filters, list) => (
            <View className="flex-1 bg-transparent">
              <ListSearchToolbar
                tab="pullRequests"
                filters={filters}
                onRequestVisibility={revealPrimarySidebar}
              />
              <ScreenContent insetHorizontal>{list}</ScreenContent>
            </View>
          )}
        />
      ),
    [revealPrimarySidebar, selectedIssue, selectedPullRequest],
  );
  if (enabled.length === 0) return <WorkspaceNoTabs />;
  return (
    <WorkspaceTabsContext value={context}>
      <SidebarFabShell disabled={selectedTab !== "threads"} onStartNewTask={startNewTask}>
        <WorkspaceAppBarScope>
          <WorkspaceTabPanes
            tabs={NAVIGATION_TAB_ORDER}
            preloadTabs={preloadTabs}
            deferActivity={false}
            selected={selectedTab}
            renderTab={renderTab}
          />
        </WorkspaceAppBarScope>
      </SidebarFabShell>
    </WorkspaceTabsContext>
  );
}
