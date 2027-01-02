import { describe, expect, it } from "vite-plus/test";
import { filterWhitespaceOnlyDiffRows, isWhitespaceOnlyChangeRun } from "./diffPreferences";

describe("diffPreferences", () => {
  it("detects whitespace-only indentation and spacing edits", () => {
    expect(isWhitespaceOnlyChangeRun(["  const x = 1;"], ["    const   x = 1;"])).toBe(true);
    expect(isWhitespaceOnlyChangeRun(["const x = 1;"], ["const x = 2;"])).toBe(false);
    expect(isWhitespaceOnlyChangeRun(["const x = 1;"], [])).toBe(false);
  });

  it("strips pure whitespace runs while keeping semantic edits intact", () => {
    const rows = [
      { kind: "hunk", content: "@@ -1,4 +1,4 @@" },
      { kind: "line", changeKind: "del", content: "  foo();" },
      { kind: "line", changeKind: "add", content: "    foo();" },
      { kind: "line", changeKind: "context", content: "bar();" },
      { kind: "line", changeKind: "del", content: "const a = 1;" },
      { kind: "line", changeKind: "add", content: "const a = 2;" },
    ];
    const ignored = filterWhitespaceOnlyDiffRows(rows, true);
    expect(ignored.hiddenLines).toBe(2);
    expect(ignored.rows).toHaveLength(4);
    expect(ignored.rows.map((r) => r.content)).toEqual([
      "@@ -1,4 +1,4 @@",
      "bar();",
      "const a = 1;",
      "const a = 2;",
    ]);
    expect(filterWhitespaceOnlyDiffRows(rows, false)).toEqual({ rows, hiddenLines: 0 });
  });
});
