import { createRef, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ViewInstance } from "react-native";
import { afterEach, expect, it, vi } from "vite-plus/test";

const nativeViewSpy = vi.fn<(props: Record<string, unknown>) => void>();
const outerViewSpy = vi.fn<(props: Record<string, unknown>) => void>();
const iosGlassViewSpy = vi.fn<(props: Record<string, unknown>) => void>();
const fakeHostInstance = { __nativeTag: 42 } as unknown as ViewInstance;
const testState = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
  glassApiAvailable: false,
  themeAppearance: "dark" as "dark" | "light",
  asciiAnimalsEnabled: false,
}));

vi.mock("expo-glass-effect", () => ({
  GlassView: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    iosGlassViewSpy(props);
    return <div data-ios-glass-view="true">{props.children}</div>;
  },
  isGlassEffectAPIAvailable: () => testState.glassApiAvailable,
}));

vi.mock("uniwind", () => ({
  withUniwind: <T,>(Component: T) => Component,
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return testState.os;
    },
  },
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    flatten: (style: unknown) => {
      if (!style) return undefined;
      if (Array.isArray(style)) {
        return Object.assign({}, ...style.filter(Boolean));
      }
      return style;
    },
  },
  View: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    outerViewSpy(props);
    return <div data-outer-view="true">{props.children}</div>;
  },
}));

vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    asciiAnimalsEnabled: testState.asciiAnimalsEnabled,
    themeAppearance: testState.themeAppearance,
    themeVariables: { "--color-glass-fallback": "#181d2a" },
  }),
}));

vi.mock("./GlassBackdrop", () => ({
  GlassBackdrop: () => null,
}));

vi.mock("../../native/T3LiquidGlass", () => ({
  nativeArgbColor: (value: string | undefined) => value ?? "",
  T3GlassSurfaceView: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    nativeViewSpy(props);
    return <div data-native-glass-surface="true">{props.children}</div>;
  },
}));

import { PaneSheetChromeContext } from "./GlassHeaderOverlayContext";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "./GlassSurface";
import { PickerGlassCard } from "./PickerGlassCard";

afterEach(() => {
  nativeViewSpy.mockClear();
  outerViewSpy.mockClear();
  iosGlassViewSpy.mockClear();
  testState.os = "android";
  testState.glassApiAvailable = false;
  testState.themeAppearance = "dark";
  testState.asciiAnimalsEnabled = false;
});

it("renders T3GlassSurfaceView directly as the Android host and forwards ref, cornerRadius, and children", () => {
  const hostRef = createRef<ViewInstance>();
  const markup = renderToStaticMarkup(
    <GlassSurface
      ref={hostRef}
      cornerRadius={18}
      pointerEvents="none"
      style={{ borderRadius: 18, height: 56 }}
    >
      <span>composer</span>
    </GlassSurface>,
  );

  expect(outerViewSpy).not.toHaveBeenCalled();
  expect(nativeViewSpy).toHaveBeenCalledTimes(1);
  const nativeProps = nativeViewSpy.mock.calls[0]?.[0];
  expect(nativeProps).toMatchObject({
    backdropChannel: "beneath",
    nested: false,
    cornerRadius: 18,
    followStyleBorderRadius: true,
    pointerEvents: "none",
    collapsable: false,
  });
  expect(markup).toContain('data-native-glass-surface="true"');
  expect(markup).toContain("composer");

  // Reanimated attaches animatedProps to the host resolved from ref; unwrap Expo's getNativeRef().
  const forwardedRef = nativeProps?.ref as ((instance: unknown) => void) | undefined;
  expect(typeof forwardedRef).toBe("function");
  forwardedRef?.({ getNativeRef: () => fakeHostInstance });
  expect(hostRef.current).toBe(fakeHostInstance);
  forwardedRef?.(null);
  expect(hostRef.current).toBeNull();
});

