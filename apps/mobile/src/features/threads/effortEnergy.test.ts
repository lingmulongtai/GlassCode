import { describe, expect, it } from "vite-plus/test";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";

import {
  classifyOptionPillEffect,
  COMPOSER_ENERGY_REVEAL_BURST_MS,
  computeVoiceGlowLevel,
  DEFAULT_EFFORT_COLOR_STOPS,
  EFFORT_COLOR_PRESETS,
  EFFORT_PALETTE,
  EFFORT_RESTING_STARS,
  EFFORT_SPARK_POOL,
  EFFORT_SPARK_POOL_SIZE,
  FAST_ENERGY_COLORS,
  interpolateEffortColor,
  normalizeEffortColorStops,
  resolveComposerEnergy,
  resolveComposerEnergyBurstKey,
  resolveComposerEnergyMotionActive,
  resolveComposerEnergyState,
  resolveEffortAuraColors,
  resolveEffortBurstConfig,
  resolveEffortGlow,
  resolveEffortHaptic,
  resolveEffortLabelColor,
  resolveEffortRatio,
  resolveEffortSparkCount,
  resolveEffortTrackGradient,
  resolveEffortTrackHeight,
  resolveTickStopX,
  resolveTopEffortEnergyColors,
  resolveVisibleTickIndices,
  TOP_EFFORT_ENERGY_COLORS,
  ULTRACODE_RAINBOW_COLORS,
  VOICE_LIQUID_GLOW_COLORS,
  type EffortColorStops,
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
      flowMode: "perimeter",
      auraPadding: 24,
      dotStrength: 0.88,
      periodMs: 2600,
      stroke: 1.75,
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
      flowMode: "perimeter",
      auraPadding: 24,
      dotStrength: 0.92,
      periodMs: 5000,
      stroke: 1.75,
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
      variant: "ring",
      flowMode: "horizontal",
      auraPadding: 21,
      dotStrength: 0.67,
      fillAlpha: 0,
      borderColor: "rgba(139, 123, 255, 0.55)",
      labelColor: EFFORT_PALETTE.indigo,
      running: false,
    });
    expect(midDark!.colors.length).toBeGreaterThanOrEqual(3);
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

  it("supports custom effort color stops while keeping default output unchanged", () => {
    const ocean: EffortColorStops = ["#38BDF8", "#22D3EE", "#2DD4BF", "#34D399"];

    // Passing DEFAULT_EFFORT_COLOR_STOPS matches omitting stops byte-identically.
    expect(interpolateEffortColor(0.5, DEFAULT_EFFORT_COLOR_STOPS)).toBe(
      interpolateEffortColor(0.5),
    );
    expect(resolveEffortTrackGradient(1, DEFAULT_EFFORT_COLOR_STOPS)).toEqual(
      resolveEffortTrackGradient(1),
    );
    expect(resolveEffortLabelColor(0.75, false, DEFAULT_EFFORT_COLOR_STOPS)).toBe(
      resolveEffortLabelColor(0.75, false),
    );
    expect(resolveTopEffortEnergyColors(DEFAULT_EFFORT_COLOR_STOPS)).toEqual(
      TOP_EFFORT_ENERGY_COLORS,
    );

    // Custom stops interpolate at 0, 0.5, 0.75, 1 and end on stop 4 without warmGold.
    expect(interpolateEffortColor(0, ocean)).toBe("#38BDF8");
    expect(interpolateEffortColor(0.5, ocean)).toBe("#22D3EE");
    expect(interpolateEffortColor(0.75, ocean)).toBe("#2DD4BF");
    expect(interpolateEffortColor(1, ocean)).toBe("#34D399");

    expect(resolveEffortTrackGradient(0, ocean)).toEqual([
      { offset: "0%", color: "#38BDF8" },
      { offset: "100%", color: "#38BDF8" },
    ]);
    expect(resolveEffortTrackGradient(0.75, ocean)).toEqual([
      { offset: "0%", color: "#38BDF8" },
      { offset: "67%", color: "#22D3EE" },
      { offset: "100%", color: "#2DD4BF" },
    ]);
    expect(resolveEffortTrackGradient(1, ocean)).toEqual([
      { offset: "0%", color: "#38BDF8" },
      { offset: "50%", color: "#22D3EE" },
      { offset: "75%", color: "#2DD4BF" },
      { offset: "100%", color: "#34D399" },
    ]);

    // Custom top-effort ring loops [s0, s1, s2, s3, s2, s1, s0].
    expect(resolveTopEffortEnergyColors(ocean)).toEqual([
      "#38BDF8",
      "#22D3EE",
      "#2DD4BF",
      "#34D399",
      "#2DD4BF",
      "#22D3EE",
      "#38BDF8",
    ]);

    // Labels use custom stops in dark mode and darken ~40% in light mode.
    expect(resolveEffortLabelColor(1, true, ocean)).toBe("#34D399");
    expect(resolveEffortLabelColor(1, false, ocean)).toBe("#1F7F5C");

    // resolveComposerEnergy applies custom stops to effort and top-effort, leaving ultracode/fast fixed.
    const customMid = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: false,
      effortColors: ocean,
      isDark: true,
    });
    expect(customMid).toMatchObject({
      kind: "effort",
      borderColor: "rgba(34, 211, 238, 0.55)",
      labelColor: "#22D3EE",
    });

    const customTop = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: false,
      fast: false,
      effortColors: ocean,
      isDark: true,
    });
    expect(customTop).toMatchObject({
      kind: "top-effort",
      colors: ["#38BDF8", "#22D3EE", "#2DD4BF", "#34D399", "#2DD4BF", "#22D3EE", "#38BDF8"],
      labelColor: "#34D399",
    });

    const customUltracode = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: true,
      fast: false,
      effortColors: ocean,
      isDark: true,
    });
    expect(customUltracode?.colors).toEqual(ULTRACODE_RAINBOW_COLORS);

    const customFast = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: true,
      effortColors: ocean,
      isDark: true,
    });
    expect(customFast?.colors).toEqual(FAST_ENERGY_COLORS);

    expect(EFFORT_COLOR_PRESETS.map((preset) => preset.id)).toEqual([
      "glasscode",
      "ocean",
      "sunset",
      "aurora",
      "ember",
      "mono",
    ]);
  });

  it("returns null from resolveComposerEnergy when enabled is false", () => {
    for (const variant of [
      { effortRatio: 0.5, hasEffort: true, isTopStop: false, ultracode: false, fast: false },
      { effortRatio: 1, hasEffort: true, isTopStop: true, ultracode: false, fast: false },
      { effortRatio: 1, hasEffort: true, isTopStop: true, ultracode: true, fast: false },
      { effortRatio: 0.5, hasEffort: true, isTopStop: false, ultracode: false, fast: true },
    ]) {
      expect(
        resolveComposerEnergy({
          ...variant,
          enabled: false,
          effortColors: ["#38BDF8", "#22D3EE", "#2DD4BF", "#34D399"],
          isDark: true,
        }),
      ).toBeNull();
    }
  });

  it("normalizes valid 4-stop effort hex arrays and rejects invalid inputs", () => {
    expect(normalizeEffortColorStops(["#38bdf8", "22d3ee", " #2dd4bf ", "#34d399"])).toEqual([
      "#38BDF8",
      "#22D3EE",
      "#2DD4BF",
      "#34D399",
    ]);
    expect(normalizeEffortColorStops(["#38BDF8", "#22D3EE", "#2DD4BF"])).toBeNull();
    expect(normalizeEffortColorStops(["#38BDF8", "#22D3EE", "#2DD4BF", "not-a-hex"])).toBeNull();
    expect(
      normalizeEffortColorStops(["#38BDF8", "#22D3EE", "#2DD4BF", "#34D399", "#FFFFFF"]),
    ).toBeNull();
    expect(normalizeEffortColorStops("#38BDF8")).toBeNull();
    expect(normalizeEffortColorStops(null)).toBeNull();
  });

  it("derives multi-stop horizontal aura gradients from custom effort stops and computes perceptual voice glow", () => {
    const ocean: EffortColorStops = ["#38BDF8", "#22D3EE", "#2DD4BF", "#34D399"];
    expect(resolveEffortAuraColors(0, ocean)).toEqual([
      "#38BDF8",
      interpolateEffortColor(0.32, ocean),
      "#22D3EE",
    ]);
    expect(resolveEffortAuraColors(0.85, ocean)).toEqual([
      "#38BDF8",
      "#22D3EE",
      "#2DD4BF",
      interpolateEffortColor(0.85, ocean),
    ]);

    expect(VOICE_LIQUID_GLOW_COLORS[0]).toBe(VOICE_LIQUID_GLOW_COLORS.at(-1));
    expect(computeVoiceGlowLevel([])).toBe(0);
    expect(computeVoiceGlowLevel([0, 0, 0, 0, 0, 0])).toBe(0);
    const speech = computeVoiceGlowLevel([0, 0, 0.2, 0.3, 0.4, 0.35]);
    expect(speech).toBeGreaterThan(0.35);
    expect(speech).toBeLessThan(0.8);
    expect(computeVoiceGlowLevel([2, 2, 2])).toBe(1);
  });

  it("settles composer energy to static at rest and while typing, animating only during active work, voice, or reveal bursts", () => {
    expect(COMPOSER_ENERGY_REVEAL_BURST_MS).toBe(2800);

    const idle = {
      visible: true,
      reducedMotion: false,
      editorFocused: false,
      voiceRecording: false,
      activeTurn: false,
      revealBurstActive: false,
    } as const;
    expect(resolveComposerEnergyMotionActive(idle)).toBe(false);
    expect(resolveComposerEnergyMotionActive({ ...idle, editorFocused: true })).toBe(false);
    expect(
      resolveComposerEnergyMotionActive({ ...idle, editorFocused: true, activeTurn: true }),
    ).toBe(false);
    expect(resolveComposerEnergyMotionActive({ ...idle, voiceRecording: true })).toBe(true);
    expect(
      resolveComposerEnergyMotionActive({ ...idle, editorFocused: true, voiceRecording: true }),
    ).toBe(true);
    expect(resolveComposerEnergyMotionActive({ ...idle, activeTurn: true })).toBe(true);
    expect(resolveComposerEnergyMotionActive({ ...idle, revealBurstActive: true })).toBe(true);
    expect(
      resolveComposerEnergyMotionActive({ ...idle, editorFocused: true, revealBurstActive: true }),
    ).toBe(true);
    expect(
      resolveComposerEnergyMotionActive({
        ...idle,
        visible: false,
        editorFocused: false,
        activeTurn: true,
      }),
    ).toBe(false);
    expect(
      resolveComposerEnergyMotionActive({
        ...idle,
        reducedMotion: true,
        editorFocused: false,
        revealBurstActive: true,
      }),
    ).toBe(false);

    const restingTopEffort = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: false,
      fast: false,
      isDark: true,
      active: resolveComposerEnergyMotionActive(idle),
    });
    expect(restingTopEffort).toMatchObject({
      kind: "top-effort",
      variant: "ring",
      running: false,
    });

    const baseKey = resolveComposerEnergyBurstKey({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: false,
      fast: false,
      provider: "claude",
      model: "claude-opus-4-6",
    });
    expect(
      resolveComposerEnergyBurstKey({
        effortRatio: 1,
        hasEffort: true,
        isTopStop: true,
        ultracode: true,
        fast: false,
        provider: "claude",
        model: "claude-opus-4-6",
      }),
    ).not.toBe(baseKey);
    expect(
      resolveComposerEnergyBurstKey({
        effortRatio: 1,
        hasEffort: true,
        isTopStop: true,
        ultracode: false,
        fast: false,
        provider: "codex",
        model: "gpt-5.4",
      }),
    ).not.toBe(baseKey);
  });
});
