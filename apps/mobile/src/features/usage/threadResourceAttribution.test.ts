import { describe, expect, it } from "vite-plus/test";
import { attributeHostResourcesToThreads } from "./threadResourceAttribution";

describe("threadResourceAttribution", () => {
  it("attributes matching worktree processes and keeps CPU/RAM shares summing to 100%", () => {
    const result = attributeHostResourcesToThreads({
      otherLabel: "Other / System",
      totalRamBytes: 16 * 1024 * 1024 * 1024,
      threads: [
        {
          key: "t1",
          title: "Refactor shader",
          worktreePath: "/repo/.worktrees/shader-fix",
          workspaceRoot: "/repo",
          isActive: true,
        },
        {
          key: "t2",
          title: "Old experiment",
          worktreePath: "/repo/.worktrees/old-exp",
          workspaceRoot: "/repo",
          isActive: false,
        },
      ],
      processes: [
        {
          name: "gradle",
          command: "java /repo/.worktrees/shader-fix/gradlew assembleDebug",
          cpuPercent: 60,
          memoryBytes: 4 * 1024 * 1024 * 1024,
        },
        {
          name: "WindowServer",
          command: "/System/Library/WindowServer",
          cpuPercent: 40,
          memoryBytes: 2 * 1024 * 1024 * 1024,
        },
      ],
    });

    expect(result.rows.reduce((sum, row) => sum + row.cpuSharePercent, 0)).toBe(100);
    expect(result.rows.reduce((sum, row) => sum + row.ramSharePercent, 0)).toBe(100);
    expect(result.rows[0]).toMatchObject({
      key: "t1",
      label: "Refactor shader",
      cpuSharePercent: 60,
      ramSharePercent: 25,
    });
    expect(result.idleWorktreeCount).toBe(1);
    expect(result.estimatedReclaimableBytes).toBeGreaterThan(0);
  });
});
