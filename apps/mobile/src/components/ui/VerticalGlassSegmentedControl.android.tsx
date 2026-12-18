import { View } from "react-native";

import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  hasNativeVerticalSegmentedControl,
  nativeArgbColor,
  T3GlassVerticalSegmentedControlView,
} from "../../native/T3LiquidGlass";
import type { AppSymbolName } from "./AppSymbol";
import {
  VERTICAL_GLASS_SEGMENT_DEFAULT_ROW_HEIGHT,
  VERTICAL_GLASS_SEGMENT_PADDING_V,
  VerticalGlassSegmentedControl as FallbackVerticalGlassSegmentedControl,
  type VerticalGlassSegmentedControlProps,
} from "./VerticalGlassSegmentedControl.shared";

export {
  VERTICAL_GLASS_SEGMENT_DEFAULT_ROW_HEIGHT,
  VERTICAL_GLASS_SEGMENT_PADDING_V,
  type VerticalGlassSegmentItem,
  type VerticalGlassSegmentedControlProps,
} from "./VerticalGlassSegmentedControl.shared";

const NATIVE_VERTICAL_ICON_MAP: Readonly<Record<string, string>> = {
  "person.crop.circle": "overview",
  folder: "folder",
  "folder.fill": "folder",
  star: "star",
  "star.fill": "star",
  pin: "pin",
  "square.grid.2x2": "widgets",
  "chart.bar.xaxis": "usage",
  "list.number": "tokens",
  clock: "clock",
  timer: "clock",
  desktopcomputer: "system",
  "person.badge.clock": "needsYou",
  "bolt.circle": "bolt",
  "bolt.horizontal.circle": "bolt",
  "point.3.connected.trianglepath.dotted": "workflows",
  "chevron.left.forwardslash.chevron.right": "github",
  [PullRequestGlyph.pullRequest]: "pullRequests",
  "git.issue": "issues",
  gearshape: "settings",
  "bubble.left.and.bubble.right": "chats",
};

function mapSymbolToNativeGlassIcon(symbol: AppSymbolName | undefined): string | null {
  if (!symbol) return null;
  const key = typeof symbol === "string" ? symbol : symbol.ios;
  return NATIVE_VERTICAL_ICON_MAP[key] ?? null;
}

/**
 * Android native Liquid Glass vertical section scrubber powered by
 * `T3GlassVerticalSegmentedControlView` with automatic fallback on older APKs.
 */
export function VerticalGlassSegmentedControl(props: VerticalGlassSegmentedControlProps) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  if (props.items.length === 0) return null;

  if (!hasNativeVerticalSegmentedControl()) {
    return <FallbackVerticalGlassSegmentedControl {...props} />;
  }

  const rowHeight = props.rowHeight ?? VERTICAL_GLASS_SEGMENT_DEFAULT_ROW_HEIGHT;
  const totalHeight = props.items.length * rowHeight + VERTICAL_GLASS_SEGMENT_PADDING_V * 2;
  const selectedIndex = Math.max(0, Math.min(props.items.length - 1, props.selectedIndex));
  const resolvedAccent =
    props.accentColor ?? themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const nativeItems = props.items.map((item) => ({
    label: item.label,
    subtitle: item.subtitle ?? null,
    badge: item.badge ?? null,
    icon: mapSymbolToNativeGlassIcon(item.icon),
  }));

  return (
    <View
      testID={props.testID}
      className={props.className}
      style={{ width: "100%", height: totalHeight, overflow: "visible" }}
    >
      <T3GlassVerticalSegmentedControlView
        items={nativeItems}
        selectedIndex={selectedIndex}
        dark={isDark}
        accentColor={nativeArgbColor(resolvedAccent)}
        rowHeightDp={rowHeight}
        onSegmentSelect={(event) => {
          const index = event.nativeEvent.index;
          if (index >= 0 && index < props.items.length) {
            props.onSelect(index);
          }
        }}
        style={{ width: "100%", height: totalHeight, overflow: "visible" }}
      />
    </View>
  );
}
