import type { MenuAction } from "@react-native-menu/menu";
import {
  act,
  createContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Rect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type TimingCall = {
  readonly toValue: number;
  readonly config?: { readonly duration?: number };
  readonly callback?: (finished?: boolean) => void;
  delayMs?: number;
};

type SpringCall = {
  readonly toValue: number;
  readonly config?: {
    readonly mass?: number;
    readonly stiffness?: number;
    readonly damping?: number;
  };
  readonly callback?: (finished?: boolean) => void;
  delayMs?: number;
};

type DelayCall = {
  readonly delayMs: number;
  readonly innerValue: number;
};

const harness = vi.hoisted(() => ({
  anchorRect: { x: 340, y: 46, width: 48, height: 48 } as Rect,
  overlayRect: { x: 0, y: 0, width: 400, height: 800 } as Rect,
  contentHeight: 240,
  deferAnchorMeasure: false,
  deferOverlayMeasure: false,
  deferContentLayout: false,
  pendingAnchorMeasures: [] as Array<() => void>,
  pendingOverlayMeasures: [] as Array<() => void>,
  pendingContentLayouts: [] as Array<() => void>,
  reduceMotion: false,
  themeAppearance: "dark" as "dark" | "light",
  keyboardVisible: false,
  backActive: false,
  backHandler: null as (() => boolean) | null,
  springCalls: [] as SpringCall[],
  timingCalls: [] as TimingCall[],
  delayCalls: [] as DelayCall[],
  sequenceCount: 0,
  cancelledValues: [] as Array<{ value: number }>,
  lastGlassAnimatedProps: null as Record<string, unknown> | null,
  lastMenuPopupProps: null as {
    readonly actions: readonly MenuAction[];
    readonly parent: MenuAction | null;
    readonly onPress: (action: MenuAction) => void;
    readonly onBack: () => void;
    readonly onClose: () => void;
  } | null,
}));

function assignRef(
  ref: Ref<unknown> | undefined,
  measure: (cb: (x: number, y: number, width: number, height: number) => void) => void,
) {
  const instance = { measureInWindow: measure };
  if (typeof ref === "function") {
    ref(instance);
  } else if (ref && typeof ref === "object" && "current" in ref) {
    (ref as { current: unknown }).current = instance;
  }
}

function measureWithQueue(
  kind: "anchor" | "overlay",
  cb: (x: number, y: number, width: number, height: number) => void,
) {
  const run = () => {
    const rect = kind === "anchor" ? harness.anchorRect : harness.overlayRect;
    cb(rect.x, rect.y, rect.width, rect.height);
  };
  if (kind === "anchor" ? harness.deferAnchorMeasure : harness.deferOverlayMeasure) {
    (kind === "anchor" ? harness.pendingAnchorMeasures : harness.pendingOverlayMeasures).push(run);
    return;
  }
  run();
}

function emitContentLayout(
  onLayout: (event: {
    nativeEvent: { layout: { x: number; y: number; width: number; height: number } };
  }) => void,
) {
  const run = () => {
    onLayout({
      nativeEvent: {
        layout: { x: 0, y: 0, width: 220, height: harness.contentHeight },
      },
    });
  };
  if (harness.deferContentLayout) {
    harness.pendingContentLayouts.push(run);
    return;
  }
  run();
}

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (typeof style === "function") {
    return flattenStyle((style as () => unknown)());
  }
  if (Array.isArray(style)) {
    const merged: Record<string, unknown> = {};
    for (const item of style) {
      Object.assign(merged, flattenStyle(item));
    }
    return merged;
  }
  if (typeof style === "object" && "__factory" in (style as Record<string, unknown>)) {
    return flattenStyle((style as { __factory: () => unknown }).__factory());
  }
  return typeof style === "object" ? (style as Record<string, unknown>) : {};
}

function hasScaleTransform(transform: unknown): boolean {
  if (!Array.isArray(transform)) return false;
  return transform.some(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      ("scale" in entry || "scaleX" in entry || "scaleY" in entry),
  );
}

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: {
    absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    create: <T extends Record<string, unknown>>(styles: T) => styles,
  },
  View: (props: {
    readonly ref?: Ref<unknown>;
    readonly children?: ReactNode;
    readonly importantForAccessibility?: string;
    readonly accessibilityElementsHidden?: boolean;
    readonly hitSlop?: number;
    readonly pointerEvents?: string;
    readonly onLayout?: () => void;
  }) => {
    const { ref, onLayout } = props;
    useLayoutEffect(() => {
      assignRef(ref, (cb) => measureWithQueue(onLayout ? "overlay" : "anchor", cb));
      if (onLayout) onLayout();
    }, [onLayout, ref]);
    return (
      <div
        data-important={props.importantForAccessibility}
        data-hidden={props.accessibilityElementsHidden ? "true" : undefined}
        data-pointer-events={props.pointerEvents}
        data-overlay-root={onLayout ? "true" : undefined}
      >
        {props.children}
      </div>
    );
  },
  Pressable: (props: {
    readonly ref?: Ref<unknown>;
    readonly children?: ReactNode;
    readonly accessibilityRole?: string;
    readonly accessibilityLabel?: string;
    readonly accessibilityState?: { readonly selected?: boolean; readonly disabled?: boolean };
    readonly hitSlop?: number;
    readonly accessible?: boolean;
    readonly onPress?: () => void;
  }) => {
    const { ref } = props;
    useLayoutEffect(() => {
      if (ref) assignRef(ref, (cb) => measureWithQueue("anchor", cb));
    }, [ref]);
    return (
      <button
        type="button"
        data-role={props.accessibilityRole}
        data-label={props.accessibilityLabel}
        data-selected={props.accessibilityState?.selected ? "true" : undefined}
        data-hitslop={props.hitSlop !== undefined ? String(props.hitSlop) : undefined}
        data-backdrop={props.accessible === false ? "true" : undefined}
        onClick={props.onPress}
      >
        {props.children}
      </button>
    );
  },
  ScrollView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));