it("forwards direct native instances without getNativeRef and propagates depth to nested surfaces", () => {
  const refCalls: Array<ViewInstance | null> = [];
  renderToStaticMarkup(
    <GlassSurface
      ref={(instance) => {
        refCalls.push(instance);
      }}
      cornerRadius={24}
    >
      <GlassSurface cornerRadius={12}>
        <span>inner</span>
      </GlassSurface>
    </GlassSurface>,
  );

  expect(nativeViewSpy).toHaveBeenCalledTimes(2);
  const outerProps = nativeViewSpy.mock.calls[0]?.[0];
  const innerProps = nativeViewSpy.mock.calls[1]?.[0];
  expect(outerProps).toMatchObject({
    backdropChannel: "beneath",
    nested: false,
    cornerRadius: 24,
  });
  expect(innerProps).toMatchObject({
    backdropChannel: "none",
    nested: true,
    cornerRadius: 12,
  });
  const forwardedRef = outerProps?.ref as ((instance: unknown) => void) | undefined;
  forwardedRef?.(fakeHostInstance);
  forwardedRef?.(null);
  expect(refCalls).toEqual([fakeHostInstance, null]);
});

it("avoids clobbering className borderRadius when cornerRadius prop is omitted", () => {
  renderToStaticMarkup(
    <GlassSurface className="rounded-xl">
      <span>pill</span>
    </GlassSurface>,
  );

  const passedStyle = nativeViewSpy.mock.calls[0]?.[0]?.style as readonly unknown[];
  expect(passedStyle[0]).toEqual({ overflow: "hidden" });
});

it("forwards openEdges to T3GlassSurfaceView for seamless split headers", () => {
  renderToStaticMarkup(
    <GlassSurface openEdges={{ left: true, right: false }} cornerRadius={24}>
      <span>header</span>
    </GlassSurface>,
  );

  expect(nativeViewSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      openEdges: { left: true, right: false },
    }),
  );
});

it("nests wallpaper-channel cards inside PaneSheetChromeContext while keeping content-channel glass live", () => {
  renderToStaticMarkup(
    <PaneSheetChromeContext value>
      <GlassSurface backdropChannel="wallpaper" cornerRadius={26}>
        <span>section card</span>
      </GlassSurface>
      <GlassSurface backdropChannel="content" cornerRadius={24}>
        <span>hosted screen glass</span>
      </GlassSurface>
    </PaneSheetChromeContext>,
  );

  expect(nativeViewSpy).toHaveBeenCalledTimes(2);
  expect(nativeViewSpy.mock.calls[0]?.[0]).toMatchObject({
    backdropChannel: "none",
    nested: true,
    cornerRadius: 26,
  });
  expect(nativeViewSpy.mock.calls[1]?.[0]).toMatchObject({
    backdropChannel: "content",
    nested: false,
    cornerRadius: 24,
  });
});

