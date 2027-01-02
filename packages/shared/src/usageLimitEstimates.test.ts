import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
  type UsageDay,
  type UsageProviderKind,
  type UsageSummary,
} from "@t3tools/contracts/usage";
import { describe, expect, it } from "vite-plus/test";

import { collectLimitPools, type LimitAccount } from "./usageLimits.ts";
import type { EnvironmentUsage } from "./usageMerge.ts";
import {
  accountWindowEstimateKey,
  driverToUsageProvider,
  estimateLimitPools,
  estimateLimitWindowTokens,
  mergeCalibrationObservations,
  parseCalibrationStore,
  poolWindowEstimateKey,
  poolsNeedDailyUsage,
  poolsNeedHourlyUsage,
  serializeCalibrationStore,
  windowMatchesUsageModel,
  type LimitCalibrationObservation,
  type LimitCalibrationStore,
} from "./usageLimitEstimates.ts";

function makeBucket(overrides: Partial<UsageBucket> = {}): UsageBucket {
  return {
    day: "2026-08-07" as UsageDay,
    provider: "codex",
    model: "gpt-5.4",
    totals: {
      uncachedInputTokens: 100_000,
      cachedInputTokens: 800_000,
      cacheCreationTokens: 0,
      outputTokens: 100_000,
      reasoningTokens: 20_000,
    },
    costUsd: 5,
    cacheSavingsUsd: 1,
    costSource: "modelPriced",
    records: 10,
    unpricedRecords: 0,
    sessions: 1,
    ...overrides,
  };
}

function makeSummary(
  buckets: readonly UsageBucket[],
  sources: readonly {
    readonly provider: UsageProviderKind;
    readonly hostId: string;
    readonly homePath: string;
    readonly volumeId?: string;
    readonly physicalSourceId?: string;
    readonly status?: "ok" | "partial" | "failed" | "missing";
  }[],
  options: {
    readonly timeZone?: string;
    readonly readAt?: string;
  } = {},
): UsageSummary {
  return {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: options.readAt ?? "2026-08-07T15:00:00.000Z",
    timeZone: options.timeZone ?? "UTC",
    sinceDay: "2026-07-09" as UsageDay,
    untilDay: "2026-08-07" as UsageDay,
    buckets,
    sources: sources.map((source) => ({
      fingerprint: {
        hostId: source.hostId,
        provider: source.provider,
        resolvedHomePath: source.homePath,
        volumeId: source.volumeId ?? `vol-${source.hostId}`,
        ...(source.physicalSourceId ? { physicalSourceId: source.physicalSourceId } : {}),
      },
      status: source.status ?? "ok",
      scannedFiles: 1,
      skippedFiles: 0,
      malformedRecords: 0,
      distinctSessions: 1,
      message: null,
    })),
    pricing: { status: "fresh", source: "litellm", fetchedAt: null, knownModels: 10 },
    scanDurationMs: 1,
  };
}

function makeEnv(id: string, summary: UsageSummary): EnvironmentUsage {
  return { environmentId: id as EnvironmentId, label: id, summary };
}

function makeAccount(input: {
  readonly key: string;
  readonly driver: string;
  readonly windows: readonly ServerProviderUsageWindow[];
  readonly plan?: string;
}): LimitAccount {
  return {
    key: input.key,
    driver: ProviderDriverKind.make(input.driver),
    displayName: input.key,
    email: undefined,
    plan: input.plan,
    accentColor: undefined,
    environments: [{ environmentId: "env-a" as EnvironmentId, label: "Mac" }],
    sourceLabel: null,
    redeem: null,
    limits: {
      checkedAt: "2026-08-07T15:00:00.000Z",
      windows: input.windows,
    },
  };
}

describe("driverToUsageProvider", () => {
  it("maps known drivers and rejects unsupported ones", () => {
    expect(driverToUsageProvider("codex")).toBe("codex");
    expect(driverToUsageProvider("claudeAgent")).toBe("claude");
    expect(driverToUsageProvider("antigravity")).toBe("antigravity");
    expect(driverToUsageProvider("cursor")).toBe("cursor");
    expect(driverToUsageProvider("githubCopilot")).toBe("githubCopilot");
    expect(driverToUsageProvider("opencode")).toBe("opencode");
    expect(driverToUsageProvider("pi")).toBe("pi");
    expect(driverToUsageProvider("muse")).toBe("muse");
    expect(driverToUsageProvider("grok")).toBe("grok");
    expect(driverToUsageProvider("fx")).toBeNull();
  });
});

