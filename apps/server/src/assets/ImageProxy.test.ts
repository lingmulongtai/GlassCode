// oxlint-disable effecttsgo/node-builtin-import -- Tests construct real PNG/WebP fixtures and inspect disk cache files.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import { HttpRouter } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { layerAssetRoute } from "../http.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as T3ProjectFileLoader from "../project/T3ProjectFileLoader.ts";
import * as BuiltInDrivers from "../sourceControl/builtInDrivers.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { issueAssetUrl } from "./AssetAccess.ts";
import * as AssetSigner from "./AssetSigner.ts";
import {
  bucketImageProxyWidth,
  chooseProxyTargetFormat,
  createImageProxyRuntime,
  IMAGE_PROXY_MIN_BYTES,
  isProxyableRasterMimeType,
  parseImageProxyRequest,
  pngHasTransparency,
  pngHasTransparencyAsync,
} from "./ImageProxy.ts";
import * as NativeAppIconResolver from "./NativeAppIconResolver.ts";
import * as WorkspacePreviewRevisions from "./WorkspacePreviewRevisions.ts";

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Builds a valid noisy PNG large enough to exceed proxy thresholds and compress well as JPEG. */
function makeNoisyPng(options: {
  readonly width: number;
  readonly height: number;
  readonly colorType?: 0 | 2 | 3 | 4 | 6;
  readonly withTrns?: boolean;
  readonly opaqueAlpha?: boolean;
  readonly transparentPixel?: { readonly x: number; readonly y: number; readonly alpha: number };
  readonly filterType?: 0 | 1 | 2 | 3 | 4;
  readonly splitIdatChunks?: number;
  readonly interlaceMethod?: 0 | 1;
}): Uint8Array {
  const colorType = options.colorType ?? 2;
  const filterType = options.filterType ?? 0;
  const { width, height } = options;
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[12] = options.interlaceMethod ?? 0;

  const bpp =
    colorType === 0 || colorType === 3 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : 4;
  const stride = width * bpp;
  const rawPixels = new Uint8Array(stride * height);
  let seed = 0x12345678;
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    for (let x = 0; x < width; x += 1) {
      // Smooth low-frequency blocks + mild noise so JPEG shrinks dramatically while PNG stays large.
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const noise = (seed >>> 24) & 0x1f;
      const baseR = ((x * 255) / Math.max(1, width)) | 0;
      const baseG = ((y * 255) / Math.max(1, height)) | 0;
      const baseB = (((x + y) * 127) / Math.max(1, width + height)) | 0;
      const px = rowStart + x * bpp;
      const pixelAlpha =
        options.transparentPixel !== undefined &&
        options.transparentPixel.x === x &&
        options.transparentPixel.y === y
          ? options.transparentPixel.alpha
          : options.opaqueAlpha
            ? 255
            : colorType === 4
              ? 200
              : (x + y) % 2 === 0
                ? 180
                : 255;
      if (bpp === 1) {
        rawPixels[px] = (baseR + noise) & 0xff;
      } else if (bpp === 2) {
        rawPixels[px] = (baseR + noise) & 0xff;
        rawPixels[px + 1] = pixelAlpha;
      } else if (bpp === 3) {
        rawPixels[px] = Math.min(255, baseR + noise);
        rawPixels[px + 1] = Math.min(255, baseG + noise);
        rawPixels[px + 2] = Math.min(255, baseB + noise);
      } else {
        rawPixels[px] = Math.min(255, baseR + noise);
        rawPixels[px + 1] = Math.min(255, baseG + noise);
        rawPixels[px + 2] = Math.min(255, baseB + noise);
        rawPixels[px + 3] = pixelAlpha;
      }
    }
  }

  const rowBytes = 1 + stride;
  const filtered = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    const outRowStart = y * rowBytes;
    const inRowStart = y * stride;
    const prevRowStart = (y - 1) * stride;
    filtered[outRowStart] = filterType;
    for (let i = 0; i < stride; i += 1) {
      const cur = rawPixels[inRowStart + i]!;
      const left = i >= bpp ? rawPixels[inRowStart + i - bpp]! : 0;
      const up = y > 0 ? rawPixels[prevRowStart + i]! : 0;
      const upLeft = y > 0 && i >= bpp ? rawPixels[prevRowStart + i - bpp]! : 0;
      if (filterType === 0) {
        filtered[outRowStart + 1 + i] = cur;
      } else if (filterType === 1) {
        filtered[outRowStart + 1 + i] = (cur - left) & 0xff;
      } else if (filterType === 2) {
        filtered[outRowStart + 1 + i] = (cur - up) & 0xff;
      } else if (filterType === 3) {
        filtered[outRowStart + 1 + i] = (cur - ((left + up) >>> 1)) & 0xff;
      } else {
        filtered[outRowStart + 1 + i] = (cur - paeth(left, up, upLeft)) & 0xff;
      }
    }
  }

  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks: Array<Uint8Array> = [signature, pngChunk("IHDR", ihdr)];
  if (colorType === 3) {
    const plte = new Uint8Array(256 * 3);
    for (let i = 0; i < 256; i += 1) {
      plte[i * 3] = i;
      plte[i * 3 + 1] = 255 - i;
      plte[i * 3 + 2] = (i * 3) & 0xff;
    }
    chunks.push(pngChunk("PLTE", plte));
  }
  if (options.withTrns) {
    chunks.push(
      pngChunk(
        "tRNS",
        colorType === 2 ? new Uint8Array([0, 0, 0, 0, 0, 0]) : new Uint8Array([0, 0]),
      ),
    );
  }
  const compressed = NodeZlib.deflateSync(filtered, { level: 1 });
  const parts = Math.max(1, options.splitIdatChunks ?? 1);
  if (parts === 1) {
    chunks.push(pngChunk("IDAT", compressed));
  } else {
    const chunkSize = Math.max(1, Math.ceil(compressed.byteLength / parts));
    for (let pos = 0; pos < compressed.byteLength; pos += chunkSize) {
      chunks.push(
        pngChunk(
          "IDAT",
          compressed.subarray(pos, Math.min(compressed.byteLength, pos + chunkSize)),
        ),
      );
    }
  }
  chunks.push(pngChunk("IEND", new Uint8Array(0)));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

