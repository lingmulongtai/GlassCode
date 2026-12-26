import type { MenuAction } from "@react-native-menu/menu";
import { act, memo, use, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", async () => {
  const { createContext } = await import("react");
  return {
    NavigationContext: createContext(undefined),
    NavigationRouteContext: createContext(undefined),
  };
});

const reanimatedHarness = vi.hoisted(() => ({
  reducedMotion: false,
  withTimingCalls: [] as Array<{ readonly toValue: unknown; readonly config: unknown }>,
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  },
  cancelAnimation: () => {},
  Easing: {
    cubic: (value: number) => value,
    out: (fn: (value: number) => number) => fn,
  },
  ReduceMotion: { Never: "never", System: "system" },
  useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
  useReducedMotion: () => reanimatedHarness.reducedMotion,
  useSharedValue: <T,>(initial: T) => {
    const ref = {
      value: initial,
      get: () => ref.value,
      set: (next: T) => {
        ref.value = next;
      },
    };
    return ref;
  },
  withTiming: <T,>(toValue: T, config?: unknown) => {
    reanimatedHarness.withTimingCalls.push({ toValue, config });
    return toValue;
  },
}));

const keyboardDismissSpy = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Keyboard: { dismiss: () => keyboardDismissSpy() },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 0, left: 0, right: 0 }),
}));

vi.mock("../../features/layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
  useWorkspacePaneState: () => ({
    panes: { primarySidebarVisible: false },
  }),
}));

vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: () => {},
}));

const latestAnchoredMenuProps = vi.hoisted(() => ({
  current: null as {
    readonly actions: ReadonlyArray<MenuAction>;
    readonly onPressAction: (event: { readonly nativeEvent: { readonly event: string } }) => void;
    readonly title?: string;
  } | null,
}));

vi.mock("./AndroidAnchoredMenu.android", () => ({
  AndroidAnchoredMenu: (props: {
    readonly actions: ReadonlyArray<MenuAction>;
    readonly onPressAction: (event: { readonly nativeEvent: { readonly event: string } }) => void;
    readonly title?: string;
    readonly children?: ReactNode | ((open: () => void) => ReactNode);
  }) => {
    latestAnchoredMenuProps.current = {
      actions: props.actions,
      onPressAction: props.onPressAction,
      title: props.title,
    };
    return typeof props.children === "function" ? props.children(() => {}) : props.children;
  },
}));

vi.mock("./AndroidScreenHeader.android", () => ({
  AndroidHeaderIconButton: (props: {
    readonly accessibilityLabel: string;
    readonly icon: string;
    readonly onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      data-icon={props.icon}
      onClick={props.onPress}
    />
  ),
  AndroidHeaderPillButton: (props: {
    readonly accessibilityLabel: string;
    readonly label: string;
    readonly icon: string;
    readonly statusDotColor?: string | undefined;
    readonly trailingIcon?: unknown;
    readonly updateBadge?: boolean | undefined;
    readonly updateInProgress?: boolean | undefined;
    readonly onPress?: (anchor?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }) => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      data-icon={props.icon}
      data-status-dot={props.statusDotColor ?? ""}
      data-update-badge={props.updateBadge ? "true" : "false"}
      data-update-in-progress={props.updateInProgress ? "true" : "false"}
      data-trailing-icon={
        props.trailingIcon === null
          ? "none"
          : typeof props.trailingIcon === "string"
            ? props.trailingIcon
            : props.trailingIcon && typeof props.trailingIcon === "object"
              ? JSON.stringify(props.trailingIcon)
              : ""
      }
      onClick={() => props.onPress?.({ x: 180, y: 42, width: 108, height: 36 })}
    >
      {props.label}
    </button>
  ),
}));

vi.mock("./AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));

vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));

const glassSurfaceRenderSpy = vi.hoisted(() => vi.fn());

vi.mock("./GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => {
    glassSurfaceRenderSpy();
    return <div data-testid="workspace-app-bar-host">{props.children}</div>;
  },
}));

