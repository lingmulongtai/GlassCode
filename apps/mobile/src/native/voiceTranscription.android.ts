import { requireOptionalNativeModule } from "expo";
import type { RecorderState, RecordingStatus } from "expo-audio";
import { msg } from "gt-react-native";
import { Platform } from "react-native";
import type { NativeVoiceRecorder } from "../features/voice-input/lazyVoiceRecorder";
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

type PreparedGoogleTranscription = { readonly locale: string; readonly mode: number };
type PartialTranscriptEvent = { readonly id: number; readonly text: string };

type GoogleTranscriptionModule = {
  checkAvailability(language: string | null): Promise<boolean>;
  prepare(id: number, language: string | null): Promise<PreparedGoogleTranscription>;
  transcribe(id: number, uri: string, locale: string, mode: number): Promise<string>;
  cancel(id: number): Promise<void>;
  readonly LiveVoiceRecorder?: new () => NativeVoiceRecorder<RecordingStatus, RecorderState>;
  startLive?(id: number, uri: string, locale: string, mode: number): Promise<string>;
  addListener?(
    eventName: "onPartialTranscript",
    listener: (event: PartialTranscriptEvent) => void,
  ): { remove(): void };
};

const native = requireOptionalNativeModule<GoogleTranscriptionModule>("T3VoiceTranscription");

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

export function createLiveVoiceRecorder() {
  return Number(Platform.Version) >= 31 && native?.LiveVoiceRecorder
    ? new native.LiveVoiceRecorder()
    : null;
}

export async function getLocalVoiceTranscriber(
  speechLanguage: VoiceSpeechLanguage = DEFAULT_VOICE_SPEECH_LANGUAGE,
): Promise<VoiceTranscriber | null> {
  const requestedLocale = voiceSpeechLanguageToBcp47(speechLanguage);
  if (!native || !(await native.checkAvailability(requestedLocale))) return null;
  const module = native;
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
              start: (uri: string, options: VoiceTranscriptionOptions) =>
                runOperation(module, options.signal, "transcription-failed", async (id) => {
                  const subscription = options.onPartialTranscript
                    ? module.addListener?.("onPartialTranscript", (event) => {
                        if (event.id === id) options.onPartialTranscript?.(event.text);
                      })
                    : undefined;
                  try {
                    return await startLive(id, uri, prepared.locale, prepared.mode);
                  } finally {
                    subscription?.remove();
                  }
                }),
            }
          : {}),
        transcribe: (uri, { signal }) =>
          runOperation(module, signal, "transcription-failed", (id) =>
            module.transcribe(id, uri, prepared.locale, prepared.mode),
          ),
      };
    },
  };
}

async function runOperation<T>(
  module: GoogleTranscriptionModule,
  signal: AbortSignal,
  fallbackCode: "preparation-failed" | "transcription-failed",
  operation: (id: number) => Promise<T>,
  options?: { readonly explicitLocale?: boolean },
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
          : (m(typeof code === "string" ? nativeErrorMessages[code] : undefined) ??
            (fallbackCode === "preparation-failed"
              ? m(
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