describe("ImageProxy helpers", () => {
  it("parses and buckets proxy requests cleanly", () => {
    expect(bucketImageProxyWidth(120)).toBe(360);
    expect(bucketImageProxyWidth(420)).toBe(360);
    expect(bucketImageProxyWidth(421)).toBe(720);
    expect(bucketImageProxyWidth(720)).toBe(720);
    expect(bucketImageProxyWidth(860)).toBe(720);
    expect(bucketImageProxyWidth(861)).toBe(1200);
    expect(bucketImageProxyWidth(2400)).toBe(1200);

    expect(parseImageProxyRequest(new URLSearchParams("proxy=1&w=360"))).toEqual({ width: 360 });
    expect(parseImageProxyRequest(new URLSearchParams("proxy=1&w=720"))).toEqual({ width: 720 });
    expect(parseImageProxyRequest(new URLSearchParams("proxy=1&w=1080"))).toEqual({ width: 1200 });

    expect(parseImageProxyRequest(new URLSearchParams(""))).toBeNull();
    expect(parseImageProxyRequest(new URLSearchParams("proxy=0&w=720"))).toBeNull();
    expect(parseImageProxyRequest(new URLSearchParams("proxy=1"))).toBeNull();
    expect(parseImageProxyRequest(new URLSearchParams("proxy=1&w=0"))).toBeNull();
    expect(parseImageProxyRequest(new URLSearchParams("proxy=1&w=-100"))).toBeNull();
    expect(parseImageProxyRequest(new URLSearchParams("proxy=1&w=abc"))).toBeNull();
  });

  it("allows only static raster MIME types", () => {
    for (const mime of [
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/heic",
      "image/heif",
      "image/bmp",
      "image/tiff",
    ]) {
      expect(isProxyableRasterMimeType(mime)).toBe(true);
    }
    for (const mime of [
      "image/svg+xml",
      "image/gif",
      "video/mp4",
      "application/pdf",
      "text/html",
    ]) {
      expect(isProxyableRasterMimeType(mime)).toBe(false);
    }
  });

  it("chooses JPEG for opaque PNG/WebP and PNG when alpha or palette transparency is present", () => {
    expect(
      chooseProxyTargetFormat("image/png", makeNoisyPng({ width: 8, height: 8, colorType: 2 })),
    ).toBe("jpeg");
    expect(
      chooseProxyTargetFormat("image/png", makeNoisyPng({ width: 8, height: 8, colorType: 0 })),
    ).toBe("jpeg");
    expect(
      chooseProxyTargetFormat(
        "image/png",
        makeNoisyPng({ width: 8, height: 8, colorType: 2, withTrns: true }),
      ),
    ).toBe("png");
    expect(
      chooseProxyTargetFormat("image/png", makeNoisyPng({ width: 8, height: 8, colorType: 3 })),
    ).toBe("jpeg");
    expect(
      chooseProxyTargetFormat(
        "image/png",
        makeNoisyPng({ width: 8, height: 8, colorType: 3, withTrns: true }),
      ),
    ).toBe("png");
    expect(
      chooseProxyTargetFormat(
        "image/png",
        makeNoisyPng({ width: 8, height: 8, colorType: 4, opaqueAlpha: true }),
      ),
    ).toBe("jpeg");
    expect(
      chooseProxyTargetFormat("image/png", makeNoisyPng({ width: 8, height: 8, colorType: 4 })),
    ).toBe("png");
    expect(
      chooseProxyTargetFormat(
        "image/png",
        makeNoisyPng({ width: 8, height: 8, colorType: 6, opaqueAlpha: true }),
      ),
    ).toBe("jpeg");
    expect(
      chooseProxyTargetFormat("image/png", makeNoisyPng({ width: 8, height: 8, colorType: 6 })),
    ).toBe("png");

    const webpAlpha = new Uint8Array(30);
    webpAlpha.set([
      0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58,
    ]);
    webpAlpha[20] = 0x10;
    expect(chooseProxyTargetFormat("image/webp", webpAlpha)).toBe("png");
    webpAlpha[20] = 0x00;
    expect(chooseProxyTargetFormat("image/webp", webpAlpha)).toBe("jpeg");

    expect(chooseProxyTargetFormat("image/jpeg", new Uint8Array(0))).toBe("jpeg");
    expect(chooseProxyTargetFormat("image/heic", new Uint8Array(0))).toBe("jpeg");
  });

  it("accurately inspects PNG alpha across all scanline filters, multi-IDAT, and corrupt inputs (sync & streaming async)", async () => {
    for (const filterType of [0, 1, 2, 3, 4] as const) {
      const opaqueRgba = makeNoisyPng({
        width: 16,
        height: 12,
        colorType: 6,
        opaqueAlpha: true,
        filterType,
        splitIdatChunks: 3,
      });
      expect(pngHasTransparency(opaqueRgba)).toBe(false);
      expect(await pngHasTransparencyAsync(opaqueRgba)).toBe(false);
      expect(chooseProxyTargetFormat("image/png", opaqueRgba)).toBe("jpeg");

      const singleSemiTransparent = makeNoisyPng({
        width: 16,
        height: 12,
        colorType: 6,
        opaqueAlpha: true,
        transparentPixel: { x: 15, y: 11, alpha: 254 },
        filterType,
      });
      expect(pngHasTransparency(singleSemiTransparent)).toBe(true);
      expect(await pngHasTransparencyAsync(singleSemiTransparent)).toBe(true);
      expect(chooseProxyTargetFormat("image/png", singleSemiTransparent)).toBe("png");

      const singleFullyTransparent = makeNoisyPng({
        width: 16,
        height: 12,
        colorType: 6,
        opaqueAlpha: true,
        transparentPixel: { x: 0, y: 0, alpha: 0 },
        filterType,
      });
      expect(pngHasTransparency(singleFullyTransparent)).toBe(true);
      expect(await pngHasTransparencyAsync(singleFullyTransparent)).toBe(true);
    }

    // Large multi-chunk streaming PNG spanning multiple 16 KB inflate output buffers (row-boundary splits).
    const largeOpaqueRgba = makeNoisyPng({
      width: 257,
      height: 120,
      colorType: 6,
      opaqueAlpha: true,
      filterType: 4,
      splitIdatChunks: 7,
    });
    expect(await pngHasTransparencyAsync(largeOpaqueRgba)).toBe(false);

    const largeEarlyTransparent = makeNoisyPng({
      width: 257,
      height: 120,
      colorType: 6,
      opaqueAlpha: true,
      transparentPixel: { x: 2, y: 1, alpha: 128 },
      filterType: 4,
      splitIdatChunks: 7,
    });
    expect(await pngHasTransparencyAsync(largeEarlyTransparent)).toBe(true);

    // Palette PNG without tRNS is opaque; with tRNS is transparent.
    const paletteOpaque = makeNoisyPng({ width: 8, height: 8, colorType: 3 });
    const paletteTrns = makeNoisyPng({ width: 8, height: 8, colorType: 3, withTrns: true });
    expect(pngHasTransparency(paletteOpaque)).toBe(false);
    expect(await pngHasTransparencyAsync(paletteOpaque)).toBe(false);
    expect(pngHasTransparency(paletteTrns)).toBe(true);
    expect(await pngHasTransparencyAsync(paletteTrns)).toBe(true);

    // Interlaced (Adam7), oversized (>12M px / >48 MB), truncated, and corrupt zlib PNGs fall back safely to true.
    const interlaced = makeNoisyPng({
      width: 8,
      height: 8,
      colorType: 6,
      opaqueAlpha: true,
      interlaceMethod: 1,
    });
    expect(pngHasTransparency(interlaced)).toBe(true);
    expect(await pngHasTransparencyAsync(interlaced)).toBe(true);
    const valid = makeNoisyPng({ width: 8, height: 8, colorType: 6, opaqueAlpha: true });
    expect(pngHasTransparency(valid.subarray(0, 40))).toBe(true);
    expect(await pngHasTransparencyAsync(valid.subarray(0, 40))).toBe(true);
    expect(pngHasTransparency(new Uint8Array([0, 1, 2, 3]))).toBe(true);
    expect(await pngHasTransparencyAsync(new Uint8Array([0, 1, 2, 3]))).toBe(true);

    // Oversized IHDR dimensions (4000x3500 = 14M > 12M cap / >48 MB) must bail without attempting inflate.
    const oversized = new Uint8Array(valid);
    const oversizedView = new DataView(oversized.buffer);
    oversizedView.setUint32(16, 4000);
    oversizedView.setUint32(20, 3500);
    expect(pngHasTransparency(oversized)).toBe(true);
    expect(await pngHasTransparencyAsync(oversized)).toBe(true);

    // Corrupt zlib payload inside IDAT must return true without throwing.
    const corrupt = new Uint8Array(valid);
    const idatStart = 8 + 25;
    corrupt[idatStart + 8] = 0xff;
    corrupt[idatStart + 9] = 0xff;
    expect(pngHasTransparency(corrupt)).toBe(true);
    expect(await pngHasTransparencyAsync(corrupt)).toBe(true);
  });
});

