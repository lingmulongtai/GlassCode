export type GlassSurfaceGroup = "containers" | "header" | "navigation" | "controls";

export const GLASS_SURFACE_GROUPS: readonly GlassSurfaceGroup[] = [
  "containers",
  "header",
  "navigation",
  "controls",
];

export type GlassParameter =
  | "frost"
  | "bend"
  | "dispersion"
  | "rim"
  | "shine"
  | "saturation"
  | "tint"
  | "reach";

export const GLASS_PARAMETERS: readonly GlassParameter[] = [
  "frost",
  "bend",
  "dispersion",
  "rim",
  "shine",
  "saturation",
  "tint",
  "reach",
];

export const GLASS_PARAMETER_RANGES: Readonly<
  Record<GlassParameter, { readonly min: number; readonly max: number; readonly step: number }>
> = {
  frost: { min: 0, max: 40, step: 1 },
  bend: { min: 0, max: 2, step: 0.05 },
  dispersion: { min: 0, max: 1, step: 0.05 },
  rim: { min: 0, max: 1, step: 0.02 },
  shine: { min: 0, max: 1, step: 0.02 },
  saturation: { min: 0, max: 2, step: 0.05 },
  tint: { min: 0, max: 1, step: 0.02 },
  reach: { min: 0.25, max: 2, step: 0.05 },
};

export const HEADER_CORNER_RADIUS = { default: 33, min: 0, max: 40 } as const;

export type GlassMaterialPreset = "regular" | "clear";

export const GLASS_CLARITY = {
  default: 0,
  min: 0,
  max: 1,
  step: 0.05,
} as const;

export function normalizeGlassClarity(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return GLASS_CLARITY.default;
  }
  const clamped = Math.min(GLASS_CLARITY.max, Math.max(GLASS_CLARITY.min, value));
  return Math.round(clamped * 100) / 100;
}

export function glassClarityToMaterialPreset(clarity: number): GlassMaterialPreset {
  return normalizeGlassClarity(clarity) >= 0.5 ? "clear" : "regular";
}

export const APP_ANIMATION_SPEED = {
  default: 1,
  min: 0.25,
  max: 3,
  step: 0.25,
} as const;

export function normalizeAppAnimationSpeed(value: unknown): number {
  "worklet";
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return APP_ANIMATION_SPEED.default;
  }
  return Math.min(APP_ANIMATION_SPEED.max, Math.max(APP_ANIMATION_SPEED.min, value));
}

export function scaleAnimationDuration(baseMs: number, speed: number): number {
  "worklet";
  const normalized = normalizeAppAnimationSpeed(speed);
  return Math.max(16, Math.round(baseMs / normalized));
}

export interface SpringMotionConfigLike {
  readonly stiffness?: number;
  readonly damping?: number;
  readonly mass?: number;
  readonly dampingRatio?: number;
  readonly duration?: number;
}

/**
 * Time-scales a spring configuration by `speed` while preserving damping ratio and overshoot shape:
 * stiffness scales as s^2, damping scales as s, and duration-based springs scale as 1/s.
 */
export function scaleSpringConfig<T extends SpringMotionConfigLike>(config: T, speed: number): T {
  "worklet";
  const normalized = normalizeAppAnimationSpeed(speed);
  if (Math.abs(normalized - 1) < 0.001) return config;
  const overrides: { duration?: number; stiffness?: number; damping?: number } = {};
  if (typeof config.duration === "number" && Number.isFinite(config.duration)) {
    overrides.duration = Math.max(50, Math.round(config.duration / normalized));
  } else {
    if (typeof config.stiffness === "number" && Number.isFinite(config.stiffness)) {
      overrides.stiffness = config.stiffness * normalized * normalized;
    }
    if (typeof config.damping === "number" && Number.isFinite(config.damping)) {
      overrides.damping = config.damping * normalized;
    }
  }
  return { ...config, ...overrides };
}

