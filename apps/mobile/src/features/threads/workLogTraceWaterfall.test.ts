import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveWorkLogTraceWaterfall } from "./workLogTraceWaterfall";

type WaterfallRow = Parameters<typeof deriveWorkLogTraceWaterfall>[0][number];

function makeRow(input: {
  readonly id: string;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly toolLike?: boolean;
  readonly status?: "success" | "failure" | "neutral" | null;
}): WaterfallRow {
  return {
    id: input.id,
    toolLike: input.toolLike ?? true,
    status: input.status ?? "success",
    projectedItem: {
      item: {
        startedAt: input.startedAt === null ? null : DateTime.makeUnsafe(input.startedAt),
        completedAt: input.completedAt === null ? null : DateTime.makeUnsafe(input.completedAt),
      },
    } as WaterfallRow["projectedItem"],
  };
}

describe("deriveWorkLogTraceWaterfall", () => {
  it("returns no entries when timestamps are absent, zero-length, or non-tool", () => {
    const entries = deriveWorkLogTraceWaterfall([
      makeRow({ id: "missing", startedAt: null, completedAt: null }),
      makeRow({
        id: "in-progress",
        startedAt: "2026-12-22T00:00:00.000Z",
        completedAt: null,
      }),
      makeRow({
        id: "zero-span",
        startedAt: "2026-12-22T00:00:01.000Z",
        completedAt: "2026-12-22T00:00:01.000Z",
      }),
      makeRow({
        id: "non-tool",
        startedAt: "2026-12-22T00:00:00.000Z",
        completedAt: "2026-12-22T00:00:02.000Z",
        toolLike: false,
      }),
    ]);

    expect(entries.size).toBe(0);
  });

  it("exposes duration without a comparison bar for a single timed call", () => {
    const entries = deriveWorkLogTraceWaterfall([
      makeRow({
        id: "solo",
        startedAt: "2026-12-22T00:00:00.000Z",
        completedAt: "2026-12-22T00:00:00.420Z",
      }),
    ]);

    expect(entries.get("solo")).toEqual({
      durationMs: 420,
      offsetFraction: 0,
      widthFraction: 1,
      showBar: false,
      tone: "default",
    });
  });

  it("computes sequential timeline waterfall offsets, clamps tiny trailing spans, and flags slow/failed calls", () => {
    const entries = deriveWorkLogTraceWaterfall([
      makeRow({
        id: "fast-read",
        startedAt: "2026-12-22T00:00:00.000Z",
        completedAt: "2026-12-22T00:00:01.000Z",
      }),
      makeRow({
        id: "slow-test",
        startedAt: "2026-12-22T00:00:01.000Z",
        completedAt: "2026-12-22T00:00:04.000Z",
      }),
      makeRow({
        id: "tiny-tail",
        startedAt: "2026-12-22T00:00:04.000Z",
        completedAt: "2026-12-22T00:00:04.100Z",
        status: "failure",
      }),
    ]);

    const first = entries.get("fast-read")!;
    const second = entries.get("slow-test")!;
    const third = entries.get("tiny-tail")!;

    expect(first.showBar).toBe(true);
    expect(first.offsetFraction).toBeCloseTo(0, 5);
    expect(first.widthFraction).toBeCloseTo(1000 / 4100, 5);
    expect(first.tone).toBe("default");

    expect(second.offsetFraction).toBeCloseTo(1000 / 4100, 5);
    expect(second.widthFraction).toBeCloseTo(3000 / 4100, 5);
    expect(second.tone).toBe("slow");

    expect(third.widthFraction).toBeCloseTo(0.12, 5);
    expect(third.offsetFraction + third.widthFraction).toBeLessThanOrEqual(1 + 1e-9);
    expect(third.tone).toBe("failure");
  });

  it("falls back to proportional bars when an idle pause dominates the group span", () => {
    const entries = deriveWorkLogTraceWaterfall([
      makeRow({
        id: "before-pause",
        startedAt: "2026-12-22T00:00:00.000Z",
        completedAt: "2026-12-22T00:00:00.500Z",
      }),
      makeRow({
        id: "after-pause",
        startedAt: "2026-12-22T00:05:00.000Z",
        completedAt: "2026-12-22T00:05:02.000Z",
      }),
    ]);

    expect(entries.get("before-pause")).toMatchObject({
      durationMs: 500,
      offsetFraction: 0,
      widthFraction: 0.25,
      showBar: true,
      tone: "default",
    });
    expect(entries.get("after-pause")).toMatchObject({
      durationMs: 2000,
      offsetFraction: 0,
      widthFraction: 1,
      showBar: true,
      tone: "slow",
    });
  });
});
