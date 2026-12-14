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
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    create: <T,>(styles: T) => styles,
  },
  View: (props: { readonly children?: ReactNode }) => <div data-view="true">{props.children}</div>,
}));

vi.mock("react-native-svg", () => ({
  default: (props: { readonly children?: ReactNode }) => <svg>{props.children}</svg>,
  Defs: (props: { readonly children?: ReactNode }) => <defs>{props.children}</defs>,
  LinearGradient: (props: { readonly children?: ReactNode }) => (
    <linearGradient>{props.children}</linearGradient>
  ),
  Rect: () => <rect />,
  Stop: () => <stop />,
}));

vi.mock("./splitHeaderCorners", () => ({
  useAndroidSplitHeaderEdges: () => ({
    topLeftRadius: 24,
    topRightRadius: 24,
    bottomLeftRadius: 24,
    bottomRightRadius: 24,
    touchingLeftEdge: false,
    touchingRightEdge: false,
  }),
}));

vi.mock("@react-navigation/native", async () => {
  const { createContext: reactCreateContext } = await import("react");
  return {
    NavigationContext: reactCreateContext(undefined),
    NavigationRouteContext: reactCreateContext(undefined),
  };
});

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

import { NavigationContext, NavigationRouteContext } from "@react-navigation/native";
import { WorkspaceVisibleRouteContext } from "../../features/layout/workspace-presentation-context";
import { GlassBackdropScopeHostedContext } from "./GlassHeaderOverlayContext";
import { PaneContext } from "./Pane";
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

it("keeps T3GlassBackdropScopeView active when a blurred screen is still the visible workspace route under a sheet", () => {
  const blurredNavigation = {
    isFocused: () => false,
    addListener: () => () => {},
  };
  const threadRoute = { key: "Thread-1", name: "Thread" };

  const underSheetMarkup = renderToStaticMarkup(
    <WorkspaceVisibleRouteContext value="Thread-1">
      <NavigationContext value={blurredNavigation as never}>
        <NavigationRouteContext value={threadRoute as never}>
          <ScreenContent surface="canvas">
            <span>Thread body</span>
          </ScreenContent>
        </NavigationRouteContext>
      </NavigationContext>
    </WorkspaceVisibleRouteContext>,
  );
  expect(underSheetMarkup).toContain('data-active="true"');

  const coveredByPushMarkup = renderToStaticMarkup(
    <WorkspaceVisibleRouteContext value="Thread-2">
      <NavigationContext value={blurredNavigation as never}>
        <NavigationRouteContext value={threadRoute as never}>
          <ScreenContent surface="canvas">
            <span>Covered body</span>
          </ScreenContent>
        </NavigationRouteContext>
      </NavigationContext>
    </WorkspaceVisibleRouteContext>,
  );
  expect(coveredByPushMarkup).toContain('data-active="false"');

  const sidebarMarkup = renderToStaticMarkup(
    <WorkspaceVisibleRouteContext value="Thread-2">
      <PaneContext value="sidebar">
        <NavigationContext value={blurredNavigation as never}>
          <NavigationRouteContext value={{ key: "Home-1", name: "Home" } as never}>
            <ScreenContent surface="drawer">
              <span>Sidebar</span>
            </ScreenContent>
          </NavigationRouteContext>
        </NavigationContext>
      </PaneContext>
    </WorkspaceVisibleRouteContext>,
  );
  expect(sidebarMarkup).toContain('data-active="true"');
});