export interface GlassTuning {
  readonly frost?: number | null;
  readonly bend?: number | null;
  readonly dispersion?: number | null;
  readonly rim?: number | null;
  readonly shine?: number | null;
  readonly saturation?: number | null;
  readonly tint?: number | null;
  readonly reach?: number | null;
}

export interface GlassDeveloperSettings {
  readonly animationSpeed: number;
  readonly containers: GlassTuning;
  readonly header: GlassTuning;
  readonly navigation: GlassTuning;
  readonly controls: GlassTuning;
}

/** All groups default to unmodified QuartzCore Liquid Glass recipes. */
export const DEFAULT_GLASS_DEVELOPER_SETTINGS: GlassDeveloperSettings = {
  animationSpeed: APP_ANIMATION_SPEED.default,
  containers: {},
  header: {},
  navigation: {},
  controls: {},
};

function isLegacyDefaultContainersTuning(tuning: GlassTuning): boolean {
  const keys = Object.keys(tuning);
  return (
    keys.length === 7 &&
    tuning.frost === 8 &&
    tuning.bend === 0.7 &&
    tuning.dispersion === 0.3 &&
    tuning.shine === 0.15 &&
    tuning.saturation === 1.4 &&
    tuning.tint === 0.2 &&
    tuning.reach === 1
  );
}

export function defaultGlassParameterValue(
  group: GlassSurfaceGroup,
  parameter: GlassParameter,
): number {
  switch (parameter) {
    case "frost":
      if (group === "header") return 0;
      if (group === "navigation") return 3;
      if (group === "controls") return 5;
      return 16;
    case "bend":
    case "reach":
      return 1;
    case "dispersion":
      return 0.4;
    case "rim":
      return group === "header" ? 0.13 : 0.18;
    case "shine":
      return group === "header" ? 0 : 0.14;
    case "saturation":
      return group === "header" ? 1 : 1.12;
    case "tint":
      if (group === "header") return 0;
      if (group === "containers") return 0.74;
      return 0.15;
  }
}

export function normalizeGlassTuning(raw: unknown): GlassTuning {
  if (typeof raw !== "object" || raw === null) return {};
  const record = raw as Record<string, unknown>;
  const result: Record<string, number> = {};
  for (const param of GLASS_PARAMETERS) {
    const value = record[param];
    if (typeof value === "number" && Number.isFinite(value)) {
      const range = GLASS_PARAMETER_RANGES[param];
      result[param] = Math.min(range.max, Math.max(range.min, value));
    }
  }
  return result as GlassTuning;
}

export function normalizeGlassDeveloperSettings(raw: unknown): GlassDeveloperSettings {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_GLASS_DEVELOPER_SETTINGS;
  }
  const record = raw as Record<string, unknown>;
  const containers = normalizeGlassTuning(record.containers);
  return {
    animationSpeed: normalizeAppAnimationSpeed(record.animationSpeed),
    // Migrate older saved builds that persisted the legacy blurry containers preset.
    containers: isLegacyDefaultContainersTuning(containers) ? {} : containers,
    header: normalizeGlassTuning(record.header),
    navigation: normalizeGlassTuning(record.navigation),
    controls: normalizeGlassTuning(record.controls),
  };
}

export function withGlassParameter(
  settings: GlassDeveloperSettings,
  group: GlassSurfaceGroup,
  parameter: GlassParameter,
  value: number | null,
): GlassDeveloperSettings {
  const currentGroup = settings[group];
  const range = GLASS_PARAMETER_RANGES[parameter];
  const nextGroup: GlassTuning = {
    ...currentGroup,
    [parameter]:
      value === null || !Number.isFinite(value)
        ? undefined
        : Math.min(range.max, Math.max(range.min, value)),
  };
  return {
    ...settings,
    [group]: normalizeGlassTuning(nextGroup),
  };
}

export function resetGlassGroup(
  settings: GlassDeveloperSettings,
  group: GlassSurfaceGroup,
): GlassDeveloperSettings {
  return {
    ...settings,
    [group]: DEFAULT_GLASS_DEVELOPER_SETTINGS[group],
  };
}
