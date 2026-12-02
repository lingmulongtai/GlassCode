import { describe, expect, it } from "@effect/vitest";
import { parseGitHubBadges, parseGitHubStack } from "@t3tools/shared/githubProfileParsers";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import * as GitHubAppSignIn from "./GitHubAppSignIn.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubDashboard from "./GitHubDashboard.ts";
import * as GitHubQuota from "./GitHubQuota.ts";
import * as GitHubRest from "./GitHubRest.ts";

const appSignedOut = Layer.mock(GitHubAppSignIn.GitHubAppSignIn)({
  enabled: false,
  token: () => Effect.succeedNone,
  invalidate: () => Effect.void,
});

function makeDashboardHarness(options: {
  readonly authenticated: boolean;
  readonly respond: (request: HttpClientRequest.HttpClientRequest) => Response;
}) {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  const credentials = Layer.succeed(
    GitHubCredentials.GitHubCredentials,
    GitHubCredentials.GitHubCredentials.of({
      get: (host) =>
        options.authenticated
          ? Effect.succeed({
              host,
              token: Redacted.make("ghp_server_personal_token"),
              source: "gh" as const,
              fingerprint: `${host}:gh`,
            })
          : Effect.fail(new GitHubCredentials.GitHubNotSignedInError({ host })),
      saved: () => Effect.succeedNone,
      fingerprint: (host, token) => Effect.succeed(`${host}:${token}`),
      invalidate: () => Effect.void,
    }),
  );
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      requests.push(request);
      return Effect.succeed(HttpClientResponse.fromWeb(request, options.respond(request)));
    }),
  );
  const layer = GitHubRest.layer.pipe(
    Layer.provideMerge(http),
    Layer.provide(Layer.mergeAll(credentials, appSignedOut)),
    Layer.provideMerge(GitHubQuota.layer),
    Layer.provideMerge(SourceControlRateLimit.layer),
  );
  return { layer, requests };
}

