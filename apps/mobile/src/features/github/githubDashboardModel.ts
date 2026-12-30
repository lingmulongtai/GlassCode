import type {
  GitHubContributionCalendar,
  GitHubContributionDay,
  GitHubContributionLevel,
  GitHubDashboardRepository,
  GitHubRepositoryActivity,
} from "@t3tools/contracts/githubDashboard";
import * as DateTime from "effect/DateTime";

export const GITHUB_WIDGET_KINDS = [
  "PROFILE",
  "COMMITS",
  "CALENDAR",
  "PINNED_REPOSITORIES",
  "ACTIVITY",
  "STATS",
  "ACHIEVEMENTS",
  "STACK",
  "PORTRAIT",
  "REPOSITORY",
] as const;

export type GitHubWidgetKind = (typeof GITHUB_WIDGET_KINDS)[number];
export type GitHubWidgetSize = "SMALL" | "MEDIUM" | "LARGE";
export type GitHubRepositorySort =
  | "updated"
  | "pushed"
  | "stars"
  | "name"
  | "commits"
  | "contributions";

export interface GitHubWidget {
  readonly kind: GitHubWidgetKind;
  readonly repositoryId?: number | null;
  readonly size: GitHubWidgetSize;
  readonly calendarScale?: number | null;
  readonly repositoryIds: ReadonlyArray<number>;
}

export interface GitHubDashboardLayout {
  readonly ownerId: string;
  readonly widgets: ReadonlyArray<GitHubWidget>;
}

export interface StoredGitHubDashboardWidget {
  readonly kind: string;
  readonly repositoryId?: number | null;
  readonly size?: string;
  readonly calendarScale?: number | null;
  readonly repositoryIds?: ReadonlyArray<number>;
}

export interface StoredGitHubDashboardLayout {
  readonly ownerId: string;
  readonly widgets: ReadonlyArray<StoredGitHubDashboardWidget>;
}

const MS_PER_DAY = 86_400_000;
const CALENDAR_MIN_SCALE = 0.42;
const CALENDAR_MAX_SCALE = 1.6;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function resolveGitHubDashboardBottomPadding(input: {
  readonly platform: string;
  readonly bottomInset: number;
  readonly usesSidebarSections: boolean;
  readonly deviceType: string;
  readonly compactTabs: boolean;
  readonly androidFloatingTabs: boolean;
  readonly workspaceBottomClearance: number | null | undefined;
}): number {
  const safeBottom = Math.max(input.bottomInset, 18);
  if (input.usesSidebarSections && input.platform === "ios") {
    return safeBottom + 24;
  }
  const hasFloatingBottomBar =
    input.deviceType === "pad" ||
    input.compactTabs ||
    (input.platform === "android" && input.androidFloatingTabs && !input.usesSidebarSections);
  const basePadding = safeBottom + (hasFloatingBottomBar ? 96 : 24);
  return Math.max(basePadding, input.workspaceBottomClearance ?? 0);
}

export function githubWidgetKey(widget: Pick<GitHubWidget, "kind" | "repositoryId">): string {
  return widget.kind === "REPOSITORY" ? `repo:${widget.repositoryId ?? 0}` : widget.kind;
}

export function effectiveCalendarScale(
  widget: Pick<GitHubWidget, "calendarScale" | "size">,
): number {
  if (typeof widget.calendarScale === "number" && Number.isFinite(widget.calendarScale)) {
    return Math.min(CALENDAR_MAX_SCALE, Math.max(CALENDAR_MIN_SCALE, widget.calendarScale));
  }
  switch (widget.size) {
    case "SMALL":
      return 0.83;
    case "LARGE":
      return 1.33;
    default:
      return 1;
  }
}

export function defaultGitHubDashboardLayout(
  ownerId: string,
  pinnedRepositoryIds: ReadonlyArray<number> = [],
): GitHubDashboardLayout {
  const uniquePins = [...new Set(pinnedRepositoryIds.filter((id) => id > 0))].slice(0, 40);
  return {
    ownerId,
    widgets: [
      { kind: "PROFILE", size: "MEDIUM", repositoryIds: [] },
      { kind: "COMMITS", size: "MEDIUM", repositoryIds: [] },
      { kind: "CALENDAR", size: "MEDIUM", repositoryIds: [] },
      ...(uniquePins.length > 0
        ? [
            {
              kind: "PINNED_REPOSITORIES" as const,
              size: "MEDIUM" as const,
              repositoryIds: uniquePins,
            },
          ]
        : []),
      { kind: "ACTIVITY", size: "MEDIUM", repositoryIds: [] },
    ],
  };
}

