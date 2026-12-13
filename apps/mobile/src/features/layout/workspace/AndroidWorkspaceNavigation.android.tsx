import { CommonActions, useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Dimensions, Keyboard, useWindowDimensions, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useToolbarLayout } from "../../../components/ui/useToolbarLayout";
import { rootNavigationRef } from "../../../lib/rootNavigation";
import {
  nativeArgbColor,
  pulseNativeGlassBackdrop,
  T3GlassNavigationBarView,
} from "../../../native/T3LiquidGlass";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { useSoftKeyboardShowing } from "../../keyboard/useSoftKeyboardShowing";
import { useAndroidSettingsStack } from "../../settings/android-settings-stack-context";
import {
  useAppearancePreferences,
  useTabletNavigationSide,
} from "../../settings/appearance/AppearancePreferencesProvider";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useAndroidWorkspaceRoot } from "./AndroidWorkspaceTabsProvider";
import {
  androidWorkspaceTabNavigationState,
  type AndroidWorkspaceNavigationTab,
} from "./android-workspace-tabs";
import { FLOATING_TABS, floatingTabsMetrics } from "./floating-workspace-tabs";
import {
  NAVIGATION_TAB_LABELS,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";
import { useHiddenNavigationTabs, useNavigationTabOrder } from "./navigation-tabs";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";

const FLOATING_BAR_SPRING = {
  damping: 26,
  stiffness: 340,
  mass: 0.85,
  reduceMotion: ReduceMotion.Never,
} as const;

const FLOATING_BAR_REDUCED_TIMING = {
  duration: 130,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

// Matches RAIL_WIDTH in the native Liquid Glass rail.
export const ANDROID_WORKSPACE_RAIL_WIDTH = 72;

const TAB_TITLES = {
  ...NAVIGATION_TAB_LABELS,
  threads: msg("Chats", { $context: "navigation tab, list of chat threads" }),
  settings: msg("Settings"),
};

export function AndroidWorkspaceNavigation(props: {
  readonly onNewThread: () => void;
  readonly rail?: boolean;
  readonly floating?: boolean;
  readonly fillWidth?: boolean;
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
  const settingsStack = useAndroidSettingsStack();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const toolbar = useToolbarLayout();
  const connectionState = useWorkspaceConnectionState();
  const keyboardVisible = useSoftKeyboardShowing();
  const { layout } = useAdaptiveWorkspaceLayout();
  const tabletSide = useTabletNavigationSide();
  const rightSide = layout.usesSplitView && tabletSide === "right";
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const { scale, fabSize } = useAndroidControlSizing();
  const window = useWindowDimensions();

  const rail = Boolean(props.rail);
  const floating = !rail && Boolean(props.floating);
  const compact = !layout.usesSplitView;
  const tabs = [...visibleNavigationTabs(order, hidden, rail ? 5 : 4), "settings" as const];
  const settingsSelected = Boolean(root?.settingsOpen || (compact && root?.compactSettingsTab));
  const hasSettingsSubpage = settingsStack.entries.length > 0;
  const selectedTab = selectedNavigationTab(
    order,
    workspace.state.selectedTab,
    settingsSelected,
    hidden,
    rail ? 5 : 4,
  );
  const constrainedPane = props.paneWidth !== undefined;
  const leftEdge =
    constrainedPane && rightSide ? FLOATING_TABS.edge : Math.max(insets.left, FLOATING_TABS.edge);
  const rightEdge =
    constrainedPane && !rightSide ? FLOATING_TABS.edge : Math.max(insets.right, FLOATING_TABS.edge);
  const windowWidth = window.width > 0 ? window.width : Dimensions.get("window").width;
  const paneSpan = props.paneWidth ?? windowWidth;
  const metrics = floatingTabsMetrics(tabs.length, scale, fabSize, paneSpan, props.fillWidth);
  const pillWidth = Math.max(0, paneSpan - leftEdge - rightEdge);

  const floatingHeight = Math.max(60, metrics.height);
  const reduceMotion = useReducedMotion();
  const hideDistance =
    floatingHeight + insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.shadow + 24;
  const floatingHidden = floating && keyboardVisible;
  const barTranslateY = useSharedValue(floatingHidden && !reduceMotion ? hideDistance : 0);
  const barOpacity = useSharedValue(floatingHidden && reduceMotion ? 0 : 1);
  const prevKeyboardVisibleRef = useRef(keyboardVisible);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active floating bar keyboard slide animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(barTranslateY);
      cancelAnimation(barOpacity);
    },
    [barOpacity, barTranslateY],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- smoothly slides the floating glass bar offscreen when the keyboard opens instead of unmounting it
  useEffect(() => {
    if (!floating) return;
    if (prevKeyboardVisibleRef.current === keyboardVisible) return;
    prevKeyboardVisibleRef.current = keyboardVisible;
    pulseNativeGlassBackdrop(380);
    if (reduceMotion) {
      barTranslateY.set(0);
      barOpacity.set(withTiming(keyboardVisible ? 0 : 1, FLOATING_BAR_REDUCED_TIMING));
      return;
    }
    barOpacity.set(1);
    barTranslateY.set(
      withSpring(keyboardVisible ? hideDistance : 0, {
        ...FLOATING_BAR_SPRING,
        overshootClamping: keyboardVisible,
      }),
    );
  }, [barOpacity, barTranslateY, floating, hideDistance, keyboardVisible, reduceMotion]);

  const floatingBarStyle = useAnimatedStyle(() => ({
    opacity: barOpacity.value,
    transform: [{ translateY: barTranslateY.value }],
  }));

  if (!rail && !floating && keyboardVisible) return null;

  const navView = (
    <T3GlassNavigationBarView
      rail={rail}
      tabs={tabs}
      tabTitles={Object.fromEntries(tabs.map((tab) => [tab, m(TAB_TITLES[tab])]))}
      expandedTabTitles={{ pullRequests: gt("Pull requests") }}
      newThreadTitle={gt("New thread")}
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
        Keyboard.dismiss();
        const tab = event.nativeEvent.tab as AndroidWorkspaceNavigationTab;
        if (tab === "settings") {
          if (compact) root?.setCompactSettingsTab(true);
        } else {
          root?.setCompactSettingsTab(false);
          workspace.dispatch({ type: "select", tab });
        }
        const rootState = rootNavigationRef.getRootState();
        const alreadyHome = rootState?.routes.length === 1 && rootState.routes[0]?.name === "Home";
        if (compact && alreadyHome) {
          props.onSelect?.();
          return;
        }
        if (root && rootState) {
          navigation.dispatch({
            ...CommonActions.reset(
              androidWorkspaceTabNavigationState(
                rootState,
                compact && tab === "settings" ? "threads" : tab,
                layout.usesSplitView,
              ),
            ),
            target: root.key,
          });
        }
        props.onSelect?.();
      }}
      onNewThread={() => {
        Keyboard.dismiss();
        props.onNewThread();
      }}
      onOverlayChange={(event) => props.onOverlayChange?.(event.nativeEvent.overlay)}
      style={
        rail
          ? { flex: 1 }
          : floating
            ? {
                width: pillWidth + 2 * FLOATING_TABS.shadow,
                height: floatingHeight + 2 * FLOATING_TABS.shadow,
              }
            : { height: 76 }
      }
    />
  );

  if (floating) {
    return (
      <Animated.View
        collapsable={false}
        pointerEvents={keyboardVisible ? "none" : "auto"}
        accessibilityElementsHidden={keyboardVisible}
        importantForAccessibility={keyboardVisible ? "no-hide-descendants" : "auto"}
        style={floatingBarStyle}
      >
        {navView}
      </Animated.View>
    );
  }

  return (
    <View collapsable={false} style={rail ? { flex: 1 } : undefined}>
      {navView}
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
  const rightSide = layout.usesSplitView && tabletSide === "right";
  const constrainedPane = props.paneWidth !== undefined;
  const leftEdge =
    constrainedPane && rightSide ? FLOATING_TABS.edge : Math.max(insets.left, FLOATING_TABS.edge);
  const rightEdge =
    constrainedPane && !rightSide ? FLOATING_TABS.edge : Math.max(insets.right, FLOATING_TABS.edge);
  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: leftEdge - FLOATING_TABS.shadow,
        right: rightEdge - FLOATING_TABS.shadow,
        bottom: insets.bottom + FLOATING_TABS.bottom - FLOATING_TABS.shadow,
        alignItems: rightSide ? "flex-end" : "flex-start",
        zIndex: 8,
      }}
    >
      <AndroidWorkspaceNavigation {...props} floating />
    </View>
  );
}
