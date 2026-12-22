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
  serverPredictsPromptSuggestions,
  toServerPromptSuggestionLanguage,
} from "./mobile-prompt-suggestion";

const runId = RunId.make("current");
const previousRunId = RunId.make("previous");
const latest = { runId, status: "completed" };
const edit = { item: { runId, type: "file_change" } };
const search = { item: { runId, type: "web_search" } };
const command = { item: { runId, type: "command_execution" } };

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
    // Falls through neutral user text to recent assistant text.
    expect(detectConversationLanguage(["OK", "修正を完了しました。"], "en")).toBe("ja");
    // Respects user text priority when user and assistant scripts differ.
    expect(detectConversationLanguage(["请总结改动", "完了しました"], "en")).toBe("zh");
    // Falls back to normalized fallback locale for Latin text.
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
    // Device-specific app language mode always stays "app".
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

    // Otherwise server preference wins so web/desktop edits immediately show on mobile.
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

    // Older/offline server (undefined) falls back to local preference, then "auto".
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

  it("identifies when the server predicts prompt suggestions", () => {
    expect(
      serverPredictsPromptSuggestions({
        promptSuggestionModelSelection: { instanceId: "codex", model: "gpt-5" },
        promptSuggestionLanguage: "auto",
        threadProviderDriver: "antigravity",
        threadProviderSupportsTextGeneration: false,
      }),
    ).toBe(true);

    for (const driver of ["codex", "claudeAgent", "pi"]) {
      expect(
        serverPredictsPromptSuggestions({
          promptSuggestionModelSelection: null,
          promptSuggestionLanguage: "auto",
          threadProviderDriver: driver,
          threadProviderSupportsTextGeneration: false,
        }),
      ).toBe(true);
    }

    expect(
      serverPredictsPromptSuggestions({
        promptSuggestionModelSelection: null,
        promptSuggestionLanguage: "ja",
        threadProviderDriver: "antigravity",
        threadProviderSupportsTextGeneration: true,
      }),
    ).toBe(true);

    // Non-text-gen provider (e.g. Replay dev) stays false even with explicit server language.
    expect(
      serverPredictsPromptSuggestions({
        promptSuggestionModelSelection: null,
        promptSuggestionLanguage: "ja",
        threadProviderDriver: "replay",
        threadProviderSupportsTextGeneration: false,
      }),
    ).toBe(false);

    // ACP / older server without explicit model selection falls back to contextual rules.
    expect(
      serverPredictsPromptSuggestions({
        promptSuggestionModelSelection: null,
        promptSuggestionLanguage: "auto",
        threadProviderDriver: "antigravity",
        threadProviderSupportsTextGeneration: true,
      }),
    ).toBe(false);
    expect(
      serverPredictsPromptSuggestions({
        promptSuggestionModelSelection: undefined,
        promptSuggestionLanguage: undefined,
        threadProviderDriver: "cursor",
        threadProviderSupportsTextGeneration: true,
      }),
    ).toBe(false);
  });
});

