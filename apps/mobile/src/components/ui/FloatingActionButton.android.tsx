import { useEffect, useLayoutEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import type { FloatingActionButtonProps } from "./FloatingActionButton.types";
import { AppText as Text } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { GlassSurface } from "./GlassSurface";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { pulseNativeGlassBackdrop, triggerGlassSegmentTick } from "../../native/T3LiquidGlass";

const FAB_PRESS_SPRING = {
  damping: 20,
  stiffness: 420,
  mass: 0.7,
  reduceMotion: ReduceMotion.Never,
} as const;

const FAB_MORPH_SPRING = {
  damping: 26,
  stiffness: 320,
  mass: 0.85,
  overshootClamping: false,
  reduceMotion: ReduceMotion.Never,
} as const;

const FAB_REDUCED_TIMING = {
  duration: 120,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

const EXTENDED_GAP = 8;
const EXTENDED_PADDING_HORIZONTAL = 22;

/** CodexBar Liquid Glass FAB with AGSL edge refraction, UI-thread spring press lift, geometry morph, and SegmentTick haptic. */
export function FloatingActionButton(props: FloatingActionButtonProps) {
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const typography = useScaledTextRole("footnote");
  const { scale, iconSize: standardIconSize, fabSize, largeFabSize } = useAndroidControlSizing();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(FAB_PRESS_SPRING, animationSpeed);
  const morphSpring = scaleSpringConfig(FAB_MORPH_SPRING, animationSpeed);

  const buttonSize = props.variant === "large" ? largeFabSize : fabSize;
  const primary = props.tone === "primary";
  const supportsExtended = props.variant === "extended";
  const isExtended = supportsExtended && (props.expanded ?? true);
  const iconSize = props.variant === "large" ? Math.round(32 * scale) : standardIconSize;
  const radius = Math.round(buttonSize / 2);

  const [measuredLabelWidth, setMeasuredLabelWidth] = useState(0);
  const expandedPillWidth =
    measuredLabelWidth > 0
      ? Math.max(
          buttonSize,
          Math.ceil(iconSize + EXTENDED_GAP + measuredLabelWidth + EXTENDED_PADDING_HORIZONTAL * 2),
        )
      : buttonSize;

  const pressScale = useSharedValue(1);
  const expandProgress = useSharedValue(isExtended ? 1 : 0);
  const pillWidthSv = useSharedValue(isExtended ? expandedPillWidth : buttonSize);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active FAB spring animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
      cancelAnimation(expandProgress);
      cancelAnimation(pillWidthSv);
    },
    [expandProgress, pillWidthSv, pressScale],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- morphs extended FAB pill geometry smoothly on the UI thread
  useEffect(() => {
    if (!supportsExtended) return;
    const targetWidth = isExtended ? expandedPillWidth : buttonSize;
    const targetProgress = isExtended ? 1 : 0;
    const needsWidthChange =
      (measuredLabelWidth > 0 || !isExtended) && Math.abs(pillWidthSv.get() - targetWidth) >= 1;
    const needsProgressChange = Math.abs(expandProgress.get() - targetProgress) >= 0.005;
    if (!needsWidthChange && !needsProgressChange) return;
    pulseNativeGlassBackdrop(scaleAnimationDuration(340, animationSpeed));
    if (reduceMotion) {
      expandProgress.set(
        withTiming(targetProgress, {
          ...FAB_REDUCED_TIMING,
          duration: scaleAnimationDuration(FAB_REDUCED_TIMING.duration, animationSpeed),
        }),
      );
      if (needsWidthChange) pillWidthSv.set(targetWidth);
      return;
    }
    expandProgress.set(withSpring(targetProgress, morphSpring));
    if (needsWidthChange) {
      pillWidthSv.set(
        withSpring(targetWidth, {
          ...morphSpring,
          overshootClamping: !isExtended,
        }),
      );
    }
  }, [
    animationSpeed,
    buttonSize,
    expandProgress,
    expandedPillWidth,
    isExtended,
    measuredLabelWidth,
    morphSpring,
    pillWidthSv,
    reduceMotion,
    supportsExtended,
  ]);

  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  const extendedFrameStyle = useAnimatedStyle(() => {
    if (!supportsExtended) return {};
    return {
      width: Math.max(buttonSize, pillWidthSv.value),
    };
  });

  const extendedLabelStyle = useAnimatedStyle(() => {
    const progress = Math.max(0, Math.min(1, expandProgress.value));
    return {
      width: Math.max(0, measuredLabelWidth * progress),
      marginLeft: EXTENDED_GAP * progress,
      opacity: reduceMotion ? progress : Math.min(1, progress * 1.4),
    };
  });

  const primaryAction = colors?.["--color-prominent-action"] ?? "#2F6BFF";
  const containerTint = primary
    ? themeColorWithAlpha(primaryAction, themeAppearance === "dark" ? 0.86 : 0.9)
    : themeAppearance === "dark"
      ? "rgba(28, 36, 52, 0.78)"
      : "rgba(245, 248, 253, 0.86)";
  const contentColor = primary
    ? (colors?.["--color-prominent-action-foreground"] ?? "#FFFFFF")
    : colors["--color-secondary-foreground"];

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={props.onPress}
      onPressIn={() => {
        if (!reduceMotion) pressScale.set(withSpring(1.04, pressSpring));
        triggerGlassSegmentTick();
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={props.onPress}
      className={props.className}
      style={[
        {
          height: buttonSize,
          minWidth: buttonSize,
          ...(supportsExtended ? null : { width: buttonSize }),
          borderRadius: radius,
        },
        props.style,
      ]}
    >
      <Animated.View
        collapsable={false}
        style={[
          {
            height: buttonSize,
            minWidth: buttonSize,
            borderRadius: radius,
            overflow: "hidden",
          },
          supportsExtended && measuredLabelWidth > 0 ? extendedFrameStyle : undefined,
          pressStyle,
        ]}
      >
        <GlassSurface
          tuningGroup="navigation"
          backdropChannel="content"
          forceNested={false}
          cornerRadius={radius}
          tintColor={containerTint}
          fallbackColor={containerTint}
          rimColor={primary ? "rgba(255, 255, 255, 0.34)" : undefined}
          blurRadius={8}
          refraction={0.28}
          style={{
            minWidth: buttonSize,
            width: supportsExtended && measuredLabelWidth > 0 ? "100%" : undefined,
            height: buttonSize,
            borderRadius: radius,
            elevation: themeAppearance === "dark" ? 4 : 8,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal:
              supportsExtended && measuredLabelWidth === 0 && isExtended
                ? EXTENDED_PADDING_HORIZONTAL
                : 0,
          }}
        >
          <View pointerEvents="none" className="flex-row items-center justify-center">
            <SymbolView name={props.icon} size={iconSize} tintColor={contentColor} />
            {supportsExtended ? (
              <Animated.View
                style={
                  measuredLabelWidth > 0
                    ? [{ overflow: "hidden" }, extendedLabelStyle]
                    : isExtended
                      ? { marginLeft: EXTENDED_GAP }
                      : { width: 0, overflow: "hidden", opacity: 0 }
                }
              >
                <View
                  style={measuredLabelWidth > 0 ? { width: measuredLabelWidth } : undefined}
                  onLayout={(event) => {
                    const next = Math.ceil(event.nativeEvent.layout.width);
                    if (next > 0 && next !== measuredLabelWidth) {
                      if (measuredLabelWidth === 0 && isExtended) {
                        const initialWidth = Math.max(
                          buttonSize,
                          Math.ceil(
                            iconSize + EXTENDED_GAP + next + EXTENDED_PADDING_HORIZONTAL * 2,
                          ),
                        );
                        pillWidthSv.set(initialWidth);
                      }
                      setMeasuredLabelWidth(next);
                    }
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{ ...typography, fontWeight: "600", color: contentColor }}
                  >
                    {props.label}
                  </Text>
                </View>
              </Animated.View>
            ) : null}
          </View>
        </GlassSurface>
      </Animated.View>
    </Pressable>
  );
}
