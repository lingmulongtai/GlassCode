import { EnvironmentId, ProjectId, RunId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "@effect/vitest";

import {
  SUPPORTED_SUGGESTION_LOCALES,
  buildClientPromptSuggestionPrompt,
  clientPromptSuggestionProviderFingerprint,
  detectConversationLanguage,
  hasAntigravityProvider,
  isMobilePromptSuggestionLanguage,
  mobilePromptSuggestions,
  normalizeSuggestionLocale,
  parseClientPromptSuggestionsOutput,
  parseClientPromptSuggestionsResult,
  pickClientPromptSuggestionCliCandidates,
  pickRecommendedPromptSuggestionModel,
  resolveEffectivePromptSuggestionLanguage,
  resolveSuggestionLanguage,
  resolveSuggestionTargetRun,
  shouldGenerateClientPromptSuggestion,
  toServerPromptSuggestionLanguage,
} from "./mobile-prompt-suggestion";

const runId = RunId.make("current");

function makeProvider(
  overrides: Omit<Partial<ServerProvider>, "instanceId" | "driver"> & {
    readonly instanceId: string;
    readonly driver: string;
  },
): ServerProvider {
  const { instanceId, driver, ...rest } = overrides;
  return {
    enabled: true,
    installed: true,
    version: "2.1.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-26T00:00:00.000Z",
    availability: "available",
    supportsTextGeneration: true,
    models: [],
    slashCommands: [],
    skills: [],
    ...rest,
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
  } as ServerProvider;
}

function makeServerConfig(
  providers: ReadonlyArray<ServerProvider>,
  settingsOverrides?: Partial<ServerConfig["settings"]>,
): ServerConfig {
  return {
    environment: {
      environmentId: EnvironmentId.make("env-1"),
      label: "MacBook",
      platform: { os: "darwin", arch: "arm64" },
      serverVersion: "0.2.0",
      capabilities: {
        fileAttachments: {},
        sideChats: true,
        freshContext: true,
      },
    },
    cwd: "/workspace/app",
    keybindingsConfigPath: "/tmp/keybindings.json",
    keybindings: [],
    issues: [],
    providers: [...providers],
    availableEditors: [],
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      ...settingsOverrides,
    },
  } as unknown as ServerConfig;
}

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
    ).toBe("ja");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: "auto",
        serverPreference: "ko",
      }),
    ).toBe("ko");
    expect(
      resolveEffectivePromptSuggestionLanguage({
        localPreference: "auto",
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

describe("resolveSuggestionTargetRun", () => {
  const makeRun = (
    id: string,
    ordinal: number,
    status: OrchestrationV2Run["status"],
    startedAt: string | null = `2026-12-26T00:0${ordinal}:00.000Z`,
  ): OrchestrationV2Run =>
    ({
      id: RunId.make(id),
      ordinal,
      status,
      startedAt,
      requestedAt: `2026-12-26T00:0${ordinal}:00.000Z`,
      completedAt: status === "completed" ? `2026-12-26T00:0${ordinal}:30.000Z` : null,
    }) as unknown as OrchestrationV2Run;

  it("returns the latest completed run directly when not steered or rolled back", () => {
    const r1 = makeRun("r1", 1, "completed");
    expect(
      resolveSuggestionTargetRun(
        { runId: r1.id, status: r1.status, startedAt: "2026-12-26T00:01:00.000Z" },
        [r1],
      ),
    ).toEqual({ runId: r1.id, status: "completed" });
  });

  it("skips never-started cancelled steer runs and rolled-back runs to the last kept completed run", () => {
    const r1 = makeRun("r1", 1, "completed");
    const r2 = makeRun("r2", 2, "completed");
    const steerCancelled = makeRun("r3", 3, "cancelled", null);
    expect(
      resolveSuggestionTargetRun(
        { runId: steerCancelled.id, status: "cancelled", startedAt: null },
        [r1, r2, steerCancelled],
      ),
    ).toEqual({ runId: r2.id, status: "completed" });

    const rolledBack = makeRun("r2-rb", 2, "rolled_back");
    expect(
      resolveSuggestionTargetRun(
        { runId: rolledBack.id, status: "rolled_back", startedAt: "2026-12-26T00:02:00.000Z" },
        [r1, rolledBack],
      ),
    ).toEqual({ runId: r1.id, status: "completed" });

    const steerAfterRollback = makeRun("r3-steer", 3, "cancelled", null);
    expect(
      resolveSuggestionTargetRun(
        { runId: steerAfterRollback.id, status: "cancelled", startedAt: null },
        [r1, rolledBack, steerAfterRollback],
      ),
    ).toEqual({ runId: r1.id, status: "completed" });
  });

  it("returns null while projection detail lags behind a skipped latestRun and does not skip started cancelled or failed runs", () => {
    const r1 = makeRun("r1", 1, "completed");
    expect(
      resolveSuggestionTargetRun(
        {
          runId: RunId.make("r2-unseen"),
          status: "rolled_back",
          startedAt: "2026-12-26T00:02:00Z",
        },
        [r1],
      ),
    ).toBeNull();

    const startedCancelled = makeRun("r2-stop", 2, "cancelled", "2026-12-26T00:02:00.000Z");
    expect(
      resolveSuggestionTargetRun(
        { runId: startedCancelled.id, status: "cancelled", startedAt: "2026-12-26T00:02:00.000Z" },
        [r1, startedCancelled],
      ),
    ).toEqual({ runId: startedCancelled.id, status: "cancelled" });

    const failed = makeRun("r2-fail", 2, "failed");
    expect(
      resolveSuggestionTargetRun(
        { runId: failed.id, status: "failed", startedAt: "2026-12-26T00:02:00.000Z" },
        [r1, failed],
      ),
    ).toEqual({ runId: failed.id, status: "failed" });
  });
});

describe("shouldGenerateClientPromptSuggestion", () => {
  it("skips non-completed runs, delegated threads, non-empty drafts, and automated prompts", () => {
    const base = {
      runStatus: "completed",
      isDelegatedThread: false,
      hasDraftText: false,
      latestUserText: "Refactor the parser",
      latestAssistantText:
        "I refactored the parser and updated the unit tests. Would you like me to commit this?",
    };
    expect(shouldGenerateClientPromptSuggestion(base)).toBe(true);
    expect(shouldGenerateClientPromptSuggestion({ ...base, runStatus: "running" })).toBe(false);
    expect(shouldGenerateClientPromptSuggestion({ ...base, runStatus: "failed" })).toBe(false);
    expect(shouldGenerateClientPromptSuggestion({ ...base, runStatus: "cancelled" })).toBe(false);
    expect(shouldGenerateClientPromptSuggestion({ ...base, isDelegatedThread: true })).toBe(false);
    expect(shouldGenerateClientPromptSuggestion({ ...base, hasDraftText: true })).toBe(false);
    expect(shouldGenerateClientPromptSuggestion({ ...base, latestUserIsAutomated: true })).toBe(
      false,
    );
    expect(shouldGenerateClientPromptSuggestion({ ...base, latestUserText: "/compact" })).toBe(
      false,
    );
    expect(shouldGenerateClientPromptSuggestion({ ...base, latestAssistantText: "   " })).toBe(
      false,
    );
  });

  it("skips trivial conversation closings and tiny replies without continuation cues", () => {
    const closingReplies = [
      "どういたしまして！",
      "了解しました。",
      "承知いたしました",
      "You're welcome!",
      "Got it.",
      "Thanks!",
      "OK",
      "Done.",
    ];
    for (const latestAssistantText of closingReplies) {
      expect(
        shouldGenerateClientPromptSuggestion({
          runStatus: "completed",
          isDelegatedThread: false,
          hasDraftText: false,
          latestUserText: "ありがとう",
          latestAssistantText,
        }),
      ).toBe(false);
    }
  });

  it("allows short replies that ask a question or offer a next step", () => {
    expect(
      shouldGenerateClientPromptSuggestion({
        runStatus: "completed",
        isDelegatedThread: false,
        hasDraftText: false,
        latestUserText: "直った？",
        latestAssistantText: "コミットしますか？",
      }),
    ).toBe(true);
    expect(
      shouldGenerateClientPromptSuggestion({
        runStatus: "completed",
        isDelegatedThread: false,
        hasDraftText: false,
        latestUserText: "Run tests",
        latestAssistantText: "Tests failed with 1 error.",
      }),
    ).toBe(true);
  });
});

describe("recommended suggestion model and CLI candidate selection", () => {
  const antigravity = makeProvider({
    instanceId: "antigravity",
    driver: "antigravity",
    displayName: "Antigravity",
    supportsTextGeneration: false,
    models: [{ slug: "gemini-3-pro", name: "Gemini 3 Pro", isCustom: false, capabilities: null }],
  });
  const claude = makeProvider({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    displayName: "Claude",
    version: "2.1.40",
    models: [
      {
        slug: "claude-opus-5-5",
        name: "Claude Opus",
        isCustom: false,
        isDefault: true,
        capabilities: null,
      },
      {
        slug: "claude-haiku-5-5",
        name: "Claude Haiku",
        shortName: "Haiku",
        isCustom: false,
        capabilities: null,
      },
    ],
  });
  const codex = makeProvider({
    instanceId: "codex",
    driver: "codex",
    displayName: "Codex",
    models: [
      {
        slug: "gpt-6.3-astra",
        name: "GPT-6.3 Astra",
        isCustom: false,
        isDefault: true,
        capabilities: null,
      },
      {
        slug: "gpt-6-luna",
        name: "GPT-6 Luna",
        shortName: "Luna",
        isCustom: false,
        capabilities: null,
      },
    ],
  });

  it("detects enabled available Antigravity providers", () => {
    expect(hasAntigravityProvider(makeServerConfig([antigravity]))).toBe(true);
    expect(hasAntigravityProvider(makeServerConfig([claude, codex]))).toBe(false);
    expect(hasAntigravityProvider(makeServerConfig([{ ...antigravity, enabled: false }]))).toBe(
      false,
    );
  });

  it("recommends a fast non-Antigravity text-generation model for official servers", () => {
    const config = makeServerConfig([antigravity, claude, codex]);
    const recommended = pickRecommendedPromptSuggestionModel(config, { nowMs: 1_000 });
    expect(recommended).toEqual({
      selection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" },
      label: "Luna",
      providerLabel: "Codex",
      driver: "codex",
    });

    const claudeOnly = makeServerConfig([antigravity, claude]);
    expect(pickRecommendedPromptSuggestionModel(claudeOnly, { nowMs: 1_000 })).toEqual({
      selection: { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-haiku-5-5" },
      label: "Haiku",
      providerLabel: "Claude",
      driver: "claudeAgent",
    });

    expect(pickRecommendedPromptSuggestionModel(makeServerConfig([antigravity]))).toBeNull();
  });

  it("orders ready one-shot CLI candidates with Haiku first and respects project overrides and binary config", () => {
    const projectId = ProjectId.make("proj-1");
    const config = makeServerConfig([antigravity, codex, claude], {
      providerInstances: {
        [ProviderInstanceId.make("claudeAgent")]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          enabled: true,
          config: { binaryPath: "/opt/homebrew/bin/claude", homePath: "/Users/dev/.claude" },
        },
        [ProviderInstanceId.make("codex")]: {
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          config: { binaryPath: "/opt/homebrew/bin/codex" },
        },
      },
    });

    const candidates = pickClientPromptSuggestionCliCandidates(config, {
      projectId,
      nowMs: 1_000,
    });
    expect(candidates).toEqual([
      {
        driver: "claudeAgent",
        instanceId: ProviderInstanceId.make("claudeAgent"),
        binaryPath: "/opt/homebrew/bin/claude",
        homePath: "/Users/dev/.claude",
        model: "haiku",
        supportsNoSessionPersistence: true,
      },
      {
        driver: "codex",
        instanceId: ProviderInstanceId.make("codex"),
        binaryPath: "/opt/homebrew/bin/codex",
        homePath: null,
        model: "gpt-6-luna",
        supportsNoSessionPersistence: true,
      },
    ]);

    const oldClaude = makeServerConfig([
      { ...claude, version: "2.0.50", auth: { status: "authenticated" } },
    ]);
    expect(
      pickClientPromptSuggestionCliCandidates(oldClaude, { nowMs: 1_000 })[0]
        ?.supportsNoSessionPersistence,
    ).toBe(false);

    const disabledInProject = makeServerConfig([claude, codex], {
      projectSettingsOverrides: {
        [projectId]: {
          providerInstances: {
            [ProviderInstanceId.make("claudeAgent")]: { enabled: false },
          },
        },
      },
    });
    expect(
      pickClientPromptSuggestionCliCandidates(disabledInProject, {
        projectId,
        nowMs: 1_000,
      }).map((candidate) => candidate.driver),
    ).toEqual(["codex"]);
  });

  it("skips providers with exhausted usage windows", () => {
    const exhaustedClaude = makeProvider({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      models: claude.models,
      usageLimits: {
        checkedAt: "2026-12-26T00:00:00.000Z",
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "5h",
            usedPercent: 100,
            resetsAt: "2026-12-26T05:00:00.000Z",
          },
        ],
      },
    });
    const config = makeServerConfig([exhaustedClaude, codex]);
    const nowMs = Date.parse("2026-12-26T01:00:00.000Z");
    expect(pickClientPromptSuggestionCliCandidates(config, { nowMs }).map((c) => c.driver)).toEqual(
      ["codex"],
    );
    expect(pickRecommendedPromptSuggestionModel(config, { nowMs })?.driver).toBe("codex");
  });

  it("honors explicit promptSuggestionModelSelection for claudeAgent instead of forcing haiku", () => {
    const withExplicitClaude = makeServerConfig([claude, codex], {
      promptSuggestionModelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus-5-5",
      },
    });
    expect(
      pickClientPromptSuggestionCliCandidates(withExplicitClaude, { nowMs: 1_000 })[0],
    ).toMatchObject({
      driver: "claudeAgent",
      model: "claude-opus-5-5",
    });

    const withExplicitUnlistedClaude = makeServerConfig([claude], {
      promptSuggestionModelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-4-6",
      },
    });
    expect(
      pickClientPromptSuggestionCliCandidates(withExplicitUnlistedClaude, { nowMs: 1_000 })[0]
        ?.model,
    ).toBe("claude-sonnet-4-6");

    const claudeWithNonTextGen = makeProvider({
      instanceId: "claudeAgent",
      driver: "claudeAgent",
      models: [
        {
          slug: "claude-no-textgen",
          name: "No TextGen",
          isCustom: false,
          supportsTextGeneration: false,
          capabilities: null,
        },
        ...claude.models,
      ],
    });
    const nonTextGenSelected = makeServerConfig([claudeWithNonTextGen], {
      promptSuggestionModelSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-no-textgen",
      },
    });
    expect(
      pickClientPromptSuggestionCliCandidates(nonTextGenSelected, { nowMs: 1_000 })[0]?.model,
    ).toBe("haiku");
  });

  it("changes provider fingerprint when providers or promptSuggestionModelSelection change", () => {
    const emptyFingerprint = clientPromptSuggestionProviderFingerprint(makeServerConfig([]));
    const readyFingerprint = clientPromptSuggestionProviderFingerprint(makeServerConfig([claude]), {
      nowMs: 1_000,
    });
    const explicitModelFingerprint = clientPromptSuggestionProviderFingerprint(
      makeServerConfig([claude], {
        promptSuggestionModelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-opus-5-5",
        },
      }),
      { nowMs: 1_000 },
    );
    expect(emptyFingerprint).toBe("none");
    expect(readyFingerprint).not.toBe(emptyFingerprint);
    expect(explicitModelFingerprint).not.toBe(readyFingerprint);
  });
});

