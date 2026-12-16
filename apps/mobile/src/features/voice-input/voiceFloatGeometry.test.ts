import { describe, expect, it } from "vite-plus/test";

import {
  clampVoiceFloatWidth,
  computeVoiceFloatAuxiliaryBottom,
  computeVoiceFloatAvailableWidth,
  computeVoiceFloatCornerRadii,
  computeVoiceFloatDragStep,
  computeVoiceFloatFrameGeometry,
  computeVoiceFloatMaxTickerHeight,
  computeVoiceFloatVerticalRange,
  resolveVoiceFloatArrowTarget,
  resolveVoiceFloatControlVisibility,
  resolveVoiceFloatEffectiveBottom,
  resolveVoiceFloatTargetWidth,
  sanitizeVoiceFloatPreference,
  VOICE_FLOAT_AXIS_THRESHOLD,
  VOICE_FLOAT_COLLAPSED_WIDTH,
  VOICE_FLOAT_MIN_BOTTOM_OFFSET,
  VOICE_FLOAT_MIN_WIDTH,
  VOICE_FLOAT_PILL_HEIGHT,
  VOICE_FLOAT_PILL_RADIUS,
  type VoiceFloatDragState,
} from "./voiceFloatGeometry";

const INITIAL_DRAG: VoiceFloatDragState = {
  xUnlocked: false,
  yUnlocked: false,
  xAnchor: 0,
  yAnchor: 0,
  openedFromCollapsed: false,
};

