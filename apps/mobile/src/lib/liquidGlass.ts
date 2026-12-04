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

export const APP_ANIMATION_SPEED = {
  default: 1,
  min: 0.25,
  max: 3,
  step: 0.25,
} as const;

export function normalizeAppAnimationSpeed(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return APP_ANIMATION_SPEED.default;
  }
  return Math.min(APP_ANIMATION_SPEED.max, Math.max(APP_ANIMATION_SPEED.min, value));
}

export function scaleAnimationDuration(baseMs: number, speed: number): number {
  const normalized = normalizeAppAnimationSpeed(speed);
  return Math.max(16, Math.round(baseMs / normalized));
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

/** Default Android Liquid Glass overrides (empty so each surface uses its calibrated material). */
export const DEFAULT_GLASS_DEVELOPER_SETTINGS: GlassDeveloperSettings = {
  animationSpeed: APP_ANIMATION_SPEED.default,
  containers: {},
  header: {},
  navigation: {},
  controls: {},
};

export function defaultGlassParameterValue(
  group: GlassSurfaceGroup,
  parameter: GlassParameter,
): number {
  switch (parameter) {
    case "frost":
      if (group === "header") return 0;
      if (group === "navigation") return 3;
      if (group === "controls") return 3;
      return 20;
    case "bend":
    case "reach":
      return 1;
    case "dispersion":
      if (group === "header") return 0.48;
      if (group === "navigation") return 0.45;
      if (group === "controls") return 0.42;
      return 0.4;
    case "rim":
      if (group === "header" || group === "navigation" || group === "controls") return 0.16;
      return 0.2;
    case "shine":
      if (group === "header") return 0.06;
      if (group === "navigation") return 0.16;
      if (group === "controls") return 0.14;
      return 0.14;
    case "saturation":
      if (group === "header") return 1.08;
      if (group === "navigation") return 1.15;
      return 1.12;
    case "tint":
      if (group === "header") return 0;
      if (group === "navigation") return 0.46;
      if (group === "controls") return 0.52;
      return 0.36;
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

function isLegacyDefaultContainersTuning(tuning: GlassTuning): boolean {
  return (
    tuning.frost === 8 &&
    tuning.bend === 0.7 &&
    tuning.dispersion === 0.3 &&
    tuning.shine === 0.15 &&
    tuning.saturation === 1.4 &&
    tuning.tint === 0.2 &&
    tuning.reach === 1 &&
    tuning.rim === undefined
  );
}

export function normalizeGlassDeveloperSettings(raw: unknown): GlassDeveloperSettings {
  if (typeof raw !== "object" || raw === null) {
    return DEFAULT_GLASS_DEVELOPER_SETTINGS;
  }
  const record = raw as Record<string, unknown>;
  const containers =
    record.containers === undefined
      ? DEFAULT_GLASS_DEVELOPER_SETTINGS.containers
      : normalizeGlassTuning(record.containers);
  return {
    animationSpeed: normalizeAppAnimationSpeed(record.animationSpeed),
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
