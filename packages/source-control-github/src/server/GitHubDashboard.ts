import {
  type GitHubContributionCalendar,
  type GitHubContributionLevel,
  type GitHubContributionsSummary,
  type GitHubDashboardInput,
  type GitHubDashboardProfile,
  type GitHubDashboardRepository,
  type GitHubDashboardResult,
  type GitHubProfileExtras,
  type GitHubRepositoryActivity,
  type GitHubRepositoryCounts,
} from "@t3tools/contracts/githubDashboard";
import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import {
  isGitHubRepositoryUrl,
  isValidGitHubLogin,
  parseGitHubBadges,
  parseGitHubStack,
} from "@t3tools/shared/githubProfileParsers";
import { normalizeHost } from "@t3tools/source-control-core/server/pullRequestUtils";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as GitHubRequestPolicy from "./GitHubRequestPolicy.ts";
import * as GitHubRest from "./GitHubRest.ts";

const DEFAULT_HOST = "github.com";
const CACHE_TTL_MS = Duration.toMillis(Duration.minutes(2));
const MAX_CACHE_ENTRIES = 8;
const MAX_REPO_PAGES = 5;
const MAX_GRAPHQL_BYTES = 4 * 1024 * 1024;
const MAX_PUBLIC_HTML_BYTES = 1024 * 1024;
const PUBLIC_HTML_TIMEOUT = Duration.seconds(10);

const GITHUB_DASHBOARD_CONTRIBUTIONS_QUERY = `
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
    today: contributionsCollection(from: $today, to: $end) { totalCommitContributions }
    week: contributionsCollection(from: $week, to: $end) { totalCommitContributions }
    month: contributionsCollection(from: $month, to: $end) { totalCommitContributions }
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

const GITHUB_REPOSITORY_ACTIVITY_QUERY = `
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

const RestUserSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(Schema.NullOr(Schema.Number)),
    login: Schema.String,
    name: Schema.optional(Schema.NullOr(Schema.String)),
    public_repos: Schema.optional(Schema.Number),
    avatar_url: Schema.optional(Schema.NullOr(Schema.String)),
    bio: Schema.optional(Schema.NullOr(Schema.String)),
    location: Schema.optional(Schema.NullOr(Schema.String)),
    email: Schema.optional(Schema.NullOr(Schema.String)),
    followers: Schema.optional(Schema.Number),
    following: Schema.optional(Schema.Number),
  }),
);

const RestRepositoryItem = Schema.Struct({
  id: Schema.Number,
  full_name: Schema.String,
  private: Schema.optional(Schema.Boolean),
  html_url: Schema.String,
  description: Schema.optional(Schema.NullOr(Schema.String)),
  stargazers_count: Schema.optional(Schema.Number),
  updated_at: Schema.optional(Schema.NullOr(Schema.String)),
  pushed_at: Schema.optional(Schema.NullOr(Schema.String)),
  language: Schema.optional(Schema.NullOr(Schema.String)),
});
const RestRepositoryListSchema = Schema.fromJsonString(Schema.Array(RestRepositoryItem));

const RestReadmeSchema = Schema.fromJsonString(
  Schema.Struct({
    content: Schema.optional(Schema.String),
    encoding: Schema.optional(Schema.String),
  }),
);

const RestSearchTotalSchema = Schema.fromJsonString(
  Schema.Struct({
    total_count: Schema.optional(Schema.Number),
  }),
);

const GraphQlErrorEntry = Schema.Struct({
  type: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});

const GraphQlContributionDay = Schema.Struct({
  date: Schema.String,
  contributionCount: Schema.optional(Schema.Number),
  contributionLevel: Schema.optional(Schema.String),
});

const GraphQlContributionWeek = Schema.Struct({
  contributionDays: Schema.optional(Schema.Array(GraphQlContributionDay)),
});

const GraphQlCalendar = Schema.Struct({
  totalContributions: Schema.optional(Schema.Number),
  weeks: Schema.optional(Schema.Array(GraphQlContributionWeek)),
});

