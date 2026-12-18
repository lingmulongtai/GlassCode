import { act, createContext, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
  useGlassHeaderTopInset,
  useHasHostedGlassHeaderOverlay,
} from "../../components/ui/GlassHeaderOverlayContext";
import type { ThreadDetailScreenProps } from "./ThreadDetailScreen";
import { ThreadScreenBinding, ThreadScreenHost } from "./ThreadScreenHost";

const screen = vi.hoisted(() => ({
  renders: 0,
  props: null as null | Record<string, unknown>,
  hostedOverlay: false,
  headerTopInset: 0,
  lastHeaderOnLayout: null as
    | null
    | ((event: { nativeEvent: { layout: { height: number } } }) => void),
}));
const platform = vi.hoisted(() => ({ OS: "ios" as "ios" | "android" }));

vi.mock("react-native", () => ({
  Platform: platform,
  View: ({
    children,
    onLayout,
  }: {
    children: ReactNode;
    onLayout?: (event: { nativeEvent: { layout: { height: number } } }) => void;
  }) => {
    if (onLayout) screen.lastHeaderOnLayout = onLayout;
    return <div>{children}</div>;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaInsetsContext: createContext({ top: 24, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./ThreadDetailScreen", () => ({
  ThreadDetailScreen: (props: Record<string, unknown>) => {
    screen.renders += 1;
    screen.props = props;
    screen.hostedOverlay = useHasHostedGlassHeaderOverlay();
    screen.headerTopInset = useGlassHeaderTopInset();
    return null;
  },
}));

afterEach(() => {
  platform.OS = "ios";
  screen.renders = 0;
  screen.props = null;
  screen.hostedOverlay = false;
  screen.headerTopInset = 0;
  screen.lastHeaderOnLayout = null;
});

function Controller(props: {
  readonly title: string;
  readonly feed: ReadonlyArray<string>;
  readonly onSendMessage: () => string;
  readonly threadId?: string;
}) {
  return (
    <ThreadScreenBinding
      header={<h1>{props.title}</h1>}
      {...({
        selectedThread: { environmentId: "env", id: props.threadId ?? "a" },
        selectedThreadFeed: props.feed,
        onSendMessage: props.onSendMessage,
      } as unknown as ThreadDetailScreenProps)}
    />
  );
}

describe("ThreadScreenHost", () => {
  it("re-renders the thread screen only when its data changes", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const render = (title: string, feed: ReadonlyArray<string>, reply: string) =>
      act(() =>
        root.render(
          <ThreadScreenHost>
            <Controller title={title} feed={feed} onSendMessage={() => reply} />
          </ThreadScreenHost>,
        ),
      );

    render("First", ["a", "b"], "first");
    expect(screen.renders).toBe(1);
    const firstFeed = screen.props?.selectedThreadFeed;

    // A new handler and an equal feed array keep the screen as it is.
    render("First", ["a", "b"], "second");
    expect(screen.renders).toBe(1);
    const onSendMessage = screen.props?.onSendMessage as () => string;
    expect(onSendMessage()).toBe("second");

    // A header-only change updates the header without the screen.
    render("Renamed", ["a", "b"], "second");
    expect(screen.renders).toBe(1);
    expect(container.textContent).toBe("Renamed");

    render("Renamed", ["a", "b", "c"], "second");
    expect(screen.renders).toBe(2);
    expect(screen.props?.selectedThreadFeed).not.toBe(firstFeed);
    expect(screen.props?.selectedThreadFeed).toEqual(["a", "b", "c"]);
  });

  it("keeps a handler taken on one thread bound to that thread", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
    const render = (threadId: string, reply: string) =>
      act(() =>
        root.render(
          <ThreadScreenHost>
            <Controller title="t" feed={[]} threadId={threadId} onSendMessage={() => reply} />
          </ThreadScreenHost>,
        ),
      );

    render("a", "from a");
    const sendOnA = screen.props!.onSendMessage as () => string;
    // A send awaiting input on thread A must not run thread B's handler once B is shown.
    render("b", "from b");
    expect(sendOnA()).toBe("from a");
    const sendOnB = screen.props!.onSendMessage as () => string;
    expect(sendOnB()).toBe("from b");
  });

  it("hosts the glass header overlay and top inset matching the active mobile platform", () => {
    const isAndroid = process.env.T3_MOBILE_TEST_PLATFORM === "android";
    platform.OS = isAndroid ? "android" : "ios";
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() =>
      root.render(
        <ThreadScreenHost>
          <Controller title="Android thread" feed={[]} onSendMessage={() => "ok"} />
        </ThreadScreenHost>,
      ),
    );

    expect(container.textContent).toBe("Android thread");
    expect(screen.hostedOverlay).toBe(isAndroid);
    expect(screen.headerTopInset).toBe(isAndroid ? 108 : 0);
  });

  it("reuses an outer stationary glass header scope when already hosted", () => {
    const isAndroid = process.env.T3_MOBILE_TEST_PLATFORM === "android";
    platform.OS = isAndroid ? "android" : "ios";
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const container = document.createElement("div");
    const root = createRoot(container);
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() =>
      root.render(
        <GlassHeaderOverlayHostedContext value>
          <GlassHeaderTopInsetContext value={96}>
            <ThreadScreenHost>
              <Controller title="Hosted thread" feed={[]} onSendMessage={() => "ok"} />
            </ThreadScreenHost>
          </GlassHeaderTopInsetContext>
        </GlassHeaderOverlayHostedContext>,
      ),
    );

    expect(container.textContent).toBe("Hosted thread");
    expect(screen.hostedOverlay).toBe(isAndroid);
    expect(screen.headerTopInset).toBe(isAndroid ? 96 : 0);
  });

  it("skips redundant Android re-render when initial onLayout matches the estimated header height", () => {
    const isAndroid = process.env.T3_MOBILE_TEST_PLATFORM === "android";
    platform.OS = isAndroid ? "android" : "ios";
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
    const root = createRoot(document.createElement("div"));
    using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };

    act(() =>
      root.render(
        <ThreadScreenHost>
          <Controller title="Android thread" feed={[]} onSendMessage={() => "ok"} />
        </ThreadScreenHost>,
      ),
    );
    expect(screen.headerTopInset).toBe(isAndroid ? 108 : 0);
    expect(screen.renders).toBe(1);

    if (!isAndroid) return;

    // Matching height or <=1px rounding difference does not re-render ThreadDetailScreen.
    act(() => {
      screen.lastHeaderOnLayout?.({ nativeEvent: { layout: { height: 108 } } });
      screen.lastHeaderOnLayout?.({ nativeEvent: { layout: { height: 109 } } });
    });
    expect(screen.renders).toBe(1);
    expect(screen.headerTopInset).toBe(108);

    // A genuine >1px header height difference still updates the inset.
    act(() => {
      screen.lastHeaderOnLayout?.({ nativeEvent: { layout: { height: 124 } } });
    });
    expect(screen.renders).toBe(2);
    expect(screen.headerTopInset).toBe(124);
  });
});
