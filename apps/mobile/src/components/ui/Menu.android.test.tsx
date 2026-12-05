import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const openSpy = vi.fn();
const hapticSpy = vi.fn(async () => {});

vi.mock("expo-haptics", () => ({
  impactAsync: () => hapticSpy(),
  ImpactFeedbackStyle: { Medium: "medium" },
}));

vi.mock("./AndroidAnchoredMenu.android", () => ({
  AndroidAnchoredMenu: (props: {
    readonly children: ReactNode | ((open: () => void) => ReactNode);
  }) => (
    <div data-testid="anchored-menu">
      {typeof props.children === "function" ? props.children(openSpy) : props.children}
    </div>
  ),
}));

import { Menu } from "./Menu.android";

function FakeGlassSurface(props: { readonly children?: ReactNode }) {
  return <div data-glass-surface="true">{props.children}</div>;
}

function FakeRowPressable(props: {
  readonly children?: ReactNode;
  readonly onPress?: () => void;
  readonly onLongPress?: () => void;
}) {
  return (
    <button
      type="button"
      data-testid="row-pressable"
      onClick={props.onPress}
      onContextMenu={props.onLongPress}
    >
      {props.children}
    </button>
  );
}

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  openSpy.mockClear();
  hapticSpy.mockClear();
});

it("attaches onLongPress directly when the child is pressable", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <Menu shouldOpenOnLongPress actions={[{ id: "rename", title: "Rename" }]}>
        <FakeRowPressable onPress={() => {}}>Row</FakeRowPressable>
      </Menu>,
    ),
  );

  const button = container.querySelector('[data-testid="row-pressable"]') as HTMLButtonElement;
  act(() => {
    button.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });

  expect(hapticSpy).toHaveBeenCalledOnce();
  expect(openSpy).toHaveBeenCalledOnce();
});

it("attaches onLongPress to a nested pressable inside a non-interactive wrapper like GlassSurface", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() =>
    root.render(
      <Menu shouldOpenOnLongPress actions={[{ id: "rename", title: "Rename" }]}>
        <FakeGlassSurface>
          <FakeRowPressable onPress={() => {}}>Card row</FakeRowPressable>
        </FakeGlassSurface>
      </Menu>,
    ),
  );

  const button = container.querySelector('[data-testid="row-pressable"]') as HTMLButtonElement;
  act(() => {
    button.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
  });

  expect(hapticSpy).toHaveBeenCalledOnce();
  expect(openSpy).toHaveBeenCalledOnce();
});