const GraphQlCollection = Schema.Struct({
  totalCommitContributions: Schema.optional(Schema.NullOr(Schema.Number)),
  totalIssueContributions: Schema.optional(Schema.NullOr(Schema.Number)),
  totalPullRequestContributions: Schema.optional(Schema.NullOr(Schema.Number)),
  totalPullRequestReviewContributions: Schema.optional(Schema.NullOr(Schema.Number)),
  restrictedContributionsCount: Schema.optional(Schema.NullOr(Schema.Number)),
  contributionCalendar: Schema.optional(Schema.NullOr(GraphQlCalendar)),
});

const GraphQlPinnedNode = Schema.Struct({
  databaseId: Schema.optional(Schema.NullOr(Schema.Number)),
});

const GraphQlContributionsSchema = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          viewer: Schema.optional(
            Schema.NullOr(
              Schema.Struct({
                isDeveloperProgramMember: Schema.optional(Schema.NullOr(Schema.Boolean)),
                pinnedItems: Schema.optional(
                  Schema.NullOr(
                    Schema.Struct({
                      nodes: Schema.optional(
                        Schema.NullOr(Schema.Array(Schema.NullOr(GraphQlPinnedNode))),
                      ),
                    }),
                  ),
                ),
                today: Schema.optional(Schema.NullOr(GraphQlCollection)),
                week: Schema.optional(Schema.NullOr(GraphQlCollection)),
                month: Schema.optional(Schema.NullOr(GraphQlCollection)),
                rolling: Schema.optional(Schema.NullOr(GraphQlCollection)),
                year: Schema.optional(Schema.NullOr(GraphQlCollection)),
              }),
            ),
          ),
        }),
      ),
    ),
    errors: Schema.optional(Schema.Array(GraphQlErrorEntry)),
  }),
);

const GraphQlActivityRepoEntry = Schema.Struct({
  repository: Schema.Struct({ nameWithOwner: Schema.String }),
  contributions: Schema.Struct({
    nodes: Schema.optional(Schema.Array(Schema.Struct({ commitCount: Schema.Number }))),
    pageInfo: Schema.optional(Schema.Struct({ hasNextPage: Schema.Boolean })),
    totalCount: Schema.optional(Schema.Number),
  }),
});

const GraphQlActivitySchema = Schema.fromJsonString(
  Schema.Struct({
    data: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          viewer: Schema.optional(
            Schema.NullOr(
              Schema.Struct({
                year: Schema.optional(
                  Schema.NullOr(
                    Schema.Struct({
                      commits: Schema.optional(
                        Schema.NullOr(Schema.Array(GraphQlActivityRepoEntry)),
                      ),
                      issues: Schema.optional(
                        Schema.NullOr(Schema.Array(GraphQlActivityRepoEntry)),
                      ),
                      pulls: Schema.optional(Schema.NullOr(Schema.Array(GraphQlActivityRepoEntry))),
                      reviews: Schema.optional(
                        Schema.NullOr(Schema.Array(GraphQlActivityRepoEntry)),
                      ),
                    }),
                  ),
                ),
              }),
            ),
          ),
        }),
      ),
    ),
    errors: Schema.optional(Schema.Array(GraphQlErrorEntry)),
  }),
);

const decodeRestUser = Schema.decodeUnknownOption(RestUserSchema);
const decodeRestRepos = Schema.decodeUnknownOption(RestRepositoryListSchema);
const decodeRestReadme = Schema.decodeUnknownOption(RestReadmeSchema);
const decodeRestSearchTotal = Schema.decodeUnknownOption(RestSearchTotalSchema);
const decodeContributionsPayload = Schema.decodeUnknownOption(GraphQlContributionsSchema);
const decodeActivityPayload = Schema.decodeUnknownOption(GraphQlActivitySchema);

export interface GitHubDateWindows {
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
  return DateTime.formatIso(DateTime.makeUnsafe(guess));
}

