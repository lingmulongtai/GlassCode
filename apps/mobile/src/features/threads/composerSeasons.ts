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

export type ComposerSeasonImpulseKind = "tap" | "swipe" | "type" | "send";

export interface ComposerSeasonImpulse {
  readonly id: number;
  /** Normalized X across the composer width (0..1). */
  readonly xNorm: number;
  /** Horizontal gust direction & strength (-1..1, e.g. from swipe velocity or send breeze). */
  readonly windX: number;
  /** Impulse kind: touch/tap, swipe gust, typing micro-pulse, or send flurry. */
  readonly kind: ComposerSeasonImpulseKind;
}

export type SeasonBurstParticleKind =
  | "snowflake"
  | "petal"
  | "pollen"
  | "ripple"
  | "droplet"
  | "maple-leaf";

export interface SeasonBurstParticleSpec {
  /** Stable unique identifier within the burst (never an array index). */
  readonly id: string;
  readonly kind: SeasonBurstParticleKind;
  /** Starting normalized X across the composer width (0.04..0.96). */
  readonly originXNorm: number;
  /** Horizontal travel delta in dp from origin (includes windX bias). */
  readonly dx: number;
  /** Peak upward lift in dp (negative = above the composer rim, 0 for surface ripples). */
  readonly liftY: number;
  /** Final Y settle offset in dp relative to origin. */
  readonly endY: number;
  /** Base visual size in dp. */
  readonly size: number;
  /** Initial rotation in degrees. */
  readonly startRotateDeg: number;
  /** Total rotation delta in degrees over the burst lifetime. */
  readonly spinDeg: number;
  /** Stagger delay in milliseconds. */
  readonly delayMs: number;
  /** Active animation duration in milliseconds. */
  readonly durationMs: number;
  /** Peak opacity (0..1). */
  readonly peakOpacity: number;
  /** Primary color hex for dark mode. */
  readonly color: string;
  /** Secondary color hex for light mode contrast. */
  readonly lightColor: string;
}

const SEASON_IMPULSE_X_MIN = 0.05;
const SEASON_IMPULSE_X_MAX = 0.95;
const SEASON_SWIPE_WIND_SCALE_DP = 80;
const SEASON_TILT_DEADZONE_G = 0.04;
const SEASON_TILT_FULL_DEFLECTION_G = 0.55;
const DEFAULT_TILT_SMOOTH_ALPHA = 0.28;

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min <= 0 && max >= 0 ? 0 : min;
  return Math.min(Math.max(value, min), max);
}

/** Normalizes a touch X coordinate inside a composer width into `[0.05, 0.95]`. */
export function normalizeSeasonImpulseX(locationX: number, width: number): number {
  if (!Number.isFinite(locationX) || !Number.isFinite(width) || width <= 0) {
    return 0.5;
  }
  return clampNumber(locationX / width, SEASON_IMPULSE_X_MIN, SEASON_IMPULSE_X_MAX);
}

/** Maps a horizontal drag delta (dp) into a clamped wind impulse in `[-1, 1]`. */
export function computeSeasonSwipeWind(dx: number): number {
  if (!Number.isFinite(dx)) return 0;
  return clampNumber(dx / SEASON_SWIPE_WIND_SCALE_DP, -1, 1);
}

/** Clamps raw accelerometer X g-force into a gentle deadzoned tilt wind in `[-1, 1]`. */
export function clampSeasonTiltWind(accelX: number): number {
  if (!Number.isFinite(accelX)) return 0;
  const magnitude = Math.abs(accelX);
  if (magnitude <= SEASON_TILT_DEADZONE_G) return 0;
  const sign = accelX < 0 ? -1 : 1;
  const effective =
    (magnitude - SEASON_TILT_DEADZONE_G) / (SEASON_TILT_FULL_DEFLECTION_G - SEASON_TILT_DEADZONE_G);
  return sign * Math.min(effective, 1);
}

