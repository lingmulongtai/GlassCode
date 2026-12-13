import { describe, expect, it } from "vite-plus/test";

import {
  deriveMenuHorizontalPlacement,
  deriveMenuTransformOrigin,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import {
  GLASS_MORPH_CONSTANTS,
  clampCornerRadius,
  computeSpringDampingRatio,
  deriveContentRevealOffset,
  deriveGlassMorphAnchorPin,
  deriveGlassMorphStartFrame,
  deriveOpenContentDelayMs,
  interpolateGlassMorphFrame,
  resolveMenuFinalRect,
  selectDominantMorphAxis,
} from "./glassMorph";

describe("glassMorph spring physics", () => {
  it("uses damping ratio near 0.8 for open (tasteful overshoot) and >= 1.0 for close (no overshoot)", () => {
    const openZeta = computeSpringDampingRatio(GLASS_MORPH_CONSTANTS.openSpring);
    const closeZeta = computeSpringDampingRatio(GLASS_MORPH_CONSTANTS.closeSpring);
    const resizeZeta = computeSpringDampingRatio(GLASS_MORPH_CONSTANTS.resizeSpring);

    expect(openZeta).toBeGreaterThan(0.75);
    expect(openZeta).toBeLessThan(0.85);
    expect(closeZeta).toBeGreaterThanOrEqual(1);
    expect(GLASS_MORPH_CONSTANTS.closeSpring.overshootClamping).toBe(true);
    expect(GLASS_MORPH_CONSTANTS.closeSpring.stiffness).toBeGreaterThan(
      GLASS_MORPH_CONSTANTS.openSpring.stiffness,
    );
    expect(resizeZeta).toBeGreaterThan(0.84);
    expect(resizeZeta).toBeLessThan(0.95);
  });
});

describe("resolveMenuFinalRect and deriveGlassMorphStartFrame", () => {
  it("morphs a top-right header menu from the exact button rect while keeping the right edge attached", () => {
    const anchor = { x: 340, y: 46, width: 48, height: 48 };
    const { left, width } = deriveMenuHorizontalPlacement({
      anchorX: anchor.x,
      anchorWidth: anchor.width,
      overlayWidth: 400,
      desiredWidth: 220,
      margin: 12,
      hinge: null,
    });
    const verticalPlacement = deriveMenuVerticalPlacement({
      anchorY: anchor.y,
      anchorHeight: anchor.height,
      overlayHeight: 800,
      keyboardInset: 12,
      gap: 6,
      margin: 12,
      minHeight: 110,
    });
    const origin = deriveMenuTransformOrigin({
      anchorX: anchor.x,
      anchorY: anchor.y,
      anchorWidth: anchor.width,
      anchorHeight: anchor.height,
      menuLeft: left,
      menuWidth: width,
      verticalPlacement,
    });
    const finalRect = resolveMenuFinalRect({
      left,
      width,
      contentHeight: 240,
      overlayHeight: 800,
      verticalPlacement,
    });
    const start = deriveGlassMorphStartFrame({
      anchor,
      finalRect,
      origin,
      finalCornerRadius: 22,
    });
    const end = { ...finalRect, cornerRadius: 22 };

    // Starts directly on the 48x48 header button with circular radius 24.
    expect(start).toEqual({ left: 340, top: 46, width: 48, height: 48, cornerRadius: 24 });
    expect(finalRect).toEqual({ left: 168, top: 100, width: 220, height: 240 });

    // Anchored right edge stays invariant at every progress value, including spring overshoot.
    for (const p of [0, 0.35, 0.7, 1, 1.02]) {
      const frame = interpolateGlassMorphFrame(start, end, p);
      expect(frame.left + frame.width).toBeCloseTo(388, 4);
    }
    // At p=1, matches exact final rect with zero end pop.
    expect(interpolateGlassMorphFrame(start, end, 1)).toEqual(end);
    expect(deriveGlassMorphAnchorPin(origin)).toEqual({
      horizontal: "right",
      vertical: "top",
      pinX: 1,
      pinY: 0,
    });
    expect(deriveContentRevealOffset(origin)).toEqual({ x: 0, y: -6 });
  });

  it("morphs a bottom-left composer menu upward from the + button while keeping the left edge attached", () => {
    const anchor = { x: 16, y: 716, width: 44, height: 44 };
    const { left, width } = deriveMenuHorizontalPlacement({
      anchorX: anchor.x,
      anchorWidth: anchor.width,
      overlayWidth: 400,
      desiredWidth: 220,
      margin: 12,
      hinge: null,
    });
    const verticalPlacement = deriveMenuVerticalPlacement({
      anchorY: anchor.y,
      anchorHeight: anchor.height,
      overlayHeight: 800,
      keyboardInset: 12,
      gap: 6,
      margin: 12,
      minHeight: 110,
    });
    const origin = deriveMenuTransformOrigin({
      anchorX: anchor.x,
      anchorY: anchor.y,
      anchorWidth: anchor.width,
      anchorHeight: anchor.height,
      menuLeft: left,
      menuWidth: width,
      verticalPlacement,
    });
    const finalRect = resolveMenuFinalRect({
      left,
      width,
      contentHeight: 112,
      overlayHeight: 800,
      verticalPlacement,
    });
    const start = deriveGlassMorphStartFrame({
      anchor,
      finalRect,
      origin,
      finalCornerRadius: 22,
    });
    const end = { ...finalRect, cornerRadius: 22 };

    expect(start).toEqual({ left: 16, top: 716, width: 44, height: 44, cornerRadius: 22 });
    // Bottom edge = 800 - (800 - 716 + 6) = 710, so top = 710 - 112 = 598.
    expect(finalRect).toEqual({ left: 16, top: 598, width: 220, height: 112 });

    for (const p of [0, 0.5, 1, 1.02]) {
      const frame = interpolateGlassMorphFrame(start, end, p);
      expect(frame.left).toBeCloseTo(16, 4);
    }
    expect(interpolateGlassMorphFrame(start, end, 1)).toEqual(end);
    expect(deriveGlassMorphAnchorPin(origin)).toEqual({
      horizontal: "left",
      vertical: "bottom",
      pinX: 0,
      pinY: 1,
    });
    expect(deriveContentRevealOffset(origin)).toEqual({ x: 0, y: 6 });
  });

  it("morphs a composer model pill from its pill corner radius (18) to popover radius (22)", () => {
    const anchor = { x: 68, y: 720, width: 136, height: 36 };
    const verticalPlacement = { bottom: 88, maxHeight: 420 };
    const origin = deriveMenuTransformOrigin({
      anchorX: anchor.x,
      anchorY: anchor.y,
      anchorWidth: anchor.width,
      anchorHeight: anchor.height,
      menuLeft: 68,
      menuWidth: 312,
      verticalPlacement,
    });
    const finalRect = resolveMenuFinalRect({
      left: 68,
      width: 312,
      contentHeight: 320,
      overlayHeight: 800,
      verticalPlacement,
    });
    const start = deriveGlassMorphStartFrame({
      anchor,
      finalRect,
      origin,
      finalCornerRadius: 22,
    });

    expect(start).toEqual({ left: 68, top: 720, width: 136, height: 36, cornerRadius: 18 });
    expect(finalRect).toEqual({ left: 68, top: 392, width: 312, height: 320 });
  });

  it("clamps wide thread-row anchors to menu width so the glass never shrinks horizontally on open", () => {
    const anchor = { x: 16, y: 260, width: 368, height: 76 };
    const finalRect = resolveMenuFinalRect({
      left: 16,
      width: 220,
      contentHeight: 260,
      overlayHeight: 800,
      verticalPlacement: { top: 342, maxHeight: 400 },
    });
    const origin = { x: 0.84, y: 0 };
    const start = deriveGlassMorphStartFrame({
      anchor,
      finalRect,
      origin,
      finalCornerRadius: 22,
    });

    expect(start.width).toBe(220);
    expect(start.left).toBe(16);
    // Clamped height attaches to the bottom edge of the thread row (260 + 76 = 336).
    expect(start.height).toBe(GLASS_MORPH_CONSTANTS.maxAnchorMorphHeight);
    expect(start.top + start.height).toBe(336);
    expect(start.cornerRadius).toBe(GLASS_MORPH_CONSTANTS.defaultCardCornerRadius);
  });

  it("blooms inside the viewport from vertical center when overlapping a tall code-block anchor", () => {
    const anchor = { x: 12, y: -100, width: 360, height: 1000 };
    const verticalPlacement = deriveMenuVerticalPlacement({
      anchorY: anchor.y,
      anchorHeight: anchor.height,
      overlayHeight: 800,
      keyboardInset: 300,
      gap: 6,
      margin: 12,
      minHeight: 110,
    });
    const origin = deriveMenuTransformOrigin({
      anchorX: anchor.x,
      anchorY: anchor.y,
      anchorWidth: anchor.width,
      anchorHeight: anchor.height,
      menuLeft: 12,
      menuWidth: 220,
      verticalPlacement,
    });
    const finalRect = resolveMenuFinalRect({
      left: 12,
      width: 220,
      contentHeight: 300,
      overlayHeight: 800,
      verticalPlacement,
    });
    const start = deriveGlassMorphStartFrame({
      anchor,
      finalRect,
      origin,
      finalCornerRadius: 22,
    });

    expect(origin.y).toBe(0.5);
    expect(start.width).toBe(220);
    expect(start.left).toBe(12);
    expect(start.top).toBeGreaterThanOrEqual(finalRect.top);
    expect(start.top + start.height).toBeLessThanOrEqual(finalRect.top + finalRect.height);
    expect(start.top + start.height * 0.5).toBeCloseTo(finalRect.top + finalRect.height * 0.5, 4);
    expect(deriveGlassMorphAnchorPin(origin).vertical).toBe("center");
    const revealOffset = deriveContentRevealOffset(origin);
    expect(Math.hypot(revealOffset.x, revealOffset.y)).toBeLessThanOrEqual(
      GLASS_MORPH_CONSTANTS.maxContentRevealOffsetDp,
    );
  });

  it("locks the anchored bottom edge during upward submenu height changes", () => {
    const verticalPlacement = { bottom: 90, maxHeight: 400 };
    const parentRect = resolveMenuFinalRect({
      left: 16,
      width: 220,
      contentHeight: 260,
      overlayHeight: 800,
      verticalPlacement,
    });
    const submenuRect = resolveMenuFinalRect({
      left: 16,
      width: 220,
      contentHeight: 140,
      overlayHeight: 800,
      verticalPlacement,
    });
    const from = { ...parentRect, cornerRadius: 22 };
    const to = { ...submenuRect, cornerRadius: 22 };

    // Bottom edge remains pinned at 710 across the entire level morph.
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const frame = interpolateGlassMorphFrame(from, to, p);
      expect(frame.top + frame.height).toBeCloseTo(710, 4);
    }
  });

  it("clamps content height to verticalPlacement.maxHeight for scrollable menus", () => {
    const finalRect = resolveMenuFinalRect({
      left: 16,
      width: 220,
      contentHeight: 900,
      overlayHeight: 800,
      verticalPlacement: { top: 100, maxHeight: 480 },
    });
    expect(finalRect).toEqual({ left: 16, top: 100, width: 220, height: 480 });
  });
});

