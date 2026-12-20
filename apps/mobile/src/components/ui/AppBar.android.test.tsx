import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Keyboard: { dismiss: () => {} },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));
const useIsFocusedMock = vi.fn<() => boolean>(() => {
  throw new Error("Couldn't find a navigation object.");
});
// React Navigation throws this outside a navigator, as for the Arrange threads sheet.
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => useIsFocusedMock(),
}));
const useHasWorkspaceAppBarMock = vi.fn(() => false);
const workspaceAppBarSpy = vi.fn<(props: unknown) => void>();

vi.mock("./AndroidScreenHeader.android", () => ({
  AndroidHeaderIconButton: () => null,
  AndroidScreenHeader: (props: { readonly title: string }) => <h1>{props.title}</h1>,
}));
vi.mock("./WorkspaceAppBar.android", () => ({
  useHasWorkspaceAppBar: () => useHasWorkspaceAppBarMock(),
  WorkspaceAppBar: (props: unknown) => {
    workspaceAppBarSpy(props);
    return null;
  },
}));
vi.mock("./AndroidAnchoredMenu.android", () => ({
  AndroidAnchoredMenu: (props: {
    readonly children?: ReactNode | ((open: () => void) => ReactNode);
  }) => (typeof props.children === "function" ? props.children(() => {}) : props.children),
}));
vi.mock("./ScreenHeaderButton.android", () => ({
  ScreenHeaderButton: (props: {
    readonly accessibilityLabel: string;
    readonly disabled?: boolean;
  }) => <button aria-label={props.accessibilityLabel} disabled={props.disabled} />,
}));
const glassSurfaceSpy = vi.fn<(props: unknown) => void>();
vi.mock("./GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => {
    glassSurfaceSpy(props);
    return <div>{props.children}</div>;
  },
}));
vi.mock("./SearchField", () => ({ SearchField: () => null }));
vi.mock("./AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./Button", () => ({ Button: () => null }));
vi.mock("../../features/layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("./useToolbarLayout", () => ({
  useToolbarLayout: () => ({ height: 48, paddingTop: 0, paddingBottom: 0 }),
}));
const nativeStackScreenOptionsSpy =
  vi.fn<(props: { readonly options: Record<string, unknown> }) => void>();
vi.mock("../../native/StackHeader", () => ({
  NativeStackScreenOptions: (props: { readonly options: Record<string, unknown> }) => {
    nativeStackScreenOptionsSpy(props);
    return null;
  },
}));
vi.mock("../../features/layout/useSidebarToggle", () => ({ useSidebarToggle: () => null }));
vi.mock("../../features/liquid-glass/LiquidGlassProvider", () => ({
  useOptionalLiquidGlass: () => null,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));

import { AppBar } from "./AppBar.android";
import { BottomSheetContext } from "./BottomSheetContext";
import { PaneSheetChromeContext } from "./GlassHeaderOverlayContext";

const roots: Root[] = [];

function render(node: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return container;
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  useHasWorkspaceAppBarMock.mockReturnValue(false);
  workspaceAppBarSpy.mockClear();
  glassSurfaceSpy.mockClear();
  nativeStackScreenOptionsSpy.mockClear();
});

it("delegates regular Settings subpage bars to WorkspaceAppBar while keeping onClose bars local", () => {
  useHasWorkspaceAppBarMock.mockReturnValue(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const onBack = vi.fn();
  act(() => root.render(<AppBar title="Labs" onBack={onBack} />));
  expect(container.querySelector("h1")).toBeNull();
  expect(workspaceAppBarSpy).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Labs", onBack }),
  );

  workspaceAppBarSpy.mockClear();
  act(() => root.render(<AppBar title="Voice" onClose={() => {}} />));
  expect(container.querySelector("h1")?.textContent).toBe("Voice");
  expect(workspaceAppBarSpy).not.toHaveBeenCalled();
});

it("renders a sheet bar without search outside a navigation container", () => {
  const container = render(<AppBar sheet title="Arrange threads" />);

  expect(container.textContent).toBe("Arrange threads");
});

it("keeps the refresh button while searching in a bottom sheet", () => {
  useIsFocusedMock.mockReturnValueOnce(true);
  const container = render(
    <BottomSheetContext value>
      <AppBar
        sheet
        title="Branches"
        search={{ mode: "inline", placeholder: "Search", value: "", onChangeText: () => {} }}
        refresh={{ accessibilityLabel: "Refresh branches", disabled: true, onPress: () => {} }}
      />
    </BottomSheetContext>,
  );

  const refresh = container.querySelector<HTMLButtonElement>('[aria-label="Refresh branches"]');
  expect(refresh?.disabled).toBe(true);
});

it("omits GlassSurface for an active search bar inside a bottom sheet", () => {
  useIsFocusedMock.mockReturnValueOnce(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <BottomSheetContext value>
        <AppBar
          title="Files"
          search={{
            active: true,
            value: "git",
            placeholder: "Search files",
            onChangeText: () => {},
          }}
        />
      </BottomSheetContext>,
    ),
  );

  expect(glassSurfaceSpy).not.toHaveBeenCalled();
});

it("omits GlassSurface for an active search bar inside PaneSheetChromeContext when BottomSheetContext is reset", () => {
  useIsFocusedMock.mockReturnValueOnce(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <BottomSheetContext value={false}>
        <PaneSheetChromeContext value>
          <AppBar
            title="Files"
            search={{
              active: true,
              value: "git",
              placeholder: "Search files",
              onChangeText: () => {},
            }}
          />
        </PaneSheetChromeContext>
      </BottomSheetContext>,
    ),
  );

  expect(glassSurfaceSpy).not.toHaveBeenCalled();
});

it("keeps stack screen containers transparent on Android even when matchSearchSurface is set", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => root.render(<AppBar title="Files" matchSearchSurface />));

  expect(nativeStackScreenOptionsSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      options: { headerShown: false, title: "Files" },
    }),
  );
  const renderedOptions = nativeStackScreenOptionsSpy.mock.calls[0]?.[0]?.options;
  expect(renderedOptions?.contentStyle).toBeUndefined();
});
