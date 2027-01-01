import {
  buildTamaOtaAbortCommand,
  buildTamaOtaBeginCommand,
  buildTamaOtaFinishCommand,
  buildTamaOtaSyncCommand,
  encodeTamaOtaChunkFrameBase64,
  type TamaOtaEvent,
} from "./tamaBleProtocol";

export const TAMA_FIRMWARE_REPO = "lingmulongtai/Tama3code";
export const TAMA_FIRMWARE_LATEST_RELEASE_URL = `https://api.github.com/repos/${TAMA_FIRMWARE_REPO}/releases/latest`;
export const TAMA_FIRMWARE_TRUSTED_DOWNLOAD_PREFIX = `https://github.com/${TAMA_FIRMWARE_REPO}/releases/download/`;
export const TAMA_FIRMWARE_MAX_BYTES = 3 * 1024 * 1024;

export const OTA_READY_TIMEOUT_MS = 8_000;
export const OTA_ACK_TIMEOUT_MS = 6_000;
export const OTA_DONE_TIMEOUT_MS = 12_000;
export const OTA_MAX_SYNC_RETRIES = 4;

export interface TamaFirmwareAsset {
  readonly name: string;
  readonly downloadUrl: string;
  readonly size: number;
  readonly sha256: string | null;
}

export interface AvailableTamaFirmwareUpdate {
  readonly version: string;
  readonly tagName: string;
  readonly hw: string;
  readonly releasePageUrl: string;
  readonly releaseNotes: string | null;
  readonly publishedAt: string | null;
  readonly asset: TamaFirmwareAsset;
}

interface GitHubReleaseAssetLike {
  readonly name?: unknown;
  readonly browser_download_url?: unknown;
  readonly size?: unknown;
  readonly digest?: unknown;
}

interface GitHubReleaseResponseLike {
  readonly tag_name?: unknown;
  readonly name?: unknown;
  readonly body?: unknown;
  readonly html_url?: unknown;
  readonly published_at?: unknown;
  readonly draft?: unknown;
  readonly prerelease?: unknown;
  readonly assets?: unknown;
}

interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

export function normalizeFirmwareVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^v/i, "");
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(trimmed);
  if (!match) return null;
  return `${Number.parseInt(match[1]!, 10)}.${Number.parseInt(match[2]!, 10)}.${Number.parseInt(match[3]!, 10)}`;
}

function parseSemver(raw: string | null | undefined): ParsedSemver | null {
  const norm = normalizeFirmwareVersion(raw);
  if (!norm) return null;
  const [major, minor, patch] = norm.split(".").map((n) => Number.parseInt(n, 10));
  if (major === undefined || minor === undefined || patch === undefined) return null;
  return { major, minor, patch };
}

export function compareFirmwareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  return pa.patch - pb.patch;
}

export function isNewerFirmwareVersion(candidate: string, current: string): boolean {
  const pa = parseSemver(candidate);
  const pb = parseSemver(current);
  if (!pa || !pb) return false;
  return compareFirmwareVersions(candidate, current) > 0;
}

export function isTrustedTamaDownloadUrl(url: string): boolean {
  return url.startsWith(TAMA_FIRMWARE_TRUSTED_DOWNLOAD_PREFIX);
}

function normalizeSha256(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .replace(/^sha256:/i, "")
    .toLowerCase();
  return /^[0-9a-f]{64}$/.test(cleaned) ? cleaned : null;
}

export function parseFirmwareSha256Sums(content: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line);
    if (!match?.[1] || !match[2]) continue;
    const name = match[2].trim().replace(/^\.\//, "");
    if (name) map.set(name, match[1].toLowerCase());
  }
  return map;
}

function isBootloaderOrPartitionBinary(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.includes("bootloader") || lower.includes("partitions") || lower.includes("pet");
}

