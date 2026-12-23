// oxlint-disable effecttsgo/node-builtin-import -- Image proxying invokes native OS encoders (sips/ffmpeg)
// via execFile, inspects open media file descriptors, and maintains an atomic local disk cache.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { readImageDimensions } from "@t3tools/shared/imageDimensions";
import * as Effect from "effect/Effect";

import * as ServerConfig from "../config.ts";
import { mediaFileRevision, type OpenMediaFile } from "./MediaFile.ts";

type ImageProxyWidthBucket = 360 | 720 | 1200;
type ImageProxyFormat = "jpeg" | "png";

export const IMAGE_PROXY_MIN_BYTES = 96 * 1024;
const IMAGE_PROXY_CACHE_VERSION = 2;
const IMAGE_PROXY_SMALL_DIMENSION_MAX_BYTES = 180 * 1024;
const IMAGE_PROXY_CACHE_MAX_BYTES = 200 * 1024 * 1024;
const IMAGE_PROXY_MAX_CONCURRENCY = Math.min(
  8,
  Math.max(
    4,
    typeof NodeOS.availableParallelism === "function"
      ? Math.floor(NodeOS.availableParallelism() * 0.75)
      : 4,
  ),
);
const IMAGE_PROXY_TIMEOUT_MS = 10_000;

const HEADER_READ_BYTES = 64 * 1024;
const PNG_ALPHA_SCAN_MAX_PIXELS = 12_000_000;
const PNG_ALPHA_SCAN_MAX_UNCOMPRESSED_BYTES = 48 * 1024 * 1024;
const PNG_ALPHA_SCAN_MAX_FILE_BYTES = 64 * 1024 * 1024;
const PNG_INFLATE_FEED_SLICE_BYTES = 64 * 1024;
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

function hasPngIhdr(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 33 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a &&
    bytes[8] === 0x00 &&
    bytes[9] === 0x00 &&
    bytes[10] === 0x00 &&
    bytes[11] === 0x0d &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52
  );
}

function classifyPngHeader(bytes: Uint8Array): "opaque" | "transparent" | "scan-full" {
  if (!hasPngIhdr(bytes)) return "transparent";
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  const compressionMethod = bytes[26]!;
  const filterMethod = bytes[27]!;
  const interlaceMethod = bytes[28]!;
  if (width === 0 || height === 0 || compressionMethod !== 0 || filterMethod !== 0) {
    return "transparent";
  }

  if (colorType === 0 || colorType === 2 || colorType === 3) {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const chunkLength = view.getUint32(offset);
      const next = offset + 12 + chunkLength;
      if (chunkLength > 0x7fffffff || next <= offset || next > bytes.length) {
        return "scan-full";
      }
      const c0 = bytes[offset + 4];
      const c1 = bytes[offset + 5];
      const c2 = bytes[offset + 6];
      const c3 = bytes[offset + 7];
      if (c0 === 0x74 && c1 === 0x52 && c2 === 0x4e && c3 === 0x53) {
        return "transparent";
      }
      if (
        (c0 === 0x49 && c1 === 0x44 && c2 === 0x41 && c3 === 0x54) ||
        (c0 === 0x49 && c1 === 0x45 && c2 === 0x4e && c3 === 0x44)
      ) {
        return "opaque";
      }
      offset = next;
    }
    return "scan-full";
  }

  if (colorType === 4 || colorType === 6) {
    const pixelCount = width * height;
    const bpp = colorType === 4 ? 2 : 4;
    const expectedBytes = (1 + width * bpp) * height;
    if (
      interlaceMethod !== 0 ||
      bitDepth !== 8 ||
      !Number.isSafeInteger(pixelCount) ||
      pixelCount <= 0 ||
      pixelCount > PNG_ALPHA_SCAN_MAX_PIXELS ||
      !Number.isSafeInteger(expectedBytes) ||
      expectedBytes <= 0 ||
      expectedBytes > PNG_ALPHA_SCAN_MAX_UNCOMPRESSED_BYTES
    ) {
      return "transparent";
    }
    return "scan-full";
  }

  return "transparent";
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

