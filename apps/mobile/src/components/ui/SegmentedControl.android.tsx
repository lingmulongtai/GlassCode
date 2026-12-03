import { View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { T3GlassSegmentedControlView } from "../../native/T3LiquidGlass";
import { useGlassPanelDepth } from "./GlassPanelDepthContext";
import type { SegmentedControlProps } from "./SegmentedControl.types";

export type { SegmentedControlProps } from "./SegmentedControl.types";

/** CodexBar-android Glisse Liquid Glass segmented control with lifted dragging lens. */
export function SegmentedControl<Value extends number | string>(
  props: SegmentedControlProps<Value>,
) {
  const { themeAppearance } = useAppearancePreferences();
  const depth = useGlassPanelDepth();
  const selectedIndex = Math.max(
    0,
    props.options.findIndex((option) => option.value === props.selected),
  );
  const labels = props.options.map((option) => option.label);

  return (
    <View className={props.className} style={{ width: "100%", height: 48 }}>
      <T3GlassSegmentedControlView
        labels={labels}
        selectedIndex={selectedIndex}
        dark={themeAppearance === "dark"}
        nested={depth > 0 || props.variant === "card"}
        onSegmentSelect={(event) => {
          const picked = props.options[event.nativeEvent.index];
          if (picked && picked.value !== props.selected) {
            props.onSelect(picked.value);
          }
        }}
        style={{ width: "100%", height: 48 }}
      />
    </View>
  );
}
