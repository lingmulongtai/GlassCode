import { describe, expect, it } from "vite-plus/test";

import {
  computeVideoDismissDragState,
  doesCenteredTransportFit,
  formatPlaybackRateLabel,
  formatSignedSeekDelta,
  formatVideoRemainingTime,
  formatVideoTime,
  nextVideoPlaybackRate,
  resolveClampedSkipTarget,
  resolveDoubleTapZone,
  resolveFineScrubSensitivity,
  resolveFineScrubTargetSeconds,
  resolveScrubPillOffset,
  resolveScrubTimeSeconds,
  resolveVideoProgressFraction,
  shouldDismissVideoVerticalDrag,
  VIDEO_PLAYBACK_RATES,
  VIDEO_SPEED_PICKER_RATES,
} from "./liquidGlassVideoControlsMath";

describe("liquidGlassVideoControlsMath", () => {
  describe("formatVideoTime", () => {
    it("formats seconds, minutes, and hours cleanly", () => {
      expect(formatVideoTime(0)).toBe("0:00");
      expect(formatVideoTime(5)).toBe("0:05");
      expect(formatVideoTime(65)).toBe("1:05");
      expect(formatVideoTime(599.9)).toBe("9:59");
      expect(formatVideoTime(3725)).toBe("1:02:05");
      expect(formatVideoTime(36000)).toBe("10:00:00");
    });

    it("clamps negative and non-finite inputs to 0:00", () => {
      expect(formatVideoTime(-12)).toBe("0:00");
      expect(formatVideoTime(Number.NaN)).toBe("0:00");
      expect(formatVideoTime(Number.POSITIVE_INFINITY)).toBe("0:00");
      expect(formatVideoTime(Number.NEGATIVE_INFINITY)).toBe("0:00");
    });
  });

  describe("formatVideoRemainingTime", () => {
    it("formats remaining duration with leading minus sign", () => {
      expect(formatVideoRemainingTime(17, 100)).toBe("-1:23");
      expect(formatVideoRemainingTime(0, 90)).toBe("-1:30");
      expect(formatVideoRemainingTime(90, 90)).toBe("-0:00");
      expect(formatVideoRemainingTime(120, 90)).toBe("-0:00");
      expect(formatVideoRemainingTime(-5, 65)).toBe("-1:05");
      expect(formatVideoRemainingTime(10, Number.NaN)).toBe("-0:00");
    });

    it("keeps elapsed plus remaining consistent with floored total duration", () => {
      expect(formatVideoTime(0.9)).toBe("0:00");
      expect(formatVideoRemainingTime(0.9, 10)).toBe("-0:10");
      expect(formatVideoTime(3.7)).toBe("0:03");
      expect(formatVideoRemainingTime(3.7, 10.4)).toBe("-0:07");
      expect(formatVideoTime(9.9)).toBe("0:09");
      expect(formatVideoRemainingTime(9.9, 10.2)).toBe("-0:01");
      expect(formatVideoRemainingTime(10.8, 10.4)).toBe("-0:00");
    });
  });

  describe("resolveScrubTimeSeconds", () => {
    it("maps pointer X across the track width and clamps to 0..duration", () => {
      expect(resolveScrubTimeSeconds(0, 200, 120)).toBe(0);
      expect(resolveScrubTimeSeconds(100, 200, 120)).toBe(60);
      expect(resolveScrubTimeSeconds(200, 200, 120)).toBe(120);
      expect(resolveScrubTimeSeconds(-40, 200, 120)).toBe(0);
      expect(resolveScrubTimeSeconds(300, 200, 120)).toBe(120);
    });

    it("returns 0 for zero, negative, or non-finite track width or duration", () => {
      expect(resolveScrubTimeSeconds(50, 0, 120)).toBe(0);
      expect(resolveScrubTimeSeconds(50, -100, 120)).toBe(0);
      expect(resolveScrubTimeSeconds(50, 200, 0)).toBe(0);
      expect(resolveScrubTimeSeconds(Number.NaN, 200, 120)).toBe(0);
      expect(resolveScrubTimeSeconds(50, 200, Number.NaN)).toBe(0);
    });
  });

  describe("resolveVideoProgressFraction", () => {
    it("clamps progress to 0..1 and handles invalid inputs safely", () => {
      expect(resolveVideoProgressFraction(0, 100)).toBe(0);
      expect(resolveVideoProgressFraction(25, 100)).toBe(0.25);
      expect(resolveVideoProgressFraction(150, 100)).toBe(1);
      expect(resolveVideoProgressFraction(-10, 100)).toBe(0);
      expect(resolveVideoProgressFraction(10, 0)).toBe(0);
      expect(resolveVideoProgressFraction(Number.NaN, 100)).toBe(0);
    });
  });

  describe("resolveClampedSkipTarget", () => {
    it("applies skip deltas clamped within 0..duration", () => {
      expect(resolveClampedSkipTarget(25, -10, 100)).toBe(15);
      expect(resolveClampedSkipTarget(5, -10, 100)).toBe(0);
      expect(resolveClampedSkipTarget(95, 10, 100)).toBe(100);
      expect(resolveClampedSkipTarget(40, 10, 100)).toBe(50);
      expect(resolveClampedSkipTarget(10, 10, 0)).toBe(0);
      expect(resolveClampedSkipTarget(Number.NaN, 10, 100)).toBe(10);
      expect(resolveClampedSkipTarget(20, Number.NaN, 100)).toBe(20);
    });
  });

  describe("nextVideoPlaybackRate", () => {
    it("cycles through VIDEO_PLAYBACK_RATES in order and wraps around", () => {
      expect(VIDEO_PLAYBACK_RATES).toEqual([1, 1.25, 1.5, 2, 0.5]);
      expect(nextVideoPlaybackRate(1)).toBe(1.25);
      expect(nextVideoPlaybackRate(1.25)).toBe(1.5);
      expect(nextVideoPlaybackRate(1.5)).toBe(2);
      expect(nextVideoPlaybackRate(2)).toBe(0.5);
      expect(nextVideoPlaybackRate(0.5)).toBe(1);
    });

    it("tolerates minor floating-point drift and resets unknown rates to 1", () => {
      expect(nextVideoPlaybackRate(1.250001)).toBe(1.5);
      expect(nextVideoPlaybackRate(3)).toBe(1);
      expect(nextVideoPlaybackRate(Number.NaN)).toBe(1);
    });
  });

  describe("formatPlaybackRateLabel", () => {
    it("formats playback rates with multiplication sign", () => {
      expect(formatPlaybackRateLabel(1)).toBe("1×");
      expect(formatPlaybackRateLabel(1.25)).toBe("1.25×");
      expect(formatPlaybackRateLabel(1.5)).toBe("1.5×");
      expect(formatPlaybackRateLabel(2)).toBe("2×");
      expect(formatPlaybackRateLabel(0.5)).toBe("0.5×");
      expect(formatPlaybackRateLabel(0)).toBe("1×");
      expect(formatPlaybackRateLabel(Number.NaN)).toBe("1×");
    });
  });

  describe("resolveScrubPillOffset", () => {
    it("centers the pill above the thumb while clamping within the track", () => {
      expect(resolveScrubPillOffset(0, 200, 52)).toBe(0);
      expect(resolveScrubPillOffset(0.5, 200, 52)).toBe(74);
      expect(resolveScrubPillOffset(1, 200, 52)).toBe(148);
      expect(resolveScrubPillOffset(0.05, 200, 52)).toBe(0);
      expect(resolveScrubPillOffset(0.98, 200, 52)).toBe(148);
      expect(resolveScrubPillOffset(0.5, 0, 52)).toBe(0);
    });
  });

  describe("resolveDoubleTapZone", () => {
    it("classifies left 35%, center 30%, and right 35% zones", () => {
      expect(resolveDoubleTapZone(10, 300)).toBe("backward");
      expect(resolveDoubleTapZone(104, 300)).toBe("backward");
      expect(resolveDoubleTapZone(150, 300)).toBe("center");
      expect(resolveDoubleTapZone(196, 300)).toBe("forward");
      expect(resolveDoubleTapZone(290, 300)).toBe("forward");
      expect(resolveDoubleTapZone(10, 0)).toBe("center");
    });
  });

  describe("VIDEO_SPEED_PICKER_RATES", () => {
    it("lists ascending speed tray presets from 0.5x to 2x", () => {
      expect(VIDEO_SPEED_PICKER_RATES).toEqual([0.5, 0.75, 1, 1.25, 1.5, 2]);
    });
  });

  describe("formatSignedSeekDelta", () => {
    it("formats positive, negative, zero, and non-finite seek deltas", () => {
      expect(formatSignedSeekDelta(0)).toBe("+0:00");
      expect(formatSignedSeekDelta(12.2)).toBe("+0:12");
      expect(formatSignedSeekDelta(-75.4)).toBe("-1:15");
      expect(formatSignedSeekDelta(Number.NaN)).toBe("+0:00");
    });
  });

  describe("resolveFineScrubSensitivity", () => {
    it("steps down scrubbing sensitivity as the finger lifts vertically", () => {
      expect(resolveFineScrubSensitivity(0)).toBe(1);
      expect(resolveFineScrubSensitivity(-41)).toBe(1);
      expect(resolveFineScrubSensitivity(-42)).toBe(0.5);
      expect(resolveFineScrubSensitivity(95)).toBe(0.5);
      expect(resolveFineScrubSensitivity(-96)).toBe(0.25);
      expect(resolveFineScrubSensitivity(Number.NaN)).toBe(1);
    });
  });

  describe("resolveFineScrubTargetSeconds", () => {
    it("scales horizontal drag deltas by sensitivity and clamps to duration", () => {
      expect(
        resolveFineScrubTargetSeconds({
          baseTimeSeconds: 30,
          deltaX: 50,
          trackWidth: 200,
          durationSeconds: 120,
          sensitivity: 1,
        }),
      ).toBe(60);
      expect(
        resolveFineScrubTargetSeconds({
          baseTimeSeconds: 30,
          deltaX: 50,
          trackWidth: 200,
          durationSeconds: 120,
          sensitivity: 0.5,
        }),
      ).toBe(45);
      expect(
        resolveFineScrubTargetSeconds({
          baseTimeSeconds: 30,
          deltaX: -100,
          trackWidth: 200,
          durationSeconds: 120,
          sensitivity: 0.25,
        }),
      ).toBe(15);
      expect(
        resolveFineScrubTargetSeconds({
          baseTimeSeconds: 115,
          deltaX: 100,
          trackWidth: 200,
          durationSeconds: 120,
          sensitivity: 1,
        }),
      ).toBe(120);
      expect(
        resolveFineScrubTargetSeconds({
          baseTimeSeconds: 10,
          deltaX: 20,
          trackWidth: 0,
          durationSeconds: 120,
          sensitivity: 1,
        }),
      ).toBe(0);
    });
  });

  describe("vertical dismiss drag math", () => {
    it("reduces scale and backdrop opacity progressively during vertical drag", () => {
      expect(computeVideoDismissDragState(0, 800)).toEqual({ scale: 1, backdropOpacity: 1 });
      const mid = computeVideoDismissDragState(180, 800);
      expect(mid.scale).toBeLessThan(1);
      expect(mid.scale).toBeGreaterThan(0.82);
      expect(mid.backdropOpacity).toBeLessThan(1);
      expect(mid.backdropOpacity).toBeGreaterThan(0.22);
      const max = computeVideoDismissDragState(600, 800);
      expect(max.scale).toBeCloseTo(0.82, 5);
      expect(max.backdropOpacity).toBeCloseTo(0.22, 5);
    });

    it("triggers dismiss on sufficient distance or directional flick velocity", () => {
      expect(shouldDismissVideoVerticalDrag(120, 0)).toBe(true);
      expect(shouldDismissVideoVerticalDrag(-120, 0)).toBe(true);
      expect(shouldDismissVideoVerticalDrag(40, 900)).toBe(true);
      expect(shouldDismissVideoVerticalDrag(40, -900)).toBe(false);
      expect(shouldDismissVideoVerticalDrag(30, 300)).toBe(false);
      expect(shouldDismissVideoVerticalDrag(10, 1200)).toBe(true);
    });
  });

  describe("doesCenteredTransportFit", () => {
    it("allows true geometric centering on standard inline 16:9 and fullscreen videos", () => {
      // Standard inline 16:9 chat video (~312x176 to 340x191) with compact bottom dock (56dp)
      expect(
        doesCenteredTransportFit({
          containerHeight: 176,
          heroDiameter: 56,
          topInset: 0,
          bottomDockHeight: 56,
        }),
      ).toBe(true);
      // Fullscreen portrait and landscape
      expect(
        doesCenteredTransportFit({
          containerHeight: 840,
          heroDiameter: 66,
          topInset: 96,
          bottomDockHeight: 100,
        }),
      ).toBe(true);
      expect(
        doesCenteredTransportFit({
          containerHeight: 390,
          heroDiameter: 66,
          topInset: 68,
          bottomDockHeight: 92,
        }),
      ).toBe(true);
    });

    it("falls back to inline bottom play button on ultra-short panoramic strips", () => {
      expect(
        doesCenteredTransportFit({
          containerHeight: 120,
          heroDiameter: 56,
          topInset: 0,
          bottomDockHeight: 56,
        }),
      ).toBe(false);
      expect(
        doesCenteredTransportFit({
          containerHeight: 0,
          heroDiameter: 56,
          topInset: 0,
          bottomDockHeight: 56,
        }),
      ).toBe(false);
    });
  });
});
