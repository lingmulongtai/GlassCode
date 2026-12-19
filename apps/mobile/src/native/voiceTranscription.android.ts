import { requireOptionalNativeModule } from "expo";
import type { RecorderState, RecordingStatus } from "expo-audio";
import { msg } from "gt-react-native";
import { Platform } from "react-native";
import { effectiveSpeechLanguage } from "@t3tools/shared/speech";
import type { NativeVoiceRecorder } from "../features/voice-input/lazyVoiceRecorder";
import {
  getOnDeviceSpeechModel,
  onDeviceSpeechModelUrl,
} from "../features/voice-input/onDeviceSpeechModels";
import {
  DEFAULT_VOICE_SPEECH_LANGUAGE,
  voiceSpeechLanguageToBcp47,
  type VoiceSpeechLanguage,
} from "../features/voice-input/voicePreferences";
import { m } from "../i18n/messages";

import {
  VoiceTranscriptionError,
  throwIfVoiceTranscriptionAborted,
  type VoiceTranscriber,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";
import type {
  AndroidSystemSpeechMode,
  LocalVoiceTranscriberOptions,
  StartVoiceBackgroundSessionOptions,
  SystemSpeechDiagnostics,
  UpdateVoiceBackgroundSessionOptions,
  VoiceNotificationActionEvent,
} from "./voiceTranscription";

export type {
  AndroidSystemSpeechMode,
  LocalVoiceTranscriberOptions,
  StartVoiceBackgroundSessionOptions,
  SystemSpeechDiagnostics,
  UpdateVoiceBackgroundSessionOptions,
  VoiceBackgroundSessionPhase,
  VoiceNotificationAction,
  VoiceNotificationActionEvent,
} from "./voiceTranscription";

type PreparedGoogleTranscription = { readonly locale: string; readonly mode: number };
type PartialTranscriptEvent = { readonly id: number; readonly text: string };
type LocalModelStatus = {
  readonly id: string;
  readonly state: string;
  readonly downloaded: number;
};

type AndroidVoiceTranscriptionModule = {
  checkAvailability(language: string | null): Promise<boolean>;
  getSystemSpeechDiagnostics?(language: string | null): Promise<{
    readonly mode: string;
    readonly locale: string;
    readonly advancedStatus: string;
    readonly basicStatus: string;
    readonly cached: boolean;
  }>;
  prepare(id: number, language: string | null): Promise<PreparedGoogleTranscription>;
  transcribe(id: number, uri: string, locale: string, mode: number): Promise<string>;
  cancel(id: number): Promise<void>;
  readonly LiveVoiceRecorder?: new () => NativeVoiceRecorder<RecordingStatus, RecorderState>;
  startLive?(
    id: number,
    uri: string,
    locale: string,
    mode: number,
    previewOnly?: boolean,
  ): Promise<string>;
  addListener?: ((
    eventName: "onPartialTranscript",
    listener: (event: PartialTranscriptEvent) => void,
  ) => { remove(): void }) &
    ((
      eventName: "onVoiceNotificationAction",
      listener: (event: VoiceNotificationActionEvent) => void,
    ) => { remove(): void });
  startVoiceBackgroundSession?: (
    phase: string,
    title: string,
    subtitle: string | null,
    channelName: string,
    stopLabel: string | null,
  ) => Promise<boolean>;
  updateVoiceBackgroundSession?: (
    phase: string,
    title: string,
    subtitle: string | null,
  ) => Promise<void>;
  stopVoiceBackgroundSession?: () => Promise<void>;
  isLocalModelEngineSupported?: () => boolean;
  listLocalModels?: (
    specs: ReadonlyArray<{
      readonly id: string;
      readonly url: string;
      readonly filename: string;
      readonly size: number;
      readonly sha256: string;
    }>,
  ) => Promise<ReadonlyArray<LocalModelStatus>>;
  prepareLocalModel?: (
    id: number,
    filename: string,
    expectedSize: number,
    expectedSha256: string,
  ) => Promise<null>;
  transcribeLocalModel?: (
    id: number,
    uri: string,
    filename: string,
    expectedSize: number,
    expectedSha256: string,
    language: string | null,
    cleanStyle: boolean,
  ) => Promise<string>;
};

const native = requireOptionalNativeModule<AndroidVoiceTranscriptionModule>("T3VoiceTranscription");

const nativeErrorMessages: Readonly<Record<string, string>> = {
  unavailable: msg("On-device voice transcription is not available for this device language."),
  storage: msg("Not enough storage for on-device dictation. Free device storage and retry."),
  quota: msg("On-device speech quota reached. Let the device rest or charge it, then retry."),
  "no-speech": msg("No speech was detected. Speak again and retry dictation."),
  busy: msg("On-device speech is busy. Wait for it to finish, then retry dictation."),
  "needs-update": msg(
    "Update {platform} and its on-device speech services, then retry dictation.",
    { platform: "Android" },
  ),
  "download-failed": msg("Speech model download failed. Check your network connection and retry."),
  "audio-overflow": msg(
    "The speech engine could not process the complete recording. No text was added. Retry dictation.",
  ),
  "incomplete-audio": msg(
    "Speech recognition could not process the complete recording. No text was added. Retry dictation.",
  ),
};

let nextOperationId = 0;

function deviceLocaleLanguage(): string | undefined {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().locale.split(/[-_]/, 1)[0]?.toLowerCase();
  } catch {
    return undefined;
  }
}

