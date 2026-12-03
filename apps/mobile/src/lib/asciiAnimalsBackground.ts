// Settings for the ASCII Animals background (github.com/Pawan-webdeveloper/Ascii-Animals-extension).
// Ranges and per-animal defaults mirror the upstream CONTROLS and ANIMALS tables in newtab.js.

export const ASCII_ANIMAL_IDS = [
  "butterflies",
  "koi",
  "jellyfish",
  "dragonflies",
  "frogs",
  "cranes",
  "crabs",
] as const;
export type AsciiAnimalId = (typeof ASCII_ANIMAL_IDS)[number];

const ANIMAL_TUNE_DEFAULTS: Readonly<
  Record<AsciiAnimalId, { readonly direction: number; readonly spread: number }>
> = {
  butterflies: { direction: 30, spread: 0.3 },
  koi: { direction: 0, spread: 0.9 },
  jellyfish: { direction: 0, spread: 0.12 },
  dragonflies: { direction: 60, spread: 0.55 },
  frogs: { direction: 0, spread: 1 },
  cranes: { direction: 315, spread: 0.12 },
  crabs: { direction: 90, spread: 1 },
};

export const ASCII_RANGES = {
  reach: { min: 80, max: 480, step: 10 },
  scare: { min: 0, max: 2, step: 0.05 },
  density: { min: 0.2, max: 2.5, step: 0.05 },
  speed: { min: 0.1, max: 3, step: 0.05 },
  direction: { min: 0, max: 359, step: 1 },
  spread: { min: 0, max: 1, step: 0.01 },
  sway: { min: 0, max: 1, step: 0.01 },
  size: { min: 0.5, max: 2.2, step: 0.05 },
  depth: { min: 0, max: 1, step: 0.01 },
  cell: { min: 6, max: 16, step: 1 },
  renderScale: { min: 0.5, max: 1, step: 0.05 },
} as const;

export const ASCII_MAX_FPS_OPTIONS = [15, 30, 60] as const;
export type AsciiMaxFps = (typeof ASCII_MAX_FPS_OPTIONS)[number];

export interface AsciiAnimalTune {
  readonly direction: number;
  readonly spread: number;
}

export interface AsciiAnimalsSettings {
  readonly enabled: boolean;
  readonly animal: AsciiAnimalId;
  /** Upstream "Random animal each new tab": a different animal on each app launch. */
  readonly random: boolean;
  readonly tapInteraction: boolean;
  readonly reach: number;
  readonly scare: number;
  readonly density: number;
  readonly speed: number;
  readonly sway: number;
  readonly size: number;
  readonly depth: number;
  readonly cell: number;
  readonly trails: boolean;
  readonly bokeh: boolean;
  readonly tune: Readonly<Record<AsciiAnimalId, AsciiAnimalTune>>;
  readonly maxFps: AsciiMaxFps;
  /** Fraction of the screen's pixel density the canvas renders at. */
  readonly renderScale: number;
}

// Upstream defaults, except the app-only pacing options which favour battery.
export const DEFAULT_ASCII_ANIMALS_SETTINGS: AsciiAnimalsSettings = {
  enabled: false,
  animal: "butterflies",
  random: false,
  tapInteraction: true,
  reach: 220,
  scare: 1,
  density: 1,
  speed: 1,
  sway: 0.5,
  size: 1,
  depth: 0.6,
  cell: 9,
  trails: true,
  bokeh: true,
  tune: ANIMAL_TUNE_DEFAULTS,
  maxFps: 30,
  renderScale: 0.75,
};

type RangeKey = keyof typeof ASCII_RANGES;

function clampRange(value: unknown, key: RangeKey, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const { min, max } = ASCII_RANGES[key];
  return Math.min(max, Math.max(min, value));
}

function isAnimalId(value: unknown): value is AsciiAnimalId {
  return typeof value === "string" && (ASCII_ANIMAL_IDS as readonly string[]).includes(value);
}

export function normalizeAsciiAnimalsSettings(raw: unknown): AsciiAnimalsSettings {
  const d = DEFAULT_ASCII_ANIMALS_SETTINGS;
  if (!raw || typeof raw !== "object") return d;
  const r = raw as Record<string, unknown>;
  const bool = (key: keyof AsciiAnimalsSettings, fallback: boolean) =>
    typeof r[key] === "boolean" ? (r[key] as boolean) : fallback;
  const rawTune = r.tune && typeof r.tune === "object" ? (r.tune as Record<string, unknown>) : {};
  const tune = Object.fromEntries(
    ASCII_ANIMAL_IDS.map((id) => {
      const t =
        rawTune[id] && typeof rawTune[id] === "object"
          ? (rawTune[id] as Record<string, unknown>)
          : {};
      const fallback = ANIMAL_TUNE_DEFAULTS[id];
      return [
        id,
        {
          direction: clampRange(t.direction, "direction", fallback.direction),
          spread: clampRange(t.spread, "spread", fallback.spread),
        },
      ];
    }),
  ) as Record<AsciiAnimalId, AsciiAnimalTune>;
  return {
    enabled: bool("enabled", d.enabled),
    animal: isAnimalId(r.animal) ? r.animal : d.animal,
    random: bool("random", d.random),
    tapInteraction: bool("tapInteraction", d.tapInteraction),
    reach: clampRange(r.reach, "reach", d.reach),
    scare: clampRange(r.scare, "scare", d.scare),
    density: clampRange(r.density, "density", d.density),
    speed: clampRange(r.speed, "speed", d.speed),
    sway: clampRange(r.sway, "sway", d.sway),
    size: clampRange(r.size, "size", d.size),
    depth: clampRange(r.depth, "depth", d.depth),
    cell: Math.round(clampRange(r.cell, "cell", d.cell)),
    trails: bool("trails", d.trails),
    bokeh: bool("bokeh", d.bokeh),
    tune,
    maxFps: (ASCII_MAX_FPS_OPTIONS as readonly unknown[]).includes(r.maxFps)
      ? (r.maxFps as AsciiMaxFps)
      : d.maxFps,
    renderScale: clampRange(r.renderScale, "renderScale", d.renderScale),
  };
}

/** The upstream page's own settings object (its chrome.storage value). */
export function toAsciiPageSettings(settings: AsciiAnimalsSettings) {
  return {
    animal: settings.animal,
    name: "",
    clock24: false,
    shortcuts: false,
    density: settings.density,
    speed: settings.speed,
    size: settings.size,
    depth: settings.depth,
    sway: settings.sway,
    cell: settings.cell,
    trails: settings.trails,
    bokeh: settings.bokeh,
    random: settings.random,
    reach: settings.reach,
    scare: settings.scare,
    tune: settings.tune,
  };
}

export function toAsciiHostOptions(settings: AsciiAnimalsSettings, paused: boolean) {
  return { maxFps: settings.maxFps, renderScale: settings.renderScale, paused };
}
