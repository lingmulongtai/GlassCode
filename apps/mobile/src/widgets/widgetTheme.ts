import {
  flattenThemeColor,
  themeColorWithAlpha,
  type MobileThemeMode,
  type MobileThemeVariables,
} from "../lib/mobileTheme";

export interface WidgetPalette {
  background: string;
  foreground: string;
  secondary: string;
  track: string;
  danger: string;
}

export interface WidgetTheme {
  mode: MobileThemeMode;
  light: WidgetPalette;
  dark: WidgetPalette;
}

function sameColor(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false;
  return left.trim().toLowerCase() === right.trim().toLowerCase();
}

function resolveSecondaryColor(
  variables: MobileThemeVariables,
  appearance: "light" | "dark",
): string {
  const foreground = variables["--color-foreground"];
  const secondary = variables["--color-foreground-secondary"];
  if (secondary && !sameColor(secondary, foreground)) {
    return secondary;
  }
  const muted = variables["--color-foreground-muted"];
  if (muted && !sameColor(muted, foreground)) {
    return muted;
  }
  return appearance === "dark" ? "#B8C4DA" : "#475569";
}

export function createWidgetTheme(
  mode: MobileThemeMode,
  palettes: Readonly<Record<"light" | "dark", MobileThemeVariables>>,
): WidgetTheme {
  const palette = (variables: MobileThemeVariables, appearance: "light" | "dark") => ({
    background: variables["--color-card"],
    foreground: variables["--color-foreground"],
    secondary: resolveSecondaryColor(variables, appearance),
    // Surface tokens can coincide; a foreground blend keeps the unfilled track visible.
    track: flattenThemeColor(
      themeColorWithAlpha(variables["--color-foreground"], 0.07),
      variables["--color-card"],
    ),
    danger: variables["--color-danger-foreground"],
  });
  return {
    mode,
    light: palette(palettes.light, "light"),
    dark: palette(palettes.dark, "dark"),
  };
}
