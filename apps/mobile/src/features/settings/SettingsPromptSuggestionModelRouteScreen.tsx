import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { nativeLanguageName } from "@t3tools/client-runtime/locales";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { isProviderAvailable, isProviderTextGenerationCapable } from "@t3tools/contracts/server";
import type { PromptSuggestionLanguage } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useLocale, useMessages, type Msg } from "gt-react-native";
import { Platform, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { useUnadjustedBottomInset } from "../../components/ui/useBarInset";
import { buildModelOptions } from "../../lib/modelOptions";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentServerConfig, useServerConfigs } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import {
  hasAntigravityProvider,
  pickClientPromptSuggestionCliCandidates,
  pickRecommendedPromptSuggestionModel,
  resolveEffectivePromptSuggestionLanguage,
  toServerPromptSuggestionLanguage,
  type MobilePromptSuggestionLanguage,
  type SupportedSuggestionLocale,
} from "../../state/mobile-prompt-suggestion";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  sameModelSelection,
  SettingsModelPickerSheet,
} from "./components/SettingsModelPickerSheet";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

const EXPLICIT_SUGGESTION_LANGUAGES: ReadonlyArray<{
  readonly locale: SupportedSuggestionLocale;
  readonly localizedLabel: string | Msg;
}> = [
  { locale: "ja", localizedLabel: msg`Japanese` },
  { locale: "en", localizedLabel: msg`English` },
  { locale: "zh", localizedLabel: msg`Chinese` },
  { locale: "ko", localizedLabel: msg`Korean` },
  { locale: "de", localizedLabel: msg`German` },
  { locale: "es", localizedLabel: msg`Spanish` },
  { locale: "fr", localizedLabel: msg`French` },
  { locale: "pl", localizedLabel: msg`Polish` },
  { locale: "pt-BR", localizedLabel: msg`Portuguese (Brazil)` },
  { locale: "ru", localizedLabel: msg`Russian` },
  { locale: "sv", localizedLabel: msg`Swedish` },
];

function formatSuggestionLanguageLabel(
  preference: MobilePromptSuggestionLanguage,
  gt: ReturnType<typeof useGT>,
): string {
  if (preference === "auto") return gt`Match conversation`;
  if (preference === "app") return gt`App language`;
  return nativeLanguageName(preference);
}

function usePromptSuggestionLanguagePreference(environmentId?: EnvironmentId) {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const localPreference = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.promptSuggestionLanguage
    : undefined;

  let serverPreference: PromptSuggestionLanguage | undefined;
  if (environmentId !== undefined) {
    serverPreference = serverConfigs.get(environmentId)?.settings.promptSuggestionLanguage;
  } else {
    for (const environment of environments) {
      if (environment.connection.phase !== "connected") continue;
      const candidate = serverConfigs.get(environment.environmentId)?.settings
        .promptSuggestionLanguage;
      if (candidate !== undefined) {
        serverPreference = candidate;
        break;
      }
    }
    if (serverPreference === undefined) {
      for (const config of serverConfigs.values()) {
        if (config?.settings.promptSuggestionLanguage !== undefined) {
          serverPreference = config.settings.promptSuggestionLanguage;
          break;
        }
      }
    }
  }

  return {
    preferencesReady,
    preference: resolveEffectivePromptSuggestionLanguage({
      localPreference,
      serverPreference,
    }),
  };
}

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

  const hasAntigravity = hasAntigravityProvider(config);
  const recommended = pickRecommendedPromptSuggestionModel(config);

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
        ...(hasAntigravity
          ? {
              description: gt`Official T3 Code servers skip Antigravity suggestions on Automatic.`,
            }
          : {}),
        footer:
          hasAntigravity && recommended
            ? gt`Official T3 Code servers skip Antigravity suggestions under Automatic + Match conversation. Pick a fast model like ${{ model: `${recommended.providerLabel} · ${recommended.label}` }} to enable server-side suggestions for Antigravity chats.`
            : gt`Automatic uses the chat provider when it supports text generation, or falls back to another ready text-generation model on this machine. Choosing a specific model sends it the latest request and reply after each turn.`,
      }}
      emptyDetail={gt`Connect a provider on this environment first.`}
      onSelect={choose}
    />
  );
}

export function SettingsPromptSuggestionLanguageRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const appLocale = useLocale();
  const navigation = useNavigation();
  const bottomInset = useUnadjustedBottomInset();
  const { environments } = useEnvironments();
  const serverConfigs = useServerConfigs();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "prompt suggestion language update",
    reportFailure: false,
  });
  const { preferencesReady, preference } = usePromptSuggestionLanguagePreference();
  const isGlassPlatform = Platform.OS === "android" || Platform.OS === "ios";

  const choose = (value: MobilePromptSuggestionLanguage) => {
    void savePreferences({ promptSuggestionLanguage: value });
    const serverLanguage = toServerPromptSuggestionLanguage(value, appLocale);
    for (const environment of environments) {
      if (environment.connection.phase !== "connected") continue;
      const config = serverConfigs.get(environment.environmentId);
      if (!config || config.settings.promptSuggestionLanguage === undefined) continue;
      if (
        !appAtomRegistry.get(
          serverEnvironment.updateSettings.permissionAtom(environment.environmentId),
        )
      ) {
        continue;
      }
      void updateSettings({
        environmentId: environment.environmentId,
        input: { patch: { promptSuggestionLanguage: serverLanguage } },
      });
    }
    navigation.goBack();
  };

  return (
    <View
      className={isGlassPlatform ? "flex-1 bg-transparent" : "flex-1 bg-sheet"}
      collapsable={false}
    >
      <AppBar
        title={gt`Suggestion language`}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Close suggestion languages`}
        hideBottomBorder
      />
      <NativeScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: bottomInset + 24,
          paddingTop: 12,
          gap: 16,
        }}
      >
        <ListSection>
          <ListChoiceRow
            label={gt`Match conversation`}
            description={gt`Automatically write suggestions in the same language as the chat.`}
            selected={preferencesReady && preference === "auto"}
            disabled={!preferencesReady}
            onPress={() => choose("auto")}
          />
          <ListChoiceRow
            label={gt`App language`}
            description={gt`Always match GlassCode's interface language.`}
            selected={preferencesReady && preference === "app"}
            separated
            disabled={!preferencesReady}
            onPress={() => choose("app")}
          />
        </ListSection>
        <ListSection title={gt`Fixed language`}>
          {EXPLICIT_SUGGESTION_LANGUAGES.map((option, index) => {
            const nativeLabel = nativeLanguageName(option.locale);
            const localized = m(option.localizedLabel);
            return (
              <ListChoiceRow
                key={option.locale}
                label={nativeLabel}
                description={localized === nativeLabel ? undefined : localized}
                selected={preferencesReady && preference === option.locale}
                separated={index > 0}
                disabled={!preferencesReady}
                onPress={() => choose(option.locale)}
              />
            );
          })}
        </ListSection>
      </NativeScrollView>
    </View>
  );
}

function useClientPromptSuggestionsPreference() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const clientFallbackEnabled = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.clientPromptSuggestionsEnabled !== false
    : true;
  const setClientFallbackEnabled = (value: boolean) => {
    void savePreferences({ clientPromptSuggestionsEnabled: value });
  };
  return { preferencesReady, clientFallbackEnabled, setClientFallbackEnabled };
}

export function PromptSuggestionLanguageSection() {
  const gt = useGT();
  const { preferencesReady, preference } = usePromptSuggestionLanguagePreference();
  const {
    preferencesReady: fallbackReady,
    clientFallbackEnabled,
    setClientFallbackEnabled,
  } = useClientPromptSuggestionsPreference();
  return (
    <SettingsSection title={gt`Prompt suggestions`}>
      <SettingsRow
        icon="globe"
        label={gt`Suggestion language`}
        value={formatSuggestionLanguageLabel(preference, gt)}
        target="SettingsPromptSuggestionLanguage"
        disabled={!preferencesReady}
      />
      <SettingsSwitchRow
        icon="bolt.circle"
        label={gt`Client-side AI fallback`}
        subtitle={gt`Generate real AI suggestions on mobile when the connected server does not send one (such as Antigravity on official T3 Code servers).`}
        value={clientFallbackEnabled}
        disabled={!fallbackReady}
        onValueChange={setClientFallbackEnabled}
      />
    </SettingsSection>
  );
}