export function computeGitHubDateWindows(nowMs: number, rawTimeZone?: string): GitHubDateWindows {
  const timeZone = validTimeZoneOrUtc(rawTimeZone);
  const current = localDateParts(nowMs, timeZone);
  const todayUtcMs = Date.UTC(current.year, current.month - 1, current.day);
  const epochDays = Math.floor(todayUtcMs / 86_400_000);
  // 1970-01-01 was Thursday (ISO offset 3); Monday = 0 .. Sunday = 6.
  const isoMondayOffset = (((epochDays + 3) % 7) + 7) % 7;
  const weekParts = DateTime.toPartsUtc(
    DateTime.makeUnsafe(todayUtcMs - isoMondayOffset * 86_400_000),
  );
  const rollingParts = DateTime.toPartsUtc(DateTime.makeUnsafe(todayUtcMs - 364 * 86_400_000));

  return {
    todayIso: startOfZonedDayIso(current.year, current.month, current.day, timeZone),
    weekIso: startOfZonedDayIso(weekParts.year, weekParts.month, weekParts.day, timeZone),
    monthIso: startOfZonedDayIso(current.year, current.month, 1, timeZone),
    yearIso: startOfZonedDayIso(current.year, 1, 1, timeZone),
    rollingIso: startOfZonedDayIso(
      rollingParts.year,
      rollingParts.month,
      rollingParts.day,
      timeZone,
    ),
    endIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
  };
}

function normalizeLevel(raw: string | undefined): GitHubContributionLevel {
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

function toContractCalendar(
  calendar: typeof GraphQlCalendar.Type | null | undefined,
): GitHubContributionCalendar | null {
  if (!calendar) return null;
  return {
    totalContributions: Math.max(0, Math.round(calendar.totalContributions ?? 0)),
    weeks: (calendar.weeks ?? []).map((week) => ({
      contributionDays: (week.contributionDays ?? []).map((day) => ({
        date: day.date,
        contributionCount: Math.max(0, Math.round(day.contributionCount ?? 0)),
        contributionLevel: normalizeLevel(day.contributionLevel),
      })),
    })),
  };
}

function emptyDashboardResult(
  status: GitHubDashboardResult["status"],
  host: string,
  detail: string | null = null,
): GitHubDashboardResult {
  return {
    status,
    host,
    detail,
    profile: null,
    pinnedRepositoryIds: [],
    repositories: [],
    repositoriesComplete: false,
    starred: null,
    starredComplete: false,
    contributions: null,
    repositoryActivity: null,
    profileExtras: null,
  };
}

function isUnauthenticatedError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("_tag" in error)) return false;
  return (
    error._tag === "GitHubNotSignedInError" ||
    error._tag === "GitHubCliMissingError" ||
    error._tag === "GitHubHostDisabledError" ||
    error._tag === "GitHubApiAuthenticationError"
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "GitHub request failed.";
}

interface CacheEntry {
  readonly expiresAt: number;
  readonly result: GitHubDashboardResult;
}

