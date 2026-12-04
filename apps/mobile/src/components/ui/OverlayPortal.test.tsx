import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", async () => {
  const { createRequire } = await import("node:module");
  const { realpathSync } = await import("node:fs");
  const require = createRequire(import.meta.url);
  const nativeRequire = createRequire(
    realpathSync(require.resolve("@react-navigation/native/package.json")),
  );
  const {
    NavigationContainerRefContext,
    NavigationContext,
    NavigationHelpersContext,
    NavigationRouteContext,
    createNavigationContainerRef,
    useIsFocused,
    useNavigation,
  }: typeof import("@react-navigation/native") = nativeRequire("@react-navigation/core");
  return {
    NavigationContainerRefContext,
    NavigationContext,
    NavigationHelpersContext,
    NavigationRouteContext,
    createNavigationContainerRef,
    useIsFocused,
    useNavigation,
  };
});

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));

import {
  NavigationContainerRefContext,
  useIsFocused,
  useNavigation,
  type NavigationContainerRef,
  type ParamListBase,
} from "@react-navigation/native";
import { rootNavigationContainerFallback } from "../../lib/rootNavigation";
import { OverlayPortal, OverlayPortalHost } from "./OverlayPortal";

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
});

function NavigationHookConsumer(props: { readonly label: string }) {
  const navigation = useNavigation();
  const focused = useIsFocused();
  return (
    <span data-label={props.label} data-focused={String(focused)}>
      {typeof navigation.dispatch}
    </span>
  );
}

it("forwards container navigation context across OverlayPortal when NavigationContext is absent in tablet split-view", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const containerRef = {
    addListener: () => () => undefined,
    removeListener: () => undefined,
    dispatch: vi.fn(),
    isFocused: () => true,
    canGoBack: () => false,
    getParent: () => undefined,
    getState: () => undefined,
    getRootState: () => undefined,
    getCurrentRoute: () => undefined,
    getCurrentOptions: () => undefined,
    isReady: () => true,
    resetRoot: vi.fn(),
    setOptions: () => {
      throw new Error("Cannot call setOptions outside a screen");
    },
  } as unknown as NavigationContainerRef<ParamListBase>;

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <>
        {/* Simulates tablet presentationEnvelope where NavigationContext is undefined inside the navigator. */}
        <NavigationContainerRefContext value={containerRef}>
          <OverlayPortal>
            <NavigationHookConsumer label="tablet-portal" />
          </OverlayPortal>
        </NavigationContainerRefContext>
        <OverlayPortalHost />
      </>,
    ),
  );

  const rendered = container.querySelector('[data-label="tablet-portal"]');
  expect(rendered?.textContent).toBe("function");
  expect(rendered?.getAttribute("data-focused")).toBe("true");
});

it("lets hosts outside NavigationContainer read rootNavigationContainerFallback without throwing", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <NavigationContainerRefContext
        value={rootNavigationContainerFallback as unknown as NavigationContainerRef<ParamListBase>}
      >
        <NavigationHookConsumer label="root-sibling" />
        <OverlayPortal>
          <NavigationHookConsumer label="root-portal" />
        </OverlayPortal>
        <OverlayPortalHost />
      </NavigationContainerRefContext>,
    ),
  );

  expect(container.querySelector('[data-label="root-sibling"]')?.textContent).toBe("function");
  expect(container.querySelector('[data-label="root-portal"]')?.textContent).toBe("function");
});