describe("windowMatchesUsageModel", () => {
  it("filters Antigravity Gemini and 3p windows strictly by model family and excludes unresolved placeholders", () => {
    expect(windowMatchesUsageModel("antigravity", { id: "gemini-5h" }, "gemini-3-pro")).toBe(true);
    expect(windowMatchesUsageModel("antigravity", { id: "gemini-5h" }, "claude-opus-4-6")).toBe(
      false,
    );
    expect(windowMatchesUsageModel("antigravity", { id: "3p-5h" }, "claude-opus-4-6")).toBe(true);
    expect(windowMatchesUsageModel("antigravity", { id: "3p-5h" }, "gpt-5.4")).toBe(true);
    expect(windowMatchesUsageModel("antigravity", { id: "3p-5h" }, "gemini-3-pro")).toBe(false);
    expect(windowMatchesUsageModel("antigravity", { id: "3p-5h" }, "model-1535")).toBe(false);
    expect(windowMatchesUsageModel("antigravity", { id: "3p-5h" }, "antigravity-model-1535")).toBe(
      false,
    );
    expect(windowMatchesUsageModel("antigravity", { id: "3p-5h" }, "unknown")).toBe(false);
    expect(windowMatchesUsageModel("antigravity", { id: "3p-5h" }, "antigravity-unknown")).toBe(
      false,
    );
  });

  it("filters Claude model-scoped weekly windows, Cursor auto/api, OpenCode go_, and explicit modelIds/providerIds", () => {
    expect(
      windowMatchesUsageModel("claudeAgent", { id: "seven_day_sonnet" }, "claude-sonnet-4-6"),
    ).toBe(true);
    expect(
      windowMatchesUsageModel("claudeAgent", { id: "seven_day_sonnet" }, "claude-opus-4-6"),
    ).toBe(false);
    expect(windowMatchesUsageModel("claudeAgent", { id: "seven_day" }, "claude-opus-4-6")).toBe(
      true,
    );

    expect(windowMatchesUsageModel("cursor", { id: "autoPercentUsed" }, "composer-2.5")).toBe(true);
    expect(windowMatchesUsageModel("cursor", { id: "autoPercentUsed" }, "claude-opus-4-6")).toBe(
      false,
    );
    expect(windowMatchesUsageModel("cursor", { id: "apiPercentUsed" }, "claude-opus-4-6")).toBe(
      true,
    );
    expect(windowMatchesUsageModel("cursor", { id: "apiPercentUsed" }, "Auto")).toBe(false);

    expect(windowMatchesUsageModel("opencode", { id: "go_weekly" }, "opencode-go/big-pickle")).toBe(
      true,
    );
    expect(windowMatchesUsageModel("opencode", { id: "go_weekly" }, "opencode/big-pickle")).toBe(
      false,
    );

    expect(
      windowMatchesUsageModel(
        "codex",
        { id: "primary", modelIds: ["gpt-5.4"], providerIds: ["openai"] },
        "gpt-5.4",
      ),
    ).toBe(false);
    expect(
      windowMatchesUsageModel(
        "codex",
        { id: "primary", modelIds: ["openai/gpt-5.4"], providerIds: ["openai"] },
        "openai/gpt-5.4",
      ),
    ).toBe(true);
  });
});

describe("estimateLimitWindowTokens", () => {
  const nowMs = Date.parse("2026-08-07T15:00:00.000Z");

  it("reverse-calculates live remaining tokens and emits a calibration observation when >= 15% and >= 50k tokens", () => {
    const { estimate, observation } = estimateLimitWindowTokens({
      usedPercent: 25,
      windowTokens: 2_500_000,
      windowCostUsd: 4,
      windowNonCachedTokens: 500_000,
      windowOutputTokens: 200_000,
      calibrationKey: "codex:session:1",
      resetAt: "2026-08-07T18:00:00.000Z",
      nowMs,
    });

    expect(estimate).toEqual({
      estimatedRemainingTokens: 7_500_000,
      estimatedTotalTokens: 10_000_000,
      windowUsedTokens: 2_500_000,
      windowNonCachedTokens: 500_000,
      windowOutputTokens: 200_000,
      estimatedRemainingCostUsd: 12,
      estimatedTotalCostUsd: 16,
      windowUsedCostUsd: 4,
      source: "live",
      basisModels: [],
    });
    expect(observation).toEqual({
      key: "codex:session:1",
      resetAt: "2026-08-07T18:00:00.000Z",
      impliedTotalTokens: 10_000_000,
      impliedTotalCostUsd: 16,
      recordedAt: nowMs,
    });
  });

  it("blends linearly between calibrated median and live implied total for integer and fractional providers", () => {
    const samples: LimitCalibrationObservation[] = [
      {
        key: "codex:session:1",
        resetAt: "2026-08-06T12:00:00.000Z",
        impliedTotalTokens: 10_000_000,
        impliedTotalCostUsd: 20,
        recordedAt: nowMs - 86_400_000,
      },
      {
        key: "codex:session:1",
        resetAt: "2026-08-07T06:00:00.000Z",
        impliedTotalTokens: 14_000_000,
        impliedTotalCostUsd: 28,
        recordedAt: nowMs - 20_000_000,
      },
    ];
    // Integer low-volume (<50k tokens) blend band [5%, 15%]: at 10%, weight = 0.5.
    const integerLowVolume = estimateLimitWindowTokens({
      driver: "codex",
      usedPercent: 10,
      windowTokens: 20_000,
      windowCostUsd: 0.04,
      calibrationKey: "codex:session:1",
      resetAt: "2026-08-07T19:00:00.000Z",
      nowMs,
      calibrationSamples: samples,
    });
    expect(integerLowVolume.observation).toBeNull();
    expect(integerLowVolume.estimate).toMatchObject({
      estimatedTotalTokens: 6_100_000,
      estimatedRemainingTokens: 5_490_000,
      source: "blended",
    });

    const fractional = estimateLimitWindowTokens({
      driver: "antigravity",
      usedPercent: 1.75,
      windowTokens: 350_000,
      windowCostUsd: 0.7,
      calibrationKey: "antigravity:gemini-5h:1",
      resetAt: "2026-08-07T19:00:00.000Z",
      nowMs,
      calibrationSamples: samples.map((sample) => ({
        ...sample,
        key: "antigravity:gemini-5h:1",
      })),
    });
    expect(fractional.observation).toBeNull();
    expect(fractional.estimate).toMatchObject({
      estimatedTotalTokens: 16_000_000,
      estimatedRemainingTokens: 15_720_000,
      estimatedTotalCostUsd: expect.closeTo(32, 6),
      estimatedRemainingCostUsd: expect.closeTo(31.44, 6),
      source: "blended",
    });
  });

  it("relaxes live estimation to 2% for integer providers with >= 50k tokens and falls back to calibration below threshold", () => {
    const liveAtTwoPercent = estimateLimitWindowTokens({
      driver: "codex",
      usedPercent: 2,
      windowTokens: 50_000,
      windowCostUsd: 0.2,
      calibrationKey: "codex:session:1",
      resetAt: "2026-08-07T19:00:00.000Z",
      nowMs,
    });
    expect(liveAtTwoPercent.observation).toBeNull();
    expect(liveAtTwoPercent.estimate).toMatchObject({
      estimatedTotalTokens: 2_500_000,
      estimatedRemainingTokens: 2_450_000,
      source: "live",
    });

    const uncalibratedBelowThreshold = estimateLimitWindowTokens({
      driver: "codex",
      usedPercent: 1,
      windowTokens: 50_000,
      windowCostUsd: 0.2,
      calibrationKey: "codex:session:1",
      resetAt: "2026-08-07T19:00:00.000Z",
      nowMs,
    });
    expect(uncalibratedBelowThreshold).toEqual({ estimate: null, observation: null });

    const calibrated = estimateLimitWindowTokens({
      driver: "codex",
      usedPercent: 0,
      windowTokens: 0,
      windowCostUsd: 0,
      calibrationKey: "codex:session:1",
      resetAt: "2026-08-07T19:00:00.000Z",
      nowMs,
      calibrationSamples: [
        {
          key: "codex:session:1",
          resetAt: "2026-08-06T19:00:00.000Z",
          impliedTotalTokens: 10_000_000,
          impliedTotalCostUsd: 10,
          recordedAt: nowMs - 86_400_000,
          basisModel: "gpt-5.4",
          basisModelName: "GPT-5.4",
        },
      ],
    });
    expect(calibrated.observation).toBeNull();
    expect(calibrated.estimate).toMatchObject({
      estimatedRemainingTokens: 10_000_000,
      estimatedTotalTokens: 10_000_000,
      estimatedRemainingCostUsd: 10,
      source: "calibrated",
      basisModels: [{ model: "gpt-5.4", displayName: "GPT-5.4", tokens: 0, share: 1 }],
    });
  });

  it("returns 0 remaining when exhausted (100% used) if window usage or calibration exists, and null otherwise", () => {
    expect(
      estimateLimitWindowTokens({
        usedPercent: 100,
        windowTokens: 0,
        windowCostUsd: 0,
        calibrationKey: "codex:session:1",
        resetAt: "2026-08-07T19:00:00.000Z",
        nowMs,
      }).estimate,
    ).toBeNull();

    const exhausted = estimateLimitWindowTokens({
      usedPercent: 100,
      windowTokens: 4_000_000,
      windowCostUsd: 8,
      calibrationKey: "codex:session:1",
      resetAt: "2026-08-07T19:00:00.000Z",
      nowMs,
    });
    expect(exhausted.estimate).toMatchObject({
      estimatedRemainingTokens: 0,
      estimatedTotalTokens: 4_000_000,
      windowUsedTokens: 4_000_000,
      estimatedRemainingCostUsd: 0,
      source: "live",
    });
    expect(exhausted.observation?.impliedTotalTokens).toBe(4_000_000);
  });
});

