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
  GLASSCODE_RELEASES_PAGE_URL,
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
        "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/GlassCode-v2.5.0.apk?evil=1",
        "v2.5.0",
        "GlassCode-v2.5.0.apk",
      ),
    ).toBe(false);
  });

  it("selects GlassCode-v<version>.apk when newer release exists", () => {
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
});
