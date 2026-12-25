// oxlint-disable effecttsgo/global-date -- Window boundary math converts calendar day strings and rolling hourly windows using wall-clock epoch milliseconds via Intl.
import {
  USAGE_CONTRACT_VERSION,
  type EnvironmentId,
  type ProviderDriverKind,
  type ServerProviderUsageWindow,
  type UsageBucket,
  type UsageProviderKind,
  type UsageResolution,
  type UsageSource,
  type UsageSourceFingerprint,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";

import { makeWindow } from "./usageFormat.ts";
import { windowLimitsModel, type LimitAccount, type LimitPool } from "./usageLimits.ts";
import {
  isCompatibleUsageContractVersion,
  sourceIdentity,
  type EnvironmentUsage,
} from "./usageMerge.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const MIN_LIVE_USED_PERCENT = 5;
const MIN_LIVE_WINDOW_TOKENS = 10_000;
const MIN_CALIBRATION_USED_PERCENT = 15;
const MIN_CALIBRATION_WINDOW_TOKENS = 50_000;
const BLEND_SPAN_PERCENT = MIN_CALIBRATION_USED_PERCENT - MIN_LIVE_USED_PERCENT;
const MAX_CALIBRATION_SAMPLES_PER_KEY = 8;
const MAX_CALIBRATION_KEYS = 64;
const RESET_MATCH_TOLERANCE_MS = 2 * MINUTE_MS;
const CALIBRATION_CHANGE_RATIO = 0.01;

const DRIVER_TO_USAGE_PROVIDER: Readonly<Record<string, UsageProviderKind>> = {
  codex: "codex",
  claudeAgent: "claude",
  antigravity: "antigravity",
  cursor: "cursor",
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
}

export interface LimitCalibrationObservation {
  readonly key: string;
  readonly resetAt: string;
  readonly impliedTotalTokens: number;
  readonly impliedTotalCostUsd: number | null;
  readonly recordedAt: number;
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
      if (window.id.startsWith("gemini-")) {
        return model.toLowerCase().startsWith("gemini-");
      }
      if (window.id.startsWith("3p-")) {
        return !model.toLowerCase().startsWith("gemini-");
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
    if (driverToUsageProvider(pool.driver) === null) continue;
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
    if (driverToUsageProvider(pool.driver) === null) continue;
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

function sumHourlyBuckets(
  buckets: readonly DeduplicatedBucket[],
  driver: ProviderDriverKind | string,
  provider: UsageProviderKind,
  window: Pick<ServerProviderUsageWindow, "id" | "modelIds" | "providerIds">,
  windowStartMs: number,
  nowMs: number,
): WindowUsageTotals {
  let totalTokens = 0;
  let nonCachedTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;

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
    totalTokens += totals.totalTokens * weight;
    nonCachedTokens += totals.nonCachedTokens * weight;
    outputTokens += totals.outputTokens * weight;
    costUsd += totals.costUsd * weight;
  }

  return { totalTokens, nonCachedTokens, outputTokens, costUsd };
}

function sumDailyBuckets(
  buckets: readonly DeduplicatedBucket[],
  driver: ProviderDriverKind | string,
  provider: UsageProviderKind,
  window: Pick<ServerProviderUsageWindow, "id" | "modelIds" | "providerIds">,
  windowStartMs: number,
  nowMs: number,
): WindowUsageTotals {
  let totalTokens = 0;
  let nonCachedTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;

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
    totalTokens += totals.totalTokens * weight;
    nonCachedTokens += totals.nonCachedTokens * weight;
    outputTokens += totals.outputTokens * weight;
    costUsd += totals.costUsd * weight;
  }

  return { totalTokens, nonCachedTokens, outputTokens, costUsd };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function estimateLimitWindowTokens(input: {
  readonly usedPercent: number;
  readonly windowTokens: number;
  readonly windowCostUsd: number;
  readonly windowNonCachedTokens?: number;
  readonly windowOutputTokens?: number;
  readonly calibrationKey: string;
  readonly resetAt: string | null;
  readonly nowMs: number;
  readonly calibrationSamples?: readonly LimitCalibrationObservation[] | undefined;
}): {
  readonly estimate: LimitWindowTokenEstimate | null;
  readonly observation: LimitCalibrationObservation | null;
} {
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
      },
      observation,
    };
  }

  if (clampedUsed >= MIN_LIVE_USED_PERCENT && windowTokens >= MIN_LIVE_WINDOW_TOKENS) {
    const usedFraction = clampedUsed / 100;
    const liveTotalTokens = windowTokens / usedFraction;
    const liveTotalCostUsd = windowCostUsd > 0 ? windowCostUsd / usedFraction : null;

    const observation: LimitCalibrationObservation | null =
      clampedUsed >= MIN_CALIBRATION_USED_PERCENT &&
      windowTokens >= MIN_CALIBRATION_WINDOW_TOKENS &&
      input.resetAt !== null
        ? {
            key: input.calibrationKey,
            resetAt: input.resetAt,
            impliedTotalTokens: Math.round(liveTotalTokens),
            impliedTotalCostUsd: liveTotalCostUsd,
            recordedAt: input.nowMs,
          }
        : null;

    let totalTokens = liveTotalTokens;
    let totalCostUsd = liveTotalCostUsd;
    let source: LimitTokenEstimateSource = "live";

    if (clampedUsed < MIN_CALIBRATION_USED_PERCENT && calibratedTotalTokens !== null) {
      const weight = (clampedUsed - MIN_LIVE_USED_PERCENT) / BLEND_SPAN_PERCENT;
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
  let changed = false;
  const next: Record<string, readonly LimitCalibrationObservation[]> = { ...store };

  for (const observation of observations) {
    if (
      !observation.key ||
      !observation.resetAt ||
      !Number.isFinite(observation.impliedTotalTokens) ||
      observation.impliedTotalTokens <= 0
    ) {
      continue;
    }
    const existing = next[observation.key] ?? [];
    const matchIndex = existing.findIndex((entry) =>
      sameResetWindow(entry.resetAt, observation.resetAt),
    );
    if (matchIndex >= 0) {
      const previous = existing[matchIndex]!;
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
        if (!resetAt || !Number.isFinite(impliedTotalTokens) || impliedTotalTokens <= 0) continue;
        samples.push({
          key,
          resetAt,
          impliedTotalTokens,
          impliedTotalCostUsd,
          recordedAt,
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
    const provider = driverToUsageProvider(pool.driver);
    if (provider === null) continue;

    for (const poolWindow of pool.windows) {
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
      const usageTotals: WindowUsageTotals =
        earliestStartMs === null
          ? { totalTokens: 0, nonCachedTokens: 0, outputTokens: 0, costUsd: 0 }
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

      const { estimate, observation } = estimateLimitWindowTokens({
        usedPercent,
        windowTokens: usageTotals.totalTokens,
        windowCostUsd: usageTotals.costUsd,
        windowNonCachedTokens: usageTotals.nonCachedTokens,
        windowOutputTokens: usageTotals.outputTokens,
        calibrationKey: poolKey,
        resetAt,
        nowMs: input.nowMs,
        calibrationSamples: calibration[poolKey],
      });

      if (observation !== null) {
        observations.push(observation);
      }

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
          accountWindowEstimates.set(
            accountWindowEstimateKey(member.account.key, member.window.kind, member.window.id),
            {
              estimatedRemainingTokens: Math.max(
                0,
                Math.round(memberTotalTokens * (memberRemaining / 100)),
              ),
              estimatedTotalTokens: Math.round(memberTotalTokens),
              windowUsedTokens: Math.max(0, Math.round(memberTotalTokens * (memberUsed / 100))),
              windowNonCachedTokens: Math.round(estimate.windowNonCachedTokens * share),
              windowOutputTokens: Math.round(estimate.windowOutputTokens * share),
              estimatedRemainingCostUsd:
                memberTotalCostUsd !== null
                  ? Math.max(0, memberTotalCostUsd * (memberRemaining / 100))
                  : null,
              estimatedTotalCostUsd: memberTotalCostUsd,
              windowUsedCostUsd:
                memberTotalCostUsd !== null
                  ? Math.max(0, memberTotalCostUsd * (memberUsed / 100))
                  : null,
              source: estimate.source,
            },
          );
        }
      }
    }
  }

  return { poolWindowEstimates, accountWindowEstimates, observations };
}
