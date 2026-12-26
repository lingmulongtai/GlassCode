import {
  getPromptControlledTraits,
  selectableProviderOptionChoices,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { getProviderOptionCurrentValue, isClaudeUltrathinkPrompt } from "@t3tools/shared/model";

import { normalizeCustomAccentHex } from "../../lib/liquidGlassTheme";

export const EFFORT_PALETTE = {
  calmBlue: "#6E9BFF",
  indigo: "#8B7BFF",
  violet: "#B56BFF",
  magenta: "#FF6BD6",
  warmGold: "#FFB454",
  fastYellow: "#FFD54A",
  fastOrange: "#FF9F43",
} as const;

/** Wrapped color loops (last equals first) for continuous native ring/fill shaders. */
export const ULTRACODE_RAINBOW_COLORS: ReadonlyArray<string> = [
  "#FF3B5C",
  "#FF8A1F",
  "#FFE033",
  "#2EE66B",
  "#18E0F0",
  "#3B82FF",
  "#9B5CFF",
  "#FF4FD8",
  "#FF3B5C",
];

export const FAST_ENERGY_COLORS: ReadonlyArray<string> = [
  "#E09A28",
  "#E88C24",
  "#F59E0B",
  "#FFD54A",
  "#FFF3B0",
  "#FFD54A",
  "#E69628",
  "#D98A22",
  "#E09A28",
];

export const TOP_EFFORT_ENERGY_COLORS: ReadonlyArray<string> = [
  EFFORT_PALETTE.calmBlue,
  EFFORT_PALETTE.indigo,
  EFFORT_PALETTE.violet,
  EFFORT_PALETTE.magenta,
  EFFORT_PALETTE.warmGold,
  EFFORT_PALETTE.magenta,
  EFFORT_PALETTE.indigo,
  EFFORT_PALETTE.calmBlue,
];

const EFFORT_LIGHT_LABEL_STOPS: ReadonlyArray<{
  readonly t: number;
  readonly rgb: readonly [number, number, number];
}> = [
  { t: 0, rgb: [0x1d, 0x4e, 0xd8] },
  { t: 0.5, rgb: [0x4f, 0x46, 0xe5] },
  { t: 0.75, rgb: [0x7c, 0x3a, 0xed] },
  { t: 1, rgb: [0xa2, 0x1c, 0xaf] },
];

export const EFFORT_SPARK_POOL_SIZE = 14;
export const EFFORT_MAX_ALL_TICK_STOPS = 5;
export const EFFORT_COMPACT_FONT_SCALE_THRESHOLD = 1.15;

export type EffortColorStops = readonly [string, string, string, string];

export const DEFAULT_EFFORT_COLOR_STOPS: EffortColorStops = [
  EFFORT_PALETTE.calmBlue,
  EFFORT_PALETTE.indigo,
  EFFORT_PALETTE.violet,
  EFFORT_PALETTE.magenta,
];

export type EffortColorPresetId = "glasscode" | "ocean" | "sunset" | "aurora" | "ember" | "mono";

export interface EffortColorPreset {
  readonly id: EffortColorPresetId;
  readonly stops: EffortColorStops;
}

export const EFFORT_COLOR_PRESETS: ReadonlyArray<EffortColorPreset> = [
  { id: "glasscode", stops: DEFAULT_EFFORT_COLOR_STOPS },
  { id: "ocean", stops: ["#38BDF8", "#22D3EE", "#2DD4BF", "#34D399"] },
  { id: "sunset", stops: ["#FBBF24", "#FB923C", "#F87171", "#F472B6"] },
  { id: "aurora", stops: ["#34D399", "#22D3EE", "#818CF8", "#E879F9"] },
  { id: "ember", stops: ["#F59E0B", "#F97316", "#EF4444", "#DC2626"] },
  { id: "mono", stops: ["#94A3B8", "#CBD5E1", "#E2E8F0", "#FFFFFF"] },
];

const EFFORT_STOP_POSITIONS = [0, 0.5, 0.75, 1] as const;

export function normalizeEffortColorStops(value: unknown): EffortColorStops | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const s0 = normalizeCustomAccentHex(value[0]);
  const s1 = normalizeCustomAccentHex(value[1]);
  const s2 = normalizeCustomAccentHex(value[2]);
  const s3 = normalizeCustomAccentHex(value[3]);
  if (!s0 || !s1 || !s2 || !s3) return null;
  return [s0, s1, s2, s3];
}

