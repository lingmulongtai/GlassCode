import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderTurn } from "@t3tools/contracts/orchestrationV2";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { UsageModelPriceOverride } from "@t3tools/contracts/settings";
import type { UsageBucket } from "@t3tools/contracts/usage";
import { codexModelFamily, formatModelSlugName } from "@t3tools/shared/model";
import {
  poolWindowEstimateKey,
  type LimitWindowTokenEstimate,
} from "@t3tools/shared/usageLimitEstimates";
import { windowLimitsModel, type LimitPool } from "@t3tools/shared/usageLimits";

export const MAX_PROJECT_USAGE_THREADS = 25;
export const PROJECT_USAGE_FETCH_CONCURRENCY = 4;

const UNKNOWN_MODEL_KEY = "__unknown__";

const EFFORT_HYPHEN_SUFFIX_RE =
  /-(?:extra-low|xhigh|high|medium|low|max|minimal|none|ultrathink|ultracode|brutal)$/i;
const EFFORT_PAREN_SUFFIX_RE =
  /\s*\((?:extra-low|xhigh|high|medium|low|max|minimal|none|ultrathink|ultracode|brutal)\)$/i;
const CONTEXT_BRACKET_SUFFIX_RE = /\[[^\]]+\]$/i;
const VENDOR_NAMESPACE_PREFIX_RE =
  /^(?:anthropic|openai|google|xai|x-ai|github-copilot|copilot)\//i;
const RATE_LOOKUP_NAMESPACE_PREFIX_RE =
  /^(?:anthropic|openai|google|xai|x-ai|github-copilot|copilot|opencode-go|opencode|pi)\//i;
const DOTTED_CLAUDE_VERSION_RE = /^(claude-[a-z]+-\d+)\.(\d+)(?=-|\[|$)/i;
const GEMINI_VARIANT_LETTER_SUFFIX_RE = /-[abch]$/i;
const EXTRA_VARIANT_SUFFIX_RE = /-(?:tiered|control|thinking|agent|orchestrator|trial|n|r)$/i;

const ANTIGRAVITY_NUMERIC_MODEL_ALIASES: Readonly<Record<string, string>> = {
  "1532": "gemini-4-neon",
  "1533": "gemini-4-neon",
  "1534": "gemini-4-neon",
  "1535": "gemini-4-neon",
  "1556": "gemini-helium",
  "1559": "gemini-helium",
  "1562": "gemini-helium",
  "1525": "gemini-4-hydrogen",
  "1526": "gemini-4-hydrogen",
  "1527": "gemini-4-hydrogen",
  "1530": "gemini-4-hydrogen",
  "1417": "gemini-4-argon",
  "1418": "gemini-4-argon",
  "1419": "gemini-4-argon",
  "1427": "gemini-4-carbon",
  "1437": "gemini-4-carbon",
  "1402": "claude-opus-5-5",
};

const ANTIGRAVITY_MODEL_ID_RE = /^antigravity-model-(\d+)$/i;

export interface ModelTokenRate {
  readonly source: "override" | "summary" | "fallback";
  readonly inputUsdPerToken: number | null;
  readonly cacheReadUsdPerToken: number | null;
  readonly cacheWriteUsdPerToken: number | null;
  readonly outputUsdPerToken: number | null;
  readonly blendedUsdPerToken: number | null;
}

export interface BuildModelRateMapInput {
  readonly buckets?: ReadonlyArray<UsageBucket> | null | undefined;
  readonly priceOverrides?: Readonly<Record<string, UsageModelPriceOverride>> | null | undefined;
  readonly modelAliases?: Readonly<Record<string, string>> | null | undefined;
  readonly fallbackBaseRates?: Readonly<Record<string, UsageModelPriceOverride>> | null | undefined;
}

export interface ThreadModelUsageRow {
  readonly modelKey: string;
  readonly canonicalSlug: string;
  readonly rawModel: string;
  readonly displayName: string;
  readonly isUnknown: boolean;
  readonly turns: number;
  readonly inputTokens: number;
  readonly uncachedInputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly totalTokens: number;
  readonly tokenShare: number;
  readonly estimatedCostUsd: number | null;
}

export interface ThreadTokenUsageSummary {
  readonly totalTurns: number;
  readonly measuredTurns: number;
  readonly unmeasuredTurns: number;
  readonly partialTurns: number;
  readonly totalTokens: number;
  readonly inputTokens: number;
  readonly uncachedInputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly otherTokens: number;
  readonly cacheHitRate: number;
  readonly estimatedCostUsd: number | null;
  readonly hasUnpricedModels: boolean;
  readonly byModel: readonly ThreadModelUsageRow[];
}

export interface ThreadLimitShareEstimate {
  readonly driver: string;
  readonly windowId: string;
  readonly windowLabel: string;
  readonly windowKind: ServerProviderUsageWindow["kind"];
  readonly windowDurationMins: number | null;
  readonly matchingTokens: number;
  readonly windowEstimatedTotalTokens: number;
  readonly share: number;
  readonly windowUsedPercent: number;
  readonly windowRemainingPercent: number;
}

export type ProjectThreadStatusBucket = "working" | "waiting" | "active" | "snoozed" | "settled";

export interface ProjectThreadUsageInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly status: ProjectThreadStatusBucket;
  readonly updatedAt: string;
  readonly usage: ThreadTokenUsageSummary | null;
}

