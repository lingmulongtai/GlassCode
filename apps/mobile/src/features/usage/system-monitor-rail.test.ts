import { describe, expect, it } from "vite-plus/test";

import {
  computeVerticalRailPillTranslateY,
  DEVICE_RAIL_PILL_GAP_V,
  DEVICE_RAIL_ROW_HEIGHT,
  resolveVerticalRailPosition,
  resolveVerticalRailSlot,
  shouldShowRailSeparator,
} from "./systemMonitorRailMath";

describe("SystemMonitorDeviceRail geometry", () => {
  it("maps vertical touch Y coordinates to clamped fractional positions and device slots", () => {
    const rowH = DEVICE_RAIL_ROW_HEIGHT;
    // Center of slot 0 is rowH * 0.5 -> position 0, slot 0.
    expect(resolveVerticalRailPosition(rowH * 0.5, rowH, 6)).toBeCloseTo(0, 5);
    expect(resolveVerticalRailSlot(rowH * 0.5, rowH, 6)).toBe(0);

    // Above top clamps to 0.
    expect(resolveVerticalRailPosition(-24, rowH, 6)).toBe(0);
    expect(resolveVerticalRailSlot(-24, rowH, 6)).toBe(0);

    // Halfway between slot 1 and slot 2 -> position 1.5.
    expect(resolveVerticalRailPosition(rowH * 2, rowH, 6)).toBeCloseTo(1.5, 5);
    expect(resolveVerticalRailSlot(rowH * 2.1, rowH, 6)).toBe(2);

    // Past bottom clamps to itemCount - 1.
    expect(resolveVerticalRailPosition(rowH * 20, rowH, 6)).toBe(5);
    expect(resolveVerticalRailSlot(rowH * 20, rowH, 6)).toBe(5);

    // Degenerate single or empty rails stay safely at 0.
    expect(resolveVerticalRailPosition(100, rowH, 1)).toBe(0);
    expect(resolveVerticalRailPosition(100, rowH, 0)).toBe(0);
    expect(resolveVerticalRailPosition(100, 0, 6)).toBe(0);
  });

  it("computes sliding pill translateY aligned with row height and vertical gap", () => {
    expect(
      computeVerticalRailPillTranslateY(0, DEVICE_RAIL_ROW_HEIGHT, DEVICE_RAIL_PILL_GAP_V),
    ).toBe(DEVICE_RAIL_PILL_GAP_V * 0.5);
    expect(
      computeVerticalRailPillTranslateY(2, DEVICE_RAIL_ROW_HEIGHT, DEVICE_RAIL_PILL_GAP_V),
    ).toBe(2 * DEVICE_RAIL_ROW_HEIGHT + DEVICE_RAIL_PILL_GAP_V * 0.5);
    expect(
      computeVerticalRailPillTranslateY(1.5, DEVICE_RAIL_ROW_HEIGHT, DEVICE_RAIL_PILL_GAP_V),
    ).toBe(1.5 * DEVICE_RAIL_ROW_HEIGHT + DEVICE_RAIL_PILL_GAP_V * 0.5);
  });

  it("hides hairline separators adjacent to the highlighted slot", () => {
    // Highlighting slot 2 hides separators above slot 2 (index 2) and below slot 2 (index 3), plus index 0.
    expect(shouldShowRailSeparator(0, 2)).toBe(false);
    expect(shouldShowRailSeparator(1, 2)).toBe(true);
    expect(shouldShowRailSeparator(2, 2)).toBe(false);
    expect(shouldShowRailSeparator(3, 2)).toBe(false);
    expect(shouldShowRailSeparator(4, 2)).toBe(true);
    expect(shouldShowRailSeparator(5, 2)).toBe(true);
  });
});
