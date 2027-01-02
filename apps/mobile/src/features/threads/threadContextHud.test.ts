import { describe, expect, it } from "vite-plus/test";
import {
  CLAUDE_PROMPT_CACHE_TTL_MS,
  computeThreadContextHud,
  formatCountdownMmSs,
  inferContextWindowTokens,
} from "./threadContextHud";

describe("threadContextHud", () => {
  it("infers context windows by model family", () => {
    expect(inferContextWindowTokens("gemini-4-neon")).toBe(1_000_000);
    expect(inferContextWindowTokens("gpt-5.4-codex")).toBe(400_000);
    expect(inferContextWindowTokens("claude-opus-4-6")).toBe(200_000);
  });

  it("computes context %, 5m prompt cache TTL countdown, and tok/s without extra LLM calls", () => {
    const startMs = Date.parse("2027-01-02T10:00:00Z");
    const endMs = Date.parse("2027-01-02T10:00:10Z");
    const nowMs = endMs + 90_000;

    const hud = computeThreadContextHud({
      modelId: "claude-opus-4-6",
      providerDriver: "claudeAgent",
      nowMs,
      turns: [
        {
          startedAt: new Date(startMs).toISOString(),
          completedAt: new Date(endMs).toISOString(),
          inputTokens: 160_000,
          cachedInputTokens: 120_000,
          outputTokens: 1_000,
        },
      ],
    });

    expect(hud.contextWindowTokens).toBe(200_000);
    expect(hud.contextUsedTokens).toBe(161_000);
    expect(hud.contextUsedPercent).toBe(81);
    expect(hud.isContextNearLimit).toBe(true);
    expect(hud.promptCacheWarm).toBe(true);
    expect(hud.promptCacheTtlRemainingMs).toBe(CLAUDE_PROMPT_CACHE_TTL_MS - 90_000);
    expect(formatCountdownMmSs(hud.promptCacheTtlRemainingMs)).toBe("3:30");
    expect(hud.tokensPerSecond).toBe(100);
  });

  it("marks cache cold once 5 minutes have elapsed", () => {
    const endMs = Date.parse("2027-01-02T10:00:00Z");
    const hud = computeThreadContextHud({
      modelId: "claude-sonnet-4-6",
      nowMs: endMs + CLAUDE_PROMPT_CACHE_TTL_MS + 10_000,
      turns: [{ completedAt: new Date(endMs).toISOString(), inputTokens: 1000 }],
    });
    expect(hud.promptCacheWarm).toBe(false);
    expect(hud.promptCacheTtlRemainingMs).toBe(0);
  });
});
