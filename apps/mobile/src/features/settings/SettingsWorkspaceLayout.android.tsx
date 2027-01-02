import { useGT } from "gt-react-native";
import { NavigationRouteContext, usePreventRemoveContext } from "@react-navigation/native";
import {
  memo,
  use,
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

import { resolveAndroidSplitHostVeil } from "../../components/ui/chatPaneVeilMath";
import {
  GlassBackdropScopeHostedContext,
  useHasHostedGlassBackdropScope,
} from "../../components/ui/GlassHeaderOverlayContext";
import { useOptionalScreenFocused } from "../../components/ui/ScreenContent";
import { PaneContext, usePaneRole } from "../../components/ui/Pane";
import {
  SplitHeaderAdjacentSidebarContext,
  SplitHeaderSidebarFloatsContext,
} from "../../components/ui/splitHeaderCorners";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { WorkspaceAppBarScope } from "../../components/ui/WorkspaceAppBar.android";
import { runAfterInteractions, type ScheduledIdleTask } from "../../lib/afterInteractions";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { rootNavigationRef } from "../../lib/rootNavigation";
import {
  nativeArgbColor,
  pulseNativeGlassBackdrop,
  T3GlassBackdropScopeView,
} from "../../native/T3LiquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { isLaunchSplashHidden, subscribeLaunchSplashHidden } from "../home/home-launch-splash";
import {
  recordHomeFocus,
  recordHomeTransitionEnd,
  recordHomeTransitionStart,
} from "../home/home-route-visibility";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { WORKSPACE_PANE_SPRING } from "../layout/workspace-pane-animation";
import { WorkspacePaneDivider } from "../layout/workspace-pane-divider";
import { useAndroidWorkspaceRoot } from "../layout/workspace/AndroidWorkspaceTabsProvider";
import { FLOATING_TABS, floatingTabsMetrics } from "../layout/workspace/floating-workspace-tabs";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
  useTabletNavigationSide,
} from "./appearance/AppearancePreferencesProvider";
import { WorkspaceEmptyDetail } from "../layout/WorkspaceEmptyDetail";
import {
  androidSettingsSwipeBackGestureConfig,
  SettingsStackEntryActivityContext,
  useAndroidSettingsStack,
  usesStationaryCompactWorkspaceHeader,
  type AndroidSettingsStackEntry,
} from "./android-settings-stack-context";
import { SettingsListScreen } from "./SettingsRouteScreen";
import { isSettingsRoute } from "./settings-navigation";
import { SettingsScreen } from "./components/SettingsScreen";

const SETTINGS_LIST_ROUTE = { key: "settings-sidebar", name: "Settings" };
const STACK_SLIDE_DURATION_MS = 270;
const STACK_SNAP_DURATION_MS = 240;
const STACK_SLIDE_EASING = Easing.bezier(0.22, 1, 0.36, 1);

