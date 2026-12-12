import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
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
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import {
  GlassBackdropScopeHostedContext,
  useHasHostedGlassBackdropScope,
} from "../../../components/ui/GlassHeaderOverlayContext";
import { useOptionalScreenFocused } from "../../../components/ui/ScreenContent";
import { runAfterInteractions, type ScheduledIdleTask } from "../../../lib/afterInteractions";
import { scaleAnimationDuration } from "../../../lib/liquidGlass";
import {
  pulseNativeGlassBackdrop,
  setNativeGlassPagerPosition,
  T3GlassBackdropScopeView,
} from "../../../native/T3LiquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { isLaunchSplashHidden, subscribeLaunchSplashHidden } from "../../home/home-launch-splash";
import { useOptionalLiquidGlass } from "../../liquid-glass/LiquidGlassProvider";

const PRELOAD_FALLBACK_MS = 2_000;

const styles = StyleSheet.create({
  hiddenPane: {
    display: "none",
  },
});

function createPanGesture() {
  return Gesture.Pan();
}

function pulseTabBackdrop(durationMs: number) {
  pulseNativeGlassBackdrop(durationMs);
}

/**
 * CodexBar-android continuous horizontal workspace track:
 * adjacent tabs slide smoothly with the finger, support reversal/cancellation,
 * preserve each tab's vertical scroll position, and stream live pagerPosition to
 * the floating GlassNavigationBar lens.
 */
