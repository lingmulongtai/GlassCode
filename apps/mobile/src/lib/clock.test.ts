import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("./appState", () => ({
  isAppActive: () => true,
  subscribeAppState: () => () => undefined,
  useAppActive: () => true,
}));

import { minuteTickToEpochMs } from "./clock";

describe("minuteTickToEpochMs", () => {
  it("reads the minute tick as UTC regardless of the device timezone", () => {
    expect(minuteTickToEpochMs("2026-10-26T02:14")).toBe(Date.UTC(2026, 9, 26, 2, 14));
  });
});
