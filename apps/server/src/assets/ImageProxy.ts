// oxlint-disable effecttsgo/node-builtin-import -- Image proxying invokes native OS encoders (sips/ffmpeg)
// via execFile, inspects open media file descriptors, and maintains an atomic local disk cache.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";

import * as ServerConfig from "../config.ts";
import { mediaFileRevision, type OpenMediaFile } from "./MediaFile.ts";

type ImageProxyWidthBucket = 360 | 720 | 1200;
type ImageProxyFormat = "jpeg" | "png";

export const IMAGE_PROXY_MIN_BYTES = 96 * 1024;
const IMAGE_PROXY_SMALL_DIMENSION_MAX_BYTES = 180 * 1024;
const IMAGE_PROXY_CACHE_MAX_BYTES = 200 * 1024 * 1024;
const IMAGE_PROXY_MAX_CONCURRENCY = 4;
const IMAGE_PROXY_TIMEOUT_MS = 10_000;

const HEADER_READ_BYTES = 64 * 1024;
const PNG_TRNS_SCAN_BYTES = 4 * 1024;
const EVICTION_MIN_INTERVAL_MS = 60_000;
const STALE_TEMP_FILE_AGE_MS = 10 * 60_000;
const TOUCH_THROTTLE_MS = 5 * 60_000;
const MAX_SKIPPED_CACHE_KEYS = 512;

const PROXYABLE_RASTER_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/bmp",
  "image/tiff",
]);

const RASTER_EXTENSION_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

const MIME_TO_INPUT_EXTENSION: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/bmp": "bmp",
  "image/tiff": "tiff",
};

export interface ImageProxyArtifact {
  readonly path: string;
  readonly size: number;
  readonly contentType: "image/jpeg" | "image/png";
  readonly etag: string;
}

interface ImageProxyEncodeInput {
  readonly inputPath: string;
  readonly outputPath: string;
  readonly bucketWidth: ImageProxyWidthBucket;
  readonly targetFormat: ImageProxyFormat;
  readonly needsResize: boolean;
  readonly timeoutMs: number;
}

type ImageProxyEncoder = (input: ImageProxyEncodeInput) => Promise<boolean>;

interface ImageProxyRuntimeOptions {
  readonly maxConcurrency?: number;
  readonly maxCacheBytes?: number;
  readonly timeoutMs?: number;
  readonly evictionMinIntervalMs?: number;
  readonly platform?: NodeJS.Platform;
  readonly encoder?: ImageProxyEncoder;
}

export function bucketImageProxyWidth(width: number): ImageProxyWidthBucket {
  if (width <= 420) return 360;
  if (width <= 860) return 720;
  return 1200;
}

export function parseImageProxyRequest(
  searchParams: URLSearchParams,
): { readonly width: ImageProxyWidthBucket } | null {
  if (searchParams.get("proxy") !== "1") return null;
  const rawWidth = searchParams.get("w")?.trim();
  if (!rawWidth || !/^\d+$/.test(rawWidth)) return null;
  const parsed = Number(rawWidth);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return { width: bucketImageProxyWidth(parsed) };
}

function normalizeMimeType(mimeType: string, filePath?: string): string {
  const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized && normalized !== "application/octet-stream") {
    return normalized;
  }
  if (filePath !== undefined) {
    const ext = NodePath.extname(filePath).toLowerCase();
    return RASTER_EXTENSION_MIME_TYPES[ext] ?? normalized;
  }
  return normalized;
}

export function isProxyableRasterMimeType(mimeType: string): boolean {
  const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return PROXYABLE_RASTER_MIME_TYPES.has(normalized);
}

