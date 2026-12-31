import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { Dimensions, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { ScrollComposeButton } from "../../../components/ScrollComposeButton.android";
import { useToolbarLayout } from "../../../components/ui/useToolbarLayout";
import { dismissKeyboardSafely } from "../../../lib/dismissKeyboard";
import {
  useRegisterFloatingOverlayChrome,
  type FloatingChromeContribution,
} from "../../../lib/floatingOverlayChrome";
import { rootNavigationRef } from "../../../lib/rootNavigation";
import { nativeArgbColor, T3GlassNavigationBarView } from "../../../native/T3LiquidGlass";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { useSoftKeyboardShowing } from "../../keyboard/useSoftKeyboardShowing";
import { useAndroidSettingsStack } from "../../settings/android-settings-stack-context";
import { isSettingsRoute } from "../../settings/settings-route-names";
import {
  useAppearancePreferences,
  useTabletNavigationSide,
} from "../../settings/appearance/AppearancePreferencesProvider";
import { useAdaptiveWorkspaceLayout, useWorkspacePaneState } from "../adaptive-workspace-context";
import {
  useAndroidWorkspacePendingTab,
  useAndroidWorkspaceRoot,
} from "./AndroidWorkspaceTabsProvider";
import type { AndroidWorkspaceNavigationTab } from "./android-workspace-tabs";
import { FLOATING_TABS, floatingTabsEdge, floatingTabsMetrics } from "./floating-workspace-tabs";
import {
  NAVIGATION_TAB_LABELS,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";
import { useHiddenNavigationTabs, useNavigationTabOrder } from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";

// Matches RAIL_WIDTH in the native Liquid Glass rail.
export const ANDROID_WORKSPACE_RAIL_WIDTH = 72;

const TAB_TITLES = {
  ...NAVIGATION_TAB_LABELS,
  threads: msg({ context: "navigation tab, list of chat threads" })`Chats`,
  settings: msg("Settings"),
};

export function AndroidWorkspaceNavigation(props: {
  readonly onNewThread: () => void;
  readonly rail?: boolean;
  readonly floating?: boolean;
  readonly fillWidth?: boolean;
  readonly reserveSideCompose?: boolean;
  readonly paneWidth?: number;
  readonly onSelect?: () => void;
  readonly onOverlayChange?: (overlay: boolean) => void;
}) {
  const workspace = useWorkspaceTabs()!;
  const gt = useGT();
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const root = useAndroidWorkspaceRoot();
  const pendingTab = useAndroidWorkspacePendingTab();
  const settingsStack = useAndroidSettingsStack();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const toolbar = useToolbarLayout();
  const connectionState = useWorkspaceConnectionState();
  const keyboardVisible = useSoftKeyboardShowing();
  const { layout } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const tabletSide = useTabletNavigationSide();
  const rightSide = layout.usesSplitView && tabletSide === "right";
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const { scale, fabSize } = useAndroidControlSizing();
  const window = useWindowDimensions();

  const rail = Boolean(props.rail);
  const floating = !rail && Boolean(props.floating);
  const compact = !layout.usesSplitView;
  const tabs = [...visibleNavigationTabs(order, hidden, rail ? 5 : 4), "settings" as const];
  const settingsSelected =
    pendingTab !== null
      ? pendingTab === "settings"
      : Boolean(root?.settingsOpen || (compact && root?.compactSettingsTab));
  const effectiveWorkspaceTab =
    pendingTab !== null && pendingTab !== "settings" ? pendingTab : workspace.state.selectedTab;
  const hasSettingsSubpage = settingsStack.entries.length > 0;
  const selectedTab = selectedNavigationTab(
    order,
    effectiveWorkspaceTab,
    settingsSelected,
    hidden,
    rail ? 5 : 4,
  );
  const constrainedPane = props.paneWidth !== undefined;
  const edge = floatingTabsEdge(props.paneWidth);
  const leftEdge = constrainedPane && rightSide ? edge : Math.max(insets.left, edge);
  const rightEdge = constrainedPane && !rightSide ? edge : Math.max(insets.right, edge);
  const windowWidth = window.width > 0 ? window.width : Dimensions.get("window").width;
  const paneSpan = props.paneWidth ?? windowWidth;
  const metrics = floatingTabsMetrics(tabs.length, scale, fabSize, paneSpan, props.fillWidth);
  const floatingHeight = Math.max(60, metrics.height);
  const sideComposeAllowance = props.reserveSideCompose ? floatingHeight + FLOATING_TABS.gap : 0;
  const pillWidth = Math.max(0, paneSpan - leftEdge - rightEdge - sideComposeAllowance);

  const barVisible = rail || !keyboardVisible;
  const topStackEntry = settingsStack.entries.at(-1);
  const floatingVisibleInWindow = layout.usesSplitView
    ? Boolean(root?.settingsOpen || panes.primarySidebarVisible)
    : !topStackEntry || isSettingsRoute(topStackEntry.name);
  const floatingBottomExtent = insets.bottom + FLOATING_TABS.bottom + floatingHeight;
  const chromeActive = rail
    ? barVisible
    : floating
      ? barVisible && floatingVisibleInWindow
      : barVisible;
  const chromeContribution: FloatingChromeContribution = rail
    ? rightSide
      ? { rightRailWidth: ANDROID_WORKSPACE_RAIL_WIDTH }
      : { leftRailWidth: ANDROID_WORKSPACE_RAIL_WIDTH }
    : floating
      ? layout.usesSplitView
        ? rightSide
          ? { bottomHeight: 0, bottomRightHeight: floatingBottomExtent }
          : { bottomHeight: 0, bottomLeftHeight: floatingBottomExtent }
        : { bottomHeight: floatingBottomExtent }
      : { bottomHeight: Math.max(76, insets.bottom + 56) };
  useRegisterFloatingOverlayChrome(chromeActive, chromeContribution);

  return (
    <View
      collapsable={false}
      pointerEvents={barVisible ? "auto" : "none"}
      accessibilityElementsHidden={!barVisible}
      importantForAccessibility={barVisible ? "auto" : "no-hide-descendants"}
      style={
        rail
          ? { flex: 1 }
          : floating
            ? { width: "100%", maxWidth: pillWidth + 2 * FLOATING_TABS.shadow }
            : undefined
      }
    >
      <T3GlassNavigationBarView
        rail={rail}
        visible={barVisible}
        tabs={tabs}
        tabTitles={Object.fromEntries(tabs.map((tab) => [tab, m(TAB_TITLES[tab])]))}
        expandedTabTitles={{ pullRequests: gt`Pull requests` }}
        newThreadTitle={gt`New thread`}
        selectedTab={selectedTab}
        dark={themeAppearance === "dark"}
        textScale={scale}
        newEnabled={connectionState.hasConnections}
        safeAreaTop={toolbar.paddingTop}
        safeAreaBottom={insets.bottom}
        headerHeight={toolbar.height}
        pagerPosition={-1}
        useLivePager={!rail && !layout.usesSplitView && !root?.settingsOpen && !hasSettingsSubpage}
        actionColor={nativeArgbColor(colors["--color-primary"])}
        actionContentColor={nativeArgbColor(colors["--color-primary-foreground"])}
        onTabSelected={(event) => {
          dismissKeyboardSafely();
          const tab = event.nativeEvent.tab as AndroidWorkspaceNavigationTab;
          if (root) {
            root.selectNavigationTab(tab, {
              usesSplitView: layout.usesSplitView,
              dispatch: (action) =>
                rootNavigationRef.isReady()
                  ? rootNavigationRef.dispatch(action)
                  : navigation.dispatch(action),
              getRootState: () => rootNavigationRef.getRootState(),
            });
          } else if (tab !== "settings") {
            workspace.dispatch({ type: "select", tab });
          }
          props.onSelect?.();
        }}
        onNewThread={() => {
          dismissKeyboardSafely();
          props.onNewThread();
        }}
        onOverlayChange={(event) => props.onOverlayChange?.(event.nativeEvent.overlay)}
        style={
          rail
            ? { flex: 1 }
            : floating
              ? {
                  width: "100%",
                  height: floatingHeight + 2 * FLOATING_TABS.shadow,
                }
              : { height: 76 }
        }
      />
    </View>
  );
}

export function FloatingWorkspaceTabs(props: {
  readonly fillWidth?: boolean;
  readonly onNewThread: () => void;
  readonly paneWidth?: number;
  readonly onSelect?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { layout } = useAdaptiveWorkspaceLayout();
  const tabletSide = useTabletNavigationSide();
  const connectionState = useWorkspaceConnectionState();
  const keyboardVisible = useSoftKeyboardShowing();
  const { scale, fabSize } = useAndroidControlSizing();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const window = useWindowDimensions();
  const rightSide = layout.usesSplitView && tabletSide === "right";
  const constrainedPane = props.paneWidth !== undefined;
  const edge = floatingTabsEdge(props.paneWidth);
  const leftEdge = constrainedPane && rightSide ? edge : Math.max(insets.left, edge);
  const rightEdge = constrainedPane && !rightSide ? edge : Math.max(insets.right, edge);
  const windowWidth = window.width > 0 ? window.width : Dimensions.get("window").width;
  const paneSpan = props.paneWidth ?? windowWidth;
  const tabCount = visibleNavigationTabs(order, hidden, 4).length + 1;
  const floatingHeight = Math.max(
    60,
    floatingTabsMetrics(tabCount, scale, fabSize, paneSpan, props.fillWidth).height,
  );
  // Pair the circular Liquid Glass Compose button beside the floating tab bar on compact phones.
  const showSideCompose =
    !layout.usesSplitView && !constrainedPane && connectionState.hasConnections;
  const sideComposeGap = Math.max(2, FLOATING_TABS.gap - FLOATING_TABS.shadow);
  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: leftEdge - FLOATING_TABS.shadow,
        right: rightEdge - FLOATING_TABS.shadow,
        bottom: insets.bottom + FLOATING_TABS.bottom - FLOATING_TABS.shadow,
        flexDirection: showSideCompose ? "row" : "column",
        alignItems: showSideCompose ? "center" : rightSide ? "flex-end" : "flex-start",
        zIndex: 8,
      }}
    >
      <AndroidWorkspaceNavigation {...props} floating reserveSideCompose={showSideCompose} />
      {showSideCompose ? (
        <View
          collapsable={false}
          pointerEvents="box-none"
          style={{
            marginLeft: sideComposeGap,
            marginRight: FLOATING_TABS.shadow,
            width: floatingHeight,
            height: floatingHeight,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ScrollComposeButton
            size={floatingHeight}
            expanded={false}
            visible={!keyboardVisible}
            onPress={() => {
              dismissKeyboardSafely();
              props.onNewThread();
            }}
          />
        </View>
      ) : null}
    </View>
  );
}
