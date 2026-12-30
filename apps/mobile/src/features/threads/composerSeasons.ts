export const COMPOSER_EFFECT_STYLES = ["energy", "seasons", "none"] as const;
export type ComposerEffectStyle = (typeof COMPOSER_EFFECT_STYLES)[number];

export const COMPOSER_SEASONS = ["winter", "spring", "summer", "autumn"] as const;
export type ComposerSeason = (typeof COMPOSER_SEASONS)[number];

export const COMPOSER_SEASON_PREFERENCES = ["auto", ...COMPOSER_SEASONS] as const;
export type ComposerSeasonPreference = (typeof COMPOSER_SEASON_PREFERENCES)[number];

export interface ComposerSeasonPalette {
  readonly accent: string;
  readonly rimColor: string;
  readonly badgeBackground: string;
  readonly badgeBorder: string;
  readonly swatchColors: readonly [string, string];
}

export const COMPOSER_SEASON_PALETTES: Readonly<Record<ComposerSeason, ComposerSeasonPalette>> = {
  winter: {
    accent: "#CBE5FF",
    rimColor: "rgba(214, 236, 255, 0.34)",
    badgeBackground: "rgba(186, 224, 255, 0.14)",
    badgeBorder: "rgba(203, 229, 255, 0.42)",
    swatchColors: ["#EFF7FF", "#88B6E4"],
  },
  spring: {
    accent: "#98D16C",
    rimColor: "rgba(148, 206, 108, 0.28)",
    badgeBackground: "rgba(130, 188, 92, 0.14)",
    badgeBorder: "rgba(152, 209, 108, 0.42)",
    swatchColors: ["#F7F5EE", "#689F48"],
  },
  summer: {
    accent: "#7CD6DE",
    rimColor: "rgba(120, 206, 214, 0.34)",
    badgeBackground: "rgba(76, 184, 198, 0.15)",
    badgeBorder: "rgba(124, 214, 222, 0.44)",
    swatchColors: ["#FCE8B2", "#2C7D8C"],
  },
  autumn: {
    accent: "#F09B42",
    rimColor: "rgba(235, 134, 58, 0.32)",
    badgeBackground: "rgba(224, 114, 42, 0.15)",
    badgeBorder: "rgba(240, 155, 66, 0.44)",
    swatchColors: ["#F5C555", "#B8361B"],
  },
};

export function normalizeComposerEffectStyle(value: unknown): ComposerEffectStyle | undefined {
  if (value === "energy" || value === "seasons" || value === "none") {
    return value;
  }
  return undefined;
}

export function resolveComposerEffectStyle(
  style: ComposerEffectStyle | undefined,
  legacyEffortColorsEnabled: boolean | undefined,
): ComposerEffectStyle {
  if (style !== undefined) return style;
  return legacyEffortColorsEnabled === false ? "none" : "energy";
}

export function normalizeComposerSeasonPreference(
  value: unknown,
): ComposerSeasonPreference | undefined {
  if (
    value === "auto" ||
    value === "winter" ||
    value === "spring" ||
    value === "summer" ||
    value === "autumn"
  ) {
    return value;
  }
  return undefined;
}

export function resolveComposerSeason(
  preference: ComposerSeasonPreference | undefined,
  now: Date = new Date(),
): ComposerSeason {
  if (
    preference === "winter" ||
    preference === "spring" ||
    preference === "summer" ||
    preference === "autumn"
  ) {
    return preference;
  }
  const month = now.getMonth();
  if (month >= 2 && month <= 4) return "spring";
  if (month >= 5 && month <= 7) return "summer";
  if (month >= 8 && month <= 10) return "autumn";
  return "winter";
}

export interface WinterSnowflakeSpec {
  readonly id: number;
  /** Horizontal anchor across the composer width (0..1). */
  readonly xPct: number;
  /** Particle diameter in dp. */
  readonly size: number;
  /** Peak opacity. */
  readonly opacity: number;
  /** Phase offset (0..1) inside the shared fall loop. */
  readonly phaseOffset: number;
  /** Speed multiplier relative to the base snowfall loop. */
  readonly speed: number;
  /** Horizontal wind sway amplitude in dp. */
  readonly swayPx: number;
  /** Color hex for depth separation. */
  readonly color: string;
}