type PngAlphaScanInspection =
  | { readonly kind: "opaque" }
  | { readonly kind: "transparent" }
  | {
      readonly kind: "scan-alpha";
      readonly width: number;
      readonly height: number;
      readonly bpp: 2 | 4;
      readonly expectedBytes: number;
      readonly idatChunks: ReadonlyArray<Uint8Array>;
    };

function inspectPngForAlphaScan(bytes: Uint8Array): PngAlphaScanInspection {
  if (!hasPngIhdr(bytes)) {
    return { kind: "transparent" };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;
  const compressionMethod = bytes[26]!;
  const filterMethod = bytes[27]!;
  const interlaceMethod = bytes[28]!;
  if (width === 0 || height === 0 || compressionMethod !== 0 || filterMethod !== 0) {
    return { kind: "transparent" };
  }

  if (colorType === 0 || colorType === 2 || colorType === 3) {
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const chunkLength = view.getUint32(offset);
      const next = offset + 12 + chunkLength;
      if (chunkLength > 0x7fffffff || next <= offset || next > bytes.length) {
        return { kind: "transparent" };
      }
      const c0 = bytes[offset + 4];
      const c1 = bytes[offset + 5];
      const c2 = bytes[offset + 6];
      const c3 = bytes[offset + 7];
      if (c0 === 0x74 && c1 === 0x52 && c2 === 0x4e && c3 === 0x53) {
        return { kind: "transparent" };
      }
      if (
        (c0 === 0x49 && c1 === 0x44 && c2 === 0x41 && c3 === 0x54) ||
        (c0 === 0x49 && c1 === 0x45 && c2 === 0x4e && c3 === 0x44)
      ) {
        return { kind: "opaque" };
      }
      offset = next;
    }
    return { kind: "transparent" };
  }

  if (colorType !== 4 && colorType !== 6) {
    return { kind: "transparent" };
  }

  const pixelCount = width * height;
  const bpp: 2 | 4 = colorType === 4 ? 2 : 4;
  const expectedBytes = (1 + width * bpp) * height;
  if (
    interlaceMethod !== 0 ||
    bitDepth !== 8 ||
    !Number.isSafeInteger(pixelCount) ||
    pixelCount <= 0 ||
    pixelCount > PNG_ALPHA_SCAN_MAX_PIXELS ||
    !Number.isSafeInteger(expectedBytes) ||
    expectedBytes <= 0 ||
    expectedBytes > PNG_ALPHA_SCAN_MAX_UNCOMPRESSED_BYTES
  ) {
    return { kind: "transparent" };
  }

  const idatChunks: Array<Uint8Array> = [];
  let sawIend = false;
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const chunkLength = view.getUint32(offset);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLength;
    const next = dataEnd + 4;
    if (chunkLength > 0x7fffffff || next <= offset || next > bytes.length) {
      return { kind: "transparent" };
    }
    const c0 = bytes[offset + 4];
    const c1 = bytes[offset + 5];
    const c2 = bytes[offset + 6];
    const c3 = bytes[offset + 7];
    if (c0 === 0x49 && c1 === 0x44 && c2 === 0x41 && c3 === 0x54) {
      if (chunkLength > 0) {
        idatChunks.push(bytes.subarray(dataStart, dataEnd));
      }
    } else if (c0 === 0x49 && c1 === 0x45 && c2 === 0x4e && c3 === 0x44) {
      sawIend = true;
      break;
    }
    offset = next;
  }
  if (!sawIend || idatChunks.length === 0) {
    return { kind: "transparent" };
  }

  return { kind: "scan-alpha", width, height, bpp, expectedBytes, idatChunks };
}

