import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import type { VoiceSpeechLanguage } from "../features/voice-input/voicePreferences";

export async function getLocalVoiceTranscriber(
  _speechLanguage?: VoiceSpeechLanguage,
): Promise<VoiceTranscriber | null> {
  return null;
}
