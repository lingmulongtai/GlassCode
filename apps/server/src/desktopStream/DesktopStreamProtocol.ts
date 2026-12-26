import {
  DESKTOP_STREAM_FRAME_MAGIC,
  type DesktopCaptureSource,
  type DesktopCaptureSourceKind,
  type DesktopStreamModifiers,
  type DesktopStreamMouseButton,
} from "@t3tools/contracts/desktopStream";

const HELPER_FRAME_HEADER_BYTES = 12;
const WS_FRAME_HEADER_BYTES = 8;
const MAX_FRAME_JPEG_BYTES = 16 * 1024 * 1024;

const DESKTOP_STREAM_DEFAULTS = {
  fps: 15,
  maxDim: 1280,
  quality: 0.72,
} as const;

const DESKTOP_STREAM_LIMITS = {
  minFps: 1,
  maxFps: 30,
  minMaxDim: 320,
  maxMaxDim: 1920,
  minQuality: 0.4,
  maxQuality: 0.9,
  maxSourceIdLength: 128,
  maxTextLength: 1000,
  maxWheelDelta: 10_000,
  maxClickCount: 5,
} as const;

export interface ParsedGcjpFrame {
  readonly width: number;
  readonly height: number;
  readonly jpeg: Uint8Array;
}

export type DesktopStreamConfigureCommand = {
  readonly type: "configure";
  readonly fps?: number;
  readonly maxDim?: number;
  readonly quality?: number;
};

export type DesktopStreamControlCommand =
  | DesktopStreamConfigureCommand
  | {
      readonly type: "mouse";
      readonly action: "move" | "down" | "up";
      readonly button?: DesktopStreamMouseButton;
      readonly x: number;
      readonly y: number;
      readonly clickCount?: number;
      readonly modifiers?: DesktopStreamModifiers;
    }
  | {
      readonly type: "wheel";
      readonly x: number;
      readonly y: number;
      readonly deltaX: number;
      readonly deltaY: number;
      readonly modifiers?: DesktopStreamModifiers;
    }
  | {
      readonly type: "key";
      readonly action: "down" | "up" | "press";
      readonly key: string;
      readonly modifiers?: DesktopStreamModifiers;
    }
  | {
      readonly type: "text";
      readonly text: string;
    }
  | {
      readonly type: "focus";
    };

export type DesktopStreamClientCommand = { readonly type: "ack" } | DesktopStreamControlCommand;

export type HelperStderrEvent =
  | {
      readonly type: "permission_denied";
      readonly permission: "screenRecording" | "accessibility";
      readonly message: string;
    }
  | {
      readonly type: "meta";
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly type: "error";
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly type: "source_closed";
      readonly message: string;
    };

export interface ValidatedStreamQuery {
  readonly kind: DesktopCaptureSourceKind;
  readonly sourceId: string;
  readonly fps: number;
  readonly maxDim: number;
  readonly quality: number;
  readonly interactive: boolean;
}

const ALLOWED_SPECIAL_KEYS: ReadonlySet<string> = new Set([
  "Escape",
  "Tab",
  "Enter",
  "Backspace",
  "Delete",
  "Space",
  " ",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
  "Numpad0",
  "Numpad1",
  "Numpad2",
  "Numpad3",
  "Numpad4",
  "Numpad5",
  "Numpad6",
  "Numpad7",
  "Numpad8",
  "Numpad9",
  "NumpadEnter",
  "NumpadAdd",
  "NumpadSubtract",
  "NumpadMultiply",
  "NumpadDivide",
  "NumpadDecimal",
  "-",
  "=",
  "[",
  "]",
  "\\",
  ";",
  "'",
  ",",
  ".",
  "/",
  "`",
]);

function isAllowedDesktopKey(key: string): boolean {
  if (key.length === 0 || key.length > 32) return false;
  if (ALLOWED_SPECIAL_KEYS.has(key)) return true;
  if (key.length === 1) {
    const code = key.charCodeAt(0);
    return (
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a)
    );
  }
  return false;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isNormalizedCoord = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

const isMouseButton = (value: unknown): value is DesktopStreamMouseButton =>
  value === "left" || value === "middle" || value === "right";

function parseModifiers(raw: unknown): DesktopStreamModifiers | undefined | null {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) return null;
  const out: { shift?: boolean; ctrl?: boolean; alt?: boolean; meta?: boolean } = {};
  for (const key of ["shift", "ctrl", "alt", "meta"] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") return null;
    out[key] = value;
  }
  return out;
}

