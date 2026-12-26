import { DESKTOP_STREAM_FRAME_MAGIC } from "@t3tools/contracts/desktopStream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  createDesktopStreamClient,
  parseGcjpWsFrame,
  type DesktopStreamConnectionState,
} from "./stream.ts";

class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  static instances: FakeSocket[] = [];
  static get current(): FakeSocket {
    return FakeSocket.instances[FakeSocket.instances.length - 1]!;
  }
  readyState = 1;
  binaryType = "";
  readonly sent: string[] = [];
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
    FakeSocket.instances.push(this);
  }
  send(value: string) {
    this.sent.push(value);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.dispatchEvent(new Event("open"));
  }
  message(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  triggerClose(code: number, reason = "") {
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event("close"), { code, reason }));
  }
}

function makeGcjpFrame(width: number, height: number, jpegBytes: number[]): ArrayBuffer {
  const buf = new ArrayBuffer(8 + jpegBytes.length);
  const view = new DataView(buf);
  view.setUint32(0, DESKTOP_STREAM_FRAME_MAGIC, false);
  view.setUint16(4, width, false);
  view.setUint16(6, height, false);
  new Uint8Array(buf, 8).set(jpegBytes);
  return buf;
}

const baseAccess = {
  httpBase: "http://host.test/api/desktop-stream",
  wsBase: "ws://host.test/api/desktop-stream",
  query: { wsTicket: "media-ticket-1" },
  credentials: false,
};

