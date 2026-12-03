import { useGT } from "gt-react-native";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { nativeArgbColor, T3GlassFabView } from "../native/T3LiquidGlass";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

/** Floating Liquid Glass Compose FAB aligned beside the floating GlassNavigationBar. */
export function ScrollComposeButton(props: {
  readonly expanded: boolean;
  readonly onPress: () => void;
  readonly size?: number;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const { fabSize: scaledFabSize } = useAndroidControlSizing();
  const fabSize = props.size ?? scaledFabSize;
  const label = gt("New thread");
  const accentColor =
    themeVariables?.["--color-prominent-action"] ??
    (themeAppearance === "dark" ? "#6E9BFF" : "#2F6BFF");
  const accentContentColor = themeVariables?.["--color-prominent-action-foreground"] ?? "#FFFFFF";

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={props.onPress}
      className={props.className}
      style={[
        props.style,
        {
          height: fabSize,
          width: props.expanded ? 156 : fabSize,
        },
      ]}
    >
      <T3GlassFabView
        label={label}
        expanded={props.expanded}
        dark={themeAppearance === "dark"}
        accentColor={nativeArgbColor(accentColor)}
        contentColor={nativeArgbColor(accentContentColor)}
        onPress={props.onPress}
        style={{ width: "100%", height: "100%" }}
      />
    </View>
  );
}
