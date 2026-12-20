import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const glassSurfaceSpy = vi.fn<(props: Record<string, unknown>) => void>();
const pulseBackdropSpy = vi.fn<(durationMs?: number) => void>();
const symbolViewSpy = vi.fn<(props: Record<string, unknown>) => void>();
const measureInWindowMock = vi.hoisted(() => ({
  current: null as null | ((cb: (x: number, y: number, w: number, h: number) => void) => void),
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  },
  cancelAnimation: () => {},
  ReduceMotion: { Never: "never", System: "system" },
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => {
    const ref = {
      value: initial,
      get: () => ref.value,
      set: (next: T) => {
        ref.value = next;
      },
    };
    return ref;
  },
  withSpring: <T,>(toValue: T) => toValue,
}));

vi.mock("react-native", () => ({
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly onPress?: () => void;
  }) => (
    <button type="button" data-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
  StyleSheet: { hairlineWidth: 1 },
  View: (props: {
    readonly children?: ReactNode;
    readonly className?: string;
    readonly style?: Record<string, unknown>;
    readonly ref?: ((node: unknown) => void) | { current: unknown };
  }) => (
    <div
      data-class={props.className}
      data-bg={typeof props.style?.backgroundColor === "string" ? props.style.backgroundColor : ""}
      ref={(node) => {
        if (node && measureInWindowMock.current) {
          (
            node as unknown as { measureInWindow?: typeof measureInWindowMock.current }
          ).measureInWindow = measureInWindowMock.current;
        }
        if (typeof props.ref === "function") {
          props.ref(node);
        } else if (props.ref && typeof props.ref === "object") {
          props.ref.current = node;
        }
      }}
    >
      {props.children}
    </div>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (value: string) => value,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark", themeVariables: {} }),
}));
vi.mock("../../native/T3LiquidGlass", () => ({
  pulseNativeGlassBackdrop: (durationMs?: number) => pulseBackdropSpy(durationMs),
  triggerGlassSegmentTick: () => {},
}));
vi.mock("./AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-activity-indicator="true" />,
}));
vi.mock("./AppSymbol", () => ({
  SymbolView: (props: Record<string, unknown>) => {
    symbolViewSpy(props);
    return <span data-symbol={String(props.name ?? "")} />;
  },
}));
vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("./AndroidAnchoredMenu.android", () => ({
  AndroidAnchoredMenu: (props: {
    readonly children?: ReactNode | ((open: () => void) => ReactNode);
  }) => (typeof props.children === "function" ? props.children(() => {}) : props.children),
}));
vi.mock("./GlassSurface", () => ({
  GlassSurface: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    glassSurfaceSpy(props);
    return <div data-glass-surface={String(props.tuningGroup ?? "")}>{props.children}</div>;
  },
}));
vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ iconSize: 24, scale: 1 }),
}));
const splitHeaderEdgesMock = vi.hoisted(() => ({
  current: {
    topLeftRadius: 24,
    topRightRadius: 24,
    bottomLeftRadius: 24,
    bottomRightRadius: 24,
    touchingLeftEdge: false,
    touchingRightEdge: false,
  },
}));

vi.mock("./splitHeaderCorners", () => ({
  useAndroidSplitHeaderEdges: () => splitHeaderEdgesMock.current,
  useAndroidSplitHeaderRadii: () => ({
    topLeftRadius: 33,
    topRightRadius: 33,
    bottomLeftRadius: 33,
    bottomRightRadius: 33,
  }),
}));

import { WorkspaceSettledContentWidthContext } from "../../features/layout/workspace-content-width";
import { AndroidHeaderPillButton, AndroidScreenHeader } from "./AndroidScreenHeader.android";
import { BottomSheetContext } from "./BottomSheetContext";
import { PaneSheetChromeContext } from "./GlassHeaderOverlayContext";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  glassSurfaceSpy.mockClear();
  splitHeaderEdgesMock.current = {
    topLeftRadius: 24,
    topRightRadius: 24,
    bottomLeftRadius: 24,
    bottomRightRadius: 24,
    touchingLeftEdge: false,
    touchingRightEdge: false,
  };
  pulseBackdropSpy.mockClear();
  symbolViewSpy.mockClear();
  measureInWindowMock.current = null;
});

function renderNode(node: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return container;
}

it("renders a content-channel glass header on regular screens and pulses live backdrop", () => {
  renderNode(<AndroidScreenHeader title="Settings" />);

  expect(glassSurfaceSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      tuningGroup: "header",
      backdropChannel: "content",
      headerScrim: true,
    }),
  );
  expect(pulseBackdropSpy).toHaveBeenCalledTimes(1);
});

it("omits the header GlassSurface inside BottomSheetContext (PaneSheet / Sheet)", () => {
  renderNode(
    <BottomSheetContext value>
      <RoutedFormSheetContext value={false}>
        <AndroidScreenHeader title="Files" />
      </RoutedFormSheetContext>
    </BottomSheetContext>,
  );

  expect(
    glassSurfaceSpy.mock.calls.filter(([props]) => props.tuningGroup === "header"),
  ).toHaveLength(0);
});

it("omits the header GlassSurface inside RoutedFormSheetContext (GitOverview / FitSheet)", () => {
  renderNode(
    <RoutedFormSheetContext value>
      <AndroidScreenHeader title="main" />
    </RoutedFormSheetContext>,
  );

  expect(
    glassSurfaceSpy.mock.calls.filter(([props]) => props.tuningGroup === "header"),
  ).toHaveLength(0);
});

