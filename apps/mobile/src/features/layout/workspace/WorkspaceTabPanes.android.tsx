import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { I18nManager, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { scaleAnimationDuration } from "../../../lib/liquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../../native/v5-workspace-context";
import { useOptionalLiquidGlass } from "../../liquid-glass/LiquidGlassProvider";
import { useAndroidTabPagerSetter } from "./AndroidTabPagerContext";

function createPanGesture() {
  return Gesture.Pan();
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
  const setPagerPosition = useAndroidTabPagerSetter();
  const trackTabs = props.swipeTabs && props.swipeTabs.length > 0 ? props.swipeTabs : props.tabs;
  const selectedIndex = Math.max(0, trackTabs.indexOf(props.selected));
  const [visited, setVisited] = useState<readonly Tab[]>(() => [props.selected]);
  if (!visited.includes(props.selected)) {
    setVisited([...visited, props.selected]);
  }

  const [viewportWidth, setViewportWidth] = useState(0);
  const widthSv = useSharedValue(0);
  const progressSv = useSharedValue(selectedIndex);
  const dragStartProgress = useSharedValue(selectedIndex);
  const isDraggingSv = useSharedValue(false);
  const tabCountSv = useSharedValue(trackTabs.length);
  const isRtl = I18nManager.isRTL;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps shared tab count synced for gesture worklet clamping
  useEffect(() => {
    tabCountSv.set(trackTabs.length);
  }, [tabCountSv, trackTabs.length]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates continuous horizontal track when a tab is tapped
  useEffect(() => {
    const distance = Math.abs(progressSv.get() - selectedIndex);
    const baseMs = Math.min(460, Math.max(220, Math.round(distance * 210)));
    const duration = scaleAnimationDuration(baseMs, animationSpeed);
    progressSv.set(
      withTiming(selectedIndex, {
        duration,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [animationSpeed, progressSv, selectedIndex]);

  const publishPosition = (value: number) => {
    setPagerPosition?.(value);
  };

  useAnimatedReaction(
    () => (isDraggingSv.value ? progressSv.value : -1),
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

  const canSwipe = Boolean(props.swipeEnabled && props.onSelectTab && trackTabs.length > 1);
  const snapDuration = scaleAnimationDuration(240, animationSpeed);
  const panGesture = createPanGesture()
    .enabled(canSwipe)
    .activeOffsetX([-24, 24])
    .failOffsetY([-12, 12])
    .onBegin(() => {
      dragStartProgress.set(progressSv.get());
    })
    .onStart(() => {
      isDraggingSv.set(true);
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
      const velocityBoost = Math.abs(event.velocityX) > 480 ? Math.sign(event.velocityX) * direction * 0.35 : 0;
      const targetIndex = Math.min(
        maxIndex,
        Math.max(0, Math.round(progressSv.get() + velocityBoost)),
      );
      progressSv.set(
        withTiming(targetIndex, {
          duration: snapDuration,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      );
      isDraggingSv.set(false);
      runOnJS(commitTabIndex)(targetIndex);
    })
    .onFinalize(() => {
      isDraggingSv.set(false);
    });

  const trackStyle = useAnimatedStyle(() => {
    if (widthSv.value <= 0) return {};
    const sign = isRtl ? 1 : -1;
    return {
      transform: [{ translateX: sign * progressSv.value * widthSv.value }],
    };
  });

  // Mount neighboring tabs lazily once visited or adjacent to active selection.
  const visibleTrackIndices = new Set<number>([
    selectedIndex,
    Math.max(0, selectedIndex - 1),
    Math.min(trackTabs.length - 1, selectedIndex + 1),
  ]);

  return (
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
                    active={tab === props.selected}
                    renderTab={props.renderTab}
                  />
                ) : null}
              </View>
            );
          })}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

function WorkspaceTabPane<Tab extends string>(props: {
  readonly tab: Tab;
  readonly active: boolean;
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
        style={StyleSheet.absoluteFill}
        pointerEvents={props.active ? "auto" : "none"}
        importantForAccessibility={props.active ? "auto" : "no-hide-descendants"}
        accessibilityElementsHidden={!props.active}
      >
        {props.renderTab(props.tab)}
      </View>
    </NativeWorkspaceTabActivityContext>
  );
}
