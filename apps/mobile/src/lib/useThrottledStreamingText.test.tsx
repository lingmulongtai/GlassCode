import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useThrottledStreamingText } from "./useThrottledStreamingText";

const roots: Root[] = [];

function mountHarness() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);

  function Probe(props: {
    readonly text: string;
    readonly streaming: boolean;
    readonly enabled: boolean;
  }) {
    const out = useThrottledStreamingText(props.text, props.streaming, props.enabled, 250);
    return <span data-out="">{out}</span>;
  }

  return {
    render: (props: {
      readonly text: string;
      readonly streaming: boolean;
      readonly enabled: boolean;
    }) => act(() => root.render(<Probe {...props} />)),
    value: () => container.querySelector("[data-out]")?.textContent ?? "",
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-01T00:00:00.000Z"));
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useThrottledStreamingText", () => {
  it("passes text through immediately when disabled or not streaming", () => {
    const harness = mountHarness();
    harness.render({ text: "hello", streaming: true, enabled: false });
    expect(harness.value()).toBe("hello");
    harness.render({ text: "hello world", streaming: true, enabled: false });
    expect(harness.value()).toBe("hello world");
  });

  it("coalesces rapid streaming chunks to 250ms and flushes immediately when streaming ends", () => {
    const harness = mountHarness();
    harness.render({ text: "A", streaming: true, enabled: true });
    expect(harness.value()).toBe("A");

    vi.advanceTimersByTime(50);
    harness.render({ text: "AB", streaming: true, enabled: true });
    expect(harness.value()).toBe("A");

    vi.advanceTimersByTime(50);
    harness.render({ text: "ABC", streaming: true, enabled: true });
    expect(harness.value()).toBe("A");

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(harness.value()).toBe("ABC");

    // Next update arrives 20ms later and streaming completes immediately: must flush without delay.
    vi.advanceTimersByTime(20);
    harness.render({ text: "ABCD!", streaming: false, enabled: true });
    expect(harness.value()).toBe("ABCD!");
  });
});
