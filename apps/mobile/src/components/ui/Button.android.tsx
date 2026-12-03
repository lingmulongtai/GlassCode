import { useState } from "react";
import { Pressable } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import type { ButtonProps } from "./Button";
import { useGlassPanelDepth } from "./GlassPanelDepthContext";
import { GlassSurface } from "./GlassSurface";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useControlTheme } from "./useControlTheme";

/** CodexBar-android Liquid Glass button with Yoga-native sizing, press lift, and SegmentTick haptics. */
export function Button(props: ButtonProps) {
  const { colors } = useControlTheme();
  const { themeAppearance } = useAppearancePreferences();
  const { mediumIconSize } = useAndroidControlSizing();
  const nested = useGlassPanelDepth() > 0;
  const [pressed, setPressed] = useState(false);
  const isDark = themeAppearance === "dark";
  const tone = props.tone ?? "secondary";
  const disabled = Boolean(props.disabled || props.loading);

  const primaryAction = colors?.["--color-prominent-action"] ?? "#2F6BFF";
  const containerColor =
    tone === "contrast"
      ? colors["--color-foreground"]
      : tone === "primary"
        ? themeColorWithAlpha(primaryAction, isDark ? 0.9 : 0.94)
        : tone === "danger"
          ? isDark
            ? "rgba(220, 56, 56, 0.86)"
            : "rgba(210, 42, 42, 0.92)"
          : tone === "text"
            ? "rgba(0, 0, 0, 0)"
            : nested
              ? isDark
                ? "rgba(255, 255, 255, 0.13)"
                : "rgba(17, 17, 20, 0.08)"
              : isDark
                ? "rgba(38, 44, 64, 0.76)"
                : "rgba(255, 255, 255, 0.78)";

  const rimColor =
    tone === "text"
      ? "rgba(0, 0, 0, 0)"
      : tone === "primary"
        ? "rgba(255, 255, 255, 0.30)"
        : tone === "danger"
          ? "rgba(255, 255, 255, 0.28)"
          : isDark
            ? "rgba(255, 255, 255, 0.14)"
            : "rgba(17, 17, 20, 0.10)";

  const contentColor =
    tone === "contrast"
      ? colors["--color-screen"]
      : tone === "primary"
        ? (colors?.["--color-prominent-action-foreground"] ?? "#FFFFFF")
        : tone === "danger"
          ? "#FFFFFF"
          : tone === "text"
            ? colors["--color-primary-text"]
            : colors["--color-foreground"];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled, busy: Boolean(props.loading) }}
      disabled={disabled}
      onPressIn={() => {
        if (!disabled) {
          setPressed(true);
          triggerGlassSegmentTick();
        }
      }}
      onPressOut={() => setPressed(false)}
      onPress={props.onPress}
      style={[
        props.fullWidth ? { width: "100%" } : { alignSelf: "flex-start" },
        { transform: [{ scale: pressed ? 1.03 : 1 }] },
      ]}
    >
      <GlassSurface
        tuningGroup="controls"
        backdropChannel={tone === "text" ? "none" : "wallpaper"}
        cornerRadius={24}
        tintColor={tone === "text" ? null : containerColor}
        fallbackColor={containerColor}
        rimColor={rimColor}
        blurRadius={tone === "text" ? 0 : 8}
        refraction={tone === "text" ? 0 : 0.3}
        style={{
          minHeight: 46,
          minWidth: tone === "text" ? 44 : 88,
          paddingHorizontal: tone === "text" ? 12 : 20,
          paddingVertical: 10,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        {props.loading ? (
          <AppActivityIndicator colorClassName="accent-foreground-muted" />
        ) : props.icon ? (
          <SymbolView
            name={props.icon}
            size={mediumIconSize}
            tintColor={disabled ? colors["--color-foreground-muted"] : contentColor}
          />
        ) : null}
        <AppText
          textRole="footnote"
          className="font-t3-medium"
          numberOfLines={1}
          style={{ color: disabled ? colors["--color-foreground-muted"] : contentColor }}
        >
          {props.label}
        </AppText>
      </GlassSurface>
    </Pressable>
  );
}
