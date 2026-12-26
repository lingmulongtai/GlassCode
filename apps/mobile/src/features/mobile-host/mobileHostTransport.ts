/* oxlint-disable t3code/no-untranslated-copy -- Server-authored HTTP/WebSocket transport status strings stay English per docs/internals/14_i18n.md. */
import type * as Socket from "effect/socket/Socket";

import type * as NativeMobileHostModule from "../../native/mobileHost";
import type { MobileHostEngine } from "./mobileHostEngine";
import {
  MOBILE_HOST_LOOPBACK_ORIGIN,
  MOBILE_HOST_LOOPBACK_WS_ORIGIN,
  generateMobileHostUuid,
  type MobileHostHttpRequest,
  type NativeMobileHostBridge,
  type PhoneAutomationBackend,
} from "./types";

// Compile-time check that Slice 2's native module satisfies both transport and automation interfaces.
export type NativeMobileHostModuleCompatibility =
  typeof NativeMobileHostModule extends NativeMobileHostBridge & PhoneAutomationBackend
    ? true
    : never;

const BOOTSTRAP_WAIT_TIMEOUT_MS = 5_000;

let activeMobileHostEngine: MobileHostEngine | null = null;
let mobileHostBootstrapPromise: Promise<void> | null = null;

export function setActiveMobileHostEngine(engine: MobileHostEngine | null): void {
  activeMobileHostEngine = engine;
}

export function getActiveMobileHostEngine(): MobileHostEngine | null {
  return activeMobileHostEngine;
}

export function setMobileHostBootstrapPromise(promise: Promise<void> | null): void {
  mobileHostBootstrapPromise = promise;
}

async function awaitMobileHostEngine(
  timeoutMs = BOOTSTRAP_WAIT_TIMEOUT_MS,
): Promise<MobileHostEngine | null> {
  if (activeMobileHostEngine !== null) {
    return activeMobileHostEngine;
  }
  const pending = mobileHostBootstrapPromise;
  if (pending === null) {
    return null;
  }
  let timerId: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<void>((resolve) => {
    timerId = setTimeout(resolve, timeoutMs);
  });
  try {
    await Promise.race([pending.catch(() => undefined), timeoutPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }
  return activeMobileHostEngine;
}

export function resolveLoopbackMobileHostAssetDataUri(url: string): string | null {
  if (!isMobileHostLoopbackUrl(url)) return null;
  return activeMobileHostEngine?.resolveLoopbackAssetDataUri(url) ?? null;
}

export function isMobileHostLoopbackUrl(url: string): boolean {
  return (
    url === MOBILE_HOST_LOOPBACK_ORIGIN ||
    url.startsWith(`${MOBILE_HOST_LOOPBACK_ORIGIN}/`) ||
    url.startsWith(`${MOBILE_HOST_LOOPBACK_ORIGIN}?`) ||
    url === MOBILE_HOST_LOOPBACK_WS_ORIGIN ||
    url.startsWith(`${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/`) ||
    url.startsWith(`${MOBILE_HOST_LOOPBACK_WS_ORIGIN}?`)
  );
}

function decodeBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  if (typeof globalThis.atob === "function") {
    const binary = globalThis.atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const buf = Buffer.from(base64, "base64");
  const bytes = new Uint8Array(new ArrayBuffer(buf.byteLength));
  bytes.set(buf);
  return bytes;
}

function extractHeadersRecord(
  input: RequestInfo | URL,
  init?: RequestInit,
): Record<string, string> {
  const out: Record<string, string> = {};
  const appendHeaders = (source: HeadersInit | undefined) => {
    if (!source) return;
    if (source instanceof Headers) {
      source.forEach((value, key) => {
        out[key.toLowerCase()] = value;
      });
    } else if (Array.isArray(source)) {
      for (const [key, value] of source) {
        out[key.toLowerCase()] = value;
      }
    } else {
      for (const [key, value] of Object.entries(source)) {
        if (value !== undefined) {
          out[key.toLowerCase()] = value;
        }
      }
    }
  };
  if (typeof Request !== "undefined" && input instanceof Request) {
    appendHeaders(input.headers);
  }
  appendHeaders(init?.headers);
  return out;
}

async function extractRequestBody(input: RequestInfo | URL, init?: RequestInit): Promise<string> {
  const body = init?.body;
  if (body !== undefined && body !== null) {
    if (typeof body === "string") return body;
    if (body instanceof URLSearchParams) return body.toString();
    if (body instanceof Uint8Array) return new TextDecoder().decode(body);
    if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body));
    if (ArrayBuffer.isView(body)) {
      return new TextDecoder().decode(
        new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
      );
    }
    if (typeof Blob !== "undefined" && body instanceof Blob) {
      return await body.text();
    }
    return String(body);
  }
  if (typeof Request !== "undefined" && input instanceof Request) {
    if (input.method !== "GET" && input.method !== "HEAD") {
      try {
        return await input.clone().text();
      } catch {
        return "";
      }
    }
  }
  return "";
}

function extractRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function extractRequestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== "undefined" && input instanceof Request) {
    return input.method.toUpperCase();
  }
  return "GET";
}

export function createMobileHostFetch(baseFetch: typeof fetch): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = extractRequestUrl(input);
    if (!isMobileHostLoopbackUrl(urlStr)) {
      return baseFetch(input, init);
    }

    const engine = activeMobileHostEngine ?? (await awaitMobileHostEngine());
    if (!engine) {
      return new Response(JSON.stringify({ error: "On-device Mobile Host is not running." }), {
        status: 503,
        headers: { "content-type": "application/json; charset=utf-8" },
      });
    }

    const parsedUrl = new URL(urlStr);
    const req: MobileHostHttpRequest = {
      method: extractRequestMethod(input, init),
      url: urlStr,
      path: parsedUrl.pathname,
      query: parsedUrl.search,
      headers: extractHeadersRecord(input, init),
      body: await extractRequestBody(input, init),
      isLoopback: true,
    };

    const res = await engine.handleHttpRequest(req);
    if (res.status === 204 || res.status === 304) {
      return new Response(null, { status: res.status, headers: res.headers });
    }
    const responseBody: BodyInit = res.isBase64 ? decodeBase64ToBytes(res.body) : res.body;
    return new Response(responseBody, {
      status: res.status,
      headers: res.headers,
    });
  }) as typeof fetch;
}

type LoopbackWsEventType = "open" | "message" | "error" | "close";

interface LoopbackWsEvent {
  readonly type: LoopbackWsEventType;
  readonly data?: string | Uint8Array | undefined;
  readonly code?: number | undefined;
  readonly reason?: string | undefined;
  readonly wasClean?: boolean | undefined;
  readonly message?: string | undefined;
}

type LoopbackWsListener = (event: LoopbackWsEvent) => void;

export class MobileHostLoopbackWebSocket implements Socket.WebSocketLike {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readonly url: string;
  readonly protocol = "";
  readonly extensions = "";
  readonly bufferedAmount = 0;
  binaryType: "blob" | "arraybuffer" = "arraybuffer";
  readyState: number = MobileHostLoopbackWebSocket.CONNECTING;

  onopen: ((event: LoopbackWsEvent) => void) | null = null;
  onmessage: ((event: LoopbackWsEvent) => void) | null = null;
  onclose: ((event: LoopbackWsEvent) => void) | null = null;
  onerror: ((event: LoopbackWsEvent) => void) | null = null;

  readonly #clientId: string;
  #engine: MobileHostEngine | null;
  readonly #listeners = new Map<
    LoopbackWsEventType,
    Array<{ readonly listener: LoopbackWsListener; readonly once: boolean }>
  >();

  constructor(url: string, headers?: Readonly<Record<string, string>>) {
    this.url = url;
    this.#clientId = `loopback:${generateMobileHostUuid()}`;
    this.#engine = activeMobileHostEngine;

    const connect = async (): Promise<void> => {
      if (this.readyState !== MobileHostLoopbackWebSocket.CONNECTING) return;
      if (!this.#engine) {
        this.#engine = await awaitMobileHostEngine();
      }
      if (this.readyState !== MobileHostLoopbackWebSocket.CONNECTING) return;
      if (!this.#engine) {
        this.#finishClose(1006, "Mobile Host engine is not active", false);
        return;
      }

      const accepted = this.#engine.handleWsOpen(this.#clientId, {
        url: this.url,
        headers,
        isLoopback: true,
        send: (text) => {
          queueMicrotask(() => {
            if (this.readyState !== MobileHostLoopbackWebSocket.OPEN) return;
            this.#dispatch("message", { type: "message", data: text });
          });
        },
        close: (code = 1000, reason = "") => {
          queueMicrotask(() => {
            this.#finishClose(code, reason, code === 1000);
          });
        },
      });

