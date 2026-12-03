// @vitest-environment jsdom
import { act, createContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const addListenerMock = vi.hoisted(() => vi.fn(() => ({ remove: vi.fn() })));

vi.mock("react-native", () => ({
  BackHandler: {
    addEventListener: addListenerMock,
  },
}));

vi.mock("@react-navigation/native", () => ({
  NavigationContext: createContext(undefined),
  IsFocusedContext: createContext(undefined),
}));

vi.mock("../components/ui/Pane", () => ({
  usePaneRole: () => "content",
}));

vi.mock("../native/v5-workspace-context", () => ({
  NativeWorkspaceTabActivityContext: createContext(null),
}));

import { useHardwareBack } from "./backHandler";

const roots: Root[] = [];

afterEach(() => {
  addListenerMock.mockClear();
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
});

function Harness() {
  useHardwareBack(true, () => true);
  return null;
}

it("registers hardware back cleanly outside NavigationContainer without throwing", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  act(() => root.render(<Harness />));
  expect(addListenerMock).toHaveBeenCalledTimes(1);
});