describe("mobilePromptSuggestions", () => {
  it("extracts, trims, deduplicates, and caps multi-pill server predictions at 3", () => {
    const single = mobilePromptSuggestions({
      prediction: { runId, text: "  Check on iPad  " },
      serverPredictsSuggestions: true,
      latest,
      items: [edit],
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
      serverPredictsSuggestions: true,
      latest,
      items: [edit],
    });
    expect(multi).toEqual([
      { runId, source: "provider", text: "Run unit tests" },
      { runId, source: "provider", text: "Review diff" },
      { runId, source: "provider", text: "Summarize changes" },
    ]);

    // Empty server prediction respects explicit empty output instead of forcing filler.
    expect(
      mobilePromptSuggestions({
        prediction: { runId, text: "   ", suggestions: [" ", ""] },
        serverPredictsSuggestions: true,
        latest,
        items: [edit],
      }),
    ).toEqual([]);
  });

  it("returns empty when serverPredictsSuggestions is true and prediction is null", () => {
    expect(
      mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: true,
        latest,
        items: [edit, search],
        messages: [{ runId, role: "assistant", text: "Would you like me to proceed?" }],
        languagePreference: "en",
      }),
    ).toEqual([]);
  });

  it("returns 3 localized contextual follow-ups for file edits, web search, and questions when server does not predict", () => {
    const fileEditsEn = mobilePromptSuggestions({
      prediction: null,
      serverPredictsSuggestions: false,
      latest,
      items: [search, edit],
      languagePreference: "en",
    });
    expect(fileEditsEn).toHaveLength(3);
    expect(fileEditsEn.every((item) => item.source === "contextual" && item.runId === runId)).toBe(
      true,
    );
    expect(fileEditsEn[0]?.text).toBe("Review changes for issues");

    const webSearchJa = mobilePromptSuggestions({
      prediction: null,
      serverPredictsSuggestions: false,
      latest,
      items: [edit, search],
      messages: [{ runId, role: "user", text: "最新の仕様を調べて" }],
      languagePreference: "auto",
      appLocale: "en",
    });
    expect(webSearchJa).toHaveLength(3);
    expect(webSearchJa[0]?.text).toBe("出典付きで要点をまとめて");

    const questionJa = mobilePromptSuggestions({
      prediction: null,
      serverPredictsSuggestions: false,
      latest,
      items: [],
      messages: [
        { runId, role: "user", text: "リファクタ方針を考えて" },
        { runId, role: "assistant", text: "この構成で進めてよろしいですか？" },
      ],
      languagePreference: "auto",
      appLocale: "en",
    });
    expect(questionJa).toHaveLength(3);
    expect(questionJa[0]?.text).toBe("はい、進めて");

    const questionWithMarkdown = mobilePromptSuggestions({
      prediction: null,
      serverPredictsSuggestions: false,
      latest,
      items: [
        { item: { runId, type: "assistant_message", text: "**Would you like me to proceed?**" } },
      ],
      languagePreference: "en",
    });
    expect(questionWithMarkdown).toHaveLength(3);
    expect(questionWithMarkdown[0]?.text).toBe("Yes, go ahead");
  });

  it("returns nothing for command-only turns, long non-question replies, trivial replies, previous runs, or unfinished runs", () => {
    // Command execution alone stays quiet rather than flashing canned chips.
    expect(
      mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest,
        items: [command],
        messages: [{ runId, role: "user", text: "Run the build" }],
        languagePreference: "en",
      }),
    ).toEqual([]);

    // Long multi-line reply without a question stays quiet.
    expect(
      mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest,
        items: [],
        messages: [
          { runId, role: "user", text: "How should we structure this?" },
          {
            runId,
            role: "assistant",
            text: [
              "Here are two clean architectural approaches for the caching layer, depending on whether you optimize for cold-start latency or memory usage across long-lived tabs:",
              "- Option 1: Keep an in-memory LRU cache keyed by environment and thread id with automatic eviction.",
              "- Option 2: Persist normalized snapshots in SQLite and hydrate incrementally on open.",
            ].join("\n"),
          },
        ],
        languagePreference: "en",
      }),
    ).toEqual([]);

    // Short simple reply with no edits/search/question -> NO forced filler!
    expect(
      mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest,
        items: [],
        messages: [
          { runId, role: "user", text: "What is 2 + 2?" },
          { runId, role: "assistant", text: "4." },
        ],
        languagePreference: "en",
      }),
    ).toEqual([]);

    // Does not borrow file edits or searches from a previous run.
    expect(
      mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest,
        items: [{ item: { runId: previousRunId, type: "file_change" } }],
        messages: [{ runId, role: "assistant", text: "All set." }],
        languagePreference: "en",
      }),
    ).toEqual([]);

    // Does not suggest during unfinished runs.
    for (const status of ["running", "cancelled", "failed", "rolled_back"]) {
      expect(
        mobilePromptSuggestions({
          prediction: null,
          serverPredictsSuggestions: false,
          latest: { runId, status },
          items: [edit, search, command],
          languagePreference: "en",
        }),
      ).toEqual([]);
    }

    expect(
      mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest: null,
        items: [edit],
      }),
    ).toEqual([]);
  });

  it("caps conversation language scanning to the most recent 20 messages", () => {
    const oldJapaneseMessage = {
      runId: previousRunId,
      role: "user",
      text: "古い日本語のメッセージ",
    };
    const twentyEnglishMessages = Array.from({ length: 20 }, (_, index) => ({
      runId: index === 19 ? runId : previousRunId,
      role: index % 2 === 0 ? "user" : "assistant",
      text: `English turn ${index}`,
    }));
    const result = mobilePromptSuggestions({
      prediction: null,
      serverPredictsSuggestions: false,
      latest,
      items: [edit],
      messages: [oldJapaneseMessage, ...twentyEnglishMessages],
      languagePreference: "auto",
      appLocale: "en",
    });
    expect(result[0]?.text).toBe("Review changes for issues");
  });

  it("provides distinct localized contextual copy for all 11 supported languages", () => {
    for (const locale of SUPPORTED_SUGGESTION_LOCALES) {
      const edits = mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest,
        items: [edit],
        languagePreference: locale,
      });
      const searches = mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest,
        items: [search],
        languagePreference: locale,
      });
      const questions = mobilePromptSuggestions({
        prediction: null,
        serverPredictsSuggestions: false,
        latest,
        items: [],
        messages: [{ runId, role: "assistant", text: "Proceed?" }],
        languagePreference: locale,
      });
      expect(edits, `file_change:${locale}`).toHaveLength(3);
      expect(searches, `web_search:${locale}`).toHaveLength(3);
      expect(questions, `question:${locale}`).toHaveLength(3);
      for (const group of [edits, searches, questions]) {
        expect(new Set(group.map((item) => item.text)).size).toBe(3);
        expect(group.every((item) => item.text.trim().length > 0)).toBe(true);
      }
    }
  });
});
