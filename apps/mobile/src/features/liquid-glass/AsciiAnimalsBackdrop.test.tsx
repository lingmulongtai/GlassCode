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
      <div data-testid="glass-wallpaper" data-wallpaper-enabled={String(props.wallpaperEnabled)} />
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

  it("unmounts T3GlassWallpaperView when ASCII Animals is active and restores it when disabled", () => {
    const { container, render } = createMountedRoot();
    render(<AndroidGlassWallpaperBackdrop />);
    expect(container.querySelector('[data-testid="ascii-webview"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="glass-wallpaper"]')).toBeNull();

    testState.asciiHook = {
      isReady: true,
      settings: { ...DEFAULT_ASCII_ANIMALS_SETTINGS, enabled: false },
      update: vi.fn(),
    };
    render(<AndroidGlassWallpaperBackdrop />);
    expect(container.querySelector('[data-testid="ascii-webview"]')).toBeNull();
    expect(container.querySelector('[data-testid="glass-wallpaper"]')).not.toBeNull();
    expect(testState.wallpaperProps.at(-1)?.wallpaperEnabled).toBe(true);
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
});
