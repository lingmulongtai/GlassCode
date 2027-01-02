export type GlassPowerMode = "auto" | "full" | "static";

export function isGlassPowerMode(value: unknown): value is GlassPowerMode {
  return value === "auto" || value === "full" || value === "static";
}

export function normalizeGlassPowerMode(value: unknown): GlassPowerMode {
  return isGlassPowerMode(value) ? value : "auto";
}

export function resolveStaticGlassActive(input: {
  readonly mode: GlassPowerMode;
  readonly osPowerSaveMode: boolean;
  readonly reduceTransparency: boolean;
}): boolean {
  if (input.mode === "static") return true;
  if (input.mode === "full") return false;
  return input.osPowerSaveMode || input.reduceTransparency;
}
