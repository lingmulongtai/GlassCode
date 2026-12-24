/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native tests require Node Vitest stubs for clock and native modules. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const clockMock = vi.hoisted(() => ({
  nowMs: Date.parse("2026-12-24T03:05:00.000Z"),
  liveArgs: [] as boolean[],
}));

vi.mock("gt-react-native", () => ({
  useMessages: () => (value: unknown) => String(value),
}));
vi.mock("../lib/clock", () => ({
  useNowMinuteMs: (live = true) => {
    clockMock.liveArgs.push(live);
    return clockMock.nowMs;
  },
}));
vi.mock("../lib/time", () => ({
  relativeTime: (timestamp: string, nowMs: number) => `${timestamp}@${nowMs}`,
}));

import { RelativeTime } from "./RelativeTime";

beforeEach(() => {
  clockMock.nowMs = Date.parse("2026-12-24T03:05:00.000Z");
  clockMock.liveArgs = [];
});

describe("RelativeTime", () => {
  it("subscribes to the shared minute clock for valid timestamps without spawning per-instance timers", () => {
    const markup = renderToStaticMarkup(<RelativeTime timestamp="2026-12-24T03:00:00.000Z" />);
    expect(clockMock.liveArgs).toEqual([true]);
    expect(markup).toBe(`2026-12-24T03:00:00.000Z@${Date.parse("2026-12-24T03:05:00.000Z")}`);
  });

  it("disables minute clock subscription for invalid timestamps", () => {
    renderToStaticMarkup(<RelativeTime timestamp="not-a-timestamp" />);
    expect(clockMock.liveArgs).toEqual([false]);
  });
});