vi.mock("./Pane", () => ({
  usePaneRole: () => "content",
}));

vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, fabSize: 56, buttonSize: 48 }),
}));

vi.mock("../../features/liquid-glass/LiquidGlassProvider", () => ({
  useOptionalLiquidGlass: () => null,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));

import { NavigationRouteContext } from "@react-navigation/native";
import { WorkspaceVisibleRouteContext } from "../../features/layout/workspace-presentation-context";
import {
  AndroidSettingsStackContext,
  SettingsStackEntryActivityContext,
  type AndroidSettingsStackEntry,
} from "../../features/settings/android-settings-stack-context";
import {
  NativeWorkspaceTabActivityContext,
  NativeWorkspaceTabImmediateActivityContext,
} from "../../native/v5-workspace-context";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
} from "./GlassHeaderOverlayContext";
import {
  useHasOuterWorkspaceAppBarScope,
  WorkspaceAppBar,
  WorkspaceAppBarScope,
} from "./WorkspaceAppBar.android";

const HOME_ROUTE = { key: "home-key", name: "Home" };

const MemoizedStaticScene = memo(function StaticScene(props: { readonly children: ReactNode }) {
  return <>{props.children}</>;
});

function NestedWorkspaceHost(props: {
  readonly activeTab: "threads" | "pullRequests" | "settings";
}) {
  const hasOuterScope = useHasOuterWorkspaceAppBarScope();
  const tabs = [
    { id: "threads" as const, title: "GlassCode" },
    { id: "pullRequests" as const, title: "Pull requests" },
    { id: "settings" as const, title: "Settings" },
  ];
  return (
    <WorkspaceAppBarScope enabled={!hasOuterScope}>
      {tabs.map((tab) => (
        <NativeWorkspaceTabActivityContext
          key={tab.id}
          value={{
            active: props.activeTab === tab.id,
            isActive: () => props.activeTab === tab.id,
          }}
        >
          <WorkspaceAppBar title={tab.title} />
        </NativeWorkspaceTabActivityContext>
      ))}
    </WorkspaceAppBarScope>
  );
}

function TestWorkspaceHarness(props: {
  readonly activeTab: "threads" | "pullRequests" | "settings";
  readonly visibleRouteKey: string;
  readonly settingsRoutes: ReadonlyArray<{
    readonly key: string;
    readonly name: string;
    readonly title: string;
  }>;
  readonly pushedRoute?: {
    readonly key: string;
    readonly name: string;
    readonly title: string;
  };
  readonly onBack?: () => void;
}) {
  const entries: readonly AndroidSettingsStackEntry[] = props.settingsRoutes.map((route) => ({
    key: route.key,
    name: route.name,
    guardBack: false,
    render: () => (
      <NavigationRouteContext value={{ key: route.key, name: route.name }}>
        <MemoizedStaticScene>
          <WorkspaceAppBar title={route.title} onBack={props.onBack} />
        </MemoizedStaticScene>
      </NavigationRouteContext>
    ),
  }));

  return (
    <WorkspaceVisibleRouteContext value={props.visibleRouteKey}>
      <AndroidSettingsStackContext
        value={{
          hosted: true,
          entries,
          visibleRouteName: props.pushedRoute?.name ?? props.settingsRoutes.at(-1)?.name ?? "Home",
        }}
      >
        <WorkspaceAppBarScope enabled>
          <NavigationRouteContext value={HOME_ROUTE}>
            <NestedWorkspaceHost activeTab={props.activeTab} />
          </NavigationRouteContext>
          {props.pushedRoute ? (
            <NavigationRouteContext
              value={{ key: props.pushedRoute.key, name: props.pushedRoute.name }}
            >
              <WorkspaceAppBar title={props.pushedRoute.title} onBack={props.onBack} />
            </NavigationRouteContext>
          ) : null}
          {entries.map((entry, index) => (
            <SettingsStackEntryActivityContext
              key={entry.key}
              value={{ active: index === entries.length - 1, depth: index }}
            >
              {entry.render()}
            </SettingsStackEntryActivityContext>
          ))}
        </WorkspaceAppBarScope>
      </AndroidSettingsStackContext>
    </WorkspaceVisibleRouteContext>
  );
}

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  latestAnchoredMenuProps.current = null;
  reanimatedHarness.reducedMotion = false;
  reanimatedHarness.withTimingCalls.length = 0;
  keyboardDismissSpy.mockClear();
  vi.unstubAllGlobals();
});

