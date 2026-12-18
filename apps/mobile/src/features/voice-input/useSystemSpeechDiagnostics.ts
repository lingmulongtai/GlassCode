import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { m } from "../../i18n/messages";
import {
  getSystemSpeechDiagnostics,
  type SystemSpeechDiagnostics,
} from "../../native/voiceTranscription";
import { voiceSpeechLanguageAtom } from "./VoiceInputProvider";

const MODE_ADVANCED_LABEL = msg("Advanced (AICore)");
const MODE_BASIC_LABEL = msg("Basic (fallback)");
const MODE_UNSUPPORTED_LABEL = msg("Unsupported (Android 12+ required)");
const MODE_UNAVAILABLE_LABEL = msg("Unavailable");

export function useSystemSpeechDiagnostics(): {
  readonly loading: boolean;
  readonly diagnostics: SystemSpeechDiagnostics | null;
} {
  const speechLanguage = useAtomValue(voiceSpeechLanguageAtom);
  const [state, setState] = useState<{
    readonly language: string;
    readonly diagnostics: SystemSpeechDiagnostics | null;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- probes native Android ML Kit speech recognition mode on mount or language change
  useEffect(() => {
    if (Platform.OS !== "android") return;
    let active = true;
    void getSystemSpeechDiagnostics(speechLanguage).then((diagnostics) => {
      if (active) setState({ language: speechLanguage, diagnostics });
    });
    return () => {
      active = false;
    };
  }, [speechLanguage]);

  if (Platform.OS !== "android") {
    return { loading: false, diagnostics: null };
  }
  const loading = state === null || state.language !== speechLanguage;
  return { loading, diagnostics: loading ? null : state.diagnostics };
}

export function formatSystemSpeechModeLabel(diagnostics: SystemSpeechDiagnostics): string {
  switch (diagnostics.mode) {
    case "advanced":
      return m(MODE_ADVANCED_LABEL);
    case "basic":
      return m(MODE_BASIC_LABEL);
    case "unsupported":
      return m(MODE_UNSUPPORTED_LABEL);
    default:
      return m(MODE_UNAVAILABLE_LABEL);
  }
}

export function formatSystemSpeechDetailLine(diagnostics: SystemSpeechDiagnostics): string {
  const parts: string[] = [];
  if (diagnostics.locale) parts.push(diagnostics.locale);
  parts.push(`Adv: ${diagnostics.advancedStatus}`);
  parts.push(`Basic: ${diagnostics.basicStatus}`);
  return parts.join(" · ");
}
