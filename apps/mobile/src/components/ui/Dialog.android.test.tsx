import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

// Every click handler a button was rendered with, so a test can deliver an event
// that was captured before a newer dialog replaced the old one.
const renderedClicks = vi.hoisted(() => [] as Array<() => void>);
const pendingCloseCallbacks = vi.hoisted(() => [] as Array<(finished?: boolean) => void>);
const windowMetrics = vi.hoisted(() => ({ width: 412, height: 915 }));
const capturedViewMaxWidths = vi.hoisted(() => [] as number[]);
const appearanceState = vi.hoisted(() => ({
  themeAppearance: "dark" as "dark" | "light",
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    createAnimatedComponent: <T,>(Component: T) => Component,
    View: (props: { readonly children?: ReactNode; readonly style?: unknown }) => (
      <div>{props.children}</div>
    ),
  },
  cancelAnimation: () => {},
  Easing: { out: () => () => 0, quad: () => 0 },
  ReduceMotion: { Never: "never", System: "system" },
  runOnJS:
    <T extends (...args: never[]) => unknown>(fn: T) =>
    (...args: Parameters<T>) =>
      fn(...args),
  useAnimatedProps: () => ({}),
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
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
  withSpring: <T,>(toValue: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
    if (callback) pendingCloseCallbacks.push(callback);
    return toValue;
  },
  withTiming: <T,>(toValue: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
    if (callback) pendingCloseCallbacks.push(callback);
    return toValue;
  },
}));
vi.mock("../../native/T3LiquidGlass", () => ({
  pulseNativeGlassBackdrop: () => {},
}));

vi.mock("react-native", () => ({
  useWindowDimensions: () => windowMetrics,
  View: (props: {
    readonly children?: ReactNode;
    readonly style?: { readonly maxWidth?: number };
  }) => {
    if (typeof props.style?.maxWidth === "number") {
      capturedViewMaxWidths.push(props.style.maxWidth);
    }
    return <div>{props.children}</div>;
  },
  ScrollView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  StyleSheet: { absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 } },
  TextInput: (props: {
    readonly value?: string;
    readonly onChangeText?: (value: string) => void;
    readonly onSubmitEditing?: () => void;
    readonly placeholder?: string;
    readonly selectTextOnFocus?: boolean;
  }) => (
    <input
      value={props.value ?? ""}
      placeholder={props.placeholder}
      data-select-on-focus={props.selectTextOnFocus ? "true" : undefined}
      onChange={(event) => props.onChangeText?.(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") props.onSubmitEditing?.();
      }}
    />
  ),
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly onPress?: () => void;
    readonly disabled?: boolean;
    readonly accessibilityLabel?: string;
  }) => {
    if (props.onPress && props.accessibilityLabel) renderedClicks.push(props.onPress);
    return (
      <button
        type="button"
        disabled={props.disabled}
        aria-label={props.accessibilityLabel}
        onClick={props.disabled ? undefined : props.onPress}
      >
        {props.children}
      </button>
    );
  },
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (selector: (state: { isVisible: boolean; height: number }) => unknown) =>
    selector({ isVisible: false, height: 0 }),
}));
vi.mock("gt-react-native", () => ({
  msg: (text: string) => text,
  useGT: () => (text: string) => text,
}));
vi.mock("../../i18n/messages", () => ({
  m: (text: string) => text,
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () =>
    appearanceState.themeAppearance === "dark"
      ? {
          themeAppearance: "dark",
          themeVariables: {
            "--color-foreground": "#ffffff",
            "--color-foreground-secondary": "#d0d0d0",
            "--color-danger-foreground": "#ff6961",
            "--color-prominent-action": "#6e9bff",
            "--color-prominent-action-foreground": "#000000",
            "--color-focus": "#6e9bff",
          },
        }
      : {
          themeAppearance: "light",
          themeVariables: {
            "--color-foreground": "#000000",
            "--color-foreground-secondary": "#333333",
            "--color-danger-foreground": "#a82018",
            "--color-prominent-action": "#2f6bff",
            "--color-prominent-action-foreground": "#ffffff",
            "--color-focus": "#2f6bff",
          },
        },
}));
vi.mock("../../features/settings/appearance/useScaledTextRole", () => ({
  useScaledTextRole: () => ({}),
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: () => {},
}));
vi.mock("../../lib/mobileTheme", () => ({ themeColorWithContrast: () => "#c92a2a" }));
vi.mock("./AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode; readonly style?: unknown }) => {
    const flat = Array.isArray(props.style)
      ? Object.assign({}, ...props.style.filter(Boolean))
      : (props.style ?? {});
    return (
      <span data-text-color={typeof flat.color === "string" ? flat.color : undefined}>
        {props.children}
      </span>
    );
  },
}));
vi.mock("./GlassSurface", () => ({
  ANDROID_DARK_FLOATING_GLASS_SHADE: "rgba(10, 13, 22, 0.72)",
  GlassSurface: (props: {
    readonly children?: ReactNode;
    readonly shadeColor?: string;
    readonly style?: unknown;
  }) => {
    const flat = Array.isArray(props.style)
      ? Object.assign({}, ...props.style.filter(Boolean))
      : (props.style ?? {});
    return (
      <div
        data-glass-surface="true"
        data-shade-color={props.shadeColor ?? undefined}
        data-background-color={
          typeof flat.backgroundColor === "string" ? flat.backgroundColor : undefined
        }
      >
        {props.children}
      </div>
    );
  },
}));

