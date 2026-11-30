import { View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { T3GlassSwitchView } from "../../native/T3LiquidGlass";
import type { ThemedSwitchProps } from "./NativeSwitch.types";

/** CodexBar-android Glisse Liquid Glass switch with held refracting lens and horizontal drag. */
export function NativeSwitch(props: ThemedSwitchProps) {
  const { themeAppearance } = useAppearancePreferences();

  return (
    <View
      accessible
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      accessibilityRole="switch"
      accessibilityState={{ checked: Boolean(props.value), disabled: Boolean(props.disabled) }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => {
        if (!props.disabled) props.onValueChange?.(!props.value);
      }}
      style={[{ width: 64, height: 48 }, props.style]}
      testID={props.testID}
    >
      <T3GlassSwitchView
        value={Boolean(props.value)}
        enabled={!props.disabled}
        dark={themeAppearance === "dark"}
        onValueChange={(event) => props.onValueChange?.(event.nativeEvent.value)}
        style={{ width: 64, height: 48 }}
      />
    </View>
  );
}