function createPngRowAlphaScanner(width: number, height: number, bpp: 2 | 4) {
  const stride = width * bpp;
  const rowBytes = 1 + stride;
  const expectedBytes = rowBytes * height;
  let prevRow = new Uint8Array(stride);
  let currRow = new Uint8Array(stride);
  const pendingRow = new Uint8Array(rowBytes);
  let pendingFill = 0;
  let rowsCompleted = 0;
  let totalBytes = 0;

  const unfilterAndCheckRow = (src: Uint8Array, srcOffset: number): "opaque" | "transparent" => {
    const filterType = src[srcOffset]!;
    const pixelStart = srcOffset + 1;

    if (filterType === 0) {
      currRow.set(src.subarray(pixelStart, pixelStart + stride));
    } else if (filterType === 1) {
      for (let i = 0; i < stride; i += 1) {
        const left = i >= bpp ? currRow[i - bpp]! : 0;
        currRow[i] = (src[pixelStart + i]! + left) & 0xff;
      }
    } else if (filterType === 2) {
      for (let i = 0; i < stride; i += 1) {
        currRow[i] = (src[pixelStart + i]! + prevRow[i]!) & 0xff;
      }
    } else if (filterType === 3) {
      for (let i = 0; i < stride; i += 1) {
        const left = i >= bpp ? currRow[i - bpp]! : 0;
        currRow[i] = (src[pixelStart + i]! + ((left + prevRow[i]!) >>> 1)) & 0xff;
      }
    } else if (filterType === 4) {
      for (let i = 0; i < stride; i += 1) {
        const a = i >= bpp ? currRow[i - bpp]! : 0;
        const b = prevRow[i]!;
        const c = i >= bpp ? prevRow[i - bpp]! : 0;
        currRow[i] = (src[pixelStart + i]! + paethPredictor(a, b, c)) & 0xff;
      }
    } else {
      return "transparent";
    }

    for (let i = bpp - 1; i < stride; i += bpp) {
      if (currRow[i] !== 255) {
        return "transparent";
      }
    }

    const swapped = prevRow;
    prevRow = currRow;
    currRow = swapped;
    rowsCompleted += 1;
    return "opaque";
  };

  return {
    push(chunk: Uint8Array): "continue" | "transparent" {
      totalBytes += chunk.byteLength;
      if (totalBytes > expectedBytes) {
        return "transparent";
      }
      let pos = 0;
      const len = chunk.byteLength;
      while (pos < len) {
        if (rowsCompleted >= height) {
          return "transparent";
        }
        if (pendingFill > 0) {
          const take = Math.min(rowBytes - pendingFill, len - pos);
          pendingRow.set(chunk.subarray(pos, pos + take), pendingFill);
          pendingFill += take;
          pos += take;
          if (pendingFill === rowBytes) {
            pendingFill = 0;
            if (unfilterAndCheckRow(pendingRow, 0) === "transparent") {
              return "transparent";
            }
          }
        } else if (len - pos >= rowBytes) {
          if (unfilterAndCheckRow(chunk, pos) === "transparent") {
            return "transparent";
          }
          pos += rowBytes;
        } else {
          pendingRow.set(chunk.subarray(pos, len), 0);
          pendingFill = len - pos;
          pos = len;
        }
      }
      return "continue";
    },
    finish(): boolean {
      return rowsCompleted !== height || pendingFill !== 0 || totalBytes !== expectedBytes;
    },
  };
}

