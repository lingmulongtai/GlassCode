import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_ASCII_ANIMALS_SETTINGS,
  normalizeAsciiAnimalsSettings,
  toAsciiPageSettings,
} from "./asciiAnimalsBackground";

describe("normalizeAsciiAnimalsSettings", () => {
  it("keeps Unsplash as the default by leaving ASCII Animals off", () => {
    expect(normalizeAsciiAnimalsSettings(undefined)).toEqual(DEFAULT_ASCII_ANIMALS_SETTINGS);
    expect(DEFAULT_ASCII_ANIMALS_SETTINGS.enabled).toBe(false);
  });

  it("clamps to upstream ranges and drops unknown values", () => {
    const settings = normalizeAsciiAnimalsSettings({
      enabled: true,
      animal: "dogs",
      density: 99,
      cell: 7.6,
      maxFps: 144,
      renderScale: 0.1,
      tune: { koi: { direction: 720, spread: "wide" } },
    });
    expect(settings.enabled).toBe(true);
    expect(settings.animal).toBe("butterflies");
    expect(settings.density).toBe(2.5);
    expect(settings.cell).toBe(8);
    expect(settings.maxFps).toBe(30);
    expect(settings.renderScale).toBe(0.5);
    expect(settings.tune.koi).toEqual({ direction: 359, spread: 0.9 });
    expect(settings.tune.cranes).toEqual({ direction: 315, spread: 0.12 });
  });

  it("hands the page only its own settings with its UI features off", () => {
    const page = toAsciiPageSettings(DEFAULT_ASCII_ANIMALS_SETTINGS);
    expect(page).toMatchObject({ name: "", clock24: false, shortcuts: false, reach: 220 });
    expect(page).not.toHaveProperty("maxFps");
  });
});