it("updates the stationary header across Settings, About, General, deep subpages, Back, and workspace tabs", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const onBack = vi.fn();
  const hostTitle = () =>
    container.querySelector('[data-testid="workspace-app-bar-host"] span')?.textContent;
  const hasBackButton = () =>
    container.querySelector(
      '[data-testid="workspace-app-bar-host"] button[aria-label="Navigate up"]',
    ) !== null;

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="threads"
        visibleRouteKey={HOME_ROUTE.key}
        settingsRoutes={[]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("GlassCode");
  expect(hasBackButton()).toBe(false);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="settings"
        visibleRouteKey={HOME_ROUTE.key}
        settingsRoutes={[]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("Settings");
  expect(hasBackButton()).toBe(false);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="settings"
        visibleRouteKey="about-1"
        settingsRoutes={[{ key: "about-1", name: "SettingsAbout", title: "About" }]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("About");
  expect(hasBackButton()).toBe(true);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="settings"
        visibleRouteKey="licenses-1"
        settingsRoutes={[
          { key: "about-1", name: "SettingsAbout", title: "About" },
          { key: "licenses-1", name: "SettingsOpenSourceLicenses", title: "Open source licenses" },
        ]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("Open source licenses");
  expect(hasBackButton()).toBe(true);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="settings"
        visibleRouteKey="about-1"
        settingsRoutes={[{ key: "about-1", name: "SettingsAbout", title: "About" }]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("About");
  expect(hasBackButton()).toBe(true);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="settings"
        visibleRouteKey={HOME_ROUTE.key}
        settingsRoutes={[]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("Settings");
  expect(hasBackButton()).toBe(false);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="settings"
        visibleRouteKey="general-1"
        settingsRoutes={[{ key: "general-1", name: "SettingsOrganization", title: "General" }]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("General");
  expect(hasBackButton()).toBe(true);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="settings"
        visibleRouteKey="language-1"
        settingsRoutes={[
          { key: "general-1", name: "SettingsOrganization", title: "General" },
          { key: "language-1", name: "SettingsLanguage", title: "Language" },
        ]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("Language");
  expect(hasBackButton()).toBe(true);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="threads"
        visibleRouteKey={HOME_ROUTE.key}
        settingsRoutes={[]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("GlassCode");
  expect(hasBackButton()).toBe(false);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="pullRequests"
        visibleRouteKey={HOME_ROUTE.key}
        settingsRoutes={[]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("Pull requests");
  expect(hasBackButton()).toBe(false);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="threads"
        visibleRouteKey="thread-1"
        settingsRoutes={[]}
        pushedRoute={{ key: "thread-1", name: "Thread", title: "New thread" }}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("New thread");
  expect(hasBackButton()).toBe(true);

  act(() =>
    root.render(
      <TestWorkspaceHarness
        activeTab="threads"
        visibleRouteKey={HOME_ROUTE.key}
        settingsRoutes={[]}
        onBack={onBack}
      />,
    ),
  );
  expect(hostTitle()).toBe("GlassCode");
  expect(hasBackButton()).toBe(false);
});

it("does not re-render the glass header on unchanged commits while keeping callbacks fresh", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const firstBack = vi.fn();
  const secondBack = vi.fn();

  function StreamingScreen(props: { readonly onBack: () => void; readonly tick: number }) {
    return (
      <WorkspaceAppBarScope enabled>
        <NavigationRouteContext value={{ key: "thread-1", name: "Thread" }}>
          <WorkspaceAppBar title="Streaming thread" onBack={props.onBack} />
        </NavigationRouteContext>
        <span>{props.tick}</span>
      </WorkspaceAppBarScope>
    );
  }

  glassSurfaceRenderSpy.mockClear();
  act(() => root.render(<StreamingScreen onBack={firstBack} tick={1} />));
  const rendersAfterMount = glassSurfaceRenderSpy.mock.calls.length;

  act(() => root.render(<StreamingScreen onBack={secondBack} tick={2} />));
  act(() => root.render(<StreamingScreen onBack={secondBack} tick={3} />));
  expect(glassSurfaceRenderSpy).toHaveBeenCalledTimes(rendersAfterMount);

  const backButton = container.querySelector(
    '[data-testid="workspace-app-bar-host"] button[aria-label="Navigate up"]',
  ) as HTMLButtonElement | null;
  expect(backButton).not.toBeNull();
  act(() => backButton!.click());
  expect(firstBack).not.toHaveBeenCalled();
  expect(secondBack).toHaveBeenCalledTimes(1);
});

it("keeps menu-only action callbacks fresh without re-rendering GlassSurface and updates on menu item changes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const firstSelect = vi.fn();
  const secondSelect = vi.fn();
  const initialItems: MenuAction[] = [{ id: "rename", title: "Rename thread" }];
  const updatedItems: MenuAction[] = [
    { id: "rename", title: "Rename thread" },
    { id: "archive", title: "Archive thread" },
  ];

  function MenuActionScreen(props: {
    readonly items: ReadonlyArray<MenuAction>;
    readonly onSelect: (id: string) => void;
    readonly tick: number;
  }) {
    return (
      <WorkspaceAppBarScope enabled>
        <NavigationRouteContext value={{ key: "thread-menu", name: "Thread" }}>
          <WorkspaceAppBar
            title="Thread actions"
            actions={[
              {
                accessibilityLabel: "Thread menu",
                icon: "ellipsis",
                menu: {
                  title: "Actions",
                  items: props.items,
                  onSelect: props.onSelect,
                },
              },
            ]}
          />
        </NavigationRouteContext>
        <span>{props.tick}</span>
      </WorkspaceAppBarScope>
    );
  }

  glassSurfaceRenderSpy.mockClear();
  act(() => root.render(<MenuActionScreen items={initialItems} onSelect={firstSelect} tick={1} />));
  const rendersAfterMount = glassSurfaceRenderSpy.mock.calls.length;

  act(() =>
    root.render(<MenuActionScreen items={initialItems} onSelect={secondSelect} tick={2} />),
  );
  expect(glassSurfaceRenderSpy).toHaveBeenCalledTimes(rendersAfterMount);
  expect(latestAnchoredMenuProps.current?.actions).toEqual(initialItems);

  act(() => {
    latestAnchoredMenuProps.current?.onPressAction({ nativeEvent: { event: "rename" } });
  });
  expect(firstSelect).not.toHaveBeenCalled();
  expect(secondSelect).toHaveBeenCalledWith("rename");

  act(() =>
    root.render(<MenuActionScreen items={updatedItems} onSelect={secondSelect} tick={3} />),
  );
  expect(glassSurfaceRenderSpy.mock.calls.length).toBeGreaterThan(rendersAfterMount);
  expect(latestAnchoredMenuProps.current?.actions).toEqual(updatedItems);
});

it("renders labelled pill header actions and updates when the label changes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const onSwitch = vi.fn();

  function MachineChipScreen(props: { readonly machine: string }) {
    return (
      <WorkspaceAppBarScope enabled>
        <NavigationRouteContext value={{ key: "thread-machine", name: "Thread" }}>
          <WorkspaceAppBar
            title="Active thread"
            actions={[
              {
                accessibilityLabel: `Running on ${props.machine}. Switch machine`,
                label: props.machine,
                icon: "laptopcomputer",
                onPress: onSwitch,
              },
            ]}
          />
        </NavigationRouteContext>
      </WorkspaceAppBarScope>
    );
  }

  act(() => root.render(<MachineChipScreen machine="MacBook" />));
  const pill = container.querySelector(
    '[data-testid="workspace-app-bar-host"] button[aria-label="Running on MacBook. Switch machine"]',
  ) as HTMLButtonElement | null;
  expect(pill?.textContent).toBe("MacBook");
  act(() => pill!.click());
  expect(onSwitch).toHaveBeenCalledTimes(1);
  expect(onSwitch).toHaveBeenLastCalledWith({ x: 180, y: 42, width: 108, height: 36 });

  act(() => root.render(<MachineChipScreen machine="Desktop" />));
  const updated = container.querySelector(
    '[data-testid="workspace-app-bar-host"] button[aria-label="Running on Desktop. Switch machine"]',
  ) as HTMLButtonElement | null;
  expect(updated?.textContent).toBe("Desktop");
});

it("forwards pill anchor rect to the latest callback and re-renders when statusDotColor or trailingIcon changes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const firstPress = vi.fn();
  const secondPress = vi.fn();

  function StatusPillScreen(props: {
    readonly statusDotColor?: string;
    readonly trailingIcon?: "chevron.down" | "chevron.up" | null;
    readonly updateBadge?: boolean;
    readonly updateInProgress?: boolean;
    readonly onPress: (anchor?: {
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    }) => void;
  }) {
    return (
      <WorkspaceAppBarScope enabled>
        <NavigationRouteContext value={{ key: "thread-status-pill", name: "Thread" }}>
          <WorkspaceAppBar
            title="Active thread"
            actions={[
              {
                accessibilityLabel: "OAP16",
                label: "OAP16",
                icon: "laptopcomputer",
                statusDotColor: props.statusDotColor,
                trailingIcon: props.trailingIcon,
                updateBadge: props.updateBadge,
                updateInProgress: props.updateInProgress,
                onPress: props.onPress,
              },
            ]}
          />
        </NavigationRouteContext>
      </WorkspaceAppBarScope>
    );
  }

  glassSurfaceRenderSpy.mockClear();
  act(() =>
    root.render(
      <StatusPillScreen
        statusDotColor="#34d399"
        trailingIcon="chevron.down"
        onPress={firstPress}
      />,
    ),
  );
  const rendersAfterMount = glassSurfaceRenderSpy.mock.calls.length;

  // Callback-only churn does not re-render GlassSurface, yet forwards anchor to the latest handler.
  act(() =>
    root.render(
      <StatusPillScreen
        statusDotColor="#34d399"
        trailingIcon="chevron.down"
        onPress={secondPress}
      />,
    ),
  );
  expect(glassSurfaceRenderSpy).toHaveBeenCalledTimes(rendersAfterMount);

  const button = () =>
    container.querySelector(
      '[data-testid="workspace-app-bar-host"] button[aria-label="OAP16"]',
    ) as HTMLButtonElement | null;
  expect(button()?.getAttribute("data-status-dot")).toBe("#34d399");
  expect(button()?.getAttribute("data-trailing-icon")).toBe("chevron.down");

  act(() => button()!.click());
  expect(firstPress).not.toHaveBeenCalled();
  expect(secondPress).toHaveBeenCalledWith({ x: 180, y: 42, width: 108, height: 36 });

  // Changing statusDotColor, trailingIcon, updateBadge, or updateInProgress updates the hosted header.
  act(() =>
    root.render(
      <StatusPillScreen
        statusDotColor="#fbbf24"
        trailingIcon="chevron.up"
        updateBadge
        onPress={secondPress}
      />,
    ),
  );
  expect(glassSurfaceRenderSpy.mock.calls.length).toBeGreaterThan(rendersAfterMount);
  expect(button()?.getAttribute("data-status-dot")).toBe("#fbbf24");
  expect(button()?.getAttribute("data-trailing-icon")).toBe("chevron.up");
  expect(button()?.getAttribute("data-update-badge")).toBe("true");
  expect(button()?.getAttribute("data-update-in-progress")).toBe("false");

  const rendersBeforeProgress = glassSurfaceRenderSpy.mock.calls.length;
  act(() =>
    root.render(
      <StatusPillScreen
        statusDotColor="#fbbf24"
        trailingIcon="chevron.up"
        updateBadge
        updateInProgress
        onPress={secondPress}
      />,
    ),
  );
  expect(glassSurfaceRenderSpy.mock.calls.length).toBeGreaterThan(rendersBeforeProgress);
  expect(button()?.getAttribute("data-update-in-progress")).toBe("true");
});

it("reserves the hosted header top inset from frame 0 before any screen registers its bar", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const observedInsets: number[] = [];
  function InsetProbe() {
    const inset = use(GlassHeaderTopInsetContext);
    observedInsets.push(inset);
    return <span data-testid="inset">{inset}</span>;
  }

  act(() =>
    root.render(
      <WorkspaceAppBarScope enabled>
        <InsetProbe />
      </WorkspaceAppBarScope>,
    ),
  );

  // insets.top is mocked as 24 -> Math.max(24, 12) + 84 = 108 on the very first render.
  expect(observedInsets[0]).toBe(108);

  act(() =>
    root.render(
      <WorkspaceAppBarScope enabled={false}>
        <InsetProbe />
      </WorkspaceAppBarScope>,
    ),
  );
  expect(observedInsets[observedInsets.length - 1]).toBe(0);
});

it("updates the stationary header on the same frame via immediate tab activity even while body activity stays deferred", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  function DeferredTabHarness(props: {
    readonly immediateTab: "settings" | "usage";
    readonly deferredTab: "settings" | "usage";
  }) {
    return (
      <WorkspaceAppBarScope enabled>
        {(["settings", "usage"] as const).map((tab) => (
          <NativeWorkspaceTabImmediateActivityContext key={tab} value={props.immediateTab === tab}>
            <NativeWorkspaceTabActivityContext
              value={{
                active: props.deferredTab === tab,
                isActive: () => props.immediateTab === tab,
              }}
            >
              <WorkspaceAppBar title={tab === "settings" ? "Settings" : "Usage"} />
            </NativeWorkspaceTabActivityContext>
          </NativeWorkspaceTabImmediateActivityContext>
        ))}
      </WorkspaceAppBarScope>
    );
  }

  act(() => root.render(<DeferredTabHarness immediateTab="settings" deferredTab="settings" />));
  expect(container.querySelector('[data-testid="workspace-app-bar-host"]')?.textContent).toContain(
    "Settings",
  );

  // Simulate frame 0 of Settings -> Usage where deferred body activity has not caught up yet:
  // the header must already read "Usage" with zero 1-frame lag.
  act(() => root.render(<DeferredTabHarness immediateTab="usage" deferredTab="settings" />));
  expect(container.querySelector('[data-testid="workspace-app-bar-host"]')?.textContent).toContain(
    "Usage",
  );
  expect(
    container.querySelector('[data-testid="workspace-app-bar-host"]')?.textContent,
  ).not.toContain("Settings");
});

it("crossfades stationary header content on route transitions without flickering on same-thread subtitle updates or reduced motion", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const onBack = vi.fn();

  function ThreadHeaderTransitionHarness(props: {
    readonly route: "home" | "thread";
    readonly subtitle: string;
  }) {
    const entries: readonly AndroidSettingsStackEntry[] =
      props.route === "thread"
        ? [
            {
              key: "thread-1",
              name: "Thread",
              guardBack: false,
              render: () => (
                <NavigationRouteContext value={{ key: "thread-1", name: "Thread" }}>
                  <WorkspaceAppBar
                    title="Fix transitions"
                    subtitle={props.subtitle}
                    onBack={onBack}
                  />
                </NavigationRouteContext>
              ),
            },
          ]
        : [];
    return (
      <WorkspaceVisibleRouteContext value={props.route === "thread" ? "thread-1" : HOME_ROUTE.key}>
        <AndroidSettingsStackContext
          value={{
            hosted: true,
            entries,
            visibleRouteName: props.route === "thread" ? "Thread" : "Home",
          }}
        >
          <WorkspaceAppBarScope enabled>
            <NavigationRouteContext value={HOME_ROUTE}>
              <WorkspaceAppBar title="GlassCode" />
            </NavigationRouteContext>
            {entries.map((entry, index) => (
              <SettingsStackEntryActivityContext
                key={entry.key}
                value={{ active: index === entries.length - 1, depth: index }}
              >
                {entry.render()}
              </SettingsStackEntryActivityContext>
            ))}
          </WorkspaceAppBarScope>
        </AndroidSettingsStackContext>
      </WorkspaceVisibleRouteContext>
    );
  }

  reanimatedHarness.withTimingCalls.length = 0;
  act(() => root.render(<ThreadHeaderTransitionHarness route="home" subtitle="Idle" />));
  expect(reanimatedHarness.withTimingCalls).toHaveLength(0);

  // Pushing Home -> Thread triggers a subtle ~140ms content crossfade.
  act(() => root.render(<ThreadHeaderTransitionHarness route="thread" subtitle="Working…" />));
  expect(reanimatedHarness.withTimingCalls).toHaveLength(1);
  expect(reanimatedHarness.withTimingCalls[0]).toMatchObject({
    toValue: 1,
    config: { duration: 140 },
  });

  // Streaming subtitle updates on the same thread do NOT trigger another crossfade.
  act(() =>
    root.render(<ThreadHeaderTransitionHarness route="thread" subtitle="Running tests…" />),
  );
  act(() => root.render(<ThreadHeaderTransitionHarness route="thread" subtitle="Done" />));
  expect(reanimatedHarness.withTimingCalls).toHaveLength(1);

  // Popping Thread -> Home under reduced motion skips the crossfade animation.
  reanimatedHarness.reducedMotion = true;
  act(() => root.render(<ThreadHeaderTransitionHarness route="home" subtitle="Done" />));
  expect(reanimatedHarness.withTimingCalls).toHaveLength(1);
});

it("marks GlassHeaderOverlayHostedContext true from frame 0 while enabled so hosted screens never double-mount overlays", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const observedHosted: boolean[] = [];
  function HostedProbe() {
    observedHosted.push(use(GlassHeaderOverlayHostedContext));
    return null;
  }

  act(() =>
    root.render(
      <WorkspaceAppBarScope enabled>
        <HostedProbe />
      </WorkspaceAppBarScope>,
    ),
  );
  expect(observedHosted[0]).toBe(true);
});

it("keeps pill actions mounted across accessibilityLabel changes when a stable id is set", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  function PillIdentityHarness(props: {
    readonly accessibilityLabel: string;
    readonly updateBadge?: boolean;
    readonly updateInProgress?: boolean;
  }) {
    return (
      <WorkspaceAppBarScope enabled>
        <NavigationRouteContext value={{ key: "thread-pill-key", name: "Thread" }}>
          <WorkspaceAppBar
            title="Thread"
            actions={[
              {
                id: "machine-switch",
                accessibilityLabel: props.accessibilityLabel,
                label: "OMBP",
                icon: "laptopcomputer",
                updateBadge: props.updateBadge,
                updateInProgress: props.updateInProgress,
                onPress: () => {},
              },
            ]}
          />
        </NavigationRouteContext>
      </WorkspaceAppBarScope>
    );
  }

  act(() =>
    root.render(<PillIdentityHarness accessibilityLabel="Running on OMBP. View performance" />),
  );
  const initialButton = container.querySelector('[data-testid="workspace-app-bar-host"] button');
  expect(initialButton).not.toBeNull();

  act(() =>
    root.render(
      <PillIdentityHarness accessibilityLabel="Running on OMBP. Updates available" updateBadge />,
    ),
  );
  const badgedButton = container.querySelector('[data-testid="workspace-app-bar-host"] button');
  expect(badgedButton).toBe(initialButton);

  act(() =>
    root.render(
      <PillIdentityHarness
        accessibilityLabel="Running on OMBP. Updating"
        updateBadge
        updateInProgress
      />,
    ),
  );
  const updatingButton = container.querySelector('[data-testid="workspace-app-bar-host"] button');
  expect(updatingButton).toBe(initialButton);
});

