import type { PaneRole } from "./Pane";

export interface ParsedVeilColor {
  readonly rgb: string;
  readonly alpha: number;
}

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

/**
 * Harmonized split-view pane veil for Android tablet columns hosted in a pane-wide
 * T3GlassBackdropScopeView so sidebar, detail, and inspector share a calm continuous backdrop
 * while single-column phones keep full bright wallpaper.
 */
export function resolveAndroidSplitHostVeil(input: {
  readonly usesSplitView: boolean;
  readonly paneRole: PaneRole | null;
  readonly sidebarFloats: boolean;
  readonly isDark: boolean;
  readonly asciiEnabled: boolean;
}): string {
  if (!input.usesSplitView) return "transparent";
  if (input.paneRole === "sidebar") {
    if (input.sidebarFloats) return "transparent";
    return input.isDark
      ? input.asciiEnabled
        ? "rgba(8, 13, 24, 0.34)"
        : "rgba(8, 13, 24, 0.56)"
      : input.asciiEnabled
        ? "rgba(244, 247, 252, 0.64)"
        : "rgba(244, 247, 252, 0.68)";
  }
  if (input.paneRole === "content") {
    return input.isDark
      ? input.asciiEnabled
        ? "rgba(8, 13, 24, 0.38)"
        : "rgba(8, 13, 24, 0.60)"
      : input.asciiEnabled
        ? "rgba(244, 247, 252, 0.68)"
        : "rgba(244, 247, 252, 0.72)";
  }
  if (input.paneRole === "inspector") {
    return input.isDark
      ? input.asciiEnabled
        ? "rgba(8, 13, 24, 0.36)"
        : "rgba(8, 13, 24, 0.58)"
      : input.asciiEnabled
        ? "rgba(244, 247, 252, 0.66)"
        : "rgba(244, 247, 252, 0.70)";
  }
  return "transparent";
}

function resolveDeltaVeil(targetVeil: string, hostVeil: string): string {
  const target = parseVeilColor(targetVeil);
  if (target === null || target.alpha <= 0) return "transparent";
  const host = parseVeilColor(hostVeil);
  if (host === null || host.alpha <= 0) return targetVeil;
  if (target.alpha <= host.alpha) return "transparent";
  const deltaAlpha = Math.round(((target.alpha - host.alpha) / (1 - host.alpha)) * 100) / 100;
  if (deltaAlpha <= 0) return "transparent";
  return `rgba(${target.rgb.slice(4, -1)}, ${deltaAlpha.toFixed(2)})`;
}

export function resolveAndroidScreenSurfaceVeil(input: {
  readonly usesSplitView: boolean;
  readonly surface: "sheet" | "screen" | "canvas" | "drawer";
  readonly paneRole: PaneRole | null;
  readonly sidebarFloats: boolean;
  readonly inSheet: boolean;
  readonly hostedBackdropScope: boolean;
  readonly isDark: boolean;
  readonly asciiEnabled: boolean;
}): string {
  if (input.surface === "canvas") {
    if (input.usesSplitView) {
      const targetVeil = input.isDark
        ? input.asciiEnabled
          ? "rgba(8, 13, 24, 0.44)"
          : "rgba(8, 13, 24, 0.66)"
        : input.asciiEnabled
          ? "rgba(244, 247, 252, 0.74)"
          : "rgba(244, 247, 252, 0.78)";
      if (!input.hostedBackdropScope || input.inSheet) {
        return targetVeil;
      }
      const hostVeil = resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: input.paneRole,
        sidebarFloats: input.sidebarFloats,
        isDark: input.isDark,
        asciiEnabled: input.asciiEnabled,
      });
      return resolveDeltaVeil(targetVeil, hostVeil);
    }
    return input.isDark
      ? input.asciiEnabled
        ? "rgba(8, 13, 24, 0.48)"
        : "rgba(8, 13, 24, 0.72)"
      : input.asciiEnabled
        ? "rgba(244, 247, 252, 0.82)"
        : "rgba(244, 247, 252, 0.84)";
  }
  if (input.surface === "drawer" || input.inSheet || input.hostedBackdropScope) {
    return "transparent";
  }
  return resolveAndroidSplitHostVeil({
    usesSplitView: input.usesSplitView,
    paneRole: input.paneRole,
    sidebarFloats: input.sidebarFloats,
    isDark: input.isDark,
    asciiEnabled: input.asciiEnabled,
  });
}

export function resolveIosCanvasVeil(input: {
  readonly usesSplitView: boolean;
  readonly paneRole: PaneRole | null;
  readonly isDark: boolean;
  readonly asciiEnabled: boolean;
}): string {
  if (input.asciiEnabled) {
    return input.isDark ? "rgba(8, 13, 24, 0.44)" : "rgba(244, 247, 252, 0.72)";
  }
  if (input.paneRole === "content") {
    if (input.usesSplitView) {
      return input.isDark ? "rgba(6, 10, 20, 0.22)" : "rgba(244, 247, 252, 0.24)";
    }
    return input.isDark ? "rgba(6, 10, 20, 0.38)" : "rgba(244, 247, 252, 0.36)";
  }
  return input.isDark ? "rgba(8, 13, 24, 0.68)" : "rgba(244, 247, 252, 0.80)";
}
