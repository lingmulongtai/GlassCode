import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import { useGT } from "gt-react-native";
import { useMemo } from "react";

import { ListRow } from "../../components/ui/ListRow";
import { buildModelOptions } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  sameModelSelection,
  SettingsModelPickerSheet,
} from "./components/SettingsModelPickerSheet";

/** Picks the model an environment uses to clean up dictated text, so a rate-limited one can be avoided. */
export function SettingsVoiceCleanupModelRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(route.params.environmentId);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "voice cleanup model update",
    reportFailure: true,
  });
  const chosen = config?.settings.speechPostProcessingModelSelection ?? null;
  const textGeneration = config?.settings.textGenerationModelSelection ?? null;
  const models = useMemo(
    () => buildModelOptions(config, chosen, undefined, null),
    [config, chosen],
  );
  const defaultLabel = models.find((option) =>
    sameModelSelection(textGeneration, option.selection),
  )?.label;

  const choose = (selection: ModelSelection | null) => {
    void updateSettings({
      environmentId: route.params.environmentId,
      input: { patch: { speechPostProcessingModelSelection: selection } },
    });
    navigation.goBack();
  };

  return (
    <SettingsModelPickerSheet
      title={gt`Cleanup model`}
      closeAccessibilityLabel={gt`Close cleanup models`}
      models={models}
      selected={chosen}
      defaultOption={{
        label: gt`Same as text generation`,
        ...(defaultLabel ? { description: defaultLabel } : {}),
        footer: gt`Pick a model with quota left; cleanup fails while the chosen model is rate limited.`,
      }}
      emptyDetail={gt`Connect a provider on this environment first.`}
      onSelect={choose}
    />
  );
}

export function VoiceCleanupModelRow(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigation = useNavigation();
  const config = useEnvironmentServerConfig(props.environmentId);
  if (!config) return null;
  const effective = resolveSpeechPostProcessingModelSelection(config.settings, config.providers);
  const label =
    buildModelOptions(config, effective, undefined, null).find((option) =>
      sameModelSelection(effective, option.selection),
    )?.label ?? effective.model;
  return (
    <ListRow
      label={gt`Cleanup model`}
      description={label}
      onPress={() =>
        navigation.navigate("SettingsVoiceCleanupModel", { environmentId: props.environmentId })
      }
    />
  );
}
