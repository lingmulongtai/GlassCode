import { describe, expect, it } from "vite-plus/test";

import {
  ACTIVE_TURN_RIM_DELAY_MS,
  ACTIVE_TURN_RIM_FADE_IN_MS,
  COMPOSER_ACTION_ICON_TRANSITION_MS,
  COMPOSER_ACTION_PRESS_SCALE,
  COMPOSER_INLINE_PILL_PRESS_SCALE,
  PROMPT_SUGGESTION_ENTER_MS,
  SEGMENTED_CONTROL_SPRING_CONFIG,
  SEGMENTED_CONTROL_TRACK_PADDING,
  SKELETON_SHIMMER_CYCLE_MS,
  SKELETON_SHIMMER_MAX_OPACITY,
  SKELETON_SHIMMER_MIN_OPACITY,
  computeSegmentOffsets,
  computeSegmentWidths,
  computeSkeletonShimmerOpacity,
  pointerXToTrackX,
  resolveActiveTurnRimColors,
  resolveSegmentIndexAtX,
  resolveSegmentScrubPosition,
} from "./controlMotion";

describe("SegmentedControl horizontal spring & scrub math", () => {
  it("uses a critically-damped zero-overshoot spring config", () => {
    const { damping, stiffness, mass, overshootClamping } = SEGMENTED_CONTROL_SPRING_CONFIG;
    const zeta = damping / (2 * Math.sqrt(stiffness * mass));
    expect(overshootClamping).toBe(true);
    expect(zeta).toBeGreaterThan(0.7);
    expect(zeta).toBeLessThan(1.0);
  });

  it("maps pointer X to segment indices and smooth continuous scrub positions across uneven widths", () => {
    const widths = computeSegmentWidths(300, 3, [60, 140, 100]);
    const offsets = computeSegmentOffsets(widths);
    expect(widths).toEqual([60, 140, 100]);
    expect(offsets).toEqual([0, 60, 200]);

    expect(resolveSegmentIndexAtX(-10, offsets, widths)).toBe(0);
    expect(resolveSegmentIndexAtX(59.9, offsets, widths)).toBe(0);
    expect(resolveSegmentIndexAtX(60, offsets, widths)).toBe(1);
    expect(resolveSegmentIndexAtX(199.9, offsets, widths)).toBe(1);
    expect(resolveSegmentIndexAtX(200, offsets, widths)).toBe(2);
    expect(resolveSegmentIndexAtX(340, offsets, widths)).toBe(2);

    // Centers are at 30, 130, 250.
    expect(resolveSegmentScrubPosition(30, offsets, widths)).toBeCloseTo(0, 6);
    expect(resolveSegmentScrubPosition(80, offsets, widths)).toBeCloseTo(0.5, 6);
    expect(resolveSegmentScrubPosition(130, offsets, widths)).toBeCloseTo(1, 6);
    expect(resolveSegmentScrubPosition(190, offsets, widths)).toBeCloseTo(1.5, 6);
    expect(resolveSegmentScrubPosition(250, offsets, widths)).toBeCloseTo(2, 6);
    expect(resolveSegmentScrubPosition(-50, offsets, widths)).toBe(0);
    expect(resolveSegmentScrubPosition(500, offsets, widths)).toBe(2);
  });

  it("flips track coordinates cleanly under RTL", () => {
    expect(pointerXToTrackX(13, 306, SEGMENTED_CONTROL_TRACK_PADDING, false)).toBe(10);
    expect(pointerXToTrackX(293, 306, SEGMENTED_CONTROL_TRACK_PADDING, true)).toBe(10);
    expect(pointerXToTrackX(Number.NaN, 306, SEGMENTED_CONTROL_TRACK_PADDING, false)).toBe(0);
  });
});

describe("GlassSkeleton stepped-wave opacity shimmer", () => {
  it("produces a smooth, continuous, bounded wave with per-bar phase offsets and honors reduceMotion", () => {
    expect(SKELETON_SHIMMER_CYCLE_MS).toBe(1800);
    expect(computeSkeletonShimmerOpacity(0.37, 2, true)).toBe(SKELETON_SHIMMER_MAX_OPACITY);
    expect(computeSkeletonShimmerOpacity(Number.NaN, 1, false)).toBe(SKELETON_SHIMMER_MAX_OPACITY);

    // Zero seam at wrap boundary 0 and 1.
    expect(computeSkeletonShimmerOpacity(0, 0, false)).toBeCloseTo(
      computeSkeletonShimmerOpacity(1, 0, false),
      6,
    );
    expect(computeSkeletonShimmerOpacity(0, 0, false)).toBeCloseTo(SKELETON_SHIMMER_MIN_OPACITY, 6);
    expect(computeSkeletonShimmerOpacity(0.5, 0, false)).toBeCloseTo(
      SKELETON_SHIMMER_MAX_OPACITY,
      6,
    );

    // Adjacent bars read distinct staggered opacities at the same cycle instant.
    const bar0 = computeSkeletonShimmerOpacity(0.25, 0, false);
    const bar1 = computeSkeletonShimmerOpacity(0.25, 1, false);
    const bar2 = computeSkeletonShimmerOpacity(0.25, 2, false);
    expect(bar0).not.toBeCloseTo(bar1, 3);
    expect(bar1).not.toBeCloseTo(bar2, 3);
    for (const value of [bar0, bar1, bar2]) {
      expect(value).toBeGreaterThanOrEqual(SKELETON_SHIMMER_MIN_OPACITY);
      expect(value).toBeLessThanOrEqual(SKELETON_SHIMMER_MAX_OPACITY);
    }
  });
});

describe("Composer micro-interaction & delayed active-turn rim constants", () => {
  it("stays within tactile motion budgets and returns distinct dark/light sapphire rim tints", () => {
    expect(COMPOSER_ACTION_PRESS_SCALE).toBe(0.93);
    expect(COMPOSER_INLINE_PILL_PRESS_SCALE).toBe(0.97);
    expect(COMPOSER_ACTION_ICON_TRANSITION_MS).toBeLessThan(180);
    expect(PROMPT_SUGGESTION_ENTER_MS).toBe(220);
    expect(ACTIVE_TURN_RIM_DELAY_MS).toBe(3000);
    expect(ACTIVE_TURN_RIM_FADE_IN_MS).toBe(420);

    const dark = resolveActiveTurnRimColors(true);
    const light = resolveActiveTurnRimColors(false);
    expect(dark.borderColor).not.toBe(light.borderColor);
    expect(dark.fillColor).not.toBe(light.fillColor);
  });
});
