import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { UsageDay } from "@t3tools/contracts/usage";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./usageProviders", () => ({
  PROVIDER_ORDER: ["codex", "claude", "grok", "cursor", "opencode", "antigravity", "pi", "muse"],
}));

import { buildChartDays, MAX_USAGE_CHART_BARS } from "./usageChartData";

function makeDaily(day: string, claudeCost: number, codexCost: number): DailyTotals {
  return {
    day: UsageDay.make(day),
    costUsd: claudeCost + codexCost,
    totalTokens: Math.round((claudeCost + codexCost) * 1000),
    byProvider: new Map([
      [
        "claude",
        {
          provider: "claude",
          costUsd: claudeCost,
          totalTokens: Math.round(claudeCost * 1000),
          inputTokens: 0,
          uncachedInputTokens: 0,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          unpricedRecords: 0,
          records: 0,
          categoryCost: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, unsplit: claudeCost },
          speedCost: { standard: claudeCost, fast: 0, ultrafast: 0, premium: 0 },
        },
      ],
      [
        "codex",
        {
          provider: "codex",
          costUsd: codexCost,
          totalTokens: Math.round(codexCost * 1000),
          inputTokens: 0,
          uncachedInputTokens: 0,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          unpricedRecords: 0,
          records: 0,
          categoryCost: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, unsplit: codexCost },
          speedCost: { standard: codexCost, fast: 0, ultrafast: 0, premium: 0 },
        },
      ],
    ]),
  };
}

describe("buildChartDays", () => {
  it("keeps one bar per day up to MAX_USAGE_CHART_BARS", () => {
    const days = Array.from({ length: MAX_USAGE_CHART_BARS }, (_, i) => {
      const date = new Date(Date.UTC(2026, 0, 1 + i));
      return date.toISOString().slice(0, 10);
    });
    const daily = [makeDaily(days[0]!, 1.5, 0.5), makeDaily(days[10]!, 2, 0)];

    const result = buildChartDays(days, daily, "cost");
    expect(result).toHaveLength(MAX_USAGE_CHART_BARS);
    expect(result[0]?.total).toBe(2);
    expect(result[10]?.total).toBe(2);
  });

  it("buckets consecutive days into at most MAX_USAGE_CHART_BARS while preserving provider sums", () => {
    const totalDays = 200;
    const days = Array.from({ length: totalDays }, (_, i) => {
      const date = new Date(Date.UTC(2026, 0, 1 + i));
      return date.toISOString().slice(0, 10);
    });
    const daily = days.map((day) => makeDaily(day, 1, 2));

    const result = buildChartDays(days, daily, "cost");
    expect(result.length).toBeLessThanOrEqual(MAX_USAGE_CHART_BARS);
    const totalSum = result.reduce((sum, entry) => sum + entry.total, 0);
    expect(totalSum).toBe(totalDays * 3);
    const claudeSum = result.reduce(
      (sum, entry) => sum + (entry.values.find((v) => v.provider === "claude")?.value ?? 0),
      0,
    );
    expect(claudeSum).toBe(totalDays * 1);
  });
});
