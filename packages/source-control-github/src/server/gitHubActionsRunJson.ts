import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  GitHubActionsRun,
  type GitHubActionsJob,
  type GitHubActionsStep,
} from "@t3tools/contracts/githubActions";

const RawActor = Schema.Struct({
  login: Schema.optional(Schema.NullOr(Schema.String)),
});

const RawActionsRun = Schema.Struct({
  id: Schema.Number,
  run_number: Schema.Number,
  run_attempt: Schema.optional(Schema.NullOr(Schema.Number)),
  name: Schema.optional(Schema.NullOr(Schema.String)),
  display_title: Schema.optional(Schema.NullOr(Schema.String)),
  event: Schema.String,
  status: Schema.optional(Schema.NullOr(Schema.String)),
  conclusion: Schema.optional(Schema.NullOr(Schema.String)),
  head_sha: Schema.String,
  head_branch: Schema.optional(Schema.NullOr(Schema.String)),
  actor: Schema.optional(Schema.NullOr(RawActor)),
  triggering_actor: Schema.optional(Schema.NullOr(RawActor)),
  html_url: Schema.String,
  created_at: Schema.String,
  run_started_at: Schema.optional(Schema.NullOr(Schema.String)),
  updated_at: Schema.String,
});

const RawActionsStep = Schema.Struct({
  number: Schema.Number,
  name: Schema.String,
  status: Schema.String,
  conclusion: Schema.optional(Schema.NullOr(Schema.String)),
  started_at: Schema.optional(Schema.NullOr(Schema.String)),
  completed_at: Schema.optional(Schema.NullOr(Schema.String)),
});

const RawActionsJob = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  status: Schema.String,
  conclusion: Schema.optional(Schema.NullOr(Schema.String)),
  started_at: Schema.optional(Schema.NullOr(Schema.String)),
  completed_at: Schema.optional(Schema.NullOr(Schema.String)),
  html_url: Schema.optional(Schema.NullOr(Schema.String)),
  steps: Schema.optional(Schema.NullOr(Schema.Array(RawActionsStep))),
});

const RawActionsRunJobs = Schema.Struct({
  total_count: Schema.optional(Schema.Number),
  jobs: Schema.Array(RawActionsJob),
});

const RawActionsArtifacts = Schema.Struct({
  total_count: Schema.Number,
});

const decodeRawRun = Schema.decodeEffect(Schema.fromJsonString(RawActionsRun));
const decodeRawJobs = Schema.decodeEffect(Schema.fromJsonString(RawActionsRunJobs));
const decodeRawArtifacts = Schema.decodeEffect(Schema.fromJsonString(RawActionsArtifacts));
const decodeContractRun = Schema.decodeUnknownEffect(GitHubActionsRun);

const nonEmptyOrNull = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const toStep = (step: typeof RawActionsStep.Type): GitHubActionsStep => ({
  number: Math.max(1, Math.trunc(step.number)),
  name: step.name.trim() || `Step ${step.number}`,
  status: step.status.trim() || "queued",
  conclusion: nonEmptyOrNull(step.conclusion),
  startedAt: nonEmptyOrNull(step.started_at),
  completedAt: nonEmptyOrNull(step.completed_at),
});

const toJob = (job: typeof RawActionsJob.Type): GitHubActionsJob => ({
  id: Math.max(1, Math.trunc(job.id)),
  name: job.name.trim() || `Job ${job.id}`,
  status: job.status.trim() || "queued",
  conclusion: nonEmptyOrNull(job.conclusion),
  startedAt: nonEmptyOrNull(job.started_at),
  completedAt: nonEmptyOrNull(job.completed_at),
  htmlUrl: nonEmptyOrNull(job.html_url),
  steps: (job.steps ?? []).map(toStep),
});

export const decodeGitHubActionsArtifactsCount = (body: string) =>
  decodeRawArtifacts(body).pipe(
    Effect.map(({ total_count }) => Math.max(0, Math.trunc(total_count))),
  );

export const decodeGitHubActionsRun = Effect.fn("gitHubActionsRunJson.decodeGitHubActionsRun")(
  function* (input: {
    readonly runBody: string;
    readonly jobsBody: string;
    readonly artifactsCount?: number | undefined;
  }) {
    const rawRun = yield* decodeRawRun(input.runBody);
    const rawJobs = yield* decodeRawJobs(input.jobsBody);
    const displayTitle = nonEmptyOrNull(rawRun.display_title);
    const name = nonEmptyOrNull(rawRun.name) ?? displayTitle ?? "Workflow";
    const actorLogin =
      nonEmptyOrNull(rawRun.triggering_actor?.login) ?? nonEmptyOrNull(rawRun.actor?.login);
    return yield* decodeContractRun({
      id: Math.trunc(rawRun.id),
      runNumber: Math.trunc(rawRun.run_number),
      runAttempt:
        rawRun.run_attempt !== null && rawRun.run_attempt !== undefined && rawRun.run_attempt >= 1
          ? Math.trunc(rawRun.run_attempt)
          : 1,
      name,
      displayTitle,
      event: rawRun.event.trim() || "push",
      status: nonEmptyOrNull(rawRun.status) ?? "queued",
      conclusion: nonEmptyOrNull(rawRun.conclusion),
      headSha: rawRun.head_sha.trim(),
      headBranch: nonEmptyOrNull(rawRun.head_branch),
      actorLogin,
      htmlUrl: rawRun.html_url.trim(),
      createdAt: rawRun.created_at,
      runStartedAt: nonEmptyOrNull(rawRun.run_started_at),
      updatedAt: rawRun.updated_at,
      ...(input.artifactsCount === undefined
        ? {}
        : { artifactsCount: Math.max(0, Math.trunc(input.artifactsCount)) }),
      jobs: rawJobs.jobs.map(toJob),
    });
  },
);
