import { describe, expect, it } from "vite-plus/test";

import {
  computeHomePipBounds,
  computeHomePipSnapTarget,
  computeThreadPipSnapTarget,
  pickNextThreebotTapReaction,
  resolveHomePipPosition,
  rubberBandClamp,
  THREEBOT_TAP_REACTIONS,
} from "./threebotPhysics";

describe("threebotPhysics", () => {
  it("tracks 1:1 inside bounds and smoothly rubber-bands past screen edges", () => {
    expect(rubberBandClamp(120, 12, 300, 240)).toBe(120);
    const overRight = rubberBandClamp(420, 12, 300, 240);
    expect(overRight).toBeGreaterThan(300);
    expect(overRight).toBeLessThan(420);
    const overFurther = rubberBandClamp(600, 12, 300, 240);
    expect(overFurther).toBeGreaterThan(overRight);
    expect(overFurther).toBeLessThan(600);

    const overLeft = rubberBandClamp(-100, 12, 300, 240);
    expect(overLeft).toBeLessThan(12);
    expect(overLeft).toBeGreaterThan(-100);
  });

  it("snaps Home PiP orb to nearest edge with velocity projection and clamps vertically", () => {
    const bounds = computeHomePipBounds({
      windowWidth: 400,
      windowHeight: 840,
      orbSize: 64,
      topOffset: 100,
      bottomClearance: 110,
      edgeInset: 14,
    });
    expect(bounds).toEqual({ minX: 14, maxX: 322, minY: 100, maxY: 666 });

    // Gentle flick leftward from slightly right of center crosses midpoint into left dock.
    const snappedLeft = computeHomePipSnapTarget({
      x: 190,
      y: 300,
      vx: -400,
      vy: 200,
      bounds,
    });
    expect(snappedLeft.side).toBe("left");
    expect(snappedLeft.x).toBe(14);
    expect(snappedLeft.y).toBeCloseTo(328, 0);
    expect(snappedLeft.yRatio).toBeGreaterThan(0.3);
    expect(snappedLeft.yRatio).toBeLessThan(0.5);

    // Restoring from persisted dock anchor lands on the same edge & vertical position.
    const restored = resolveHomePipPosition(
      { side: snappedLeft.side, yRatio: snappedLeft.yRatio },
      bounds,
    );
    expect(restored.side).toBe("left");
    expect(restored.x).toBe(14);
    expect(restored.y).toBeCloseTo(snappedLeft.y, 1);
  });

  it("snaps Thread companion to left, center-top, or right PiP dock cleanly", () => {
    const bounds = { minX: 12, maxX: 324, minY: 96, maxY: 620 } as const;
    const centerSnap = computeThreadPipSnapTarget({ x: 170, y: 260, vx: 0, vy: 0, bounds });
    expect(centerSnap.slot).toBe("center");
    expect(centerSnap.x).toBe(168);
    expect(centerSnap.y).toBe(96);

    const rightSnap = computeThreadPipSnapTarget({ x: 290, y: 260, vx: 120, vy: 0, bounds });
    expect(rightSnap.slot).toBe("right");
    expect(rightSnap.x).toBe(324);
    expect(rightSnap.y).toBe(260);

    const leftSnap = computeThreadPipSnapTarget({ x: 40, y: 310, vx: -100, vy: 0, bounds });
    expect(leftSnap.slot).toBe("left");
    expect(leftSnap.x).toBe(12);
    expect(leftSnap.y).toBe(310);
  });

  it("cycles varied tap reactions without repeating the previous reaction", () => {
    expect(THREEBOT_TAP_REACTIONS.length).toBeGreaterThanOrEqual(8);
    for (const previous of THREEBOT_TAP_REACTIONS) {
      for (const sample of [0, 0.25, 0.5, 0.75, 0.99]) {
        const next = pickNextThreebotTapReaction(previous.id, sample);
        expect(next.id).not.toBe(previous.id);
      }
    }
  });
});