/** Pure one-pole low-pass filter for device tilt wind in `[-1, 1]`. */
export function smoothSeasonTiltWind(
  previous: number,
  target: number,
  alpha: number = DEFAULT_TILT_SMOOTH_ALPHA,
): number {
  const safePrev = clampNumber(previous, -1, 1);
  const safeTarget = clampNumber(target, -1, 1);
  const safeAlpha = clampNumber(alpha, 0, 1);
  return clampNumber(safePrev + (safeTarget - safePrev) * safeAlpha, -1, 1);
}

/** Resolves a directional lean in `[-1, 1]` from impulse wind or tap position. */
export function resolveSeasonImpulseLean(impulse: ComposerSeasonImpulse): number {
  const wind = clampNumber(impulse.windX, -1, 1);
  if (Math.abs(wind) >= 0.08) return wind;
  const xNorm = clampNumber(impulse.xNorm, SEASON_IMPULSE_X_MIN, SEASON_IMPULSE_X_MAX);
  const awayFromTap = xNorm < 0.5 ? 1 : -1;
  const strength =
    impulse.kind === "type"
      ? 0.24
      : impulse.kind === "send"
        ? 0.85
        : 0.52 + Math.abs(xNorm - 0.5) * 0.45;
  return clampNumber(awayFromTap * strength, -1, 1);
}

function hashSeed(seasonIndex: number, impulseId: number, salt: number): number {
  let state = (Math.trunc(impulseId) * 2654435761 + seasonIndex * 374761393 + salt * 668265263) | 0;
  state = Math.imul(state ^ (state >>> 15), state | 1);
  state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
  return ((state ^ (state >>> 14)) >>> 0) / 4294967296;
}

function lerpRange(t: number, min: number, max: number): number {
  return min + (max - min) * t;
}

const SEASON_SEED_INDEX: Readonly<Record<ComposerSeason, number>> = {
  winter: 1,
  spring: 2,
  summer: 3,
  autumn: 4,
};

const WINTER_BURST_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["#FFFFFF", "#6EA2D4"],
  ["#EBF5FF", "#5B92C8"],
  ["#D2E8FF", "#84B4E2"],
  ["#F7FBFF", "#76A8D8"],
];

const SPRING_PETAL_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["#F9D0C4", "#DF8A78"],
  ["#FCE5DA", "#E69E8A"],
  ["#F5B6A8", "#D47967"],
  ["#FFF6F0", "#C88974"],
];

const SPRING_POLLEN_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["#F8E592", "#BA9428"],
  ["#FCF0B2", "#C9A132"],
  ["#EED068", "#A37E1E"],
];

const SUMMER_RIPPLE_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["#A8ECF2", "#2B8E9E"],
  ["#FFF2C4", "#C9932C"],
  ["#7CD6DE", "#3EA4B4"],
];

const SUMMER_DROPLET_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["#C6F3F7", "#2B8E9E"],
  ["#FFF3C8", "#C9932C"],
  ["#8CE0E8", "#3D9CAE"],
];

const AUTUMN_BURST_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["#B6381B", "#9E2F15"],
  ["#D45222", "#BA4318"],
  ["#E58026", "#C86819"],
  ["#F0AC3A", "#CC891E"],
  ["#F7CC60", "#D1A126"],
  ["#8F2619", "#7C2014"],
];

function burstOriginForSlot(
  xNorm: number,
  kind: ComposerSeasonImpulseKind,
  index: number,
  count: number,
  jitterRand: number,
): number {
  if (kind === "send") {
    const slotFrac = count <= 1 ? 0.5 : index / (count - 1);
    const spread = lerpRange(slotFrac, 0.1, 0.9) + (jitterRand - 0.5) * 0.08;
    return clampNumber(spread, 0.04, 0.96);
  }
  const spreadRadius = kind === "type" ? 0.07 : kind === "swipe" ? 0.12 : 0.09;
  return clampNumber(xNorm + (jitterRand - 0.5) * spreadRadius * 2, 0.04, 0.96);
}

/**
 * Pure deterministic burst particle generator for all four seasons and impulse kinds.
 * Never uses `Math.random()`, ensuring reproducible trajectories and unit testability.
 */
