import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { speechModelDownloadPercent, type SpeechRecommendationRole } from "@t3tools/shared/speech";
import { T, useGT, useLocale, Var } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Platform, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRow } from "../../components/ui/ListRow";
import { Progress } from "../../components/ui/Progress";
import { m } from "../../i18n/messages";
import { formatBytes } from "../../lib/formatBytes";
import {
  cancelOnDeviceSpeechModelDownload,
  downloadOnDeviceSpeechModel,
  listOnDeviceSpeechModels,
  removeOnDeviceSpeechModel,
  subscribeOnDeviceModelDownloadProgress,
  type OnDeviceSpeechModelStatus,
} from "../../native/onDeviceSpeechModels";
import { appAtomRegistry } from "../../state/atom-registry";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  getOnDeviceSpeechModel,
  ON_DEVICE_SPEECH_MODELS,
  type OnDeviceSpeechModel,
} from "../voice-input/onDeviceSpeechModels";
import {
  deviceSpeechModelIdAtom,
  onDeviceSpeechModelsRevisionAtom,
} from "../voice-input/VoiceInputProvider";
import {
  formatSystemSpeechDetailLine,
  formatSystemSpeechModeLabel,
  useSystemSpeechDiagnostics,
} from "../voice-input/useSystemSpeechDiagnostics";
import { setVoiceBackgroundWorkActive } from "../voice-input/voiceBackgroundState";
import { SettingsSection } from "./components/SettingsSection";

const activeDownloads = new Map<string, Promise<void>>();

function initialStatusMap(): ReadonlyMap<string, OnDeviceSpeechModelStatus> {
  return new Map(
    ON_DEVICE_SPEECH_MODELS.map((model) => [
      model.id,
      { id: model.id, state: "downloadable" as const, downloaded: 0 },
    ]),
  );
}

function isCancelledError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === "cancelled"
  );
}

