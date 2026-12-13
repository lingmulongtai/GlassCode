import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { triggerGlassSegmentTick } from "../../../native/T3LiquidGlass";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { NAVIGATION_TAB_LABELS, type SharedSlotTab } from "./navigation-tab-order";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";

const SWITCHER_ITEMS: ReadonlyArray<{
  readonly tab: SharedSlotTab;
  readonly icon: AppSymbolName;
}> = [
  { tab: "github", icon: "chevron.left.forwardslash.chevron.right" },
  { tab: "pullRequests", icon: PullRequestGlyph.pullRequest },
  { tab: "issues", icon: "git.issue" },
];

/**
 * Tablet sidebar switcher for the shared GitHub / Pull requests / Issues workspace group.
 * Lets tablet users jump between all three destinations in one tap without hunting for a dropdown.
 */
export function GitHubSlotSwitcher(props: {
  readonly active: SharedSlotTab;
  readonly className?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const selectTab = useSelectWorkspaceTab();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const primaryColor = themeVariables?.["--color-prominent-action"] ?? "#2F6BFF";
  const selectedForeground = themeVariables?.["--color-prominent-action-foreground"] ?? "#FFFFFF";
  const restingInk = isDark ? "rgba(255, 255, 255, 0.82)" : "rgba(17, 17, 20, 0.78)";

  const handleSelect = (tab: SharedSlotTab) => {
    if (tab === props.active) return;
    if (Platform.OS === "android") {
      triggerGlassSegmentTick();
    } else {
      void Haptics.selectionAsync();
    }
    selectTab(tab);
  };

  return (
    <View
      testID="github-slot-switcher"
      accessibilityRole="tablist"
      accessibilityLabel={gt("GitHub sections")}
      className={props.className}
    >
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="wallpaper"
        cornerRadius={18}
        blurRadius={14}
        refraction={0.16}
        className="flex-row items-center gap-1 p-1"
      >
        {SWITCHER_ITEMS.map((item) => {
          const selected = item.tab === props.active;
          const label = m(NAVIGATION_TAB_LABELS[item.tab]);
          const fg = selected ? selectedForeground : restingInk;
          return (
            <Pressable
              key={item.tab}
              testID={`github-slot-switch-${item.tab}`}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => handleSelect(item.tab)}
              className="min-h-[40px] flex-1 flex-row items-center justify-center gap-1.5 rounded-[14px] px-2 py-2 active:opacity-80"
              style={
                selected
                  ? {
                      backgroundColor: themeColorWithAlpha(primaryColor, isDark ? 0.86 : 0.9),
                    }
                  : undefined
              }
            >
              <SymbolView name={item.icon} size={14} tintColor={fg} type="monochrome" />
              <Text
                numberOfLines={1}
                className={selected ? "font-t3-semibold text-xs" : "font-t3-medium text-xs"}
                style={{ color: fg, flexShrink: 1 }}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </GlassSurface>
    </View>
  );
}
