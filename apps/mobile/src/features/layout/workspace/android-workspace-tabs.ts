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

export const SPLIT_TAB_RESET_COALESCE_MS = 120;

export interface AndroidWorkspaceTabIntent {
  readonly generation: number;
  readonly tab: AndroidWorkspaceNavigationTab;
  readonly usesSplitView: boolean;
}

export type AndroidWorkspaceTabSelectDecision =
  | { readonly kind: "settled"; readonly generation: number }
  | {
      readonly kind: "pending";
      readonly intent: AndroidWorkspaceTabIntent;
      readonly delayMs: number;
    };

export type AndroidWorkspaceTabFlushDecision =
  | { readonly kind: "skip" }
  | { readonly kind: "clear" }
  | {
      readonly kind: "dispatch";
      readonly intent: AndroidWorkspaceTabIntent;
      readonly targetNavTab: AndroidWorkspaceNavigationTab;
    };

export type AndroidWorkspaceTabCommitDecision =
  | { readonly kind: "idle" }
  | { readonly kind: "settled"; readonly generation: number }
  | { readonly kind: "reconcile-now"; readonly intent: AndroidWorkspaceTabIntent };

/**
 * Monotonic latest-tap-wins controller for Android workspace tab resets.
 * Ensures superseded rapid taps (e.g. GitHub -> Settings -> Chats on tablet) cancel pending
 * resets before dispatch, never let an earlier in-flight commit strand the pill/content out of
 * sync, and reconcile immediately when leaving Settings or overriding a superseded commit.
 */
export function createAndroidWorkspaceTabController(
  splitCoalesceMs = SPLIT_TAB_RESET_COALESCE_MS,
) {
  let generation = 0;
  let latestIntent: AndroidWorkspaceTabIntent | null = null;
  let inFlightReset: AndroidWorkspaceTabIntent | null = null;

  return {
    getGeneration: () => generation,
    getLatestIntent: () => latestIntent,
    getInFlightReset: () => inFlightReset,
    resetAll: () => {
      latestIntent = null;
      inFlightReset = null;
    },
    selectTab(input: {
      readonly tab: AndroidWorkspaceNavigationTab;
      readonly usesSplitView: boolean;
      readonly rootState: Pick<NavigationState, "index" | "routes">;
    }): AndroidWorkspaceTabSelectDecision {
      generation += 1;
      const needsReset = shouldDispatchAndroidWorkspaceTabReset(
        input.rootState,
        input.tab,
        input.usesSplitView,
      );
      if (!needsReset && inFlightReset === null) {
        latestIntent = null;
        return { kind: "settled", generation };
      }
      const intent: AndroidWorkspaceTabIntent = {
        generation,
        tab: input.tab,
        usesSplitView: input.usesSplitView,
      };
      latestIntent = intent;
      let delayMs = 0;
      if (input.usesSplitView) {
        const leavingSettings =
          input.tab !== "settings" &&
          (inFlightReset?.tab === "settings" ||
            androidWorkspaceSettingsOpen(input.rootState as NavigationState));
        delayMs = leavingSettings ? 0 : splitCoalesceMs;
      }
      return { kind: "pending", intent, delayMs };
    },
    prepareFlush(
      rootState: Pick<NavigationState, "index" | "routes"> | undefined,
    ): AndroidWorkspaceTabFlushDecision {
      const intent = latestIntent;
      if (intent === null) return { kind: "skip" };
      if (!rootState) {
        latestIntent = null;
        inFlightReset = null;
        return { kind: "clear" };
      }
      const supersedesInFlight = inFlightReset !== null && inFlightReset.tab !== intent.tab;
      if (
        !supersedesInFlight &&
        !shouldDispatchAndroidWorkspaceTabReset(rootState, intent.tab, intent.usesSplitView)
      ) {
        latestIntent = null;
        inFlightReset = null;
        return { kind: "clear" };
      }
      inFlightReset = intent;
      const targetNavTab: AndroidWorkspaceNavigationTab =
        !intent.usesSplitView && intent.tab === "settings" ? "threads" : intent.tab;
      return { kind: "dispatch", intent, targetNavTab };
    },
    onNavigationStateCommitted(
      state: Pick<NavigationState, "index" | "routes">,
    ): AndroidWorkspaceTabCommitDecision {
      if (
        inFlightReset !== null &&
        isAndroidWorkspaceTabSettled(state, inFlightReset.tab, inFlightReset.usesSplitView)
      ) {
        inFlightReset = null;
      }
      const intent = latestIntent;
      if (intent === null) {
        inFlightReset = null;
        return { kind: "idle" };
      }
      if (
        inFlightReset === null &&
        isAndroidWorkspaceTabSettled(state, intent.tab, intent.usesSplitView)
      ) {
        latestIntent = null;
        return { kind: "settled", generation: intent.generation };
      }
      return { kind: "reconcile-now", intent };
    },
  };
}
