import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { filterVisibleThreadListThreads, partitionThreadList } from "./threadList.ts";

function shell(
  id: string,
  snoozedUntil: string | null,
  title: string = id,
): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});

describe("filterVisibleThreadListThreads", () => {
  it("excludes Agent Board seat threads while keeping normal threads visible", () => {
    const visible = filterVisibleThreadListThreads([
      shell("normal-1", null, "Fix layout"),
      shell("board-seat-kai", null, "Board @Kai: Fix layout"),
      shell("board-seat-mio", null, "Board @Mio"),
      shell("normal-2", null, "Board meeting notes"),
    ]);

    expect(visible.map((thread) => thread.id)).toEqual(["normal-1", "normal-2"]);
  });

  it("excludes parallel compare worker threads while keeping normal threads visible", () => {
    const visible = filterVisibleThreadListThreads([
      shell("normal-1", null, "Fix login"),
      shell("compare-claude", null, "Compare [Claude]: Fix login"),
      shell("compare-bare", null, "Compare [GPT-5.4]"),
      shell("normal-2", null, "Compare auth options"),
    ]);

    expect(visible.map((thread) => thread.id)).toEqual(["normal-1", "normal-2"]);
  });
});
