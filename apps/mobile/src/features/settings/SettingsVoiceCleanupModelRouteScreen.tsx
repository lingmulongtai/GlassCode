import { LegendList } from "@legendapp/list/react-native";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Platform, View } from "react-native";

import { EmptyState } from "../../components/ui/EmptyState";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { cn } from "../../lib/cn";
import { buildModelOptions } from "../../lib/modelOptions";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useEnvironmentServerConfig } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { PullRequestSearchSheet } from "../pull-requests/PullRequestSearchSheet";

const sameModel = (left: ModelSelection | null | undefined, right: ModelSelection | null) =>
  left != null &&
  right !== null &&
  left.instanceId === right.instanceId &&
  left.model === right.model;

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
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? models.filter((option) =>
        `${option.label} ${option.providerLabel}`.toLowerCase().includes(needle),
      )
    : models;
  const defaultLabel = models.find((option) => sameModel(textGeneration, option.selection))?.label;

  const choose = (selection: ModelSelection | null) => {
    void updateSettings({
      environmentId: route.params.environmentId,
      input: { patch: { speechPostProcessingModelSelection: selection } },
    });
    navigation.goBack();
  };

  return (
    <PullRequestSearchSheet
      title={gt("Cleanup model")}
      placeholder={gt("Search models")}
      closeAccessibilityLabel={gt("Close cleanup models")}
      clearAccessibilityLabel={gt("Clear search")}
      query={query}
      onQueryChange={setQuery}
    >
      {({ paddingBottom }) => (
        <LegendList
          renderScrollComponent={NativeScrollView}
          data={visible}
          keyExtractor={(option) => option.key}
          extraData={chosen}
          estimatedItemSize={64}
          recycleItems
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom, paddingTop: 12 }}
          ListHeaderComponent={
            !needle ? (
              <View className="pb-3">
                <ListSection
                  footer={gt(
                    "Pick a model with quota left; cleanup fails while the chosen model is rate limited.",
                  )}
                >
                  <ListChoiceRow
                    label={gt("Same as text generation")}
                    {...(defaultLabel ? { description: defaultLabel } : {})}
                    selected={chosen === null}
                    onPress={() => choose(null)}
                  />
                </ListSection>
              </View>
            ) : undefined
          }
          renderItem={({ item, index }) => (
            <View
              className={cn(
                "overflow-hidden",
                Platform.OS === "android" && "bg-grouped-card",
                index === 0 && "rounded-t-2xl",
                index === visible.length - 1 && "rounded-b-2xl",
              )}
            >
              <ListChoiceRow
                label={item.label}
                description={item.providerLabel}
                selected={sameModel(chosen, item.selection)}
                separated={index > 0}
                onPress={() => choose(item.selection)}
              />
            </View>
          )}
          ListEmptyComponent={
            <EmptyState
              title={needle ? gt("No models match") : gt("No available models")}
              detail={
                needle
                  ? gt("Try another model or provider name.")
                  : gt("Connect a provider on this environment first.")
              }
            />
          }
        />
      )}
    </PullRequestSearchSheet>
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
      sameModel(effective, option.selection),
    )?.label ?? effective.model;
  return (
    <ListRow
      label={gt("Cleanup model")}
      description={label}
      onPress={() =>
        navigation.navigate("SettingsVoiceCleanupModel", { environmentId: props.environmentId })
      }
    />
  );
}
