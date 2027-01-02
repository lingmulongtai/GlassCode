// oxlint-disable effecttsgo/global-date -- Window boundary math converts calendar day strings and rolling hourly windows using wall-clock epoch milliseconds via Intl.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
  type UsageProviderKind,
  type UsageResolution,
  type UsageSource,
  type UsageSourceFingerprint,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";

import { formatModelSlugName } from "./model.ts";
import { makeWindow } from "./usageFormat.ts";
import {
  windowLimitsModel,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "./usageLimits.ts";
import {
  isCompatibleUsageContractVersion,
  sourceIdentity,
  type EnvironmentUsage,
} from "./usageMerge.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const MIN_LIVE_USED_PERCENT = 5;
const MIN_LIVE_HIGH_VOLUME_USED_PERCENT = 2;
const MIN_LIVE_HIGH_VOLUME_TOKENS = 50_000;
const MIN_LIVE_WINDOW_TOKENS = 10_000;
const MIN_CALIBRATION_USED_PERCENT = 15;
const MIN_CALIBRATION_WINDOW_TOKENS = 50_000;

const MIN_FRACTIONAL_LIVE_HIGH_VOLUME_PERCENT = 0.5;
const MIN_FRACTIONAL_LIVE_HIGH_VOLUME_TOKENS = 100_000;
const MIN_FRACTIONAL_LIVE_USED_PERCENT = 2;
const MIN_FRACTIONAL_CALIBRATION_HIGH_VOLUME_PERCENT = 3;
const MIN_FRACTIONAL_CALIBRATION_HIGH_VOLUME_TOKENS = 500_000;
const MIN_FRACTIONAL_CALIBRATION_USED_PERCENT = 10;

const MAX_CALIBRATION_SAMPLES_PER_KEY = 8;
const MAX_CALIBRATION_KEYS = 64;
const MAX_BASIS_MODELS = 3;
const RESET_MATCH_TOLERANCE_MS = 2 * MINUTE_MS;
const CALIBRATION_CHANGE_RATIO = 0.01;
const MODEL_VARIANT_SUFFIX_RE = /(?:-(?:extra-low|xhigh|high|medium|low)|\([^)]*\)|\[1m\])$/i;

const DRIVER_TO_USAGE_PROVIDER: Readonly<Record<string, UsageProviderKind>> = {
  codex: "codex",
  claudeAgent: "claude",
  antigravity: "antigravity",
  cursor: "cursor",
  githubCopilot: "githubCopilot",
  opencode: "opencode",
  pi: "pi",
  muse: "muse",
  grok: "grok",
};

const CODEX_PLAN_CAPACITY: Readonly<Record<string, number>> = {
  "ChatGPT Plus Subscription": 1,
  "ChatGPT Pro 100 Subscription": 5,
  "ChatGPT Pro 200 Subscription": 20,
};

const CLAUDE_SESSION_CAPACITY: Readonly<Record<string, number>> = {
  Pro: 1,
  Max: 5,
  Ultra: 20,
};

export type LimitTokenEstimateSource = "live" | "blended" | "calibrated";

export interface LimitEstimateBasisModel {
  readonly model: string;
  readonly displayName: string;
  readonly tokens: number;
  readonly share: number;
}

export interface LimitWindowTokenEstimate {
  readonly estimatedRemainingTokens: number;
  readonly estimatedTotalTokens: number;
  readonly windowUsedTokens: number;
  readonly windowNonCachedTokens: number;
  readonly windowOutputTokens: number;
  readonly estimatedRemainingCostUsd: number | null;
  readonly estimatedTotalCostUsd: number | null;
  readonly windowUsedCostUsd: number | null;
  readonly source: LimitTokenEstimateSource;
  readonly basisModels?: readonly LimitEstimateBasisModel[];
  readonly blockedByWeekly?: boolean;
}

export interface LimitCalibrationObservation {
  readonly key: string;
  readonly resetAt: string;
  readonly impliedTotalTokens: number;
  readonly impliedTotalCostUsd: number | null;
  readonly recordedAt: number;
  readonly basisModel?: string;
  readonly basisModelName?: string;
}

export type LimitCalibrationStore = Readonly<
  Record<string, readonly LimitCalibrationObservation[]>
>;

export interface WindowUsageTotals {
  readonly totalTokens: number;
  readonly nonCachedTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
}

export interface LimitPoolEstimatesResult {
  readonly poolWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly accountWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly observations: readonly LimitCalibrationObservation[];
}

// Copilot monthly quotas meter request multipliers (0x/1x/3x), not linear token budgets.
function supportsLinearTokenEstimation(driver: ProviderDriverKind | string): boolean {
  return driver !== "githubCopilot";
}

export function driverToUsageProvider(
  driver: ProviderDriverKind | string,
): UsageProviderKind | null {
  return DRIVER_TO_USAGE_PROVIDER[driver] ?? null;
}

export function poolWindowEstimateKey(
  driver: ProviderDriverKind | string,
  windowId: string,
  accountCount: number,
): string {
  return `${driver}:${windowId}:${accountCount}`;
}

export function accountWindowEstimateKey(
  accountKey: string,
  windowKind: ServerProviderUsageWindow["kind"],
  windowId: string,
): string {
  return `${accountKey}:${windowKind}:${windowId}`;
}

export function makeUsageSummaryWindowAt(
  days: number,
  nowMs: number,
  resolution: UsageResolution = "day",
): UsageSummaryInput {
  return makeWindow(days, new Date(nowMs), resolution);
}

export function windowMatchesUsageModel(
  driver: ProviderDriverKind | string,
  window: Pick<ServerProviderUsageWindow, "id" | "modelIds" | "providerIds">,
  model: string,
): boolean {
  if (window.modelIds !== undefined && !window.modelIds.includes(model)) {
    return false;
  }
  if (window.providerIds !== undefined && !window.providerIds.includes(model.split("/")[0] ?? "")) {
    return false;
  }
  switch (driver) {
    case "antigravity": {
      const lower = model.toLowerCase();
      if (window.id.startsWith("gemini-")) {
        return lower.startsWith("gemini-");
      }
      if (window.id.startsWith("3p-")) {
        return (
          !lower.startsWith("gemini-") &&
          !lower.startsWith("model-") &&
          !lower.startsWith("antigravity-model-") &&
          lower !== "unknown" &&
          lower !== "antigravity-unknown"
        );
      }
      return true;
    }
    case "claudeAgent":
      return windowLimitsModel(window, model);
    case "cursor": {
      const isAutoFamily = /^(auto|default|grok|composer)/i.test(model);
      if (window.id === "autoPercentUsed") return isAutoFamily;
      if (window.id === "apiPercentUsed") return !isAutoFamily;
      return true;
    }
    case "opencode":
      return !window.id.startsWith("go_") || model.startsWith("opencode-go/");
    default:
      return true;
  }
}

