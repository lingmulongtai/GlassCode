import { describe, expect, it } from "vite-plus/test";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { BoardConfig, BoardSnapshot, BoardState } from "@t3tools/contracts/agentBoard";
import {
  AGENT_BOARD_PRESETS,
  applyBoardAction,
  boardPrompt,
  buildPresetBoardSeats,
  finishBoardTurn,
  getAgentBoardPreset,
  prepareBoardTurn,
  replaceBoard,
} from "./agentBoard.ts";

const modelSelection = {
  instanceId: ProviderInstanceId.make("antigravity"),
  model: "neon",
  options: [{ id: "thought_level", value: "high" }],
};
const seats = ["dev", "audit", "qa"].map((id) => ({
  id,
  role: id,
  enabled: true,
  writer: id === "dev",
  modelSelection,
}));
const config: BoardConfig = {
  projectId: ProjectId.make("demo"),
  goal: "Fix input",
  seats,
  budgets: [],
  deadline: 0,
  maxTurns: 8,
  reservePercent: 20,
  autoAssign: true,
};
const open = (
  patch: Partial<BoardConfig> = {},
  snapshot: BoardSnapshot = { boards: [] },
  id = "b",
) => applyBoardAction(snapshot, { type: "start", id, config: { ...config, ...patch } }, 1);
const prepare = (b: BoardState) => prepareBoardTurn({ boards: [b] }, b.id, 100);
const reply = (b: BoardState, text: string) =>
  finishBoardTurn(b, { text, threadId: ThreadId.make("t-" + b.active) }, 200);

