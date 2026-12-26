import type {
  GitHubContributionCalendar,
  GitHubContributionLevel,
  GitHubContributionsSummary,
  GitHubRepositoryActivity,
  GitHubRepositoryCounts,
} from "@t3tools/contracts/githubDashboard";

const MS_PER_DAY = 86_400_000;

export const GITHUB_DASHBOARD_CONTRIBUTIONS_QUERY = `
query DashboardContributions($today: DateTime!, $week: DateTime!, $month: DateTime!, $year: DateTime!, $rolling: DateTime!, $end: DateTime!) {
  viewer {
    isDeveloperProgramMember
    pinnedItems(first: 6, types: REPOSITORY) {
      nodes {
        ... on Repository {
          databaseId
        }
      }
    }
    today: contributionsCollection(from: $today, to: $end) {
      totalCommitContributions
      restrictedContributionsCount
    }
    week: contributionsCollection(from: $week, to: $end) {
      totalCommitContributions
      restrictedContributionsCount
    }
    month: contributionsCollection(from: $month, to: $end) {
      totalCommitContributions
      restrictedContributionsCount
    }
    rolling: contributionsCollection(from: $rolling, to: $end) {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
    year: contributionsCollection(from: $year, to: $end) {
      totalCommitContributions
      totalIssueContributions
      totalPullRequestContributions
      totalPullRequestReviewContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}
`;

export const GITHUB_REPOSITORY_ACTIVITY_QUERY = `
query RepositoryActivity($year: DateTime!, $end: DateTime!) {
  viewer {
    year: contributionsCollection(from: $year, to: $end) {
      commits: commitContributionsByRepository(maxRepositories: 100) {
        repository { nameWithOwner }
        contributions(first: 100) {
          nodes { commitCount }
          pageInfo { hasNextPage }
        }
      }
      issues: issueContributionsByRepository(maxRepositories: 100) {
        repository { nameWithOwner }
        contributions(first: 1) { totalCount }
      }
      pulls: pullRequestContributionsByRepository(maxRepositories: 100) {
        repository { nameWithOwner }
        contributions(first: 1) { totalCount }
      }
      reviews: pullRequestReviewContributionsByRepository(maxRepositories: 100) {
        repository { nameWithOwner }
        contributions(first: 1) { totalCount }
      }
    }
  }
}
`;

export interface MobileGitHubDateWindows {
  readonly todayIso: string;
  readonly weekIso: string;
  readonly monthIso: string;
  readonly yearIso: string;
  readonly rollingIso: string;
  readonly endIso: string;
}

function validTimeZoneOrUtc(timeZone: string | undefined): string {
  if (!timeZone) return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

function localDateParts(ms: number, timeZone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = formatter.formatToParts(ms);
  const num = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    hour: num("hour"),
    minute: num("minute"),
    second: num("second"),
  };
}

function startOfZonedDayIso(year: number, month: number, day: number, timeZone: string): string {
  const targetUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  let guess = targetUtc;
  for (let attempt = 0; attempt < 2; attempt++) {
    const observed = localDateParts(guess, timeZone);
    const observedUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
    );
    const diff = observedUtc - targetUtc;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess).toISOString();
}

export function computeMobileGitHubDateWindows(
  nowMs: number,
  rawTimeZone?: string,
): MobileGitHubDateWindows {
  const timeZone = validTimeZoneOrUtc(rawTimeZone);
  const current = localDateParts(nowMs, timeZone);
  const todayUtcMs = Date.UTC(current.year, current.month - 1, current.day);
  const epochDays = Math.floor(todayUtcMs / MS_PER_DAY);
  const isoMondayOffset = (((epochDays + 3) % 7) + 7) % 7;
  const weekDate = new Date(todayUtcMs - isoMondayOffset * MS_PER_DAY);
  const rollingDate = new Date(todayUtcMs - 364 * MS_PER_DAY);

  return {
    todayIso: startOfZonedDayIso(current.year, current.month, current.day, timeZone),
    weekIso: startOfZonedDayIso(
      weekDate.getUTCFullYear(),
      weekDate.getUTCMonth() + 1,
      weekDate.getUTCDate(),
      timeZone,
    ),
    monthIso: startOfZonedDayIso(current.year, current.month, 1, timeZone),
    yearIso: startOfZonedDayIso(current.year, 1, 1, timeZone),
    rollingIso: startOfZonedDayIso(
      rollingDate.getUTCFullYear(),
      rollingDate.getUTCMonth() + 1,
      rollingDate.getUTCDate(),
      timeZone,
    ),
    endIso: new Date(nowMs).toISOString(),
  };
}

function normalizeLevel(raw: unknown): GitHubContributionLevel {
  switch (raw) {
    case "FIRST_QUARTILE":
    case "SECOND_QUARTILE":
    case "THIRD_QUARTILE":
    case "FOURTH_QUARTILE":
      return raw;
    default:
      return "NONE";
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function asNumberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.round(value))
    : null;
}

function sumCommitsWithRestricted(collectionRaw: unknown): number | null {
  const collection = asRecord(collectionRaw);
  if (!collection) return null;
  const commits = asNumberOrNull(collection.totalCommitContributions);
  const restricted = asNumberOrNull(collection.restrictedContributionsCount) ?? 0;
  if (commits === null) return restricted > 0 ? restricted : null;
  return commits + restricted;
}