export function buildSeasonBurstParticles(
  season: ComposerSeason,
  impulse: ComposerSeasonImpulse,
): ReadonlyArray<SeasonBurstParticleSpec> {
  const safeXNorm = clampNumber(impulse.xNorm, SEASON_IMPULSE_X_MIN, SEASON_IMPULSE_X_MAX);
  const safeWindX = clampNumber(impulse.windX, -1, 1);
  const seedBase = SEASON_SEED_INDEX[season];
  const impulseId = Math.trunc(impulse.id);
  const kind = impulse.kind;
  const particles: SeasonBurstParticleSpec[] = [];

  if (season === "winter") {
    const count = kind === "type" ? 3 : kind === "send" ? 10 : 9;
    const energy = kind === "type" ? 0.45 : kind === "send" ? 1.18 : kind === "swipe" ? 1.05 : 1.0;
    const windBias = safeWindX * (kind === "swipe" ? 56 : kind === "send" ? 34 : 24);

    for (let i = 0; i < count; i += 1) {
      const r0 = hashSeed(seedBase, impulseId, i * 7 + 1);
      const r1 = hashSeed(seedBase, impulseId, i * 7 + 2);
      const r2 = hashSeed(seedBase, impulseId, i * 7 + 3);
      const r3 = hashSeed(seedBase, impulseId, i * 7 + 4);
      const r4 = hashSeed(seedBase, impulseId, i * 7 + 5);
      const fanFrac = count <= 1 ? 0 : (i / (count - 1)) * 2 - 1;
      const spreadDx = (fanFrac * 26 + (r0 - 0.5) * 16) * energy;
      const [color, lightColor] = WINTER_BURST_COLORS[i % WINTER_BURST_COLORS.length]!;
      const spinSign = i % 2 === 0 ? 1 : -1;

      particles.push({
        id: `${impulseId}-winter-flake-${i}`,
        kind: "snowflake",
        originXNorm: burstOriginForSlot(safeXNorm, kind, i, count, r1),
        dx: Math.round((spreadDx + windBias * lerpRange(r2, 0.72, 1.25)) * 10) / 10,
        liftY: Math.round(-lerpRange(r3, 18, 44) * energy * 10) / 10,
        endY: Math.round(lerpRange(r4, 4, 14) * energy * 10) / 10,
        size:
          Math.round(lerpRange(r0, kind === "type" ? 3.2 : 4.2, kind === "type" ? 5.2 : 8.4) * 10) /
          10,
        startRotateDeg: Math.round(r1 * 180),
        spinDeg: Math.round(spinSign * lerpRange(r2, 95, 240)),
        delayMs: Math.round(i * (kind === "send" ? 18 : 14) + r3 * 36),
        durationMs: Math.round(
          lerpRange(r4, kind === "type" ? 480 : 680, kind === "type" ? 680 : 1040),
        ),
        peakOpacity:
          Math.round(
            lerpRange(r0, kind === "type" ? 0.55 : 0.76, kind === "type" ? 0.8 : 0.98) * 100,
          ) / 100,
        color,
        lightColor,
      });
    }
    return particles;
  }

  if (season === "spring") {
    const petalCount = kind === "type" ? 0 : kind === "send" ? 6 : 5;
    const pollenCount = kind === "type" ? 3 : 4;
    const totalCount = petalCount + pollenCount;
    const energy = kind === "type" ? 0.48 : kind === "send" ? 1.15 : kind === "swipe" ? 1.08 : 1.0;
    const windBias = safeWindX * (kind === "swipe" ? 62 : kind === "send" ? 38 : 26);

    for (let i = 0; i < totalCount; i += 1) {
      const isPetal = i < petalCount;
      const r0 = hashSeed(seedBase, impulseId, i * 7 + 1);
      const r1 = hashSeed(seedBase, impulseId, i * 7 + 2);
      const r2 = hashSeed(seedBase, impulseId, i * 7 + 3);
      const r3 = hashSeed(seedBase, impulseId, i * 7 + 4);
      const r4 = hashSeed(seedBase, impulseId, i * 7 + 5);
      const fanFrac = totalCount <= 1 ? 0 : (i / (totalCount - 1)) * 2 - 1;
      const spreadDx = (fanFrac * (isPetal ? 34 : 24) + (r0 - 0.5) * 18) * energy;
      const [color, lightColor] = isPetal
        ? SPRING_PETAL_COLORS[i % SPRING_PETAL_COLORS.length]!
        : SPRING_POLLEN_COLORS[i % SPRING_POLLEN_COLORS.length]!;
      const spinSign = i % 2 === 0 ? 1 : -1;

      particles.push({
        id: `${impulseId}-spring-${isPetal ? "petal" : "pollen"}-${i}`,
        kind: isPetal ? "petal" : "pollen",
        originXNorm: burstOriginForSlot(safeXNorm, kind, i, totalCount, r1),
        dx: Math.round((spreadDx + windBias * lerpRange(r2, 0.75, 1.3)) * 10) / 10,
        liftY: Math.round(-lerpRange(r3, isPetal ? 22 : 16, isPetal ? 48 : 34) * energy * 10) / 10,
        endY:
          Math.round((isPetal ? lerpRange(r4, -4, 10) : -lerpRange(r4, 4, 16)) * energy * 10) / 10,
        size: Math.round((isPetal ? lerpRange(r0, 7.2, 10.6) : lerpRange(r0, 2.4, 4.2)) * 10) / 10,
        startRotateDeg: Math.round(r1 * 360),
        spinDeg: isPetal ? Math.round(spinSign * lerpRange(r2, 130, 290)) : 0,
        delayMs: Math.round(i * (kind === "send" ? 18 : 14) + r3 * 34),
        durationMs: Math.round(lerpRange(r4, isPetal ? 760 : 540, isPetal ? 1160 : 860)),
        peakOpacity:
          Math.round(
            lerpRange(r0, kind === "type" ? 0.52 : 0.74, kind === "type" ? 0.78 : 0.96) * 100,
          ) / 100,
        color,
        lightColor,
      });
    }
    return particles;
  }

  if (season === "summer") {
    const rippleCount = kind === "type" ? 1 : kind === "swipe" ? 2 : 3;
    const dropletCount = kind === "type" ? 2 : kind === "tap" ? 5 : 6;
    const energy = kind === "type" ? 0.48 : kind === "send" ? 1.15 : kind === "swipe" ? 1.08 : 1.0;
    const windBias = safeWindX * (kind === "swipe" ? 50 : kind === "send" ? 28 : 18);

    for (let i = 0; i < rippleCount; i += 1) {
      const [color, lightColor] = SUMMER_RIPPLE_COLORS[i % SUMMER_RIPPLE_COLORS.length]!;
      const rippleOrigin =
        kind === "send"
          ? clampNumber(0.22 + i * 0.28, 0.08, 0.92)
          : clampNumber(safeXNorm + safeWindX * i * 0.05, 0.08, 0.92);

      particles.push({
        id: `${impulseId}-summer-ripple-${i}`,
        kind: "ripple",
        originXNorm: rippleOrigin,
        dx: Math.round(safeWindX * (10 + i * 5) * 10) / 10,
        liftY: 0,
        endY: 0,
        size: Math.round((kind === "type" ? 28 : 38 + i * 10) * 10) / 10,
        startRotateDeg: 0,
        spinDeg: 0,
        delayMs: i * (kind === "send" ? 75 : 95),
        durationMs: kind === "type" ? 560 : 720 + i * 110,
        peakOpacity:
          Math.round((kind === "type" ? 0.44 : Math.max(0.46, 0.82 - i * 0.14)) * 100) / 100,
        color,
        lightColor,
      });
    }

    for (let i = 0; i < dropletCount; i += 1) {
      const r0 = hashSeed(seedBase, impulseId, i * 7 + 31);
      const r1 = hashSeed(seedBase, impulseId, i * 7 + 32);
      const r2 = hashSeed(seedBase, impulseId, i * 7 + 33);
      const r3 = hashSeed(seedBase, impulseId, i * 7 + 34);
      const r4 = hashSeed(seedBase, impulseId, i * 7 + 35);
      const fanFrac = dropletCount <= 1 ? 0 : (i / (dropletCount - 1)) * 2 - 1;
      const spreadDx = (fanFrac * 24 + (r0 - 0.5) * 12) * energy;
      const [color, lightColor] = SUMMER_DROPLET_COLORS[i % SUMMER_DROPLET_COLORS.length]!;

      particles.push({
        id: `${impulseId}-summer-droplet-${i}`,
        kind: "droplet",
        originXNorm: burstOriginForSlot(safeXNorm, kind, i, dropletCount, r1),
        dx: Math.round((spreadDx + windBias * lerpRange(r2, 0.7, 1.25)) * 10) / 10,
        liftY: Math.round(-lerpRange(r3, 14, 34) * energy * 10) / 10,
        endY: Math.round(lerpRange(r4, 4, 12) * energy * 10) / 10,
        size: Math.round(lerpRange(r0, 2.4, 4.4) * 10) / 10,
        startRotateDeg: 0,
        spinDeg: 0,
        delayMs: Math.round(i * 18 + r3 * 24),
        durationMs: Math.round(lerpRange(r4, 460, 720)),
        peakOpacity: Math.round(lerpRange(r0, 0.58, 0.92) * 100) / 100,
        color,
        lightColor,
      });
    }
    return particles;
  }

  // Autumn: swirling colorful 5-lobed maple leaves
  const count = kind === "type" ? 3 : kind === "send" ? 9 : 8;
  const energy = kind === "type" ? 0.48 : kind === "send" ? 1.18 : kind === "swipe" ? 1.1 : 1.0;
  const windBias = safeWindX * (kind === "swipe" ? 68 : kind === "send" ? 42 : 30);

  for (let i = 0; i < count; i += 1) {
    const r0 = hashSeed(seedBase, impulseId, i * 7 + 1);
    const r1 = hashSeed(seedBase, impulseId, i * 7 + 2);
    const r2 = hashSeed(seedBase, impulseId, i * 7 + 3);
    const r3 = hashSeed(seedBase, impulseId, i * 7 + 4);
    const r4 = hashSeed(seedBase, impulseId, i * 7 + 5);
    const fanFrac = count <= 1 ? 0 : (i / (count - 1)) * 2 - 1;
    const spreadDx = (fanFrac * 36 + (r0 - 0.5) * 18) * energy;
    const [color, lightColor] = AUTUMN_BURST_COLORS[i % AUTUMN_BURST_COLORS.length]!;
    const spinSign = safeWindX !== 0 ? (safeWindX > 0 ? 1 : -1) : i % 2 === 0 ? 1 : -1;

    particles.push({
      id: `${impulseId}-autumn-leaf-${i}`,
      kind: "maple-leaf",
      originXNorm: burstOriginForSlot(safeXNorm, kind, i, count, r1),
      dx: Math.round((spreadDx + windBias * lerpRange(r2, 0.78, 1.32)) * 10) / 10,
      liftY: Math.round(-lerpRange(r3, 24, 52) * energy * 10) / 10,
      endY: Math.round(lerpRange(r4, 4, 14) * energy * 10) / 10,
      size:
        Math.round(
          lerpRange(r0, kind === "type" ? 9.5 : 12.2, kind === "type" ? 12.5 : 16.4) * 10,
        ) / 10,
      startRotateDeg: Math.round(r1 * 360),
      spinDeg: Math.round(spinSign * lerpRange(r2, 180, 390)),
      delayMs: Math.round(i * (kind === "send" ? 18 : 16) + r3 * 36),
      durationMs: Math.round(
        lerpRange(r4, kind === "type" ? 560 : 780, kind === "type" ? 760 : 1180),
      ),
      peakOpacity:
        Math.round(
          lerpRange(r0, kind === "type" ? 0.68 : 0.86, kind === "type" ? 0.88 : 0.98) * 100,
        ) / 100,
      color,
      lightColor,
    });
  }
  return particles;
}