export function PromptSuggestionSection(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly showLanguageRow?: boolean;
  readonly showComputerInTitle?: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId } = props;
  const { config, canUpdate, updateSettings } = useSuggestionSettings(environmentId);
  const { preferencesReady, preference } = usePromptSuggestionLanguagePreference(environmentId);
  const {
    preferencesReady: fallbackReady,
    clientFallbackEnabled,
    setClientFallbackEnabled,
  } = useClientPromptSuggestionsPreference();
  const canOperateTerminalDenied = useEnvironmentScopeDenied(
    environmentId,
    AuthTerminalOperateScope,
  );
  const chosen = config?.settings.promptSuggestionModelSelection;
  const supportsServerSettings = Boolean(config && chosen !== undefined);
  if (!supportsServerSettings && !props.showLanguageRow) return null;
  const enabled = config?.settings.promptSuggestionsEnabled === true;
  const selected =
    config &&
    chosen &&
    buildModelOptions(config, chosen, undefined, null).find((option) =>
      sameModelSelection(chosen, option.selection),
    );
  const hasAntigravity = hasAntigravityProvider(config);
  const hasClientCliCandidate = config
    ? pickClientPromptSuggestionCliCandidates(config).length > 0
    : true;
  const recommended =
    supportsServerSettings && enabled && chosen === null && hasAntigravity
      ? pickRecommendedPromptSuggestionModel(config)
      : null;
  const antigravityAutomaticFooter =
    supportsServerSettings && enabled && chosen === null && hasAntigravity
      ? recommended
        ? gt`Official T3 Code servers skip Antigravity suggestions under Automatic + Match conversation. Tap above to save a fast suggestion model on this computer, or keep Client-side AI fallback on.`
        : gt`Official T3 Code servers skip Antigravity suggestions under Automatic + Match conversation. Connect a fast provider such as Codex or Claude on this computer to enable suggestions.`
      : undefined;
  const fallbackStatusNote = clientFallbackEnabled
    ? canOperateTerminalDenied
      ? gt`Client-side AI fallback needs terminal permission on this computer.`
      : config && !hasClientCliCandidate && !(antigravityAutomaticFooter && !recommended)
        ? gt`Client-side AI fallback requires an authenticated Claude or Codex CLI on this computer.`
        : undefined
    : undefined;
  const footer =
    antigravityAutomaticFooter && fallbackStatusNote
      ? `${antigravityAutomaticFooter} ${fallbackStatusNote}`
      : (antigravityAutomaticFooter ?? fallbackStatusNote);
  const title = props.showComputerInTitle
    ? gt`Prompt suggestions · ${{ computer: props.label }}`
    : gt`Prompt suggestions`;

  return (
    <SettingsSection title={title} footer={footer}>
      {supportsServerSettings && config ? (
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
      ) : null}
      {props.showLanguageRow ? (
        <>
          <SettingsRow
            icon="globe"
            label={gt`Suggestion language`}
            value={formatSuggestionLanguageLabel(preference, gt)}
            target="SettingsPromptSuggestionLanguage"
            disabled={!preferencesReady}
          />
          <SettingsSwitchRow
            icon="bolt.circle"
            label={gt`Client-side AI fallback`}
            subtitle={gt`Generate real AI suggestions on mobile when the connected server does not send one (such as Antigravity on official T3 Code servers).`}
            value={clientFallbackEnabled}
            disabled={!fallbackReady}
            onValueChange={setClientFallbackEnabled}
          />
        </>
      ) : null}
      {supportsServerSettings && enabled ? (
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
      {recommended && canUpdate ? (
        <ListActionRow
          icon="bolt.circle"
          label={gt`Use recommended fast model`}
          description={`${recommended.providerLabel} · ${recommended.label}`}
          onPress={() => {
            void updateSettings({
              environmentId,
              input: { patch: { promptSuggestionModelSelection: recommended.selection } },
            });
          }}
        />
      ) : null}
    </SettingsSection>
  );
}
