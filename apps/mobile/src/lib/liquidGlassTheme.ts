import type { MobileThemeAppearance, MobileThemeVariables } from "./mobileTheme";

export interface GlassAccentPreset {
  readonly id: "blue" | "cyan" | "teal" | "emerald" | "violet" | "pink" | "rose" | "amber";
  readonly hex: string | null;
  readonly swatchLight: string;
  readonly swatchDark: string;
}

export const GLASS_ACCENT_PRESETS: ReadonlyArray<GlassAccentPreset> = [
  { id: "blue", hex: null, swatchLight: "#2F6BFF", swatchDark: "#6E9BFF" },
  { id: "cyan", hex: "#06B6D4", swatchLight: "#0891B2", swatchDark: "#38BDF8" },
  { id: "teal", hex: "#14B8A6", swatchLight: "#0D9488", swatchDark: "#2DD4BF" },
  { id: "emerald", hex: "#10B981", swatchLight: "#059669", swatchDark: "#34D399" },
  { id: "violet", hex: "#8B5CF6", swatchLight: "#7C3AED", swatchDark: "#A78BFA" },
  { id: "pink", hex: "#EC4899", swatchLight: "#DB2777", swatchDark: "#F472B6" },
  { id: "rose", hex: "#F43F5E", swatchLight: "#E11D48", swatchDark: "#FB7185" },
  { id: "amber", hex: "#F59E0B", swatchLight: "#D97706", swatchDark: "#FBBF24" },
];

const HEX_ACCENT_RE = /^#?([0-9a-f]{6})$/i;

export function normalizeCustomAccentHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = HEX_ACCENT_RE.exec(value.trim());
  return match?.[1] ? `#${match[1].toUpperCase()}` : null;
}