export const WINTER_SNOWFLAKES: ReadonlyArray<WinterSnowflakeSpec> = [
  {
    id: 0,
    xPct: 0.06,
    size: 2.0,
    opacity: 0.62,
    phaseOffset: 0.04,
    speed: 1,
    swayPx: 5,
    color: "#E8F3FF",
  },
  {
    id: 1,
    xPct: 0.13,
    size: 2.8,
    opacity: 0.85,
    phaseOffset: 0.31,
    speed: 2,
    swayPx: 7,
    color: "#FFFFFF",
  },
  {
    id: 2,
    xPct: 0.19,
    size: 1.6,
    opacity: 0.45,
    phaseOffset: 0.67,
    speed: 1,
    swayPx: 4,
    color: "#CFE4FA",
  },
  {
    id: 3,
    xPct: 0.25,
    size: 3.1,
    opacity: 0.9,
    phaseOffset: 0.18,
    speed: 2,
    swayPx: 8,
    color: "#FFFFFF",
  },
  {
    id: 4,
    xPct: 0.32,
    size: 1.9,
    opacity: 0.55,
    phaseOffset: 0.82,
    speed: 1,
    swayPx: 5,
    color: "#DCEBFA",
  },
  {
    id: 5,
    xPct: 0.38,
    size: 2.4,
    opacity: 0.72,
    phaseOffset: 0.49,
    speed: 2,
    swayPx: 6,
    color: "#F4F9FF",
  },
  {
    id: 6,
    xPct: 0.45,
    size: 1.7,
    opacity: 0.42,
    phaseOffset: 0.12,
    speed: 1,
    swayPx: 4,
    color: "#C9E0F7",
  },
  {
    id: 7,
    xPct: 0.52,
    size: 2.9,
    opacity: 0.82,
    phaseOffset: 0.58,
    speed: 2,
    swayPx: 7,
    color: "#FFFFFF",
  },
  {
    id: 8,
    xPct: 0.58,
    size: 2.1,
    opacity: 0.6,
    phaseOffset: 0.91,
    speed: 1,
    swayPx: 6,
    color: "#E5F1FD",
  },
  {
    id: 9,
    xPct: 0.64,
    size: 1.8,
    opacity: 0.5,
    phaseOffset: 0.26,
    speed: 1,
    swayPx: 4,
    color: "#D4E7FA",
  },
  {
    id: 10,
    xPct: 0.71,
    size: 3.2,
    opacity: 0.92,
    phaseOffset: 0.73,
    speed: 2,
    swayPx: 8,
    color: "#FFFFFF",
  },
  {
    id: 11,
    xPct: 0.77,
    size: 2.0,
    opacity: 0.56,
    phaseOffset: 0.39,
    speed: 1,
    swayPx: 5,
    color: "#DEEDFC",
  },
  {
    id: 12,
    xPct: 0.84,
    size: 2.6,
    opacity: 0.78,
    phaseOffset: 0.08,
    speed: 2,
    swayPx: 7,
    color: "#F6FAFF",
  },
  {
    id: 13,
    xPct: 0.9,
    size: 1.8,
    opacity: 0.48,
    phaseOffset: 0.62,
    speed: 1,
    swayPx: 5,
    color: "#D0E5FA",
  },
  {
    id: 14,
    xPct: 0.95,
    size: 2.3,
    opacity: 0.68,
    phaseOffset: 0.86,
    speed: 2,
    swayPx: 6,
    color: "#EFF7FF",
  },
];

export interface SpringButterflySpec {
  readonly id: number;
  /** Anchor X in percentage of width (0..1). */
  readonly xPct: number;
  /** Anchor Y above the pill top rim (positive = higher up, in dp). */
  readonly yAbovePx: number;
  readonly wingColor: string;
  readonly accentColor: string;
  readonly scale: number;
  readonly orbitX: number;
  readonly orbitY: number;
  readonly phaseOffset: number;
  readonly kind: "butterfly" | "bee";
}

export const SPRING_CRITTERS: ReadonlyArray<SpringButterflySpec> = [
  {
    id: 0,
    xPct: 0.64,
    yAbovePx: 26,
    wingColor: "#FAF7EE",
    accentColor: "#D8C9A6",
    scale: 1,
    orbitX: 9,
    orbitY: 5,
    phaseOffset: 0.1,
    kind: "butterfly",
  },
  {
    id: 1,
    xPct: 0.79,
    yAbovePx: 28,
    wingColor: "#E89A3C",
    accentColor: "#6B3811",
    scale: 0.92,
    orbitX: 11,
    orbitY: 6,
    phaseOffset: 0.56,
    kind: "butterfly",
  },
  {
    id: 2,
    xPct: 0.63,
    yAbovePx: 46,
    wingColor: "#F2C744",
    accentColor: "#2E2516",
    scale: 0.82,
    orbitX: 14,
    orbitY: 4,
    phaseOffset: 0.34,
    kind: "bee",
  },
];

