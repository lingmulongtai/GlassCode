import { useNavigation, useRoute } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform } from "react-native";

import { GlassSurface } from "../../../components/ui/GlassSurface";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { dismissKeyboardSafely } from "../../../lib/dismissKeyboard";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { useAdaptiveWorkspaceLayout } from "../../layout/adaptive-workspace-context";
import { useAppearancePreferences } from "../appearance/AppearancePreferencesProvider";
import type { SettingsLegalDocumentTarget, SettingsPageTarget } from "./settings-page-targets";
import { SettingsSidebarContext } from "./SettingsSection";
import { openSettings, pushSettingsPage } from "../settings-navigation";

export function SettingsRow(props: {
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof ListRow>["icon"];
  readonly label: string;
  readonly description?: string;
  readonly value?: string;
  readonly valueFontFamily?: string;
  readonly valuePosition?: "below" | "trailing";
  readonly target?: SettingsPageTarget;
  readonly fullScreenTarget?: SettingsLegalDocumentTarget;
  readonly onPress?: () => void;
}) {
  const navigation = useNavigation();
  const sidebar = use(SettingsSidebarContext);
  const { layout } = useAdaptiveWorkspaceLayout();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const accentColor = themeVariables["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2563EB");
  // The Settings list opens pages in place of the detail column; a page's own rows push below.
  // Compact Android hosts Settings inside Home, so rows push directly over Home for slide transitions.
  const inList = ["Home", "Settings"].includes(useRoute().name);
  const replacesDetail = inList && (Platform.OS !== "android" || layout.usesSplitView);
  const valueBelow =
    props.valuePosition === "below" ||
    (props.valuePosition === undefined && Platform.OS === "android");
  const content = {
    icon: props.icon,
    label: props.label,
    description: props.description ?? (valueBelow ? props.value : undefined),
    detail: props.description ? props.value : valueBelow ? undefined : props.value,
    detailFontFamily: props.valueFontFamily,
    disabled: props.disabled,
  };
  const onPress = () => {
    dismissKeyboardSafely();
    if (props.target) {
      if (replacesDetail) openSettings(navigation, props.target);
      else pushSettingsPage(navigation, props.target);
    } else if (props.fullScreenTarget) {
      navigation.navigate(props.fullScreenTarget);
    } else {
      props.onPress?.();
    }
  };
  if (sidebar) {
    const selected = props.target !== undefined && props.target === sidebar.selected;
    const row = (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.description, props.value]
          .filter(Boolean)
          .join(", ")}
        accessibilityState={{ disabled: Boolean(props.disabled), selected }}
        disabled={props.disabled}
        onPress={onPress}
        className="rounded-2xl"
      >
        <ListRowLayout {...content} />
      </RowPressable>
    );
    if (selected) {
      return (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={18}
          blurRadius={16}
          refraction={0.18}
          shadeColor={
            Platform.OS === "ios" && isDark ? themeColorWithAlpha(accentColor, 0.22) : undefined
          }
          tintColor={themeColorWithAlpha(accentColor, isDark ? 0.34 : 0.18)}
          rimColor={themeColorWithAlpha(accentColor, isDark ? 0.34 : 0.3)}
          className="overflow-hidden"
        >
          {row}
        </GlassSurface>
      );
    }
    return row;
  }
  return <ListRow {...content} onPress={onPress} />;
}
