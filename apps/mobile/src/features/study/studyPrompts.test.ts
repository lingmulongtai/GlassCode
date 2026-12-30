import { describe, expect, it } from "vite-plus/test";

import {
  buildStudyStudioActionPrompt,
  stripStudyModeDirective,
  wrapStudyModePrompt,
} from "./studyPrompts";

describe("studyPrompts", () => {
  it("wraps and cleanly strips the hidden study mode directive", () => {
    const original = "単位円と三角関数の関係をわかりやすく教えて";
    const wrapped = wrapStudyModePrompt(original, {
      style: "explain",
      level: "foundations",
    });

    expect(wrapped).toContain(original);
    expect(wrapped).toContain("GlassCode Study Mode");
    expect(wrapped).toContain("study-quiz");

    // Idempotent wrapping
    expect(wrapStudyModePrompt(wrapped, { style: "exam", level: "advanced" })).toBe(wrapped);

    const stripped = stripStudyModeDirective(wrapped);
    expect(stripped).toEqual({
      visibleText: original,
      isStudyPrompt: true,
    });
  });

  it("leaves regular messages untouched when stripping", () => {
    const regular = "Fix the TypeScript error in ThreadComposer.tsx";
    expect(stripStudyModeDirective(regular)).toEqual({
      visibleText: regular,
      isStudyPrompt: false,
    });
  });

  it("builds localized studio action prompts for Japanese and English", () => {
    const jaQuiz = buildStudyStudioActionPrompt({
      action: "quiz",
      locale: "ja-JP",
      focusSnippet: "マクスウェル方程式の微分形",
    });
    expect(jaQuiz).toContain("study-quiz");
    expect(jaQuiz).toContain("マクスウェル方程式");

    const enWeak = buildStudyStudioActionPrompt({
      action: "weak_spots",
      locale: "en-US",
      weakSpots: ["Difference between divergence and curl"],
    });
    expect(enWeak).toContain("study-quiz");
    expect(enWeak).toContain("Difference between divergence and curl");
  });
});