describe("interruption and completion helpers", () => {
  it("reduces content reveal delay proportionally on mid-close reopen and skips delay past 35%", () => {
    expect(deriveOpenContentDelayMs(0)).toBe(GLASS_MORPH_CONSTANTS.openContentDelayMs);
    expect(deriveOpenContentDelayMs(0.175)).toBe(
      Math.round(GLASS_MORPH_CONSTANTS.openContentDelayMs * 0.5),
    );
    expect(deriveOpenContentDelayMs(0.35)).toBe(0);
    expect(deriveOpenContentDelayMs(0.75)).toBe(0);
  });

  it("picks the dominant non-zero axis for close completion instead of a stationary anchored edge", () => {
    // Left-anchored menu where left doesn't move at all (16 -> 16), height moves the most (260 -> 44).
    expect(
      selectDominantMorphAxis(
        { left: 16, top: 100, width: 220, height: 260, cornerRadius: 22 },
        { left: 16, top: 50, width: 44, height: 44, cornerRadius: 22 },
      ),
    ).toBe("height");

    // Wide shallow menu where width dominates.
    expect(
      selectDominantMorphAxis(
        { left: 16, top: 100, width: 312, height: 80, cornerRadius: 22 },
        { left: 16, top: 100, width: 48, height: 44, cornerRadius: 22 },
      ),
    ).toBe("width");

    // Degenerate zero-delta frame falls back to progress.
    expect(
      selectDominantMorphAxis(
        { left: 16, top: 100, width: 48, height: 48, cornerRadius: 22 },
        { left: 16, top: 100, width: 48, height: 48, cornerRadius: 22 },
      ),
    ).toBe("progress");
  });

  it("clamps corner radius to half of the smallest frame dimension", () => {
    expect(clampCornerRadius(24, 30, 60)).toBe(15);
    expect(clampCornerRadius(-4, 40, 40)).toBe(0);
    expect(clampCornerRadius(22, 220, 240)).toBe(22);
  });
});