import * as Dialog from "./Dialog.android";
import { ANDROID_DARK_FLOATING_GLASS_SHADE } from "./GlassSurface";

const roots: Root[] = [];

function mountHost() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(<Dialog.Host />));
  return { root, container };
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  renderedClicks.length = 0;
  pendingCloseCallbacks.length = 0;
  capturedViewMaxWidths.length = 0;
  windowMetrics.width = 412;
  windowMetrics.height = 915;
  appearanceState.themeAppearance = "dark";
  document.body.innerHTML = "";
});

it("keeps presenting dialogs after an older root's Host unmounts", () => {
  // Android activity replacement mounts the new root before the old one stops.
  const previous = mountHost();
  const current = mountHost();
  roots.splice(roots.indexOf(previous.root), 1);
  act(() => previous.root.unmount());

  act(() => Dialog.alert("Saved", undefined, [{ text: "OK" }]));

  expect(current.container.textContent).toContain("Saved");
});

it("presents a dialog requested before any Host mounted", () => {
  Dialog.alert("Could not import shared content", undefined, [{ text: "Dismiss" }]);

  const { container } = mountHost();

  expect(container.textContent).toContain("Could not import shared content");
});

it("keeps a dialog raised while the activity is replaced", () => {
  const previous = mountHost();
  act(() => Dialog.alert("Shared content imported", undefined, [{ text: "OK" }]));
  const current = mountHost();
  roots.splice(roots.indexOf(previous.root), 1);
  act(() => previous.root.unmount());

  expect(current.container.textContent).toContain("Shared content imported");
});

it.each([
  {
    kind: "alert",
    present: (onClose: () => void) =>
      Dialog.alert("Older", undefined, [{ text: "OK" }], { onDismiss: onClose }),
  },
  {
    kind: "confirm",
    present: (onClose: () => void) =>
      Dialog.confirm({
        title: "Remove project",
        confirmText: "Remove",
        onConfirm: () => {},
        onCancel: onClose,
      }),
  },
  {
    kind: "text-input",
    present: (onClose: () => void) =>
      Dialog.prompt({
        title: "Rename",
        initialValue: "",
        confirmText: "Save",
        onConfirm: () => {},
        onCancel: onClose,
      }),
  },
])("tells a replaced $kind it was closed without an answer", ({ present }) => {
  mountHost();
  const onClose = vi.fn();
  act(() => present(onClose));
  act(() => Dialog.alert("Newer", undefined, [{ text: "OK" }]));

  expect(onClose).toHaveBeenCalledOnce();
});

