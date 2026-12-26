import { parsePullRequestAnchor } from "@t3tools/shared/pullRequestAnchor";
import { resolveChangeRequestLinkTarget } from "@t3tools/client-runtime/change-request-links";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { IssueRef } from "@t3tools/contracts/issue";

export interface ParsedGitHubActionsRunUrl {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly runId: number;
  readonly attempt?: number;
  readonly jobId?: number;
  readonly url: string;
}

export interface ActionsRunDestination {
  readonly environmentId: string;
  readonly projectId?: string;
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly runId: number;
  readonly attempt?: number;
  readonly jobId?: number;
  readonly url: string;
}

const POSITIVE_INT_SEGMENT = /^[1-9]\d{0,15}$/;

function parsePositiveIntSegment(value: string | undefined): number | null {
  if (value === undefined || !POSITIVE_INT_SEGMENT.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/** Parses a GitHub Actions run, job, or attempt URL; returns null otherwise. */
export function parseGitHubActionsRunUrl(url: string): ParsedGitHubActionsRunUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.host.toLowerCase();
  if (!host) return null;

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length < 5) return null;
  const [rawOwner, rawRepo, actionsSegment, runsSegment, runIdSegment, ...rest] = segments;
  if (
    !rawOwner ||
    !rawRepo ||
    actionsSegment !== "actions" ||
    runsSegment !== "runs" ||
    runIdSegment === undefined
  ) {
    return null;
  }
  let owner: string;
  let repo: string;
  try {
    owner = decodeURIComponent(rawOwner);
    repo = decodeURIComponent(rawRepo);
  } catch {
    return null;
  }
  if (!owner || !repo || owner === "." || owner === ".." || repo === "." || repo === "..") {
    return null;
  }
  const runId = parsePositiveIntSegment(runIdSegment);
  if (runId === null) return null;

  let attempt: number | undefined;
  let jobId: number | undefined;
  let index = 0;
  if (rest[index] === "attempts") {
    const parsedAttempt = parsePositiveIntSegment(rest[index + 1]);
    if (parsedAttempt === null) return null;
    attempt = parsedAttempt;
    index += 2;
  }
  if (rest[index] === "job" || rest[index] === "jobs") {
    const parsedJobId = parsePositiveIntSegment(rest[index + 1]);
    if (parsedJobId === null) return null;
    jobId = parsedJobId;
    index += 2;
  }
  if (index !== rest.length) return null;

  return {
    host,
    owner,
    repo,
    runId,
    ...(attempt === undefined ? {} : { attempt }),
    ...(jobId === undefined ? {} : { jobId }),
    url: url.trim(),
  };
}

function projectHostOf(project: Pick<EnvironmentProject, "repositoryIdentity">): string | null {
  const identity = project.repositoryIdentity;
  if (!identity) return null;
  if (identity.webUrl) {
    try {
      const host = new URL(identity.webUrl).host.toLowerCase();
      if (host) return host;
    } catch {
      // Fall back to canonicalKey below.
    }
  }
  const firstSlash = identity.canonicalKey.indexOf("/");
  if (firstSlash <= 0) return null;
  return identity.canonicalKey.slice(0, firstSlash).toLowerCase();
}

/** The ActionsRun route for a GitHub Actions run link, or null for the browser. */
export function nativeActionsRunDestination(
  url: string,
  context: { readonly environmentId: string; readonly projectId?: string } | null,
  projects: ReadonlyArray<Pick<EnvironmentProject, "id" | "environmentId" | "repositoryIdentity">>,
  configLoaded: (environmentId: EnvironmentId) => boolean,
): ActionsRunDestination | null {
  if (!context) return null;
  const parsed = parseGitHubActionsRunUrl(url);
  if (parsed === null) return null;
  const environmentId = EnvironmentId.make(context.environmentId);
  if (!configLoaded(environmentId)) return null;

  const envProjects = projects.filter((project) => project.environmentId === environmentId);
  const githubProjectsOnHost = envProjects.filter(
    (project) =>
      project.repositoryIdentity?.provider === "github" && projectHostOf(project) === parsed.host,
  );
  if (parsed.host !== "github.com" && githubProjectsOnHost.length === 0) return null;

  const canonicalTarget = `${parsed.host}/${parsed.owner}/${parsed.repo}`.toLowerCase();
  const matchedProject =
    githubProjectsOnHost.find(
      (project) => project.repositoryIdentity?.canonicalKey.toLowerCase() === canonicalTarget,
    ) ??
    githubProjectsOnHost.find((project) => String(project.id) === context.projectId) ??
    githubProjectsOnHost[0];

  const resolvedProjectId =
    matchedProject !== undefined ? String(matchedProject.id) : context.projectId;

  return {
    environmentId: context.environmentId,
    ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
    host: parsed.host,
    owner: parsed.owner,
    repo: parsed.repo,
    runId: parsed.runId,
    ...(parsed.attempt === undefined ? {} : { attempt: parsed.attempt }),
    ...(parsed.jobId === undefined ? {} : { jobId: parsed.jobId }),
    url: parsed.url,
  };
}

/** The PullRequest route for a change request link from a project, or null for the browser. */
export function nativePullRequestDestination(
  url: string,
  context: { environmentId: string; projectId?: string } | null,
  projects: ReadonlyArray<Pick<EnvironmentProject, "id" | "environmentId" | "repositoryIdentity">>,
  configLoaded: (environmentId: EnvironmentId) => boolean,
) {
  if (!context?.projectId) return null;
  const target = resolveChangeRequestLinkTarget({
    url,
    projects,
    configLoaded,
    environmentId: EnvironmentId.make(context.environmentId),
    projectId: ProjectId.make(context.projectId),
    lendHostProject: true,
  });
  if (target === null) return null;
  return {
    environmentId: context.environmentId,
    projectId: String(target.project.id),
    repository: target.repository,
    number: target.number,
    ...(parsePullRequestAnchor(url) ? { navigationUrl: url } : {}),
    ...(target.host === undefined ? {} : { host: target.host }),
  };
}

/**
 * The pull request an issue link may name instead, on a host that numbers both in one sequence
 * and writes every `#12` through its issue route. Null elsewhere. Only a candidate to read.
 */
export function pullRequestCandidateForIssueLink(
  url: string,
  ref: Pick<IssueRef, "projectId" | "host" | "scope" | "key">,
) {
  const candidateUrl = sourceControlClients.changeRequestUrlFromReferenceAutolink(url);
  const number = Number(ref.key);
  if (candidateUrl === null || !Number.isInteger(number) || number <= 0) return null;
  return {
    target: {
      projectId: ref.projectId,
      ...(ref.host === undefined ? {} : { host: ref.host }),
      repository: ref.scope,
      number,
    },
    navigationUrl: parsePullRequestAnchor(candidateUrl) ? candidateUrl : undefined,
  };
}
