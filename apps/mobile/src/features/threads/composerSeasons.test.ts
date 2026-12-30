import { describe, expect, it } from "vite-plus/test";

import {
  AUTUMN_FALLING_LEAVES,
  AUTUMN_PILE_LEAVES,
  COMPOSER_EFFECT_STYLES,
  COMPOSER_SEASONS,
  COMPOSER_SEASON_PALETTES,
  COMPOSER_SEASON_PREFERENCES,
  SPRING_CRITTERS,
  SPRING_POLLEN,
  SUMMER_MINNOWS,
  WINTER_SNOWFLAKES,
  normalizeComposerEffectStyle,
  normalizeComposerSeasonPreference,
  resolveComposerEffectStyle,
  resolveComposerSeason,
  type ComposerSeason,
} from "./composerSeasons";

const HEX_COLOR = /^#[0-9A-F]{6}$/i;

describe("composerSeasons normalization and resolution", () => {
  it("normalizes valid composer effect styles and rejects invalid inputs", () => {
    for (const style of COMPOSER_EFFECT_STYLES) {
      expect(normalizeComposerEffectStyle(style)).toBe(style);
    }

    for (const invalid of [undefined, null, "", "SEASON", "seasons ", "off", true, 0, {}]) {
      expect(normalizeComposerEffectStyle(invalid)).toBeUndefined();
    }
  });

  it("normalizes valid composer season preferences and rejects invalid inputs", () => {
    for (const preference of COMPOSER_SEASON_PREFERENCES) {
      expect(normalizeComposerSeasonPreference(preference)).toBe(preference);
    }

    for (const invalid of [undefined, null, "", "fall", "Winter", "auto ", false, 1, []]) {
      expect(normalizeComposerSeasonPreference(invalid)).toBeUndefined();
    }
  });

  it("resolves composer effect style with backward compatibility for legacy effort toggle", () => {
    expect(resolveComposerEffectStyle(undefined, undefined)).toBe("energy");
    expect(resolveComposerEffectStyle(undefined, true)).toBe("energy");
    expect(resolveComposerEffectStyle(undefined, false)).toBe("none");

    expect(resolveComposerEffectStyle("seasons", undefined)).toBe("seasons");
    expect(resolveComposerEffectStyle("seasons", true)).toBe("seasons");
    expect(resolveComposerEffectStyle("seasons", false)).toBe("seasons");

    expect(resolveComposerEffectStyle("none", true)).toBe("none");
    expect(resolveComposerEffectStyle("none", false)).toBe("none");
    expect(resolveComposerEffectStyle("energy", false)).toBe("energy");
  });

  it("maps every calendar month to its meteorological season under auto and undefined", () => {
    const expectedByMonth: ReadonlyArray<ComposerSeason> = [
      "winter",
      "winter",
      "spring",
      "spring",
      "spring",
      "summer",
      "summer",
      "summer",
      "autumn",
      "autumn",
      "autumn",
      "winter",
    ];

    for (const [monthIndex, expected] of expectedByMonth.entries()) {
      const date = new Date(2026, monthIndex, 15);
      expect(resolveComposerSeason("auto", date)).toBe(expected);
      expect(resolveComposerSeason(undefined, date)).toBe(expected);
    }
  });

  it("honors explicit season overrides regardless of the calendar date", () => {
    const midSummer = new Date(2026, 6, 15);
    const midWinter = new Date(2026, 0, 15);

    for (const season of COMPOSER_SEASONS) {
      expect(resolveComposerSeason(season, midSummer)).toBe(season);
      expect(resolveComposerSeason(season, midWinter)).toBe(season);
    }
  });
});