function pngHasTransparency(bytes: Uint8Array): boolean {
  if (
    bytes.length < 26 ||
    bytes[0] !== 0x89 ||
    bytes[1] !== 0x50 ||
    bytes[2] !== 0x4e ||
    bytes[3] !== 0x47 ||
    bytes[4] !== 0x0d ||
    bytes[5] !== 0x0a ||
    bytes[6] !== 0x1a ||
    bytes[7] !== 0x0a ||
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return true;
  }
  const colorType = bytes[25];
  if (colorType !== 0 && colorType !== 2) {
    return true;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scanLimit = Math.min(bytes.length, PNG_TRNS_SCAN_BYTES);
  let offset = 8;
  while (offset + 8 <= scanLimit) {
    const chunkLength = view.getUint32(offset);
    const c0 = bytes[offset + 4];
    const c1 = bytes[offset + 5];
    const c2 = bytes[offset + 6];
    const c3 = bytes[offset + 7];
    if (c0 === 0x74 && c1 === 0x52 && c2 === 0x4e && c3 === 0x53) {
      return true;
    }
    if (
      (c0 === 0x49 && c1 === 0x44 && c2 === 0x41 && c3 === 0x54) ||
      (c0 === 0x49 && c1 === 0x45 && c2 === 0x4e && c3 === 0x44)
    ) {
      break;
    }
    const next = offset + 12 + chunkLength;
    if (next <= offset || next > scanLimit) break;
    offset = next;
  }
  return false;
}

function webpHasAlpha(bytes: Uint8Array): boolean {
  if (
    bytes.length < 25 ||
    bytes[0] !== 0x52 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x46 ||
    bytes[8] !== 0x57 ||
    bytes[9] !== 0x45 ||
    bytes[10] !== 0x42 ||
    bytes[11] !== 0x50
  ) {
    return false;
  }
  const chunk = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  if (chunk === "VP8X") {
    return ((bytes[20] ?? 0) & 0x10) !== 0;
  }
  if (chunk === "VP8L") {
    return ((bytes[24] ?? 0) & 0x10) !== 0;
  }
  return false;
}

export function chooseProxyTargetFormat(
  mimeType: string,
  headerBytes: Uint8Array,
): ImageProxyFormat {
  const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized === "image/png") {
    return pngHasTransparency(headerBytes) ? "png" : "jpeg";
  }
  if (normalized === "image/webp") {
    return webpHasAlpha(headerBytes) ? "png" : "jpeg";
  }
  return "jpeg";
}

function execFileQuiet(
  command: string,
  args: ReadonlyArray<string>,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      command,
      [...args],
      { timeout: timeoutMs, maxBuffer: 512 * 1024, windowsHide: true },
      (error) => resolve(error === null),
    );
  });
}

async function encodeWithSips(input: ImageProxyEncodeInput): Promise<boolean> {
  const args: Array<string> = [];
  if (input.needsResize) {
    args.push("-Z", String(input.bucketWidth));
  }
  args.push("-s", "format", input.targetFormat);
  if (input.targetFormat === "jpeg") {
    args.push("-s", "formatOptions", "82");
  }
  args.push(input.inputPath, "--out", input.outputPath);
  return execFileQuiet("/usr/bin/sips", args, input.timeoutMs);
}

async function encodeWithFfmpeg(input: ImageProxyEncodeInput): Promise<boolean> {
  const filter = `scale='min(${input.bucketWidth},iw)':'min(${input.bucketWidth},ih)':force_original_aspect_ratio=decrease`;
  const args: Array<string> = [
    "-y",
    "-loglevel",
    "error",
    "-i",
    input.inputPath,
    "-frames:v",
    "1",
    "-vf",
    filter,
  ];
  if (input.targetFormat === "jpeg") {
    args.push("-q:v", "4");
  }
  args.push(input.outputPath);
  return execFileQuiet("ffmpeg", args, input.timeoutMs);
}

async function defaultEncodeImage(
  input: ImageProxyEncodeInput,
  platform: NodeJS.Platform,
): Promise<boolean> {
  if (platform === "darwin") {
    if (await encodeWithSips(input)) {
      return true;
    }
    await NodeFSP.unlink(input.outputPath).catch(() => undefined);
  }
  return encodeWithFfmpeg(input);
}

