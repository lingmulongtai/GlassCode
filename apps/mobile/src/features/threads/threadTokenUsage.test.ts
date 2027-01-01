import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { TurnTokenUsage } from "@t3tools/contracts/providerRuntime";
import { UsageDay, type UsageBucket } from "@t3tools/contracts/usage";
import {
  poolWindowEstimateKey,
  type LimitWindowTokenEstimate,
} from "@t3tools/shared/usageLimitEstimates";
import type { LimitPool } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  aggregateProjectTokenUsage,
  aggregateThreadTokenUsage,
  buildModelRateMapFromUsageSummary,
  canonicalizeModelSlug,
  classifyProjectThreadStatus,
  estimateThreadLimitShares,
  formatThreadModelName,
  MAX_PROJECT_USAGE_THREADS,
  selectInactiveThreadsToSettle,
  sortProjectThreadsForUsageFetch,
} from "./threadTokenUsage";

type TurnInput = Pick<
  OrchestrationV2ProviderTurn,
  "status" | "turnTokenUsage" | "model" | "promptDropped"
>;

function makeTurn(
  turnTokenUsage: TurnTokenUsage | undefined,
  extra?: Partial<TurnInput>,
): TurnInput {
  return {
    status: "completed",
    ...(turnTokenUsage === undefined ? {} : { turnTokenUsage }),
    ...extra,
  };
}

function makeBucket(overrides: Partial<UsageBucket> = {}): UsageBucket {
  return {
    day: UsageDay.make("2026-12-20"),
    provider: "antigravity",
    model: "gemini-4-neon",
    totals: {
      uncachedInputTokens: 1_000_000,
      cachedInputTokens: 4_000_000,
      cacheCreationTokens: 0,
      outputTokens: 100_000,
      reasoningTokens: 40_000,
    },
    costUsd: 5.1,
    cacheSavingsUsd: 11.4,
    categoryCostUsd: {
      input: 3.0,
      cacheRead: 0.6,
      cacheWrite: 0,
      output: 1.5,
    },
    costSource: "modelPriced",
    records: 10,
    unpricedRecords: 0,
    sessions: 2,
    ...overrides,
  };
}

function makeThreadShell(overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    environmentId: EnvironmentId.make("env-1"),
    id: ThreadId.make("thread-1"),
    projectId: "proj-1" as EnvironmentThreadShell["projectId"],
    title: "Test thread",
    branch: null,
    worktreePath: null,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T01:00:00.000Z",
    archivedAt: null,
    settledAt: null,
    snoozedAt: null,
    snoozedUntil: null,
    pinnedAt: null,
    lastVisitedAt: null,
    latestUserMessageAt: null,
    latestRun: null,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    blockedOnThreadWait: false,
    connectionPhase: "connected",
    remoteWorking: false,
    modelSelection: {
      instanceId: "antigravity" as EnvironmentThreadShell["modelSelection"]["instanceId"],
      model: "gemini-4-neon",
    },
    providerInstanceHistory: [],
    pendingBackgroundTasks: [],
    pullRequests: [],
    tags: [],
    source: {} as EnvironmentThreadShell["source"],
    ...overrides,
  } as EnvironmentThreadShell;
}

