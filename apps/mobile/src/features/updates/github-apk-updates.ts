import { File, Paths } from "expo-file-system";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { openAndroidApkInstaller, sha256AndroidFile } from "../../native/T3LiquidGlass";

export const GLASSCODE_REPOSITORY = "lingmulongtai/GlassCode";
export const GLASSCODE_PROJECT_URL = `https://github.com/${GLASSCODE_REPOSITORY}`;
export const GLASSCODE_RELEASES_PAGE_URL = `${GLASSCODE_PROJECT_URL}/releases/latest`;
export const GLASSCODE_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GLASSCODE_REPOSITORY}/releases/latest`;
const TRUSTED_RELEASE_PATH_PREFIX = `/${GLASSCODE_REPOSITORY}/releases/`;

const STABLE_VERSION_REGEX = /^v?(\d+(?:\.\d+){1,3})$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const MAX_APK_BYTES = 250 * 1024 * 1024;

export interface GitHubReleaseApkArtifact {
  readonly version: string;
  readonly assetName: string;
  readonly downloadUrl: string;
  readonly size: number;
  readonly sha256: string | null;
}

export interface AvailableGitHubApkUpdate {
  readonly version: string;
  readonly tagName: string;
  readonly releasePageUrl: string;
  readonly downloadUrl: string;
  readonly artifact: GitHubReleaseApkArtifact | null;
}

export type GitHubApkUpdateCheckResult =
  | { readonly kind: "available"; readonly update: AvailableGitHubApkUpdate }
  | { readonly kind: "up-to-date" }
  | { readonly kind: "version-not-comparable" }
  | { readonly kind: "unavailable" };

export type GitHubApkInstallResult =
  | { readonly kind: "launched" }
  | { readonly kind: "needs-permission" }
  | { readonly kind: "error"; readonly message: string };

interface GitHubReleaseAssetPayload {
  readonly name?: unknown;
  readonly browser_download_url?: unknown;
  readonly size?: unknown;
  readonly digest?: unknown;
}

interface GitHubReleasePayload {
  readonly tag_name?: unknown;
  readonly html_url?: unknown;
  readonly draft?: unknown;
  readonly prerelease?: unknown;
  readonly assets?: unknown;
}

export function stableVersionParts(version: string): readonly number[] | null {
  const match = STABLE_VERSION_REGEX.exec(version.trim());
  if (!match?.[1]) return null;
  const parts = match[1].split(".").map((segment) => Number.parseInt(segment, 10));
  return parts.every((part) => Number.isFinite(part) && part >= 0) ? parts : null;
}

export function isNewerStableVersion(candidate: string, current: string): boolean {
  const candidateParts = stableVersionParts(candidate);
  const currentParts = stableVersionParts(current);
  if (!candidateParts || !currentParts) return false;
  const count = Math.max(candidateParts.length, currentParts.length);
  for (let index = 0; index < count; index += 1) {
    const a = candidateParts[index] ?? 0;
    const b = currentParts[index] ?? 0;
    if (a !== b) return a > b;
  }
  return false;
}

export function trustedGlassCodeReleaseUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "https:") return null;
    if (url.hostname !== "github.com") return null;
    if (url.port && url.port !== "443") return null;
    if (!url.pathname.startsWith(TRUSTED_RELEASE_PATH_PREFIX)) return null;
    return rawUrl;
  } catch {
    return null;
  }
}

export function isTrustedGlassCodeApkUrl(
  rawUrl: string,
  tagName: string,
  assetName: string,
): boolean {
  if (!trustedGlassCodeReleaseUrl(rawUrl)) return false;
  try {
    const url = new URL(rawUrl);
    return (
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === "" &&
      url.pathname === `${TRUSTED_RELEASE_PATH_PREFIX}download/${tagName}/${assetName}`
    );
  } catch {
    return false;
  }
}

function parseSha256Digest(digest: unknown): string | null {
  if (typeof digest !== "string" || !digest.startsWith("sha256:")) return null;
  const hex = digest.slice("sha256:".length).toLowerCase();
  return SHA256_HEX_REGEX.test(hex) ? hex : null;
}

export function parseGitHubReleaseUpdate(
  payload: unknown,
  currentVersion: string,
): GitHubApkUpdateCheckResult {
  if (!payload || typeof payload !== "object") return { kind: "unavailable" };
  const release = payload as GitHubReleasePayload;
  const tagName = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  if (release.draft === true || release.prerelease === true || !stableVersionParts(tagName)) {
    return { kind: "unavailable" };
  }
  if (!stableVersionParts(currentVersion)) {
    return { kind: "version-not-comparable" };
  }
  if (!isNewerStableVersion(tagName, currentVersion)) {
    return { kind: "up-to-date" };
  }

  const version = tagName.replace(/^v/i, "");
  const releasePageUrl =
    trustedGlassCodeReleaseUrl(typeof release.html_url === "string" ? release.html_url : null) ??
    GLASSCODE_RELEASES_PAGE_URL;

  const preferredNames = [
    `GlassCode-v${version}.apk`,
    `GlassCode-Android-v${version}.apk`,
    "app-release.apk",
  ];
  const rawAssets = Array.isArray(release.assets) ? release.assets : [];

  let selected: GitHubReleaseApkArtifact | null = null;
  for (const preferredName of preferredNames) {
    for (const entry of rawAssets) {
      if (!entry || typeof entry !== "object") continue;
      const asset = entry as GitHubReleaseAssetPayload;
      const name = typeof asset.name === "string" ? asset.name : "";
      const url = typeof asset.browser_download_url === "string" ? asset.browser_download_url : "";
      const size = typeof asset.size === "number" && Number.isFinite(asset.size) ? asset.size : 0;
      if (
        name === preferredName &&
        size > 0 &&
        size <= MAX_APK_BYTES &&
        isTrustedGlassCodeApkUrl(url, tagName, name)
      ) {
        selected = {
          version,
          assetName: name,
          downloadUrl: url,
          size,
          sha256: parseSha256Digest(asset.digest),
        };
        break;
      }
    }
    if (selected) break;
  }

  return {
    kind: "available",
    update: {
      version,
      tagName,
      releasePageUrl,
      downloadUrl: selected?.downloadUrl ?? releasePageUrl,
      artifact: selected,
    },
  };
}

export async function checkForGitHubApkUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GitHubApkUpdateCheckResult> {
  try {
    const response = await fetchImpl(GLASSCODE_LATEST_RELEASE_API_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2026-03-10",
        "User-Agent": `GlassCode-Android/${currentVersion}`,
      },
    });
    if (!response.ok) return { kind: "unavailable" };
    const payload = (await response.json()) as unknown;
    return parseGitHubReleaseUpdate(payload, currentVersion);
  } catch {
    return { kind: "unavailable" };
  }
}

export async function downloadAndInstallGitHubApk(
  update: AvailableGitHubApkUpdate,
): Promise<GitHubApkInstallResult> {
  const artifact = update.artifact;
  if (!artifact) {
    return { kind: "error", message: m(msg("No APK asset is attached to this release.")) };
  }
  if (!isTrustedGlassCodeApkUrl(artifact.downloadUrl, update.tagName, artifact.assetName)) {
    return { kind: "error", message: m(msg("Refused untrusted APK download URL.")) };
  }
  try {
    const safeName = artifact.assetName.replace(/[^A-Za-z0-9._-]/g, "_");
    const destination = new File(Paths.cache, safeName);
    if (destination.exists) {
      destination.delete();
    }
    await File.downloadFileAsync(artifact.downloadUrl, destination, { idempotent: true });
    if (!destination.exists || destination.size <= 0) {
      return { kind: "error", message: m(msg("Downloaded APK file is empty or missing.")) };
    }
    if (artifact.size > 0 && destination.size !== artifact.size) {
      destination.delete();
      return {
        kind: "error",
        message: m(msg("Downloaded APK size did not match GitHub Release metadata.")),
      };
    }
    // Fail closed: GitHub publishes a sha256 digest for every release asset.
    const actualSha256 = artifact.sha256 ? await sha256AndroidFile(destination.uri) : null;
    if (!artifact.sha256 || actualSha256 !== artifact.sha256) {
      destination.delete();
      return {
        kind: "error",
        message: m(msg("Downloaded APK checksum did not match GitHub Release metadata.")),
      };
    }
    const status = await openAndroidApkInstaller(destination.uri);
    if (status === "needs-permission") return { kind: "needs-permission" };
    if (status === "unavailable") {
      return {
        kind: "error",
        message: m(msg("In-app APK installation is only available on Android.")),
      };
    }
    return { kind: "launched" };
  } catch (error) {
    return {
      kind: "error",
      message:
        error instanceof Error
          ? error.message
          : m(msg("Failed to download or launch APK installer.")),
    };
  }
}