export function validateDesktopStreamCommand(raw: unknown): DesktopStreamClientCommand | null {
  if (!isRecord(raw) || typeof raw.type !== "string") return null;

  switch (raw.type) {
    case "ack":
      return { type: "ack" };

    case "focus":
      return { type: "focus" };

    case "configure": {
      const next: { type: "configure"; fps?: number; maxDim?: number; quality?: number } = {
        type: "configure",
      };
      let hasField = false;
      if (raw.fps !== undefined) {
        if (typeof raw.fps !== "number" || !Number.isFinite(raw.fps)) return null;
        const fps = Math.round(raw.fps);
        if (fps < DESKTOP_STREAM_LIMITS.minFps || fps > DESKTOP_STREAM_LIMITS.maxFps) return null;
        next.fps = fps;
        hasField = true;
      }
      if (raw.maxDim !== undefined) {
        if (typeof raw.maxDim !== "number" || !Number.isFinite(raw.maxDim)) return null;
        const maxDim = Math.round(raw.maxDim);
        if (maxDim < DESKTOP_STREAM_LIMITS.minMaxDim || maxDim > DESKTOP_STREAM_LIMITS.maxMaxDim) {
          return null;
        }
        next.maxDim = maxDim;
        hasField = true;
      }
      if (raw.quality !== undefined) {
        if (typeof raw.quality !== "number" || !Number.isFinite(raw.quality)) return null;
        if (
          raw.quality < DESKTOP_STREAM_LIMITS.minQuality ||
          raw.quality > DESKTOP_STREAM_LIMITS.maxQuality
        ) {
          return null;
        }
        next.quality = raw.quality;
        hasField = true;
      }
      return hasField ? next : null;
    }

    case "mouse": {
      if (raw.action !== "move" && raw.action !== "down" && raw.action !== "up") return null;
      if (!isNormalizedCoord(raw.x) || !isNormalizedCoord(raw.y)) return null;
      let button: DesktopStreamMouseButton | undefined;
      if (raw.button !== undefined) {
        if (!isMouseButton(raw.button)) return null;
        button = raw.button;
      } else if (raw.action !== "move") {
        button = "left";
      }
      let clickCount: number | undefined;
      if (raw.clickCount !== undefined) {
        if (
          typeof raw.clickCount !== "number" ||
          !Number.isInteger(raw.clickCount) ||
          raw.clickCount < 1 ||
          raw.clickCount > DESKTOP_STREAM_LIMITS.maxClickCount
        ) {
          return null;
        }
        clickCount = raw.clickCount;
      }
      const modifiers = parseModifiers(raw.modifiers);
      if (modifiers === null) return null;
      return {
        type: "mouse",
        action: raw.action,
        x: raw.x,
        y: raw.y,
        ...(button === undefined ? {} : { button }),
        ...(clickCount === undefined ? {} : { clickCount }),
        ...(modifiers === undefined ? {} : { modifiers }),
      };
    }

    case "wheel": {
      if (!isNormalizedCoord(raw.x) || !isNormalizedCoord(raw.y)) return null;
      if (
        typeof raw.deltaX !== "number" ||
        !Number.isFinite(raw.deltaX) ||
        typeof raw.deltaY !== "number" ||
        !Number.isFinite(raw.deltaY)
      ) {
        return null;
      }
      if (
        Math.abs(raw.deltaX) > DESKTOP_STREAM_LIMITS.maxWheelDelta ||
        Math.abs(raw.deltaY) > DESKTOP_STREAM_LIMITS.maxWheelDelta
      ) {
        return null;
      }
      const modifiers = parseModifiers(raw.modifiers);
      if (modifiers === null) return null;
      return {
        type: "wheel",
        x: raw.x,
        y: raw.y,
        deltaX: raw.deltaX,
        deltaY: raw.deltaY,
        ...(modifiers === undefined ? {} : { modifiers }),
      };
    }

    case "key": {
      if (raw.action !== "down" && raw.action !== "up" && raw.action !== "press") return null;
      if (typeof raw.key !== "string" || !isAllowedDesktopKey(raw.key)) return null;
      const modifiers = parseModifiers(raw.modifiers);
      if (modifiers === null) return null;
      return {
        type: "key",
        action: raw.action,
        key: raw.key,
        ...(modifiers === undefined ? {} : { modifiers }),
      };
    }

    case "text": {
      if (
        typeof raw.text !== "string" ||
        raw.text.length === 0 ||
        raw.text.length > DESKTOP_STREAM_LIMITS.maxTextLength ||
        raw.text.includes("\0")
      ) {
        return null;
      }
      return { type: "text", text: raw.text };
    }

    default:
      return null;
  }
}

