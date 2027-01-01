import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import {
  act,
  useImperativeHandle,
  useRef,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  DEFAULT_ASCII_ANIMALS_SETTINGS,
  type AsciiAnimalsSettings,
} from "../../lib/asciiAnimalsBackground";

const testState = vi.hoisted(() => ({
  absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } as const,
  flattenStyle: (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
      : ((style as Record<string, unknown> | null) ?? {}),
  platformOS: "android" as "android" | "ios",
  themeAppearance: "dark" as "dark" | "light",
  screenFocused: true,
  measureInWindow: null as
    | null
    | ((cb: (x: number, y: number, width: number, height: number) => void) => void),
  asciiHook: {
    isReady: true,
    settings: null as AsciiAnimalsSettings | null,
    update: vi.fn(),
  },
  injectJavaScript: vi.fn<(script: string) => void>(),
  injectJavaScriptById: new Map<string, ReturnType<typeof vi.fn<(script: string) => void>>>(),
  nextWebViewId: 0,
  lastWebViewProps: null as Record<string, unknown> | null,
  wallpaperProps: [] as Array<Record<string, unknown>>,
  updateAsciiBackdropFrame: vi.fn<(base64: string) => void>(),
  clearAsciiBackdropFrame: vi.fn<() => void>(),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return testState.platformOS;
    },
  },
  AppState: {
    currentState: "active",
    addEventListener: () => ({ remove: () => undefined }),
  },
  StyleSheet: {
    absoluteFill: testState.absoluteFill,
    create: <T extends Record<string, unknown>>(styles: T) => styles,
    flatten: (style: unknown): Record<string, unknown> => testState.flattenStyle(style),
  },
  useWindowDimensions: () => ({ width: 1024, height: 768 }),
  View: (props: {
    readonly ref?: Ref<unknown>;
    readonly children?: ReactNode;
    readonly pointerEvents?: string;
    readonly style?: unknown;
  }) => (
    <div
      ref={(node) => {
        if (node && testState.measureInWindow) {
          (
            node as unknown as {
              measureInWindow?: typeof testState.measureInWindow;
            }
          ).measureInWindow = testState.measureInWindow;
        }
        if (typeof props.ref === "function") {
          props.ref(node);
        } else if (props.ref && typeof props.ref === "object") {
          (props.ref as { current: unknown }).current = node;
        }
      }}
      data-testid="ascii-backdrop-wrapper"
      data-pointer-events={props.pointerEvents ?? ""}
      style={testState.flattenStyle(props.style) as React.CSSProperties}
    >
      {props.children}
    </div>
  ),
}));

vi.mock("react-native-webview", () => ({
  WebView: function MockWebView(
    props: {
      readonly ref?: Ref<{ injectJavaScript: (script: string) => void }>;
      readonly containerStyle?: unknown;
      readonly style?: unknown;
      readonly renderLoading?: () => ReactElement;
    } & Record<string, unknown>,
  ) {
    testState.lastWebViewProps = props;
    const idRef = useRef<string | null>(null);
    if (idRef.current === null) {
      idRef.current = `wv-${++testState.nextWebViewId}`;
      testState.injectJavaScriptById.set(idRef.current, vi.fn<(script: string) => void>());
    }
    const id = idRef.current;
    useImperativeHandle(props.ref, () => ({
      injectJavaScript: (script: string) => {
        testState.injectJavaScript(script);
        testState.injectJavaScriptById.get(id)?.(script);
      },
    }));
    return (
      <div
        data-testid="ascii-webview"
        data-webview-id={id}
        data-container-style={JSON.stringify(props.containerStyle)}
        data-style={JSON.stringify(props.style)}
      >
        {props.renderLoading?.()}
      </div>
    );
  },
}));

vi.mock("../../components/ui/ScreenContent", () => ({
  useOptionalScreenFocused: () => testState.screenFocused,
}));