function windowStartMillis(
  window: Pick<ServerProviderUsageWindow, "resetsAt" | "windowDurationMins">,
  nowMs: number,
): number | null {
  if (
    window.resetsAt === undefined ||
    window.windowDurationMins === undefined ||
    window.windowDurationMins <= 0
  ) {
    return null;
  }
  const resetsAtMs = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetsAtMs)) return null;
  return Math.min(resetsAtMs - window.windowDurationMins * MINUTE_MS, nowMs);
}

export function poolsNeedHourlyUsage(pools: readonly LimitPool[], nowMs: number): boolean {
  const cutoffMs = nowMs - DAY_MS;
  for (const pool of pools) {
    if (
      !supportsLinearTokenEstimation(pool.driver) ||
      driverToUsageProvider(pool.driver) === null
    ) {
      continue;
    }
    for (const poolWindow of pool.windows) {
      for (const member of poolWindow.members) {
        const startMs = windowStartMillis(member.window, nowMs);
        if (startMs !== null && startMs >= cutoffMs) return true;
      }
    }
  }
  return false;
}

export function poolsNeedDailyUsage(pools: readonly LimitPool[], nowMs: number): boolean {
  const cutoffMs = nowMs - DAY_MS;
  for (const pool of pools) {
    if (
      !supportsLinearTokenEstimation(pool.driver) ||
      driverToUsageProvider(pool.driver) === null
    ) {
      continue;
    }
    for (const poolWindow of pool.windows) {
      for (const member of poolWindow.members) {
        const startMs = windowStartMillis(member.window, nowMs);
        if (startMs !== null && startMs < cutoffMs) return true;
      }
    }
  }
  return false;
}

interface DeduplicatedBucket {
  readonly bucket: UsageBucket;
  readonly timeZone: string;
}

function bucketsForSource(summary: UsageSummary, source: UsageSource): readonly UsageBucket[] {
  const providerSources = summary.sources.filter(
    (entry) => entry.fingerprint.provider === source.fingerprint.provider,
  );
  return summary.buckets.filter(
    (bucket) =>
      bucket.provider === source.fingerprint.provider &&
      (bucket.sourcePath === source.fingerprint.resolvedHomePath ||
        (bucket.sourcePath === undefined && providerSources.length === 1)),
  );
}

function bucketCellKey(bucket: UsageBucket): string {
  return JSON.stringify([bucket.day, bucket.hourStart ?? null, bucket.provider, bucket.model]);
}

function deduplicateEnvironmentBuckets(
  environments: readonly EnvironmentUsage[],
  expectedContractVersion: number,
): readonly DeduplicatedBucket[] {
  if (environments.length === 0) return [];
  const compatible = environments.filter((environment) =>
    isCompatibleUsageContractVersion(environment.summary.contractVersion, expectedContractVersion),
  );
  if (compatible.length === 0) return [];

  const sourceKey: (fingerprint: UsageSourceFingerprint) => string = sourceIdentity(
    compatible.flatMap((environment) =>
      environment.summary.sources.map((source) => source.fingerprint),
    ),
  );

  const ordered = [...compatible].sort(
    (a, b) =>
      (Date.parse(b.summary.readAt) || 0) - (Date.parse(a.summary.readAt) || 0) ||
      a.environmentId.localeCompare(b.environmentId),
  );

  const ownerScanByFingerprint = new Map<
    string,
    { readonly environment: EnvironmentUsage; readonly source: UsageSource }
  >();
  for (const status of ["ok", "partial", "failed"] as const) {
    for (const environment of ordered) {
      for (const source of environment.summary.sources) {
        if (source.status !== status) continue;
        const key = sourceKey(source.fingerprint);
        if (!ownerScanByFingerprint.has(key)) {
          ownerScanByFingerprint.set(key, { environment, source });
        }
      }
    }
  }

  const seenBucketKeysByFingerprint = new Map<string, Set<string>>();
  const supplementalBucketsByEnvironment = new Map<EnvironmentId, Set<UsageBucket>>();
  for (const environment of ordered) {
    for (const source of environment.summary.sources) {
      if (source.status !== "partial") continue;
      const key = sourceKey(source.fingerprint);
      const owner = ownerScanByFingerprint.get(key);
      if (
        owner?.source.status !== "ok" ||
        Date.parse(environment.summary.readAt) <= Date.parse(owner.environment.summary.readAt) ||
        JSON.stringify(environment.summary.modelFilter) !==
          JSON.stringify(owner.environment.summary.modelFilter)
      ) {
        continue;
      }
      let seen = seenBucketKeysByFingerprint.get(key);
      if (seen === undefined) {
        seen = new Set(
          bucketsForSource(owner.environment.summary, owner.source).map(bucketCellKey),
        );
        seenBucketKeysByFingerprint.set(key, seen);
      }
      const supplemental =
        supplementalBucketsByEnvironment.get(environment.environmentId) ?? new Set<UsageBucket>();
      let added = false;
      for (const bucket of bucketsForSource(environment.summary, source)) {
        const cell = bucketCellKey(bucket);
        if (seen.has(cell)) continue;
        seen.add(cell);
        supplemental.add(bucket);
        added = true;
      }
      if (added) {
        supplementalBucketsByEnvironment.set(environment.environmentId, supplemental);
      }
    }
  }

  const result: DeduplicatedBucket[] = [];
  for (const environment of compatible) {
    const ownedProviders = new Set<UsageProviderKind>();
    const ownedSources = new Set<string>();
    for (const source of environment.summary.sources) {
      if (source.status === "missing") continue;
      const key = sourceKey(source.fingerprint);
      const owner = ownerScanByFingerprint.get(key);
      if (owner?.environment === environment && owner.source === source) {
        const provider = source.fingerprint.provider;
        ownedProviders.add(provider);
        ownedSources.add(`${provider}\u0000${source.fingerprint.resolvedHomePath}`);
      }
    }
    const supplemental =
      supplementalBucketsByEnvironment.get(environment.environmentId) ?? new Set<UsageBucket>();
    for (const bucket of environment.summary.buckets) {
      const owned =
        supplemental.has(bucket) ||
        (bucket.sourcePath === undefined
          ? ownedProviders.has(bucket.provider)
          : ownedSources.has(`${bucket.provider}\u0000${bucket.sourcePath}`));
      if (owned) {
        result.push({ bucket, timeZone: environment.summary.timeZone });
      }
    }
  }
  return result;
}

