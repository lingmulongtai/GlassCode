// @effect-diagnostics nodeBuiltinImport:off - Executes the generated browser IIFE bundle inside a Node VM.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { describe, expect, it, vi } from "vite-plus/test";

const requireFromHere = NodeModule.createRequire(import.meta.url);
const desktopStreamScript: string = requireFromHere(
  NodePath.resolve(__dirname, "../../../.generated/desktop-stream/index.js"),
);

interface MockElement {
  readonly tagName: string;
  className: string;
  width: number;
  height: number;
  value: string;
  autocapitalize: string;
  autocomplete: string;
  spellcheck: boolean;
  readonly style: Record<string, string>;
  readonly attributes: Map<string, string>;
  readonly children: MockElement[];
  readonly listeners: Map<string, Set<(event: unknown) => void>>;
  readonly offsetWidth: number;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  removeAttribute: (name: string) => void;
  append: (...nodes: MockElement[]) => void;
  replaceChildren: (...nodes: MockElement[]) => void;
  addEventListener: (type: string, fn: (event: unknown) => void) => void;
  dispatch: (type: string, event: unknown) => void;
  getContext: () => { drawImage: () => void };
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
  setPointerCapture: () => void;
  setSelectionRange: () => void;
  focus: () => void;
  blur: () => void;
}

