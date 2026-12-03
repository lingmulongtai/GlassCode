import { useState } from "react";
import { Pressable, View } from "react-native";

import type { FloatingActionButtonProps } from "./FloatingActionButton.types";
import { AppText as Text } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { GlassSurface } from "./GlassSurface";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";

/** CodexBar Liquid Glass FAB with AGSL edge refraction, press lift, and SegmentTick haptic. */
export function FloatingActionButton(props: FloatingActionButtonProps) {
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const typography = useScaledTextRole("footnote");
  const { scale, iconSize: standardIconSize, fabSize, largeFabSize } = useAndroidControlSizing();
  const [pressed, setPressed] = useState(false);

  const buttonSize = props.variant === "large" ? largeFabSize : fabSize;
  const primary = props.tone === "primary";
  const isExtended = props.variant === "extended" && (props.expanded ?? true);
  const iconSize = props.variant === "large" ? Math.round(32 * scale) : standardIconSize;
  const radius = Math.round(buttonSize / 2);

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
        setPressed(true);
        triggerGlassSegmentTick();
      }}
      onPressOut={() => setPressed(false)}
      onPress={props.onPress}
      className={props.className}
      style={[
        {
          height: buttonSize,
          minWidth: buttonSize,
          ...(isExtended ? null : { width: buttonSize }),
          borderRadius: radius,
          transform: [{ scale: pressed ? 1.04 : 1 }],
        },
        props.style,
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
          height: buttonSize,
          borderRadius: radius,
          elevation: themeAppearance === "dark" ? 4 : 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: isExtended ? 22 : 0,
        }}
      >
        <View pointerEvents="none" className="flex-row items-center justify-center gap-2">
          <SymbolView name={props.icon} size={iconSize} tintColor={contentColor} />
          {isExtended ? (
            <Text
              numberOfLines={1}
              style={{ ...typography, fontWeight: "600", color: contentColor }}
            >
              {props.label}
            </Text>
          ) : null}
        </View>
      </GlassSurface>
    </Pressable>
  );
}
