import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  type EnvironmentId,
  isProviderAvailable,
  isProviderTextGenerationCapable,
  type ModelSelection,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { ListRow } from "../../components/ui/ListRow";
import { buildModelOptions } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  sameModelSelection,
  SettingsModelPickerSheet,
} from "./components/SettingsModelPickerSheet";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

function useSuggestionSettings(environmentId: EnvironmentId) {
  const config = useEnvironmentServerConfig(environmentId);
  const canUpdate = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "prompt suggestion settings update",
    reportFailure: true,
  });
  return { config, canUpdate, updateSettings };
}

export function SettingsPromptSuggestionModelRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId } = route.params;
  const { config, canUpdate, updateSettings } = useSuggestionSettings(environmentId);
  const chosen = config?.settings.promptSuggestionModelSelection;
  const providers = config?.providers
    .filter(
      (provider) =>
        provider.enabled &&
        isProviderAvailable(provider) &&
        isProviderTextGenerationCapable(provider),
    )
    .map((provider) => ({
      ...provider,
      models: provider.models.filter((model) => model.supportsTextGeneration !== false),
    }));
  const models = buildModelOptions(
    config && providers ? { ...config, providers } : null,
    null,
    undefined,
    null,
  );

  const choose = (selection: ModelSelection | null) => {
    if (canUpdate && chosen !== undefined) {
      void updateSettings({
        environmentId,
        input: { patch: { promptSuggestionModelSelection: selection } },
      });
    }
    navigation.goBack();
  };

  return (
    <SettingsModelPickerSheet
      title={gt`Suggestion model`}
      closeAccessibilityLabel={gt`Close suggestion models`}
      models={models}
      selected={chosen ?? null}
      defaultOption={{
        label: gt`Automatic`,
        footer: gt`Automatic uses the chat provider. Choosing a model sends it the latest request and reply after each turn and uses extra quota.`,
      }}
      emptyDetail={gt`Connect a provider on this environment first.`}
      onSelect={choose}
    />
  );
}

export function PromptSuggestionSection(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId } = props;
  const { config, canUpdate, updateSettings } = useSuggestionSettings(environmentId);
  const chosen = config?.settings.promptSuggestionModelSelection;
  if (!config || chosen === undefined) return null;
  const enabled = config.settings.promptSuggestionsEnabled;
  const selected =
    chosen &&
    buildModelOptions(config, chosen, undefined, null).find((option) =>
      sameModelSelection(chosen, option.selection),
    );
  return (
    <SettingsSection title={props.label}>
      <SettingsSwitchRow
        icon="text.bubble"
        label={gt`Suggest next prompt`}
        value={enabled}
        disabled={!canUpdate}
        onValueChange={(value) => {
          void updateSettings({
            environmentId,
            input: { patch: { promptSuggestionsEnabled: value } },
          });
        }}
      />
      {enabled ? (
        <ListRow
          icon="brain"
          label={gt`Suggestion model`}
          description={
            selected
              ? `${selected.providerLabel} · ${selected.label}`
              : (chosen?.model ?? gt`Automatic`)
          }
          disabled={!canUpdate}
          onPress={() => navigation.navigate("SettingsPromptSuggestionModel", { environmentId })}
        />
      ) : null}
    </SettingsSection>
  );
}
