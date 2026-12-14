import { useGT } from "gt-react-native";
import { NavigationRouteContext } from "@react-navigation/native";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Freeze } from "react-freeze";
import { I18nManager, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import {
  GlassBackdropScopeHostedContext,
  useHasHostedGlassBackdropScope,
} from "../../components/ui/GlassHeaderOverlayContext";
import { useOptionalScreenFocused } from "../../components/ui/ScreenContent";
import { PaneContext } from "../../components/ui/Pane";
import { SplitHeaderAdjacentSidebarContext } from "../../components/ui/splitHeaderCorners";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { WorkspaceAppBarScope } from "../../components/ui/WorkspaceAppBar.android";
import { runAfterInteractions, type ScheduledIdleTask } from "../../lib/afterInteractions";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { pulseNativeGlassBackdrop, T3GlassBackdropScopeView } from "../../native/T3LiquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { isLaunchSplashHidden, subscribeLaunchSplashHidden } from "../home/home-launch-splash";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { WORKSPACE_PANE_SPRING } from "../layout/workspace-pane-animation";
import { WorkspacePaneDivider } from "../layout/workspace-pane-divider";
import { useAndroidWorkspaceRoot } from "../layout/workspace/AndroidWorkspaceTabsProvider";
import { FLOATING_TABS, floatingTabsMetrics } from "../layout/workspace/floating-workspace-tabs";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import { useOptionalLiquidGlass } from "../liquid-glass/LiquidGlassProvider";
import {
  useAndroidFloatingTabs,
  useTabletNavigationSide,
} from "./appearance/AppearancePreferencesProvider";
import { WorkspaceEmptyDetail } from "../layout/WorkspaceEmptyDetail";
import {
  SettingsStackEntryActivityContext,
  useAndroidSettingsStack,
  type AndroidSettingsStackEntry,
} from "./android-settings-stack-context";
import { SettingsListScreen } from "./SettingsRouteScreen";
import { isSettingsRoute } from "./settings-navigation";
import { SettingsScreen } from "./components/SettingsScreen";

const SETTINGS_LIST_ROUTE = { key: "settings-sidebar", name: "Settings" };

const MemoWarmedSettingsSidebar = memo(function WarmedSettingsSidebar(props: {
  readonly route: { readonly key: string; readonly name: string };
  readonly selected: string | null;
}) {
  return (
    <PaneContext value="sidebar">
      <NavigationRouteContext value={props.route}>
        <SettingsListScreen sidebar selected={props.selected} />
      </NavigationRouteContext>
    </PaneContext>
  );
});

function createPanGesture() {
  return Gesture.Pan();
}

function pulseSettingsBackdrop(durationMs: number) {
  pulseNativeGlassBackdrop(durationMs);
}

function sameEntryKeys(
  a: readonly AndroidSettingsStackEntry[],
  b: readonly AndroidSettingsStackEntry[],
): boolean {
  return a.length === b.length && a.every((entry, index) => entry.key === b[index]?.key);
}

// Search pickers draw their own bar with the search field; the shared bar would cover it.
const SETTINGS_SEARCH_PICKER_ROUTES = new Set([
  "SettingsVoiceModels",
  "SettingsDeviceVoiceModels",
  "SettingsVoiceCleanupModel",
]);

function usesStationaryCompactWorkspaceHeader(routeName: string): boolean {
  return (
    isSettingsRoute(routeName) &&
    routeName !== "SettingsLegal" &&
    !SETTINGS_SEARCH_PICKER_ROUTES.has(routeName)
  );
}

function SettingsStackSlideSlot({
  depth,
  active,
  widthSv,
  depthSv,
  isRtl,
  children,
}: {
  readonly depth: number;
  readonly active: boolean;
  readonly widthSv: SharedValue<number>;
  readonly depthSv: SharedValue<number>;
  readonly isRtl: boolean;
  readonly children: ReactNode;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const width = widthSv.value;
    if (width <= 0) {
      return {
        opacity: active ? 1 : 0,
        transform: [{ translateX: 0 }],
      };
    }
    const delta = depth - depthSv.value;
    const clamped = Math.max(-1, Math.min(1, delta));
    const direction = isRtl ? -1 : 1;
    return {
      opacity: Math.abs(delta) >= 1 ? 0 : 1,
      transform: [{ translateX: direction * clamped * width }],
    };
  });

  return (
    <Animated.View
      collapsable={false}
      pointerEvents={active ? "auto" : "none"}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? "auto" : "no-hide-descendants"}
      style={[StyleSheet.absoluteFill, { zIndex: depth + 1 }, animatedStyle]}
    >
      {children}
    </Animated.View>
  );
}

