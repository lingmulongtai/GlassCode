import { EnvironmentId, ProjectId, SourceControlProviderKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  nativeActionsRunDestination,
  nativePullRequestDestination as destination,
  parseGitHubActionsRunUrl,
} from "../../lib/pullRequestNavigation";

const context = { environmentId: "remote", projectId: "project" };
const project = (id: string, canonicalKey: string, provider: string, remoteUrl: string) => ({
  id: ProjectId.make(id),
  environmentId: EnvironmentId.make("remote"),
  repositoryIdentity: {
    canonicalKey,
    locator: { source: "git-remote" as const, remoteName: "origin", remoteUrl },
    displayName: canonicalKey.split("/").slice(1).join("/"),
    provider: SourceControlProviderKind.make(provider),
  },
});
const projects = [
  project("project", "github.com/org/repo", "github", "git@github.com:org/repo.git"),
  project("gitlab", "git.example/group/sub/repo", "gitlab", "git@git.example:group/sub/repo.git"),
  project("forgejo", "forgejo.test/org/repo", "forgejo", "http://forgejo.test:3000/org/repo.git"),
];

const nativePullRequestDestination = (
  url: string,
  linkContext: typeof context | null,
  linkProjects: typeof projects,
  configLoaded: Parameters<typeof destination>[3] = () => true,
) => destination(url, linkContext, linkProjects, configLoaded);

describe("native PR entry points", () => {
  it("keeps a thread link in its own environment and handles renamed host path shapes", () => {
    expect(
      nativePullRequestDestination(
        "https://github.com/org/repo/pull/12/files#diff",
        context,
        projects,
      ),
    ).toEqual({
      ...context,
      host: "github.com",
      repository: "org/repo",
      number: 12,
      navigationUrl: "https://github.com/org/repo/pull/12/files#diff",
    });
    expect(
      nativePullRequestDestination(
        "https://git.example/group/sub/repo/-/merge_requests/9",
        context,
        projects,
      ),
    ).toMatchObject({ projectId: "gitlab", repository: "group/sub/repo" });
    expect(
      nativePullRequestDestination("http://forgejo.test:3000/org/repo/pulls/3", context, projects)
        ?.host,
    ).toBe("forgejo.test:3000");
  });

  it("opens a repository nobody has checked out under a project on its host, as web does", () => {
    expect(
      nativePullRequestDestination("https://github.com/someone/else/pull/12", context, projects),
    ).toEqual({ ...context, host: "github.com", repository: "someone/else", number: 12 });
  });

  it("leaves links to the external opener when the environment cannot show them", () => {
    const url = "https://github.com/org/repo/pull/12";
    expect(nativePullRequestDestination(url, context, projects, () => false)).toBeNull();
  });

  it("leaves issues, unknown sites, and unscoped links to the external opener", () => {
    expect(
      nativePullRequestDestination("https://github.com/org/repo/issues/12", context, projects),
    ).toBeNull();
    expect(
      nativePullRequestDestination("https://example.com/org/repo/pull/12", context, projects),
    ).toBeNull();
    expect(
      nativePullRequestDestination("https://github.com/org/repo/pull/12", null, projects),
    ).toBeNull();
  });
});

describe("GitHub Actions run URL parsing and routing", () => {
  it("parses run, job, jobs, attempt, and combined URL variants", () => {
    expect(
      parseGitHubActionsRunUrl("https://github.com/org/repo/actions/runs/24365229297"),
    ).toEqual({
      host: "github.com",
      owner: "org",
      repo: "repo",
      runId: 24365229297,
      url: "https://github.com/org/repo/actions/runs/24365229297",
    });
    expect(
      parseGitHubActionsRunUrl(
        "https://github.com/org/repo/actions/runs/24365229297/job/71158300101#step:4:1",
      ),
    ).toEqual({
      host: "github.com",
      owner: "org",
      repo: "repo",
      runId: 24365229297,
      jobId: 71158300101,
      url: "https://github.com/org/repo/actions/runs/24365229297/job/71158300101#step:4:1",
    });
    expect(
      parseGitHubActionsRunUrl(
        "https://github.com/org/repo/actions/runs/24365229297/jobs/71158300102?pr=5",
      ),
    ).toEqual({
      host: "github.com",
      owner: "org",
      repo: "repo",
      runId: 24365229297,
      jobId: 71158300102,
      url: "https://github.com/org/repo/actions/runs/24365229297/jobs/71158300102?pr=5",
    });
    expect(
      parseGitHubActionsRunUrl("https://github.com/org/repo/actions/runs/24365229297/attempts/2"),
    ).toEqual({
      host: "github.com",
      owner: "org",
      repo: "repo",
      runId: 24365229297,
      attempt: 2,
      url: "https://github.com/org/repo/actions/runs/24365229297/attempts/2",
    });
    expect(
      parseGitHubActionsRunUrl(
        "https://github.com/org/repo/actions/runs/24365229297/attempts/2/job/71158300101/",
      ),
    ).toEqual({
      host: "github.com",
      owner: "org",
      repo: "repo",
      runId: 24365229297,
      attempt: 2,
      jobId: 71158300101,
      url: "https://github.com/org/repo/actions/runs/24365229297/attempts/2/job/71158300101/",
    });
  });

  it("leaves non-matching URLs untouched", () => {
    expect(parseGitHubActionsRunUrl("https://github.com/org/repo/pull/12")).toBeNull();
    expect(parseGitHubActionsRunUrl("https://github.com/org/repo/actions")).toBeNull();
    expect(
      parseGitHubActionsRunUrl("https://github.com/org/repo/actions/workflows/ci.yml"),
    ).toBeNull();
    expect(parseGitHubActionsRunUrl("https://github.com/org/repo/actions/runs/abc")).toBeNull();
    expect(
      parseGitHubActionsRunUrl("https://github.com/org/repo/actions/runs/123/usage"),
    ).toBeNull();
    expect(parseGitHubActionsRunUrl("not a url")).toBeNull();
  });

  it("resolves destination against the active environment and falls back without context", () => {
    expect(
      nativeActionsRunDestination(
        "https://github.com/org/repo/actions/runs/51/job/99",
        context,
        projects,
        () => true,
      ),
    ).toEqual({
      environmentId: "remote",
      projectId: "project",
      host: "github.com",
      owner: "org",
      repo: "repo",
      runId: 51,
      jobId: 99,
      url: "https://github.com/org/repo/actions/runs/51/job/99",
    });
    expect(
      nativeActionsRunDestination(
        "https://github.com/other/repo/actions/runs/51",
        { environmentId: "remote" },
        projects,
        () => true,
      ),
    ).toEqual({
      environmentId: "remote",
      projectId: "project",
      host: "github.com",
      owner: "other",
      repo: "repo",
      runId: 51,
      url: "https://github.com/other/repo/actions/runs/51",
    });
    expect(
      nativeActionsRunDestination(
        "https://example.com/org/repo/actions/runs/51",
        context,
        projects,
        () => true,
      ),
    ).toBeNull();
    expect(
      nativeActionsRunDestination(
        "https://github.com/org/repo/actions/runs/51",
        null,
        projects,
        () => true,
      ),
    ).toBeNull();
    expect(
      nativeActionsRunDestination(
        "https://github.com/org/repo/actions/runs/51",
        context,
        projects,
        () => false,
      ),
    ).toBeNull();
  });
});