export function createLiveVoiceRecorder() {
  return Number(Platform.Version) >= 31 && native?.LiveVoiceRecorder
    ? new native.LiveVoiceRecorder()
    : null;
}

export function isVoiceBackgroundSessionSupported(): boolean {
  return typeof native?.startVoiceBackgroundSession === "function";
}

export async function startVoiceBackgroundSession(
  options: StartVoiceBackgroundSessionOptions,
): Promise<boolean> {
  if (!native?.startVoiceBackgroundSession) return false;
  try {
    return Boolean(
      await native.startVoiceBackgroundSession(
        options.phase,
        options.title,
        options.subtitle ?? null,
        options.channelName,
        options.stopLabel ?? null,
      ),
    );
  } catch {
    return false;
  }
}

export async function updateVoiceBackgroundSession(
  options: UpdateVoiceBackgroundSessionOptions,
): Promise<void> {
  if (!native?.updateVoiceBackgroundSession) return;
  try {
    await native.updateVoiceBackgroundSession(
      options.phase,
      options.title,
      options.subtitle ?? null,
    );
  } catch {}
}

export async function stopVoiceBackgroundSession(): Promise<void> {
  if (!native?.stopVoiceBackgroundSession) return;
  try {
    await native.stopVoiceBackgroundSession();
  } catch {}
}

export function subscribeVoiceNotificationAction(
  listener: (event: VoiceNotificationActionEvent) => void,
): { remove(): void } {
  return (
    native?.addListener?.("onVoiceNotificationAction", (event) => {
      if (event.action === "stop" || event.action === "timeout") {
        listener(event);
      }
    }) ?? { remove() {} }
  );
}

function normalizeSystemSpeechMode(mode: string): AndroidSystemSpeechMode {
  switch (mode) {
    case "advanced":
    case "basic":
    case "unavailable":
    case "unsupported":
      return mode;
    default:
      return "unavailable";
  }
}

export async function getSystemSpeechDiagnostics(
  speechLanguage: VoiceSpeechLanguage = DEFAULT_VOICE_SPEECH_LANGUAGE,
): Promise<SystemSpeechDiagnostics | null> {
  if (!native?.getSystemSpeechDiagnostics) return null;
  const requestedLocale = voiceSpeechLanguageToBcp47(speechLanguage);
  try {
    const result = await native.getSystemSpeechDiagnostics(requestedLocale);
    return {
      mode: normalizeSystemSpeechMode(result.mode),
      locale: result.locale,
      advancedStatus: result.advancedStatus,
      basicStatus: result.basicStatus,
      cached: result.cached,
    };
  } catch {
    return null;
  }
}