describe("estimateLimitPools", () => {
  it("pro-rates the partial boundary hour for 5h windows and deduplicates shared multi-environment sources", () => {
    // now = 15:00Z, 5h window resets at 17:30Z -> windowStart = 12:30Z.
    const nowMs = Date.parse("2026-08-07T15:00:00.000Z");
    const account = makeAccount({
      key: "codex:a",
      driver: "codex",
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "Session",
          usedPercent: 50,
          resetsAt: "2026-08-07T17:30:00.000Z",
          windowDurationMins: 300,
        },
      ],
    });
    const pools = collectLimitPools([account], nowMs);
    expect(poolsNeedHourlyUsage(pools, nowMs)).toBe(true);
    expect(poolsNeedDailyUsage(pools, nowMs)).toBe(false);

    const sharedSource = { provider: "codex" as const, hostId: "mac", homePath: "/home/u/.codex" };
    const hourlyBuckets = [
      // Before window (11:00-12:00Z) -> weight 0
      makeBucket({ hourStart: "2026-08-07T11:00:00.000Z" }),
      // Partial boundary hour (12:00-13:00Z): overlap = 30m / 60m = 0.5 -> 500k tokens, $2.50
      makeBucket({ hourStart: "2026-08-07T12:00:00.000Z" }),
      // Full interior hours (13:00-14:00Z, 14:00-15:00Z): weight 1.0 each -> 2M tokens, $10
      makeBucket({ hourStart: "2026-08-07T13:00:00.000Z" }),
      makeBucket({ hourStart: "2026-08-07T14:00:00.000Z" }),
    ];
    const summary = makeSummary(hourlyBuckets, [sharedSource]);

    const result = estimateLimitPools({
      pools,
      // Duplicate the same transcript directory across two environments to verify dedupe.
      hourlyEnvironments: [makeEnv("env-a", summary), makeEnv("env-b", summary)],
      dailyEnvironments: [],
      nowMs,
    });

    const poolEstimate = result.poolWindowEstimates.get(
      poolWindowEstimateKey("codex", "session", 1),
    );
    expect(poolEstimate).toMatchObject({
      windowUsedTokens: 2_500_000,
      estimatedTotalTokens: 5_000_000,
      estimatedRemainingTokens: 2_500_000,
      windowUsedCostUsd: 12.5,
      estimatedRemainingCostUsd: 12.5,
      source: "live",
    });

    const accountEstimate = result.accountWindowEstimates.get(
      accountWindowEstimateKey("codex:a", "session", "primary"),
    );
    expect(accountEstimate).toEqual(poolEstimate);
  });

  it("pro-rates the boundary start day for 7d weekly windows and isolates Antigravity Gemini vs 3p buckets", () => {
    // now = 2026-08-07T18:00:00Z, 7d window resets at 2026-08-09T12:00:00Z -> windowStart = 2026-08-02T12:00:00Z.
    // Boundary start day 2026-08-02 (UTC): remaining fraction of day = 12h / 24h = 0.5.
    const nowMs = Date.parse("2026-08-07T18:00:00.000Z");
    const account = makeAccount({
      key: "agy:a",
      driver: "antigravity",
      windows: [
        {
          id: "gemini-7d",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 25,
          resetsAt: "2026-08-09T12:00:00.000Z",
          windowDurationMins: 7 * 24 * 60,
        },
        {
          id: "3p-7d",
          kind: "weekly",
          label: "Claude and GPT weekly",
          usedPercent: 50,
          resetsAt: "2026-08-09T12:00:00.000Z",
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    });
    const pools = collectLimitPools([account], nowMs);
    expect(poolsNeedDailyUsage(pools, nowMs)).toBe(true);

    const dailySummary = makeSummary(
      [
        // Before window -> ignored
        makeBucket({
          day: "2026-08-01" as UsageDay,
          provider: "antigravity",
          model: "gemini-3-pro",
          costUsd: 10,
        }),
        // Boundary start day -> 0.5 weight (500k tokens, $2.50)
        makeBucket({
          day: "2026-08-02" as UsageDay,
          provider: "antigravity",
          model: "gemini-3-pro",
          costUsd: 5,
        }),
        // Interior day -> 1.0 weight (1M tokens, $5)
        makeBucket({
          day: "2026-08-05" as UsageDay,
          provider: "antigravity",
          model: "gemini-3-pro",
          costUsd: 5,
        }),
        // 3p model on today -> 1.0 weight (1M tokens, $5)
        makeBucket({
          day: "2026-08-07" as UsageDay,
          provider: "antigravity",
          model: "claude-opus-4-6",
          costUsd: 5,
        }),
      ],
      [{ provider: "antigravity", hostId: "mac", homePath: "/home/u/.agy" }],
      { timeZone: "UTC" },
    );

    const result = estimateLimitPools({
      pools,
      hourlyEnvironments: [],
      dailyEnvironments: [makeEnv("env-a", dailySummary)],
      nowMs,
    });

    const gemini = result.poolWindowEstimates.get(
      poolWindowEstimateKey("antigravity", "gemini-7d", 1),
    );
    expect(gemini).toMatchObject({
      windowUsedTokens: 1_500_000,
      estimatedTotalTokens: 6_000_000,
      estimatedRemainingTokens: 4_500_000,
      windowUsedCostUsd: 7.5,
      estimatedRemainingCostUsd: 22.5,
      source: "live",
    });

    const thirdParty = result.poolWindowEstimates.get(
      poolWindowEstimateKey("antigravity", "3p-7d", 1),
    );
    expect(thirdParty).toMatchObject({
      windowUsedTokens: 1_000_000,
      estimatedTotalTokens: 2_000_000,
      estimatedRemainingTokens: 1_000_000,
      windowUsedCostUsd: 5,
      estimatedRemainingCostUsd: 5,
      source: "live",
    });
  });

  it("splits multi-account pool estimates across member accounts without double-counting", () => {
    const nowMs = Date.parse("2026-08-07T15:00:00.000Z");
    const accounts = [
      makeAccount({
        key: "codex:1",
        driver: "codex",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 60,
            resetsAt: "2026-08-07T18:00:00.000Z",
            windowDurationMins: 300,
          },
        ],
      }),
      makeAccount({
        key: "codex:2",
        driver: "codex",
        windows: [
          {
            id: "primary",
            kind: "session",
            label: "Session",
            usedPercent: 0,
            resetsAt: "2026-08-07T19:00:00.000Z",
            windowDurationMins: 300,
          },
        ],
      }),
    ];
    const pools = collectLimitPools(accounts, nowMs);
    const hourlySummary = makeSummary(
      [
        makeBucket({ hourStart: "2026-08-07T13:00:00.000Z" }),
        makeBucket({ hourStart: "2026-08-07T14:00:00.000Z" }),
      ],
      [{ provider: "codex", hostId: "mac", homePath: "/home/u/.codex" }],
    );

    const result = estimateLimitPools({
      pools,
      hourlyEnvironments: [makeEnv("env-a", hourlySummary)],
      dailyEnvironments: [],
      nowMs,
    });

    // Pool average used = 30%, window tokens = 2M -> pool total = 6,666,667, remaining (70%) = 4,666,667.
    const poolEst = result.poolWindowEstimates.get(poolWindowEstimateKey("codex", "session", 2));
    const acc1 = result.accountWindowEstimates.get(
      accountWindowEstimateKey("codex:1", "session", "primary"),
    );
    const acc2 = result.accountWindowEstimates.get(
      accountWindowEstimateKey("codex:2", "session", "primary"),
    );
    expect(poolEst?.estimatedTotalTokens).toBe(6_666_667);
    expect(acc1?.estimatedTotalTokens).toBe(3_333_334);
    expect(acc2?.estimatedTotalTokens).toBe(3_333_334);
    expect(acc1?.estimatedRemainingTokens).toBe(1_333_333);
    expect(acc2?.estimatedRemainingTokens).toBe(3_333_334);
    expect((acc1?.estimatedRemainingTokens ?? 0) + (acc2?.estimatedRemainingTokens ?? 0)).toBe(
      poolEst?.estimatedRemainingTokens,
    );
  });

  it("pro-rates an in-progress boundary hour by elapsed time and respects non-UTC day boundaries", () => {
    // Current hour started at 15:00Z, now is 15:20Z (20m elapsed), window started at 15:10Z (10m overlap) -> weight 0.5.
    const nowMs = Date.parse("2026-08-07T15:20:00.000Z");
    const shortAccount = makeAccount({
      key: "codex:in-progress",
      driver: "codex",
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "Session",
          usedPercent: 25,
          resetsAt: "2026-08-07T20:10:00.000Z",
          windowDurationMins: 300,
        },
      ],
    });
    const hourlySummary = makeSummary(
      [makeBucket({ hourStart: "2026-08-07T15:00:00.000Z", costUsd: 0, unpricedRecords: 10 })],
      [{ provider: "codex", hostId: "mac", homePath: "/home/u/.codex" }],
    );
    const shortResult = estimateLimitPools({
      pools: collectLimitPools([shortAccount], nowMs),
      hourlyEnvironments: [makeEnv("env-a", hourlySummary)],
      dailyEnvironments: [],
      nowMs,
    });
    const shortEst = shortResult.poolWindowEstimates.get(
      poolWindowEstimateKey("codex", "session", 1),
    );
    expect(shortEst).toMatchObject({
      windowUsedTokens: 500_000,
      estimatedTotalTokens: 2_000_000,
      estimatedRemainingTokens: 1_500_000,
      windowUsedCostUsd: null,
      estimatedRemainingCostUsd: null,
      estimatedTotalCostUsd: null,
      source: "live",
    });

    // Asia/Tokyo (UTC+9): 2026-08-02 JST spans [2026-08-01T15:00Z, 2026-08-02T15:00Z].
    // Window starts at 2026-08-02T03:00Z (12:00 JST) -> boundary day 2026-08-02 has weight 12h/24h = 0.5.
    const tokyoNowMs = Date.parse("2026-08-08T03:00:00.000Z");
    const weeklyAccount = makeAccount({
      key: "claude:tokyo",
      driver: "claudeAgent",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 50,
          resetsAt: "2026-08-09T03:00:00.000Z",
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    });
    const tokyoSummary = makeSummary(
      [
        makeBucket({
          day: "2026-08-02" as UsageDay,
          provider: "claude",
          model: "claude-sonnet-4-6",
          costUsd: 10,
        }),
        makeBucket({
          day: "2026-08-05" as UsageDay,
          provider: "claude",
          model: "claude-sonnet-4-6",
          costUsd: 10,
        }),
      ],
      [{ provider: "claude", hostId: "mac", homePath: "/home/u/.claude" }],
      { timeZone: "Asia/Tokyo" },
    );
    const tokyoResult = estimateLimitPools({
      pools: collectLimitPools([weeklyAccount], tokyoNowMs),
      hourlyEnvironments: [],
      dailyEnvironments: [makeEnv("env-a", tokyoSummary)],
      nowMs: tokyoNowMs,
    });
    expect(
      tokyoResult.poolWindowEstimates.get(poolWindowEstimateKey("claudeAgent", "seven_day", 1)),
    ).toMatchObject({
      windowUsedTokens: 1_500_000,
      estimatedTotalTokens: 3_000_000,
      estimatedRemainingTokens: 1_500_000,
      windowUsedCostUsd: 15,
      estimatedRemainingCostUsd: 15,
    });
  });

  it("ignores suppressed session windows without emitting calibration observations", () => {
    const nowMs = Date.parse("2026-08-07T15:00:00.000Z");
    const account = makeAccount({
      key: "codex:suppressed",
      driver: "codex",
      windows: [
        {
          id: "primary",
          kind: "session",
          label: "Session",
          usedPercent: 10,
          resetsAt: "2026-08-07T18:00:00.000Z",
          windowDurationMins: 300,
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 100,
          resetsAt: "2026-08-10T18:00:00.000Z",
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    });
    const pools = collectLimitPools([account], nowMs);
    const calibration: LimitCalibrationStore = {
      [poolWindowEstimateKey("codex", "session", 1)]: [
        {
          key: poolWindowEstimateKey("codex", "session", 1),
          resetAt: "2026-08-06T18:00:00.000Z",
          impliedTotalTokens: 8_000_000,
          impliedTotalCostUsd: 10,
          recordedAt: nowMs - 86_400_000,
        },
      ],
    };
    const result = estimateLimitPools({
      pools,
      hourlyEnvironments: [],
      dailyEnvironments: [],
      nowMs,
      calibration,
    });
    const sessionEst = result.poolWindowEstimates.get(poolWindowEstimateKey("codex", "session", 1));
    expect(sessionEst).toMatchObject({
      estimatedRemainingTokens: 0,
      estimatedTotalTokens: 8_000_000,
      source: "calibrated",
      blockedByWeekly: true,
    });
    expect(result.observations).toEqual([]);
  });

  it("estimates Antigravity gemini-5h at 4.96% with 59M tokens, suppresses 3p-5h when 3p-weekly is exhausted, and caps session by weekly ceiling", () => {
    const nowMs = Date.parse("2026-08-07T15:00:00.000Z");
    const account = makeAccount({
      key: "agy:live",
      driver: "antigravity",
      windows: [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: 4.9649,
          resetsAt: "2026-08-07T19:00:00.000Z",
          windowDurationMins: 300,
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 20,
          resetsAt: "2026-08-12T15:00:00.000Z",
          windowDurationMins: 7 * 24 * 60,
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT session",
          usedPercent: 0,
          windowDurationMins: 300,
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT weekly",
          usedPercent: 100,
          resetsAt: "2026-08-12T15:00:00.000Z",
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    });
    const pools = collectLimitPools([account], nowMs);

    const agySource = { provider: "antigravity" as const, hostId: "mac", homePath: "/home/u/.agy" };
    const hourlySummary = makeSummary(
      [
        makeBucket({
          hourStart: "2026-08-07T14:00:00.000Z",
          provider: "antigravity",
          model: "gemini-4-neon-high",
          totals: {
            uncachedInputTokens: 4_000_000,
            cachedInputTokens: 35_000_000,
            cacheCreationTokens: 0,
            outputTokens: 1_000_000,
            reasoningTokens: 0,
          },
          costUsd: 5,
        }),
        makeBucket({
          hourStart: "2026-08-07T14:00:00.000Z",
          provider: "antigravity",
          model: "gemini-4-neon",
          totals: {
            uncachedInputTokens: 2_000_000,
            cachedInputTokens: 16_100_000,
            cacheCreationTokens: 0,
            outputTokens: 1_000_000,
            reasoningTokens: 0,
          },
          costUsd: 2.5,
        }),
      ],
      [agySource],
    );
    const dailySummary = makeSummary(
      [
        makeBucket({
          day: "2026-08-06" as UsageDay,
          provider: "antigravity",
          model: "gemini-4-neon",
          totals: {
            uncachedInputTokens: 50_000_000,
            cachedInputTokens: 440_000_000,
            cacheCreationTokens: 0,
            outputTokens: 10_000_000,
            reasoningTokens: 0,
          },
          costUsd: 60,
        }),
        makeBucket({
          day: "2026-08-06" as UsageDay,
          provider: "antigravity",
          model: "claude-opus-5-5-high",
          totals: {
            uncachedInputTokens: 10_000_000,
            cachedInputTokens: 50_000_000,
            cacheCreationTokens: 0,
            outputTokens: 5_000_000,
            reasoningTokens: 0,
          },
          costUsd: 40,
        }),
        makeBucket({
          day: "2026-08-07" as UsageDay,
          provider: "antigravity",
          model: "claude-opus-5-5",
          totals: {
            uncachedInputTokens: 5_000_000,
            cachedInputTokens: 13_000_000,
            cacheCreationTokens: 0,
            outputTokens: 2_000_000,
            reasoningTokens: 0,
          },
          costUsd: 12,
        }),
        makeBucket({
          day: "2026-08-07" as UsageDay,
          provider: "antigravity",
          model: "antigravity-model-1535",
          totals: {
            uncachedInputTokens: 50_000_000,
            cachedInputTokens: 0,
            cacheCreationTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
          },
          costUsd: 0,
        }),
      ],
      [agySource],
    );

    const result = estimateLimitPools({
      pools,
      hourlyEnvironments: [makeEnv("env-a", hourlySummary)],
      dailyEnvironments: [makeEnv("env-a", dailySummary)],
      nowMs,
    });

    // gemini-5h: 59.1M tokens at 4.9649% -> total ~1.190B, remaining ~1.131B (weekly remaining is 2B so uncapped).
    const geminiSession = result.poolWindowEstimates.get(
      poolWindowEstimateKey("antigravity", "gemini-5h", 1),
    );
    expect(geminiSession).toBeDefined();
    expect(geminiSession?.source).toBe("live");
    expect(geminiSession?.windowUsedTokens).toBe(59_100_000);
    expect(geminiSession?.estimatedRemainingTokens).toBeGreaterThan(1_100_000_000);
    expect(geminiSession?.blockedByWeekly).toBeUndefined();
    expect(geminiSession?.basisModels).toEqual([
      {
        model: "gemini-4-neon",
        displayName: "Gemini 4 Neon",
        tokens: 59_100_000,
        share: 1,
      },
    ]);
    expect(result.observations.find((obs) => obs.key === "antigravity:gemini-5h:1")).toMatchObject({
      basisModel: "gemini-4-neon",
      basisModelName: "Gemini 4 Neon",
    });

    // 3p-5h: blocked by exhausted 3p-weekly -> 0 remaining, blockedByWeekly true, inherits Claude Opus 5.5, no calibration emitted.
    const thirdPartySession = result.poolWindowEstimates.get(
      poolWindowEstimateKey("antigravity", "3p-5h", 1),
    );
    expect(thirdPartySession).toMatchObject({
      estimatedRemainingTokens: 0,
      blockedByWeekly: true,
      basisModels: [
        {
          model: "claude-opus-5-5",
          displayName: "Claude Opus 5.5",
          tokens: 85_000_000,
          share: 1,
        },
      ],
    });
    expect(result.observations.some((obs) => obs.key === "antigravity:3p-5h:1")).toBe(false);

    // Now make gemini-weekly 90% used so weekly remaining (~55.6M) is below gemini-5h remaining (~1.13B) -> session gets capped!
    const tighterAccount = makeAccount({
      key: "agy:capped",
      driver: "antigravity",
      windows: [account.limits.windows[0]!, { ...account.limits.windows[1]!, usedPercent: 90 }],
    });
    const cappedResult = estimateLimitPools({
      pools: collectLimitPools([tighterAccount], nowMs),
      hourlyEnvironments: [makeEnv("env-a", hourlySummary)],
      dailyEnvironments: [makeEnv("env-a", dailySummary)],
      nowMs,
    });
    const cappedWeekly = cappedResult.poolWindowEstimates.get(
      poolWindowEstimateKey("antigravity", "gemini-weekly", 1),
    );
    const cappedSession = cappedResult.poolWindowEstimates.get(
      poolWindowEstimateKey("antigravity", "gemini-5h", 1),
    );
    expect(cappedWeekly?.estimatedRemainingTokens).toBeLessThan(100_000_000);
    expect(cappedSession?.estimatedRemainingTokens).toBe(cappedWeekly?.estimatedRemainingTokens);
    expect(cappedSession?.estimatedRemainingCostUsd).toBeCloseTo(
      cappedWeekly?.estimatedRemainingCostUsd ?? 0,
      5,
    );
    expect(cappedSession?.estimatedTotalTokens).toBeGreaterThan(1_100_000_000);
  });

  it("aggregates, deduplicates variant suffixes, and keeps top 3 basis models sorted by share", () => {
    const nowMs = Date.parse("2026-08-07T15:00:00.000Z");
    const account = makeAccount({
      key: "claude:multi-model",
      driver: "claudeAgent",
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent: 40,
          resetsAt: "2026-08-07T18:00:00.000Z",
          windowDurationMins: 300,
        },
      ],
    });
    const hourlySummary = makeSummary(
      [
        makeBucket({
          hourStart: "2026-08-07T14:00:00.000Z",
          provider: "claude",
          model: "claude-opus-5-5-high",
          totals: {
            uncachedInputTokens: 300_000,
            cachedInputTokens: 0,
            cacheCreationTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
          },
        }),
        makeBucket({
          hourStart: "2026-08-07T14:00:00.000Z",
          provider: "claude",
          model: "claude-opus-5-5",
          totals: {
            uncachedInputTokens: 200_000,
            cachedInputTokens: 0,
            cacheCreationTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
          },
        }),
        makeBucket({
          hourStart: "2026-08-07T14:00:00.000Z",
          provider: "claude",
          model: "claude-sonnet-4-6-medium",
          totals: {
            uncachedInputTokens: 300_000,
            cachedInputTokens: 0,
            cacheCreationTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
          },
        }),
        makeBucket({
          hourStart: "2026-08-07T14:00:00.000Z",
          provider: "claude",
          model: "claude-haiku-4-5-extra-low",
          totals: {
            uncachedInputTokens: 150_000,
            cachedInputTokens: 0,
            cacheCreationTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
          },
        }),
        makeBucket({
          hourStart: "2026-08-07T14:00:00.000Z",
          provider: "claude",
          model: "claude-fable-5-1-low",
          totals: {
            uncachedInputTokens: 50_000,
            cachedInputTokens: 0,
            cacheCreationTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
          },
        }),
      ],
      [{ provider: "claude", hostId: "mac", homePath: "/home/u/.claude" }],
    );

    const result = estimateLimitPools({
      pools: collectLimitPools([account], nowMs),
      hourlyEnvironments: [makeEnv("env-a", hourlySummary)],
      dailyEnvironments: [],
      nowMs,
    });

    const est = result.poolWindowEstimates.get(
      poolWindowEstimateKey("claudeAgent", "five_hour", 1),
    );
    expect(est?.basisModels).toEqual([
      {
        model: "claude-opus-5-5",
        displayName: "Claude Opus 5.5",
        tokens: 500_000,
        share: 0.5,
      },
      {
        model: "claude-sonnet-4-6",
        displayName: "Claude Sonnet 4.6",
        tokens: 300_000,
        share: 0.3,
      },
      {
        model: "claude-haiku-4-5",
        displayName: "Claude Haiku 4.5",
        tokens: 150_000,
        share: 0.15,
      },
    ]);
  });

  it("excludes GitHub Copilot request-multiplier quotas from hourly/daily fetches and linear token extrapolation", () => {
    const nowMs = Date.parse("2026-08-07T15:00:00.000Z");
    const account = makeAccount({
      key: "copilot:a",
      driver: "githubCopilot",
      windows: [
        {
          id: "premium_interactions",
          kind: "monthly",
          label: "Monthly",
          usedPercent: 40,
          resetsAt: "2026-09-01T00:00:00.000Z",
          windowDurationMins: 31 * 24 * 60,
          overageAllowed: true,
        },
        {
          id: "chat",
          kind: "monthly",
          label: "Monthly chat",
          usedPercent: 20,
          resetsAt: "2026-09-01T00:00:00.000Z",
          windowDurationMins: 31 * 24 * 60,
        },
      ],
    });
    const pools = collectLimitPools([account], nowMs);
    expect(poolsNeedHourlyUsage(pools, nowMs)).toBe(false);
    expect(poolsNeedDailyUsage(pools, nowMs)).toBe(false);

    const dailySummary = makeSummary(
      [
        makeBucket({
          day: "2026-08-05" as UsageDay,
          provider: "githubCopilot",
          model: "claude-sonnet-4.6",
          totals: {
            uncachedInputTokens: 2_000_000,
            cachedInputTokens: 8_000_000,
            cacheCreationTokens: 0,
            outputTokens: 500_000,
            reasoningTokens: 0,
          },
          costUsd: 25,
        }),
      ],
      [{ provider: "githubCopilot", hostId: "mac", homePath: "/home/u/.copilot" }],
    );

    const calibration: LimitCalibrationStore = {
      [poolWindowEstimateKey("githubCopilot", "premium_interactions", 1)]: [
        {
          key: poolWindowEstimateKey("githubCopilot", "premium_interactions", 1),
          resetAt: "2026-08-01T00:00:00.000Z",
          impliedTotalTokens: 50_000_000,
          impliedTotalCostUsd: 100,
          recordedAt: nowMs - 86_400_000,
        },
      ],
    };

    const result = estimateLimitPools({
      pools,
      hourlyEnvironments: [],
      dailyEnvironments: [makeEnv("env-a", dailySummary)],
      nowMs,
      calibration,
    });
    expect(result.poolWindowEstimates.size).toBe(0);
    expect(result.accountWindowEstimates.size).toBe(0);
    expect(result.observations).toEqual([]);

    expect(
      estimateLimitWindowTokens({
        driver: "githubCopilot",
        usedPercent: 40,
        windowTokens: 10_500_000,
        windowCostUsd: 25,
        calibrationKey: "githubCopilot:premium_interactions:1",
        resetAt: "2026-09-01T00:00:00.000Z",
        nowMs,
      }),
    ).toEqual({ estimate: null, observation: null });
  });
});

