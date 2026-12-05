import { act, createContext, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const capturedMenuPopups = vi.hoisted(
  () =>
    [] as Array<{
      readonly actions: ReadonlyArray<Record<string, unknown>>;
      readonly parent: Record<string, unknown> | null;
      readonly onPress: (action: Record<string, unknown>) => void;
      readonly onBack: () => void;
    }>,
);

const fakeMeasureNode = vi.hoisted(() => ({
  measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) =>
    cb(10, 20, 120, 48),
}));

vi.mock("react-native", () => ({
  View: (props: {
    readonly ref?: ((node: unknown) => void) | { current: unknown };
    readonly children?: ReactNode;
    readonly importantForAccessibility?: string;
    readonly accessibilityElementsHidden?: boolean;
    readonly hitSlop?: number;
    readonly onLayout?: () => void;
  }) => (
    <div
      ref={(element) => {
        const value = element ? fakeMeasureNode : null;
        if (typeof props.ref === "function") props.ref(value);
        else if (props.ref) props.ref.current = value;
      }}
      data-important={props.importantForAccessibility}
      data-hidden={props.accessibilityElementsHidden ? "true" : undefined}
      onDoubleClick={() => props.onLayout?.()}
    >
      {props.children}
    </div>
  ),
  Pressable: (props: {
    readonly ref?: ((node: unknown) => void) | { current: unknown };
    readonly children?: ReactNode;
    readonly accessibilityRole?: string;
    readonly accessibilityLabel?: string;
    readonly accessibilityState?: { readonly selected?: boolean; readonly disabled?: boolean };
    readonly hitSlop?: number;
    readonly onPress?: () => void;
  }) => (
    <button
      ref={(element) => {
        const value = element ? fakeMeasureNode : null;
        if (typeof props.ref === "function") props.ref(value);
        else if (props.ref) props.ref.current = value;
      }}
      type="button"
      data-role={props.accessibilityRole}
      data-label={props.accessibilityLabel}
      data-selected={props.accessibilityState?.selected ? "true" : undefined}
      data-hitslop={props.hitSlop !== undefined ? String(props.hitSlop) : undefined}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
  ScrollView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: () => false,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark", themeVariables: {} }),
}));
vi.mock("./GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => (
    <div data-glass-surface="true">{props.children}</div>
  ),
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: () => {},
}));
vi.mock("../../native/window-hinge-context", () => ({
  WindowHingeContext: createContext(null),
}));
vi.mock("./OverlayPortal", () => ({
  OverlayPortal: (props: { readonly children?: ReactNode }) => <>{props.children}</>,
}));
vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, menuWidth: 200, menuItemHeight: 48 }),
}));
vi.mock("./MenuPopup", () => ({
  MenuPopup: (props: {
    readonly actions: ReadonlyArray<Record<string, unknown>>;
    readonly parent: Record<string, unknown> | null;
    readonly onPress: (action: Record<string, unknown>) => void;
    readonly onBack: () => void;
  }) => {
    capturedMenuPopups.push(props);
    return <div data-testid="menu-popup" />;
  },
}));

import { Pressable, View } from "react-native";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  capturedMenuPopups.length = 0;
  document.body.innerHTML = "";
});

it("lifts trigger accessibility props onto the single outer button and hides inner trigger descendants", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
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
    ),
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
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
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
    ),
  );

  const outer = container.firstElementChild as HTMLElement | null;
  expect(outer?.getAttribute("data-label")).toBe("Filter by state");
  expect(outer?.getAttribute("data-selected")).toBe("true");
  expect(outer?.getAttribute("data-hitslop")).toBe("8");
  const innerButton = outer?.firstElementChild?.querySelector("button");
  expect(innerButton?.getAttribute("data-role")).toBeNull();
  expect(innerButton?.getAttribute("data-label")).toBeNull();
});

it("drills into nested submenus and preserves inline section groups while filtering hidden items", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  const onPressAction = vi.fn();
  let triggerOpen: (() => void) | null = null;

  act(() =>
    root.render(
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
        ]}
        onPressAction={onPressAction}
      >
        {(open) => {
          triggerOpen = open;
          return <button type="button">Trigger</button>;
        }}
      </AndroidAnchoredMenu>,
    ),
  );

  act(() => triggerOpen?.());
  // Trigger overlay onLayout to materialize the popup.
  const overlayDiv = container.children[1] as HTMLDivElement;
  act(() => {
    overlayDiv.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  });

  const initialPopup = capturedMenuPopups.at(-1)!;
  expect(initialPopup.parent).toBeNull();
  expect(initialPopup.actions).toHaveLength(1);
  const inlineGroup = initialPopup.actions[0] as {
    readonly displayInline?: boolean;
    readonly subactions?: ReadonlyArray<{ readonly id: string }>;
  };
  expect(inlineGroup.displayInline).toBe(true);
  expect(inlineGroup.subactions?.map((a) => a.id)).toEqual(["snooze"]);

  act(() => initialPopup.onPress(inlineGroup.subactions![0]!));
  const submenuPopup = capturedMenuPopups.at(-1)!;
  expect((submenuPopup.parent as { readonly id?: string })?.id).toBe("snooze");
  expect(submenuPopup.actions.map((a) => a.id)).toEqual(["snooze:1h"]);

  act(() => submenuPopup.onPress(submenuPopup.actions[0]!));
  expect(onPressAction).toHaveBeenCalledWith({ nativeEvent: { event: "snooze:1h" } });
});
