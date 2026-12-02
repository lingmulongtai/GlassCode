import { msg } from "gt-react-native";
import type { ViewStyle } from "react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { MobileThemeVariables } from "../../lib/mobileTheme";

export const THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME = "px-3 py-2.5";
export const THREAD_LIST_V2_ROW_DIVIDERS = false;
export const THREAD_LIST_V2_SIDEBAR_ROW_STYLE = {
  borderRadius: 20,
  paddingHorizontal: 12,
  paddingVertical: 10,
} satisfies ViewStyle;
export const THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE = {
  borderRadius: 20,
  overflow: "hidden",
  marginHorizontal: 10,
  marginVertical: 3,
} satisfies ViewStyle;

export const selectedThreadRowColors = {
  foregroundClassName: "text-thread-selected-foreground",
  mutedForegroundClassName: "text-thread-selected-foreground-muted",
  iconTintClassName: "accent-thread-selected-foreground",
  mutedIconTintClassName: "accent-thread-selected-foreground-muted",
};

export function getThreadListV2NewBranchMenuTitle(branch: string, resolve: MessageResolver = m) {
  return resolve(msg("New thread on {branch}", { branch }));
}

export function getThreadListV2RowAppearance(
  theme: MobileThemeVariables,
  sidebarPane: boolean,
  selected: boolean,
) {
  const screenColor = theme["--color-screen"];
  const isDark = screenColor.startsWith("#0") || screenColor.startsWith("#1");
  const cardBackgroundColor = sidebarPane
    ? isDark
      ? "rgba(15, 23, 42, 0.64)"
      : "rgba(255, 255, 255, 0.74)"
    : isDark
      ? "rgba(13, 22, 42, 0.72)"
      : "rgba(255, 255, 255, 0.80)";
  const selectedBackgroundColor = isDark ? "rgba(37, 99, 235, 0.34)" : "rgba(37, 99, 235, 0.16)";
  const borderColor = selected
    ? isDark
      ? "rgba(96, 165, 250, 0.50)"
      : "rgba(37, 99, 235, 0.35)"
    : isDark
      ? "rgba(255, 255, 255, 0.15)"
      : "rgba(15, 23, 42, 0.10)";
  const style: ViewStyle = {
    backgroundColor: selected ? selectedBackgroundColor : cardBackgroundColor,
    borderColor,
    borderRadius: THREAD_LIST_V2_SIDEBAR_ROW_STYLE.borderRadius,
    borderWidth: 1,
  };
  const swipeContainerStyle = THREAD_LIST_V2_SIDEBAR_ROW_CONTAINER_STYLE;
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
    cardStyle: sidebarPane ? { ...style, ...THREAD_LIST_V2_SIDEBAR_ROW_STYLE } : style,
    swipeContainerStyle,
    swipeBackgroundColor: "transparent",
    providerIconSurfaceColor,
  };
}