describe("threadTokenUsage", () => {
  describe("model canonicalization & formatting", () => {
    it("collapses effort and context suffixes and formats cleanly via formatModelSlugName", () => {
      expect(canonicalizeModelSlug("gemini-4-neon-high")).toBe("gemini-4-neon");
      expect(canonicalizeModelSlug("gemini-4-neon-xhigh")).toBe("gemini-4-neon");
      expect(canonicalizeModelSlug("claude-opus-5-5[1m]")).toBe("claude-opus-5-5");
      expect(canonicalizeModelSlug("gpt-5.2(high)")).toBe("gpt-5.2");
      expect(canonicalizeModelSlug("openai.gpt-5.4-codex-medium")).toBe("gpt-5.4-codex");
      expect(canonicalizeModelSlug("antigravity-model-1532")).toBe("gemini-4-neon");
      expect(canonicalizeModelSlug("antigravity-model-1556")).toBe("gemini-helium");
      expect(canonicalizeModelSlug("antigravity-model-1559")).toBe("gemini-helium");
      expect(canonicalizeModelSlug("antigravity-model-1562")).toBe("gemini-helium");
      expect(canonicalizeModelSlug("gemini-helium-tiered-xhigh")).toBe("gemini-helium");
      expect(canonicalizeModelSlug("gemini-helium-xhigh")).toBe("gemini-helium");
      expect(canonicalizeModelSlug("gemini-4-helium")).toBe("gemini-helium");
      expect(canonicalizeModelSlug("claude-sonnet-4.6")).toBe("claude-sonnet-4-6");
      expect(canonicalizeModelSlug("claude-sonnet-4.6-high")).toBe("claude-sonnet-4-6");
      expect(canonicalizeModelSlug("github-copilot/claude-sonnet-4.6")).toBe(
        "github-copilot/claude-sonnet-4-6",
      );

      expect(formatThreadModelName("gemini-4-neon-high")).toBe("Gemini 4 Neon");
      expect(formatThreadModelName("gemini-helium-tiered-xhigh")).toBe("Gemini Helium");
      expect(formatThreadModelName("gemini-4-helium")).toBe("Gemini Helium");
      expect(formatThreadModelName("antigravity-model-1562")).toBe("Gemini Helium");
      expect(formatThreadModelName("anthropic/claude-opus-4-6-medium")).toBe("Claude Opus 4.6");
      expect(formatThreadModelName("github-copilot/claude-sonnet-4.6")).toBe("Claude Sonnet 4.6");
      expect(formatThreadModelName("gpt-5.4-codex-xhigh")).toBe("GPT-5.4-Codex");
    });
  });

  describe("aggregateThreadTokenUsage", () => {
    it("never double-counts cachedInputTokens, cacheCreationTokens, or reasoningTokens", () => {
      // Matches real TurnTokenUsage DB sample where inputTokens already includes cachedInputTokens.
      const summary = aggregateThreadTokenUsage({
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 5_481_295,
            cachedInputTokens: 5_421_091,
            outputTokens: 28_411,
            reasoningTokens: 12_000,
            hasSubagents: false,
            models: ["gemini-4-neon-high"],
          }),
        ],
      });

      expect(summary.totalTurns).toBe(1);
      expect(summary.measuredTurns).toBe(1);
      expect(summary.unmeasuredTurns).toBe(0);
      expect(summary.inputTokens).toBe(5_481_295);
      expect(summary.cachedInputTokens).toBe(5_421_091);
      expect(summary.uncachedInputTokens).toBe(5_481_295 - 5_421_091);
      expect(summary.outputTokens).toBe(28_411);
      expect(summary.reasoningTokens).toBe(12_000);
      expect(summary.totalTokens).toBe(5_481_295 + 28_411);
      expect(summary.cacheHitRate).toBeCloseTo(5_421_091 / 5_481_295, 5);
    });

    it("counts complete, partial, unavailable, missing, and dropped turns honestly", () => {
      const summary = aggregateThreadTokenUsage({
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 100_000,
            cachedInputTokens: 80_000,
            outputTokens: 5_000,
            hasSubagents: false,
            models: ["claude-opus-4-6-high"],
          }),
          makeTurn(
            {
              usageStatus: "partial",
              usageScope: "main_agent",
              inputTokens: 50_000,
              outputTokens: 1_000,
              hasSubagents: false,
            },
            { status: "interrupted", model: "claude-opus-4-6-medium" },
          ),
          makeTurn({
            usageStatus: "unavailable",
            usageScope: "main_agent",
            hasSubagents: false,
          }),
          makeTurn(undefined, { status: "running" }),
          makeTurn(undefined, { promptDropped: true }),
        ],
      });

      expect(summary.totalTurns).toBe(4);
      expect(summary.measuredTurns).toBe(2);
      expect(summary.unmeasuredTurns).toBe(2);
      expect(summary.partialTurns).toBe(1);
      expect(summary.totalTokens).toBe(156_000);
      expect(summary.byModel).toHaveLength(1);
      expect(summary.byModel[0]?.displayName).toBe("Claude Opus 4.6");
      expect(summary.byModel[0]?.turns).toBe(2);
    });

    it("includes otherUsage ledger counts without double-counting and falls back to fallbackModel", () => {
      const summary = aggregateThreadTokenUsage({
        fallbackModel: "gpt-5.4-codex-low",
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 100_000,
            cachedInputTokens: 60_000,
            cacheCreationTokens: 10_000,
            outputTokens: 4_000,
            otherUsage: { inputTokens: 20_000, outputTokens: 2_000 },
            hasSubagents: true,
          }),
        ],
      });

      expect(summary.inputTokens).toBe(120_000);
      expect(summary.uncachedInputTokens).toBe(50_000);
      expect(summary.cachedInputTokens).toBe(60_000);
      expect(summary.cacheCreationTokens).toBe(10_000);
      expect(summary.outputTokens).toBe(6_000);
      expect(summary.otherTokens).toBe(22_000);
      expect(summary.totalTokens).toBe(126_000);
      expect(summary.byModel[0]?.displayName).toBe("GPT-5.4-Codex");
    });

    it("sorts multiple models by totalTokens descending and splits multi-model turns cleanly", () => {
      const summary = aggregateThreadTokenUsage({
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 200_000,
            outputTokens: 10_000,
            hasSubagents: false,
            models: ["gemini-4-neon-high"],
          }),
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 500_000,
            outputTokens: 20_000,
            hasSubagents: false,
            models: ["claude-opus-4-6-high"],
          }),
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 101,
            outputTokens: 11,
            hasSubagents: false,
            models: ["gemini-4-neon-low", "claude-opus-4-6-medium"],
          }),
        ],
      });

      expect(summary.byModel.map((row) => row.displayName)).toEqual([
        "Claude Opus 4.6",
        "Gemini 4 Neon",
      ]);
      const summed = summary.byModel.reduce((acc, row) => acc + row.totalTokens, 0);
      expect(summed).toBe(summary.totalTokens);
    });

    it("skips localCommand turns and merges dotted/hyphenated Claude slugs for pricing", () => {
      const rateMap = buildModelRateMapFromUsageSummary({
        fallbackBaseRates: {
          "claude-sonnet-4-6": {
            inputCostPerMillionTokens: 3,
            outputCostPerMillionTokens: 15,
            cacheReadCostPerMillionTokens: 0.3,
          },
        },
      });
      const summary = aggregateThreadTokenUsage({
        rateMap,
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 999_999,
            outputTokens: 99_999,
            hasSubagents: false,
            localCommand: true,
            models: ["claude-sonnet-4.6"],
          }),
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 1_000_000,
            outputTokens: 100_000,
            hasSubagents: false,
            models: ["claude-sonnet-4.6"],
          }),
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 1_000_000,
            outputTokens: 100_000,
            hasSubagents: false,
            models: ["github-copilot/claude-sonnet-4.6"],
          }),
        ],
      });

      expect(summary.totalTurns).toBe(2);
      expect(summary.measuredTurns).toBe(2);
      expect(summary.totalTokens).toBe(2_200_000);
      expect(summary.byModel).toHaveLength(1);
      expect(summary.byModel[0]?.displayName).toBe("Claude Sonnet 4.6");
      // 2M input * $3/M + 0.2M output * $15/M = $6 + $3 = $9
      expect(summary.estimatedCostUsd).toBeCloseTo(9, 4);
    });

    it("collapses Gemini Helium variants and prices live turns against gemini-4-helium summary buckets and fallback rates", () => {
      const fromSummary = buildModelRateMapFromUsageSummary({
        buckets: [
          makeBucket({
            model: "gemini-4-helium",
            totals: {
              uncachedInputTokens: 1_000_000,
              cachedInputTokens: 4_000_000,
              cacheCreationTokens: 0,
              outputTokens: 100_000,
              reasoningTokens: 0,
            },
            costUsd: 2.55,
            categoryCostUsd: {
              input: 1.5,
              cacheRead: 0.3,
              cacheWrite: 0,
              output: 0.75,
            },
          }),
        ],
      });

      const summary = aggregateThreadTokenUsage({
        rateMap: fromSummary,
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 2_000_000,
            cachedInputTokens: 1_000_000,
            outputTokens: 100_000,
            hasSubagents: false,
            models: ["gemini-helium-tiered-xhigh"],
          }),
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 1_000_000,
            cachedInputTokens: 0,
            outputTokens: 100_000,
            hasSubagents: false,
            models: ["antigravity-model-1562"],
          }),
        ],
      });

      expect(summary.byModel).toHaveLength(1);
      expect(summary.byModel[0]?.displayName).toBe("Gemini Helium");
      // 2M uncached * $1.50/M + 1M cached * $0.075/M + 0.2M output * $7.50/M = $3.00 + $0.075 + $1.50 = $4.575
      expect(summary.estimatedCostUsd).toBeCloseTo(4.575, 4);
      expect(summary.hasUnpricedModels).toBe(false);
    });
  });

  describe("buildModelRateMapFromUsageSummary & cost estimation", () => {
    it("computes accurate split category costs from 30-day UsageSummary buckets", () => {
      const rateMap = buildModelRateMapFromUsageSummary({
        buckets: [makeBucket()],
      });

      const summary = aggregateThreadTokenUsage({
        rateMap,
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 10_000_000,
            cachedInputTokens: 9_000_000,
            outputTokens: 200_000,
            hasSubagents: false,
            models: ["gemini-4-neon-high"],
          }),
        ],
      });

      // Rates from makeBucket: uncached $3/M, cached $0.15/M, output $15/M
      // 1M * $3 + 9M * $0.15 + 0.2M * $15 = 3.00 + 1.35 + 3.00 = $7.35
      expect(summary.estimatedCostUsd).toBeCloseTo(7.35, 4);
      expect(summary.hasUnpricedModels).toBe(false);
    });

    it("falls back to blended rate when categoryCostUsd is absent", () => {
      const rateMap = buildModelRateMapFromUsageSummary({
        buckets: [
          makeBucket({
            model: "custom-blended-model",
            totals: {
              uncachedInputTokens: 500_000,
              cachedInputTokens: 500_000,
              cacheCreationTokens: 0,
              outputTokens: 0,
              reasoningTokens: 0,
            },
            costUsd: 2.0,
            categoryCostUsd: undefined,
          }),
        ],
      });

      const summary = aggregateThreadTokenUsage({
        rateMap,
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 250_000,
            outputTokens: 0,
            hasSubagents: false,
            models: ["custom-blended-model"],
          }),
        ],
      });

      expect(summary.estimatedCostUsd).toBeCloseTo(0.5, 4);
    });

    it("prioritizes explicit usagePriceOverrides and usageModelAliases over summary buckets", () => {
      const rateMap = buildModelRateMapFromUsageSummary({
        buckets: [makeBucket()],
        priceOverrides: {
          "gemini-4-neon": {
            inputCostPerMillionTokens: 10,
            outputCostPerMillionTokens: 50,
            cacheReadCostPerMillionTokens: 1,
          },
        },
        modelAliases: {
          "my-neon-alias": "gemini-4-neon",
        },
      });

      const summary = aggregateThreadTokenUsage({
        rateMap,
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 2_000_000,
            cachedInputTokens: 1_000_000,
            outputTokens: 100_000,
            hasSubagents: false,
            models: ["my-neon-alias"],
          }),
        ],
      });

      // 1M * $10 + 1M * $1 + 0.1M * $50 = 10 + 1 + 5 = $16.00
      expect(summary.estimatedCostUsd).toBeCloseTo(16.0, 4);
    });

    it("returns null cost when no rate is known and ignores unpriced buckets", () => {
      const rateMap = buildModelRateMapFromUsageSummary({
        buckets: [
          makeBucket({
            model: "unpriced-local-model",
            costUsd: 0,
            records: 5,
            unpricedRecords: 5,
            costSource: "unpriced",
          }),
        ],
      });

      const summary = aggregateThreadTokenUsage({
        rateMap,
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 100_000,
            outputTokens: 5_000,
            hasSubagents: false,
            models: ["unpriced-local-model"],
          }),
        ],
      });

      expect(summary.estimatedCostUsd).toBeNull();
      expect(summary.hasUnpricedModels).toBe(true);
    });
  });

  describe("estimateThreadLimitShares", () => {
    it("computes 5h and weekly share estimates for matching provider windows", () => {
      const summary = aggregateThreadTokenUsage({
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 5_000_000,
            cachedInputTokens: 4_500_000,
            outputTokens: 400_000,
            hasSubagents: false,
            models: ["gemini-4-neon-high"],
          }),
        ],
      });

      const antigravityPool: LimitPool = {
        driver: ProviderDriverKind.make("antigravity"),
        accounts: [],
        windows: [
          {
            id: "gemini-weekly",
            kind: "weekly",
            label: "Weekly",
            members: [
              {
                account: {} as LimitPool["accounts"][number],
                window: {
                  id: "gemini-weekly",
                  kind: "weekly",
                  label: "Weekly",
                  usedPercent: 30,
                  windowDurationMins: 7 * 24 * 60,
                },
                refillPercent: 0,
              },
            ],
            columns: [],
            usedPercent: 30,
            remainingPercent: 70,
            pace: null,
            paceRemainingPercent: null,
            resets: [],
          },
          {
            id: "gemini-5h",
            kind: "session",
            label: "5h window",
            members: [
              {
                account: {} as LimitPool["accounts"][number],
                window: {
                  id: "gemini-5h",
                  kind: "session",
                  label: "5h window",
                  usedPercent: 40,
                  windowDurationMins: 300,
                },
                refillPercent: 0,
              },
            ],
            columns: [],
            usedPercent: 40,
            remainingPercent: 60,
            pace: null,
            paceRemainingPercent: null,
            resets: [],
          },
          {
            id: "3p-5h",
            kind: "session",
            label: "3P 5h",
            members: [
              {
                account: {} as LimitPool["accounts"][number],
                window: {
                  id: "3p-5h",
                  kind: "session",
                  label: "3P 5h",
                  usedPercent: 20,
                  windowDurationMins: 300,
                },
                refillPercent: 0,
              },
            ],
            columns: [],
            usedPercent: 20,
            remainingPercent: 80,
            pace: null,
            paceRemainingPercent: null,
            resets: [],
          },
        ],
      };

      const estimates = new Map<string, LimitWindowTokenEstimate>([
        [
          poolWindowEstimateKey("antigravity", "gemini-5h", 1),
          {
            estimatedTotalTokens: 100_000_000,
            estimatedRemainingTokens: 60_000_000,
            windowUsedTokens: 40_000_000,
            windowNonCachedTokens: 4_000_000,
            windowOutputTokens: 1_000_000,
            estimatedTotalCostUsd: 20,
            estimatedRemainingCostUsd: 12,
            windowUsedCostUsd: 8,
            source: "live",
          },
        ],
        [
          poolWindowEstimateKey("antigravity", "gemini-weekly", 1),
          {
            estimatedTotalTokens: 500_000_000,
            estimatedRemainingTokens: 350_000_000,
            windowUsedTokens: 150_000_000,
            windowNonCachedTokens: 15_000_000,
            windowOutputTokens: 5_000_000,
            estimatedTotalCostUsd: 100,
            estimatedRemainingCostUsd: 70,
            windowUsedCostUsd: 30,
            source: "calibrated",
          },
        ],
        [
          poolWindowEstimateKey("antigravity", "3p-5h", 1),
          {
            estimatedTotalTokens: 50_000_000,
            estimatedRemainingTokens: 40_000_000,
            windowUsedTokens: 10_000_000,
            windowNonCachedTokens: 2_000_000,
            windowOutputTokens: 500_000,
            estimatedTotalCostUsd: 15,
            estimatedRemainingCostUsd: 12,
            windowUsedCostUsd: 3,
            source: "live",
          },
        ],
      ]);

      const shares = estimateThreadLimitShares({
        summary,
        providerDriver: "antigravity",
        pools: [antigravityPool],
        poolWindowEstimates: estimates,
      });

      // Sorted shortest duration first; 3p-5h excluded because thread only used gemini-4-neon.
      expect(shares.map((item) => item.windowId)).toEqual(["gemini-5h", "gemini-weekly"]);
      expect(shares[0]?.share).toBeCloseTo(0.054, 4);
      expect(shares[1]?.share).toBeCloseTo(0.0108, 4);
    });

    it("infers opencode/pi drivers from prefixed slugs and excludes githubCopilot pools from token limit shares", () => {
      const openCodeSummary = aggregateThreadTokenUsage({
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 2_000_000,
            outputTokens: 500_000,
            hasSubagents: false,
            models: ["opencode-go/big-pickle"],
          }),
        ],
      });
      const piSummary = aggregateThreadTokenUsage({
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 1_000_000,
            outputTokens: 200_000,
            hasSubagents: false,
            models: ["pi/claude-sonnet-4-6"],
          }),
        ],
      });
      const copilotSummary = aggregateThreadTokenUsage({
        providerTurns: [
          makeTurn({
            usageStatus: "complete",
            usageScope: "main_agent",
            inputTokens: 5_000_000,
            outputTokens: 500_000,
            hasSubagents: false,
            models: ["github-copilot/claude-sonnet-4.6"],
          }),
        ],
      });

      const makeSinglePool = (
        driver: string,
        windowId: string,
        kind: "weekly" | "monthly",
        label: string,
      ): LimitPool => ({
        driver: ProviderDriverKind.make(driver),
        accounts: [],
        windows: [
          {
            id: windowId,
            kind,
            label,
            members: [
              {
                account: {} as LimitPool["accounts"][number],
                window: {
                  id: windowId,
                  kind,
                  label,
                  usedPercent: 25,
                  windowDurationMins: 7 * 24 * 60,
                },
                refillPercent: 0,
              },
            ],
            columns: [],
            usedPercent: 25,
            remainingPercent: 75,
            pace: null,
            paceRemainingPercent: null,
            resets: [],
          },
        ],
      });

      const estimates = new Map<string, LimitWindowTokenEstimate>([
        [
          poolWindowEstimateKey("opencode", "go_weekly", 1),
          {
            estimatedTotalTokens: 10_000_000,
            estimatedRemainingTokens: 7_500_000,
            windowUsedTokens: 2_500_000,
            windowNonCachedTokens: 2_500_000,
            windowOutputTokens: 500_000,
            estimatedTotalCostUsd: null,
            estimatedRemainingCostUsd: null,
            windowUsedCostUsd: null,
            source: "live",
          },
        ],
        [
          poolWindowEstimateKey("pi", "weekly", 1),
          {
            estimatedTotalTokens: 12_000_000,
            estimatedRemainingTokens: 9_000_000,
            windowUsedTokens: 3_000_000,
            windowNonCachedTokens: 3_000_000,
            windowOutputTokens: 300_000,
            estimatedTotalCostUsd: null,
            estimatedRemainingCostUsd: null,
            windowUsedCostUsd: null,
            source: "live",
          },
        ],
        [
          poolWindowEstimateKey("githubCopilot", "premium_interactions", 1),
          {
            estimatedTotalTokens: 20_000_000,
            estimatedRemainingTokens: 15_000_000,
            windowUsedTokens: 5_000_000,
            windowNonCachedTokens: 5_000_000,
            windowOutputTokens: 500_000,
            estimatedTotalCostUsd: null,
            estimatedRemainingCostUsd: null,
            windowUsedCostUsd: null,
            source: "live",
          },
        ],
      ]);

      const pools = [
        makeSinglePool("opencode", "go_weekly", "weekly", "Go weekly"),
        makeSinglePool("pi", "weekly", "weekly", "Pi weekly"),
        makeSinglePool("githubCopilot", "premium_interactions", "monthly", "Monthly"),
      ];

      expect(
        estimateThreadLimitShares({
          summary: openCodeSummary,
          pools,
          poolWindowEstimates: estimates,
        }).map((item) => [item.driver, item.windowId]),
      ).toEqual([["opencode", "go_weekly"]]);

      expect(
        estimateThreadLimitShares({
          summary: piSummary,
          pools,
          poolWindowEstimates: estimates,
        }).map((item) => [item.driver, item.windowId]),
      ).toEqual([["pi", "weekly"]]);

      expect(
        estimateThreadLimitShares({
          summary: copilotSummary,
          providerDriver: "githubCopilot",
          pools,
          poolWindowEstimates: estimates,
        }),
      ).toEqual([]);
    });
  });

  describe("project status classification, fetch selection & aggregation", () => {
    it("classifies thread statuses and selects only inactive unsettled threads to settle", () => {
      const now = "2026-12-20T12:00:00.000Z";
      const working = makeThreadShell({
        id: ThreadId.make("t-working"),
        runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
      });
      const waiting = makeThreadShell({
        id: ThreadId.make("t-waiting"),
        hasPendingApprovals: true,
      });
      const snoozed = makeThreadShell({
        id: ThreadId.make("t-snoozed"),
        snoozedUntil: "2026-12-21T12:00:00.000Z",
      });
      const settled = makeThreadShell({
        id: ThreadId.make("t-settled"),
        settledAt: "2026-12-20T10:00:00.000Z",
      });
      const active = makeThreadShell({
        id: ThreadId.make("t-active"),
      });

      expect(classifyProjectThreadStatus(working, now)).toBe("working");
      expect(classifyProjectThreadStatus(waiting, now)).toBe("waiting");
      expect(classifyProjectThreadStatus(snoozed, now)).toBe("snoozed");
      expect(classifyProjectThreadStatus(settled, now)).toBe("settled");
      expect(classifyProjectThreadStatus(active, now)).toBe("active");

      const settleable = selectInactiveThreadsToSettle(
        [working, waiting, snoozed, settled, active],
        now,
      );
      expect(settleable.map((thread) => thread.id)).toEqual([ThreadId.make("t-active")]);
    });

    it("caps and sorts project threads by updatedAt desc for bounded on-demand loading", () => {
      const threads = Array.from({ length: MAX_PROJECT_USAGE_THREADS + 5 }, (_, index) =>
        makeThreadShell({
          id: ThreadId.make(`thread-${index}`),
          updatedAt: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString(),
        }),
      );
      const selected = sortProjectThreadsForUsageFetch(threads);
      expect(selected).toHaveLength(MAX_PROJECT_USAGE_THREADS);
      expect(selected[0]?.id).toBe(ThreadId.make(`thread-${MAX_PROJECT_USAGE_THREADS + 4}`));
    });

    it("aggregates multiple threads into totals, models, status counts, and top 5 threads", () => {
      const rateMap = buildModelRateMapFromUsageSummary({
        buckets: [makeBucket()],
      });
      const envId = EnvironmentId.make("env-1");

      const threadUsage = (tokensIn: number, tokensOut: number, model: string) =>
        aggregateThreadTokenUsage({
          rateMap,
          providerTurns: [
            makeTurn({
              usageStatus: "complete",
              usageScope: "main_agent",
              inputTokens: tokensIn,
              cachedInputTokens: Math.floor(tokensIn * 0.8),
              outputTokens: tokensOut,
              hasSubagents: false,
              models: [model],
            }),
          ],
        });

      const project = aggregateProjectTokenUsage({
        threads: [
          {
            environmentId: envId,
            threadId: ThreadId.make("t1"),
            title: "Biggest thread",
            status: "working",
            updatedAt: "2026-12-20T05:00:00.000Z",
            usage: threadUsage(10_000_000, 100_000, "gemini-4-neon-high"),
          },
          {
            environmentId: envId,
            threadId: ThreadId.make("t2"),
            title: "Second thread",
            status: "settled",
            updatedAt: "2026-12-20T04:00:00.000Z",
            usage: threadUsage(5_000_000, 50_000, "gemini-4-neon-medium"),
          },
          {
            environmentId: envId,
            threadId: ThreadId.make("t3"),
            title: "Third thread",
            status: "active",
            updatedAt: "2026-12-20T03:00:00.000Z",
            usage: threadUsage(2_000_000, 20_000, "claude-opus-4-6-high"),
          },
          {
            environmentId: envId,
            threadId: ThreadId.make("t4"),
            title: "Still loading",
            status: "settled",
            updatedAt: "2026-12-20T02:00:00.000Z",
            usage: null,
          },
        ],
      });

      expect(project.totalThreads).toBe(4);
      expect(project.loadedThreads).toBe(3);
      expect(project.measuredThreads).toBe(3);
      expect(project.totalTokens).toBe(17_170_000);
      expect(project.statusCounts).toEqual({
        working: 1,
        waiting: 0,
        active: 1,
        snoozed: 0,
        settled: 2,
      });
      expect(project.topThreads.map((t) => t.title)).toEqual([
        "Biggest thread",
        "Second thread",
        "Third thread",
      ]);
      expect(project.byModel[0]?.displayName).toBe("Gemini 4 Neon");
      expect(project.byModel[0]?.totalTokens).toBe(15_150_000);
      expect(project.byModel[1]?.displayName).toBe("Claude Opus 4.6");
      expect(project.estimatedCostUsd).not.toBeNull();
      expect(project.hasUnpricedModels).toBe(true);
    });
  });
});
