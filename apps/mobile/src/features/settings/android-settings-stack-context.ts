import { createContext, use, type ReactNode } from "react";

import { isSettingsRoute } from "./settings-route-names";

export interface AndroidSettingsStackEntry {
  readonly key: string;
  readonly name: string;
  readonly guardBack: boolean;
  readonly render: () => ReactNode;
}

export interface AndroidSettingsStackState {
  readonly hosted: boolean;
  readonly entries: readonly AndroidSettingsStackEntry[];
  readonly visibleRouteName: string;
}

const DEFAULT_STATE: AndroidSettingsStackState = {
  hosted: false,
  entries: [],
  visibleRouteName: "Home",
};

export const AndroidSettingsStackContext = createContext<AndroidSettingsStackState>(DEFAULT_STATE);

export function useAndroidSettingsStack(): AndroidSettingsStackState {
  return use(AndroidSettingsStackContext);
}

/** Tracks synchronously whether a hosted stack entry is the live topmost screen (false while covered or popping out). */
export const SettingsStackEntryActivityContext = createContext<{
  readonly active: boolean;
  readonly depth: number;
} | null>(null);

// Search pickers and custom-framed model sheets draw their own top bar; the shared bar would cover them.
const NON_STATIONARY_SETTINGS_ROUTES = new Set([
  "SettingsVoiceModels",
  "SettingsDeviceVoiceModels",
  "SettingsVoiceCleanupModel",
  "SettingsPromptSuggestionModel",
  "SettingsPromptSuggestionLanguage",
  "SettingsChatDefaultModel",
  "SettingsScheduledTaskModel",
]);

const STATIONARY_COMPACT_WORKSPACE_HEADER_ROUTES = new Set([
  "Home",
  "Thread",
  "NewTaskProject",
  "PullRequest",
  "PullRequestGuideStop",
  "Issue",
  "ActionsRun",
  "WorkflowRun",
  "ThreadFiles",
  "ThreadMediaGallery",
  "ThreadFile",
  "NewTaskFiles",
  "NewTaskFile",
]);

/** Whether a compact Android workspace route hosts its header in the single stationary Liquid Glass bar. */
export function usesStationaryCompactWorkspaceHeader(routeName: string): boolean {
  if (STATIONARY_COMPACT_WORKSPACE_HEADER_ROUTES.has(routeName)) {
    return true;
  }
  return isSettingsRoute(routeName) && !NON_STATIONARY_SETTINGS_ROUTES.has(routeName);
}

/**
 * Projects pushed workspace routes after Home into the post-commit Reanimated slide stage.
 * Compact Android projects all non-overlay workspace push routes; split-view tablets only project
 * the Settings overlay stack so detail columns stay in NativeStackView.
 */
export function projectAndroidSettingsStackRoutes<
  Route extends { readonly key: string; readonly name: string },
>(
  workspaceRoutes: readonly Route[],
  usesSplitView = false,
): {
  readonly stackRoutes: readonly Route[];
  readonly settingsRoutes: readonly Route[];
} {
  const first = workspaceRoutes[0];
  if (!first || first.name !== "Home" || workspaceRoutes.length <= 1) {
    return { stackRoutes: workspaceRoutes, settingsRoutes: [] };
  }
  const tail = workspaceRoutes.slice(1);
  if (usesSplitView) {
    if (tail[0]?.name !== "Settings" || !tail.every((route) => isSettingsRoute(route.name))) {
      return { stackRoutes: workspaceRoutes, settingsRoutes: [] };
    }
    return { stackRoutes: [first], settingsRoutes: tail };
  }
  return { stackRoutes: [first], settingsRoutes: tail };
}

export interface AndroidSettingsSwipeBackGestureConfig {
  readonly hitSlop:
    | { readonly left: 0; readonly width: number }
    | { readonly right: 0; readonly width: number };
  readonly activeOffsetX: number;
  readonly failOffsetX: number;
  readonly failOffsetY: [number, number];
}

// RNGH activates PanGestureHandler on dx ≈ 0 if activeOffsetX gets a same-sign [start, end] tuple;
// use a scalar directional threshold with opposite-sign failOffsetX so edge taps pass through.
export function androidSettingsSwipeBackGestureConfig(
  isRtl: boolean,
): AndroidSettingsSwipeBackGestureConfig {
  return {
    hitSlop: isRtl ? { right: 0, width: 28 } : { left: 0, width: 28 },
    activeOffsetX: isRtl ? -20 : 20,
    failOffsetX: isRtl ? 12 : -12,
    failOffsetY: [-12, 12],
  };
}
