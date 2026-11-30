import { Pressable, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { nativeArgbColor, T3GlassButtonView, triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import type { ButtonProps } from "./Button";
import { GlassSurface } from "./GlassSurface";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useControlTheme } from "./useControlTheme";

/** CodexBar-android Glisse Liquid Glass button with press-widening lens and SegmentTick haptics. */
export function Button(props: ButtonProps) {
  const { colors } = useControlTheme();
  const { themeAppearance } = useAppearancePreferences();
  const { mediumIconSize } = useAndroidControlSizing();
  const isDark = themeAppearance === "dark";
  const tone = props.tone ?? "secondary";
  const disabled = Boolean(props.disabled || props.loading);

  const containerColor =
    tone === "contrast"
      ? colors["--color-foreground"]
      : tone === "primary"
        ? colors["--color-primary"]
        : tone === "danger"
          ? colors["--color-danger-foreground"]
          : tone === "text"
            ? "#00000000"
            : isDark
              ? "rgba(44, 48, 66, 0.72)"
              : "rgba(255, 255, 255, 0.68)";

  const contentColor =
    tone === "contrast"
      ? colors["--color-screen"]
      : tone === "primary"
        ? colors["--color-primary-foreground"]
        : tone === "danger"
          ? "#FFFFFF"
          : tone === "text"
            ? colors["--color-primary-text"]
            : colors["--color-foreground"];

  if (!props.icon) {
    return (
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityHint={props.accessibilityHint}
        accessibilityState={{ disabled, busy: Boolean(props.loading) }}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={() => {
          if (!disabled) props.onPress();
        }}
        style={
          props.fullWidth
            ? { width: "100%", height: 48 }
            : { alignSelf: "flex-start", minWidth: 96, height: 48 }
        }
      >
        <T3GlassButtonView
          label={props.label}
          tone={tone}
          enabled={!props.disabled}
          loading={Boolean(props.loading)}
          dark={isDark}
          fullWidth={Boolean(props.fullWidth)}
          containerColor={nativeArgbColor(containerColor)}
          contentColor={nativeArgbColor(contentColor)}
          onPress={props.onPress}
          style={{ width: "100%", height: 48 }}
        />
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={{ disabled, busy: Boolean(props.loading) }}
      disabled={disabled}
      onPressIn={() => {
        if (!disabled) triggerGlassSegmentTick();
      }}
      onPress={props.onPress}
      style={props.fullWidth ? { width: "100%" } : { alignSelf: "flex-start" }}
    >
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="wallpaper"
        cornerRadius={24}
        tintColor={tone === "text" ? null : containerColor}
        fallbackColor={containerColor}
        blurRadius={6}
        refraction={tone === "text" ? 0 : 0.35}
        style={{
          minHeight: 48,
          paddingHorizontal: 18,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        {props.loading ? (
          <AppActivityIndicator colorClassName="accent-foreground-muted" />
        ) : (
          <SymbolView
            name={props.icon}
            size={mediumIconSize}
            tintColor={disabled ? colors["--color-foreground-muted"] : contentColor}
          />
        )}
        <AppText
          textRole="footnote"
          className="font-t3-medium"
          style={{ color: disabled ? colors["--color-foreground-muted"] : contentColor }}
        >
          {props.label}
        </AppText>
      </GlassSurface>
    </Pressable>
  );
}
