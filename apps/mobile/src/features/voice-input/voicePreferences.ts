import { SpeechCustomWords } from "@t3tools/contracts/speech";
import * as Schema from "effect/Schema";

export const isSpeechCustomWords = Schema.is(SpeechCustomWords);

export const VOICE_SPEECH_LANGUAGES = ["auto", "en", "ja"] as const;
export type VoiceSpeechLanguage = (typeof VOICE_SPEECH_LANGUAGES)[number];
export const DEFAULT_VOICE_SPEECH_LANGUAGE: VoiceSpeechLanguage = "auto";

export function isVoiceSpeechLanguage(value: unknown): value is VoiceSpeechLanguage {
  return typeof value === "string" && (VOICE_SPEECH_LANGUAGES as readonly string[]).includes(value);
}

export function voiceSpeechLanguageToBcp47(language: VoiceSpeechLanguage): string | null {
  switch (language) {
    case "auto":
      return null;
    case "en":
      return "en-US";
    case "ja":
      return "ja-JP";
  }
}

export const VOICE_AUTO_STOP_MINUTES = [2, 5, 10, 15, 30] as const;
export type VoiceAutoStopMinutes = (typeof VOICE_AUTO_STOP_MINUTES)[number];
export const DEFAULT_VOICE_AUTO_STOP_MINUTES: VoiceAutoStopMinutes = 5;
export const VOICE_AUTO_STOP_WARNING_SECONDS = 30;
export const MAX_VOICE_RECORDING_SECONDS = 60 * 60;

export function isVoiceAutoStopMinutes(value: unknown): value is VoiceAutoStopMinutes {
  return (
    typeof value === "number" && (VOICE_AUTO_STOP_MINUTES as readonly number[]).includes(value)
  );
}
