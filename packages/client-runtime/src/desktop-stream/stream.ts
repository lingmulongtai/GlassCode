// @effect-diagnostics globalTimers:off - This browser and WebView transport runs without an Effect runtime.
import type {
  DesktopCaptureSourceKind,
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
} from "@t3tools/contracts/desktopStream";

import { type DeviceHubAccess, withDeviceHubQuery } from "../device/hubAccess.ts";

// Keep magic inline so WebView IIFE bundles do not pull @t3tools/contracts (and Effect Schema) into the browser script.
const DESKTOP_STREAM_FRAME_MAGIC = 0x47434a50;
const GCJP_WS_HEADER_BYTES = 8;

const CLOSE_CODE_PERMISSION_DENIED = 4403;
const CLOSE_CODE_SOURCE_NOT_FOUND = 4404;
const CLOSE_CODE_UNSUPPORTED_PLATFORM = 4501;

const ACK_MESSAGE = JSON.stringify({ type: "ack" });

export type DesktopStreamConnectionState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface DesktopStreamMeta {
  readonly sourceId: string;
  readonly kind: DesktopCaptureSourceKind;
  readonly width: number;
  readonly height: number;
  readonly canOperate: boolean;
}

export interface DesktopStreamClientError {
  readonly code: string;
  readonly message: string;
}

export interface DesktopStreamRawFrame {
  readonly width: number;
  readonly height: number;
  readonly jpeg: ArrayBuffer;
}

export interface DesktopStreamFrame {
  readonly bitmap: ImageBitmap;
  readonly width: number;
  readonly height: number;
}

export interface DesktopStreamMouseInput {
  readonly action: "move" | "down" | "up";
  readonly button?: DesktopStreamMouseButton;
  readonly x: number;
  readonly y: number;
  readonly clickCount?: number;
  readonly modifiers?: DesktopStreamModifiers;
}

export interface DesktopStreamWheelInput {
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly modifiers?: DesktopStreamModifiers;
}

export interface DesktopStreamKeyInput {
  readonly action: "down" | "up" | "press";
  readonly key: string;
  readonly modifiers?: DesktopStreamModifiers;
}

export interface DesktopStreamConfigureInput {
  readonly fps?: number;
  readonly maxDim?: number;
  readonly quality?: number;
}

export interface DesktopStreamClientOptions {
  readonly access: DeviceHubAccess;
  readonly kind: DesktopCaptureSourceKind;
  readonly sourceId: string;
  readonly fps?: number;
  readonly maxDim?: number;
  readonly quality?: number;
  /** Passive viewers disable remote input control even when their token holds operate scope. */
  readonly interactive?: boolean;
  /** Receives decoded ImageBitmaps; the callback owns calling `frame.bitmap.close()` after drawing. */
  readonly onFrame?: (frame: DesktopStreamFrame) => void;
  /** Receives raw JPEG frame bytes synchronously upon WebSocket delivery. */
  readonly onRawFrame?: (frame: DesktopStreamRawFrame) => void;
  readonly onScreen?: (width: number, height: number) => void;
  readonly onState?: (state: DesktopStreamConnectionState) => void;
  readonly onMeta?: (meta: DesktopStreamMeta) => void;
  readonly onError?: (error: DesktopStreamClientError) => void;
  readonly onUnauthorized?: () => void;
}

export interface DesktopStreamClient {
  readonly sendMouse: (input: DesktopStreamMouseInput) => boolean;
  readonly sendWheel: (input: DesktopStreamWheelInput) => boolean;
  readonly sendKey: (input: DesktopStreamKeyInput) => boolean;
  readonly sendText: (text: string) => boolean;
  readonly sendFocus: () => boolean;
  readonly configure: (input: DesktopStreamConfigureInput) => boolean;
  readonly stop: () => void;
}

