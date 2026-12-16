import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentStatusText } from "../connection/environmentStatusText";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

export function SettingsChatDefaultComputerRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { environments } = useEnvironments();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const storedEnvironmentId = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.newThreadEnvironmentId ?? null)
    : null;
  const selectedEnvironmentId =
    storedEnvironmentId !== null &&
    environments.some((environment) => environment.environmentId === storedEnvironmentId)
      ? storedEnvironmentId
      : null;

  const choose = (environmentId: EnvironmentId | null) => {
    void savePreferences({ newThreadEnvironmentId: environmentId });
    navigation.goBack();
  };

  return (
    <SettingsScreen title={gt("Default computer")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          footer={gt(
            "Applies to chats without a project. If that computer is offline, a connected one is used.",
          )}
        >
          <ListChoiceRow
            label={gt("Automatic")}
            description={gt("The one you used last, or any that is connected.")}
            selected={preferencesReady && selectedEnvironmentId === null}
            disabled={!preferencesReady}
            onPress={() => choose(null)}
          />
          {environments.map((environment) => (
            <ListChoiceRow
              key={environment.environmentId}
              label={environment.label}
              description={environmentStatusText({ ...environment.connection, error: null }, m)}
              selected={preferencesReady && selectedEnvironmentId === environment.environmentId}
              separated
              disabled={!preferencesReady}
              onPress={() => choose(environment.environmentId)}
            />
          ))}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}
