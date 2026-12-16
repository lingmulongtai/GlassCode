import { describe, expect, it } from "vite-plus/test";
import type { ProviderOptionDescriptor } from "@t3tools/contracts";

import {
  classifyOptionPillEffect,
  EFFORT_PALETTE,
  EFFORT_RESTING_STARS,
  EFFORT_SPARK_POOL,
  EFFORT_SPARK_POOL_SIZE,
  FAST_ENERGY_COLORS,
  interpolateEffortColor,
  resolveComposerEnergy,
  resolveComposerEnergyState,
  resolveEffortBurstConfig,
  resolveEffortGlow,
  resolveEffortHaptic,
  resolveEffortLabelColor,
  resolveEffortRatio,
  resolveEffortSparkCount,
  resolveEffortTrackGradient,
  resolveEffortTrackHeight,
  resolveTickStopX,
  resolveVisibleTickIndices,
  TOP_EFFORT_ENERGY_COLORS,
  ULTRACODE_RAINBOW_COLORS,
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

  it("resolves composer energy across every state and both themes", () => {
    expect(
      resolveComposerEnergy({
        effortRatio: 0,
        hasEffort: false,
        isTopStop: false,
        ultracode: false,
        fast: false,
        isDark: true,
      }),
    ).toBeNull();
    expect(
      resolveComposerEnergy({
        effortRatio: 0,
        hasEffort: false,
        isTopStop: false,
        ultracode: false,
        fast: false,
        isDark: false,
      }),
    ).toBeNull();

    const ultracodeDark = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: true,
      fast: false,
      isDark: true,
    });
    expect(ultracodeDark).toMatchObject({
      kind: "ultracode",
      colors: ULTRACODE_RAINBOW_COLORS,
      variant: "ring-fill",
      periodMs: 3200,
      stroke: 2,
      glow: 10,
      fillAlpha: 0.08,
      borderColor: null,
      running: true,
    });
    expect(ULTRACODE_RAINBOW_COLORS[0]).toBe(ULTRACODE_RAINBOW_COLORS.at(-1));

    const ultracodeFastLight = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: true,
      fast: true,
      isDark: false,
    });
    expect(ultracodeFastLight).toMatchObject({
      kind: "ultracode",
      periodMs: 1900,
      fillAlpha: 0.06,
      running: true,
    });
    expect(ultracodeFastLight!.labelColor).not.toBe(ultracodeDark!.labelColor);

    const fastDark = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: true,
      isDark: true,
    });
    const fastLight = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: true,
      isDark: false,
    });
    expect(fastDark).toMatchObject({
      kind: "fast",
      colors: FAST_ENERGY_COLORS,
      variant: "ring",
      periodMs: 2600,
      stroke: 1.5,
      fillAlpha: 0,
      borderColor: null,
      running: true,
    });
    expect(FAST_ENERGY_COLORS[0]).toBe(FAST_ENERGY_COLORS.at(-1));
    expect(fastLight!.labelColor).not.toBe(fastDark!.labelColor);

    const topDark = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: false,
      fast: false,
      isDark: true,
    });
    const topLight = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: false,
      fast: false,
      isDark: false,
    });
    expect(topDark).toMatchObject({
      kind: "top-effort",
      colors: TOP_EFFORT_ENERGY_COLORS,
      variant: "ring",
      periodMs: 5000,
      stroke: 1.5,
      fillAlpha: 0,
      borderColor: null,
      running: true,
    });
    expect(TOP_EFFORT_ENERGY_COLORS[0]).toBe(TOP_EFFORT_ENERGY_COLORS.at(-1));
    expect(topLight!.labelColor).not.toBe(topDark!.labelColor);

    const midDark = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: false,
      isDark: true,
    });
    const midLight = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: false,
      isDark: false,
    });
    expect(midDark).toMatchObject({
      kind: "effort",
      colors: [],
      variant: null,
      glow: 0,
      fillAlpha: 0,
      borderColor: "rgba(139, 123, 255, 0.55)",
      labelColor: EFFORT_PALETTE.indigo,
      running: false,
    });
    expect(midLight!.borderColor).toBe("rgba(139, 123, 255, 0.55)");
    expect(midLight!.labelColor).toBe(resolveEffortLabelColor(0.5, false));
    expect(midLight!.labelColor).not.toBe(midDark!.labelColor);

    const inactive = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: true,
      fast: false,
      isDark: true,
      active: false,
    });
    expect(inactive!.running).toBe(false);
  });

  it("extracts effort, ultrathink prompt control, ultracode, and fast from resolved descriptors", () => {
    const descriptors: ReadonlyArray<ProviderOptionDescriptor> = [
      {
        id: "effort",
        label: "Effort",
        type: "select",
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium", isDefault: true },
          { id: "high", label: "High" },
          { id: "ultrathink", label: "Ultrathink" },
        ],
        currentValue: "low",
        promptInjectedValues: ["ultrathink"],
      },
      { id: "ultracode", label: "Ultracode", type: "boolean", currentValue: false },
      { id: "fastMode", label: "Fast", type: "boolean", currentValue: true },
    ];

    expect(resolveComposerEnergyState({ descriptors, prompt: "fix bug" })).toEqual({
      effortRatio: 0,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: true,
    });

    expect(
      resolveComposerEnergyState({ descriptors, prompt: "please ultrathink about this" }),
    ).toEqual({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: false,
      fast: true,
    });

    expect(resolveComposerEnergyState({ descriptors: [], prompt: "ultrathink" })).toEqual({
      effortRatio: 0,
      hasEffort: false,
      isTopStop: false,
      ultracode: false,
      fast: false,
    });
  });
});
