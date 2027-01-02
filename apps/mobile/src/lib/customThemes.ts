export interface StoredCustomTheme {
  readonly id: string;
  readonly name: string;
  readonly accent: string;
  readonly canvas: string;
  readonly surface?: string;
  readonly foreground?: string;
  readonly muted?: string;
  readonly border?: string;
}

export type ParseCustomThemeResult =
  | { readonly ok: true; readonly theme: StoredCustomTheme }
  | { readonly ok: false; readonly reason: "invalid-json" | "missing-colors" };

const HEX_COLOR_PATTERN = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const MAX_CUSTOM_THEMES = 24;
const MAX_THEME_NAME_LENGTH = 40;

export function normalizeThemeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = HEX_COLOR_PATTERN.exec(trimmed);
  if (!match) return null;
  const raw = match[1]!;
  if (raw.length === 3) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  return `#${raw.slice(0, 6)}`.toUpperCase();
}

export function normalizeCustomThemeName(value: unknown, fallback = "Custom Theme"): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length > 0 ? cleaned.slice(0, MAX_THEME_NAME_LENGTH) : fallback;
}

export function createCustomThemeId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return `custom-${slug || "theme"}`;
}

export function isStoredCustomTheme(value: unknown): value is StoredCustomTheme {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    record.id.trim().length > 0 &&
    typeof record.name === "string" &&
    record.name.trim().length > 0 &&
    normalizeThemeHex(record.accent) !== null &&
    normalizeThemeHex(record.canvas) !== null
  );
}

export function sanitizeStoredCustomThemes(value: unknown): ReadonlyArray<StoredCustomTheme> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: StoredCustomTheme[] = [];
  for (const item of value) {
    if (!isStoredCustomTheme(item)) continue;
    const id = item.id.trim();
    if (seen.has(id)) continue;
    seen.add(id);
    const accent = normalizeThemeHex(item.accent)!;
    const canvas = normalizeThemeHex(item.canvas)!;
    const surface = normalizeThemeHex(item.surface);
    const foreground = normalizeThemeHex(item.foreground);
    const muted = normalizeThemeHex(item.muted);
    const border = normalizeThemeHex(item.border);
    result.push({
      id,
      name: normalizeCustomThemeName(item.name),
      accent,
      canvas,
      ...(surface ? { surface } : {}),
      ...(foreground ? { foreground } : {}),
      ...(muted ? { muted } : {}),
      ...(border ? { border } : {}),
    });
    if (result.length >= MAX_CUSTOM_THEMES) break;
  }
  return result;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickHex(
  sources: ReadonlyArray<Record<string, unknown> | null>,
  keys: ReadonlyArray<string>,
): string | null {
  for (const source of sources) {
    if (!source) continue;
    for (const key of keys) {
      const hex = normalizeThemeHex(source[key]);
      if (hex !== null) return hex;
    }
  }
  return null;
}

/**
 * Parses T3 / t3themes.com JSON (`{ name, dark: { canvas, accent, ... } }`),
 * VS Code theme JSON (`{ name, colors: { "editor.background", ... } }`), or flat palette JSON.
 */
export function parseCustomThemeJson(raw: string): ParseCustomThemeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  const root = asRecord(parsed);
  if (!root) return { ok: false, reason: "invalid-json" };

  const dark = asRecord(root.dark) ?? asRecord(asRecord(root.themes)?.dark);
  const light = asRecord(root.light) ?? asRecord(asRecord(root.themes)?.light);
  const palette = asRecord(root.palette);
  const colors = asRecord(root.colors);
  const sources = [dark, palette, root, colors, light];

  const accent = pickHex(sources, [
    "accent",
    "primary",
    "messageAction",
    "button.background",
    "focusBorder",
    "textLink.foreground",
    "activityBarBadge.background",
  ]);
  const canvas = pickHex(sources, [
    "canvas",
    "background",
    "editor.background",
    "sideBar.background",
  ]);
  if (!accent || !canvas) {
    return { ok: false, reason: "missing-colors" };
  }

  const surface = pickHex(sources, [
    "surface",
    "card",
    "sideBar.background",
    "panel.background",
    "editorWidget.background",
  ]);
  const foreground = pickHex(sources, [
    "foreground",
    "text",
    "editor.foreground",
    "sideBar.foreground",
  ]);
  const muted = pickHex(sources, [
    "muted",
    "foregroundMuted",
    "descriptionForeground",
    "tab.inactiveForeground",
  ]);
  const border = pickHex(sources, [
    "border",
    "panel.border",
    "sideBar.border",
    "editorGroup.border",
  ]);

  const name = normalizeCustomThemeName(
    root.name ?? root.label ?? root.title ?? root.id,
    "Imported Theme",
  );
  const rawId = typeof root.id === "string" && root.id.trim().length > 0 ? root.id.trim() : null;
  const id = rawId && rawId.startsWith("custom-") ? rawId.slice(0, 40) : createCustomThemeId(name);

  return {
    ok: true,
    theme: {
      id,
      name,
      accent,
      canvas,
      ...(surface ? { surface } : {}),
      ...(foreground ? { foreground } : {}),
      ...(muted ? { muted } : {}),
      ...(border ? { border } : {}),
    },
  };
}

export function upsertCustomTheme(
  themes: ReadonlyArray<StoredCustomTheme>,
  next: StoredCustomTheme,
): ReadonlyArray<StoredCustomTheme> {
  const existingIndex = themes.findIndex((item) => item.id === next.id);
  if (existingIndex >= 0) {
    return themes.map((item, index) => (index === existingIndex ? next : item));
  }
  return [next, ...themes].slice(0, MAX_CUSTOM_THEMES);
}

export function applyCustomThemeOverrides<T extends Record<string, string | number>>(
  base: T,
  theme: StoredCustomTheme | null,
): T {
  if (!theme) return base;
  return {
    ...base,
    "--color-primary": theme.accent,
    "--color-background": theme.canvas,
    ...(theme.surface ? { "--color-card": theme.surface } : {}),
    ...(theme.foreground ? { "--color-foreground": theme.foreground } : {}),
    ...(theme.muted ? { "--color-foreground-muted": theme.muted } : {}),
    ...(theme.border ? { "--color-border": theme.border } : {}),
  };
}
