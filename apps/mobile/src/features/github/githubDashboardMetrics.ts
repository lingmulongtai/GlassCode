import type {
  GitHubContributionCalendar,
  GitHubContributionDay,
} from "@t3tools/contracts/githubDashboard";

import {
  parseIsoDateEpochDay,
  todayLocalIsoDate,
  type GitHubCalendarMonthlyTotal,
} from "./githubDashboardModel";

export interface GitHubContributionPace {
  readonly recent7d: number;
  readonly previous7d: number;
  readonly delta7dCount: number;
  readonly delta7dPercent: number | null;
  readonly recent30d: number;
  readonly previous30d: number | null;
  readonly delta30dCount: number | null;
  readonly delta30dPercent: number | null;
  readonly dailyAverage30d: number;
}

export interface GitHubPaceDeltaSummary {
  readonly window: "7d" | "30d";
  readonly direction: "up" | "down" | "flat";
  /** Signed formatted percentage (e.g. "+24%") or signed count when baseline was 0 (e.g. "+12"). */
  readonly formattedDelta: string;
}

/**
 * Derives real recent 7-day and 30-day contribution pace strictly from calendar day counts.
 * Returns null when the calendar is missing, spans fewer than 14 days, or lacks exact per-day counts.
 */
export function computeContributionPace(
  calendar: GitHubContributionCalendar | null | undefined,
  todayIso = todayLocalIsoDate(),
): GitHubContributionPace | null {
  if (!calendar || calendar.weeks.length === 0) return null;
  const todayEpoch = parseIsoDateEpochDay(todayIso);
  if (todayEpoch === null) return null;

  const byEpoch = new Map<number, GitHubContributionDay>();
  let minEpoch = Number.POSITIVE_INFINITY;
  let maxEpoch = Number.NEGATIVE_INFINITY;
  let totalDayCounts = 0;
  let hasColoredLevel = false;

  for (const week of calendar.weeks) {
    for (const day of week.contributionDays) {
      const epoch = parseIsoDateEpochDay(day.date);
      if (epoch === null || epoch > todayEpoch) continue;
      const count = Math.max(0, day.contributionCount);
      if (!byEpoch.has(epoch)) {
        byEpoch.set(epoch, { ...day, contributionCount: count });
        if (epoch < minEpoch) minEpoch = epoch;
        if (epoch > maxEpoch) maxEpoch = epoch;
        totalDayCounts += count;
        if (day.contributionLevel !== "NONE") hasColoredLevel = true;
      }
    }
  }

  if (byEpoch.size === 0 || !Number.isFinite(minEpoch) || !Number.isFinite(maxEpoch)) {
    return null;
  }

  // Public HTML fallback without tooltips leaves every day count at 0 despite non-empty levels.
  if (totalDayCounts === 0 && (calendar.totalContributions > 0 || hasColoredLevel)) {
    return null;
  }

  const endEpoch = todayEpoch - maxEpoch <= 2 ? todayEpoch : maxEpoch;
  if (endEpoch - minEpoch < 13) return null;

  const sumRange = (fromEpoch: number, toEpoch: number): number => {
    let total = 0;
    for (let e = fromEpoch; e <= toEpoch; e += 1) {
      total += byEpoch.get(e)?.contributionCount ?? 0;
    }
    return total;
  };

  const recent7d = sumRange(endEpoch - 6, endEpoch);
  const previous7d = sumRange(endEpoch - 13, endEpoch - 7);
  const delta7dCount = recent7d - previous7d;
  const delta7dPercent =
    previous7d > 0 ? Math.round(((recent7d - previous7d) / previous7d) * 100) : null;

  const spanDays = endEpoch - minEpoch + 1;
  const daysFor30d = Math.min(30, spanDays);
  const recent30d = sumRange(endEpoch - daysFor30d + 1, endEpoch);
  const dailyAverage30d = recent30d / Math.max(1, daysFor30d);

  let previous30d: number | null = null;
  let delta30dCount: number | null = null;
  let delta30dPercent: number | null = null;
  if (spanDays >= 60) {
    previous30d = sumRange(endEpoch - 59, endEpoch - 30);
    delta30dCount = recent30d - previous30d;
    delta30dPercent =
      previous30d > 0 ? Math.round(((recent30d - previous30d) / previous30d) * 100) : null;
  }

  return {
    recent7d,
    previous7d,
    delta7dCount,
    delta7dPercent,
    recent30d,
    previous30d,
    delta30dCount,
    delta30dPercent,
    dailyAverage30d,
  };
}

