import { createContext, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.os;
    },
  },
  View: (props: { readonly children?: ReactNode }) => <div data-view="true">{props.children}</div>,
}));

vi.mock("@react-navigation/native", () => ({
  NavigationContext: createContext(undefined),
}));

vi.mock("../../features/layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));

vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ asciiAnimalsEnabled: false, themeAppearance: "dark" }),
}));

vi.mock("../../native/T3LiquidGlass", () => ({
  nativeArgbColor: (value: string) => value,
  T3GlassBackdropScopeView: (props: {
    readonly children?: ReactNode;
    readonly active?: boolean;
  }) => (
    <div data-backdrop-scope="true" data-active={props.active ? "true" : "false"}>
      {props.children}
    </div>
  ),
}));

vi.mock("../../native/v5-workspace-context", () => ({
  NativeWorkspaceTabActivityContext: createContext({ active: true }),
}));

vi.mock("./BottomSheetContext", () => ({
  BottomSheetContext: createContext(false),
}));

vi.mock("./RoutedFormSheetContext", () => ({
  RoutedFormSheetContext: createContext(false),
}));

import { GlassBackdropScopeHostedContext } from "./GlassHeaderOverlayContext";
import { GlassBackdropScope, ScreenContent } from "./ScreenContent";

afterEach(() => {
  harness.os = "android";
});

function countBackdropScopes(markup: string): number {
  return (markup.match(/data-backdrop-scope="true"/g) ?? []).length;
}

it("provides GlassBackdropScopeHostedContext so nested ScreenContent does not mount a second backdrop scope", () => {
  const markup = renderToStaticMarkup(
    <ScreenContent surface="canvas">
      <ScreenContent surface="sheet">
        <span data-inner="true">Nested</span>
      </ScreenContent>
    </ScreenContent>,
  );

  expect(countBackdropScopes(markup)).toBe(1);
  expect(markup).toContain("Nested");
});

it("skips mounting T3GlassBackdropScopeView when already inside a hosted backdrop scope", () => {
  const markup = renderToStaticMarkup(
    <GlassBackdropScopeHostedContext value={true}>
      <ScreenContent surface="canvas">
        <span data-hosted="true">Hosted</span>
      </ScreenContent>
    </GlassBackdropScopeHostedContext>,
  );

  expect(countBackdropScopes(markup)).toBe(0);
  expect(markup).toContain("Hosted");
});

it("mounts a deferred feed scope inside a hosted pane so the sibling composer can refract it", () => {
  const markup = renderToStaticMarkup(
    <GlassBackdropScopeHostedContext value={true}>
      <ScreenContent surface="canvas" deferBackdropScope>
        <GlassBackdropScope>
          <span data-feed="true">Feed</span>
        </GlassBackdropScope>
        <span data-composer="true">Composer</span>
      </ScreenContent>
    </GlassBackdropScopeHostedContext>,
  );

  expect(countBackdropScopes(markup)).toBe(1);
  expect(markup).toContain("Composer");
});
