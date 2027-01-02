import { describe, expect, it } from "vite-plus/test";
import {
  isGlassPowerMode,
  normalizeGlassPowerMode,
  resolveStaticGlassActive,
} from "./glassPowerMode";

describe("powerSaveMode", () => {
  it("validates and normalizes GlassPowerMode values", () => {
    expect(isGlassPowerMode("auto")).toBe(true);
    expect(isGlassPowerMode("full")).toBe(true);
    expect(isGlassPowerMode("static")).toBe(true);
    expect(isGlassPowerMode("invalid")).toBe(false);
    expect(normalizeGlassPowerMode("static")).toBe("static");
    expect(normalizeGlassPowerMode(undefined)).toBe("auto");
  });

  it("resolves Static Glass fallback across auto, full, and static modes", () => {
    expect(
      resolveStaticGlassActive({ mode: "auto", osPowerSaveMode: false, reduceTransparency: false }),
    ).toBe(false);
    expect(
      resolveStaticGlassActive({ mode: "auto", osPowerSaveMode: true, reduceTransparency: false }),
    ).toBe(true);
    expect(
      resolveStaticGlassActive({ mode: "auto", osPowerSaveMode: false, reduceTransparency: true }),
    ).toBe(true);
    expect(
      resolveStaticGlassActive({ mode: "full", osPowerSaveMode: true, reduceTransparency: true }),
    ).toBe(false);
    expect(
      resolveStaticGlassActive({
        mode: "static",
        osPowerSaveMode: false,
        reduceTransparency: false,
      }),
    ).toBe(true);
  });
});
