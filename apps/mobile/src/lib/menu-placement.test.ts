import { describe, expect, it } from "vite-plus/test";

import {
  deriveMenuHorizontalPlacement,
  deriveMenuTransformOrigin,
  deriveMenuVerticalPlacement,
} from "./menu-placement";

const base = { gap: 6, margin: 12, minHeight: 110 };

describe("deriveMenuHorizontalPlacement", () => {
  it("aligns left/right edges to the anchor and stays on the anchor side of a foldable hinge", () => {
    expect(
      deriveMenuHorizontalPlacement({
        anchorX: 16,
        anchorWidth: 44,
        overlayWidth: 400,
        desiredWidth: 220,
        margin: 12,
        hinge: null,
      }),
    ).toEqual({ left: 16, width: 220 });

    expect(
      deriveMenuHorizontalPlacement({
        anchorX: 340,
        anchorWidth: 48,
        overlayWidth: 400,
        desiredWidth: 220,
        margin: 12,
        hinge: null,
      }),
    ).toEqual({ left: 168, width: 220 });

    expect(
      deriveMenuHorizontalPlacement({
        anchorX: 320,
        anchorWidth: 48,
        overlayWidth: 800,
        desiredWidth: 220,
        margin: 12,
        hinge: { x: 390, width: 20 },
      }),
    ).toEqual({ left: 148, width: 220 });

    expect(
      deriveMenuHorizontalPlacement({
        anchorX: 430,
        anchorWidth: 48,
        overlayWidth: 800,
        desiredWidth: 220,
        margin: 12,
        hinge: { x: 390, width: 20 },
      }),
    ).toEqual({ left: 430, width: 220 });
  });
});

describe("deriveMenuVerticalPlacement", () => {
  it.each([
    {
      name: "room below opens down",
      input: { anchorY: 100, anchorHeight: 40, overlayHeight: 800, keyboardInset: 300 },
      expected: { maxHeight: 342, top: 146 },
    },
    {
      name: "room above opens up",
      input: { anchorY: 400, anchorHeight: 40, overlayHeight: 800, keyboardInset: 300 },
      expected: { maxHeight: 382, bottom: 406 },
    },
    {
      name: "respects topMargin when opening up above keyboard",
      input: {
        anchorY: 500,
        anchorHeight: 36,
        overlayHeight: 874,
        keyboardInset: 336,
        topMargin: 67,
      },
      expected: { maxHeight: 427, bottom: 380 },
    },
  ])("$name", ({ input, expected }) => {
    expect(deriveMenuVerticalPlacement({ ...base, ...input })).toEqual(expected);
  });
});

describe("deriveMenuTransformOrigin", () => {
  it("anchors top-right header menus to the top-right edge", () => {
    const origin = deriveMenuTransformOrigin({
      anchorX: 340,
      anchorY: 46,
      anchorWidth: 48,
      anchorHeight: 48,
      menuLeft: 168,
      menuWidth: 220,
      verticalPlacement: { top: 100, maxHeight: 400 },
    });
    expect(origin.y).toBe(0);
    expect(origin.x).toBeCloseTo((364 - 168) / 220, 4);
  });

  it("anchors bottom-left composer menus to the bottom-left edge", () => {
    const origin = deriveMenuTransformOrigin({
      anchorX: 16,
      anchorY: 716,
      anchorWidth: 44,
      anchorHeight: 44,
      menuLeft: 16,
      menuWidth: 220,
      verticalPlacement: { bottom: 90, maxHeight: 350 },
    });
    expect(origin.y).toBe(1);
    expect(origin.x).toBeCloseTo(22 / 220, 4);
  });

  it("pivots from vertical center when overlapping a tall anchor", () => {
    const origin = deriveMenuTransformOrigin({
      anchorX: 12,
      anchorY: -100,
      anchorWidth: 360,
      anchorHeight: 1000,
      menuLeft: 12,
      menuWidth: 220,
      verticalPlacement: { top: 12, maxHeight: 476 },
    });
    expect(origin).toEqual({ x: (192 - 12) / 220, y: 0.5 });
  });

  it("clamps horizontal origin to [0, 1] and handles zero width", () => {
    expect(
      deriveMenuTransformOrigin({
        anchorX: 400,
        anchorY: 40,
        anchorWidth: 40,
        anchorHeight: 40,
        menuLeft: 120,
        menuWidth: 200,
        verticalPlacement: { top: 86, maxHeight: 300 },
      }),
    ).toEqual({ x: 1, y: 0 });
    expect(
      deriveMenuTransformOrigin({
        anchorX: 10,
        anchorY: 40,
        anchorWidth: 40,
        anchorHeight: 40,
        menuLeft: 10,
        menuWidth: 0,
        verticalPlacement: { top: 86, maxHeight: 300 },
      }),
    ).toEqual({ x: 0.5, y: 0 });
  });
});
