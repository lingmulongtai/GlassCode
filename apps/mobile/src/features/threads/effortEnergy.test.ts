import { describe, expect, it } from "vite-plus/test";

import {
  classifyOptionPillEffect,
  EFFORT_PALETTE,
  EFFORT_RESTING_STARS,
  EFFORT_SPARK_POOL,
  EFFORT_SPARK_POOL_SIZE,
  interpolateEffortColor,
  resolveEffortBurstConfig,
  resolveEffortGlow,
  resolveEffortHaptic,
  resolveEffortRatio,
  resolveEffortSparkCount,
  resolveEffortTrackGradient,
  resolveEffortTrackHeight,
  resolveTickStopX,
  resolveVisibleTickIndices,
} from "./effortEnergy";

describe("effortEnergy", () => {
  it("computes effort ratios and honors ultrathink prompt control", () => {
    expect(resolveEffortRatio(0, 4, false)).toBe(0);
    expect(resolveEffortRatio(1, 3, false)).toBe(0.5);
    expect(resolveEffortRatio(3, 4, false)).toBe(1);
    expect(resolveEffortRatio(0, 4, true)).toBe(1);
    expect(resolveEffortRatio(0, 1, false)).toBe(0);
  });

  it("interpolates the blue -> indigo -> violet -> magenta palette and adds gold at the top stop", () => {
    expect(interpolateEffortColor(0)).toBe(EFFORT_PALETTE.calmBlue);
    expect(interpolateEffortColor(0.5)).toBe(EFFORT_PALETTE.indigo);
    expect(interpolateEffortColor(0.75)).toBe(EFFORT_PALETTE.violet);
    expect(interpolateEffortColor(1)).toBe(EFFORT_PALETTE.magenta);

    const midGradient = resolveEffortTrackGradient(0.5);
    expect(midGradient[0]).toEqual({ offset: "0%", color: EFFORT_PALETTE.calmBlue });
    expect(midGradient.at(-1)).toEqual({ offset: "100%", color: EFFORT_PALETTE.indigo });

    const topGradient = resolveEffortTrackGradient(1);
    expect(topGradient[0]).toEqual({ offset: "0%", color: EFFORT_PALETTE.calmBlue });
    expect(topGradient.at(-1)).toEqual({ offset: "100%", color: EFFORT_PALETTE.warmGold });
  });

  it("scales track height, thumb glow, and spark burst intensity with t", () => {
    expect(resolveEffortTrackHeight(0)).toBe(6);
    expect(resolveEffortTrackHeight(0.5)).toBe(8);
    expect(resolveEffortTrackHeight(1)).toBe(10);

    expect(resolveEffortGlow(0)).toEqual({ opacity: 0, radius: 14 });
    expect(resolveEffortGlow(1)).toEqual({ opacity: 0.75, radius: 30 });

    expect(resolveEffortSparkCount(0)).toBe(4);
    expect(resolveEffortSparkCount(1)).toBe(EFFORT_SPARK_POOL_SIZE);
    expect(EFFORT_SPARK_POOL).toHaveLength(EFFORT_SPARK_POOL_SIZE);
    expect(EFFORT_RESTING_STARS).toHaveLength(5);

    const stepBurst = resolveEffortBurstConfig(0.5, false);
    const topBurst = resolveEffortBurstConfig(1, true);
    expect(stepBurst.durationMs).toBe(550);
    expect(topBurst.durationMs).toBe(750);
    expect(topBurst.reach).toBeGreaterThan(stepBurst.reach);
    expect(topBurst.count).toBe(EFFORT_SPARK_POOL_SIZE);
  });

  it("maps step direction and ratio to tiered haptics", () => {
    expect(resolveEffortHaptic({ nextRatio: 0.25, direction: "up" })).toBe("selection");
    expect(resolveEffortHaptic({ nextRatio: 0.5, direction: "up" })).toBe("impact-medium");
    expect(resolveEffortHaptic({ nextRatio: 0.8, direction: "up" })).toBe("impact-medium");
    expect(resolveEffortHaptic({ nextRatio: 1, direction: "up" })).toBe("impact-heavy");
    expect(resolveEffortHaptic({ nextRatio: 1, direction: "down" })).toBe("selection");
    expect(resolveEffortHaptic({ nextRatio: 0.75, direction: "down" })).toBe("selection");
  });

  it("aligns tick stops and collapses to first/last when >5 stops or large font scale", () => {
    expect(resolveVisibleTickIndices(4, 1)).toEqual([0, 1, 2, 3]);
    expect(resolveVisibleTickIndices(5, 1.15)).toEqual([0, 1, 2, 3, 4]);
    expect(resolveVisibleTickIndices(6, 1)).toEqual([0, 5]);
    expect(resolveVisibleTickIndices(4, 1.2)).toEqual([0, 3]);

    // barWidth=280, thumbSize=20 -> radius=10, inner=260
    expect(resolveTickStopX(0, 3, 280, 20)).toBe(10);
    expect(resolveTickStopX(1, 3, 280, 20)).toBe(140);
    expect(resolveTickStopX(2, 3, 280, 20)).toBe(270);
  });

  it("classifies option pill visual effects by descriptor id or label", () => {
    expect(classifyOptionPillEffect({ id: "ultracode", label: "Ultracode" })).toBe("ultracode");
    expect(classifyOptionPillEffect({ id: "fastMode", label: "Fast" })).toBe("fast");
    expect(classifyOptionPillEffect({ id: "speed", label: "Speed" })).toBe("fast");
    expect(classifyOptionPillEffect({ id: "webSearch", label: "Web Search" })).toBe("default");
  });
});