export async function pngHasTransparencyAsync(bytes: Uint8Array): Promise<boolean> {
  const inspection = inspectPngForAlphaScan(bytes);
  if (inspection.kind === "opaque") return false;
  if (inspection.kind === "transparent") return true;

  const scanner = createPngRowAlphaScanner(inspection.width, inspection.height, inspection.bpp);
  const { idatChunks } = inspection;

  return new Promise<boolean>((resolve) => {
    const inflater = NodeZlib.createInflate({ chunkSize: 16 * 1024 });
    let settled = false;
    let chunkIndex = 0;
    let sliceOffset = 0;

    const finish = (transparent: boolean) => {
      if (settled) return;
      settled = true;
      inflater.removeAllListeners("data");
      inflater.removeAllListeners("drain");
      inflater.removeAllListeners("end");
      inflater.removeAllListeners("error");
      inflater.on("error", () => undefined);
      if (!inflater.destroyed) {
        inflater.destroy();
      }
      resolve(transparent);
    };

    const feed = () => {
      try {
        while (!settled && chunkIndex < idatChunks.length) {
          const chunk = idatChunks[chunkIndex]!;
          const end = Math.min(chunk.byteLength, sliceOffset + PNG_INFLATE_FEED_SLICE_BYTES);
          const slice =
            sliceOffset === 0 && end === chunk.byteLength
              ? chunk
              : chunk.subarray(sliceOffset, end);
          sliceOffset = end;
          if (sliceOffset >= chunk.byteLength) {
            chunkIndex += 1;
            sliceOffset = 0;
          }
          if (!inflater.write(slice)) {
            return;
          }
        }
        if (!settled) {
          inflater.end();
        }
      } catch {
        finish(true);
      }
    };

    inflater.on("data", (outChunk: Buffer) => {
      if (settled) return;
      if (scanner.push(outChunk) === "transparent") {
        finish(true);
      }
    });

    inflater.on("drain", () => {
      if (!settled) {
        feed();
      }
    });

    inflater.on("end", () => {
      finish(scanner.finish());
    });

    inflater.on("error", () => {
      finish(true);
    });

    feed();
  });
}

export function pngHasTransparency(bytes: Uint8Array): boolean {
  const inspection = inspectPngForAlphaScan(bytes);
  if (inspection.kind === "opaque") return false;
  if (inspection.kind === "transparent") return true;

  const { idatChunks, expectedBytes, width, height, bpp } = inspection;
  let compressed: Uint8Array;
  if (idatChunks.length === 1) {
    compressed = idatChunks[0]!;
  } else {
    let totalIdatBytes = 0;
    for (const chunk of idatChunks) totalIdatBytes += chunk.byteLength;
    compressed = new Uint8Array(totalIdatBytes);
    let pos = 0;
    for (const chunk of idatChunks) {
      compressed.set(chunk, pos);
      pos += chunk.byteLength;
    }
  }

  let raw: Buffer;
  try {
    raw = NodeZlib.inflateSync(compressed, { maxOutputLength: expectedBytes });
  } catch {
    return true;
  }
  if (raw.byteLength !== expectedBytes) {
    return true;
  }

  const scanner = createPngRowAlphaScanner(width, height, bpp);
  if (scanner.push(raw) === "transparent") {
    return true;
  }
  return scanner.finish();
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

export function chooseProxyTargetFormat(mimeType: string, bytes: Uint8Array): ImageProxyFormat {
  const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized === "image/png") {
    return pngHasTransparency(bytes) ? "png" : "jpeg";
  }
  if (normalized === "image/webp") {
    return webpHasAlpha(bytes) ? "png" : "jpeg";
  }
  return "jpeg";
}

interface ExecFileOutcome {
  readonly ok: boolean;
  readonly code?: string;
}

function execFileResult(
  command: string,
  args: ReadonlyArray<string>,
  timeoutMs: number,
  env?: NodeJS.ProcessEnv,
): Promise<ExecFileOutcome> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      command,
      [...args],
      {
        timeout: timeoutMs,
        maxBuffer: 512 * 1024,
        windowsHide: true,
        ...(env !== undefined ? { env } : {}),
      },
      (error) => {
        if (error === null) {
          resolve({ ok: true });
          return;
        }
        const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
        resolve(code !== undefined ? { ok: false, code } : { ok: false });
      },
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
  const outcome = await execFileResult("/usr/bin/sips", args, input.timeoutMs);
  return outcome.ok;
}

async function encodeWithFfmpeg(input: ImageProxyEncodeInput): Promise<ExecFileOutcome> {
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
  return execFileResult("ffmpeg", args, input.timeoutMs);
}

