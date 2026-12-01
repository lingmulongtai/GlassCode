import { describe, expect, it, vi } from "vite-plus/test";

const fileMocks = vi.hoisted(() => ({
  delete: vi.fn(),
  size: 0,
  sha256: "",
}));

vi.mock("expo-file-system", () => {
  class MockFile {
    static downloadFileAsync = vi.fn(async () => undefined);
    readonly uri = "file:///tmp/GlassCode-v2.5.0.apk";
    exists = true;
    get size() {
      return fileMocks.size;
    }
    delete() {
      fileMocks.delete();
    }
  }
  return { File: MockFile, Paths: { cache: "/tmp" } };
});

vi.mock("../../native/T3LiquidGlass", () => ({
  openAndroidApkInstaller: vi.fn(async () => "launched"),
  sha256AndroidFile: vi.fn(async () => fileMocks.sha256),
}));

import { openAndroidApkInstaller } from "../../native/T3LiquidGlass";
import {
  downloadAndInstallGitHubApk,
  GLASSCODE_RELEASES_PAGE_URL,
  isNewerStableVersion,
  isTrustedGlassCodeApkUrl,
  parseGitHubReleaseUpdate,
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
      parseGitHubReleaseUpdate({ tag_name: "v2.5.0", html_url: "https://evil.example/x", assets: [] }, "2.4.0"),
    ).toEqual({
      kind: "available",
      update: {
        version: "2.5.0",
        tagName: "v2.5.0",
        releasePageUrl: GLASSCODE_RELEASES_PAGE_URL,
        downloadUrl: GLASSCODE_RELEASES_PAGE_URL,
        artifact: null,
      },
    });
  });

  describe("downloadAndInstallGitHubApk", () => {
    const downloadUrl =
      "https://github.com/lingmulongtai/GlassCode/releases/download/v2.5.0/GlassCode-v2.5.0.apk";
    const update = (sha256: string | null) => ({
      version: "2.5.0",
      tagName: "v2.5.0",
      releasePageUrl: GLASSCODE_RELEASES_PAGE_URL,
      downloadUrl,
      artifact: { version: "2.5.0", assetName: "GlassCode-v2.5.0.apk", downloadUrl, size: 10, sha256 },
    });

    function reset(sha256: string) {
      fileMocks.size = 10;
      fileMocks.sha256 = sha256;
      fileMocks.delete.mockClear();
      vi.mocked(openAndroidApkInstaller).mockClear();
    }

    it("launches the installer when the checksum matches", async () => {
      reset("b".repeat(64));
      expect(await downloadAndInstallGitHubApk(update("b".repeat(64)))).toEqual({ kind: "launched" });
      expect(openAndroidApkInstaller).toHaveBeenCalledOnce();
    });

    it("deletes the APK and refuses to install on checksum mismatch", async () => {
      reset("c".repeat(64));
      const result = await downloadAndInstallGitHubApk(update("b".repeat(64)));
      expect(result.kind).toBe("error");
      expect(fileMocks.delete).toHaveBeenCalled();
      expect(openAndroidApkInstaller).not.toHaveBeenCalled();
    });

    it("refuses to install when the release has no digest", async () => {
      reset("b".repeat(64));
      const result = await downloadAndInstallGitHubApk(update(null));
      expect(result.kind).toBe("error");
      expect(openAndroidApkInstaller).not.toHaveBeenCalled();
    });
  });
});