async function readHeaderFromFile(filePath: string, openFile?: OpenMediaFile): Promise<Uint8Array> {
  if (openFile !== undefined) {
    const buffer = new Uint8Array(HEADER_READ_BYTES);
    const { bytesRead } = await openFile.handle.read(buffer, 0, HEADER_READ_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  }
  const handle = await NodeFSP.open(filePath, "r");
  try {
    const buffer = new Uint8Array(HEADER_READ_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_READ_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

class AsyncSemaphore {
  private readonly maxConcurrency: number;
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(maxConcurrency: number) {
    this.maxConcurrency = maxConcurrency;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.waiters.shift();
      if (next !== undefined) {
        next();
      }
    }
  }
}

export function createImageProxyRuntime(options: ImageProxyRuntimeOptions = {}) {
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? IMAGE_PROXY_MAX_CONCURRENCY);
  const maxCacheBytes = Math.max(1, options.maxCacheBytes ?? IMAGE_PROXY_CACHE_MAX_BYTES);
  const timeoutMs = options.timeoutMs ?? IMAGE_PROXY_TIMEOUT_MS;
  const evictionMinIntervalMs = options.evictionMinIntervalMs ?? EVICTION_MIN_INTERVAL_MS;
  const defaultPlatform = options.platform ?? HostProcess.Platform.defaultValue();
  const customEncoder = options.encoder;

  const semaphore = new AsyncSemaphore(maxConcurrency);
  const inFlight = new Map<string, Promise<ImageProxyArtifact | null>>();
  const skippedKeys = new Set<string>();
  const failedKeyUntilMs = new Map<string, number>();
  const lastTouchMs = new Map<string, number>();
  const evictionState = new Map<string, { running: boolean; lastRunAt: number }>();

  const FAILED_KEY_TTL_MS = 60_000;

  const isFailedRecently = (key: string): boolean => {
    const until = failedKeyUntilMs.get(key);
    if (until === undefined) return false;
    // oxlint-disable-next-line effecttsgo/global-date -- Failure cooldown runs in the Node FS layer outside Effect.
    if (Date.now() < until) return true;
    failedKeyUntilMs.delete(key);
    return false;
  };

  const recordFailed = (key: string) => {
    if (failedKeyUntilMs.size >= MAX_SKIPPED_CACHE_KEYS) {
      const oldest = failedKeyUntilMs.keys().next().value;
      if (oldest !== undefined) failedKeyUntilMs.delete(oldest);
    }
    // oxlint-disable-next-line effecttsgo/global-date -- Failure cooldown runs in the Node FS layer outside Effect.
    failedKeyUntilMs.set(key, Date.now() + FAILED_KEY_TTL_MS);
  };

  const recordSkipped = (key: string) => {
    if (skippedKeys.size >= MAX_SKIPPED_CACHE_KEYS) {
      const oldest = skippedKeys.values().next().value;
      if (oldest !== undefined) skippedKeys.delete(oldest);
    }
    skippedKeys.add(key);
  };

  const touchLazily = (filePath: string) => {
    // oxlint-disable-next-line effecttsgo/global-date -- Cache LRU throttling runs in the Node FS layer outside Effect.
    const now = Date.now();
    const last = lastTouchMs.get(filePath);
    if (last !== undefined && now - last < TOUCH_THROTTLE_MS) return;
    if (lastTouchMs.size >= 4096) lastTouchMs.clear();
    lastTouchMs.set(filePath, now);
    const seconds = now / 1000;
    void NodeFSP.utimes(filePath, seconds, seconds).catch(() => undefined);
  };

  const evictCacheDir = async (cacheDir: string) => {
    const entries = await NodeFSP.readdir(cacheDir, { withFileTypes: true }).catch(() => null);
    if (entries === null) return;
    // oxlint-disable-next-line effecttsgo/global-date -- Cache LRU eviction timestamps come from OS stat mtimes.
    const now = Date.now();
    const files: Array<{ readonly path: string; readonly size: number; readonly mtimeMs: number }> =
      [];
    let totalBytes = 0;

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = NodePath.join(cacheDir, entry.name);
      const info = await NodeFSP.stat(fullPath).catch(() => null);
      if (info === null || !info.isFile()) continue;
      if (entry.name.startsWith(".tmp.")) {
        if (now - info.mtimeMs > STALE_TEMP_FILE_AGE_MS) {
          await NodeFSP.unlink(fullPath).catch(() => undefined);
        }
        continue;
      }
      totalBytes += info.size;
      files.push({ path: fullPath, size: info.size, mtimeMs: info.mtimeMs });
    }

    if (totalBytes <= maxCacheBytes) return;
    const targetBytes = Math.floor(maxCacheBytes * 0.8);
    files.sort((left, right) => left.mtimeMs - right.mtimeMs);
    for (const file of files) {
      if (totalBytes <= targetBytes) break;
      const unlinked = await NodeFSP.unlink(file.path).then(
        () => true,
        () => false,
      );
      if (unlinked) {
        totalBytes -= file.size;
        lastTouchMs.delete(file.path);
      }
    }
  };

  const scheduleEviction = (cacheDir: string) => {
    // oxlint-disable-next-line effecttsgo/global-date -- Throttling lazy cache eviction intervals.
    const now = Date.now();
    let state = evictionState.get(cacheDir);
    if (state === undefined) {
      state = { running: false, lastRunAt: 0 };
      evictionState.set(cacheDir, state);
    }
    if (state.running || now - state.lastRunAt < evictionMinIntervalMs) return;
    state.running = true;
    state.lastRunAt = now;
    void evictCacheDir(cacheDir).finally(() => {
      state.running = false;
    });
  };

  const resolveProxy = async (input: {
    readonly cacheDir: string;
    readonly source:
      | { readonly kind: "file"; readonly path: string; readonly file?: OpenMediaFile }
      | { readonly kind: "bytes"; readonly bytes: Uint8Array };
    readonly mimeType: string;
    readonly width: ImageProxyWidthBucket;
    readonly platform?: NodeJS.Platform;
  }): Promise<ImageProxyArtifact | null> => {
    const resolvedMimeType = normalizeMimeType(
      input.mimeType,
      input.source.kind === "file" ? input.source.path : undefined,
    );
    if (!isProxyableRasterMimeType(resolvedMimeType)) {
      return null;
    }

    let originalSize: number;
    let fileRevision: string;
    let headerBytes: Uint8Array;

    if (input.source.kind === "file") {
      try {
        const stats =
          input.source.file !== undefined
            ? input.source.file.info
            : await NodeFSP.stat(input.source.path, { bigint: true });
        originalSize = Number(stats.size);
        if (!Number.isSafeInteger(originalSize) || originalSize <= IMAGE_PROXY_MIN_BYTES) {
          return null;
        }
        fileRevision = mediaFileRevision(stats);
        headerBytes = await readHeaderFromFile(input.source.path, input.source.file);
      } catch {
        return null;
      }
    } else {
      originalSize = input.source.bytes.byteLength;
      if (originalSize <= IMAGE_PROXY_MIN_BYTES) {
        return null;
      }
      fileRevision = NodeCrypto.createHash("sha256").update(input.source.bytes).digest("hex");
      headerBytes = input.source.bytes.subarray(
        0,
        Math.min(input.source.bytes.byteLength, HEADER_READ_BYTES),
      );
    }

    const dimensions = readImageDimensions(headerBytes);
    if (
      dimensions !== null &&
      Math.max(dimensions.width, dimensions.height) <= input.width &&
      originalSize <= IMAGE_PROXY_SMALL_DIMENSION_MAX_BYTES
    ) {
      return null;
    }

    const needsResize =
      dimensions === null || Math.max(dimensions.width, dimensions.height) > input.width;
    const targetFormat = chooseProxyTargetFormat(resolvedMimeType, headerBytes);
    const contentType = targetFormat === "jpeg" ? "image/jpeg" : "image/png";
    const extension = targetFormat === "jpeg" ? "jpg" : "png";
    const hash = NodeCrypto.createHash("sha256")
      .update(`${fileRevision}:${input.width}:${targetFormat}`)
      .digest("hex");
    const etag = `W/"p-${hash.slice(0, 32)}"`;
    const cachePath = NodePath.join(input.cacheDir, `${hash}.${extension}`);
    const flightKey = `${input.cacheDir}\0${hash}`;

    if (skippedKeys.has(flightKey) || isFailedRecently(flightKey)) {
      return null;
    }

    const cachedStat = await NodeFSP.stat(cachePath).catch(() => null);
    if (cachedStat !== null && cachedStat.isFile() && cachedStat.size > 0) {
      touchLazily(cachePath);
      return { path: cachePath, size: cachedStat.size, contentType, etag };
    }

    const existingFlight = inFlight.get(flightKey);
    if (existingFlight !== undefined) {
      return existingFlight;
    }

    const task = semaphore
      .run(async (): Promise<ImageProxyArtifact | null> => {
        let tempOutputPath: string | null = null;
        let tempInputPath: string | null = null;
        let renamed = false;

        try {
          const rechecked = await NodeFSP.stat(cachePath).catch(() => null);
          if (rechecked !== null && rechecked.isFile() && rechecked.size > 0) {
            touchLazily(cachePath);
            return { path: cachePath, size: rechecked.size, contentType, etag };
          }

          await NodeFSP.mkdir(input.cacheDir, { recursive: true });
          const randomId = NodeCrypto.randomBytes(8).toString("hex");
          tempOutputPath = NodePath.join(
            input.cacheDir,
            `.tmp.${process.pid}.${randomId}.${extension}`,
          );

          let encodeInputPath: string;
          if (input.source.kind === "file") {
            encodeInputPath = input.source.path;
          } else {
            const inputExt = MIME_TO_INPUT_EXTENSION[resolvedMimeType] ?? "bin";
            tempInputPath = NodePath.join(
              input.cacheDir,
              `.tmp.in.${process.pid}.${randomId}.${inputExt}`,
            );
            await NodeFSP.writeFile(tempInputPath, input.source.bytes);
            encodeInputPath = tempInputPath;
          }

          const encodeInput: ImageProxyEncodeInput = {
            inputPath: encodeInputPath,
            outputPath: tempOutputPath,
            bucketWidth: input.width,
            targetFormat,
            needsResize,
            timeoutMs,
          };
          const encoded = customEncoder
            ? await customEncoder(encodeInput)
            : await defaultEncodeImage(encodeInput, input.platform ?? defaultPlatform);
          if (!encoded) {
            recordFailed(flightKey);
            return null;
          }

          const outputStat = await NodeFSP.stat(tempOutputPath).catch(() => null);
          if (outputStat === null || !outputStat.isFile() || outputStat.size <= 0) {
            recordFailed(flightKey);
            return null;
          }
          if (outputStat.size >= originalSize) {
            recordSkipped(flightKey);
            return null;
          }

          try {
            await NodeFSP.rename(tempOutputPath, cachePath);
            renamed = true;
          } catch {
            const raced = await NodeFSP.stat(cachePath).catch(() => null);
            if (raced !== null && raced.isFile() && raced.size > 0) {
              return { path: cachePath, size: raced.size, contentType, etag };
            }
            recordFailed(flightKey);
            return null;
          }

          scheduleEviction(input.cacheDir);
          return { path: cachePath, size: outputStat.size, contentType, etag };
        } catch {
          recordFailed(flightKey);
          return null;
        } finally {
          if (!renamed && tempOutputPath !== null) {
            await NodeFSP.unlink(tempOutputPath).catch(() => undefined);
          }
          if (tempInputPath !== null) {
            await NodeFSP.unlink(tempInputPath).catch(() => undefined);
          }
        }
      })
      .finally(() => {
        if (inFlight.get(flightKey) === task) {
          inFlight.delete(flightKey);
        }
      });

    inFlight.set(flightKey, task);
    return task;
  };

  return {
    resolveProxy,
    evictCacheDir,
  };
}

const defaultImageProxyRuntime = createImageProxyRuntime();

function imageProxyCacheDir(baseDir?: string): string {
  return baseDir
    ? NodePath.join(baseDir, "caches", "image-proxies")
    : NodePath.join(NodeOS.tmpdir(), "t3-image-proxies");
}

export const resolveImageProxyFile = Effect.fn("ImageProxy.resolveFile")(function* (input: {
  readonly filePath: string;
  readonly mimeType: string;
  readonly width: ImageProxyWidthBucket;
  readonly file?: OpenMediaFile;
}) {
  const config = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const cacheDir = imageProxyCacheDir(config.baseDir);
  return yield* Effect.tryPromise({
    try: () =>
      defaultImageProxyRuntime.resolveProxy({
        cacheDir,
        source: {
          kind: "file",
          path: input.filePath,
          ...(input.file !== undefined ? { file: input.file } : {}),
        },
        mimeType: input.mimeType,
        width: input.width,
        platform,
      }),
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));
});

export const resolveImageProxyBytes = Effect.fn("ImageProxy.resolveBytes")(function* (input: {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly width: ImageProxyWidthBucket;
}) {
  const config = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const cacheDir = imageProxyCacheDir(config.baseDir);
  return yield* Effect.tryPromise({
    try: () =>
      defaultImageProxyRuntime.resolveProxy({
        cacheDir,
        source: { kind: "bytes", bytes: input.bytes },
        mimeType: input.mimeType,
        width: input.width,
        platform,
      }),
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));
});