const WINDOWS_SYSTEM_DRAWING_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Drawing",
  "$inPath = $env:T3_IMG_IN",
  "$outPath = $env:T3_IMG_OUT",
  "$maxSide = [int]$env:T3_IMG_MAX_SIDE",
  "$format = $env:T3_IMG_FORMAT",
  "$needsResize = $env:T3_IMG_RESIZE -eq '1'",
  "$img = [System.Drawing.Image]::FromFile($inPath)",
  "try {",
  "  if ($img.PropertyIdList -contains 274) {",
  "    $prop = $img.GetPropertyItem(274)",
  "    if ($null -ne $prop -and $null -ne $prop.Value -and $prop.Value.Length -ge 2) {",
  "      $orientation = [BitConverter]::ToUInt16($prop.Value, 0)",
  "      $rotateFlip = switch ($orientation) { 2 { [System.Drawing.RotateFlipType]::RotateNoneFlipX } 3 { [System.Drawing.RotateFlipType]::Rotate180FlipNone } 4 { [System.Drawing.RotateFlipType]::Rotate180FlipX } 5 { [System.Drawing.RotateFlipType]::Rotate90FlipX } 6 { [System.Drawing.RotateFlipType]::Rotate90FlipNone } 7 { [System.Drawing.RotateFlipType]::Rotate270FlipX } 8 { [System.Drawing.RotateFlipType]::Rotate270FlipNone } default { $null } }",
  "      if ($null -ne $rotateFlip) { $img.RotateFlip($rotateFlip) }",
  "    }",
  "  }",
  "  $w = $img.Width",
  "  $h = $img.Height",
  "  if ($needsResize -and [Math]::Max($w, $h) -gt $maxSide) {",
  "    $scale = $maxSide / [double][Math]::Max($w, $h)",
  "    $tw = [Math]::Max(1, [int][Math]::Round($w * $scale))",
  "    $th = [Math]::Max(1, [int][Math]::Round($h * $scale))",
  "  } else {",
  "    $tw = $w",
  "    $th = $h",
  "  }",
  "  $pixelFormat = if ($format -eq 'png') { [System.Drawing.Imaging.PixelFormat]::Format32bppArgb } else { [System.Drawing.Imaging.PixelFormat]::Format24bppRgb }",
  "  $bmp = New-Object System.Drawing.Bitmap($tw, $th, $pixelFormat)",
  "  try {",
  "    $g = [System.Drawing.Graphics]::FromImage($bmp)",
  "    try {",
  "      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic",
  "      $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality",
  "      $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality",
  "      $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality",
  "      $g.DrawImage($img, 0, 0, $tw, $th)",
  "    } finally { $g.Dispose() }",
  "    if ($format -eq 'jpeg') {",
  "      $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1",
  "      $encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)",
  "      $encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]82)",
  "      $bmp.Save($outPath, $codec, $encParams)",
  "      $encParams.Dispose()",
  "    } else {",
  "      $bmp.Save($outPath, [System.Drawing.Imaging.ImageFormat]::Png)",
  "    }",
  "  } finally { $bmp.Dispose() }",
  "} finally { $img.Dispose() }",
].join("; ");

async function encodeWithWindowsPowerShell(input: ImageProxyEncodeInput): Promise<boolean> {
  const outcome = await execFileResult(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-Command",
      WINDOWS_SYSTEM_DRAWING_SCRIPT,
    ],
    input.timeoutMs,
    {
      ...process.env,
      T3_IMG_IN: input.inputPath,
      T3_IMG_OUT: input.outputPath,
      T3_IMG_MAX_SIDE: String(input.bucketWidth),
      T3_IMG_FORMAT: input.targetFormat,
      T3_IMG_RESIZE: input.needsResize ? "1" : "0",
    },
  );
  return outcome.ok;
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
  const ffmpegOutcome = await encodeWithFfmpeg(input);
  if (ffmpegOutcome.ok) {
    return true;
  }
  if (platform === "win32" && ffmpegOutcome.code === "ENOENT") {
    await NodeFSP.unlink(input.outputPath).catch(() => undefined);
    return encodeWithWindowsPowerShell(input);
  }
  return false;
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

