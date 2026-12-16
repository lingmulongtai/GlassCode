import type { ProviderOptionDescriptor } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { EnergyGlow } from "../../components/ui/EnergyGlow";
import { cn } from "../../lib/cn";
import {
  DEFAULT_EFFORT_COLOR_STOPS,
  EFFORT_PALETTE,
  EFFORT_RESTING_STARS,
  EFFORT_SPARK_POOL,
  interpolateEffortColor,
  isDefaultEffortColorStops,
  resolveEffortBurstConfig,
  resolveEffortHaptic,
  resolveEffortLabelColor,
  resolveEffortRatio,
  resolveEffortTrackGradient,
  resolveTickStopX,
  resolveTopEffortEnergyColors,
  resolveVisibleTickIndices,
  type EffortColorStops,
  type EffortSparkSpec,
} from "./effortEnergy";

const EFFORT_THUMB_SIZE = 20;
const EFFORT_THUMB_RADIUS = EFFORT_THUMB_SIZE / 2;
const EFFORT_TOUCH_HEIGHT = 36;
const EFFORT_GLOW_MAX_RADIUS = 30;
const EFFORT_GLOW_BOX = EFFORT_GLOW_MAX_RADIUS * 2 + 4;
const EFFORT_SWEEP_WIDTH = 72;
const RING_BASE_DIAMETER = 88;
const FOUR_POINT_STAR_PATH = "M0 -10 L2.6 -2.6 L10 0 L2.6 2.6 L0 10 L-2.6 2.6 L-10 0 L-2.6 -2.6 Z";

const EFFORT_SPRING = {
  damping: 16,
  stiffness: 290,
  mass: 0.72,
  reduceMotion: ReduceMotion.Never,
} as const;

const THUMB_PRESS_SPRING = {
  damping: 18,
  stiffness: 360,
  mass: 0.6,
  reduceMotion: ReduceMotion.Never,
} as const;

/** Maps a horizontal touch coordinate along the effort track to a clamped stop index. */
export function resolveEffortBarStopIndex(x: number, width: number, stopCount: number): number {
  if (stopCount <= 1 || !Number.isFinite(width) || width <= 0 || !Number.isFinite(x)) {
    return 0;
  }
  const clampedRatio = Math.min(1, Math.max(0, x / width));
  return Math.min(stopCount - 1, Math.max(0, Math.round(clampedRatio * (stopCount - 1))));
}

function SparkParticle(props: {
  readonly spec: EffortSparkSpec;
  readonly color: string;
  readonly progress: SharedValue<number>;
  readonly count: SharedValue<number>;
  readonly reach: SharedValue<number>;
}) {
  const { spec, progress, count, reach } = props;
  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    if (p <= 0 || p >= 1 || spec.index >= count.value) {
      return {
        opacity: 0,
        transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 0.01 }],
      };
    }
    const eased = 1 - (1 - p) * (1 - p) * (1 - p);
    const dist = reach.value * spec.distanceFactor * eased;
    const opacity = p < 0.14 ? p / 0.14 : Math.max(0, 1 - (p - 0.14) / 0.86);
    const scale = p < 0.2 ? 0.35 + (p / 0.2) * 0.8 : Math.max(0.15, 1.15 - (p - 0.2) * 1.15);
    return {
      opacity,
      transform: [
        { translateX: Math.cos(spec.angleRad) * dist },
        { translateY: Math.sin(spec.angleRad) * dist },
        { scale },
        { rotate: `${spec.index * 24 + p * 70}deg` },
      ],
    };
  });

  if (spec.kind === "star") {
    const box = Math.ceil(spec.size * 2.2);
    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.particle,
          {
            width: box,
            height: box,
            left: -box / 2,
            top: -box / 2,
          },
          animatedStyle,
        ]}
      >
        <Svg width={box} height={box} viewBox="-10 -10 20 20">
          <Path d={FOUR_POINT_STAR_PATH} fill={props.color} />
        </Svg>
      </Animated.View>
    );
  }

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.particle,
        {
          width: spec.size,
          height: spec.size,
          left: -spec.size / 2,
          top: -spec.size / 2,
          borderRadius: spec.size / 2,
          backgroundColor: props.color,
        },
        animatedStyle,
      ]}
    />
  );
}

