export interface ParsedVeilColor {
  readonly rgb: string;
  readonly alpha: number;
}

export const CHAT_VEIL_EDGE_FALLOFF_DP = 24;

/** Smooth cubic-ish falloff stops so the chat reading veil dissolves cleanly into adjacent glass. */
export const CHAT_VEIL_GRADIENT_STOPS = [
  { offset: "0%", factor: 0 },
  { offset: "32%", factor: 0.24 },
  { offset: "70%", factor: 0.72 },
  { offset: "100%", factor: 1 },
] as const;

const RGBA_PATTERN =
  /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*([0-9]*\.?[0-9]+)\s*)?\)$/i;

export function parseVeilColor(color: string): ParsedVeilColor | null {
  const match = RGBA_PATTERN.exec(color.trim());
  if (!match) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  const alpha = match[4] !== undefined ? Number(match[4]) : 1;
  if (
    !Number.isFinite(r) ||
    !Number.isFinite(g) ||
    !Number.isFinite(b) ||
    !Number.isFinite(alpha)
  ) {
    return null;
  }
  const clampedAlpha = Math.min(1, Math.max(0, alpha));
  return {
    rgb: `rgb(${Math.min(255, r)}, ${Math.min(255, g)}, ${Math.min(255, b)})`,
    alpha: clampedAlpha,
  };
}

export function resolveScreenContentHorizontalInset(input: {
  readonly insetHorizontal: boolean | undefined;
  readonly usesSplitView: boolean;
  readonly surface: "sheet" | "screen" | "canvas" | "drawer";
}): number {
  if (input.insetHorizontal !== undefined) {
    return input.insetHorizontal ? 4 : 0;
  }
  // Canvas reading veils must fill their pane edge-to-edge so wallpaper never leaks around them.
  if (input.surface === "canvas") {
    return 0;
  }
  return input.usesSplitView ? 4 : 0;
}
