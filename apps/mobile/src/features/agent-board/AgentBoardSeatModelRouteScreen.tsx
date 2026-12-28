import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { T, useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { buildModelOptions, groupByProvider, serverConfigForCwd } from "../../lib/modelOptions";
import { useEnvironmentServerConfig } from "../../state/entities";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import {
  agentBoardSeatModelPickerAtom,
  updateAgentBoardSeatModelPickerSelection,
} from "./agent-board-seat-picker-state";

export function AgentBoardSeatModelRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const session = useAtomValue(agentBoardSeatModelPickerAtom);
  const rawConfig = useEnvironmentServerConfig(session?.environmentId ?? null);

  if (!session) {
    return (
      <SettingsScreen title={gt`Seat model`}>
        <Text className="p-5 text-base text-foreground-muted">
          <T>Choose a seat from Agent Board first.</T>
        </Text>
      </SettingsScreen>
    );
  }

  const config = serverConfigForCwd(rawConfig, session.cwd);
  const models = buildModelOptions(config, session.selection, undefined, session.projectId);
  const providerGroups = groupByProvider(models);

  return (
    <ThreadSettingsPickerScreen
      environmentId={session.environmentId}
      projectId={session.projectId}
      cwd={session.cwd}
      providerGroups={providerGroups}
      selectedModel={session.selection}
      prompt=""
      onPromptChange={() => {}}
      restoreSelection={withRememberedModelOptions}
      onSelectModel={(option) => {
        const nextSelection = withRememberedModelOptions(option.selection);
        rememberModelOptions(nextSelection);
        updateAgentBoardSeatModelPickerSelection(nextSelection);
      }}
      onUpdateOptionSelections={(options) => {
        const nextSelection = { ...session.selection, options };
        rememberModelOptions(nextSelection);
        updateAgentBoardSeatModelPickerSelection(nextSelection);
      }}
      runtimeMode={session.writer ? "full-access" : "approval-required"}
      onUpdateRuntimeMode={() => {}}
      onClose={() => navigation.goBack()}
    />
  );
}
