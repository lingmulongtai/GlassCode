import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const testState = vi.hoisted(() => ({
  focused: true,
  paneRole: "content" as "content" | "sidebar",
  appActive: true,
}));

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => testState.focused,
}));

vi.mock("../../components/ui/Pane", () => ({
  usePaneRole: () => testState.paneRole,
}));

vi.mock("../../lib/appState", () => ({
  useAppActive: () => testState.appActive,
}));

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useVisibleSecondClock } from "./use-visible-second-clock";

const roots: Root[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: 10_000 });
  testState.focused = true;
  testState.paneRole = "content";
  testState.appActive = true;
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useVisibleSecondClock", () => {
  it("pauses second ticks when the enclosing workspace tab is inactive", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    roots.push(root);

    let renders = 0;
    let latestTick = 0;
    function Probe() {
      renders += 1;
      latestTick = useVisibleSecondClock(true);
      return null;
    }

    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
          <Probe />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
    expect(latestTick).toBe(10_000);
    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(1_000));
    expect(latestTick).toBe(11_000);
    const rendersWhileActive = renders;

    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: false, isActive: () => false }}>
          <Probe />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
    expect(vi.getTimerCount()).toBe(0);
    const rendersAfterDeactivate = renders;

    act(() => vi.advanceTimersByTime(5_000));
    expect(renders).toBe(rendersAfterDeactivate);
    expect(rendersAfterDeactivate).toBeGreaterThanOrEqual(rendersWhileActive);

    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
          <Probe />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
    expect(vi.getTimerCount()).toBe(1);
    expect(latestTick).toBe(16_000);
  });
});
