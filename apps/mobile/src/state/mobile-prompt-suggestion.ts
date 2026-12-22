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
  readonly source: "provider" | "contextual";
  readonly text: string;
};

export const MAX_MOBILE_PROMPT_SUGGESTIONS = 3;

export const EMPTY_MOBILE_PROMPT_SUGGESTIONS: readonly MobilePromptSuggestion[] = Object.freeze([]);

const KANA_PATTERN = /[\u3040-\u309F\u30A0-\u30FF]/;
const HANGUL_PATTERN = /[\uAC00-\uD7AF\u1100-\u11FF]/;
const HAN_PATTERN = /[\u4E00-\u9FFF]/;
const CYRILLIC_PATTERN = /[\u0400-\u04FF]/;

const RECENT_MESSAGE_SCAN_LIMIT = 20;
const RECENT_ITEM_SCAN_LIMIT = 40;

const BUILT_IN_PROMPT_SUGGESTION_DRIVERS: ReadonlySet<string> = new Set([
  "codex",
  "claudeAgent",
  "pi",
]);

type ContextualKind = "file_change" | "web_search" | "question";

const CONTEXTUAL_SUGGESTIONS: Readonly<
  Record<SupportedSuggestionLocale, Readonly<Record<ContextualKind, readonly string[]>>>
> = {
  en: {
    file_change: ["Review changes for issues", "Run tests and verify", "Summarize what changed"],
    web_search: [
      "Summarize findings with sources",
      "Compare the options",
      "What do you recommend next?",
    ],
    question: ["Yes, go ahead", "Compare the trade-offs", "Explain in more detail"],
  },
  ja: {
    file_change: [
      "変更に問題がないか確認して",
      "テストを実行して検証して",
      "変更点を簡潔にまとめて",
    ],
    web_search: ["出典付きで要点をまとめて", "選択肢を比較して", "次のおすすめは？"],
    question: ["はい、進めて", "メリット・デメリットを比較して", "もう少し詳しく教えて"],
  },
  zh: {
    file_change: ["检查改动是否存在问题", "运行测试并验证", "总结一下改动内容"],
    web_search: ["附来源总结要点", "对比一下各个选项", "接下来你推荐怎么做？"],
    question: ["好的，继续吧", "对比一下利弊", "再详细说明一下"],
  },
  ko: {
    file_change: [
      "변경 사항에 문제가 없는지 확인해줘",
      "테스트를 실행해서 검증해줘",
      "변경된 내용을 간단히 요약해줘",
    ],
    web_search: ["출처와 함께 핵심만 요약해줘", "선택지들을 비교해줘", "다음으로 무엇을 추천해?"],
    question: ["네, 그대로 진행해줘", "장단점을 비교해줘", "조금 더 자세히 설명해줘"],
  },
  de: {
    file_change: [
      "Änderungen auf Probleme prüfen",
      "Tests ausführen und verifizieren",
      "Änderungen kurz zusammenfassen",
    ],
    web_search: [
      "Ergebnisse mit Quellen zusammenfassen",
      "Die Optionen vergleichen",
      "Was empfiehlst du als Nächstes?",
    ],
    question: ["Ja, mach weiter", "Vor- und Nachteile vergleichen", "Genauer erklären"],
  },
  es: {
    file_change: [
      "Revisa los cambios en busca de errores",
      "Ejecuta las pruebas y verifica",
      "Resume qué cambió",
    ],
    web_search: [
      "Resume los hallazgos con fuentes",
      "Compara las opciones",
      "¿Qué recomiendas hacer ahora?",
    ],
    question: ["Sí, adelante", "Compara las ventajas y desventajas", "Explícalo con más detalle"],
  },
  fr: {
    file_change: [
      "Vérifie les changements pour détecter des problèmes",
      "Lance les tests et vérifie",
      "Résume ce qui a changé",
    ],
    web_search: [
      "Résume les résultats avec les sources",
      "Compare les options",
      "Que recommandes-tu ensuite ?",
    ],
    question: ["Oui, vas-y", "Compare les compromis", "Explique plus en détail"],
  },
  pl: {
    file_change: [
      "Sprawdź zmiany pod kątem błędów",
      "Uruchom testy i zweryfikuj",
      "Podsumuj wprowadzone zmiany",
    ],
    web_search: [
      "Podsumuj wyniki ze źródłami",
      "Porównaj dostępne opcje",
      "Co polecasz zrobić dalej?",
    ],
    question: ["Tak, działaj dalej", "Porównaj wady i zalety", "Wyjaśnij bardziej szczegółowo"],
  },
  "pt-BR": {
    file_change: [
      "Revise as alterações em busca de problemas",
      "Execute os testes e verifique",
      "Resuma o que mudou",
    ],
    web_search: [
      "Resuma as descobertas com fontes",
      "Compare as opções",
      "O que você recomenda a seguir?",
    ],
    question: ["Sim, pode prosseguir", "Compare os prós e contras", "Explique com mais detalhes"],
  },
  ru: {
    file_change: [
      "Проверь изменения на ошибки",
      "Запусти тесты и проверь",
      "Кратко подытожь изменения",
    ],
    web_search: ["Подытожь выводы с источниками", "Сравни варианты", "Что посоветуешь дальше?"],
    question: ["Да, продолжай", "Сравни плюсы и минусы", "Объясни подробнее"],
  },
  sv: {
    file_change: [
      "Granska ändringarna efter problem",
      "Kör tester och verifiera",
      "Sammanfatta vad som ändrades",
    ],
    web_search: [
      "Sammanfatta resultaten med källor",
      "Jämför alternativen",
      "Vad rekommenderar du härnäst?",
    ],
    question: ["Ja, kör på", "Jämför för- och nackdelar", "Förklara mer i detalj"],
  },
};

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

