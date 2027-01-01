import { describe, expect, it } from "vite-plus/test";

import {
  LAUNCH_REVEAL_APERTURE_BLEED,
  LAUNCH_REVEAL_APERTURE_RADIUS_FACTOR,
  LAUNCH_REVEAL_BACKDROP_COLOR,
  LAUNCH_REVEAL_COMPRESSION_END_SCALE,
  LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT,
  LAUNCH_REVEAL_COMPRESSION_PEAK_SCALE,
  LAUNCH_REVEAL_PHASE1_DURATION_MS,
  LAUNCH_REVEAL_PHASE2_DURATION_MS,
  LAUNCH_REVEAL_PHASE2_START_MS,
  LAUNCH_REVEAL_PHASE3_DURATION_MS,
  LAUNCH_REVEAL_PHASE3_START_MS,
  LAUNCH_REVEAL_REDUCED_MOTION_MS,
  LAUNCH_REVEAL_RING_STROKE_WIDTH,
  LAUNCH_REVEAL_SHARDS,
  LAUNCH_REVEAL_TOTAL_MS,
  clampUnit,
  computeApertureBorderWidth,
  computeApertureFrame,
  computeApertureGeometry,
  computeCompressionScale,
  computeEmblemFrame,
  computeFocalDotFrame,
  computePhaseProgresses,
  computeReducedMotionOpacity,
  computeReducedMotionPlan,
  computeShardFrame,
  normalizeRange,
} from "./launchRevealMath";

