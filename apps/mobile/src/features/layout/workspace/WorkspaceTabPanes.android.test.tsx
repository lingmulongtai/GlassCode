import { act, createContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  freezeByTab: new Map<string, boolean>(),
  idleCallbacks: [] as Array<() => void>,
  springCallbacks: [] as Array<(finished?: boolean) => void>,
  panEnabledValues: [] as boolean[],
  panCallbacks: {} as {
    onBegin?: () => void;
    onStart?: () => void;
    onEnd?: (event: { readonly translationX: number; readonly velocityX: number }) => void;
    onFinalize?: (event: unknown, success: boolean) => void;
  },
}));

vi.mock("react-native", () => ({
  I18nManager: { isRTL: false },
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    create: <T extends Record<string, unknown>>(styles: T) => styles,
  },
  View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));

vi.mock("react-freeze", () => ({
  Freeze: (props: { readonly freeze: boolean; readonly children?: ReactNode }) => (
    <div data-freeze={String(props.freeze)}>{props.children}</div>
  ),
}));

vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  Gesture: {
    Pan: () => {
      const chain = {
        enabled: (value: boolean) => {
          harness.panEnabledValues.push(value);
          return chain;
        },
        activeOffsetX: () => chain,
        failOffsetY: () => chain,
        onBegin: (fn: () => void) => {
          harness.panCallbacks.onBegin = fn;
          return chain;
        },
        onStart: (fn: () => void) => {
          harness.panCallbacks.onStart = fn;
          return chain;
        },
        onUpdate: () => chain,
        onEnd: (
          fn: (event: { readonly translationX: number; readonly velocityX: number }) => void,
        ) => {
          harness.panCallbacks.onEnd = fn;
          return chain;
        },
        onFinalize: (fn: (event: unknown, success: boolean) => void) => {
          harness.panCallbacks.onFinalize = fn;
          return chain;
        },
      };
      return chain;
    },
  },
}));

vi.mock("react-native-reanimated", () => {
  const useSharedValue = <T,>(initial: T) => {
    const ref = useRef<{ value: T; get: () => T; set: (next: T) => void } | null>(null);
    if (ref.current === null) {
      const sv = {
        value: initial,
        get: () => sv.value,
        set: (next: T) => {
          sv.value = next;
        },
      };
      ref.current = sv;
    }
    return ref.current;
  };
  return {
    default: {
      View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
    },
    cancelAnimation: vi.fn(),
    Easing: { out: () => () => 0, quad: () => 0 },
    ReduceMotion: { Never: "never" },
    runOnJS: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useAnimatedReaction: vi.fn(),
    useAnimatedStyle: () => ({}),
    useReducedMotion: () => false,
    useSharedValue,
    withSpring: <T,>(v: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
      if (callback) harness.springCallbacks.push(callback);
      return v;
    },
    withTiming: <T,>(v: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
      if (callback) harness.springCallbacks.push(callback);
      return v;
    },
  };
});

vi.mock("../../../lib/afterInteractions", () => ({
  runAfterInteractions: (fn: () => void) => {
    harness.idleCallbacks.push(fn);
    return { cancel: () => undefined };
  },
}));
vi.mock("../../../components/ui/GlassHeaderOverlayContext", () => ({
  GlassBackdropScopeHostedContext: ({ children }: { readonly children?: ReactNode }) => children,
  useHasHostedGlassBackdropScope: () => true,
}));
vi.mock("../../../components/ui/Pane", () => ({ usePaneRole: () => "content" }));
vi.mock("../../../components/ui/ScreenContent", () => ({
  useOptionalScreenFocused: () => true,
}));
vi.mock("../../../components/ui/splitHeaderContexts", () => ({
  SplitHeaderSidebarFloatsContext: createContext(false),
}));
vi.mock("../../../native/T3LiquidGlass", () => ({
  nativeArgbColor: () => 0,
  pulseNativeGlassBackdrop: vi.fn(),
  setNativeGlassPagerPosition: vi.fn(),
  T3GlassBackdropScopeView: ({ children }: { readonly children?: ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock("../../home/home-launch-splash", () => ({
  isLaunchSplashHidden: () => true,
  subscribeLaunchSplashHidden: () => () => {},
}));
vi.mock("../../liquid-glass/LiquidGlassProvider", () => ({
  useOptionalLiquidGlass: () => null,
}));
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ asciiAnimalsEnabled: false, themeAppearance: "dark" }),
}));
vi.mock("../adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("./AndroidWorkspaceTabsProvider", () => ({
  useAndroidWorkspaceRoot: () => null,
}));

