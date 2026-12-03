import { describe, expect, it } from "vite-plus/test";
import type {
  GitHubContributionCalendar,
  GitHubDashboardRepository,
  GitHubRepositoryActivity,
} from "@t3tools/contracts";
import {
  computeCalendarStats,
  defaultGitHubDashboardLayout,
  derivePublicYearCommits,
  normalizeGitHubDashboardLayout,
  parsePublicContributionCalendar,
  sortGitHubRepositories,
} from "./githubDashboardModel";

describe("githubDashboardModel", () => {
  it("seeds pinned repositories into default layout and migrates legacy single-repo widgets", () => {
    const seeded = defaultGitHubDashboardLayout("42", [10, 20, 10]);
    expect(seeded.widgets.map((widget) => widget.kind)).toEqual([
      "PROFILE",
      "COMMITS",
      "CALENDAR",
      "PINNED_REPOSITORIES",
      "ACTIVITY",
    ]);
    expect(seeded.widgets[3]?.repositoryIds).toEqual([10, 20]);

    const migrated = normalizeGitHubDashboardLayout(
      {
        ownerId: "42",
        widgets: [
          { kind: "PROFILE" },
          { kind: "REPOSITORY", repositoryId: 100 },
          { kind: "REPOSITORY", repositoryId: 200 },
          { kind: "CALENDAR", calendarScale: 3.5 },
        ],
      },
      "42",
    );
    expect(migrated.widgets.map((widget) => widget.kind)).toEqual([
      "PROFILE",
      "PINNED_REPOSITORIES",
      "CALENDAR",
    ]);
    expect(migrated.widgets[1]?.repositoryIds).toEqual([100, 200]);
    expect(migrated.widgets[2]?.calendarScale).toBe(1.6);

    // Account boundary rejects mismatched owner layouts.
    const switched = normalizeGitHubDashboardLayout(migrated, "99", [55]);
    expect(switched.ownerId).toBe("99");
    expect(switched.widgets[3]?.repositoryIds).toEqual([55]);
  });

  it("computes rolling streaks, best day, busiest weekday average, and monthly totals", () => {
    const calendar: GitHubContributionCalendar = {
      totalContributions: 16,
      weeks: [
        {
          contributionDays: [
            { date: "2026-11-29", contributionCount: 2, contributionLevel: "FIRST_QUARTILE" },
            { date: "2026-11-30", contributionCount: 6, contributionLevel: "FOURTH_QUARTILE" },
            { date: "2026-12-01", contributionCount: 4, contributionLevel: "THIRD_QUARTILE" },
            { date: "2026-12-02", contributionCount: 4, contributionLevel: "THIRD_QUARTILE" },
            { date: "2026-12-03", contributionCount: 0, contributionLevel: "NONE" },
          ],
        },
      ],
    };
    const stats = computeCalendarStats(calendar, "2026-12-03");
    expect(stats).not.toBeNull();
    expect(stats?.total).toBe(16);
    expect(stats?.activeDays).toBe(4);
    expect(stats?.longestStreak).toBe(4);
    // Today (Dec 3) has 0 so far, so streak from Dec 2 remains 4.
    expect(stats?.currentStreak).toBe(4);
    expect(stats?.bestDay?.date).toBe("2026-11-30");
    expect(stats?.busiestWeekday).toBe(0); // Monday Nov 30 had 6 contributions.
    expect(stats?.monthly).toEqual([
      { key: "2026-11", monthNumber: 11, count: 8 },
      { key: "2026-12", monthNumber: 12, count: 8 },
    ]);
  });

  it("sorts repositories by stars, updated timestamp, and yearly commit counts", () => {
    const repos: ReadonlyArray<GitHubDashboardRepository> = [
      {
        id: 1,
        fullName: "ryuta/alpha",
        isPrivate: false,
        htmlUrl: "https://github.com/ryuta/alpha",
        description: null,
        stars: 5,
        updatedAt: "2026-12-01T00:00:00Z",
        pushedAt: "2026-12-01T00:00:00Z",
        language: "TypeScript",
      },
      {
        id: 2,
        fullName: "ryuta/beta",
        isPrivate: false,
        htmlUrl: "https://github.com/ryuta/beta",
        description: null,
        stars: 20,
        updatedAt: "2026-11-15T00:00:00Z",
        pushedAt: "2026-12-02T00:00:00Z",
        language: "Kotlin",
      },
    ];
    const activity: GitHubRepositoryActivity = {
      counts: {
        "ryuta/alpha": { commits: 30, contributions: 32 },
        "ryuta/beta": { commits: 5, contributions: 12 },
      },
      complete: true,
    };

    expect(sortGitHubRepositories(repos, "stars", activity).map((r) => r.fullName)).toEqual([
      "ryuta/beta",
      "ryuta/alpha",
    ]);
    expect(sortGitHubRepositories(repos, "updated", activity).map((r) => r.fullName)).toEqual([
      "ryuta/alpha",
      "ryuta/beta",
    ]);
    expect(sortGitHubRepositories(repos, "commits", activity).map((r) => r.fullName)).toEqual([
      "ryuta/alpha",
      "ryuta/beta",
    ]);
  });

  it("parses exact tooltip counts and windows without fabricating level multiples", () => {
    const htmlWithTooltips = `
      <h2>1,240 contributions in the last year</h2>
      <table>
        <td data-date="2026-11-29" id="d1" data-level="1"></td>
        <td id="d2" data-level="2" data-date="2026-11-30"></td>
        <td data-level="3" data-date="2026-12-01" id="d3"></td>
        <td data-date="2026-12-03" id="d4" data-level="1"></td>
        <td data-date="2026-12-02" id="d5" data-level="0"></td>
      </table>
      <tool-tip for="d1">3 contributions on Nov 29.</tool-tip>
      <tool-tip for="d2">5 contributions on Nov 30.</tool-tip>
      <tool-tip for="d3">11 contributions on Dec 1.</tool-tip>
      <tool-tip for="d4">1 contribution on Dec 3.</tool-tip>
      <tool-tip for="d5">No contributions on Dec 2.</tool-tip>
    `;
    const nowMs = Date.UTC(2026, 11, 3, 15, 0, 0);
    const parsed = parsePublicContributionCalendar(htmlWithTooltips, nowMs, "UTC");
    expect(parsed).not.toBeNull();
    expect(parsed?.hasExactCounts).toBe(true);
    expect(parsed?.calendar.totalContributions).toBe(1240);
    expect(parsed?.todayContributions).toBe(1);
    // Week starts Monday 2026-11-30 (excludes Sunday 2026-11-29): 5 + 11 + 0 + 1 = 17.
    expect(parsed?.weekContributions).toBe(17);
    // Month starts 2026-12-01: 11 + 0 + 1 = 12.
    expect(parsed?.monthContributions).toBe(12);

    const htmlWithoutTooltips = `
      <td data-date="2026-12-01" data-level="4"></td>
      <td data-date="2026-12-02" data-level="0"></td>
    `;
    const parsedNoTips = parsePublicContributionCalendar(htmlWithoutTooltips, nowMs, "UTC");
    expect(parsedNoTips).not.toBeNull();
    expect(parsedNoTips?.hasExactCounts).toBe(false);
    expect(parsedNoTips?.todayContributions).toBeNull();
    expect(parsedNoTips?.weekContributions).toBeNull();
    expect(parsedNoTips?.monthContributions).toBeNull();
    // Never fabricates level * 2 = 8.
    expect(parsedNoTips?.calendar.weeks[0]?.contributionDays[0]?.contributionCount).toBe(0);
  });

  it("derives yearly public commits from search or non-negative calendar remainder", () => {
    expect(
      derivePublicYearCommits({
        searchedYearCommits: 420,
        totalContributions: 1000,
        yearPullRequests: 20,
        yearIssues: 10,
        yearReviews: 5,
      }),
    ).toBe(420);
    expect(
      derivePublicYearCommits({
        searchedYearCommits: null,
        totalContributions: 500,
        yearPullRequests: 30,
        yearIssues: 15,
        yearReviews: 5,
      }),
    ).toBe(450);
    expect(
      derivePublicYearCommits({
        searchedYearCommits: null,
        totalContributions: 500,
        yearPullRequests: 30,
        yearIssues: null,
        yearReviews: 5,
      }),
    ).toBeNull();
  });
});