/** Fixed 14-particle + expanding-ring burst driven by one shared progress value. */
export function EffortSparkBurst(props: {
  readonly originX: SharedValue<number>;
  readonly originY: number;
  readonly progress: SharedValue<number>;
  readonly count: SharedValue<number>;
  readonly reach: SharedValue<number>;
  readonly ringRadius: SharedValue<number>;
  readonly palette: readonly [string, string, string];
}) {
  const { originX, originY, progress, count, reach, ringRadius, palette } = props;

  const originStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: originX.value }, { translateY: originY }],
  }));

  const ringStyle = useAnimatedStyle(() => {
    const p = progress.value;
    if (p <= 0 || p >= 0.8) {
      return { opacity: 0, transform: [{ scale: 0.2 }] };
    }
    const ringP = p / 0.8;
    const eased = 1 - (1 - ringP) * (1 - ringP);
    const scale = (ringRadius.value / (RING_BASE_DIAMETER / 2)) * (0.25 + 0.75 * eased);
    return {
      opacity: (1 - ringP) * 0.8,
      transform: [{ scale }],
    };
  });

  return (
    <Animated.View pointerEvents="none" style={[styles.burstOrigin, originStyle]}>
      <Animated.View
        pointerEvents="none"
        style={[styles.burstRing, { borderColor: palette[0] }, ringStyle]}
      />
      {EFFORT_SPARK_POOL.map((spec) => (
        <SparkParticle
          key={spec.index}
          spec={spec}
          color={palette[spec.colorIndex]}
          progress={progress}
          count={count}
          reach={reach}
        />
      ))}
    </Animated.View>
  );
}

function triggerEffortHaptic(kind: ReturnType<typeof resolveEffortHaptic>) {
  if (kind === "impact-heavy") {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
  } else if (kind === "impact-medium") {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } else {
    void Haptics.selectionAsync();
  }
}

export type EffortStepBarProps = {
  readonly descriptor: Extract<ProviderOptionDescriptor, { type: "select" }>;
  readonly choices: ReadonlyArray<
    Extract<ProviderOptionDescriptor, { type: "select" }>["options"][number]
  >;
  readonly activeIndex: number;
  readonly currentValueLabel: string;
  readonly ultrathinkPromptControlled: boolean;
  readonly disabled: boolean;
  readonly isDark: boolean;
  readonly reduceMotion: boolean;
  readonly running?: boolean;
  readonly effortColors?: EffortColorStops;
  readonly onSelectIndex: (index: number) => void;
  readonly onTopStopReached?: () => void;
};