it("dismisses the keyboard without crossfading when hosted search transitions from active to inactive", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  function SearchHeaderHarness(props: { readonly active: boolean; readonly query: string }) {
    return (
      <WorkspaceAppBarScope enabled>
        <NavigationRouteContext value={HOME_ROUTE}>
          <WorkspaceAppBar
            title="Settings"
            search={{
              accessibilityLabel: "Search settings",
              active: props.active,
              field: <input readOnly value={props.query} />,
              onOpen: () => {},
              onClose: () => {},
            }}
          />
        </NavigationRouteContext>
      </WorkspaceAppBarScope>
    );
  }

  act(() => root.render(<SearchHeaderHarness active query="" />));
  expect(keyboardDismissSpy).not.toHaveBeenCalled();

  // Keystrokes replace search.field without triggering a header crossfade or keyboard dismissal.
  act(() => root.render(<SearchHeaderHarness active query="a" />));
  act(() => root.render(<SearchHeaderHarness active query="ap" />));
  expect(reanimatedHarness.withTimingCalls).toHaveLength(0);
  expect(keyboardDismissSpy).not.toHaveBeenCalled();

  // Closing search or switching to a non-searching header dismisses the keyboard.
  act(() => root.render(<SearchHeaderHarness active={false} query="" />));
  expect(keyboardDismissSpy).toHaveBeenCalledTimes(1);
});

