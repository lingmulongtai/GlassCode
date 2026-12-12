import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { recommendSpeechModels } from "@t3tools/shared/speech";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { m } from "../../i18n/messages";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { PullRequestSearchSheet } from "../pull-requests/PullRequestSearchSheet";
import { voiceSpeechLanguageAtom } from "../voice-input/VoiceInputProvider";
import { DeviceVoiceModelRow, useDeviceVoiceModels } from "./DeviceVoiceModelSection";
import { orderVoiceModelsByRecommendation } from "./SettingsVoiceModelsRouteScreen";

function matchesLanguageQuery(
  languages: readonly string[],
  needle: string,
  locale: string,
): boolean {
  return languages.some((code) => {
    if (code.toLowerCase().includes(needle)) return true;
    try {
      const display = new Intl.DisplayNames([locale], { type: "language" }).of(code);
      return display ? display.toLowerCase().includes(needle) : false;
    } catch {
      return false;
    }
  });
}

export function SettingsDeviceVoiceModelsRouteScreen() {
  const gt = useGT();
  const locale = useLocale();
  const navigation = useNavigation();
  const preferredSpeechLanguage = useAtomValue(voiceSpeechLanguageAtom);
  const {
    loaded,
    models: allModels,
    statusFor,
    selectedId,
    selectSystem,
    selectModel,
    startDownload,
    cancelDownload,
  } = useDeviceVoiceModels();
  const [query, setQuery] = useState("");

  const language =
    preferredSpeechLanguage !== "auto"
      ? preferredSpeechLanguage
      : (locale.split(/[-_]/, 1)[0]?.toLowerCase() ?? "en");
  const recommendations = recommendSpeechModels(allModels, [language], "cpu");
  const ordered = orderVoiceModelsByRecommendation(allModels, recommendations);
  const needle = query.trim().toLowerCase();
  const models = needle
    ? ordered.filter(
        (model) =>
          model.name.toLowerCase().includes(needle) ||
          model.id.toLowerCase().includes(needle) ||
          m(model.description).toLowerCase().includes(needle) ||
          matchesLanguageQuery(model.languages, needle, locale),
      )
    : ordered;

  return (
    <PullRequestSearchSheet
      title={gt("On-device models")}
      placeholder={gt("Search models or languages")}
      closeAccessibilityLabel={gt("Close on-device models")}
      clearAccessibilityLabel={gt("Clear search")}
      query={query}
      onQueryChange={setQuery}
      glassBackdrop
    >
      {({ paddingBottom }) => (
        <NativeScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom, paddingTop: 12, gap: 12 }}
        >
          {!needle ? (
            <ListSection
              footer={gt(
                "Downloaded models run offline on CPU and don’t rely on Google voice services.",
              )}
            >
              <ListChoiceRow
                label={gt("System speech recognition")}
                description={gt("Uses built-in speech recognition with no model download")}
                selected={selectedId === null}
                onPress={() => {
                  selectSystem();
                  navigation.goBack();
                }}
              />
            </ListSection>
          ) : null}
          {models.length > 0 ? (
            <ListSection {...(needle ? {} : { title: gt("Offline GGUF models") })}>
              {models.map((item, index) => (
                <DeviceVoiceModelRow
                  key={item.id}
                  model={item}
                  status={statusFor(item.id)}
                  selected={selectedId === item.id}
                  separated={index > 0}
                  language={language}
                  recommendation={recommendations.get(item.id)}
                  onSelect={() => {
                    selectModel(item);
                    navigation.goBack();
                  }}
                  onDownload={() => startDownload(item)}
                  onCancel={() => cancelDownload(item)}
                />
              ))}
            </ListSection>
          ) : !loaded ? (
            <AppActivityIndicator className="my-8" />
          ) : (
            <EmptyState
              title={needle ? gt("No models match") : gt("No on-device models")}
              detail={
                needle
                  ? gt("Try another language or model name.")
                  : gt("No offline speech models are configured.")
              }
            />
          )}
        </NativeScrollView>
      )}
    </PullRequestSearchSheet>
  );
}
