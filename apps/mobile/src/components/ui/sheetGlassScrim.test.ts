import { describe, expect, it } from "vite-plus/test";

import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";

function parseRgba(color: string): { r: number; g: number; b: number; a: number } {
  const match = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([0-9.]+)\s*\)$/.exec(color);
  if (!match) {
    throw new Error(`Expected rgba() color, received: ${color}`);
  }
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: Number(match[4]),
  };
}

describe("resolveAndroidSheetGlassScrimColor", () => {
  it("returns a semi-transparent dark scrim in dark theme that preserves glass translucency", () => {
    const darkScrim = resolveAndroidSheetGlassScrimColor(true);
    expect(darkScrim).toBe("rgba(6, 10, 18, 0.44)");

    const { r, g, b, a } = parseRgba(darkScrim!);
    expect(r).toBeLessThan(32);
    expect(g).toBeLessThan(32);
    expect(b).toBeLessThan(32);
    expect(a).toBeGreaterThan(0.3);
    expect(a).toBeLessThan(0.7);
  });

  it("returns null in light theme to keep the frosted sheet light and airy", () => {
    expect(resolveAndroidSheetGlassScrimColor(false)).toBeNull();
  });
});
