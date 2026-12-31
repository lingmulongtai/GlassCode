import { View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { T3GlassSliderView } from "../../native/T3LiquidGlass";
import { SymbolView } from "./AppSymbol";
import { AppText as Text } from "./AppText";
import type { SliderRowProps } from "./SliderRow.types";

/** CodexBar-android Glisse Liquid Glass slider row with stretched refracting thumb lens. */
export function SliderRow(props: SliderRowProps) {
  const { themeAppearance } = useAppearancePreferences();
  const steps = Math.max(0, Math.round((props.max - props.min) / props.step) - 1);

  const quantize = (value: number) =>
    Math.min(
      props.max,
      Math.max(props.min, props.min + Math.round((value - props.min) / props.step) * props.step),
    );

  const preview = (value: number) => {
    if (props.disabled) return;
    const next = quantize(value);
    if (props.onPreviewChange) {
      props.onPreviewChange(next);
      return;
    }
    if (next === props.value) return;
    props.onChange(next);
  };

  const commit = (value: number) => {
    if (props.disabled) return;
    const next = quantize(value);
    if (next === props.value && !props.onPreviewChange) return;
    props.onChange(next);
  };

  return (
    <View className={props.disabled ? "gap-2 p-4 opacity-45" : "gap-2 p-4"}>
      <View className="flex-row items-center gap-4">
        <SymbolView name={props.icon} size={24} tintColorClassName="accent-icon" />
        <Text className="min-w-0 flex-1 text-base">{props.label}</Text>
        <Text className="text-sm font-t3-medium text-foreground-muted">{props.valueLabel}</Text>
      </View>
      <View
        accessible
        accessibilityLabel={props.label}
        accessibilityRole="adjustable"
        accessibilityState={{ disabled: Boolean(props.disabled) }}
        accessibilityValue={{
          min: props.min,
          max: props.max,
          now: props.value,
          text: props.valueLabel,
        }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "increment") commit(props.value + props.step);
          else if (nativeEvent.actionName === "decrement") commit(props.value - props.step);
        }}
      >
        <T3GlassSliderView
          value={props.value}
          minValue={props.min}
          maxValue={props.max}
          steps={steps}
          enabled={!props.disabled}
          dark={themeAppearance === "dark"}
          onValueChange={(event) => preview(event.nativeEvent.value)}
          onValueChangeFinished={(event) => commit(event.nativeEvent.value)}
          style={{ height: 48, width: "100%" }}
        />
      </View>
    </View>
  );
}
