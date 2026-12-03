import { GlassView } from "expo-glass-effect";
import { Platform, Pressable, View } from "react-native";
import { withUniwind } from "uniwind";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { AppText } from "./AppText";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { GlassSurface } from "./GlassSurface";

const ChipGlass = withUniwind(GlassView, {
  style: { fromClassName: "className" },
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

export function Chip(props: {
  readonly label: string;
  readonly selected?: boolean;
  readonly icon?: AppSymbolName;
  readonly trailingIcon?: AppSymbolName;
  readonly size?: "small" | "default";
  readonly glass?: boolean;
  readonly colorScheme?: "light" | "dark";
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = (props.colorScheme ?? themeAppearance) === "dark";
  const accentPrimary = themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const small = props.size === "small";
  const layout = cn(
    "flex-row items-center gap-1.5",
    Platform.OS === "android" ? "rounded-full px-3.5" : "rounded-2xl px-3",
    small ? "py-1" : Platform.OS === "android" ? "min-h-9 py-1.5" : "min-h-8 py-1.5",
  );
  const iconColor = props.selected
    ? Platform.OS === "android"
      ? "accent-primary-text"
      : "accent-primary-foreground"
    : Platform.OS === "android"
      ? "accent-icon"
      : "accent-icon-muted";
  const content = (
    <>
      {props.icon ? (
        <SymbolView name={props.icon} size={15} tintColorClassName={iconColor} />
      ) : null}
      <AppText
        textRole={small ? "caption" : "footnote"}
        numberOfLines={small ? undefined : 1}
        className={cn(
          "shrink",
          !small && "max-w-[180px]",
          !small && "font-t3-medium",
          props.selected
            ? Platform.OS === "android"
              ? "text-primary-text"
              : "text-primary-foreground"
            : Platform.OS === "android"
              ? "text-foreground"
              : "text-foreground-muted",
        )}
      >
        {props.label}
      </AppText>
      {props.trailingIcon ? (
        <SymbolView name={props.trailingIcon} size={11} tintColorClassName={iconColor} />
      ) : null}
    </>
  );
  const body =
    props.glass && NATIVE_LIQUID_GLASS_SUPPORTED ? (
      <ChipGlass
        isInteractive
        colorScheme={props.colorScheme}
        tintColorClassName={props.selected ? "accent-primary" : undefined}
        className={layout}
      >
        {content}
      </ChipGlass>
    ) : Platform.OS === "android" ? (
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="wallpaper"
        cornerRadius={20}
        tintColor={
          props.selected
            ? themeColorWithAlpha(accentPrimary, isDark ? 0.28 : 0.18)
            : isDark
              ? "rgba(24, 28, 42, 0.72)"
              : "rgba(255, 255, 255, 0.76)"
        }
        fallbackColor={
          props.selected
            ? themeColorWithAlpha(accentPrimary, isDark ? 0.36 : 0.24)
            : isDark
              ? "rgba(24, 28, 42, 0.88)"
              : "rgba(255, 255, 255, 0.90)"
        }
        rimColor={
          props.selected
            ? themeColorWithAlpha(accentPrimary, isDark ? 0.65 : 0.55)
            : isDark
              ? "rgba(255, 255, 255, 0.16)"
              : "rgba(17, 17, 20, 0.12)"
        }
        blurRadius={4}
        refraction={0.14}
        className={layout}
      >
        {content}
      </GlassSurface>
    ) : (
      <View
        className={cn(
          layout,
          props.selected ? "bg-primary" : small ? "bg-grouped-card" : "bg-subtle",
        )}
      >
        {content}
      </View>
    );
  return props.onPress ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ selected: props.selected, disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={6}
      className={props.disabled ? "opacity-45" : "active:opacity-70"}
    >
      {body}
    </Pressable>
  ) : (
    body
  );
}
