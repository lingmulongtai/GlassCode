import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Platform } from "react-native";
import {
  NAVIGATION_TAB_LABELS,
  effectiveHiddenNavigationTabs,
  enabledNavigationTabs,
  sharedSlotHolder,
  type NavigationTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import { resolveWorkspaceTabOrder } from "./workspace-tabs-state";

export const WORKSPACE_TAB_LABELS = {
  ...NAVIGATION_TAB_LABELS,
  ...(Platform.OS === "ios"
    ? {
        threads: msg({ context: "navigation tab, list of chat threads" })`Chats`,
        pullRequests: msg({ context: "navigation tab, pull requests" })`PRs`,
      }
    : {}),
};

export const NAVIGATION_TAB_ICONS = {
  threads: "text.bubble",
  github: "chevron.left.forwardslash.chevron.right",
  pullRequests: PullRequestGlyph.pullRequest,
  issues: "git.issue",
  machines: "desktopcomputer",
  workflows: "point.3.connected.trianglepath.dotted",
  usage: "chart.bar.xaxis",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;

export function useNavigationTabOrder() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences)
    ? preferences.value.navigationTabOrder
    : undefined;
  return resolveWorkspaceTabOrder(saved);
}

export function useHiddenNavigationTabs() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
  const defaultSharedSlotTab = saved?.defaultSharedSlotTab;
  const hiddenNavigationTabs = saved?.hiddenNavigationTabs;
  // Select only the resolved shared-slot holder ("github" | "pullRequests" | "issues" | "machines") so
  // switching between Chats, GitHub, Usage, and Settings does not re-render every layout consumer.
  const holder =
    useWorkspaceTabsSelector((state) =>
      sharedSlotHolder(
        state.selectedTab,
        state.sessionSharedSlotTab,
        defaultSharedSlotTab,
        hiddenNavigationTabs,
      ),
    ) ?? sharedSlotHolder("threads", null, defaultSharedSlotTab, hiddenNavigationTabs);
  return effectiveHiddenNavigationTabs(hiddenNavigationTabs, holder, holder, defaultSharedSlotTab);
}

export function useEnabledNavigationTabs() {
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  return enabledNavigationTabs(order, hidden);
}
