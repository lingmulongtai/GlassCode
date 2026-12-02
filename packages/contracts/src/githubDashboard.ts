import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const GitHubContributionLevel = Schema.Literals([
  "NONE",
  "FIRST_QUARTILE",
  "SECOND_QUARTILE",
  "THIRD_QUARTILE",
  "FOURTH_QUARTILE",
]);
export type GitHubContributionLevel = typeof GitHubContributionLevel.Type;

export const GitHubContributionDay = Schema.Struct({
  date: Schema.String,
  contributionCount: NonNegativeInt,
  contributionLevel: GitHubContributionLevel,
});
export type GitHubContributionDay = typeof GitHubContributionDay.Type;

export const GitHubContributionWeek = Schema.Struct({
  contributionDays: Schema.Array(GitHubContributionDay),
});
export type GitHubContributionWeek = typeof GitHubContributionWeek.Type;

export const GitHubContributionCalendar = Schema.Struct({
  totalContributions: NonNegativeInt,
  weeks: Schema.Array(GitHubContributionWeek),
});
export type GitHubContributionCalendar = typeof GitHubContributionCalendar.Type;

export const GitHubContributionsSummary = Schema.Struct({
  todayCommits: Schema.NullOr(NonNegativeInt),
  weekCommits: Schema.NullOr(NonNegativeInt),
  monthCommits: Schema.NullOr(NonNegativeInt),
  yearCommits: Schema.NullOr(NonNegativeInt),
  yearIssues: Schema.NullOr(NonNegativeInt),
  yearPullRequests: Schema.NullOr(NonNegativeInt),
  yearReviews: Schema.NullOr(NonNegativeInt),
  restrictedContributionsCount: Schema.NullOr(NonNegativeInt),
  rollingCalendar: Schema.NullOr(GitHubContributionCalendar),
  yearCalendar: Schema.NullOr(GitHubContributionCalendar),
  partial: Schema.Boolean,
  includesPrivateContributions: Schema.Boolean,
});
export type GitHubContributionsSummary = typeof GitHubContributionsSummary.Type;

export const GitHubDashboardProfile = Schema.Struct({
  id: Schema.NullOr(Schema.Number),
  login: TrimmedNonEmptyString,
  name: Schema.NullOr(Schema.String),
  publicRepos: NonNegativeInt,
  avatarUrl: Schema.NullOr(Schema.String),
  bio: Schema.NullOr(Schema.String),
  location: Schema.NullOr(Schema.String),
  email: Schema.NullOr(Schema.String),
  followers: NonNegativeInt,
  following: NonNegativeInt,
  isDeveloperProgramMember: Schema.Boolean,
});
export type GitHubDashboardProfile = typeof GitHubDashboardProfile.Type;

export const GitHubDashboardRepository = Schema.Struct({
  id: Schema.Number,
  fullName: TrimmedNonEmptyString,
  isPrivate: Schema.Boolean,
  htmlUrl: TrimmedNonEmptyString,
  description: Schema.NullOr(Schema.String),
  stars: NonNegativeInt,
  updatedAt: Schema.NullOr(Schema.String),
  pushedAt: Schema.NullOr(Schema.String),
  language: Schema.NullOr(Schema.String),
});
export type GitHubDashboardRepository = typeof GitHubDashboardRepository.Type;

export const GitHubPublicBadge = Schema.Struct({
  slug: TrimmedNonEmptyString,
  tier: Schema.Int,
  imageUrl: TrimmedNonEmptyString,
});
export type GitHubPublicBadge = typeof GitHubPublicBadge.Type;

export const GitHubProfileExtras = Schema.Struct({
  badges: Schema.Array(GitHubPublicBadge),
  badgesAvailable: Schema.Boolean,
  stack: Schema.Array(TrimmedNonEmptyString),
  learning: Schema.Array(TrimmedNonEmptyString),
  mergedPullRequests: Schema.NullOr(NonNegativeInt),
});
export type GitHubProfileExtras = typeof GitHubProfileExtras.Type;

export const GitHubRepositoryCounts = Schema.Struct({
  commits: Schema.NullOr(NonNegativeInt),
  contributions: Schema.NullOr(NonNegativeInt),
});
export type GitHubRepositoryCounts = typeof GitHubRepositoryCounts.Type;

export const GitHubRepositoryActivity = Schema.Struct({
  counts: Schema.Record(Schema.String, GitHubRepositoryCounts),
  complete: Schema.Boolean,
});
export type GitHubRepositoryActivity = typeof GitHubRepositoryActivity.Type;

export const GitHubDashboardStatus = Schema.Literals([
  "authenticated",
  "unauthenticated",
  "unavailable",
]);
export type GitHubDashboardStatus = typeof GitHubDashboardStatus.Type;

export const GitHubDashboardInput = Schema.Struct({
  host: Schema.optional(TrimmedNonEmptyString),
  timeZone: Schema.optional(TrimmedNonEmptyString),
  refresh: Schema.optional(Schema.Boolean),
});
export type GitHubDashboardInput = typeof GitHubDashboardInput.Type;

export const GitHubDashboardResult = Schema.Struct({
  status: GitHubDashboardStatus,
  host: TrimmedNonEmptyString,
  detail: Schema.NullOr(Schema.String),
  profile: Schema.NullOr(GitHubDashboardProfile),
  pinnedRepositoryIds: Schema.Array(Schema.Number),
  repositories: Schema.Array(GitHubDashboardRepository),
  repositoriesComplete: Schema.Boolean,
  starred: Schema.NullOr(Schema.Array(GitHubDashboardRepository)),
  starredComplete: Schema.Boolean,
  contributions: Schema.NullOr(GitHubContributionsSummary),
  repositoryActivity: Schema.NullOr(GitHubRepositoryActivity),
  profileExtras: Schema.NullOr(GitHubProfileExtras),
});
export type GitHubDashboardResult = typeof GitHubDashboardResult.Type;
