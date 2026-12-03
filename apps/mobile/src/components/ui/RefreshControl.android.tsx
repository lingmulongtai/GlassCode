import { use } from "react";
// oxlint-disable-next-line eslint/no-restricted-imports -- The wrapper every screen must use.
import { RefreshControl as NativeRefreshControl } from "react-native";
import { View, type RefreshControlProps } from "react-native";

import { useOptionalAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { BottomSheetContext } from "./BottomSheetContext";

/**
 * A bottom sheet takes the pull at the top, and Material reads the swipe-refresh layout as unable
 * to scroll up, so the sheet collapses instead of scrolling back. Sheets get a plain wrapper that
 * keeps the layout style the scroll view hands its refresh control.
 */
export function RefreshControl(props: RefreshControlProps) {
  const isDark = useOptionalAppearancePreferences()?.themeAppearance === "dark";
  if (use(BottomSheetContext)) {
    return (
      <View collapsable={false} style={props.style}>
        {props.children}
      </View>
    );
  }
  return (
    <NativeRefreshControl
      colors={["#2F6BFF"]}
      progressBackgroundColor={isDark ? "#161C2C" : "#FFFFFF"}
      {...props}
    />
  );
}