export function sameEffortColorStops(a: EffortColorStops, b: EffortColorStops): boolean {
  return (
    a[0].toUpperCase() === b[0].toUpperCase() &&
    a[1].toUpperCase() === b[1].toUpperCase() &&
    a[2].toUpperCase() === b[2].toUpperCase() &&
    a[3].toUpperCase() === b[3].toUpperCase()
  );
}

export function isDefaultEffortColorStops(stops: EffortColorStops | null | undefined): boolean {
  return stops == null || sameEffortColorStops(stops, DEFAULT_EFFORT_COLOR_STOPS);
}

export function resolveTopEffortEnergyColors(stops?: EffortColorStops): ReadonlyArray<string> {
  if (isDefaultEffortColorStops(stops)) {
    return TOP_EFFORT_ENERGY_COLORS;
  }
  const [s0, s1, s2, s3] = stops!;
  return [s0, s1, s2, s3, s2, s1, s0];
}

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

function parseHexRgb(hex: string): readonly [number, number, number] {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!match) return [0, 0, 0];
  return [
    Number.parseInt(match[1]!, 16),
    Number.parseInt(match[2]!, 16),
    Number.parseInt(match[3]!, 16),
  ];
}

function darkenHex(hex: string, amount: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const scale = 1 - clamp01(amount);
  return `#${toHexByte(r * scale)}${toHexByte(g * scale)}${toHexByte(b * scale)}`;
}

export function interpolateEffortColor(t: number, stops?: EffortColorStops): string {
  if (isDefaultEffortColorStops(stops)) {
    return interpolateStops(EFFORT_COLOR_STOPS, t);
  }
  const resolvedStops = EFFORT_STOP_POSITIONS.map((position, index) => ({
    t: position,
    rgb: parseHexRgb(stops![index]!),
  }));
  return interpolateStops(resolvedStops, t);
}

