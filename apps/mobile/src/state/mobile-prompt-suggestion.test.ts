import { RunId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";

import {
  SUPPORTED_SUGGESTION_LOCALES,
  detectConversationLanguage,
  isMobilePromptSuggestionLanguage,
  mobilePromptSuggestions,
  normalizeSuggestionLocale,
  resolveEffectivePromptSuggestionLanguage,
  resolveSuggestionLanguage,
  toServerPromptSuggestionLanguage,
} from "./mobile-prompt-suggestion";

const runId = RunId.make("current");

describe("prompt suggestion language helpers", () => {
  it("normalizes locale variants and falls back to en", () => {
    expect(normalizeSuggestionLocale("ja-JP")).toBe("ja");
    expect(normalizeSuggestionLocale("pt-BR")).toBe("pt-BR");
    expect(normalizeSuggestionLocale("pt_br")).toBe("pt-BR");
    expect(normalizeSuggestionLocale("pt-PT")).toBe("pt-BR");
    expect(normalizeSuggestionLocale("zh-Hans-CN")).toBe("zh");
    expect(normalizeSuggestionLocale("ko_KR")).toBe("ko");
    expect(normalizeSuggestionLocale("fr-CA")).toBe("fr");
    expect(normalizeSuggestionLocale("sv-SE")).toBe("sv");
    expect(normalizeSuggestionLocale("xx-YY")).toBe("en");
    expect(normalizeSuggestionLocale("")).toBe("en");
    expect(normalizeSuggestionLocale(undefined)).toBe("en");
  });

  it("detects conversation script in priority order with fallback locale", () => {
    expect(detectConversationLanguage(["変更を確認して", "Looks good"], "en")).toBe("ja");
    expect(detectConversationLanguage(["テスト実行"], "en")).toBe("ja");
    expect(detectConversationLanguage(["변경 사항 확인해줘", "Done"], "en")).toBe("ko");
    expect(detectConversationLanguage(["请检查这些修改", "Done"], "en")).toBe("zh");
    expect(detectConversationLanguage(["Проверь изменения"], "en")).toBe("ru");
    expect(detectConversationLanguage(["OK", "修正を完了しました。"], "en")).toBe("ja");
    expect(detectConversationLanguage(["请总结改动", "完了しました"], "en")).toBe("zh");
    expect(detectConversationLanguage(["Fix the bug", "Done."], "pt-BR")).toBe("pt-BR");
    expect(detectConversationLanguage(["Fix the bug"], "ja-JP")).toBe("ja");
    expect(detectConversationLanguage([null, "", "   "], "de-DE")).toBe("de");
  });

  it("resolves auto, app, and explicit language preferences", () => {
    expect(resolveSuggestionLanguage("auto", ["テストして"], "en")).toBe("ja");
    expect(resolveSuggestionLanguage("app", ["テストして"], "fr-FR")).toBe("fr");
    expect(resolveSuggestionLanguage("ko", ["テストして"], "en")).toBe("ko");
    expect(toServerPromptSuggestionLanguage("auto", "ja-JP")).toBe("auto");
    expect(toServerPromptSuggestionLanguage("app", "ja-JP")).toBe("ja");
    expect(toServerPromptSuggestionLanguage("pt-BR", "en")).toBe("pt-BR");
  });

  it("resolves effective language ownership between mobile and server", () => {
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: "app",
        serverPreference: "ja",
      }),
    ).toBe("app");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: "app",
        serverPreference: "auto",
      }),
    ).toBe("app");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: "en",
        serverPreference: "ja",
      }),
    ).toBe("ja");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: "ja",
        serverPreference: "auto",
      }),
    ).toBe("auto");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: undefined,
        serverPreference: "ko",
      }),
    ).toBe("ko");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: "de",
        serverPreference: undefined,
      }),
    ).toBe("de");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: undefined,
        serverPreference: undefined,
      }),
    ).toBe("auto");
  });

  it("validates stored mobile prompt suggestion language preferences", () => {
    expect(isMobilePromptSuggestionLanguage("auto")).toBe(true);
    expect(isMobilePromptSuggestionLanguage("app")).toBe(true);
    for (const locale of SUPPORTED_SUGGESTION_LOCALES) {
      expect(isMobilePromptSuggestionLanguage(locale)).toBe(true);
    }
    expect(isMobilePromptSuggestionLanguage("system")).toBe(false);
    expect(isMobilePromptSuggestionLanguage("xx")).toBe(false);
    expect(isMobilePromptSuggestionLanguage(42)).toBe(false);
  });
});

describe("mobilePromptSuggestions", () => {
  it("extracts, trims, deduplicates, and caps multi-pill server predictions at 3", () => {
    const single = mobilePromptSuggestions({
      prediction: { runId, text: "  Check on iPad  " },
    });
    expect(single).toEqual([{ runId, source: "provider", text: "Check on iPad" }]);

    const multi = mobilePromptSuggestions({
      prediction: {
        runId,
        text: "Fallback",
        suggestions: [
          "  Run unit tests  ",
          "",
          "run unit tests",
          "Review diff",
          "Summarize changes",
          "Extra fourth item",
        ],
      },
    });
    expect(multi).toEqual([
      { runId, source: "provider", text: "Run unit tests" },
      { runId, source: "provider", text: "Review diff" },
      { runId, source: "provider", text: "Summarize changes" },
    ]);

    expect(
      mobilePromptSuggestions({
        prediction: { runId, text: "   ", suggestions: [" ", ""] },
      }),
    ).toEqual([]);
  });

  it("returns empty rather than canned static strings when no server prediction exists", () => {
    expect(mobilePromptSuggestions({ prediction: null })).toEqual([]);
  });
});