describe("GitHubDashboard", () => {
  it("computes zoned calendar boundaries for commit and rolling windows", () => {
    const windows = GitHubDashboard.computeGitHubDateWindows(
      Date.parse("2026-12-03T01:30:00.000Z"),
      "Asia/Tokyo",
    );
    // 2026-12-03T10:30:00+09:00 is Thursday Dec 3 in Tokyo -> Monday is Nov 30.
    expect(windows.todayIso).toBe("2026-12-02T15:00:00.000Z");
    expect(windows.weekIso).toBe("2026-11-29T15:00:00.000Z");
    expect(windows.monthIso).toBe("2026-11-30T15:00:00.000Z");
    expect(windows.yearIso).toBe("2025-12-31T15:00:00.000Z");
    expect(windows.endIso).toBe("2026-12-03T01:30:00.000Z");
  });

  it("parses public GitHub achievements badges and README tech stack lists", () => {
    const html = `
      <a href="/lingmulongtai?achievement=pull-shark&amp;tab=achievements">
        <img src="https://github.githubassets.com/assets/pull-shark-gold-8b6a7c8d.png" />
      </a>
      <a href="/lingmulongtai?achievement=yolo&amp;tab=achievements">
        <img src="https://github.githubassets.com/images/modules/profile/achievements/yolo-default-1234abcd.png" />
      </a>
      <a href="https://evil.example/?achievement=fake">
        <img src="https://evil.example/pull-shark-gold-deadbeef.png" />
      </a>
    `;
    expect(parseGitHubBadges(html)).toEqual([
      {
        slug: "pull-shark",
        tier: 4,
        imageUrl: "https://github.githubassets.com/assets/pull-shark-gold-8b6a7c8d.png",
      },
      {
        slug: "yolo",
        tier: 1,
        imageUrl:
          "https://github.githubassets.com/images/modules/profile/achievements/yolo-default-1234abcd.png",
      },
    ]);

    const readme = `
      ![Stack](https://skillicons.dev/icons?i=ts,kotlin,react,react)
      ![Learning](https://skillicons.dev/icons?theme=dark&amp;i=rust,docker)
    `;
    expect(parseGitHubStack(readme)).toEqual({
      stack: ["ts", "kotlin", "react"],
      learning: ["rust", "docker"],
    });
  });

  it.effect(
    "fetches profile, repos, contributions, activity, and extras without extra mobile login",
    () => {
      let userCalls = 0;
      const harness = makeDashboardHarness({
        authenticated: true,
        respond: (request) => {
          if (request.url.endsWith("/user")) {
            userCalls++;
            return new Response(
              JSON.stringify({
                id: 42,
                login: "ryuta",
                name: "Ryuta",
                public_repos: 44,
                avatar_url: "https://avatars.githubusercontent.com/u/42?v=4",
                bio: "Studying Engineering in Japan",
                location: "Kyoto, Japan",
                followers: 11,
                following: 27,
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (request.url.includes("/user/repos")) {
            return new Response(
              JSON.stringify([
                {
                  id: 101,
                  full_name: "ryuta/GlassCode",
                  private: false,
                  html_url: "https://github.com/ryuta/GlassCode",
                  description: "Minimal GUI",
                  stargazers_count: 15,
                  language: "TypeScript",
                },
                {
                  id: 102,
                  full_name: "ryuta/secret-repo",
                  private: true,
                  html_url: "https://github.com/ryuta/secret-repo",
                  description: null,
                  stargazers_count: 0,
                  language: "Kotlin",
                },
              ]),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (request.url.includes("/users/ryuta/starred")) {
            return new Response(
              JSON.stringify([
                {
                  id: 201,
                  full_name: "pingdotgg/t3code",
                  private: false,
                  html_url: "https://github.com/pingdotgg/t3code",
                  stargazers_count: 500,
                  language: "TypeScript",
                },
              ]),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (request.url.endsWith("/graphql")) {
            const textBody =
              request.body._tag === "Uint8Array"
                ? Buffer.from(request.body.body).toString("utf8")
                : "";
            if (textBody.includes("DashboardContributions")) {
              return new Response(
                JSON.stringify({
                  data: {
                    viewer: {
                      isDeveloperProgramMember: true,
                      pinnedItems: { nodes: [{ databaseId: 101 }] },
                      today: { totalCommitContributions: 32 },
                      week: { totalCommitContributions: 290 },
                      month: { totalCommitContributions: 261 },
                      rolling: {
                        contributionCalendar: {
                          totalContributions: 9218,
                          weeks: [
                            {
                              contributionDays: [
                                {
                                  date: "2026-12-03",
                                  contributionCount: 32,
                                  contributionLevel: "FOURTH_QUARTILE",
                                },
                              ],
                            },
                          ],
                        },
                      },
                      year: {
                        totalCommitContributions: 8046,
                        totalIssueContributions: 12,
                        totalPullRequestContributions: 34,
                        totalPullRequestReviewContributions: 19,
                        restrictedContributionsCount: 400,
                        contributionCalendar: {
                          totalContributions: 8511,
                          weeks: [],
                        },
                      },
                    },
                  },
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              );
            }
            return new Response(
              JSON.stringify({
                data: {
                  viewer: {
                    year: {
                      commits: [
                        {
                          repository: { nameWithOwner: "ryuta/GlassCode" },
                          contributions: {
                            nodes: [{ commitCount: 40 }],
                            pageInfo: { hasNextPage: false },
                          },
                        },
                      ],
                      issues: [
                        {
                          repository: { nameWithOwner: "ryuta/GlassCode" },
                          contributions: { totalCount: 3 },
                        },
                      ],
                      pulls: [
                        {
                          repository: { nameWithOwner: "ryuta/GlassCode" },
                          contributions: { totalCount: 5 },
                        },
                      ],
                      reviews: [],
                    },
                  },
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (request.url.includes("tab=achievements")) {
            return new Response(
              '<a href="/ryuta?achievement=quickdraw"><img src="https://github.githubassets.com/assets/quickdraw-default-abcd1234.png"></a>',
              { status: 200, headers: { "content-type": "text/html" } },
            );
          }
          if (request.url.includes("/repos/ryuta/ryuta/readme")) {
            return new Response(
              JSON.stringify({
                content: Buffer.from("![](https://skillicons.dev/icons?i=ts,kotlin)").toString(
                  "base64",
                ),
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          if (request.url.includes("/search/issues")) {
            return new Response(JSON.stringify({ total_count: 18 }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      });

      return Effect.gen(function* () {
        const getDashboard = yield* GitHubDashboard.make;
        const first = yield* getDashboard({ timeZone: "Asia/Tokyo" });
        expect(first.status).toBe("authenticated");
        expect(first.profile).toMatchObject({
          id: 42,
          login: "ryuta",
          name: "Ryuta",
          isDeveloperProgramMember: true,
        });
        expect(first.pinnedRepositoryIds).toEqual([101]);
        expect(first.repositories).toHaveLength(2);
        expect(first.starred).toHaveLength(1);
        expect(first.contributions).toMatchObject({
          todayCommits: 32,
          weekCommits: 290,
          monthCommits: 261,
          yearCommits: 8046,
          includesPrivateContributions: true,
        });
        expect(first.repositoryActivity?.counts["ryuta/GlassCode"]).toEqual({
          commits: 40,
          contributions: 48,
        });
        expect(first.profileExtras).toMatchObject({
          stack: ["ts", "kotlin"],
          mergedPullRequests: 18,
        });
        // Cached second call skips network requests unless refresh is set.
        const cached = yield* getDashboard({ timeZone: "Asia/Tokyo" });
        expect(cached).toEqual(first);
        expect(userCalls).toBe(1);
        const refreshed = yield* getDashboard({ timeZone: "Asia/Tokyo", refresh: true });
        expect(refreshed.status).toBe("authenticated");
        expect(userCalls).toBe(2);
      }).pipe(Effect.provide(harness.layer));
    },
  );

  it.effect("returns unauthenticated without crashing when server has no GitHub credential", () => {
    const harness = makeDashboardHarness({
      authenticated: false,
      respond: () => new Response("Unauthorized", { status: 401 }),
    });
    return Effect.gen(function* () {
      const getDashboard = yield* GitHubDashboard.make;
      const result = yield* getDashboard({});
      expect(result.status).toBe("unauthenticated");
      expect(result.host).toBe("github.com");
      expect(result.profile).toBeNull();
    }).pipe(Effect.provide(harness.layer));
  });
});
