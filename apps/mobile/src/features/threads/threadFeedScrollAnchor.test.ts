// @effect-diagnostics nodeBuiltinImport:off - loads the LegendList bundle from disk to verify its child order.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeVM from "node:vm";

import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveEffectiveScrollOffset,
  resolveHistoryControlSeenKey,
  shouldAutoLoadEarlierHistory,
  splitAndroidScrollViewChildren,
} from "./threadFeedScrollAnchor";

const require = NodeModule.createRequire(import.meta.url);

interface LoadedAndroidListInternals {
  readonly ListComponent: (props: Record<string, unknown>) => ReactElement<{
    readonly children?: ReactNode;
    readonly maintainVisibleContentPosition?: { readonly minIndexForVisible?: number };
  }>;
  readonly ScrollAdjust: unknown;
  readonly Containers: unknown;
  readonly LayoutView: unknown;
  readonly setActiveContext: (ctx: unknown) => void;
}

function loadAndroidListComponent(): LoadedAndroidListInternals {
  const webBundlePath = require.resolve("@legendapp/list/react-native");
  const bundlePath = NodePath.join(NodePath.dirname(webBundlePath), "react-native.js");
  const source = `${NodeFS.readFileSync(bundlePath, "utf8")}\nmodule.exports.internals = { ListComponent, ScrollAdjust, Containers, LayoutView };`;
  const inert: object = new Proxy(function () {}, {
    get: (_target, key) => (key === Symbol.toPrimitive ? () => "" : inert),
    apply: () => inert,
    construct: () => inert,
  });
  const withInertFallback = (target: object) =>
    new Proxy(target, {
      get: (object, key) => (key in object ? Reflect.get(object, key) : inert),
    });

  let activeContext: unknown = null;
  const reactStub = {
    createContext: () => ({ Provider: "Provider" }),
    createElement,
    forwardRef: <T>(component: T) => component,
    isValidElement,
    memo: <T>(component: T) => component,
    useCallback: <T>(fn: T) => fn,
    useContext: () => activeContext,
    useEffect: () => undefined,
    useLayoutEffect: () => undefined,
    useMemo: <T>(factory: () => T) => factory(),
    useRef: <T>(initial: T) => ({ current: initial }),
    useState: <T>(initial: T) => [
      typeof initial === "function" ? (initial as () => T)() : initial,
      () => undefined,
    ],
  };
  const reactNative = withInertFallback({
    Animated: withInertFallback({ ScrollView: "AnimatedScrollView" }),
    Platform: withInertFallback({ OS: "android" }),
    View: "View",
  });

  const module = {
    exports: {} as {
      internals?: Omit<LoadedAndroidListInternals, "setActiveContext">;
    },
  };
  NodeVM.compileFunction(source, ["exports", "require", "module"], { filename: bundlePath })(
    module.exports,
    (id: string) => {
      if (id === "react") return reactStub;
      if (id === "react-native") return reactNative;
      return inert;
    },
    module,
  );
  const internals = module.exports.internals;
  if (!internals) throw new Error(`list internals not found in ${bundlePath}`);
  return {
    ...internals,
    setActiveContext: (ctx) => {
      activeContext = ctx;
    },
  };
}

describe("Android LegendList ScrollAdjust child ordering", () => {
  it("places ScrollAdjust at child 0 of ListComponent on Android and splits it outside the wrapper", () => {
    const { ListComponent, ScrollAdjust, Containers, LayoutView, setActiveContext } =
      loadAndroidListComponent();
    setActiveContext({
      values: new Map<string, unknown>(),
      listeners: new Map(),
      state: {
        needsOtherAxisSize: false,
        props: {
          maintainVisibleContentPosition: { data: true, size: true },
          alignItemsAtEndPaddingEnabled: false,
          anchoredEndSpace: undefined,
          anchoredEndSpaceOwner: "list",
          contentExtentComponentInternal: undefined,
        },
      },
    });

    const Header = () => null;
    const Footer = () => null;
    const scrollElement = ListComponent({
      canRender: true,
      contentContainerStyle: {},
      ListHeaderComponent: createElement(Header),
      ListFooterComponent: createElement(Footer),
    });

    expect(scrollElement.props.maintainVisibleContentPosition).toEqual({ minIndexForVisible: 0 });
    expect(Array.isArray(scrollElement.props.children)).toBe(true);
    const rawChildren = scrollElement.props.children as ReadonlyArray<ReactNode>;
    expect(isValidElement(rawChildren[0])).toBe(true);
    expect((rawChildren[0] as ReactElement).type).toBe(ScrollAdjust);

    const { scrollAdjust, content } = splitAndroidScrollViewChildren(scrollElement.props.children);
    expect(isValidElement(scrollAdjust)).toBe(true);
    expect((scrollAdjust as ReactElement).type).toBe(ScrollAdjust);
    expect(Array.isArray(content)).toBe(true);
    const wrappedChildren = content as ReadonlyArray<ReactNode>;
    expect(wrappedChildren).toEqual(rawChildren.slice(1));
    const elementTypes = wrappedChildren
      .filter((child): child is ReactElement => isValidElement(child))
      .map((child) => child.type);
    expect(elementTypes).not.toContain(ScrollAdjust);
    expect(elementTypes).toEqual([LayoutView, Containers, LayoutView]);
  });
});