const tzPartsFormatters = new Map<string, Intl.DateTimeFormat | null>();

function getTzPartsFormatter(timeZone: string): Intl.DateTimeFormat | null {
  if (tzPartsFormatters.has(timeZone)) return tzPartsFormatters.get(timeZone) ?? null;
  let formatter: Intl.DateTimeFormat | null = null;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    formatter = null;
  }
  if (tzPartsFormatters.size >= 16) tzPartsFormatters.clear();
  tzPartsFormatters.set(timeZone, formatter);
  return formatter;
}

function tzOffsetMsAt(formatter: Intl.DateTimeFormat, instantMs: number): number {
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of formatter.formatToParts(new Date(instantMs))) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value);
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "second") second = Number(part.value);
  }
  const normalizedHour = hour === 24 ? 0 : hour;
  return Date.UTC(year, month - 1, day, normalizedHour, minute, second) - instantMs;
}

function localMidnightMs(
  formatter: Intl.DateTimeFormat,
  year: number,
  month: number,
  day: number,
): number {
  const utcGuess = Date.UTC(year, month - 1, day);
  const first = utcGuess - tzOffsetMsAt(formatter, utcGuess);
  return utcGuess - tzOffsetMsAt(formatter, first);
}

function dayBoundsInTimeZone(
  day: string,
  timeZone: string,
): { readonly startMs: number; readonly endMs: number } | null {
  const parts = day.split("-");
  if (parts.length !== 3) return null;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const dayOfMonth = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(dayOfMonth)) {
    return null;
  }
  if (timeZone === "UTC" || timeZone === "Etc/UTC") {
    const startMs = Date.UTC(year, month - 1, dayOfMonth);
    const endMs = Date.UTC(year, month - 1, dayOfMonth + 1);
    return Number.isFinite(startMs) && Number.isFinite(endMs) ? { startMs, endMs } : null;
  }
  const formatter = getTzPartsFormatter(timeZone);
  if (formatter === null) {
    const startMs = Date.UTC(year, month - 1, dayOfMonth);
    const endMs = Date.UTC(year, month - 1, dayOfMonth + 1);
    return Number.isFinite(startMs) && Number.isFinite(endMs) ? { startMs, endMs } : null;
  }
  const startMs = localMidnightMs(formatter, year, month, dayOfMonth);
  const endMs = localMidnightMs(formatter, year, month, dayOfMonth + 1);
  return Number.isFinite(startMs) && Number.isFinite(endMs) ? { startMs, endMs } : null;
}

function bucketTotals(bucket: UsageBucket): WindowUsageTotals {
  const { uncachedInputTokens, cachedInputTokens, cacheCreationTokens, outputTokens } =
    bucket.totals;
  return {
    totalTokens: uncachedInputTokens + cachedInputTokens + cacheCreationTokens + outputTokens,
    nonCachedTokens: uncachedInputTokens + cacheCreationTokens + outputTokens,
    outputTokens,
    costUsd: bucket.costUsd,
  };
}

interface WindowUsageWithModels extends WindowUsageTotals {
  readonly basisModels: readonly LimitEstimateBasisModel[];
}

function normalizeBasisModelSlug(model: string): string {
  let slug = model.trim();
  while (MODEL_VARIANT_SUFFIX_RE.test(slug)) {
    const stripped = slug.replace(MODEL_VARIANT_SUFFIX_RE, "");
    if (!stripped || stripped === slug) break;
    slug = stripped;
  }
  return slug;
}

function buildBasisModels(
  tokensByModel: ReadonlyMap<string, number>,
): readonly LimitEstimateBasisModel[] {
  let total = 0;
  const entries: Array<{ readonly model: string; readonly tokens: number }> = [];
  for (const [model, tokens] of tokensByModel) {
    if (!model || !Number.isFinite(tokens) || tokens <= 0) continue;
    total += tokens;
    entries.push({ model, tokens });
  }
  if (total <= 0 || entries.length === 0) return [];
  entries.sort(
    (left, right) => right.tokens - left.tokens || left.model.localeCompare(right.model),
  );
  return entries.slice(0, MAX_BASIS_MODELS).map((entry) => ({
    model: entry.model,
    displayName: formatModelSlugName(entry.model),
    tokens: Math.round(entry.tokens),
    share: entry.tokens / total,
  }));
}

function sumHourlyBuckets(
  buckets: readonly DeduplicatedBucket[],
  driver: ProviderDriverKind | string,
  provider: UsageProviderKind,
  window: Pick<ServerProviderUsageWindow, "id" | "modelIds" | "providerIds">,
  windowStartMs: number,
  nowMs: number,
): WindowUsageWithModels {
  let totalTokens = 0;
  let nonCachedTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  const tokensByModel = new Map<string, number>();

  for (const { bucket } of buckets) {
    if (bucket.provider !== provider || bucket.hourStart === undefined) continue;
    if (!windowMatchesUsageModel(driver, window, bucket.model)) continue;

    const hourStartMs = Date.parse(bucket.hourStart);
    if (!Number.isFinite(hourStartMs)) continue;
    const hourEndMs = hourStartMs + HOUR_MS;
    if (hourEndMs <= windowStartMs || hourStartMs >= nowMs) continue;

    const effectiveHourEndMs = Math.min(hourEndMs, nowMs);
    const elapsedInHourMs = effectiveHourEndMs - hourStartMs;
    if (elapsedInHourMs <= 0) continue;

    const overlapStartMs = Math.max(hourStartMs, windowStartMs);
    const overlapMs = Math.max(0, effectiveHourEndMs - overlapStartMs);
    if (overlapMs <= 0) continue;

    const weight = overlapMs / elapsedInHourMs;
    const totals = bucketTotals(bucket);
    const weightedTokens = totals.totalTokens * weight;
    totalTokens += weightedTokens;
    nonCachedTokens += totals.nonCachedTokens * weight;
    outputTokens += totals.outputTokens * weight;
    costUsd += totals.costUsd * weight;
    if (weightedTokens > 0) {
      const baseModel = normalizeBasisModelSlug(bucket.model);
      if (baseModel) {
        tokensByModel.set(baseModel, (tokensByModel.get(baseModel) ?? 0) + weightedTokens);
      }
    }
  }

  return {
    totalTokens,
    nonCachedTokens,
    outputTokens,
    costUsd,
    basisModels: buildBasisModels(tokensByModel),
  };
}

