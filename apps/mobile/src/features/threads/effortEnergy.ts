export const EFFORT_PALETTE = {
  calmBlue: "#6E9BFF",
  indigo: "#8B7BFF",
  violet: "#B56BFF",
  magenta: "#FF6BD6",
  warmGold: "#FFB454",
  fastYellow: "#FFD54A",
  fastOrange: "#FF9F43",
} as const;

export const EFFORT_SPARK_POOL_SIZE = 14;
export const EFFORT_MAX_ALL_TICK_STOPS = 5;
export const EFFORT_COMPACT_FONT_SCALE_THRESHOLD = 1.15;

const EFFORT_COLOR_STOPS: ReadonlyArray<{
  readonly t: number;
  readonly hex: string;
  readonly rgb: readonly [number, number, number];
}> = [
  { t: 0, hex: EFFORT_PALETTE.calmBlue, rgb: [0x6e, 0x9b, 0xff] },
  { t: 0.5, hex: EFFORT_PALETTE.indigo, rgb: [0x8b, 0x7b, 0xff] },
  { t: 0.75, hex: EFFORT_PALETTE.violet, rgb: [0xb5, 0x6b, 0xff] },
  { t: 1, hex: EFFORT_PALETTE.magenta, rgb: [0xff, 0x6b, 0xd6] },
];

export type EffortGradientStop = {
  readonly offset: string;
  readonly color: string;
};

export type EffortSparkSpec = {
  readonly index: number;
  readonly angleRad: number;
  readonly distanceFactor: number;
  readonly size: number;
  readonly kind: "dot" | "star";
  readonly colorIndex: 0 | 1 | 2;
};

export type EffortRestingStar = {
  readonly xRatio: number;
  readonly yOffset: number;
  readonly size: number;
  readonly opacity: number;
};

export type EffortHapticKind = "selection" | "impact-medium" | "impact-heavy";
export type OptionPillEffectKind = "ultracode" | "fast" | "default";

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function toHexByte(value: number): string {
  return Math.min(255, Math.max(0, Math.round(value)))
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
}

export function resolveEffortRatio(
  activeIndex: number,
  stopCount: number,
  ultrathinkPromptControlled: boolean,
): number {
  if (ultrathinkPromptControlled) return 1;
  if (stopCount <= 1 || !Number.isFinite(activeIndex)) return 0;
  return clamp01(activeIndex / (stopCount - 1));
}

export function interpolateEffortColor(t: number): string {
  const clamped = clamp01(t);
  for (let index = 0; index < EFFORT_COLOR_STOPS.length - 1; index += 1) {
    const start = EFFORT_COLOR_STOPS[index]!;
    const end = EFFORT_COLOR_STOPS[index + 1]!;
    if (clamped <= end.t) {
      const span = end.t - start.t;
      const local = span > 0 ? (clamped - start.t) / span : 0;
      const r = start.rgb[0] + (end.rgb[0] - start.rgb[0]) * local;
      const g = start.rgb[1] + (end.rgb[1] - start.rgb[1]) * local;
      const b = start.rgb[2] + (end.rgb[2] - start.rgb[2]) * local;
      return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
    }
  }
  return EFFORT_PALETTE.magenta;
}

export function resolveEffortTrackGradient(t: number): ReadonlyArray<EffortGradientStop> {
  const clamped = clamp01(t);
  if (clamped <= 0) {
    return [
      { offset: "0%", color: EFFORT_PALETTE.calmBlue },
      { offset: "100%", color: EFFORT_PALETTE.calmBlue },
    ];
  }
  if (clamped >= 1) {
    return [
      { offset: "0%", color: EFFORT_PALETTE.calmBlue },
      { offset: "42%", color: EFFORT_PALETTE.indigo },
      { offset: "66%", color: EFFORT_PALETTE.violet },
      { offset: "86%", color: EFFORT_PALETTE.magenta },
      { offset: "100%", color: EFFORT_PALETTE.warmGold },
    ];
  }
  const stops: EffortGradientStop[] = [{ offset: "0%", color: EFFORT_PALETTE.calmBlue }];
  for (const milestone of EFFORT_COLOR_STOPS) {
    if (milestone.t > 0 && milestone.t < clamped) {
      stops.push({
        offset: `${Math.round((milestone.t / clamped) * 100)}%`,
        color: milestone.hex,
      });
    }
  }
  stops.push({ offset: "100%", color: interpolateEffortColor(clamped) });
  return stops;
}