describe("calibration store persistence helpers", () => {
  it("deduplicates same reset window, caps at 8 distinct windows, persists basisModel, and parses legacy JSON safely", () => {
    let store: LimitCalibrationStore = {};
    for (let index = 0; index < 10; index += 1) {
      const resetAt = `2026-08-${String(index + 1).padStart(2, "0")}T12:00:00.000Z`;
      const merged = mergeCalibrationObservations(store, [
        {
          key: "codex:session:1",
          resetAt,
          impliedTotalTokens: (index + 1) * 1_000_000,
          impliedTotalCostUsd: index + 1,
          recordedAt: 1_000 + index,
          basisModel: "gpt-5.4",
          basisModelName: "GPT-5.4",
        },
      ]);
      expect(merged.changed).toBe(true);
      store = merged.store;
    }

    expect(store["codex:session:1"]).toHaveLength(8);
    expect(store["codex:session:1"]?.[0]?.impliedTotalTokens).toBe(10_000_000);
    expect(store["codex:session:1"]?.[0]?.basisModel).toBe("gpt-5.4");
    expect(store["codex:session:1"]?.[0]?.basisModelName).toBe("GPT-5.4");

    // Repeating nearly identical value for the same resetAt (within 1%) is a no-op.
    const unchanged = mergeCalibrationObservations(store, [
      {
        key: "codex:session:1",
        resetAt: "2026-08-10T12:00:30.000Z",
        impliedTotalTokens: 10_050_000,
        impliedTotalCostUsd: 10.05,
        recordedAt: 2_000,
        basisModel: "gpt-5.4",
        basisModelName: "GPT-5.4",
      },
    ]);
    expect(unchanged.changed).toBe(false);

    // Round-trip serialization preserves basisModel fields and parses legacy entries without them.
    const roundTripped = parseCalibrationStore(serializeCalibrationStore(store));
    expect(roundTripped).toEqual(store);
    const legacy = parseCalibrationStore(
      JSON.stringify({
        "codex:session:1": [
          {
            key: "codex:session:1",
            resetAt: "2026-08-01T12:00:00.000Z",
            impliedTotalTokens: 5_000_000,
            impliedTotalCostUsd: 5,
            recordedAt: 500,
          },
        ],
      }),
    );
    expect(legacy["codex:session:1"]?.[0]).toEqual({
      key: "codex:session:1",
      resetAt: "2026-08-01T12:00:00.000Z",
      impliedTotalTokens: 5_000_000,
      impliedTotalCostUsd: 5,
      recordedAt: 500,
    });
    expect(parseCalibrationStore("{not json")).toEqual({});
    expect(parseCalibrationStore(null)).toEqual({});
  });

  it("ignores older recordedAt observations and keeps duplicate-key batches idempotent", () => {
    const resetAt = "2026-08-15T12:00:00.000Z";
    const newer: LimitCalibrationObservation = {
      key: "antigravity:gemini-weekly:1",
      resetAt,
      impliedTotalTokens: 100_000_000,
      impliedTotalCostUsd: 12,
      recordedAt: 20_000,
      basisModel: "gemini-4-neon",
    };
    const older: LimitCalibrationObservation = {
      key: "antigravity:gemini-weekly:1",
      resetAt,
      impliedTotalTokens: 80_000_000,
      impliedTotalCostUsd: 9,
      recordedAt: 10_000,
      basisModel: "gemini-4-neon",
    };

    const first = mergeCalibrationObservations({}, [newer]);
    expect(first.changed).toBe(true);

    // An older background view reporting a different total for the same reset window must not
    // overwrite the newer entry and trigger a ping-pong update loop.
    const stale = mergeCalibrationObservations(first.store, [older]);
    expect(stale.changed).toBe(false);
    expect(stale.store["antigravity:gemini-weekly:1"]?.[0]?.impliedTotalTokens).toBe(100_000_000);

    // Duplicate observations for the same (key, resetAt) in one batch must collapse deterministically
    // and be idempotent on the second merge.
    const batch = [older, newer];
    const mergedBatch = mergeCalibrationObservations({}, batch);
    expect(mergedBatch.changed).toBe(true);
    expect(mergedBatch.store["antigravity:gemini-weekly:1"]?.[0]?.impliedTotalTokens).toBe(
      100_000_000,
    );
    const repeatBatch = mergeCalibrationObservations(mergedBatch.store, batch);
    expect(repeatBatch.changed).toBe(false);
  });
});
