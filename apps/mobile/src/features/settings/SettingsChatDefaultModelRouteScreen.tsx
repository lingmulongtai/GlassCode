import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useMemo } from "react";

import { buildModelOptions } from "../../lib/modelOptions";
import { useEnvironmentServerConfig, useServerConfigs } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { resolveDefaultModelEnvironmentId } from "../threads/new-task-project-selection";
import { SettingsModelPickerSheet } from "./components/SettingsModelPickerSheet";

export function SettingsChatDefaultModelRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const environments = useWorkspaceEnvironments();
  const serverConfigs = useServerConfigs();
  const saved = AsyncResult.isSuccess(preferencesResult) ? preferencesResult.value : undefined;
  const targetEnvironmentId = resolveDefaultModelEnvironmentId({
    environments,
    serverConfigs,
    preferredEnvironmentId: saved?.newThreadEnvironmentId ?? null,
    lastUsedEnvironmentId: saved?.lastThreadProject
      ? EnvironmentId.make(saved.lastThreadProject.environmentId)
      : null,
  });
  const config = useEnvironmentServerConfig(targetEnvironmentId);
  const chosen = saved?.newThreadModelSelection ?? null;
  const models = useMemo(
    () => buildModelOptions(config, chosen, undefined, null),
    [config, chosen],
  );

  const choose = (selection: ModelSelection | null) => {
    void savePreferences({
      newThreadModelSelection: selection
        ? { instanceId: selection.instanceId, model: selection.model }
        : null,
    });
    navigation.goBack();
  };

  return (
    <SettingsModelPickerSheet
      title={gt`Default model`}
      closeAccessibilityLabel={gt`Close default models`}
      models={models}
      selected={chosen}
      defaultOption={{ label: gt`Last used` }}
      emptyDetail={gt`Connect a provider on this environment first.`}
      onSelect={choose}
    />
  );
}