it.each([
  { action: "confirm", clickIndex: -1 },
  { action: "cancel", clickIndex: -2 },
])("ignores a late $action click from a replaced confirmation", ({ clickIndex }) => {
  const { container } = mountHost();
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  act(() =>
    Dialog.confirm({ title: "Remove project", confirmText: "Remove", onConfirm, onCancel }),
  );
  const lateClick = renderedClicks.at(clickIndex)!;
  act(() => Dialog.alert("Newer", undefined, [{ text: "OK" }]));

  act(() => lateClick());

  expect(onConfirm).not.toHaveBeenCalled();
  expect(onCancel).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("Newer");
});

it("ignores a late action from a dialog that a newer one replaced", () => {
  const { container } = mountHost();
  const olderAction = vi.fn();
  act(() => Dialog.alert("Older", undefined, [{ text: "OK", onPress: olderAction }]));
  const olderClick = renderedClicks.at(-1)!;
  act(() => Dialog.alert("Newer", undefined, [{ text: "OK" }]));

  act(() => olderClick());

  expect(olderAction).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("Newer");
});

it("renders dialogs inside a Liquid Glass surface and submits prompt text", () => {
  const { container } = mountHost();
  const onConfirm = vi.fn();
  act(() =>
    Dialog.prompt({
      title: "Rename thread",
      initialValue: "Before",
      confirmText: "Save",
      onConfirm,
    }),
  );

  expect(container.querySelector("[data-glass-surface='true']")).not.toBeNull();
  const saveClick = renderedClicks.at(-1)!;
  act(() => saveClick());
  expect(onConfirm).toHaveBeenCalledWith("Before");
});

