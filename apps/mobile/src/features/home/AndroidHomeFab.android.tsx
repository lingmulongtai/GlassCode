import { use, useCallback, useRef, useState, type ComponentProps } from "react";
import { View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";
import { ScrollComposeButton } from "../../components/ScrollComposeButton.android";
import { useRegisterFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import {
  NativeWorkspaceTabActivityContext,
  NativeWorkspaceTabImmediateActivityContext,
} from "../../native/v5-workspace-context";
import {
  androidHomeFabPosition,
  type AndroidHomeFabLayout as SharedAndroidHomeFabLayout,
} from "./AndroidHomeFab.shared";
import { useWorkspaceState } from "../../state/workspace";
import { FabScrollContext, FabSuppressionContext, FabTopContext } from "./FabScrollContext";
import { updateFabScroll } from "./fab-scroll";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import {
  WorkspaceTabsContext,
  useWorkspaceTabControls,
} from "../layout/workspace/WorkspaceTabsContext";
import {
  FLOATING_TABS,
  floatingTabsBarWidth,
  floatingTabsEdge,
  floatingTabsMetrics,
} from "../layout/workspace/floating-workspace-tabs";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import { useSoftKeyboardShowing } from "../keyboard/useSoftKeyboardShowing";
import { useAndroidSettingsStack } from "../settings/android-settings-stack-context";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
} from "../settings/appearance/AppearancePreferencesProvider";

export function AndroidHomeFabLayout(props: ComponentProps<typeof SharedAndroidHomeFabLayout>) {
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const insets = useSafeAreaInsets();
  const [layoutWidth, setLayoutWidth] = useState<number | null>(null);
  const { state } = useWorkspaceState();
  const [expanded, setExpanded] = useState(true);
  const { scale, fabSize } = useAndroidControlSizing();
  const enabledTabs = useEnabledNavigationTabs();
  const floatingWidth = props.paneWidth ?? layoutWidth;
  const barWidth =
    floatingWidth === null ? undefined : floatingTabsBarWidth(floatingWidth, insets.left);
  const barHeight = floatingTabsEnabled
    ? Math.max(60, floatingTabsMetrics(enabledTabs.length + 1, scale, fabSize, barWidth).height)
    : 0;
  const fabClearanceAboveTabs = 12;
  const workspace = useWorkspaceTabControls();
  const keyboardVisible = useSoftKeyboardShowing();
  const scrollState = useRef({ anchor: 0, expanded: true });
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const next = updateFabScroll(
      scrollState.current,
      contentOffset.y,
      contentSize.height - layoutMeasurement.height,
    );
    if (next.expanded !== scrollState.current.expanded) setExpanded(next.expanded);
    scrollState.current = next;
  };

  const parentAcquireSuppression = use(FabSuppressionContext);
  const [suppressedCount, setSuppressedCount] = useState(0);
  const acquireSuppression = useCallback(() => {
    let released = false;
    setSuppressedCount((count) => count + 1);
    return () => {
      if (released) return;
      released = true;
      setSuppressedCount((count) => Math.max(0, count - 1));
    };
  }, []);
  const suppressionContext = props.disabled ? parentAcquireSuppression : acquireSuppression;

  const active = !props.disabled;
  // On compact phones with floating tabs, FloatingWorkspaceTabs renders the circular Liquid Glass
  // Compose button side-by-side on the same bottom row instead of stacking a second button above.
  // In the tablet sidebar, Compose moves inline into the header bar to reclaim ~68dp of list height.
  const sideComposeInTabBar = floatingTabsEnabled && !props.sidebar;
  const fabActive =
    active &&
    !sideComposeInTabBar &&
    !props.sidebar &&
    suppressedCount === 0 &&
    state.hasConnections;
  const showFab = fabActive && !keyboardVisible && floatingWidth !== null;
  const fabPosition = androidHomeFabPosition(insets.bottom, props.sidebar);
  const immediateTabActive = use(NativeWorkspaceTabImmediateActivityContext);
  const deferredTabActive = use(NativeWorkspaceTabActivityContext)?.active;
  const tabActive = immediateTabActive ?? deferredTabActive ?? true;
  const settingsStack = useAndroidSettingsStack();
  const { tabletNavigationSide } = useAppearancePreferences();
  const routeVisible = Boolean(props.sidebar) || settingsStack.entries.length === 0;
  const fabVisibleInWindow = showFab && tabActive && routeVisible;
  const fabBottomInWindow = floatingTabsEnabled
    ? insets.bottom + FLOATING_TABS.bottom + barHeight + fabClearanceAboveTabs
    : fabPosition.bottom + (props.sidebar ? 0 : 76);
  const fabTopExtent = fabBottomInWindow + fabSize;
  const isLeftSidebarFab = Boolean(props.sidebar && tabletNavigationSide !== "right");
  useRegisterFloatingOverlayChrome(
    fabVisibleInWindow,
    isLeftSidebarFab ? { bottomLeftHeight: fabTopExtent } : { bottomRightHeight: fabTopExtent },
  );
  const bottomClearance = floatingTabsEnabled
    ? insets.bottom +
      FLOATING_TABS.bottom +
      FLOATING_TABS.edge +
      barHeight +
      (fabActive ? fabSize + fabClearanceAboveTabs : 0)
    : Math.max(workspace?.bottomClearance ?? 0, fabPosition.bottom + fabSize + 16);
  const context =
    active && (floatingTabsEnabled || fabActive) && workspace
      ? { ...workspace, bottomClearance }
      : workspace;
  // Floating navigation already reports its row, FAB included, through bottomClearance.
  const fabTop = fabActive && !floatingTabsEnabled ? fabPosition.bottom + fabSize : undefined;
  const contentInsets =
    active && props.reserveSafeAreaBottom
      ? floatingTabsEnabled
        ? { ...insets, bottom: bottomClearance }
        : fabActive
          ? { ...insets, bottom: Math.max(insets.bottom, fabPosition.bottom + fabSize) }
          : insets
      : insets;

  // Keep the floating tab bar full-width across tabs and float New thread standalone above Settings.
  return (
    <View className="flex-1" onLayout={(event) => setLayoutWidth(event.nativeEvent.layout.width)}>
      <WorkspaceTabsContext value={context}>
        <FabScrollContext value={onScroll}>
          <FabTopContext value={fabTop}>
            <FabSuppressionContext value={suppressionContext}>
              <SafeAreaInsetsContext value={contentInsets}>{props.children}</SafeAreaInsetsContext>
            </FabSuppressionContext>
          </FabTopContext>
        </FabScrollContext>
      </WorkspaceTabsContext>
      {showFab ? (
        <ScrollComposeButton
          size={fabSize}
          expanded={floatingTabsEnabled ? false : expanded}
          onPress={props.onStartNewTask}
          className="absolute"
          style={
            floatingTabsEnabled
              ? {
                  right: floatingTabsEdge(props.paneWidth),
                  bottom: insets.bottom + FLOATING_TABS.bottom + barHeight + fabClearanceAboveTabs,
                }
              : fabPosition
          }
        />
      ) : null}
    </View>
  );
}