describe("launchRevealMath phase progress clamping", () => {
  it("keeps total timeline at 920ms across the three choreography phases", () => {
    expect(LAUNCH_REVEAL_BACKDROP_COLOR).toBe("#060a14");
    expect(LAUNCH_REVEAL_PHASE1_DURATION_MS).toBe(340);
    expect(LAUNCH_REVEAL_PHASE2_DURATION_MS).toBe(190);
    expect(LAUNCH_REVEAL_PHASE3_DURATION_MS).toBe(390);
    expect(LAUNCH_REVEAL_PHASE2_START_MS).toBe(340);
    expect(LAUNCH_REVEAL_PHASE3_START_MS).toBe(530);
    expect(LAUNCH_REVEAL_TOTAL_MS).toBe(920);
  });

  it("clamps invalid, negative, boundary, and overflow timings cleanly", () => {
    expect(clampUnit(Number.NaN)).toBe(0);
    expect(clampUnit(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampUnit(-0.25)).toBe(0);
    expect(clampUnit(0.42)).toBe(0.42);
    expect(clampUnit(1.8)).toBe(1);

    expect(normalizeRange(50, 100, 100)).toBe(0);
    expect(normalizeRange(100, 100, 100)).toBe(1);
    expect(normalizeRange(Number.NaN, 0, 1)).toBe(0);

    expect(computePhaseProgresses(-100)).toEqual({ phase1: 0, phase2: 0, phase3: 0, total: 0 });
    expect(computePhaseProgresses(Number.NaN)).toEqual({
      phase1: 0,
      phase2: 0,
      phase3: 0,
      total: 0,
    });
    expect(computePhaseProgresses(0)).toEqual({ phase1: 0, phase2: 0, phase3: 0, total: 0 });

    const midPhase1 = computePhaseProgresses(170);
    expect(midPhase1.phase1).toBeCloseTo(0.5, 6);
    expect(midPhase1.phase2).toBe(0);
    expect(midPhase1.phase3).toBe(0);

    const endPhase1 = computePhaseProgresses(340);
    expect(endPhase1.phase1).toBe(1);
    expect(endPhase1.phase2).toBe(0);
    expect(endPhase1.phase3).toBe(0);

    const midPhase2 = computePhaseProgresses(435);
    expect(midPhase2.phase1).toBe(1);
    expect(midPhase2.phase2).toBeCloseTo(0.5, 6);
    expect(midPhase2.phase3).toBe(0);

    const endPhase2 = computePhaseProgresses(530);
    expect(endPhase2.phase1).toBe(1);
    expect(endPhase2.phase2).toBe(1);
    expect(endPhase2.phase3).toBe(0);

    const midPhase3 = computePhaseProgresses(725);
    expect(midPhase3.phase1).toBe(1);
    expect(midPhase3.phase2).toBe(1);
    expect(midPhase3.phase3).toBeCloseTo(0.5, 6);

    expect(computePhaseProgresses(920)).toEqual({ phase1: 1, phase2: 1, phase3: 1, total: 1 });
    expect(computePhaseProgresses(4_000)).toEqual({ phase1: 1, phase2: 1, phase3: 1, total: 1 });
  });
});

describe("launchRevealMath shard convergence geometry", () => {
  it("sweeps all three monochrome dialogue shards from asymmetric offsets onto the trine mark targets", () => {
    expect(LAUNCH_REVEAL_SHARDS).toHaveLength(3);
    expect(LAUNCH_REVEAL_SHARDS.map((shard) => shard.color)).toEqual([
      "#f8fafc",
      "#d4d8df",
      "#94a3b8",
    ]);

    for (const shard of LAUNCH_REVEAL_SHARDS) {
      const start = computeShardFrame(shard, 0, 0);
      const mid = computeShardFrame(shard, 0.5, 0);
      const end = computeShardFrame(shard, 1, 0);
      const phase2Cleared = computeShardFrame(shard, 1, 0.3);

      expect(start.translateX).toBeCloseTo(shard.startX, 6);
      expect(start.translateY).toBeCloseTo(shard.startY, 6);
      expect(start.rotateDeg).toBeCloseTo(shard.startRotateDeg, 6);
      expect(start.scale).toBeCloseTo(shard.startScale, 6);
      expect(start.opacity).toBe(0);

      // Midpoint follows the curved sweep (arc offset peaks at p1 = 0.5) and stays bright.
      expect(mid.translateX).toBeCloseTo((shard.startX + shard.targetX) / 2 + shard.arcOffsetX, 6);
      expect(mid.translateY).toBeCloseTo((shard.startY + shard.targetY) / 2 + shard.arcOffsetY, 6);
      expect(mid.opacity).toBe(1);

      // Convergence locks accurately onto the >_ prism target geometry.
      expect(end.translateX).toBeCloseTo(shard.targetX, 6);
      expect(end.translateY).toBeCloseTo(shard.targetY, 6);
      expect(end.rotateDeg).toBeCloseTo(shard.targetRotateDeg, 6);
      expect(end.scale).toBeCloseTo(1, 6);
      expect(end.opacity).toBeGreaterThan(0);
      expect(end.opacity).toBeLessThan(0.25);

      // Shards clear cleanly once focal compression begins.
      expect(phase2Cleared.opacity).toBe(0);
    }
  });
});

describe("launchRevealMath focal compression curve & focal dot handoff", () => {
  it("inhales smoothly from 1 to 1.07 then compresses continuously to 0.14", () => {
    expect(computeCompressionScale(0)).toBeCloseTo(1, 6);
    expect(computeCompressionScale(LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT)).toBeCloseTo(
      LAUNCH_REVEAL_COMPRESSION_PEAK_SCALE,
      6,
    );
    expect(computeCompressionScale(1)).toBeCloseTo(LAUNCH_REVEAL_COMPRESSION_END_SCALE, 6);

    // Monotonically rises during inhale, monotonically falls during compression.
    const inhaleSamples = [0, 0.08, 0.16, LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT].map(
      computeCompressionScale,
    );
    for (let i = 1; i < inhaleSamples.length; i += 1) {
      expect(inhaleSamples[i]).toBeGreaterThan(inhaleSamples[i - 1]!);
    }

    const compressSamples = [LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT, 0.45, 0.65, 0.85, 1].map(
      computeCompressionScale,
    );
    for (let i = 1; i < compressSamples.length; i += 1) {
      expect(compressSamples[i]).toBeLessThan(compressSamples[i - 1]!);
    }
  });

  it("hands off cleanly from emblem + wordmark into the centered focal dot and aperture burst", () => {
    const startEmblem = computeEmblemFrame(0, 0);
    expect(startEmblem.squircleOpacity).toBe(0);
    expect(startEmblem.wordmarkOpacity).toBe(0);

    const lockedEmblem = computeEmblemFrame(1, 0);
    expect(lockedEmblem.squircleScale).toBeCloseTo(1, 6);
    expect(lockedEmblem.squircleOpacity).toBe(1);
    expect(lockedEmblem.glyphOpacity).toBe(1);
    expect(lockedEmblem.wordmarkOpacity).toBe(1);
    expect(lockedEmblem.wordmarkTranslateY).toBe(0);

    const compressedEmblem = computeEmblemFrame(1, 1);
    expect(compressedEmblem.squircleScale).toBeCloseTo(LAUNCH_REVEAL_COMPRESSION_END_SCALE, 6);
    expect(compressedEmblem.squircleOpacity).toBe(0);
    expect(compressedEmblem.wordmarkOpacity).toBe(0);

    const dotBeforePhase2 = computeFocalDotFrame(0, 0);
    expect(dotBeforePhase2.opacity).toBe(0);

    const dotReady = computeFocalDotFrame(1, 0);
    expect(dotReady.opacity).toBe(1);
    expect(dotReady.scale).toBeCloseTo(1, 6);
    expect(dotReady.haloOpacity).toBeCloseTo(0.65, 6);

    const dotAfterApertureBurst = computeFocalDotFrame(1, 0.25);
    expect(dotAfterApertureBurst.opacity).toBe(0);
    expect(dotAfterApertureBurst.haloOpacity).toBe(0);
  });
});

describe("launchRevealMath aperture geometry across iPhone, iPad, and Android dimensions", () => {
  const devices = [
    { name: "iPhone 16 Pro portrait", width: 402, height: 874 },
    { name: "iPhone SE portrait", width: 375, height: 667 },
    { name: "iPad Pro 11 portrait", width: 834, height: 1194 },
    { name: "iPad Pro 13 landscape", width: 1366, height: 1024 },
    { name: "Android phone portrait", width: 412, height: 915 },
    { name: "Android tablet landscape", width: 1280, height: 800 },
  ] as const;

  it.each(devices)("covers all four corners on $name ($width x $height)", ({ width, height }) => {
    const geometry = computeApertureGeometry(width, height);
    const cornerDistance = Math.hypot(width / 2, height / 2);

    expect(geometry.cx).toBeCloseTo(width / 2, 6);
    expect(geometry.cy).toBeCloseTo(height / 2, 6);
    expect(geometry.maxRadius).toBeCloseTo(
      Math.hypot(width, height) * LAUNCH_REVEAL_APERTURE_RADIUS_FACTOR,
      6,
    );
    expect(geometry.maxRadius).toBeGreaterThan(cornerDistance * 1.1);

    const startFrame = computeApertureFrame(0, geometry.maxRadius);
    expect(startFrame.radius).toBe(0);
    expect(startFrame.ringOpacity).toBe(0);
    expect(startFrame.ringStrokeWidth).toBeCloseTo(LAUNCH_REVEAL_RING_STROKE_WIDTH, 6);

    const midFrame = computeApertureFrame(0.35, geometry.maxRadius);
    expect(midFrame.radius).toBeCloseTo(geometry.maxRadius * 0.35, 6);
    expect(midFrame.ringRadius).toBeCloseTo(midFrame.radius, 6);
    expect(midFrame.ringOpacity).toBeGreaterThan(0.4);
    expect(midFrame.ringStrokeWidth).toBeLessThan(LAUNCH_REVEAL_RING_STROKE_WIDTH);
    expect(midFrame.ringStrokeWidth).toBeGreaterThan(1);

    const endFrame = computeApertureFrame(1, geometry.maxRadius);
    expect(endFrame.radius).toBeCloseTo(geometry.maxRadius, 6);
    expect(endFrame.ringOpacity).toBe(0);

    const apertureMaxRadius = Math.ceil(geometry.maxRadius);
    const apertureOuterRadius = apertureMaxRadius + LAUNCH_REVEAL_APERTURE_BLEED;

    // Closed aperture fills the full circle with zero center gap.
    const closedBorder = computeApertureBorderWidth(startFrame.radius, apertureMaxRadius);
    expect(closedBorder).toBe(apertureOuterRadius);
    expect(apertureOuterRadius - closedBorder).toBe(0);

    // Mid-reveal inner opening matches the luminous iris ring radius with zero drift.
    const midBorder = computeApertureBorderWidth(midFrame.radius, apertureMaxRadius);
    expect(apertureOuterRadius - midBorder).toBeCloseTo(midFrame.radius, 6);

    // End-of-reveal inner opening extends well past all four corners, and clears to 0 past outer edge.
    const endBorder = computeApertureBorderWidth(endFrame.radius, apertureMaxRadius);
    expect(apertureOuterRadius - endBorder).toBeCloseTo(geometry.maxRadius, 6);
    expect(apertureOuterRadius - endBorder).toBeGreaterThan(cornerDistance * 1.1);
    expect(computeApertureBorderWidth(apertureOuterRadius, apertureMaxRadius)).toBe(0);
    expect(computeApertureBorderWidth(apertureOuterRadius + 50, apertureMaxRadius)).toBe(0);
  });

  it("clamps aperture border widths for custom bleed and invalid inputs", () => {
    expect(LAUNCH_REVEAL_APERTURE_BLEED).toBe(4);
    expect(computeApertureBorderWidth(0, 500)).toBe(504);
    expect(computeApertureBorderWidth(250, 500)).toBe(254);
    expect(computeApertureBorderWidth(500, 500)).toBe(4);
    expect(computeApertureBorderWidth(504, 500)).toBe(0);
    expect(computeApertureBorderWidth(620, 500)).toBe(0);

    expect(computeApertureBorderWidth(0, 500, 0)).toBe(500);
    expect(computeApertureBorderWidth(500, 500, 0)).toBe(0);
    expect(computeApertureBorderWidth(0, 500, 6)).toBe(506);
    expect(computeApertureBorderWidth(0, 500, -4)).toBe(500);
    expect(computeApertureBorderWidth(0, 500, Number.NaN)).toBe(500);

    expect(computeApertureBorderWidth(-20, 500)).toBe(504);
    expect(computeApertureBorderWidth(Number.NaN, 500)).toBe(504);
    expect(computeApertureBorderWidth(100, 0)).toBe(0);
    expect(computeApertureBorderWidth(100, -50)).toBe(0);
    expect(computeApertureBorderWidth(100, Number.NaN)).toBe(0);
  });

  it("handles zero or non-finite viewport dimensions safely", () => {
    expect(computeApertureGeometry(0, 0)).toEqual({ cx: 0, cy: 0, maxRadius: 0 });
    expect(computeApertureGeometry(-100, Number.NaN)).toEqual({ cx: 0, cy: 0, maxRadius: 0 });
    expect(computeApertureFrame(0.5, Number.NaN).radius).toBe(0);
  });
});

describe("launchRevealMath reduced-motion bypass", () => {
  it("switches to a 200ms crossfade plan without morph or aperture mask when reduced motion is enabled", () => {
    const reduced = computeReducedMotionPlan(true);
    expect(reduced).toEqual({
      mode: "crossfade",
      durationMs: LAUNCH_REVEAL_REDUCED_MOTION_MS,
      usesApertureMask: false,
      usesShardMorph: false,
    });

    const full = computeReducedMotionPlan(false);
    expect(full).toEqual({
      mode: "choreographed",
      durationMs: LAUNCH_REVEAL_TOTAL_MS,
      usesApertureMask: true,
      usesShardMorph: true,
    });

    expect(computeReducedMotionOpacity(-0.5)).toBe(1);
    expect(computeReducedMotionOpacity(0)).toBe(1);
    expect(computeReducedMotionOpacity(0.5)).toBeCloseTo(0.5, 6);
    expect(computeReducedMotionOpacity(1)).toBe(0);
    expect(computeReducedMotionOpacity(2)).toBe(0);
  });
});
