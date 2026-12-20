import { describe, expect, it } from "vite-plus/test";

import {
  fileRoutePathSegments,
  isAudioPreviewFile,
  isMarkdownPreviewFile,
  isOfficePreviewFile,
  needsWorkspaceFileContents,
  resolveFileLinkPath,
  resolveMarkdownFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "./filePath";

describe("resolveFileLinkPath", () => {
  it.each([
    ["/home/maria/project", "~/.agents/AGENTS.md", "/home/maria/.agents/AGENTS.md"],
    ["C:\\Users\\maria\\project", "~\\.agents\\AGENTS.md", "C:\\Users\\maria\\.agents\\AGENTS.md"],
  ])("expands a home link from %s", (cwd, path, expected) => {
    expect(resolveFileLinkPath(cwd, path)).toBe(expected);
    expect(fileRoutePathSegments(expected).join("/")).toBe(expected);
  });

  it("resolves a ../ link above the workspace root like web, but not above /", () => {
    expect(resolveFileLinkPath("/repo/apps/web", "../../packages/shared/src/x.ts")).toBe(
      "/repo/packages/shared/src/x.ts",
    );
    expect(resolveFileLinkPath("/repo/apps/web", "../../../../x.ts")).toBeNull();
  });
});

describe("resolveMarkdownFileLinkPath", () => {
  it("collapses ../ in a link relative to the markdown file's folder", () => {
    expect(resolveMarkdownFileLinkPath("/repo", "/repo/docs/internals", "../operations/a.md")).toBe(
      "/repo/docs/operations/a.md",
    );
  });

  it("keeps an absolute link's ../ for the filesystem to resolve", () => {
    expect(
      resolveMarkdownFileLinkPath("/repo", "/repo/docs", "/tmp/artifacts/link/../only.txt"),
    ).toBe("/tmp/artifacts/link/../only.txt");
  });
});

describe("resolveWorkspaceRelativeFilePath", () => {
  it("converts absolute paths inside the workspace", () => {
    expect(
      resolveWorkspaceRelativeFilePath("/Users/julius/repo", "/Users/julius/repo/src/main.ts"),
    ).toBe("src/main.ts");
    expect(resolveWorkspaceRelativeFilePath("C:\\repo", "c:\\repo\\src\\main.ts")).toBe(
      "src/main.ts",
    );
  });

  it("rejects paths outside the workspace", () => {
    expect(resolveWorkspaceRelativeFilePath("/repo", "/other/main.ts")).toBeNull();
    expect(resolveWorkspaceRelativeFilePath("/repo", "../other/main.ts")).toBeNull();
    expect(resolveWorkspaceRelativeFilePath("/repo", "/repo/../outside.txt")).toBeNull();
    expect(resolveWorkspaceRelativeFilePath(null, "/repo/main.ts")).toBeNull();
  });
});
describe("needsWorkspaceFileContents", () => {
  it("reads a text file while its metadata is still pending, but not a directory", () => {
    const input = { relativePath: "package.json", activeMode: "source" } as const;
    expect(needsWorkspaceFileContents({ ...input, metadataKind: undefined })).toBe(true);
    expect(needsWorkspaceFileContents({ ...input, metadataKind: "directory" })).toBe(false);
  });

  it.each([
    "slides/deck.pptx",
    "C:/Users/owner/Desktop/review.pptx",
    "docs/spec.docx",
    "finance/plan.xlsx",
    "notes.odt",
    "sheet.ods",
    "slides.odp",
    "letter.rtf",
    "analysis.ipynb",
    "book.epub",
  ])("skips UTF-8 readFile for Office and EPUB asset %s", (relativePath) => {
    expect(
      needsWorkspaceFileContents({ relativePath, metadataKind: "file", activeMode: "preview" }),
    ).toBe(false);
    expect(
      needsWorkspaceFileContents({ relativePath, metadataKind: "file", activeMode: "source" }),
    ).toBe(false);
    expect(
      needsWorkspaceFileContents({ relativePath, metadataKind: undefined, activeMode: "preview" }),
    ).toBe(false);
  });

  it("classifies Office files separately from EPUB", () => {
    expect(isOfficePreviewFile("slides/deck.pptx")).toBe(true);
    expect(isOfficePreviewFile("docs/report.docx")).toBe(true);
    expect(isOfficePreviewFile("book.epub")).toBe(false);
    expect(isOfficePreviewFile("src/index.ts")).toBe(false);
  });
});

describe("workspace preview classifiers", () => {
  it("recognize preview extensions and treat # and ? as literal filename characters", () => {
    for (const path of ["notes/clip#1.wav", "notes/clip?1.wav", "notes#old/clip.wav"]) {
      expect(isAudioPreviewFile(path)).toBe(true);
    }
    for (const path of [
      "docs/draft#1.md",
      "docs/draft?1.md",
      "docs#old/draft.md",
      "CHANGELOG.markdown",
      "notes.MDOWN",
      "todo.mkd",
    ]) {
      expect(isMarkdownPreviewFile(path)).toBe(true);
    }
  });
});
