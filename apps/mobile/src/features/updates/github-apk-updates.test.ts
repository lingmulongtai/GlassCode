import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../native/T3LiquidGlass", () => ({
  downloadAndroidUpdateApk: vi.fn(async () => ({
    filePath: "/tmp/GlassCode-v2.5.0.apk",
    fileUri: "file:///tmp/GlassCode-v2.5.0.apk",
    sha256: "a".repeat(64),
    bytes: 48_123_456,
    cached: false,
  })),
  installAndroidUpdateApk: vi.fn(async () => "installing"),
}));

import {
  checkForGitHubApkUpdate,
  downloadVerifiedGitHubApk,
  fetchGitHubReleaseNotesForVersion,
  GLASSCODE_RELEASES_PAGE_URL,
  glassCodeReleaseByTagApiUrl,
  isNewerStableVersion,
  isTrustedGlassCodeApkUrl,
  parseGitHubReleaseUpdate,
  parseSha256Sums,
  resolveArtifactSha256,
  stableVersionParts,
  trustedGlassCodeReleaseUrl,
} from "./github-apk-updates";

describe("github-apk-updates", () => {
  it("parses and compares semantic versions cleanly", () => {
    expect(stableVersionParts("v2.4.1")).toEqual([2, 4, 1]);
    expect(stableVersionParts("2.4.0-dev")).toBeNull();
    expect(isNewerStableVersion("v2.4.1", "2.4.0")).toBe(true);
    expect(isNewerStableVersion("v2.4.0", "2.4.0")).toBe(false);
    expect(isNewerStableVersion("v2.3.9", "2.4.0")).toBe(false);
    expect(isNewerStableVersion("v2.10.0", "2.4.9")).toBe(true);
  });

  it("enforces strict GitHub Release URL and APK asset allowlisting", () => {
    expect(
      trustedGlassCodeReleaseUrl("https://github.com/lingmulongtai/GlassCode/releases/tag/v2.5.0"),
    ).toBe("https://github.com/lingmulongtai/GlassCode/releases/tag/v2.5.0");
    expect(
      trustedGlassCodeReleaseUrl("https://github.com/other/repo/releases/tag/v2.5.0"),
    ).toBeNull();
    expect(
      trustedGlassCodeReleaseUrl("http://github.com/lingmulongtai/GlassCode/releases/tag/v2.5.0"),
    ).toBeNull();

    expect(
      isTrustedGlassCodeApkUrl(
        "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/GlassCode-v2.5.0.apk",
        "v2.5.0",
        "GlassCode-v2.5.0.apk",
      ),
    ).toBe(true);
    expect(
      isTrustedGlassCodeApkUrl(
        "https://github.com/lingmulongtai/trine/releases/download/v3.1.0/trine-v3.1.0.apk",
        "v3.1.0",
        "trine-v3.1.0.apk",
      ),
    ).toBe(true);
    expect(
      trustedGlassCodeReleaseUrl("https://github.com/lingmulongtai/trine/releases/tag/v3.1.0"),
    ).toBe("https://github.com/lingmulongtai/trine/releases/tag/v3.1.0");
    expect(
      isTrustedGlassCodeApkUrl(
        "https://github.com/other/trine/releases/download/v3.1.0/trine-v3.1.0.apk",
        "v3.1.0",
        "trine-v3.1.0.apk",
      ),
    ).toBe(false);
    expect(
      isTrustedGlassCodeApkUrl(
        "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/GlassCode-v2.5.0.apk?evil=1",
        "v2.5.0",
        "GlassCode-v2.5.0.apk",
      ),
    ).toBe(false);
  });

  it("falls back to lingmulongtai/trine releases API when the legacy repo URL fails", async () => {
    const requestedUrls: string[] = [];
    const result = await checkForGitHubApkUpdate("3.0.1", (async (url: string) => {
      requestedUrls.push(url);
      if (url.includes("/GlassCode/")) {
        return { ok: false, status: 404 };
      }
      return {
        ok: true,
        json: async () => ({
          tag_name: "v3.1.0",
          html_url: "https://github.com/lingmulongtai/trine/releases/tag/v3.1.0",
          draft: false,
          prerelease: false,
          assets: [
            {
              name: "trine-v3.1.0.apk",
              browser_download_url:
                "https://github.com/lingmulongtai/trine/releases/download/v3.1.0/trine-v3.1.0.apk",
              size: 48_123_456,
              digest: `sha256:${"d".repeat(64)}`,
            },
          ],
        }),
      };
    }) as unknown as typeof fetch);

    expect(requestedUrls).toEqual([
      "https://api.github.com/repos/lingmulongtai/GlassCode/releases/latest",
      "https://api.github.com/repos/lingmulongtai/trine/releases/latest",
    ]);
    expect(result.kind).toBe("available");
    if (result.kind === "available") {
      expect(result.update.releasePageUrl).toBe(
        "https://github.com/lingmulongtai/trine/releases/tag/v3.1.0",
      );
      expect(result.update.artifact?.assetName).toBe("trine-v3.1.0.apk");
    }
  });

  it("prefers trine-v<version>.apk over legacy GlassCode and app-release asset names", () => {
    const result = parseGitHubReleaseUpdate(
      {
        tag_name: "v3.0.0",
        html_url: "https://github.com/lingmulongtai/GlassCode/releases/tag/v3.0.0",
        draft: false,
        prerelease: false,
        assets: [
          {
            name: "app-release.apk",
            browser_download_url:
              "https://github.com/lingmulongtai/GlassCode/releases/download/v3.0.0/app-release.apk",
            size: 48_123_456,
            digest: `sha256:${"b".repeat(64)}`,
          },
          {
            name: "trine-v3.0.0.apk",
            browser_download_url:
              "https://github.com/lingmulongtai/GlassCode/releases/download/v3.0.0/trine-v3.0.0.apk",
            size: 48_123_456,
            digest: `sha256:${"a".repeat(64)}`,
          },
        ],
      },
      "2.4.96",
    );

    expect(result.kind).toBe("available");
    if (result.kind === "available") {
      expect(result.update.version).toBe("3.0.0");
      expect(result.update.artifact?.assetName).toBe("trine-v3.0.0.apk");
      expect(result.update.artifact?.sha256).toBe("a".repeat(64));
    }
  });

  it("selects GlassCode-v<version>.apk when newer release exists", () => {
    const result = parseGitHubReleaseUpdate(
      {
        tag_name: "v2.5.0",
        html_url: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.5.0",
        body: [
          "### What's New in v2.5.0",
          "- **Changelog**: Shown in-app before updating.",
          "",
          "### 主な変更点 (v2.5.0)",
          "- **変更履歴**: 更新前にアプリ内で確認できます。",
        ].join("\n"),
        draft: false,
        prerelease: false,
        assets: [
          {
            name: "GlassCode-v2.5.0.apk",
            browser_download_url:
              "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/GlassCode-v2.5.0.apk",
            size: 48_123_456,
            digest: `sha256:${"a".repeat(64)}`,
          },
        ],
      },
      "2.4.0",
    );

    expect(result.kind).toBe("available");
    if (result.kind === "available") {
      expect(result.update.version).toBe("2.5.0");
      expect(result.update.artifact?.assetName).toBe("GlassCode-v2.5.0.apk");
      expect(result.update.artifact?.sha256).toBe("a".repeat(64));
      expect(result.update.releaseNotes).toBe("- **Changelog**: Shown in-app before updating.");
      expect(result.update.releaseNotesJa).toBe("- **変更履歴**: 更新前にアプリ内で確認できます。");
    }
  });

  it("ignores prereleases, drafts, and same/older versions", () => {
    expect(
      parseGitHubReleaseUpdate({ tag_name: "v2.5.0", prerelease: true, assets: [] }, "2.4.0"),
    ).toEqual({ kind: "unavailable" });
    expect(
      parseGitHubReleaseUpdate({ tag_name: "v2.4.0", prerelease: false, assets: [] }, "2.4.0"),
    ).toEqual({ kind: "up-to-date" });
    expect(
      parseGitHubReleaseUpdate(
        { tag_name: "v2.5.0", html_url: "https://evil.example/x", assets: [] },
        "2.4.0",
      ),
    ).toEqual({
      kind: "available",
      update: {
        version: "2.5.0",
        tagName: "v2.5.0",
        releasePageUrl: GLASSCODE_RELEASES_PAGE_URL,
        downloadUrl: GLASSCODE_RELEASES_PAGE_URL,
        checksumsUrl: null,
        artifact: null,
        releaseNotes: null,
      },
    });
  });

  it("parses SHA256SUMS.txt and resolves missing API digest", async () => {
    const expectedHex = "b".repeat(64);
    const sumsText = `${expectedHex.toUpperCase()}  GlassCode-v2.5.0.apk\n`;
    expect(parseSha256Sums(sumsText, "GlassCode-v2.5.0.apk")).toBe(expectedHex);
    expect(parseSha256Sums(sumsText, "other.apk")).toBeNull();

    const checksumsUrl =
      "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/SHA256SUMS.txt";
    const result = parseGitHubReleaseUpdate(
      {
        tag_name: "v2.5.0",
        html_url: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.5.0",
        draft: false,
        prerelease: false,
        assets: [
          {
            name: "GlassCode-v2.5.0.apk",
            browser_download_url:
              "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/GlassCode-v2.5.0.apk",
            size: 48_123_456,
            digest: null,
          },
          {
            name: "SHA256SUMS.txt",
            browser_download_url: checksumsUrl,
            size: 128,
          },
        ],
      },
      "2.4.0",
    );

    expect(result.kind).toBe("available");
    if (result.kind === "available") {
      expect(result.update.checksumsUrl).toBe(checksumsUrl);
      const resolved = await resolveArtifactSha256(result.update, (async () => ({
        ok: true,
        text: async () => sumsText,
      })) as unknown as typeof fetch);
      expect(resolved).toBe(expectedHex);
    }
  });

  it("fetches release notes for a specific version tag and handles offline failures", async () => {
    expect(glassCodeReleaseByTagApiUrl("2.4.41")).toBe(
      "https://api.github.com/repos/lingmulongtai/GlassCode/releases/tags/v2.4.41",
    );
    expect(glassCodeReleaseByTagApiUrl("2.4.0-dev")).toBeNull();

    const loaded = await fetchGitHubReleaseNotesForVersion("2.4.41", (async (url: string) => {
      expect(url).toBe(
        "https://api.github.com/repos/lingmulongtai/GlassCode/releases/tags/v2.4.41",
      );
      return {
        ok: true,
        json: async () => ({
          tag_name: "v2.4.41",
          html_url: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.41",
          draft: false,
          body: "### What's New in v2.4.41\n- **Dark mode**: Forced everywhere.",
        }),
      };
    }) as unknown as typeof fetch);

    expect(loaded).toEqual({
      kind: "loaded",
      notes: {
        version: "2.4.41",
        tagName: "v2.4.41",
        releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.41",
        changelog: "- **Dark mode**: Forced everywhere.",
      },
    });

    const offline = await fetchGitHubReleaseNotesForVersion("2.4.41", (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch);
    expect(offline).toEqual({ kind: "unavailable" });
  });

  it("prepares the Android FGS lease before fetching SHA256SUMS.txt", async () => {
    const callOrder: string[] = [];
    const prepareApkDownload = vi.fn(() => {
      callOrder.push("prepareApkDownload");
      return true;
    });
    const cancelPreparedApkDownload = vi.fn();
    (
      globalThis as {
        expo?: {
          modules?: {
            T3LiquidGlass?: Record<string, unknown>;
          };
        };
      }
    ).expo = {
      modules: {
        T3LiquidGlass: {
          prepareApkDownload,
          cancelPreparedApkDownload,
        },
      },
    };

    try {
      const expectedHex = "c".repeat(64);
      const checksumsUrl =
        "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/SHA256SUMS.txt";
      const parsed = parseGitHubReleaseUpdate(
        {
          tag_name: "v2.5.0",
          html_url: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.5.0",
          draft: false,
          prerelease: false,
          assets: [
            {
              name: "GlassCode-v2.5.0.apk",
              browser_download_url:
                "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/GlassCode-v2.5.0.apk",
              size: 48_123_456,
              digest: null,
            },
            {
              name: "SHA256SUMS.txt",
              browser_download_url: checksumsUrl,
              size: 128,
            },
          ],
        },
        "2.4.0",
      );
      expect(parsed.kind).toBe("available");
      if (parsed.kind !== "available") return;

      await downloadVerifiedGitHubApk(parsed.update, {
        notification: {
          version: "2.5.0",
          channelName: "App updates",
          progressTitleTemplate: "Downloading GlassCode v2.5.0… {percent}%",
        },
        fetchImpl: (async () => {
          callOrder.push("fetchChecksums");
          return {
            ok: true,
            text: async () => `${expectedHex}  GlassCode-v2.5.0.apk\n`,
          };
        }) as unknown as typeof fetch,
      });

      expect(callOrder).toEqual(["prepareApkDownload", "fetchChecksums"]);
      expect(prepareApkDownload).toHaveBeenCalledWith(
        "2.5.0",
        "App updates",
        "Downloading GlassCode v2.5.0… {percent}%",
      );
      expect(cancelPreparedApkDownload).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as { expo?: unknown }).expo;
    }
  });
});
