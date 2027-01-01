import type { ThreebotExpressionId } from "./threebotAppearance";
import type { ThreebotCompanionDockAnchor } from "./threebotTypes";

export interface ThreebotPipBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface ThreebotPipSnapResult {
  readonly side: "left" | "right";
  readonly yRatio: number;
  readonly x: number;
  readonly y: number;
}

export interface ThreebotThreadPipSnapResult {
  readonly slot: "left" | "center" | "right";
  readonly x: number;
  readonly y: number;
}

export type ThreebotTapMotionKind =
  | "squish"
  | "hop"
  | "tilt_left"
  | "pop"
  | "double_hop"
  | "tilt_right"
  | "pulse"
  | "wiggle";

export interface ThreebotTapReaction {
  readonly id: string;
  readonly expression: ThreebotExpressionId;
  readonly motion: ThreebotTapMotionKind;
  readonly durationMs: number;
}

export const THREEBOT_TAP_REACTIONS: readonly ThreebotTapReaction[] = [
  { id: "wink", expression: "wink", motion: "squish", durationMs: 460 },
  { id: "happy", expression: "happy", motion: "hop", durationMs: 520 },
  { id: "cheeky", expression: "cheeky", motion: "tilt_left", durationMs: 560 },
  { id: "surprised", expression: "surprised", motion: "pop", durationMs: 480 },
  { id: "excited", expression: "excited", motion: "double_hop", durationMs: 580 },
  { id: "curious", expression: "curious", motion: "tilt_right", durationMs: 540 },
  { id: "love", expression: "love", motion: "pulse", durationMs: 600 },
  { id: "cat_purr", expression: "cat_purr", motion: "wiggle", durationMs: 560 },
] as const;

export function pickNextThreebotTapReaction(
  previousId: string | null,
  randomValue = Math.random(),
): ThreebotTapReaction {
  const candidates =
    previousId && THREEBOT_TAP_REACTIONS.length > 1
      ? THREEBOT_TAP_REACTIONS.filter((entry) => entry.id !== previousId)
      : THREEBOT_TAP_REACTIONS;
  const clamped = Number.isFinite(randomValue) ? Math.max(0, Math.min(0.999999, randomValue)) : 0;
  const index = Math.floor(clamped * candidates.length);
  return candidates[index] ?? THREEBOT_TAP_REACTIONS[0]!;
}

/**
 * Apple UIScrollView / iOS PiP progressive rubber-band damping: tracks finger 1:1 inside
 * `[min, max]` and applies smooth asymptotic resistance past the edges (no hard brick wall).
 */
export function rubberBandClamp(value: number, min: number, max: number, dimension = 240): number {
  "worklet";
  const span = dimension > 1 ? dimension : 240;
  const coefficient = 0.55;
  if (value < min) {
    const excess = min - value;
    return min - (excess * span * coefficient) / (span + coefficient * excess);
  }
  if (value > max) {
    const excess = value - max;
    return max + (excess * span * coefficient) / (span + coefficient * excess);
  }
  return value;
}

export function computeHomePipBounds(input: {
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly orbSize: number;
  readonly topOffset: number;
  readonly bottomClearance: number;
  readonly edgeInset: number;
}): ThreebotPipBounds {
  "worklet";
  const minX = Math.max(8, input.edgeInset);
  const maxX = Math.max(minX, input.windowWidth - input.edgeInset - input.orbSize);
  const minY = Math.max(8, input.topOffset);
  const maxY = Math.max(
    minY,
    input.windowHeight - Math.max(16, input.bottomClearance) - input.orbSize,
  );
  return { minX, maxX, minY, maxY };
}

export function resolveHomePipPosition(
  dock: ThreebotCompanionDockAnchor | null | undefined,
  bounds: ThreebotPipBounds,
): { readonly x: number; readonly y: number; readonly side: "left" | "right" } {
  "worklet";
  const side = dock?.side === "left" ? "left" : "right";
  const yRatio =
    typeof dock?.yRatio === "number" && Number.isFinite(dock.yRatio)
      ? Math.max(0, Math.min(1, dock.yRatio))
      : 0;
  const x = side === "left" ? bounds.minX : bounds.maxX;
  const y = bounds.minY + (bounds.maxY - bounds.minY) * yRatio;
  return { x, y, side };
}

/**
 * Projects release velocity like iOS Picture-in-Picture and snaps horizontally to the nearest
 * left/right screen edge while clamping smoothly vertically inside safe bounds.
 */
export function computeHomePipSnapTarget(input: {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly bounds: ThreebotPipBounds;
}): ThreebotPipSnapResult {
  "worklet";
  const projectionSec = 0.14;
  const projectedX = input.x + input.vx * projectionSec;
  const projectedY = input.y + input.vy * projectionSec;
  const midX = (input.bounds.minX + input.bounds.maxX) * 0.5;
  const side: "left" | "right" = projectedX < midX ? "left" : "right";
  const x = side === "left" ? input.bounds.minX : input.bounds.maxX;
  const y = Math.max(input.bounds.minY, Math.min(input.bounds.maxY, projectedY));
  const spanY = Math.max(1, input.bounds.maxY - input.bounds.minY);
  const yRatio = Math.max(0, Math.min(1, (y - input.bounds.minY) / spanY));
  return { side, yRatio, x, y };
}

/**
 * Thread companion PiP snap: allows unrestricted damped drag anywhere across the thread canvas
 * and snaps cleanly to top-center (resting below the header) or a left/right PiP edge position
 * so the user can effortlessly tuck the companion out of the way of messages.
 */
export function computeThreadPipSnapTarget(input: {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly bounds: ThreebotPipBounds;
}): ThreebotThreadPipSnapResult {
  "worklet";
  const projectionSec = 0.13;
  const projectedX = input.x + input.vx * projectionSec;
  const projectedY = input.y + input.vy * projectionSec;
  const spanX = Math.max(1, input.bounds.maxX - input.bounds.minX);
  const normalizedX = (projectedX - input.bounds.minX) / spanX;
  const centerX = (input.bounds.minX + input.bounds.maxX) * 0.5;
  const clampedY = Math.max(input.bounds.minY, Math.min(input.bounds.maxY, projectedY));

  if (normalizedX < 0.28) {
    return { slot: "left", x: input.bounds.minX, y: clampedY };
  }
  if (normalizedX > 0.72) {
    return { slot: "right", x: input.bounds.maxX, y: clampedY };
  }
  return { slot: "center", x: centerX, y: input.bounds.minY };
}