export function serverPredictsPromptSuggestions(input: {
  readonly promptSuggestionModelSelection: unknown;
  readonly promptSuggestionLanguage: PromptSuggestionLanguage | undefined;
  readonly threadProviderDriver: string | null | undefined;
  readonly threadProviderSupportsTextGeneration: boolean;
}): boolean {
  if (input.promptSuggestionModelSelection != null) {
    return true;
  }
  if (
    input.threadProviderDriver != null &&
    BUILT_IN_PROMPT_SUGGESTION_DRIVERS.has(input.threadProviderDriver)
  ) {
    return true;
  }
  if (
    input.promptSuggestionLanguage !== undefined &&
    input.promptSuggestionLanguage !== "auto" &&
    input.threadProviderSupportsTextGeneration
  ) {
    return true;
  }
  return false;
}

function assistantEndsWithQuestion(text: string): boolean {
  const trimmed = text.trim().replace(/[\s"'`*_)\]}」』）】>]+$/u, "");
  return trimmed.endsWith("?") || trimmed.endsWith("？");
}

export interface MobilePromptSuggestionsInput {
  readonly prediction: OrchestrationV2PromptSuggestion;
  readonly serverPredictsSuggestions?: boolean;
  readonly latest: { readonly runId: RunId; readonly status: string } | null;
  readonly items: ReadonlyArray<{
    readonly item: {
      readonly runId: RunId | null;
      readonly type: string;
      readonly text?: string | null;
    };
  }>;
  readonly messages?: ReadonlyArray<{
    readonly runId: RunId | null;
    readonly role: string;
    readonly text: string;
  }>;
  readonly languagePreference?: MobilePromptSuggestionLanguage;
  readonly appLocale?: string;
}

function collectRecentConversationTexts(
  input: Pick<MobilePromptSuggestionsInput, "items" | "messages">,
): readonly string[] {
  const userTexts: string[] = [];
  const assistantTexts: string[] = [];
  const pushRecent = (target: string[], text: string | null | undefined) => {
    if (target.length >= 3 || !text) return;
    const trimmed = text.trim();
    if (trimmed.length > 0) target.push(trimmed);
  };

  if (input.messages) {
    const recentMessages = input.messages.slice(-RECENT_MESSAGE_SCAN_LIMIT);
    for (let index = recentMessages.length - 1; index >= 0; index -= 1) {
      const message = recentMessages[index]!;
      if (message.role === "user") pushRecent(userTexts, message.text);
      else if (message.role === "assistant") pushRecent(assistantTexts, message.text);
      if (userTexts.length >= 3 && assistantTexts.length >= 3) break;
    }
  }
  const recentItems = input.items.slice(-RECENT_ITEM_SCAN_LIMIT);
  for (let index = recentItems.length - 1; index >= 0; index -= 1) {
    const item = recentItems[index]!.item;
    if (item.type === "user_message") pushRecent(userTexts, item.text);
    else if (item.type === "assistant_message") pushRecent(assistantTexts, item.text);
    if (userTexts.length >= 3 && assistantTexts.length >= 3) break;
  }
  return [...userTexts, ...assistantTexts];
}

function latestAssistantReplyText(
  runId: RunId,
  input: Pick<MobilePromptSuggestionsInput, "items" | "messages">,
): string {
  if (input.messages) {
    const recentMessages = input.messages.slice(-RECENT_MESSAGE_SCAN_LIMIT);
    for (let index = recentMessages.length - 1; index >= 0; index -= 1) {
      const message = recentMessages[index]!;
      if (
        message.runId === runId &&
        message.role === "assistant" &&
        message.text.trim().length > 0
      ) {
        return message.text;
      }
    }
  }
  const recentItems = input.items.slice(-RECENT_ITEM_SCAN_LIMIT);
  for (let index = recentItems.length - 1; index >= 0; index -= 1) {
    const item = recentItems[index]!.item;
    if (
      item.runId === runId &&
      item.type === "assistant_message" &&
      typeof item.text === "string" &&
      item.text.trim().length > 0
    ) {
      return item.text;
    }
  }
  return "";
}

export function mobilePromptSuggestions(
  input: MobilePromptSuggestionsInput,
): readonly MobilePromptSuggestion[] {
  const { prediction, latest, items } = input;
  if (prediction) {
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

  if (input.serverPredictsSuggestions === true) {
    return EMPTY_MOBILE_PROMPT_SUGGESTIONS;
  }

  if (latest?.status !== "completed") return EMPTY_MOBILE_PROMPT_SUGGESTIONS;

  const { runId } = latest;
  const primaryAction = items.findLast(
    ({ item }) =>
      item.runId === runId && (item.type === "file_change" || item.type === "web_search"),
  );

  let kind: ContextualKind | null = null;
  if (primaryAction?.item.type === "file_change") {
    kind = "file_change";
  } else if (primaryAction?.item.type === "web_search") {
    kind = "web_search";
  } else if (assistantEndsWithQuestion(latestAssistantReplyText(runId, input))) {
    kind = "question";
  }

  if (kind === null) return EMPTY_MOBILE_PROMPT_SUGGESTIONS;

  const locale = resolveSuggestionLanguage(
    input.languagePreference ?? "auto",
    collectRecentConversationTexts(input),
    input.appLocale ?? "en",
  );
  return CONTEXTUAL_SUGGESTIONS[locale][kind]
    .slice(0, MAX_MOBILE_PROMPT_SUGGESTIONS)
    .map((text) => ({
      runId,
      source: "contextual" as const,
      text,
    }));
}
