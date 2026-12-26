import { expect, it } from "vite-plus/test";
import {
  proposedPlanTitle,
  proposedPlanTitleMarkdown,
  stripDisplayedPlanMarkdown,
} from "./proposedPlanText.ts";

it("takes the plan title from headings outside code", () => {
  for (const [open, inner, close] of [
    ["```bash", "~~~", "```"],
    ["~~~bash", "```", "~~~"],
    ["````bash", "```", "````"],
    ["```html", "<!--", "```"],
    ["```md", "```\u00a0", "``` \t"],
    ["```md\u2028", "example", "```"],
  ]) {
    const code = `${open}\n# Back up database\n${inner}\n# Still code\n${close}\n`;
    expect(proposedPlanTitle(`${code}\n## Real Plan Title\n`)).toBe("Real Plan Title");
  }
  expect(proposedPlanTitle("```bash\n# Back up database\n")).toBeNull();
  expect(proposedPlanTitle("\t# Back up database\n\n## Real Plan Title")).toBe("Real Plan Title");
});

it("strips the displayed plan title and summary after leading blank lines", () => {
  const markdown = "\r\n# My Plan\r\n\r\n## Summary\r\n\r\nBody text";
  expect(proposedPlanTitle(markdown)).toBe("My Plan");
  expect(stripDisplayedPlanMarkdown(markdown)).toBe("Body text");
  expect(stripDisplayedPlanMarkdown("\n# Plan\n\nSummary\n---\n\nBody")).toBe("Body");
  expect(proposedPlanTitle("# [web][&amp;] Fix\n\nBody")).toBe("[web][&] Fix");
  const bracketedRef = "# [web][&amp;] Fix\n\n[&amp;]: https://example.com";
  expect(proposedPlanTitle(bracketedRef)).toBe("[web][&amp;] Fix");
  expect(stripDisplayedPlanMarkdown(bracketedRef)).toBe("[&amp;]: https://example.com");
});

it("decodes Markdown escapes and character references in the title", () => {
  expect(proposedPlanTitle("# Fix \\*.ts &amp; `a\\*b` in **R&amp;D**")).toBe(
    "Fix *.ts & a\\*b in R&D",
  );
  expect(proposedPlanTitleMarkdown("# Fix \\*.ts &amp; `a\\*b` in **R&amp;D**")).toBe(
    "Fix \\*.ts &amp; `a\\*b` in **R&amp;D**",
  );
  expect(proposedPlanTitle("# &#32;")).toBeNull();
});
it("strips inline Markdown emphasis and code markers from plan titles", () => {
  for (const [markdown, expectedTitle] of [
    ["# **Plan Title**\n\nBody", "Plan Title"],
    ["# **重要：**計画\n\nBody", "重要：計画"],
    [
      "## Fix `EnrichedMarkdownText` *emphasis* & ~~old~~\n\nBody",
      "Fix EnrichedMarkdownText emphasis & old",
    ],
    ["**Bold Title**\n===\n\n## **Summary**\n\nBody", "Bold Title"],
  ] as const) {
    expect(proposedPlanTitle(markdown)).toBe(expectedTitle);
  }
  expect(stripDisplayedPlanMarkdown("**Bold Title**\n===\n\n## **Summary**\n\nBody")).toBe("Body");
});

it("strips every complete HTML comment on a leading line before the title", () => {
  for (const [plan, displayed] of [
    ["<!-- a --> <!-- b -->\n# Title\nBody", "Body"],
    ["<!-- a\nb --><!-- c -->\n# Title\nBody", "Body"],
    ["<!-- a --> <!-- b --> note\n# Title\nBody", "<!-- a --> <!-- b --> note\n\nBody"],
    ["<!-- a --> <!-- b\n# Title\nBody\nA-->B", "<!-- a --> <!-- b\n\nBody\nA-->B"],
  ] as const) {
    expect(stripDisplayedPlanMarkdown(plan)).toBe(displayed);
  }
});
