import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { NativeStackView } from "@react-navigation/native-stack";

type StackViewProps = ComponentProps<typeof NativeStackView>;

const harness = vi.hoisted(() => ({
  usesSplitView: true,
  innerStackProps: null as {
    readonly state: { readonly routes: readonly { readonly key: string; readonly name: string }[] };
    readonly descriptors: Record<
      string,
      {
        readonly options: Record<string, unknown>;
        readonly render: () => ReactNode;
      }
    >;
  } | null,
  sidebarFreezeState: [] as Array<boolean>,
}));

vi.mock("react-native", () => ({
  View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("react-freeze", () => ({
  Freeze: (props: { readonly freeze: boolean; readonly children?: ReactNode }) => (
    <div data-freeze={String(props.freeze)}>{props.children}</div>
  ),
}));

vi.mock("@react-navigation/native", () => ({
  createNavigatorFactory: () => () => ({}),
  StackRouter: {},
  useNavigationBuilder: () => ({}),
  usePreventRemoveContext: () => ({ preventedRoutes: {} }),
}));

vi.mock("@react-navigation/native-stack", () => ({
  NativeStackView: (props: {
    readonly presentationEnvelope?: boolean;
    readonly state: { readonly routes: readonly { readonly key: string; readonly name: string }[] };
    readonly descriptors: Record<
      string,
      { readonly options: Record<string, unknown>; readonly render: () => ReactNode }
    >;
  }) => {
    if (props.presentationEnvelope) {
      return (
        <div>
          {props.state.routes.map((route) => (
            <div key={route.key}>{props.descriptors[route.key]?.render()}</div>
          ))}
        </div>
      );
    }
    harness.innerStackProps = props;
    return (
      <div data-inner-stack="true">
        {props.state.routes.map((route) => (
          <div key={route.key} data-route={route.name}>
            {props.descriptors[route.key]?.render()}
          </div>
        ))}
      </div>
    );
  },
}));

vi.mock("../../components/ui/AndroidInWindowSheet.android", () => ({
  AndroidInWindowSheet: () => null,
}));
vi.mock("../../components/ui/BottomSheetContext", () => ({
  BottomSheetContext: ({ children }: { readonly children?: ReactNode }) => children,
}));
vi.mock("../../components/ui/RoutedFormSheetContext", () => ({
  RoutedFormSheetContext: ({ children }: { readonly children?: ReactNode }) => children,
}));
vi.mock("../../native/T3LiquidGlass", () => ({
  pulseNativeGlassBackdrop: vi.fn(),
}));
vi.mock("./adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: harness.usesSplitView } }),
}));

import { WorkspaceColumnsRendererContext } from "./workspace-presentation-context";
import { WorkspaceStackView } from "./createWorkspaceStackNavigator.android";

function renderWorkspaceStack(routes: readonly { readonly key: string; readonly name: string }[]) {
  const descriptors = Object.fromEntries(
    routes.map((route) => [
      route.key,
      {
        route,
        navigation: { dispatch: vi.fn(), getState: () => ({ routes }) },
        options: {},
        render: () => <span data-screen={route.name}>{route.name}</span>,
      },
    ]),
  );
  const viewProps = {
    state: {
      key: "stack",
      type: "stack",
      stale: false,
      index: routes.length - 1,
      routeNames: routes.map((route) => route.name),
      routes,
      preloadedRoutes: [],
    },
    descriptors,
    describe: (route: { readonly key: string }) => descriptors[route.key],
    navigation: { dispatch: vi.fn(), getState: () => ({ routes }) },
  } as unknown as StackViewProps;

  return renderToStaticMarkup(
    <WorkspaceColumnsRendererContext
      value={(content, sidebar) => (
        <div data-columns="true">
          <div data-sidebar="true">{sidebar}</div>
          <div data-content="true">{content}</div>
        </div>
      )}
    >
      <WorkspaceStackView {...viewProps} />
    </WorkspaceColumnsRendererContext>,
  );
}

afterEach(() => {
  harness.usesSplitView = true;
  harness.innerStackProps = null;
  harness.sidebarFreezeState.length = 0;
});

describe("createWorkspaceStackNavigator.android split-view dual-Home freeze", () => {
  it("keeps detail-column Home unfrozen at depth 2 for Android Predictive Back without double freezeOnBlur", () => {
    harness.usesSplitView = true;
    const markup = renderWorkspaceStack([
      { key: "home-1", name: "Home" },
      { key: "thread-1", name: "Thread" },
    ]);

    expect(harness.innerStackProps?.descriptors["home-1"]?.options.freezeOnBlur).toBe(false);
    expect(markup).toContain('<div data-sidebar="true"><span data-screen="Home">Home</span></div>');
    expect(markup).toContain(
      '<div data-route="Home"><div data-freeze="false"><span data-screen="Home">Home</span></div></div>',
    );
  });

  it("freezes covered detail-column Home when covered 2+ levels deep while keeping sidebar Home live", () => {
    harness.usesSplitView = true;
    const markup = renderWorkspaceStack([
      { key: "home-1", name: "Home" },
      { key: "thread-1", name: "Thread" },
      { key: "files-1", name: "ThreadFiles" },
    ]);

    expect(harness.innerStackProps?.descriptors["home-1"]?.options.freezeOnBlur).toBe(false);
    expect(markup).toContain('<div data-sidebar="true"><span data-screen="Home">Home</span></div>');
    expect(markup).toContain(
      '<div data-route="Home"><div data-freeze="true"><span data-screen="Home">Home</span></div></div>',
    );
  });

  it("unfreezes detail-column Home when Thread closes back to empty detail", () => {
    harness.usesSplitView = true;
    const markup = renderWorkspaceStack([{ key: "home-1", name: "Home" }]);

    expect(harness.innerStackProps?.descriptors["home-1"]?.options.freezeOnBlur).toBe(false);
    expect(markup).toContain(
      '<div data-route="Home"><div data-freeze="false"><span data-screen="Home">Home</span></div></div>',
    );
  });

  it("does not freeze Home directly beneath Thread on compact single-pane layouts", () => {
    harness.usesSplitView = false;
    const markup = renderWorkspaceStack([
      { key: "home-1", name: "Home" },
      { key: "thread-1", name: "Thread" },
    ]);

    expect(harness.innerStackProps?.descriptors["home-1"]?.options.freezeOnBlur).toBeUndefined();
    expect(markup).toContain('<div data-route="Home"><span data-screen="Home">Home</span></div>');
  });
});
