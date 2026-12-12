import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const GitHubActionsRunInput = Schema.Struct({
  projectId: Schema.optional(ProjectId),
  host: Schema.optional(TrimmedNonEmptyString),
  owner: TrimmedNonEmptyString,
  repo: TrimmedNonEmptyString,
  runId: PositiveInt,
  attempt: Schema.optional(PositiveInt),
});
export type GitHubActionsRunInput = typeof GitHubActionsRunInput.Type;

export const GitHubActionsStep = Schema.Struct({
  number: PositiveInt,
  name: TrimmedNonEmptyString,
  status: TrimmedNonEmptyString,
  conclusion: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
});
export type GitHubActionsStep = typeof GitHubActionsStep.Type;

export const GitHubActionsJob = Schema.Struct({
  id: PositiveInt,
  name: TrimmedNonEmptyString,
  status: TrimmedNonEmptyString,
  conclusion: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(IsoDateTime),
  completedAt: Schema.NullOr(IsoDateTime),
  htmlUrl: Schema.NullOr(TrimmedNonEmptyString),
  steps: Schema.Array(GitHubActionsStep),
});
export type GitHubActionsJob = typeof GitHubActionsJob.Type;

export const GitHubActionsRun = Schema.Struct({
  id: PositiveInt,
  runNumber: PositiveInt,
  runAttempt: PositiveInt,
  name: TrimmedNonEmptyString,
  displayTitle: Schema.NullOr(Schema.String),
  event: TrimmedNonEmptyString,
  status: TrimmedNonEmptyString,
  conclusion: Schema.NullOr(Schema.String),
  headSha: TrimmedNonEmptyString,
  headBranch: Schema.NullOr(Schema.String),
  actorLogin: Schema.NullOr(Schema.String),
  htmlUrl: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  runStartedAt: Schema.NullOr(IsoDateTime),
  updatedAt: IsoDateTime,
  artifactsCount: Schema.optional(NonNegativeInt),
  jobs: Schema.Array(GitHubActionsJob),
});
export type GitHubActionsRun = typeof GitHubActionsRun.Type;