vi.mock("../../native/T3LiquidGlass", () => ({
  T3GlassWallpaperView: (props: Record<string, unknown>) => {
    testState.wallpaperProps.push(props);
    return (
      <div
        data-testid="glass-wallpaper"
        data-wallpaper-enabled={String(props.wallpaperEnabled)}
        data-live-frame-mode={String(Boolean(props.liveFrameMode))}
      />
    );
  },
  updateAsciiBackdropFrame: (base64: string) => testState.updateAsciiBackdropFrame(base64),
  clearAsciiBackdropFrame: () => testState.clearAsciiBackdropFrame(),
}));

vi.mock("./LiquidGlassProvider", () => ({
  useLiquidGlass: () => ({
    wallpaper: { enabled: true, fileUri: "file:///tmp/wallpaper.jpg" },
  }),
}));

vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: testState.themeAppearance }),
}));

vi.mock("./useAsciiAnimalsSettings", () => ({
  useAsciiAnimalsSettings: () => testState.asciiHook,
}));

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import {
  AsciiAnimalsBackdrop,
  AsciiAnimalsWebView,
  forwardAsciiAnimalsTap,
  isAsciiAnimalsOccludingRoute,
  setAsciiAnimalsRouteOccluded,
} from "./AsciiAnimalsBackdrop";
import {
  AndroidGlassWallpaperBackdrop,
  GlassWallpaperBackdrop,
  IosGlassWallpaperBackdrop,
} from "./GlassWallpaperBackdrop";

const roots: Root[] = [];

function createMountedRoot() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  return {
    container,
    render: (element: ReactNode) => act(() => root.render(element)),
  };
}

beforeEach(() => {
  const isAndroid = process.env.T3_MOBILE_TEST_PLATFORM === "android";
  testState.platformOS = isAndroid ? "android" : "ios";
  testState.themeAppearance = "dark";
  testState.screenFocused = true;
  testState.measureInWindow = null;
  testState.asciiHook = {
    isReady: true,
    settings: { ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true },
    update: vi.fn(),
  };
  testState.injectJavaScript.mockClear();
  testState.injectJavaScriptById.clear();
  testState.nextWebViewId = 0;
  testState.lastWebViewProps = null;
  testState.wallpaperProps.length = 0;
});