export interface ProjectTopThreadRow {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly status: ProjectThreadStatusBucket;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number | null;
  readonly measuredTurns: number;
  readonly primaryModelName: string | null;
  readonly share: number;
}

export interface ProjectStatusCounts {
  readonly working: number;
  readonly waiting: number;
  readonly active: number;
  readonly snoozed: number;
  readonly settled: number;
}

export interface ProjectTokenUsageSummary {
  readonly totalTokens: number;
  readonly inputTokens: number;
  readonly uncachedInputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly reasoningTokens: number;
  readonly otherTokens: number;
  readonly estimatedCostUsd: number | null;
  readonly hasUnpricedModels: boolean;
  readonly totalThreads: number;
  readonly loadedThreads: number;
  readonly measuredThreads: number;
  readonly statusCounts: ProjectStatusCounts;
  readonly byModel: readonly ThreadModelUsageRow[];
  readonly topThreads: readonly ProjectTopThreadRow[];
}

function clampNonNegativeInt(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

function normalizeDottedClaudeVersion(slug: string): string {
  const separator = slug.lastIndexOf("/") + 1;
  const prefix = slug.slice(0, separator);
  const name = slug.slice(separator);
  return prefix + name.replace(DOTTED_CLAUDE_VERSION_RE, "$1-$2");
}

const GEMINI_ELEMENT_FAMILY_RE = /^gemini-(?:4-)?(helium|neon|hydrogen|carbon|argon)$/i;
const TIERED_SUFFIX_RE = /-tiered$/i;

function normalizeGeminiElementAlias(slug: string): string {
  const separator = slug.lastIndexOf("/") + 1;
  const prefix = slug.slice(0, separator);
  const name = slug.slice(separator);
  if (/^gemini-4-helium$/i.test(name)) {
    return `${prefix}gemini-helium`;
  }
  return slug;
}

/**
 * Strips effort, tiered, and context-window suffixes so turns from the same base model
 * collapse together (e.g. `gemini-4-neon-high` + `gemini-4-neon-medium` -> `gemini-4-neon`).
 */
export function canonicalizeModelSlug(rawModel: string): string {
  let current = codexModelFamily(rawModel.trim());
  const antigravityMatch = ANTIGRAVITY_MODEL_ID_RE.exec(current);
  if (antigravityMatch !== null) {
    const mapped = ANTIGRAVITY_NUMERIC_MODEL_ALIASES[antigravityMatch[1] ?? ""];
    if (mapped !== undefined) {
      current = mapped;
    }
  }
  while (current.length > 0) {
    const next = current
      .replace(CONTEXT_BRACKET_SUFFIX_RE, "")
      .replace(EFFORT_PAREN_SUFFIX_RE, "")
      .replace(EFFORT_HYPHEN_SUFFIX_RE, "")
      .replace(TIERED_SUFFIX_RE, "")
      .trim();
    if (next === current) break;
    current = next;
  }
  return normalizeGeminiElementAlias(normalizeDottedClaudeVersion(current));
}

function stripExtendedVariantSuffixes(slug: string): string {
  let current = canonicalizeModelSlug(slug);
  while (current.length > 0) {
    let next = current;
    if (/^gemini-/i.test(next)) {
      next = next.replace(GEMINI_VARIANT_LETTER_SUFFIX_RE, "");
    }
    next = next.replace(EXTRA_VARIANT_SUFFIX_RE, "");
    if (next === current) break;
    current = next;
  }
  return current;
}

function stripVendorNamespace(slug: string): string {
  return slug.replace(VENDOR_NAMESPACE_PREFIX_RE, "");
}

export function formatThreadModelName(rawModel: string): string {
  const canonical = canonicalizeModelSlug(rawModel);
  if (canonical.length === 0) return rawModel.trim();
  const withoutVendor = stripVendorNamespace(canonical);
  const formattedWithoutVendor = formatModelSlugName(withoutVendor);
  if (formattedWithoutVendor !== withoutVendor) {
    return formattedWithoutVendor;
  }
  return formatModelSlugName(canonical);
}

function stripRateLookupNamespaces(slug: string): string {
  let current = slug;
  while (RATE_LOOKUP_NAMESPACE_PREFIX_RE.test(current)) {
    const next = current.replace(RATE_LOOKUP_NAMESPACE_PREFIX_RE, "");
    if (next === current) break;
    current = next;
  }
  return current;
}

function modelLookupKeys(rawModel: string): readonly string[] {
  const trimmed = rawModel.trim();
  if (trimmed.length === 0) return [];
  const candidates = new Set<string>();
  const add = (value: string) => {
    const normalized = value.trim().toLowerCase();
    if (normalized.length > 0) candidates.add(normalized);
  };
  const canonical = canonicalizeModelSlug(trimmed);
  const withoutVendorRaw = stripVendorNamespace(trimmed);
  const withoutVendorCanonical = stripVendorNamespace(canonical);
  const withoutAnyNamespaceRaw = stripRateLookupNamespaces(trimmed);
  const withoutAnyNamespaceCanonical = stripRateLookupNamespaces(canonical);
  const stripped = stripExtendedVariantSuffixes(withoutAnyNamespaceCanonical);

  add(trimmed);
  add(canonical);
  add(withoutVendorRaw);
  add(withoutVendorCanonical);
  add(withoutAnyNamespaceRaw);
  add(withoutAnyNamespaceCanonical);
  add(stripped);
  const snapshot = [...candidates];
  for (const key of snapshot) {
    const match = GEMINI_ELEMENT_FAMILY_RE.exec(key);
    if (!match) continue;
    const element = match[1]!.toLowerCase();
    candidates.add(`gemini-${element}`);
    candidates.add(`gemini-4-${element}`);
  }
  return [...candidates];
}

function rateFromPriceOverride(
  price: UsageModelPriceOverride,
  source: "override" | "fallback",
): ModelTokenRate {
  const inputUsdPerToken = price.inputCostPerMillionTokens / 1_000_000;
  const outputUsdPerToken = price.outputCostPerMillionTokens / 1_000_000;
  const cacheReadUsdPerToken =
    (price.cacheReadCostPerMillionTokens ?? price.inputCostPerMillionTokens) / 1_000_000;
  const cacheWriteUsdPerToken =
    (price.cacheWriteCostPerMillionTokens ?? price.inputCostPerMillionTokens) / 1_000_000;
  return {
    source,
    inputUsdPerToken,
    cacheReadUsdPerToken,
    cacheWriteUsdPerToken,
    outputUsdPerToken,
    blendedUsdPerToken: null,
  };
}

interface EmpiricalBucketAccumulator {
  totalTokens: number;
  totalCostUsd: number;
  catUncachedTokens: number;
  catInputCostUsd: number;
  catCachedTokens: number;
  catCacheReadCostUsd: number;
  catCacheWriteTokens: number;
  catCacheWriteCostUsd: number;
  catOutputTokens: number;
  catOutputCostUsd: number;
}

function createEmpiricalAccumulator(): EmpiricalBucketAccumulator {
  return {
    totalTokens: 0,
    totalCostUsd: 0,
    catUncachedTokens: 0,
    catInputCostUsd: 0,
    catCachedTokens: 0,
    catCacheReadCostUsd: 0,
    catCacheWriteTokens: 0,
    catCacheWriteCostUsd: 0,
    catOutputTokens: 0,
    catOutputCostUsd: 0,
  };
}

function addBucketToAccumulator(target: EmpiricalBucketAccumulator, bucket: UsageBucket): void {
  const tokens =
    bucket.totals.uncachedInputTokens +
    bucket.totals.cachedInputTokens +
    bucket.totals.cacheCreationTokens +
    bucket.totals.outputTokens;
  if (tokens <= 0 || !Number.isFinite(bucket.costUsd) || bucket.costUsd < 0) return;
  if (bucket.records > 0 && bucket.unpricedRecords >= bucket.records) return;
  target.totalTokens += tokens;
  target.totalCostUsd += bucket.costUsd;
  if (bucket.categoryCostUsd !== undefined && bucket.unpricedRecords === 0) {
    target.catUncachedTokens += bucket.totals.uncachedInputTokens;
    target.catInputCostUsd += bucket.categoryCostUsd.input;
    target.catCachedTokens += bucket.totals.cachedInputTokens;
    target.catCacheReadCostUsd += bucket.categoryCostUsd.cacheRead;
    target.catCacheWriteTokens += bucket.totals.cacheCreationTokens;
    target.catCacheWriteCostUsd += bucket.categoryCostUsd.cacheWrite;
    target.catOutputTokens += bucket.totals.outputTokens;
    target.catOutputCostUsd += bucket.categoryCostUsd.output;
  }
}

function finalizeEmpiricalRate(acc: EmpiricalBucketAccumulator): ModelTokenRate | null {
  if (acc.totalTokens <= 0) return null;
  return {
    source: "summary",
    inputUsdPerToken:
      acc.catUncachedTokens > 0 ? acc.catInputCostUsd / acc.catUncachedTokens : null,
    cacheReadUsdPerToken:
      acc.catCachedTokens > 0 ? acc.catCacheReadCostUsd / acc.catCachedTokens : null,
    cacheWriteUsdPerToken:
      acc.catCacheWriteTokens > 0 ? acc.catCacheWriteCostUsd / acc.catCacheWriteTokens : null,
    outputUsdPerToken: acc.catOutputTokens > 0 ? acc.catOutputCostUsd / acc.catOutputTokens : null,
    blendedUsdPerToken: acc.totalCostUsd / acc.totalTokens,
  };
}

const RATE_SOURCE_PRIORITY: Readonly<Record<ModelTokenRate["source"], number>> = {
  fallback: 1,
  summary: 2,
  override: 3,
};

function setRateIfHigherOrEqual(
  map: Map<string, ModelTokenRate>,
  key: string,
  rate: ModelTokenRate,
): void {
  const existing = map.get(key);
  if (
    existing === undefined ||
    RATE_SOURCE_PRIORITY[rate.source] >= RATE_SOURCE_PRIORITY[existing.source]
  ) {
    map.set(key, rate);
  }
}

export function buildModelRateMapFromUsageSummary(
  input: BuildModelRateMapInput,
): ReadonlyMap<string, ModelTokenRate> {
  const rates = new Map<string, ModelTokenRate>();

  // 1. Lowest priority: known base model fallback rates.
  if (input.fallbackBaseRates) {
    for (const [model, price] of Object.entries(input.fallbackBaseRates)) {
      const rate = rateFromPriceOverride(price, "fallback");
      for (const key of modelLookupKeys(model)) {
        setRateIfHigherOrEqual(rates, key, rate);
      }
    }
  }

  // 2. Middle priority: empirical per-token rates derived from 30-day UsageSummary buckets.
  if (input.buckets && input.buckets.length > 0) {
    const exactAccumulators = new Map<string, EmpiricalBucketAccumulator>();
    const canonicalAccumulators = new Map<string, EmpiricalBucketAccumulator>();
    for (const bucket of input.buckets) {
      const rawKey = bucket.model.trim().toLowerCase();
      if (rawKey.length === 0) continue;
      let exact = exactAccumulators.get(rawKey);
      if (exact === undefined) {
        exact = createEmpiricalAccumulator();
        exactAccumulators.set(rawKey, exact);
      }
      addBucketToAccumulator(exact, bucket);

      const canonicalKey = stripVendorNamespace(canonicalizeModelSlug(bucket.model)).toLowerCase();
      if (canonicalKey.length > 0) {
        let canonical = canonicalAccumulators.get(canonicalKey);
        if (canonical === undefined) {
          canonical = createEmpiricalAccumulator();
          canonicalAccumulators.set(canonicalKey, canonical);
        }
        addBucketToAccumulator(canonical, bucket);
      }
    }
    for (const [key, acc] of canonicalAccumulators) {
      const rate = finalizeEmpiricalRate(acc);
      if (rate !== null) setRateIfHigherOrEqual(rates, key, rate);
    }
    for (const [key, acc] of exactAccumulators) {
      const rate = finalizeEmpiricalRate(acc);
      if (rate !== null) setRateIfHigherOrEqual(rates, key, rate);
    }
  }

  // 3. Highest priority: explicit user price overrides from server settings.
  if (input.priceOverrides) {
    const entries = Object.entries(input.priceOverrides);
    for (const [model, price] of entries) {
      const rate = rateFromPriceOverride(price, "override");
      for (const key of modelLookupKeys(model)) {
        setRateIfHigherOrEqual(rates, key, rate);
      }
    }
    // Exact key overrides take precedence over any shared canonical alias.
    for (const [model, price] of entries) {
      const rawKey = model.trim().toLowerCase();
      if (rawKey.length > 0) {
        rates.set(rawKey, rateFromPriceOverride(price, "override"));
      }
    }
  }

  // 4. Apply user model aliases (point source model keys at target model's resolved rate).
  if (input.modelAliases) {
    for (const [sourceModel, targetModel] of Object.entries(input.modelAliases)) {
      const targetRate = resolveModelTokenRate(rates, targetModel);
      if (targetRate === null) continue;
      for (const key of modelLookupKeys(sourceModel)) {
        const existing = rates.get(key);
        if (existing === undefined || existing.source !== "override") {
          rates.set(key, targetRate);
        }
      }
    }
  }

  return rates;
}

export function resolveModelTokenRate(
  rateMap: ReadonlyMap<string, ModelTokenRate> | null | undefined,
  rawModel: string,
  canonicalSlug?: string,
): ModelTokenRate | null {
  if (!rateMap || rateMap.size === 0) return null;
  for (const key of modelLookupKeys(rawModel)) {
    const found = rateMap.get(key);
    if (found !== undefined) return found;
  }
  if (canonicalSlug && canonicalSlug !== rawModel) {
    for (const key of modelLookupKeys(canonicalSlug)) {
      const found = rateMap.get(key);
      if (found !== undefined) return found;
    }
  }
  return null;
}

export function estimateTokenBreakdownCostUsd(
  tokens: {
    readonly uncachedInputTokens: number;
    readonly cachedInputTokens: number;
    readonly cacheCreationTokens: number;
    readonly outputTokens: number;
    readonly totalTokens: number;
  },
  rate: ModelTokenRate | null,
): number | null {
  if (rate === null || tokens.totalTokens <= 0) return null;
  const canUseSplitRates =
    (tokens.uncachedInputTokens === 0 || rate.inputUsdPerToken !== null) &&
    (tokens.cachedInputTokens === 0 || rate.cacheReadUsdPerToken !== null) &&
    (tokens.cacheCreationTokens === 0 || rate.cacheWriteUsdPerToken !== null) &&
    (tokens.outputTokens === 0 || rate.outputUsdPerToken !== null);
  if (canUseSplitRates) {
    const total =
      tokens.uncachedInputTokens * (rate.inputUsdPerToken ?? 0) +
      tokens.cachedInputTokens * (rate.cacheReadUsdPerToken ?? 0) +
      tokens.cacheCreationTokens * (rate.cacheWriteUsdPerToken ?? 0) +
      tokens.outputTokens * (rate.outputUsdPerToken ?? 0);
    return Number.isFinite(total) && total >= 0 ? total : null;
  }
  if (rate.blendedUsdPerToken !== null) {
    const total = tokens.totalTokens * rate.blendedUsdPerToken;
    return Number.isFinite(total) && total >= 0 ? total : null;
  }
  return null;
}

function splitIntEvenly(total: number, parts: number, index: number): number {
  if (parts <= 1) return total;
  const base = Math.floor(total / parts);
  const remainder = total - base * parts;
  return index === 0 ? base + remainder : base;
}

export interface AggregateThreadTokenUsageInput {
  readonly providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "status" | "turnTokenUsage" | "model" | "promptDropped">
  >;
  readonly fallbackModel?: string | null | undefined;
  readonly rateMap?: ReadonlyMap<string, ModelTokenRate> | null | undefined;
}

interface ModelUsageAccumulator {
  readonly modelKey: string;
  readonly canonicalSlug: string;
  readonly rawModel: string;
  readonly displayName: string;
  readonly isUnknown: boolean;
  turns: number;
  inputTokens: number;
  uncachedInputTokens: number;
  cachedInputTokens: number;
  cacheCreationTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

export function aggregateThreadTokenUsage(
  input: AggregateThreadTokenUsageInput,
): ThreadTokenUsageSummary {
  let totalTurns = 0;
  let measuredTurns = 0;
  let unmeasuredTurns = 0;
  let partialTurns = 0;
  let totalTokens = 0;
  let inputTokens = 0;
  let uncachedInputTokens = 0;
  let cachedInputTokens = 0;
  let cacheCreationTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let otherTokens = 0;

  const modelMap = new Map<string, ModelUsageAccumulator>();

  for (const turn of input.providerTurns) {
    const usage = turn.turnTokenUsage;
    if (usage?.localCommand === true) {
      continue;
    }
    const mainInput = clampNonNegativeInt(usage?.inputTokens);
    const mainOutput = clampNonNegativeInt(usage?.outputTokens);
    const otherInput = clampNonNegativeInt(usage?.otherUsage?.inputTokens);
    const otherOutput = clampNonNegativeInt(usage?.otherUsage?.outputTokens);
    const turnInput = mainInput + otherInput;
    const turnOutput = mainOutput + otherOutput;
    // TurnTokenUsage contract: inputTokens already includes cachedInputTokens and
    // cacheCreationTokens; outputTokens already includes reasoningTokens. Never double-count.
    const turnTotal = turnInput + turnOutput;

    if (turn.promptDropped === true && turnTotal === 0) {
      continue;
    }
    totalTurns += 1;

    const isMeasured =
      usage !== undefined &&
      (usage.usageStatus === "complete" || usage.usageStatus === "partial") &&
      turnTotal > 0;
    if (!isMeasured) {
      unmeasuredTurns += 1;
      continue;
    }

    measuredTurns += 1;
    if (usage.usageStatus === "partial") {
      partialTurns += 1;
    }

    const turnCached = Math.min(mainInput, clampNonNegativeInt(usage.cachedInputTokens));
    const turnCacheCreation = Math.min(
      Math.max(0, mainInput - turnCached),
      clampNonNegativeInt(usage.cacheCreationTokens),
    );
    const turnUncachedInput = Math.max(0, mainInput - turnCached - turnCacheCreation) + otherInput;
    const turnReasoning = Math.min(mainOutput, clampNonNegativeInt(usage.reasoningTokens));

    totalTokens += turnTotal;
    inputTokens += turnInput;
    uncachedInputTokens += turnUncachedInput;
    cachedInputTokens += turnCached;
    cacheCreationTokens += turnCacheCreation;
    outputTokens += turnOutput;
    reasoningTokens += turnReasoning;
    otherTokens += otherInput + otherOutput;

    const rawCandidates =
      usage.models && usage.models.length > 0
        ? usage.models
        : turn.model
          ? [turn.model]
          : input.fallbackModel
            ? [input.fallbackModel]
            : [];

    const distinctModels: Array<{
      readonly modelKey: string;
      readonly canonicalSlug: string;
      readonly rawModel: string;
      readonly displayName: string;
      readonly isUnknown: boolean;
    }> = [];
    const seenKeys = new Set<string>();
    for (const candidate of rawCandidates) {
      const trimmed = candidate.trim();
      if (trimmed.length === 0) continue;
      const canonical = canonicalizeModelSlug(trimmed);
      const key = stripVendorNamespace(canonical).toLowerCase() || trimmed.toLowerCase();
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      distinctModels.push({
        modelKey: key,
        canonicalSlug: canonical || trimmed,
        rawModel: trimmed,
        displayName: formatThreadModelName(trimmed),
        isUnknown: false,
      });
    }
    if (distinctModels.length === 0) {
      distinctModels.push({
        modelKey: UNKNOWN_MODEL_KEY,
        canonicalSlug: "",
        rawModel: "",
        displayName: "Unknown model",
        isUnknown: true,
      });
    }

    const shareCount = distinctModels.length;
    for (let index = 0; index < shareCount; index += 1) {
      const entry = distinctModels[index]!;
      let acc = modelMap.get(entry.modelKey);
      if (acc === undefined) {
        acc = {
          ...entry,
          turns: 0,
          inputTokens: 0,
          uncachedInputTokens: 0,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
        };
        modelMap.set(entry.modelKey, acc);
      }
      const shareInput = splitIntEvenly(turnInput, shareCount, index);
      const shareUncached = splitIntEvenly(turnUncachedInput, shareCount, index);
      const shareCached = splitIntEvenly(turnCached, shareCount, index);
      const shareCacheCreation = splitIntEvenly(turnCacheCreation, shareCount, index);
      const shareOutput = splitIntEvenly(turnOutput, shareCount, index);
      const shareReasoning = splitIntEvenly(turnReasoning, shareCount, index);
      acc.turns += 1;
      acc.inputTokens += shareInput;
      acc.uncachedInputTokens += shareUncached;
      acc.cachedInputTokens += shareCached;
      acc.cacheCreationTokens += shareCacheCreation;
      acc.outputTokens += shareOutput;
      acc.reasoningTokens += shareReasoning;
      acc.totalTokens += shareInput + shareOutput;
    }
  }

  let pricedCostSum = 0;
  let pricedModelCount = 0;
  let unpricedModelCount = 0;

  const byModel: ThreadModelUsageRow[] = [...modelMap.values()]
    .map((acc) => {
      const rate = acc.isUnknown
        ? null
        : resolveModelTokenRate(input.rateMap, acc.rawModel, acc.canonicalSlug);
      const estimatedCostUsd = estimateTokenBreakdownCostUsd(acc, rate);
      if (estimatedCostUsd !== null) {
        pricedCostSum += estimatedCostUsd;
        pricedModelCount += 1;
      } else if (acc.totalTokens > 0) {
        unpricedModelCount += 1;
      }
      return {
        modelKey: acc.modelKey,
        canonicalSlug: acc.canonicalSlug,
        rawModel: acc.rawModel,
        displayName: acc.displayName,
        isUnknown: acc.isUnknown,
        turns: acc.turns,
        inputTokens: acc.inputTokens,
        uncachedInputTokens: acc.uncachedInputTokens,
        cachedInputTokens: acc.cachedInputTokens,
        cacheCreationTokens: acc.cacheCreationTokens,
        outputTokens: acc.outputTokens,
        reasoningTokens: acc.reasoningTokens,
        totalTokens: acc.totalTokens,
        tokenShare: totalTokens > 0 ? acc.totalTokens / totalTokens : 0,
        estimatedCostUsd,
      };
    })
    .sort(
      (left, right) =>
        right.totalTokens - left.totalTokens || left.displayName.localeCompare(right.displayName),
    );

  return {
    totalTurns,
    measuredTurns,
    unmeasuredTurns,
    partialTurns,
    totalTokens,
    inputTokens,
    uncachedInputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens,
    otherTokens,
    cacheHitRate: inputTokens > 0 ? cachedInputTokens / inputTokens : 0,
    estimatedCostUsd: totalTokens > 0 && pricedModelCount > 0 ? pricedCostSum : null,
    hasUnpricedModels: totalTokens > 0 && unpricedModelCount > 0,
    byModel,
  };
}

function inferDriverFromModelSlug(slug: string): string | null {
  const rawLower = slug.trim().toLowerCase();
  if (rawLower.startsWith("github-copilot/") || rawLower.startsWith("copilot/")) {
    return "githubCopilot";
  }
  if (rawLower.startsWith("opencode/") || rawLower.startsWith("opencode-go/")) {
    return "opencode";
  }
  if (rawLower.startsWith("pi/")) {
    return "pi";
  }
  const lower = stripVendorNamespace(rawLower);
  if (lower.startsWith("claude-")) return "claudeAgent";
  if (lower.startsWith("gpt-") || lower.includes("codex") || /^o[134](?:-|$)/.test(lower)) {
    return "codex";
  }
  if (lower.startsWith("gemini-")) return "antigravity";
  if (lower.startsWith("grok-") || lower.startsWith("composer-")) return "cursor";
  if (lower.startsWith("muse-")) return "muse";
  return null;
}

function modelMatchesPoolWindow(
  driver: string,
  windowId: string,
  sampleWindow: Pick<ServerProviderUsageWindow, "id" | "modelIds" | "providerIds"> | undefined,
  model: Pick<ThreadModelUsageRow, "rawModel" | "canonicalSlug" | "isUnknown">,
): boolean {
  if (model.isUnknown) return true;
  const candidate = model.canonicalSlug || model.rawModel;
  const lower = stripVendorNamespace(candidate).toLowerCase();
  if (sampleWindow?.modelIds && sampleWindow.modelIds.length > 0) {
    if (
      !sampleWindow.modelIds.includes(model.rawModel) &&
      !sampleWindow.modelIds.includes(candidate) &&
      !sampleWindow.modelIds.some((id) => canonicalizeModelSlug(id).toLowerCase() === lower)
    ) {
      return false;
    }
  }
  if (sampleWindow?.providerIds && sampleWindow.providerIds.length > 0) {
    const prefix = model.rawModel.split("/")[0] ?? "";
    if (!sampleWindow.providerIds.includes(prefix)) return false;
  }
  switch (driver) {
    case "antigravity":
      if (windowId.startsWith("gemini-")) return lower.startsWith("gemini-");
      if (windowId.startsWith("3p-")) return !lower.startsWith("gemini-");
      return true;
    case "claudeAgent":
      return windowLimitsModel({ id: windowId }, lower);
    case "cursor": {
      const isAutoFamily = /^(auto|default|grok|composer)/i.test(lower);
      if (windowId === "autoPercentUsed") return isAutoFamily;
      if (windowId === "apiPercentUsed") return !isAutoFamily;
      return true;
    }
    case "githubCopilot":
      return false;
    case "opencode":
      return !windowId.startsWith("go_") || model.rawModel.startsWith("opencode-go/");
    case "pi":
      return true;
    default:
      return true;
  }
}

export interface EstimateThreadLimitSharesInput {
  readonly summary: Pick<ThreadTokenUsageSummary, "totalTokens" | "byModel">;
  readonly providerDriver?: string | null | undefined;
  readonly pools: readonly LimitPool[];
  readonly poolWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
}

export function estimateThreadLimitShares(
  input: EstimateThreadLimitSharesInput,
): readonly ThreadLimitShareEstimate[] {
  if (input.summary.totalTokens <= 0 || input.pools.length === 0) return [];

  const targetDrivers = new Set<string>();
  if (input.providerDriver) {
    targetDrivers.add(input.providerDriver);
  } else {
    for (const row of input.summary.byModel) {
      const inferred = inferDriverFromModelSlug(row.rawModel || row.canonicalSlug);
      if (inferred !== null) targetDrivers.add(inferred);
    }
  }
  if (targetDrivers.size === 0) return [];

  const results: ThreadLimitShareEstimate[] = [];
  for (const pool of input.pools) {
    if (pool.driver === "githubCopilot") continue;
    if (!targetDrivers.has(pool.driver)) continue;
    for (const window of pool.windows) {
      const estimate = input.poolWindowEstimates.get(
        poolWindowEstimateKey(pool.driver, window.id, window.members.length),
      );
      if (
        estimate === undefined ||
        !Number.isFinite(estimate.estimatedTotalTokens) ||
        estimate.estimatedTotalTokens <= 0
      ) {
        continue;
      }
      const sampleWindow = window.members[0]?.window;
      const matchingTokens =
        input.summary.byModel.length === 0
          ? input.summary.totalTokens
          : input.summary.byModel.reduce(
              (sum, row) =>
                modelMatchesPoolWindow(pool.driver, window.id, sampleWindow, row)
                  ? sum + row.totalTokens
                  : sum,
              0,
            );
      if (matchingTokens <= 0) continue;
      results.push({
        driver: pool.driver,
        windowId: window.id,
        windowLabel: window.label,
        windowKind: window.kind,
        windowDurationMins: sampleWindow?.windowDurationMins ?? null,
        matchingTokens,
        windowEstimatedTotalTokens: estimate.estimatedTotalTokens,
        share: matchingTokens / estimate.estimatedTotalTokens,
        windowUsedPercent: window.usedPercent,
        windowRemainingPercent: window.remainingPercent,
      });
    }
  }

  return results.sort((left, right) => {
    const leftDuration = left.windowDurationMins ?? Number.MAX_SAFE_INTEGER;
    const rightDuration = right.windowDurationMins ?? Number.MAX_SAFE_INTEGER;
    if (leftDuration !== rightDuration) return leftDuration - rightDuration;
    return left.windowLabel.localeCompare(right.windowLabel);
  });
}

export function classifyProjectThreadStatus(
  thread: EnvironmentThreadShell,
  now: string,
): ProjectThreadStatusBucket {
  const status = resolveThreadListStatus(thread);
  if (status === "working" || status === "preparing") return "working";
  if (
    status === "waiting" ||
    status === "approval" ||
    status === "input" ||
    status === "action" ||
    status === "request"
  ) {
    return "waiting";
  }
  if (effectiveSnoozed(thread, { now })) return "snoozed";
  if (thread.settledAt != null) return "settled";
  return "active";
}

/** Inactive unsettled threads safe to settle in bulk without hiding working or waiting chats. */
export function selectInactiveThreadsToSettle(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  now: string,
): readonly EnvironmentThreadShell[] {
  return threads.filter((thread) => {
    if (thread.archivedAt !== null) return false;
    return classifyProjectThreadStatus(thread, now) === "active";
  });
}

export function sortProjectThreadsForUsageFetch(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  maxCount = MAX_PROJECT_USAGE_THREADS,
): readonly EnvironmentThreadShell[] {
  return threads
    .filter((thread) => thread.archivedAt === null)
    .sort(
      (left, right) =>
        (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0) ||
        left.id.localeCompare(right.id),
    )
    .slice(0, Math.max(0, maxCount));
}

export interface AggregateProjectTokenUsageInput {
  readonly threads: ReadonlyArray<ProjectThreadUsageInput>;
  readonly topThreadsLimit?: number;
}

export function aggregateProjectTokenUsage(
  input: AggregateProjectTokenUsageInput,
): ProjectTokenUsageSummary {
  const topLimit = input.topThreadsLimit ?? 5;
  const statusCounts = {
    working: 0,
    waiting: 0,
    active: 0,
    snoozed: 0,
    settled: 0,
  };

  let totalTokens = 0;
  let inputTokens = 0;
  let uncachedInputTokens = 0;
  let cachedInputTokens = 0;
  let cacheCreationTokens = 0;
  let outputTokens = 0;
  let reasoningTokens = 0;
  let otherTokens = 0;
  let loadedThreads = 0;
  let measuredThreads = 0;
  let hasUnpricedModels = false;

  const modelMap = new Map<
    string,
    {
      readonly modelKey: string;
      readonly canonicalSlug: string;
      readonly rawModel: string;
      readonly displayName: string;
      readonly isUnknown: boolean;
      turns: number;
      inputTokens: number;
      uncachedInputTokens: number;
      cachedInputTokens: number;
      cacheCreationTokens: number;
      outputTokens: number;
      reasoningTokens: number;
      totalTokens: number;
      pricedCostSum: number;
      hasPricedCost: boolean;
      hasUnpricedPortion: boolean;
    }
  >();

  const candidateTopThreads: Array<{
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly title: string;
    readonly status: ProjectThreadStatusBucket;
    readonly updatedAt: string;
    readonly totalTokens: number;
    readonly estimatedCostUsd: number | null;
    readonly measuredTurns: number;
    readonly primaryModelName: string | null;
  }> = [];

  for (const thread of input.threads) {
    statusCounts[thread.status] += 1;
    const usage = thread.usage;
    if (usage === null) continue;
    loadedThreads += 1;
    if (usage.measuredTurns > 0 && usage.totalTokens > 0) {
      measuredThreads += 1;
    }
    if (usage.hasUnpricedModels) {
      hasUnpricedModels = true;
    }

    totalTokens += usage.totalTokens;
    inputTokens += usage.inputTokens;
    uncachedInputTokens += usage.uncachedInputTokens;
    cachedInputTokens += usage.cachedInputTokens;
    cacheCreationTokens += usage.cacheCreationTokens;
    outputTokens += usage.outputTokens;
    reasoningTokens += usage.reasoningTokens;
    otherTokens += usage.otherTokens;

    if (usage.totalTokens > 0) {
      const topModel = usage.byModel[0];
      candidateTopThreads.push({
        environmentId: thread.environmentId,
        threadId: thread.threadId,
        title: thread.title,
        status: thread.status,
        updatedAt: thread.updatedAt,
        totalTokens: usage.totalTokens,
        estimatedCostUsd: usage.estimatedCostUsd,
        measuredTurns: usage.measuredTurns,
        primaryModelName: topModel && !topModel.isUnknown ? topModel.displayName : null,
      });
    }

    for (const row of usage.byModel) {
      let acc = modelMap.get(row.modelKey);
      if (acc === undefined) {
        acc = {
          modelKey: row.modelKey,
          canonicalSlug: row.canonicalSlug,
          rawModel: row.rawModel,
          displayName: row.displayName,
          isUnknown: row.isUnknown,
          turns: 0,
          inputTokens: 0,
          uncachedInputTokens: 0,
          cachedInputTokens: 0,
          cacheCreationTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          pricedCostSum: 0,
          hasPricedCost: false,
          hasUnpricedPortion: false,
        };
        modelMap.set(row.modelKey, acc);
      }
      acc.turns += row.turns;
      acc.inputTokens += row.inputTokens;
      acc.uncachedInputTokens += row.uncachedInputTokens;
      acc.cachedInputTokens += row.cachedInputTokens;
      acc.cacheCreationTokens += row.cacheCreationTokens;
      acc.outputTokens += row.outputTokens;
      acc.reasoningTokens += row.reasoningTokens;
      acc.totalTokens += row.totalTokens;
      if (row.estimatedCostUsd !== null) {
        acc.pricedCostSum += row.estimatedCostUsd;
        acc.hasPricedCost = true;
      } else if (row.totalTokens > 0) {
        acc.hasUnpricedPortion = true;
      }
    }
  }

  let totalCostSum = 0;
  let hasAnyPricedModel = false;
  const byModel: ThreadModelUsageRow[] = [...modelMap.values()]
    .map((acc) => {
      const estimatedCostUsd = acc.hasPricedCost ? acc.pricedCostSum : null;
      if (estimatedCostUsd !== null) {
        totalCostSum += estimatedCostUsd;
        hasAnyPricedModel = true;
      }
      if (acc.hasUnpricedPortion) {
        hasUnpricedModels = true;
      }
      return {
        modelKey: acc.modelKey,
        canonicalSlug: acc.canonicalSlug,
        rawModel: acc.rawModel,
        displayName: acc.displayName,
        isUnknown: acc.isUnknown,
        turns: acc.turns,
        inputTokens: acc.inputTokens,
        uncachedInputTokens: acc.uncachedInputTokens,
        cachedInputTokens: acc.cachedInputTokens,
        cacheCreationTokens: acc.cacheCreationTokens,
        outputTokens: acc.outputTokens,
        reasoningTokens: acc.reasoningTokens,
        totalTokens: acc.totalTokens,
        tokenShare: totalTokens > 0 ? acc.totalTokens / totalTokens : 0,
        estimatedCostUsd,
      };
    })
    .sort(
      (left, right) =>
        right.totalTokens - left.totalTokens || left.displayName.localeCompare(right.displayName),
    );

  const topThreads: ProjectTopThreadRow[] = candidateTopThreads
    .sort(
      (left, right) =>
        right.totalTokens - left.totalTokens ||
        (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0),
    )
    .slice(0, Math.max(0, topLimit))
    .map((entry) => ({
      environmentId: entry.environmentId,
      threadId: entry.threadId,
      title: entry.title,
      status: entry.status,
      totalTokens: entry.totalTokens,
      estimatedCostUsd: entry.estimatedCostUsd,
      measuredTurns: entry.measuredTurns,
      primaryModelName: entry.primaryModelName,
      share: totalTokens > 0 ? entry.totalTokens / totalTokens : 0,
    }));

  return {
    totalTokens,
    inputTokens,
    uncachedInputTokens,
    cachedInputTokens,
    cacheCreationTokens,
    outputTokens,
    reasoningTokens,
    otherTokens,
    estimatedCostUsd: totalTokens > 0 && hasAnyPricedModel ? totalCostSum : null,
    hasUnpricedModels: totalTokens > 0 && hasUnpricedModels,
    totalThreads: input.threads.length,
    loadedThreads,
    measuredThreads,
    statusCounts,
    byModel,
    topThreads,
  };
}
