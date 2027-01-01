import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  downloadAndroidUpdateApk,
  installAndroidUpdateApk,
  type ApkDownloadNotificationOptions,
  type DownloadedAndroidApk,
} from "../../native/T3LiquidGlass";
import {
  extractJapaneseReleaseChangelog,
  extractReleaseChangelog,
  normalizeReleaseVersion,
} from "./release-notes";

export const TRINE_REPOSITORY = "lingmulongtai/trine";
export const LEGACY_GLASSCODE_REPOSITORY = "lingmulongtai/GlassCode";
export const GLASSCODE_REPOSITORY = LEGACY_GLASSCODE_REPOSITORY;
const TRUSTED_REPOSITORIES = [TRINE_REPOSITORY, LEGACY_GLASSCODE_REPOSITORY] as const;
const RELEASE_API_REPOSITORIES = [LEGACY_GLASSCODE_REPOSITORY, TRINE_REPOSITORY] as const;
export const GLASSCODE_PROJECT_URL = `https://github.com/${GLASSCODE_REPOSITORY}`;
export const GLASSCODE_RELEASES_PAGE_URL = `${GLASSCODE_PROJECT_URL}/releases/latest`;
export const GLASSCODE_TESTFLIGHT_APP_URL = "itms-beta://";
export const GLASSCODE_TESTFLIGHT_STORE_URL = "https://apps.apple.com/app/testflight/id899247664";
export const GLASSCODE_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GLASSCODE_REPOSITORY}/releases/latest`;
const GLASSCODE_RELEASE_BY_TAG_API_PREFIX = `https://api.github.com/repos/${GLASSCODE_REPOSITORY}/releases/tags/`;
const TRUSTED_RELEASE_PATH_PREFIXES = TRUSTED_REPOSITORIES.map(
  (repository) => `/${repository}/releases/`,
);
const CHECKSUMS_ASSET_NAME = "SHA256SUMS.txt";

const STABLE_VERSION_REGEX = /^v?(\d+(?:\.\d+){1,3})$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const SHA256_LINE_REGEX = /^([0-9a-fA-F]{64})\s+\*?(.+)$/;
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
  readonly checksumsUrl: string | null;
  readonly artifact: GitHubReleaseApkArtifact | null;
  readonly releaseNotes: string | null;
  readonly releaseNotesJa?: string | null;
}

export interface GitHubReleaseNotes {
  readonly version: string;
  readonly tagName: string;
  readonly releasePageUrl: string;
  readonly changelog: string | null;
  readonly changelogJa?: string | null;
}

export type FetchGitHubReleaseNotesResult =
  | { readonly kind: "loaded"; readonly notes: GitHubReleaseNotes }
  | { readonly kind: "unavailable" };

export type GitHubApkUpdateCheckResult =
  | { readonly kind: "available"; readonly update: AvailableGitHubApkUpdate }
  | { readonly kind: "up-to-date" }
  | { readonly kind: "version-not-comparable" }
  | { readonly kind: "unavailable" };

export type GitHubApkInstallResult =
  | { readonly kind: "installing" }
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
  readonly body?: unknown;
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
    if (!TRUSTED_RELEASE_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
      return null;
    }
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
      TRUSTED_RELEASE_PATH_PREFIXES.some(
        (prefix) => url.pathname === `${prefix}download/${tagName}/${assetName}`,
      )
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