describe("ImageProxy runtime", () => {
  it("deduplicates in-flight transcodes, enforces concurrency cap, and caches hits on disk", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join("/tmp", "t3-img-proxy-runtime-"));
    try {
      const cacheDir = NodePath.join(dir, "cache");
      const pngBytes = makeNoisyPng({ width: 1200, height: 900, colorType: 2 });
      expect(pngBytes.byteLength).toBeGreaterThan(IMAGE_PROXY_MIN_BYTES);

      const files = await Promise.all(
        Array.from({ length: 10 }, async (_, index) => {
          const filePath = NodePath.join(dir, `img-${index}.png`);
          await NodeFSP.writeFile(filePath, pngBytes);
          return filePath;
        }),
      );

      let active = 0;
      let peakActive = 0;
      let encodeCalls = 0;
      let gateResolvers: Array<() => void> = [];
      let releaseThreshold = 1;
      const runtime = createImageProxyRuntime({
        maxConcurrency: 4,
        encoder: async ({ outputPath }) => {
          encodeCalls += 1;
          active += 1;
          peakActive = Math.max(peakActive, active);
          await new Promise<void>((resolve) => {
            gateResolvers.push(resolve);
            if (gateResolvers.length >= releaseThreshold) {
              const ready = gateResolvers.splice(0);
              for (const release of ready) release();
            }
          });
          await NodeFSP.writeFile(outputPath, new Uint8Array(1024).fill(0xff));
          active -= 1;
          return true;
        },
      });

      // 8 simultaneous requests for the exact same file share 1 transcode.
      releaseThreshold = 1;
      const deduped = await Promise.all(
        Array.from({ length: 8 }, () =>
          runtime.resolveProxy({
            cacheDir,
            source: { kind: "file", path: files[0]! },
            mimeType: "image/png",
            width: 720,
          }),
        ),
      );
      expect(encodeCalls).toBe(1);
      expect(deduped.every((item) => item !== null && item.etag === deduped[0]!.etag)).toBe(true);

      // Subsequent request hits disk cache with 0 additional transcodes.
      const cached = await runtime.resolveProxy({
        cacheDir,
        source: { kind: "file", path: files[0]! },
        mimeType: "image/png",
        width: 720,
      });
      expect(encodeCalls).toBe(1);
      expect(cached?.path).toBe(deduped[0]!.path);

      // 8 distinct files concurrently fill all 4 slots without exceeding maxConcurrency = 4.
      peakActive = 0;
      releaseThreshold = 4;
      const distinct = await Promise.all(
        files.slice(1, 9).map((filePath) =>
          runtime.resolveProxy({
            cacheDir,
            source: { kind: "file", path: filePath },
            mimeType: "image/png",
            width: 720,
          }),
        ),
      );
      expect(distinct.every((item) => item !== null)).toBe(true);
      expect(peakActive).toBe(4);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("falls back to null when encoder fails, output is larger than source, or file is already small", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join("/tmp", "t3-img-proxy-fallback-"));
    try {
      const cacheDir = NodePath.join(dir, "cache");
      const largePng = makeNoisyPng({ width: 1200, height: 900, colorType: 2 });
      const largePath = NodePath.join(dir, "large.png");
      await NodeFSP.writeFile(largePath, largePng);

      const smallPath = NodePath.join(dir, "small.png");
      await NodeFSP.writeFile(smallPath, makeNoisyPng({ width: 64, height: 64, colorType: 2 }));

      const failingRuntime = createImageProxyRuntime({
        encoder: async () => false,
      });
      expect(
        await failingRuntime.resolveProxy({
          cacheDir,
          source: { kind: "file", path: largePath },
          mimeType: "image/png",
          width: 720,
        }),
      ).toBeNull();
      expect(
        await failingRuntime.resolveProxy({
          cacheDir,
          source: { kind: "file", path: smallPath },
          mimeType: "image/png",
          width: 720,
        }),
      ).toBeNull();

      let bloatedCalls = 0;
      const bloatedRuntime = createImageProxyRuntime({
        encoder: async ({ outputPath }) => {
          bloatedCalls += 1;
          await NodeFSP.writeFile(outputPath, new Uint8Array(largePng.byteLength + 512));
          return true;
        },
      });
      expect(
        await bloatedRuntime.resolveProxy({
          cacheDir,
          source: { kind: "file", path: largePath },
          mimeType: "image/png",
          width: 720,
        }),
      ).toBeNull();
      // Second call short-circuits via skipped cache without re-running encoder.
      expect(
        await bloatedRuntime.resolveProxy({
          cacheDir,
          source: { kind: "file", path: largePath },
          mimeType: "image/png",
          width: 720,
        }),
      ).toBeNull();
      expect(bloatedCalls).toBe(1);
      // No leftover .tmp files remain in cacheDir.
      const entries = await NodeFSP.readdir(cacheDir).catch(() => []);
      expect(entries).toEqual([]);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("evicts least-recently-modified cache entries when exceeding maxCacheBytes", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join("/tmp", "t3-img-proxy-lru-"));
    try {
      const cacheDir = NodePath.join(dir, "cache");
      await NodeFSP.mkdir(cacheDir, { recursive: true });
      const oldFile = NodePath.join(cacheDir, "old.jpg");
      const midFile = NodePath.join(cacheDir, "mid.jpg");
      const newFile = NodePath.join(cacheDir, "new.jpg");
      await NodeFSP.writeFile(oldFile, new Uint8Array(4000));
      await NodeFSP.writeFile(midFile, new Uint8Array(4000));
      await NodeFSP.writeFile(newFile, new Uint8Array(4000));
      await NodeFSP.utimes(oldFile, 1_000, 1_000);
      await NodeFSP.utimes(midFile, 2_000, 2_000);
      await NodeFSP.utimes(newFile, 3_000, 3_000);

      const runtime = createImageProxyRuntime({ maxCacheBytes: 10_000 });
      await runtime.evictCacheDir(cacheDir);

      expect(NodeFS.existsSync(oldFile)).toBe(false);
      expect(NodeFS.existsSync(midFile)).toBe(true);
      expect(NodeFS.existsSync(newFile)).toBe(true);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });

  it("encodes real opaque PNGs to resized JPEG and preserves alpha PNGs with native encoder", async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join("/tmp", "t3-img-proxy-native-"));
    try {
      const cacheDir = NodePath.join(dir, "cache");
      const runtime = createImageProxyRuntime();

      const opaquePng = makeNoisyPng({ width: 1200, height: 900, colorType: 2 });
      const opaquePath = NodePath.join(dir, "opaque.png");
      await NodeFSP.writeFile(opaquePath, opaquePng);

      const jpegArtifact = await runtime.resolveProxy({
        cacheDir,
        source: { kind: "file", path: opaquePath },
        mimeType: "image/png",
        width: 720,
      });
      expect(jpegArtifact).not.toBeNull();
      expect(jpegArtifact!.contentType).toBe("image/jpeg");
      expect(jpegArtifact!.size).toBeLessThan(opaquePng.byteLength);
      const jpegBytes = await NodeFSP.readFile(jpegArtifact!.path);
      const jpegDims = readImageDimensions(jpegBytes);
      expect(jpegDims).not.toBeNull();
      expect(Math.max(jpegDims!.width, jpegDims!.height)).toBeLessThanOrEqual(720);

      // Small-dimension but >180KB opaque PNG must NOT be upscaled above its source dimensions.
      const smallDimPng = makeNoisyPng({ width: 320, height: 240, colorType: 2 });
      expect(smallDimPng.byteLength).toBeGreaterThan(180 * 1024);
      const smallDimPath = NodePath.join(dir, "small-dim.png");
      await NodeFSP.writeFile(smallDimPath, smallDimPng);
      const noUpscale = await runtime.resolveProxy({
        cacheDir,
        source: { kind: "file", path: smallDimPath },
        mimeType: "image/png",
        width: 720,
      });
      expect(noUpscale).not.toBeNull();
      const noUpscaleDims = readImageDimensions(await NodeFSP.readFile(noUpscale!.path));
      expect(noUpscaleDims).toEqual({ width: 320, height: 240 });

      // Opaque RGBA (colorType 6 with all alpha=255, common in AI/screenshot PNGs) encodes as JPEG.
      const opaqueRgbaPng = makeNoisyPng({
        width: 1200,
        height: 900,
        colorType: 6,
        opaqueAlpha: true,
        filterType: 4,
      });
      const opaqueRgbaPath = NodePath.join(dir, "opaque-rgba.png");
      await NodeFSP.writeFile(opaqueRgbaPath, opaqueRgbaPng);
      const opaqueRgbaArtifact = await runtime.resolveProxy({
        cacheDir,
        source: { kind: "file", path: opaqueRgbaPath },
        mimeType: "image/png",
        width: 720,
      });
      expect(opaqueRgbaArtifact).not.toBeNull();
      expect(opaqueRgbaArtifact!.contentType).toBe("image/jpeg");
      expect(opaqueRgbaArtifact!.size).toBeLessThan(opaqueRgbaPng.byteLength / 4);

      // Alpha PNG stays PNG with alpha channel preserved.
      const alphaPng = makeNoisyPng({ width: 1200, height: 900, colorType: 6 });
      const alphaPath = NodePath.join(dir, "alpha.png");
      await NodeFSP.writeFile(alphaPath, alphaPng);
      const pngArtifact = await runtime.resolveProxy({
        cacheDir,
        source: { kind: "file", path: alphaPath },
        mimeType: "image/png",
        width: 360,
      });
      expect(pngArtifact).not.toBeNull();
      expect(pngArtifact!.contentType).toBe("image/png");
      expect(pngArtifact!.size).toBeLessThan(alphaPng.byteLength);
      const resizedAlphaBytes = await NodeFSP.readFile(pngArtifact!.path);
      const alphaDims = readImageDimensions(resizedAlphaBytes);
      expect(alphaDims).not.toBeNull();
      expect(Math.max(alphaDims!.width, alphaDims!.height)).toBeLessThanOrEqual(360);
      // IHDR colorType byte[25] must still carry alpha (6).
      expect(resizedAlphaBytes[25]).toBe(6);
    } finally {
      await NodeFSP.rm(dir, { recursive: true, force: true });
    }
  });
});