      if (!accepted) {
        this.#finishClose(4401, "Unauthorized", false);
        return;
      }
      this.readyState = MobileHostLoopbackWebSocket.OPEN;
      this.#dispatch("open", { type: "open" });
    };

    queueMicrotask(() => {
      void connect();
    });
  }

  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | ((event: Socket.WebSocketEvent) => void),
    options?: boolean | AddEventListenerOptions,
  ): void {
    const eventType = type as LoopbackWsEventType;
    const fn: LoopbackWsListener =
      typeof listener === "function"
        ? (listener as LoopbackWsListener)
        : (event) => listener.handleEvent(event as unknown as Event);
    const once = typeof options === "object" && options !== null && options.once === true;
    const entries = this.#listeners.get(eventType) ?? [];
    if (entries.some((entry) => entry.listener === fn)) return;
    entries.push({ listener: fn, once });
    this.#listeners.set(eventType, entries);
  }

  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | ((event: Socket.WebSocketEvent) => void),
  ): void {
    const eventType = type as LoopbackWsEventType;
    const entries = this.#listeners.get(eventType);
    if (!entries) return;
    this.#listeners.set(
      eventType,
      entries.filter((entry) => entry.listener !== (listener as unknown)),
    );
  }

  dispatchEvent(_event: Event): boolean {
    return true;
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    if (this.readyState === MobileHostLoopbackWebSocket.CONNECTING) {
      throw new Error("InvalidStateError: WebSocket is still connecting");
    }
    if (this.readyState !== MobileHostLoopbackWebSocket.OPEN || !this.#engine) return;
    let text: string;
    if (typeof data === "string") {
      text = data;
    } else if (data instanceof Uint8Array) {
      text = new TextDecoder().decode(data);
    } else if (data instanceof ArrayBuffer) {
      text = new TextDecoder().decode(new Uint8Array(data));
    } else if (ArrayBuffer.isView(data)) {
      text = new TextDecoder().decode(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      );
    } else {
      return;
    }
    const engine = this.#engine;
    const clientId = this.#clientId;
    queueMicrotask(() => {
      if (this.readyState === MobileHostLoopbackWebSocket.OPEN) {
        engine.handleWsMessage(clientId, text);
      }
    });
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState >= MobileHostLoopbackWebSocket.CLOSING) return;
    this.readyState = MobileHostLoopbackWebSocket.CLOSING;
    this.#engine?.handleWsClose(this.#clientId);
    queueMicrotask(() => {
      this.#finishClose(code, reason, code === 1000);
    });
  }

  #finishClose(code: number, reason: string, wasClean: boolean): void {
    if (this.readyState === MobileHostLoopbackWebSocket.CLOSED) return;
    this.readyState = MobileHostLoopbackWebSocket.CLOSED;
    this.#dispatch("close", { type: "close", code, reason, wasClean });
  }

  #dispatch(type: LoopbackWsEventType, event: LoopbackWsEvent): void {
    const propHandler =
      type === "open"
        ? this.onopen
        : type === "message"
          ? this.onmessage
          : type === "close"
            ? this.onclose
            : this.onerror;
    propHandler?.(event);

    const entries = this.#listeners.get(type);
    if (!entries || entries.length === 0) return;
    this.#listeners.set(
      type,
      entries.filter((entry) => !entry.once),
    );
    for (const entry of entries) {
      entry.listener(event);
    }
  }
}

export function createMobileHostWebSocketConstructor(
  BaseWebSocket: typeof WebSocket,
): typeof WebSocket {
  const WrappedWebSocket = function MobileHostWebSocket(
    url: string | URL,
    protocols?: string | Array<string>,
  ) {
    const urlStr = typeof url === "string" ? url : url.toString();
    if (isMobileHostLoopbackUrl(urlStr)) {
      return new MobileHostLoopbackWebSocket(urlStr);
    }
    return new BaseWebSocket(urlStr, protocols);
  };

  Object.defineProperties(WrappedWebSocket, {
    CONNECTING: { value: 0 },
    OPEN: { value: 1 },
    CLOSING: { value: 2 },
    CLOSED: { value: 3 },
  });

  return WrappedWebSocket as unknown as typeof WebSocket;
}

