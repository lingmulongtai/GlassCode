import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  getFloatingOverlayChromeSnapshot,
  resetFloatingOverlayChromeForTests,
  setFloatingOverlayChrome,
} from "../../lib/floatingOverlayChrome";
import {
  clampVoiceFloatWidth,
  computeVoiceFloatAuxiliaryBottom,
  computeVoiceFloatAvailableWidth,
  computeVoiceFloatCornerRadii,
  computeVoiceFloatDragStep,
  computeVoiceFloatFrameGeometry,
  computeVoiceFloatMaxTickerHeight,
  computeVoiceFloatRubberBand,
  computeVoiceFloatVerticalRange,
  resolveVoiceFloatArrowTarget,
  resolveVoiceFloatChromeBounds,
  resolveVoiceFloatControlVisibility,
  resolveVoiceFloatEffectiveBottom,
  resolveVoiceFloatTargetWidth,
  sanitizeVoiceFloatPreference,
  VOICE_FLOAT_AXIS_THRESHOLD,
  VOICE_FLOAT_CHROME_BREATHING_GAP,
  VOICE_FLOAT_COLLAPSED_WIDTH,
  VOICE_FLOAT_MIN_BOTTOM_OFFSET,
  VOICE_FLOAT_MIN_WIDTH,
  VOICE_FLOAT_PILL_HEIGHT,
  VOICE_FLOAT_PILL_RADIUS,
  VOICE_FLOAT_VERTICAL_OVERSHOOT,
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

  it("enforces vertical bounds with 16dp breathing room and shifts above the keyboard without changing stored bottom", () => {
    const range = computeVoiceFloatVerticalRange({
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      pillHeight: 44,
      keyboardHeight: 0,
    });
    expect(range.minBottomOffset).toBe(VOICE_FLOAT_MIN_BOTTOM_OFFSET);
    // Default topClearance = 44 + 64 + 16 = 124 -> maxBottomOffset = 840 - 124 - 24 - 44 = 648
    expect(range.maxBottomOffset).toBe(648);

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

    // Keyboard of 320 dp pushes a low window up to 320 + 16 - 24 = 312 dp offset, while base stays 100.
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
    expect(withKeyboard.effectiveBottomOffset).toBe(312);
    expect(withKeyboard.absoluteBottom).toBe(336);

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

  it("clamps persisted bottom offsets and tall tickers cleanly inside live bottom and top chrome clearances", () => {
    // Android Glass Header (44 + 84 + 16 = 144) + floating tab bar & FAB (158 + 16 = 174).
    const clampedOldPref = resolveVoiceFloatEffectiveBottom({
      storedBottomOffset: 8,
      defaultBottomOffset: 150,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      pillHeight: 44,
      minBottomClearance: 174,
      topClearance: 144,
    });
    expect(clampedOldPref.minBottomOffset).toBe(150);
    expect(clampedOldPref.maxBottomOffset).toBe(840 - 144 - 24 - 44);
    expect(clampedOldPref.baseBottomOffset).toBe(150);
    expect(clampedOldPref.effectiveBottomOffset).toBe(150);
    expect(clampedOldPref.absoluteBottom).toBe(174);

    // Tall expanded ticker (180 dp) parked near the top pushes cleanly below the 144 dp header zone.
    const tallTicker = resolveVoiceFloatEffectiveBottom({
      storedBottomOffset: 620,
      defaultBottomOffset: 150,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      pillHeight: 180,
      minBottomClearance: 174,
      topClearance: 144,
    });
    // 840 - 144 - 24 - 180 = 492 -> top edge = 24 + 492 + 180 = 696 -> 840 - 696 = 144 dp from top.
    expect(tallTicker.maxBottomOffset).toBe(492);
    expect(tallTicker.effectiveBottomOffset).toBe(492);
    expect(tallTicker.absoluteBottom + 180).toBeLessThanOrEqual(840 - 144);
    expect(tallTicker.absoluteBottom).toBeGreaterThanOrEqual(174);

    // ThreadComposer clearance (164 pt on iPhone) clamps low persisted bottom cleanly above composer.
    const overComposer = resolveVoiceFloatEffectiveBottom({
      storedBottomOffset: 40,
      defaultBottomOffset: 130,
      windowHeight: 852,
      insetTop: 59,
      insetBottom: 34,
      pillHeight: 44,
      minBottomClearance: 148 + VOICE_FLOAT_CHROME_BREATHING_GAP,
      topClearance: 103 + VOICE_FLOAT_CHROME_BREATHING_GAP,
    });
    expect(overComposer.minBottomOffset).toBe(130);
    expect(overComposer.absoluteBottom).toBe(164);

    // Tight landscape band caps max ticker height so the popup still fits between keyboard and header.
    const tightTickerMax = computeVoiceFloatMaxTickerHeight({
      width: 300,
      windowHeight: 390,
      availableHeight: 84,
    });
    expect(tightTickerMax).toBe(40);
  });

  it("keeps auxiliary voice surfaces clear of live bottom and top chrome even without an anchor pill", () => {
    // VoiceResultPill shown alone when stored/anchor bottom is too low -> lifted to live floor (174).
    const soloResult = computeVoiceFloatAuxiliaryBottom({
      anchorBottom: 40,
      anchorHeight: 44,
      auxiliaryHeight: 52,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      hasAnchor: false,
      minAbsoluteBottom: 174,
      topClearance: 144,
    });
    expect(soloResult).toBe(174);

    // AutoStopNoticeBanner shown alone near top -> clamped below topClearance (840 - 144 - 52 = 644).
    const soloNoticeHigh = computeVoiceFloatAuxiliaryBottom({
      anchorBottom: 720,
      anchorHeight: 44,
      auxiliaryHeight: 52,
      windowHeight: 840,
      insetTop: 44,
      insetBottom: 24,
      hasAnchor: false,
      minAbsoluteBottom: 174,
      topClearance: 144,
    });
    expect(soloNoticeHigh).toBe(644);

    // Stacked chip above anchor near top flips below anchor, but never below minAbsoluteBottom.
    const stackedTight = computeVoiceFloatAuxiliaryBottom({
      anchorBottom: 190,
      anchorHeight: 44,
      auxiliaryHeight: 52,
      windowHeight: 380,
      insetTop: 44,
      insetBottom: 24,
      hasAnchor: true,
      minAbsoluteBottom: 174,
      topClearance: 144,
    });
    expect(stackedTight).toBeGreaterThanOrEqual(174);
    expect(stackedTight + 52).toBeLessThanOrEqual(380 - 144);
  });

  it("applies hyperbolic iPhone PiP rubber-band resistance beyond vertical bounds while keeping clamped resting targets", () => {
    expect(computeVoiceFloatRubberBand(200, 150, 600)).toEqual({
      value: 200,
      clamped: 200,
      limitHit: null,
    });
    expect(computeVoiceFloatRubberBand(150, 150, 600)).toEqual({
      value: 150,
      clamped: 150,
      limitHit: null,
    });
    expect(computeVoiceFloatRubberBand(600, 150, 600)).toEqual({
      value: 600,
      clamped: 600,
      limitHit: null,
    });

    // Pushing 24 dp below min yields 50% overshoot (12 dp) and reports limitHit "min".
    const belowHalf = computeVoiceFloatRubberBand(150 - VOICE_FLOAT_VERTICAL_OVERSHOOT, 150, 600);
    expect(belowHalf.clamped).toBe(150);
    expect(belowHalf.value).toBeCloseTo(138);
    expect(belowHalf.limitHit).toBe("min");

    // Pushing far below min stays strictly above min - maxOvershoot (126).
    const belowFar = computeVoiceFloatRubberBand(-500, 150, 600);
    expect(belowFar.clamped).toBe(150);
    expect(belowFar.value).toBeGreaterThan(150 - VOICE_FLOAT_VERTICAL_OVERSHOOT);
    expect(belowFar.value).toBeLessThan(150);
    expect(belowFar.limitHit).toBe("min");

    // Pushing 24 dp above max yields +12 dp visual overshoot and reports limitHit "max".
    const aboveHalf = computeVoiceFloatRubberBand(600 + VOICE_FLOAT_VERTICAL_OVERSHOOT, 150, 600);
    expect(aboveHalf.clamped).toBe(600);
    expect(aboveHalf.value).toBeCloseTo(612);
    expect(aboveHalf.limitHit).toBe("max");

    // Drag step returns both clamped bottomOffset and rubber-banded visualBottomOffset.
    const unlockY = computeVoiceFloatDragStep({
      side: "right",
      translationX: 0,
      translationY: 10,
      startWidth: 240,
      startBottomOffset: 160,
      startCollapsed: false,
      state: INITIAL_DRAG,
      minWidth: 168,
      maxWidth: 376,
      minBottomOffset: 150,
      maxBottomOffset: 600,
    });
    expect(unlockY.state.yUnlocked).toBe(true);
    expect(unlockY.bottomOffset).toBe(160);
    expect(unlockY.visualBottomOffset).toBe(160);
    expect(unlockY.bottomLimit).toBeNull();

    // Dragging down 34 dp past unlock pushes raw bottom to 126 (24 dp into forbidden bottom chrome).
    const pushDown = computeVoiceFloatDragStep({
      side: "right",
      translationX: 0,
      translationY: 44,
      startWidth: 240,
      startBottomOffset: 160,
      startCollapsed: false,
      state: unlockY.state,
      minWidth: 168,
      maxWidth: 376,
      minBottomOffset: 150,
      maxBottomOffset: 600,
    });
    expect(pushDown.bottomOffset).toBe(150);
    expect(pushDown.visualBottomOffset).toBeCloseTo(138);
    expect(pushDown.bottomLimit).toBe("min");

    // Dragging up past top header ceiling (raw bottom = 624 -> 24 dp above 600).
    const pushUp = computeVoiceFloatDragStep({
      side: "right",
      translationX: 0,
      translationY: -454,
      startWidth: 240,
      startBottomOffset: 160,
      startCollapsed: false,
      state: unlockY.state,
      minWidth: 168,
      maxWidth: 376,
      minBottomOffset: 150,
      maxBottomOffset: 600,
    });
    expect(pushUp.bottomOffset).toBe(600);
    expect(pushUp.visualBottomOffset).toBeCloseTo(612);
    expect(pushUp.bottomLimit).toBe("max");

    // Body vertical drag locks horizontal resizing even with sideways drift.
    const bodyDrag = computeVoiceFloatDragStep({
      side: "right",
      translationX: -80,
      translationY: 34,
      startWidth: 240,
      startBottomOffset: 160,
      startCollapsed: false,
      state: unlockY.state,
      minWidth: 168,
      maxWidth: 376,
      minBottomOffset: 150,
      maxBottomOffset: 600,
      lockHorizontal: true,
    });
    expect(bodyDrag.state.xUnlocked).toBe(false);
    expect(bodyDrag.width).toBe(240);
    expect(bodyDrag.bottomOffset).toBe(150);
    expect(bodyDrag.visualBottomOffset).toBeLessThan(150);
    expect(bodyDrag.bottomLimit).toBe("min");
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

  describe("resolveVoiceFloatChromeBounds", () => {
    afterEach(() => {
      resetFloatingOverlayChromeForTests();
    });

    it("computes Android and iOS fallbacks with 16dp breathing room before any screen registers", () => {
      const emptyChrome = getFloatingOverlayChromeSnapshot();

      // Android floating tabs + right FAB + 84dp Glass Header.
      const androidRight = resolveVoiceFloatChromeBounds({
        platformOs: "android",
        side: "right",
        insets: { top: 44, bottom: 24, left: 0, right: 0 },
        chrome: emptyChrome,
        nativeMetrics: null,
        floatingTabs: true,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      // Tab bar = 24 + 6 + 60 = 90; FAB = 90 + 56 + 12 = 158; +16 = 174.
      expect(androidRight.minBottomClearance).toBe(174);
      expect(androidRight.wideMinBottomClearance).toBe(174);
      // Glass header = max(44, 12) + 84 = 128; +16 = 144.
      expect(androidRight.topClearance).toBe(144);

      // Android left side clears the floating tab bar while wide auxiliary pills still clear the right FAB.
      const androidLeft = resolveVoiceFloatChromeBounds({
        platformOs: "android",
        side: "left",
        insets: { top: 44, bottom: 24, left: 0, right: 0 },
        chrome: emptyChrome,
        nativeMetrics: null,
        floatingTabs: true,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      expect(androidLeft.minBottomClearance).toBe(90 + VOICE_FLOAT_CHROME_BREATHING_GAP);
      expect(androidLeft.wideMinBottomClearance).toBe(174);

      // iOS right side clears the 56pt floating New Thread compose button (+128pt) + 16pt breathing room.
      const iosRight = resolveVoiceFloatChromeBounds({
        platformOs: "ios",
        side: "right",
        insets: { top: 59, bottom: 34, left: 0, right: 0 },
        chrome: emptyChrome,
        nativeMetrics: null,
        floatingTabs: false,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      expect(iosRight.minBottomClearance).toBe(
        34 + 56 + 16 + 56 + VOICE_FLOAT_CHROME_BREATHING_GAP,
      );
      expect(iosRight.wideMinBottomClearance).toBe(34 + 128 + VOICE_FLOAT_CHROME_BREATHING_GAP);
      expect(iosRight.topClearance).toBe(59 + 64 + VOICE_FLOAT_CHROME_BREATHING_GAP);

      // iOS left side clears the tab bar + 16pt, while wide pills clear the right compose button too.
      const iosLeft = resolveVoiceFloatChromeBounds({
        platformOs: "ios",
        side: "left",
        insets: { top: 59, bottom: 34, left: 0, right: 0 },
        chrome: emptyChrome,
        nativeMetrics: null,
        floatingTabs: false,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      expect(iosLeft.minBottomClearance).toBe(34 + 56 + VOICE_FLOAT_CHROME_BREATHING_GAP);
      expect(iosLeft.wideMinBottomClearance).toBe(34 + 128 + VOICE_FLOAT_CHROME_BREATHING_GAP);
    });

    it("trusts live registered chrome without phantom FAB height and respects navigation rails and iPhone Duo metrics", () => {
      // Usage tab registered with only a tab bar (no FAB on right) -> no phantom FAB clearance.
      setFloatingOverlayChrome("usage-screen", {
        topHeight: 103,
        bottomHeight: 90,
      });
      const usageBounds = resolveVoiceFloatChromeBounds({
        platformOs: "ios",
        side: "right",
        insets: { top: 59, bottom: 34, left: 0, right: 0 },
        chrome: getFloatingOverlayChromeSnapshot(),
        nativeMetrics: null,
        floatingTabs: false,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      expect(usageBounds.minBottomClearance).toBe(90 + VOICE_FLOAT_CHROME_BREATHING_GAP);
      expect(usageBounds.wideMinBottomClearance).toBe(90 + VOICE_FLOAT_CHROME_BREATHING_GAP);
      expect(usageBounds.topClearance).toBe(103 + VOICE_FLOAT_CHROME_BREATHING_GAP);

      // Switching to Chats tab adds right-side floating compose button (155pt -> 171pt on right, 106pt on left).
      setFloatingOverlayChrome("usage-screen", {
        topHeight: 103,
        bottomHeight: 90,
        bottomRightHeight: 155,
      });
      const chatsRight = resolveVoiceFloatChromeBounds({
        platformOs: "ios",
        side: "right",
        insets: { top: 59, bottom: 34, left: 0, right: 0 },
        chrome: getFloatingOverlayChromeSnapshot(),
        nativeMetrics: null,
        floatingTabs: false,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      const chatsLeft = resolveVoiceFloatChromeBounds({
        platformOs: "ios",
        side: "left",
        insets: { top: 59, bottom: 34, left: 0, right: 0 },
        chrome: getFloatingOverlayChromeSnapshot(),
        nativeMetrics: null,
        floatingTabs: false,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      expect(chatsRight.minBottomClearance).toBe(171);
      expect(chatsLeft.minBottomClearance).toBe(106);
      // Wide auxiliary pills always clear both sides' chrome (right FAB included).
      expect(chatsLeft.wideMinBottomClearance).toBe(171);

      // Android tablet with 72dp left navigation rail docks against the rail instead of overlapping it.
      resetFloatingOverlayChromeForTests();
      setFloatingOverlayChrome("tablet-shell", {
        topHeight: 108,
        bottomRightHeight: 88,
        leftRailWidth: 72,
      });
      const tabletBounds = resolveVoiceFloatChromeBounds({
        platformOs: "android",
        side: "left",
        insets: { top: 24, bottom: 16, left: 0, right: 0 },
        chrome: getFloatingOverlayChromeSnapshot(),
        nativeMetrics: null,
        floatingTabs: true,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      expect(tabletBounds.insetLeft).toBe(72);
      expect(tabletBounds.insetRight).toBe(0);
      expect(tabletBounds.minBottomClearance).toBe(VOICE_FLOAT_CHROME_BREATHING_GAP);
      expect(tabletBounds.wideMinBottomClearance).toBe(88 + VOICE_FLOAT_CHROME_BREATHING_GAP);

      // iPhone Duo vertical rail + bottomBarInset respected even before screen chrome registers.
      resetFloatingOverlayChromeForTests();
      const duoBounds = resolveVoiceFloatChromeBounds({
        platformOs: "ios",
        side: "left",
        insets: { top: 44, bottom: 20, left: 0, right: 0 },
        chrome: getFloatingOverlayChromeSnapshot(),
        nativeMetrics: {
          width: 800,
          height: 900,
          hasHinge: true,
          horizontalSizeClass: "regular",
          verticalBarEdge: "left",
          safeArea: { top: 44, bottom: 20, left: 68, right: 0 },
          reservedRegions: [],
          bottomBarInset: 36,
        },
        floatingTabs: false,
        floatingBarHeight: 60,
        fabSize: 56,
        floatingTabsBottom: 6,
      });
      expect(duoBounds.insetLeft).toBe(68);
      expect(duoBounds.minBottomClearance).toBe(36 + 56 + VOICE_FLOAT_CHROME_BREATHING_GAP);
    });
  });
});
