import {
  PROMPT_SUGGESTION_LANGUAGES,
  type OrchestrationV2PromptSuggestion,
  type PromptSuggestionLanguage,
  type RunId,
} from "@t3tools/contracts";

export type SupportedSuggestionLocale = Exclude<PromptSuggestionLanguage, "auto">;

export const SUPPORTED_SUGGESTION_LOCALES: readonly SupportedSuggestionLocale[] =
  PROMPT_SUGGESTION_LANGUAGES.filter(
    (language): language is SupportedSuggestionLocale => language !== "auto",
  );

export const MOBILE_PROMPT_SUGGESTION_LANGUAGES = [
  "auto",
  "app",
  ...SUPPORTED_SUGGESTION_LOCALES,
] as const;

export type MobilePromptSuggestionLanguage = "auto" | "app" | SupportedSuggestionLocale;

export type MobilePromptSuggestion = {
  readonly runId: RunId;
  readonly source: "provider";
  readonly text: string;
};

export const MAX_MOBILE_PROMPT_SUGGESTIONS = 3;

export const EMPTY_MOBILE_PROMPT_SUGGESTIONS: readonly MobilePromptSuggestion[] = Object.freeze([]);

const KANA_PATTERN = /[\u3040-\u309F\u30A0-\u30FF]/;
const HANGUL_PATTERN = /[\uAC00-\uD7AF\u1100-\u11FF]/;
const HAN_PATTERN = /[\u4E00-\u9FFF]/;
const CYRILLIC_PATTERN = /[\u0400-\u04FF]/;

export function isMobilePromptSuggestionLanguage(
  value: unknown,
): value is MobilePromptSuggestionLanguage {
  return (
    typeof value === "string" &&
    (MOBILE_PROMPT_SUGGESTION_LANGUAGES as readonly string[]).includes(value)
  );
}

export function normalizeSuggestionLocale(
  locale: string | null | undefined,
): SupportedSuggestionLocale {
  if (!locale) return "en";
  const normalized = locale.trim().toLowerCase().replaceAll("_", "-");
  if (!normalized) return "en";
  const exact = SUPPORTED_SUGGESTION_LOCALES.find(
    (candidate) => candidate.toLowerCase() === normalized,
  );
  if (exact) return exact;
  const primary = normalized.split("-")[0];
  if (primary === "pt") return "pt-BR";
  const byPrimary = SUPPORTED_SUGGESTION_LOCALES.find(
    (candidate) => candidate.toLowerCase() === primary,
  );
  return byPrimary ?? "en";
}

export function detectConversationLanguage(
  texts: readonly (string | null | undefined)[],
  fallbackLocale: string,
): SupportedSuggestionLocale {
  for (const raw of texts) {
    if (!raw) continue;
    const text = raw.trim();
    if (!text) continue;
    if (KANA_PATTERN.test(text)) return "ja";
    if (HANGUL_PATTERN.test(text)) return "ko";
    if (HAN_PATTERN.test(text)) return "zh";
    if (CYRILLIC_PATTERN.test(text)) return "ru";
  }
  return normalizeSuggestionLocale(fallbackLocale);
}

export function resolveSuggestionLanguage(
  preference: MobilePromptSuggestionLanguage,
  texts: readonly (string | null | undefined)[],
  appLocale: string,
): SupportedSuggestionLocale {
  if (preference === "auto") {
    return detectConversationLanguage(texts, appLocale);
  }
  if (preference === "app") {
    return normalizeSuggestionLocale(appLocale);
  }
  return preference;
}

export function toServerPromptSuggestionLanguage(
  preference: MobilePromptSuggestionLanguage,
  appLocale: string,
): PromptSuggestionLanguage {
  return preference === "app" ? normalizeSuggestionLocale(appLocale) : preference;
}

export function resolveEffectivePromptSuggestionLanguage(input: {
  readonly localPreference: MobilePromptSuggestionLanguage | undefined;
  readonly serverPreference: PromptSuggestionLanguage | undefined;
}): MobilePromptSuggestionLanguage {
  if (input.localPreference === "app") {
    return "app";
  }
  if (input.serverPreference !== undefined) {
    return input.serverPreference;
  }
  return input.localPreference ?? "auto";
}

export interface MobilePromptSuggestionsInput {
  readonly prediction: OrchestrationV2PromptSuggestion;
}

/**
 * Surfaces only genuine model-predicted follow-up suggestions from the server.
 * When no prediction exists for the latest turn, returns empty rather than repeating canned text.
 */
export function mobilePromptSuggestions(
  input: MobilePromptSuggestionsInput,
): readonly MobilePromptSuggestion[] {
  const { prediction } = input;
  if (!prediction) return EMPTY_MOBILE_PROMPT_SUGGESTIONS;

  const raw =
    prediction.suggestions && prediction.suggestions.length > 0
      ? prediction.suggestions
      : [prediction.text];
  const seen = new Set<string>();
  const results: MobilePromptSuggestion[] = [];
  for (const candidate of raw) {
    const text = candidate.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ runId: prediction.runId, source: "provider", text });
    if (results.length >= MAX_MOBILE_PROMPT_SUGGESTIONS) break;
  }
  return results.length > 0 ? results : EMPTY_MOBILE_PROMPT_SUGGESTIONS;
}