export function validateStreamQuery(params: URLSearchParams): ValidatedStreamQuery | null {
  const kind = params.get("kind");
  if (kind !== "display" && kind !== "window") return null;

  const sourceId = (params.get("id") ?? "").trim();
  if (sourceId.length === 0 || sourceId.length > DESKTOP_STREAM_LIMITS.maxSourceIdLength) {
    return null;
  }
  // Helper CLI arguments must never accept control characters or option injection prefixes.
  if (sourceId.startsWith("-") || /[\r\n\0]/.test(sourceId)) return null;

  const parseBoundedNumber = (
    name: string,
    fallback: number,
    min: number,
    max: number,
    round: boolean,
  ): number | null => {
    const raw = params.get(name);
    if (raw === null || raw.trim() === "") return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return null;
    const value = round ? Math.round(parsed) : parsed;
    if (value < min || value > max) return null;
    return value;
  };

  const fps = parseBoundedNumber(
    "fps",
    DESKTOP_STREAM_DEFAULTS.fps,
    DESKTOP_STREAM_LIMITS.minFps,
    DESKTOP_STREAM_LIMITS.maxFps,
    true,
  );
  if (fps === null) return null;

  const maxDim = parseBoundedNumber(
    "maxDim",
    DESKTOP_STREAM_DEFAULTS.maxDim,
    DESKTOP_STREAM_LIMITS.minMaxDim,
    DESKTOP_STREAM_LIMITS.maxMaxDim,
    true,
  );
  if (maxDim === null) return null;

  const quality = parseBoundedNumber(
    "quality",
    DESKTOP_STREAM_DEFAULTS.quality,
    DESKTOP_STREAM_LIMITS.minQuality,
    DESKTOP_STREAM_LIMITS.maxQuality,
    false,
  );
  if (quality === null) return null;

  return {
    kind,
    sourceId,
    fps,
    maxDim,
    quality,
    interactive: params.get("interactive") !== "false",
  };
}

export function isBlenderSource(source: {
  readonly appName?: string | undefined;
  readonly title?: string | undefined;
  readonly bundleId?: string | undefined;
}): boolean {
  const haystacks = [source.appName, source.title, source.bundleId];
  return haystacks.some(
    (value) => typeof value === "string" && value.toLowerCase().includes("blender"),
  );
}

export function sortDesktopCaptureSources(
  sources: ReadonlyArray<DesktopCaptureSource>,
): ReadonlyArray<DesktopCaptureSource> {
  return sources
    .map((source) => {
      if (source.kind !== "window") return source;
      const isBlender = source.isBlender === true || isBlenderSource(source);
      return isBlender ? { ...source, isBlender: true } : source;
    })
    .toSorted((left, right) => {
      const rank = (source: DesktopCaptureSource): number => {
        if (source.kind === "display") return source.isPrimary ? 0 : 1;
        if (source.isBlender) return 2;
        return 3;
      };
      const rankDelta = rank(left) - rank(right);
      if (rankDelta !== 0) return rankDelta;
      if (left.kind === "display" && right.kind === "display") {
        const indexDelta = (left.displayIndex ?? 0) - (right.displayIndex ?? 0);
        if (indexDelta !== 0) return indexDelta;
      }
      const appDelta = left.appName.localeCompare(right.appName, "en", { sensitivity: "base" });
      if (appDelta !== 0) return appDelta;
      const titleDelta = left.title.localeCompare(right.title, "en", { sensitivity: "base" });
      if (titleDelta !== 0) return titleDelta;
      return left.id.localeCompare(right.id, "en", { numeric: true });
    });
}

/**
 * Streaming parser for helper stdout frames:
 * `[4B BE magic 0x47434A50 "GCJP"][2B BE width][2B BE height][4B BE jpegLen][jpegBytes]`
 */
export class GcjpFrameParser {
  private buffer = new Uint8Array(256 * 1024);
  private length = 0;