export async function getLocalVoiceTranscriber(
  speechLanguage: VoiceSpeechLanguage = DEFAULT_VOICE_SPEECH_LANGUAGE,
  options?: LocalVoiceTranscriberOptions,
): Promise<VoiceTranscriber | null> {
  const customModel = getOnDeviceSpeechModel(options?.deviceModelId);
  if (customModel) {
    if (!native?.isLocalModelEngineSupported?.() || !native.listLocalModels) {
      return null;
    }
    const statuses = await native.listLocalModels([
      {
        id: customModel.id,
        url: onDeviceSpeechModelUrl(customModel),
        filename: customModel.filename,
        size: customModel.size,
        sha256: customModel.sha256,
      },
    ]);
    if (statuses[0]?.state !== "installed") {
      return null;
    }
    const module = native;
    if (!module.prepareLocalModel || !module.transcribeLocalModel) {
      return null;
    }
    const resolvedLanguage = effectiveSpeechLanguage(
      customModel,
      speechLanguage,
      deviceLocaleLanguage(),
    );
    const languageHint = resolvedLanguage === "auto" ? null : resolvedLanguage;
    const cleanStyle = Boolean(options?.removeFillers && customModel.supportsCleanStyle);
    return {
      prepare: async ({ signal }) => {
        await runOperation(
          module,
          signal,
          "preparation-failed",
          (id) =>
            module.prepareLocalModel!(
              id,
              customModel.filename,
              customModel.size,
              customModel.sha256,
            ),
          { isLocalModel: true },
        );
        return {
          locale: languageHint ?? "auto",
          transcribe: (uri, { signal: transcribeSignal }) =>
            runOperation(
              module,
              transcribeSignal,
              "transcription-failed",
              (id) =>
                module.transcribeLocalModel!(
                  id,
                  uri,
                  customModel.filename,
                  customModel.size,
                  customModel.sha256,
                  languageHint,
                  cleanStyle,
                ),
              { isLocalModel: true },
            ),
        };
      },
    };
  }

  const requestedLocale = voiceSpeechLanguageToBcp47(speechLanguage);
  if (!native || !(await native.checkAvailability(requestedLocale))) return null;
  const module = native;
  const previewOnly = options?.previewOnly === true;
  return {
    prepare: async ({ signal }) => {
      const prepared = await runOperation(
        module,
        signal,
        "preparation-failed",
        (id) => module.prepare(id, requestedLocale),
        { explicitLocale: requestedLocale !== null },
      );
      const startLive = module.startLive?.bind(module);
      return {
        locale: prepared.locale,
        ...(module.LiveVoiceRecorder && startLive
          ? {
              start: (uri: string, startOptions: VoiceTranscriptionOptions) =>
                runOperation(module, startOptions.signal, "transcription-failed", async (id) => {
                  const subscription = startOptions.onPartialTranscript
                    ? module.addListener?.("onPartialTranscript", (event) => {
                        if (event.id === id) startOptions.onPartialTranscript?.(event.text);
                      })
                    : undefined;
                  try {
                    return await startLive(id, uri, prepared.locale, prepared.mode, previewOnly);
                  } catch (error) {
                    const code =
                      typeof error === "object" && error !== null && "code" in error
                        ? error.code
                        : undefined;
                    // Another ML Kit job is still draining; let batch file transcription queue behind it.
                    if (code === "busy") {
                      return null;
                    }
                    throw error;
                  } finally {
                    subscription?.remove();
                  }
                }),
            }
          : {}),
        transcribe: (uri, { signal: transcribeSignal }) =>
          runOperation(module, transcribeSignal, "transcription-failed", (id) =>
            module.transcribe(id, uri, prepared.locale, prepared.mode),
          ),
      };
    },
  };
}

async function runOperation<T>(
  module: AndroidVoiceTranscriptionModule,
  signal: AbortSignal,
  fallbackCode: "preparation-failed" | "transcription-failed",
  operation: (id: number) => Promise<T>,
  options?: { readonly explicitLocale?: boolean; readonly isLocalModel?: boolean },
): Promise<T> {
  throwIfVoiceTranscriptionAborted(signal);
  const id = ++nextOperationId;
  let cancellation: Promise<void> | undefined;
  const abort = () => {
    cancellation = module.cancel(id).catch(() => {});
  };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const result = await operation(id);
    throwIfVoiceTranscriptionAborted(signal);
    return result;
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    const code =
      typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    const mappedCode =
      code === "unavailable" && options?.explicitLocale
        ? "unsupported-locale"
        : code === "unavailable" || code === "unsupported-locale"
          ? code
          : fallbackCode;
    throw new VoiceTranscriptionError({
      code: mappedCode,
      message:
        mappedCode === "unsupported-locale"
          ? m(msg("Voice transcription is not available for this language."))
          : mappedCode === "unavailable" && options?.isLocalModel
            ? m(msg("Install the selected on-device model to dictate offline."))
            : (m(typeof code === "string" ? nativeErrorMessages[code] : undefined) ??
              (fallbackCode === "preparation-failed"
                ? options?.isLocalModel
                  ? m(msg("Voice transcription could not prepare the selected on-device model."))
                  : m(
                      msg(
                        "Voice transcription could not prepare this language. Check {service} and try again.",
                        { service: "Google speech services" },
                      ),
                    )
                : m(msg("Voice transcription failed.")))),
      cause: error,
    });
  } finally {
    signal.removeEventListener("abort", abort);
    await cancellation;
  }
}
