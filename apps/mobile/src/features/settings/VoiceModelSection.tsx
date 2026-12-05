import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useLocale, Var } from "gt-react-native";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  cancelEnvironmentSpeechModelDownload,
  installEnvironmentSpeechModel,
  removeEnvironmentSpeechModel,
  selectEnvironmentSpeechModel,
  updateEnvironmentSpeechAcceleration,
} from "@t3tools/client-runtime/voice-input";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type EnvironmentSpeechModel,
  type SpeechAcceleration,
  type SpeechBenchmarkTier,
} from "@t3tools/contracts";
import { speechModelDownloadPercent, type SpeechRecommendationRole } from "@t3tools/shared/speech";
import { AsyncResult } from "effect/reactivity";
import { type ReactNode, useEffect, useState } from "react";
import { Platform, Pressable, Text as NativeText, View } from "react-native";
import { m } from "../../i18n/messages";

import { cn } from "../../lib/cn";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRow } from "../../components/ui/ListRow";
import { Progress } from "../../components/ui/Progress";
import { formatBytes } from "../../lib/formatBytes";
import { useEnvironmentScope } from "../../state/session";
import {
  runSpeech,
  voiceConnectionAtom,
  voiceSpeechModelsAtom,
  voiceSpeechStatusAtom,
} from "../voice-input/voiceDestination";

const isDownloading = (model: EnvironmentSpeechModel) =>
  model.state === "downloading" || model.state === "verifying";

export function useVoiceModels(environmentId: EnvironmentId, label: string) {
  const gt = useGT();
  const connection = useAtomValue(voiceConnectionAtom(environmentId));
  const statusAtom = voiceSpeechStatusAtom(environmentId);
  const modelsAtom = voiceSpeechModelsAtom(environmentId);
  const status = AsyncResult.getOrElse(useAtomValue(statusAtom), () => null);
  const modelsResult = useAtomValue(modelsAtom);
  const refreshStatus = useAtomRefresh(statusAtom);
  const refreshModels = useAtomRefresh(modelsAtom);
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [requested, setRequested] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const models = AsyncResult.getOrElse(modelsResult, () => null)?.models ?? [];
  const downloading = requested !== null || models.some(isDownloading);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls the environment's download progress while one runs
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(refreshModels, 1_000);
    return () => clearInterval(timer);
  }, [downloading, refreshModels]);

  const run = async (title: string, work: () => Promise<unknown>, downloadId?: string) => {
    if (downloadId) setRequested(downloadId);
    else setBusy(true);
    try {
      await work();
    } catch (error) {
      Dialog.alert(
        title,
        error instanceof Error ? (errorDisplayMessage(error, m) ?? error.message) : String(error),
      );
    }
    if (downloadId) setRequested(null);
    else setBusy(false);
    refreshModels();
    refreshStatus();
  };
  const ready = connection !== null && status?.supported === true;
  return {
    connection,
    status,
    models,
    loading: modelsResult._tag === "Initial",
    canManage,
    requested,
    busy,
    downloading,
    label,
    download: (model: EnvironmentSpeechModel) => {
      if (!ready) return;
      Dialog.confirm({
        title: gt("Download {model}?", { model: model.name }),
        message: gt("{environment} will download {size} and use it as its transcription model.", {
          environment: label,
          size: formatBytes(model.size),
        }),
        confirmText: gt("Download", { $context: "verb" }),
        onConfirm: () =>
          void run(
            gt("Could not download the model"),
            () => runSpeech(installEnvironmentSpeechModel(connection, model.id)),
            model.id,
          ),
      });
    },
    select: (model: EnvironmentSpeechModel) => {
      if (!ready || model.active) return;
      void run(gt("Could not select the model"), () =>
        runSpeech(selectEnvironmentSpeechModel(connection, model.id)),
      );
    },
    cancel: (model: EnvironmentSpeechModel) => {
      if (!ready) return;
      void run(gt("Could not cancel the download"), () =>
        runSpeech(cancelEnvironmentSpeechModelDownload(connection, model.id)),
      );
    },
    remove: (model: EnvironmentSpeechModel) => {
      if (!ready) return;
      Dialog.confirm({
        title: gt("Delete {model}?", { model: model.name }),
        message: gt(
          "Remove {model} ({size}) from {environment}. You can download it again later.",
          {
            model: model.name,
            size: formatBytes(model.size),
            environment: label,
          },
        ),
        confirmText: gt("Delete", { $context: "verb" }),
        destructive: true,
        onConfirm: () =>
          void run(gt("Could not delete the model"), () =>
            runSpeech(removeEnvironmentSpeechModel(connection, model.id)),
          ),
      });
    },
    setAcceleration: (acceleration: SpeechAcceleration) => {
      if (!ready) return;
      void run(gt("Could not change transcription hardware"), () =>
        runSpeech(updateEnvironmentSpeechAcceleration(connection, acceleration)),
      );
    },
  };
}