const MemoWarmedSettingsSidebar = memo(function WarmedSettingsSidebar(props: {
  readonly route: { readonly key: string; readonly name: string };
  readonly selected: string | null;
  readonly frozen: boolean;
}) {
  const [mountedOnce, setMountedOnce] = useState(() => !props.frozen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers freezing until after the warmed sidebar commits its initial frame
  useEffect(() => {
    if (mountedOnce) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setMountedOnce(true);
    });
    return () => {
      cancelled = true;
    };
  }, [mountedOnce]);
  return (
    <PaneContext value="sidebar">
      <NavigationRouteContext value={props.route}>
        <Freeze freeze={props.frozen && mountedOnce}>
          <SettingsListScreen sidebar selected={props.selected} />
        </Freeze>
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

function notifyHomeReappearing() {
  recordHomeTransitionStart(false);
}

function dismissKeyboardAndGoBack(expectedRouteKey?: string) {
  dismissKeyboardSafely();
  if (!rootNavigationRef.canGoBack()) return;
  if (
    expectedRouteKey !== undefined &&
    rootNavigationRef.getCurrentRoute()?.key !== expectedRouteKey
  ) {
    return;
  }
  rootNavigationRef.goBack();
}

function sameEntryKeys(
  a: readonly AndroidSettingsStackEntry[],
  b: readonly AndroidSettingsStackEntry[],
): boolean {
  return a.length === b.length && a.every((entry, index) => entry.key === b[index]?.key);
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

function AndroidSettingsStackStage({
  base,
  entries,
  swipeBackEnabled,
  settingsEntryInsets,
  floatingTabs,
}: {
  readonly base?: ReactNode;
  readonly entries: readonly AndroidSettingsStackEntry[];
  readonly swipeBackEnabled: boolean;
  readonly settingsEntryInsets?: ReturnType<typeof useSafeAreaInsets>;
  readonly floatingTabs?: ReactNode;
}) {
  const hasBase = base !== undefined;
  const depthOffset = hasBase ? 1 : 0;
  const targetDepth = hasBase ? entries.length : Math.max(0, entries.length - 1);
  const animationSpeed = useAppAnimationSpeed();
  const isRtl = I18nManager.isRTL;
  const hostedBackdropScope = useHasHostedGlassBackdropScope();
  const isScreenFocused = useOptionalScreenFocused();
  const { layout } = useAdaptiveWorkspaceLayout();
  const paneRole = usePaneRole();
  const sidebarFloats = use(SplitHeaderSidebarFloatsContext);
  const { asciiAnimalsEnabled, themeAppearance } = useAppearancePreferences();
  const stageVeil = hasBase
    ? "transparent"
    : resolveAndroidSplitHostVeil({
        usesSplitView: layout.usesSplitView,
        paneRole,
        sidebarFloats,
        isDark: themeAppearance === "dark",
        asciiEnabled: Boolean(asciiAnimalsEnabled),
      });
  const hasStageVeil = stageVeil !== "transparent";
  const { preventedRoutes } = usePreventRemoveContext();

  const [snapshot, setSnapshot] = useState<{
    readonly entries: readonly AndroidSettingsStackEntry[];
    readonly exiting: readonly AndroidSettingsStackEntry[];
  }>(() => ({ entries, exiting: [] }));

  if (!sameEntryKeys(snapshot.entries, entries)) {
    const isPop =
      entries.length < snapshot.entries.length &&
      entries.every((entry, index) => snapshot.entries[index]?.key === entry.key);
    const dropped = isPop ? snapshot.entries.slice(entries.length) : [];
    // On multi-pop resets, retain only the topmost visible screen so intermediate routes never flash.
    const exiting = dropped.length > 1 ? [dropped.at(-1)!] : dropped;
    setSnapshot({ entries, exiting });
  }

  const displayEntries = snapshot.exiting.length > 0 ? [...entries, ...snapshot.exiting] : entries;

  const [settledDepth, setSettledDepth] = useState(targetDepth);
  const previousTargetDepthRef = useRef(targetDepth);
  const widthSv = useSharedValue(0);
  const depthSv = useSharedValue(targetDepth);
  const dragStartDepthSv = useSharedValue(targetDepth);
  const pendingDepthSv = useSharedValue(-1);
  const targetDepthSv = useSharedValue(targetDepth);

  const slotShowsTabs = useMemo(
    () => [
      ...(hasBase ? [1] : []),
      ...displayEntries.map((entry) => (isSettingsRoute(entry.name) ? 1 : 0)),
    ],
    [displayEntries, hasBase],
  );
  const slotShowsTabsSv = useSharedValue<readonly number[]>(slotShowsTabs);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps per-slot floating tab visibility synced for UI-thread slide worklets
  useLayoutEffect(() => {
    slotShowsTabsSv.set(slotShowsTabs);
  }, [slotShowsTabs, slotShowsTabsSv]);

  const [finishTransition] = useState(() => (nextSettledDepth: number, tracksHome: boolean) => {
    setSettledDepth(nextSettledDepth);
    setSnapshot((current) => {
      const currentTargetDepth = tracksHome
        ? current.entries.length
        : Math.max(0, current.entries.length - 1);
      return current.exiting.length > 0 && currentTargetDepth <= nextSettledDepth
        ? { entries: current.entries, exiting: [] }
        : current;
    });
    if (tracksHome) {
      if (nextSettledDepth > 0) {
        recordHomeTransitionEnd(true, false);
      } else {
        recordHomeTransitionEnd(false, true);
      }
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores Home visibility if the compact stage unmounts while covered (e.g. unfolding into split view)
  useEffect(() => {
    if (!hasBase) return;
    return () => {
      recordHomeFocus();
    };
  }, [hasBase]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps shared stack depth synced for swipe-back worklets
  useEffect(() => {
    targetDepthSv.set(targetDepth);
  }, [targetDepth, targetDepthSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated horizontal push/pop transitions beneath stationary chrome
  useEffect(() => {
    const previousDepth = previousTargetDepthRef.current;
    previousTargetDepthRef.current = targetDepth;

    if (pendingDepthSv.get() === targetDepth) {
      pendingDepthSv.set(-1);
      if (Math.abs(depthSv.get() - targetDepth) < 0.001) {
        finishTransition(targetDepth, hasBase);
      }
      return;
    }
    pendingDepthSv.set(-1);

    if (previousDepth === targetDepth && Math.abs(depthSv.get() - targetDepth) < 0.001) {
      return;
    }

    if (hasBase) {
      if (previousDepth === 0 && targetDepth > 0) {
        recordHomeTransitionStart(true);
      } else if (previousDepth > 0 && targetDepth === 0) {
        recordHomeTransitionStart(false);
      }
    }

    if (depthSv.get() > targetDepth + 1) {
      depthSv.set(targetDepth + 1);
    }

    const duration = scaleAnimationDuration(STACK_SLIDE_DURATION_MS, animationSpeed);
    // createWorkspaceStackNavigator.android already pulses 520ms/420ms on route changes; only
    // extend when a slowed animationSpeed outlasts the navigator pulse.
    const navigatorPulseMs = targetDepth > 0 ? 520 : 420;
    if (duration + 140 > navigatorPulseMs) {
      pulseNativeGlassBackdrop(duration + 140);
    }
    depthSv.set(
      withTiming(
        targetDepth,
        {
          duration,
          easing: STACK_SLIDE_EASING,
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          if (finished) {
            runOnJS(finishTransition)(targetDepth, hasBase);
          }
        },
      ),
    );
  }, [animationSpeed, depthSv, finishTransition, hasBase, pendingDepthSv, targetDepth]);

  const topLiveEntry = entries.at(-1);
  const topLiveEntryKey = topLiveEntry?.key;
  const topPrevented = topLiveEntry
    ? Boolean(preventedRoutes[topLiveEntry.key]?.preventRemove)
    : false;
  const canSwipeBack =
    swipeBackEnabled && targetDepth > 0 && topLiveEntry?.guardBack !== true && !topPrevented;
  const snapDuration = scaleAnimationDuration(STACK_SNAP_DURATION_MS, animationSpeed);
  const dragStartPulseDuration = Math.max(640, scaleAnimationDuration(640, animationSpeed));

  // Safety net: if a swipe-back withTiming gets cancelled by a competing OS gesture or back event,
  // guarantee exiting entries unmount instead of stranding a screen over the stack.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears stranded exiting entries if a UI-thread slide animation is interrupted
  useEffect(() => {
    if (snapshot.exiting.length === 0) return;
    const timeoutMs =
      Math.max(
        scaleAnimationDuration(STACK_SLIDE_DURATION_MS, animationSpeed),
        scaleAnimationDuration(STACK_SNAP_DURATION_MS, animationSpeed),
      ) + 180;
    const timer = setTimeout(() => {
      pendingDepthSv.set(-1);
      depthSv.set(targetDepth);
      finishTransition(targetDepth, hasBase);
    }, timeoutMs);
    return () => clearTimeout(timer);
  }, [
    animationSpeed,
    depthSv,
    finishTransition,
    hasBase,
    pendingDepthSv,
    snapshot.exiting.length,
    targetDepth,
  ]);

  const swipeBackGesture = androidSettingsSwipeBackGestureConfig(isRtl);
  const panGesture = createPanGesture()
    .enabled(canSwipeBack)
    .hitSlop(swipeBackGesture.hitSlop)
    .activeOffsetX(swipeBackGesture.activeOffsetX)
    .failOffsetX(swipeBackGesture.failOffsetX)
    .failOffsetY(swipeBackGesture.failOffsetY)
    .onStart(() => {
      "worklet";
      cancelAnimation(depthSv);
      dragStartDepthSv.set(depthSv.get());
      pendingDepthSv.set(-1);
      runOnJS(pulseSettingsBackdrop)(dragStartPulseDuration);
      if (hasBase && targetDepthSv.get() === 1) {
        runOnJS(notifyHomeReappearing)();
      }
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
            easing: STACK_SLIDE_EASING,
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            if (finished) {
              runOnJS(finishTransition)(nextDepth, hasBase);
            }
          },
        ),
      );
      if (shouldPop) {
        const navigatorPulseMs = nextDepth > 0 ? 520 : 420;
        if (snapDuration + 140 > navigatorPulseMs) {
          runOnJS(pulseSettingsBackdrop)(snapDuration + 140);
        }
        runOnJS(dismissKeyboardAndGoBack)(topLiveEntryKey);
      }
    })
    .onFinalize((_, success) => {
      "worklet";
      if (!success && pendingDepthSv.get() === -1) {
        const target = targetDepthSv.get();
        if (Math.abs(depthSv.get() - target) > 0.001) {
          pendingDepthSv.set(-1);
          depthSv.set(
            withTiming(
              target,
              {
                duration: snapDuration,
                easing: STACK_SLIDE_EASING,
                reduceMotion: ReduceMotion.System,
              },
              (finished) => {
                if (finished) {
                  runOnJS(finishTransition)(target, hasBase);
                }
              },
            ),
          );
        } else {
          runOnJS(finishTransition)(target, hasBase);
        }
      }
    });

  const floatingTabsAnimatedStyle = useAnimatedStyle(() => {
    const flags = slotShowsTabsSv.value;
    const maxIndex = flags.length - 1;
    if (maxIndex < 0) {
      return {
        opacity: 1,
        transform: [{ translateY: 0 }],
      };
    }
    const clamped = Math.max(0, Math.min(maxIndex, depthSv.value));
    const lo = Math.floor(clamped);
    const hi = Math.min(maxIndex, lo + 1);
    const frac = clamped - lo;
    const loVal = flags[lo] ?? 0;
    const hiVal = flags[hi] ?? 0;
    const visibility = loVal + (hiVal - loVal) * frac;
    return {
      opacity: visibility,
      transform: [{ translateY: (1 - visibility) * 28 }],
    };
  });

  const activeFreezeFloor = Math.min(targetDepth, settledDepth) - 1;
  const baseFrozen = hasBase && activeFreezeFloor >= 1;
  const showsTabsOnTop = !topLiveEntry || isSettingsRoute(topLiveEntry.name);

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
            active={entries.length === 0}
            widthSv={widthSv}
            depthSv={depthSv}
            isRtl={isRtl}
          >
            <Freeze freeze={baseFrozen}>{base}</Freeze>
          </SettingsStackSlideSlot>
        ) : null}
        {displayEntries.map((entry, index) => {
          const isExiting = index >= entries.length;
          const active = index === entries.length - 1;
          const slotDepth = index + depthOffset;
          const slotFrozen = !isExiting && slotDepth < activeFreezeFloor;
          const slotContent = (
            <SettingsStackEntryActivityContext value={{ active, depth: index }}>
              <Freeze freeze={slotFrozen}>{entry.render()}</Freeze>
            </SettingsStackEntryActivityContext>
          );
          const applySettingsInsets =
            settingsEntryInsets !== undefined && isSettingsRoute(entry.name);
          return (
            <SettingsStackSlideSlot
              key={entry.key}
              depth={slotDepth}
              active={active}
              widthSv={widthSv}
              depthSv={depthSv}
              isRtl={isRtl}
            >
              {applySettingsInsets ? (
                <SafeAreaInsetsContext value={settingsEntryInsets}>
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

  const stageWithBackdrop = hostedBackdropScope ? (
    stage
  ) : (
    <GlassBackdropScopeHostedContext value={true}>
      <T3GlassBackdropScopeView
        active={isScreenFocused}
        veilColor={hasStageVeil ? nativeArgbColor(stageVeil) : 0}
        style={{ flex: 1 }}
      >
        {hasStageVeil ? (
          <View collapsable={false} style={{ flex: 1, backgroundColor: stageVeil }}>
            {stage}
          </View>
        ) : (
          stage
        )}
      </T3GlassBackdropScopeView>
    </GlassBackdropScopeHostedContext>
  );

  if (!floatingTabs) {
    return stageWithBackdrop;
  }

  return (
    <View collapsable={false} className="flex-1">
      {stageWithBackdrop}
      <Animated.View
        collapsable={false}
        pointerEvents={showsTabsOnTop ? "box-none" : "none"}
        accessibilityElementsHidden={!showsTabsOnTop}
        importantForAccessibility={showsTabsOnTop ? "auto" : "no-hide-descendants"}
        style={[StyleSheet.absoluteFill, { zIndex: 8 }, floatingTabsAnimatedStyle]}
      >
        {floatingTabs}
      </Animated.View>
    </View>
  );
}

function CompactSettingsWorkspaceLayout(props: {
  readonly children: ReactNode;
  readonly compactFloatingTabs?: ReactNode;
}) {
  const settingsStack = useAndroidSettingsStack();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const enabledTabs = useEnabledNavigationTabs();
  const { scale, fabSize } = useAndroidControlSizing();
  const floatingTabs = floatingTabsMetrics(enabledTabs.length + 1, scale, fabSize);
  const insets = useSafeAreaInsets();
  const compactSettingsEntryInsets = floatingTabsEnabled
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
        swipeBackEnabled
        settingsEntryInsets={compactSettingsEntryInsets}
        floatingTabs={props.compactFloatingTabs}
      />
    </WorkspaceAppBarScope>
  );
}

export function SettingsWorkspaceLayout(props: {
  readonly children: ReactNode;
  readonly compactFloatingTabs?: ReactNode;
}) {
  const { layout } = useAdaptiveWorkspaceLayout();
  // On split-view tablets AndroidSplitSettingsOverlay sits above the workspace columns as a
  // sibling so entering/leaving Settings never re-renders or re-layouts contentColumn.
  return layout.usesSplitView ? (
    props.children
  ) : (
    <CompactSettingsWorkspaceLayout compactFloatingTabs={props.compactFloatingTabs}>
      {props.children}
    </CompactSettingsWorkspaceLayout>
  );
}

export function AndroidSplitSettingsOverlay(props: { readonly navigationRailWidth?: number }) {
  const gt = useGT();
  const root = useAndroidWorkspaceRoot();
  const animationSpeed = useAppAnimationSpeed();
  const { layout, sidebarResizeBounds, setPrimarySidebarWidth, resetPrimarySidebarWidth } =
    useAdaptiveWorkspaceLayout();
  const tabletSide = useTabletNavigationSide();
  const rightSidebar = tabletSide === "right";
  const settingsStack = useAndroidSettingsStack();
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
    pulseNativeGlassBackdrop(scaleAnimationDuration(split ? 400 : 360, animationSpeed));
  }, [animationSpeed, layout.usesSplitView, split]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps Settings split sidebar width synced with workspace layout changes
  useEffect(() => {
    if (settingsSidebarResizing) return;
    renderedSettingsSidebarWidth.set(
      withSpring(targetSidebarWidth, scaleSpringConfig(WORKSPACE_PANE_SPRING, animationSpeed)),
    );
  }, [animationSpeed, renderedSettingsSidebarWidth, settingsSidebarResizing, targetSidebarWidth]);

  const settingsSidebarAnimatedStyle = useAnimatedStyle(() => ({
    width: renderedSettingsSidebarWidth.value,
  }));

  if (!layout.usesSplitView || !visited) return null;

  const detailEntries = settingsStack.entries.filter((entry) => entry.name !== "Settings");
  const emptyDetail =
    split && root.routeSettingsOpen && detailEntries.length === 0 && root.settingsPage === null;
  const route = root?.settingsRoute ?? SETTINGS_LIST_ROUTE;
  const railInset = props.navigationRailWidth ?? 0;
  const showSettingsDivider =
    split &&
    layout.listPaneGap === undefined &&
    sidebarResizeBounds !== null &&
    sidebarResizeBounds !== undefined &&
    setPrimarySidebarWidth !== undefined;

  return (
    <SplitHeaderSidebarFloatsContext value={false}>
      <View
        collapsable={false}
        pointerEvents={split ? "auto" : "none"}
        accessibilityElementsHidden={!split}
        importantForAccessibility={split ? "auto" : "no-hide-descendants"}
        style={[
          {
            position: "absolute",
            top: 0,
            bottom: 0,
            left: rightSidebar ? 0 : railInset,
            right: rightSidebar ? railInset : 0,
            opacity: split ? 1 : 0,
            zIndex: split ? 5 : -1,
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
            <MemoWarmedSettingsSidebar
              route={route}
              selected={root?.settingsPage ?? null}
              frozen={!split}
            />
          </Animated.View>
        </NativeWorkspaceTabActivityContext>
        {showSettingsDivider ? (
          <WorkspacePaneDivider
            testID="settings-sidebar-divider"
            accessibilityLabel={gt`Resize settings sidebar`}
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
            <PaneContext value="content">
              <SplitHeaderAdjacentSidebarContext value>
                <View className="flex-1">
                  <WorkspaceAppBarScope
                    enabled={
                      emptyDetail ||
                      usesStationaryCompactWorkspaceHeader(settingsStack.visibleRouteName)
                    }
                  >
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
            </PaneContext>
          ) : null}
        </View>
      </View>
    </SplitHeaderSidebarFloatsContext>
  );
}
