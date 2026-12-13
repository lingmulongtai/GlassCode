import { describe, expect, it } from "vite-plus/test";

import {
  deriveContentRevealOffset,
  deriveGlassMorphAnchorPin,
  interpolateGlassMorphFrame,
} from "../../components/ui/glassMorph";
import {
  COMPOSER_POPOVER_CORNER_RADIUS,
  COMPOSER_POPOVER_GAP,
  COMPOSER_POPOVER_ORIGIN,
  resolveComposerPopoverMorphFrames,
} from "./composerPopoverMotion";

describe("composerPopoverMotion", () => {
  it("anchors the start frame flush to the composer top edge and grows upward to final height", () => {
    const result = resolveComposerPopoverMorphFrames({
      anchorX: 16,
      anchorY: 540,
      anchorWidth: 360,
      contentHeight: 196,
    });

    expect(result).not.toBeNull();
    const { startFrame, finalFrame, maxHeight } = result!;
    expect(maxHeight).toBe(540 - COMPOSER_POPOVER_GAP);

    // Start frame sits flush on composer top edge (y = 540) at full composer width.
    expect(startFrame.left).toBe(16);
    expect(startFrame.width).toBe(360);
    expect(startFrame.top + startFrame.height).toBe(540);
    expect(startFrame.height).toBe(24);
    expect(startFrame.cornerRadius).toBe(12);

    // Final frame lifts cleanly above the composer by COMPOSER_POPOVER_GAP.
    expect(finalFrame.left).toBe(16);
    expect(finalFrame.width).toBe(360);
    expect(finalFrame.height).toBe(196);
    expect(finalFrame.top + finalFrame.height).toBe(540 - COMPOSER_POPOVER_GAP);
    expect(finalFrame.cornerRadius).toBe(COMPOSER_POPOVER_CORNER_RADIUS);

    // Every interpolated frame grows monotonically with valid clamped corner radius.
    let prevHeight = startFrame.height;
    for (const p of [0.25, 0.5, 0.75, 1]) {
      const mid = interpolateGlassMorphFrame(startFrame, finalFrame, p);
      expect(mid.height).toBeGreaterThanOrEqual(prevHeight);
      expect(mid.cornerRadius).toBeLessThanOrEqual(Math.min(mid.width, mid.height) * 0.5);
      prevHeight = mid.height;
    }
  });

  it("clamps tall popovers to available space above the composer and rejects degenerate geometry", () => {
    const clamped = resolveComposerPopoverMorphFrames({
      anchorX: 12,
      anchorY: 108,
      anchorWidth: 340,
      contentHeight: 220,
    });
    expect(clamped).not.toBeNull();
    expect(clamped!.finalFrame.height).toBe(100);
    expect(clamped!.finalFrame.top).toBe(0);

    expect(
      resolveComposerPopoverMorphFrames({
        anchorX: 12,
        anchorY: 4,
        anchorWidth: 340,
        contentHeight: 120,
      }),
    ).toBeNull();
    expect(
      resolveComposerPopoverMorphFrames({
        anchorX: 12,
        anchorY: 400,
        anchorWidth: 0,
        contentHeight: 120,
      }),
    ).toBeNull();
  });

  it("pins fixed-size content to the bottom edge so the moving top clip reveals rows upward", () => {
    expect(deriveGlassMorphAnchorPin(COMPOSER_POPOVER_ORIGIN)).toEqual({
      horizontal: "center",
      vertical: "bottom",
      pinX: 0.5,
      pinY: 1,
    });
    expect(deriveContentRevealOffset(COMPOSER_POPOVER_ORIGIN)).toEqual({ x: 0, y: 6 });
  });
});
