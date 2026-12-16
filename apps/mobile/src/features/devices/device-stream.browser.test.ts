import { describe, expect, it, vi } from "vite-plus/test";

import { start, stop } from "./device-stream.browser";

const envelope = (tag: number, payload: number[]) => {
  const length = 1 + payload.length;
  return [
    length >>> 24,
    (length >>> 16) & 0xff,
    (length >>> 8) & 0xff,
    length & 0xff,
    tag,
    ...payload,
  ];
};

function viewerFixture(supported: boolean) {
  vi.useFakeTimers();
  const configured: string[] = [];
  vi.stubGlobal(
    "VideoDecoder",
    class {
      static isConfigSupported = async () => ({ supported });
      state = "unconfigured";
      decodeQueueSize = 0;
      configure(config: VideoDecoderConfig) {
        configured.push(config.codec);
        this.state = "configured";
      }
      decode() {}
      close() {
        this.state = "closed";
      }
    },
  );
  vi.stubGlobal("EncodedVideoChunk", vi.fn());
  const sockets: Array<{ emitMessage: (data: ArrayBuffer) => void }> = [];
  vi.stubGlobal(
    "WebSocket",
    class {
      static OPEN = 1;
      readyState = 1;
      onmessage: ((event: { data: ArrayBuffer }) => void) | null = null;
      private listeners = new Map<string, Array<(event: { data: ArrayBuffer }) => void>>();
      constructor() {
        sockets.push(this);
      }
      addEventListener(type: string, listener: (event: { data: ArrayBuffer }) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(listener);
        this.listeners.set(type, list);
      }
      removeEventListener() {}
      emitMessage(data: ArrayBuffer) {
        this.onmessage?.({ data });
        for (const listener of this.listeners.get("message") ?? []) {
          listener({ data });
        }
      }
      send() {}
      close() {}
    },
  );
  const videoBodies: ReadableStreamDefaultController<Uint8Array>[] = [];
  const requested: string[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    requested.push(new URL(url).pathname);
    if (!url.includes("stream.avcc")) return Promise.resolve(new Response(null));
    return Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          start(body) {
            videoBodies.push(body);
            init.signal?.addEventListener("abort", () => body.error(new Error("aborted")));
          },
        }),
      ),
    );
  });
  const posted: unknown[] = [];
  vi.stubGlobal("ReactNativeWebView", {
    postMessage(data: string) {
      posted.push(JSON.parse(data));
    },
  });
  start({
    platform: "ios",
    deviceId: "sim",
    access: {
      httpBase: "https://environment.test/api/device-hub",
      wsBase: "wss://environment.test/api/device-hub",
      credentials: false,
      query: {},
    },
    colors: {
      background: "black",
      foreground: "white",
      muted: "gray",
      buttonBackground: "black",
      buttonForeground: "white",
      buttonBorder: "gray",
    },
    labels: {
      screen: "iOS Simulator screen",
      reconnectingControls: "Reconnecting device controls...",
    },
  });
  return { configured, requested, videoBodies, posted, sockets };
}

describe("native iOS simulator viewer", () => {
  it.each([
    { supported: true, image: "" },
    { supported: false, image: "/api/device-hub/vendor/serve-sim/helper/sim/stream.mjpeg" },
  ])(
    "streams H.264 when WebCodecs decodes it, else MJPEG (supported: $supported)",
    async ({ supported, image }) => {
      try {
        const { configured, requested, videoBodies } = viewerFixture(supported);
        await vi.advanceTimersByTimeAsync(0);
        expect(requested).toContain("/api/device-hub/vendor/serve-sim/helper/sim/stream.avcc");
        videoBodies[0]!.enqueue(new Uint8Array(envelope(1, [1, 0x64, 0x00, 0x33])));
        await vi.advanceTimersByTimeAsync(0);
        expect(configured).toEqual(supported ? ["avc1.640033"] : []);
        const img = document.querySelector("img")!;
        expect(img.src && new URL(img.src).pathname).toBe(image);
        expect(img.style.display).toBe(supported ? "none" : "block");
      } finally {
        stop();
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    },
  );

  it("posts displayed screen dimensions after orientation changes", async () => {
    try {
      const { posted, sockets } = viewerFixture(true);
      await vi.advanceTimersByTimeAsync(0);
      const emitConfig = (payload: object) => {
        const encoded = new TextEncoder().encode(JSON.stringify(payload));
        const packet = new Uint8Array(1 + encoded.length);
        packet[0] = 0x82;
        packet.set(encoded, 1);
        for (const socket of sockets) socket.emitMessage(packet.buffer);
      };
      emitConfig({ width: 1179, height: 2556, orientation: "portrait" });
      expect(posted).toContainEqual({ type: "screen", width: 1179, height: 2556 });
      emitConfig({ width: 1179, height: 2556, orientation: "landscape_left" });
      expect(posted).toContainEqual({ type: "screen", width: 2556, height: 1179 });
    } finally {
      stop();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