it("disables prompt confirmation and blocks submit when canConfirm returns false", () => {
  const { container } = mountHost();
  const onConfirm = vi.fn();
  act(() =>
    Dialog.prompt({
      title: "Rename thread",
      initialValue: "Current",
      confirmText: "Save",
      canConfirm: (value) => value.trim().length > 0 && value.trim() !== "Current",
      onConfirm,
    }),
  );

  const input = container.querySelector("input") as HTMLInputElement;
  const saveButton = container.querySelector('button[aria-label="Save"]') as HTMLButtonElement;
  expect(input.getAttribute("data-select-on-focus")).toBe("true");
  expect(saveButton.disabled).toBe(true);

  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(onConfirm).not.toHaveBeenCalled();

  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input, "   ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(saveButton.disabled).toBe(true);

  act(() => {
    setValue.call(input, "Renamed");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(saveButton.disabled).toBe(false);

  act(() => saveButton.click());
  expect(onConfirm).toHaveBeenCalledWith("Renamed");
});

it("retains the dialog during its reverse morph exit and unmounts once close animation finishes", () => {
  const { container } = mountHost();
  const onConfirm = vi.fn();
  act(() =>
    Dialog.confirm({
      title: "Delete thread",
      confirmText: "Delete",
      onConfirm,
    }),
  );
  expect(container.textContent).toContain("Delete thread");

  const confirmButton = container.querySelector('button[aria-label="Delete"]') as HTMLButtonElement;
  act(() => confirmButton.click());
  expect(onConfirm).toHaveBeenCalledOnce();
  // Still mounted while reverse morph runs, with actions disabled to prevent double-fire.
  expect(container.textContent).toContain("Delete thread");
  expect(
    (container.querySelector('button[aria-label="Delete"]') as HTMLButtonElement).disabled,
  ).toBe(true);

  // Flush the close spring completion callback.
  act(() => {
    for (const cb of pendingCloseCallbacks.splice(0)) cb(true);
  });
  expect(container.textContent).toBe("");
});

it("immediately replaces a closing dialog when a new dialog is submitted", () => {
  const { container } = mountHost();
  act(() => Dialog.alert("First", undefined, [{ text: "OK" }]));
  const firstOk = container.querySelector('button[aria-label="OK"]') as HTMLButtonElement;
  act(() => firstOk.click());
  // First is in its closing animation.
  expect(container.textContent).toContain("First");

  act(() => Dialog.alert("Second", undefined, [{ text: "Done" }]));
  expect(container.textContent).toContain("Second");
  expect(container.textContent).not.toContain("First");

  // Stale close callback from First must not dismiss Second.
  act(() => {
    for (const cb of pendingCloseCallbacks.splice(0)) cb(true);
  });
  expect(container.textContent).toContain("Second");
});

it("uses 360dp maxWidth on phones and expands to 560dp centered maxWidth on tablets (>= 768dp)", () => {
  windowMetrics.width = 412;
  mountHost();
  act(() => Dialog.alert("Phone dialog", undefined, [{ text: "OK" }]));
  expect(capturedViewMaxWidths).toContain(360);

  capturedViewMaxWidths.length = 0;
  windowMetrics.width = 1280;
  act(() => Dialog.alert("Tablet dialog", undefined, [{ text: "OK" }]));
  expect(capturedViewMaxWidths).toContain(560);
});

it("shades the dialog panel only in dark mode without double-shading action buttons", () => {
  appearanceState.themeAppearance = "dark";
  const darkHost = mountHost();
  act(() =>
    Dialog.confirm({
      title: "Archive thread",
      confirmText: "Archive",
      onConfirm: () => {},
    }),
  );

  const darkSurfaces = [...darkHost.container.querySelectorAll("[data-glass-surface='true']")];
  expect(darkSurfaces[0]?.getAttribute("data-shade-color")).toBe(ANDROID_DARK_FLOATING_GLASS_SHADE);
  for (const buttonSurface of darkSurfaces.slice(1)) {
    expect(buttonSurface.getAttribute("data-shade-color")).toBeNull();
  }

  appearanceState.themeAppearance = "light";
  act(() =>
    Dialog.confirm({
      title: "Archive thread light",
      confirmText: "Archive",
      onConfirm: () => {},
    }),
  );
  const lightSurfaces = [...darkHost.container.querySelectorAll("[data-glass-surface='true']")];
  for (const surface of lightSurfaces) {
    expect(surface.getAttribute("data-shade-color")).toBeNull();
  }
});

it("applies opaque backgroundColor fills with intended label colors to primary and destructive dialog buttons", () => {
  appearanceState.themeAppearance = "dark";
  const { container } = mountHost();
  act(() =>
    Dialog.confirm({
      title: "Save changes",
      confirmText: "Save",
      onConfirm: () => {},
    }),
  );

  const cancelButton = container.querySelector('button[aria-label="Cancel"]')!;
  const saveButton = container.querySelector('button[aria-label="Save"]')!;
  expect(
    cancelButton
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-background-color"),
  ).toBeNull();
  expect(
    saveButton.querySelector("[data-glass-surface='true']")?.getAttribute("data-background-color"),
  ).toBe("#6e9bff");
  expect(saveButton.querySelector("[data-text-color]")?.getAttribute("data-text-color")).toBe(
    "#000000",
  );

  act(() =>
    Dialog.confirm({
      title: "Delete thread",
      confirmText: "Delete",
      destructive: true,
      onConfirm: () => {},
    }),
  );
  const deleteButton = container.querySelector('button[aria-label="Delete"]')!;
  expect(
    deleteButton
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-background-color"),
  ).toBe("#c92a2a");
  expect(deleteButton.querySelector("[data-text-color]")?.getAttribute("data-text-color")).toBe(
    "#ffffff",
  );

  appearanceState.themeAppearance = "light";
  act(() =>
    Dialog.confirm({
      title: "Save changes light",
      confirmText: "Save",
      onConfirm: () => {},
    }),
  );
  const lightSaveButton = container.querySelector('button[aria-label="Save"]')!;
  expect(
    lightSaveButton
      .querySelector("[data-glass-surface='true']")
      ?.getAttribute("data-background-color"),
  ).toBe("#2f6bff");
  expect(lightSaveButton.querySelector("[data-text-color]")?.getAttribute("data-text-color")).toBe(
    "#ffffff",
  );
});
