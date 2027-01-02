import { describe, expect, it } from "vite-plus/test";

import { applyPresetEffortToOptions, parseComposerPresetDirective } from "./composerPresets";

describe("composerPresets", () => {
  it("parses @quick effort nudges and strips the directive token", () => {
    expect(parseComposerPresetDirective("@quick fix typo")).toMatchObject({
      presetId: "quick",
      effortTier: "low",
      strippedText: "fix typo",
      finalPromptText: "fix typo",
    });
    expect(parseComposerPresetDirective("@quick- rename var")).toMatchObject({
      presetId: "quick",
      effortTier: "lowest",
      strippedText: "rename var",
    });
    expect(parseComposerPresetDirective("@quick+ trace bug")).toMatchObject({
      presetId: "quick",
      effortTier: "high",
      strippedText: "trace bug",
    });
    expect(parseComposerPresetDirective("@quick++ deep race audit")).toMatchObject({
      presetId: "quick",
      effortTier: "max",
      strippedText: "deep race audit",
    });
  });

  it("parses ^review and prefixes structured review instructions", () => {
    const parsed = parseComposerPresetDirective("^review check the PR diff");
    expect(parsed?.presetId).toBe("review");
    expect(parsed?.effortTier).toBe("high");
    expect(parsed?.strippedText).toBe("check the PR diff");
    expect(parsed?.finalPromptText).toContain("Review carefully for bugs");
    expect(parsed?.finalPromptText).toContain("check the PR diff");
    expect(parseComposerPresetDirective("ordinary prompt")).toBeNull();
  });

  it("maps effort tiers onto provider reasoning effort descriptors", () => {
    const descriptors = [
      {
        id: "reasoningEffort",
        options: [{ value: "low" }, { value: "medium" }, { value: "high" }, { value: "xhigh" }],
      },
    ];
    expect(applyPresetEffortToOptions(undefined, descriptors, "lowest")).toEqual([
      { id: "reasoningEffort", value: "low" },
    ]);
    expect(applyPresetEffortToOptions(undefined, descriptors, "high")).toEqual([
      { id: "reasoningEffort", value: "high" },
    ]);
    expect(applyPresetEffortToOptions(undefined, descriptors, "max")).toEqual([
      { id: "reasoningEffort", value: "xhigh" },
    ]);
  });
});