vi.mock("react-native-reanimated", () => {
  const delayedCalls = new WeakMap<object, SpringCall | TimingCall>();
  const sharedListeners = new Set<() => void>();
  let lastCreatedCall: SpringCall | TimingCall | null = null;

  function notifySharedValueChange() {
    for (const listener of sharedListeners) listener();
  }

  function resolveAnimatedProps(
    animatedProps: Record<string, unknown> | undefined,
  ): Record<string, unknown> | undefined {
    if (!animatedProps) return undefined;
    if ("__factory" in animatedProps && typeof animatedProps.__factory === "function") {
      return (animatedProps.__factory as () => Record<string, unknown>)();
    }
    return animatedProps;
  }

  function applyAnimatedAttributes(el: HTMLElement | null, style: unknown) {
    if (!el) return;
    const flat = flattenStyle(style);
    const isMorphClip = flat.overflow === "hidden" && flat.position === "absolute";
    const setAttr = (name: string, value: string | undefined) => {
      if (value === undefined) el.removeAttribute(name);
      else el.setAttribute(name, value);
    };
    setAttr("data-morph-clip", isMorphClip ? "true" : undefined);
    setAttr("data-left", typeof flat.left === "number" ? String(flat.left) : undefined);
    setAttr("data-top", typeof flat.top === "number" ? String(flat.top) : undefined);
    setAttr("data-width", typeof flat.width === "number" ? String(flat.width) : undefined);
    setAttr("data-height", typeof flat.height === "number" ? String(flat.height) : undefined);
    setAttr(
      "data-border-radius",
      typeof flat.borderRadius === "number" ? String(flat.borderRadius) : undefined,
    );
    setAttr("data-opacity", typeof flat.opacity === "number" ? String(flat.opacity) : undefined);
    setAttr("data-has-scale", hasScaleTransform(flat.transform) ? "true" : "false");
    const translateXEntry = Array.isArray(flat.transform)
      ? flat.transform.find(
          (entry): entry is { readonly translateX: number } =>
            typeof entry === "object" && entry !== null && "translateX" in entry,
        )
      : undefined;
    setAttr(
      "data-translate-x",
      translateXEntry !== undefined ? String(translateXEntry.translateX) : undefined,
    );
  }

  return {
    default: {
      View: (props: {
        readonly children?: ReactNode;
        readonly pointerEvents?: string;
        readonly style?: unknown;
        readonly onLayout?: (event: {
          nativeEvent: { layout: { x: number; y: number; width: number; height: number } };
        }) => void;
      }) => {
        const { onLayout, style } = props;
        const measuredHeight = harness.contentHeight;
        const elRef = useRef<HTMLDivElement | null>(null);
        const styleRef = useRef<unknown>(style);
        styleRef.current = style;
        useLayoutEffect(() => {
          applyAnimatedAttributes(elRef.current, styleRef.current);
          if (onLayout) emitContentLayout(onLayout);
        }, [measuredHeight, onLayout]);
        useEffect(() => {
          const sync = () => applyAnimatedAttributes(elRef.current, styleRef.current);
          sharedListeners.add(sync);
          sync();
          return () => {
            sharedListeners.delete(sync);
          };
        }, []);
        const flat = flattenStyle(style);
        const isMorphClip = flat.overflow === "hidden" && flat.position === "absolute";
        return (
          <div
            ref={elRef}
            data-animated-view="true"
            data-morph-clip={isMorphClip ? "true" : undefined}
            data-pointer-events={props.pointerEvents}
            data-left={typeof flat.left === "number" ? String(flat.left) : undefined}
            data-top={typeof flat.top === "number" ? String(flat.top) : undefined}
            data-width={typeof flat.width === "number" ? String(flat.width) : undefined}
            data-height={typeof flat.height === "number" ? String(flat.height) : undefined}
            data-border-radius={
              typeof flat.borderRadius === "number" ? String(flat.borderRadius) : undefined
            }
            data-opacity={typeof flat.opacity === "number" ? String(flat.opacity) : undefined}
            data-has-scale={hasScaleTransform(flat.transform) ? "true" : "false"}
          >
            {props.children}
          </div>
        );
      },
      createAnimatedComponent: <P extends Record<string, unknown>>(Component: ComponentType<P>) => {
        return function AnimatedWrapped(
          props: P & { readonly animatedProps?: Record<string, unknown> },
        ) {
          const [, bump] = useState(0);
          useEffect(() => {
            const sync = () => {
              const resolved = resolveAnimatedProps(props.animatedProps);
              if (resolved) harness.lastGlassAnimatedProps = resolved;
              bump((n) => n + 1);
            };
            sharedListeners.add(sync);
            return () => {
              sharedListeners.delete(sync);
            };
          }, [props.animatedProps]);
          const resolvedProps = resolveAnimatedProps(props.animatedProps);
          if (resolvedProps) {
            harness.lastGlassAnimatedProps = resolvedProps;
          }
          return <Component {...props} animatedProps={resolvedProps} />;
        };
      },
    },
    Easing: {
      quad: (t: number) => t * t,
      cubic: (t: number) => t * t * t,
      out: (fn: (t: number) => number) => fn,
    },
    ReduceMotion: {
      Never: "never",
      System: "system",
    },
    cancelAnimation: (shared: { value: number }) => {
      harness.cancelledValues.push(shared);
    },
    runOnJS:
      <Args extends unknown[]>(fn: (...args: Args) => void) =>
      (...args: Args) =>
        fn(...args),
    useSharedValue: (initial: number) => {
      const boxRef = useRef<{
        value: number;
        get: () => number;
        set: (next: number) => void;
      } | null>(null);
      if (boxRef.current === null) {
        const box = {
          value: initial,
          get() {
            return box.value;
          },
          set(next: number) {
            box.value = next;
            notifySharedValueChange();
          },
        };
        boxRef.current = box;
      }
      return boxRef.current;
    },
    useAnimatedStyle: (factory: () => Record<string, unknown>) => ({ __factory: factory }),
    useAnimatedProps: (factory: () => Record<string, unknown>) => ({ __factory: factory }),
    withDelay: (delayMs: number, nextValue: number) => {
      harness.delayCalls.push({ delayMs, innerValue: nextValue });
      if (lastCreatedCall) {
        lastCreatedCall.delayMs = delayMs;
        delayedCalls.set(lastCreatedCall, lastCreatedCall);
      }
      return nextValue;
    },
    withSequence: (...values: number[]) => {
      harness.sequenceCount += 1;
      return values[values.length - 1] ?? 0;
    },
    withSpring: (
      toValue: number,
      config?: SpringCall["config"],
      callback?: (finished?: boolean) => void,
    ) => {
      const call: SpringCall = { toValue, config, callback };
      lastCreatedCall = call;
      harness.springCalls.push(call);
      return toValue;
    },
    withTiming: (
      toValue: number,
      config?: TimingCall["config"],
      callback?: (finished?: boolean) => void,
    ) => {
      const call: TimingCall = { toValue, config, callback };
      lastCreatedCall = call;
      harness.timingCalls.push(call);
      return toValue;
    },
  };
});

vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (selector: (state: { isVisible: boolean; height: number }) => unknown) =>
    selector({ isVisible: harness.keyboardVisible, height: harness.keyboardVisible ? 300 : 0 }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeAppearance: harness.themeAppearance,
    themeVariables: {},
  }),
}));
vi.mock("../../lib/appState", () => ({
  useReduceMotionEnabled: () => harness.reduceMotion,
}));
vi.mock("./GlassSurface", () => ({
  ANDROID_DARK_FLOATING_GLASS_SHADE: "rgba(10, 13, 22, 0.72)",
  GlassSurface: (props: {
    readonly children?: ReactNode;
    readonly cornerRadius?: number;
    readonly shadeColor?: string;
    readonly animatedProps?: Record<string, unknown>;
    readonly style?: unknown;
  }) => {
    const flat = flattenStyle(props.style);
    const animatedRadius = props.animatedProps?.cornerRadius;
    return (
      <div
        data-glass-surface="true"
        data-shade-color={props.shadeColor ?? undefined}
        data-corner-radius={
          props.cornerRadius !== undefined ? String(props.cornerRadius) : undefined
        }
        data-animated-corner-radius={
          typeof animatedRadius === "number" ? String(animatedRadius) : undefined
        }
        data-border-radius={
          typeof flat.borderRadius === "number" ? String(flat.borderRadius) : undefined
        }
      >
        {props.children}
      </div>
    );
  },
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: (active: boolean, handler: () => boolean) => {
    harness.backActive = active;
    harness.backHandler = active ? handler : null;
  },
}));
vi.mock("../../native/window-hinge-context", () => ({
  WindowHingeContext: createContext(null),
}));
vi.mock("./OverlayPortal", () => ({
  OverlayPortal: (props: { readonly children?: ReactNode }) => (
    <div data-overlay-portal="true">{props.children}</div>
  ),
}));
vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, menuWidth: 220, menuItemHeight: 48 }),
}));
vi.mock("./MenuPopup", () => ({
  MenuPopup: (props: {
    readonly actions: readonly MenuAction[];
    readonly parent: MenuAction | null;
    readonly onPress: (action: MenuAction) => void;
    readonly onBack: () => void;
    readonly onClose: () => void;
  }) => {
    harness.lastMenuPopupProps = props;
    return (
      <div data-menu-popup="true" data-parent={props.parent?.title ?? ""}>
        {props.actions.map((action) => (
          <button
            key={action.id ?? action.title}
            type="button"
            data-menu-item={action.id ?? action.title}
            onClick={() => props.onPress(action)}
          >
            {action.title}
          </button>
        ))}
      </div>
    );
  },
}));

