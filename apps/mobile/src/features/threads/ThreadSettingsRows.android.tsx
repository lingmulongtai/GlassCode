import { RadioIndicator } from "../../components/ui/RadioIndicator";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  ModelRowContent,
  ChoiceRowContent,
  type ModelRowProps,
  type ChoiceRowProps,
} from "./ThreadSettingsRows.shared";

export function ModelRow(props: ModelRowProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <ModelRowContent
      {...props}
      labelNumberOfLines={2}
      minimumHeight={56}
      rowStyle={
        props.selected
          ? {
              backgroundColor: isDark ? "rgba(59, 130, 246, 0.24)" : "rgba(37, 99, 235, 0.14)",
            }
          : undefined
      }
      surfaceClassName={props.selected ? "border-secondary" : "border-grouped-card"}
      leadingSelection={<RadioIndicator selected={props.selected} />}
    />
  );
}

export function ChoiceRow(props: ChoiceRowProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <ChoiceRowContent
      {...props}
      minimumHeight={56}
      rowStyle={
        props.selected
          ? {
              backgroundColor: isDark ? "rgba(59, 130, 246, 0.22)" : "rgba(37, 99, 235, 0.12)",
            }
          : undefined
      }
      leadingSelection={<RadioIndicator selected={props.selected} />}
    />
  );
}
