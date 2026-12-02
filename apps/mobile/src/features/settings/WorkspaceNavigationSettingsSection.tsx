import { msg, useGT, useMessages } from "gt-react-native";
import { Platform } from "react-native";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import type { TabletNavigationSide } from "../../persistence/mobile-preferences";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsSection } from "./components/SettingsSection";

const TABLET_SIDE_OPTIONS: ReadonlyArray<{
  readonly id: TabletNavigationSide;
  readonly label: string;
  readonly description: string;
}> = [
  {
    id: "left",
    label: msg("Left"),
    description: msg("Keep navigation tabs and the tablet sidebar on the left."),
  },
  {
    id: "right",
    label: msg("Right"),
    description: msg("Move navigation tabs and the tablet sidebar to the right."),
  },
];

export function WorkspaceNavigationSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const { isReady, tabletNavigationSide, setTabletNavigationSide } = useAppearancePreferences();

  if (Platform.OS !== "android") return null;

  return (
    <SettingsSection title={gt("Tablet navigation & sidebar")}>
      {TABLET_SIDE_OPTIONS.map((option, index) => (
        <ListChoiceRow
          key={option.id}
          label={m(option.label)}
          description={m(option.description)}
          selected={tabletNavigationSide === option.id}
          separated={index > 0}
          disabled={!isReady}
          onPress={() => setTabletNavigationSide(option.id)}
        />
      ))}
    </SettingsSection>
  );
}
