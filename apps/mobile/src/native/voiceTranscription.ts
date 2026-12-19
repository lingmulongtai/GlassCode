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

export type VoiceBackgroundSessionPhase = "recording" | "processing";

export type VoiceNotificationAction = "stop" | "timeout";

export interface VoiceNotificationActionEvent {
  readonly action: VoiceNotificationAction;
}

export interface StartVoiceBackgroundSessionOptions {
  readonly phase: VoiceBackgroundSessionPhase;
  readonly title: string;
  readonly subtitle?: string | null;
  readonly channelName: string;
  readonly stopLabel?: string | null;
}

export interface UpdateVoiceBackgroundSessionOptions {
  readonly phase: VoiceBackgroundSessionPhase;
  readonly title: string;
  readonly subtitle?: string | null;
}

export async function getSystemSpeechDiagnostics(
  _speechLanguage?: VoiceSpeechLanguage,
): Promise<SystemSpeechDiagnostics | null> {
  return null;
}

export function isVoiceBackgroundSessionSupported(): boolean {
  return false;
}

export async function startVoiceBackgroundSession(
  _options: StartVoiceBackgroundSessionOptions,
): Promise<boolean> {
  return false;
}

export async function updateVoiceBackgroundSession(
  _options: UpdateVoiceBackgroundSessionOptions,
): Promise<void> {}

export async function stopVoiceBackgroundSession(): Promise<void> {}

export function subscribeVoiceNotificationAction(
  _listener: (event: VoiceNotificationActionEvent) => void,
): { remove(): void } {
  return { remove() {} };
}
