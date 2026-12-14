import type { NavigationState } from "@react-navigation/native";
import { androidWorkspaceNavigationState } from "../../../lib/android-workspace-navigation";
import {
  isSettingsRoute,
  settingsNavigationState,
  settingsOpenIn,
} from "../../settings/settings-navigation";
import type { WorkspaceTab } from "./workspace-tabs-state";
import { rememberedSettingsPage, workspaceSelectionsIn } from "./workspace-tab-navigation";

/** Settings joins the two list tabs as a top-level Android destination. */
export type AndroidWorkspaceNavigationTab = WorkspaceTab | "settings";

const WORKSPACE_ROUTES = new Set(["Home", "Thread", "PullRequest", "Issue"]);

/** The Settings tab resets over Home alone so stale chat and PR history is dropped. */
export function androidWorkspaceTabNavigationState(
  state: NavigationState,
  tab: AndroidWorkspaceNavigationTab,
  columns = false,
) {
  const home = androidWorkspaceNavigationState(state);
  if (tab !== "settings") return home;
  const page = columns
    ? rememberedSettingsPage(workspaceSelectionsIn(state.routes, {}))
    : undefined;
  const current = state.routes.find((route) => route.name === page);
  return settingsNavigationState(state, page, current?.params);
}

/** Settings stays selected while one of its pages is the topmost workspace route. */
export function androidWorkspaceSettingsOpen(state: NavigationState): boolean {
  return settingsOpenIn(
    state.routes
      .slice(0, state.index + 1)
      .filter((route) => WORKSPACE_ROUTES.has(route.name) || isSettingsRoute(route.name)),
  );
}

/** True when the root stack already matches the target Android tab so no reset is needed. */
export function isAndroidWorkspaceTabSettled(
  state: Pick<NavigationState, "index" | "routes">,
  tab: AndroidWorkspaceNavigationTab,
  usesSplitView: boolean,
): boolean {
  const alreadyHome = state.routes.length === 1 && state.routes[0]?.name === "Home";
  if (tab === "settings") {
    if (!usesSplitView) return alreadyHome;
    return androidWorkspaceSettingsOpen(state as NavigationState);
  }
  return alreadyHome;
}

/** Avoids redundant `CommonActions.reset` calls when tapping tabs while already at `[Home]` or Settings. */
export function shouldDispatchAndroidWorkspaceTabReset(
  state: Pick<NavigationState, "index" | "routes">,
  tab: AndroidWorkspaceNavigationTab,
  usesSplitView: boolean,
): boolean {
  if (tab === "settings" && usesSplitView) {
    // Re-tapping Settings from a nested Settings subpage still resets to its remembered category.
    const isTopLevelSettings =
      androidWorkspaceSettingsOpen(state as NavigationState) && state.routes.length <= 3;
    return !isTopLevelSettings;
  }
  return !isAndroidWorkspaceTabSettled(state, tab, usesSplitView);
}

/** Frame 0 before navigation state settles (undefined) still hosts the compact Android tab bar. */
export function showsCompactAndroidFloatingTabs(
  usesSplitView: boolean,
  workspaceRouteName: string | undefined,
): boolean {
  return (
    !usesSplitView &&
    (workspaceRouteName === undefined ||
      workspaceRouteName === "Home" ||
      isSettingsRoute(workspaceRouteName))
  );
}