export type VoiceModels = ReturnType<typeof useVoiceModels>;

const languageNames = new Map<string, Intl.DisplayNames>();
function languageLabel(code: string, locale: string) {
  if (typeof Intl.DisplayNames !== "function") return code.toUpperCase();
  let names = languageNames.get(locale);
  if (!names)
    languageNames.set(locale, (names = new Intl.DisplayNames([locale], { type: "language" })));
  return names.of(code) ?? code.toUpperCase();
}

function RecommendationBadge(props: { readonly role: SpeechRecommendationRole }) {
  const gt = useGT();
  const label =
    props.role === "recommended"
      ? gt("Recommended")
      : props.role === "faster"
        ? gt("Faster")
        : gt("More accurate");
  return (
    <View className="self-start">
      <View
        className={cn(
          "rounded-full px-2 py-0.5",
          props.role === "recommended" ? "bg-primary/15" : "bg-subtle",
        )}
      >
        <Text
          textRole="caption"
          className={cn(
            "font-t3-medium",
            props.role === "recommended" ? "text-primary-text" : "text-foreground-muted",
          )}
        >
          {label}
        </Text>
      </View>
    </View>
  );
}

export function resolveModelSpeedSeconds(
  model: EnvironmentSpeechModel,
  benchmarkTier: SpeechBenchmarkTier | undefined,
): number | null {
  const speeds = model.benchmark?.secondsPer30s;
  if (!speeds) return null;
  if (benchmarkTier === "cpu") return speeds.cpu ?? null;
  if (benchmarkTier === "accelerated") return speeds.accelerated;
  return speeds.accelerated ?? speeds.cpu ?? null;
}

function ModelStats(props: {
  readonly model: EnvironmentSpeechModel;
  readonly language: string;
  readonly benchmarkTier: SpeechBenchmarkTier | undefined;
}) {
  const { model, language, benchmarkTier } = props;
  const locale = useLocale();
  const data = model.benchmark;
  const code = !data
    ? undefined
    : data.accuracy[language]
      ? language
      : (model.languages.find((candidate) => data.accuracy[candidate]) ?? model.languages[0]);
  const score = code ? data?.accuracy[code] : undefined;
  const speedSeconds = resolveModelSpeedSeconds(model, benchmarkTier);
  const parts: ReadonlyArray<readonly [string, ReactNode]> = [
    ...(code && score
      ? ([
          [
            "score",
            <T key="score">
              <Var>{languageLabel(code, locale)}</Var>{" "}
              <Text className="font-t3-medium text-foreground">
                <Var>{score.grade}</Var>
              </Text>{" "}
              (<Var>{score.errorPercent}</Var>% error)
            </T>,
          ],
        ] as const)
      : []),
    ...(speedSeconds !== null
      ? ([
          [
            "speed",
            <>
              <Text className="font-t3-medium text-foreground">
                {Number(speedSeconds.toFixed(2))} s
              </Text>{" "}
              / 30 s
            </>,
          ],
        ] as const)
      : []),
    // A single-language model's score already names its language.
    ...(model.languages.length > 1
      ? ([
          [
            "languages",
            <>
              <SymbolView
                name="globe"
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
                weight="regular"
              />{" "}
              {model.languages.length}
            </>,
          ],
        ] as const)
      : score
        ? []
        : ([["languages", languageLabel(model.languages[0] ?? "", locale)]] as const)),
    ["size", formatBytes(model.size)],
  ];
  return (
    <Text textRole="footnote" className="text-foreground-muted tabular-nums">
      {parts.map(([key, part], index) => (
        // Plain Text inherits the muted footnote style; AppText would reset it.
        <NativeText key={key}>
          {index > 0 ? " · " : null}
          {part}
        </NativeText>
      ))}
    </Text>
  );
}

function DownloadedGlyph() {
  return (
    <View className="size-6">
      <SymbolView
        name="tray.and.arrow.down"
        size={Platform.OS === "android" ? 24 : 22}
        tintColorClassName="accent-icon"
        type="monochrome"
        weight="regular"
      />
      <View className="absolute -right-1.5 -bottom-1 size-3.5 items-center justify-center rounded-full bg-primary ring-2 ring-grouped-card">
        <SymbolView
          name="checkmark"
          size={9}
          tintColorClassName="accent-primary-foreground"
          type="monochrome"
          weight="bold"
        />
      </View>
    </View>
  );
}

