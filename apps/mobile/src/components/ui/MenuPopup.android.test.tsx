import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vite-plus/test";

const glassSurfaceSpy = vi.fn<(props: Record<string, unknown>) => void>();
const testState = vi.hoisted(() => ({
  themeAppearance: "dark" as "dark" | "light",
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { hairlineWidth: 1 },
  Pressable: (props: { readonly children?: ReactNode }) => (
    <button type="button">{props.children}</button>
  ),
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));

vi.mock("@expo/ui/jetpack-compose", () => ({
  Box: () => null,
  Column: () => null,
  DropdownMenu: Object.assign(() => null, { Trigger: () => null, Items: () => null }),
  DropdownMenuItem: Object.assign(() => null, {
    LeadingIcon: () => null,
    Text: () => null,
    TrailingIcon: () => null,
  }),
  RNHostView: () => null,
  Text: () => null,
}));

vi.mock("@expo/ui/jetpack-compose/modifiers", () => ({
  defaultMinSize: () => ({}),
  padding: () => ({}),
  size: () => ({}),
  width: () => ({}),
}));

vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    appearance: { baseFontSize: 15 },
    themeAppearance: testState.themeAppearance,
    themeVariables: {
      "--color-foreground": testState.themeAppearance === "dark" ? "#ffffff" : "#000000",
      "--color-foreground-muted": "#999999",
      "--color-danger-foreground": "#ff6961",
      "--color-primary": "#6e9bff",
      "--color-primary-text": "#8ab0ff",
    },
  }),
}));

vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, menuWidth: 220, menuItemHeight: 48, iconSize: 18 }),
}));

vi.mock("./AndroidAnchoredMenuMotion.android", () => ({
  useAndroidAnchoredMenuHighlightedActionKey: () => null,
}));

vi.mock("./AppSymbol.android", () => ({
  isAppSymbolName: () => false,
  SymbolView: () => null,
}));

vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));

vi.mock("./NativeThemeHost.android", () => ({
  NativeThemeHost: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("./GlassSurface", () => ({
  ANDROID_DARK_FLOATING_GLASS_SHADE: "rgba(10, 13, 22, 0.72)",
  GlassSurface: (props: Record<string, unknown> & { readonly children?: ReactNode }) => {
    glassSurfaceSpy(props);
    return <div data-glass-surface="true">{props.children}</div>;
  },
}));

import { ANDROID_DARK_FLOATING_GLASS_SHADE } from "./GlassSurface";
import { MenuPopup } from "./MenuPopup.android";

const baseProps = {
  anchor: { x: 0, y: 0, width: 44, height: 44 },
  menuWidth: 220,
  actions: [{ id: "rename", title: "Rename" }],
  parent: null,
  onPress: () => {},
  onBack: () => {},
  onClose: () => {},
};

afterEach(() => {
  glassSurfaceSpy.mockClear();
  testState.themeAppearance = "dark";
});

it("applies the shared dark floating shade to standalone MenuPopup in dark mode and omits it in light mode", () => {
  testState.themeAppearance = "dark";
  renderToStaticMarkup(<MenuPopup {...baseProps} />);
  expect(glassSurfaceSpy).toHaveBeenCalledTimes(1);
  expect(glassSurfaceSpy.mock.calls[0]?.[0]?.shadeColor).toBe(ANDROID_DARK_FLOATING_GLASS_SHADE);

  glassSurfaceSpy.mockClear();
  testState.themeAppearance = "light";
  renderToStaticMarkup(<MenuPopup {...baseProps} />);
  expect(glassSurfaceSpy).toHaveBeenCalledTimes(1);
  expect(glassSurfaceSpy.mock.calls[0]?.[0]?.shadeColor).toBeUndefined();
});

it("skips GlassSurface when rendered inline inside AndroidAnchoredMenu", () => {
  renderToStaticMarkup(<MenuPopup {...baseProps} inline />);
  expect(glassSurfaceSpy).not.toHaveBeenCalled();
});
