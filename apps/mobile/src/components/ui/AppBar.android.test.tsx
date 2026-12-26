import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TextInputInstance } from "react-native";
import { afterEach, expect, it, vi } from "vite-plus/test";

const keyboardDismissSpy = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Keyboard: { dismiss: () => keyboardDismissSpy() },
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
    readonly onPress?: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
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
  keyboardDismissSpy.mockClear();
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

it("blurs the input and dismisses the keyboard before closing uncontrolled search", () => {
  useIsFocusedMock.mockReturnValue(true);
  const events: string[] = [];
  const blur = vi.fn(() => {
    events.push("blur");
  });
  keyboardDismissSpy.mockImplementation(() => {
    events.push("keyboard-dismiss");
  });
  const onChangeText = vi.fn((value: string) => {
    events.push(`change:${value}`);
  });
  const onClose = vi.fn(() => {
    events.push("onClose");
  });
  const inputRef = { current: { blur } as unknown as TextInputInstance };

  const container = render(
    <AppBar
      title="Settings"
      search={{
        inputRef,
        value: "theme",
        placeholder: "Search settings",
        onChangeText,
        onClose,
      }}
    />,
  );

  const closeButton = container.querySelector<HTMLButtonElement>('[aria-label="Close search"]');
  expect(closeButton).not.toBeNull();
  act(() => closeButton!.click());

  expect(events.slice(0, 4)).toEqual(["blur", "keyboard-dismiss", "change:", "onClose"]);
  expect(blur).toHaveBeenCalled();
  expect(keyboardDismissSpy).toHaveBeenCalled();
  expect(onChangeText).toHaveBeenCalledWith("");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("blurs the input and dismisses the keyboard before closing controlled search and on external deactivation", () => {
  useIsFocusedMock.mockReturnValue(true);
  const events: string[] = [];
  const blur = vi.fn(() => {
    events.push("blur");
  });
  keyboardDismissSpy.mockImplementation(() => {
    events.push("keyboard-dismiss");
  });
  const onClose = vi.fn(() => {
    events.push("onClose");
  });
  const inputRef = { current: { blur } as unknown as TextInputInstance };

  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <AppBar
        title="Pull requests"
        search={{
          inputRef,
          active: true,
          value: "fix",
          placeholder: "Search pull requests",
          onChangeText: () => {},
          onClose,
        }}
      />,
    ),
  );

  const closeButton = container.querySelector<HTMLButtonElement>('[aria-label="Close search"]');
  expect(closeButton).not.toBeNull();
  act(() => closeButton!.click());

  expect(events).toEqual(["blur", "keyboard-dismiss", "onClose"]);

  // External active: true -> false transition (e.g. hardware Back or tab switch) also dismisses.
  events.length = 0;
  act(() =>
    root.render(
      <AppBar
        title="Pull requests"
        search={{
          inputRef,
          active: false,
          value: "",
          placeholder: "Search pull requests",
          onChangeText: () => {},
          onClose,
        }}
      />,
    ),
  );

  expect(events).toEqual(["blur", "keyboard-dismiss"]);
});

it("dismisses the keyboard if a non-workspace SearchableAppBar unmounts while searching, and stays quiet when resting", () => {
  useIsFocusedMock.mockReturnValue(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <AppBar
        title="Branches"
        search={{
          mode: "inline",
          value: "main",
          placeholder: "Search branches",
          onChangeText: () => {},
        }}
      />,
    ),
  );
  expect(keyboardDismissSpy).not.toHaveBeenCalled();

  act(() => root.unmount());
  roots.pop();
  expect(keyboardDismissSpy).toHaveBeenCalledTimes(1);

  keyboardDismissSpy.mockClear();
  const restingContainer = document.createElement("div");
  document.body.append(restingContainer);
  const restingRoot = createRoot(restingContainer);
  roots.push(restingRoot);

  act(() =>
    restingRoot.render(
      <AppBar
        title="Settings"
        search={{
          active: false,
          value: "",
          placeholder: "Search settings",
          onChangeText: () => {},
        }}
      />,
    ),
  );
  act(() => restingRoot.unmount());
  roots.pop();
  expect(keyboardDismissSpy).not.toHaveBeenCalled();
});

it("passes search.field as null to WorkspaceAppBar while search is inactive", () => {
  useHasWorkspaceAppBarMock.mockReturnValue(true);
  useIsFocusedMock.mockReturnValue(true);
  render(
    <AppBar
      title="Settings"
      search={{
        active: false,
        value: "",
        placeholder: "Search settings",
        onChangeText: () => {},
      }}
    />,
  );

  expect(workspaceAppBarSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      search: expect.objectContaining({
        active: false,
        field: null,
      }),
    }),
  );
});
