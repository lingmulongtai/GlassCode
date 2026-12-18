import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import type { VoiceSpeechLanguage } from "../features/voice-input/voicePreferences";

export type AndroidSystemSpeechMode = "advanced" | "basic" | "unavailable" | "unsupported";

export interface SystemSpeechDiagnostics {
  readonly mode: AndroidSystemSpeechMode;
  readonly locale: string;
  readonly advancedStatus: string;
  readonly basicStatus: string;
  readonly cached: boolean;
}

export interface LocalVoiceTranscriberOptions {
  readonly deviceModelId?: string | null;
  readonly removeFillers?: boolean;
  readonly previewOnly?: boolean;
}

export async function getLocalVoiceTranscriber(
  _speechLanguage?: VoiceSpeechLanguage,
  _options?: LocalVoiceTranscriberOptions,
): Promise<VoiceTranscriber | null> {
  return null;
}

export async function getSystemSpeechDiagnostics(
  _speechLanguage?: VoiceSpeechLanguage,
): Promise<SystemSpeechDiagnostics | null> {
  return null;
}