describe("voiceFloatGeometry", () => {
  it("sanitizes stored preferences and clamps out-of-range numbers on load", () => {
    expect(sanitizeVoiceFloatPreference(null)).toBeUndefined();
    expect(sanitizeVoiceFloatPreference("left")).toBeUndefined();
    expect(sanitizeVoiceFloatPreference({ side: "top" })).toBeUndefined();
    expect(sanitizeVoiceFloatPreference({ side: "left" })).toEqual({ side: "left" });
    expect(sanitizeVoiceFloatPreference({ side: "right", width: 240.4, bottom: 96.6 })).toEqual({
      side: "right",
      width: 240,
      bottom: 97,
    });
    expect(sanitizeVoiceFloatPreference({ side: "left", width: 50, bottom: -20 })).toEqual({
      side: "left",
      width: VOICE_FLOAT_MIN_WIDTH,
      bottom: 0,
    });
    expect(sanitizeVoiceFloatPreference({ side: "right", width: 9999, bottom: 9999 })).toEqual({
      side: "right",
      width: 1200,
      bottom: 2400,
    });
    expect(
      sanitizeVoiceFloatPreference({
        side: "left",
        width: Number.NaN,
        bottom: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ side: "left" });
  });

  it("computes arrow target side", () => {
    expect(resolveVoiceFloatArrowTarget("right")).toBe("left");
    expect(resolveVoiceFloatArrowTarget("left")).toBe("right");
  });

  it("clamps width to [168, availableWidth] and preserves compact width when collapsed", () => {
    const available = computeVoiceFloatAvailableWidth({
      windowWidth: 400,
      insetLeft: 0,
      insetRight: 0,
    });
    expect(available).toBe(376);
    expect(clampVoiceFloatWidth(120, available)).toBe(168);
    expect(clampVoiceFloatWidth(500, available)).toBe(376);
    expect(clampVoiceFloatWidth(260, available)).toBe(260);

    // Narrow fold/split screen still respects available width.
    expect(computeVoiceFloatAvailableWidth({ windowWidth: 160, insetLeft: 0, insetRight: 0 })).toBe(
      160,
    );
    expect(clampVoiceFloatWidth(200, 160)).toBe(160);

    // Stored width applies to ticker and expanded, never to collapsed timer.
    expect(
      resolveVoiceFloatTargetWidth({
        isWide: false,
        hasTicker: false,
        expanded: false,
        storedWidth: 280,
        availableWidth: 376,
      }),
    ).toBe(VOICE_FLOAT_COLLAPSED_WIDTH);
    expect(
      resolveVoiceFloatTargetWidth({
        isWide: true,
        hasTicker: true,
        expanded: false,
        storedWidth: 280,
        availableWidth: 376,
      }),
    ).toBe(280);
    expect(
      resolveVoiceFloatTargetWidth({
        isWide: true,
        hasTicker: false,
        expanded: true,
        storedWidth: 420,
        availableWidth: 300,
      }),
    ).toBe(300);
  });

  it("enforces vertical bounds and shifts above the keyboard without changing stored bottom", () => {
    const range = computeVoiceFloatVerticalRange({
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      pillHeight: 44,
      keyboardHeight: 0,
    });
    expect(range.minBottomOffset).toBe(VOICE_FLOAT_MIN_BOTTOM_OFFSET);
    // 840 - 44 - 64 - 24 - 44 = 664
    expect(range.maxBottomOffset).toBe(664);

    const closed = resolveVoiceFloatEffectiveBottom({
      storedBottomOffset: 100,
      defaultBottomOffset: 140,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      pillHeight: 44,
      keyboardHeight: 0,
    });
    expect(closed.baseBottomOffset).toBe(100);
    expect(closed.effectiveBottomOffset).toBe(100);
    expect(closed.absoluteBottom).toBe(124);

    // Keyboard of 320 dp pushes a low window up to 320 + 12 - 24 = 308 dp offset, while base stays 100.
    const withKeyboard = resolveVoiceFloatEffectiveBottom({
      storedBottomOffset: 100,
      defaultBottomOffset: 140,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      pillHeight: 44,
      keyboardHeight: 320,
    });
    expect(withKeyboard.baseBottomOffset).toBe(100);
    expect(withKeyboard.effectiveBottomOffset).toBe(308);
    expect(withKeyboard.absoluteBottom).toBe(332);

    // Window already above keyboard stays put.
    const highWithKeyboard = resolveVoiceFloatEffectiveBottom({
      storedBottomOffset: 450,
      defaultBottomOffset: 140,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      pillHeight: 44,
      keyboardHeight: 320,
    });
    expect(highWithKeyboard.effectiveBottomOffset).toBe(450);

    // Auxiliary overlay flips below the pill when the pill sits near the top header.
    const auxHigh = computeVoiceFloatAuxiliaryBottom({
      anchorBottom: 680,
      anchorHeight: 44,
      auxiliaryHeight: 44,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      hasAnchor: true,
    });
    expect(auxHigh).toBe(680 - 44 - 10);
  });

  it("applies independent 10 dp axis thresholds so horizontal drags do not drift vertically", () => {
    // Sub-threshold movement on both axes does not move either axis.
    const sub = computeVoiceFloatDragStep({
      side: "right",
      translationX: -9,
      translationY: 9,
      startWidth: 240,
      startBottomOffset: 120,
      startCollapsed: false,
      state: INITIAL_DRAG,
      minWidth: 168,
      maxWidth: 376,
      minBottomOffset: 8,
      maxBottomOffset: 600,
    });
    expect(sub.justStarted).toBe(false);
    expect(sub.state.xUnlocked).toBe(false);
    expect(sub.state.yUnlocked).toBe(false);
    expect(sub.width).toBe(240);
    expect(sub.bottomOffset).toBe(120);

    // Crossing X threshold unlocks X only (anchor = -10, no jump), Y stays locked at 0 drift.
    const unlockX = computeVoiceFloatDragStep({
      side: "right",
      translationX: -VOICE_FLOAT_AXIS_THRESHOLD,
      translationY: 8,
      startWidth: 240,
      startBottomOffset: 120,
      startCollapsed: false,
      state: sub.state,
      minWidth: 168,
      maxWidth: 376,
      minBottomOffset: 8,
      maxBottomOffset: 600,
    });
    expect(unlockX.justStarted).toBe(true);
    expect(unlockX.state.xUnlocked).toBe(true);
    expect(unlockX.state.yUnlocked).toBe(false);
    expect(unlockX.width).toBe(240);
    expect(unlockX.bottomOffset).toBe(120);

    // Further sideways drag grows width 1:1 while Y jitter < 10 dp still does not drift vertically.
    const moveX = computeVoiceFloatDragStep({
      side: "right",
      translationX: -50,
      translationY: -9,
      startWidth: 240,
      startBottomOffset: 120,
      startCollapsed: false,
      state: unlockX.state,
      minWidth: 168,
      maxWidth: 376,
      minBottomOffset: 8,
      maxBottomOffset: 600,
    });
    expect(moveX.justStarted).toBe(false);
    expect(moveX.width).toBe(280);
    expect(moveX.bottomOffset).toBe(120);
  });

  it("mirrors horizontal drag direction on the left side and reports min/max limits", () => {
    // Docked left: dragging right (+X) widens the window.
    const unlock = computeVoiceFloatDragStep({
      side: "left",
      translationX: 10,
      translationY: 0,
      startWidth: 220,
      startBottomOffset: 100,
      startCollapsed: false,
      state: INITIAL_DRAG,
      minWidth: 168,
      maxWidth: 300,
      minBottomOffset: 8,
      maxBottomOffset: 500,
    });
    const widen = computeVoiceFloatDragStep({
      side: "left",
      translationX: 120,
      translationY: 0,
      startWidth: 220,
      startBottomOffset: 100,
      startCollapsed: false,
      state: unlock.state,
      minWidth: 168,
      maxWidth: 300,
      minBottomOffset: 8,
      maxBottomOffset: 500,
    });
    expect(widen.width).toBe(300);
    expect(widen.widthLimit).toBe("max");

    // Dragging left (-X) narrows to 168 min and reports min limit.
    const narrow = computeVoiceFloatDragStep({
      side: "left",
      translationX: -80,
      translationY: 0,
      startWidth: 220,
      startBottomOffset: 100,
      startCollapsed: false,
      state: unlock.state,
      minWidth: 168,
      maxWidth: 300,
      minBottomOffset: 8,
      maxBottomOffset: 500,
    });
    expect(narrow.width).toBe(168);
    expect(narrow.widthLimit).toBe("min");

    // Dragging collapsed timer grip inwards opens the wider window.
    const openFromCollapsed = computeVoiceFloatDragStep({
      side: "right",
      translationX: -10,
      translationY: 0,
      startWidth: VOICE_FLOAT_COLLAPSED_WIDTH,
      startBottomOffset: 100,
      startCollapsed: true,
      state: INITIAL_DRAG,
      minWidth: 168,
      maxWidth: 360,
      minBottomOffset: 8,
      maxBottomOffset: 500,
    });
    expect(openFromCollapsed.state.openedFromCollapsed).toBe(true);
    expect(openFromCollapsed.width).toBe(168);

    const pullFurther = computeVoiceFloatDragStep({
      side: "right",
      translationX: -45,
      translationY: 0,
      startWidth: VOICE_FLOAT_COLLAPSED_WIDTH,
      startBottomOffset: 100,
      startCollapsed: true,
      state: openFromCollapsed.state,
      minWidth: 168,
      maxWidth: 360,
      minBottomOffset: 8,
      maxBottomOffset: 500,
    });
    expect(pullFurther.width).toBe(203);
  });

  it("mirrors corner radii across the crossing and clamps to half width/height", () => {
    const rightDocked = computeVoiceFloatCornerRadii({
      dockProgress: 1,
      width: 240,
      height: VOICE_FLOAT_PILL_HEIGHT,
    });
    expect(rightDocked).toEqual({
      topLeft: VOICE_FLOAT_PILL_RADIUS,
      bottomLeft: VOICE_FLOAT_PILL_RADIUS,
      topRight: 0,
      bottomRight: 0,
    });

    const leftDocked = computeVoiceFloatCornerRadii({
      dockProgress: 0,
      width: 240,
      height: VOICE_FLOAT_PILL_HEIGHT,
    });
    expect(leftDocked).toEqual({
      topLeft: 0,
      bottomLeft: 0,
      topRight: VOICE_FLOAT_PILL_RADIUS,
      bottomRight: VOICE_FLOAT_PILL_RADIUS,
    });

    // At midpoint crossing, all 4 corners are smoothly rounded.
    const crossing = computeVoiceFloatCornerRadii({
      dockProgress: 0.5,
      width: 240,
      height: VOICE_FLOAT_PILL_HEIGHT,
    });
    expect(crossing).toEqual({
      topLeft: VOICE_FLOAT_PILL_RADIUS,
      bottomLeft: VOICE_FLOAT_PILL_RADIUS,
      topRight: VOICE_FLOAT_PILL_RADIUS,
      bottomRight: VOICE_FLOAT_PILL_RADIUS,
    });

    // During early emergence (width = 20), radius clamps to width / 2 = 10 so nothing protrudes.
    const emerging = computeVoiceFloatFrameGeometry({
      dockProgress: 1,
      emergence: 0.1,
      targetWidth: 200,
      targetHeight: 44,
      windowWidth: 400,
      insetLeft: 0,
      insetRight: 10,
      reducedMotion: false,
    });
    expect(emerging.width).toBeCloseTo(20);
    expect(emerging.left).toBeCloseTo(370);
    expect(emerging.radii.topLeft).toBeCloseTo(10);
    expect(emerging.radii.topRight).toBe(0);

    // Left edge emergence keeps left anchored at insetLeft.
    const emergingLeft = computeVoiceFloatFrameGeometry({
      dockProgress: 0,
      emergence: 0.25,
      targetWidth: 200,
      targetHeight: 44,
      windowWidth: 400,
      insetLeft: 12,
      insetRight: 0,
      reducedMotion: false,
    });
    expect(emergingLeft.left).toBe(12);
    expect(emergingLeft.width).toBeCloseTo(50);
    expect(emergingLeft.radii.topLeft).toBe(0);
    expect(emergingLeft.radii.topRight).toBe(VOICE_FLOAT_PILL_RADIUS);
  });

  it("drops waveform first, then time, never a button at narrow widths", () => {
    // At 168 dp with all 4 expanded buttons (cancel, arrow, finish, send): neither waveform nor time fits.
    expect(
      resolveVoiceFloatControlVisibility({
        width: 168,
        expanded: true,
        canSend: true,
        hasTicker: true,
      }),
    ).toEqual({ showWaveform: false, showTime: false, showLabel: false });

    // At 212 dp: time fits, waveform still dropped.
    expect(
      resolveVoiceFloatControlVisibility({
        width: 212,
        expanded: true,
        canSend: true,
        hasTicker: true,
      }),
    ).toEqual({ showWaveform: false, showTime: true, showLabel: false });

    // At 260 dp: both time and waveform fit.
    expect(
      resolveVoiceFloatControlVisibility({
        width: 260,
        expanded: true,
        canSend: true,
        hasTicker: true,
      }),
    ).toEqual({ showWaveform: true, showTime: true, showLabel: false });

    // Wider ticker allows more visible transcript lines up to window cap.
    expect(computeVoiceFloatMaxTickerHeight({ width: 340, windowHeight: 900 })).toBeGreaterThan(
      computeVoiceFloatMaxTickerHeight({ width: 180, windowHeight: 900 }),
    );
  });
});