describe("splitAndroidScrollViewChildren", () => {
  it("keeps child 0 outside the wrapper and preserves all remaining slots in order", () => {
    const adjust = createElement("adjust");
    const header = createElement("header");
    const rows = createElement("rows");
    const footer = createElement("footer");
    const children: ReactNode = [adjust, header, false, null, rows, footer];

    expect(splitAndroidScrollViewChildren(children)).toEqual({
      scrollAdjust: adjust,
      content: [header, false, null, rows, footer],
    });
  });

  it("handles single-child and non-array inputs without dropping content", () => {
    const single = createElement("only");
    expect(splitAndroidScrollViewChildren(single)).toEqual({
      scrollAdjust: null,
      content: single,
    });
    expect(splitAndroidScrollViewChildren([single])).toEqual({
      scrollAdjust: null,
      content: [single],
    });
    expect(splitAndroidScrollViewChildren(null)).toEqual({
      scrollAdjust: null,
      content: null,
    });
    expect(splitAndroidScrollViewChildren(undefined)).toEqual({
      scrollAdjust: null,
      content: undefined,
    });
  });
});

describe("shouldAutoLoadEarlierHistory", () => {
  const baseInput = {
    settling: false,
    listLoadedForThread: true,
    hasMoreHistory: true,
    loading: false,
    hasError: false,
    offsetY: 400,
    listScroll: 400,
    prevOffsetY: 900,
    autoLoadThreshold: 1080,
    firstFeedEntryId: "entry-50",
    lastTriggeredFirstEntryId: null,
  } as const;

  it("allows upward scrolling into the auto-load threshold", () => {
    expect(shouldAutoLoadEarlierHistory(baseInput)).toBe(true);
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        listScroll: undefined,
        offsetY: 1080,
        prevOffsetY: 1200,
      }),
    ).toBe(true);
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        offsetY: 300,
        listScroll: 300,
        prevOffsetY: null,
      }),
    ).toBe(true);
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        offsetY: 302,
        listScroll: 302,
        prevOffsetY: 300,
      }),
    ).toBe(true);
  });

  it("blocks stale pre-MVCP onScroll events when LegendList state.scroll is already past threshold", () => {
    expect(resolveEffectiveScrollOffset(220, 2600)).toBe(2600);
    expect(resolveEffectiveScrollOffset(220, undefined)).toBe(220);
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        offsetY: 220,
        listScroll: 2600,
        prevOffsetY: 2800,
      }),
    ).toBe(false);
  });

  it("blocks active downward scrolling away from the top", () => {
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        offsetY: 450,
        listScroll: 450,
        prevOffsetY: 400,
      }),
    ).toBe(false);
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        offsetY: 302.5,
        listScroll: 302.5,
        prevOffsetY: 300,
      }),
    ).toBe(false);
  });

  it("does not re-fire for the same firstFeedEntryId and blocks inactive states", () => {
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        lastTriggeredFirstEntryId: "entry-50",
      }),
    ).toBe(false);
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        firstFeedEntryId: "entry-20",
        lastTriggeredFirstEntryId: "entry-50",
      }),
    ).toBe(true);
    expect(shouldAutoLoadEarlierHistory({ ...baseInput, settling: true })).toBe(false);
    expect(shouldAutoLoadEarlierHistory({ ...baseInput, listLoadedForThread: false })).toBe(false);
    expect(shouldAutoLoadEarlierHistory({ ...baseInput, hasMoreHistory: false })).toBe(false);
    expect(shouldAutoLoadEarlierHistory({ ...baseInput, loading: true })).toBe(false);
    expect(shouldAutoLoadEarlierHistory({ ...baseInput, hasError: true })).toBe(false);
    expect(shouldAutoLoadEarlierHistory({ ...baseInput, firstFeedEntryId: null })).toBe(false);
    expect(
      shouldAutoLoadEarlierHistory({
        ...baseInput,
        offsetY: Number.NaN,
        listScroll: undefined,
      }),
    ).toBe(false);
  });
});

describe("resolveHistoryControlSeenKey", () => {
  it("retains the header slot only after older history existed for the current thread and resets across threads", () => {
    // Short thread that never had older history -> no placeholder slot.
    expect(
      resolveHistoryControlSeenKey({
        currentSeenKey: null,
        feedThreadKey: "env:short",
        hasMoreHistory: false,
      }),
    ).toBeNull();

    // Long thread shows history controls -> records its thread key.
    expect(
      resolveHistoryControlSeenKey({
        currentSeenKey: null,
        feedThreadKey: "env:long",
        hasMoreHistory: true,
      }),
    ).toBe("env:long");

    // Final page arrives on the same thread -> keeps the key so the header slot height holds steady.
    expect(
      resolveHistoryControlSeenKey({
        currentSeenKey: "env:long",
        feedThreadKey: "env:long",
        hasMoreHistory: false,
      }),
    ).toBe("env:long");

    // Switching to another thread without older history resets the seen key immediately.
    expect(
      resolveHistoryControlSeenKey({
        currentSeenKey: "env:long",
        feedThreadKey: "env:short",
        hasMoreHistory: false,
      }),
    ).toBeNull();

    // Switching to another thread with older history records the new thread key.
    expect(
      resolveHistoryControlSeenKey({
        currentSeenKey: "env:long",
        feedThreadKey: "env:long-2",
        hasMoreHistory: true,
      }),
    ).toBe("env:long-2");
  });
});