export function parseSha256Sums(content: string, assetName: string): string | null {
  for (const rawLine of content.split(/\r?\n/)) {
    const match = SHA256_LINE_REGEX.exec(rawLine.trim());
    if (!match?.[1] || !match[2]) continue;
    const lineAsset = match[2].trim().replace(/^\.\//, "");
    if (lineAsset === assetName) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

export async function resolveArtifactSha256(
  update: AvailableGitHubApkUpdate,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const artifact = update.artifact;
  if (!artifact) return null;
  if (artifact.sha256) return artifact.sha256;
  if (!update.checksumsUrl) return null;
  if (!isTrustedGlassCodeApkUrl(update.checksumsUrl, update.tagName, CHECKSUMS_ASSET_NAME)) {
    return null;
  }
  try {
    const response = await fetchImpl(update.checksumsUrl, {
      headers: { Accept: "text/plain" },
    });
    if (!response.ok) return null;
    const body = await response.text();
    return parseSha256Sums(body, artifact.assetName);
  } catch {
    return null;
  }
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
    `trine-v${version}.apk`,
    `trine-Android-v${version}.apk`,
    `GlassCode-v${version}.apk`,
    `GlassCode-Android-v${version}.apk`,
    "app-release.apk",
  ];
  const rawAssets = Array.isArray(release.assets) ? release.assets : [];

  let checksumsUrl: string | null = null;
  for (const entry of rawAssets) {
    if (!entry || typeof entry !== "object") continue;
    const asset = entry as GitHubReleaseAssetPayload;
    const name = typeof asset.name === "string" ? asset.name : "";
    const url = typeof asset.browser_download_url === "string" ? asset.browser_download_url : "";
    if (
      name === CHECKSUMS_ASSET_NAME &&
      isTrustedGlassCodeApkUrl(url, tagName, CHECKSUMS_ASSET_NAME)
    ) {
      checksumsUrl = url;
      break;
    }
  }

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

  const releaseBody = typeof release.body === "string" ? release.body : null;
  const releaseNotes = extractReleaseChangelog(releaseBody);
  const releaseNotesJa = extractJapaneseReleaseChangelog(releaseBody);

  return {
    kind: "available",
    update: {
      version,
      tagName,
      releasePageUrl,
      downloadUrl: selected?.downloadUrl ?? releasePageUrl,
      checksumsUrl,
      artifact: selected,
      releaseNotes,
      ...(releaseNotesJa ? { releaseNotesJa } : {}),
    },
  };
}

export function glassCodeReleaseTagPageUrl(version: string): string {
  const normalized = normalizeReleaseVersion(version);
  if (!normalized || !stableVersionParts(normalized)) {
    return GLASSCODE_RELEASES_PAGE_URL;
  }
  return `${GLASSCODE_PROJECT_URL}/releases/tag/v${normalized}`;
}

export function glassCodeReleaseByTagApiUrl(version: string): string | null {
  const normalized = normalizeReleaseVersion(version);
  if (!normalized || !stableVersionParts(normalized)) return null;
  return `${GLASSCODE_RELEASE_BY_TAG_API_PREFIX}v${normalized}`;
}

export function parseGitHubReleaseNotes(
  payload: unknown,
  requestedVersion: string,
): FetchGitHubReleaseNotesResult {
  if (!payload || typeof payload !== "object") return { kind: "unavailable" };
  const release = payload as GitHubReleasePayload;
  if (release.draft === true) return { kind: "unavailable" };
  const normalizedRequested = normalizeReleaseVersion(requestedVersion);
  const rawTagName = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  const version = normalizeReleaseVersion(rawTagName) ?? normalizedRequested;
  if (!version || !stableVersionParts(version)) return { kind: "unavailable" };

  const tagName = rawTagName || `v${version}`;
  const releasePageUrl =
    trustedGlassCodeReleaseUrl(typeof release.html_url === "string" ? release.html_url : null) ??
    glassCodeReleaseTagPageUrl(version);
  const releaseBody = typeof release.body === "string" ? release.body : null;
  const changelog = extractReleaseChangelog(releaseBody);
  const changelogJa = extractJapaneseReleaseChangelog(releaseBody);

  return {
    kind: "loaded",
    notes: {
      version,
      tagName,
      releasePageUrl,
      changelog,
      ...(changelogJa ? { changelogJa } : {}),
    },
  };
}

export async function fetchGitHubReleaseNotesForVersion(
  version: string,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchGitHubReleaseNotesResult> {
  const apiUrl = glassCodeReleaseByTagApiUrl(version);
  const normalized = normalizeReleaseVersion(version);
  if (!apiUrl || !normalized) return { kind: "unavailable" };
  const candidateUrls = [
    apiUrl,
    ...RELEASE_API_REPOSITORIES.filter((repo) => repo !== GLASSCODE_REPOSITORY).map(
      (repo) => `https://api.github.com/repos/${repo}/releases/tags/v${normalized}`,
    ),
  ];
  for (const url of candidateUrls) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2026-03-10",
          "User-Agent": `trine-Android/${normalized}`,
        },
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as unknown;
      return parseGitHubReleaseNotes(payload, normalized);
    } catch {
      continue;
    }
  }
  return { kind: "unavailable" };
}

