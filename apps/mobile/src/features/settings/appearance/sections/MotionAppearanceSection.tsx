import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Chip } from "../../../../components/ui/Chip";
import { SliderRow } from "../../../../components/ui/SliderRow";
import { useControlTheme } from "../../../../components/ui/useControlTheme";
import { APP_ANIMATION_SPEED, scaleSpringConfig } from "../../../../lib/liquidGlass";
import { useLiquidGlass } from "../../../liquid-glass/LiquidGlassProvider";
import { SettingsSection } from "../../components/SettingsSection";

const SPEED_PRESETS = [0.5, 0.75, 1, 1.5, 2] as const;

const PREVIEW_SPRING = {
  damping: 20,
  stiffness: 340,
  mass: 0.85,
  reduceMotion: ReduceMotion.Never,
} as const;

function formatSpeedMultiplier(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(2).replace(/0$/, "")}×`;
}

/** App-wide animation speed setting independent of Android developer duration scale. */
export function MotionAppearanceSection() {
  const gt = useGT();
  const { colors } = useControlTheme();
  const { isReady, glassSettings, setAnimationSpeed, systemAnimationScale } = useLiquidGlass();
  const [previewTrackWidth, setPreviewTrackWidth] = useState(0);
  const [previewSide, setPreviewSide] = useState<0 | 1>(0);
  const previewProgress = useSharedValue(0);

  const thumbWidth = 44;
  const travel = Math.max(0, previewTrackWidth - thumbWidth - 8);
  const previewThumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: previewProgress.value * travel }],
  }));

  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;

  const speed = glassSettings.animationSpeed;
  const roundedSpeed = Math.round(speed * 100) / 100;

  const triggerPreview = (nextSpeed: number) => {
    const nextSide: 0 | 1 = previewSide === 0 ? 1 : 0;
    setPreviewSide(nextSide);
    previewProgress.set(withSpring(nextSide, scaleSpringConfig(PREVIEW_SPRING, nextSpeed)));
  };

  const applySpeed = (nextRaw: number) => {
    const rounded = Math.round(nextRaw * 100) / 100;
    setAnimationSpeed(rounded);
    triggerPreview(rounded);
  };

  const isAndroid = Platform.OS === "android";
  const systemDisabled = isAndroid && systemAnimationScale <= 0;
  const systemCompensated =
    isAndroid && systemAnimationScale > 0 && Math.abs(systemAnimationScale - 1) >= 0.05;

  const footer = systemDisabled
    ? gt`System animations are turned off in Android settings. Re-enable them in Android settings to play animations.`
    : systemCompensated
      ? gt`Android developer animation scale (${{ scale: formatSpeedMultiplier(systemAnimationScale) }}) is automatically compensated so GlassCode animates at your chosen speed.`
      : gt`Controls GlassCode’s animation speed independently of Android developer settings. Lower values are slower and calmer.`;

  return (
    <SettingsSection title={gt`Animation`} footer={footer}>
      <SliderRow
        disabled={!isReady}
        icon="bolt.circle"
        label={gt`Animation speed`}
        min={APP_ANIMATION_SPEED.min}
        max={APP_ANIMATION_SPEED.max}
        step={APP_ANIMATION_SPEED.step}
        value={roundedSpeed}
        valueLabel={formatSpeedMultiplier(roundedSpeed)}
        onChange={applySpeed}
      />
      <View className="gap-3 px-4 pb-4">
        <View className="flex-row flex-wrap gap-2">
          {SPEED_PRESETS.map((preset) => (
            <Chip
              key={preset}
              label={formatSpeedMultiplier(preset)}
              selected={Math.abs(roundedSpeed - preset) < 0.01}
              disabled={!isReady}
              onPress={() => applySpeed(preset)}
            />
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Preview animation speed`}
          onPress={() => triggerPreview(roundedSpeed)}
          className="gap-1.5"
        >
          <View className="flex-row items-center justify-between">
            <Text className="text-xs text-foreground-muted">{gt`Tap to test speed`}</Text>
            <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
              {formatSpeedMultiplier(roundedSpeed)}
            </Text>
          </View>
          <View
            onLayout={(event) => {
              const w = Math.round(event.nativeEvent.layout.width);
              if (w > 0 && w !== previewTrackWidth) setPreviewTrackWidth(w);
            }}
            className="h-7 justify-center rounded-full bg-subtle/70 px-1"
          >
            <Animated.View
              style={[
                {
                  width: thumbWidth,
                  height: 20,
                  borderRadius: 10,
                  backgroundColor: colors["--color-primary"],
                },
                previewThumbStyle,
              ]}
            />
          </View>
        </Pressable>
      </View>
    </SettingsSection>
  );
}
