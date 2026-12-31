import { describe, expect, it } from "vite-plus/test";

import {
  MULTI_AGENT_ACCENTS_DARK,
  MULTI_AGENT_ACCENTS_LIGHT,
  amberAccentColor,
  buildAgentActivityMatrix,
  buildAgentProgressBlocks,
  clampUnitInterval,
  emeraldAccentColor,
  errorAccentColor,
  formatCompactElapsed,
  mutedRingColor,
  resolveAgentStatusRingColor,
  resolveCollapsedBlocksPerAgent,
  resolveEffectiveAgentProgress,
  resolveMultiAgentAccentColor,
  summarizeMultiAgentCounts,
  type MultiAgentProgressInput,
} from "./multiAgentPillModel";

describe("multiAgentPillModel palette & status rings", () => {
  it("wraps accent colors cleanly across dark/light palettes and respects overrides", () => {
    expect(resolveMultiAgentAccentColor(0, true)).toBe(MULTI_AGENT_ACCENTS_DARK[0]);
    expect(resolveMultiAgentAccentColor(3, false)).toBe(MULTI_AGENT_ACCENTS_LIGHT[3]);
    expect(resolveMultiAgentAccentColor(8, true)).toBe(MULTI_AGENT_ACCENTS_DARK[0]);
    expect(resolveMultiAgentAccentColor(-1, true)).toBe(
      MULTI_AGENT_ACCENTS_DARK[MULTI_AGENT_ACCENTS_DARK.length - 1],
    );
    expect(resolveMultiAgentAccentColor(1, true, "#FF00AA")).toBe("#FF00AA");
  });

  it("prioritizes adopted emerald, failure red, approval amber, active accent, and dimmed idle rings", () => {
    expect(
      resolveAgentStatusRingColor({
        status: "completed",
        accentColor: "#3B82F6",
        adopted: true,
        isDark: true,
      }),
    ).toBe(emeraldAccentColor(true));

    expect(
      resolveAgentStatusRingColor({
        status: "failed",
        accentColor: "#3B82F6",
        isDark: true,
      }),
    ).toBe(errorAccentColor(true));

    expect(
      resolveAgentStatusRingColor({
        status: "running",
        accentColor: "#3B82F6",
        hasPendingApproval: true,
        isDark: false,
      }),
    ).toBe(amberAccentColor(false));

    expect(
      resolveAgentStatusRingColor({
        status: "running",
        accentColor: "#A78BFA",
        isDark: true,
      }),
    ).toBe("#A78BFA");

    expect(
      resolveAgentStatusRingColor({
        status: "waiting",
        accentColor: "#F59E0B",
        isDark: true,
      }),
    ).toBe(mutedRingColor(true));

    expect(
      resolveAgentStatusRingColor({
        status: "queued",
        accentColor: "#34D399",
        isDark: false,
      }),
    ).toBe(mutedRingColor(false));
  });
});

describe("buildAgentProgressBlocks", () => {
  it("scales collapsed block count cleanly by agent count", () => {
    expect(resolveCollapsedBlocksPerAgent(1)).toBe(4);
    expect(resolveCollapsedBlocksPerAgent(4)).toBe(4);
    expect(resolveCollapsedBlocksPerAgent(5)).toBe(3);
    expect(resolveCollapsedBlocksPerAgent(6)).toBe(2);
    expect(resolveCollapsedBlocksPerAgent(8)).toBe(2);
  });

  it("renders 4 full accent blocks for completed agents and 4 pending blocks for queued agents", () => {
    const completed = buildAgentProgressBlocks({
      agent: { id: "claude", status: "completed", accentColor: "#3B82F6" },
      isDark: true,
    });
    expect(completed).toHaveLength(4);
    expect(completed.every((b) => b.state === "filled" && b.color === "#3B82F6")).toBe(true);
    expect(new Set(completed.map((b) => b.id)).size).toBe(4);

    const queued = buildAgentProgressBlocks({
      agent: { id: "codex", status: "queued", accentColor: "#A78BFA" },
      isDark: true,
    });
    expect(queued.every((b) => b.state === "pending")).toBe(true);
  });

  it("renders filled + active + pending progression for running agents", () => {
    const running = buildAgentProgressBlocks({
      agent: { id: "gemini", status: "running", accentColor: "#F59E0B", progress: 0.55 },
      isDark: true,
    });
    expect(running.map((b) => b.state)).toEqual(["filled", "filled", "active", "pending"]);
    expect(running[0]?.opacity).toBe(1);
    expect(running[2]?.opacity).toBeLessThan(1);
  });

  it("marks the failure block in error red and preserves earlier partial steps", () => {
    const failed = buildAgentProgressBlocks({
      agent: { id: "grok", status: "failed", accentColor: "#34D399", progress: 0.5 },
      isDark: true,
    });
    expect(failed.map((b) => b.state)).toEqual(["filled", "error", "pending", "pending"]);
    expect(failed[1]?.color).toBe(errorAccentColor(true));
  });

  it("handles waiting and stopped agents with or without prior progress", () => {
    const waitingIdle = buildAgentProgressBlocks({
      agent: { id: "a", status: "waiting", accentColor: "#3B82F6" },
      isDark: true,
    });
    expect(waitingIdle.every((b) => b.state === "pending")).toBe(true);

    const waitingAfterWork = buildAgentProgressBlocks({
      agent: { id: "b", status: "waiting", accentColor: "#3B82F6", progress: 0.5 },
      isDark: true,
    });
    expect(waitingAfterWork.map((b) => b.state)).toEqual([
      "filled",
      "filled",
      "pending",
      "pending",
    ]);
  });
});