function parseHexChannels(hex: string): readonly [number, number, number] {
  const cleaned = hex.replace(/^#/, "");
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
}

function rgbToHsl(r: number, g: number, b: number): readonly [number, number, number] {
  const nr = r / 255;
  const ng = g / 255;
  const nb = b / 255;
  const max = Math.max(nr, ng, nb);
  const min = Math.min(nr, ng, nb);
  const lightness = (max + min) / 2;
  if (max === min) return [0, 0, lightness];
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / Math.max(max + min, 1e-6);
  let hue = 0;
  if (max === nr) hue = ((ng - nb) / delta + (ng < nb ? 6 : 0)) / 6;
  else if (max === ng) hue = ((nb - nr) / delta + 2) / 6;
  else hue = ((nr - ng) / delta + 4) / 6;
  return [hue * 360, saturation, lightness];
}

function hslToHex(hueDeg: number, saturation: number, lightness: number): string {
  const h = (((hueDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(1, saturation));
  const l = Math.max(0, Math.min(1, lightness));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const toChannel = (tRaw: number) => {
    let t = tRaw;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const r = Math.round(toChannel(h + 1 / 3) * 255);
  const g = Math.round(toChannel(h) * 255);
  const b = Math.round(toChannel(h - 1 / 3) * 255);
  return `#${[r, g, b]
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

function srgbRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexChannels(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function readableForeground(hex: string): "#FFFFFF" | "#000000" {
  // L = 0.1791 is the equal-contrast point where white and black both exceed WCAG AA 4.5:1.
  return srgbRelativeLuminance(hex) > 0.18 ? "#000000" : "#FFFFFF";
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function deriveCustomAccentVariables(
  accentHex: string,
  appearance: MobileThemeAppearance,
): Partial<MobileThemeVariables> {
  const [r, g, b] = parseHexChannels(accentHex);
  const [hue, sat, lum] = rgbToHsl(r, g, b);
  const chromatic = sat >= 0.08;

  if (appearance === "dark") {
    const baseSat = chromatic ? clamp(sat, 0.58, 0.95) : sat;
    const primary = hslToHex(hue, baseSat, clamp(lum, 0.62, 0.76));
    const primaryText = hslToHex(hue, baseSat, clamp(Math.max(lum, 0.7), 0.7, 0.84));
    const prominentAction = hslToHex(hue, baseSat, clamp(lum, 0.5, 0.64));
    const userBubble = hslToHex(hue, chromatic ? clamp(sat * 0.75, 0.35, 0.72) : sat, 0.25);
    const threadSelected = hslToHex(hue, chromatic ? clamp(sat * 0.65, 0.3, 0.68) : sat, 0.22);
    const update = hslToHex(hue, chromatic ? clamp(sat * 0.65, 0.3, 0.68) : sat, 0.22);
    const bubbleFg = readableForeground(userBubble);
    return {
      "--color-primary": primary,
      "--color-primary-foreground": readableForeground(primary),
      "--color-primary-text": primaryText,
      "--color-prominent-action": prominentAction,
      "--color-prominent-action-foreground": readableForeground(prominentAction),
      "--color-focus": primary,
      "--color-update": update,
      "--color-update-foreground": primaryText,
      "--color-user-bubble": userBubble,
      "--color-user-bubble-foreground": bubbleFg,
      "--color-user-bubble-foreground-muted": bubbleFg,
      "--color-thread-selected": threadSelected,
    };
  }

  const baseSat = chromatic ? clamp(sat, 0.58, 0.95) : sat;
  const primary = hslToHex(hue, baseSat, clamp(lum, 0.4, 0.5));
  const primaryText = hslToHex(hue, baseSat, clamp(Math.min(lum, 0.42), 0.3, 0.42));
  const prominentAction = primary;
  const userBubble = primary;
  const softTint = hslToHex(hue, chromatic ? clamp(sat, 0.35, 0.85) : sat, 0.91);
  const updateForeground = hslToHex(hue, baseSat, 0.22);
  const bubbleFg = readableForeground(userBubble);
  return {
    "--color-primary": primary,
    "--color-primary-foreground": readableForeground(primary),
    "--color-primary-text": primaryText,
    "--color-prominent-action": prominentAction,
    "--color-prominent-action-foreground": readableForeground(prominentAction),
    "--color-focus": primary,
    "--color-update": softTint,
    "--color-update-foreground": updateForeground,
    "--color-user-bubble": userBubble,
    "--color-user-bubble-foreground": bubbleFg,
    "--color-user-bubble-foreground-muted": bubbleFg,
    "--color-md-user-code-bg":
      bubbleFg === "#000000" ? "rgba(255, 255, 255, 0.24)" : "rgba(0, 0, 0, 0.16)",
    "--color-thread-selected": softTint,
  };
}

/**
 * Unified CodexBar-android Liquid Glass color tokens for Android.
 * Solid hex surface roles guarantee WCAG contrast ratios and compatibility with
 * native chips/navigation calculations, while live AGSL T3GlassSurfaceView panels
 * render real refracting glass + frosted tint over the daily Unsplash wallpaper.
 */
export function applyLiquidGlassAndroidThemeVariables(
  base: MobileThemeVariables,
  appearance: MobileThemeAppearance,
  accentColor?: string | null,
): MobileThemeVariables {
  const normalizedAccent = normalizeCustomAccentHex(accentColor);
  const accentOverrides = normalizedAccent
    ? deriveCustomAccentVariables(normalizedAccent, appearance)
    : undefined;

  if (appearance === "dark") {
    return {
      ...base,
      "--color-screen": "#091122",
      "--color-card": "#182033",
      "--color-card-alt": "#222B42",
      "--color-sheet": "#111829",
      "--color-sheet-solid": "#111829",
      "--color-grouped-card": "#1C2338",
      "--color-thread-canvas": "#0A1224",
      "--color-composer-surface": "rgba(28, 34, 52, 0.78)",
      "--color-composer-border": "rgba(255, 255, 255, 0.18)",
      "--color-foreground": "#FFFFFF",
      "--color-foreground-secondary": "#FFFFFF",
      "--color-foreground-muted": "#FFFFFF",
      "--color-foreground-tertiary": "#FFFFFF",
      "--color-border": "rgba(255, 255, 255, 0.14)",
      "--color-separator": "rgba(255, 255, 255, 0.10)",
      "--color-subtle": "rgba(255, 255, 255, 0.07)",
      "--color-subtle-strong": "rgba(255, 255, 255, 0.13)",
      "--color-row-hover": "#151D30",
      "--color-inline-skill-foreground": "#FFFFFF",
      "--color-primary": "#6E9BFF",
      "--color-primary-foreground": "#000000",
      "--color-primary-text": "#8AB0FF",
      "--color-prominent-action": "#6E9BFF",
      "--color-prominent-action-foreground": "#000000",
      "--color-secondary": "#2A344D",
      "--color-secondary-foreground": "#FFFFFF",
      "--color-focus": "#6E9BFF",
      "--color-switch-active-track": "#30D158",
      "--color-switch-active-thumb": "#FFFFFF",
      "--color-switch-inactive-track": "#464C5E",
      "--color-switch-inactive-thumb": "#FFFFFF",
      "--color-danger": "#4A1416",
      "--color-danger-foreground": "#FF8A84",
      "--color-warning": "#3D290D",
      "--color-warning-foreground": "#FFB84D",
      "--color-update": "#162A56",
      "--color-update-foreground": "#8AB0FF",
      "--color-input": "#1A2236",
      "--color-input-border": "rgba(255, 255, 255, 0.16)",
      "--color-sidebar-search": "#1B2338",
      "--color-placeholder": "#FFFFFF",
      "--color-icon": "#FFFFFF",
      "--color-icon-muted": "#FFFFFF",
      "--color-icon-subtle": "#FFFFFF",
      "--color-header": "#050912",
      "--color-header-foreground": "#FFFFFF",
      "--color-header-border": "rgba(255, 255, 255, 0.13)",
      "--color-glass-surface": "rgba(28, 30, 42, 0.72)",
      "--color-glass-fallback": "rgba(24, 28, 40, 0.90)",
      "--color-glass-tint": "rgba(255, 255, 255, 0.14)",
      "--color-status-bar": "#000000",
      "--color-md-body": "#FFFFFF",
      "--color-md-strong": "#FFFFFF",
      "--color-md-code-bg": "rgba(255, 255, 255, 0.12)",
      "--color-md-code-text": "#FFFFFF",
      "--color-md-user-code-bg": "rgba(255, 255, 255, 0.18)",
      "--color-md-user-code-text": "#FFFFFF",
      "--color-md-user-fence-text": "#FFFFFF",
      "--color-user-bubble": "#1D3A7A",
      "--color-user-bubble-foreground": "#FFFFFF",
      "--color-user-bubble-foreground-muted": "#FFFFFF",
      "--color-drawer": "#0D1526",
      "--color-drawer-foreground": "#FFFFFF",
      "--color-drawer-foreground-muted": "#FFFFFF",
      "--color-drawer-border": "rgba(255, 255, 255, 0.12)",
      "--color-thread-selected": "#1D3363",
      "--color-thread-selected-foreground": "#FFFFFF",
      "--color-thread-selected-foreground-muted": "#FFFFFF",
      "--color-dot-separator": "#FFFFFF",
      "--color-wordmark": "#FFFFFF",
      "--color-chevron": "#FFFFFF",
      ...accentOverrides,
    };
  }

  return {
    ...base,
    "--color-screen": "#EEF2FA",
    "--color-card": "#FFFFFF",
    "--color-card-alt": "#E8EDF6",
    "--color-sheet": "#F2F4FA",
    "--color-sheet-solid": "#F2F4FA",
    "--color-grouped-card": "#FFFFFF",
    "--color-thread-canvas": "#F4F6FB",
    "--color-composer-surface": "rgba(255, 255, 255, 0.80)",
    "--color-composer-border": "rgba(255, 255, 255, 0.75)",
    "--color-foreground": "#000000",
    "--color-foreground-secondary": "#000000",
    "--color-foreground-muted": "#000000",
    "--color-foreground-tertiary": "#000000",
    "--color-border": "rgba(17, 17, 20, 0.10)",
    "--color-separator": "rgba(17, 17, 20, 0.08)",
    "--color-subtle": "rgba(0, 0, 0, 0.05)",
    "--color-subtle-strong": "rgba(0, 0, 0, 0.09)",
    "--color-row-hover": "#E6ECF7",
    "--color-inline-skill-foreground": "#000000",
    "--color-primary": "#2F6BFF",
    "--color-primary-foreground": "#FFFFFF",
    "--color-primary-text": "#1A53E0",
    "--color-prominent-action": "#2F6BFF",
    "--color-prominent-action-foreground": "#FFFFFF",
    "--color-secondary": "#DDE3F0",
    "--color-secondary-foreground": "#000000",
    "--color-focus": "#2F6BFF",
    "--color-switch-active-track": "#34C759",
    "--color-switch-active-thumb": "#FFFFFF",
    "--color-switch-inactive-track": "#BFC4D1",
    "--color-switch-inactive-thumb": "#FFFFFF",
    "--color-danger": "#FDE3E1",
    "--color-danger-foreground": "#A82018",
    "--color-warning": "#FFF2DC",
    "--color-warning-foreground": "#8A4600",
    "--color-update": "#DCE6FF",
    "--color-update-foreground": "#0A2A6B",
    "--color-input": "#F4F6FB",
    "--color-input-border": "rgba(17, 17, 20, 0.14)",
    "--color-sidebar-search": "#E9EEF8",
    "--color-placeholder": "#000000",
    "--color-icon": "#000000",
    "--color-icon-muted": "#000000",
    "--color-icon-subtle": "#000000",
    "--color-header": "#E6ECF7",
    "--color-header-foreground": "#000000",
    "--color-header-border": "rgba(17, 17, 20, 0.10)",
    "--color-glass-surface": "rgba(255, 255, 255, 0.72)",
    "--color-glass-fallback": "rgba(255, 255, 255, 0.92)",
    "--color-glass-tint": "rgba(255, 255, 255, 0.45)",
    "--color-status-bar": "#000000",
    "--color-md-body": "#000000",
    "--color-md-strong": "#000000",
    "--color-md-code-bg": "rgba(17, 17, 20, 0.08)",
    "--color-md-code-text": "#000000",
    "--color-md-user-code-bg": "rgba(0, 0, 0, 0.16)",
    "--color-md-user-code-text": "#FFFFFF",
    "--color-md-user-fence-text": "#FFFFFF",
    "--color-user-bubble": "#2F6BFF",
    "--color-user-bubble-foreground": "#FFFFFF",
    "--color-user-bubble-foreground-muted": "#FFFFFF",
    "--color-drawer": "#EBF0F8",
    "--color-drawer-foreground": "#000000",
    "--color-drawer-foreground-muted": "#000000",
    "--color-drawer-border": "rgba(17, 17, 20, 0.10)",
    "--color-thread-selected": "#DCE6FF",
    "--color-thread-selected-foreground": "#000000",
    "--color-thread-selected-foreground-muted": "#000000",
    "--color-dot-separator": "#000000",
    "--color-wordmark": "#000000",
    "--color-chevron": "#000000",
    ...accentOverrides,
  };
}