function createBrowserHarness(stageRect = { left: 0, top: 0, width: 400, height: 800 }) {
  const postedMessages: unknown[] = [];
  const wsSent: unknown[] = [];
  let nowMs = 1_000;
  let rafId = 0;
  const rafQueue = new Map<number, () => void>();
  let activeElement: MockElement | null = null;
  const createdElements: MockElement[] = [];

  class FakeInputEvent {
    readonly type: string;
    readonly inputType: string;
    readonly isComposing: boolean;
    constructor(type: string, init?: { inputType?: string; isComposing?: boolean }) {
      this.type = type;
      this.inputType = init?.inputType ?? "";
      this.isComposing = init?.isComposing ?? false;
    }
  }

  class FakeWebSocket {
    static readonly OPEN = 1;
    readonly OPEN = 1;
    readyState = 1;
    binaryType = "blob";
    readonly listeners = new Map<string, Set<(event: unknown) => void>>();
    constructor(readonly url: string) {}
    addEventListener(type: string, fn: (event: unknown) => void) {
      let set = this.listeners.get(type);
      if (!set) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(fn);
    }
    send(data: string) {
      wsSent.push(JSON.parse(data));
    }
    close() {
      this.readyState = 3;
    }
  }

  const makeElement = (tagName: string): MockElement => {
    const el: MockElement = {
      tagName: tagName.toUpperCase(),
      className: "",
      width: 0,
      height: 0,
      value: "",
      autocapitalize: "",
      autocomplete: "",
      spellcheck: false,
      style: {},
      attributes: new Map(),
      children: [],
      listeners: new Map(),
      offsetWidth: 48,
      setAttribute(name, value) {
        this.attributes.set(name, value);
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      removeAttribute(name) {
        this.attributes.delete(name);
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children.length = 0;
        this.children.push(...nodes);
      },
      addEventListener(type, fn) {
        let set = this.listeners.get(type);
        if (!set) {
          set = new Set();
          this.listeners.set(type, set);
        }
        set.add(fn);
      },
      dispatch(type, event) {
        const set = this.listeners.get(type);
        if (!set) return;
        for (const fn of set) fn(event);
      },
      getContext: () => ({ drawImage: () => {} }),
      getBoundingClientRect: () => ({ ...stageRect }),
      setPointerCapture: () => {},
      setSelectionRange: () => {},
      focus() {
        activeElement = el;
        el.dispatch("focus", {});
      },
      blur() {
        if (activeElement === el) activeElement = null;
        el.dispatch("blur", {});
      },
    };
    createdElements.push(el);
    return el;
  };

  const body = makeElement("body");
  const windowListeners = new Map<string, Set<(event: unknown) => void>>();

  const sandbox: Record<string, unknown> = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    URLSearchParams,
    DataView,
    Uint8Array,
    ArrayBuffer,
    Blob,
    Promise,
    Error,
    RegExp,
    setTimeout,
    clearTimeout,
    InputEvent: FakeInputEvent,
    WebSocket: FakeWebSocket,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    performance: { now: () => nowMs },
    requestAnimationFrame: (cb: () => void) => {
      const id = ++rafId;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id: number) => {
      rafQueue.delete(id);
    },
    document: {
      body,
      get activeElement() {
        return activeElement;
      },
      createElement: makeElement,
    },
    ReactNativeWebView: {
      postMessage: (msg: string) => {
        postedMessages.push(JSON.parse(msg));
      },
    },
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(fn);
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const context = NodeVM.createContext(sandbox);
  NodeVM.runInContext(desktopStreamScript, context);
  const api = sandbox.T3DesktopStream as {
    start: (cfg: unknown) => void;
    command: (cmd: unknown) => void;
    stop: () => void;
  };

  api.start({
    access: {
      httpBase: "http://127.0.0.1:38951/api/desktop-stream",
      wsBase: "ws://127.0.0.1:38951/api/desktop-stream",
      credentials: false,
      query: {},
    },
    kind: "display",
    sourceId: "1",
    fps: 24,
    maxDim: 1440,
    quality: 0.78,
    interactive: true,
    pointerMode: "trackpad",
    background: "#000000",
    labels: { screen: "Main Display", keyboardInput: "PC keyboard input" },
  });

  const stage = createdElements.find((el) => el.className === "stage")!;
  const frame = createdElements.find((el) => el.className === "frame")!;
  const cursorPing = createdElements.find((el) => el.className === "cursor-ping")!;
  const textarea = createdElements.find((el) => el.tagName === "TEXTAREA")!;

  const flushRaf = () => {
    const callbacks = [...rafQueue.values()];
    rafQueue.clear();
    for (const cb of callbacks) cb();
  };

  const pointerEvent = (
    type: string,
    pointerId: number,
    clientX: number,
    clientY: number,
    pointerType = "touch",
  ) => {
    stage.dispatch(type, {
      type,
      pointerId,
      clientX,
      clientY,
      pointerType,
      button: 0,
      detail: 1,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      preventDefault: () => {},
    });
  };

  return {
    api,
    stage,
    frame,
    cursorPing,
    textarea,
    createdElements,
    postedMessages,
    wsSent,
    FakeInputEvent,
    flushRaf,
    pointerEvent,
    advanceTime: (ms: number) => {
      nowMs += ms;
    },
  };
}

function parseTransform(transform: string | undefined): { tx: number; ty: number; scale: number } {
  const match = /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)\s*scale\(([-\d.]+)\)/.exec(
    transform ?? "",
  );
  if (!match) throw new Error(`Unexpected transform: ${String(transform)}`);
  return {
    tx: Number(match[1]),
    ty: Number(match[2]),
    scale: Number(match[3]),
  };
}

