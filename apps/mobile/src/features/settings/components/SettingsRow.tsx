import { CommonActions, useNavigation, useRoute } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Platform } from "react-native";

import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowPressable } from "../../../components/ui/RowPressable";
import { cn } from "../../../lib/cn";
import { useAdaptiveWorkspaceLayout } from "../../layout/adaptive-workspace-context";
import type { SettingsLegalDocumentTarget, SettingsPageTarget } from "./settings-page-targets";
import { SettingsSidebarContext } from "./SettingsSection";
import { openSettings } from "../settings-navigation";

export function SettingsRow(props: {
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof ListRow>["icon"];
  readonly label: string;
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
    description: valueBelow ? props.value : undefined,
    detail: valueBelow ? undefined : props.value,
    detailFontFamily: props.valueFontFamily,
    disabled: props.disabled,
  };
  const onPress = () => {
    if (props.target) {
      if (replacesDetail) openSettings(navigation, props.target);
      else navigation.dispatch(CommonActions.navigate({ name: props.target }));
    } else if (props.fullScreenTarget) {
      navigation.navigate(props.fullScreenTarget);
    } else {
      props.onPress?.();
    }
  };
  if (sidebar) {
    const selected = props.target !== undefined && props.target === sidebar.selected;
    return (
      <RowPressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.value].filter(Boolean).join(", ")}
        accessibilityState={{ disabled: Boolean(props.disabled), selected }}
        disabled={props.disabled}
        onPress={onPress}
        className={cn(
          "rounded-2xl",
          selected && (Platform.OS === "android" ? "bg-primary/15" : "bg-thread-selected"),
        )}
      >
        <ListRowLayout {...content} />
      </RowPressable>
    );
  }
  return <ListRow {...content} onPress={onPress} />;
}
