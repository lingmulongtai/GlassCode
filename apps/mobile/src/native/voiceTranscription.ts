import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import type { VoiceSpeechLanguage } from "../features/voice-input/voicePreferences";

export interface LocalVoiceTranscriberOptions {
  readonly deviceModelId?: string | null;
  readonly removeFillers?: boolean;
}

export async function getLocalVoiceTranscriber(
  _speechLanguage?: VoiceSpeechLanguage,
  _options?: LocalVoiceTranscriberOptions,
): Promise<VoiceTranscriber | null> {
  return null;
}
