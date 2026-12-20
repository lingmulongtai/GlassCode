import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  glassSurfaceCalls: [] as Array<Record<string, unknown>>,
  menuCalls: [] as Array<Record<string, unknown>>,
  nativeMenuCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock("react-native", () => ({
  Image: (props: { readonly source?: { readonly uri?: string }; readonly resizeMode?: string }) => (
    <img src={props.source?.uri} data-resize-mode={props.resizeMode} />
  ),
  Platform: { OS: "android", Version: 35 },
  Pressable: (props: { readonly children?: ReactNode; readonly accessibilityLabel?: string }) => (
    <button type="button" aria-label={props.accessibilityLabel}>
      {props.children}
    </button>
  ),
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    hairlineWidth: 1,
    flatten: (style: unknown) => style ?? {},
  },
  View: (props: {
    readonly children?: ReactNode;
    readonly testID?: string;
    readonly accessibilityViewIsModal?: boolean;
    readonly accessibilityLabel?: string;
    readonly accessibilityState?: { readonly busy?: boolean };
  }) => (
    <div
      data-testid={props.testID}
      data-modal={props.accessibilityViewIsModal ? "true" : undefined}
      aria-label={props.accessibilityLabel}
      data-busy={props.accessibilityState?.busy ? "true" : undefined}
    >
      {props.children}
    </div>
  ),
  useWindowDimensions: () => ({ width: 400, height: 800, scale: 3, fontScale: 1 }),
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));

vi.mock("react-native-svg", () => ({
  default: ({ children }: { readonly children?: ReactNode }) => <svg>{children}</svg>,
  Defs: ({ children }: { readonly children?: ReactNode }) => <defs>{children}</defs>,
  LinearGradient: ({ children }: { readonly children?: ReactNode }) => (
    <linearGradient>{children}</linearGradient>
  ),
  Rect: () => <rect />,
  Stop: () => <stop />,
}));

vi.mock("react-native-gesture-handler", () => {
  const makeChain = () => {
    const gesture = {
      maxPointers: () => gesture,
      minDistance: () => gesture,
      hitSlop: () => gesture,
      numberOfTaps: () => gesture,
      maxDuration: () => gesture,
      maxDeltaX: () => gesture,
      maxDeltaY: () => gesture,
      onStart: () => gesture,
      onUpdate: () => gesture,
      onFinalize: () => gesture,
      onEnd: () => gesture,
    };
    return gesture;
  };
  return {
    Gesture: {
      Pinch: makeChain,
      Pan: makeChain,
      Tap: makeChain,
      Exclusive: (...gestures: unknown[]) => gestures,
      Simultaneous: (...gestures: unknown[]) => gestures,
    },
    GestureDetector: ({ children }: { readonly children?: ReactNode }) => <>{children}</>,
  };
});

vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: {
      readonly children?: ReactNode;
      readonly testID?: string;
      readonly pointerEvents?: string;
    }) => (
      <div data-testid={props.testID} data-pointer-events={props.pointerEvents}>
        {props.children}
      </div>
    ),
  },
  cancelAnimation: () => {},
  Easing: { out: () => () => 0, quad: () => 0, cubic: () => 0 },
  ReduceMotion: { Never: "never", System: "system" },
  runOnJS:
    <T extends (...args: never[]) => unknown>(fn: T) =>
    (...args: Parameters<T>) =>
      fn(...args),
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => {
    const sv = {
      value: initial,
      get: () => sv.value,
      set: (next: T) => {
        sv.value = next;
      },
    };
    return sv;
  },
  withDecay: () => 0,
  withSpring: <T,>(toValue: T) => toValue,
  withTiming: <T,>(toValue: T) => toValue,
}));

vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));

vi.mock("../../native/T3LiquidGlass", () => ({
  pulseNativeGlassBackdrop: vi.fn(),
  triggerGlassSegmentTick: vi.fn(),
  T3GlassBackdropScopeView: ({ children }: { readonly children?: ReactNode }) => (
    <div data-testid="glass-backdrop-scope">{children}</div>
  ),
}));

vi.mock("./OverlayPortal", () => ({
  OverlayPortal: ({ children }: { readonly children?: ReactNode }) => (
    <div data-testid="overlay-portal">{children}</div>
  ),
}));

vi.mock("./GlassSurface", () => ({
  ANDROID_DARK_FLOATING_GLASS_SHADE: "rgba(10, 13, 22, 0.72)",
  GlassSurface: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    harness.glassSurfaceCalls.push(props);
    return <div data-testid="glass-surface">{props.children}</div>;
  },
}));

vi.mock("./Menu", () => ({
  Menu: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    harness.menuCalls.push(props);
    return <div data-testid="glass-menu">{props.children}</div>;
  },
}));

vi.mock("@react-native-menu/menu", () => ({
  MenuView: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    harness.nativeMenuCalls.push(props);
    return <div data-testid="native-menu">{props.children}</div>;
  },
}));

vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, iconSize: 20 }),
}));