function extractWsConstructorHeaders(
  options: Socket.WebSocketConstructorOptions | undefined,
): Readonly<Record<string, string>> | undefined {
  if (
    options === undefined ||
    typeof options === "string" ||
    Array.isArray(options) ||
    typeof options !== "object"
  ) {
    return undefined;
  }
  const rawHeaders = (options as { readonly headers?: unknown }).headers;
  if (typeof rawHeaders !== "object" || rawHeaders === null) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function createMobileHostEffectWebSocketConstructor(
  baseConstructor?: (
    url: string,
    options?: Socket.WebSocketConstructorOptions | undefined,
  ) => Socket.WebSocketLike,
): (url: string, options?: Socket.WebSocketConstructorOptions | undefined) => Socket.WebSocketLike {
  return (url, options) => {
    if (isMobileHostLoopbackUrl(url)) {
      return new MobileHostLoopbackWebSocket(url, extractWsConstructorHeaders(options));
    }
    if (baseConstructor) {
      return baseConstructor(url, options);
    }
    const protocols = typeof options === "string" || Array.isArray(options) ? options : undefined;
    return new globalThis.WebSocket(url, protocols) as unknown as Socket.WebSocketLike;
  };
}

function bindBridgeToEngine(engine: MobileHostEngine, bridge: NativeMobileHostBridge): () => void {
  const bridgedClients = new Set<string>();

  const httpSub = bridge.subscribeNativeMobileHostHttpRequest((event) => {
    const querySuffix = event.query
      ? event.query.startsWith("?")
        ? event.query
        : `?${event.query}`
      : "";
    const bodyBase64 =
      typeof event.bodyBase64 === "string" && event.bodyBase64.length > 0
        ? event.bodyBase64
        : undefined;
    const req: MobileHostHttpRequest = {
      method: event.method,
      url: `http://127.0.0.1${event.path}${querySuffix}`,
      path: event.path,
      query: event.query,
      headers: event.headers,
      body: event.body,
      ...(bodyBase64 !== undefined ? { bodyBase64 } : {}),
      ...(event.remoteAddress !== undefined ? { remoteAddress: event.remoteAddress } : {}),
      isLoopback: false,
    };

    void engine
      .handleHttpRequest(req)
      .then((res) =>
        bridge.respondNativeMobileHostHttp(
          event.requestId,
          res.status,
          res.headers,
          res.body,
          res.isBase64 === true,
        ),
      )
      .catch((error) =>
        bridge.respondNativeMobileHostHttp(
          event.requestId,
          500,
          { "content-type": "application/json; charset=utf-8" },
          JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
          }),
          false,
        ),
      );
  });

  const wsOpenSub = bridge.subscribeNativeMobileHostWsOpen((event) => {
    const querySuffix = event.query
      ? event.query.startsWith("?")
        ? event.query
        : `?${event.query}`
      : "";
    const accepted = engine.handleWsOpen(event.clientId, {
      url: `ws://127.0.0.1${event.path}${querySuffix}`,
      headers: event.headers,
      isLoopback: false,
      send: (text) => {
        void bridge.sendNativeMobileHostWsMessage(event.clientId, text);
      },
      close: (code, reason) => {
        bridgedClients.delete(event.clientId);
        void bridge.closeNativeMobileHostWsClient(event.clientId, code, reason);
      },
    });
    if (accepted) {
      bridgedClients.add(event.clientId);
    }
  });

  const wsMessageSub = bridge.subscribeNativeMobileHostWsMessage((event) => {
    engine.handleWsMessage(event.clientId, event.text);
  });

  const wsCloseSub = bridge.subscribeNativeMobileHostWsClose((event) => {
    bridgedClients.delete(event.clientId);
    engine.handleWsClose(event.clientId);
  });

  return () => {
    httpSub.remove();
    wsOpenSub.remove();
    wsMessageSub.remove();
    wsCloseSub.remove();
    for (const clientId of bridgedClients) {
      engine.handleWsClose(clientId);
    }
    bridgedClients.clear();
  };
}

export async function bindNativeMobileHostBridge(
  engine: MobileHostEngine,
  bridge?: NativeMobileHostBridge,
): Promise<() => void> {
  const resolvedBridge = bridge ?? (await import("../../native/mobileHost"));
  return bindBridgeToEngine(engine, resolvedBridge);
}