export function parseGcjpWsFrame(raw: ArrayBuffer): DesktopStreamRawFrame | null {
  if (raw.byteLength <= GCJP_WS_HEADER_BYTES) return null;
  const view = new DataView(raw, 0, GCJP_WS_HEADER_BYTES);
  if (view.getUint32(0, false) !== DESKTOP_STREAM_FRAME_MAGIC) return null;
  const width = view.getUint16(4, false);
  const height = view.getUint16(6, false);
  if (width === 0 || height === 0) return null;
  return {
    width,
    height,
    jpeg: raw.slice(GCJP_WS_HEADER_BYTES),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTerminalErrorCloseCode(code: number): boolean {
  return (
    code === CLOSE_CODE_PERMISSION_DENIED ||
    code === CLOSE_CODE_SOURCE_NOT_FOUND ||
    code === CLOSE_CODE_UNSUPPORTED_PLATFORM
  );
}

export function createDesktopStreamClient(
  options: DesktopStreamClientOptions,
): DesktopStreamClient {
  let activeFps = options.fps;
  let activeMaxDim = options.maxDim;
  let activeQuality = options.quality;
  let stopped = false;
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  let canOperate: boolean | null = options.interactive === false ? false : null;
  let lastWidth = 0;
  let lastHeight = 0;
  let state: DesktopStreamConnectionState = "disconnected";

  // Keep at most one ImageBitmap decode in flight and drop intermediate frames while busy.
  let decoding = false;
  let waitingFrame: DesktopStreamRawFrame | null = null;

  const setState = (next: DesktopStreamConnectionState) => {
    if (state === next) return;
    state = next;
    options.onState?.(next);
  };

  const reportScreen = (width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    if (width === lastWidth && height === lastHeight) return;
    lastWidth = width;
    lastHeight = height;
    options.onScreen?.(width, height);
  };

  const buildUrl = () => {
    const query = new URLSearchParams({
      kind: options.kind,
      id: options.sourceId,
    });
    if (activeFps !== undefined) query.set("fps", String(Math.round(activeFps)));
    if (activeMaxDim !== undefined) query.set("maxDim", String(Math.round(activeMaxDim)));
    if (activeQuality !== undefined) query.set("quality", String(activeQuality));
    if (options.interactive === false) query.set("interactive", "false");
    return withDeviceHubQuery(`${options.access.wsBase}/ws?${query.toString()}`, options.access);
  };

  const decodeBitmap = (frame: DesktopStreamRawFrame) => {
    const onFrame = options.onFrame;
    if (!onFrame || stopped) return;
    decoding = true;
    void createImageBitmap(new Blob([frame.jpeg], { type: "image/jpeg" }))
      .then((bitmap) => {
        if (stopped) {
          bitmap.close();
          return;
        }
        onFrame({ bitmap, width: frame.width, height: frame.height });
      })
      .catch(() => undefined)
      .finally(() => {
        decoding = false;
        const next = waitingFrame;
        waitingFrame = null;
        if (next && !stopped) decodeBitmap(next);
      });
  };

  const enqueueBitmapDecode = (frame: DesktopStreamRawFrame) => {
    if (!options.onFrame || stopped) return;
    if (decoding) {
      waitingFrame = frame;
      return;
    }
    decodeBitmap(frame);
  };

  const connect = () => {
    if (stopped) return;
    setState(failures === 0 ? "connecting" : "reconnecting");
    const ws = new WebSocket(buildUrl());
    ws.binaryType = "arraybuffer";
    socket = ws;
    let opened = false;

    ws.addEventListener("open", () => {
      if (socket !== ws) return;
      opened = true;
      failures = 0;
      setState("connected");
    });

    ws.addEventListener("message", (event) => {
      if (socket !== ws || stopped) return;

      if (event.data instanceof ArrayBuffer) {
        const parsed = parseGcjpWsFrame(event.data);
        if (parsed === null) return;
        failures = 0;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(ACK_MESSAGE);
        }
        reportScreen(parsed.width, parsed.height);
        options.onRawFrame?.(parsed);
        enqueueBitmapDecode(parsed);
        return;
      }

      if (typeof event.data !== "string") return;
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!isRecord(raw) || typeof raw.type !== "string") return;

      if (
        raw.type === "meta" &&
        typeof raw.sourceId === "string" &&
        (raw.kind === "display" || raw.kind === "window") &&
        typeof raw.width === "number" &&
        typeof raw.height === "number" &&
        typeof raw.canOperate === "boolean"
      ) {
        canOperate = raw.canOperate;
        reportScreen(raw.width, raw.height);
        options.onMeta?.({
          sourceId: raw.sourceId,
          kind: raw.kind,
          width: raw.width,
          height: raw.height,
          canOperate: raw.canOperate,
        });
      } else if (
        raw.type === "error" &&
        typeof raw.code === "string" &&
        typeof raw.message === "string"
      ) {
        options.onError?.({ code: raw.code, message: raw.message });
      }
    });

    ws.addEventListener("close", (event) => {
      if (socket !== ws) return;
      socket = null;
      if (stopped) {
        setState("disconnected");
        return;
      }
      // Rejected upgrades surface as 1006 before open for both cookies and tickets.
      if (event.code === 1008 || event.code === 4401 || (!opened && event.code === 1006)) {
        stopped = true;
        setState("error");
        options.onUnauthorized?.();
        return;
      }
      if (isTerminalErrorCloseCode(event.code)) {
        stopped = true;
        setState("error");
        return;
      }
      setState("reconnecting");
      const delayMs = Math.min(500 * 2 ** failures++, 10_000);
      retryTimer = setTimeout(connect, delayMs);
    });

    ws.addEventListener("error", () => {
      if (socket === ws) ws.close();
    });
  };

  const sendInput = (payload: Record<string, unknown>): boolean => {
    if (stopped || socket?.readyState !== WebSocket.OPEN) return false;
    if (canOperate === false) return false;
    socket.send(JSON.stringify(payload));
    return true;
  };

  connect();

  return {
    sendMouse: (input) =>
      sendInput({
        type: "mouse",
        action: input.action,
        x: input.x,
        y: input.y,
        ...(input.button === undefined ? {} : { button: input.button }),
        ...(input.clickCount === undefined ? {} : { clickCount: input.clickCount }),
        ...(input.modifiers === undefined ? {} : { modifiers: input.modifiers }),
      }),

    sendWheel: (input) =>
      sendInput({
        type: "wheel",
        x: input.x,
        y: input.y,
        deltaX: input.deltaX,
        deltaY: input.deltaY,
        ...(input.modifiers === undefined ? {} : { modifiers: input.modifiers }),
      }),

    sendKey: (input) =>
      sendInput({
        type: "key",
        action: input.action,
        key: input.key,
        ...(input.modifiers === undefined ? {} : { modifiers: input.modifiers }),
      }),

    sendText: (text) => (text.length === 0 ? false : sendInput({ type: "text", text })),

    sendFocus: () => sendInput({ type: "focus" }),

    configure: (input) => {
      const patch: Record<string, unknown> = { type: "configure" };
      let hasField = false;
      if (input.fps !== undefined) {
        activeFps = input.fps;
        patch.fps = Math.round(input.fps);
        hasField = true;
      }
      if (input.maxDim !== undefined) {
        activeMaxDim = input.maxDim;
        patch.maxDim = Math.round(input.maxDim);
        hasField = true;
      }
      if (input.quality !== undefined) {
        activeQuality = input.quality;
        patch.quality = input.quality;
        hasField = true;
      }
      if (!hasField) return false;
      if (stopped || socket?.readyState !== WebSocket.OPEN) return false;
      socket.send(JSON.stringify(patch));
      return true;
    },

    stop: () => {
      stopped = true;
      waitingFrame = null;
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      const ws = socket;
      socket = null;
      ws?.close();
      setState("disconnected");
    },
  };
}
