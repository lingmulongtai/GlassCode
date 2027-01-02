export interface QuotaBurnProjection {
  readonly remainingPercent: number;
  readonly isLowQuotaWarning: boolean;
  readonly burnRatePerHour: number | null;
  readonly projectedExhaustionMs: number | null;
  readonly timeUntilExhaustionMs: number | null;
  readonly willExhaustBeforeReset: boolean;
}

export const LOW_QUOTA_WARNING_THRESHOLD_PERCENT = 20;

/**
 * Projects quota burn rate and time-to-exhaustion from elapsed share inside the active reset window.
 */
export function projectQuotaBurnRate(input: {
  readonly remainingPercent: number;
  readonly resetAtMs: number | null;
  readonly windowDurationMs: number | null;
  readonly nowMs: number;
}): QuotaBurnProjection {
  const remaining = Math.max(0, Math.min(100, input.remainingPercent));
  const used = 100 - remaining;
  const isLowQuotaWarning = remaining <= LOW_QUOTA_WARNING_THRESHOLD_PERCENT;

  if (
    input.resetAtMs === null ||
    input.windowDurationMs === null ||
    input.windowDurationMs <= 0 ||
    input.resetAtMs <= input.nowMs
  ) {
    return {
      remainingPercent: remaining,
      isLowQuotaWarning,
      burnRatePerHour: null,
      projectedExhaustionMs: null,
      timeUntilExhaustionMs: null,
      willExhaustBeforeReset: false,
    };
  }

  const windowStartMs = input.resetAtMs - input.windowDurationMs;
  const elapsedMs = Math.max(0, input.nowMs - windowStartMs);
  const elapsedHours = elapsedMs / 3_600_000;
  // Require at least 15 minutes elapsed and meaningful usage to avoid noisy projections.
  if (elapsedHours < 0.25 || used < 3) {
    return {
      remainingPercent: remaining,
      isLowQuotaWarning,
      burnRatePerHour: null,
      projectedExhaustionMs: null,
      timeUntilExhaustionMs: null,
      willExhaustBeforeReset: false,
    };
  }

  const burnRatePerHour = Math.round((used / elapsedHours) * 10) / 10;
  if (burnRatePerHour <= 0) {
    return {
      remainingPercent: remaining,
      isLowQuotaWarning,
      burnRatePerHour: null,
      projectedExhaustionMs: null,
      timeUntilExhaustionMs: null,
      willExhaustBeforeReset: false,
    };
  }

  const hoursRemaining = remaining / burnRatePerHour;
  const timeUntilExhaustionMs = Math.round(hoursRemaining * 3_600_000);
  const projectedExhaustionMs = input.nowMs + timeUntilExhaustionMs;

  return {
    remainingPercent: remaining,
    isLowQuotaWarning,
    burnRatePerHour,
    projectedExhaustionMs,
    timeUntilExhaustionMs,
    willExhaustBeforeReset: projectedExhaustionMs < input.resetAtMs,
  };
}

export interface PoolFailoverCandidate {
  readonly accountKey: string;
  readonly label: string;
  readonly remainingPercent: number;
  readonly resetAtMs: number | null;
}

export interface PoolFailoverRecommendation {
  readonly recommendedAccountKey: string;
  readonly recommendedLabel: string;
  readonly recommendedRemainingPercent: number;
  readonly coolingDownCount: number;
  readonly failoverNeeded: boolean;
}

/**
 * Ranks a multi-account provider pool for 429 / low-quota failover:
 * prefers accounts with highest remaining headroom, breaking ties by earliest reset.
 */
export function recommendPoolFailover(
  candidates: ReadonlyArray<PoolFailoverCandidate>,
): PoolFailoverRecommendation | null {
  if (candidates.length < 2) return null;
  const coolingDownCount = candidates.filter((candidate) => candidate.remainingPercent <= 2).length;
  const ranked = [...candidates].sort((left, right) => {
    if (right.remainingPercent !== left.remainingPercent) {
      return right.remainingPercent - left.remainingPercent;
    }
    const leftReset = left.resetAtMs ?? Number.POSITIVE_INFINITY;
    const rightReset = right.resetAtMs ?? Number.POSITIVE_INFINITY;
    return leftReset - rightReset;
  });
  const best = ranked[0]!;
  return {
    recommendedAccountKey: best.accountKey,
    recommendedLabel: best.label,
    recommendedRemainingPercent: Math.round(best.remainingPercent),
    coolingDownCount,
    failoverNeeded: coolingDownCount > 0 && best.remainingPercent > 2,
  };
}

export function formatShortDurationHoursMinutes(durationMs: number): string {
  const totalMinutes = Math.max(1, Math.round(durationMs / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}