it("does not re-render WorkspaceAppBarHost on non-searching updates with fresh search.field elements", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  const firstOpen = vi.fn();
  const secondOpen = vi.fn();

  function RestingSearchScreen(props: {
    readonly active: boolean;
    readonly tick: number;
    readonly onOpen: () => void;
  }) {
    return (
      <WorkspaceAppBarScope enabled>
        <NavigationRouteContext value={HOME_ROUTE}>
          <WorkspaceAppBar
            title="GlassCode"
            search={{
              accessibilityLabel: "Search threads",
              active: props.active,
              field: <input readOnly value={`field-${props.tick}`} />,
              onOpen: props.onOpen,
              onClose: () => {},
            }}
          />
        </NavigationRouteContext>
        <span>{props.tick}</span>
      </WorkspaceAppBarScope>
    );
  }

  glassSurfaceRenderSpy.mockClear();
  act(() => root.render(<RestingSearchScreen active={false} tick={1} onOpen={firstOpen} />));
  const rendersAfterMount = glassSurfaceRenderSpy.mock.calls.length;

  act(() => root.render(<RestingSearchScreen active={false} tick={2} onOpen={secondOpen} />));
  act(() => root.render(<RestingSearchScreen active={false} tick={3} onOpen={secondOpen} />));
  expect(glassSurfaceRenderSpy).toHaveBeenCalledTimes(rendersAfterMount);

  const searchButton = container.querySelector<HTMLButtonElement>(
    '[data-testid="workspace-app-bar-host"] button[aria-label="Search threads"]',
  );
  expect(searchButton).not.toBeNull();
  act(() => searchButton!.click());
  expect(firstOpen).not.toHaveBeenCalled();
  expect(secondOpen).toHaveBeenCalledTimes(1);

  act(() => root.render(<RestingSearchScreen active tick={4} onOpen={secondOpen} />));
  expect(glassSurfaceRenderSpy.mock.calls.length).toBeGreaterThan(rendersAfterMount);
  expect(
    container.querySelector<HTMLInputElement>('[data-testid="workspace-app-bar-host"] input')
      ?.value,
  ).toBe("field-4");
});
