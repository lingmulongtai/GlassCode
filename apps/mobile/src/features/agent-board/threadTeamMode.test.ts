import type { BoardState } from "@t3tools/contracts/agentBoard";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  boardTimelineTimestampMs,
  buildQuickTeamBoardConfig,
  buildThreadTeamGoal,
  buildThreadTeamTitle,
  collectBoardSeatThreadIds,
  findThreadLinkedBoards,
  isBoardSessionActive,
} from "./threadTeamMode";

const PROJECT_ID = ProjectId.make("project-1");
const THREAD_A = ThreadId.make("thread-a");
const THREAD_B = ThreadId.make("thread-b");
const MODEL = {
  instanceId: ProviderInstanceId.make("antigravity"),
  model: "gemini-4-neon",
  options: [{ id: "reasoningEffort", value: "high" }],
};

describe("threadTeamMode", () => {
  it("finds boards linked to a thread with running boards sorted first", () => {
    const makeBoard = (
      id: string,
      sourceThreadId: ThreadId | undefined,
      status: BoardState["status"],
      updatedAt: number,
    ): BoardState => ({
      id,
      config: {
        projectId: PROJECT_ID,
        ...(sourceThreadId ? { sourceThreadId } : {}),
        goal: id,
        seats: [
          { id: "Kai", role: "build", modelSelection: MODEL, writer: true, enabled: true },
          { id: "Mio", role: "review", modelSelection: MODEL, writer: false, enabled: true },
        ],
        budgets: [],
        deadline: 0,
        maxTurns: 12,
        reservePercent: 20,
        autoAssign: true,
      },
      posts: [],
      status,
      reason: "",
      queue: [],
      active: null,
      updatedAt,
    });

    const boards = [
      makeBoard("other", THREAD_B, "running", 900),
      makeBoard("done-a", THREAD_A, "done", 500),
      makeBoard("standalone", undefined, "running", 800),
      makeBoard("running-a", THREAD_A, "running", 300),
    ];

    expect(findThreadLinkedBoards(boards, THREAD_A).map((board) => board.id)).toEqual([
      "running-a",
      "done-a",
    ]);
  });

  it("derives clean thread titles and appends bounded prior conversation context", () => {
    expect(buildThreadTeamTitle("- [ ] Fix keyboard input lag\n- [ ] Add tests")).toBe(
      "Fix keyboard input lag",
    );

    const goal = buildThreadTeamGoal("Now review edge cases together", [
      { role: "user", text: "We changed PendingUserInputCard contrast." },
      { role: "assistant", text: "Updated Button.android.tsx and added unanswered count." },
    ]);
    expect(goal).toContain("Now review edge cases together");
    expect(goal).toContain("[Prior thread context]");
    expect(goal).toContain("PendingUserInputCard contrast");
  });

  it("builds quick team configs linked to the source thread and respects host writer limits", () => {
    const nowMs = Date.parse("2026-12-28T05:00:00Z");
    const pcConfig = buildQuickTeamBoardConfig({
      projectId: PROJECT_ID,
      sourceThreadId: THREAD_A,
      goal: "Build and audit feature",
      presetId: "overnight_build",
      primarySelection: MODEL,
      isLocalMobileHost: false,
      poolInsights: [],
      resetOptions: [
        {
          key: "agy:5h",
          poolKey: "antigravity:gemini",
          driver: "antigravity",
          providerLabel: "Antigravity",
          windowId: "5h",
          windowLabel: "5h",
          windowKind: "session",
          resetsAtMs: nowMs + 7_200_000,
          remainingPercent: 90,
          estimatedRemainingTokens: 5_000_000,
        },
      ],
      serverConfig: null,
      boards: [],
      nowMs,
    });

    expect(pcConfig.sourceThreadId).toBe(THREAD_A);
    expect(pcConfig.maxTurns).toBe(24);
    expect(pcConfig.deadline).toBe(nowMs + 7_200_000);
    expect(pcConfig.seats.filter((seat) => seat.writer)).toHaveLength(1);
    expect(pcConfig.runtimeMode).toBe("full-access");
    expect(pcConfig.createdAt).toBe(nowMs);

    const supervisedConfig = buildQuickTeamBoardConfig({
      projectId: PROJECT_ID,
      sourceThreadId: THREAD_A,
      goal: "Careful production migration",
      presetId: "architecture_review",
      runtimeMode: "approval-required",
      primarySelection: MODEL,
      isLocalMobileHost: false,
      poolInsights: [],
      resetOptions: [],
      serverConfig: null,
      boards: [],
      nowMs,
    });
    expect(supervisedConfig.runtimeMode).toBe("approval-required");
    expect(supervisedConfig.createdAt).toBe(nowMs);

    const phoneConfig = buildQuickTeamBoardConfig({
      projectId: PROJECT_ID,
      sourceThreadId: THREAD_A,
      goal: "Brainstorm architecture",
      presetId: "overnight_build",
      primarySelection: MODEL,
      isLocalMobileHost: true,
      poolInsights: [],
      resetOptions: [],
      serverConfig: null,
      boards: [],
      nowMs,
    });
    expect(phoneConfig.seats.every((seat) => !seat.writer)).toBe(true);
    expect(phoneConfig.maxTurns).toBe(10);
    expect(phoneConfig.runtimeMode).toBe("full-access");
    expect(phoneConfig.createdAt).toBe(nowMs);
  });

  it("classifies active sessions, computes timeline anchors, and collects unique seat thread IDs", () => {
    const seatThread1 = ThreadId.make("seat-thread-1");
    const seatThread2 = ThreadId.make("seat-thread-2");
    const activeSeatThread = ThreadId.make("seat-thread-active");

    const baseBoard = (overrides: Partial<BoardState>): BoardState => ({
      id: "board-timeline",
      config: {
        projectId: PROJECT_ID,
        sourceThreadId: THREAD_A,
        goal: "Ship redesign",
        seats: [
          { id: "Kai", role: "build", modelSelection: MODEL, writer: true, enabled: true },
          { id: "Mio", role: "review", modelSelection: MODEL, writer: false, enabled: true },
        ],
        budgets: [],
        deadline: 0,
        maxTurns: 12,
        reservePercent: 20,
        autoAssign: true,
        runtimeMode: "full-access",
        createdAt: 1_000,
      },
      posts: [
        { id: "1", author: "user", text: "Start", at: 1_100 },
        { id: "2", author: "Kai", text: "Built", at: 2_500, threadId: seatThread1 },
        { id: "3", author: "Mio", text: "Reviewed", at: 2_200, threadId: seatThread2 },
        { id: "4", author: "Kai", text: "Follow-up", at: 2_600, threadId: seatThread1 },
      ],
      status: "done",
      reason: "",
      queue: [],
      active: null,
      updatedAt: 2_400,
      ...overrides,
    });

    expect(isBoardSessionActive({ status: "running" })).toBe(true);
    expect(isBoardSessionActive({ status: "paused" })).toBe(true);
    expect(isBoardSessionActive({ status: "stopped" })).toBe(false);
    expect(isBoardSessionActive({ status: "done" })).toBe(false);
    expect(isBoardSessionActive({ status: "failed" })).toBe(false);

    expect(boardTimelineTimestampMs(baseBoard({ status: "running" }))).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(boardTimelineTimestampMs(baseBoard({ status: "done", updatedAt: 2_400 }))).toBe(2_600);
    expect(boardTimelineTimestampMs(baseBoard({ status: "stopped", updatedAt: 3_100 }))).toBe(
      3_100,
    );
    expect(
      boardTimelineTimestampMs(
        baseBoard({
          status: "failed",
          posts: [],
          updatedAt: 500,
          config: { ...baseBoard({}).config, createdAt: 1_800 },
        }),
      ),
    ).toBe(1_800);
    expect(boardTimelineTimestampMs(baseBoard({ status: "paused", updatedAt: 2_900 }))).toBe(2_900);

    expect(
      collectBoardSeatThreadIds(
        baseBoard({
          activeThreadId: activeSeatThread,
          posts: [
            { id: "1", author: "user", text: "Go", at: 100 },
            { id: "2", author: "Kai", text: "Hi", at: 200, threadId: seatThread1 },
            { id: "3", author: "Mio", text: "Dup active", at: 300, threadId: activeSeatThread },
            { id: "4", author: "Kai", text: "Dup seat", at: 400, threadId: seatThread1 },
            { id: "5", author: "Mio", text: "Second", at: 500, threadId: seatThread2 },
          ],
        }),
      ),
    ).toEqual([activeSeatThread, seatThread1, seatThread2]);
  });
});
