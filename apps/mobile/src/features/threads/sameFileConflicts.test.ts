import { describe, expect, it } from "vite-plus/test";
import { detectSameFileConflicts, SAME_FILE_CONFLICT_WINDOW_MS } from "./sameFileConflicts";

describe("sameFileConflicts", () => {
  it("flags another active or recent thread editing the same file within 5 minutes", () => {
    const nowMs = Date.parse("2027-01-02T12:00:00Z");
    const conflicts = detectSameFileConflicts({
      currentEnvironmentId: "env-1",
      currentThreadId: "thread-a",
      currentProjectId: "proj-1",
      currentPaths: ["apps/mobile/src/ReviewSheet.tsx", "README.md"],
      nowMs,
      otherThreads: [
        {
          environmentId: "env-1",
          threadId: "thread-b",
          title: "Polish diff stepper",
          projectId: "proj-1",
          updatedAtMs: nowMs - 60_000,
          isActive: false,
          touchedPaths: ["./apps/mobile/src/ReviewSheet.tsx"],
        },
        {
          environmentId: "env-1",
          threadId: "thread-old",
          title: "Stale refactor",
          projectId: "proj-1",
          updatedAtMs: nowMs - SAME_FILE_CONFLICT_WINDOW_MS - 10_000,
          isActive: false,
          touchedPaths: ["README.md"],
        },
      ],
    });

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      threadId: "thread-b",
      threadTitle: "Polish diff stepper",
      conflictingPaths: ["apps/mobile/src/ReviewSheet.tsx"],
    });
  });
});
