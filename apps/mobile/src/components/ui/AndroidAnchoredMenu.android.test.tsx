import type { MenuAction } from "@react-native-menu/menu";
import { act, createContext, useLayoutEffect, type ReactNode, type Ref } from "react";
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
};

type SpringCall = {
  readonly toValue: number;
  readonly config?: {
    readonly mass?: number;
    readonly stiffness?: number;
    readonly damping?: number;
  };
  readonly callback?: (finished?: boolean) => void;
};

const harness = vi.hoisted(() => ({
  anchorRect: { x: 340, y: 46, width: 48, height: 48 } as Rect,
  overlayRect: { x: 0, y: 0, width: 400, height: 800 } as Rect,
  deferAnchorMeasure: false,
  deferOverlayMeasure: false,
  pendingAnchorMeasures: [] as Array<() => void>,
  pendingOverlayMeasures: [] as Array<() => void>,
  reduceMotion: false,
  keyboardVisible: false,
  backActive: false,
  backHandler: null as (() => boolean) | null,
  springCalls: [] as SpringCall[],
  timingCalls: [] as TimingCall[],
  cancelledValues: [] as Array<{ value: number }>,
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

vi.mock("react-native", () => ({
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
  function flattenStyle(style: unknown): Record<string, unknown> {
    if (!style) return {};
    if (Array.isArray(style)) {
      const merged: Record<string, unknown> = {};
      for (const item of style) {
        Object.assign(merged, flattenStyle(item));
      }
      return merged;
    }
    return typeof style === "object" ? (style as Record<string, unknown>) : {};
  }

  return {
    default: {
      View: (props: {
        readonly children?: ReactNode;
        readonly pointerEvents?: string;
        readonly style?: unknown;
      }) => {
        const flat = flattenStyle(props.style);
        const origin = flat.transformOrigin;
        return (
          <div
            data-animated-view="true"
            data-pointer-events={props.pointerEvents}
            data-transform-origin={Array.isArray(origin) ? origin.join(",") : undefined}
            data-opacity={typeof flat.opacity === "number" ? String(flat.opacity) : undefined}
          >
            {props.children}
          </div>
        );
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
      const box = {
        value: initial,
        set(next: number) {
          box.value = next;
        },
      };
      return box;
    },
    useAnimatedStyle: (factory: () => Record<string, unknown>) => factory(),
    withSpring: (
      toValue: number,
      config?: SpringCall["config"],
      callback?: (finished?: boolean) => void,
    ) => {
      harness.springCalls.push({ toValue, config, callback });
      return toValue;
    },
    withTiming: (
      toValue: number,
      config?: TimingCall["config"],
      callback?: (finished?: boolean) => void,
    ) => {
      harness.timingCalls.push({ toValue, config, callback });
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
  useAppearancePreferences: () => ({ themeAppearance: "dark", themeVariables: {} }),
}));
vi.mock("../../lib/appState", () => ({
  useReduceMotionEnabled: () => harness.reduceMotion,
}));
vi.mock("./GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => (
    <div data-glass-surface="true">{props.children}</div>
  ),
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
  AndroidAnchoredMenuSurface,
} from "./AndroidAnchoredMenuMotion.android";

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  harness.anchorRect = { x: 340, y: 46, width: 48, height: 48 };
  harness.overlayRect = { x: 0, y: 0, width: 400, height: 800 };
  harness.deferAnchorMeasure = false;
  harness.deferOverlayMeasure = false;
  harness.pendingAnchorMeasures = [];
  harness.pendingOverlayMeasures = [];
  harness.reduceMotion = false;
  harness.keyboardVisible = false;
  harness.backActive = false;
  harness.backHandler = null;
  harness.springCalls = [];
  harness.timingCalls = [];
  harness.cancelledValues = [];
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

it("springs open from the anchor corner and shrinks back on dismiss before unmounting", () => {
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "review", title: "Review changes" }]}>
      <span>Menu</span>
    </AndroidAnchoredMenu>,
  );

  const trigger = container.firstElementChild as HTMLButtonElement;
  act(() => trigger.click());

  const panelWrapper = container.querySelector(
    "[data-animated-view='true'][data-transform-origin]",
  ) as HTMLElement | null;
  expect(panelWrapper).not.toBeNull();
  // Anchor at x=340, w=48 -> center 364; menu left=168, width=220 -> ~89% X, 0% Y.
  expect(panelWrapper?.getAttribute("data-transform-origin")).toBe("89%,0%,0");
  expect(harness.springCalls).toHaveLength(1);
  expect(harness.springCalls[0]?.toValue).toBe(1);
  expect(harness.springCalls[0]?.config).toEqual(ANDROID_MENU_MOTION.openSpring);

  // Tapping backdrop enters closing state without immediately unmounting the glass panel.
  harness.springCalls = [];
  harness.timingCalls = [];
  const backdrop = container.querySelector("[data-backdrop='true']") as HTMLButtonElement;
  act(() => backdrop.click());

  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();
  expect(
    container.querySelector("[data-overlay-root='true']")?.getAttribute("data-pointer-events"),
  ).toBe("none");
  expect(harness.springCalls).toHaveLength(0);
  const closeScaleCall = harness.timingCalls.find(
    (call) => call.toValue === ANDROID_MENU_MOTION.closeTargetScale,
  );
  expect(closeScaleCall?.config?.duration).toBe(ANDROID_MENU_MOTION.closeDurationMs);
  expect(closeScaleCall?.callback).toBeTypeOf("function");

  // Completing the dismiss timing unmounts the overlay cleanly.
  act(() => closeScaleCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("anchors bottom-left composer menus to the bottom edge", () => {
  harness.anchorRect = { x: 16, y: 716, width: 44, height: 44 };
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "photo", title: "Photo Library" }]}>
      <span>+</span>
    </AndroidAnchoredMenu>,
  );

  act(() => (container.firstElementChild as HTMLButtonElement).click());

  const panelWrapper = container.querySelector(
    "[data-animated-view='true'][data-transform-origin]",
  ) as HTMLElement | null;
  expect(panelWrapper?.getAttribute("data-transform-origin")).toBe("10%,100%,0");
});