function isGitHubWidgetKind(value: string): value is GitHubWidgetKind {
  return (GITHUB_WIDGET_KINDS as ReadonlyArray<string>).includes(value);
}

function normalizeWidgetSize(value: string | undefined): GitHubWidgetSize {
  return value === "SMALL" || value === "LARGE" ? value : "MEDIUM";
}

/** Migrate legacy single-repo widgets into one ordered PINNED_REPOSITORIES group and enforce bounds. */
export function normalizeGitHubDashboardLayout(
  layout: StoredGitHubDashboardLayout | GitHubDashboardLayout | undefined,
  ownerId: string,
  pinnedRepositoryIds: ReadonlyArray<number> = [],
): GitHubDashboardLayout {
  if (!ownerId || !layout || layout.ownerId !== ownerId) {
    return defaultGitHubDashboardLayout(ownerId, pinnedRepositoryIds);
  }
  const pinned: number[] = [];
  const seenPins = new Set<number>();
  for (const widget of layout.widgets) {
    if (
      widget.kind === "REPOSITORY" &&
      typeof widget.repositoryId === "number" &&
      widget.repositoryId > 0
    ) {
      if (!seenPins.has(widget.repositoryId)) {
        seenPins.add(widget.repositoryId);
        pinned.push(widget.repositoryId);
      }
    } else if (widget.kind === "PINNED_REPOSITORIES" && Array.isArray(widget.repositoryIds)) {
      for (const id of widget.repositoryIds) {
        if (typeof id === "number" && id > 0 && !seenPins.has(id)) {
          seenPins.add(id);
          pinned.push(id);
        }
      }
    }
    if (pinned.length >= 40) break;
  }

  const deduped: GitHubWidget[] = [];
  const seenKeys = new Set<string>();
  for (const raw of layout.widgets) {
    if (!isGitHubWidgetKind(raw.kind)) continue;
    if (
      raw.kind === "REPOSITORY" &&
      !(typeof raw.repositoryId === "number" && raw.repositoryId > 0)
    ) {
      continue;
    }
    if (raw.kind !== "REPOSITORY" && raw.repositoryId != null) {
      continue;
    }
    const kind: GitHubWidgetKind = raw.kind === "REPOSITORY" ? "PINNED_REPOSITORIES" : raw.kind;
    const candidate: GitHubWidget =
      kind === "CALENDAR"
        ? {
            kind,
            repositoryId: null,
            size: normalizeWidgetSize(raw.size),
            calendarScale:
              typeof raw.calendarScale === "number" && Number.isFinite(raw.calendarScale)
                ? Math.min(CALENDAR_MAX_SCALE, Math.max(CALENDAR_MIN_SCALE, raw.calendarScale))
                : null,
            repositoryIds: [],
          }
        : kind === "PINNED_REPOSITORIES"
          ? {
              kind,
              repositoryId: null,
              size: "MEDIUM",
              calendarScale: null,
              repositoryIds: pinned.slice(0, 40),
            }
          : {
              kind,
              repositoryId: null,
              size: "MEDIUM",
              calendarScale: null,
              repositoryIds: [],
            };
    const key = githubWidgetKey(candidate);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    deduped.push(candidate);
    if (deduped.length >= 40) break;
  }

  return {
    ownerId,
    widgets:
      deduped.length > 0
        ? deduped
        : defaultGitHubDashboardLayout(ownerId, pinnedRepositoryIds).widgets,
  };
}

export function parseIsoDateEpochDay(dateStr: string): number | null {
  const match = ISO_DATE_PATTERN.exec(dateStr);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const utcMs = Date.UTC(year, month - 1, day);
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(utcMs));
  if (parts.year !== year || parts.month !== month || parts.day !== day) return null;
  return Math.floor(utcMs / MS_PER_DAY);
}

