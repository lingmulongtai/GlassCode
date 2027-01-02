import { describe, expect, it } from "vite-plus/test";

import { extractReviewHunkTargets, stepReviewHunkIndex } from "./reviewHunkStepper";

describe("reviewHunkStepper", () => {
  it("flattens hunks across files with counts and 1-line deterministic rationale", () => {
    const targets = extractReviewHunkTargets([
      {
        id: "f1",
        path: "src/app/guard.ts",
        hunks: [
          {
            header: "@@ -10,3 +10,5 @@",
            lines: [
              { kind: "add", text: "if (!value) return null;" },
              { kind: "add", text: "return value.trim();" },
            ],
          },
          {
            header: "@@ -40,4 +42,3 @@",
            lines: [
              { kind: "del", text: "const old = 1;" },
              { kind: "add", text: "interface NextConfig { enabled: boolean }" },
            ],
          },
        ],
      },
      {
        id: "f2",
        path: "src/app/guard.test.ts",
        hunks: [
          {
            header: "@@ -1,0 +1,2 @@",
            lines: [{ kind: "add", text: 'it("handles null", () => {})' }],
          },
        ],
      },
    ]);

    expect(targets).toHaveLength(3);
    expect(targets[0]).toMatchObject({
      index: 0,
      total: 3,
      fileId: "f1",
      additions: 2,
      deletions: 0,
    });
    expect(targets[0]?.rationale).toContain("defensive guard");
    expect(targets[1]?.rationale).toContain("types or schema");
    expect(targets[2]).toMatchObject({
      index: 2,
      total: 3,
      fileId: "f2",
    });
    expect(targets[2]?.rationale).toContain("unit test coverage");
  });

  it("wraps cleanly forward and backward across hunk boundaries", () => {
    expect(stepReviewHunkIndex(0, -1, 5)).toBe(4);
    expect(stepReviewHunkIndex(4, 1, 5)).toBe(0);
    expect(stepReviewHunkIndex(2, 1, 5)).toBe(3);
    expect(stepReviewHunkIndex(0, 1, 0)).toBe(0);
  });
});