import { Pressable, View } from "react-native";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import {
  ANDROID_MENU_MOTION,
  AndroidAnchoredMenuContent,
  AndroidAnchoredMenuGlass,
  AndroidAnchoredMenuSurface,
} from "./AndroidAnchoredMenuMotion.android";
import { ANDROID_DARK_FLOATING_GLASS_SHADE } from "./GlassSurface";

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  harness.anchorRect = { x: 340, y: 46, width: 48, height: 48 };
  harness.overlayRect = { x: 0, y: 0, width: 400, height: 800 };
  harness.contentHeight = 240;
  harness.deferAnchorMeasure = false;
  harness.deferOverlayMeasure = false;
  harness.deferContentLayout = false;
  harness.pendingAnchorMeasures = [];
  harness.pendingOverlayMeasures = [];
  harness.pendingContentLayouts = [];
  harness.reduceMotion = false;
  harness.themeAppearance = "dark";
  harness.keyboardVisible = false;
  harness.backActive = false;
  harness.backHandler = null;
  harness.springCalls = [];
  harness.timingCalls = [];
  harness.delayCalls = [];
  harness.sequenceCount = 0;
  harness.cancelledValues = [];
  harness.lastGlassAnimatedProps = null;
  harness.lastMenuPopupProps = null;
});

function mountMenu(node: ReactNode) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(node));
  return { container, root };
}

it("lifts trigger accessibility props onto the single outer button and hides inner trigger descendants", () => {
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]} title="Fallback">
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filter by state"
          accessibilityState={{ selected: true }}
        >
          <span>Open</span>
        </Pressable>
      </View>
    </AndroidAnchoredMenu>,
  );

  const outer = container.firstElementChild as HTMLElement | null;
  expect(outer?.getAttribute("data-role")).toBe("button");
  expect(outer?.getAttribute("data-label")).toBe("Filter by state");
  expect(outer?.getAttribute("data-selected")).toBe("true");
  const innerHidden = outer?.firstElementChild as HTMLElement | null;
  expect(innerHidden?.getAttribute("data-important")).toBe("no-hide-descendants");
  expect(innerHidden?.getAttribute("data-hidden")).toBe("true");
  const innerButton = innerHidden?.querySelector("button");
  expect(innerButton?.getAttribute("data-role")).toBeNull();
  expect(innerButton?.getAttribute("data-label")).toBeNull();
});

it("resolves missing accessibility fields past hitSlop wrappers and across sibling child arrays", () => {
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <View hitSlop={8}>
        <span>Icon</span>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filter by state"
          accessibilityState={{ selected: true }}
        >
          <span>Open</span>
        </Pressable>
      </View>
    </AndroidAnchoredMenu>,
  );

  const outer = container.firstElementChild as HTMLElement | null;
  expect(outer?.getAttribute("data-label")).toBe("Filter by state");
  expect(outer?.getAttribute("data-selected")).toBe("true");
  expect(outer?.getAttribute("data-hitslop")).toBe("8");
  const innerButton = outer?.firstElementChild?.querySelector("button");
  expect(innerButton?.getAttribute("data-role")).toBeNull();
  expect(innerButton?.getAttribute("data-label")).toBeNull();
});