export interface SpringPollenSpec {
  readonly id: number;
  readonly xPct: number;
  readonly yAbovePx: number;
  readonly size: number;
  readonly phaseOffset: number;
}

export const SPRING_POLLEN: ReadonlyArray<SpringPollenSpec> = [
  { id: 0, xPct: 0.18, yAbovePx: 34, size: 2.0, phaseOffset: 0.08 },
  { id: 1, xPct: 0.31, yAbovePx: 42, size: 1.6, phaseOffset: 0.42 },
  { id: 2, xPct: 0.49, yAbovePx: 26, size: 1.8, phaseOffset: 0.75 },
  { id: 3, xPct: 0.72, yAbovePx: 44, size: 2.1, phaseOffset: 0.24 },
  { id: 4, xPct: 0.88, yAbovePx: 30, size: 1.7, phaseOffset: 0.61 },
];

export interface SummerMinnowSpec {
  readonly id: number;
  /** Vertical placement inside the composer pill (0 = top, 1 = bottom). */
  readonly yPct: number;
  readonly scale: number;
  /** 1 = swims left-to-right, -1 = swims right-to-left. */
  readonly direction: 1 | -1;
  readonly phaseOffset: number;
  readonly speed: 1 | 2;
  readonly bobPx: number;
  readonly opacity: number;
}

export const SUMMER_MINNOWS: ReadonlyArray<SummerMinnowSpec> = [
  {
    id: 0,
    yPct: 0.76,
    scale: 1.0,
    direction: 1,
    phaseOffset: 0.14,
    speed: 1,
    bobPx: 2.5,
    opacity: 0.86,
  },
  {
    id: 1,
    yPct: 0.82,
    scale: 0.86,
    direction: 1,
    phaseOffset: 0.19,
    speed: 1,
    bobPx: 2.0,
    opacity: 0.76,
  },
  {
    id: 2,
    yPct: 0.66,
    scale: 0.76,
    direction: -1,
    phaseOffset: 0.58,
    speed: 1,
    bobPx: 3.0,
    opacity: 0.62,
  },
  {
    id: 3,
    yPct: 0.54,
    scale: 0.66,
    direction: 1,
    phaseOffset: 0.77,
    speed: 2,
    bobPx: 2.2,
    opacity: 0.46,
  },
];

export interface AutumnPileLeafSpec {
  readonly id: number;
  /** Normalized x along a 360-wide canonical viewBox (16..344). */
  readonly x: number;
  /** Vertical baseline relative to the composer top rim (y = 32 is the rim). */
  readonly y: number;
  readonly scale: number;
  readonly rotateDeg: number;
  readonly fill: string;
  readonly opacity: number;
}

const AUTUMN_LEAF_COLORS = [
  "#6E1B14",
  "#8F2619",
  "#B6381B",
  "#D45222",
  "#E58026",
  "#F0AC3A",
  "#F7CC60",
] as const;

