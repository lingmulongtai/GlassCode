import { describe, expect, it } from "vite-plus/test";

import { FLOATING_OVERLAY_BREATHING_GAP } from "../../lib/floatingOverlayChrome";
import {
  clampFloatSize,
  computeAspectChangeWidth,
  computeContainRect,
  computeCornerPosition,
  computeCornerResizeFrame,
  computeFloatBounds,
  computeFloatCornerRadius,
  computeFloatSizeLimits,
  computeFullVideoRect,
  computeInterpolatedFloatFrame,
  computeNextPresetScale,
  computePanPosition,
  computeRubberBandAxis,
  computeRubberBandWidth,
  computeStashTabTop,
  computeWebViewTransformForWindow,
  cornerSide,
  DEFAULT_DEVICE_ASPECT,
  FLOAT_EDGE_MARGIN,
  FLOAT_MIN_HEIGHT_FLOOR,
  FLOAT_MIN_WIDTH_FLOOR,
  FLOAT_PAN_Y_MAX_OVERSHOOT,
  FLOAT_PRESET_SCALES,
  floatOrientationKey,
  FULL_VIDEO_CORNER_RADIUS,
  isWideCenteredFloat,
  normalizeDeviceAspect,
  resolveFloatWidth,
  resolveNearestCorner,
  resolveResizeHandleCorner,
  resolveStashCorner,
  scaleFromWidth,
  shouldStashFloat,
  STASH_TAB_HEIGHT,
  widthFromScale,
} from "./deviceFloatLayout";

