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
  const { themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const { fabSize: scaledFabSize } = useAndroidControlSizing();
  const fabSize = props.size ?? scaledFabSize;
  const label = gt("New thread");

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
        accentColor={nativeArgbColor(colors["--color-primary"])}
        contentColor={nativeArgbColor(colors["--color-primary-foreground"])}
        onPress={props.onPress}
        style={{ width: "100%", height: "100%" }}
      />
    </View>
  );
}
