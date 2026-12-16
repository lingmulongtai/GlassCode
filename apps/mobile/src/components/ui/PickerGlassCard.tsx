import type { ReactNode } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { GlassSurface } from "./GlassSurface";

// The shared "containers" tuning overrides a surface's own tint alpha, so the card adds its own shade.
const ANDROID_DARK_PICKER_SHADE = "rgba(10, 13, 22, 0.5)";
const ANDROID_DARK_PICKER_RIM = "rgba(255, 255, 255, 0.12)";

export function androidWallpaperTextShadow(isDark: boolean): TextStyle | undefined {
  if (Platform.OS !== "android") return undefined;
  return {
    textShadowColor: isDark ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.85)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  };
}

export function PickerGlassCard(props: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly cornerRadius?: number;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  if (Platform.OS === "android") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={props.cornerRadius ?? 24}
        blurRadius={16}
        refraction={0.18}
        rimColor={isDark ? ANDROID_DARK_PICKER_RIM : undefined}
        className={cn("overflow-hidden", props.className)}
        style={props.style}
      >
        {isDark ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: ANDROID_DARK_PICKER_SHADE }]}
          />
        ) : null}
        {props.children}
      </GlassSurface>
    );
  }

  return (
    <View
      className={cn("overflow-hidden rounded-2xl bg-grouped-card", props.className)}
      style={props.style}
    >
      {props.children}
    </View>
  );
}