describe("agent board", () => {
  it("keeps shared spend after editing turn estimates and handles real zero usage", () => {
    const budgets = seats.map((s) => ({
      seatId: s.id,
      pool: "one",
      remainingTokens: 100,
      estimate: 20,
    }));
    const b = prepareBoardTurn(open({ budgets }), "b", 3);
    expect(finishBoardTurn(b, { text: "ok", tokens: 0 }, 4).posts[0]?.tokens).toBe(0);
    const finished = finishBoardTurn(b, { text: "ok", tokens: 70 }, 4);
    const paused = applyBoardAction({ boards: [finished] }, { type: "pause", id: "b" }, 5);
    const changed = applyBoardAction(
      paused,
      {
        type: "configure",
        id: "b",
        config: {
          ...config,
          budgets: budgets.reverse().map((x) => ({ ...x, estimate: 15, measuredAt: 20 })),
        },
      },
      6,
    );
    const resumed = applyBoardAction(changed, { type: "resume", id: "b" }, 7);
    expect(prepareBoardTurn(resumed, "b", 8).status).toBe("paused");
  });
  it("reserves a learned estimate until another board completes", () => {
    const budgets = seats.map((s) => ({
      seatId: s.id,
      pool: "one",
      remainingTokens: 100,
      estimate: 15,
    }));
    const past = finishBoardTurn(
      prepareBoardTurn(open({ autoAssign: false }), "b", 2),
      { text: "ok", tokens: 70 },
      3,
    );
    const a = prepareBoardTurn(open({ budgets }, { boards: [past] }, "a"), "a", 5);
    expect(a.activeEstimate).toBe(70);
    const shared = open({ budgets, goal: "@qa test" }, { boards: [a, past] }, "c");
    expect(prepareBoardTurn(shared, "c", 6).status).toBe("paused");
  });
  it("hands checklist items to the writer in order and hides peer verdicts on first review", () => {
    const snapshot = open({ goal: "- [ ] #Android IME\n- [ ] #Web keyboard" });
    const dev = prepareBoardTurn(snapshot, "b", 1);
    expect(boardPrompt(dev, seats[0]!)).not.toContain("keyboard");
    const audit = prepare(reply(dev, "Patched"));
    const qa = prepare(reply(audit, "Looks fine"));
    expect(boardPrompt(qa, seats[2]!)).not.toContain("Looks fine");
    const next = prepare(reply(qa, "Passed"));
    expect(next.active).toBe("dev");
    expect(boardPrompt(next, seats[0]!)).toContain("[2/2] #Web keyboard");
  });
  it("gives relevant ratings more weight when assigning tagged tasks", () => {
    const review = seats.slice(1);
    const data = ["#Web", "#Android"].reduce<BoardSnapshot>(
      (snapshot, tag, index) => {
        const b = prepareBoardTurn(open({ seats: review, goal: tag }, snapshot, tag), tag, 2);
        const finished = reply(b, "ok");
        return replaceBoard(snapshot, {
          ...finished,
          posts: finished.posts.map((p) => ({
            ...p,
            author: review[index]!.id,
            role: review[index]!.role,
            rating: true,
          })),
        });
      },
      { boards: [] },
    );
    const next = open({ seats: review, goal: "test #android" }, data);
    expect(prepareBoardTurn(next, "b", 3).active).toBe("qa");
  });
  it("delivers an interruption that arrived after a seat read the board", () => {
    const active = prepareBoardTurn(open(), "b", 10);
    const steered = applyBoardAction(
      { boards: [active] },
      { type: "post", id: "b", text: "@dev also cover mobile" },
      11,
    );
    const finished = reply(steered.boards[0]!, "Original work");
    const prompt = boardPrompt(prepare(finished), seats[0]!);
    expect(prompt).toContain("also cover mobile");
    expect(prompt).not.toContain("Original work");
  });
  it("reserves active work and charges the actual cost across overlapping boards", () => {
    const budgets = seats.map((s) => ({
      seatId: s.id,
      pool: "one",
      remainingTokens: 100,
      estimate: 45,
    }));
    const current = prepareBoardTurn(open({ budgets }), "b", 2);
    const overlap = open({ budgets }, { boards: [current] }, "next");
    expect(prepareBoardTurn(overlap, "next", 5).status).toBe("paused");
    const completed = finishBoardTurn(current, { text: "Finished", tokens: 12 }, 6);
    expect(prepareBoardTurn(replaceBoard(overlap, completed), "next", 7).active).toBe("dev");
  });
  it("keeps independent sessions on one model, queues all reviewers, then routes actionable mentions", () => {
    const dev = prepareBoardTurn(open(), "b", 2);
    expect(dev.active).toBe("dev");
    const review = prepare(reply(dev, "I fixed it."));
    expect(review.active).toBe("audit");
    const qa = prepare(reply(review, "@dev Fix this. @Dev @audit"));
    expect(qa.active).toBe("qa");
    const next = prepare(reply(qa, "No other issues."));
    expect(next.active).toBe("dev");
    const prompt = boardPrompt(next, seats[0]!);
    expect(prompt).toContain("Fix this.");
    expect(prompt).not.toContain("I fixed it.");
  });
  it("ignores code, quotes, self mentions and email addresses", () => {
    const b = prepareBoardTurn(open({ autoAssign: false }), "b", 2);
    const done = reply(b, "@dev foo@qa.com `@audit`\n~~~js\n@audit\n~~~\n> @qa");
    expect(done.status).toBe("done");
  });
  it("does not refund charges when starting a second board with the same balance", () => {
    const budgets = seats.map((s) => ({
      seatId: s.id,
      pool: "one",
      remainingTokens: 100,
      estimate: 30,
    }));
    const dev = prepareBoardTurn(open({ budgets }), "b", 2);
    const finished = finishBoardTurn(dev, { text: "ok", tokens: 60 }, 3);
    const newBoard = applyBoardAction(
      { boards: [finished] },
      { type: "start", id: "two", config: { ...config, budgets } },
      4,
    );
    expect(prepareBoardTurn(newBoard, "two", 5).status).toBe("paused");
  });
  it("counts a shared pool once and retains a reserve", () => {
    const b = prepareBoardTurn(
      open({
        budgets: seats.map((s) => ({
          seatId: s.id,
          pool: "one",
          remainingTokens: 100,
          estimate: 41,
        })),
      }),
      "b",
      1,
    );
    expect(prepare(reply(b, "done"))).toMatchObject({ active: null, status: "paused" });
  });
  it("uses rated outcomes in the same project and isolates a change to effort", () => {
    const a = prepareBoardTurn(open({ goal: "@qa check" }), "b", 2);
    const rated = applyBoardAction(
      { boards: [reply(a, "yes")] },
      { type: "rate", id: "b", postId: "1", rating: true },
      3,
    );
    const reviewSeats = seats.slice(1);
    expect(prepareBoardTurn(open({ seats: reviewSeats }, rated, "next"), "next", 10).active).toBe(
      "qa",
    );
    const fresh = reviewSeats.map((s) => ({
      ...s,
      modelSelection: { ...modelSelection, options: [] },
    }));
    expect(prepareBoardTurn(open({ seats: fresh }, rated, "next"), "next", 10).active).toBe(
      "audit",
    );
  });
  it("retains user intervention during a turn, ignores late completions after pausing, and enforces the deadline", () => {
    const b = prepareBoardTurn(open({ deadline: 300 }), "b", 5);
    const withPost = applyBoardAction(
      { boards: [b] },
      { type: "post", id: "b", text: "@qa check" },
      10,
    );
    const paused = applyBoardAction(withPost, { type: "pause", id: "b" }, 12).boards[0]!;
    expect(reply(paused, "stale")).toBe(paused);
    expect(paused.queue).toEqual(["dev", "qa"]);
    const resumed = applyBoardAction(
      replaceBoard(withPost, paused),
      { type: "resume", id: "b" },
      200,
    );
    expect(prepareBoardTurn(resumed, "b", 300).status).toBe("paused");
  });
  it("rejects multiple writers, handle collisions, and environment project changes", () => {
    expect(() => open({ seats: seats.map((s) => ({ ...s, writer: true })) })).toThrow(/one seat/);
    expect(() => open({ seats: [...seats, { ...seats[2]!, id: "QA" }] })).toThrow(/unique/);
    const paused = applyBoardAction(open(), { type: "pause", id: "b" }, 2);
    expect(() =>
      applyBoardAction(
        paused,
        { type: "configure", id: "b", config: { ...config, projectId: ProjectId.make("another") } },
        3,
      ),
    ).toThrow();
  });
  it("does not refund spent quota after a prior board pauses or finishes, and keeps manual caps isolated per board", () => {
    const budgets = seats.map((s) => ({
      seatId: s.id,
      pool: "one",
      remainingTokens: 100,
      estimate: 30,
    }));
    const dev = prepareBoardTurn(open({ budgets }), "b", 2);
    const finished = finishBoardTurn(dev, { text: "ok", tokens: 60 }, 3);
    const stopped = applyBoardAction({ boards: [finished] }, { type: "stop", id: "b" }, 4);
    const second = applyBoardAction(
      stopped,
      { type: "start", id: "two", config: { ...config, budgets } },
      5,
    );
    expect(prepareBoardTurn(second, "two", 6).status).toBe("paused");

    // A tighter manual cap on a second running board must not throttle the first board.
    const boardA = open({ budgets }, { boards: [] }, "a").boards[0]!;
    const manualCap = seats.map((s) => ({
      seatId: s.id,
      pool: "one",
      remainingTokens: 10,
      estimate: 5,
    }));
    const withManual = applyBoardAction(
      { boards: [boardA] },
      { type: "start", id: "manual", config: { ...config, budgets: manualCap } },
      2,
    );
    expect(prepareBoardTurn(withManual, "a", 3).active).toBe("dev");
  });
  it("delivers hidden peer reviews on follow-up turns after independent initial review", () => {
    const dev = prepareBoardTurn(open(), "b", 1);
    const audit = prepare(reply(dev, "Patched"));
    const qaFirst = prepare(reply(audit, "Audit spotted a race condition"));
    expect(boardPrompt(qaFirst, seats[2]!)).not.toContain("Audit spotted a race condition");
    const qaDone = reply(qaFirst, "@audit Let's compare notes");
    const auditSecond = prepare(qaDone);
    const qaSecond = prepare(reply(auditSecond, "@qa Can you re-check my earlier note?"));
    const followUpPrompt = boardPrompt(qaSecond, seats[2]!);
    expect(followUpPrompt).toContain("Audit spotted a race condition");
    expect(followUpPrompt).not.toContain("@audit Let's compare notes");
  });
  it("reports deadline reason when an unmetered non-autoAssign seat is too late, clears ratings, and scopes interrupted thread notices", () => {
    const first = prepareBoardTurn(open({ autoAssign: false, deadline: 1000 }), "b", 10);
    const finished = finishBoardTurn(
      first,
      { text: "@qa done", threadId: ThreadId.make("t-dev"), durationMs: 600 },
      20,
    );
    const rated = applyBoardAction(
      { boards: [finished] },
      { type: "rate", id: "b", postId: "1", rating: true },
      25,
    );
    expect(rated.boards[0]!.posts[0]!.rating).toBe(true);
    const unrated = applyBoardAction(
      rated,
      { type: "rate", id: "b", postId: "1", rating: null },
      26,
    );
    expect(unrated.boards[0]!.posts[0]!.rating).toBeUndefined();

    // Non-autoAssign dev is too late (800 + 600 > 1000), while qa has no duration samples.
    const nextDev = applyBoardAction(
      { boards: [finished] },
      { type: "post", id: "b", text: "@dev @qa follow up" },
      30,
    );
    const paused = prepareBoardTurn(nextDev, "b", 800);
    expect(paused.status).toBe("paused");
    expect(paused.reason).toBe("Not enough time before deadline");

    // Seat-scoped interruption notice only shows for the interrupted seat.
    const interrupted: BoardState = {
      ...finished,
      activeThreadId: ThreadId.make("t-interrupted"),
      activeThreadSeat: "dev",
    };
    expect(boardPrompt(interrupted, seats[0]!)).toContain("t-interrupted");
    expect(boardPrompt(interrupted, seats[2]!)).not.toContain("t-interrupted");
  });
  it("guards resume and waking a done board against turn limit and expired deadlines", () => {
    const b1 = prepareBoardTurn(open({ maxTurns: 2, autoAssign: false }), "b", 1);
    const b2 = prepare(reply(b1, "@qa check"));
    const done = reply(b2, "all set");
    expect(done.status).toBe("done");
    expect(() => applyBoardAction({ boards: [done] }, { type: "resume", id: "b" }, 500)).toThrow(
      /max turns/i,
    );
    const posted = applyBoardAction(
      { boards: [done] },
      { type: "post", id: "b", text: "@dev one more thing" },
      501,
    );
    expect(posted.boards[0]!.status).toBe("paused");
    expect(posted.boards[0]!.reason).toBe("Turn limit reached");
  });

  it("builds workflow presets while preserving per-seat model selections and host writer constraints", () => {
    const overnight = getAgentBoardPreset("overnight_build");
    expect(AGENT_BOARD_PRESETS.map((preset) => preset.id)).toEqual([
      "overnight_build",
      "architecture_review",
      "discussion",
    ]);
    expect(overnight.maxTurns).toBe(24);
    expect(overnight.preferResetDeadline).toBe(true);
    expect(overnight.goalTemplate).toContain("- [ ]");

    const customSeats = [
      { ...seats[0]!, modelSelection: { ...modelSelection, model: "neon-pro" } },
      { ...seats[1]!, modelSelection: { ...modelSelection, model: "claude-opus" } },
    ];
    const pcSeats = buildPresetBoardSeats({
      presetId: "overnight_build",
      existingSeats: customSeats,
      fallbackSelection: modelSelection,
      isLocalMobileHost: false,
    });
    expect(pcSeats.map((s) => s.id)).toEqual(["Kai", "Mio", "Ren"]);
    expect(pcSeats.filter((s) => s.writer).map((s) => s.id)).toEqual(["Kai"]);
    expect(pcSeats[0]?.modelSelection.model).toBe("neon-pro");
    expect(pcSeats[1]?.modelSelection.model).toBe("claude-opus");
    expect(pcSeats[2]?.modelSelection.model).toBe("neon-pro");
    expect(pcSeats[0]?.role).toContain("self-healing verification loop");

    const mobileSeats = buildPresetBoardSeats({
      presetId: "overnight_build",
      existingSeats: customSeats,
      fallbackSelection: modelSelection,
      isLocalMobileHost: true,
      lowercaseHandles: true,
    });
    expect(mobileSeats.map((s) => s.id)).toEqual(["kai", "mio", "ren"]);
    expect(mobileSeats.some((s) => s.writer)).toBe(false);
    expect(mobileSeats[0]?.role).toContain("without editing files");
    expect(mobileSeats[0]?.role).not.toContain("Implement minimal, decoupled diffs");

    const mobileReviewSeats = buildPresetBoardSeats({
      presetId: "architecture_review",
      existingSeats: customSeats,
      fallbackSelection: modelSelection,
      isLocalMobileHost: true,
    });
    expect(mobileReviewSeats.some((s) => s.writer)).toBe(false);
    expect(mobileReviewSeats[0]?.role).toContain("without editing files");
    expect(mobileReviewSeats[0]?.role).not.toContain("Implement the requested changes");
  });
});