async function readAllFromFile(
  filePath: string,
  expectedSize: number,
  openFile?: OpenMediaFile,
): Promise<Uint8Array> {
  if (openFile === undefined) {
    return NodeFSP.readFile(filePath);
  }
  const buffer = new Uint8Array(expectedSize);
  let totalRead = 0;
  while (totalRead < expectedSize) {
    const { bytesRead } = await openFile.handle.read(
      buffer,
      totalRead,
      expectedSize - totalRead,
      totalRead,
    );
    if (bytesRead === 0) break;
    totalRead += bytesRead;
  }
  return totalRead === expectedSize ? buffer : buffer.subarray(0, totalRead);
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
    const baseHash = NodeCrypto.createHash("sha256")
      .update(`v${IMAGE_PROXY_CACHE_VERSION}:${fileRevision}:${input.width}`)
      .digest("hex");
    const etag = `W/"p-${baseHash.slice(0, 32)}"`;
    const flightKey = `${input.cacheDir}\0${baseHash}`;
    const canOutputPng = resolvedMimeType === "image/png" || resolvedMimeType === "image/webp";

    const cachePathForFormat = (format: ImageProxyFormat): string =>
      NodePath.join(input.cacheDir, `${baseHash}.${format === "jpeg" ? "jpg" : "png"}`);

    const findCachedArtifact = async (): Promise<ImageProxyArtifact | null> => {
      const jpegPath = cachePathForFormat("jpeg");
      const jpegStat = await NodeFSP.stat(jpegPath).catch(() => null);
      if (jpegStat !== null && jpegStat.isFile() && jpegStat.size > 0) {
        touchLazily(jpegPath);
        return { path: jpegPath, size: jpegStat.size, contentType: "image/jpeg", etag };
      }
      if (canOutputPng) {
        const pngPath = cachePathForFormat("png");
        const pngStat = await NodeFSP.stat(pngPath).catch(() => null);
        if (pngStat !== null && pngStat.isFile() && pngStat.size > 0) {
          touchLazily(pngPath);
          return { path: pngPath, size: pngStat.size, contentType: "image/png", etag };
        }
      }
      return null;
    };

    if (skippedKeys.has(flightKey) || isFailedRecently(flightKey)) {
      return null;
    }

    const cachedArtifact = await findCachedArtifact();
    if (cachedArtifact !== null) {
      return cachedArtifact;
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
          const rechecked = await findCachedArtifact();
          if (rechecked !== null) {
            return rechecked;
          }

          let targetFormat: ImageProxyFormat;
          if (resolvedMimeType === "image/png") {
            const headerClass = classifyPngHeader(headerBytes);
            if (headerClass === "opaque") {
              targetFormat = "jpeg";
            } else if (headerClass === "transparent") {
              targetFormat = "png";
            } else if (input.source.kind === "bytes") {
              targetFormat = (await pngHasTransparencyAsync(input.source.bytes)) ? "png" : "jpeg";
            } else if (originalSize > PNG_ALPHA_SCAN_MAX_FILE_BYTES) {
              targetFormat = "png";
            } else {
              const fullBytes = await readAllFromFile(
                input.source.path,
                originalSize,
                input.source.file,
              );
              targetFormat = (await pngHasTransparencyAsync(fullBytes)) ? "png" : "jpeg";
            }
          } else {
            targetFormat = chooseProxyTargetFormat(resolvedMimeType, headerBytes);
          }

          const contentType = targetFormat === "jpeg" ? "image/jpeg" : "image/png";
          const extension = targetFormat === "jpeg" ? "jpg" : "png";
          const cachePath = cachePathForFormat(targetFormat);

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
