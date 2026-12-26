import { msg, T, useGT, useMessages, Var, type Msg } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { DEFAULT_FOLLOW_UP_BEHAVIOR, type FollowUpBehavior } from "../../lib/followUpBehavior";
import { buildModelOptions } from "../../lib/modelOptions";
import type { Preferences } from "../../persistence/mobile-preferences";
import { useEnvironmentServerConfig, useServerConfigs } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import {
  mobilePreferencesAtom,
  resizeImageAttachmentsFromPreferences,
  saveMobilePreferences,
} from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import { resolveDefaultModelEnvironmentId } from "../threads/new-task-project-selection";
import { sameModelSelection } from "./components/SettingsModelPickerSheet";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  PromptSuggestionLanguageSection,
  PromptSuggestionSection,
} from "./SettingsPromptSuggestionModelRouteScreen";
import { SettingsScreen } from "./components/SettingsScreen";

const NEW_CHAT_OPTIONS: ReadonlyArray<{
  readonly startsInLastProject: boolean;
  readonly label: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    startsInLastProject: false,
    label: msg`No project`,
    description: msg`Start typing right away, like a chat app.`,
  },
  {
    startsInLastProject: true,
    label: msg`Last project`,
    description: msg`Open in the project you used last on this device.`,
  },
];

const FOLLOW_UP_OPTIONS: ReadonlyArray<{
  readonly behavior: FollowUpBehavior;
  readonly label: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    behavior: "queue",
    label: msg({ context: "verb, follow-up behavior" })`Queue`,
    description: msg`Your message waits and runs after the current turn finishes.`,
  },
  {
    behavior: "steer",
    label: msg({ context: "verb, follow-up behavior" })`Steer`,
    description: msg`Your message reaches the agent right away, changing what it is working on.`,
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
  const streamingHapticsEnabled = saved?.streamingHapticsEnabled === true;
  const openThreadsAtLastUserMessage = saved?.openThreadsAtLastUserMessage === true;
  const resizeImageAttachments = saved ? resizeImageAttachmentsFromPreferences(saved) : true;

  const defaultComputer = saved?.newThreadEnvironmentId
    ? savedEnvironments.find(
        (environment) => environment.environmentId === saved.newThreadEnvironmentId,
      )
    : undefined;
  const defaultComputerLabel = defaultComputer?.label ?? gt`Automatic`;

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
    : gt`Last used`;

  const content = (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerClassName="gap-6 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
    >
      <SettingsSection title={gt`New chats`}>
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
          label={gt`Default computer`}
          value={defaultComputerLabel}
          target="SettingsChatDefaultComputer"
          disabled={!preferencesReady}
        />
        <SettingsRow
          icon="brain"
          label={gt`Default model`}
          value={defaultModelLabel}
          target="SettingsChatDefaultModel"
          disabled={!preferencesReady}
        />
      </SettingsSection>

      {savedEnvironments.length === 1 ? (
        <PromptSuggestionSection
          environmentId={savedEnvironments[0]!.environmentId}
          label={savedEnvironments[0]!.label}
          showLanguageRow
          showComputerInTitle={false}
        />
      ) : (
        <>
          <PromptSuggestionLanguageSection />
          {savedEnvironments.map(({ environmentId, label }) => (
            <PromptSuggestionSection
              key={environmentId}
              environmentId={environmentId}
              label={label}
              showComputerInTitle
            />
          ))}
        </>
      )}

      <SettingsSection title={gt`Simple view`}>
        <SettingsSwitchRow
          icon="eye.slash"
          label={gt`Simple chats without a project`}
          subtitle={gt`Hide the commands and edits that went fine.`}
          value={simpleProjectlessChats}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ simpleProjectlessChats: value });
          }}
        />
      </SettingsSection>

      <View className="gap-3">
        <SettingsSection title={gt`While the agent is running`}>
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

      <SettingsSection title={gt`Opening threads`}>
        <SettingsSwitchRow
          label={gt`Open threads at your last message`}
          subtitle={gt`Show your last message at the top with the reply below it, instead of jumping to the end.`}
          value={openThreadsAtLastUserMessage}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ openThreadsAtLastUserMessage: value });
          }}
        />
      </SettingsSection>

      <SettingsSection title={gt`Attachments`}>
        <SettingsSwitchRow
          label={gt`Resize image attachments`}
          subtitle={gt`Scale attached images to at most 2000px on the longest edge. Turn off to keep original dimensions up to 10 MB; some providers reject oversized images in long threads.`}
          value={resizeImageAttachments}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ resizeImageAttachments: value });
          }}
        />
      </SettingsSection>

      <SettingsSection title={gt({ context: "settings section for haptic feedback" })`Feedback`}>
        <SettingsSwitchRow
          label={gt`Streaming haptics`}
          subtitle={gt`Vibrate while replies stream in.`}
          value={streamingHapticsEnabled}
          disabled={!preferencesReady}
          onValueChange={(value) => {
            void savePreferences({ streamingHapticsEnabled: value });
          }}
        />
      </SettingsSection>
    </ScrollView>
  );

  return <SettingsScreen title={gt`Chat`}>{content}</SettingsScreen>;
}
