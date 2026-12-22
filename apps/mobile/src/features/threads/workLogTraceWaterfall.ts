import * as DateTime from "effect/DateTime";
import type { ThreadFeedActivity } from "@t3tools/client-runtime/work-log/thread-feed";

export type WorkLogTraceBarTone = "default" | "slow" | "failure";

export interface WorkLogTraceWaterfallEntry {
  readonly durationMs: number;
  readonly offsetFraction: number;
  readonly widthFraction: number;
  /** Render the proportional waterfall bar only when comparing 2+ timed calls in a group. */
  readonly showBar: boolean;
  readonly tone: WorkLogTraceBarTone;
}

const MIN_VISIBLE_BAR_FRACTION = 0.12;
const MIN_TIMELINE_DENSITY_RATIO = 0.05;
const SLOW_SHARE_THRESHOLD = 0.65;
const SLOW_DURATION_THRESHOLD_MS = 1_000;

interface RawSpan {
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly failed: boolean;
}

function extractActivitySpan(
  row: Pick<ThreadFeedActivity, "id" | "toolLike" | "status" | "projectedItem">,
): RawSpan | null {
  if (!row.toolLike) return null;
  const { startedAt, completedAt } = row.projectedItem.item;
  if (startedAt === null || completedAt === null) return null;
  const startMs = DateTime.toEpochMillis(startedAt);
  const endMs = DateTime.toEpochMillis(completedAt);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  const durationMs = endMs - startMs;
  if (durationMs <= 0) return null;
  return {
    id: row.id,
    startMs,
    endMs,
    durationMs,
    failed: row.status === "failure",
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function deriveWorkLogTraceWaterfall(
  activities: ReadonlyArray<
    Pick<ThreadFeedActivity, "id" | "toolLike" | "status" | "projectedItem">
  >,
): ReadonlyMap<string, WorkLogTraceWaterfallEntry> {
  const spans: RawSpan[] = [];
  for (const activity of activities) {
    const span = extractActivitySpan(activity);
    if (span !== null) spans.push(span);
  }
  if (spans.length === 0) return new Map();

  let groupStartMs = Number.POSITIVE_INFINITY;
  let groupEndMs = Number.NEGATIVE_INFINITY;
  let maxDurationMs = 0;
  let totalDurationMs = 0;

  for (const span of spans) {
    if (span.startMs < groupStartMs) groupStartMs = span.startMs;
    if (span.endMs > groupEndMs) groupEndMs = span.endMs;
    if (span.durationMs > maxDurationMs) maxDurationMs = span.durationMs;
    totalDurationMs += span.durationMs;
  }

  const showBar = spans.length >= 2;
  const groupSpanMs = groupEndMs - groupStartMs;
  const useTimeline =
    showBar && groupSpanMs > 0 && totalDurationMs / groupSpanMs >= MIN_TIMELINE_DENSITY_RATIO;

  const result = new Map<string, WorkLogTraceWaterfallEntry>();
  for (const span of spans) {
    const tone: WorkLogTraceBarTone = span.failed
      ? "failure"
      : maxDurationMs >= SLOW_DURATION_THRESHOLD_MS &&
          span.durationMs / maxDurationMs >= SLOW_SHARE_THRESHOLD
        ? "slow"
        : "default";

    if (!showBar) {
      result.set(span.id, {
        durationMs: span.durationMs,
        offsetFraction: 0,
        widthFraction: 1,
        showBar: false,
        tone,
      });
      continue;
    }

    if (useTimeline) {
      const rawWidth = clamp01(span.durationMs / groupSpanMs);
      const widthFraction = Math.min(1, Math.max(MIN_VISIBLE_BAR_FRACTION, rawWidth));
      const rawOffset = clamp01((span.startMs - groupStartMs) / groupSpanMs);
      const offsetFraction = Math.min(rawOffset, 1 - widthFraction);
      result.set(span.id, {
        durationMs: span.durationMs,
        offsetFraction,
        widthFraction,
        showBar: true,
        tone,
      });
    } else {
      const rawWidth = maxDurationMs > 0 ? clamp01(span.durationMs / maxDurationMs) : 1;
      const widthFraction = Math.min(1, Math.max(MIN_VISIBLE_BAR_FRACTION, rawWidth));
      result.set(span.id, {
        durationMs: span.durationMs,
        offsetFraction: 0,
        widthFraction,
        showBar: true,
        tone,
      });
    }
  }

  return result;
}
