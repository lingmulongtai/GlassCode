import { describe, expect, it } from "vite-plus/test";

import {
  clampFloatSize,
  computeAspectChangeWidth,
  computeContainRect,
  computeCornerPosition,
  computeFloatBounds,
  computeFloatCornerRadius,
  computeFloatSizeLimits,
  computeFullVideoRect,
  computeInterpolatedFloatFrame,
  computeRubberBandWidth,
  computeStashTabTop,
  computeWebViewTransformForWindow,
  cornerSide,
  DEFAULT_DEVICE_ASPECT,
  FLOAT_EDGE_MARGIN,
  FLOAT_MIN_WIDTH,
  FULL_VIDEO_CORNER_RADIUS,
  normalizeDeviceAspect,
  resolveNearestCorner,
  shouldStashFloat,
  STASH_TAB_HEIGHT,
} from "./deviceFloatLayout";

describe("deviceFloatLayout", () => {
  it("normalizes valid and invalid device aspects", () => {
    expect(normalizeDeviceAspect(1080, 2400)).toBeCloseTo(1080 / 2400);
    expect(normalizeDeviceAspect(2400, 1080)).toBeCloseTo(2400 / 1080);
    expect(normalizeDeviceAspect(0, 100)).toBe(DEFAULT_DEVICE_ASPECT);
    expect(normalizeDeviceAspect(-10, 100)).toBe(DEFAULT_DEVICE_ASPECT);
    expect(normalizeDeviceAspect(Number.NaN, 100)).toBe(DEFAULT_DEVICE_ASPECT);
    expect(normalizeDeviceAspect(Number.POSITIVE_INFINITY, 100)).toBe(DEFAULT_DEVICE_ASPECT);
  });

  it("computes centered contain rects for portrait and landscape devices", () => {
    const portraitInWide = computeContainRect({ width: 400, height: 600 }, 9 / 19.5);
    expect(portraitInWide.height).toBeCloseTo(600);
    expect(portraitInWide.width).toBeCloseTo(600 * (9 / 19.5));
    expect(portraitInWide.x).toBeCloseTo((400 - portraitInWide.width) / 2);
    expect(portraitInWide.y).toBe(0);

    const landscapeInTall = computeContainRect({ width: 390, height: 700 }, 19.5 / 9);
    expect(landscapeInTall.width).toBeCloseTo(390);
    expect(landscapeInTall.height).toBeCloseTo(390 / (19.5 / 9));
    expect(landscapeInTall.x).toBe(0);
    expect(landscapeInTall.y).toBeCloseTo((700 - landscapeInTall.height) / 2);
  });

  it("computes full video rect between top and bottom bars", () => {
    const rect = computeFullVideoRect({
      screenWidth: 400,
      screenHeight: 860,
      topInset: 44,
      bottomInset: 34,
      leftInset: 0,
      rightInset: 0,
    });
    expect(rect.x).toBe(8);
    expect(rect.y).toBe(104);
    expect(rect.width).toBe(384);
    expect(rect.height).toBe(860 - 104 - (34 + 60 + 4));
  });

  it("computes float bounds inside header, composer, keyboard, and side insets", () => {
    const normal = computeFloatBounds({
      screenWidth: 390,
      screenHeight: 844,
      topInset: 96,
      bottomInset: 110,
      leftInset: 0,
      rightInset: 0,
    });
    expect(normal).toEqual({
      left: 12,
      right: 378,
      top: 108,
      bottom: 722,
    });

    const keyboardOpen = computeFloatBounds({
      screenWidth: 390,
      screenHeight: 844,
      topInset: 96,
      bottomInset: 420,
      leftInset: 16,
      rightInset: 16,
    });
    expect(keyboardOpen).toEqual({
      left: 28,
      right: 362,
      top: 108,
      bottom: 412,
    });

    const tiny = computeFloatBounds({
      screenWidth: 100,
      screenHeight: 100,
      topInset: 80,
      bottomInset: 80,
      leftInset: 60,
      rightInset: 60,
    });
    expect(tiny.right).toBeGreaterThan(tiny.left);
    expect(tiny.bottom).toBeGreaterThan(tiny.top);
  });

  it("computes size limits for portrait, landscape, keyboard-open, and tiny screens", () => {
    const bounds = computeFloatBounds({
      screenWidth: 400,
      screenHeight: 844,
      topInset: 96,
      bottomInset: 100,
      leftInset: 0,
      rightInset: 0,
    });
    const portrait = computeFloatSizeLimits(400, bounds, 9 / 19.5);
    expect(portrait.minWidth).toBe(FLOAT_MIN_WIDTH);
    expect(portrait.defaultWidth).toBeCloseTo(400 * 0.34);
    expect(portrait.maxWidth).toBeCloseTo(400 * 0.62);

    const landscape = computeFloatSizeLimits(400, bounds, 19.5 / 9);
    expect(landscape.minWidth).toBe(FLOAT_MIN_WIDTH);
    expect(landscape.defaultWidth).toBeGreaterThan(portrait.defaultWidth);
    expect(landscape.maxWidth).toBeCloseTo(400 * 0.62);

    // Keyboard open shrinks free vertical space so portrait maxWidth caps by available height
    const tightBounds = computeFloatBounds({
      screenWidth: 400,
      screenHeight: 844,
      topInset: 100,
      bottomInset: 500,
      leftInset: 0,
      rightInset: 0,
    });
    const tight = computeFloatSizeLimits(400, tightBounds, 9 / 19.5);
    const availH = tightBounds.bottom - tightBounds.top;
    expect(tight.maxWidth).toBeCloseTo(availH * (9 / 19.5));
    expect(tight.maxWidth / (9 / 19.5)).toBeLessThanOrEqual(availH + 0.01);

    // Tiny screen where even 88dp would be too tall keeps minWidth <= maxWidth
    const tinyBounds = computeFloatBounds({
      screenWidth: 320,
      screenHeight: 300,
      topInset: 100,
      bottomInset: 120,
      leftInset: 0,
      rightInset: 0,
    });
    const tiny = computeFloatSizeLimits(320, tinyBounds, 9 / 19.5);
    expect(tiny.minWidth).toBeLessThanOrEqual(tiny.maxWidth);
    expect(tiny.defaultWidth).toBeGreaterThanOrEqual(tiny.minWidth);
    expect(tiny.defaultWidth).toBeLessThanOrEqual(tiny.maxWidth);
  });

  it("clamps size, applies rubber-band resistance, and computes corner radius", () => {
    const limits = { minWidth: 88, maxWidth: 248 };
    expect(clampFloatSize(50, 0.5, limits)).toEqual({ width: 88, height: 176 });
    expect(clampFloatSize(400, 0.5, limits)).toEqual({ width: 248, height: 496 });
    expect(clampFloatSize(140, 0.5, limits)).toEqual({ width: 140, height: 280 });

    expect(computeRubberBandWidth(140, limits)).toBe(140);
    const under = computeRubberBandWidth(40, limits);
    expect(under).toBeLessThan(88);
    expect(under).toBeGreaterThan(40);
    const over = computeRubberBandWidth(350, limits);
    expect(over).toBeGreaterThan(248);
    expect(over).toBeLessThan(350);

    expect(computeFloatCornerRadius(88)).toBeCloseTo(88 * 0.12);
    expect(computeFloatCornerRadius(240)).toBe(22);
  });

  it("computes corner positions and resolves nearest corner with velocity projection", () => {
    const bounds = { left: 12, right: 378, top: 100, bottom: 700 };
    const size = { width: 120, height: 260 };

    expect(computeCornerPosition("top-left", size, bounds)).toEqual({ x: 12, y: 100 });
    expect(computeCornerPosition("top-right", size, bounds)).toEqual({ x: 258, y: 100 });
    expect(computeCornerPosition("bottom-left", size, bounds)).toEqual({ x: 12, y: 440 });
    expect(computeCornerPosition("bottom-right", size, bounds)).toEqual({ x: 258, y: 440 });

    expect(cornerSide("top-left")).toBe("left");
    expect(cornerSide("bottom-left")).toBe("left");
    expect(cornerSide("top-right")).toBe("right");
    expect(cornerSide("bottom-right")).toBe("right");

    // Resting near top-left with zero velocity snaps to top-left
    expect(resolveNearestCorner({ x: 30, y: 120 }, { x: 0, y: 0 }, size, bounds)).toBe("top-left");

    // Near center-left, thrown hard right & down -> bottom-right
    expect(resolveNearestCorner({ x: 110, y: 260 }, { x: 1200, y: 1200 }, size, bounds)).toBe(
      "bottom-right",
    );

    // Near bottom-right, thrown hard up -> top-right
    expect(resolveNearestCorner({ x: 240, y: 400 }, { x: 0, y: -2000 }, size, bounds)).toBe(
      "top-right",
    );
  });

  it("decides left/right stash from overhang or fast edge throw", () => {
    const screenWidth = 390;
    const width = 120;

    // Dragged > 45% past left edge (54dp overhang)
    expect(shouldStashFloat({ x: -55, width, velocityX: 0, screenWidth })).toBe("left");
    // Dragged < 45% past left edge with no velocity
    expect(shouldStashFloat({ x: -40, width, velocityX: 0, screenWidth })).toBeNull();
    // Dragged > 45% past right edge
    expect(
      shouldStashFloat({ x: screenWidth - width + 55, width, velocityX: 0, screenWidth }),
    ).toBe("right");
    // Gentle drag inside bounds
    expect(shouldStashFloat({ x: 250, width, velocityX: 300, screenWidth })).toBeNull();
    // Fast throw off left edge
    expect(
      shouldStashFloat({ x: FLOAT_EDGE_MARGIN - 5, width, velocityX: -900, screenWidth }),
    ).toBe("left");
    // Fast throw off right edge
    expect(
      shouldStashFloat({
        x: screenWidth - width - FLOAT_EDGE_MARGIN + 5,
        width,
        velocityX: 900,
        screenWidth,
      }),
    ).toBe("right");
  });

  it("clamps stash tab vertical position to bounds and preserves area on rotation", () => {
    const bounds = { left: 12, right: 378, top: 100, bottom: 700 };
    expect(computeStashTabTop(200, 200, bounds)).toBe(200 + (200 - STASH_TAB_HEIGHT) / 2);
    expect(computeStashTabTop(50, 60, bounds)).toBe(100);
    expect(computeStashTabTop(680, 200, bounds)).toBe(700 - STASH_TAB_HEIGHT);

    const portraitAspect = 9 / 19.5;
    const landscapeAspect = 19.5 / 9;
    const limits = { minWidth: 88, maxWidth: 248 };
    const landscapeW = computeAspectChangeWidth(130, portraitAspect, landscapeAspect, limits);
    const portraitArea = 130 * (130 / portraitAspect);
    const landscapeArea = landscapeW * (landscapeW / landscapeAspect);
    // Clamped to maxWidth=248 or matching area closely
    expect(landscapeW).toBeLessThanOrEqual(limits.maxWidth);
    expect(landscapeW).toBeGreaterThan(130);
    if (landscapeW < limits.maxWidth) {
      expect(landscapeArea).toBeCloseTo(portraitArea, -1);
    }

    const backPortraitW = computeAspectChangeWidth(180, landscapeAspect, portraitAspect, limits);
    expect(backPortraitW).toBeLessThan(180);
    expect(backPortraitW).toBeGreaterThanOrEqual(limits.minWidth);
  });

  it("maps contain rect cleanly to window rect with zero letterbox at pip and identity at full", () => {
    const fullVideoRect = { x: 8, y: 100, width: 384, height: 640 };
    const aspect = 9 / 19.5;
    const containRect = computeContainRect(
      { width: fullVideoRect.width, height: fullVideoRect.height },
      aspect,
    );
    const pipW = 132;
    const pipH = pipW / aspect;
    const pipRect = { x: 250, y: 120, width: pipW, height: pipH };

    const transform = computeWebViewTransformForWindow(
      { width: pipW, height: pipH },
      { width: fullVideoRect.width, height: fullVideoRect.height },
      containRect,
    );
    expect(transform.scale).toBeCloseTo(pipW / containRect.width);

    // Check top-left and bottom-right of containRect map to (0,0) and (pipW, pipH)
    const cx = fullVideoRect.width / 2;
    const cy = fullVideoRect.height / 2;
    const mappedLeft = cx + (containRect.x - cx) * transform.scale + transform.translateX;
    const mappedRight =
      cx + (containRect.x + containRect.width - cx) * transform.scale + transform.translateX;
    const mappedTop = cy + (containRect.y - cy) * transform.scale + transform.translateY;
    const mappedBottom =
      cy + (containRect.y + containRect.height - cy) * transform.scale + transform.translateY;
    expect(mappedLeft).toBeCloseTo(0);
    expect(mappedRight).toBeCloseTo(pipW);
    expect(mappedTop).toBeCloseTo(0);
    expect(mappedBottom).toBeCloseTo(pipH);

    // Interpolated endpoints: progress=0 is PiP, progress=1 is Full (identity transform)
    const atPip = computeInterpolatedFloatFrame({
      pipRect,
      fullVideoRect,
      containRect,
      progress: 0,
    });
    expect(atPip.clipX).toBeCloseTo(pipRect.x);
    expect(atPip.clipY).toBeCloseTo(pipRect.y);
    expect(atPip.clipWidth).toBeCloseTo(pipRect.width);
    expect(atPip.clipHeight).toBeCloseTo(pipRect.height);
    expect(atPip.scale).toBeCloseTo(transform.scale);

    const atFull = computeInterpolatedFloatFrame({
      pipRect,
      fullVideoRect,
      containRect,
      progress: 1,
    });
    expect(atFull.clipX).toBeCloseTo(fullVideoRect.x);
    expect(atFull.clipY).toBeCloseTo(fullVideoRect.y);
    expect(atFull.clipWidth).toBeCloseTo(fullVideoRect.width);
    expect(atFull.clipHeight).toBeCloseTo(fullVideoRect.height);
    expect(atFull.borderRadius).toBe(FULL_VIDEO_CORNER_RADIUS);
    expect(atFull.scale).toBeCloseTo(1);
    expect(atFull.translateX).toBeCloseTo(0);
    expect(atFull.translateY).toBeCloseTo(0);

    const atMid = computeInterpolatedFloatFrame({
      pipRect,
      fullVideoRect,
      containRect,
      progress: 0.5,
    });
    expect(atMid.scale).toBeGreaterThan(atPip.scale);
    expect(atMid.scale).toBeLessThan(1);
    expect(atMid.clipWidth).toBeCloseTo((pipRect.width + fullVideoRect.width) / 2);
  });
});