function toContractCalendar(rawCalendar: unknown): GitHubContributionCalendar | null {
  const calendar = asRecord(rawCalendar);
  if (!calendar) return null;
  const rawWeeks = Array.isArray(calendar.weeks) ? calendar.weeks : [];
  return {
    totalContributions: asNumberOrNull(calendar.totalContributions) ?? 0,
    weeks: rawWeeks.map((rawWeek) => {
      const week = asRecord(rawWeek);
      const rawDays = Array.isArray(week?.contributionDays) ? week.contributionDays : [];
      return {
        contributionDays: rawDays.flatMap((rawDay) => {
          const day = asRecord(rawDay);
          if (!day || typeof day.date !== "string") return [];
          return [
            {
              date: day.date,
              contributionCount: asNumberOrNull(day.contributionCount) ?? 0,
              contributionLevel: normalizeLevel(day.contributionLevel),
            },
          ];
        }),
      };
    }),
  };
}

export interface ParsedMobileGraphQlContributions {
  readonly isDeveloperProgramMember: boolean;
  readonly pinnedRepositoryIds: ReadonlyArray<number>;
  readonly summary: GitHubContributionsSummary;
}

export function parseAuthenticatedGraphQlContributions(
  rawPayload: unknown,
): ParsedMobileGraphQlContributions | null {
  const payload = asRecord(rawPayload);
  const data = asRecord(payload?.data);
  const viewer = asRecord(data?.viewer);
  if (!viewer) return null;

  const partial = Array.isArray(payload?.errors) && payload.errors.length > 0;
  const pinnedItems = asRecord(viewer.pinnedItems);
  const pinnedNodes = Array.isArray(pinnedItems?.nodes) ? pinnedItems.nodes : [];
  const pinnedRepositoryIds = pinnedNodes
    .map((node) => asNumberOrNull(asRecord(node)?.databaseId))
    .filter((id): id is number => id !== null && id > 0);

  const year = asRecord(viewer.year);
  const restricted = asNumberOrNull(year?.restrictedContributionsCount);

  return {
    isDeveloperProgramMember: viewer.isDeveloperProgramMember === true,
    pinnedRepositoryIds,
    summary: {
      todayCommits: sumCommitsWithRestricted(viewer.today),
      weekCommits: sumCommitsWithRestricted(viewer.week),
      monthCommits: sumCommitsWithRestricted(viewer.month),
      yearCommits: sumCommitsWithRestricted(year),
      yearIssues: asNumberOrNull(year?.totalIssueContributions),
      yearPullRequests: asNumberOrNull(year?.totalPullRequestContributions),
      yearReviews: asNumberOrNull(year?.totalPullRequestReviewContributions),
      restrictedContributionsCount: restricted,
      rollingCalendar: toContractCalendar(asRecord(viewer.rolling)?.contributionCalendar),
      yearCalendar: toContractCalendar(year?.contributionCalendar),
      partial,
      includesPrivateContributions: true,
    },
  };
}

export function parseAuthenticatedGraphQlRepositoryActivity(
  rawPayload: unknown,
): GitHubRepositoryActivity | null {
  const payload = asRecord(rawPayload);
  const data = asRecord(payload?.data);
  const viewer = asRecord(data?.viewer);
  const year = asRecord(viewer?.year);
  if (!year) return null;

  const commitsList = Array.isArray(year.commits) ? year.commits : null;
  const issuesList = Array.isArray(year.issues) ? year.issues : null;
  const pullsList = Array.isArray(year.pulls) ? year.pulls : null;
  const reviewsList = Array.isArray(year.reviews) ? year.reviews : null;
  if (!commitsList || !issuesList || !pullsList || !reviewsList) return null;

  const partial = Array.isArray(payload?.errors) && payload.errors.length > 0;
  const commitMap = new Map<string, { commits: number; hasNextPage: boolean }>();
  for (const rawEntry of commitsList) {
    const entry = asRecord(rawEntry);
    const repoName = asRecord(entry?.repository)?.nameWithOwner;
    const contributions = asRecord(entry?.contributions);
    if (typeof repoName !== "string" || !contributions) continue;
    const nodes = Array.isArray(contributions.nodes) ? contributions.nodes : [];
    const totalCommits = nodes.reduce(
      (sum, node) => sum + (asNumberOrNull(asRecord(node)?.commitCount) ?? 0),
      0,
    );
    const hasNextPage = asRecord(contributions.pageInfo)?.hasNextPage === true;
    commitMap.set(repoName, { commits: totalCommits, hasNextPage });
  }

  const readTotalCountMap = (entries: ReadonlyArray<unknown>) => {
    const map = new Map<string, number>();
    for (const rawEntry of entries) {
      const entry = asRecord(rawEntry);
      const repoName = asRecord(entry?.repository)?.nameWithOwner;
      const totalCount = asNumberOrNull(asRecord(entry?.contributions)?.totalCount);
      if (typeof repoName === "string" && totalCount !== null) {
        map.set(repoName, totalCount);
      }
    }
    return map;
  };

  const issueMap = readTotalCountMap(issuesList);
  const pullMap = readTotalCountMap(pullsList);
  const reviewMap = readTotalCountMap(reviewsList);

  const names = new Set([
    ...commitMap.keys(),
    ...issueMap.keys(),
    ...pullMap.keys(),
    ...reviewMap.keys(),
  ]);
  const counts: Record<string, GitHubRepositoryCounts> = {};
  let anyCommitNextPage = false;
  for (const name of names) {
    const commitEntry = commitMap.get(name);
    if (commitEntry?.hasNextPage) anyCommitNextPage = true;
    const commits = commitEntry?.commits ?? 0;
    const issues = issueMap.get(name) ?? 0;
    const pulls = pullMap.get(name) ?? 0;
    const reviews = reviewMap.get(name) ?? 0;
    counts[name] = {
      commits,
      contributions: commits + issues + pulls + reviews,
    };
  }

  return {
    counts,
    complete:
      !partial &&
      commitsList.length < 100 &&
      issuesList.length < 100 &&
      pullsList.length < 100 &&
      reviewsList.length < 100 &&
      !anyCommitNextPage,
  };
}