/** ISO day of week 0 = Monday .. 6 = Sunday. */
export function isoWeekdayFromEpochDay(epochDay: number): number {
  return (((epochDay + 3) % 7) + 7) % 7;
}

/** Grid row 0 = Sunday .. 6 = Saturday matching GitHub's Sunday-first calendar rows. */
export function calendarRowFromEpochDay(epochDay: number): number {
  return (((epochDay + 4) % 7) + 7) % 7;
}

export function todayLocalIsoDate(nowMs = Date.now()): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(nowMs);
}

export interface GitHubCalendarMonthlyTotal {
  readonly key: string;
  readonly monthNumber: number;
  readonly count: number;
}

export interface GitHubCalendarStats {
  readonly total: number;
  readonly activeDays: number;
  readonly days: number;
  readonly bestDay: GitHubContributionDay | null;
  readonly longestStreak: number;
  readonly currentStreak: number;
  /** ISO weekday index 0 = Monday .. 6 = Sunday. */
  readonly busiestWeekday: number | null;
  readonly busiestWeekdayAverage: number | null;
  readonly monthly: ReadonlyArray<GitHubCalendarMonthlyTotal>;
}

export function computeCalendarStats(
  calendar: GitHubContributionCalendar | null | undefined,
  todayIso = todayLocalIsoDate(),
): GitHubCalendarStats | null {
  if (!calendar) return null;
  const todayEpoch = parseIsoDateEpochDay(todayIso);
  if (todayEpoch === null) return null;
  const minEpoch = todayEpoch - 364;

  const byEpoch = new Map<number, GitHubContributionDay>();
  for (const week of calendar.weeks) {
    for (const day of week.contributionDays) {
      const epoch = parseIsoDateEpochDay(day.date);
      if (epoch === null || epoch < minEpoch || epoch > todayEpoch) continue;
      if (!byEpoch.has(epoch)) {
        byEpoch.set(epoch, {
          ...day,
          contributionCount: Math.max(0, day.contributionCount),
        });
      }
    }
  }

  const dated = [...byEpoch.entries()].sort((left, right) => left[0] - right[0]);

  let total = 0;
  let activeDays = 0;
  let bestDay: GitHubContributionDay | null = null;
  let longestStreak = 0;
  let streak = 0;
  let prevEpoch: number | null = null;
  const weekdayTotals = [0, 0, 0, 0, 0, 0, 0];
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  const monthlyMap = new Map<string, GitHubCalendarMonthlyTotal>();

  for (const [epoch, day] of dated) {
    const count = day.contributionCount;
    total += count;
    if (count > 0) {
      activeDays++;
      streak = prevEpoch === epoch - 1 ? streak + 1 : 1;
      if (streak > longestStreak) longestStreak = streak;
    } else {
      streak = 0;
    }
    prevEpoch = epoch;
    if (!bestDay || count > bestDay.contributionCount) {
      bestDay = day;
    }
    const weekday = isoWeekdayFromEpochDay(epoch);
    weekdayTotals[weekday] = (weekdayTotals[weekday] ?? 0) + count;
    weekdayCounts[weekday] = (weekdayCounts[weekday] ?? 0) + 1;

    const monthKey = day.date.slice(0, 7);
    const monthNumber = Number(day.date.slice(5, 7));
    const existing = monthlyMap.get(monthKey);
    monthlyMap.set(monthKey, {
      key: monthKey,
      monthNumber,
      count: (existing?.count ?? 0) + count,
    });
  }

  // Zero so far today does not break yesterday's active streak.
  let probe = (byEpoch.get(todayEpoch)?.contributionCount ?? 0) > 0 ? todayEpoch : todayEpoch - 1;
  let currentStreak = 0;
  while ((byEpoch.get(probe)?.contributionCount ?? 0) > 0) {
    currentStreak++;
    probe--;
  }

  let busiestWeekday: number | null = null;
  let busiestWeekdayAverage: number | null = null;
  for (let weekday = 0; weekday < 7; weekday++) {
    const sum = weekdayTotals[weekday] ?? 0;
    const n = weekdayCounts[weekday] ?? 0;
    if (sum <= 0 || n <= 0) continue;
    const avg = sum / n;
    if (busiestWeekdayAverage === null || avg > busiestWeekdayAverage) {
      busiestWeekday = weekday;
      busiestWeekdayAverage = avg;
    }
  }

  const monthly = [...monthlyMap.values()].sort((a, b) => a.key.localeCompare(b.key));
  return {
    total,
    activeDays,
    days: dated.length,
    bestDay,
    longestStreak,
    currentStreak,
    busiestWeekday,
    busiestWeekdayAverage,
    monthly,
  };
}