it("fires item actions while playing dismiss and ignores duplicate taps while closing", () => {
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

  harness.timingCalls = [];
  act(() => item.click());

  expect(onPressAction).toHaveBeenCalledTimes(1);
  expect(onPressAction).toHaveBeenCalledWith({ nativeEvent: { event: "commit" } });
  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();

  // Second tap while closing must not fire the action again.
  act(() => item.click());
  expect(onPressAction).toHaveBeenCalledTimes(1);

  const closeCall = harness.timingCalls.find((call) => call.callback !== undefined);
  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("reopens smoothly when the anchor is tapped mid-close and ignores the stale close callback", () => {
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <span>Trigger</span>
    </AndroidAnchoredMenu>,
  );

  const trigger = container.firstElementChild as HTMLButtonElement;
  act(() => trigger.click());

  harness.timingCalls = [];
  const backdrop = container.querySelector("[data-backdrop='true']") as HTMLButtonElement;
  act(() => backdrop.click());

  const staleCloseCallback = harness.timingCalls.find(
    (call) => call.callback !== undefined,
  )?.callback;
  expect(staleCloseCallback).toBeTypeOf("function");

  // Second tap on the anchor while closing interrupts the close and springs back open.
  harness.springCalls = [];
  act(() => trigger.click());
  expect(harness.springCalls).toHaveLength(1);
  expect(harness.springCalls[0]?.toValue).toBe(1);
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

it("animates nested submenus with the same spring and pops submenus before closing on hardware back", () => {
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
  expect(harness.springCalls).toHaveLength(1);

  // Drill into nested submenu.
  harness.springCalls = [];
  const snoozeItem = container.querySelector("[data-menu-item='snooze']") as HTMLButtonElement;
  act(() => snoozeItem.click());

  expect(container.querySelector("[data-menu-popup='true']")?.getAttribute("data-parent")).toBe(
    "Snooze",
  );
  expect(harness.springCalls).toHaveLength(1);
  expect(harness.springCalls[0]?.toValue).toBe(1);

  // First hardware back returns to parent level with animation, keeping menu open.
  harness.springCalls = [];
  act(() => {
    expect(harness.backHandler?.()).toBe(true);
  });
  expect(container.querySelector("[data-menu-popup='true']")?.getAttribute("data-parent")).toBe("");
  expect(harness.springCalls).toHaveLength(1);

  // Second hardware back at root closes with dismiss animation.
  harness.timingCalls = [];
  act(() => {
    expect(harness.backHandler?.()).toBe(true);
  });
  expect(harness.backActive).toBe(false);
  const closeCall = harness.timingCalls.find((call) => call.callback !== undefined);
  expect(closeCall?.config?.duration).toBe(ANDROID_MENU_MOTION.closeDurationMs);
  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("falls back to a short opacity fade without spring scaling when reduce-motion is enabled", () => {
  harness.reduceMotion = true;
  const { container } = mountMenu(
    <AndroidAnchoredMenu actions={[{ id: "open", title: "Open" }]}>
      <span>Menu</span>
    </AndroidAnchoredMenu>,
  );

  act(() => (container.firstElementChild as HTMLButtonElement).click());
  expect(harness.springCalls).toHaveLength(0);
  expect(
    harness.timingCalls.every(
      (call) => call.config?.duration === ANDROID_MENU_MOTION.reducedMotionOpenDurationMs,
    ),
  ).toBe(true);

  harness.timingCalls = [];
  const backdrop = container.querySelector("[data-backdrop='true']") as HTMLButtonElement;
  act(() => backdrop.click());

  expect(harness.springCalls).toHaveLength(0);
  const closeCall = harness.timingCalls.find((call) => call.callback !== undefined);
  expect(closeCall?.toValue).toBe(0);
  expect(closeCall?.config?.duration).toBe(ANDROID_MENU_MOTION.reducedMotionCloseDurationMs);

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

  const closeCallBeforePress = harness.timingCalls.length;
  act(() => submenuPopup.onPress(submenuPopup.actions[0]!));
  expect(onPressAction).toHaveBeenCalledWith({ nativeEvent: { event: "snooze:1h" } });
  const closeCall = harness.timingCalls
    .slice(closeCallBeforePress)
    .find((call) => call.callback !== undefined);
  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});

it("ignores cancelled close timing callbacks in both standard and reduce-motion modes", () => {
  for (const reduceMotion of [false, true]) {
    harness.timingCalls = [];
    const onCloseComplete = vi.fn();
    const { root } = mountMenu(
      <AndroidAnchoredMenuSurface
        phase="closing"
        sessionId={42}
        levelKey=""
        origin={{ x: 0.5, y: 0 }}
        reduceMotion={reduceMotion}
        style={{}}
        onCloseComplete={onCloseComplete}
      >
        <span>Surface</span>
      </AndroidAnchoredMenuSurface>,
    );

    const closeCall = harness.timingCalls.find((call) => call.callback !== undefined);
    expect(closeCall?.callback).toBeTypeOf("function");

    act(() => closeCall?.callback?.(false));
    expect(onCloseComplete).not.toHaveBeenCalled();

    act(() => closeCall?.callback?.(true));
    expect(onCloseComplete).toHaveBeenCalledTimes(1);
    expect(onCloseComplete).toHaveBeenCalledWith(42);

    act(() => root.unmount());
  }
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
  harness.timingCalls = [];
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
  const closeCall = harness.timingCalls.find((call) => call.callback !== undefined);
  expect(closeCall?.callback).toBeTypeOf("function");

  // Cancelled close callback must not unmount the closing menu prematurely.
  act(() => closeCall?.callback?.(false));
  expect(container.querySelector("[data-overlay-portal='true']")).not.toBeNull();

  // Real completion unmounts the portal cleanly.
  act(() => closeCall?.callback?.(true));
  expect(container.querySelector("[data-overlay-portal='true']")).toBeNull();
});