describe("deviceFloatLayout", () => {
  it("normalizes valid and invalid device aspects", () => {
    expect(normalizeDeviceAspect(1080, 2400)).toBeCloseTo(1080 / 2400);
    expect(normalizeDeviceAspect(2400, 1080)).toBeCloseTo(2400 / 1080);
    expect(normalizeDeviceAspect(1920, 1080)).toBeCloseTo(16 / 9);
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

    const landscapeInTall = computeContainRect({ width: 390, height: 700 }, 16 / 9);
    expect(landscapeInTall.width).toBeCloseTo(390);
    expect(landscapeInTall.height).toBeCloseTo(390 / (16 / 9));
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

  it("computes float bounds inside header, composer, keyboard, and side insets with 16dp breathing room", () => {
    expect(FLOAT_EDGE_MARGIN).toBe(FLOATING_OVERLAY_BREATHING_GAP);
    expect(FLOAT_EDGE_MARGIN).toBe(16);

    const normal = computeFloatBounds({
      screenWidth: 390,
      screenHeight: 844,
      topInset: 96,
      bottomInset: 110,
      leftInset: 0,
      rightInset: 0,
    });
    expect(normal).toEqual({
      left: 16,
      right: 374,
      top: 112,
      bottom: 718,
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
      left: 32,
      right: 358,
      top: 112,
      bottom: 408,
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

  it("never bleeds past bounds at min, default, or max scale across portrait, landscape, split view, and dynamic bottom growth", () => {
    const scenarios = [
      {
        name: "phone portrait + Scroll-to-End",
        screenWidth: 390,
        screenHeight: 844,
        topInset: 108,
        bottomInset: 176,
        leftInset: 0,
        rightInset: 0,
      },
      {
        name: "phone portrait + keyboard + tall composer",
        screenWidth: 390,
        screenHeight: 844,
        topInset: 108,
        bottomInset: 440,
        leftInset: 0,
        rightInset: 0,
      },
      {
        name: "iPad split view (left sidebar + right inspector)",
        screenWidth: 1194,
        screenHeight: 834,
        topInset: 92,
        bottomInset: 160,
        leftInset: 320,
        rightInset: 380,
      },
      {
        name: "Android tablet right sidebar + navigation rail",
        screenWidth: 1280,
        screenHeight: 800,
        topInset: 108,
        bottomInset: 164,
        leftInset: 0,
        rightInset: 412,
      },
    ];
    const aspects = [9 / 20, 1, 16 / 9, 21 / 9];
    const corners = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

    for (const scenario of scenarios) {
      const bounds = computeFloatBounds(scenario);
      for (const aspect of aspects) {
        const limits = computeFloatSizeLimits(bounds, aspect);
        for (const width of [limits.minWidth, limits.defaultWidth, limits.maxWidth]) {
          const size = clampFloatSize(width, aspect, limits);
          for (const corner of corners) {
            const pos = computeCornerPosition(corner, size, bounds);
            expect(pos.x).toBeGreaterThanOrEqual(scenario.leftInset + FLOAT_EDGE_MARGIN - 0.01);
            expect(pos.x + size.width).toBeLessThanOrEqual(
              scenario.screenWidth - scenario.rightInset - FLOAT_EDGE_MARGIN + 0.01,
            );
            expect(pos.y).toBeGreaterThanOrEqual(scenario.topInset + FLOAT_EDGE_MARGIN - 0.01);
            expect(pos.y + size.height).toBeLessThanOrEqual(
              scenario.screenHeight - scenario.bottomInset - FLOAT_EDGE_MARGIN + 0.01,
            );
          }
        }
      }
    }
  });

  it("computes aspect-aware size limits across 9:20, 1:1, 16:9, 21:9, iPad, keyboard, and tight bounds", () => {
    const phoneBounds = computeFloatBounds({
      screenWidth: 390,
      screenHeight: 844,
      topInset: 96,
      bottomInset: 100,
      leftInset: 0,
      rightInset: 0,
    });
    const availW = phoneBounds.right - phoneBounds.left; // 366
    const availH = phoneBounds.bottom - phoneBounds.top; // 624

    // 9:20 portrait mobile emulator
    const portrait = computeFloatSizeLimits(phoneBounds, 9 / 20);
    expect(portrait.tooTightForPip).toBe(false);
    expect(portrait.minWidth).toBe(FLOAT_MIN_WIDTH_FLOOR);
    expect(portrait.maxWidth).toBeLessThanOrEqual(260);
    expect(portrait.maxWidth / (9 / 20)).toBeLessThanOrEqual(440);
    expect(portrait.minWidth).toBeLessThan(portrait.defaultWidth);
    expect(portrait.defaultWidth).toBeLessThan(portrait.maxWidth);

    // 16:9 landscape PC/Blender window gets full landscape range (up to 94% of availW)
    const landscape169 = computeFloatSizeLimits(phoneBounds, 16 / 9);
    expect(landscape169.tooTightForPip).toBe(false);
    expect(landscape169.maxWidth).toBeCloseTo(availW * 0.94);
    expect(landscape169.minWidth).toBeCloseTo(FLOAT_MIN_HEIGHT_FLOOR * (16 / 9));
    expect(landscape169.minWidth / (16 / 9)).toBeGreaterThanOrEqual(FLOAT_MIN_HEIGHT_FLOOR - 0.01);
    expect(landscape169.minWidth).toBeLessThan(landscape169.defaultWidth);
    expect(landscape169.defaultWidth).toBeLessThan(landscape169.maxWidth);

    // 21:9 ultrawide still keeps minWidth < defaultWidth < maxWidth and >= 84dp tall
    const ultrawide219 = computeFloatSizeLimits(phoneBounds, 21 / 9);
    expect(ultrawide219.tooTightForPip).toBe(false);
    expect(ultrawide219.minWidth / (21 / 9)).toBeCloseTo(FLOAT_MIN_HEIGHT_FLOOR);
    expect(ultrawide219.minWidth).toBeLessThan(ultrawide219.defaultWidth);
    expect(ultrawide219.defaultWidth).toBeLessThan(ultrawide219.maxWidth);

    // 1:1 square interpolates smoothly between portrait and landscape limits
    const square = computeFloatSizeLimits(phoneBounds, 1);
    expect(square.maxWidth).toBeGreaterThan(portrait.maxWidth);
    expect(square.maxWidth).toBeLessThan(landscape169.maxWidth);

    // iPad landscape viewport caps cleanly at maxWidthDp / maxHeightDp
    const ipadBounds = computeFloatBounds({
      screenWidth: 1024,
      screenHeight: 1366,
      topInset: 96,
      bottomInset: 100,
      leftInset: 0,
      rightInset: 0,
    });
    const ipadPortrait = computeFloatSizeLimits(ipadBounds, 9 / 20);
    expect(ipadPortrait.maxWidth / (9 / 20)).toBeCloseTo(440);
    const ipadLandscape = computeFloatSizeLimits(ipadBounds, 16 / 9);
    expect(ipadLandscape.maxWidth).toBeCloseTo(540);
    expect(ipadLandscape.maxWidth / (16 / 9)).toBeLessThanOrEqual(340);

    // Keyboard open keeps landscape PiP usable (>= 160dp height floor when availH permits)
    const keyboardBounds = computeFloatBounds({
      screenWidth: 390,
      screenHeight: 844,
      topInset: 96,
      bottomInset: 420,
      leftInset: 0,
      rightInset: 0,
    });
    const kbLandscape = computeFloatSizeLimits(keyboardBounds, 16 / 9);
    expect(kbLandscape.tooTightForPip).toBe(false);
    expect(kbLandscape.maxWidth / (16 / 9)).toBeCloseTo(160);
    expect(kbLandscape.maxWidth / (16 / 9)).toBeLessThanOrEqual(
      keyboardBounds.bottom - keyboardBounds.top + 0.01,
    );

    const kbPortrait = computeFloatSizeLimits(keyboardBounds, 9 / 20);
    expect(kbPortrait.maxWidth / (9 / 20)).toBeCloseTo(220);

    // Landscape phone + keyboard (availH < 72) flags tooTightForPip cleanly
    const tightLandscapeBounds = computeFloatBounds({
      screenWidth: 844,
      screenHeight: 390,
      topInset: 64,
      bottomInset: 260,
      leftInset: 44,
      rightInset: 44,
    });
    expect(tightLandscapeBounds.bottom - tightLandscapeBounds.top).toBeLessThan(72);
    const tight = computeFloatSizeLimits(tightLandscapeBounds, 16 / 9);
    expect(tight.tooTightForPip).toBe(true);
    expect(tight.minWidth).toBeLessThanOrEqual(tight.maxWidth);
    expect(tight.defaultWidth).toBeGreaterThanOrEqual(tight.minWidth);
    expect(tight.defaultWidth).toBeLessThanOrEqual(tight.maxWidth);

    // Ensure portrait never exceeds availH
    expect(portrait.maxWidth / (9 / 20)).toBeLessThanOrEqual(availH + 0.01);
  });

  it("cycles 3-tier preset scales and resolves widths from normalized scales with legacy fallback", () => {
    const [compact, medium, large] = FLOAT_PRESET_SCALES;
    // Default (0.38) -> Medium (0.52) -> Large (0.95) -> Compact (0.18) -> Medium (0.52)
    expect(computeNextPresetScale(0.38)).toBe(medium);
    expect(computeNextPresetScale(compact)).toBe(medium);
    expect(computeNextPresetScale(medium)).toBe(large);
    expect(computeNextPresetScale(large)).toBe(compact);
    expect(computeNextPresetScale(1)).toBe(compact);
    expect(computeNextPresetScale(0)).toBe(medium);

    const bounds = { left: 12, right: 378, top: 108, bottom: 722 };
    const portraitLimits = computeFloatSizeLimits(bounds, 9 / 20);
    const landscapeLimits = computeFloatSizeLimits(bounds, 16 / 9);

    expect(floatOrientationKey(9 / 20)).toBe("portraitScale");
    expect(floatOrientationKey(1)).toBe("landscapeScale");
    expect(floatOrientationKey(16 / 9)).toBe("landscapeScale");

    // Round-trip width <-> scale
    const w = widthFromScale(0.52, landscapeLimits);
    expect(scaleFromWidth(w, landscapeLimits)).toBeCloseTo(0.52);

    // Resolution priority: active orientation scale -> legacy width -> defaultWidth
    expect(
      resolveFloatWidth({ portraitScale: 0.75, width: 110 }, 9 / 20, portraitLimits),
    ).toBeCloseTo(widthFromScale(0.75, portraitLimits));
    expect(
      resolveFloatWidth({ landscapeScale: 0.9, width: 110 }, 16 / 9, landscapeLimits),
    ).toBeCloseTo(widthFromScale(0.9, landscapeLimits));
    expect(resolveFloatWidth({ width: 200 }, 16 / 9, landscapeLimits)).toBe(200);
    expect(resolveFloatWidth({ width: 999 }, 16 / 9, landscapeLimits)).toBe(
      landscapeLimits.maxWidth,
    );
    expect(resolveFloatWidth(undefined, 16 / 9, landscapeLimits)).toBe(
      landscapeLimits.defaultWidth,
    );
  });

  it("clamps size, applies rubber-band resistance, and computes corner radius", () => {
    const limits = { minWidth: 96, maxWidth: 248 };
    expect(clampFloatSize(50, 0.5, limits)).toEqual({ width: 96, height: 192 });
    expect(clampFloatSize(400, 0.5, limits)).toEqual({ width: 248, height: 496 });
    expect(clampFloatSize(140, 0.5, limits)).toEqual({ width: 140, height: 280 });

    expect(computeRubberBandWidth(140, limits)).toBe(140);
    const under = computeRubberBandWidth(40, limits);
    expect(under).toBeLessThan(96);
    expect(under).toBeGreaterThan(40);
    const over = computeRubberBandWidth(350, limits);
    expect(over).toBeGreaterThan(248);
    expect(over).toBeLessThan(350);

    expect(computeFloatCornerRadius(88)).toBeCloseTo(88 * 0.12);
    expect(computeFloatCornerRadius(240)).toBe(22);
    // Compact landscape height clamps corner radius proportionally
    expect(computeFloatCornerRadius(160, 84)).toBeCloseTo(84 * 0.12);
  });

  it("clamps resting corner position into bounds and auto-centers wide landscape floats", () => {
    const bounds = { left: 12, right: 378, top: 100, bottom: 700 };
    const size = { width: 120, height: 260 };

    expect(computeCornerPosition("top-left", size, bounds)).toEqual({ x: 12, y: 100 });
    expect(computeCornerPosition("top-right", size, bounds)).toEqual({ x: 258, y: 100 });
    expect(computeCornerPosition("bottom-left", size, bounds)).toEqual({ x: 12, y: 440 });
    expect(computeCornerPosition("bottom-right", size, bounds)).toEqual({ x: 258, y: 440 });

    // Oversized dimensions still clamp strictly inside bounds
    const oversized = computeCornerPosition("bottom-right", { width: 500, height: 900 }, bounds);
    expect(oversized.x).toBe(bounds.left);
    expect(oversized.y).toBe(bounds.top);

    // Wide landscape (>= 80% of availW = 292.8) auto-centers horizontally while preserving top/bottom
    const wideSize = { width: 320, height: 180 };
    expect(isWideCenteredFloat(wideSize.width, bounds)).toBe(true);
    expect(isWideCenteredFloat(size.width, bounds)).toBe(false);
    const expectedCenterX = bounds.left + (366 - 320) * 0.5;
    expect(computeCornerPosition("top-right", wideSize, bounds)).toEqual({
      x: expectedCenterX,
      y: 100,
    });
    expect(computeCornerPosition("top-left", wideSize, bounds)).toEqual({
      x: expectedCenterX,
      y: 100,
    });
    expect(computeCornerPosition("bottom-right", wideSize, bounds)).toEqual({
      x: expectedCenterX,
      y: 520,
    });

    expect(cornerSide("top-left")).toBe("left");
    expect(cornerSide("bottom-left")).toBe("left");
    expect(cornerSide("top-right")).toBe("right");
    expect(cornerSide("bottom-right")).toBe("right");
  });

  it("resolves nearest corner with velocity projection and preserves side for centered vertical drags", () => {
    const bounds = { left: 12, right: 378, top: 100, bottom: 700 };
    const size = { width: 120, height: 260 };

    expect(resolveNearestCorner({ x: 30, y: 120 }, { x: 0, y: 0 }, size, bounds)).toBe("top-left");
    expect(resolveNearestCorner({ x: 110, y: 260 }, { x: 1200, y: 1200 }, size, bounds)).toBe(
      "bottom-right",
    );
    expect(resolveNearestCorner({ x: 240, y: 400 }, { x: 0, y: -2000 }, size, bounds)).toBe(
      "top-right",
    );

    // Wide centered PiP dragged straight down preserves horizontal corner side
    const wideSize = { width: 320, height: 180 };
    const centeredX = bounds.left + (366 - 320) * 0.5;
    expect(
      resolveNearestCorner({ x: centeredX, y: 480 }, { x: 0, y: 0 }, wideSize, bounds, "top-left"),
    ).toBe("bottom-left");
    expect(
      resolveNearestCorner({ x: centeredX, y: 480 }, { x: 0, y: 0 }, wideSize, bounds, "top-right"),
    ).toBe("bottom-right");
  });

  it("requires intentional edge overhang relative to bounds to stash and computes matching stash corner", () => {
    const bounds = { left: 28, right: 362, top: 108, bottom: 700 };
    const width = 140;

    // Dragged >= 50% width past bounds.left (70dp overhang) -> stash left
    expect(
      shouldStashFloat({ x: bounds.left - 70, width, velocityX: 0, velocityY: 0, bounds }),
    ).toBe("left");
    // Dragged 45% past bounds.left with no velocity -> does NOT stash
    expect(
      shouldStashFloat({ x: bounds.left - 62, width, velocityX: 0, velocityY: 0, bounds }),
    ).toBeNull();
    // Dragged >= 50% width past bounds.right -> stash right
    expect(
      shouldStashFloat({
        x: bounds.right - width + 70,
        width,
        velocityX: 0,
        velocityY: 0,
        bounds,
      }),
    ).toBe("right");

    // Fast corner-to-corner flick completely inside bounds NEVER stashes
    expect(
      shouldStashFloat({ x: bounds.left + 2, width, velocityX: -1500, velocityY: 0, bounds }),
    ).toBeNull();
    expect(
      shouldStashFloat({
        x: bounds.right - width - 2,
        width,
        velocityX: 1500,
        velocityY: 0,
        bounds,
      }),
    ).toBeNull();

    // Fast horizontal throw WITH >= min(28, 0.18*w) overhang (25.2dp for w=140) stashes
    expect(
      shouldStashFloat({
        x: bounds.left - 26,
        width,
        velocityX: -1000,
        velocityY: 200,
        bounds,
      }),
    ).toBe("left");
    expect(
      shouldStashFloat({
        x: bounds.right - width + 26,
        width,
        velocityX: 1000,
        velocityY: -200,
        bounds,
      }),
    ).toBe("right");

    // Predominantly vertical / diagonal flick does NOT stash even with moderate overhang
    expect(
      shouldStashFloat({
        x: bounds.left - 26,
        width,
        velocityX: -1000,
        velocityY: 900,
        bounds,
      }),
    ).toBeNull();

    // Velocity below 950dp/s with < 50% overhang does NOT stash
    expect(
      shouldStashFloat({
        x: bounds.left - 26,
        width,
        velocityX: -800,
        velocityY: 0,
        bounds,
      }),
    ).toBeNull();

    // Stash corner matches side + vertical half so unstashing returns on the same edge
    expect(resolveStashCorner("left", 120, 140, bounds)).toBe("top-left");
    expect(resolveStashCorner("left", 500, 140, bounds)).toBe("bottom-left");
    expect(resolveStashCorner("right", 120, 140, bounds)).toBe("top-right");
    expect(resolveStashCorner("right", 500, 140, bounds)).toBe("bottom-right");
  });

  it("places inner-facing resize handle and projects corner resize cleanly inside bounds", () => {
    const bounds = { left: 12, right: 378, top: 100, bottom: 700 };

    // Docked corner handle placement
    expect(resolveResizeHandleCorner("top-right", 140, bounds)).toBe("bottom-left");
    expect(resolveResizeHandleCorner("top-left", 140, bounds)).toBe("bottom-right");
    expect(resolveResizeHandleCorner("bottom-right", 140, bounds)).toBe("top-left");
    expect(resolveResizeHandleCorner("bottom-left", 140, bounds)).toBe("top-right");

    // Wide-centered landscape handle placement
    expect(resolveResizeHandleCorner("top-left", 330, bounds)).toBe("bottom-right");
    expect(resolveResizeHandleCorner("top-right", 330, bounds)).toBe("bottom-right");
    expect(resolveResizeHandleCorner("bottom-left", 330, bounds)).toBe("top-right");
    expect(resolveResizeHandleCorner("bottom-right", 330, bounds)).toBe("top-right");

    // Exact 1:1 diagonal growth along (aspect, 1) pins top-right anchor for bottom-left handle
    const aspect = 16 / 9;
    const limits = computeFloatSizeLimits(bounds, aspect);
    const startW = 200;
    const startH = startW / aspect;
    const startRect = { x: bounds.right - startW, y: bounds.top, width: startW, height: startH };
    const deltaH = 24;
    const deltaW = deltaH * aspect;

    const diagonal = computeCornerResizeFrame({
      handleCorner: "bottom-left",
      startRect,
      translationX: -deltaW,
      translationY: deltaH,
      aspect,
      limits,
      bounds,
    });
    expect(diagonal.width).toBeCloseTo(startW + deltaW);
    expect(diagonal.height).toBeCloseTo(startH + deltaH);
    // Top-right anchor stays pinned
    expect(diagonal.x + diagonal.width).toBeCloseTo(startRect.x + startRect.width);
    expect(diagonal.y).toBeCloseTo(startRect.y);
    expect(diagonal.limitHit).toBeNull();

    // Pure single-axis X and Y drags both respond monotonically
    const onlyX = computeCornerResizeFrame({
      handleCorner: "bottom-left",
      startRect,
      translationX: -40,
      translationY: 0,
      aspect,
      limits,
      bounds,
    });
    expect(onlyX.width).toBeGreaterThan(startW);
    const onlyY = computeCornerResizeFrame({
      handleCorner: "bottom-left",
      startRect,
      translationX: 0,
      translationY: 40,
      aspect,
      limits,
      bounds,
    });
    expect(onlyY.width).toBeGreaterThan(startW);

    // Extreme outward drag hits max limit and stays strictly inside bounds
    const hitMax = computeCornerResizeFrame({
      handleCorner: "bottom-left",
      startRect,
      translationX: -600,
      translationY: 400,
      aspect,
      limits,
      bounds,
    });
    expect(hitMax.limitHit).toBe("max");
    expect(hitMax.x).toBeGreaterThanOrEqual(bounds.left);
    expect(hitMax.x + hitMax.width).toBeLessThanOrEqual(bounds.right + 0.01);
    expect(hitMax.y).toBeGreaterThanOrEqual(bounds.top);
    expect(hitMax.y + hitMax.height).toBeLessThanOrEqual(bounds.bottom + 0.01);

    // Extreme inward drag hits min limit with rubber-band
    const hitMin = computeCornerResizeFrame({
      handleCorner: "bottom-left",
      startRect,
      translationX: 400,
      translationY: -400,
      aspect,
      limits,
      bounds,
    });
    expect(hitMin.limitHit).toBe("min");
    expect(hitMin.width).toBeLessThan(limits.minWidth);
    expect(hitMin.width).toBeGreaterThan(limits.minWidth * 0.6);

    // Bottom-right corner docked (handle at top-left) pins bottom-right anchor
    const brRect = {
      x: bounds.right - startW,
      y: bounds.bottom - startH,
      width: startW,
      height: startH,
    };
    const brDrag = computeCornerResizeFrame({
      handleCorner: "top-left",
      startRect: brRect,
      translationX: -deltaW,
      translationY: -deltaH,
      aspect,
      limits,
      bounds,
    });
    expect(brDrag.width).toBeCloseTo(startW + deltaW);
    expect(brDrag.x + brDrag.width).toBeCloseTo(brRect.x + brRect.width);
    expect(brDrag.y + brDrag.height).toBeCloseTo(brRect.y + brRect.height);
  });

  it("rubber-bands pan Y strictly within ±24dp while damping X overhang for stash", () => {
    const bounds = { left: 12, right: 378, top: 100, bottom: 700 };
    const size = { width: 140, height: 220 };

    expect(computeRubberBandAxis(150, 100, 480, FLOAT_PAN_Y_MAX_OVERSHOOT)).toBe(150);

    const draggedWayUp = computePanPosition({
      rawX: 100,
      rawY: -500,
      size,
      bounds,
    });
    expect(draggedWayUp.x).toBe(100);
    expect(draggedWayUp.y).toBeLessThan(bounds.top);
    expect(draggedWayUp.y).toBeGreaterThan(bounds.top - FLOAT_PAN_Y_MAX_OVERSHOOT);

    const draggedWayDown = computePanPosition({
      rawX: 100,
      rawY: 2000,
      size,
      bounds,
    });
    expect(draggedWayDown.y).toBeGreaterThan(bounds.bottom - size.height);
    expect(draggedWayDown.y).toBeLessThan(bounds.bottom - size.height + FLOAT_PAN_Y_MAX_OVERSHOOT);

    // X overhang is soft-damped and can cross 50% stash threshold
    const draggedLeft = computePanPosition({
      rawX: bounds.left - 120,
      rawY: 200,
      size,
      bounds,
    });
    expect(bounds.left - draggedLeft.x).toBeGreaterThan(size.width * 0.5);
    expect(bounds.left - draggedLeft.x).toBeLessThan(120);
  });

  it("clamps stash tab vertical position to bounds and preserves area on rotation", () => {
    const bounds = { left: 12, right: 378, top: 100, bottom: 700 };
    expect(computeStashTabTop(200, 200, bounds)).toBe(200 + (200 - STASH_TAB_HEIGHT) / 2);
    expect(computeStashTabTop(50, 60, bounds)).toBe(100);
    expect(computeStashTabTop(680, 200, bounds)).toBe(700 - STASH_TAB_HEIGHT);

    const portraitAspect = 9 / 19.5;
    const landscapeAspect = 19.5 / 9;
    const limits = { minWidth: 96, maxWidth: 344 };
    const landscapeW = computeAspectChangeWidth(130, portraitAspect, landscapeAspect, limits);
    const portraitArea = 130 * (130 / portraitAspect);
    const landscapeArea = landscapeW * (landscapeW / landscapeAspect);
    expect(landscapeW).toBeLessThanOrEqual(limits.maxWidth);
    expect(landscapeW).toBeGreaterThan(130);
    if (landscapeW < limits.maxWidth) {
      expect(landscapeArea).toBeCloseTo(portraitArea, -1);
    }

    const backPortraitW = computeAspectChangeWidth(180, landscapeAspect, portraitAspect, limits);
    expect(backPortraitW).toBeLessThan(180);
    expect(backPortraitW).toBeGreaterThanOrEqual(limits.minWidth);
  });

  it("maps contain rect cleanly without cropping during aspect transitions and identity at full", () => {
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

    // Mismatched transient aspect uses min(scaleX, scaleY) so stream never crops
    const mismatched = computeWebViewTransformForWindow(
      { width: 280, height: 140 },
      { width: fullVideoRect.width, height: fullVideoRect.height },
      containRect,
    );
    expect(mismatched.scale).toBeCloseTo(140 / containRect.height);
    expect(containRect.width * mismatched.scale).toBeLessThanOrEqual(280 + 0.01);
    expect(containRect.height * mismatched.scale).toBeLessThanOrEqual(140 + 0.01);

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