function buildAutumnPileLeaves(): ReadonlyArray<AutumnPileLeafSpec> {
  // Asymmetric clusters matching reference: smaller drift on the left, wind-swept gap
  // in the left-center, and a fuller layered heap on the right.
  const entries: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
    // Left drift — back shadow layer
    [26, 30, 0.74, -26, 0, 0.9],
    [38, 28, 0.84, 18, 1, 0.92],
    [52, 27, 0.92, -12, 2, 0.95],
    [66, 28, 0.88, 28, 1, 0.92],
    [82, 29, 0.82, -20, 3, 0.92],
    [98, 30, 0.76, 15, 0, 0.88],
    [118, 31, 0.66, -34, 2, 0.84],
    // Left drift — bright foreground highlights
    [34, 30, 0.72, 34, 4, 0.96],
    [47, 29, 0.86, -8, 5, 0.98],
    [61, 30, 0.84, 22, 6, 0.96],
    [75, 31, 0.78, -28, 4, 0.94],
    [91, 31, 0.72, 12, 5, 0.94],
    [108, 32, 0.64, -14, 3, 0.9],
    // Sparse wind-swept scatter in the gap
    [136, 31, 0.62, 24, 4, 0.86],
    [154, 31, 0.58, -18, 2, 0.84],
    // Right mound — deep crimson base layer
    [172, 29, 0.82, -22, 0, 0.92],
    [186, 26, 0.92, 14, 1, 0.94],
    [200, 24, 1.0, -10, 2, 0.96],
    [216, 23, 1.02, 20, 1, 0.96],
    [232, 22, 1.04, -16, 2, 0.96],
    [248, 23, 0.98, 26, 0, 0.94],
    [264, 25, 0.94, -24, 1, 0.94],
    [280, 26, 0.9, 18, 2, 0.94],
    [296, 27, 0.86, -12, 1, 0.92],
    [312, 29, 0.8, 30, 0, 0.9],
    [326, 30, 0.74, -28, 2, 0.88],
    // Right mound — mid vermilion & amber layer
    [178, 30, 0.84, 28, 3, 0.96],
    [194, 28, 0.92, -16, 4, 0.98],
    [210, 27, 0.96, 12, 3, 0.98],
    [226, 26, 0.98, -24, 4, 0.98],
    [242, 27, 0.94, 16, 3, 0.98],
    [258, 28, 0.9, -10, 4, 0.96],
    [274, 29, 0.86, 22, 3, 0.96],
    [290, 30, 0.82, -26, 4, 0.95],
    [306, 30, 0.76, 14, 3, 0.94],
    [322, 31, 0.7, -18, 4, 0.92],
    // Right mound — sunlit gold top & rim-overhanging accents
    [188, 31, 0.78, -32, 5, 0.98],
    [204, 29, 0.88, 24, 6, 0.98],
    [222, 28, 0.9, -8, 5, 0.98],
    [238, 29, 0.88, 30, 6, 0.98],
    [254, 30, 0.84, -22, 5, 0.96],
    [270, 31, 0.82, 16, 6, 0.96],
    [286, 31, 0.78, -14, 5, 0.96],
    [302, 32, 0.72, 26, 6, 0.94],
    [318, 32, 0.68, -28, 5, 0.92],
    [334, 31, 0.64, 18, 4, 0.9],
  ];
  return entries.map(([x, y, scale, rotateDeg, colorIdx, opacity], id) => ({
    id,
    x,
    y,
    scale,
    rotateDeg,
    fill: AUTUMN_LEAF_COLORS[colorIdx % AUTUMN_LEAF_COLORS.length]!,
    opacity,
  }));
}

export const AUTUMN_PILE_LEAVES: ReadonlyArray<AutumnPileLeafSpec> = buildAutumnPileLeaves();

export interface AutumnFallingLeafSpec {
  readonly id: number;
  readonly xPct: number;
  readonly scale: number;
  readonly fill: string;
  readonly phaseOffset: number;
  readonly swayPx: number;
  readonly spinDeg: number;
  readonly speed: 1 | 2;
}

export const AUTUMN_FALLING_LEAVES: ReadonlyArray<AutumnFallingLeafSpec> = [
  {
    id: 0,
    xPct: 0.22,
    scale: 0.78,
    fill: "#D45222",
    phaseOffset: 0.08,
    swayPx: 14,
    spinDeg: 220,
    speed: 1,
  },
  {
    id: 1,
    xPct: 0.54,
    scale: 0.88,
    fill: "#E58026",
    phaseOffset: 0.28,
    swayPx: 18,
    spinDeg: -260,
    speed: 1,
  },
  {
    id: 2,
    xPct: 0.61,
    scale: 0.94,
    fill: "#C4421C",
    phaseOffset: 0.51,
    swayPx: 16,
    spinDeg: 190,
    speed: 2,
  },
  {
    id: 3,
    xPct: 0.68,
    scale: 0.84,
    fill: "#F0AC3A",
    phaseOffset: 0.72,
    swayPx: 15,
    spinDeg: -210,
    speed: 1,
  },
  {
    id: 4,
    xPct: 0.75,
    scale: 0.92,
    fill: "#D95823",
    phaseOffset: 0.16,
    swayPx: 20,
    spinDeg: 240,
    speed: 1,
  },
  {
    id: 5,
    xPct: 0.83,
    scale: 0.76,
    fill: "#F7CC60",
    phaseOffset: 0.86,
    swayPx: 12,
    spinDeg: -180,
    speed: 2,
  },
  {
    id: 6,
    xPct: 0.42,
    scale: 0.72,
    fill: "#B6381B",
    phaseOffset: 0.41,
    swayPx: 16,
    spinDeg: 200,
    speed: 1,
  },
];
