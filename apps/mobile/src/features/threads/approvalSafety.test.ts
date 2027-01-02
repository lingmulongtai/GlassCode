import { describe, expect, it } from "vite-plus/test";

import { analyzeApprovalSafety, extractMiniDiffLines } from "./approvalSafety";

describe("approvalSafety", () => {
  it("marks destructive shell/git commands as hold-to-approve with danger flags", () => {
    const rmReport = analyzeApprovalSafety({
      title: "Run command",
      detail: "rm -rf ./dist && git push --force origin main --no-verify",
    });
    expect(rmReport.tier).toBe("destructive");
    expect(rmReport.requiresHoldToApprove).toBe(true);
    expect(rmReport.flags.map((f) => f.token)).toEqual(
      expect.arrayContaining(["rm -rf", "git push --force", "--no-verify"]),
    );
  });

  it("keeps read-only git/file inspection commands as 1-tap safe", () => {
    const safeReport = analyzeApprovalSafety({
      title: "Run command",
      detail: "git status && git diff --stat",
    });
    expect(safeReport.tier).toBe("safe");
    expect(safeReport.requiresHoldToApprove).toBe(false);
    expect(safeReport.flags).toHaveLength(0);
  });

  it("extracts inline mini unified diff lines when present", () => {
    const diff = [
      "diff --git a/app.ts b/app.ts",
      "--- a/app.ts",
      "+++ b/app.ts",
      "@@ -1,2 +1,2 @@",
      "-const oldVal = 1;",
      "+const newVal = 2;",
      " export default newVal;",
    ].join("\n");

    const lines = extractMiniDiffLines(diff);
    expect(lines).toEqual([
      { kind: "hunk", text: "@@ -1,2 +1,2 @@" },
      { kind: "del", text: "-const oldVal = 1;" },
      { kind: "add", text: "+const newVal = 2;" },
      { kind: "context", text: " export default newVal;" },
    ]);
  });
});
