import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { DEFAULT_FOLLOW_UP_BEHAVIOR, type FollowUpBehavior } from "../../lib/followUpBehavior";
import { buildModelOptions } from "../../lib/modelOptions";
import type { Preferences } from "../../persistence/mobile-preferences";
import { useEnvironmentServerConfig, useServerConfigs } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { resolveDefaultModelEnvironmentId } from "../threads/new-task-project-selection";
import { sameModelSelection } from "./components/SettingsModelPickerSheet";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

const NEW_CHAT_OPTIONS: ReadonlyArray<{
  readonly startsInLastProject: boolean;
  readonly label: string;
  readonly description: string;
}> = [
  {
    startsInLastProject: false,
    label: msg("No project"),
    description: msg("Start typing right away, like a chat app."),
  },
  {
    startsInLastProject: true,
    label: msg("Last project"),
    description: msg("Open in the project you used last on this device."),
  },
];

const FOLLOW_UP_OPTIONS: ReadonlyArray<{
  readonly behavior: FollowUpBehavior;
  readonly label: string;
  readonly description: string;
}> = [
  {
    behavior: "queue",
    label: msg("Queue", { $context: "verb, follow-up behavior" }),
    description: msg("Your message waits and runs after the current turn finishes."),
  },
  {
    behavior: "steer",
    label: msg("Steer", { $context: "verb, follow-up behavior" }),
    description: msg("Your message reaches the agent right away, changing what it is working on."),
  },
];

function prefersLastProjectForNewThreads(preferences: Preferences | undefined): boolean {
  return preferences?.useLastProjectForNewThreads === true;
}

export function SettingsFollowUpRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const { environments: savedEnvironments } = useEnvironments();
  const workspaceEnvironments = useWorkspaceEnvironments();
  const serverConfigs = useServerConfigs();
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const saved = AsyncResult.isSuccess(preferencesResult) ? preferencesResult.value : undefined;
  const startsInLastProject = prefersLastProjectForNewThreads(saved);
  const simpleProjectlessChats = saved?.simpleProjectlessChats !== false;
  const selectedBehavior = saved ? (saved.followUpBehavior ?? DEFAULT_FOLLOW_UP_BEHAVIOR) : null;

  const defaultComputer = saved?.newThreadEnvironmentId
    ? savedEnvironments.find(
        (environment) => environment.environmentId === saved.newThreadEnvironmentId,
      )
    : undefined;
  const defaultComputerLabel = defaultComputer?.label ?? gt("Automatic");

  const modelEnvironmentId = resolveDefaultModelEnvironmentId({
    environments: workspaceEnvironments,
    serverConfigs,
    preferredEnvironmentId: saved?.newThreadEnvironmentId ?? null,
    lastUsedEnvironmentId: saved?.lastThreadProject
      ? EnvironmentId.make(saved.lastThreadProject.environmentId)
      : null,
  });
  const modelServerConfig = useEnvironmentServerConfig(modelEnvironmentId);
  const defaultModel = saved?.newThreadModelSelection ?? null;
  const defaultModelLabel = defaultModel
    ? (buildModelOptions(modelServerConfig, defaultModel, undefined, null).find((option) =>
        sameModelSelection(defaultModel, option.selection),
      )?.label ?? defaultModel.model)
    : gt("Last used");

  const content = (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-5 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <SettingsSection title={gt("New chats")}>
        {NEW_CHAT_OPTIONS.map((option, index) => (
          <SettingsChoiceRow
            key={String(option.startsInLastProject)}
            label={m(option.label)}
            description={m(option.description)}
            selected={preferencesReady && startsInLastProject === option.startsInLastProject}
            separated={index > 0}
            disabled={!preferencesReady}
            onPress={() => {
              void savePreferences({ useLastProjectForNewThreads: option.startsInLastProject });
            }}
          />
        ))}
      </SettingsSection>

      <SettingsSection>
        <SettingsRow
          icon="desktopcomputer"
          label={gt("Default computer")}
          value={defaultComputerLabel}
          target="SettingsChatDefaultComputer"
          disabled={!preferencesReady}
        />
        <SettingsRow
          icon="brain"
          label={gt("Default model")}
          value={defaultModelLabel}
          target="SettingsChatDefaultModel"
          disabled={!preferencesReady}
        />
      </SettingsSection>

      <SettingsSection title={gt("Simple view")}>
        <SettingsSwitchRow
          icon="eye.slash"
          label={gt("Simple chats without a project")}
          subtitle={gt("Hide the commands and edits that went fine.")}
          value={simpleProjectlessChats}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ simpleProjectlessChats: value });
          }}
        />
      </SettingsSection>

      <View className="gap-3">
        <SettingsSection title={gt("While the agent is running")}>
          {FOLLOW_UP_OPTIONS.map((option, index) => (
            <SettingsChoiceRow
              key={option.behavior}
              label={m(option.label)}
              description={m(option.description)}
              selected={selectedBehavior === option.behavior}
              separated={index > 0}
              disabled={!preferencesReady}
              onPress={() => {
                void savePreferences({ followUpBehavior: option.behavior });
              }}
            />
          ))}
        </SettingsSection>
        <Text className="px-2 text-sm text-foreground-muted">
          <T>
            Long-press the send button to use the other option for a single message. With a hardware
            keyboard, hold <Var>{Platform.OS === "android" ? "Ctrl" : "Command"}</Var> while
            sending.
          </T>
        </Text>
      </View>
    </ScrollView>
  );

  return <SettingsScreen title={gt("Chat")}>{content}</SettingsScreen>;
}