describe("desktop-stream.browser generated bundle", () => {
  it("stays lightweight (< 25 KB), renders no permanent reticle, and pings cursor transiently", () => {
    expect(Buffer.byteLength(desktopStreamScript, "utf8")).toBeLessThan(25_000);

    vi.useFakeTimers();
    try {
      const h = createBrowserHarness();
      expect(h.createdElements.some((el) => el.className === "reticle")).toBe(false);
      expect(h.cursorPing).toBeDefined();
      expect(h.cursorPing.getAttribute("data-active")).toBeNull();

      // Trackpad move immediately sends mouse move so the real OS cursor tracks live.
      h.pointerEvent("pointerdown", 1, 200, 400);
      h.pointerEvent("pointermove", 1, 224, 400);
      h.pointerEvent("pointerup", 1, 224, 400);
      const moves = h.wsSent.filter(
        (m): m is { type: string; action: string; x: number; y: number } =>
          typeof m === "object" &&
          m !== null &&
          (m as { type?: string }).type === "mouse" &&
          (m as { action?: string }).action === "move",
      );
      expect(moves.length).toBeGreaterThanOrEqual(1);
      expect(moves[0]!.x).toBeGreaterThan(0.5);

      // Explicit Find Cursor ping activates transient sonar ring and hides after ~520ms.
      h.wsSent.length = 0;
      h.api.command({ type: "pingCursor" });
      expect(h.cursorPing.getAttribute("data-active")).toBe("true");
      expect(h.wsSent).toContainEqual(expect.objectContaining({ type: "mouse", action: "move" }));

      vi.advanceTimersByTime(550);
      expect(h.cursorPing.getAttribute("data-active")).toBeNull();

      h.api.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("supports 2-finger pinch-to-zoom (1x-4x), viewport pan clamping, zoomed edge auto-pan, and resetZoom", () => {
    const h = createBrowserHarness({ left: 0, top: 0, width: 400, height: 800 });

    // Pinch out: initial distance 100 -> 250 => 2.5x zoom around midpoint (200, 400).
    h.pointerEvent("pointerdown", 1, 150, 400);
    h.pointerEvent("pointerdown", 2, 250, 400);
    h.advanceTime(100);
    h.pointerEvent("pointermove", 1, 75, 400);
    h.pointerEvent("pointermove", 2, 325, 400);

    const zoomed = parseTransform(h.frame.style.transform);
    expect(zoomed.scale).toBeCloseTo(2.5, 2);
    // Clamped X: scaledW = 1000, stageW = 400 -> panX must stay in [-600, 0].
    expect(zoomed.tx).toBeGreaterThanOrEqual(-600);
    expect(zoomed.tx).toBeLessThanOrEqual(0);
    // Leading zoom update emitted immediately; rapid intermediate update is throttled until release.
    expect(h.postedMessages).toContainEqual({ type: "zoom", scale: 1.75 });

    // Release pinch fingers -> guaranteed final zoom scale message emitted.
    h.pointerEvent("pointerup", 1, 75, 400);
    h.pointerEvent("pointerup", 2, 325, 400);
    expect(h.postedMessages).toContainEqual({ type: "zoom", scale: 2.5 });

    // Direct touch maps coordinates accurately through the zoomed/panned viewport.
    h.wsSent.length = 0;
    h.api.command({
      type: "setMode",
      pointerMode: "direct",
      buttonOverride: null,
      modifiers: {},
    });
    h.pointerEvent("pointerdown", 9, 200, 400);
    h.pointerEvent("pointerup", 9, 200, 400);
    const directDown = h.wsSent.find(
      (m): m is { type: string; action: string; x: number; y: number } =>
        typeof m === "object" &&
        m !== null &&
        (m as { type?: string }).type === "mouse" &&
        (m as { action?: string }).action === "down",
    );
    expect(directDown?.x).toBeCloseTo(0.5, 2);
    expect(directDown?.y).toBeCloseTo(0.5, 2);

    // Switch back to trackpad and drag toward right edge to trigger zoomed edge auto-pan.
    h.api.command({
      type: "setMode",
      pointerMode: "trackpad",
      buttonOverride: null,
      modifiers: {},
    });
    const panBefore = parseTransform(h.frame.style.transform).tx;
    h.pointerEvent("pointerdown", 3, 100, 500);
    for (let step = 1; step <= 12; step++) {
      h.pointerEvent("pointermove", 3, 100 + step * 18, 500);
      h.flushRaf();
    }
    h.pointerEvent("pointerup", 3, 316, 500);

    const panAfter = parseTransform(h.frame.style.transform).tx;
    expect(panAfter).toBeLessThan(panBefore);
    expect(panAfter).toBeGreaterThanOrEqual(-600);

    // Explicit resetZoom snaps cleanly back to 1.0x and notifies RN.
    h.api.command({ type: "resetZoom" });
    expect(parseTransform(h.frame.style.transform)).toEqual({ tx: 0, ty: 0, scale: 1 });
    expect(h.postedMessages[h.postedMessages.length - 1]).toEqual({ type: "zoom", scale: 1 });

    // Pinching slightly (< 1.05) snaps back to 1.0 on release.
    h.pointerEvent("pointerdown", 4, 100, 400);
    h.pointerEvent("pointerdown", 5, 300, 400); // d0 = 200
    h.pointerEvent("pointermove", 4, 96, 400); // dist = 204 -> wait: >= 10px to lock pinch
    h.pointerEvent("pointermove", 5, 310, 400); // dist = 214 -> 1.07x -> locks pinch
    h.pointerEvent("pointermove", 5, 304, 400); // dist = 208 -> 1.04x (< 1.05)
    h.pointerEvent("pointerup", 4, 96, 400);
    h.pointerEvent("pointerup", 5, 304, 400);
    expect(parseTransform(h.frame.style.transform)).toEqual({ tx: 0, ty: 0, scale: 1 });

    h.api.stop();
  });

  it("keeps 2-finger parallel scroll as wheel, 2-finger tap as RMB, 3-finger drag as MMB, and routes latched modifier soft-keyboard input to key combos", () => {
    const h = createBrowserHarness({ left: 0, top: 0, width: 400, height: 800 });

    // 2-finger parallel move (distance unchanged = 100px, midpoint moved 24px down) -> wheel, NOT zoom.
    h.pointerEvent("pointerdown", 1, 150, 300);
    h.pointerEvent("pointerdown", 2, 250, 300);
    h.pointerEvent("pointermove", 1, 150, 324);
    h.pointerEvent("pointermove", 2, 250, 324);
    h.pointerEvent("pointerup", 1, 150, 324);
    h.pointerEvent("pointerup", 2, 250, 324);
    expect(parseTransform(h.frame.style.transform).scale).toBe(1);
    expect(h.wsSent).toContainEqual(expect.objectContaining({ type: "wheel" }));

    // 2-finger tap -> RMB click.
    h.wsSent.length = 0;
    h.pointerEvent("pointerdown", 10, 150, 300);
    h.pointerEvent("pointerdown", 11, 250, 300);
    h.advanceTime(60);
    h.pointerEvent("pointerup", 10, 151, 301);
    h.pointerEvent("pointerup", 11, 251, 301);
    expect(h.wsSent).toContainEqual(
      expect.objectContaining({ type: "mouse", action: "down", button: "right" }),
    );
    expect(h.wsSent).toContainEqual(
      expect.objectContaining({ type: "mouse", action: "up", button: "right" }),
    );

    // 3-finger drag -> MMB orbit drag.
    h.wsSent.length = 0;
    h.pointerEvent("pointerdown", 20, 100, 300);
    h.pointerEvent("pointerdown", 21, 200, 300);
    h.pointerEvent("pointerdown", 22, 300, 300);
    h.pointerEvent("pointermove", 20, 130, 315);
    h.pointerEvent("pointerup", 20, 130, 315);
    h.pointerEvent("pointerup", 21, 200, 300);
    h.pointerEvent("pointerup", 22, 300, 300);
    expect(h.wsSent).toContainEqual(
      expect.objectContaining({ type: "mouse", action: "down", button: "middle" }),
    );
    expect(h.wsSent).toContainEqual(
      expect.objectContaining({ type: "mouse", action: "up", button: "middle" }),
    );

    // Android soft keyboard input with latched Command (meta) sends key combo (⌘C, ⌘Space).
    h.wsSent.length = 0;
    h.api.command({
      type: "setMode",
      pointerMode: "trackpad",
      buttonOverride: null,
      modifiers: { meta: true },
    });
    h.textarea.value = "\u200bc";
    h.textarea.dispatch("input", new h.FakeInputEvent("input", { inputType: "insertText" }));
    h.textarea.value = "\u200b ";
    h.textarea.dispatch("input", new h.FakeInputEvent("input", { inputType: "insertText" }));
    expect(h.wsSent).toEqual([
      { type: "key", action: "press", key: "c", modifiers: { meta: true } },
      { type: "key", action: "press", key: "Space", modifiers: { meta: true } },
    ]);

    h.api.stop();
  });
});