it("morphs glass geometry from the anchor rect to the exact final rect without scale and reverse-morphs on dismiss", () => {
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "review", title: "Review changes" }]}>
      <span>Menu</span>
    </AndroidAnchoredMenu>,
  );

  const trigger = container.firstElementChild as HTMLButtonElement;
  act(() => trigger.click());

  const morphClip = container.querySelector("[data-morph-clip='true']") as HTMLElement | null;
  expect(morphClip).not.toBeNull();
  // Exact final rect for anchor {340, 46, 48, 48} on 400x800 overlay with 220x240 menu.
  expect(morphClip?.getAttribute("data-left")).toBe("168");
  expect(morphClip?.getAttribute("data-top")).toBe("100");
  expect(morphClip?.getAttribute("data-width")).toBe("220");
  expect(morphClip?.getAttribute("data-height")).toBe("240");
  expect(morphClip?.getAttribute("data-border-radius")).toBe("22");

  // Zero scale transforms anywhere on the animated views.
  const animatedViews = [...container.querySelectorAll("[data-animated-view='true']")];
  expect(animatedViews.every((el) => el.getAttribute("data-has-scale") === "false")).toBe(true);

  // Glass drives borderRadius style on all platforms; cornerRadius animatedProp is Android-only
  // and constant-folded by babel-preset-expo based on T3_MOBILE_TEST_PLATFORM.
  const isAndroidBundle = process.env.T3_MOBILE_TEST_PLATFORM === "android";
  const glass = container.querySelector("[data-glass-surface='true']") as HTMLElement | null;
  expect(glass?.getAttribute("data-border-radius")).toBe("22");
  if (isAndroidBundle) {
    expect(glass?.getAttribute("data-animated-corner-radius")).toBe("22");
    expect(harness.lastGlassAnimatedProps).toEqual({ cornerRadius: 22 });
  } else {
    expect(glass?.getAttribute("data-animated-corner-radius")).toBeNull();
    expect(harness.lastGlassAnimatedProps).toBeNull();
  }

  // Open uses openSpring across frame geometry + morph progress (6 springs).
  const openSprings = harness.springCalls.filter(
    (call) => call.config === ANDROID_MENU_MOTION.openSpring,
  );
  expect(openSprings.map((call) => call.toValue)).toEqual([168, 100, 220, 240, 22, 1]);

  // Content reveal starts at ~35% progress (70ms delay) over 120ms.
  const contentFadeCall = harness.timingCalls.find(
    (call) =>
      call.toValue === 1 && call.config?.duration === ANDROID_MENU_MOTION.openContentFadeDurationMs,
  );
  expect(contentFadeCall?.delayMs).toBe(ANDROID_MENU_MOTION.openContentDelayMs);

  // Tapping backdrop enters closing state without immediately unmounting the glass panel.
  harness.springCalls = [];
  harness.timingCalls = [];
  harness.delayCalls = [];
  const backdrop = container.querySelector("[data-backdrop='true']") as HTMLButtonElement;
  act(() => backdrop.click());

  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();
  expect(
    container.querySelector("[data-overlay-root='true']")?.getAttribute("data-pointer-events"),
  ).toBe("none");

  // Dismiss springs reverse-morph back to exact anchor rect + radius (48x48, r=24) with no overshoot.
  const closeSprings = harness.springCalls.filter(
    (call) => call.config === ANDROID_MENU_MOTION.closeSpring,
  );
  expect(closeSprings.map((call) => call.toValue)).toEqual([340, 46, 48, 48, 24, 0]);
  const closeCompletionSpring = closeSprings.find((call) => call.callback !== undefined);
  expect(closeCompletionSpring?.callback).toBeTypeOf("function");

  // Content fades first before the panel dematerializes.
  const closeContentFade = harness.timingCalls.find(
    (call) =>
      call.toValue === 0 &&
      call.config?.duration === ANDROID_MENU_MOTION.closeContentFadeDurationMs,
  );
  const closePanelDematerialize = harness.timingCalls.find(
    (call) =>
      call.toValue === 0 &&
      call.config?.duration === ANDROID_MENU_MOTION.closeDematerializeDurationMs,
  );
  expect(closeContentFade?.delayMs).toBeUndefined();
  expect(closePanelDematerialize?.delayMs).toBe(ANDROID_MENU_MOTION.closeDematerializeDelayMs);

  // Completing the dismiss spring unmounts the overlay cleanly.
  act(() => closeCompletionSpring?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("morphs bottom-left composer menus upward from the anchor button with left edge pinned", () => {
  harness.anchorRect = { x: 16, y: 716, width: 44, height: 44 };
  harness.contentHeight = 112;
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "photo", title: "Photo Library" }]}>
      <span>+</span>
    </AndroidAnchoredMenu>,
  );

  act(() => (container.firstElementChild as HTMLButtonElement).click());

  const morphClip = container.querySelector("[data-morph-clip='true']") as HTMLElement | null;
  // Overlay bottom=800, anchorY=716, gap=6 -> menu bottom=710, top=710-112=598.
  expect(morphClip?.getAttribute("data-left")).toBe("16");
  expect(morphClip?.getAttribute("data-top")).toBe("598");
  expect(morphClip?.getAttribute("data-width")).toBe("220");
  expect(morphClip?.getAttribute("data-height")).toBe("112");
});