describe("buildAgentActivityMatrix", () => {
  const fourAgents: ReadonlyArray<MultiAgentProgressInput> = [
    { id: "claude", status: "completed", accentColor: "#3B82F6", activityUnits: 5 },
    { id: "codex", status: "running", accentColor: "#A78BFA", progress: 0.5, hasActivity: true },
    { id: "gemini", status: "waiting", accentColor: "#F59E0B" },
    { id: "grok", status: "failed", accentColor: "#34D399", progress: 0.5 },
  ];

  it("produces deterministic 5x36 grid with unique stable cell ids", () => {
    const first = buildAgentActivityMatrix(fourAgents, { rows: 5, columns: 36, isDark: true });
    const second = buildAgentActivityMatrix(fourAgents, { rows: 5, columns: 36, isDark: true });
    expect(first).toEqual(second);
    expect(first.rows).toBe(5);
    expect(first.columns).toBe(36);
    expect(first.cells).toHaveLength(180);
    expect(new Set(first.cells.map((cell) => cell.id)).size).toBe(180);
  });

  it("lights columns in each active/completed agent's signature color and keeps waiting agents dim", () => {
    const matrix = buildAgentActivityMatrix(fourAgents, { rows: 5, columns: 36, isDark: true });
    const claudeCells = matrix.cells.filter((cell) => cell.agentId === "claude");
    const codexCells = matrix.cells.filter((cell) => cell.agentId === "codex");
    const geminiCells = matrix.cells.filter((cell) => cell.agentId === "gemini");
    const grokCells = matrix.cells.filter((cell) => cell.agentId === "grok");

    expect(claudeCells.length).toBeGreaterThan(0);
    expect(claudeCells.every((cell) => cell.color === "#3B82F6")).toBe(true);
    expect(codexCells.length).toBeGreaterThan(0);
    expect(codexCells.every((cell) => cell.color === "#A78BFA")).toBe(true);
    expect(geminiCells).toHaveLength(0);
    expect(grokCells.some((cell) => cell.color === errorAccentColor(true))).toBe(true);
  });

  it("returns all dim cells cleanly for empty agent lists and clamps invalid inputs", () => {
    const empty = buildAgentActivityMatrix([], { rows: 5, columns: 32, isDark: false });
    expect(empty.cells).toHaveLength(160);
    expect(empty.cells.every((cell) => !cell.active && cell.agentId === null)).toBe(true);

    expect(clampUnitInterval(Number.NaN)).toBeNull();
    expect(clampUnitInterval(-2)).toBe(0);
    expect(clampUnitInterval(4)).toBe(1);
    expect(resolveEffectiveAgentProgress({ status: "completed", progress: -5 })).toBe(1);
  });
});

describe("summarizeMultiAgentCounts & formatCompactElapsed", () => {
  it("computes counts accurately and supports explicit counter overrides", () => {
    const summary = summarizeMultiAgentCounts([
      { status: "completed" },
      { status: "running" },
      { status: "failed" },
    ]);
    expect(summary).toEqual({
      done: 1,
      settled: 2,
      total: 3,
      active: 1,
      failed: 1,
      allSettled: false,
    });

    const overridden = summarizeMultiAgentCounts(
      [{ status: "completed" }, { status: "completed" }],
      { done: 4, total: 11 },
    );
    expect(overridden.done).toBe(4);
    expect(overridden.total).toBe(11);
    expect(overridden.allSettled).toBe(true);
  });

  it("formats tabular elapsed times cleanly", () => {
    expect(formatCompactElapsed(null)).toBeNull();
    expect(formatCompactElapsed(-100)).toBeNull();
    expect(formatCompactElapsed(0)).toBe("0:00");
    expect(formatCompactElapsed(55_200)).toBe("0:55");
    expect(formatCompactElapsed(125_000)).toBe("2:05");
    expect(formatCompactElapsed(3_661_000)).toBe("1:01:01");
  });
});
