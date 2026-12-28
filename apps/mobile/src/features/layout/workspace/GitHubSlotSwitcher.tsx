import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { NAVIGATION_TAB_LABELS, type SharedSlotTab } from "./navigation-tab-order";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";

const SWITCHER_ITEMS: ReadonlyArray<{
  readonly tab: SharedSlotTab;
  readonly icon: string;
}> = [
  { tab: "github", icon: "github" },
  { tab: "pullRequests", icon: "pullRequests" },
  { tab: "issues", icon: "issues" },
  { tab: "machines", icon: "machines" },
];

/**
 * Tablet sidebar switcher for the shared GitHub / Pull requests / Issues / Machines workspace group.
 * Lets tablet users jump or scrub across all four destinations in one glass control.
 */
export function GitHubSlotSwitcher(props: {
  readonly active: SharedSlotTab;
  readonly className?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const selectTab = useSelectWorkspaceTab();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hidden = AsyncResult.isSuccess(preferences)
    ? (preferences.value.hiddenNavigationTabs ?? [])
    : [];
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const primaryColor = themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");

  const options = SWITCHER_ITEMS.filter(
    (item) => item.tab === props.active || !hidden.includes(item.tab),
  ).map((item) => ({
    value: item.tab,
    label: m(NAVIGATION_TAB_LABELS[item.tab]),
    icon: item.icon,
  }));

  if (options.length <= 1) return null;

  return (
    <View
      testID="github-slot-switcher"
      accessibilityRole="tablist"
      accessibilityLabel={gt`Workspace sections`}
      className={props.className}
      style={{ overflow: "visible" }}
    >
      <SegmentedControl
        options={options}
        selected={props.active}
        onSelect={(tab) => {
          if (tab !== props.active) {
            selectTab(tab);
          }
        }}
        accentColor={primaryColor}
        role="tab"
      />
    </View>
  );
}
