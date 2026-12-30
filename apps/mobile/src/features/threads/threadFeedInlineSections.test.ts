import { describe, expect, it } from "vite-plus/test";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  createThreadFeedGrouping,
  type PendingFoldFeedEntry,
  type PendingThreadFeedEntry,
  type ThreadFeedRow,
} from "./pending-thread-feed";
import { interleaveInlineSections, type ThreadFeedInlineSection } from "./threadFeedInlineSections";

function makeMessageRow(
  id: string,
  createdAt: string,
  role: "user" | "assistant" = "user",
): PendingThreadFeedEntry {
  return {
    type: "message",
    id,
    createdAt,
    message: {
      id: MessageId.make(id),
      role,
      text: id,
      attachments: [],
      createdAt,
      updatedAt: createdAt,
      runId: null,
      streaming: false,
      visibility: "local",
      sourceThreadId: ThreadId.make("thread"),
    },
  };
}

function makeSection(id: string, timestampMs: number): ThreadFeedInlineSection {
  return {
    id,
    timestampMs,
    render: () => id,
  };
}

describe("interleaveInlineSections", () => {
  it("returns the exact same feed array reference when sections are empty or undefined", () => {
    const feed: ReadonlyArray<ThreadFeedRow> = [
      makeMessageRow("m1", "2026-12-30T19:30:00.000Z"),
      makeMessageRow("m2", "2026-12-30T19:51:00.000Z", "assistant"),
    ];

    expect(interleaveInlineSections(feed, undefined)).toBe(feed);
    expect(interleaveInlineSections(feed, [])).toBe(feed);
  });

  it("interleaves an ended Team board chronologically between older and newer messages", () => {
    const earlier = makeMessageRow("msg-1930", "2026-12-30T19:30:00.000Z", "user");
    const later = makeMessageRow("msg-1951", "2026-12-30T19:51:00.000Z", "user");
    const endedTs = Date.parse("2026-12-30T19:44:00.000Z");
    const endedBoard = makeSection("team-board-ended", endedTs);

    const interleaved = interleaveInlineSections([earlier, later], [endedBoard]);

    expect(interleaved.map((row) => row.id)).toEqual(["msg-1930", "team-board-ended", "msg-1951"]);
    const boardRow = interleaved[1];
    expect(boardRow?.type).toBe("inline-section");
    if (boardRow?.type === "inline-section") {
      expect(boardRow.createdAt).toBe("2026-12-30T19:44:00.000Z");
      expect(boardRow.render).toBe(endedBoard.render);
    }
  });

  it("keeps a live running Team board at the very bottom after all messages", () => {
    const msg1 = makeMessageRow("msg-1", "2026-12-30T19:30:00.000Z", "user");
    const msg2 = makeMessageRow("msg-2", "2026-12-30T19:51:00.000Z", "assistant");
    const liveBoard = makeSection("team-board-live", Number.MAX_SAFE_INTEGER);

    const interleaved = interleaveInlineSections([msg1, msg2], [liveBoard]);

    expect(interleaved.map((row) => row.id)).toEqual(["msg-1", "msg-2", "team-board-live"]);
    const last = interleaved[2];
    expect(last?.type).toBe("inline-section");
    if (last?.type === "inline-section") {
      expect(Number.isFinite(Date.parse(last.createdAt))).toBe(true);
    }
  });

  it("interleaves multiple boards at different timestamps in chronological order with id tie-breaking", () => {
    const feed: ReadonlyArray<ThreadFeedRow> = [
      makeMessageRow("msg-1900", "2026-12-30T19:00:00.000Z"),
      makeMessageRow("msg-1930", "2026-12-30T19:30:00.000Z"),
      makeMessageRow("msg-2000", "2026-12-30T20:00:00.000Z"),
    ];

    const sections: ReadonlyArray<ThreadFeedInlineSection> = [
      makeSection("live", Number.MAX_SAFE_INTEGER),
      makeSection("board-b", Date.parse("2026-12-30T19:15:00.000Z")),
      makeSection("board-late", Date.parse("2026-12-30T19:45:00.000Z")),
      makeSection("board-a", Date.parse("2026-12-30T19:15:00.000Z")),
      makeSection("board-before-all", Date.parse("2026-12-30T18:50:00.000Z")),
    ];

    const interleaved = interleaveInlineSections(feed, sections);

    expect(interleaved.map((row) => row.id)).toEqual([
      "board-before-all",
      "msg-1900",
      "board-a",
      "board-b",
      "msg-1930",
      "board-late",
      "msg-2000",
      "live",
    ]);
  });

  it("returns just the sorted inline sections when the feed is empty", () => {
    const sections: ReadonlyArray<ThreadFeedInlineSection> = [
      makeSection("live", Number.MAX_SAFE_INTEGER),
      makeSection("ended", Date.parse("2026-12-30T19:44:00.000Z")),
    ];

    const interleaved = interleaveInlineSections([], sections);

    expect(interleaved.map((row) => ({ type: row.type, id: row.id }))).toEqual([
      { type: "inline-section", id: "ended" },
      { type: "inline-section", id: "live" },
    ]);
  });

  it("places pending-fold and thinking rows with NaN timestamps after historical sections and before active ones", () => {
    const msg = makeMessageRow("msg-1930", "2026-12-30T19:30:00.000Z");
    const pendingFold: PendingFoldFeedEntry = {
      type: "pending-fold",
      id: "pending-fold:msg-1930",
      createdAt: "",
      messageId: "msg-1930",
    };
    const thinking: PendingThreadFeedEntry = {
      type: "thinking",
      id: "live-activity",
      createdAt: "",
      runId: null,
    };
    const sections: ReadonlyArray<ThreadFeedInlineSection> = [
      makeSection("ended-1944", Date.parse("2026-12-30T19:44:00.000Z")),
      makeSection("live", Number.MAX_SAFE_INTEGER),
    ];

    const interleaved = interleaveInlineSections([msg, pendingFold, thinking], sections);

    expect(interleaved.map((row) => row.id)).toEqual([
      "msg-1930",
      "ended-1944",
      "pending-fold:msg-1930",
      "live-activity",
      "live",
    ]);
  });

  it("integrates cleanly with createThreadFeedGrouping without grouping across inline sections", () => {
    const group = createThreadFeedGrouping();
    const earlier = makeMessageRow("u1", "2026-12-30T19:30:00.000Z", "user");
    const later = makeMessageRow("u2", "2026-12-30T19:51:00.000Z", "user");
    const endedBoard = makeSection("team-board-ended", Date.parse("2026-12-30T19:44:00.000Z"));

    const grouped = group(interleaveInlineSections([earlier, later], [endedBoard]), {});

    expect(grouped.map((row) => row.type)).toEqual(["message", "inline-section", "message"]);
    expect(grouped[0]?.userMessageGrouping.groupedWithNext).toBe(false);
    expect(grouped[1]?.terminalAssistant).toBe(false);
    expect(grouped[1]?.failedRun).toBe(false);
    expect(grouped[1]?.userMessageGrouping.groupedWithPrevious).toBe(false);
    expect(grouped[1]?.userMessageGrouping.groupedWithNext).toBe(false);
    expect(grouped[2]?.userMessageGrouping.groupedWithPrevious).toBe(false);
  });
});