afterEach(() => {
  setAsciiAnimalsRouteOccluded(false);
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("AsciiAnimalsBackdrop", () => {
  it("pins both the wrapper View and WebView containerStyle to absoluteFill with a dark loading view", () => {
    const { container, render } = createMountedRoot();
    render(<AsciiAnimalsWebView settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true }} />);

    const wrapper = container.querySelector('[data-testid="ascii-backdrop-wrapper"]');
    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute("data-pointer-events")).toBe("none");
    expect((wrapper as HTMLElement).style.position).toBe("absolute");
    expect((wrapper as HTMLElement).style.top).toBe("0px");
    expect((wrapper as HTMLElement).style.right).toBe("0px");
    expect((wrapper as HTMLElement).style.bottom).toBe("0px");
    expect((wrapper as HTMLElement).style.left).toBe("0px");

    const webView = container.querySelector('[data-testid="ascii-webview"]');
    expect(webView).not.toBeNull();
    expect(testState.lastWebViewProps?.containerStyle).toEqual(testState.absoluteFill);
    expect(testState.lastWebViewProps?.style).toEqual({
      flex: 1,
      backgroundColor: "#0a0c11",
    });

    const loadingFallback = webView?.querySelector('[data-testid="ascii-backdrop-wrapper"]');
    expect(loadingFallback).not.toBeNull();
    expect((loadingFallback as HTMLElement).style.backgroundColor).toBe("rgb(10, 12, 17)");

    const backdropRoot = createMountedRoot();
    backdropRoot.render(
      <>
        <AsciiAnimalsBackdrop />
        <GlassWallpaperBackdrop />
      </>,
    );
    expect(Boolean(backdropRoot.container.querySelector('[data-testid="ascii-webview"]'))).toBe(
      true,
    );
  });

  it("switches T3GlassWallpaperView to liveFrameMode while ASCII Animals is active and restores wallpaper when disabled", () => {
    testState.platformOS = "android";
    const { container, render } = createMountedRoot();
    render(<AndroidGlassWallpaperBackdrop />);
    expect(container.querySelector('[data-testid="ascii-webview"]')).not.toBeNull();
    const liveWallpaper = container.querySelector('[data-testid="glass-wallpaper"]');
    expect(liveWallpaper).not.toBeNull();
    expect(liveWallpaper?.getAttribute("data-live-frame-mode")).toBe("true");
    expect(liveWallpaper?.getAttribute("data-wallpaper-enabled")).toBe("false");

    const onMessage = testState.lastWebViewProps?.onMessage as
      | ((event: { nativeEvent: { data: string } }) => void)
      | undefined;
    expect(onMessage).toBeTypeOf("function");
    testState.updateAsciiBackdropFrame.mockClear();
    onMessage?.({ nativeEvent: { data: "t3AsciiFrame:AAAA" } });
    expect(testState.updateAsciiBackdropFrame).toHaveBeenCalledWith("AAAA");

    testState.asciiHook = {
      isReady: true,
      settings: { ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: false },
      update: vi.fn(),
    };
    render(<AndroidGlassWallpaperBackdrop />);
    expect(container.querySelector('[data-testid="ascii-webview"]')).toBeNull();
    expect(container.querySelector('[data-testid="glass-wallpaper"]')).not.toBeNull();
    expect(testState.wallpaperProps.at(-1)?.wallpaperEnabled).toBe(true);
    expect(testState.wallpaperProps.at(-1)?.liveFrameMode).toBeUndefined();
  });

  it("forwards tap coordinates only when tapInteraction is enabled", () => {
    const { render } = createMountedRoot();
    render(
      <AsciiAnimalsWebView
        settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true, tapInteraction: true }}
      />,
    );
    testState.injectJavaScript.mockClear();

    forwardAsciiAnimalsTap(180, 640);
    expect(testState.injectJavaScript).toHaveBeenCalledWith(
      "window.__asciiAnimalsTap?.(180,640);true;",
    );

    testState.injectJavaScript.mockClear();
    render(
      <AsciiAnimalsWebView
        settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true, tapInteraction: false }}
      />,
    );
    testState.injectJavaScript.mockClear();

    forwardAsciiAnimalsTap(120, 320);
    expect(testState.injectJavaScript).not.toHaveBeenCalled();
  });

  it("configures world desynchronized swapchain, scaled bokeh buffer, and skips hidden clock interval", () => {
    const mobileRelative = NodePath.resolve(
      process.cwd(),
      "src/features/liquid-glass/asciiAnimalsHost.browser.js",
    );
    const hostPath = NodeFS.existsSync(mobileRelative)
      ? mobileRelative
      : NodePath.resolve(
          process.cwd(),
          "apps/mobile/src/features/liquid-glass/asciiAnimalsHost.browser.js",
        );
    const hostSource = NodeFS.readFileSync(hostPath, "utf8");
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origSetInterval = window.setInterval;
    const origRaf = window.requestAnimationFrame;
    const origDprDesc = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");

    const world = document.createElement("canvas");
    world.id = "world";
    const bokeh = document.createElement("canvas");
    bokeh.id = "bokeh";
    document.body.append(world, bokeh);

    const worldCalls: Array<{ type: string; attrs: unknown }> = [];
    const bokehClearCalls: number[] = [];
    const bokehDrawCalls: number[][] = [];
    const scheduledIntervals: Array<string> = [];

    HTMLCanvasElement.prototype.getContext = function mockGetContext(
      this: HTMLCanvasElement,
      type: string,
      attrs?: unknown,
    ) {
      if (this.id === "world") {
        worldCalls.push({ type, attrs });
        return { canvas: this } as unknown as RenderingContext;
      }
      if (this.id === "bokeh") {
        return {
          canvas: this,
          clearRect: (_x: number, _y: number, w: number, h: number) => {
            bokehClearCalls.push(w * h);
          },
          drawImage: (_img: unknown, dx: number, dy: number, dw: number, dh: number) => {
            bokehDrawCalls.push([dx, dy, dw, dh]);
          },
        } as unknown as RenderingContext;
      }
      return origGetContext.call(this, type as "2d");
    } as typeof HTMLCanvasElement.prototype.getContext;
    window.setInterval = ((fn: TimerHandler) => {
      scheduledIntervals.push(typeof fn === "function" ? fn.name : "string");
      return 42;
    }) as typeof window.setInterval;
    window.requestAnimationFrame = vi.fn(() => 1);
    (window as unknown as { __ASCII_ANIMALS_INIT__?: unknown }).__ASCII_ANIMALS_INIT__ = {
      settings: { bokeh: true },
      host: { maxFps: 30, renderScale: 0.75, paused: false },
    };

    try {
      // Execute the host shim in the active jsdom window.
      NodeVM.runInNewContext(hostSource, {
        window,
        document,
        HTMLCanvasElement,
        Event,
        Object,
        Math,
      });

      const worldCtx = world.getContext("2d", { alpha: false });
      expect(worldCtx).not.toBeNull();
      expect(worldCalls[0]).toEqual({
        type: "2d",
        attrs: { alpha: false, desynchronized: true },
      });

      const bctx = bokeh.getContext("2d")!;
      bokeh.width = 1000;
      bokeh.height = 2000;
      expect(bokeh.width).toBe(1000);
      expect(bokeh.height).toBe(2000);
      const rawWDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "width")!;
      const rawHDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "height")!;
      expect(rawWDesc.get!.call(bokeh)).toBe(350);
      expect(rawHDesc.get!.call(bokeh)).toBe(700);

      // Empty bokeh layer skips initial clearRect, then draws & clears using scaled backing coordinates.
      bctx.clearRect(0, 0, 1000, 2000);
      expect(bokehClearCalls).toHaveLength(0);
      bctx.drawImage(world, 0, 0, 1000, 2000);
      expect(bokehDrawCalls[0]).toEqual([0, 0, 350, 700]);
      bctx.clearRect(0, 0, 1000, 2000);
      expect(bokehClearCalls).toEqual([350 * 700]);

      // Toggling bokeh off hides the blurred canvas layer; toggling back on restores it.
      const apply = (window as unknown as { __asciiAnimalsApply: (v: unknown) => void })
        .__asciiAnimalsApply;
      apply({ settings: { bokeh: false } });
      expect(bokeh.style.display).toBe("none");
      apply({ settings: { bokeh: true } });
      expect(bokeh.style.display).toBe("");

      // Suppresses hidden updateClock 1s DOM timer.
      function updateClock() {}
      expect(window.setInterval(updateClock, 1000)).toBe(0);
      expect(scheduledIntervals).toEqual([]);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      window.setInterval = origSetInterval;
      window.requestAnimationFrame = origRaf;
      if (origDprDesc) Object.defineProperty(window, "devicePixelRatio", origDprDesc);
      delete (window as unknown as { __ASCII_ANIMALS_INIT__?: unknown }).__ASCII_ANIMALS_INIT__;
      delete (window as unknown as { __asciiAnimalsApply?: unknown }).__asciiAnimalsApply;
      delete (window as unknown as { __asciiAnimalsTap?: unknown }).__asciiAnimalsTap;
      delete (window as unknown as { chrome?: unknown }).chrome;
    }
  });

  it("sleeps with setTimeout instead of busy-spinning nativeRaf at high refresh rates", () => {
    const mobileRelative = NodePath.resolve(
      process.cwd(),
      "src/features/liquid-glass/asciiAnimalsHost.browser.js",
    );
    const hostPath = NodeFS.existsSync(mobileRelative)
      ? mobileRelative
      : NodePath.resolve(
          process.cwd(),
          "apps/mobile/src/features/liquid-glass/asciiAnimalsHost.browser.js",
        );
    const hostSource = NodeFS.readFileSync(hostPath, "utf8");
    const origRaf = window.requestAnimationFrame;
    const origSetTimeout = window.setTimeout;
    const origClearTimeout = window.clearTimeout;
    const origDprDesc = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");

    const rafQueue: Array<FrameRequestCallback> = [];
    const timeouts: Array<{ id: number; fn: () => void; delay: number }> = [];
    let nextTimeoutId = 1;
    const clearedTimeouts: number[] = [];

    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    window.setTimeout = ((fn: () => void, delay?: number) => {
      const id = nextTimeoutId++;
      timeouts.push({ id, fn, delay: delay ?? 0 });
      return id;
    }) as unknown as typeof window.setTimeout;
    window.clearTimeout = ((id: number) => {
      clearedTimeouts.push(id);
    }) as unknown as typeof window.clearTimeout;
    (window as unknown as { __ASCII_ANIMALS_INIT__?: unknown }).__ASCII_ANIMALS_INIT__ = {
      settings: { bokeh: false },
      host: { maxFps: 30, renderScale: 0.75, paused: false },
    };

    try {
      NodeVM.runInNewContext(hostSource, {
        window,
        document,
        HTMLCanvasElement,
        Event,
        Object,
        Math,
      });

      const draw = vi.fn();
      window.requestAnimationFrame(draw);
      // First frame draws immediately at t=100.
      rafQueue.shift()!(100);
      expect(draw).toHaveBeenCalledTimes(1);

      // Next 120Hz vsync arrives 8ms later (remaining ~25.33ms > 4ms): schedules setTimeout instead of spinning nativeRaf.
      window.requestAnimationFrame(draw);
      expect(rafQueue).toHaveLength(1);
      rafQueue.shift()!(108);
      expect(draw).toHaveBeenCalledTimes(1);
      expect(rafQueue).toHaveLength(0);
      expect(timeouts).toHaveLength(1);
      expect(timeouts[0]!.delay).toBeCloseTo(1000 / 30 - 8 - 4, 2);

      // When sleep timer fires, it re-aligns via nativeRaf and draws at the target frame boundary.
      timeouts.shift()!.fn();
      expect(rafQueue).toHaveLength(1);
      rafQueue.shift()!(134);
      expect(draw).toHaveBeenCalledTimes(2);

      // Pausing while sleeping clears the timer and resumes cleanly on unpause.
      window.requestAnimationFrame(draw);
      rafQueue.shift()!(142);
      expect(timeouts).toHaveLength(1);
      const pendingId = timeouts[0]!.id;
      const apply = (window as unknown as { __asciiAnimalsApply: (v: unknown) => void })
        .__asciiAnimalsApply;
      apply({ host: { maxFps: 30, renderScale: 0.75, paused: true } });
      expect(clearedTimeouts).toContain(pendingId);
      apply({ host: { maxFps: 30, renderScale: 0.75, paused: false } });
      expect(rafQueue).toHaveLength(1);
      rafQueue.shift()!(200);
      expect(draw).toHaveBeenCalledTimes(3);
    } finally {
      window.requestAnimationFrame = origRaf;
      window.setTimeout = origSetTimeout;
      window.clearTimeout = origClearTimeout;
      if (origDprDesc) Object.defineProperty(window, "devicePixelRatio", origDprDesc);
      delete (window as unknown as { __ASCII_ANIMALS_INIT__?: unknown }).__ASCII_ANIMALS_INIT__;
      delete (window as unknown as { __asciiAnimalsApply?: unknown }).__asciiAnimalsApply;
      delete (window as unknown as { __asciiAnimalsTap?: unknown }).__asciiAnimalsTap;
      delete (window as unknown as { chrome?: unknown }).chrome;
    }
  });

  it("pauses the WebView when covered by an opaque full-screen route and resumes when uncovered", () => {
    const { render } = createMountedRoot();
    render(<AsciiAnimalsWebView settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true }} />);
    testState.injectJavaScript.mockClear();

    act(() => setAsciiAnimalsRouteOccluded(true));
    expect(testState.injectJavaScript).toHaveBeenCalledTimes(1);
    expect(testState.injectJavaScript.mock.calls[0]![0]).toContain('"paused":true');

    testState.injectJavaScript.mockClear();
    act(() => setAsciiAnimalsRouteOccluded(false));
    expect(testState.injectJavaScript).toHaveBeenCalledTimes(1);
    expect(testState.injectJavaScript.mock.calls[0]![0]).toContain('"paused":false');
  });

  it("pauses when screen focus, tab activity, or explicit paused prop is false", () => {
    const { render } = createMountedRoot();
    render(
      <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
        <AsciiAnimalsWebView settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true }} />
      </NativeWorkspaceTabActivityContext>,
    );
    testState.injectJavaScript.mockClear();

    render(
      <NativeWorkspaceTabActivityContext value={{ active: false, isActive: () => false }}>
        <AsciiAnimalsWebView settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true }} />
      </NativeWorkspaceTabActivityContext>,
    );
    expect(testState.injectJavaScript.mock.calls.at(-1)?.[0]).toContain('"paused":true');

    testState.injectJavaScript.mockClear();
    testState.screenFocused = false;
    render(
      <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
        <AsciiAnimalsWebView settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true }} />
      </NativeWorkspaceTabActivityContext>,
    );
    expect(testState.injectJavaScript).not.toHaveBeenCalled();

    testState.screenFocused = true;
    render(
      <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
        <AsciiAnimalsWebView settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true }} />
      </NativeWorkspaceTabActivityContext>,
    );
    expect(testState.injectJavaScript.mock.calls.at(-1)?.[0]).toContain('"paused":false');

    testState.injectJavaScript.mockClear();
    render(
      <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
        <AsciiAnimalsWebView
          settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true }}
          paused
        />
      </NativeWorkspaceTabActivityContext>,
    );
    expect(testState.injectJavaScript.mock.calls.at(-1)?.[0]).toContain('"paused":true');
  });

  it("preserves underlying screen tap forwarding when a pushed screen unmounts", () => {
    const homeRoot = createMountedRoot();
    const threadRoot = createMountedRoot();
    const settings = { ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true, tapInteraction: true };

    homeRoot.render(<AsciiAnimalsWebView settings={settings} />);
    const homeId = homeRoot.container
      .querySelector('[data-testid="ascii-webview"]')!
      .getAttribute("data-webview-id")!;

    threadRoot.render(<AsciiAnimalsWebView settings={settings} />);
    const threadId = threadRoot.container
      .querySelector('[data-testid="ascii-webview"]')!
      .getAttribute("data-webview-id")!;

    const homeInject = testState.injectJavaScriptById.get(homeId)!;
    const threadInject = testState.injectJavaScriptById.get(threadId)!;
    homeInject.mockClear();
    threadInject.mockClear();

    forwardAsciiAnimalsTap(100, 200);
    expect(threadInject).toHaveBeenCalledWith("window.__asciiAnimalsTap?.(100,200);true;");
    expect(homeInject).not.toHaveBeenCalled();

    // Popping Thread must remove only Thread's registration and keep Home's tap forwarder intact.
    threadRoot.render(null);
    homeInject.mockClear();
    threadInject.mockClear();

    forwardAsciiAnimalsTap(240, 360);
    expect(homeInject).toHaveBeenCalledWith("window.__asciiAnimalsTap?.(240,360);true;");
    expect(threadInject).not.toHaveBeenCalled();
  });

  it("marks genuinely opaque fullscreen routes as occluding while keeping translucent Liquid Glass routes alive", () => {
    expect(isAsciiAnimalsOccludingRoute("ThreadDevicePreview")).toBe(true);
    expect(isAsciiAnimalsOccludingRoute("ThreadBrowserPreview")).toBe(true);
    expect(isAsciiAnimalsOccludingRoute("ThreadAttachment")).toBe(true);
    expect(isAsciiAnimalsOccludingRoute("SettingsLegal")).toBe(true);
    expect(isAsciiAnimalsOccludingRoute("Wrapped")).toBe(true);
    expect(isAsciiAnimalsOccludingRoute("Welcome")).toBe(true);
    expect(isAsciiAnimalsOccludingRoute("PullRequest")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("PullRequestFile")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("PullRequestDiscussion")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("ActionsRun")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("ThreadFiles")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("ThreadMediaGallery")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("Home")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("Thread")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("SettingsLabs")).toBe(false);
    expect(isAsciiAnimalsOccludingRoute("SettingsAppearance")).toBe(false);
  });

  it("uses dark auxiliary ASCII backdrop even in light mode to avoid a black/white iPad split seam", () => {
    testState.platformOS = "ios";
    testState.themeAppearance = "light";
    const { container, render } = createMountedRoot();
    render(<IosGlassWallpaperBackdrop tone="navigation" disableAsciiWebView />);

    const wrappers = container.querySelectorAll('[data-testid="ascii-backdrop-wrapper"]');
    expect(wrappers.length).toBe(2);
    expect((wrappers[0] as HTMLElement).style.backgroundColor).toBe("rgb(10, 12, 17)");
    expect((wrappers[1] as HTMLElement).style.backgroundColor).toBe("rgba(6, 10, 20, 0.42)");
  });

  it("checks window frame bounds and offsets split-column taps via measureInWindow and backdropOffsetX", () => {
    testState.measureInWindow = (cb) => cb(320, 44, 704, 724);
    const { render } = createMountedRoot();
    render(
      <AsciiAnimalsWebView
        settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true, tapInteraction: true }}
        backdropOffsetX={320}
      />,
    );
    testState.injectJavaScript.mockClear();

    // Taps outside the split column's window frame are ignored.
    forwardAsciiAnimalsTap(120, 300);
    forwardAsciiAnimalsTap(1050, 300);
    forwardAsciiAnimalsTap(500, 10);
    forwardAsciiAnimalsTap(500, 800);
    expect(testState.injectJavaScript).not.toHaveBeenCalled();

    // Tap inside the split column is translated to WebView-local coordinates.
    forwardAsciiAnimalsTap(500, 344);
    expect(testState.injectJavaScript).toHaveBeenCalledWith(
      "window.__asciiAnimalsTap?.(180,300);true;",
    );

    // Fallback path when measureInWindow is unavailable uses backdropOffsetX.
    testState.measureInWindow = null;
    const fallbackRoot = createMountedRoot();
    fallbackRoot.render(
      <AsciiAnimalsWebView
        settings={{ ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true, tapInteraction: true }}
        backdropOffsetX={320}
      />,
    );
    testState.injectJavaScript.mockClear();

    forwardAsciiAnimalsTap(100, 260);
    expect(testState.injectJavaScript).not.toHaveBeenCalled();

    forwardAsciiAnimalsTap(520, 260);
    expect(testState.injectJavaScript).toHaveBeenCalledWith(
      "window.__asciiAnimalsTap?.(200,260);true;",
    );
  });

  it("captures backdrop frames 1:1 at 30fps and switches to direct MessagePort once initialized", () => {
    const mobileRelative = NodePath.resolve(
      process.cwd(),
      "src/features/liquid-glass/asciiAnimalsHost.browser.js",
    );
    const hostPath = NodeFS.existsSync(mobileRelative)
      ? mobileRelative
      : NodePath.resolve(
          process.cwd(),
          "apps/mobile/src/features/liquid-glass/asciiAnimalsHost.browser.js",
        );
    const hostSource = NodeFS.readFileSync(hostPath, "utf8");
    const origRaf = window.requestAnimationFrame;
    const origDprDesc = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    const origAddEventListener = window.addEventListener;
    const origReactNativeWebView = (
      window as unknown as { ReactNativeWebView?: { postMessage: (msg: string) => void } }
    ).ReactNativeWebView;

    const rafQueue: Array<FrameRequestCallback> = [];
    const messageListeners: Array<(event: { data: unknown; ports?: unknown[] }) => void> = [];
    const rnMessages: string[] = [];
    const directMessages: string[] = [];

    const world = document.createElement("canvas");
    world.id = "world";
    world.width = 400;
    world.height = 800;
    document.body.append(world);

    HTMLCanvasElement.prototype.getContext = function mockGetContext(this: HTMLCanvasElement) {
      return {
        canvas: this,
        fillStyle: "",
        fillRect: () => undefined,
        drawImage: () => undefined,
      } as unknown as RenderingContext;
    } as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = () => "data:image/jpeg;base64,QUFBQQ==";
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    window.addEventListener = ((type: string, cb: unknown) => {
      if (type === "message" && typeof cb === "function") {
        messageListeners.push(cb as (event: { data: unknown; ports?: unknown[] }) => void);
      }
    }) as typeof window.addEventListener;
    (
      window as unknown as { ReactNativeWebView?: { postMessage: (msg: string) => void } }
    ).ReactNativeWebView = {
      postMessage: (msg: string) => rnMessages.push(msg),
    };
    (window as unknown as { __ASCII_ANIMALS_INIT__?: unknown }).__ASCII_ANIMALS_INIT__ = {
      settings: { bokeh: false },
      host: { maxFps: 30, renderScale: 0.75, paused: false, captureBackdrop: true },
    };

    try {
      NodeVM.runInNewContext(hostSource, {
        window,
        document,
        HTMLCanvasElement,
        Event,
        Object,
        Math,
      });

      const draw = vi.fn();
      // Frame 1 at t=100ms uses ReactNativeWebView fallback before direct MessagePort attaches.
      window.requestAnimationFrame(draw);
      rafQueue.shift()!(100);
      expect(rnMessages).toEqual(["t3AsciiFrame:QUFBQQ=="]);

      // Frame 2 at t=133.4ms (33.4ms later, 30fps) MUST NOT be throttled by the old 100ms gate.
      window.requestAnimationFrame(draw);
      rafQueue.shift()!(133.4);
      expect(rnMessages).toHaveLength(2);

      // Native T3GlassWallpaperView transfers a direct WebMessagePort.
      expect(messageListeners).toHaveLength(1);
      messageListeners[0]!({
        data: "t3AsciiPortInit",
        ports: [{ postMessage: (payload: string) => directMessages.push(payload) }],
      });

      // Frame 3 at t=166.8ms bypasses ReactNativeWebView completely via directPort.
      window.requestAnimationFrame(draw);
      rafQueue.shift()!(166.8);
      expect(rnMessages).toHaveLength(2);
      expect(directMessages).toEqual(["QUFBQQ=="]);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toDataURL = origToDataURL;
      window.requestAnimationFrame = origRaf;
      window.addEventListener = origAddEventListener;
      if (origDprDesc) Object.defineProperty(window, "devicePixelRatio", origDprDesc);
      (
        window as unknown as { ReactNativeWebView?: { postMessage: (msg: string) => void } }
      ).ReactNativeWebView = origReactNativeWebView;
      delete (window as unknown as { __ASCII_ANIMALS_INIT__?: unknown }).__ASCII_ANIMALS_INIT__;
      delete (window as unknown as { __asciiAnimalsApply?: unknown }).__asciiAnimalsApply;
      delete (window as unknown as { __asciiAnimalsTap?: unknown }).__asciiAnimalsTap;
      delete (window as unknown as { chrome?: unknown }).chrome;
    }
  });
});