function languageLabel(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

function bumpDeviceModelsRevision(): void {
  appAtomRegistry.set(
    onDeviceSpeechModelsRevisionAtom,
    appAtomRegistry.get(onDeviceSpeechModelsRevisionAtom) + 1,
  );
}

function startDownloadInBackground(
  model: OnDeviceSpeechModel,
  errorTitle: string,
  onSettled: () => void,
): void {
  if (activeDownloads.has(model.id)) return;
  setVoiceBackgroundWorkActive("speech-model", true);
  const task = downloadOnDeviceSpeechModel(model)
    .then(async () => {
      bumpDeviceModelsRevision();
      await runAtomCommand(
        appAtomRegistry,
        saveMobilePreferences,
        { deviceSpeechModelId: model.id },
        { label: saveMobilePreferences.label, reportFailure: true, reportDefect: true },
      );
    })
    .catch((error: unknown) => {
      bumpDeviceModelsRevision();
      if (isCancelledError(error)) return;
      const detail = error instanceof Error ? error.message : String(error);
      Dialog.alert(errorTitle, detail);
    })
    .finally(() => {
      activeDownloads.delete(model.id);
      setVoiceBackgroundWorkActive("speech-model", activeDownloads.size > 0);
      onSettled();
    });
  activeDownloads.set(model.id, task);
}

export function useDeviceVoiceModels() {
  const gt = useGT();
  const selectedId = useAtomValue(deviceSpeechModelIdAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [statuses, setStatuses] = useState<ReadonlyMap<string, OnDeviceSpeechModelStatus>>(() =>
    initialStatusMap(),
  );
  const [loaded, setLoaded] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronizes model statuses and download progress events from the Android native module.
  useEffect(() => {
    let active = true;
    const syncStatuses = () => {
      void listOnDeviceSpeechModels(ON_DEVICE_SPEECH_MODELS)
        .then((list) => {
          if (!active) return;
          const next = new Map(initialStatusMap());
          for (const item of list) {
            next.set(item.id, item);
          }
          setStatuses(next);
          setLoaded(true);
        })
        .catch(() => {
          if (active) setLoaded(true);
        });
    };

    syncStatuses();
    const unsubscribeRevision = appAtomRegistry.subscribe(
      onDeviceSpeechModelsRevisionAtom,
      syncStatuses,
    );
    const subscription = subscribeOnDeviceModelDownloadProgress((event) => {
      if (!active) return;
      setStatuses((current) => {
        const next = new Map(current);
        next.set(event.modelId, {
          id: event.modelId,
          state: event.state,
          downloaded: event.downloaded,
        });
        return next;
      });
      if (event.state === "installed" || event.state === "downloadable") {
        syncStatuses();
      }
    });

    return () => {
      active = false;
      unsubscribeRevision();
      subscription.remove();
    };
  }, []);

  const statusFor = (modelId: string): OnDeviceSpeechModelStatus =>
    statuses.get(modelId) ?? { id: modelId, state: "downloadable", downloaded: 0 };

  const selectedModel = getOnDeviceSpeechModel(selectedId);
  const downloadingModels = ON_DEVICE_SPEECH_MODELS.filter((model) => {
    const state = statusFor(model.id).state;
    return state === "downloading" || state === "verifying";
  });
  const installedModels = ON_DEVICE_SPEECH_MODELS.filter(
    (model) => statusFor(model.id).state === "installed",
  );

  const selectSystem = () => {
    void savePreferences({ deviceSpeechModelId: null });
  };

  const selectModel = (model: OnDeviceSpeechModel) => {
    void savePreferences({ deviceSpeechModelId: model.id });
  };

  const startDownload = (model: OnDeviceSpeechModel) => {
    startDownloadInBackground(
      model,
      gt("Couldn’t download speech model"),
      bumpDeviceModelsRevision,
    );
  };

  const cancelDownload = (model: OnDeviceSpeechModel) => {
    void cancelOnDeviceSpeechModelDownload(model).finally(bumpDeviceModelsRevision);
  };

  const confirmRemove = (model: OnDeviceSpeechModel) => {
    Dialog.confirm({
      title: gt("Remove {name}?", { name: model.name }),
      message: gt("Frees {size} of storage on this phone. You can download it again later.", {
        size: formatBytes(model.size),
      }),
      confirmText: gt("Remove"),
      destructive: true,
      onConfirm: () => {
        void removeOnDeviceSpeechModel(model)
          .then(async () => {
            if (appAtomRegistry.get(deviceSpeechModelIdAtom) === model.id) {
              await savePreferences({ deviceSpeechModelId: null });
            }
            bumpDeviceModelsRevision();
          })
          .catch((error: unknown) => {
            const detail = error instanceof Error ? error.message : String(error);
            Dialog.alert(gt("Couldn’t remove speech model"), detail);
          });
      },
    });
  };

  return {
    loaded,
    models: ON_DEVICE_SPEECH_MODELS,
    statuses,
    statusFor,
    selectedId,
    selectedModel,
    downloadingModels,
    installedModels,
    selectSystem,
    selectModel,
    startDownload,
    cancelDownload,
    confirmRemove,
  };
}

function RecommendationBadge(props: { readonly role: SpeechRecommendationRole }) {
  const gt = useGT();
  const label =
    props.role === "recommended"
      ? gt("Recommended")
      : props.role === "faster"
        ? gt("Faster")
        : gt("Most accurate");
  return (
    <View
      className={
        props.role === "recommended"
          ? "self-start rounded-full bg-primary/14 px-2 py-0.5"
          : "self-start rounded-full bg-subtle-strong px-2 py-0.5"
      }
    >
      <Text
        textRole="caption"
        className={
          props.role === "recommended"
            ? "font-t3-medium text-primary-text"
            : "font-t3-medium text-foreground-secondary"
        }
      >
        {label}
      </Text>
    </View>
  );
}

function ModelStats(props: { readonly model: OnDeviceSpeechModel; readonly language: string }) {
  const gt = useGT();
  const locale = useLocale();
  const accuracy = props.model.benchmark.accuracy[props.language];
  const speedSeconds = props.model.benchmark.secondsPer30s.cpu;
  const parts: ReadonlyArray<readonly [string, ReactNode]> = [
    ...(accuracy
      ? ([
          [
            "accuracy",
            <T key="accuracy">
              <Var>{languageLabel(props.language, locale)}</Var>{" "}
              <Text className="font-t3-medium text-foreground">
                <Var>{accuracy.grade}</Var>
              </Text>{" "}
              (<Var>{Math.round(accuracy.errorPercent)}</Var>% error)
            </T>,
          ],
        ] as const)
      : []),
    ...(typeof speedSeconds === "number" && Number.isFinite(speedSeconds)
      ? ([
          [
            "speed",
            gt("~{seconds}s / 30s audio", {
              seconds: Math.max(0.1, speedSeconds).toFixed(1),
            }),
          ],
        ] as const)
      : []),
    [
      "languages",
      gt("{count, plural, one {# language} other {# languages}}", {
        count: props.model.languages.length,
      }),
    ],
    ["size", formatBytes(props.model.size)],
  ];

  return (
    <Text textRole="caption" className="text-foreground-muted">
      {parts.map(([key, content], index) => (
        <Text key={key} textRole="caption" className="text-foreground-muted">
          {index > 0 ? " · " : null}
          {content}
        </Text>
      ))}
    </Text>
  );
}

export function DeviceVoiceModelRow(props: {
  readonly model: OnDeviceSpeechModel;
  readonly status: OnDeviceSpeechModelStatus;
  readonly selected: boolean;
  readonly separated?: boolean;
  readonly language: string;
  readonly recommendation?: SpeechRecommendationRole;
  readonly onSelect: () => void;
  readonly onDownload: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const { model, status } = props;
  const isDownloading = status.state === "downloading";
  const isVerifying = status.state === "verifying";
  const isInstalled = status.state === "installed";
  const percent = speechModelDownloadPercent(status.downloaded, model.size);

  const detail = isVerifying
    ? gt("Verifying...")
    : isDownloading
      ? gt("{percent}%", { percent })
      : undefined;

  const leading = isInstalled ? (
    <SymbolView
      name="checkmark.circle.fill"
      size={20}
      tintColorClassName="accent-primary-text"
      type="monochrome"
    />
  ) : isDownloading || isVerifying ? (
    <SymbolView
      name="xmark.circle.fill"
      size={20}
      tintColorClassName="accent-icon"
      type="monochrome"
    />
  ) : (
    <SymbolView
      name="arrow.down.circle"
      size={20}
      tintColorClassName="accent-icon"
      type="monochrome"
    />
  );

  const onPress = () => {
    if (isDownloading || isVerifying) {
      props.onCancel();
      return;
    }
    if (isInstalled) {
      props.onSelect();
      return;
    }
    props.onDownload();
  };

  return (
    <ListChoiceRow
      label={detail ? `${model.name} · ${detail}` : model.name}
      leading={leading}
      description={m(model.description)}
      selected={props.selected && isInstalled}
      separated={props.separated}
      onPress={onPress}
      meta={
        <View className="mt-1 gap-1.5">
          {props.recommendation ? <RecommendationBadge role={props.recommendation} /> : null}
          <ModelStats model={model} language={props.language} />
          {isDownloading || isVerifying ? (
            <View className="gap-1.5 pt-1">
              <Progress
                percent={isVerifying ? undefined : percent}
                label={gt("Downloading {name}", { name: model.name })}
              />
              <Text textRole="caption" className="text-foreground-muted">
                {isVerifying
                  ? gt("Verifying checksum · Tap to cancel")
                  : gt("{downloaded} of {total} · Tap to cancel", {
                      downloaded: formatBytes(status.downloaded),
                      total: formatBytes(model.size),
                    })}
              </Text>
            </View>
          ) : null}
        </View>
      }
    />
  );
}

export function DeviceMethodSection() {
  const gt = useGT();
  const navigation = useNavigation();
  const {
    statusFor,
    selectedModel,
    downloadingModels,
    installedModels,
    startDownload,
    cancelDownload,
    confirmRemove,
  } = useDeviceVoiceModels();
  const speechDiagnostics = useSystemSpeechDiagnostics();

  const selectedStatus = selectedModel ? statusFor(selectedModel.id) : undefined;

  const modelDetail = selectedModel ? selectedModel.name : gt("System default");
  const modelDescription = selectedModel
    ? selectedStatus?.state === "installed"
      ? gt("Offline GGUF · {size}", { size: formatBytes(selectedModel.size) })
      : selectedStatus?.state === "verifying"
        ? gt("Verifying downloaded model...")
        : selectedStatus?.state === "downloading"
          ? gt("Downloading ({percent}%)", {
              percent: speechModelDownloadPercent(selectedStatus.downloaded, selectedModel.size),
            })
          : gt("Model not downloaded ({size})", { size: formatBytes(selectedModel.size) })
    : gt("Uses built-in speech recognition, or pick an offline GGUF model");

  return (
    <SettingsSection
      title={gt("Speech recognition")}
      footer={
        selectedModel
          ? gt(
              "Offline models run locally on this phone’s CPU and need no internet once downloaded.",
            )
          : gt(
              "Download an on-device model such as Cohere Transcribe 2 Nano for offline dictation.",
            )
      }
    >
      <ListRow
        icon="brain"
        label={gt("Model")}
        description={modelDescription}
        detail={modelDetail}
        onPress={() => navigation.navigate("SettingsDeviceVoiceModels")}
      />
      {Platform.OS === "android" && (speechDiagnostics.loading || speechDiagnostics.diagnostics) ? (
        <View className="flex-row items-center gap-3.5 border-t border-border-subtle px-4 py-3">
          <SymbolView
            name="waveform"
            size={20}
            tintColorClassName="accent-icon"
            type="monochrome"
            weight="regular"
          />
          <View className="min-w-0 flex-1">
            <Text textRole="body" className="text-foreground">
              {gt("System speech engine")}
            </Text>
            <Text textRole="caption" className="text-foreground-muted">
              {speechDiagnostics.loading
                ? gt("Checking…")
                : speechDiagnostics.diagnostics
                  ? formatSystemSpeechDetailLine(speechDiagnostics.diagnostics)
                  : ""}
            </Text>
          </View>
          {speechDiagnostics.diagnostics ? (
            <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
              {formatSystemSpeechModeLabel(speechDiagnostics.diagnostics)}
            </Text>
          ) : null}
        </View>
      ) : null}
      {selectedModel && selectedStatus?.state === "downloadable" ? (
        <View className="border-t border-border-subtle">
          <ListActionRow
            icon="arrow.down.circle"
            label={gt("Download {name}", { name: selectedModel.name })}
            description={formatBytes(selectedModel.size)}
            onPress={() => startDownload(selectedModel)}
          />
        </View>
      ) : null}
      {downloadingModels.map((downloadingModel) => {
        const downloadingStatus = statusFor(downloadingModel.id);
        const downloadingPercent = speechModelDownloadPercent(
          downloadingStatus.downloaded,
          downloadingModel.size,
        );
        return (
          <View key={downloadingModel.id} className="border-t border-border-subtle">
            <View className="gap-2 px-4 pt-3 pb-2">
              <Text textRole="footnote" className="text-foreground-muted">
                {downloadingStatus.state === "verifying"
                  ? gt("Verifying {name}...", { name: downloadingModel.name })
                  : gt("Downloading {name} · {percent}%", {
                      name: downloadingModel.name,
                      percent: downloadingPercent,
                    })}
              </Text>
              <Progress
                percent={downloadingStatus.state === "verifying" ? undefined : downloadingPercent}
                label={gt("Downloading {name}", { name: downloadingModel.name })}
              />
            </View>
            <ListActionRow
              icon="xmark.circle.fill"
              label={
                downloadingModels.length > 1
                  ? gt("Cancel {name} download", { name: downloadingModel.name })
                  : gt("Cancel download")
              }
              onPress={() => cancelDownload(downloadingModel)}
            />
          </View>
        );
      })}
      {installedModels.map((installed) => (
        <View key={installed.id} className="border-t border-border-subtle">
          <ListActionRow
            tone="danger"
            icon="trash"
            label={
              installedModels.length > 1
                ? gt("Remove {name}", { name: installed.name })
                : gt("Remove downloaded model")
            }
            description={formatBytes(installed.size)}
            onPress={() => confirmRemove(installed)}
          />
        </View>
      ))}
    </SettingsSection>
  );
}
