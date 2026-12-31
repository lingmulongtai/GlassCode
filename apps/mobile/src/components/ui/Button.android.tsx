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
import {
  flattenThemeColor,
  themeColorContrastRatio,
  themeColorWithAlpha,
} from "../../lib/mobileTheme";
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

function resolveReadableForeground(
  candidate: string | undefined,
  surfaceColor: string,
  isDark: boolean,
): string {
  const surfaceHex = flattenThemeColor(surfaceColor, isDark ? "#0A0C11" : "#FFFFFF");
  const preferred = candidate ?? "#FFFFFF";
  if (themeColorContrastRatio(preferred, surfaceHex) >= 3.5) {
    return preferred;
  }
  return themeColorContrastRatio("#FFFFFF", surfaceHex) >=
    themeColorContrastRatio("#0A0C11", surfaceHex)
    ? "#FFFFFF"
    : "#0A0C11";
}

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
  const isCompact = props.size === "compact";

  const primaryAction = colors?.["--color-prominent-action"] ?? "#2F6BFF";
  const contrastFill = colors?.["--color-foreground"] ?? (isDark ? "#F5F5F5" : "#111827");

  const containerColor =
    tone === "text"
      ? "rgba(0, 0, 0, 0)"
      : disabled
        ? tone === "danger"
          ? isDark
            ? "rgba(220, 56, 56, 0.28)"
            : "rgba(210, 42, 42, 0.18)"
          : tone === "primary" || tone === "contrast"
            ? isDark
              ? "rgba(255, 255, 255, 0.16)"
              : "rgba(15, 23, 42, 0.10)"
            : isDark
              ? isNestedInGlass
                ? "rgba(255, 255, 255, 0.11)"
                : "rgba(34, 42, 62, 0.44)"
              : isNestedInGlass
                ? "rgba(15, 23, 42, 0.06)"
                : "rgba(255, 255, 255, 0.56)"
        : tone === "contrast"
          ? themeColorWithAlpha(contrastFill, isDark ? 0.94 : 0.96)
          : tone === "primary"
            ? themeColorWithAlpha(primaryAction, isDark ? 0.94 : 0.96)
            : tone === "danger"
              ? isDark
                ? "rgba(220, 56, 56, 0.88)"
                : "rgba(210, 42, 42, 0.92)"
              : isDark
                ? isNestedInGlass
                  ? "rgba(255, 255, 255, 0.16)"
                  : "rgba(34, 42, 62, 0.62)"
                : isNestedInGlass
                  ? "rgba(15, 23, 42, 0.09)"
                  : "rgba(255, 255, 255, 0.74)";

  const fallbackColor =
    tone === "text"
      ? "rgba(0, 0, 0, 0)"
      : disabled
        ? tone === "danger"
          ? isDark
            ? "rgba(220, 56, 56, 0.30)"
            : "rgba(210, 42, 42, 0.20)"
          : tone === "primary" || tone === "contrast"
            ? isDark
              ? "rgba(255, 255, 255, 0.18)"
              : "rgba(15, 23, 42, 0.12)"
            : isDark
              ? isNestedInGlass
                ? "rgba(255, 255, 255, 0.12)"
                : "rgba(32, 38, 56, 0.60)"
              : isNestedInGlass
                ? "rgba(15, 23, 42, 0.07)"
                : "rgba(255, 255, 255, 0.72)"
        : tone === "secondary"
          ? isDark
            ? isNestedInGlass
              ? "rgba(255, 255, 255, 0.18)"
              : "rgba(32, 38, 56, 0.82)"
            : isNestedInGlass
              ? "rgba(15, 23, 42, 0.10)"
              : "rgba(255, 255, 255, 0.88)"
          : containerColor;

  const shadeColor =
    tone === "text" || disabled
      ? undefined
      : tone === "primary"
        ? themeColorWithAlpha(primaryAction, isDark ? 0.18 : 0.2)
        : tone === "contrast"
          ? themeColorWithAlpha(contrastFill, isDark ? 0.18 : 0.2)
          : tone === "danger"
            ? isDark
              ? "rgba(220, 56, 56, 0.18)"
              : "rgba(210, 42, 42, 0.18)"
            : undefined;

  const rimColor =
    tone === "text"
      ? "rgba(0, 0, 0, 0)"
      : disabled
        ? isDark
          ? "rgba(255, 255, 255, 0.22)"
          : "rgba(15, 23, 42, 0.14)"
        : tone === "primary"
          ? "rgba(255, 255, 255, 0.44)"
          : tone === "contrast"
            ? isDark
              ? "rgba(255, 255, 255, 0.44)"
              : "rgba(255, 255, 255, 0.34)"
            : tone === "danger"
              ? "rgba(255, 255, 255, 0.36)"
              : isDark
                ? "rgba(255, 255, 255, 0.32)"
                : "rgba(17, 17, 20, 0.16)";

  const contentColor =
    tone === "contrast"
      ? resolveReadableForeground(colors?.["--color-screen"], contrastFill, isDark)
      : tone === "primary"
        ? resolveReadableForeground(
            colors?.["--color-prominent-action-foreground"],
            primaryAction,
            isDark,
          )
        : tone === "danger"
          ? "#FFFFFF"
          : tone === "text"
            ? colors["--color-primary-text"]
            : (colors["--color-foreground"] ?? (isDark ? "#FFFFFF" : "#111827"));

  const disabledContentColor =
    tone === "primary" || tone === "contrast"
      ? isDark
        ? "rgba(255, 255, 255, 0.72)"
        : "rgba(15, 23, 42, 0.56)"
      : tone === "danger"
        ? isDark
          ? "rgba(255, 255, 255, 0.74)"
          : "rgba(153, 27, 27, 0.72)"
        : isDark
          ? "rgba(226, 232, 240, 0.72)"
          : "rgba(15, 23, 42, 0.54)";

  const resolvedForeground = disabled ? disabledContentColor : contentColor;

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
          cornerRadius={isCompact ? 20 : 24}
          tintColor={tone === "text" ? null : containerColor}
          fallbackColor={fallbackColor}
          shadeColor={shadeColor}
          rimColor={rimColor}
          blurRadius={tone === "text" ? 0 : 10}
          refraction={tone === "text" ? 0 : 0.32}
          shaderRimShine={tone === "text" ? 0 : disabled ? 0.14 : 0.28}
          style={{
            minHeight: isCompact ? 40 : 46,
            minWidth: tone === "text" ? 44 : isCompact ? 76 : 88,
            paddingHorizontal: tone === "text" ? 12 : isCompact ? 16 : 20,
            paddingVertical: isCompact ? 8 : 10,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          {props.loading ? (
            <AppActivityIndicator color={resolvedForeground} />
          ) : props.leading ? (
            props.leading
          ) : props.icon ? (
            <SymbolView name={props.icon} size={mediumIconSize} tintColor={resolvedForeground} />
          ) : null}
          <AppText
            textRole="footnote"
            className={
              tone === "primary" || tone === "contrast"
                ? "min-w-0 shrink text-center font-t3-semibold"
                : "min-w-0 shrink text-center font-t3-medium"
            }
            numberOfLines={1}
            style={{ color: resolvedForeground }}
          >
            {props.label}
          </AppText>
        </GlassSurface>
      </Animated.View>
    </Pressable>
  );
}
