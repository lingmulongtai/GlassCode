import type { ParamListBase, StackNavigationState } from "@react-navigation/native";
import { act, createContext, use, type ComponentProps, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Stack as NativeStack } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";

type ScreenProps = ComponentProps<typeof NativeStack.Screen>;
const screens = vi.hoisted(() => new Map<string, ScreenProps>());
const columnPropsByRoute = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const routeContextRef = vi.hoisted(() => ({
  current: null as ReturnType<
    typeof createContext<{ readonly key: string; readonly name: string } | undefined>
  > | null,
}));

vi.mock("react-native", () => ({
  StyleSheet: { flatten: (style: unknown) => style },
  View: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("react-native-screens", () => ({
  Stack: {
    Host: ({ children }: { children?: ReactNode }) => children,
    Screen: (props: ScreenProps) => {
      screens.set(props.screenKey, props);
      return props.children ?? null;
    },
  },
}));
vi.mock("@react-navigation/native", () => {
  const NavigationRouteContext = createContext<
    { readonly key: string; readonly name: string } | undefined
  >(undefined);
  routeContextRef.current = NavigationRouteContext;
  return {
    NavigationContext: createContext(undefined),
    NavigationRouteContext,
    usePreventRemoveContext: () => ({ preventedRoutes: {} }),
  };
});
vi.mock("@react-navigation/native-stack", () => ({ NativeStackView: () => null }));
vi.mock("./V5StackHeader.ios", () => ({ V5StackHeader: () => null }));
vi.mock("./NativeColumnContent.ios", () => ({
  NativeColumnContent: (props: Record<string, unknown>) => {
    const route = routeContextRef.current ? use(routeContextRef.current) : undefined;
    if (route) columnPropsByRoute.set(route.key, props);
    return null;
  },
}));
vi.mock("./NativeScrollViewMarker", () => ({
  NativeScrollEdgeEffectsContext: createContext(undefined),
}));

import { V5CardStackView, type V5StackViewProps } from "./createV5StackNavigator.ios";
import { NativeWorkspaceTabActivityContext } from "./v5-workspace-context";

const home = { key: "home", name: "Home" };
const thread = { key: "thread", name: "Thread" };

function fire(
  key: string,
  event: "onWillAppear" | "onDidAppear" | "onWillDisappear" | "onDidDisappear",
) {
  const handler = screens.get(key)?.[event] as (() => void) | undefined;
  if (!handler) throw new Error(`No ${event} for ${key}`);
  act(() => handler());
}

function renderThreadStack(tabActive?: boolean) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  screens.clear();
  const state: StackNavigationState<ParamListBase> = {
    key: "stack",
    type: "stack",
    stale: false,
    index: 1,
    routeNames: ["Home", "Thread"],
    routes: [home, thread],
    preloadedRoutes: [],
  };
  const navigation = { getState: () => state, emit: vi.fn(), dispatch: vi.fn() };
  const descriptor = (route: typeof home) => ({
    route,
    navigation,
    options: {},
    render: () => null,
  });
  const onRootVisibilityChange = vi.fn();
  const onNativePopChange = vi.fn();
  const stack = (
    <V5CardStackView
      {...({
        state,
        navigation,
        descriptors: { home: descriptor(home), thread: descriptor(thread) },
        describe: () => descriptor(home),
      } as unknown as V5StackViewProps)}
      onRootVisibilityChange={onRootVisibilityChange}
      onNativePopChange={onNativePopChange}
    />
  );
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      tabActive === undefined ? (
        stack
      ) : (
        <NativeWorkspaceTabActivityContext value={{ active: tabActive, isActive: () => tabActive }}>
          {stack}
        </NativeWorkspaceTabActivityContext>
      ),
    ),
  );
  return {
    onRootVisibilityChange,
    onNativePopChange,
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("hides the root when a detail card appears, including after a cancelled back swipe", () => {
  using stack = renderThreadStack(true);

  // Cold-start deep link: Home's initial willAppear arrives before the thread's.
  fire("home", "onWillAppear");
  fire("thread", "onWillAppear");
  expect(stack.onRootVisibilityChange).toHaveBeenLastCalledWith(false);

  fire("home", "onWillAppear");
  fire("thread", "onDidAppear");
  expect(stack.onRootVisibilityChange).toHaveBeenLastCalledWith(false);
});

it("disables ASCII WebViews for routes >= 2 deep and pauses the immediate predecessor", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  screens.clear();
  columnPropsByRoute.clear();
  const files = { key: "files", name: "ThreadFiles" };
  const state: StackNavigationState<ParamListBase> = {
    key: "stack",
    type: "stack",
    stale: false,
    index: 2,
    routeNames: ["Home", "Thread", "ThreadFiles"],
    routes: [home, thread, files],
    preloadedRoutes: [],
  };
  const navigation = { getState: () => state, emit: vi.fn(), dispatch: vi.fn() };
  const descriptor = (route: typeof home) => ({
    route,
    navigation,
    options: {},
    render: () => null,
  });
  const root = createRoot(document.createElement("div"));
  try {
    act(() =>
      root.render(
        <V5CardStackView
          {...({
            state,
            navigation,
            descriptors: {
              home: descriptor(home),
              thread: descriptor(thread),
              files: descriptor(files),
            },
            describe: () => descriptor(home),
          } as unknown as V5StackViewProps)}
        />,
      ),
    );
    expect(columnPropsByRoute.get("files")).toMatchObject({
      disableAsciiWebView: false,
      pauseAsciiWebView: false,
    });
    expect(columnPropsByRoute.get("thread")).toMatchObject({
      disableAsciiWebView: false,
      pauseAsciiWebView: true,
    });
    expect(columnPropsByRoute.get("home")).toMatchObject({
      disableAsciiWebView: true,
      pauseAsciiWebView: true,
    });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
