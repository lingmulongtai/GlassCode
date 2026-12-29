import { describe, expect, it } from "vite-plus/test";

import {
  evaluateWhatsNewOnLaunch,
  extractJapaneseReleaseChangelog,
  extractReleaseChangelog,
  isJapaneseReleaseLocale,
  parseReleaseNoteBlocks,
  parseReleaseNoteInlineSpans,
  resolveLocalizedReleaseNotes,
} from "./release-notes";

describe("release-notes", () => {
  describe("extractReleaseChangelog", () => {
    it("extracts the bullet list under a What's New heading and stops at the next section", () => {
      const body = [
        "Release summary banner.",
        "",
        "### What's New in v2.5.0",
        "- **Dark mode only**: Removed light appearance options.",
        "- **Update changelog**: Shows release notes before downloading.",
        "",
        "### Installation",
        "Download `GlassCode-v2.5.0.apk` from the assets below.",
      ].join("\n");

      expect(extractReleaseChangelog(body)).toBe(
        [
          "- **Dark mode only**: Removed light appearance options.",
          "- **Update changelog**: Shows release notes before downloading.",
        ].join("\n"),
      );
    });

    it("supports curly apostrophes, heading levels, and CRLF line endings", () => {
      const body =
        "## What’s New\r\n\r\n- **Faster startup**: Cached shell hydration.\r\n---\r\nSHA256SUMS.txt";

      expect(extractReleaseChangelog(body)).toBe("- **Faster startup**: Cached shell hydration.");
    });

    it("falls back to the trimmed whole body when no What's New heading is present", () => {
      const body =
        "\n  - **Fix**: Resolved crash on Android 15.\n  - **Polish**: Smoother glass.\n";
      expect(extractReleaseChangelog(body)).toBe(
        "- **Fix**: Resolved crash on Android 15.\n  - **Polish**: Smoother glass.",
      );
    });

    it("falls back to the full body when the What's New section has no content", () => {
      const body = "### What's New in v2.5.0\n### Assets\n- GlassCode-v2.5.0.apk";
      expect(extractReleaseChangelog(body)).toBe(body);
    });

    it("returns null for empty or whitespace-only bodies", () => {
      expect(extractReleaseChangelog(null)).toBeNull();
      expect(extractReleaseChangelog(undefined)).toBeNull();
      expect(extractReleaseChangelog("   \n\t  ")).toBeNull();
    });

    it("extracts Japanese release notes when locale is Japanese and falls back to English otherwise", () => {
      const bilingualBody = [
        "## GlassCode v2.4.85",
        "",
        "### What's New in v2.4.85",
        "- **Realistic Device Photos**: Front-facing hardware portraits.",
        "",
        "### 主な変更点 (v2.4.85)",
        "- **リアルなデバイス画像**: 正面ビューの製品画像に対応しました。",
        "",
        "### Earlier Releases",
        "- Older notes",
      ].join("\n");

      expect(extractJapaneseReleaseChangelog(bilingualBody)).toBe(
        "- **リアルなデバイス画像**: 正面ビューの製品画像に対応しました。",
      );
      expect(extractReleaseChangelog(bilingualBody, "ja")).toBe(
        "- **リアルなデバイス画像**: 正面ビューの製品画像に対応しました。",
      );
      expect(extractReleaseChangelog(bilingualBody, "ja-JP")).toBe(
        "- **リアルなデバイス画像**: 正面ビューの製品画像に対応しました。",
      );
      expect(extractReleaseChangelog(bilingualBody, "en")).toBe(
        "- **Realistic Device Photos**: Front-facing hardware portraits.",
      );
      expect(extractReleaseChangelog(bilingualBody, "fr")).toBe(
        "- **Realistic Device Photos**: Front-facing hardware portraits.",
      );

      const englishOnlyBody = "### What's New in v2.4.80\n- **English only**: Fallback.";
      expect(extractJapaneseReleaseChangelog(englishOnlyBody)).toBeNull();
      expect(extractReleaseChangelog(englishOnlyBody, "ja")).toBe("- **English only**: Fallback.");
    });

    it("selects Japanese release notes only for Japanese locales", () => {
      expect(isJapaneseReleaseLocale("ja")).toBe(true);
      expect(isJapaneseReleaseLocale("ja-JP")).toBe(true);
      expect(isJapaneseReleaseLocale("JA_jp")).toBe(true);
      expect(isJapaneseReleaseLocale("en")).toBe(false);
      expect(isJapaneseReleaseLocale("en-US")).toBe(false);
      expect(isJapaneseReleaseLocale("zh")).toBe(false);
      expect(isJapaneseReleaseLocale(null)).toBe(false);

      const notes = {
        en: "- **English**: Release note.",
        ja: "- **日本語**: リリースノート。",
      };
      expect(resolveLocalizedReleaseNotes(notes, "ja")).toBe("- **日本語**: リリースノート。");
      expect(resolveLocalizedReleaseNotes(notes, "ja-JP")).toBe("- **日本語**: リリースノート。");
      expect(resolveLocalizedReleaseNotes(notes, "en")).toBe("- **English**: Release note.");
      expect(resolveLocalizedReleaseNotes(notes, "ko")).toBe("- **English**: Release note.");
      expect(resolveLocalizedReleaseNotes({ en: notes.en, ja: null }, "ja")).toBe(
        "- **English**: Release note.",
      );
    });
  });

  describe("parseReleaseNoteBlocks and inline spans", () => {
    it("parses bullets with bold titles, inline code, links, and continuation lines", () => {
      const markdown = [
        "- **In-app changelog**: Shows notes from `GitHub Releases`",
        "  before installing.",
        "  - **Sub-item**: See [details](https://github.com/lingmulongtai/GlassCode).",
        "",
        "Standalone note.",
      ].join("\n");

      expect(parseReleaseNoteBlocks(markdown)).toEqual([
        {
          kind: "bullet",
          indent: 0,
          spans: [
            { kind: "bold", text: "In-app changelog" },
            { kind: "text", text: ": Shows notes from " },
            { kind: "code", text: "GitHub Releases" },
            { kind: "text", text: " before installing." },
          ],
        },
        {
          kind: "bullet",
          indent: 1,
          spans: [
            { kind: "bold", text: "Sub-item" },
            { kind: "text", text: ": See " },
            {
              kind: "link",
              label: "details",
              url: "https://github.com/lingmulongtai/GlassCode",
            },
            { kind: "text", text: "." },
          ],
        },
        {
          kind: "paragraph",
          spans: [{ kind: "text", text: "Standalone note." }],
        },
      ]);
      expect(parseReleaseNoteInlineSpans("Plain text")).toEqual([
        { kind: "text", text: "Plain text" },
      ]);
    });
  });

  describe("evaluateWhatsNewOnLaunch", () => {
    it("records the current version without showing a sheet on fresh install", () => {
      expect(
        evaluateWhatsNewOnLaunch({ currentVersion: "2.5.0", lastSeenVersion: undefined }),
      ).toEqual({ kind: "record-fresh-install", version: "2.5.0" });
      expect(evaluateWhatsNewOnLaunch({ currentVersion: "v2.5.0", lastSeenVersion: null })).toEqual(
        { kind: "record-fresh-install", version: "2.5.0" },
      );
    });

    it("does nothing when the current version matches the last-seen version", () => {
      expect(
        evaluateWhatsNewOnLaunch({ currentVersion: "2.5.0", lastSeenVersion: "2.5.0" }),
      ).toEqual({ kind: "already-seen", version: "2.5.0" });
      expect(
        evaluateWhatsNewOnLaunch({ currentVersion: "v2.5.0", lastSeenVersion: "2.5.0" }),
      ).toEqual({ kind: "already-seen", version: "2.5.0" });
    });

    it("requests the What's new sheet when the running version differs from last-seen", () => {
      expect(
        evaluateWhatsNewOnLaunch({ currentVersion: "2.5.0", lastSeenVersion: "2.4.41" }),
      ).toEqual({ kind: "show-whats-new", version: "2.5.0", previousVersion: "2.4.41" });
    });

    it("skips non-comparable or placeholder versions", () => {
      expect(
        evaluateWhatsNewOnLaunch({ currentVersion: "0.0.0", lastSeenVersion: "2.4.0" }),
      ).toEqual({ kind: "noop" });
      expect(
        evaluateWhatsNewOnLaunch({ currentVersion: "2.5.0-dev", lastSeenVersion: "2.4.0" }),
      ).toEqual({ kind: "noop" });
      expect(evaluateWhatsNewOnLaunch({ currentVersion: null, lastSeenVersion: "2.4.0" })).toEqual({
        kind: "noop",
      });
    });
  });
});