export function VoiceModelRow(props: {
  readonly model: EnvironmentSpeechModel;
  readonly voice: VoiceModels;
  readonly separated: boolean;
  /** The language whose benchmark score to show, when the model has one. */
  readonly language: string;
  readonly benchmarkTier?: SpeechBenchmarkTier | undefined;
  readonly recommendation?: SpeechRecommendationRole | undefined;
}) {
  const gt = useGT();
  const { model, voice, separated } = props;
  const benchmarkTier =
    props.benchmarkTier ?? (voice.status?.supported ? voice.status.benchmarkTier : undefined);
  const meta = (
    <View className="gap-1">
      {props.recommendation ? <RecommendationBadge role={props.recommendation} /> : null}
      <ModelStats model={model} language={props.language} benchmarkTier={benchmarkTier} />
    </View>
  );
  if (model.state === "installed")
    return (
      <View
        className={cn(
          "flex-row items-center",
          Platform.OS === "android" ? "bg-transparent" : "bg-grouped-card",
          separated && "border-t border-border-subtle",
        )}
      >
        <View className="min-w-0 flex-1">
          <ListChoiceRow
            leading={<DownloadedGlyph />}
            label={model.name}
            description={model.description}
            meta={meta}
            selected={model.active}
            disabled={!voice.canManage || voice.busy || voice.downloading}
            onPress={() => voice.select(model)}
          />
        </View>
        {voice.canManage ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Delete {model}", { model: model.name })}
            accessibilityState={{ disabled: voice.busy || voice.downloading }}
            disabled={voice.busy || voice.downloading}
            className={cn(
              "size-[44px] shrink-0 items-center justify-center pr-2 active:opacity-70",
              (voice.busy || voice.downloading) && "opacity-45",
            )}
            onPress={() => voice.remove(model)}
          >
            <SymbolView
              name="trash"
              size={18}
              tintColorClassName="accent-danger-foreground"
              type="monochrome"
              weight="regular"
            />
          </Pressable>
        ) : null}
      </View>
    );
  const percent =
    model.downloaded === undefined
      ? undefined
      : speechModelDownloadPercent(model.downloaded, model.size);
  if (isDownloading(model) || voice.requested === model.id)
    return (
      <View className={separated ? "border-t border-border-subtle" : ""}>
        <ListActionRow
          icon="xmark"
          label={model.name}
          description={
            model.state === "verifying"
              ? gt("Verifying download…")
              : gt("{percent}% downloaded · Tap to cancel", {
                  percent: percent ?? 0,
                })
          }
          disabled={!voice.canManage || voice.busy}
          onPress={() => voice.cancel(model)}
        />
        <Progress
          className={cn(
            "px-4 pb-3",
            Platform.OS === "android" ? "bg-transparent" : "bg-grouped-card",
          )}
          percent={model.state === "verifying" ? undefined : percent}
          label={gt("{model} download progress", { model: model.name })}
        />
      </View>
    );
  return (
    <View className={separated ? "border-t border-border-subtle" : ""}>
      <ListActionRow
        icon="tray.and.arrow.down"
        label={model.name}
        description={model.description}
        meta={meta}
        disabled={!voice.canManage || voice.busy || voice.downloading}
        onPress={() => voice.download(model)}
      />
    </View>
  );
}

/** The environment's local-model method: chosen by its mark, opens the model list. */
export function LocalModelChoice(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const voice = useVoiceModels(props.environmentId, props.label);
  const { status } = voice;
  const open = () =>
    navigation.navigate("SettingsVoiceModels", { environmentId: props.environmentId });
  if (!voice.connection || !status || !status.supported)
    return (
      <ListChoiceRow
        label={gt("Local model")}
        description={
          !voice.connection
            ? gt("Not available on this environment")
            : status?.supported === false
              ? status.reason
              : gt("Checking…")
        }
        selected={props.selected}
        disabled
        onPress={() => {}}
      />
    );

  const active = status.state === "missing-model" ? null : status;
  const pending = voice.models.find(isDownloading);
  return (
    <ListRow
      label={active?.model ?? gt("Local model")}
      description={
        pending
          ? pending.state === "verifying"
            ? gt("Verifying {model}…", { model: pending.name })
            : gt("Downloading {model} · {percent}%", {
                model: pending.name,
                percent: speechModelDownloadPercent(pending.downloaded ?? 0, pending.size),
              })
          : active
            ? gt("Local model · {size}", { size: formatBytes(active.size) })
            : voice.canManage
              ? gt("No model installed · Choose one to download")
              : gt("No model installed · Add one using {product} on {environment}", {
                  product: "T3 Code",
                  environment: props.label,
                })
      }
      selected={props.selected}
      onPress={() => {
        if (!props.selected) props.onSelect();
        // Switching to an installed model needs no further step.
        if (props.selected || !active) open();
      }}
    />
  );
}