describe("desktop stream client", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("parses valid GCJP WebSocket binary frames and rejects malformed buffers", () => {
    const valid = makeGcjpFrame(1440, 900, [0xff, 0xd8, 0x42, 0xff, 0xd9]);
    const parsed = parseGcjpWsFrame(valid);
    expect(parsed).not.toBeNull();
    expect(parsed!.width).toBe(1440);
    expect(parsed!.height).toBe(900);
    expect(Array.from(new Uint8Array(parsed!.jpeg))).toEqual([0xff, 0xd8, 0x42, 0xff, 0xd9]);

    expect(parseGcjpWsFrame(new ArrayBuffer(8))).toBeNull();
    expect(parseGcjpWsFrame(makeGcjpFrame(0, 900, [1]))).toBeNull();

    const wrongMagic = new ArrayBuffer(12);
    new DataView(wrongMagic).setUint32(0, 0x12345678, false);
    expect(parseGcjpWsFrame(wrongMagic)).toBeNull();
  });

  it("connects with ticket and query params, sends ack, reports screen changes, and drops stale bitmap decodes", async () => {
    const pendingDecodes: Array<{
      resolve: (bitmap: ImageBitmap) => void;
      closed: boolean;
    }> = [];
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        () =>
          new Promise<ImageBitmap>((resolve) => {
            pendingDecodes.push({ resolve, closed: false });
          }),
      ),
    );

    const onFrame = vi.fn();
    const onRawFrame = vi.fn();
    const onScreen = vi.fn();
    const states: DesktopStreamConnectionState[] = [];

    const client = createDesktopStreamClient({
      access: baseAccess,
      kind: "window",
      sourceId: "14392",
      fps: 24,
      maxDim: 1440,
      quality: 0.8,
      onFrame,
      onRawFrame,
      onScreen,
      onState: (s) => states.push(s),
    });

    const socket = FakeSocket.current;
    expect(socket.url).toBe(
      "ws://host.test/api/desktop-stream/ws?kind=window&id=14392&fps=24&maxDim=1440&quality=0.8&wsTicket=media-ticket-1",
    );
    expect(socket.binaryType).toBe("arraybuffer");

    socket.open();
    expect(states).toEqual(["connecting", "connected"]);

    // Deliver three frames back-to-back while the first ImageBitmap decode is still busy.
    socket.message(makeGcjpFrame(1280, 720, [1]));
    socket.message(makeGcjpFrame(1280, 720, [2]));
    socket.message(makeGcjpFrame(1440, 900, [3]));

    // Every valid binary frame immediately emits an ack to keep the server paced.
    expect(socket.sent).toEqual(['{"type":"ack"}', '{"type":"ack"}', '{"type":"ack"}']);
    // onScreen fires only when dimensions change.
    expect(onScreen.mock.calls).toEqual([
      [1280, 720],
      [1440, 900],
    ]);
    expect(onRawFrame).toHaveBeenCalledTimes(3);

    // Only frame 1 started decoding; frame 2 was overwritten by frame 3 while busy.
    expect(pendingDecodes.length).toBe(1);
    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    };

    const bitmap1 = { width: 1280, height: 720, close: vi.fn() } as unknown as ImageBitmap;
    pendingDecodes[0]!.resolve(bitmap1);
    await flushMicrotasks();

    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(onFrame).toHaveBeenLastCalledWith({ bitmap: bitmap1, width: 1280, height: 720 });
    // Now the waiting latest frame (frame 3) begins decoding.
    expect(pendingDecodes.length).toBe(2);

    // Stopping while frame 3 is decoding closes the resolved bitmap instead of delivering it.
    client.stop();
    const bitmap3 = { width: 1440, height: 900, close: vi.fn() } as unknown as ImageBitmap;
    pendingDecodes[1]!.resolve(bitmap3);
    await flushMicrotasks();

    expect(bitmap3.close).toHaveBeenCalledTimes(1);
    expect(onFrame).toHaveBeenCalledTimes(1);
  });

  it("sends mouse, wheel, key, text, focus, and configure messages and gates input when read-only", () => {
    const onMeta = vi.fn();
    const onError = vi.fn();
    const client = createDesktopStreamClient({
      access: baseAccess,
      kind: "window",
      sourceId: "blender-1",
      onMeta,
      onError,
    });
    const socket = FakeSocket.current;
    socket.open();

    socket.message(
      JSON.stringify({
        type: "meta",
        sourceId: "blender-1",
        kind: "window",
        width: 1600,
        height: 900,
        canOperate: true,
      }),
    );
    expect(onMeta).toHaveBeenCalledWith({
      sourceId: "blender-1",
      kind: "window",
      width: 1600,
      height: 900,
      canOperate: true,
    });

    expect(
      client.sendMouse({
        action: "down",
        button: "middle",
        x: 0.4,
        y: 0.6,
        modifiers: { shift: true },
      }),
    ).toBe(true);
    expect(client.sendWheel({ x: 0.4, y: 0.6, deltaX: 0, deltaY: -120 })).toBe(true);
    expect(client.sendKey({ action: "press", key: "Numpad7" })).toBe(true);
    expect(client.sendText("cube")).toBe(true);
    expect(client.sendFocus()).toBe(true);
    expect(client.configure({ fps: 12, maxDim: 640, quality: 0.6 })).toBe(true);

    expect(socket.sent.map((entry) => JSON.parse(entry))).toEqual([
      {
        type: "mouse",
        action: "down",
        x: 0.4,
        y: 0.6,
        button: "middle",
        modifiers: { shift: true },
      },
      { type: "wheel", x: 0.4, y: 0.6, deltaX: 0, deltaY: -120 },
      { type: "key", action: "press", key: "Numpad7" },
      { type: "text", text: "cube" },
      { type: "focus" },
      { type: "configure", fps: 12, maxDim: 640, quality: 0.6 },
    ]);

    // Switching to read-only meta blocks remote input while still allowing configure.
    socket.message(
      JSON.stringify({
        type: "meta",
        sourceId: "blender-1",
        kind: "window",
        width: 1600,
        height: 900,
        canOperate: false,
      }),
    );
    expect(client.sendMouse({ action: "down", x: 0.5, y: 0.5 })).toBe(false);
    expect(client.sendKey({ action: "press", key: "Escape" })).toBe(false);
    expect(client.configure({ fps: 24, maxDim: 1440 })).toBe(true);

    socket.message(
      JSON.stringify({
        type: "error",
        code: "accessibility_permission_denied",
        message: "Grant Accessibility permission.",
      }),
    );
    expect(onError).toHaveBeenCalledWith({
      code: "accessibility_permission_denied",
      message: "Grant Accessibility permission.",
    });

    client.stop();
  });

  it("handles unauthorized closes without reconnecting and reconnects with updated config on transient drops", () => {
    vi.useFakeTimers();
    const onUnauthorized = vi.fn();
    const states: DesktopStreamConnectionState[] = [];

    // 1. Unopened 1006 triggers onUnauthorized.
    const authClient = createDesktopStreamClient({
      access: baseAccess,
      kind: "display",
      sourceId: "1",
      onUnauthorized,
      onState: (s) => states.push(s),
    });
    FakeSocket.current.triggerClose(1006);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(states).toEqual(["connecting", "error"]);
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances.length).toBe(1);
    authClient.stop();

    // 2. Explicit 1008 and 4401 after open trigger onUnauthorized.
    for (const code of [1008, 4401]) {
      const unauth = vi.fn();
      const c = createDesktopStreamClient({
        access: baseAccess,
        kind: "display",
        sourceId: "1",
        onUnauthorized: unauth,
      });
      FakeSocket.current.open();
      FakeSocket.current.triggerClose(code);
      expect(unauth).toHaveBeenCalledTimes(1);
      c.stop();
    }

    // 3. Transient close after open reconnects with backoff and preserves configure() overrides.
    const reconnectStates: DesktopStreamConnectionState[] = [];
    const client = createDesktopStreamClient({
      access: baseAccess,
      kind: "display",
      sourceId: "1",
      fps: 15,
      maxDim: 1280,
      onState: (s) => reconnectStates.push(s),
    });
    const first = FakeSocket.current;
    first.open();
    client.configure({ fps: 10, maxDim: 640, quality: 0.55 });
    first.triggerClose(1012, "reconnect");
    expect(reconnectStates).toEqual(["connecting", "connected", "reconnecting"]);

    const countBeforeTimer = FakeSocket.instances.length;
    vi.advanceTimersByTime(500);
    expect(FakeSocket.instances.length).toBe(countBeforeTimer + 1);
    expect(FakeSocket.current.url).toContain("fps=10&maxDim=640&quality=0.55");
    client.stop();
  });
});