  push(chunk: Uint8Array): ParsedGcjpFrame[] {
    if (chunk.byteLength === 0) return [];
    if (this.length + chunk.byteLength > this.buffer.byteLength) {
      let capacity = this.buffer.byteLength;
      while (capacity < this.length + chunk.byteLength) capacity *= 2;
      const grown = new Uint8Array(capacity);
      grown.set(this.buffer.subarray(0, this.length));
      this.buffer = grown;
    }
    this.buffer.set(chunk, this.length);
    this.length += chunk.byteLength;

    const frames: ParsedGcjpFrame[] = [];
    let offset = 0;

    while (this.length - offset >= HELPER_FRAME_HEADER_BYTES) {
      const view = new DataView(
        this.buffer.buffer,
        this.buffer.byteOffset + offset,
        HELPER_FRAME_HEADER_BYTES,
      );
      const magic = view.getUint32(0, false);
      if (magic !== DESKTOP_STREAM_FRAME_MAGIC) {
        offset += 1;
        continue;
      }
      const width = view.getUint16(4, false);
      const height = view.getUint16(6, false);
      const jpegLen = view.getUint32(8, false);
      if (width === 0 || height === 0 || jpegLen === 0 || jpegLen > MAX_FRAME_JPEG_BYTES) {
        offset += 4;
        continue;
      }
      const totalFrameBytes = HELPER_FRAME_HEADER_BYTES + jpegLen;
      if (this.length - offset < totalFrameBytes) break;

      const jpeg = this.buffer.slice(offset + HELPER_FRAME_HEADER_BYTES, offset + totalFrameBytes);
      frames.push({ width, height, jpeg });
      offset += totalFrameBytes;
    }

    if (offset > 0) {
      this.buffer.copyWithin(0, offset, this.length);
      this.length -= offset;
    }
    return frames;
  }

  reset(): void {
    this.length = 0;
  }
}

/** Encodes a binary WebSocket frame: `[4B BE "GCJP"][2B BE width][2B BE height][jpegBytes]`. */
export function encodeWsGcjpFrame(width: number, height: number, jpeg: Uint8Array): Uint8Array {
  const out = new Uint8Array(WS_FRAME_HEADER_BYTES + jpeg.byteLength);
  const view = new DataView(out.buffer, out.byteOffset, WS_FRAME_HEADER_BYTES);
  view.setUint32(0, DESKTOP_STREAM_FRAME_MAGIC, false);
  view.setUint16(4, Math.max(0, Math.min(0xffff, Math.round(width))), false);
  view.setUint16(6, Math.max(0, Math.min(0xffff, Math.round(height))), false);
  out.set(jpeg, WS_FRAME_HEADER_BYTES);
  return out;
}

export function encodeHelperGcjpFrame(width: number, height: number, jpeg: Uint8Array): Uint8Array {
  const out = new Uint8Array(HELPER_FRAME_HEADER_BYTES + jpeg.byteLength);
  const view = new DataView(out.buffer, out.byteOffset, HELPER_FRAME_HEADER_BYTES);
  view.setUint32(0, DESKTOP_STREAM_FRAME_MAGIC, false);
  view.setUint16(4, Math.max(0, Math.min(0xffff, Math.round(width))), false);
  view.setUint16(6, Math.max(0, Math.min(0xffff, Math.round(height))), false);
  view.setUint32(8, jpeg.byteLength, false);
  out.set(jpeg, HELPER_FRAME_HEADER_BYTES);
  return out;
}

export function encodeJsonLine(payload: unknown): string {
  return `${JSON.stringify(payload)}\n`;
}

export function encodeWsServerMessage(
  message:
    | {
        readonly type: "meta";
        readonly sourceId: string;
        readonly kind: DesktopCaptureSourceKind;
        readonly width: number;
        readonly height: number;
        readonly canOperate: boolean;
      }
    | {
        readonly type: "error";
        readonly code: string;
        readonly message: string;
      },
): string {
  return JSON.stringify(message);
}

export function parseHelperStderrLine(line: string): HelperStderrEvent | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.type !== "string") return null;

  switch (parsed.type) {
    case "permission_denied":
      if (parsed.permission !== "screenRecording" && parsed.permission !== "accessibility") {
        return null;
      }
      return {
        type: "permission_denied",
        permission: parsed.permission,
        message:
          typeof parsed.message === "string" && parsed.message.length > 0
            ? parsed.message
            : parsed.permission === "accessibility"
              ? "Accessibility permission is required for remote input control."
              : "Screen Recording permission is required to capture the desktop.",
      };

    case "meta":
      if (
        typeof parsed.width === "number" &&
        Number.isFinite(parsed.width) &&
        parsed.width > 0 &&
        typeof parsed.height === "number" &&
        Number.isFinite(parsed.height) &&
        parsed.height > 0
      ) {
        return {
          type: "meta",
          width: Math.round(parsed.width),
          height: Math.round(parsed.height),
        };
      }
      return null;

    case "error":
      if (typeof parsed.code === "string" && typeof parsed.message === "string") {
        return {
          type: "error",
          code: parsed.code,
          message: parsed.message,
        };
      }
      return null;

    case "source_closed":
      return {
        type: "source_closed",
        message:
          typeof parsed.message === "string" && parsed.message.length > 0
            ? parsed.message
            : "The captured window or display is no longer available.",
      };

    default:
      return null;
  }
}