export function resolveEffortTrackGradient(
  t: number,
  stops?: EffortColorStops,
): ReadonlyArray<EffortGradientStop> {
  const clamped = clamp01(t);
  const isDefault = isDefaultEffortColorStops(stops);
  const activeStops = isDefault ? DEFAULT_EFFORT_COLOR_STOPS : stops!;
  if (clamped <= 0) {
    return [
      { offset: "0%", color: activeStops[0] },
      { offset: "100%", color: activeStops[0] },
    ];
  }
  if (clamped >= 1) {
    if (isDefault) {
      return [
        { offset: "0%", color: EFFORT_PALETTE.calmBlue },
        { offset: "42%", color: EFFORT_PALETTE.indigo },
        { offset: "66%", color: EFFORT_PALETTE.violet },
        { offset: "86%", color: EFFORT_PALETTE.magenta },
        { offset: "100%", color: EFFORT_PALETTE.warmGold },
      ];
    }
    return [
      { offset: "0%", color: activeStops[0] },
      { offset: "50%", color: activeStops[1] },
      { offset: "75%", color: activeStops[2] },
      { offset: "100%", color: activeStops[3] },
    ];
  }
  const gradientStops: EffortGradientStop[] = [{ offset: "0%", color: activeStops[0] }];
  for (let index = 1; index < EFFORT_STOP_POSITIONS.length; index += 1) {
    const position = EFFORT_STOP_POSITIONS[index]!;
    if (position < clamped) {
      gradientStops.push({
        offset: `${Math.round((position / clamped) * 100)}%`,
        color: activeStops[index]!,
      });
    }
  }
  gradientStops.push({ offset: "100%", color: interpolateEffortColor(clamped, stops) });
  return gradientStops;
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

function interpolateStops(
  stops: ReadonlyArray<{ readonly t: number; readonly rgb: readonly [number, number, number] }>,
  t: number,
): string {
  const clamped = clamp01(t);
  for (let index = 0; index < stops.length - 1; index += 1) {
    const start = stops[index]!;
    const end = stops[index + 1]!;
    if (clamped <= end.t) {
      const span = end.t - start.t;
      const local = span > 0 ? (clamped - start.t) / span : 0;
      const r = start.rgb[0] + (end.rgb[0] - start.rgb[0]) * local;
      const g = start.rgb[1] + (end.rgb[1] - start.rgb[1]) * local;
      const b = start.rgb[2] + (end.rgb[2] - start.rgb[2]) * local;
      return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
    }
  }
  const last = stops[stops.length - 1]!;
  return `#${toHexByte(last.rgb[0])}${toHexByte(last.rgb[1])}${toHexByte(last.rgb[2])}`;
}

function hexWithAlpha(hex: string, alpha: number): string {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!match) return hex;
  const r = Number.parseInt(match[1]!, 16);
  const g = Number.parseInt(match[2]!, 16);
  const b = Number.parseInt(match[3]!, 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveEffortLabelColor(
  t: number,
  isDark: boolean,
  stops?: EffortColorStops,
): string {
  if (isDark) return interpolateEffortColor(t, stops);
  if (isDefaultEffortColorStops(stops)) return interpolateStops(EFFORT_LIGHT_LABEL_STOPS, t);
  return darkenHex(interpolateEffortColor(t, stops), 0.4);
}

export const VOICE_LIQUID_GLOW_COLORS: ReadonlyArray<string> = [
  "#FF7A45",
  "#FF4FD8",
  "#8B5CFF",
  "#22D3EE",
  "#FF7A45",
];

/** Perceptual voice amplitude (0..1) from the latest waveform samples; safe inside Reanimated worklets. */
export function computeVoiceGlowLevel(levels: ReadonlyArray<number>): number {
  "worklet";
  const count = levels.length;
  if (count === 0) return 0;
  const sampleCount = count < 6 ? count : 6;
  const start = count - sampleCount;
  let sum = 0;
  let peak = 0;
  for (let index = start; index < count; index += 1) {
    const raw = levels[index] ?? 0;
    const clamped = raw < 0 ? 0 : raw > 1 ? 1 : raw;
    sum += clamped;
    if (clamped > peak) peak = clamped;
  }
  const combined = (sum / sampleCount) * 0.55 + peak * 0.45;
  return combined <= 0 ? 0 : combined >= 1 ? 1 : combined ** 0.65;
}

export type ComposerEnergyKind = "ultracode" | "fast" | "top-effort" | "effort";

export type ComposerEnergySpec = {
  readonly kind: ComposerEnergyKind;
  readonly colors: ReadonlyArray<string>;
  readonly variant: "ring" | "ring-fill" | null;
  readonly flowMode: "perimeter" | "horizontal";
  readonly auraPadding: number;
  readonly dotStrength: number;
  readonly periodMs: number;
  readonly stroke: number;
  readonly glow: number;
  readonly fillAlpha: number;
  readonly borderColor: string | null;
  readonly labelColor: string;
  readonly running: boolean;
};

export function resolveEffortAuraColors(
  t: number,
  stops?: EffortColorStops,
): ReadonlyArray<string> {
  const activeStops = stops ?? DEFAULT_EFFORT_COLOR_STOPS;
  const ratio = clamp01(t);
  if (ratio <= 0.15) {
    return [activeStops[0], interpolateEffortColor(0.32, activeStops), activeStops[1]];
  }
  if (ratio <= 0.65) {
    return [
      activeStops[0],
      activeStops[1],
      interpolateEffortColor(Math.max(0.55, ratio), activeStops),
      activeStops[2],
    ];
  }
  return [
    activeStops[0],
    activeStops[1],
    activeStops[2],
    interpolateEffortColor(ratio, activeStops),
  ];
}

export const COMPOSER_ENERGY_REVEAL_BURST_MS = 2800;

export function resolveComposerEnergyMotionActive(input: {
  readonly visible: boolean;
  readonly reducedMotion: boolean;
  readonly editorFocused: boolean;
  readonly voiceRecording: boolean;
  readonly activeTurn: boolean;
  readonly revealBurstActive: boolean;
}): boolean {
  if (!input.visible || input.reducedMotion) return false;
  if (input.voiceRecording || input.revealBurstActive) return true;
  // Keep energy glow static while typing so 31fps Choreographer ticks do not contend with
  // keyboard input or invalidate Android Liquid Glass backdrops every frame.
  if (input.editorFocused) return false;
  return input.activeTurn;
}

export function resolveComposerEnergyBurstKey(input: {
  readonly effortRatio: number;
  readonly hasEffort: boolean;
  readonly isTopStop: boolean;
  readonly ultracode: boolean;
  readonly fast: boolean;
  readonly provider?: string | null;
  readonly model?: string | null;
}): string {
  return [
    input.provider ?? "",
    input.model ?? "",
    input.ultracode ? "1" : "0",
    input.fast ? "1" : "0",
    input.isTopStop ? "1" : "0",
    input.hasEffort ? "1" : "0",
    Math.round(clamp01(input.effortRatio) * 100),
  ].join(":");
}

export function resolveComposerEnergy(input: {
  readonly effortRatio: number;
  readonly hasEffort: boolean;
  readonly isTopStop: boolean;
  readonly ultracode: boolean;
  readonly fast: boolean;
  readonly enabled?: boolean;
  readonly effortColors?: EffortColorStops;
  readonly isDark?: boolean;
  readonly active?: boolean;
}): ComposerEnergySpec | null {
  if (input.enabled === false) {
    return null;
  }
  const isDark = input.isDark ?? true;
  const active = input.active ?? true;

  if (input.ultracode) {
    return {
      kind: "ultracode",
      colors: ULTRACODE_RAINBOW_COLORS,
      variant: "ring-fill",
      flowMode: "perimeter",
      auraPadding: 26,
      dotStrength: 1,
      periodMs: input.fast ? 1900 : 3200,
      stroke: 2,
      glow: 10,
      fillAlpha: isDark ? 0.08 : 0.06,
      borderColor: null,
      labelColor: isDark ? "#F0ABFC" : "#7E22CE",
      running: active,
    };
  }

  if (input.fast) {
    return {
      kind: "fast",
      colors: FAST_ENERGY_COLORS,
      variant: "ring",
      flowMode: "perimeter",
      auraPadding: 24,
      dotStrength: 0.88,
      periodMs: 2600,
      stroke: 1.75,
      glow: 6.5,
      fillAlpha: 0,
      borderColor: null,
      labelColor: isDark ? EFFORT_PALETTE.fastYellow : "#B45309",
      running: active,
    };
  }

  if (input.isTopStop && input.hasEffort) {
    return {
      kind: "top-effort",
      colors: resolveTopEffortEnergyColors(input.effortColors),
      variant: "ring",
      flowMode: "perimeter",
      auraPadding: 24,
      dotStrength: 0.92,
      periodMs: 5000,
      stroke: 1.75,
      glow: 6.5,
      fillAlpha: 0,
      borderColor: null,
      labelColor: resolveEffortLabelColor(1, isDark, input.effortColors),
      running: active,
    };
  }

  if (input.hasEffort) {
    const ratio = clamp01(input.effortRatio);
    return {
      kind: "effort",
      colors: resolveEffortAuraColors(ratio, input.effortColors),
      variant: "ring",
      flowMode: "horizontal",
      auraPadding: Math.round(18 + ratio * 5),
      dotStrength: Number((0.48 + ratio * 0.38).toFixed(2)),
      periodMs: 0,
      stroke: Number((1.45 + ratio * 0.25).toFixed(2)),
      glow: Number((3.5 + ratio * 3).toFixed(2)),
      fillAlpha: 0,
      borderColor: hexWithAlpha(interpolateEffortColor(ratio, input.effortColors), 0.55),
      labelColor: resolveEffortLabelColor(ratio, isDark, input.effortColors),
      running: false,
    };
  }

  return null;
}

export function resolveComposerEnergyState(input: {
  readonly descriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly prompt: string;
  readonly selection?: ModelSelection | null;
  readonly reportedSelection?: ModelSelection | null;
}): {
  readonly effortRatio: number;
  readonly hasEffort: boolean;
  readonly isTopStop: boolean;
  readonly ultracode: boolean;
  readonly fast: boolean;
} {
  const promptTraits = getPromptControlledTraits(input.descriptors, input.prompt);
  const primary = promptTraits.primarySelectDescriptor;
  const choices = primary ? selectableProviderOptionChoices(primary) : [];
  const hasEffort = primary !== null && choices.length >= 2;

  let activeIndex = 0;
  if (hasEffort && primary) {
    const currentValue = getProviderOptionCurrentValue(
      primary,
      input.selection,
      input.reportedSelection,
    );
    const matched = choices.findIndex((choice) => choice.id === currentValue);
    if (matched >= 0) {
      activeIndex = matched;
    } else {
      const defaultIndex = choices.findIndex((choice) => choice.isDefault);
      activeIndex = defaultIndex >= 0 ? defaultIndex : 0;
    }
  }

  const ultrathinkActive =
    hasEffort &&
    (promptTraits.ultrathinkPromptControlled || isClaudeUltrathinkPrompt(input.prompt));
  const effortRatio = hasEffort
    ? resolveEffortRatio(activeIndex, choices.length, ultrathinkActive)
    : 0;
  const isTopStop = hasEffort && (ultrathinkActive || effortRatio >= 1);

  let ultracode = false;
  let fast = false;
  for (const descriptor of input.descriptors) {
    if (descriptor.type !== "boolean") continue;
    const currentValue = getProviderOptionCurrentValue(
      descriptor,
      input.selection,
      input.reportedSelection,
    );
    if (currentValue !== true) continue;
    const effect = classifyOptionPillEffect(descriptor);
    if (effect === "ultracode") ultracode = true;
    else if (effect === "fast") fast = true;
  }

  return { effortRatio, hasEffort, isTopStop, ultracode, fast };
}
