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
  buildSeasonBurstParticles,
  clampSeasonTiltWind,
  computeSeasonSwipeWind,
  normalizeComposerEffectStyle,
  normalizeComposerSeasonPreference,
  normalizeSeasonImpulseX,
  resolveComposerEffectStyle,
  resolveComposerSeason,
  resolveSeasonImpulseLean,
  smoothSeasonTiltWind,
  type ComposerSeason,
  type ComposerSeasonImpulse,
  type ComposerSeasonImpulseKind,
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

describe("composerSeasons interactive physics and burst particles", () => {
  it("normalizes touch X coordinates into safe horizontal bounds", () => {
    expect(normalizeSeasonImpulseX(170, 340)).toBeCloseTo(0.5, 5);
    expect(normalizeSeasonImpulseX(-40, 340)).toBe(0.05);
    expect(normalizeSeasonImpulseX(999, 340)).toBe(0.95);
    expect(normalizeSeasonImpulseX(120, 0)).toBe(0.5);
    expect(normalizeSeasonImpulseX(120, -100)).toBe(0.5);
    expect(normalizeSeasonImpulseX(Number.NaN, 340)).toBe(0.5);
    expect(normalizeSeasonImpulseX(120, Number.POSITIVE_INFINITY)).toBe(0.5);
  });

  it("maps horizontal swipe deltas into clamped wind impulses", () => {
    expect(computeSeasonSwipeWind(0)).toBe(0);
    expect(computeSeasonSwipeWind(40)).toBeCloseTo(0.5, 5);
    expect(computeSeasonSwipeWind(-40)).toBeCloseTo(-0.5, 5);
    expect(computeSeasonSwipeWind(400)).toBe(1);
    expect(computeSeasonSwipeWind(-400)).toBe(-1);
    expect(computeSeasonSwipeWind(Number.NaN)).toBe(0);
  });

  it("clamps and low-pass filters accelerometer tilt wind with a center deadzone", () => {
    expect(clampSeasonTiltWind(0)).toBe(0);
    expect(clampSeasonTiltWind(0.03)).toBe(0);
    expect(clampSeasonTiltWind(-0.039)).toBe(0);
    expect(clampSeasonTiltWind(0.3)).toBeGreaterThan(0);
    expect(clampSeasonTiltWind(0.3)).toBeLessThan(1);
    expect(clampSeasonTiltWind(-0.3)).toBeCloseTo(-clampSeasonTiltWind(0.3), 6);
    expect(clampSeasonTiltWind(1.2)).toBe(1);
    expect(clampSeasonTiltWind(-2.5)).toBe(-1);
    expect(clampSeasonTiltWind(Number.NaN)).toBe(0);
    expect(clampSeasonTiltWind(Number.POSITIVE_INFINITY)).toBe(0);

    const step1 = smoothSeasonTiltWind(0, 1, 0.25);
    const step2 = smoothSeasonTiltWind(step1, 1, 0.25);
    expect(step1).toBeCloseTo(0.25, 5);
    expect(step2).toBeCloseTo(0.4375, 5);
    expect(smoothSeasonTiltWind(Number.NaN, 0.5, 0.5)).toBeCloseTo(0.25, 5);
    expect(smoothSeasonTiltWind(0.8, 5, 1)).toBe(1);
    expect(smoothSeasonTiltWind(-0.8, -5, 1)).toBe(-1);
  });

  it("resolves directional lean from swipe wind or away from tap position", () => {
    expect(resolveSeasonImpulseLean({ id: 1, xNorm: 0.2, windX: -0.8, kind: "swipe" })).toBe(-0.8);
    expect(resolveSeasonImpulseLean({ id: 2, xNorm: 0.2, windX: 0, kind: "tap" })).toBeGreaterThan(
      0,
    );
    expect(resolveSeasonImpulseLean({ id: 3, xNorm: 0.85, windX: 0, kind: "tap" })).toBeLessThan(0);
    expect(
      Math.abs(resolveSeasonImpulseLean({ id: 4, xNorm: 0.2, windX: 0, kind: "type" })),
    ).toBeLessThan(
      Math.abs(resolveSeasonImpulseLean({ id: 5, xNorm: 0.2, windX: 0, kind: "tap" })),
    );
  });

  it("produces deterministic, valid burst particles for every season and impulse kind", () => {
    const kinds: ReadonlyArray<ComposerSeasonImpulseKind> = ["tap", "swipe", "type", "send"];

    for (const season of COMPOSER_SEASONS) {
      for (const kind of kinds) {
        const impulse: ComposerSeasonImpulse = {
          id: 42,
          xNorm: 0.35,
          windX: kind === "swipe" ? 0.75 : 0,
          kind,
        };
        const first = buildSeasonBurstParticles(season, impulse);
        const second = buildSeasonBurstParticles(season, impulse);

        expect(first).toEqual(second);
        expect(first.length).toBeGreaterThan(0);

        const uniqueIds = new Set(first.map((particle) => particle.id));
        expect(uniqueIds.size).toBe(first.length);

        for (const particle of first) {
          expect(particle.originXNorm).toBeGreaterThanOrEqual(0.04);
          expect(particle.originXNorm).toBeLessThanOrEqual(0.96);
          expect(Number.isFinite(particle.dx)).toBe(true);
          expect(Number.isFinite(particle.liftY)).toBe(true);
          expect(Number.isFinite(particle.endY)).toBe(true);
          expect(particle.size).toBeGreaterThan(0);
          expect(particle.delayMs).toBeGreaterThanOrEqual(0);
          expect(particle.durationMs).toBeGreaterThan(0);
          expect(particle.peakOpacity).toBeGreaterThan(0);
          expect(particle.peakOpacity).toBeLessThanOrEqual(1);
          expect(particle.color).toMatch(HEX_COLOR);
          expect(particle.lightColor).toMatch(HEX_COLOR);
        }
      }
    }
  });

  it("generates season-specific particle kinds and directional wind bias", () => {
    const winterTap = buildSeasonBurstParticles("winter", {
      id: 7,
      xNorm: 0.5,
      windX: 0,
      kind: "tap",
    });
    expect(winterTap.length).toBeGreaterThanOrEqual(8);
    expect(winterTap.every((particle) => particle.kind === "snowflake")).toBe(true);

    const springTap = buildSeasonBurstParticles("spring", {
      id: 8,
      xNorm: 0.5,
      windX: 0,
      kind: "tap",
    });
    expect(springTap.length).toBeGreaterThanOrEqual(8);
    expect(new Set(springTap.map((particle) => particle.kind))).toEqual(
      new Set(["petal", "pollen"]),
    );

    const summerTap = buildSeasonBurstParticles("summer", {
      id: 9,
      xNorm: 0.4,
      windX: 0,
      kind: "tap",
    });
    const summerRipples = summerTap.filter((particle) => particle.kind === "ripple");
    expect(summerRipples.length).toBeGreaterThanOrEqual(2);
    expect(summerRipples.length).toBeLessThanOrEqual(3);
    expect(summerTap.some((particle) => particle.kind === "droplet")).toBe(true);

    const autumnTap = buildSeasonBurstParticles("autumn", {
      id: 10,
      xNorm: 0.6,
      windX: 0,
      kind: "tap",
    });
    expect(autumnTap.length).toBeGreaterThanOrEqual(8);
    expect(autumnTap.every((particle) => particle.kind === "maple-leaf")).toBe(true);

    // Directional swipe gust should bias average horizontal travel in the swipe direction.
    const rightGust = buildSeasonBurstParticles("autumn", {
      id: 11,
      xNorm: 0.5,
      windX: 0.9,
      kind: "swipe",
    });
    const leftGust = buildSeasonBurstParticles("autumn", {
      id: 11,
      xNorm: 0.5,
      windX: -0.9,
      kind: "swipe",
    });
    const meanDx = (list: ReadonlyArray<{ readonly dx: number }>) =>
      list.reduce((sum, item) => sum + item.dx, 0) / list.length;
    expect(meanDx(rightGust)).toBeGreaterThan(20);
    expect(meanDx(leftGust)).toBeLessThan(-20);

    // Send flurry fans origins broadly across the composer width.
    const sendFlurry = buildSeasonBurstParticles("winter", {
      id: 12,
      xNorm: 0.5,
      windX: 0.4,
      kind: "send",
    });
    const minOrigin = Math.min(...sendFlurry.map((p) => p.originXNorm));
    const maxOrigin = Math.max(...sendFlurry.map((p) => p.originXNorm));
    expect(maxOrigin - minOrigin).toBeGreaterThan(0.55);

    // Typing micro-pulse stays noticeably lighter than a tap burst.
    const typePulse = buildSeasonBurstParticles("winter", {
      id: 13,
      xNorm: 0.5,
      windX: 0,
      kind: "type",
    });
    expect(typePulse.length).toBeLessThan(winterTap.length);
  });
});
