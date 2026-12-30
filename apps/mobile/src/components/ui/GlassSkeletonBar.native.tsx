import { useEffect, useMemo } from "react";
import { Animated, Easing, useAnimatedValue, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useReduceMotionEnabled } from "../../lib/appState";
import { SKELETON_SHIMMER_CYCLE_MS, computeSkeletonShimmerOpacity } from "./controlMotion";

const SKELETON_SHIMMER_MAX_CYCLES = 4;
const SKELETON_SHIMMER_SETTLE_MS = 320;
const SHIMMER_CURVE_STEPS = 16;

export interface SkeletonShimmerClock {
  readonly cycle: Animated.Value | null;
  readonly amplitude?: Animated.Value | null;
  readonly reduceMotion: boolean;
}

// Uses RN native Animated.loop instead of Reanimated withRepeat, whose per-frame
// shadow-tree commits starve React JS commits while heavy thread feeds mount.
export function useSkeletonShimmer(): SkeletonShimmerClock {
  const reduceMotion = useReduceMotionEnabled();
  const cycle = useAnimatedValue(0, { useNativeDriver: true });
  const amplitude = useAnimatedValue(0, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a bounded native-driver opacity wave per mounted skeleton group and settles to static opacity
  useEffect(() => {
    if (reduceMotion) {
      cycle.stopAnimation();
      amplitude.stopAnimation();
      cycle.setValue(0);
      amplitude.setValue(0);
      return;
    }
    cycle.setValue(0);
    amplitude.setValue(1);
    const waveLoop = Animated.loop(
      Animated.timing(cycle, {
        toValue: 1,
        duration: SKELETON_SHIMMER_CYCLE_MS,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
      { iterations: SKELETON_SHIMMER_MAX_CYCLES },
    );
    const settle = Animated.sequence([
      Animated.delay(SKELETON_SHIMMER_CYCLE_MS * SKELETON_SHIMMER_MAX_CYCLES),
      Animated.timing(amplitude, {
        toValue: 0,
        duration: SKELETON_SHIMMER_SETTLE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    waveLoop.start();
    settle.start();
    return () => {
      waveLoop.stop();
      settle.stop();
      cycle.stopAnimation();
      amplitude.stopAnimation();
    };
  }, [amplitude, cycle, reduceMotion]);

  return { cycle, amplitude, reduceMotion };
}

function useSkeletonBarColor(strong = false): string {
  const { themeAppearance } = useAppearancePreferences();
  if (themeAppearance === "dark") {
    return strong ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.08)";
  }
  return strong ? "rgba(15, 23, 42, 0.11)" : "rgba(15, 23, 42, 0.06)";
}

export function SkeletonBar({
  width,
  height = 12,
  radius = 6,
  strong = false,
  className,
  shimmer,
  phase = 0,
}: {
  readonly width?: ViewStyle["width"];
  readonly height?: number;
  readonly radius?: number;
  readonly strong?: boolean;
  readonly className?: string;
  readonly shimmer: SkeletonShimmerClock;
  readonly phase?: number;
}) {
  const backgroundColor = useSkeletonBarColor(strong);
  const { cycle, amplitude, reduceMotion } = shimmer;
  const opacity = useMemo(() => {
    if (!cycle || reduceMotion) {
      return 1;
    }
    const inputRange: number[] = [];
    const dropOutputRange: number[] = [];
    const directOutputRange: number[] = [];
    for (let i = 0; i <= SHIMMER_CURVE_STEPS; i += 1) {
      const t = i / SHIMMER_CURVE_STEPS;
      const waveOpacity = computeSkeletonShimmerOpacity(t, phase, false);
      inputRange.push(t);
      directOutputRange.push(waveOpacity);
      dropOutputRange.push(1 - waveOpacity);
    }
    if (!amplitude) {
      return cycle.interpolate({
        inputRange,
        outputRange: directOutputRange,
        extrapolate: "clamp",
      });
    }
    const waveDrop = cycle.interpolate({
      inputRange,
      outputRange: dropOutputRange,
      extrapolate: "clamp",
    });
    return Animated.subtract(1, Animated.multiply(amplitude, waveDrop));
  }, [amplitude, cycle, phase, reduceMotion]);

  return (
    <Animated.View
      className={className}
      style={[
        {
          ...(width !== undefined ? { width } : {}),
          height,
          borderRadius: radius,
          borderCurve: "continuous",
          backgroundColor,
          opacity,
        },
      ]}
    />
  );
}
