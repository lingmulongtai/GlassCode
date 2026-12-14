import { useGT } from "gt-react-native";
import { Platform } from "react-native";

import { usePaneRole } from "../../components/ui/Pane";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "./adaptive-workspace-context";
import { useAndroidWorkspaceRoot } from "./workspace/AndroidWorkspaceTabsProvider";
import { useWorkspaceTabsSelector } from "./workspace/WorkspaceTabsContext";
import { workspaceHasSectionSidebar } from "./workspace/workspace-tabs-state";

/** The content pane's sidebar button, or null where there's no sidebar beside it to toggle. */
export function useSidebarToggle() {
  const gt = useGT();
  const role = usePaneRole();
  const { layout, togglePrimarySidebar } = useAdaptiveWorkspaceLayout();
  const { panes, sidebarToggleable } = useWorkspacePaneState();
  const androidSettingsOpen = useAndroidWorkspaceRoot()?.settingsOpen ?? false;
  const androidSectionSidebarToggleable = useWorkspaceTabsSelector(
    (state) =>
      !sidebarToggleable &&
      Platform.OS === "android" &&
      layout.usesSplitView &&
      !androidSettingsOpen &&
      workspaceHasSectionSidebar(state.selectedTab),
  );
  if (role !== "content" || (!sidebarToggleable && !androidSectionSidebarToggleable)) return null;
  const maximizes = panes.primarySidebarVisible && layout.variant !== "medium";
  return {
    visible: panes.primarySidebarVisible,
    accessibilityLabel: panes.primarySidebarVisible
      ? maximizes
        ? gt("Maximize content")
        : gt("Hide sidebar")
      : gt("Show sidebar"),
    icon: maximizes ? "arrow.up.left.and.arrow.down.right" : "sidebar.left",
    onPress: togglePrimarySidebar,
  } as const;
}