export function selectTamaFirmwareReleaseAsset(
  assets: ReadonlyArray<GitHubReleaseAssetLike>,
  hw = "amoled175",
): {
  readonly firmware: TamaFirmwareAsset | null;
  readonly checksumUrl: string | null;
  readonly manifestUrl: string | null;
} {
  let checksumUrl: string | null = null;
  let manifestUrl: string | null = null;
  const candidates: Array<{ readonly asset: TamaFirmwareAsset; readonly score: number }> = [];
  const hwLower = hw.toLowerCase();

  for (const raw of assets) {
    const name = typeof raw.name === "string" ? raw.name.trim() : "";
    const url = typeof raw.browser_download_url === "string" ? raw.browser_download_url.trim() : "";
    if (!name || !url || !isTrustedTamaDownloadUrl(url)) continue;

    if (name === "SHA256SUMS.txt") {
      checksumUrl = url;
      continue;
    }
    if (name === "firmware-manifest.json") {
      manifestUrl = url;
      continue;
    }
    if (!name.toLowerCase().endsWith(".bin") || isBootloaderOrPartitionBinary(name)) {
      continue;
    }
    const size =
      typeof raw.size === "number" && Number.isFinite(raw.size) ? Math.floor(raw.size) : 0;
    const sha256 = normalizeSha256(raw.digest);
    const lower = name.toLowerCase();
    let score = 1;
    if (lower.startsWith(`tama3code-${hwLower}-v`)) score = 100;
    else if (lower.includes(hwLower)) score = 80;
    else if (lower.startsWith("tama3code-")) score = 60;
    else if (lower === "firmware.bin") score = 40;
    candidates.push({
      asset: { name, downloadUrl: url, size, sha256 },
      score,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return {
    firmware: candidates[0]?.asset ?? null,
    checksumUrl,
    manifestUrl,
  };
}

export async function fetchLatestTamaFirmwareRelease(options?: {
  readonly hw?: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<AvailableTamaFirmwareUpdate | null> {
  const fetchFn = options?.fetchImpl ?? fetch;
  const hw = options?.hw ?? "amoled175";
  const response = await fetchFn(TAMA_FIRMWARE_LATEST_RELEASE_URL, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "trine-Tama3code-Updater",
    },
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`GitHub Releases check failed (HTTP ${response.status})`);
  }
  const release = (await response.json()) as GitHubReleaseResponseLike;
  if (!release || release.draft === true || release.prerelease === true) return null;

  const tagName = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  const version = normalizeFirmwareVersion(tagName);
  if (!version) return null;

  const rawAssets = Array.isArray(release.assets)
    ? (release.assets as ReadonlyArray<GitHubReleaseAssetLike>)
    : [];
  const { firmware, checksumUrl, manifestUrl } = selectTamaFirmwareReleaseAsset(rawAssets, hw);
  if (!firmware) return null;

  let sha256 = firmware.sha256;
  let size = firmware.size;

  if (!sha256 && manifestUrl && isTrustedTamaDownloadUrl(manifestUrl)) {
    try {
      const mRes = await fetchFn(manifestUrl, {
        headers: { "User-Agent": "trine-Tama3code-Updater" },
      });
      if (mRes.ok) {
        const manifest = (await mRes.json()) as Record<string, unknown>;
        const mAsset = typeof manifest.asset === "string" ? manifest.asset : "";
        if (!mAsset || mAsset === firmware.name) {
          sha256 = normalizeSha256(manifest.sha256) ?? sha256;
          if (!size && typeof manifest.size === "number" && Number.isFinite(manifest.size)) {
            size = Math.floor(manifest.size);
          }
        }
      }
    } catch {
      // Fall through to SHA256SUMS.txt fallback.
    }
  }

  if (!sha256 && checksumUrl && isTrustedTamaDownloadUrl(checksumUrl)) {
    try {
      const cRes = await fetchFn(checksumUrl, {
        headers: { "User-Agent": "trine-Tama3code-Updater" },
      });
      if (cRes.ok) {
        const sums = parseFirmwareSha256Sums(await cRes.text());
        sha256 = normalizeSha256(sums.get(firmware.name)) ?? sha256;
      }
    } catch {
      // Leave sha256 null; flasher refuses unverified firmware.
    }
  }

  const releasePageUrl =
    typeof release.html_url === "string" &&
    release.html_url.startsWith(`https://github.com/${TAMA_FIRMWARE_REPO}/`)
      ? release.html_url
      : `https://github.com/${TAMA_FIRMWARE_REPO}/releases/tag/${encodeURIComponent(tagName)}`;

  return {
    version,
    tagName,
    hw,
    releasePageUrl,
    releaseNotes:
      typeof release.body === "string" && release.body.trim().length > 0
        ? release.body.trim()
        : null,
    publishedAt: typeof release.published_at === "string" ? release.published_at : null,
    asset: {
      ...firmware,
      size,
      sha256,
    },
  };
}

export interface TamaBleOtaTransferDeps {
  readonly firmwareBytes: Uint8Array;
  readonly expectedSha256: string;
  readonly version: string;
  readonly sendLine: (line: string) => Promise<boolean>;
  readonly writeOtaChunk: (dataBase64: string) => Promise<boolean>;
  readonly waitForEvent: (
    predicate: (event: TamaOtaEvent) => boolean,
    timeoutMs: number,
  ) => Promise<TamaOtaEvent>;
  readonly peekPendingNak?: () => number | null;
  readonly isCancelled: () => boolean;
  readonly onProgress?: (progress: {
    readonly bytesSent: number;
    readonly totalBytes: number;
    readonly bytesPerSecond: number;
  }) => void;
  readonly onPhase?: (phase: "flashing" | "verifying") => void;
  readonly now?: () => number;
  readonly timeouts?: {
    readonly readyMs?: number;
    readonly ackMs?: number;
    readonly doneMs?: number;
  };
}

/**
 * Pure, dependency-injected sliding-window BLE OTA protocol driver.
 * Coordinates begin -> windowed [u32 offset][chunk] streaming with NAK rewind & sync retry -> finish.
 */
export async function runTamaBleOtaTransfer(deps: TamaBleOtaTransferDeps): Promise<void> {
  const totalBytes = deps.firmwareBytes.length;
  if (totalBytes <= 0 || totalBytes > TAMA_FIRMWARE_MAX_BYTES) {
    throw new Error("Firmware image size is invalid for Tama3code OTA.");
  }
  const sha = normalizeSha256(deps.expectedSha256);
  if (!sha) {
    throw new Error("Missing valid SHA-256 checksum for firmware image.");
  }

  const nowFn = deps.now ?? Date.now;
  const readyMs = deps.timeouts?.readyMs ?? OTA_READY_TIMEOUT_MS;
  const ackMs = deps.timeouts?.ackMs ?? OTA_ACK_TIMEOUT_MS;
  const doneMs = deps.timeouts?.doneMs ?? OTA_DONE_TIMEOUT_MS;

  const beginOk = await deps.sendLine(
    buildTamaOtaBeginCommand({ size: totalBytes, sha256: sha, ver: deps.version }),
  );
  if (!beginOk) {
    throw new Error("Failed to start OTA handshake over BLE.");
  }

  const readyEvent = await deps.waitForEvent(
    (ev) => ev.st === "ready" || ev.st === "err" || ev.st === "aborted",
    readyMs,
  );
  if (readyEvent.st === "err") {
    throw new Error(readyEvent.msg || `Device rejected OTA (${readyEvent.code})`);
  }
  if (readyEvent.st !== "ready") {
    throw new Error("OTA handshake was aborted.");
  }

  const chunkSize = Math.max(16, Math.min(480, readyEvent.chunk));
  const windowChunks = Math.max(1, Math.min(24, readyEvent.win));
  const startedAt = nowFn();
  let offset = 0;

  deps.onPhase?.("flashing");
  deps.onProgress?.({ bytesSent: 0, totalBytes, bytesPerSecond: 0 });

  while (offset < totalBytes) {
    if (deps.isCancelled()) {
      await deps.sendLine(buildTamaOtaAbortCommand());
      throw new Error("Update cancelled.");
    }

    let sentInWindow = 0;
    let rewound = false;
    while (sentInWindow < windowChunks && offset < totalBytes) {
      if (deps.isCancelled()) {
        await deps.sendLine(buildTamaOtaAbortCommand());
        throw new Error("Update cancelled.");
      }

      const pendingNak = deps.peekPendingNak?.() ?? null;
      if (pendingNak !== null && pendingNak <= offset) {
        offset = pendingNak;
        rewound = true;
        break;
      }

      const end = Math.min(offset + chunkSize, totalBytes);
      const slice = deps.firmwareBytes.subarray(offset, end);
      const frameBase64 = encodeTamaOtaChunkFrameBase64(offset, slice);
      const wrote = await deps.writeOtaChunk(frameBase64);
      if (!wrote) {
        throw new Error("BLE write failed during firmware transfer.");
      }
      offset = end;
      sentInWindow += 1;

      const elapsedSec = Math.max(0.1, (nowFn() - startedAt) / 1000);
      deps.onProgress?.({
        bytesSent: offset,
        totalBytes,
        bytesPerSecond: Math.round(offset / elapsedSec),
      });
    }

    if (rewound) continue;

    let synced = false;
    for (let attempt = 0; attempt <= OTA_MAX_SYNC_RETRIES; attempt += 1) {
      if (deps.isCancelled()) {
        await deps.sendLine(buildTamaOtaAbortCommand());
        throw new Error("Update cancelled.");
      }
      try {
        const reply = await deps.waitForEvent(
          (ev) => ev.st === "ack" || ev.st === "nak" || ev.st === "err" || ev.st === "aborted",
          ackMs,
        );
        if (reply.st === "err") {
          throw new Error(reply.msg || `Device OTA error (${reply.code})`);
        }
        if (reply.st === "aborted") {
          throw new Error("Device aborted firmware update.");
        }
        if (reply.st === "nak" || reply.st === "ack") {
          offset = Math.min(totalBytes, Math.max(0, reply.off));
          const elapsedSec = Math.max(0.1, (nowFn() - startedAt) / 1000);
          deps.onProgress?.({
            bytesSent: offset,
            totalBytes,
            bytesPerSecond: Math.round(offset / elapsedSec),
          });
          synced = true;
          break;
        }
      } catch (error) {
        const isTimeout = error instanceof Error && error.message === "OTA_WAIT_TIMEOUT";
        if (!isTimeout || attempt >= OTA_MAX_SYNC_RETRIES) {
          throw isTimeout ? new Error("Tama3code stopped responding during update.") : error;
        }
        await deps.sendLine(buildTamaOtaSyncCommand());
      }
    }
    if (!synced) {
      throw new Error("Tama3code did not acknowledge firmware window.");
    }
  }

  if (deps.isCancelled()) {
    await deps.sendLine(buildTamaOtaAbortCommand());
    throw new Error("Update cancelled.");
  }

  deps.onPhase?.("verifying");
  const finishOk = await deps.sendLine(buildTamaOtaFinishCommand());
  if (!finishOk) {
    throw new Error("Failed to send OTA finish command.");
  }

  const doneEvent = await deps.waitForEvent(
    (ev) => ev.st === "done" || ev.st === "err" || ev.st === "aborted",
    doneMs,
  );
  if (doneEvent.st === "err") {
    throw new Error(doneEvent.msg || `Device verification failed (${doneEvent.code})`);
  }
  if (doneEvent.st !== "done") {
    throw new Error("Firmware verification did not complete.");
  }
}
