import { useEffect } from "react";
import type { ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { SKELETON_SHIMMER_CYCLE_MS, computeSkeletonShimmerOpacity } from "./controlMotion";

const SKELETON_SHIMMER_MAX_CYCLES = 4;
const SKELETON_SHIMMER_SETTLE_MS = 320;

export interface SkeletonShimmerClock {
  readonly cycle: SharedValue<number> | null;
  readonly amplitude?: SharedValue<number> | null;
  readonly reduceMotion: boolean;
}

export function useSkeletonShimmer(): SkeletonShimmerClock {
  const reduceMotion = Boolean(useReducedMotion());
  const cycle = useSharedValue(0);
  const amplitude = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a bounded UI-thread opacity wave per mounted skeleton group and settles to static opacity
  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(cycle);
      cancelAnimation(amplitude);
      cycle.set(0);
      amplitude.set(0);
      return;
    }
    cycle.set(0);
    amplitude.set(1);
    cycle.set(
      withRepeat(
        withTiming(1, {
          duration: SKELETON_SHIMMER_CYCLE_MS,
          easing: Easing.linear,
          reduceMotion: ReduceMotion.System,
        }),
        SKELETON_SHIMMER_MAX_CYCLES,
        false,
      ),
    );
    amplitude.set(
      withDelay(
        SKELETON_SHIMMER_CYCLE_MS * SKELETON_SHIMMER_MAX_CYCLES,
        withTiming(0, {
          duration: SKELETON_SHIMMER_SETTLE_MS,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      ),
    );
    return () => {
      cancelAnimation(cycle);
      cancelAnimation(amplitude);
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
  const animatedStyle = useAnimatedStyle(() => {
    if (!cycle || reduceMotion) {
      return { opacity: 1 };
    }
    const waveOpacity = computeSkeletonShimmerOpacity(cycle.value, phase, reduceMotion);
    const weight = amplitude ? amplitude.value : 1;
    return {
      opacity: 1 - weight * (1 - waveOpacity),
    };
  });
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
        },
        animatedStyle,
      ]}
    />
  );
}
