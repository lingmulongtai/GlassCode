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
vi.mock("react-native-screens", () => ({
  FormSheet: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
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
  const { RoutedFormSheetContext: RFSC } = await import("./RoutedFormSheetContext");
  return {
    GlassSurface: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
      glassCalls.push({
        props,
        inBottomSheet: use(BSC),
        inRoutedFormSheet: use(RFSC),
      });
      return <div data-glass="sheet">{props.children}</div>;
    },
  };
});

import { BottomSheetContext } from "./BottomSheetContext";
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

it("renders Sheet and PaneSheet with live content backdrop outside sheet contexts", () => {
  let sheetChildInBottom = false;
  let paneChildInBottom = false;
  function SheetProbe() {
    sheetChildInBottom = use(BottomSheetContext);
    return null;
  }
  function PaneProbe() {
    paneChildInBottom = use(BottomSheetContext);
    return null;
  }

  renderToStaticMarkup(
    <>
      <Sheet title="Update" onClose={() => {}}>
        <SheetProbe />
      </Sheet>
      <PaneSheet isOpen onDismiss={() => {}}>
        <PaneProbe />
      </PaneSheet>
    </>,
  );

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
  expect(paneChildInBottom).toBe(true);
});