export const make = Effect.gen(function* () {
  const rest = yield* GitHubRest.GitHubRest;
  const policy = yield* GitHubRequestPolicy.GitHubRequestPolicy;
  const httpClient = yield* HttpClient.HttpClient;
  const scopedClient = HttpClient.withScope(httpClient);
  const cacheRef = yield* Ref.make<ReadonlyMap<string, CacheEntry>>(new Map());

  const runGraphQl = (
    host: string,
    operation: string,
    query: string,
    variables: Record<string, string>,
  ) =>
    SourceControlRateLimit.Interactive.pipe(
      Effect.flatMap((interactive) =>
        policy.request(
          {
            host,
            operation,
            resource: "graphql",
            allowReserve: interactive,
          },
          (headers) =>
            Effect.gen(function* () {
              const request = HttpClientRequest.post(
                GitHubRequestPolicy.gitHubApiUrls(host).graphql,
              ).pipe(
                HttpClientRequest.setHeaders(headers),
                HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
                HttpClientRequest.bodyJsonUnsafe({ query, variables }),
              );
              const response = yield* scopedClient
                .execute(request)
                .pipe(Effect.provideService(HttpClient.TracerDisabledWhen, () => true));
              const collected = yield* collectUint8StreamText({
                stream: response.stream,
                maxBytes: MAX_GRAPHQL_BYTES,
              }).pipe(
                Effect.catchIf(
                  (error) => error.reason._tag === "EmptyBodyError",
                  () => Effect.succeed({ text: "", truncated: false, invalidUtf8: false }),
                ),
              );
              const responseHeaders = response.headers as Readonly<
                Record<string, string | undefined>
              >;
              const status = response.status;
              if (status === 401) {
                return { _tag: "Unauthorized" as const, status, headers: responseHeaders };
              }
              if (status === 404) {
                return { _tag: "NotFound" as const, status, headers: responseHeaders };
              }
              const rateLimit = GitHubRequestPolicy.rateLimitTag({
                status,
                headers: responseHeaders,
                body: collected.text,
              });
              if (rateLimit !== undefined) {
                return { _tag: rateLimit, status, headers: responseHeaders };
              }
              if (status < 200 || status >= 300) {
                return { _tag: "Failed" as const, status, headers: responseHeaders };
              }
              return {
                _tag: "Ok" as const,
                value: collected.text,
                status,
                headers: responseHeaders,
              };
            }).pipe(
              Effect.scoped,
              Effect.mapError(
                (cause) =>
                  new GitHubRequestPolicy.GitHubApiRequestError({
                    host,
                    operation,
                    cause,
                  }),
              ),
            ),
        ),
      ),
    );

  const fetchRepositories = Effect.fn("GitHubDashboard.repositories")(function* (
    host: string,
    pathPrefix: string,
    operation: string,
  ) {
    const collected = new Map<number, GitHubDashboardRepository>();
    let complete = false;
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const response = yield* rest.rest({
        host,
        operation,
        path: `${pathPrefix}?per_page=100&sort=updated&page=${page}`,
        allowReserve: false,
      });
      const decoded = decodeRestRepos(response.body);
      if (Option.isNone(decoded)) {
        return { items: [...collected.values()], complete: false };
      }
      for (const item of decoded.value) {
        if (!isGitHubRepositoryUrl(item.html_url, item.full_name, host)) continue;
        collected.set(item.id, {
          id: item.id,
          fullName: item.full_name,
          isPrivate: item.private === true,
          htmlUrl: item.html_url,
          description: item.description ?? null,
          stars: Math.max(0, Math.round(item.stargazers_count ?? 0)),
          updatedAt: item.updated_at ?? null,
          pushedAt: item.pushed_at ?? null,
          language: item.language ?? null,
        });
      }
      if (decoded.value.length < 100) {
        complete = true;
        break;
      }
    }
    return { items: [...collected.values()], complete };
  });

  const fetchProfileExtras = Effect.fn("GitHubDashboard.profileExtras")(function* (
    host: string,
    login: string,
  ) {
    const badgesEffect = Effect.gen(function* () {
      const request = HttpClientRequest.get(`https://${host}/${login}?tab=achievements`).pipe(
        HttpClientRequest.setHeader("accept", "text/html"),
      );
      const response = yield* scopedClient
        .execute(request)
        .pipe(Effect.provideService(HttpClient.TracerDisabledWhen, () => true));
      if (response.status < 200 || response.status >= 300) return [];
      const collected = yield* collectUint8StreamText({
        stream: response.stream,
        maxBytes: MAX_PUBLIC_HTML_BYTES,
      });
      return parseGitHubBadges(collected.text).map((badge) => ({
        slug: badge.slug,
        tier: badge.tier,
        imageUrl: badge.imageUrl,
      }));
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: PUBLIC_HTML_TIMEOUT,
        orElse: () => Effect.succeed([]),
      }),
      Effect.orElseSucceed(() => []),
    );

    const stackEffect = rest
      .rest({
        host,
        operation: "githubDashboardProfileReadme",
        path: `repos/${encodeURIComponent(login)}/${encodeURIComponent(login)}/readme`,
        allowReserve: false,
      })
      .pipe(
        Effect.map((response) => {
          const decoded = decodeRestReadme(response.body);
          if (Option.isNone(decoded) || !decoded.value.content) {
            return { stack: [] as string[], learning: [] as string[] };
          }
          const readme = Buffer.from(decoded.value.content.replace(/\s+/g, ""), "base64").toString(
            "utf8",
          );
          const parsed = parseGitHubStack(readme);
          return {
            stack: [...parsed.stack],
            learning: [...parsed.learning],
          };
        }),
        Effect.orElseSucceed(() => ({ stack: [] as string[], learning: [] as string[] })),
      );

    const mergedEffect = rest
      .rest({
        host,
        operation: "githubDashboardMergedPulls",
        path: `search/issues?q=${encodeURIComponent(`author:${login} is:pr is:merged`)}&per_page=1`,
        allowReserve: false,
      })
      .pipe(
        Effect.map((response) => {
          const decoded = decodeRestSearchTotal(response.body);
          if (Option.isNone(decoded) || typeof decoded.value.total_count !== "number") return null;
          return Math.max(0, Math.round(decoded.value.total_count));
        }),
        Effect.orElseSucceed(() => null),
      );

    const [badges, stackResult, mergedPullRequests] = yield* Effect.all(
      [badgesEffect, stackEffect, mergedEffect],
      { concurrency: "unbounded" },
    );

    return {
      badges,
      badgesAvailable: badges.length > 0,
      stack: stackResult.stack,
      learning: stackResult.learning,
      mergedPullRequests,
    } satisfies GitHubProfileExtras;
  });

  const loadFresh = Effect.fn("GitHubDashboard.loadFresh")(function* (
    rawHost: string,
    timeZone: string | undefined,
  ) {
    const host = normalizeHost(rawHost.trim() || DEFAULT_HOST);
    const personal = yield* Effect.result(rest.credential(host, { personal: true }));
    if (
      Result.isFailure(personal) &&
      typeof personal.failure === "object" &&
      personal.failure !== null &&
      "_tag" in personal.failure &&
      personal.failure._tag === "GitHubHostDisabledError"
    ) {
      return emptyDashboardResult("unauthenticated", host, errorMessage(personal.failure));
    }

    const pinned = Result.isSuccess(personal)
      ? {
          host,
          token: personal.success.token,
          credentialFingerprint: personal.success.fingerprint,
          ...(personal.success.source === undefined ? {} : { source: personal.success.source }),
        }
      : null;

    const withPreferredCredential = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      pinned === null
        ? effect
        : effect.pipe(Effect.provideService(GitHubRequestPolicy.PinnedGitHubCredential, pinned));

    const userResponse = yield* Effect.result(
      withPreferredCredential(
        rest.rest({
          host,
          operation: "githubDashboardProfile",
          path: "user",
          allowReserve: true,
        }),
      ),
    );

    if (Result.isFailure(userResponse)) {
      return emptyDashboardResult(
        isUnauthenticatedError(userResponse.failure) ? "unauthenticated" : "unavailable",
        host,
        errorMessage(userResponse.failure),
      );
    }

    const decodedUser = decodeRestUser(userResponse.success.body);
    if (Option.isNone(decodedUser) || !isValidGitHubLogin(decodedUser.value.login)) {
      return emptyDashboardResult("unavailable", host, "Invalid GitHub profile payload.");
    }

    const rawUser = decodedUser.value;
    const login = rawUser.login;
    const nowMs = yield* Clock.currentTimeMillis;
    const windows = computeGitHubDateWindows(nowMs, timeZone);

    const contributionsEffect = withPreferredCredential(
      runGraphQl(host, "githubDashboardContributions", GITHUB_DASHBOARD_CONTRIBUTIONS_QUERY, {
        today: windows.todayIso,
        week: windows.weekIso,
        month: windows.monthIso,
        year: windows.yearIso,
        rolling: windows.rollingIso,
        end: windows.endIso,
      }),
    ).pipe(
      Effect.map((body) => {
        const parsed = decodeContributionsPayload(body);
        if (Option.isNone(parsed) || !parsed.value.data?.viewer) return null;
        const viewer = parsed.value.data.viewer;
        const partial = (parsed.value.errors?.length ?? 0) > 0;
        const pinnedRepositoryIds = (viewer.pinnedItems?.nodes ?? [])
          .map((node) => node?.databaseId)
          .filter((id): id is number => typeof id === "number" && id > 0);
        const year = viewer.year;
        const restricted = year?.restrictedContributionsCount ?? null;
        const summary: GitHubContributionsSummary = {
          todayCommits: viewer.today?.totalCommitContributions ?? null,
          weekCommits: viewer.week?.totalCommitContributions ?? null,
          monthCommits: viewer.month?.totalCommitContributions ?? null,
          yearCommits: year?.totalCommitContributions ?? null,
          yearIssues: year?.totalIssueContributions ?? null,
          yearPullRequests: year?.totalPullRequestContributions ?? null,
          yearReviews: year?.totalPullRequestReviewContributions ?? null,
          restrictedContributionsCount: restricted === null ? null : Math.max(0, restricted),
          rollingCalendar: toContractCalendar(viewer.rolling?.contributionCalendar),
          yearCalendar: toContractCalendar(year?.contributionCalendar),
          partial,
          includesPrivateContributions:
            (pinned !== null && !partial) || (restricted !== null && restricted > 0),
        };
        return {
          isDeveloperProgramMember: viewer.isDeveloperProgramMember === true,
          pinnedRepositoryIds,
          summary,
        };
      }),
      Effect.orElseSucceed(() => null),
    );

    const activityEffect = withPreferredCredential(
      runGraphQl(host, "githubDashboardRepositoryActivity", GITHUB_REPOSITORY_ACTIVITY_QUERY, {
        year: windows.yearIso,
        end: windows.endIso,
      }),
    ).pipe(
      Effect.map((body): GitHubRepositoryActivity | null => {
        const parsed = decodeActivityPayload(body);
        if (Option.isNone(parsed)) return null;
        const year = parsed.value.data?.viewer?.year;
        if (!year?.commits || !year.issues || !year.pulls || !year.reviews) return null;
        const partial = (parsed.value.errors?.length ?? 0) > 0;
        const complete =
          !partial &&
          year.commits.length < 100 &&
          year.issues.length < 100 &&
          year.pulls.length < 100 &&
          year.reviews.length < 100 &&
          year.commits.every((entry) => entry.contributions.pageInfo?.hasNextPage !== true);

        const commitMap = new Map(
          year.commits.map((entry) => [entry.repository.nameWithOwner, entry.contributions]),
        );
        const issueMap = new Map(
          year.issues.map((entry) => [
            entry.repository.nameWithOwner,
            entry.contributions.totalCount ?? 0,
          ]),
        );
        const pullMap = new Map(
          year.pulls.map((entry) => [
            entry.repository.nameWithOwner,
            entry.contributions.totalCount ?? 0,
          ]),
        );
        const reviewMap = new Map(
          year.reviews.map((entry) => [
            entry.repository.nameWithOwner,
            entry.contributions.totalCount ?? 0,
          ]),
        );
        const names = new Set([
          ...commitMap.keys(),
          ...issueMap.keys(),
          ...pullMap.keys(),
          ...reviewMap.keys(),
        ]);

        const counts: Record<string, GitHubRepositoryCounts> = {};
        for (const name of names) {
          const commitsEntry = commitMap.get(name);
          const commits =
            commitsEntry?.pageInfo?.hasNextPage === true
              ? null
              : commitsEntry !== undefined
                ? (commitsEntry.nodes ?? []).reduce(
                    (sum, node) => sum + Math.max(0, node.commitCount),
                    0,
                  )
                : year.commits.length < 100 && !partial
                  ? 0
                  : null;
          const other = (map: Map<string, number>, size: number) =>
            map.get(name) ?? (size < 100 && !partial ? 0 : null);
          const issuesCount = other(issueMap, year.issues.length);
          const pullsCount = other(pullMap, year.pulls.length);
          const reviewsCount = other(reviewMap, year.reviews.length);
          const contributionsTotal =
            commits !== null && issuesCount !== null && pullsCount !== null && reviewsCount !== null
              ? commits + issuesCount + pullsCount + reviewsCount
              : null;
          counts[name] = {
            commits,
            contributions: contributionsTotal,
          };
        }
        return { counts, complete };
      }),
      Effect.orElseSucceed(() => null),
    );

    const repositoriesEffect = withPreferredCredential(
      fetchRepositories(host, "user/repos", "githubDashboardRepositories"),
    ).pipe(
      Effect.catch(() =>
        withPreferredCredential(
          fetchRepositories(
            host,
            `users/${encodeURIComponent(login)}/repos`,
            "githubDashboardPublicRepositories",
          ),
        ),
      ),
      Effect.orElseSucceed(() => ({ items: [] as GitHubDashboardRepository[], complete: false })),
    );

    const starredEffect = withPreferredCredential(
      fetchRepositories(
        host,
        `users/${encodeURIComponent(login)}/starred`,
        "githubDashboardStarred",
      ),
    ).pipe(
      Effect.map((res) => ({
        items: res.items as ReadonlyArray<GitHubDashboardRepository> | null,
        complete: res.complete,
      })),
      Effect.orElseSucceed(() => ({ items: null, complete: false })),
    );

    const [repoResult, starredResult, contribResult, activityResult, profileExtras] =
      yield* Effect.all(
        [
          repositoriesEffect,
          starredEffect,
          contributionsEffect,
          activityEffect,
          withPreferredCredential(fetchProfileExtras(host, login)),
        ],
        { concurrency: "unbounded" },
      );

    const profile: GitHubDashboardProfile = {
      id: typeof rawUser.id === "number" ? rawUser.id : null,
      login,
      name: rawUser.name ?? null,
      publicRepos: Math.max(0, Math.round(rawUser.public_repos ?? 0)),
      avatarUrl: rawUser.avatar_url ?? null,
      bio: rawUser.bio ?? null,
      location: rawUser.location ?? null,
      email: rawUser.email ?? null,
      followers: Math.max(0, Math.round(rawUser.followers ?? 0)),
      following: Math.max(0, Math.round(rawUser.following ?? 0)),
      isDeveloperProgramMember: contribResult?.isDeveloperProgramMember ?? false,
    };

    return {
      status: "authenticated",
      host,
      detail: null,
      profile,
      pinnedRepositoryIds: contribResult?.pinnedRepositoryIds ?? [],
      repositories: repoResult.items,
      repositoriesComplete: repoResult.complete,
      starred: starredResult.items,
      starredComplete: starredResult.complete,
      contributions: contribResult?.summary ?? null,
      repositoryActivity: activityResult,
      profileExtras,
    } satisfies GitHubDashboardResult;
  });

  return Effect.fn("GitHubDashboard.get")(function* (input: GitHubDashboardInput) {
    const host = normalizeHost(input.host?.trim() || DEFAULT_HOST);
    const cacheKey = `${host}\u0000${input.timeZone ?? ""}`;
    const nowMs = yield* Clock.currentTimeMillis;

    if (!input.refresh) {
      const cached = (yield* Ref.get(cacheRef)).get(cacheKey);
      if (cached && cached.expiresAt > nowMs) {
        return cached.result;
      }
    }

    const result = yield* loadFresh(host, input.timeZone);
    if (result.status === "authenticated") {
      yield* Ref.update(cacheRef, (current) => {
        const next = new Map(current);
        next.set(cacheKey, { expiresAt: nowMs + CACHE_TTL_MS, result });
        while (next.size > MAX_CACHE_ENTRIES) {
          const oldest = next.keys().next().value;
          if (oldest === undefined) break;
          next.delete(oldest);
        }
        return next;
      });
    }
    return result;
  });
});