it("highlights a selected row on the glass, holds briefly, then close-morphs and ignores duplicate taps", () => {
  const onPressAction = vi.fn();
  const { container } = mountMenu(
    <AndroidAnchoredMenu
      actions={[{ id: "commit", title: "Commit & push" }]}
      onPressAction={onPressAction}
    >
      <span>Git</span>
    </AndroidAnchoredMenu>,
  );

  act(() => (container.firstElementChild as HTMLButtonElement).click());
  const item = container.querySelector("[data-menu-item='commit']") as HTMLButtonElement;

  harness.springCalls = [];
  harness.timingCalls = [];
  harness.sequenceCount = 0;
  act(() => item.click());

  expect(onPressAction).toHaveBeenCalledTimes(1);
  expect(onPressAction).toHaveBeenCalledWith({ nativeEvent: { event: "commit" } });
  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();
  // Quick highlight flash on the glass before reverse-morphing into the anchor.
  expect(harness.sequenceCount).toBe(1);
  const closeSpring = harness.springCalls.find((call) => call.callback !== undefined);
  expect(closeSpring?.config).toEqual(ANDROID_MENU_MOTION.closeSpring);
  expect(closeSpring?.delayMs).toBe(ANDROID_MENU_MOTION.selectionHighlightHoldMs);

  // Second tap while closing must not fire the action again.
  act(() => item.click());
  expect(onPressAction).toHaveBeenCalledTimes(1);

  act(() => closeSpring?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("reopens smoothly mid-close with velocity continuity and ignores stale close callbacks", () => {
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <span>Trigger</span>
    </AndroidAnchoredMenu>,
  );

  const trigger = container.firstElementChild as HTMLButtonElement;
  act(() => trigger.click());

  harness.springCalls = [];
  const backdrop = container.querySelector("[data-backdrop='true']") as HTMLButtonElement;
  act(() => backdrop.click());

  const staleCloseCallback = harness.springCalls.find(
    (call) => call.callback !== undefined,
  )?.callback;
  expect(staleCloseCallback).toBeTypeOf("function");

  // Second tap on the anchor while closing interrupts the close and springs directly back to final rect.
  harness.springCalls = [];
  harness.cancelledValues = [];
  act(() => trigger.click());
  const reopenSprings = harness.springCalls.filter(
    (call) => call.config === ANDROID_MENU_MOTION.openSpring,
  );
  expect(reopenSprings.map((call) => call.toValue)).toEqual([168, 100, 220, 240, 22, 1]);
  expect(
    container.querySelector("[data-overlay-root='true']")?.getAttribute("data-pointer-events"),
  ).toBe("auto");

  // Even if the cancelled close fires its callback afterward, the reopened menu stays mounted.
  act(() => staleCloseCallback?.(false));
  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();
});

it("does not get stuck when closed before the overlay finishes measuring or when open is double-tapped", () => {
  harness.deferAnchorMeasure = true;
  harness.deferOverlayMeasure = true;
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <span>Trigger</span>
    </AndroidAnchoredMenu>,
  );

  const trigger = container.firstElementChild as HTMLButtonElement;
  act(() => {
    trigger.click();
    trigger.click();
  });
  expect(harness.pendingAnchorMeasures).toHaveLength(2);

  // Stale first measure is ignored; second opens cleanly into measuring state.
  act(() => harness.pendingAnchorMeasures[0]?.());
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();

  act(() => harness.pendingAnchorMeasures[1]?.());
  expect(container.querySelector("[data-overlay-portal='true']")).not.toBeNull();
  expect(container.querySelector("[data-glass-surface='true']")).toBeNull();

  // Hardware back while overlay is still unmeasured closes immediately instead of stalling in closing.
  expect(harness.backActive).toBe(true);
  act(() => {
    harness.backHandler?.();
  });
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();

  // Late overlay measurement after closing is ignored.
  act(() => harness.pendingOverlayMeasures[0]?.());
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("morphs smoothly between submenu heights without re-popping and pops submenus before closing on hardware back", () => {
  harness.contentHeight = 240;
  const { container } = mountMenu(
    <AndroidAnchoredMenu
      actions={[
        {
          id: "snooze",
          title: "Snooze",
          subactions: [{ id: "snooze-1h", title: "1 hour" }],
        },
      ]}
    >
      <span>More</span>
    </AndroidAnchoredMenu>,
  );

  act(() => (container.firstElementChild as HTMLButtonElement).click());
  expect(container.querySelector("[data-morph-clip='true']")?.getAttribute("data-height")).toBe(
    "240",
  );

  // Drill into nested submenu with a different content height.
  harness.springCalls = [];
  harness.timingCalls = [];
  harness.contentHeight = 148;
  const snoozeItem = container.querySelector("[data-menu-item='snooze']") as HTMLButtonElement;
  act(() => snoozeItem.click());

  expect(container.querySelector("[data-menu-popup='true']")?.getAttribute("data-parent")).toBe(
    "Snooze",
  );
  expect(container.querySelector("[data-morph-clip='true']")?.getAttribute("data-height")).toBe(
    "148",
  );
  const submenuResizeSprings = harness.springCalls.filter(
    (call) => call.config === ANDROID_MENU_MOTION.resizeSpring,
  );
  expect(submenuResizeSprings.some((call) => call.toValue === 148)).toBe(true);
  // Zero scale transforms on submenu switch.
  expect(
    [...container.querySelectorAll("[data-animated-view='true']")].every(
      (el) => el.getAttribute("data-has-scale") === "false",
    ),
  ).toBe(true);

  // First hardware back returns to parent level with height morph, keeping menu open.
  harness.springCalls = [];
  harness.contentHeight = 240;
  act(() => {
    expect(harness.backHandler?.()).toBe(true);
  });
  expect(container.querySelector("[data-menu-popup='true']")?.getAttribute("data-parent")).toBe("");
  expect(container.querySelector("[data-morph-clip='true']")?.getAttribute("data-height")).toBe(
    "240",
  );
  expect(
    harness.springCalls.some(
      (call) => call.config === ANDROID_MENU_MOTION.resizeSpring && call.toValue === 240,
    ),
  ).toBe(true);

  // Second hardware back at root closes with reverse-morph spring.
  harness.springCalls = [];
  act(() => {
    expect(harness.backHandler?.()).toBe(true);
  });
  expect(harness.backActive).toBe(false);
  const closeCall = harness.springCalls.find((call) => call.callback !== undefined);
  expect(closeCall?.config).toEqual(ANDROID_MENU_MOTION.closeSpring);
  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("uses final rect and a 120ms cross-fade with zero springs when reduce-motion is enabled", () => {
  harness.reduceMotion = true;
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <span>Menu</span>
    </AndroidAnchoredMenu>,
  );

  act(() => (container.firstElementChild as HTMLButtonElement).click());
  expect(harness.springCalls).toHaveLength(0);
  const morphClip = container.querySelector("[data-morph-clip='true']") as HTMLElement | null;
  expect(morphClip?.getAttribute("data-left")).toBe("168");
  expect(morphClip?.getAttribute("data-top")).toBe("100");
  expect(morphClip?.getAttribute("data-width")).toBe("220");
  expect(morphClip?.getAttribute("data-height")).toBe("240");
  expect(
    harness.timingCalls.every(
      (call) => call.config?.duration === ANDROID_MENU_MOTION.reducedMotionFadeDurationMs,
    ),
  ).toBe(true);

  harness.timingCalls = [];
  const backdrop = container.querySelector("[data-backdrop='true']") as HTMLButtonElement;
  act(() => backdrop.click());

  expect(harness.springCalls).toHaveLength(0);
  const closeCall = harness.timingCalls.find((call) => call.callback !== undefined);
  expect(closeCall?.toValue).toBe(0);
  expect(closeCall?.config?.duration).toBe(ANDROID_MENU_MOTION.reducedMotionFadeDurationMs);

  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("drills into nested submenus and preserves inline section groups while filtering hidden items", () => {
  const onPressAction = vi.fn();
  let triggerOpen: (() => void) | null = null;
  const { container } = mountMenu(
    <AndroidAnchoredMenu
      actions={[
        {
          id: "section:lifecycle",
          title: "",
          displayInline: true,
          subactions: [
            { id: "hidden-item", title: "Hidden", attributes: { hidden: true } },
            {
              id: "snooze",
              title: "Snooze",
              subactions: [{ id: "snooze:1h", title: "In 1 hour" }],
            },
          ],
        },
        {
          id: "disabled-item",
          title: "Disabled",
          attributes: { disabled: true },
        },
      ]}
      onPressAction={onPressAction}
    >
      {(open) => {
        triggerOpen = open;
        return <button type="button">Trigger</button>;
      }}
    </AndroidAnchoredMenu>,
  );

  act(() => triggerOpen?.());
  const initialPopup = harness.lastMenuPopupProps!;
  expect(initialPopup.parent).toBeNull();
  expect(initialPopup.actions).toHaveLength(2);
  const inlineGroup = initialPopup.actions[0]!;
  expect(inlineGroup.displayInline).toBe(true);
  expect(inlineGroup.subactions?.map((action) => action.id)).toEqual(["snooze"]);

  const disabledItem = initialPopup.actions[1]!;
  act(() => initialPopup.onPress(disabledItem));
  expect(onPressAction).not.toHaveBeenCalled();

  act(() => initialPopup.onPress(inlineGroup.subactions![0]!));
  const submenuPopup = harness.lastMenuPopupProps!;
  expect(submenuPopup.parent?.id).toBe("snooze");
  expect(submenuPopup.actions.map((action) => action.id)).toEqual(["snooze:1h"]);

  const closeSpringsBeforePress = harness.springCalls.length;
  act(() => submenuPopup.onPress(submenuPopup.actions[0]!));
  expect(onPressAction).toHaveBeenCalledWith({ nativeEvent: { event: "snooze:1h" } });
  const closeCall = harness.springCalls
    .slice(closeSpringsBeforePress)
    .find((call) => call.callback !== undefined);
  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("ignores cancelled close completion callbacks in both standard and reduce-motion modes", () => {
  for (const reduceMotion of [false, true]) {
    harness.springCalls = [];
    harness.timingCalls = [];
    const onCloseComplete = vi.fn();
    const { root } = mountMenu(
      <AndroidAnchoredMenuSurface
        phase="closing"
        sessionId={42}
        levelKey=""
        anchor={{ x: 340, y: 46, width: 48, height: 48 }}
        overlayHeight={800}
        menuLeft={168}
        menuWidth={220}
        verticalPlacement={{ top: 100, maxHeight: 400 }}
        origin={{ x: 0.89, y: 0 }}
        reduceMotion={reduceMotion}
        onCloseComplete={onCloseComplete}
      >
        <AndroidAnchoredMenuContent>
          <span>Surface</span>
        </AndroidAnchoredMenuContent>
      </AndroidAnchoredMenuSurface>,
    );

    const closeCall = reduceMotion
      ? harness.timingCalls.find((call) => call.callback !== undefined)
      : harness.springCalls.find((call) => call.callback !== undefined);
    expect(closeCall?.callback).toBeTypeOf("function");

    act(() => closeCall?.callback?.(false));
    expect(onCloseComplete).not.toHaveBeenCalled();

    act(() => closeCall?.callback?.(true));
    expect(onCloseComplete).toHaveBeenCalledTimes(1);
    expect(onCloseComplete).toHaveBeenCalledWith(42);

    act(() => root.unmount());
  }
});

it("completes close immediately if dismissed before initial content layout finishes", () => {
  harness.deferContentLayout = true;
  const onCloseComplete = vi.fn();
  mountMenu(
    <AndroidAnchoredMenuSurface
      phase="closing"
      sessionId={99}
      levelKey=""
      anchor={{ x: 340, y: 46, width: 48, height: 48 }}
      overlayHeight={800}
      menuLeft={168}
      menuWidth={220}
      verticalPlacement={{ top: 100, maxHeight: 400 }}
      origin={{ x: 0.89, y: 0 }}
      reduceMotion={false}
      onCloseComplete={onCloseComplete}
    >
      <AndroidAnchoredMenuContent>
        <span>Surface</span>
      </AndroidAnchoredMenuContent>
    </AndroidAnchoredMenuSurface>,
  );

  expect(onCloseComplete).toHaveBeenCalledTimes(1);
  expect(onCloseComplete).toHaveBeenCalledWith(99);
});

it("dismisses an open keyboard-anchored menu via effect when the soft keyboard hides", async () => {
  harness.keyboardVisible = true;
  const actions: MenuAction[] = [{ id: "photo", title: "Photo Library" }];
  const { container, root } = mountMenu(
    <AndroidAnchoredMenu actions={actions}>
      <span>+</span>
    </AndroidAnchoredMenu>,
  );

  act(() => (container.firstElementChild as HTMLButtonElement).click());
  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();
  expect(
    container.querySelector("[data-overlay-root='true']")?.getAttribute("data-pointer-events"),
  ).toBe("auto");

  // Hiding the keyboard triggers close() in useEffect rather than during render.
  harness.keyboardVisible = false;
  harness.springCalls = [];
  await act(async () => {
    root.render(
      <AndroidAnchoredMenu actions={actions}>
        <span>+</span>
      </AndroidAnchoredMenu>,
    );
  });

  expect(
    container.querySelector("[data-overlay-root='true']")?.getAttribute("data-pointer-events"),
  ).toBe("none");
  const closeCall = harness.springCalls.find((call) => call.callback !== undefined);
  expect(closeCall?.callback).toBeTypeOf("function");

  // Cancelled close callback must not unmount the closing menu prematurely.
  act(() => closeCall?.callback?.(false));
  expect(container.querySelector("[data-overlay-portal='true']")).not.toBeNull();

  // Real completion unmounts the portal cleanly.
  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("forwards pointerEvents and notifies onOpenChange for external triggers like SplitButton", () => {
  const onOpenChange = vi.fn();
  let triggerOpen: (() => void) | null = null;
  const { container } = mountMenu(
    <AndroidAnchoredMenu
      actions={[{ id: "squash", title: "Squash and merge" }]}
      onOpenChange={onOpenChange}
      pointerEvents="none"
    >
      {(open) => {
        triggerOpen = open;
        return null;
      }}
    </AndroidAnchoredMenu>,
  );

  const anchorHost = container.firstElementChild as HTMLElement | null;
  expect(anchorHost?.getAttribute("data-pointer-events")).toBe("none");
  expect(onOpenChange).not.toHaveBeenCalled();

  act(() => triggerOpen?.());
  expect(onOpenChange).toHaveBeenCalledWith(true);
  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();

  // Selecting an action transitions to closing and notifies onOpenChange(false).
  const item = container.querySelector("[data-menu-item='squash']") as HTMLButtonElement;
  act(() => item.click());
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
});

it("keeps top-right menu row content pinned without negative horizontal shift so icons never clip off", () => {
  harness.anchorRect = { x: 340, y: 46, width: 48, height: 48 };
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "files", title: "Open files" }]}>
      <span>More</span>
    </AndroidAnchoredMenu>,
  );

  const trigger = container.querySelector("button") as HTMLButtonElement;
  act(() => trigger.click());

  const translatedNodes = [...container.querySelectorAll("[data-translate-x]")];
  expect(translatedNodes.length).toBeGreaterThan(0);
  for (const node of translatedNodes) {
    expect(Number(node.getAttribute("data-translate-x"))).toBe(0);
  }
});

it("applies the shared dark floating shade to anchored menu glass in dark mode and omits it in light mode", () => {
  harness.themeAppearance = "dark";
  const darkMenu = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <span>More</span>
    </AndroidAnchoredMenu>,
  );
  act(() => (darkMenu.container.firstElementChild as HTMLButtonElement).click());
  expect(
    darkMenu.container
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-shade-color"),
  ).toBe(ANDROID_DARK_FLOATING_GLASS_SHADE);

  harness.themeAppearance = "light";
  const lightMenu = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <span>More</span>
    </AndroidAnchoredMenu>,
  );
  act(() => (lightMenu.container.firstElementChild as HTMLButtonElement).click());
  expect(
    lightMenu.container
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-shade-color"),
  ).toBeNull();
});

it("defaults AndroidAnchoredMenuGlass shadeColor in dark mode and omits it in light mode", () => {
  harness.themeAppearance = "dark";
  const darkPopover = mountMenu(
    <AndroidAnchoredMenuGlass>
      <span>Popover</span>
    </AndroidAnchoredMenuGlass>,
  );
  expect(
    darkPopover.container
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-shade-color"),
  ).toBe(ANDROID_DARK_FLOATING_GLASS_SHADE);

  harness.themeAppearance = "light";
  const lightPopover = mountMenu(
    <AndroidAnchoredMenuGlass>
      <span>Popover</span>
    </AndroidAnchoredMenuGlass>,
  );
  expect(
    lightPopover.container
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-shade-color"),
  ).toBeNull();
});

it("omits the dark floating shade when AndroidAnchoredMenu uses glassVariant='composer'", () => {
  harness.themeAppearance = "dark";
  const composerMenu = mountMenu(
    <AndroidAnchoredMenu glassVariant="composer" actions={[{ id: "photos", title: "Photos" }]}>
      <span>Attach</span>
    </AndroidAnchoredMenu>,
  );
  act(() => (composerMenu.container.firstElementChild as HTMLButtonElement).click());
  expect(
    composerMenu.container
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-shade-color"),
  ).toBeNull();
});
