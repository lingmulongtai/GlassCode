import { mSource, msg } from "gt-react-native";
import type { ViewStyle } from "react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { MobileThemeVariables } from "../../lib/mobileTheme";

export const THREAD_LIST_ROW_CONTENT_CLASS_NAME = "px-3 py-2.5";
export const THREAD_LIST_FOLDER_ROW_CONTENT_CLASS_NAME = "pl-[35px] pr-3";
export const THREAD_LIST_SIDEBAR_FOLDER_ROW_CONTENT_CLASS_NAME = "pl-[28px] pr-3";
export const THREAD_LIST_ROW_DIVIDERS = false;
export const THREAD_LIST_SIDEBAR_ROW_STYLE = {
  borderRadius: 20,
  paddingHorizontal: 12,
  paddingVertical: 10,
} satisfies ViewStyle;
export const THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE = {
  borderRadius: 20,
  overflow: "hidden",
  marginHorizontal: 10,
  marginVertical: 3,
} satisfies ViewStyle;

export const THREAD_LIST_GROUP_INSETS = {
  headingClassName: "pl-3",
  railClassName: "left-3",
  // Match the inset around each Android row so the chevron stays above the rail.
  marginLeft: THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE.marginHorizontal,
};

/** The group connector's opacity in light mode; dark mode uses 0.2 and 0.4. */
export const THREAD_LIST_GROUP_RAIL_LIGHT_OPACITY = { idle: 0.3, active: 0.5 };

export const selectedThreadRowColors = {
  foregroundClassName: "text-thread-selected-foreground",
  mutedForegroundClassName: "text-thread-selected-foreground-muted",
  iconTintClassName: "accent-thread-selected-foreground",
  mutedIconTintClassName: "accent-thread-selected-foreground-muted",
};

export function getThreadListNewBranchMenuTitle(
  branch: string,
  resolve: MessageResolver = mSource,
) {
  return resolve(msg`New thread on ${{ branch }}`);
}

export function getThreadListRowAppearance(
  theme: MobileThemeVariables,
  sidebarPane: boolean,
  selected: boolean,
) {
  const screenColor = theme["--color-screen"];
  const isDark = screenColor.startsWith("#0") || screenColor.startsWith("#1");
  const style: ViewStyle = {
    backgroundColor: "transparent",
    borderRadius: THREAD_LIST_SIDEBAR_ROW_STYLE.borderRadius,
    borderWidth: 0,
  };
  const swipeContainerStyle = THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE;
  const providerIconSurfaceColor = selected
    ? isDark
      ? "#1e3a6e"
      : "#dce7fd"
    : sidebarPane
      ? isDark
        ? "#111b32"
        : "#edf2fa"
      : isDark
        ? "#101b33"
        : "#f2f5fb";

  return {
    isDark,
    className: undefined,
    interactionClassName: sidebarPane ? "bg-thread-hover" : "bg-row-hover",
    interactionOpacity: selected ? 0 : 1,
    foregroundClassName: sidebarPane ? "text-drawer-foreground" : "text-foreground",
    mutedForegroundClassName: sidebarPane
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted",
    tertiaryForegroundClassName: sidebarPane
      ? "text-drawer-foreground-muted"
      : "text-foreground-tertiary",
    mutedIconTintClassName: sidebarPane
      ? "accent-drawer-foreground-muted"
      : "accent-foreground-muted",
    tertiaryIconTintClassName: sidebarPane
      ? "accent-drawer-foreground-muted"
      : "accent-foreground-tertiary",
    style,
    cardStyle: sidebarPane ? { ...style, ...THREAD_LIST_SIDEBAR_ROW_STYLE } : style,
    swipeContainerStyle,
    swipeBackgroundColor: "transparent",
    providerIconSurfaceColor,
  };
}
