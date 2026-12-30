import { describe, expect, it } from "vite-plus/test";

import {
  extractNoteDraftFromMarkdown,
  parseRelaxedStudyJson,
  splitStudyBlocks,
} from "./studyBlocks";

describe("studyBlocks", () => {
  it("keeps plain markdown intact without study fences", () => {
    const markdown = "# Linear Algebra\n\nDeterminant of $A$ is $\\det(A)$.";
    const segments = splitStudyBlocks(markdown);
    expect(segments).toEqual([{ kind: "markdown", markdown, sourceOffset: 0 }]);
  });

  it("parses quiz, flashcards, lesson, guide, and concept map blocks", () => {
    const markdown = [
      "Here is a quick review:",
      "",
      "```study-quiz",
      JSON.stringify({
        title: "Unit Circle Quiz",
        topic: "Trigonometry",
        questions: [
          {
            id: "q1",
            prompt: "What is cos(60°)?",
            options: ["√3/2", "1/2", "√2/2", "1"],
            answerIndex: 1,
            explanation: "cos(60°) equals 1/2.",
            hint: "Think of a 30-60-90 triangle.",
          },
        ],
      }),
      "```",
      "",
      "```study-flashcards",
      JSON.stringify({
        title: "Core Trig Values",
        cards: [{ id: "c1", front: "sin(30°)", back: "1/2", tag: "Special Angles" }],
      }),
      "```",
      "",
      "```study-lesson",
      JSON.stringify({
        title: "Derivative Intuition",
        steps: [
          {
            id: "s1",
            title: "Slope at a point",
            content: "Zoom into a smooth curve until it looks straight.",
            formula: "f'(x) = lim_{h->0} (f(x+h) - f(x)) / h",
            keyPoint: "The derivative is instantaneous rate of change.",
          },
        ],
      }),
      "```",
      "",
      "```study-guide",
      JSON.stringify({
        title: "Electromagnetism Overview",
        tldr: "Changing magnetic flux induces an electromotive force.",
        concepts: [{ term: "Faraday's Law", definition: "EMF is proportional to -dΦ/dt." }],
        formulas: [{ label: "Faraday", expression: "ε = -N dΦ/dt" }],
        pitfalls: ["Forgetting the negative sign from Lenz's law."],
        checklist: ["State Lenz's law direction rule"],
      }),
      "```",
      "",
      "```study-map",
      JSON.stringify({
        title: "Maxwell Equations",
        root: "Maxwell's Equations",
        branches: [
          {
            id: "b1",
            label: "Gauss's Law",
            children: [{ label: "Electric flux", detail: "Proportional to enclosed charge." }],
          },
        ],
      }),
      "```",
    ].join("\n");

    const segments = splitStudyBlocks(markdown);
    const blockKinds = segments
      .filter((seg) => seg.kind === "study-block")
      .map((seg) => seg.block.kind);
    expect(blockKinds).toEqual([
      "study-quiz",
      "study-flashcards",
      "study-lesson",
      "study-guide",
      "study-map",
    ]);
  });

  it("emits a pending placeholder instead of raw JSON while streaming", () => {
    const partial = 'Intro text.\n\n```study-quiz\n{"title":"Halfway","questions":[{"id":"q1"';
    const segments = splitStudyBlocks(partial, { streaming: true });
    expect(segments).toHaveLength(2);
    expect(segments[0]).toEqual({
      kind: "markdown",
      markdown: "Intro text.\n\n",
      sourceOffset: 0,
    });
    expect(segments[1]).toMatchObject({
      kind: "study-pending",
      blockKind: "study-quiz",
    });
  });

  it("recovers trailing commas in study JSON", () => {
    const parsed = parseRelaxedStudyJson('{"title":"Test","items":[1,2,],}');
    expect(parsed).toEqual({ title: "Test", items: [1, 2] });
  });

  it("falls back to plain markdown when study JSON is malformed", () => {
    const broken = "```study-quiz\n{not valid json at all}\n```";
    const segments = splitStudyBlocks(broken);
    expect(segments).toHaveLength(1);
    expect(segments[0]?.kind).toBe("markdown");
  });

  it("extracts a clean note title and strips study blocks from saved reply notes", () => {
    const reply =
      '## Gauss\'s Law\n\nElectric flux equals enclosed charge over $\\varepsilon_0$.\n\n```study-quiz\n{"title":"Q","questions":[]}\n```';
    const draft = extractNoteDraftFromMarkdown(reply);
    expect(draft.title).toBe("Gauss's Law");
    expect(draft.content).toContain("Electric flux");
    expect(draft.content).not.toContain("study-quiz");
  });
});