export async function checkForGitHubApkUpdate(
  currentVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GitHubApkUpdateCheckResult> {
  const candidateUrls = RELEASE_API_REPOSITORIES.map(
    (repo) => `https://api.github.com/repos/${repo}/releases/latest`,
  );
  for (const url of candidateUrls) {
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2026-03-10",
          "User-Agent": `trine-Android/${currentVersion}`,
        },
      });
      if (!response.ok) continue;
      const payload = (await response.json()) as unknown;
      return parseGitHubReleaseUpdate(payload, currentVersion);
    } catch {
      continue;
    }
  }
  return { kind: "unavailable" };
}

interface T3LiquidGlassPrepareModule {
  readonly prepareApkDownload?: (
    versionName: string | null,
    channelName: string | null,
    progressTitleTemplate: string | null,
  ) => boolean;
  readonly cancelPreparedApkDownload?: () => void;
}

interface ExpoGlobalWithLiquidGlass {
  readonly expo?: {
    readonly modules?: {
      readonly T3LiquidGlass?: T3LiquidGlassPrepareModule;
    };
  };
}

export function prepareAndroidApkDownload(
  versionName: string,
  notification?: ApkDownloadNotificationOptions | null,
): boolean {
  try {
    const mod = (globalThis as ExpoGlobalWithLiquidGlass).expo?.modules?.T3LiquidGlass;
    if (typeof mod?.prepareApkDownload !== "function") return false;
    return Boolean(
      mod.prepareApkDownload(
        notification?.version ?? versionName,
        notification?.channelName ?? null,
        notification?.progressTitleTemplate ?? null,
      ),
    );
  } catch {
    return false;
  }
}

export function cancelPreparedAndroidApkDownload(): void {
  try {
    const mod = (globalThis as ExpoGlobalWithLiquidGlass).expo?.modules?.T3LiquidGlass;
    mod?.cancelPreparedApkDownload?.();
  } catch {
    // Best-effort cleanup of prepared FGS lease.
  }
}

export async function downloadVerifiedGitHubApk(
  update: AvailableGitHubApkUpdate,
  options?: {
    readonly fetchImpl?: typeof fetch;
    readonly notification?: ApkDownloadNotificationOptions | null;
  },
): Promise<DownloadedAndroidApk> {
  const artifact = update.artifact;
  if (!artifact) {
    throw new Error(m(msg("No APK asset is attached to this release.")));
  }
  if (!isTrustedGlassCodeApkUrl(artifact.downloadUrl, update.tagName, artifact.assetName)) {
    throw new Error(m(msg("Refused untrusted APK download URL.")));
  }
  // Start the Android foreground service lease immediately while still in the foreground,
  // before awaiting the SHA256SUMS.txt network fetch.
  prepareAndroidApkDownload(update.version, options?.notification);
  let expectedSha256: string | null;
  try {
    expectedSha256 = await resolveArtifactSha256(update, options?.fetchImpl ?? fetch);
  } catch (error) {
    cancelPreparedAndroidApkDownload();
    throw error;
  }
  try {
    return await downloadAndroidUpdateApk({
      url: artifact.downloadUrl,
      fileName: artifact.assetName,
      expectedSize: artifact.size,
      expectedSha256,
      notification: options?.notification,
    });
  } catch (error) {
    cancelPreparedAndroidApkDownload();
    throw error;
  }
}

export async function installDownloadedGitHubApk(
  filePathOrUri: string,
): Promise<GitHubApkInstallResult> {
  try {
    const status = await installAndroidUpdateApk(filePathOrUri);
    if (status === "needs-permission") return { kind: "needs-permission" };
    if (status === "installing") return { kind: "installing" };
    if (status === "launched") return { kind: "launched" };
    return {
      kind: "error",
      message: m(msg("In-app APK installation is only available on Android.")),
    };
  } catch (error) {
    return {
      kind: "error",
      message: error instanceof Error ? error.message : m(msg("Failed to launch APK installer.")),
    };
  }
}

export async function downloadAndInstallGitHubApk(
  update: AvailableGitHubApkUpdate,
): Promise<GitHubApkInstallResult> {
  try {
    const downloaded = await downloadVerifiedGitHubApk(update);
    return installDownloadedGitHubApk(downloaded.filePath);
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
