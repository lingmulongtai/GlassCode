import { use, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vite-plus/test";

const glassCalls = vi.hoisted(
  () =>
    [] as Array<{
      readonly props: Record<string, unknown>;
      readonly inBottomSheet: boolean;
      readonly inRoutedFormSheet: boolean;
    }>,
);

vi.mock("react-native", () => ({
  StyleSheet: { absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } },
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("./OverlayPortal", () => ({
  OverlayPortal: (props: { readonly children?: ReactNode }) => (
    <div data-overlay-portal="true">{props.children}</div>
  ),
}));
vi.mock("./AndroidInWindowSheet.android", () => ({
  AndroidInWindowSheet: (props: {
    readonly open: boolean;
    readonly detents?: readonly number[];
    readonly children?: ReactNode;
  }) => (
    <div
      data-in-window-sheet="true"
      data-open={props.open ? "true" : "false"}
      data-detents={props.detents?.join(",") ?? ""}
    >
      {props.children}
    </div>
  ),
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark", themeVariables: {} }),
}));
vi.mock("../../native/StackHeader", () => ({
  NativeStackScreenOptions: () => null,
}));
vi.mock("../../native/T3LiquidGlass", () => ({
  pulseNativeGlassBackdrop: () => {},
}));
vi.mock("./splitHeaderCorners", () => ({
  useHeaderCornerRadius: () => 33,
}));
vi.mock("./AppBar", () => ({
  AppBar: () => null,
}));
vi.mock("./ScreenContent", () => ({
  ScreenContent: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("./GlassSurface", async () => {
  const { BottomSheetContext: BSC } = await import("./BottomSheetContext");
  const { GlassPanelDepthContext: GPDC } = await import("./GlassPanelDepthContext");
  const { RoutedFormSheetContext: RFSC } = await import("./RoutedFormSheetContext");
  return {
    GlassSurface: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
      glassCalls.push({
        props,
        inBottomSheet: use(BSC),
        inRoutedFormSheet: use(RFSC),
      });
      const nextDepth = use(GPDC) + 1;
      return (
        <GPDC value={nextDepth}>
          <div data-glass="sheet">{props.children}</div>
        </GPDC>
      );
    },
  };
});

import { BottomSheetContext } from "./BottomSheetContext";
import {
  GlassBackdropScopeHostedContext,
  PaneSheetChromeContext,
} from "./GlassHeaderOverlayContext";
import { GlassPanelDepthContext } from "./GlassPanelDepthContext";
import { PaneSheet } from "./PaneSheet.android";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { Sheet } from "./Sheet.android";
import { SheetGlassRoot } from "./SheetGlassRoot.android";

afterEach(() => {
  glassCalls.length = 0;
});

it("renders SheetGlassRoot outside sheet contexts with live content backdrop while preserving routed context for children", () => {
  let childInBottomSheet = false;
  let childInRoutedFormSheet = false;
  function ChildProbe() {
    childInBottomSheet = use(BottomSheetContext);
    childInRoutedFormSheet = use(RoutedFormSheetContext);
    return null;
  }

  renderToStaticMarkup(
    <BottomSheetContext value>
      <RoutedFormSheetContext value>
        <SheetGlassRoot>
          <ChildProbe />
        </SheetGlassRoot>
      </RoutedFormSheetContext>
    </BottomSheetContext>,
  );

  expect(glassCalls).toHaveLength(1);
  expect(glassCalls[0]?.props).toMatchObject({
    backdropChannel: "content",
    forceNested: false,
  });
  expect(glassCalls[0]?.inBottomSheet).toBe(false);
  expect(glassCalls[0]?.inRoutedFormSheet).toBe(false);
  expect(childInBottomSheet).toBe(true);
  expect(childInRoutedFormSheet).toBe(true);
});

it("renders Sheet with BottomSheetContext for children and resets scope/depth contexts in PaneSheet for hosted screens", () => {
  let sheetChildInBottom = false;
  let paneChildInBottom = true;
  let paneChildInRouted = true;
  let paneChildDepth = -1;
  let paneChildBackdropHosted = true;
  let paneChildSheetChrome = false;
  function SheetProbe() {
    sheetChildInBottom = use(BottomSheetContext);
    return null;
  }
  function PaneProbe() {
    paneChildInBottom = use(BottomSheetContext);
    paneChildInRouted = use(RoutedFormSheetContext);
    paneChildDepth = use(GlassPanelDepthContext);
    paneChildBackdropHosted = use(GlassBackdropScopeHostedContext);
    paneChildSheetChrome = use(PaneSheetChromeContext);
    return null;
  }

  const markup = renderToStaticMarkup(
    <>
      <Sheet title="Update" onClose={() => {}}>
        <SheetProbe />
      </Sheet>
      <GlassPanelDepthContext value={2}>
        <GlassBackdropScopeHostedContext value={true}>
          <BottomSheetContext value>
            <RoutedFormSheetContext value>
              <PaneSheet isOpen onDismiss={() => {}}>
                <PaneProbe />
              </PaneSheet>
            </RoutedFormSheetContext>
          </BottomSheetContext>
        </GlassBackdropScopeHostedContext>
      </GlassPanelDepthContext>
    </>,
  );

  expect(markup).toContain('data-overlay-portal="true"');
  expect(markup).toContain('data-in-window-sheet="true"');
  expect(glassCalls).toHaveLength(2);
  for (const call of glassCalls) {
    expect(call.props).toMatchObject({
      backdropChannel: "content",
      forceNested: false,
    });
    expect(call.inBottomSheet).toBe(false);
    expect(call.inRoutedFormSheet).toBe(false);
  }
  expect(sheetChildInBottom).toBe(true);
  // Hosted screens inside PaneSheet (e.g. ThreadRouteScreen) must own their own backdrop scope and live glass.
  expect(paneChildInBottom).toBe(false);
  expect(paneChildInRouted).toBe(false);
  expect(paneChildDepth).toBe(0);
  expect(paneChildBackdropHosted).toBe(false);
  expect(paneChildSheetChrome).toBe(true);
});