export function resolveEffortTrackHeight(t: number): number {
  return 6 + clamp01(t) * 4;
}

export function resolveEffortGlow(t: number): {
  readonly opacity: number;
  readonly radius: number;
} {
  const clamped = clamp01(t);
  return {
    opacity: clamped * 0.75,
    radius: 14 + clamped * 16,
  };
}

export function resolveEffortSparkCount(t: number): number {
  return Math.min(EFFORT_SPARK_POOL_SIZE, Math.max(4, Math.round(4 + clamp01(t) * 10)));
}

export function resolveEffortBurstConfig(
  t: number,
  isTopStop: boolean,
): {
  readonly count: number;
  readonly reach: number;
  readonly durationMs: number;
  readonly ringRadius: number;
} {
  const clamped = clamp01(t);
  if (isTopStop) {
    return {
      count: EFFORT_SPARK_POOL_SIZE,
      reach: 52,
      durationMs: 750,
      ringRadius: 42,
    };
  }
  return {
    count: resolveEffortSparkCount(clamped),
    reach: Math.round(24 + clamped * 16),
    durationMs: 550,
    ringRadius: Math.round(20 + clamped * 14),
  };
}

// Golden-angle spacing spreads any prefix (4..14) evenly across all quadrants.
const GOLDEN_ANGLE_RAD = 2.399963229728653;

export const EFFORT_SPARK_POOL: ReadonlyArray<EffortSparkSpec> = Array.from(
  { length: EFFORT_SPARK_POOL_SIZE },
  (_, index) => ({
    index,
    angleRad: (index * GOLDEN_ANGLE_RAD + 0.35) % (Math.PI * 2),
    distanceFactor: 0.58 + ((index * 7) % 11) * 0.042,
    size: index % 2 === 0 ? 4.8 + (index % 3) * 0.6 : 3.2 + (index % 3) * 0.5,
    kind: index % 2 === 0 ? "star" : "dot",
    colorIndex: (index % 3) as 0 | 1 | 2,
  }),
);

export const EFFORT_RESTING_STARS: ReadonlyArray<EffortRestingStar> = [
  { xRatio: 0.16, yOffset: -2, size: 5, opacity: 0.8 },
  { xRatio: 0.34, yOffset: 1.5, size: 6, opacity: 0.9 },
  { xRatio: 0.53, yOffset: -1.5, size: 5.5, opacity: 0.85 },
  { xRatio: 0.72, yOffset: 1.8, size: 6.5, opacity: 0.95 },
  { xRatio: 0.87, yOffset: -0.8, size: 5, opacity: 0.88 },
];

export function resolveEffortHaptic(input: {
  readonly nextRatio: number;
  readonly direction: "up" | "down" | "same";
}): EffortHapticKind {
  if (input.direction === "down") {
    return "selection";
  }
  const clamped = clamp01(input.nextRatio);
  if (clamped >= 1) {
    return "impact-heavy";
  }
  if (clamped >= 0.5) {
    return "impact-medium";
  }
  return "selection";
}

export function resolveVisibleTickIndices(
  stopCount: number,
  fontScale: number,
): ReadonlyArray<number> {
  if (stopCount <= 0) return [];
  if (stopCount === 1) return [0];
  if (stopCount > EFFORT_MAX_ALL_TICK_STOPS || fontScale > EFFORT_COMPACT_FONT_SCALE_THRESHOLD) {
    return [0, stopCount - 1];
  }
  return Array.from({ length: stopCount }, (_, index) => index);
}

export function resolveTickStopX(
  index: number,
  stopCount: number,
  barWidth: number,
  thumbSize: number,
): number {
  const radius = thumbSize / 2;
  const innerWidth = Math.max(0, barWidth - thumbSize);
  const ratio = stopCount > 1 ? clamp01(index / (stopCount - 1)) : 0;
  return radius + ratio * innerWidth;
}

export function classifyOptionPillEffect(descriptor: {
  readonly id: string;
  readonly label: string;
}): OptionPillEffectKind {
  const haystack = `${descriptor.id} ${descriptor.label}`.toLowerCase();
  if (haystack.includes("ultra")) {
    return "ultracode";
  }
  if (haystack.includes("fast") || haystack.includes("speed")) {
    return "fast";
  }
  return "default";
}