function AndroidSettingsStackStage(props: {
  readonly base?: ReactNode;
  readonly entries: readonly AndroidSettingsStackEntry[];
  readonly swipeBackEnabled: boolean;
  readonly entryInsets?: ReturnType<typeof useSafeAreaInsets>;
}) {
  const hasBase = props.base !== undefined;
  const depthOffset = hasBase ? 1 : 0;
  const targetDepth = hasBase ? props.entries.length : Math.max(0, props.entries.length - 1);
  const glass = useOptionalLiquidGlass();
  const animationSpeed = glass?.glassSettings.animationSpeed ?? 1;
  const isRtl = I18nManager.isRTL;
  const hostedBackdropScope = useHasHostedGlassBackdropScope();
  const isScreenFocused = useOptionalScreenFocused();

  const [snapshot, setSnapshot] = useState<{
    readonly entries: readonly AndroidSettingsStackEntry[];
    readonly exiting: readonly AndroidSettingsStackEntry[];
  }>(() => ({ entries: props.entries, exiting: [] }));

  if (!sameEntryKeys(snapshot.entries, props.entries)) {
    const isPop =
      props.entries.length < snapshot.entries.length &&
      props.entries.every((entry, index) => snapshot.entries[index]?.key === entry.key);
    setSnapshot({
      entries: props.entries,
      exiting: isPop ? snapshot.entries.slice(props.entries.length) : [],
    });
  }

  const displayEntries =
    snapshot.exiting.length > 0 ? [...props.entries, ...snapshot.exiting] : props.entries;

  const widthSv = useSharedValue(0);
  const depthSv = useSharedValue(targetDepth);
  const dragStartDepthSv = useSharedValue(targetDepth);
  const pendingDepthSv = useSharedValue(-1);
  const targetDepthSv = useSharedValue(targetDepth);

  const [finishPopTransition] = useState(() => (settledDepth: number) => {
    setSnapshot((current) =>
      current.exiting.length > 0 && current.entries.length <= settledDepth
        ? { entries: current.entries, exiting: [] }
        : current,
    );
  });

  const commitBack = () => {
    if (rootNavigationRef.canGoBack()) {
      rootNavigationRef.goBack();
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps shared stack depth synced for swipe-back worklets
  useEffect(() => {
    targetDepthSv.set(targetDepth);
  }, [targetDepth, targetDepthSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated horizontal push/pop transitions beneath stationary chrome
  useEffect(() => {
    if (pendingDepthSv.get() === targetDepth) {
      pendingDepthSv.set(-1);
      return;
    }
    pendingDepthSv.set(-1);
    const duration = scaleAnimationDuration(260, animationSpeed);
    pulseNativeGlassBackdrop(duration + 140);
    depthSv.set(
      withTiming(
        targetDepth,
        {
          duration,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          if (finished) {
            runOnJS(finishPopTransition)(targetDepth);
          }
        },
      ),
    );
  }, [animationSpeed, depthSv, finishPopTransition, pendingDepthSv, targetDepth]);

  const topLiveEntry = props.entries.at(-1);
  const canSwipeBack =
    props.swipeBackEnabled && targetDepth > 0 && topLiveEntry?.guardBack !== true;
  const snapDuration = scaleAnimationDuration(240, animationSpeed);

  const panGesture = createPanGesture()
    .enabled(canSwipeBack)
    .hitSlop(isRtl ? { right: 0, width: 52 } : { left: 0, width: 52 })
    .activeOffsetX(isRtl ? [-9999, -20] : [20, 9999])
    .failOffsetY([-12, 12])
    .onStart(() => {
      "worklet";
      cancelAnimation(depthSv);
      dragStartDepthSv.set(depthSv.get());
      pendingDepthSv.set(-1);
    })
    .onUpdate((event) => {
      "worklet";
      const width = widthSv.get();
      const target = targetDepthSv.get();
      if (width <= 0 || target <= 0) return;
      const dragDelta = isRtl ? -event.translationX : event.translationX;
      const minDepth = target - 1;
      const next = dragStartDepthSv.get() - dragDelta / width;
      depthSv.set(Math.min(target, Math.max(minDepth, next)));
    })
    .onEnd((event) => {
      "worklet";
      const width = widthSv.get();
      const target = targetDepthSv.get();
      if (target <= 0) return;
      const dragDelta = isRtl ? -event.translationX : event.translationX;
      const velocityDelta = isRtl ? -event.velocityX : event.velocityX;
      const shouldPop = velocityDelta > 480 || (width > 0 && dragDelta > width * 0.28);
      const nextDepth = shouldPop ? target - 1 : target;
      pendingDepthSv.set(shouldPop ? nextDepth : -1);
      depthSv.set(
        withTiming(
          nextDepth,
          {
            duration: snapDuration,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            if (finished && shouldPop) {
              runOnJS(finishPopTransition)(nextDepth);
            }
          },
        ),
      );
      if (shouldPop) {
        runOnJS(pulseSettingsBackdrop)(snapDuration + 140);
        runOnJS(commitBack)();
      }
    });

  const stage = (
    <GestureDetector gesture={panGesture}>
      <View
        className="flex-1 overflow-hidden bg-transparent"
        onLayout={(event) => {
          const nextWidth = event.nativeEvent.layout.width;
          if (nextWidth > 0 && nextWidth !== widthSv.get()) {
            widthSv.set(nextWidth);
          }
        }}
      >
        {hasBase ? (
          <SettingsStackSlideSlot
            depth={0}
            active={props.entries.length === 0}
            widthSv={widthSv}
            depthSv={depthSv}
            isRtl={isRtl}
          >
            {props.base}
          </SettingsStackSlideSlot>
        ) : null}
        {displayEntries.map((entry, index) => {
          const active = index === props.entries.length - 1;
          const slotContent = (
            <SettingsStackEntryActivityContext value={{ active, depth: index }}>
              {entry.render()}
            </SettingsStackEntryActivityContext>
          );
          return (
            <SettingsStackSlideSlot
              key={entry.key}
              depth={index + depthOffset}
              active={active}
              widthSv={widthSv}
              depthSv={depthSv}
              isRtl={isRtl}
            >
              {props.entryInsets ? (
                <SafeAreaInsetsContext value={props.entryInsets}>
                  {slotContent}
                </SafeAreaInsetsContext>
              ) : (
                slotContent
              )}
            </SettingsStackSlideSlot>
          );
        })}
      </View>
    </GestureDetector>
  );

  return hostedBackdropScope ? (
    stage
  ) : (
    <GlassBackdropScopeHostedContext value={true}>
      <T3GlassBackdropScopeView active={isScreenFocused} style={{ flex: 1 }}>
        {stage}
      </T3GlassBackdropScopeView>
    </GlassBackdropScopeHostedContext>
  );
}

export function SettingsWorkspaceLayout(props: { readonly children: ReactNode }) {
  const gt = useGT();
  const root = useAndroidWorkspaceRoot();
  const { layout, sidebarResizeBounds, setPrimarySidebarWidth, resetPrimarySidebarWidth } =
    useAdaptiveWorkspaceLayout();
  const tabletSide = useTabletNavigationSide();
  const rightSidebar = tabletSide === "right";
  const settingsStack = useAndroidSettingsStack();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const enabledTabs = useEnabledNavigationTabs();
  const { scale, fabSize } = useAndroidControlSizing();
  const floatingTabs = floatingTabsMetrics(enabledTabs.length + 1, scale, fabSize);
  const insets = useSafeAreaInsets();
  const split = root?.settingsOpen === true && layout.usesSplitView;
  const [visited, setVisited] = useState(split);
  if (split && !visited) setVisited(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- warms the split-view Settings sidebar after splash so rapid tab taps never stall
  useEffect(() => {
    if (!layout.usesSplitView || visited) return;
    let interactionHandle: ScheduledIdleTask | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const warm = () => {
      if (interactionHandle !== null) return;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      interactionHandle = runAfterInteractions(() => {
        interactionHandle = null;
        setVisited(true);
      });
    };
    if (isLaunchSplashHidden()) {
      warm();
      return () => {
        interactionHandle?.cancel();
      };
    }
    const unsubscribe = subscribeLaunchSplashHidden(warm);
    fallbackTimer = setTimeout(warm, 2_000);
    return () => {
      unsubscribe();
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      interactionHandle?.cancel();
    };
  }, [layout.usesSplitView, visited]);
  const targetSidebarWidth = layout.listPaneWidth ?? 0;
  const renderedSettingsSidebarWidth = useSharedValue(targetSidebarWidth);
  const [settingsSidebarResizing, setSettingsSidebarResizing] = useState(false);
  const splitRef = useRef(split);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes live Settings split visibility for warmed sidebar backdrop cleanup
  useLayoutEffect(() => {
    splitRef.current = split;
  }, [split]);
  const isSplitActive = useCallback(() => splitRef.current, []);
  const settingsSidebarActivity = useMemo(
    () => ({ active: split, isActive: isSplitActive }),
    [isSplitActive, split],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes glass backdrop sampling when split Settings enters or exits
  useEffect(() => {
    if (!layout.usesSplitView) return;
    pulseNativeGlassBackdrop(split ? 400 : 360);
  }, [layout.usesSplitView, split]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps Settings split sidebar width synced with workspace layout changes
  useEffect(() => {
    if (settingsSidebarResizing) return;
    renderedSettingsSidebarWidth.set(withSpring(targetSidebarWidth, WORKSPACE_PANE_SPRING));
  }, [renderedSettingsSidebarWidth, settingsSidebarResizing, targetSidebarWidth]);

  const settingsSidebarAnimatedStyle = useAnimatedStyle(() => ({
    width: renderedSettingsSidebarWidth.value,
  }));

  if (!layout.usesSplitView) {
    const onHomeOrSettings =
      settingsStack.visibleRouteName === "Home" || isSettingsRoute(settingsStack.visibleRouteName);
    const compactEntryInsets = floatingTabsEnabled
      ? {
          ...insets,
          bottom: insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + floatingTabs.height,
        }
      : { ...insets, bottom: 0 };

    return (
      <WorkspaceAppBarScope
        enabled={usesStationaryCompactWorkspaceHeader(settingsStack.visibleRouteName)}
      >
        <AndroidSettingsStackStage
          base={props.children}
          entries={settingsStack.entries}
          swipeBackEnabled={onHomeOrSettings}
          entryInsets={compactEntryInsets}
        />
      </WorkspaceAppBarScope>
    );
  }

  const detailEntries = settingsStack.entries.filter((entry) => entry.name !== "Settings");
  const emptyDetail =
    split && root.routeSettingsOpen && detailEntries.length === 0 && root.settingsPage === null;
  const route = root?.settingsRoute ?? SETTINGS_LIST_ROUTE;
  const sidebarReservedSpace = targetSidebarWidth + (layout.listPaneGap ?? 0);
  const showSettingsDivider =
    split &&
    layout.listPaneGap === undefined &&
    sidebarResizeBounds !== null &&
    sidebarResizeBounds !== undefined &&
    setPrimarySidebarWidth !== undefined;

  return (
    <View className="flex-1">
      {/* Keep hidden workspace pages frozen at their split content width while Settings occupies
          the full window so entering/leaving Settings never re-layouts GitHub or Thread screens. */}
      <View
        className="flex-1 overflow-hidden"
        pointerEvents={split ? "none" : "auto"}
        accessibilityElementsHidden={split}
        importantForAccessibility={split ? "no-hide-descendants" : "auto"}
        style={
          split
            ? rightSidebar
              ? { opacity: 0, marginRight: sidebarReservedSpace }
              : { opacity: 0, marginLeft: sidebarReservedSpace }
            : undefined
        }
      >
        <Freeze freeze={split}>{props.children}</Freeze>
      </View>
      {visited ? (
        <View
          collapsable={false}
          pointerEvents={split ? "auto" : "none"}
          accessibilityElementsHidden={!split}
          importantForAccessibility={split ? "auto" : "no-hide-descendants"}
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: split ? 1 : 0,
              zIndex: split ? 2 : -1,
              flexDirection: rightSidebar ? "row-reverse" : "row",
            },
          ]}
        >
          {/* Keep the warmed Settings sidebar mounted without display:none/Activity teardown so
              switching to Settings never stalls Fabric, while gating its backdrop scope on split. */}
          <NativeWorkspaceTabActivityContext value={settingsSidebarActivity}>
            <Animated.View
              style={[
                settingsSidebarAnimatedStyle,
                rightSidebar
                  ? { marginLeft: layout.listPaneGap ?? 0 }
                  : { marginRight: layout.listPaneGap ?? 0 },
              ]}
            >
              <MemoWarmedSettingsSidebar route={route} selected={root?.settingsPage ?? null} />
            </Animated.View>
          </NativeWorkspaceTabActivityContext>
          {showSettingsDivider ? (
            <WorkspacePaneDivider
              testID="settings-sidebar-divider"
              accessibilityLabel={gt("Resize settings sidebar")}
              currentWidth={targetSidebarWidth}
              renderedWidth={renderedSettingsSidebarWidth}
              bounds={sidebarResizeBounds}
              resizeDirection={rightSidebar ? -1 : 1}
              onDragActiveChange={setSettingsSidebarResizing}
              onCommitWidth={setPrimarySidebarWidth}
              onResetWidth={resetPrimarySidebarWidth}
            />
          ) : null}
          <View className="flex-1 overflow-hidden">
            {split && (detailEntries.length > 0 || emptyDetail) ? (
              <SplitHeaderAdjacentSidebarContext value>
                <View className="flex-1">
                  <WorkspaceAppBarScope enabled>
                    {emptyDetail ? (
                      <NavigationRouteContext value={route}>
                        <SettingsScreen title="" workspaceRoot>
                          <WorkspaceEmptyDetail tab="settings" />
                        </SettingsScreen>
                      </NavigationRouteContext>
                    ) : (
                      <AndroidSettingsStackStage entries={detailEntries} swipeBackEnabled={false} />
                    )}
                  </WorkspaceAppBarScope>
                </View>
              </SplitHeaderAdjacentSidebarContext>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
