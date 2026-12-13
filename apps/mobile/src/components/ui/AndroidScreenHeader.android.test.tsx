import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const glassSurfaceSpy = vi.fn<(props: Record<string, unknown>) => void>();

vi.mock("react-native", () => ({
  Pressable: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  StyleSheet: { hairlineWidth: 1 },
  View: (props: { readonly children?: ReactNode; readonly className?: string }) => (
    <div data-class={props.className}>{props.children}</div>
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
  triggerGlassSegmentTick: () => {},
}));
vi.mock("./AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("./AppSymbol", () => ({ SymbolView: () => null }));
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

import { AndroidScreenHeader } from "./AndroidScreenHeader.android";
import { BottomSheetContext } from "./BottomSheetContext";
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

it("renders a content-channel glass header on regular screens", () => {
  renderNode(<AndroidScreenHeader title="Settings" />);

  expect(glassSurfaceSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      tuningGroup: "header",
      backdropChannel: "content",
      headerScrim: true,
    }),
  );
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
