import {
  memo,
  use,
  useCallback,
  useDeferredValue,
  useEffect,
  useEffectEvent,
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
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { resolveAndroidSplitHostVeil } from "../../../components/ui/chatPaneVeilMath";
import {
  GlassBackdropScopeHostedContext,
  useHasHostedGlassBackdropScope,
} from "../../../components/ui/GlassHeaderOverlayContext";
import { usePaneRole } from "../../../components/ui/Pane";
import { useOptionalScreenFocused } from "../../../components/ui/ScreenContent";
import { SplitHeaderSidebarFloatsContext } from "../../../components/ui/splitHeaderContexts";
import { runAfterInteractions, type ScheduledIdleTask } from "../../../lib/afterInteractions";
import { useAppAnimationSpeed } from "../../../lib/appAnimationSpeed";
import { scaleAnimationDuration } from "../../../lib/liquidGlass";
import {
  nativeArgbColor,
  pulseNativeGlassBackdrop,
  setNativeGlassPagerPosition,
  T3GlassBackdropScopeView,
} from "../../../native/T3LiquidGlass";
import {
  NativeWorkspaceTabActivityContext,
  NativeWorkspaceTabImmediateActivityContext,
} from "../../../native/v5-workspace-context";
import { isLaunchSplashHidden, subscribeLaunchSplashHidden } from "../../home/home-launch-splash";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { useAndroidWorkspaceRoot } from "./AndroidWorkspaceTabsProvider";
import {
  resolveMountedTrackTabIndices,
  resolveWorkspaceTabSpring,
  resolveWorkspaceTabSwipeTarget,
  WORKSPACE_TAB_REDUCED_FADE_DURATION_MS,
  workspaceTabSpringVelocity,
} from "./workspace-tab-panes-motion";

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
 * Continuous horizontal workspace track: slides mounted panes on a velocity-preserving spring
 * inside T3GlassBackdropScopeView so headers and floating bars refract live content every frame.
 */
export function WorkspaceTabPanes<Tab extends string>(props: {
  readonly tabs: readonly Tab[];
  readonly selected: Tab;
  readonly renderTab: (tab: Tab) => ReactNode;
  readonly preloadTabs?: readonly Tab[];
  readonly swipeTabs?: readonly Tab[];
  readonly swipeEnabled?: boolean;
  readonly swipeGestureEnabled?: boolean;
  readonly deferActivity?: boolean;
  readonly onSelectTab?: (tab: Tab) => void;
}) {
  const animationSpeed = useAppAnimationSpeed();
  const reduceMotion = useReducedMotion();
  const tabSpring = resolveWorkspaceTabSpring(animationSpeed);
  const reducedFadeDuration = scaleAnimationDuration(
    WORKSPACE_TAB_REDUCED_FADE_DURATION_MS,
    animationSpeed,
  );
  const baseTrackTabs =
    props.swipeTabs && props.swipeTabs.length > 0 ? props.swipeTabs : props.tabs;
  const selectedInTrack = baseTrackTabs.indexOf(props.selected);
  const trackTabs =
    selectedInTrack >= 0 ? baseTrackTabs : ([...baseTrackTabs, props.selected] as readonly Tab[]);
  const selectedIndex = selectedInTrack >= 0 ? selectedInTrack : trackTabs.length - 1;
  const hasBarSync = Boolean(props.swipeEnabled && selectedInTrack >= 0);
  const deferredSelected = useDeferredValue(props.selected);
  const [visited, setVisited] = useState<readonly Tab[]>(() => [props.selected]);
  const [preloadAdjacent, setPreloadAdjacent] = useState(false);
  const preloadedSplitTabs =
    !props.swipeEnabled && preloadAdjacent && props.preloadTabs ? props.preloadTabs : [];
  // Defer mounting cold unvisited split-view detail tabs (e.g. GitHub) so rapid subsequent taps
  // immediately interrupt the mount instead of blocking the JS thread; already-mounted tabs switch on frame 0.
  const selectedSplitMountTab =
    !props.swipeEnabled &&
    props.deferActivity &&
    !visited.includes(props.selected) &&
    !preloadedSplitTabs.includes(props.selected)
      ? deferredSelected
      : props.selected;
  if (!visited.includes(selectedSplitMountTab)) {
    setVisited([...visited, selectedSplitMountTab]);
  }

  const hostedBackdropScope = useHasHostedGlassBackdropScope();
  const isScreenFocused = useOptionalScreenFocused();
  const { layout } = useAdaptiveWorkspaceLayout();
  const paneRole = usePaneRole();
  const sidebarFloats = use(SplitHeaderSidebarFloatsContext);
  const { asciiAnimalsEnabled, themeAppearance } = useAppearancePreferences();
  const paneVeil = resolveAndroidSplitHostVeil({
    usesSplitView: layout.usesSplitView,
    paneRole,
    sidebarFloats,
    isDark: themeAppearance === "dark",
    asciiEnabled: Boolean(asciiAnimalsEnabled),
  });
  const hasPaneVeil = paneVeil !== "transparent";
  const androidRoot = useAndroidWorkspaceRoot();
  const imperativeTargetIndexRef = useRef<number | null>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const [settled, setSettled] = useState(true);
  const [observedSelected, setObservedSelected] = useState(props.selected);
  if (observedSelected !== props.selected) {
    setObservedSelected(props.selected);
    if (props.swipeEnabled) setSettled(false);
  }
  const transitionIdRef = useRef(0);
  const widthSv = useSharedValue(0);
  const progressSv = useSharedValue(selectedIndex);
  const trackOpacitySv = useSharedValue(1);
  const dragStartProgress = useSharedValue(selectedIndex);
  const selectedIndexSv = useSharedValue(selectedIndex);
  const pendingSwipeTargetSv = useSharedValue(-1);
  const isSwipingSv = useSharedValue(false);
  const hasBarSyncSv = useSharedValue(hasBarSync);
  const tabCountSv = useSharedValue(trackTabs.length);
  const reduceMotionSv = useSharedValue(reduceMotion);
  const isRtl = I18nManager.isRTL;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps shared tab metrics synced for gesture worklets
  useEffect(() => {
    tabCountSv.set(trackTabs.length);
    selectedIndexSv.set(selectedIndex);
    hasBarSyncSv.set(hasBarSync);
    reduceMotionSv.set(reduceMotion);
  }, [
    hasBarSync,
    hasBarSyncSv,
    reduceMotion,
    reduceMotionSv,
    selectedIndex,
    selectedIndexSv,
    tabCountSv,
    trackTabs.length,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active tab track animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(progressSv);
      cancelAnimation(trackOpacitySv);
    },
    [progressSv, trackOpacitySv],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets native pager position when a swipeable workspace pager unmounts
  useEffect(() => {
    if (!props.swipeEnabled) return;
    return () => {
      setNativeGlassPagerPosition(-1);
    };
  }, [props.swipeEnabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes backdrop sampling on split-view non-swipe tab switches
  useEffect(() => {
    if (props.swipeEnabled) return;
    if (props.selected.length > 0) {
      pulseNativeGlassBackdrop(scaleAnimationDuration(360, animationSpeed));
    }
  }, [animationSpeed, props.selected, props.swipeEnabled]);

  const finishTrackTransition = useEffectEvent((id: number) => {
    if (transitionIdRef.current === id) {
      setSettled(true);
    }
  });

  const handleSwipeStart = useEffectEvent(() => {
    setIsSwiping(true);
    setSettled(false);
  });

  const handleSwipeSettled = useEffectEvent(() => {
    setIsSwiping(false);
    setSettled(true);
  });

  const driveTrackToIndex = useEffectEvent((targetIndex: number) => {
    if (!props.swipeEnabled) return;
    const distance = Math.abs(progressSv.get() - targetIndex);
    if (distance === 0) {
      setSettled(true);
      return;
    }

    const transitionId = ++transitionIdRef.current;
    setSettled(false);

    const pulseDuration = scaleAnimationDuration(
      Math.min(720, Math.max(420, Math.round(distance * 240 + 200))),
      animationSpeed,
    );
    pulseNativeGlassBackdrop(pulseDuration);

    const onDone = (finished?: boolean) => {
      "worklet";
      if (finished) {
        runOnJS(finishTrackTransition)(transitionId);
      }
    };

    if (reduceMotion) {
      cancelAnimation(progressSv);
      progressSv.set(targetIndex);
      trackOpacitySv.set(0.72);
      trackOpacitySv.set(
        withTiming(
          1,
          {
            duration: reducedFadeDuration,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          },
          onDone,
        ),
      );
      return;
    }

    trackOpacitySv.set(1);
    progressSv.set(
      withSpring(
        targetIndex,
        {
          ...tabSpring,
          reduceMotion: ReduceMotion.Never,
        },
        onDone,
      ),
    );
  });

  const handleImperativeTabSelect = useEffectEvent((tab: string) => {
    if (!props.swipeEnabled) return;
    const nextIndex = trackTabs.indexOf(tab as Tab);
    if (nextIndex < 0) return;
    pendingSwipeTargetSv.set(-1);
    imperativeTargetIndexRef.current = nextIndex;
    driveTrackToIndex(nextIndex);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to immediate native-pill tab selection so the track spring starts before React reconciles
  useEffect(() => {
    if (!props.swipeEnabled || !androidRoot) return;
    return androidRoot.registerTabTrackAnimator(handleImperativeTabSelect);
  }, [androidRoot, props.swipeEnabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives continuous spring slide on programmatic tab switches when not already started imperatively
  useLayoutEffect(() => {
    if (!props.swipeEnabled) return;
    if (pendingSwipeTargetSv.get() === selectedIndex) {
      pendingSwipeTargetSv.set(-1);
      imperativeTargetIndexRef.current = null;
      return;
    }
    pendingSwipeTargetSv.set(-1);
    if (imperativeTargetIndexRef.current === selectedIndex) {
      imperativeTargetIndexRef.current = null;
      return;
    }
    imperativeTargetIndexRef.current = null;
    driveTrackToIndex(selectedIndex);
  }, [pendingSwipeTargetSv, props.swipeEnabled, selectedIndex]);

  const publishPosition = (value: number) => {
    if (props.swipeEnabled) {
      setNativeGlassPagerPosition(value);
    }
  };

  // Stream progress while an active horizontal finger swipe (including its post-release spring
  // settle) owns the pager so the floating glass pill tracks 1:1 without pulling during Settings pushes.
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

  const trackSwipeLayout = Boolean(
    props.swipeEnabled && props.onSelectTab && hasBarSync && baseTrackTabs.length > 1,
  );
  const canSwipe = trackSwipeLayout && (props.swipeGestureEnabled ?? true);
  const hasTabsToPreload =
    trackSwipeLayout || (props.preloadTabs !== undefined && props.preloadTabs.length > 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers warming visible workspace tabs until post-splash idle on both phone and tablet
  useEffect(() => {
    if (!hasTabsToPreload || preloadAdjacent) return;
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
  }, [hasTabsToPreload, preloadAdjacent]);

  const enableAdjacentPreload = () => {
    if (!preloadAdjacent) {
      setPreloadAdjacent(true);
    }
  };

  const swipePulseDuration = scaleAnimationDuration(520, animationSpeed);
  const dragStartPulseDuration = Math.max(640, scaleAnimationDuration(640, animationSpeed));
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
      runOnJS(handleSwipeStart)();
      runOnJS(pulseTabBackdrop)(dragStartPulseDuration);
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
      const targetIndex = resolveWorkspaceTabSwipeTarget({
        progress: progressSv.get(),
        velocityX: event.velocityX,
        tabCount: tabCountSv.get(),
        isRtl,
      });
      pendingSwipeTargetSv.set(targetIndex !== selectedIndexSv.get() ? targetIndex : -1);
      const onSettled = (finished?: boolean) => {
        "worklet";
        if (finished) {
          isSwipingSv.set(false);
          runOnJS(publishPosition)(-1);
          runOnJS(handleSwipeSettled)();
        }
      };
      if (reduceMotionSv.get()) {
        progressSv.set(
          withTiming(
            targetIndex,
            {
              duration: reducedFadeDuration,
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            },
            onSettled,
          ),
        );
      } else {
        const velocity = workspaceTabSpringVelocity(event.velocityX, widthSv.get(), isRtl);
        progressSv.set(
          withSpring(
            targetIndex,
            {
              ...tabSpring,
              velocity,
              reduceMotion: ReduceMotion.Never,
            },
            onSettled,
          ),
        );
      }
      runOnJS(pulseTabBackdrop)(swipePulseDuration);
      runOnJS(commitTabIndex)(targetIndex);
    })
    .onFinalize((_, success) => {
      if (!success && isSwipingSv.get()) {
        const fallbackTarget = selectedIndexSv.get();
        const onSettled = (finished?: boolean) => {
          "worklet";
          if (finished) {
            isSwipingSv.set(false);
            runOnJS(publishPosition)(-1);
            runOnJS(handleSwipeSettled)();
          }
        };
        if (reduceMotionSv.get()) {
          progressSv.set(fallbackTarget);
          isSwipingSv.set(false);
          runOnJS(publishPosition)(-1);
          runOnJS(handleSwipeSettled)();
        } else {
          progressSv.set(
            withSpring(
              fallbackTarget,
              {
                ...tabSpring,
                reduceMotion: ReduceMotion.Never,
              },
              onSettled,
            ),
          );
        }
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
        <T3GlassBackdropScopeView
          active={isScreenFocused}
          veilColor={hasPaneVeil ? nativeArgbColor(paneVeil) : 0}
          style={{ flex: 1 }}
        >
          {hasPaneVeil ? (
            <View collapsable={false} style={{ flex: 1, backgroundColor: paneVeil }}>
              {content}
            </View>
          ) : (
            content
          )}
        </T3GlassBackdropScopeView>
      </GlassBackdropScopeHostedContext>
    );

  // In split-view tablet panes (swipe disabled), keep warmed/visited panes mounted and unfrozen
  // without display:none so Fabric does not rebuild native views on every tab tap.
  if (!props.swipeEnabled) {
    const preloadedTabs = preloadedSplitTabs;
    const deferActivity = props.deferActivity ?? false;
    return wrapBackdropScope(
      <View className="flex-1 overflow-hidden">
        {props.tabs.map((tab) => {
          if (!visited.includes(tab) && !preloadedTabs.includes(tab)) return null;
          const active = tab === selectedSplitMountTab;
          return (
            <View
              key={tab}
              style={[StyleSheet.absoluteFill, { opacity: active ? 1 : 0, zIndex: active ? 1 : 0 }]}
              pointerEvents={active ? "auto" : "none"}
            >
              <MemoWorkspaceTabPane
                tab={tab}
                active={active}
                deferActivity={deferActivity}
                frozen={!active}
                hidden={false}
                renderTab={props.renderTab}
              />
            </View>
          );
        })}
      </View>,
    );
  }

  // Mount neighboring swipe tabs after post-splash idle (or immediately on gesture begin) so cold
  // start renders only the active tab. Keep the active tab and immediate swipe neighbors unfrozen
  // so drags and tab taps never flash blank waiting for react-freeze; freeze only tabs >= 2 away
  // once settled.
  const preloadedIndices = new Set<number>(
    resolveMountedTrackTabIndices({
      selectedIndex,
      tabCount: trackTabs.length,
      canSwipe: trackSwipeLayout,
      preloadAdjacent,
    }),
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
            const mounted = visited.includes(tab) || preloadedIndices.has(index);
            const isActive = tab === props.selected;
            const isAdjacentOrActive = Math.abs(index - selectedIndex) <= 1;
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
                  <MemoWorkspaceTabPane
                    tab={tab}
                    active={isActive}
                    deferActivity={true}
                    frozen={!isAdjacentOrActive && !isSwiping && settled}
                    hidden={false}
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

function WorkspaceTabPaneBody<Tab extends string>(props: {
  readonly tab: Tab;
  readonly deferredActive: boolean;
  readonly isActive: () => boolean;
  readonly frozen: boolean;
  readonly renderTab: (tab: Tab) => ReactNode;
}) {
  const activity = useMemo(
    () => ({ active: props.deferredActive, isActive: props.isActive }),
    [props.deferredActive, props.isActive],
  );
  return (
    <NativeWorkspaceTabActivityContext value={activity}>
      <Freeze freeze={props.frozen}>{props.renderTab(props.tab)}</Freeze>
    </NativeWorkspaceTabActivityContext>
  );
}

const MemoWorkspaceTabPaneBody = memo(WorkspaceTabPaneBody) as typeof WorkspaceTabPaneBody;

function WorkspaceTabPane<Tab extends string>(props: {
  readonly tab: Tab;
  readonly active: boolean;
  readonly deferActivity: boolean;
  readonly frozen: boolean;
  readonly hidden: boolean;
  readonly renderTab: (tab: Tab) => ReactNode;
}) {
  // Defer heavy per-tab activity context updates only on swipeable phone tracks so the urgent
  // commit starts the UI-thread track spring in lockstep with the native pill. Split-view tablet
  // panes apply activity immediately so sidebar headers switch on the same frame as the list.
  const deferredActive = useDeferredValue(props.active);
  const effectiveActive = props.deferActivity ? deferredActive : props.active;
  const [mountedOnce, setMountedOnce] = useState(!props.frozen);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets preloaded inactive panes finish their first mount before freezing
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
  const activeRef = useRef(props.active);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes active flag for tab switch cleanups
  useLayoutEffect(() => {
    activeRef.current = props.active;
  }, [props.active]);
  const isActive = useCallback(() => activeRef.current, []);
  return (
    <View
      style={[StyleSheet.absoluteFill, props.hidden ? styles.hiddenPane : null]}
      pointerEvents={props.active ? "auto" : "none"}
      importantForAccessibility={props.active ? "auto" : "no-hide-descendants"}
      accessibilityElementsHidden={!props.active}
    >
      <NativeWorkspaceTabImmediateActivityContext value={props.active}>
        <MemoWorkspaceTabPaneBody
          tab={props.tab}
          deferredActive={effectiveActive}
          isActive={isActive}
          frozen={props.frozen && mountedOnce}
          renderTab={props.renderTab}
        />
      </NativeWorkspaceTabImmediateActivityContext>
    </View>
  );
}

const MemoWorkspaceTabPane = memo(WorkspaceTabPane) as typeof WorkspaceTabPane;