const largeToolOutputPng = makeNoisyPng({ width: 1200, height: 900, colorType: 2 });
const toolImageItem = {
  id: TurnItemId.make("tool-proxy-screenshot"),
  type: "dynamic_tool" as const,
  threadId: ThreadId.make("thread-proxy-1"),
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed" as const,
  title: null,
  toolName: "mcp__t3-code__device_screenshot",
  input: { deviceId: "phone" },
  output: {
    content: [
      {
        type: "image",
        source: {
          type: "base64",
          media_type: "image/png",
          data: Buffer.from(largeToolOutputPng).toString("base64"),
        },
      },
    ],
  },
  startedAt: DateTime.makeUnsafe("2026-10-05T00:00:00.000Z"),
  completedAt: DateTime.makeUnsafe("2026-10-05T00:00:01.000Z"),
  updatedAt: DateTime.makeUnsafe("2026-10-05T00:00:01.000Z"),
};

const codexInstanceId = ProviderInstanceId.make("codex");
const stubCodexAdapter = {
  instanceId: codexInstanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for image proxy route tests"),
} satisfies ProviderAdapter.ProviderAdapter["Service"];

const layerOrchestrator = Layer.effectDiscard(
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("image-proxy:create-thread"),
      threadId: toolImageItem.threadId,
      projectId: ProjectId.make("project:image-proxy"),
      title: "Image Proxy",
      modelSelection: { instanceId: codexInstanceId, model: "gpt-5.1-codex" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    const eventSink = yield* EventSink.EventSinkV2;
    yield* eventSink.write({
      events: [
        {
          id: EventId.make("event:tool-proxy-screenshot"),
          type: "turn-item.updated",
          threadId: toolImageItem.threadId,
          driver: ProviderDriverKind.make("codex"),
          providerInstanceId: codexInstanceId,
          occurredAt: toolImageItem.startedAt,
          payload: toolImageItem,
        },
      ],
    });
  }),
).pipe(
  Layer.provideMerge(
    ProviderReplayHarness.layerWithRegistry(
      { name: "image-proxy" },
      ProviderAdapterRegistry.layerFromAdapters([stubCodexAdapter]),
      { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const layerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-image-proxy-test-",
});

const layerRouteDeps = Layer.mergeAll(
  TestClock.layer(),
  NodeHttpPlatform.layer,
  Layer.succeed(BuiltInDrivers.SourceControlDrivers, BuiltInDrivers.fromInstances([])),
  Layer.succeed(
    RepositoryIdentityResolver.RepositoryIdentityResolver,
    RepositoryIdentityResolver.RepositoryIdentityResolver.of({
      resolve: () => Effect.succeed(null),
    }),
  ),
  layerConfig,
  WorkspacePaths.layer,
  ProjectFaviconResolver.layer.pipe(
    Layer.provide(WorkspacePaths.layer),
    Layer.provide(T3ProjectFileLoader.layer),
  ),
  NativeAppIconResolver.layer.pipe(Layer.provide(layerConfig)),
  AssetSigner.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer.pipe(Layer.provide(layerConfig))),
  ),
  WorkspacePreviewRevisions.layer,
).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.layer(layerOrchestrator, { excludeTestServices: true })("ImageProxy HTTP route", (it) => {
  it.effect(
    "serves proxied raster files and byte assets with ETag/304/HEAD and bypasses Range/SVG",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const shared = yield* Layer.build(
            Layer.mergeAll(
              layerRouteDeps,
              Layer.succeed(Orchestrator.OrchestratorV2, orchestrator),
            ),
          );
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-img-proxy-http-" });
          const pngPath = path.join(dir, "hero.png");
          const svgPath = path.join(dir, "icon.svg");
          const pngBytes = makeNoisyPng({ width: 1200, height: 900, colorType: 2 });
          const svgBytes = new TextEncoder().encode(
            `<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(110_000)}</svg>`,
          );
          yield* fs.writeFile(pngPath, pngBytes);
          yield* fs.writeFile(svgPath, svgBytes);

          const issuedPng = yield* issueAssetUrl({
            resource: {
              _tag: "media-file",
              threadId: toolImageItem.threadId,
              path: pngPath,
            },
          }).pipe(Effect.provide(shared));
          const issuedSvg = yield* issueAssetUrl({
            resource: {
              _tag: "media-file",
              threadId: toolImageItem.threadId,
              path: svgPath,
            },
          }).pipe(Effect.provide(shared));
          const issuedToolBytes = yield* issueAssetUrl({
            resource: {
              _tag: "tool-output-image",
              threadId: toolImageItem.threadId,
              itemId: toolImageItem.id,
              index: 0,
            },
          }).pipe(Effect.provide(shared));

          const { handler, dispose } = HttpRouter.toWebHandler(
            layerAssetRoute.pipe(Layer.provideMerge(Layer.succeedContext(shared))),
            { disableLogger: true },
          );
          yield* Effect.addFinalizer(() => Effect.promise(dispose));

          const proxyUrl = `http://localhost${issuedPng.relativeUrl}?proxy=1&w=720`;
          const proxied = yield* Effect.promise(() => handler(new Request(proxyUrl)));
          expect(proxied.status).toBe(200);
          expect(proxied.headers.get("content-type")).toBe("image/jpeg");
          expect(proxied.headers.get("cache-control")).toBe("private, max-age=3600");
          expect(proxied.headers.get("vary")).toContain("Accept-Encoding");
          const etag = proxied.headers.get("etag");
          expect(etag).toMatch(/^W\/"p-[0-9a-f]{32}"$/);
          const proxiedBody = new Uint8Array(yield* Effect.promise(() => proxied.arrayBuffer()));
          expect(proxiedBody.byteLength).toBeLessThan(pngBytes.byteLength);

          const head = yield* Effect.promise(() =>
            handler(new Request(proxyUrl, { method: "HEAD" })),
          );
          expect(head.status).toBe(200);
          expect(head.headers.get("etag")).toBe(etag);
          expect(head.headers.get("content-length")).toBe(String(proxiedBody.byteLength));
          expect(yield* Effect.promise(() => head.text())).toBe("");

          const notModified = yield* Effect.promise(() =>
            handler(new Request(proxyUrl, { headers: { "if-none-match": etag! } })),
          );
          expect(notModified.status).toBe(304);
          expect(notModified.headers.get("etag")).toBe(etag);
          expect(notModified.headers.get("vary")).toContain("Accept-Encoding");

          // Range request bypasses proxy and serves raw PNG bytes.
          const ranged = yield* Effect.promise(() =>
            handler(new Request(proxyUrl, { headers: { range: "bytes=0-7" } })),
          );
          expect(ranged.status).toBe(206);
          expect(ranged.headers.get("content-type")).toBe("image/png");

          // SVG bypasses proxy and serves original image/svg+xml.
          const svgResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${issuedSvg.relativeUrl}?proxy=1&w=720`)),
          );
          expect(svgResp.status).toBe(200);
          expect(svgResp.headers.get("content-type")).toBe("image/svg+xml");

          // Large byte-backed tool-output-image also proxies cleanly to JPEG.
          const toolResp = yield* Effect.promise(() =>
            handler(new Request(`http://localhost${issuedToolBytes.relativeUrl}?proxy=1&w=360`)),
          );
          expect(toolResp.status).toBe(200);
          expect(toolResp.headers.get("content-type")).toBe("image/jpeg");
          expect(toolResp.headers.get("etag")).toMatch(/^W\/"p-[0-9a-f]{32}"$/);
          const toolBody = new Uint8Array(yield* Effect.promise(() => toolResp.arrayBuffer()));
          expect(toolBody.byteLength).toBeLessThan(largeToolOutputPng.byteLength);
        }),
      ).pipe(Effect.provide(NodeServices.layer)),
  );
});
