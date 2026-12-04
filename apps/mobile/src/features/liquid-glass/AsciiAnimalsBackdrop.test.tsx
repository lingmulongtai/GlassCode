import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";
import { act, useImperativeHandle, type ReactElement, type ReactNode, type Ref } from "react";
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
  asciiHook: {
    isReady: true,
    settings: null as AsciiAnimalsSettings | null,
    update: vi.fn(),
  },
  injectJavaScript: vi.fn<(script: string) => void>(),
  lastWebViewProps: null as Record<string, unknown> | null,
  wallpaperProps: [] as Array<Record<string, unknown>>,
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
  View: (props: {
    readonly children?: ReactNode;
    readonly pointerEvents?: string;
    readonly style?: unknown;
  }) => (
    <div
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
    useImperativeHandle(props.ref, () => ({
      injectJavaScript: (script: string) => {
        testState.injectJavaScript(script);
      },
    }));
    return (
      <div
        data-testid="ascii-webview"
        data-container-style={JSON.stringify(props.containerStyle)}
        data-style={JSON.stringify(props.style)}
      >
        {props.renderLoading?.()}
      </div>
    );
  },
}));

vi.mock("../../native/T3LiquidGlass", () => ({
  T3GlassWallpaperView: (props: Record<string, unknown>) => {
    testState.wallpaperProps.push(props);
    return (
      <div data-testid="glass-wallpaper" data-wallpaper-enabled={String(props.wallpaperEnabled)}>
        {props.children as ReactNode}
      </div>
    );
  },
}));

vi.mock("./LiquidGlassProvider", () => ({
  useLiquidGlass: () => ({
    wallpaper: { enabled: true, fileUri: "file:///tmp/wallpaper.jpg" },
  }),
}));

vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));

vi.mock("./useAsciiAnimalsSettings", () => ({
  useAsciiAnimalsSettings: () => testState.asciiHook,
}));

import {
  AsciiAnimalsBackdrop,
  AsciiAnimalsWebView,
  forwardAsciiAnimalsTap,
} from "./AsciiAnimalsBackdrop";
import { AndroidGlassWallpaperBackdrop, GlassWallpaperBackdrop } from "./GlassWallpaperBackdrop";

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
  testState.asciiHook = {
    isReady: true,
    settings: { ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: true },
    update: vi.fn(),
  };
  testState.injectJavaScript.mockClear();
  testState.lastWebViewProps = null;
  testState.wallpaperProps.length = 0;
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("AsciiAnimalsBackdrop", () => {
  it("pins both the wrapper View and WebView containerStyle to absoluteFill with a dark loading view", () => {
    const isAndroid = process.env.T3_MOBILE_TEST_PLATFORM === "android";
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
      isAndroid,
    );
  });

  it("records the ASCII Animals WebView as the live wallpaper and restores the photo when disabled", () => {
    const { container, render } = createMountedRoot();
    render(<AndroidGlassWallpaperBackdrop />);
    expect(
      container.querySelector('[data-testid="glass-wallpaper"] [data-testid="ascii-webview"]'),
    ).not.toBeNull();
    expect(testState.wallpaperProps.at(-1)?.liveChildren).toBe(true);

    testState.asciiHook = {
      isReady: true,
      settings: { ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: false },
      update: vi.fn(),
    };
    render(<AndroidGlassWallpaperBackdrop />);
    expect(container.querySelector('[data-testid="ascii-webview"]')).toBeNull();
    expect(container.querySelector('[data-testid="glass-wallpaper"]')).not.toBeNull();
    expect(testState.wallpaperProps.at(-1)?.wallpaperEnabled).toBe(true);
    expect(testState.wallpaperProps.at(-1)?.liveChildren).toBe(false);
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
});