export function EffortStepBar(props: EffortStepBarProps) {
  const { fontScale } = useWindowDimensions();
  const gradientUid = useId().replaceAll(":", "");
  const [barWidth, setBarWidth] = useState(0);
  const lastCommittedIndexRef = useRef<number | null>(null);

  // Saving a choice re-renders the whole composer, so the bar shows the choice first.
  const [pendingIndex, setPendingIndex] = useState<number | null>(null);
  if (
    pendingIndex !== null &&
    pendingIndex === props.activeIndex &&
    !props.ultrathinkPromptControlled
  ) {
    setPendingIndex(null);
  }

  const stopCount = props.choices.length;
  const ultrathinkPromptControlled = pendingIndex === null && props.ultrathinkPromptControlled;
  const safeActiveIndex = Math.min(
    Math.max(0, pendingIndex ?? props.activeIndex),
    Math.max(0, stopCount - 1),
  );
  const currentValueLabel =
    pendingIndex === null
      ? props.currentValueLabel
      : (props.choices[safeActiveIndex]?.label ?? props.currentValueLabel);
  const activeRatio = resolveEffortRatio(safeActiveIndex, stopCount, ultrathinkPromptControlled);
  const isTopStop = stopCount > 1 && activeRatio >= 1;
  const animateIdle = isTopStop && !props.reduceMotion && props.running !== false;
  const innerTrackWidth = Math.max(0, barWidth - EFFORT_THUMB_SIZE);
  const effortColors = props.effortColors ?? DEFAULT_EFFORT_COLOR_STOPS;
  const activeColor = interpolateEffortColor(activeRatio, effortColors);
  const activeLabelColor = resolveEffortLabelColor(activeRatio, props.isDark, effortColors);
  const trackGradientStops = resolveEffortTrackGradient(activeRatio, effortColors);
  const topEffortColors = resolveTopEffortEnergyColors(effortColors);
  const visibleTickIndices = resolveVisibleTickIndices(stopCount, fontScale);
  const tickRowHeight = Math.max(22, Math.ceil(16 * Math.min(fontScale, 2)) + 6);

  const animatedRatio = useSharedValue(activeRatio);
  const innerWidthSv = useSharedValue(innerTrackWidth);
  const reduceMotionSv = useSharedValue(props.reduceMotion);
  const thumbScale = useSharedValue(1);
  const thumbBreathe = useSharedValue(0);
  const starTwinkleA = useSharedValue(1);
  const starTwinkleB = useSharedValue(1);
  const valueScale = useSharedValue(1);
  const sweepProgress = useSharedValue(0);
  const burstProgress = useSharedValue(0);
  const burstOriginX = useSharedValue(EFFORT_THUMB_RADIUS);
  const burstCount = useSharedValue(0);
  const burstReach = useSharedValue(28);
  const burstRingRadius = useSharedValue(24);
  const prevRatioRef = useRef(activeRatio);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors layout width and reduceMotion into UI-thread worklets
  useLayoutEffect(() => {
    innerWidthSv.set(innerTrackWidth);
    reduceMotionSv.set(props.reduceMotion);
  }, [innerTrackWidth, innerWidthSv, props.reduceMotion, reduceMotionSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps thumb synced on external model changes without playing burst effects on mount
  useEffect(() => {
    if (prevRatioRef.current === activeRatio) return;
    prevRatioRef.current = activeRatio;
    animatedRatio.set(props.reduceMotion ? activeRatio : withSpring(activeRatio, EFFORT_SPRING));
  }, [activeRatio, animatedRatio, props.reduceMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread top-stop star twinkle and thumb glow breathing while visible
  useEffect(() => {
    if (!animateIdle) {
      cancelAnimation(starTwinkleA);
      cancelAnimation(starTwinkleB);
      cancelAnimation(thumbBreathe);
      starTwinkleA.set(1);
      starTwinkleB.set(1);
      thumbBreathe.set(0);
      return;
    }
    starTwinkleA.set(1);
    starTwinkleA.set(
      withRepeat(
        withTiming(0.35, {
          duration: 1150,
          easing: Easing.inOut(Easing.quad),
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        true,
      ),
    );
    starTwinkleB.set(0.38);
    starTwinkleB.set(
      withRepeat(
        withTiming(1, {
          duration: 1400,
          easing: Easing.inOut(Easing.quad),
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        true,
      ),
    );
    thumbBreathe.set(0);
    thumbBreathe.set(
      withRepeat(
        withTiming(1, {
          duration: 1650,
          easing: Easing.inOut(Easing.quad),
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        true,
      ),
    );
  }, [animateIdle, starTwinkleA, starTwinkleB, thumbBreathe]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels Reanimated loops and one-shot bursts if popover unmounts
  useLayoutEffect(
    () => () => {
      cancelAnimation(animatedRatio);
      cancelAnimation(thumbScale);
      cancelAnimation(thumbBreathe);
      cancelAnimation(starTwinkleA);
      cancelAnimation(starTwinkleB);
      cancelAnimation(valueScale);
      cancelAnimation(sweepProgress);
      cancelAnimation(burstProgress);
    },
    [
      animatedRatio,
      burstProgress,
      starTwinkleA,
      starTwinkleB,
      sweepProgress,
      thumbBreathe,
      thumbScale,
      valueScale,
    ],
  );

  const commitStopIndex = useEffectEvent((nextIndex: number, forceCommit: boolean) => {
    if (props.disabled || stopCount <= 1) {
      return;
    }
    const clamped = Math.min(stopCount - 1, Math.max(0, nextIndex));
    if (
      !forceCommit &&
      (lastCommittedIndexRef.current === clamped || clamped === safeActiveIndex)
    ) {
      return;
    }
    if (clamped === safeActiveIndex && !ultrathinkPromptControlled) {
      lastCommittedIndexRef.current = clamped;
      return;
    }

    const previousIndex =
      lastCommittedIndexRef.current ??
      (ultrathinkPromptControlled ? stopCount - 1 : safeActiveIndex);
    const direction = clamped > previousIndex ? "up" : clamped < previousIndex ? "down" : "same";
    const nextRatio = resolveEffortRatio(clamped, stopCount, false);
    const hitTopStop = clamped === stopCount - 1 && direction === "up";

    lastCommittedIndexRef.current = clamped;
    prevRatioRef.current = nextRatio;

    animatedRatio.set(props.reduceMotion ? nextRatio : withSpring(nextRatio, EFFORT_SPRING));

    triggerEffortHaptic(resolveEffortHaptic({ nextRatio, direction }));

    if (direction === "up" && !props.reduceMotion) {
      const burst = resolveEffortBurstConfig(nextRatio, hitTopStop);
      const stopX = resolveTickStopX(clamped, stopCount, barWidth, EFFORT_THUMB_SIZE);
      burstOriginX.set(stopX);
      burstCount.set(burst.count);
      burstReach.set(burst.reach);
      burstRingRadius.set(burst.ringRadius);
      cancelAnimation(burstProgress);
      burstProgress.set(0);
      burstProgress.set(
        withTiming(1, {
          duration: burst.durationMs,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );

      if (hitTopStop) {
        cancelAnimation(sweepProgress);
        sweepProgress.set(0);
        sweepProgress.set(
          withTiming(1, {
            duration: 620,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        cancelAnimation(valueScale);
        valueScale.set(
          withSequence(
            withTiming(1.22, {
              duration: 140,
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
            withSpring(1, {
              damping: 12,
              stiffness: 320,
              mass: 0.65,
              reduceMotion: ReduceMotion.Never,
            }),
          ),
        );
        props.onTopStopReached?.();
      }
    }

    setPendingIndex(clamped);
    requestAnimationFrame(() => props.onSelectIndex(clamped));
  });

  const handleTrackTouch = useEffectEvent((x: number, isStartOrTap: boolean) => {
    if (innerTrackWidth <= 0) {
      return;
    }
    if (isStartOrTap) {
      lastCommittedIndexRef.current = null;
    }
    const nextIndex = resolveEffortBarStopIndex(
      x - EFFORT_THUMB_RADIUS,
      innerTrackWidth,
      stopCount,
    );
    commitStopIndex(nextIndex, isStartOrTap);
  });

  const resetCommitTracker = useEffectEvent(() => {
    lastCommittedIndexRef.current = null;
  });

  const [barGesture] = useState(() => {
    const pan = Gesture.Pan()
      .minDistance(2)
      .failOffsetY([-20, 20])
      .onBegin(() => {
        if (!reduceMotionSv.value) {
          thumbScale.value = withSpring(1.15, THUMB_PRESS_SPRING);
        }
      })
      .onStart((event) => {
        runOnJS(handleTrackTouch)(event.x, true);
      })
      .onUpdate((event) => {
        runOnJS(handleTrackTouch)(event.x, false);
      })
      .onFinalize(() => {
        thumbScale.value = reduceMotionSv.value ? 1 : withSpring(1, THUMB_PRESS_SPRING);
        runOnJS(resetCommitTracker)();
      });
    const tap = Gesture.Tap().onEnd((event) => {
      runOnJS(handleTrackTouch)(event.x, true);
    });
    return Gesture.Race(pan, tap);
  });

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (props.disabled) return;
    if (event.nativeEvent.actionName === "increment" && safeActiveIndex < stopCount - 1) {
      commitStopIndex(safeActiveIndex + 1, true);
    } else if (event.nativeEvent.actionName === "decrement" && safeActiveIndex > 0) {
      commitStopIndex(safeActiveIndex - 1, true);
    }
  };

  const trackAnimatedStyle = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, animatedRatio.value));
    return {
      height: 6 + t * 4,
    };
  });

  const fillAnimatedStyle = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, animatedRatio.value));
    return {
      width: t * innerWidthSv.value,
    };
  });

  const sweepAnimatedStyle = useAnimatedStyle(() => {
    const p = sweepProgress.value;
    if (p <= 0 || p >= 1) {
      return { opacity: 0, transform: [{ translateX: -EFFORT_SWEEP_WIDTH }] };
    }
    const travel = innerWidthSv.value + EFFORT_SWEEP_WIDTH;
    return {
      opacity: p < 0.15 ? p / 0.15 : Math.max(0, 1 - (p - 0.15) / 0.85),
      transform: [{ translateX: -EFFORT_SWEEP_WIDTH + p * travel }],
    };
  });

  const glowAnimatedStyle = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, animatedRatio.value));
    const breathe = thumbBreathe.value;
    const glowScale = ((14 + t * 16) / EFFORT_GLOW_MAX_RADIUS) * (1 + 0.16 * breathe);
    return {
      opacity: Math.min(1, t * 0.75 * (1 + 0.28 * breathe)),
      transform: [{ translateX: t * innerWidthSv.value }, { scale: glowScale }],
    };
  });

  const starGroupAStyle = useAnimatedStyle(() => ({
    opacity: starTwinkleA.value,
  }));

  const starGroupBStyle = useAnimatedStyle(() => ({
    opacity: starTwinkleB.value,
  }));

  const thumbAnimatedStyle = useAnimatedStyle(() => {
    const t = Math.min(1, Math.max(0, animatedRatio.value));
    return {
      transform: [{ translateX: t * innerWidthSv.value }, { scale: thumbScale.value }],
    };
  });

  const valuePopStyle = useAnimatedStyle(() => ({
    transform: [{ scale: valueScale.value }],
  }));

  const trackBackground = props.isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.11)";
  const inactiveDotColor = props.isDark ? "rgba(255, 255, 255, 0.36)" : "rgba(0, 0, 0, 0.24)";
  const thumbBg = props.isDark ? "#F8FAFC" : "#FFFFFF";
  const thumbBorder =
    activeRatio > 0
      ? activeColor
      : props.isDark
        ? "rgba(255, 255, 255, 0.45)"
        : "rgba(0, 0, 0, 0.14)";
  const fillGradientId = `effort-fill-${gradientUid}`;
  const sweepGradientId = `effort-sweep-${gradientUid}`;
  const glowGradientId = `effort-glow-${gradientUid}`;
  const isDefaultColors = isDefaultEffortColorStops(effortColors);
  const burstPalette: readonly [string, string, string] = isTopStop
    ? [effortColors[3], isDefaultColors ? EFFORT_PALETTE.warmGold : effortColors[2], "#FFFFFF"]
    : [activeColor, "#FFFFFF", effortColors[2]];
  const middleSlotWidth =
    stopCount > 2 ? Math.max(48, Math.floor(innerTrackWidth / (stopCount - 1))) : 0;

  return (
    <View className={cn("px-3 py-2", props.disabled && "opacity-55")}>
      <View className="mb-1 flex-row items-center justify-between gap-2">
        <Text className="text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
          {props.descriptor.label}
        </Text>
        <Animated.View style={valuePopStyle}>
          <Text
            className="text-xs font-t3-semibold"
            style={{ color: activeLabelColor }}
            numberOfLines={1}
          >
            {currentValueLabel}
          </Text>
        </Animated.View>
      </View>

      <GestureDetector gesture={barGesture}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={props.descriptor.label}
          accessibilityValue={{
            min: 0,
            max: stopCount - 1,
            now: safeActiveIndex,
            text: currentValueLabel,
          }}
          accessibilityState={{ disabled: props.disabled }}
          accessibilityActions={[
            { name: "decrement", label: props.choices[Math.max(0, safeActiveIndex - 1)]?.label },
            {
              name: "increment",
              label: props.choices[Math.min(stopCount - 1, safeActiveIndex + 1)]?.label,
            },
          ]}
          onAccessibilityAction={handleAccessibilityAction}
          collapsable={false}
          onLayout={(event) => {
            const width = event.nativeEvent.layout.width;
            if (width > 0 && width !== barWidth) {
              setBarWidth(width);
            }
          }}
          style={{
            height: EFFORT_TOUCH_HEIGHT,
            justifyContent: "center",
            paddingHorizontal: EFFORT_THUMB_RADIUS,
          }}
        >
          <Animated.View
            style={[
              {
                borderRadius: 999,
                backgroundColor: trackBackground,
                justifyContent: "center",
                overflow: "hidden",
              },
              trackAnimatedStyle,
            ]}
          >
            <Animated.View
              pointerEvents="none"
              style={[
                {
                  position: "absolute",
                  left: 0,
                  top: 0,
                  bottom: 0,
                  borderRadius: 999,
                  overflow: "hidden",
                },
                fillAnimatedStyle,
              ]}
            >
              {isTopStop ? (
                <EnergyGlow
                  colors={topEffortColors}
                  variant="fill"
                  cornerRadius={999}
                  fillAlpha={1}
                  periodMs={2400}
                  running={animateIdle}
                />
              ) : innerTrackWidth > 0 ? (
                <Svg width={innerTrackWidth} height={10}>
                  <Defs>
                    <LinearGradient
                      id={fillGradientId}
                      x1="0"
                      y1="0"
                      x2={String(Math.max(0.05, activeRatio))}
                      y2="0"
                    >
                      {trackGradientStops.map((stop) => (
                        <Stop
                          key={`${stop.offset}-${stop.color}`}
                          offset={stop.offset}
                          stopColor={stop.color}
                        />
                      ))}
                    </LinearGradient>
                  </Defs>
                  <Rect
                    x={0}
                    y={0}
                    width={innerTrackWidth}
                    height={10}
                    fill={`url(#${fillGradientId})`}
                  />
                </Svg>
              ) : null}

              <Animated.View
                pointerEvents="none"
                style={[
                  {
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: EFFORT_SWEEP_WIDTH,
                  },
                  sweepAnimatedStyle,
                ]}
              >
                <Svg width={EFFORT_SWEEP_WIDTH} height={10}>
                  <Defs>
                    <LinearGradient id={sweepGradientId} x1="0" y1="0" x2="1" y2="0">
                      <Stop offset="0%" stopColor="#FFFFFF" stopOpacity="0" />
                      <Stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.88" />
                      <Stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
                    </LinearGradient>
                  </Defs>
                  <Rect
                    x={0}
                    y={0}
                    width={EFFORT_SWEEP_WIDTH}
                    height={10}
                    fill={`url(#${sweepGradientId})`}
                  />
                </Svg>
              </Animated.View>
            </Animated.View>

            {props.choices.map((choice, index) => {
              const ratio = stopCount > 1 ? index / (stopCount - 1) : 0;
              const filled = ultrathinkPromptControlled || index <= safeActiveIndex;
              return (
                <View
                  key={choice.id}
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: `${ratio * 100}%`,
                    width: 4,
                    height: 4,
                    marginLeft: -2,
                    borderRadius: 999,
                    backgroundColor: filled ? "rgba(255, 255, 255, 0.72)" : inactiveDotColor,
                  }}
                />
              );
            })}
          </Animated.View>

          {isTopStop && innerTrackWidth > 0 ? (
            <>
              <Animated.View
                pointerEvents="none"
                style={[
                  {
                    position: "absolute",
                    left: EFFORT_THUMB_RADIUS,
                    top: 0,
                    width: innerTrackWidth,
                    height: EFFORT_TOUCH_HEIGHT,
                  },
                  starGroupAStyle,
                ]}
              >
                <Svg width={innerTrackWidth} height={EFFORT_TOUCH_HEIGHT}>
                  {EFFORT_RESTING_STARS.filter((_, index) => index % 2 === 0).map((star) => {
                    const cx = star.xRatio * innerTrackWidth;
                    const cy = EFFORT_TOUCH_HEIGHT / 2 + star.yOffset;
                    const scale = star.size / 20;
                    return (
                      <Path
                        key={star.xRatio}
                        d={FOUR_POINT_STAR_PATH}
                        fill="#FFFFFF"
                        fillOpacity={star.opacity}
                        transform={`translate(${cx}, ${cy}) scale(${scale})`}
                      />
                    );
                  })}
                </Svg>
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                style={[
                  {
                    position: "absolute",
                    left: EFFORT_THUMB_RADIUS,
                    top: 0,
                    width: innerTrackWidth,
                    height: EFFORT_TOUCH_HEIGHT,
                  },
                  starGroupBStyle,
                ]}
              >
                <Svg width={innerTrackWidth} height={EFFORT_TOUCH_HEIGHT}>
                  {EFFORT_RESTING_STARS.filter((_, index) => index % 2 === 1).map((star) => {
                    const cx = star.xRatio * innerTrackWidth;
                    const cy = EFFORT_TOUCH_HEIGHT / 2 + star.yOffset;
                    const scale = star.size / 20;
                    return (
                      <Path
                        key={star.xRatio}
                        d={FOUR_POINT_STAR_PATH}
                        fill="#FFFFFF"
                        fillOpacity={star.opacity}
                        transform={`translate(${cx}, ${cy}) scale(${scale})`}
                      />
                    );
                  })}
                </Svg>
              </Animated.View>
            </>
          ) : null}

          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: "absolute",
                left: EFFORT_THUMB_RADIUS - EFFORT_GLOW_BOX / 2,
                top: EFFORT_TOUCH_HEIGHT / 2 - EFFORT_GLOW_BOX / 2,
                width: EFFORT_GLOW_BOX,
                height: EFFORT_GLOW_BOX,
              },
              glowAnimatedStyle,
            ]}
          >
            <Svg width={EFFORT_GLOW_BOX} height={EFFORT_GLOW_BOX}>
              <Defs>
                <RadialGradient id={glowGradientId} cx="50%" cy="50%" r="50%">
                  <Stop offset="0%" stopColor={activeColor} stopOpacity="0.95" />
                  <Stop offset="55%" stopColor={activeColor} stopOpacity="0.38" />
                  <Stop offset="100%" stopColor={activeColor} stopOpacity="0" />
                </RadialGradient>
              </Defs>
              <Circle
                cx={EFFORT_GLOW_BOX / 2}
                cy={EFFORT_GLOW_BOX / 2}
                r={EFFORT_GLOW_MAX_RADIUS}
                fill={`url(#${glowGradientId})`}
              />
            </Svg>
          </Animated.View>

          <EffortSparkBurst
            originX={burstOriginX}
            originY={EFFORT_TOUCH_HEIGHT / 2}
            progress={burstProgress}
            count={burstCount}
            reach={burstReach}
            ringRadius={burstRingRadius}
            palette={burstPalette}
          />

          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: "absolute",
                left: 0,
                top: EFFORT_TOUCH_HEIGHT / 2 - EFFORT_THUMB_RADIUS,
                width: EFFORT_THUMB_SIZE,
                height: EFFORT_THUMB_SIZE,
                borderRadius: EFFORT_THUMB_RADIUS,
                backgroundColor: thumbBg,
                borderWidth: 1.5,
                borderColor: thumbBorder,
                shadowColor: "#000000",
                shadowOpacity: props.isDark ? 0.35 : 0.18,
                shadowRadius: 4,
                shadowOffset: { width: 0, height: 1 },
                elevation: 3,
              },
              thumbAnimatedStyle,
            ]}
          />
        </View>
      </GestureDetector>

      <View className="mt-0.5" style={{ position: "relative", height: tickRowHeight }}>
        {barWidth > 0
          ? visibleTickIndices.map((index) => {
              const choice = props.choices[index];
              if (!choice) return null;
              const selected = !ultrathinkPromptControlled && index === safeActiveIndex;
              const isFirst = index === 0;
              const isLast = index === stopCount - 1;
              const stopX = resolveTickStopX(index, stopCount, barWidth, EFFORT_THUMB_SIZE);
              const positionStyle = isFirst
                ? ({
                    position: "absolute",
                    left: 0,
                    top: 0,
                    bottom: 0,
                    minWidth: 36,
                    justifyContent: "center",
                    alignItems: "flex-start",
                  } as const)
                : isLast
                  ? ({
                      position: "absolute",
                      right: 0,
                      top: 0,
                      bottom: 0,
                      minWidth: 36,
                      justifyContent: "center",
                      alignItems: "flex-end",
                    } as const)
                  : ({
                      position: "absolute",
                      left: stopX - middleSlotWidth / 2,
                      top: 0,
                      bottom: 0,
                      width: middleSlotWidth,
                      justifyContent: "center",
                      alignItems: "center",
                    } as const);

              return (
                <Pressable
                  key={choice.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${props.descriptor.label}: ${choice.label}`}
                  accessibilityState={{ selected, disabled: props.disabled }}
                  disabled={props.disabled}
                  onPress={() => commitStopIndex(index, true)}
                  style={positionStyle}
                  className="py-0.5 active:opacity-65"
                >
                  <Text
                    numberOfLines={1}
                    className={cn(
                      "text-2xs font-t3-medium",
                      selected ? "text-foreground" : "text-foreground-muted",
                    )}
                  >
                    {choice.label}
                  </Text>
                </Pressable>
              );
            })
          : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  burstOrigin: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    overflow: "visible",
  },
  burstRing: {
    position: "absolute",
    left: -RING_BASE_DIAMETER / 2,
    top: -RING_BASE_DIAMETER / 2,
    width: RING_BASE_DIAMETER,
    height: RING_BASE_DIAMETER,
    borderRadius: RING_BASE_DIAMETER / 2,
    borderWidth: 1.5,
  },
  particle: {
    position: "absolute",
  },
});
