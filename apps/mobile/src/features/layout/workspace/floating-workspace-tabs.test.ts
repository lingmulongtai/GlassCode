import { expect, it } from "vite-plus/test";

import { floatingTabsEdge, floatingTabsMetrics } from "./floating-workspace-tabs";
import { resolveAndroidNavigationStyle } from "../../../lib/androidNavigationStyle";

it.each([
  [undefined, "Samsung", false, "one-ui"],
  [undefined, "samsung", false, "one-ui"],
  [undefined, "Google", false, "one-ui"],
  [undefined, null, false, "one-ui"],
  [undefined, "Google", true, "one-ui"],
  ["material", "Samsung", false, "one-ui"],
  ["one-ui", "Google", false, "one-ui"],
  ["material", "Google", true, "one-ui"],
] as const)(
  "resolves Liquid Glass floating navigation for preference %s on %s with preview %s",
  (preference, manufacturer, preview, expected) => {
    expect(resolveAndroidNavigationStyle(preference, manufacturer, preview)).toBe(expected);
  },
);

it.each([
  [475, 1, 56, 4, 56],
  [411, 1, 56, 4, 56],
  [475, 1.25, 70, 4, 70],
  [320, 11 / 16, 48, 4, 48],
  [320, 1, 56, 4, 55.2],
  [320, 22 / 16, 77, 4, 55.2],
  [300, 22 / 16, 77, 4, 51.2],
  [411, 22 / 16, 77, 4, 73.4],
  [320, 22 / 16, 77, 2, 77],
] as const)(
  "fills a %sdp row at scale %s beside a %sdp compose button",
  (width, scale, fabSize, count, height) => {
    const metrics = floatingTabsMetrics(count, scale, fabSize, width, true);
    expect(metrics.pill + 2 * 16 + 12 + metrics.height).toBeCloseTo(width);
    expect(metrics.height).toBeCloseTo(height);
    expect(metrics.pill / count).toBeGreaterThanOrEqual(metrics.height - 0.001);
  },
);

it("reduces horizontal edge margin inside narrow tablet sidebars", () => {
  expect(floatingTabsEdge(undefined)).toBe(16);
  expect(floatingTabsEdge(340)).toBe(16);
  expect(floatingTabsEdge(300)).toBe(10);
  expect(floatingTabsEdge(240)).toBe(10);
});