export function WorkspaceTabPanes<Tab extends string>(props: {
  readonly tabs: readonly Tab[];
  readonly selected: Tab;
  readonly renderTab: (tab: Tab) => ReactNode;
  readonly swipeTabs?: readonly Tab[];
  readonly swipeEnabled?: boolean;
  readonly onSelectTab?: (tab: Tab) => void;
}) {
  const glass = useOptionalLiquidGlass();
  const animationSpeed = glass?.glassSettings.animationSpeed ?? 1;
  const baseTrackTabs =
    props.swipeTabs && props.swipeTabs.length > 0 ? props.swipeTabs : props.tabs;
  const selectedInTrack = baseTrackTabs.indexOf(props.selected);
  const trackTabs =
    selectedInTrack >= 0 ? baseTrackTabs : ([...baseTrackTabs, props.selected] as readonly Tab[]);
  const selectedIndex = selectedInTrack >= 0 ? selectedInTrack : trackTabs.length - 1;
  const hasBarSync = Boolean(props.swipeEnabled && selectedInTrack >= 0);
  const [visited, setVisited] = useState<readonly Tab[]>(() => [props.selected]);
  if (!visited.includes(props.selected)) {
    setVisited([...visited, props.selected]);
  }
  const [preloadAdjacent, setPreloadAdjacent] = useState(false);
  // Only the panes a transition shows are unfrozen: revealing every visited tab at once
  // re-mounts their native views in one frame and stalls the slide.
  const [transitioningState, setTransitioningState] = useState<{
    readonly selected: Tab;
    readonly active: boolean;
    readonly from: Tab | null;
    readonly swiping: boolean;
  }>(() => ({ selected: props.selected, active: false, from: null, swiping: false }));
  if (transitioningState.selected !== props.selected) {
    setTransitioningState({
      selected: props.selected,
      active: true,
      from: transitioningState.selected,
      swiping: transitioningState.swiping,
    });
  }
  const isTransitioning = transitioningState.active;
  const fromIndex =
    transitioningState.from === null ? -1 : trackTabs.indexOf(transitioningState.from);
  const isShownInTransition = (index: number) =>
    isTransitioning &&
    ((transitioningState.swiping && Math.abs(index - selectedIndex) <= 1) ||
      (index === fromIndex && Math.abs(fromIndex - selectedIndex) === 1));
  const beginTransition = () => {
    setTransitioningState((current) =>
      current.active && current.swiping ? current : { ...current, active: true, swiping: true },
    );
  };
  const endTransition = () => {
    setTransitioningState((current) =>
      current.active ? { ...current, active: false, from: null, swiping: false } : current,
    );
  };
  const finishProgrammaticTransition = useEffectEvent(endTransition);

  const hostedBackdropScope = useHasHostedGlassBackdropScope();
  const isScreenFocused = useOptionalScreenFocused();
  const [viewportWidth, setViewportWidth] = useState(0);
  const widthSv = useSharedValue(0);
  const progressSv = useSharedValue(selectedIndex);
  const trackOpacitySv = useSharedValue(1);
  const dragStartProgress = useSharedValue(selectedIndex);
  const selectedIndexSv = useSharedValue(selectedIndex);
  const pendingSwipeTargetSv = useSharedValue(-1);
  const isSwipingSv = useSharedValue(false);
  const hasBarSyncSv = useSharedValue(hasBarSync);
  const tabCountSv = useSharedValue(trackTabs.length);
  const isRtl = I18nManager.isRTL;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps shared tab metrics synced for gesture worklet clamping
  useEffect(() => {
    tabCountSv.set(trackTabs.length);
    selectedIndexSv.set(selectedIndex);
    hasBarSyncSv.set(hasBarSync);
  }, [hasBarSync, hasBarSyncSv, selectedIndex, selectedIndexSv, tabCountSv, trackTabs.length]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets native pager position when a swipeable workspace pager unmounts
  useEffect(() => {
    if (!props.swipeEnabled) return;
    return () => {
      setNativeGlassPagerPosition(-1);
    };
  }, [props.swipeEnabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates continuous horizontal track when a tab is tapped
  useEffect(() => {
    if (pendingSwipeTargetSv.get() === selectedIndex) {
      pendingSwipeTargetSv.set(-1);
      return;
    }
    pendingSwipeTargetSv.set(-1);
    const distance = Math.abs(progressSv.get() - selectedIndex);
    if (distance === 0) {
      const timer = setTimeout(() => finishProgrammaticTransition(), 0);
      return () => clearTimeout(timer);
    }
    if (distance > 1.5) {
      // Sliding across several tabs would reveal (and re-mount) every pane in between.
      const duration = scaleAnimationDuration(180, animationSpeed);
      cancelAnimation(progressSv);
      progressSv.set(selectedIndex);
      pulseNativeGlassBackdrop(duration + 140);
      trackOpacitySv.set(0.35);
      trackOpacitySv.set(
        withTiming(
          1,
          { duration, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
          (finished) => {
            if (finished) runOnJS(finishProgrammaticTransition)();
          },
        ),
      );
      return;
    }
    const duration = scaleAnimationDuration(220, animationSpeed);
    pulseNativeGlassBackdrop(duration + 140);
    progressSv.set(
      withTiming(
        selectedIndex,
        {
          duration,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        },
        (finished) => {
          if (finished) {
            runOnJS(finishProgrammaticTransition)();
          }
        },
      ),
    );
  }, [animationSpeed, pendingSwipeTargetSv, progressSv, selectedIndex, trackOpacitySv]);

  const publishPosition = (value: number) => {
    if (props.swipeEnabled) {
      setNativeGlassPagerPosition(value);
    }
  };

  // Stream progress only while an active horizontal finger swipe owns the pager so programmatic
  // tab-tap animations never pull the floating glass pill rightward during Settings transitions.
  useAnimatedReaction(
    () => (hasBarSyncSv.value && isSwipingSv.value ? progressSv.value : -1),
    (current, previous) => {
      if (current !== previous) {
        runOnJS(publishPosition)(current);
      }
    },
  );

  const commitTabIndex = (nextIndex: number) => {
    const targetTab = trackTabs[nextIndex];
    if (targetTab && targetTab !== props.selected) {
      props.onSelectTab?.(targetTab);
    }
  };

  const canSwipe = Boolean(
    props.swipeEnabled && props.onSelectTab && hasBarSync && baseTrackTabs.length > 1,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers mounting adjacent swipe tabs until post-splash idle
  useEffect(() => {
    if (!canSwipe || preloadAdjacent) return;
    let interactionHandle: ScheduledIdleTask | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const scheduleAfterInteractions = () => {
      if (interactionHandle !== null) return;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      interactionHandle = runAfterInteractions(() => {
        interactionHandle = null;
        setPreloadAdjacent(true);
      });
    };
    if (isLaunchSplashHidden()) {
      scheduleAfterInteractions();
      return () => {
        interactionHandle?.cancel();
      };
    }
    const unsubscribe = subscribeLaunchSplashHidden(scheduleAfterInteractions);
    fallbackTimer = setTimeout(scheduleAfterInteractions, PRELOAD_FALLBACK_MS);
    return () => {
      unsubscribe();
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      interactionHandle?.cancel();
    };
  }, [canSwipe, preloadAdjacent]);

  const enableAdjacentPreload = () => {
    if (!preloadAdjacent) {
      setPreloadAdjacent(true);
    }
  };
  const snapDuration = scaleAnimationDuration(240, animationSpeed);
  const panGesture = createPanGesture()
    .enabled(canSwipe)
    .activeOffsetX([-24, 24])
    .failOffsetY([-12, 12])
    .onBegin(() => {
      dragStartProgress.set(progressSv.get());
      runOnJS(enableAdjacentPreload)();
    })
    .onStart(() => {
      cancelAnimation(progressSv);
      dragStartProgress.set(progressSv.get());
      pendingSwipeTargetSv.set(-1);
      isSwipingSv.set(true);
      runOnJS(beginTransition)();
    })
    .onUpdate((event) => {
      const width = widthSv.get();
      if (width <= 0) return;
      const maxIndex = Math.max(0, tabCountSv.get() - 1);
      const direction = isRtl ? 1 : -1;
      const next = dragStartProgress.get() + (event.translationX / width) * direction;
      progressSv.set(Math.min(maxIndex, Math.max(0, next)));
    })
    .onEnd((event) => {
      const maxIndex = Math.max(0, tabCountSv.get() - 1);
      const direction = isRtl ? 1 : -1;
      const velocityBoost =
        Math.abs(event.velocityX) > 480 ? Math.sign(event.velocityX) * direction * 0.35 : 0;
      const targetIndex = Math.min(
        maxIndex,
        Math.max(0, Math.round(progressSv.get() + velocityBoost)),
      );
      pendingSwipeTargetSv.set(targetIndex !== selectedIndexSv.get() ? targetIndex : -1);
      progressSv.set(
        withTiming(
          targetIndex,
          {
            duration: snapDuration,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.System,
          },
          (finished) => {
            if (finished) {
              isSwipingSv.set(false);
              runOnJS(publishPosition)(-1);
              runOnJS(endTransition)();
            }
          },
        ),
      );
      runOnJS(pulseTabBackdrop)(snapDuration + 140);
      runOnJS(commitTabIndex)(targetIndex);
    })
    .onFinalize((_, success) => {
      if (!success && isSwipingSv.get()) {
        isSwipingSv.set(false);
        runOnJS(publishPosition)(-1);
        runOnJS(endTransition)();
      }
    });

  const trackStyle = useAnimatedStyle(() => {
    if (widthSv.value <= 0) return {};
    const sign = isRtl ? 1 : -1;
    return {
      opacity: trackOpacitySv.value,
      transform: [{ translateX: sign * progressSv.value * widthSv.value }],
    };
  });

  const wrapBackdropScope = (content: ReactNode) =>
    hostedBackdropScope ? (
      content
    ) : (
      <GlassBackdropScopeHostedContext value={true}>
        <T3GlassBackdropScopeView active={isScreenFocused} style={{ flex: 1 }}>
          {content}
        </T3GlassBackdropScopeView>
      </GlassBackdropScopeHostedContext>
    );

  // In split-view tablet panes (swipe disabled), stack visited panes cleanly instead of a
  // viewportWidth * N horizontal track that mis-sizes across rotations and sidebar toggles.
  if (!props.swipeEnabled) {
    return wrapBackdropScope(
      <View className="flex-1 overflow-hidden">
        {props.tabs.map((tab) => {
          if (!visited.includes(tab)) return null;
          const active = tab === props.selected;
          return (
            <View
              key={tab}
              style={[
                StyleSheet.absoluteFill,
                { opacity: active ? 1 : 0, zIndex: active ? 1 : 0 },
                active ? null : styles.hiddenPane,
              ]}
              pointerEvents={active ? "auto" : "none"}
            >
              <WorkspaceTabPane
                tab={tab}
                active={active}
                frozen={!active}
                hidden={!active}
                renderTab={props.renderTab}
              />
            </View>
          );
        })}
      </View>,
    );
  }

  // Mount neighboring swipe tabs after post-splash idle (or immediately on gesture begin) so cold start only renders the active tab.
  const visibleTrackIndices = new Set<number>(
    canSwipe && preloadAdjacent
      ? [
          selectedIndex,
          Math.max(0, selectedIndex - 1),
          Math.min(trackTabs.length - 1, selectedIndex + 1),
        ]
      : [selectedIndex],
  );

  return wrapBackdropScope(
    <GestureDetector gesture={panGesture}>
      <View
        className="flex-1 overflow-hidden"
        onLayout={(event) => {
          const nextWidth = event.nativeEvent.layout.width;
          if (nextWidth > 0 && nextWidth !== viewportWidth) {
            setViewportWidth(nextWidth);
            widthSv.set(nextWidth);
          }
        }}
      >
        <Animated.View
          style={[
            {
              flex: 1,
              flexDirection: "row",
              width: viewportWidth > 0 ? viewportWidth * trackTabs.length : "100%",
            },
            trackStyle,
          ]}
        >
          {trackTabs.map((tab, index) => {
            const mounted = visited.includes(tab) || visibleTrackIndices.has(index);
            const isActive = tab === props.selected;
            const isRestingHidden = !isActive && !isShownInTransition(index);
            return (
              <View
                key={tab}
                style={
                  viewportWidth > 0
                    ? { width: viewportWidth, height: "100%" }
                    : StyleSheet.absoluteFill
                }
              >
                {mounted ? (
                  <WorkspaceTabPane
                    tab={tab}
                    active={isActive}
                    frozen={isRestingHidden}
                    hidden={isRestingHidden}
                    renderTab={props.renderTab}
                  />
                ) : null}
              </View>
            );
          })}
        </Animated.View>
      </View>
    </GestureDetector>,
  );
}

function WorkspaceTabPane<Tab extends string>(props: {
  readonly tab: Tab;
  readonly active: boolean;
  readonly frozen: boolean;
  readonly hidden: boolean;
  readonly renderTab: (tab: Tab) => ReactNode;
}) {
  const activeRef = useRef(props.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes active flag for tab switch cleanups
  useLayoutEffect(() => {
    activeRef.current = props.active;
  }, [props.active]);
  const activity = { active: props.active, isActive: () => activeRef.current };
  return (
    <NativeWorkspaceTabActivityContext value={activity}>
      <View
        style={[StyleSheet.absoluteFill, props.hidden ? styles.hiddenPane : null]}
        pointerEvents={props.active ? "auto" : "none"}
        importantForAccessibility={props.active ? "auto" : "no-hide-descendants"}
        accessibilityElementsHidden={!props.active}
      >
        <Freeze freeze={props.frozen}>{props.renderTab(props.tab)}</Freeze>
      </View>
    </NativeWorkspaceTabActivityContext>
  );
}
