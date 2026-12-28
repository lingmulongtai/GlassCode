import { describe, expect, it } from "vite-plus/test";

import {
  decodeGitHubBase64Content,
  parseGitHubRepoCommits,
  parseGitHubRepoContents,
  parseGitHubRepoIssuesAndPrs,
  parseGitHubRepoLanguages,
} from "./githubRepositoryApi";

describe("githubRepositoryApi", () => {
  it("decodes UTF-8 base64 GitHub file contents including Japanese text and line breaks", () => {
    const encoded = Buffer.from("# GlassCode\n日本語テスト 🚀\n", "utf8").toString("base64");
    const wrapped = `${encoded.slice(0, 12)}\n${encoded.slice(12)}\n`;
    expect(decodeGitHubBase64Content(wrapped)).toBe("# GlassCode\n日本語テスト 🚀\n");
  });

  it("parses language percentages sorted descending", () => {
    const langs = parseGitHubRepoLanguages({
      Kotlin: 200,
      TypeScript: 700,
      Swift: 100,
    });
    expect(langs).toEqual([
      { name: "TypeScript", bytes: 700, percent: 70 },
      { name: "Kotlin", bytes: 200, percent: 20 },
      { name: "Swift", bytes: 100, percent: 10 },
    ]);
  });

  it("sorts directories ahead of files and parses commits and PR/issue items", () => {
    const tree = parseGitHubRepoContents([
      { name: "README.md", path: "README.md", type: "file", size: 1200 },
      { name: "src", path: "src", type: "dir", size: 0 },
      { name: "apps", path: "apps", type: "dir", size: 0 },
    ]);
    expect(tree.map((entry) => entry.name)).toEqual(["apps", "src", "README.md"]);

    const commits = parseGitHubRepoCommits([
      {
        sha: "abcdef1234567890",
        commit: {
          message: "feat: in-app repo viewer\n\ndetails",
          author: { name: "Ryuta", date: "2026-12-28T05:00:00Z" },
        },
        author: { login: "lingmulongtai" },
        html_url: "https://github.com/lingmulongtai/GlassCode/commit/abcdef1234567890",
      },
    ]);
    expect(commits[0]).toMatchObject({
      shortSha: "abcdef1",
      title: "feat: in-app repo viewer",
      authorName: "Ryuta",
      authorLogin: "lingmulongtai",
    });

    const items = parseGitHubRepoIssuesAndPrs([
      {
        number: 12,
        title: "Fix cat alignment",
        pull_request: { url: "https://api.github.com/..." },
        state: "open",
        user: { login: "lingmulongtai" },
        comments: 3,
        labels: [{ name: "mobile", color: "3b82f6" }],
        html_url: "https://github.com/lingmulongtai/GlassCode/pull/12",
      },
      {
        number: 11,
        title: "Add repo detail screen",
        state: "open",
        user: { login: "lingmulongtai" },
        comments: 1,
        labels: [],
        html_url: "https://github.com/lingmulongtai/GlassCode/issues/11",
      },
    ]);
    expect(items.map((item) => [item.number, item.isPullRequest])).toEqual([
      [12, true],
      [11, false],
    ]);
    expect(items[0]?.labels[0]).toEqual({ name: "mobile", color: "#3b82f6" });
  });
});