export function selectPrimaryPaceDelta(
  pace: GitHubContributionPace | null,
): GitHubPaceDeltaSummary | null {
  if (!pace) return null;
  if (pace.delta7dPercent !== null) {
    const pct = pace.delta7dPercent;
    return {
      window: "7d",
      direction: pct > 0 ? "up" : pct < 0 ? "down" : "flat",
      formattedDelta: `${pct > 0 ? "+" : ""}${pct}%`,
    };
  }
  if (pace.delta30dPercent !== null) {
    const pct = pace.delta30dPercent;
    return {
      window: "30d",
      direction: pct > 0 ? "up" : pct < 0 ? "down" : "flat",
      formattedDelta: `${pct > 0 ? "+" : ""}${pct}%`,
    };
  }
  if (pace.recent7d > 0 && pace.previous7d === 0) {
    return {
      window: "7d",
      direction: "up",
      formattedDelta: `+${pace.recent7d.toLocaleString()}`,
    };
  }
  return null;
}

export interface GitHubMonthlyBarItem {
  readonly key: string;
  readonly monthNumber: number;
  readonly count: number;
  readonly heightRatio: number;
  readonly isPeak: boolean;
  readonly isCurrent: boolean;
}

export interface GitHubMonthlyBarSummary {
  readonly items: ReadonlyArray<GitHubMonthlyBarItem>;
  readonly peakCount: number;
  readonly peakKey: string | null;
}

export function buildMonthlyBarModels(
  monthly: ReadonlyArray<GitHubCalendarMonthlyTotal>,
  maxBars = 12,
): GitHubMonthlyBarSummary {
  const sliced = monthly.slice(-maxBars);
  if (sliced.length === 0) {
    return { items: [], peakCount: 0, peakKey: null };
  }
  let peakCount = 0;
  let peakKey: string | null = null;
  for (const month of sliced) {
    if (month.count > 0 && month.count >= peakCount) {
      peakCount = month.count;
      peakKey = month.key;
    }
  }
  const currentKey = sliced[sliced.length - 1]?.key ?? null;
  const items: GitHubMonthlyBarItem[] = sliced.map((month) => ({
    key: month.key,
    monthNumber: month.monthNumber,
    count: month.count,
    heightRatio: peakCount > 0 && month.count > 0 ? Math.max(0.12, month.count / peakCount) : 0.04,
    isPeak: peakKey !== null && month.key === peakKey,
    isCurrent: currentKey !== null && month.key === currentKey,
  }));
  return { items, peakCount, peakKey };
}

export function clampMonthlyPillLeft(
  barCenterX: number,
  pillWidth: number,
  chartWidth: number,
  margin = 4,
): number {
  const safeChartWidth = Math.max(0, chartWidth);
  const safePillWidth = Math.max(0, pillWidth);
  const maxLeft = Math.max(margin, safeChartWidth - safePillWidth - margin);
  const centered = barCenterX - safePillWidth / 2;
  return Math.min(maxLeft, Math.max(margin, centered));
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_MONTH_RE = /^(\d{4})-(\d{2})$/;

/** Formats an ISO calendar date (`YYYY-MM-DD`) in UTC so local time zones never shift the day. */
export function formatContributionDate(isoDate: string, locale: string): string {
  const match = ISO_DATE_RE.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day, 12);
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(utcMs));
  } catch {
    return isoDate;
  }
}

export function formatMonthKeyLabel(
  monthKey: string,
  locale: string,
  style: "short" | "full",
): string {
  const match = ISO_MONTH_RE.exec(monthKey);
  if (!match) return monthKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return monthKey;
  const utcMs = Date.UTC(year, month - 1, 15, 12);
  try {
    return new Intl.DateTimeFormat(
      locale,
      style === "short"
        ? { month: "short", timeZone: "UTC" }
        : { month: "long", year: "numeric", timeZone: "UTC" },
    ).format(new Date(utcMs));
  } catch {
    return monthKey;
  }
}
