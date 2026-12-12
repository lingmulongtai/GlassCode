import { describe, expect, it } from "vite-plus/test";

import {
  actionsItemStatus,
  actionsRunDuration,
  canRerunFailedActionsJobs,
  formatActionsDuration,
  initialExpandedJobId,
} from "./actionsRunPresentation";

describe("actionsRunPresentation", () => {
  it("maps active and completed statuses cleanly", () => {
    expect(actionsItemStatus({ status: "queued", conclusion: null })).toMatchObject({
      label: "Queued",
      active: true,
    });
    expect(actionsItemStatus({ status: "in_progress", conclusion: null })).toMatchObject({
      label: "In progress",
      active: true,
    });
    expect(actionsItemStatus({ status: "completed", conclusion: "success" })).toMatchObject({
      label: "Success",
      active: false,
    });
    expect(actionsItemStatus({ status: "completed", conclusion: "failure" })).toMatchObject({
      label: "Failure",
      active: false,
    });
    expect(actionsItemStatus({ status: "completed", conclusion: "cancelled" })).toMatchObject({
      label: "Cancelled",
      active: false,
    });
    expect(actionsItemStatus({ status: "completed", conclusion: "skipped" })).toMatchObject({
      label: "Skipped",
      active: false,
    });
  });

  it("formats durations across seconds, minutes, and hours", () => {
    expect(formatActionsDuration("2026-12-12T10:00:00Z", "2026-12-12T10:00:42Z")).toBe("42s");
    expect(formatActionsDuration("2026-12-12T10:00:00Z", "2026-12-12T10:03:05Z")).toBe("3m 5s");
    expect(formatActionsDuration("2026-12-12T10:00:00Z", "2026-12-12T11:04:10Z")).toBe("1h 4m");
    expect(formatActionsDuration(null, null)).toBeNull();
  });

  it("uses latest job completion time for completed runs and nowMs for active runs", () => {
    expect(
      actionsRunDuration(
        {
          status: "completed",
          createdAt: "2026-12-12T10:00:00Z",
          runStartedAt: "2026-12-12T10:00:10Z",
          updatedAt: "2026-12-12T10:15:00Z",
          jobs: [
            {
              id: 1,
              name: "test",
              status: "completed",
              conclusion: "success",
              startedAt: "2026-12-12T10:00:12Z",
              completedAt: "2026-12-12T10:02:10Z",
              htmlUrl: null,
              steps: [],
            },
          ],
        },
        Date.parse("2026-12-12T12:00:00Z"),
      ),
    ).toBe("2m");

    expect(
      actionsRunDuration(
        {
          status: "in_progress",
          createdAt: "2026-12-12T10:00:00Z",
          runStartedAt: "2026-12-12T10:00:10Z",
          updatedAt: "2026-12-12T10:00:30Z",
          jobs: [],
        },
        Date.parse("2026-12-12T10:01:40Z"),
      ),
    ).toBe("1m 30s");
  });

  it("detects when failed jobs can be re-run and chooses the initial expanded job", () => {
    expect(
      canRerunFailedActionsJobs({
        status: "completed",
        conclusion: "failure",
        jobs: [],
      }),
    ).toBe(true);
    expect(
      canRerunFailedActionsJobs({
        status: "in_progress",
        conclusion: null,
        jobs: [
          {
            id: 1,
            name: "a",
            status: "completed",
            conclusion: "failure",
            startedAt: null,
            completedAt: null,
            htmlUrl: null,
            steps: [],
          },
        ],
      }),
    ).toBe(false);
    expect(
      canRerunFailedActionsJobs({
        status: "completed",
        conclusion: "success",
        jobs: [],
      }),
    ).toBe(false);

    expect(
      initialExpandedJobId(
        [
          { id: 10, conclusion: "success" },
          { id: 20, conclusion: "failure" },
        ],
        10,
      ),
    ).toBe(10);
    expect(
      initialExpandedJobId(
        [
          { id: 10, conclusion: "success" },
          { id: 20, conclusion: "failure" },
        ],
        undefined,
      ),
    ).toBe(20);
    expect(initialExpandedJobId([{ id: 10, conclusion: "success" }], undefined)).toBe(10);
    expect(
      initialExpandedJobId(
        [
          { id: 10, conclusion: "success" },
          { id: 20, conclusion: "success" },
        ],
        undefined,
      ),
    ).toBeNull();
  });
});