describe("client prompt suggestion prompt & output parsing", () => {
  it("builds a language-specific prompt requesting a strict JSON array", () => {
    const prompt = buildClientPromptSuggestionPrompt({
      userText: "Androidのビルド直して",
      assistantText: "Gradle設定を修正しました。ビルドを実行しますか？",
      language: "ja",
    });
    expect(prompt).toContain("Japanese (日本語)");
    expect(prompt).toContain("Androidのビルド直して");
    expect(prompt).toContain("raw JSON array of strings");
  });

  it("parses raw JSON arrays, markdown-fenced JSON, Claude envelopes, and filters chatter", () => {
    expect(
      parseClientPromptSuggestionsOutput(
        '```json\n["ビルドを実行して確認して", "差分をまとめて", "ビルドを実行して確認して", "コミットして", "4つ目は切り捨て"]\n```',
        { runId },
      ),
    ).toEqual([
      { runId, source: "provider", origin: "client", text: "ビルドを実行して確認して" },
      { runId, source: "provider", origin: "client", text: "差分をまとめて" },
      { runId, source: "provider", origin: "client", text: "コミットして" },
    ]);

    const claudeEnvelope = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: 'Here you go: ["Run the mobile test suite", "Check the git diff"]',
    });
    expect(
      parseClientPromptSuggestionsOutput(claudeEnvelope, {
        runId,
        cliDriver: "claudeAgent",
      }),
    ).toEqual([
      { runId, source: "provider", origin: "client", text: "Run the mobile test suite" },
      { runId, source: "provider", origin: "client", text: "Check the git diff" },
    ]);

    const claudeError = JSON.stringify({
      type: "result",
      is_error: true,
      result: '["Should not appear"]',
    });
    expect(
      parseClientPromptSuggestionsOutput(claudeError, {
        runId,
        cliDriver: "claudeAgent",
      }),
    ).toEqual([]);
  });

  it("filters meta-chatter, automated notifications, user echoes, and oversized entries", () => {
    const raw = JSON.stringify([
      "Here are 3 suggestions:",
      "Delegated task completed",
      "Update on pull request #42: checks passed",
      "Fix the bug",
      "a".repeat(121),
      "Verify on Android emulator",
    ]);
    expect(
      parseClientPromptSuggestionsOutput(raw, {
        runId,
        latestUserText: "Fix the bug",
      }),
    ).toEqual([
      { runId, source: "provider", origin: "client", text: "Verify on Android emulator" },
    ]);

    expect(parseClientPromptSuggestionsOutput("[]", { runId })).toEqual([]);
    expect(parseClientPromptSuggestionsOutput("Not valid json at all", { runId })).toEqual([]);

    expect(parseClientPromptSuggestionsResult("[]", { runId })).toEqual({ status: "empty" });
    expect(parseClientPromptSuggestionsResult("```json\n[]\n```", { runId })).toEqual({
      status: "empty",
    });
    expect(parseClientPromptSuggestionsResult('{"suggestions": []}', { runId })).toEqual({
      status: "empty",
    });
    expect(
      parseClientPromptSuggestionsResult(
        JSON.stringify({ type: "result", is_error: false, result: "[]" }),
        { runId, cliDriver: "claudeAgent" },
      ),
    ).toEqual({ status: "empty" });
    expect(
      parseClientPromptSuggestionsResult(
        JSON.stringify({ type: "result", is_error: true, result: "rate limited" }),
        { runId, cliDriver: "claudeAgent" },
      ),
    ).toEqual({ status: "invalid" });
    expect(parseClientPromptSuggestionsResult("Not valid json at all", { runId })).toEqual({
      status: "invalid",
    });
    expect(parseClientPromptSuggestionsResult('["Here are 3 suggestions:"]', { runId })).toEqual({
      status: "invalid",
    });
  });
});
