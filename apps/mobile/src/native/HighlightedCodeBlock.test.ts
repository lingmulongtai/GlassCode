/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native tests require Node Vitest stubs for native UI modules. */
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Pressable: () => null,
  ScrollView: () => null,
  Text: () => null,
}));
vi.mock("gt-react-native", () => ({
  msg: (value: unknown) =>
    Array.isArray(value)
      ? value.join("")
      : typeof value === "string"
        ? value
        : (strings: TemplateStringsArray) => strings.join(""),
  useGT: () => (strings: TemplateStringsArray) => strings.join(""),
  useMessages: () => (value: unknown) => String(value),
}));
vi.mock("../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../features/threads/CopyTextButton", () => ({ CopyTextButton: () => null }));
vi.mock("../features/threads/markdownCodeHighlightState", () => ({
  useMarkdownCodeHighlight: () => null,
}));
vi.mock("../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => undefined }));
vi.mock("../lib/mobileTheme", () => ({ themeColorWithAlpha: (color: string) => color }));
vi.mock("./CodeBlockFrame", () => ({
  CodeBlockFrame: () => null,
  CodeBlockHeaderButton: () => null,
}));

import {
  buildCoalescedDiffRuns,
  coalesceHighlightedLines,
  splitCodeHighlightBudget,
} from "./HighlightedCodeBlock";

describe("splitCodeHighlightBudget", () => {
  it("keeps code under the line and character budgets intact", () => {
    const code = "line1\nline2\nline3";
    expect(splitCodeHighlightBudget(code, 10, 100)).toEqual({
      highlighted: code,
      remainder: "",
    });
  });

  it("splits cleanly on a line boundary when exceeding maxLines", () => {
    const code = "a\nb\nc\nd\ne";
    const result = splitCodeHighlightBudget(code, 3, 100);
    expect(result).toEqual({
      highlighted: "a\nb\nc\n",
      remainder: "d\ne",
    });
    expect(result.highlighted + result.remainder).toBe(code);
  });

  it("splits cleanly on a line boundary when exceeding maxChars", () => {
    const code = "12345\n67890\nabcde";
    const result = splitCodeHighlightBudget(code, 100, 10);
    expect(result).toEqual({
      highlighted: "12345\n",
      remainder: "67890\nabcde",
    });
    expect(result.highlighted + result.remainder).toBe(code);
  });

  it("falls back to plain remainder for a single minified line exceeding maxChars", () => {
    const code = "x".repeat(50);
    expect(splitCodeHighlightBudget(code, 10, 20)).toEqual({
      highlighted: "",
      remainder: code,
    });
  });
});

describe("coalesceHighlightedLines", () => {
  it("merges adjacent tokens with the same color and preserves exact text", () => {
    const runs = coalesceHighlightedLines([
      [
        { content: "const", color: "#ff7b72", fontStyle: null },
        { content: " ", color: null, fontStyle: null },
        { content: "foo", color: null, fontStyle: null },
        { content: "=", color: "#ff7b72", fontStyle: null },
        { content: ">", color: "#ff7b72", fontStyle: null },
      ],
      [
        { content: "  ", color: null, fontStyle: null },
        { content: "123", color: "#79c0ff", fontStyle: null },
      ],
    ]);
    expect(runs).toEqual([
      { text: "const", color: "#ff7b72", start: 0 },
      { text: " foo", color: null, start: 5 },
      { text: "=>", color: "#ff7b72", start: 9 },
      { text: "\n  ", color: null, start: 11 },
      { text: "123", color: "#79c0ff", start: 14 },
    ]);
    expect(runs.map((run) => run.text).join("")).toBe("const foo=>\n  123");
  });
});

describe("buildCoalescedDiffRuns", () => {
  it("coalesces consecutive same-prefix diff lines into minimal colored runs", () => {
    const diff = [
      "diff --git a/a.ts b/a.ts",
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -1,2 +1,2 @@",
      "-old1",
      "-old2",
      "+new1",
      "+new2",
      " context",
    ].join("\n");
    const result = buildCoalescedDiffRuns(diff, "dark");
    expect(result.remainder).toBe("");
    // 5 logical blocks: header (3 lines), hunk (1), removed (2), added (2), context (1)
    expect(result.runs.length).toBe(5);
    expect(result.runs.map((run) => run.text).join("")).toBe(diff);
    expect(result.runs[0]?.color).toBe("#8b949e");
    expect(result.runs[1]?.color).toBe("#d2a8ff");
    expect(result.runs[2]?.color).toBe("#ff7b72");
    expect(result.runs[3]?.color).toBe("#7ee787");
    expect(result.runs[4]?.color).toBeNull();
  });
});