describe("composerSeasons deterministic geometry and palettes", () => {
  it("provides a complete palette for every season", () => {
    expect(Object.keys(COMPOSER_SEASON_PALETTES).sort()).toEqual([...COMPOSER_SEASONS].sort());

    for (const season of COMPOSER_SEASONS) {
      const palette = COMPOSER_SEASON_PALETTES[season];
      expect(palette.accent).toMatch(HEX_COLOR);
      expect(palette.rimColor.length).toBeGreaterThan(0);
      expect(palette.badgeBackground.length).toBeGreaterThan(0);
      expect(palette.badgeBorder.length).toBeGreaterThan(0);
      expect(palette.swatchColors).toHaveLength(2);
      expect(palette.swatchColors[0]).toMatch(HEX_COLOR);
      expect(palette.swatchColors[1]).toMatch(HEX_COLOR);
    }
  });

  it("keeps winter snowflake geometry within normalized bounds", () => {
    expect(WINTER_SNOWFLAKES.length).toBeGreaterThan(0);
    expect(WINTER_SNOWFLAKES.map((flake) => flake.id)).toEqual(
      WINTER_SNOWFLAKES.map((_, index) => index),
    );

    for (const flake of WINTER_SNOWFLAKES) {
      expect(flake.xPct).toBeGreaterThan(0);
      expect(flake.xPct).toBeLessThan(1);
      expect(flake.size).toBeGreaterThan(0);
      expect(flake.opacity).toBeGreaterThan(0);
      expect(flake.opacity).toBeLessThanOrEqual(1);
      expect(flake.phaseOffset).toBeGreaterThanOrEqual(0);
      expect(flake.phaseOffset).toBeLessThan(1);
      expect(flake.speed).toBeGreaterThan(0);
      expect(flake.swayPx).toBeGreaterThan(0);
      expect(flake.color).toMatch(HEX_COLOR);
    }
  });

  it("keeps spring critters and pollen within expected bounds", () => {
    expect(SPRING_CRITTERS.length).toBeGreaterThan(0);
    expect(SPRING_CRITTERS.map((critter) => critter.id)).toEqual(
      SPRING_CRITTERS.map((_, index) => index),
    );
    expect(new Set(SPRING_CRITTERS.map((critter) => critter.kind))).toEqual(
      new Set(["butterfly", "bee"]),
    );

    for (const critter of SPRING_CRITTERS) {
      expect(critter.xPct).toBeGreaterThan(0);
      expect(critter.xPct).toBeLessThan(1);
      expect(critter.yAbovePx).toBeGreaterThan(0);
      expect(critter.scale).toBeGreaterThan(0);
      expect(critter.orbitX).toBeGreaterThan(0);
      expect(critter.orbitY).toBeGreaterThan(0);
      expect(critter.phaseOffset).toBeGreaterThanOrEqual(0);
      expect(critter.phaseOffset).toBeLessThan(1);
      expect(critter.wingColor).toMatch(HEX_COLOR);
      expect(critter.accentColor).toMatch(HEX_COLOR);
    }

    expect(SPRING_POLLEN.length).toBeGreaterThan(0);
    expect(SPRING_POLLEN.map((pollen) => pollen.id)).toEqual(
      SPRING_POLLEN.map((_, index) => index),
    );
    for (const pollen of SPRING_POLLEN) {
      expect(pollen.xPct).toBeGreaterThan(0);
      expect(pollen.xPct).toBeLessThan(1);
      expect(pollen.yAbovePx).toBeGreaterThan(0);
      expect(pollen.size).toBeGreaterThan(0);
      expect(pollen.phaseOffset).toBeGreaterThanOrEqual(0);
      expect(pollen.phaseOffset).toBeLessThan(1);
    }
  });

  it("keeps summer minnow specs valid across both swim directions", () => {
    expect(SUMMER_MINNOWS.length).toBeGreaterThan(0);
    expect(SUMMER_MINNOWS.map((minnow) => minnow.id)).toEqual(
      SUMMER_MINNOWS.map((_, index) => index),
    );
    expect(new Set(SUMMER_MINNOWS.map((minnow) => minnow.direction))).toEqual(new Set([1, -1]));

    for (const minnow of SUMMER_MINNOWS) {
      expect(minnow.yPct).toBeGreaterThan(0);
      expect(minnow.yPct).toBeLessThan(1);
      expect(minnow.scale).toBeGreaterThan(0);
      expect(minnow.phaseOffset).toBeGreaterThanOrEqual(0);
      expect(minnow.phaseOffset).toBeLessThan(1);
      expect([1, 2]).toContain(minnow.speed);
      expect(minnow.bobPx).toBeGreaterThan(0);
      expect(minnow.opacity).toBeGreaterThan(0);
      expect(minnow.opacity).toBeLessThanOrEqual(1);
    }
  });

  it("keeps autumn leaf pile and falling leaf specs within canonical bounds", () => {
    expect(AUTUMN_PILE_LEAVES.length).toBeGreaterThan(0);
    expect(AUTUMN_PILE_LEAVES.map((leaf) => leaf.id)).toEqual(
      AUTUMN_PILE_LEAVES.map((_, index) => index),
    );

    let leftCount = 0;
    let rightCount = 0;
    for (const leaf of AUTUMN_PILE_LEAVES) {
      expect(leaf.x).toBeGreaterThanOrEqual(16);
      expect(leaf.x).toBeLessThanOrEqual(344);
      expect(leaf.y).toBeGreaterThan(0);
      expect(leaf.y).toBeLessThanOrEqual(32);
      expect(leaf.scale).toBeGreaterThan(0);
      expect(Number.isFinite(leaf.rotateDeg)).toBe(true);
      expect(leaf.fill).toMatch(HEX_COLOR);
      expect(leaf.opacity).toBeGreaterThan(0);
      expect(leaf.opacity).toBeLessThanOrEqual(1);
      if (leaf.x < 160) leftCount += 1;
      else rightCount += 1;
    }
    expect(leftCount).toBeGreaterThan(0);
    expect(rightCount).toBeGreaterThan(leftCount);

    expect(AUTUMN_FALLING_LEAVES.length).toBeGreaterThan(0);
    expect(AUTUMN_FALLING_LEAVES.map((leaf) => leaf.id)).toEqual(
      AUTUMN_FALLING_LEAVES.map((_, index) => index),
    );
    for (const leaf of AUTUMN_FALLING_LEAVES) {
      expect(leaf.xPct).toBeGreaterThan(0);
      expect(leaf.xPct).toBeLessThan(1);
      expect(leaf.scale).toBeGreaterThan(0);
      expect(leaf.fill).toMatch(HEX_COLOR);
      expect(leaf.phaseOffset).toBeGreaterThanOrEqual(0);
      expect(leaf.phaseOffset).toBeLessThan(1);
      expect(leaf.swayPx).toBeGreaterThan(0);
      expect(leaf.spinDeg).not.toBe(0);
      expect([1, 2]).toContain(leaf.speed);
    }
  });
});