function sumDailyBuckets(
  buckets: readonly DeduplicatedBucket[],
  driver: ProviderDriverKind | string,
  provider: UsageProviderKind,
  window: Pick<ServerProviderUsageWindow, "id" | "modelIds" | "providerIds">,
  windowStartMs: number,
  nowMs: number,
): WindowUsageWithModels {
  let totalTokens = 0;
  let nonCachedTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  const tokensByModel = new Map<string, number>();

  for (const { bucket, timeZone } of buckets) {
    if (bucket.provider !== provider) continue;
    if (!windowMatchesUsageModel(driver, window, bucket.model)) continue;

    const bounds = dayBoundsInTimeZone(bucket.day, timeZone);
    if (bounds === null) continue;
    const { startMs: dayStartMs, endMs: dayEndMs } = bounds;
    if (dayEndMs <= windowStartMs || dayStartMs > nowMs) continue;

    const dayDurationMs = dayEndMs - dayStartMs;
    if (dayDurationMs <= 0) continue;

    const weight =
      dayStartMs < windowStartMs
        ? Math.max(0, Math.min(1, (dayEndMs - windowStartMs) / dayDurationMs))
        : 1;
    if (weight <= 0) continue;

    const totals = bucketTotals(bucket);
    const weightedTokens = totals.totalTokens * weight;
    totalTokens += weightedTokens;
    nonCachedTokens += totals.nonCachedTokens * weight;
    outputTokens += totals.outputTokens * weight;
    costUsd += totals.costUsd * weight;
    if (weightedTokens > 0) {
      const baseModel = normalizeBasisModelSlug(bucket.model);
      if (baseModel) {
        tokensByModel.set(baseModel, (tokensByModel.get(baseModel) ?? 0) + weightedTokens);
      }
    }
  }

  return {
    totalTokens,
    nonCachedTokens,
    outputTokens,
    costUsd,
    basisModels: buildBasisModels(tokensByModel),
  };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function calibratedBasisModelsFromSamples(
  samples: readonly LimitCalibrationObservation[],
): readonly LimitEstimateBasisModel[] {
  const sampleWithModel = samples.find(
    (sample) => typeof sample.basisModel === "string" && sample.basisModel.trim().length > 0,
  );
  if (!sampleWithModel?.basisModel) return [];
  const model = sampleWithModel.basisModel;
  return [
    {
      model,
      displayName: sampleWithModel.basisModelName ?? formatModelSlugName(model),
      tokens: 0,
      share: 1,
    },
  ];
}

export function estimateLimitWindowTokens(input: {
  readonly driver?: ProviderDriverKind | string;
  readonly usedPercent: number;
  readonly windowTokens: number;
  readonly windowCostUsd: number;
  readonly windowNonCachedTokens?: number;
  readonly windowOutputTokens?: number;
  readonly basisModels?: readonly LimitEstimateBasisModel[];
  readonly calibrationKey: string;
  readonly resetAt: string | null;
  readonly nowMs: number;
  readonly calibrationSamples?: readonly LimitCalibrationObservation[] | undefined;
}): {
  readonly estimate: LimitWindowTokenEstimate | null;
  readonly observation: LimitCalibrationObservation | null;
} {
  if (input.driver !== undefined && !supportsLinearTokenEstimation(input.driver)) {
    return { estimate: null, observation: null };
  }
  const clampedUsed = Math.max(0, Math.min(100, input.usedPercent));
  const remainingPct = Math.max(0, 100 - clampedUsed);
  const windowTokens = Math.max(0, input.windowTokens);
  const windowCostUsd = Math.max(0, input.windowCostUsd);
  const windowNonCachedTokens = Math.max(0, input.windowNonCachedTokens ?? 0);
  const windowOutputTokens = Math.max(0, input.windowOutputTokens ?? 0);

  const validSamples = (input.calibrationSamples ?? []).filter(
    (sample) => Number.isFinite(sample.impliedTotalTokens) && sample.impliedTotalTokens > 0,
  );
  const calibratedTotalTokens = median(validSamples.map((sample) => sample.impliedTotalTokens));
  const validCosts = validSamples
    .map((sample) => sample.impliedTotalCostUsd)
    .filter((cost): cost is number => cost !== null && Number.isFinite(cost) && cost > 0);
  const calibratedTotalCostUsd = median(validCosts);
  const basisModels =
    input.basisModels && input.basisModels.length > 0
      ? input.basisModels
      : calibratedBasisModelsFromSamples(validSamples);
  const primaryBasis = input.basisModels?.[0];
  const basisObservationFields = primaryBasis
    ? { basisModel: primaryBasis.model, basisModelName: primaryBasis.displayName }
    : {};

  // Providers like Antigravity expose floating-point remaining fractions rather than rounded integers.
  const isFractionalPercent =
    input.driver === "antigravity" || Math.abs(clampedUsed - Math.round(clampedUsed)) > 1e-4;

  if (remainingPct <= 0) {
    if (windowTokens <= 0 && calibratedTotalTokens === null) {
      return { estimate: null, observation: null };
    }
    const useLive = windowTokens >= MIN_LIVE_WINDOW_TOKENS || calibratedTotalTokens === null;
    const estimatedTotalTokens = Math.round(
      useLive ? windowTokens : (calibratedTotalTokens ?? windowTokens),
    );
    const estimatedTotalCostUsd = windowCostUsd > 0 ? windowCostUsd : calibratedTotalCostUsd;
    const observation: LimitCalibrationObservation | null =
      windowTokens >= MIN_CALIBRATION_WINDOW_TOKENS && input.resetAt !== null
        ? {
            key: input.calibrationKey,
            resetAt: input.resetAt,
            impliedTotalTokens: Math.round(windowTokens),
            impliedTotalCostUsd: windowCostUsd > 0 ? windowCostUsd : null,
            recordedAt: input.nowMs,
            ...basisObservationFields,
          }
        : null;
    return {
      estimate: {
        estimatedRemainingTokens: 0,
        estimatedTotalTokens,
        windowUsedTokens: Math.round(windowTokens),
        windowNonCachedTokens: Math.round(windowNonCachedTokens),
        windowOutputTokens: Math.round(windowOutputTokens),
        estimatedRemainingCostUsd: estimatedTotalCostUsd !== null ? 0 : null,
        estimatedTotalCostUsd,
        windowUsedCostUsd: windowCostUsd > 0 ? windowCostUsd : null,
        source: useLive ? "live" : "calibrated",
        basisModels,
      },
      observation,
    };
  }

  const meetsLiveThreshold = isFractionalPercent
    ? (clampedUsed >= MIN_FRACTIONAL_LIVE_HIGH_VOLUME_PERCENT &&
        windowTokens >= MIN_FRACTIONAL_LIVE_HIGH_VOLUME_TOKENS) ||
      (clampedUsed >= MIN_FRACTIONAL_LIVE_USED_PERCENT && windowTokens >= MIN_LIVE_WINDOW_TOKENS)
    : (clampedUsed >= MIN_LIVE_HIGH_VOLUME_USED_PERCENT &&
        windowTokens >= MIN_LIVE_HIGH_VOLUME_TOKENS) ||
      (clampedUsed >= MIN_LIVE_USED_PERCENT && windowTokens >= MIN_LIVE_WINDOW_TOKENS);

  if (meetsLiveThreshold) {
    const usedFraction = clampedUsed / 100;
    const liveTotalTokens = windowTokens / usedFraction;
    const liveTotalCostUsd = windowCostUsd > 0 ? windowCostUsd / usedFraction : null;

    const meetsCalibrationThreshold = isFractionalPercent
      ? (clampedUsed >= MIN_FRACTIONAL_CALIBRATION_HIGH_VOLUME_PERCENT &&
          windowTokens >= MIN_FRACTIONAL_CALIBRATION_HIGH_VOLUME_TOKENS) ||
        (clampedUsed >= MIN_FRACTIONAL_CALIBRATION_USED_PERCENT &&
          windowTokens >= MIN_CALIBRATION_WINDOW_TOKENS)
      : clampedUsed >= MIN_CALIBRATION_USED_PERCENT &&
        windowTokens >= MIN_CALIBRATION_WINDOW_TOKENS;

    const observation: LimitCalibrationObservation | null =
      meetsCalibrationThreshold && input.resetAt !== null
        ? {
            key: input.calibrationKey,
            resetAt: input.resetAt,
            impliedTotalTokens: Math.round(liveTotalTokens),
            impliedTotalCostUsd: liveTotalCostUsd,
            recordedAt: input.nowMs,
            ...basisObservationFields,
          }
        : null;

    let totalTokens = liveTotalTokens;
    let totalCostUsd = liveTotalCostUsd;
    let source: LimitTokenEstimateSource = "live";

    const blendMinPercent = isFractionalPercent
      ? MIN_FRACTIONAL_LIVE_HIGH_VOLUME_PERCENT
      : windowTokens >= MIN_LIVE_HIGH_VOLUME_TOKENS
        ? MIN_LIVE_HIGH_VOLUME_USED_PERCENT
        : MIN_LIVE_USED_PERCENT;
    const blendMaxPercent = isFractionalPercent
      ? MIN_FRACTIONAL_CALIBRATION_HIGH_VOLUME_PERCENT
      : MIN_CALIBRATION_USED_PERCENT;

    if (clampedUsed < blendMaxPercent && calibratedTotalTokens !== null) {
      const span = Math.max(1e-6, blendMaxPercent - blendMinPercent);
      const weight = Math.max(0, Math.min(1, (clampedUsed - blendMinPercent) / span));
      totalTokens = calibratedTotalTokens * (1 - weight) + liveTotalTokens * weight;
      if (calibratedTotalCostUsd !== null && liveTotalCostUsd !== null) {
        totalCostUsd = calibratedTotalCostUsd * (1 - weight) + liveTotalCostUsd * weight;
      } else {
        totalCostUsd = liveTotalCostUsd ?? calibratedTotalCostUsd;
      }
      source = "blended";
    }

    const estimatedTotalTokens = Math.round(totalTokens);
    const remainingFraction = remainingPct / 100;
    return {
      estimate: {
        estimatedRemainingTokens: Math.max(0, Math.round(totalTokens * remainingFraction)),
        estimatedTotalTokens,
        windowUsedTokens: Math.round(windowTokens),
        windowNonCachedTokens: Math.round(windowNonCachedTokens),
        windowOutputTokens: Math.round(windowOutputTokens),
        estimatedRemainingCostUsd:
          totalCostUsd !== null ? Math.max(0, totalCostUsd * remainingFraction) : null,
        estimatedTotalCostUsd: totalCostUsd,
        windowUsedCostUsd: windowCostUsd > 0 ? windowCostUsd : null,
        source,
        basisModels,
      },
      observation,
    };
  }

  if (calibratedTotalTokens !== null) {
    const remainingFraction = remainingPct / 100;
    return {
      estimate: {
        estimatedRemainingTokens: Math.max(
          0,
          Math.round(calibratedTotalTokens * remainingFraction),
        ),
        estimatedTotalTokens: Math.round(calibratedTotalTokens),
        windowUsedTokens: Math.round(windowTokens),
        windowNonCachedTokens: Math.round(windowNonCachedTokens),
        windowOutputTokens: Math.round(windowOutputTokens),
        estimatedRemainingCostUsd:
          calibratedTotalCostUsd !== null
            ? Math.max(0, calibratedTotalCostUsd * remainingFraction)
            : null,
        estimatedTotalCostUsd: calibratedTotalCostUsd,
        windowUsedCostUsd: windowCostUsd > 0 ? windowCostUsd : null,
        source: "calibrated",
        basisModels,
      },
      observation: null,
    };
  }

  return { estimate: null, observation: null };
}

function sameResetWindow(left: string, right: string): boolean {
  if (left === right) return true;
  const leftMs = Date.parse(left);
  const rightMs = Date.parse(right);
  return (
    Number.isFinite(leftMs) &&
    Number.isFinite(rightMs) &&
    Math.abs(leftMs - rightMs) <= RESET_MATCH_TOLERANCE_MS
  );
}

function isMeaningfulSampleChange(
  previous: LimitCalibrationObservation,
  next: LimitCalibrationObservation,
): boolean {
  if (next.basisModel !== undefined && previous.basisModel !== next.basisModel) return true;
  const tokenDelta =
    Math.abs(next.impliedTotalTokens - previous.impliedTotalTokens) /
    Math.max(1, previous.impliedTotalTokens);
  if (tokenDelta > CALIBRATION_CHANGE_RATIO) return true;
  if (previous.impliedTotalCostUsd === null && next.impliedTotalCostUsd === null) return false;
  if (previous.impliedTotalCostUsd === null || next.impliedTotalCostUsd === null) return true;
  const costDelta =
    Math.abs(next.impliedTotalCostUsd - previous.impliedTotalCostUsd) /
    Math.max(1e-6, previous.impliedTotalCostUsd);
  return costDelta > CALIBRATION_CHANGE_RATIO;
}

export function mergeCalibrationObservations(
  store: LimitCalibrationStore,
  observations: readonly LimitCalibrationObservation[],
  maxPerKey = MAX_CALIBRATION_SAMPLES_PER_KEY,
): { readonly store: LimitCalibrationStore; readonly changed: boolean } {
  if (observations.length === 0) return { store, changed: false };

  // Collapse duplicate observations for the same (key, reset window) within one batch so
  // repeated merges with identical inputs stay idempotent and never oscillate `changed`.
  const deduped: LimitCalibrationObservation[] = [];
  for (const observation of observations) {
    if (
      !observation.key ||
      !observation.resetAt ||
      !Number.isFinite(observation.impliedTotalTokens) ||
      observation.impliedTotalTokens <= 0
    ) {
      continue;
    }
    const existingIndex = deduped.findIndex(
      (candidate) =>
        candidate.key === observation.key &&
        sameResetWindow(candidate.resetAt, observation.resetAt),
    );
    if (existingIndex < 0) {
      deduped.push(observation);
      continue;
    }
    const existing = deduped[existingIndex]!;
    if (
      observation.recordedAt > existing.recordedAt ||
      (observation.recordedAt === existing.recordedAt &&
        observation.impliedTotalTokens > existing.impliedTotalTokens)
    ) {
      deduped[existingIndex] = observation;
    }
  }
  if (deduped.length === 0) return { store, changed: false };

  let changed = false;
  const next: Record<string, readonly LimitCalibrationObservation[]> = { ...store };

  for (const observation of deduped) {
    const existing = next[observation.key] ?? [];
    const matchIndex = existing.findIndex((entry) =>
      sameResetWindow(entry.resetAt, observation.resetAt),
    );
    if (matchIndex >= 0) {
      const previous = existing[matchIndex]!;
      // Never let a background screen with an older `nowMs` overwrite a newer observation.
      if (observation.recordedAt < previous.recordedAt) continue;
      if (!isMeaningfulSampleChange(previous, observation)) continue;
      const updated = [...existing];
      updated[matchIndex] = observation;
      updated.sort((a, b) => b.recordedAt - a.recordedAt);
      next[observation.key] = updated.slice(0, maxPerKey);
      changed = true;
    } else {
      const updated = [...existing, observation]
        .sort((a, b) => b.recordedAt - a.recordedAt)
        .slice(0, maxPerKey);
      next[observation.key] = updated;
      changed = true;
    }
  }

  if (!changed) return { store, changed: false };

  const keys = Object.keys(next);
  if (keys.length > MAX_CALIBRATION_KEYS) {
    const ranked = keys
      .map((key) => ({
        key,
        latest: next[key]?.[0]?.recordedAt ?? 0,
      }))
      .sort((a, b) => b.latest - a.latest)
      .slice(0, MAX_CALIBRATION_KEYS);
    const trimmed: Record<string, readonly LimitCalibrationObservation[]> = {};
    for (const { key } of ranked) {
      const samples = next[key];
      if (samples) trimmed[key] = samples;
    }
    return { store: trimmed, changed: true };
  }

  return { store: next, changed: true };
}

export function parseCalibrationStore(raw: string | null): LimitCalibrationStore {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, readonly LimitCalibrationObservation[]> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!Array.isArray(value)) continue;
      const samples: LimitCalibrationObservation[] = [];
      for (const entry of value) {
        if (typeof entry !== "object" || entry === null) continue;
        const record = entry as Record<string, unknown>;
        const resetAt = typeof record.resetAt === "string" ? record.resetAt : "";
        const impliedTotalTokens =
          typeof record.impliedTotalTokens === "number" ? record.impliedTotalTokens : NaN;
        const impliedTotalCostUsd =
          record.impliedTotalCostUsd === null
            ? null
            : typeof record.impliedTotalCostUsd === "number" &&
                Number.isFinite(record.impliedTotalCostUsd) &&
                record.impliedTotalCostUsd > 0
              ? record.impliedTotalCostUsd
              : null;
        const recordedAt =
          typeof record.recordedAt === "number" && Number.isFinite(record.recordedAt)
            ? record.recordedAt
            : 0;
        const basisModel =
          typeof record.basisModel === "string" && record.basisModel.trim().length > 0
            ? record.basisModel.trim()
            : undefined;
        const basisModelName =
          typeof record.basisModelName === "string" && record.basisModelName.trim().length > 0
            ? record.basisModelName.trim()
            : undefined;
        if (!resetAt || !Number.isFinite(impliedTotalTokens) || impliedTotalTokens <= 0) continue;
        samples.push({
          key,
          resetAt,
          impliedTotalTokens,
          impliedTotalCostUsd,
          recordedAt,
          ...(basisModel !== undefined ? { basisModel } : {}),
          ...(basisModelName !== undefined ? { basisModelName } : {}),
        });
      }
      if (samples.length > 0) {
        samples.sort((a, b) => b.recordedAt - a.recordedAt);
        out[key] = samples.slice(0, MAX_CALIBRATION_SAMPLES_PER_KEY);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function serializeCalibrationStore(store: LimitCalibrationStore): string {
  return JSON.stringify(store);
}

function memberPlanCapacity(
  account: LimitAccount,
  kind: ServerProviderUsageWindow["kind"],
): number | undefined {
  if (!account.plan) return undefined;
  if (account.driver === "codex" && (kind === "session" || kind === "weekly")) {
    return CODEX_PLAN_CAPACITY[account.plan];
  }
  if (account.driver === "claudeAgent" && kind === "session") {
    return CLAUDE_SESSION_CAPACITY[account.plan];
  }
  return undefined;
}

function antigravityFamilyKey(window: Pick<ServerProviderUsageWindow, "id" | "label">): string {
  const idLower = window.id.toLowerCase();
  const labelLower = window.label.trim().toLowerCase();
  if (
    idLower.startsWith("gemini-") ||
    labelLower === "session" ||
    labelLower === "weekly" ||
    labelLower.startsWith("gemini ")
  ) {
    return "gemini";
  }
  if (
    idLower.startsWith("3p-") ||
    labelLower.startsWith("claude and gpt ") ||
    labelLower.includes("claude") ||
    labelLower.includes("gpt")
  ) {
    return "3p";
  }
  return idLower.match(/^(.+)-[^-]+$/)?.[1] ?? idLower;
}

function findMatchingWeeklyPoolWindow(
  driver: ProviderDriverKind | string,
  sessionWindow: LimitPoolWindow,
  poolWindows: readonly LimitPoolWindow[],
): LimitPoolWindow | undefined {
  if (sessionWindow.kind !== "session") return undefined;
  if (driver === "claudeAgent") {
    return poolWindows.find(
      (candidate) => candidate.kind === "weekly" && candidate.id === "seven_day",
    );
  }
  if (driver === "codex") {
    return poolWindows.find((candidate) => candidate.kind === "weekly");
  }
  if (driver === "antigravity") {
    const family = antigravityFamilyKey(sessionWindow);
    return poolWindows.find(
      (candidate) => candidate.kind === "weekly" && antigravityFamilyKey(candidate) === family,
    );
  }
  return undefined;
}

function capSessionEstimateByWeekly(
  sessionEstimate: LimitWindowTokenEstimate,
  weeklyEstimate: LimitWindowTokenEstimate,
): LimitWindowTokenEstimate {
  const weeklyRemainingTokens = Math.max(0, weeklyEstimate.estimatedRemainingTokens);
  if (sessionEstimate.estimatedRemainingTokens <= weeklyRemainingTokens) {
    return sessionEstimate;
  }
  const cappedRemainingCostUsd =
    sessionEstimate.estimatedRemainingCostUsd !== null
      ? weeklyEstimate.estimatedRemainingCostUsd !== null
        ? Math.min(
            sessionEstimate.estimatedRemainingCostUsd,
            weeklyEstimate.estimatedRemainingCostUsd,
          )
        : sessionEstimate.estimatedRemainingTokens > 0
          ? sessionEstimate.estimatedRemainingCostUsd *
            (weeklyRemainingTokens / sessionEstimate.estimatedRemainingTokens)
          : 0
      : null;
  return {
    ...sessionEstimate,
    estimatedRemainingTokens: weeklyRemainingTokens,
    estimatedRemainingCostUsd: cappedRemainingCostUsd,
  };
}

export function estimateLimitPools(input: {
  readonly pools: readonly LimitPool[];
  readonly hourlyEnvironments: readonly EnvironmentUsage[];
  readonly dailyEnvironments: readonly EnvironmentUsage[];
  readonly nowMs: number;
  readonly calibration?: LimitCalibrationStore;
  readonly expectedContractVersion?: number;
}): LimitPoolEstimatesResult {
  const expectedContractVersion = input.expectedContractVersion ?? USAGE_CONTRACT_VERSION;
  const calibration = input.calibration ?? {};
  const hourlyBuckets = deduplicateEnvironmentBuckets(
    input.hourlyEnvironments,
    expectedContractVersion,
  );
  const dailyBuckets = deduplicateEnvironmentBuckets(
    input.dailyEnvironments,
    expectedContractVersion,
  );

  const poolWindowEstimates = new Map<string, LimitWindowTokenEstimate>();
  const accountWindowEstimates = new Map<string, LimitWindowTokenEstimate>();
  const observations: LimitCalibrationObservation[] = [];

  for (const pool of input.pools) {
    if (!supportsLinearTokenEstimation(pool.driver)) continue;
    const provider = driverToUsageProvider(pool.driver);
    if (provider === null) continue;

    // Evaluate non-session windows first so session windows can inherit weekly blocks and caps.
    const orderedPoolWindows = [
      ...pool.windows.filter((window) => window.kind !== "session"),
      ...pool.windows.filter((window) => window.kind === "session"),
    ];
    const windowSummaryByPoolWindow = new Map<
      LimitPoolWindow,
      {
        readonly usedPercent: number;
        readonly estimate: LimitWindowTokenEstimate | null;
        readonly basisModels: readonly LimitEstimateBasisModel[];
      }
    >();

    for (const poolWindow of orderedPoolWindows) {
      const members = poolWindow.members;
      if (members.length === 0) continue;

      const capacities = members.map((member) =>
        memberPlanCapacity(member.account, poolWindow.kind),
      );
      const weights = capacities.every((capacity) => capacity !== undefined)
        ? capacities
        : members.map(() => 1);
      const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

      const usedPercent =
        members.length === 1
          ? members[0]!.window.usedPercent
          : members.reduce(
              (sum, member, index) => sum + member.window.usedPercent * weights[index]!,
              0,
            ) / totalWeight;

      const activeMembers = members.filter((member) => member.window.usedPercent > 0);
      const windowCandidates = activeMembers.length > 0 ? activeMembers : members;
      let earliestStartMs: number | null = null;
      for (const member of windowCandidates) {
        const startMs = windowStartMillis(member.window, input.nowMs);
        if (startMs !== null && (earliestStartMs === null || startMs < earliestStartMs)) {
          earliestStartMs = startMs;
        }
      }

      const filterWindow = members[0]!.window;
      const usageTotals: WindowUsageWithModels =
        earliestStartMs === null
          ? { totalTokens: 0, nonCachedTokens: 0, outputTokens: 0, costUsd: 0, basisModels: [] }
          : earliestStartMs >= input.nowMs - DAY_MS
            ? sumHourlyBuckets(
                hourlyBuckets,
                pool.driver,
                provider,
                filterWindow,
                earliestStartMs,
                input.nowMs,
              )
            : sumDailyBuckets(
                dailyBuckets,
                pool.driver,
                provider,
                filterWindow,
                earliestStartMs,
                input.nowMs,
              );

      const poolKey = poolWindowEstimateKey(pool.driver, poolWindow.id, members.length);
      const resetAt =
        members.length === 1
          ? (members[0]!.window.resetsAt ?? null)
          : (poolWindow.resets[0]?.member.window.resetsAt ?? null);

      const matchingWeekly = findMatchingWeeklyPoolWindow(pool.driver, poolWindow, pool.windows);
      const weeklySummary = matchingWeekly
        ? windowSummaryByPoolWindow.get(matchingWeekly)
        : undefined;
      const weeklyExhausted =
        matchingWeekly !== undefined &&
        (matchingWeekly.usedPercent >= 100 || (weeklySummary?.usedPercent ?? 0) >= 100);
      const sessionBlockedByWeekly =
        matchingWeekly !== undefined &&
        usedPercent >= 100 &&
        (weeklyExhausted ||
          (usageTotals.totalTokens === 0 &&
            members.every((member) => member.window.windowDurationMins === undefined)));

      const computed = estimateLimitWindowTokens({
        driver: pool.driver,
        usedPercent,
        windowTokens: usageTotals.totalTokens,
        windowCostUsd: usageTotals.costUsd,
        windowNonCachedTokens: usageTotals.nonCachedTokens,
        windowOutputTokens: usageTotals.outputTokens,
        basisModels: usageTotals.basisModels,
        calibrationKey: poolKey,
        resetAt,
        nowMs: input.nowMs,
        calibrationSamples: calibration[poolKey],
      });

      if (!sessionBlockedByWeekly && computed.observation !== null) {
        observations.push(computed.observation);
      }

      let estimate = computed.estimate;
      if (sessionBlockedByWeekly) {
        const inheritedBasisModels =
          estimate && (estimate.basisModels?.length ?? 0) > 0
            ? (estimate.basisModels ?? [])
            : usageTotals.basisModels.length > 0
              ? usageTotals.basisModels
              : (weeklySummary?.estimate?.basisModels ?? weeklySummary?.basisModels ?? []);
        estimate = estimate
          ? {
              ...estimate,
              estimatedRemainingTokens: 0,
              estimatedRemainingCostUsd: estimate.estimatedTotalCostUsd !== null ? 0 : null,
              basisModels: inheritedBasisModels,
              blockedByWeekly: true,
            }
          : {
              estimatedRemainingTokens: 0,
              estimatedTotalTokens: 0,
              windowUsedTokens: Math.round(usageTotals.totalTokens),
              windowNonCachedTokens: Math.round(usageTotals.nonCachedTokens),
              windowOutputTokens: Math.round(usageTotals.outputTokens),
              estimatedRemainingCostUsd: null,
              estimatedTotalCostUsd: null,
              windowUsedCostUsd: usageTotals.costUsd > 0 ? usageTotals.costUsd : null,
              source: "live",
              basisModels: inheritedBasisModels,
              blockedByWeekly: true,
            };
      } else if (estimate !== null && weeklySummary?.estimate != null) {
        estimate = capSessionEstimateByWeekly(estimate, weeklySummary.estimate);
      }

      windowSummaryByPoolWindow.set(poolWindow, {
        usedPercent,
        estimate,
        basisModels: estimate?.basisModels ?? usageTotals.basisModels,
      });

      if (estimate === null) continue;
      poolWindowEstimates.set(poolKey, estimate);

      if (members.length === 1) {
        const member = members[0]!;
        accountWindowEstimates.set(
          accountWindowEstimateKey(member.account.key, member.window.kind, member.window.id),
          estimate,
        );
      } else {
        for (let index = 0; index < members.length; index += 1) {
          const member = members[index]!;
          const share = weights[index]! / totalWeight;
          const memberUsed = Math.max(0, Math.min(100, member.window.usedPercent));
          const memberRemaining = Math.max(0, 100 - memberUsed);
          const memberTotalTokens = estimate.estimatedTotalTokens * share;
          const memberTotalCostUsd =
            estimate.estimatedTotalCostUsd !== null ? estimate.estimatedTotalCostUsd * share : null;
          const memberWeekly = matchingWeekly?.members.find(
            (candidate) => candidate.account.key === member.account.key,
          );
          const memberWeeklyEstimate = memberWeekly
            ? accountWindowEstimates.get(
                accountWindowEstimateKey(
                  memberWeekly.account.key,
                  memberWeekly.window.kind,
                  memberWeekly.window.id,
                ),
              )
            : undefined;
          const memberBlockedByWeekly =
            sessionBlockedByWeekly ||
            (memberUsed >= 100 &&
              memberWeekly !== undefined &&
              memberWeekly.window.usedPercent >= 100);

          let memberEstimate: LimitWindowTokenEstimate = {
            estimatedRemainingTokens: memberBlockedByWeekly
              ? 0
              : Math.max(0, Math.round(memberTotalTokens * (memberRemaining / 100))),
            estimatedTotalTokens: Math.round(memberTotalTokens),
            windowUsedTokens: Math.max(0, Math.round(memberTotalTokens * (memberUsed / 100))),
            windowNonCachedTokens: Math.round(estimate.windowNonCachedTokens * share),
            windowOutputTokens: Math.round(estimate.windowOutputTokens * share),
            estimatedRemainingCostUsd: memberBlockedByWeekly
              ? memberTotalCostUsd !== null
                ? 0
                : null
              : memberTotalCostUsd !== null
                ? Math.max(0, memberTotalCostUsd * (memberRemaining / 100))
                : null,
            estimatedTotalCostUsd: memberTotalCostUsd,
            windowUsedCostUsd:
              memberTotalCostUsd !== null
                ? Math.max(0, memberTotalCostUsd * (memberUsed / 100))
                : null,
            source: estimate.source,
            basisModels: estimate.basisModels ?? [],
            ...(memberBlockedByWeekly ? { blockedByWeekly: true } : {}),
          };

          if (!memberBlockedByWeekly && memberWeeklyEstimate !== undefined) {
            memberEstimate = capSessionEstimateByWeekly(memberEstimate, memberWeeklyEstimate);
          }

          accountWindowEstimates.set(
            accountWindowEstimateKey(member.account.key, member.window.kind, member.window.id),
            memberEstimate,
          );
        }
      }
    }
  }

  return { poolWindowEstimates, accountWindowEstimates, observations };
}