import { WorkspaceTabPanes } from "./WorkspaceTabPanes.android";

const roots: Root[] = [];

function createMountedRoot() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  return {
    container,
    render: (element: ReactNode) => act(() => root.render(element)),
  };
}

function freezeStateOfTab(container: HTMLElement, tab: string): string | null {
  const span = container.querySelector(`[data-tab="${tab}"]`);
  return span?.parentElement?.getAttribute("data-freeze") ?? null;
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  harness.freezeByTab.clear();
  harness.idleCallbacks.length = 0;
  harness.springCallbacks.length = 0;
  harness.panEnabledValues.length = 0;
  harness.panCallbacks = {};
});

describe("WorkspaceTabPanes.android", () => {
  it("renders the active tab unfrozen on initial cold start without mounting hidden tabs", () => {
    const markup = renderToStaticMarkup(
      <WorkspaceTabPanes
        tabs={["threads", "github", "usage"]}
        swipeTabs={["threads", "github", "usage"]}
        swipeEnabled
        selected="threads"
        onSelectTab={() => {}}
        renderTab={(tab) => <span data-tab={tab}>{tab}</span>}
      />,
    );

    expect(markup).toContain('data-tab="threads"');
    expect(markup).not.toContain('data-tab="github"');
    expect(markup).toContain('data-freeze="false"');
  });

  it("keeps the active tab and immediate swipe neighbors unfrozen while freezing tabs at distance >= 2", async () => {
    const { container, render } = createMountedRoot();
    const renderTabs = (selected: "threads" | "github" | "usage") =>
      render(
        <WorkspaceTabPanes
          tabs={["threads", "github", "usage"]}
          swipeTabs={["threads", "github", "usage"]}
          swipeEnabled
          selected={selected}
          onSelectTab={() => {}}
          renderTab={(tab) => <span data-tab={tab}>{tab}</span>}
        />,
      );

    renderTabs("threads");
    // Flush idle preload and post-mount microtask so preloaded panes settle.
    await act(async () => {
      for (const cb of harness.idleCallbacks.splice(0)) cb();
      await Promise.resolve();
    });
    expect(freezeStateOfTab(container, "threads")).toBe("false");
    expect(freezeStateOfTab(container, "github")).toBe("false");

    // Visit "usage" (index 2) then return to "threads" (index 0) and settle.
    renderTabs("usage");
    await act(async () => {
      for (const cb of harness.springCallbacks.splice(0)) cb(true);
      await Promise.resolve();
    });
    expect(freezeStateOfTab(container, "usage")).toBe("false");
    expect(freezeStateOfTab(container, "github")).toBe("false");
    expect(freezeStateOfTab(container, "threads")).toBe("true");

    renderTabs("threads");
    await act(async () => {
      for (const cb of harness.springCallbacks.splice(0)) cb(true);
      await Promise.resolve();
    });
    // Distance 0 ("threads") and distance 1 ("github") stay unfrozen; distance 2 ("usage") freezes.
    expect(freezeStateOfTab(container, "threads")).toBe("false");
    expect(freezeStateOfTab(container, "github")).toBe("false");
    expect(freezeStateOfTab(container, "usage")).toBe("true");
  });

  it("restores settled state after a cancelled non-reduced-motion swipe so distant tabs re-freeze", async () => {
    const { container, render } = createMountedRoot();
    const renderTabs = (selected: "threads" | "github" | "usage") =>
      render(
        <WorkspaceTabPanes
          tabs={["threads", "github", "usage"]}
          swipeTabs={["threads", "github", "usage"]}
          swipeEnabled
          selected={selected}
          onSelectTab={() => {}}
          renderTab={(tab) => <span data-tab={tab}>{tab}</span>}
        />,
      );

    renderTabs("usage");
    renderTabs("threads");
    await act(async () => {
      for (const cb of harness.springCallbacks.splice(0)) cb(true);
      await Promise.resolve();
    });
    expect(freezeStateOfTab(container, "usage")).toBe("true");

    // Start a swipe -> distance-2 tab unfreezes while swiping.
    act(() => {
      harness.panCallbacks.onStart?.();
    });
    expect(freezeStateOfTab(container, "usage")).toBe("false");

    // Cancel the swipe (success=false) -> spring snaps back and its onSettled callback must
    // call handleSwipeSettled so isSwiping/settled recover and distance-2 tab re-freezes.
    harness.springCallbacks.length = 0;
    act(() => {
      harness.panCallbacks.onFinalize?.({}, false);
    });
    expect(harness.springCallbacks).toHaveLength(1);
    await act(async () => {
      for (const cb of harness.springCallbacks.splice(0)) cb(true);
      await Promise.resolve();
    });
    expect(freezeStateOfTab(container, "usage")).toBe("true");
  });

  it("keeps non-swipe split panes freezing inactive tabs", () => {
    const { container, render } = createMountedRoot();
    const renderSplit = (selected: "threads" | "github") =>
      render(
        <WorkspaceTabPanes
          tabs={["threads", "github"]}
          selected={selected}
          renderTab={(tab) => <span data-tab={tab}>{tab}</span>}
        />,
      );

    renderSplit("threads");
    renderSplit("github");
    expect(freezeStateOfTab(container, "threads")).toBe("true");
    expect(freezeStateOfTab(container, "github")).toBe("false");
  });

  it("mounts and activates a cold unvisited split-view tab even with deferActivity and empty preloadTabs", () => {
    const { container, render } = createMountedRoot();
    const renderSplit = (selected: "threads" | "usage" | "workflows") =>
      render(
        <WorkspaceTabPanes
          tabs={["threads", "usage", "workflows"]}
          preloadTabs={[]}
          deferActivity
          selected={selected}
          renderTab={(tab) => <span data-tab={tab}>{tab}</span>}
        />,
      );

    renderSplit("threads");
    expect(container.querySelector('[data-tab="usage"]')).toBeNull();
    renderSplit("usage");
    expect(freezeStateOfTab(container, "threads")).toBe("true");
    expect(freezeStateOfTab(container, "usage")).toBe("false");
    renderSplit("workflows");
    expect(freezeStateOfTab(container, "usage")).toBe("true");
    expect(freezeStateOfTab(container, "workflows")).toBe("false");
  });

  it("toggling swipeGestureEnabled disables only the pan gesture without unmounting active or preloaded tab panes", async () => {
    const { container, render } = createMountedRoot();
    const mountsByTab = new Map<string, number>();
    const unmountsByTab = new Map<string, number>();

    function StatefulTab(props: { readonly tab: string }) {
      const [draft, setDraft] = useState("initial");
      useEffect(() => {
        mountsByTab.set(props.tab, (mountsByTab.get(props.tab) ?? 0) + 1);
        return () => {
          unmountsByTab.set(props.tab, (unmountsByTab.get(props.tab) ?? 0) + 1);
        };
      }, [props.tab]);
      return (
        <button type="button" data-tab={props.tab} onClick={() => setDraft("searching")}>
          {draft}
        </button>
      );
    }

    const renderTabs = (swipeGestureEnabled: boolean) =>
      render(
        <WorkspaceTabPanes
          tabs={["threads", "pullRequests", "settings"]}
          swipeTabs={["threads", "pullRequests", "settings"]}
          swipeEnabled
          swipeGestureEnabled={swipeGestureEnabled}
          selected="settings"
          onSelectTab={() => {}}
          renderTab={(tab) => <StatefulTab tab={tab} />}
        />,
      );

    renderTabs(true);
    await act(async () => {
      for (const cb of harness.idleCallbacks.splice(0)) cb();
      await Promise.resolve();
    });

    const settingsButton = container.querySelector<HTMLButtonElement>('[data-tab="settings"]');
    expect(settingsButton?.textContent).toBe("initial");
    act(() => settingsButton!.click());
    expect(settingsButton?.textContent).toBe("searching");
    expect(harness.panEnabledValues.at(-1)).toBe(true);

    // Entering search disables horizontal swiping without unmounting Settings or its neighbor.
    renderTabs(false);
    expect(harness.panEnabledValues.at(-1)).toBe(false);
    expect(container.querySelector('[data-tab="settings"]')).toBe(settingsButton);
    expect(settingsButton?.textContent).toBe("searching");
    expect(mountsByTab.get("settings")).toBe(1);
    expect(unmountsByTab.get("settings") ?? 0).toBe(0);
    expect(unmountsByTab.get("pullRequests") ?? 0).toBe(0);

    // Leaving search re-enables horizontal swiping with zero remounts.
    renderTabs(true);
    expect(harness.panEnabledValues.at(-1)).toBe(true);
    expect(container.querySelector('[data-tab="settings"]')).toBe(settingsButton);
    expect(mountsByTab.get("settings")).toBe(1);
    expect(unmountsByTab.get("settings") ?? 0).toBe(0);
  });
});
