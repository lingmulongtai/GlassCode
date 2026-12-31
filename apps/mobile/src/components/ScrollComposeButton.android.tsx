import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useAppAnimationSpeed } from "../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../lib/liquidGlass";
import { nativeArgbColor, T3GlassFabView } from "../native/T3LiquidGlass";
import {
  GLASS_BUBBLE_SPRING_CONFIG,
  REDUCED_MOTION_FADE_MS,
  computeGlassBubbleFrame,
} from "./composerMotion";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const EXPANDED_FAB_WIDTH = 156;

/** Floating Liquid Glass Compose FAB aligned beside the floating GlassNavigationBar. */
export function ScrollComposeButton(props: {
  readonly expanded: boolean;
  readonly visible?: boolean;
  readonly onPress: () => void;
  readonly size?: number;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const { fabSize: scaledFabSize } = useAndroidControlSizing();
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const bubbleSpring = scaleSpringConfig(GLASS_BUBBLE_SPRING_CONFIG, animationSpeed);
  const reducedFadeMs = scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed);
  const fabSize = props.size ?? scaledFabSize;
  const visible = props.visible !== false;
  const label = gt`New thread`;
  const isDark = themeAppearance === "dark";
  // Neutral QuartzCore Liquid Glass circle matching the floating tab bar (white ink in dark, black in light).
  const accentContentColor = isDark ? "#FFFFFF" : "#111114";

  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) {
    setMounted(true);
  }

  const targetWidth = props.expanded ? EXPANDED_FAB_WIDTH : fabSize;
  const animatedWidth = useDerivedValue(() =>
    reducedMotion ? targetWidth : withSpring(targetWidth, bubbleSpring),
  );
  // Start from zero edge geometry when visible so the bubble grows from its own anchor edge.
  const presence = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread glass bubble emergence/collapse from its edge on mount and visibility changes
  useEffect(() => {
    const target = visible ? 1 : 0;
    const onComplete = (finished?: boolean) => {
      if (finished && !visible) {
        setMounted(false);
      }
    };
    presence.set(
      reducedMotion
        ? withTiming(target, { duration: reducedFadeMs }, (finished) => {
            runOnJS(onComplete)(finished);
          })
        : withSpring(target, bubbleSpring, (finished) => {
            runOnJS(onComplete)(finished);
          }),
    );
  }, [bubbleSpring, presence, reducedFadeMs, reducedMotion, visible]);

  const bubbleStyle = useAnimatedStyle(() => {
    const frame = computeGlassBubbleFrame({
      progress: presence.value,
      targetWidth: animatedWidth.value,
      targetHeight: fabSize,
      reducedMotion: Boolean(reducedMotion),
      mode: "radial-edge",
    });
    return {
      width: frame.width,
      height: frame.height,
      borderRadius: frame.borderRadius,
      opacity: frame.opacity,
      overflow: "hidden",
    };
  });

  if (!mounted) {
    return null;
  }

  return (
    <Animated.View
      accessible={visible}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityActions={[{ name: "activate" }]}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      pointerEvents={visible ? "auto" : "none"}
      onAccessibilityAction={props.onPress}
      className={props.className}
      style={[props.style, bubbleStyle]}
    >
      <T3GlassFabView
        label={label}
        expanded={props.expanded}
        dark={isDark}
        accentColor={0}
        contentColor={nativeArgbColor(accentContentColor)}
        onPress={props.onPress}
        style={{ width: "100%", height: "100%" }}
      />
    </Animated.View>
  );
}
