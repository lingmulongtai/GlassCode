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

/** Tracks synchronously whether a hosted settings entry is the live topmost screen (false while covered or popping out). */
export const SettingsStackEntryActivityContext = createContext<{
  readonly active: boolean;
  readonly depth: number;
} | null>(null);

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
  if (usesSplitView && tail[0]?.name !== "Settings") {
    return { stackRoutes: workspaceRoutes, settingsRoutes: [] };
  }
  if (!tail.every((route) => isSettingsRoute(route.name))) {
    return { stackRoutes: workspaceRoutes, settingsRoutes: [] };
  }
  return { stackRoutes: [first], settingsRoutes: tail };
}
