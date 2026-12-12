import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  decodeGitHubActionsArtifactsCount,
  decodeGitHubActionsRun,
} from "./gitHubActionsRunJson.ts";

const RUN_FIXTURE = JSON.stringify({
  id: 24365229297,
  name: "Android APK",
  display_title: "fix(mobile): stabilize status bar inset",
  run_number: 51,
  run_attempt: 2,
  event: "push",
  status: "completed",
  conclusion: "failure",
  head_sha: "abc1234def5678901234567890abcdef12345678",
  head_branch: "main",
  actor: { login: "octocat" },
  triggering_actor: { login: "ryuta" },
  html_url: "https://github.com/acme/glasscode/actions/runs/24365229297",
  created_at: "2026-12-12T10:00:00Z",
  run_started_at: "2026-12-12T10:00:12Z",
  updated_at: "2026-12-12T10:06:45Z",
});

const JOBS_FIXTURE = JSON.stringify({
  total_count: 2,
  jobs: [
    {
      id: 71158300101,
      name: "typecheck",
      status: "completed",
      conclusion: "success",
      started_at: "2026-12-12T10:00:15Z",
      completed_at: "2026-12-12T10:01:40Z",
      html_url: "https://github.com/acme/glasscode/actions/runs/24365229297/job/71158300101",
      steps: [
        {
          number: 1,
          name: "Set up job",
          status: "completed",
          conclusion: "success",
          started_at: "2026-12-12T10:00:15Z",
          completed_at: "2026-12-12T10:00:18Z",
        },
        {
          number: 2,
          name: "Run typecheck",
          status: "completed",
          conclusion: "success",
          started_at: "2026-12-12T10:00:18Z",
          completed_at: "2026-12-12T10:01:39Z",
        },
      ],
    },
    {
      id: 71158300102,
      name: "build-apk",
      status: "completed",
      conclusion: "failure",
      started_at: "2026-12-12T10:01:41Z",
      completed_at: "2026-12-12T10:06:45Z",
      html_url: "https://github.com/acme/glasscode/actions/runs/24365229297/job/71158300102",
      steps: [
        {
          number: 1,
          name: "Gradle assembleRelease",
          status: "completed",
          conclusion: "failure",
          started_at: "2026-12-12T10:01:45Z",
          completed_at: "2026-12-12T10:06:40Z",
        },
        {
          number: 2,
          name: "Upload APK",
          status: "completed",
          conclusion: "skipped",
          started_at: null,
          completed_at: null,
        },
      ],
    },
  ],
});

describe("gitHubActionsRunJson", () => {
  it.effect("maps GitHub REST run, jobs, steps, and artifacts count to GitHubActionsRun", () =>
    Effect.gen(function* () {
      const artifactsCount = yield* decodeGitHubActionsArtifactsCount(
        JSON.stringify({ total_count: 3, artifacts: [] }),
      );
      const run = yield* decodeGitHubActionsRun({
        runBody: RUN_FIXTURE,
        jobsBody: JOBS_FIXTURE,
        artifactsCount,
      });

      expect(run).toEqual({
        id: 24365229297,
        runNumber: 51,
        runAttempt: 2,
        name: "Android APK",
        displayTitle: "fix(mobile): stabilize status bar inset",
        event: "push",
        status: "completed",
        conclusion: "failure",
        headSha: "abc1234def5678901234567890abcdef12345678",
        headBranch: "main",
        actorLogin: "ryuta",
        htmlUrl: "https://github.com/acme/glasscode/actions/runs/24365229297",
        createdAt: "2026-12-12T10:00:00Z",
        runStartedAt: "2026-12-12T10:00:12Z",
        updatedAt: "2026-12-12T10:06:45Z",
        artifactsCount: 3,
        jobs: [
          {
            id: 71158300101,
            name: "typecheck",
            status: "completed",
            conclusion: "success",
            startedAt: "2026-12-12T10:00:15Z",
            completedAt: "2026-12-12T10:01:40Z",
            htmlUrl: "https://github.com/acme/glasscode/actions/runs/24365229297/job/71158300101",
            steps: [
              {
                number: 1,
                name: "Set up job",
                status: "completed",
                conclusion: "success",
                startedAt: "2026-12-12T10:00:15Z",
                completedAt: "2026-12-12T10:00:18Z",
              },
              {
                number: 2,
                name: "Run typecheck",
                status: "completed",
                conclusion: "success",
                startedAt: "2026-12-12T10:00:18Z",
                completedAt: "2026-12-12T10:01:39Z",
              },
            ],
          },
          {
            id: 71158300102,
            name: "build-apk",
            status: "completed",
            conclusion: "failure",
            startedAt: "2026-12-12T10:01:41Z",
            completedAt: "2026-12-12T10:06:45Z",
            htmlUrl: "https://github.com/acme/glasscode/actions/runs/24365229297/job/71158300102",
            steps: [
              {
                number: 1,
                name: "Gradle assembleRelease",
                status: "completed",
                conclusion: "failure",
                startedAt: "2026-12-12T10:01:45Z",
                completedAt: "2026-12-12T10:06:40Z",
              },
              {
                number: 2,
                name: "Upload APK",
                status: "completed",
                conclusion: "skipped",
                startedAt: null,
                completedAt: null,
              },
            ],
          },
        ],
      });
    }),
  );

  it.effect("handles queued runs with nullable fields and missing steps", () =>
    Effect.gen(function* () {
      const run = yield* decodeGitHubActionsRun({
        runBody: JSON.stringify({
          id: 99,
          run_number: 1,
          name: null,
          display_title: "Manual dispatch",
          event: "workflow_dispatch",
          status: "queued",
          conclusion: null,
          head_sha: "deadbeef",
          head_branch: null,
          actor: { login: "octocat" },
          triggering_actor: null,
          html_url: "https://github.com/acme/glasscode/actions/runs/99",
          created_at: "2026-12-12T11:00:00Z",
          run_started_at: null,
          updated_at: "2026-12-12T11:00:00Z",
        }),
        jobsBody: JSON.stringify({
          total_count: 1,
          jobs: [
            {
              id: 500,
              name: "prepare",
              status: "queued",
              conclusion: null,
              started_at: null,
              completed_at: null,
              html_url: null,
              steps: null,
            },
          ],
        }),
      });

      expect(run.runAttempt).toBe(1);
      expect(run.name).toBe("Manual dispatch");
      expect(run.actorLogin).toBe("octocat");
      expect(run.headBranch).toBeNull();
      expect(run.runStartedAt).toBeNull();
      expect(run.artifactsCount).toBeUndefined();
      expect(run.jobs).toEqual([
        {
          id: 500,
          name: "prepare",
          status: "queued",
          conclusion: null,
          startedAt: null,
          completedAt: null,
          htmlUrl: null,
          steps: [],
        },
      ]);
    }),
  );
});