vi.mock("./AppSymbol", () => ({
  SymbolView: (props: { readonly name: unknown }) => (
    <span
      data-symbol={
        typeof props.name === "string"
          ? props.name
          : (props.name as { readonly android?: string }).android
      }
    />
  ),
}));

vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode; readonly ellipsizeMode?: string }) => (
    <span data-ellipsize={props.ellipsizeMode}>{props.children}</span>
  ),
}));

vi.mock("./AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="activity-indicator" />,
}));

import { MediaPreviewHeader } from "../MediaPreviewHeader";
import { AndroidImageViewer } from "./AndroidImageViewer.android";

beforeEach(() => {
  harness.glassSurfaceCalls.length = 0;
  harness.menuCalls.length = 0;
  harness.nativeMenuCalls.length = 0;
});

describe("AndroidImageViewer and MediaPreviewHeader markup", () => {
  it("renders OverlayPortal, backdrop scope, dark-shaded glass buttons, middle-ellipsized title/path, and menu icons", () => {
    const media = {
      title: "/repo/apps/mobile/shots/long-screenshot-name.png",
      sharing: false,
      saving: false,
      saved: false,
      share: () => undefined,
      saveToLibrary: () => undefined,
      actions: [
        { id: "copy-full-path" as const, title: "Copy full path", run: () => {} },
        { id: "open-file" as const, title: "Open in file viewer", run: () => {} },
        { id: "save-to-library" as const, title: "Save image", run: () => {} },
        { id: "save" as const, title: "Share", run: () => {} },
      ],
    };

    const html = renderToStaticMarkup(
      <AndroidImageViewer
        source={{
          kind: "image",
          selectedIndex: 1,
          images: [
            { kind: "image", uri: "https://assets.test/0.png", name: "0.png" },
            { kind: "image", uri: "https://assets.test/1.png", name: "long-screenshot-name.png" },
            { kind: "image", name: "2.png" },
            { kind: "image", uri: "https://assets.test/3.png", name: "3.png" },
          ],
        }}
        onRequestClose={() => {}}
        renderHeader={({ imageIndex, total, onClose }) => (
          <MediaPreviewHeader
            title="long-screenshot-name.png"
            media={media}
            galleryPosition={`${imageIndex + 1} / ${total}`}
            closeAccessibilityLabel="Close image"
            onClose={onClose}
            topInset={24}
          />
        )}
      />,
    );

    expect(html).toContain('data-testid="overlay-portal"');
    expect(html).toContain('data-modal="true"');
    expect(html).toContain('data-testid="glass-backdrop-scope"');
    expect(html).toContain('data-testid="glass-menu"');
    expect(html).not.toContain('data-testid="native-menu"');
    expect(html).toContain('data-ellipsize="middle"');
    expect(html).toContain("long-screenshot-name.png");
    expect(html).toContain("/repo/apps/mobile/shots");
    expect(html).toContain("2 / 4");
    expect(html).toContain('data-testid="android-image-viewer-page-0"');
    expect(html).toContain('data-testid="android-image-viewer-page-1"');
    expect(html).toContain('data-testid="android-image-viewer-page-2"');
    expect(html).not.toContain('data-testid="android-image-viewer-page-3"');
    expect(html).toContain('data-testid="android-image-viewer-loading"');
    expect(harness.glassSurfaceCalls).toHaveLength(2);
    expect(
      harness.glassSurfaceCalls.every(
        (call) => call.shadeColor === "rgba(10, 13, 22, 0.72)" && call.sampleSiblingScopes === true,
      ),
    ).toBe(true);
    expect(harness.menuCalls[0]?.actions).toMatchObject([
      { id: "copy-full-path", image: "doc.on.doc" },
      { id: "open-file", image: "doc.text" },
      { id: "save-to-library", image: "tray.and.arrow.down" },
      { id: "save", image: "square.and.arrow.up" },
    ]);
  });

  it("omits overflow button without actions and switches to solid dark buttons + native menu inside Modal", () => {
    const draftHtml = renderToStaticMarkup(
      <MediaPreviewHeader
        title="draft.jpg"
        closeAccessibilityLabel="Close image"
        onClose={() => {}}
      />,
    );
    expect(draftHtml).toContain("draft.jpg");
    expect(draftHtml).not.toContain('data-testid="glass-menu"');
    expect(draftHtml).not.toContain('aria-label="Media actions"');

    harness.glassSurfaceCalls.length = 0;
    const modalHtml = renderToStaticMarkup(
      <MediaPreviewHeader
        title="clip.mp4"
        media={{
          title: "/repo/clip.mp4",
          sharing: true,
          saving: false,
          saved: false,
          share: () => undefined,
          saveToLibrary: () => undefined,
          actions: [{ id: "save", title: "Opening share sheet…", run: () => {}, disabled: true }],
        }}
        closeAccessibilityLabel="Close video"
        onClose={() => {}}
        inModal
      />,
    );
    expect(modalHtml).toContain('data-testid="native-menu"');
    expect(modalHtml).toContain('data-testid="activity-indicator"');
    expect(modalHtml).toContain('data-busy="true"');
    expect(harness.glassSurfaceCalls).toHaveLength(0);
  });
});
