import { describe, expect, it } from "vite-plus/test";

import {
  canExpandFitSheet,
  clampFitSheetHeight,
  fitSheetMaxHeight,
  resolveFitSheetSnapTarget,
} from "./fitSheetDrag";

describe("fitSheetDrag", () => {
  it("computes the 92% max sheet height and guards invalid values", () => {
    expect(fitSheetMaxHeight(800)).toBe(736);
    expect(fitSheetMaxHeight(0)).toBe(0);
    expect(fitSheetMaxHeight(Number.NaN)).toBe(0);
  });

  it("allows expansion only when meaningful room exists above fit height", () => {
    expect(canExpandFitSheet(320, 736)).toBe(true);
    expect(canExpandFitSheet(720, 736)).toBe(false);
    expect(canExpandFitSheet(736, 736)).toBe(false);
    expect(canExpandFitSheet(0, 736)).toBe(false);
  });

  it("clamps dragged sheet heights between fitHeight and maxHeight", () => {
    expect(clampFitSheetHeight(250, 320, 736)).toBe(320);
    expect(clampFitSheetHeight(500, 320, 736)).toBe(500);
    expect(clampFitSheetHeight(900, 320, 736)).toBe(736);
  });

  it("snaps by flick velocity first", () => {
    expect(
      resolveFitSheetSnapTarget({
        currentHeight: 340,
        fitHeight: 320,
        maxHeight: 736,
        velocityY: -650,
        wasExpanded: false,
      }),
    ).toBe("expanded");

    expect(
      resolveFitSheetSnapTarget({
        currentHeight: 700,
        fitHeight: 320,
        maxHeight: 736,
        velocityY: 650,
        wasExpanded: true,
      }),
    ).toBe("fit");
  });

  it("applies hysteresis by travel progress when released slowly", () => {
    // Travel is 400 (320 -> 720); 35% threshold is 140dp.
    expect(
      resolveFitSheetSnapTarget({
        currentHeight: 459,
        fitHeight: 320,
        maxHeight: 720,
        velocityY: 0,
        wasExpanded: false,
      }),
    ).toBe("fit");

    expect(
      resolveFitSheetSnapTarget({
        currentHeight: 460,
        fitHeight: 320,
        maxHeight: 720,
        velocityY: 0,
        wasExpanded: false,
      }),
    ).toBe("expanded");

    // From expanded: pulling down < 35% stays expanded; >= 35% collapses to fit.
    expect(
      resolveFitSheetSnapTarget({
        currentHeight: 581,
        fitHeight: 320,
        maxHeight: 720,
        velocityY: 0,
        wasExpanded: true,
      }),
    ).toBe("expanded");

    expect(
      resolveFitSheetSnapTarget({
        currentHeight: 580,
        fitHeight: 320,
        maxHeight: 720,
        velocityY: 0,
        wasExpanded: true,
      }),
    ).toBe("fit");
  });

  it("stays at fit height when the sheet already fills the max height", () => {
    expect(
      resolveFitSheetSnapTarget({
        currentHeight: 736,
        fitHeight: 730,
        maxHeight: 736,
        velocityY: -900,
        wasExpanded: false,
      }),
    ).toBe("fit");
  });
});