export function repositoryActivityCounts(
  repo: GitHubDashboardRepository,
  activity: GitHubRepositoryActivity | null | undefined,
) {
  const direct = activity?.counts[repo.fullName];
  if (direct) return direct;
  if (activity?.complete && !repo.isPrivate) {
    return { commits: 0, contributions: 0 };
  }
  return null;
}

export function sortGitHubRepositories(
  repos: ReadonlyArray<GitHubDashboardRepository>,
  sort: GitHubRepositorySort,
  activity: GitHubRepositoryActivity | null | undefined,
): ReadonlyArray<GitHubDashboardRepository> {
  const byName = (a: GitHubDashboardRepository, b: GitHubDashboardRepository) =>
    a.fullName.toLowerCase().localeCompare(b.fullName.toLowerCase());
  const copy = [...repos];
  switch (sort) {
    case "updated":
      return copy.sort(
        (a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || byName(a, b),
      );
    case "pushed":
      return copy.sort(
        (a, b) => (b.pushedAt ?? "").localeCompare(a.pushedAt ?? "") || byName(a, b),
      );
    case "stars":
      return copy.sort((a, b) => b.stars - a.stars || byName(a, b));
    case "name":
      return copy.sort(byName);
    case "commits":
    case "contributions":
      return copy.sort((a, b) => {
        const ca = repositoryActivityCounts(a, activity);
        const cb = repositoryActivityCounts(b, activity);
        const va = (sort === "commits" ? ca?.commits : ca?.contributions) ?? -1;
        const vb = (sort === "commits" ? cb?.commits : cb?.contributions) ?? -1;
        return vb - va || byName(a, b);
      });
  }
}

export function mapContributionLevel(rawLevel: string): GitHubContributionLevel {
  switch (rawLevel) {
    case "1":
      return "FIRST_QUARTILE";
    case "2":
      return "SECOND_QUARTILE";
    case "3":
      return "THIRD_QUARTILE";
    case "4":
      return "FOURTH_QUARTILE";
    default:
      return "NONE";
  }
}

function validTimeZoneOrUtc(timeZone: string | undefined): string {
  if (!timeZone) return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

function zonedIsoDateParts(ms: number, rawTimeZone?: string) {
  const timeZone = validTimeZoneOrUtc(rawTimeZone);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ms);
  const partNum = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const year = partNum("year");
  const month = partNum("month");
  const day = partNum("day");
  return {
    iso: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    year,
    month,
    day,
  };
}

export function computePublicContributionWindows(nowMs: number, rawTimeZone?: string) {
  const today = zonedIsoDateParts(nowMs, rawTimeZone);
  const todayUtcMs = Date.UTC(today.year, today.month - 1, today.day);
  const epochDays = Math.floor(todayUtcMs / MS_PER_DAY);
  // 1970-01-01 was Thursday (ISO offset 3); Monday = 0 .. Sunday = 6.
  const isoMondayOffset = (((epochDays + 3) % 7) + 7) % 7;
  return {
    todayDate: today.iso,
    weekStartDate: new Date(todayUtcMs - isoMondayOffset * MS_PER_DAY).toISOString().slice(0, 10),
    monthStartDate: `${String(today.year).padStart(4, "0")}-${String(today.month).padStart(2, "0")}-01`,
    rollingStartDate: new Date(todayUtcMs - 364 * MS_PER_DAY).toISOString().slice(0, 10),
  };
}

export interface ParsedPublicContributionCalendar {
  readonly calendar: GitHubContributionCalendar;
  readonly hasExactCounts: boolean;
  readonly todayContributions: number | null;
  readonly weekContributions: number | null;
  readonly monthContributions: number | null;
}

export function parsePublicContributionCalendar(
  html: string,
  nowMs = Date.now(),
  timeZone?: string,
): ParsedPublicContributionCalendar | null {
  const tooltipCounts = new Map<string, number>();
  for (const tipMatch of html.matchAll(/<tool-tip\b([^>]*)>([\s\S]*?)<\/tool-tip>/gi)) {
    const attrs = tipMatch[1] ?? "";
    const forMatch = /\bfor="([^"]+)"/i.exec(attrs);
    if (!forMatch?.[1]) continue;
    const text = (tipMatch[2] ?? "").replace(/<[^>]+>/g, " ").trim();
    const numMatch = /^(\d[\d,]*)\s+contributions?\b/i.exec(text);
    if (numMatch?.[1]) {
      const parsed = Number(numMatch[1].replace(/,/g, ""));
      if (Number.isFinite(parsed)) {
        tooltipCounts.set(forMatch[1], Math.max(0, Math.floor(parsed)));
      }
      continue;
    }
    if (/^no\s+contributions?\b/i.test(text)) {
      tooltipCounts.set(forMatch[1], 0);
    }
  }

  const byDate = new Map<string, GitHubContributionDay>();
  let exactCountedDays = 0;
  let hasUnresolvedNonZero = false;
  for (const match of html.matchAll(/<td\b[^>]*>/gi)) {
    const tag = match[0];
    const dateMatch = /\bdata-date="(\d{4}-\d{2}-\d{2})"/i.exec(tag);
    const levelMatch = /\bdata-level="([0-4])"/i.exec(tag);
    if (!dateMatch?.[1] || !levelMatch?.[1]) continue;
    const date = dateMatch[1];
    const idMatch = /\bid="([^"]+)"/i.exec(tag);
    const tooltipCount = idMatch?.[1] !== undefined ? tooltipCounts.get(idMatch[1]) : undefined;
    let contributionCount = 0;
    if (tooltipCount !== undefined) {
      contributionCount = tooltipCount;
      exactCountedDays += 1;
    } else if (levelMatch[1] !== "0") {
      hasUnresolvedNonZero = true;
    }
    byDate.set(date, {
      date,
      contributionCount,
      contributionLevel: mapContributionLevel(levelMatch[1]),
    });
  }
  if (byDate.size === 0) return null;
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const weeks: Array<{ contributionDays: Array<GitHubContributionDay> }> = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push({ contributionDays: days.slice(i, i + 7) });
  }
  const headingMatch = /([\d,]+)\s+contributions?\s+in\s+the\s+last\s+year/i.exec(html);
  const parsedTotal = headingMatch?.[1]
    ? Number(headingMatch[1].replace(/,/g, ""))
    : days.reduce((acc, day) => acc + day.contributionCount, 0);
  const hasExactCounts = !hasUnresolvedNonZero && (exactCountedDays > 0 || days.length > 0);
  const { todayDate, weekStartDate, monthStartDate } = computePublicContributionWindows(
    nowMs,
    timeZone,
  );
  let todayContributions = 0;
  let weekContributions = 0;
  let monthContributions = 0;
  if (hasExactCounts) {
    for (const day of days) {
      if (day.date === todayDate) todayContributions += day.contributionCount;
      if (day.date >= weekStartDate && day.date <= todayDate) {
        weekContributions += day.contributionCount;
      }
      if (day.date >= monthStartDate && day.date <= todayDate) {
        monthContributions += day.contributionCount;
      }
    }
  }
  return {
    calendar: {
      totalContributions: Number.isFinite(parsedTotal) ? parsedTotal : 0,
      weeks,
    },
    hasExactCounts,
    todayContributions: hasExactCounts ? todayContributions : null,
    weekContributions: hasExactCounts ? weekContributions : null,
    monthContributions: hasExactCounts ? monthContributions : null,
  };
}

export function derivePublicYearCommits(args: {
  readonly searchedYearCommits: number | null;
  readonly totalContributions: number | null;
  readonly yearPullRequests: number | null;
  readonly yearIssues: number | null;
  readonly yearReviews: number | null;
}): number | null {
  if (args.searchedYearCommits !== null) return args.searchedYearCommits;
  if (
    args.totalContributions !== null &&
    args.yearPullRequests !== null &&
    args.yearIssues !== null &&
    args.yearReviews !== null
  ) {
    return Math.max(
      0,
      args.totalContributions - args.yearPullRequests - args.yearIssues - args.yearReviews,
    );
  }
  return null;
}
