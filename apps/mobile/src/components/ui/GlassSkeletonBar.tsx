import { useState } from "react";
import { View, type ViewStyle } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";

export interface SkeletonShimmerClock {
  readonly cycle: SharedValue<number> | null;
  readonly reduceMotion: boolean;
}

const STATIC_SHIMMER_CLOCK: SkeletonShimmerClock = {
  cycle: null,
  reduceMotion: true,
};

export function useSkeletonShimmer(): SkeletonShimmerClock {
  const [clock] = useState(STATIC_SHIMMER_CLOCK);
  return clock;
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
  return (
    <View
      className={className}
      style={{
        ...(width !== undefined ? { width } : {}),
        height,
        borderRadius: radius,
        borderCurve: "continuous",
        backgroundColor,
      }}
    />
  );
}