it("renders shadeColor on Android as a pointerEvents-none absolute-fill View before children", () => {
  const markup = renderToStaticMarkup(
    <GlassSurface cornerRadius={22} shadeColor={ANDROID_DARK_FLOATING_GLASS_SHADE}>
      <span>panel content</span>
    </GlassSurface>,
  );

  expect(nativeViewSpy).toHaveBeenCalledTimes(1);
  expect(nativeViewSpy.mock.calls[0]?.[0]).not.toHaveProperty("shadeColor");
  expect(outerViewSpy).toHaveBeenCalledTimes(1);
  expect(outerViewSpy.mock.calls[0]?.[0]).toMatchObject({
    pointerEvents: "none",
    style: [
      { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
      { backgroundColor: ANDROID_DARK_FLOATING_GLASS_SHADE },
    ],
  });
  expect(markup.indexOf('data-outer-view="true"')).toBeLessThan(markup.indexOf("panel content"));
});

it("renders shadeColor on iOS as a pointerEvents-none absolute-fill View inside GlassView and fallback View", () => {
  testState.os = "ios";
  testState.glassApiAvailable = true;
  const glassMarkup = renderToStaticMarkup(
    <GlassSurface shadeColor={ANDROID_DARK_FLOATING_GLASS_SHADE}>
      <span>ios glass</span>
    </GlassSurface>,
  );
  expect(iosGlassViewSpy).toHaveBeenCalledTimes(1);
  expect(iosGlassViewSpy.mock.calls[0]?.[0]).not.toHaveProperty("shadeColor");
  expect(outerViewSpy).toHaveBeenCalledTimes(1);
  expect(outerViewSpy.mock.calls[0]?.[0]).toMatchObject({
    pointerEvents: "none",
    style: [
      { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
      { backgroundColor: ANDROID_DARK_FLOATING_GLASS_SHADE },
    ],
  });
  expect(glassMarkup.indexOf('data-outer-view="true"')).toBeLessThan(
    glassMarkup.indexOf("ios glass"),
  );

  iosGlassViewSpy.mockClear();
  outerViewSpy.mockClear();
  testState.glassApiAvailable = false;
  renderToStaticMarkup(
    <GlassSurface shadeColor={ANDROID_DARK_FLOATING_GLASS_SHADE}>
      <span>ios fallback</span>
    </GlassSurface>,
  );
  expect(outerViewSpy).toHaveBeenCalledTimes(2);
  expect(outerViewSpy.mock.calls[0]?.[0]).not.toHaveProperty("shadeColor");
  expect(outerViewSpy.mock.calls[1]?.[0]).toMatchObject({
    pointerEvents: "none",
    style: [
      { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
      { backgroundColor: ANDROID_DARK_FLOATING_GLASS_SHADE },
    ],
  });
});

it("shades PickerGlassCard via GlassSurface in dark mode and omits the shade in light mode", () => {
  testState.themeAppearance = "dark";
  renderToStaticMarkup(
    <PickerGlassCard>
      <span>dark picker</span>
    </PickerGlassCard>,
  );
  expect(outerViewSpy).toHaveBeenCalledTimes(1);
  expect(outerViewSpy.mock.calls[0]?.[0]).toMatchObject({
    pointerEvents: "none",
    style: [
      { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
      { backgroundColor: "rgba(10, 13, 22, 0.5)" },
    ],
  });

  outerViewSpy.mockClear();
  testState.themeAppearance = "light";
  renderToStaticMarkup(
    <PickerGlassCard>
      <span>light picker</span>
    </PickerGlassCard>,
  );
  expect(outerViewSpy).not.toHaveBeenCalled();
});

it("uses opaque-frosted ASCII fallback for content/beneath overlays and translucent fallback for wallpaper cards", () => {
  testState.asciiAnimalsEnabled = true;
  testState.themeAppearance = "dark";
  renderToStaticMarkup(
    <>
      <GlassSurface backdropChannel="wallpaper">
        <span>home card</span>
      </GlassSurface>
      <GlassSurface backdropChannel="beneath">
        <span>actions popover</span>
      </GlassSurface>
      <GlassSurface backdropChannel="content">
        <span>overlay card</span>
      </GlassSurface>
    </>,
  );
  expect(nativeViewSpy).toHaveBeenCalledTimes(3);
  expect(nativeViewSpy.mock.calls[0]?.[0]?.fallbackColor).toBe("rgba(14, 18, 28, 0.56)");
  expect(nativeViewSpy.mock.calls[1]?.[0]?.fallbackColor).toBe("rgba(12, 16, 26, 0.90)");
  expect(nativeViewSpy.mock.calls[2]?.[0]?.fallbackColor).toBe("rgba(12, 16, 26, 0.90)");

  nativeViewSpy.mockClear();
  testState.themeAppearance = "light";
  renderToStaticMarkup(
    <>
      <GlassSurface backdropChannel="wallpaper">
        <span>home card light</span>
      </GlassSurface>
      <GlassSurface backdropChannel="beneath">
        <span>actions popover light</span>
      </GlassSurface>
    </>,
  );
  expect(nativeViewSpy.mock.calls[0]?.[0]?.fallbackColor).toBe("rgba(244, 247, 252, 0.78)");
  expect(nativeViewSpy.mock.calls[1]?.[0]?.fallbackColor).toBe("rgba(244, 247, 252, 0.94)");
});
