import { describe, expect, it } from "vite-plus/test";

import {
  computeDialogMorphFrame,
  DIALOG_CORNER_RADIUS,
  DIALOG_START_HEIGHT_RATIO,
  DIALOG_START_RADIUS_RATIO,
  DIALOG_START_WIDTH_RATIO,
} from "./dialogMotion.android";

describe("computeDialogMorphFrame", () => {
  it("morphs width, height, and corner radius around center from a smaller rounded rect to final size", () => {
    const start = computeDialogMorphFrame({
      progress: 0,
      finalWidth: 340,
      finalHeight: 220,
      finalRadius: DIALOG_CORNER_RADIUS,
    });
    expect(start.width).toBeCloseTo(340 * DIALOG_START_WIDTH_RATIO, 2);
    expect(start.height).toBeCloseTo(220 * DIALOG_START_HEIGHT_RATIO, 2);
    expect(start.borderRadius).toBeCloseTo(DIALOG_CORNER_RADIUS * DIALOG_START_RADIUS_RATIO, 2);
    expect(start.frameOpacity).toBe(0);
    expect(start.contentOpacity).toBe(0);

    const mid = computeDialogMorphFrame({
      progress: 0.5,
      finalWidth: 340,
      finalHeight: 220,
      finalRadius: DIALOG_CORNER_RADIUS,
    });
    expect(mid.width).toBeGreaterThan(start.width);
    expect(mid.width).toBeLessThan(340);
    expect(mid.height).toBeGreaterThan(start.height);
    expect(mid.height).toBeLessThan(220);
    expect(mid.borderRadius).toBeGreaterThan(start.borderRadius);
    expect(mid.borderRadius).toBeLessThan(DIALOG_CORNER_RADIUS);
    // Glass materializes well before morph ends; opacity is not the entrance.
    expect(mid.frameOpacity).toBe(1);
    expect(mid.contentOpacity).toBeGreaterThan(0);
    expect(mid.contentOpacity).toBeLessThan(1);

    const end = computeDialogMorphFrame({
      progress: 1,
      finalWidth: 340,
      finalHeight: 220,
      finalRadius: DIALOG_CORNER_RADIUS,
    });
    expect(end.width).toBe(340);
    expect(end.height).toBe(220);
    expect(end.borderRadius).toBe(DIALOG_CORNER_RADIUS);
    expect(end.frameOpacity).toBe(1);
    expect(end.contentOpacity).toBe(1);
  });

  it("clamps corner radius to half the shortest dimension and bounds spring overshoot", () => {
    const tiny = computeDialogMorphFrame({
      progress: 0.5,
      finalWidth: 30,
      finalHeight: 24,
      finalRadius: 28,
    });
    expect(tiny.borderRadius).toBeLessThanOrEqual(Math.min(tiny.width, tiny.height) * 0.5);

    const overshot = computeDialogMorphFrame({
      progress: 1.5,
      finalWidth: 300,
      finalHeight: 200,
    });
    expect(overshot.width).toBeCloseTo(
      300 * (DIALOG_START_WIDTH_RATIO + (1 - DIALOG_START_WIDTH_RATIO) * 1.06),
      2,
    );
    expect(overshot.borderRadius).toBe(DIALOG_CORNER_RADIUS);
    expect(overshot.frameOpacity).toBe(1);
    expect(overshot.contentOpacity).toBe(1);
  });

  it("keeps fixed final geometry and cross-fades only when reduceMotion is enabled", () => {
    const frame = computeDialogMorphFrame({
      progress: 0.35,
      finalWidth: 340,
      finalHeight: 220,
      finalRadius: 28,
      reduceMotion: true,
    });
    expect(frame.width).toBe(340);
    expect(frame.height).toBe(220);
    expect(frame.borderRadius).toBe(28);
    expect(frame.frameOpacity).toBeCloseTo(0.35, 5);
    expect(frame.contentOpacity).toBeCloseTo(0.35, 5);
  });

  it("handles zero or non-finite inputs safely", () => {
    const frame = computeDialogMorphFrame({
      progress: Number.NaN,
      finalWidth: 0,
      finalHeight: -10,
    });
    expect(frame.width).toBe(0);
    expect(frame.height).toBe(0);
    expect(frame.frameOpacity).toBe(0);
    expect(frame.contentOpacity).toBe(0);
  });
});