it("omits the header GlassSurface inside PaneSheetChromeContext even when BottomSheetContext is reset", () => {
  renderNode(
    <BottomSheetContext value={false}>
      <PaneSheetChromeContext value>
        <AndroidScreenHeader title="Thread" />
      </PaneSheetChromeContext>
    </BottomSheetContext>,
  );

  expect(
    glassSurfaceSpy.mock.calls.filter(([props]) => props.tuningGroup === "header"),
  ).toHaveLength(0);
});

it("omits the header GlassSurface for embedded sheet headers", () => {
  renderNode(<AndroidScreenHeader embedded title="Arrange threads" />);

  expect(
    glassSurfaceSpy.mock.calls.filter(([props]) => props.tuningGroup === "header"),
  ).toHaveLength(0);
});

it("passes openEdges from useAndroidSplitHeaderEdges onto the header GlassSurface", () => {
  splitHeaderEdgesMock.current = {
    topLeftRadius: 0,
    topRightRadius: 24,
    bottomLeftRadius: 0,
    bottomRightRadius: 24,
    touchingLeftEdge: true,
    touchingRightEdge: false,
  };
  renderNode(<AndroidScreenHeader title="Thread" />);

  expect(glassSurfaceSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      tuningGroup: "header",
      openEdges: { left: true, right: false },
    }),
  );
});

it("shows wideOnly actions on frame 0 when settled content width is wide", () => {
  const container = renderNode(
    <WorkspaceSettledContentWidthContext value={896}>
      <AndroidScreenHeader
        title="Thread"
        actions={[
          { accessibilityLabel: "Open files", icon: "folder", wideOnly: true },
          { accessibilityLabel: "Git controls", icon: "chevron.right", wideOnly: true },
        ]}
      />
    </WorkspaceSettledContentWidthContext>,
  );

  expect(container.querySelector('[data-label="Open files"]')).not.toBeNull();
  expect(container.querySelector('[data-label="Git controls"]')).not.toBeNull();
  expect(container.querySelector('[data-label="More actions"]')).toBeNull();
});

it("measures pill anchor rect on press and falls back when dimensions are zero", () => {
  const onPress = vi.fn();
  measureInWindowMock.current = (cb) => cb(210, 48, 104, 36);

  const container = renderNode(
    <AndroidHeaderPillButton
      accessibilityLabel="OAP16"
      label="OAP16"
      icon="laptopcomputer"
      statusDotColor="#34d399"
      trailingIcon="chevron.down"
      onPress={onPress}
    />,
  );

  expect(container.querySelector('[data-bg="#34d399"]')).not.toBeNull();
  expect(container.querySelector('[data-symbol="chevron.down"]')).not.toBeNull();
  expect(container.querySelector('[data-symbol="arrow.left.arrow.right"]')).toBeNull();

  const button = container.querySelector('[data-label="OAP16"]') as HTMLButtonElement | null;
  expect(button).not.toBeNull();
  act(() => button!.click());
  expect(onPress).toHaveBeenCalledWith({ x: 210, y: 48, width: 104, height: 36 });

  onPress.mockClear();
  measureInWindowMock.current = (cb) => cb(0, 0, 0, 0);
  const zeroContainer = renderNode(
    <AndroidHeaderPillButton
      accessibilityLabel="ZeroPill"
      label="OAP16"
      icon="laptopcomputer"
      trailingIcon={null}
      onPress={onPress}
    />,
  );
  expect(zeroContainer.querySelector('[data-symbol="arrow.left.arrow.right"]')).toBeNull();
  expect(zeroContainer.querySelector('[data-symbol="chevron.down"]')).toBeNull();
  const zeroButton = zeroContainer.querySelector(
    '[data-label="ZeroPill"]',
  ) as HTMLButtonElement | null;
  act(() => zeroButton!.click());
  expect(onPress).toHaveBeenCalledWith();
});

it("preserves default arrow.left.arrow.right trailing icon on AndroidHeaderPillButton when omitted", () => {
  const container = renderNode(
    <AndroidHeaderPillButton
      accessibilityLabel="DefaultPill"
      label="MacBook"
      icon="laptopcomputer"
    />,
  );

  expect(container.querySelector('[data-symbol="arrow.left.arrow.right"]')).not.toBeNull();
});

it("renders an update badge or progress indicator inside AndroidHeaderPillButton", () => {
  const badged = renderNode(
    <AndroidHeaderPillButton
      accessibilityLabel="UpdatePill"
      label="OMBP"
      icon="laptopcomputer"
      trailingIcon="chevron.down"
      updateBadge
    />,
  );
  expect(badged.querySelector('[data-symbol="arrow.up"]')).not.toBeNull();
  expect(badged.querySelector('[data-activity-indicator="true"]')).toBeNull();
  expect(badged.querySelector('[data-class*="max-w-full shrink"]')).not.toBeNull();

  const updating = renderNode(
    <AndroidHeaderPillButton
      accessibilityLabel="UpdatingPill"
      label="OMBP"
      icon="laptopcomputer"
      trailingIcon="chevron.down"
      updateBadge
      updateInProgress
    />,
  );
  expect(updating.querySelector('[data-activity-indicator="true"]')).not.toBeNull();
  expect(updating.querySelector('[data-symbol="arrow.up"]')).toBeNull();
});
