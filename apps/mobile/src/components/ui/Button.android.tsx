import { use, useLayoutEffect } from "react";
import { Pressable } from "react-native";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleSpringConfig } from "../../lib/liquidGlass";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import { BottomSheetContext } from "./BottomSheetContext";
import type { ButtonProps } from "./Button";
import { PaneSheetChromeContext } from "./GlassHeaderOverlayContext";
import { useGlassPanelDepth } from "./GlassPanelDepthContext";
import { GlassSurface } from "./GlassSurface";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useControlTheme } from "./useControlTheme";

const BUTTON_PRESS_SPRING = {
  damping: 20,
  stiffness: 420,
  mass: 0.7,
  reduceMotion: ReduceMotion.Never,
} as const;

/** CodexBar-android Liquid Glass button with Yoga-native sizing, UI-thread spring press lift, and SegmentTick haptics. */
export function Button(props: ButtonProps) {
  const { colors } = useControlTheme();
  const { themeAppearance } = useAppearancePreferences();
  const { mediumIconSize } = useAndroidControlSizing();
  const glassPanelDepth = useGlassPanelDepth();
  const inBottomSheet = use(BottomSheetContext);
  const inNativeFormSheet = use(RoutedFormSheetContext) || use(PaneSheetChromeContext);
  const isNestedInGlass = glassPanelDepth > 0 || inBottomSheet || inNativeFormSheet;
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(BUTTON_PRESS_SPRING, animationSpeed);
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the button press spring on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const isDark = themeAppearance === "dark";
  const tone = props.tone ?? "secondary";
  const disabled = Boolean(props.disabled || props.loading);

  const primaryAction = colors?.["--color-prominent-action"] ?? "#2F6BFF";
  const containerColor =
    tone === "contrast"
      ? colors["--color-foreground"]
      : tone === "primary"
        ? themeColorWithAlpha(primaryAction, isDark ? 0.88 : 0.92)
        : tone === "danger"
          ? isDark
            ? "rgba(220, 56, 56, 0.84)"
            : "rgba(210, 42, 42, 0.90)"
          : tone === "text"
            ? "rgba(0, 0, 0, 0)"
            : isDark
              ? isNestedInGlass
                ? "rgba(255, 255, 255, 0.13)"
                : "rgba(34, 42, 62, 0.56)"
              : isNestedInGlass
                ? "rgba(15, 23, 42, 0.08)"
                : "rgba(255, 255, 255, 0.66)";

  const fallbackColor =
    tone === "secondary"
      ? isDark
        ? isNestedInGlass
          ? "rgba(255, 255, 255, 0.14)"
          : "rgba(32, 38, 56, 0.78)"
        : isNestedInGlass
          ? "rgba(15, 23, 42, 0.08)"
          : "rgba(255, 255, 255, 0.86)"
      : containerColor;

  const rimColor =
    tone === "text"
      ? "rgba(0, 0, 0, 0)"
      : tone === "primary"
        ? "rgba(255, 255, 255, 0.36)"
        : tone === "danger"
          ? "rgba(255, 255, 255, 0.30)"
          : isDark
            ? "rgba(255, 255, 255, 0.28)"
            : "rgba(17, 17, 20, 0.14)";

  const contentColor =
    tone === "contrast"
      ? colors["--color-screen"]
      : tone === "primary"
        ? (colors?.["--color-prominent-action-foreground"] ?? "#FFFFFF")
        : tone === "danger"
          ? "#FFFFFF"
          : tone === "text"
            ? colors["--color-primary-text"]
            : (colors["--color-foreground"] ?? (isDark ? "#FFFFFF" : "#111827"));

  const disabledContentColor =
    tone === "primary" || tone === "danger"
      ? "rgba(255, 255, 255, 0.74)"
      : isDark
        ? "rgba(226, 232, 240, 0.72)"
        : "rgba(15, 23, 42, 0.52)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled, busy: Boolean(props.loading) }}
      disabled={disabled}
      onPressIn={() => {
        if (!disabled) {
          if (!reduceMotion) pressScale.set(withSpring(1.03, pressSpring));
          triggerGlassSegmentTick();
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={props.onPress}
      style={props.fullWidth ? { width: "100%" } : { alignSelf: "flex-start" }}
    >
      <Animated.View collapsable={false} style={pressStyle}>
        <GlassSurface
          tuningGroup="controls"
          backdropChannel={tone === "text" || isNestedInGlass ? "none" : "content"}
          forceNested={isNestedInGlass}
          cornerRadius={24}
          tintColor={tone === "text" ? null : containerColor}
          fallbackColor={fallbackColor}
          rimColor={rimColor}
          blurRadius={tone === "text" ? 0 : 10}
          refraction={tone === "text" ? 0 : 0.32}
          shaderRimShine={tone === "text" ? 0 : 0.26}
          style={{
            minHeight: 46,
            minWidth: tone === "text" ? 44 : 88,
            paddingHorizontal: tone === "text" ? 12 : 20,
            paddingVertical: 10,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            opacity: disabled ? 0.84 : 1,
          }}
        >
          {props.loading ? (
            <AppActivityIndicator colorClassName="accent-foreground-muted" />
          ) : props.icon ? (
            <SymbolView
              name={props.icon}
              size={mediumIconSize}
              tintColor={disabled ? disabledContentColor : contentColor}
            />
          ) : null}
          <AppText
            textRole="footnote"
            className="font-t3-medium"
            numberOfLines={1}
            style={{ color: disabled ? disabledContentColor : contentColor }}
          >
            {props.label}
          </AppText>
        </GlassSurface>
      </Animated.View>
    </Pressable>
  );
}
