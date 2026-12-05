import { T, useGT, Var } from "gt-react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { LegendList } from "@legendapp/list/react-native";
import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, EnvironmentSpeechModel, SpeechAcceleration } from "@t3tools/contracts";
import { recommendSpeechModels, type SpeechRecommendationRole } from "@t3tools/shared/speech";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Platform, ScrollView as SheetScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { cn } from "../../lib/cn";
import { useEnvironments } from "../../state/environments";
import { voiceSpeechBenchmarksAtom } from "../voice-input/voiceDestination";
import { voiceSpeechLanguageAtom } from "../voice-input/VoiceInputProvider";
import { PullRequestSearchSheet } from "../pull-requests/PullRequestSearchSheet";
import { useVoiceModels, VoiceModelRow } from "./VoiceModelSection";

const RECOMMENDATION_RANK: Readonly<Record<SpeechRecommendationRole, number>> = {
  recommended: 0,
  faster: 1,
  accurate: 2,
};

export function orderVoiceModelsByRecommendation<T extends Pick<EnvironmentSpeechModel, "id">>(
  models: readonly T[],
  recommendations: ReadonlyMap<string, SpeechRecommendationRole>,
): T[] {
  if (recommendations.size === 0) return [...models];
  return models
    .map((model, index) => ({
      model,
      index,
      rank: recommendations.has(model.id) ? RECOMMENDATION_RANK[recommendations.get(model.id)!] : 3,
    }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map(({ model }) => model);
}

export function SettingsVoiceModelsRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const label =
    environments.find((environment) => environment.environmentId === route.params.environmentId)
      ?.label ?? gt("This environment");
  const voice = useVoiceModels(route.params.environmentId, label);
  const preferredSpeechLanguage = useAtomValue(voiceSpeechLanguageAtom);
  const benchmarks = new Map(
    (
      AsyncResult.getOrElse(
        useAtomValue(voiceSpeechBenchmarksAtom(route.params.environmentId)),
        () => null,
      )?.models ?? []
    ).map((model) => [model.id, model.benchmark]),
  );
  const language =
    preferredSpeechLanguage !== "auto"
      ? preferredSpeechLanguage
      : new Intl.DateTimeFormat().resolvedOptions().locale.split(/[-_]/, 1)[0]!.toLowerCase();
  const [query, setQuery] = useState("");
  const [hardwareSheetOpen, setHardwareSheetOpen] = useState(false);
  const needle = query.trim().toLowerCase();
  const benchmarkTier = voice.status?.supported ? voice.status.benchmarkTier : undefined;
  // Pin recommended picks to the top, then preserve catalog order so downloads never jump rows under a tap.
  const enrichedModels = voice.models.map((model) => {
    const benchmark = benchmarks.get(model.id);
    return benchmark ? { ...model, benchmark } : model;
  });
  const recommendations = recommendSpeechModels(enrichedModels, [language], benchmarkTier);
  const models = orderVoiceModelsByRecommendation(enrichedModels, recommendations).filter((model) =>
    `${model.name} ${model.description} ${model.languages.join(" ")}`
      .toLowerCase()
      .includes(needle),
  );
  const supportedStatus = voice.status?.supported ? voice.status : null;
  const accelerationLabel = (value: SpeechAcceleration) =>
    value === "auto"
      ? gt("Auto")
      : value === "cpu"
        ? gt("CPU")
        : (supportedStatus?.gpuDevices.find((device) => `gpu:${device.id}` === value)?.name ??
          gt("Selected GPU"));
  const hardwareChoices: ReadonlyArray<{
    readonly value: SpeechAcceleration;
    readonly label: string;
    readonly description?: string;
  }> = supportedStatus
    ? [
        {
          value: "auto",
          label: gt("Auto"),
          description: gt("Use the environment’s GPU when available."),
        },
        { value: "cpu", label: gt("CPU") },
        ...supportedStatus.gpuDevices.map((device) => ({
          value: `gpu:${device.id}` as SpeechAcceleration,
          label: device.name,
        })),
      ]
    : [];

  return (
    <>
      <PullRequestSearchSheet
        title={gt("Transcription models")}
        placeholder={gt("Search models or languages")}
        closeAccessibilityLabel={gt("Close transcription models")}
        clearAccessibilityLabel={gt("Clear model search")}
        query={query}
        onQueryChange={setQuery}
      >
        {({ paddingBottom }) => (
          <LegendList
            renderScrollComponent={NativeScrollView}
            data={models}
            keyExtractor={(model) => model.id}
            extraData={{ voice, language, benchmarkTier, recommendations, count: models.length }}
            estimatedItemSize={72}
            recycleItems
            className="flex-1"
            contentInsetAdjustmentBehavior="automatic"
            automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom }}
            ListHeaderComponent={
              !voice.canManage || supportedStatus ? (
                <View className="gap-3 pb-3">
                  {!voice.canManage ? (
                    <Text className="text-xs text-foreground-muted">
                      <T>
                        This connection can’t change settings on <Var>{label}</Var>.
                      </T>
                    </Text>
                  ) : null}
                  {supportedStatus ? (
                    <ListSection>
                      <ListRow
                        icon="bolt.circle"
                        label={gt("Hardware")}
                        description={
                          Platform.OS === "android"
                            ? accelerationLabel(supportedStatus.acceleration)
                            : undefined
                        }
                        detail={
                          Platform.OS === "android"
                            ? undefined
                            : accelerationLabel(supportedStatus.acceleration)
                        }
                        disabled={!voice.canManage || voice.busy || voice.downloading}
                        onPress={() => setHardwareSheetOpen(true)}
                      />
                    </ListSection>
                  ) : null}
                </View>
              ) : undefined
            }
            renderItem={({ item, index }) => (
              <View
                className={cn(
                  "overflow-hidden",
                  index === 0 && "rounded-t-2xl",
                  index === models.length - 1 && "rounded-b-2xl",
                )}
              >
                <VoiceModelRow
                  model={item}
                  voice={voice}
                  separated={index > 0}
                  language={language}
                  benchmarkTier={benchmarkTier}
                  recommendation={recommendations.get(item.id)}
                />
              </View>
            )}
            ListEmptyComponent={
              voice.loading ? (
                <AppActivityIndicator className="my-8" />
              ) : (
                <EmptyState
                  title={needle ? gt("No models match") : gt("No transcription models")}
                  detail={
                    needle
                      ? gt("Try another name or language.")
                      : gt("{environment} has no models to list.", { environment: label })
                  }
                  variant="plain"
                />
              )
            }
          />
        )}
      </PullRequestSearchSheet>
      {hardwareSheetOpen && supportedStatus ? (
        <Sheet title={gt("Hardware")} onClose={() => setHardwareSheetOpen(false)}>
          <SheetScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-4 px-5 pt-2 pb-8"
          >
            <ListSection footer={gt("Auto uses the environment’s GPU when it has one.")}>
              {hardwareChoices.map((choice, index) => (
                <ListChoiceRow
                  key={choice.value}
                  label={choice.label}
                  description={choice.description}
                  selected={supportedStatus.acceleration === choice.value}
                  separated={index > 0}
                  disabled={!voice.canManage || voice.busy || voice.downloading}
                  onPress={() => {
                    voice.setAcceleration(choice.value);
                    setHardwareSheetOpen(false);
                  }}
                />
              ))}
            </ListSection>
          </SheetScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
