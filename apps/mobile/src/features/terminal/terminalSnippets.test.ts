import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_TERMINAL_SNIPPETS, expandTerminalSnippet } from "./terminalSnippets";

describe("terminalSnippets", () => {
  it("expands branch and cwd tokens and appends CR for immediate commands", () => {
    const gitStatus = DEFAULT_TERMINAL_SNIPPETS.find((item) => item.id === "git-status")!;
    expect(expandTerminalSnippet(gitStatus, { branch: "main" })).toBe("git status\r");

    const gitDiff = DEFAULT_TERMINAL_SNIPPETS.find((item) => item.id === "git-diff-branch")!;
    expect(expandTerminalSnippet(gitDiff, { branch: "origin/main" })).toBe("git diff origin/main");
    expect(expandTerminalSnippet(gitDiff, { branch: null })).toBe("git diff HEAD");
  });

  it("strips unsafe shell characters from interpolated placeholders", () => {
    const expanded = expandTerminalSnippet(
      { id: "custom", commandPreview: "custom", template: "cd {{cwd}} && git diff {{branch}}" },
      { branch: "feat/ok;rm -rf /", cwd: "/tmp/safe dir" },
    );
    expect(expanded).not.toContain(";");
    expect(expanded).toContain("git diff feat/okrm-rf/");
  });
});
