import { Platform } from "react-native";

export type MobileFontId = "inter" | "system" | "dm-sans";
export type MobileMonoFontId = "ibm-plex-mono" | "system" | "meslo";

export interface MobileFontFamilies {
  readonly regular: string;
  readonly medium: string;
  readonly bold: string;
}

const SYSTEM_FAMILY = Platform.OS === "ios" ? "System" : "sans-serif";
const SYSTEM_MONO_FAMILY = Platform.OS === "ios" ? "ui-monospace" : "monospace";

// Bundled names stay aligned with app.config.ts expo-font definitions.
export const MOBILE_FONT_FAMILIES: Readonly<Record<MobileFontId, MobileFontFamilies>> = {
  inter: { regular: "Inter-Regular", medium: "Inter-Medium", bold: "Inter-Bold" },
  system: { regular: SYSTEM_FAMILY, medium: SYSTEM_FAMILY, bold: SYSTEM_FAMILY },
  "dm-sans": { regular: "DMSans-Regular", medium: "DMSans-Medium", bold: "DMSans-Bold" },
};

export const MOBILE_MONO_FONT_FAMILIES: Readonly<Record<MobileMonoFontId, string>> = {
  "ibm-plex-mono": "IBMPlexMono-Regular",
  system: SYSTEM_MONO_FAMILY,
  meslo: "MesloLGS-NF-Regular",
};

export const DEFAULT_MOBILE_FONT_ID: MobileFontId = Platform.OS === "ios" ? "system" : "inter";
export const DEFAULT_MOBILE_MONO_FONT_ID: MobileMonoFontId =
  Platform.OS === "android" ? "ibm-plex-mono" : "system";

export function resolveMobileFontId(value: unknown): MobileFontId {
  return value === "inter" || value === "system" || value === "dm-sans"
    ? value
    : DEFAULT_MOBILE_FONT_ID;
}

export function resolveMobileMonoFontId(value: unknown): MobileMonoFontId {
  return value === "ibm-plex-mono" || value === "system" || value === "meslo"
    ? value
    : DEFAULT_MOBILE_MONO_FONT_ID;
}

export function resolveFontFamilyVariables(
  fontId: MobileFontId,
  monoFontId: MobileMonoFontId,
): Record<string, string> {
  const families = MOBILE_FONT_FAMILIES[fontId];
  return {
    "--font-sans": families.regular,
    "--font-medium": families.medium,
    "--font-bold": families.bold,
    "--font-mono": MOBILE_MONO_FONT_FAMILIES[monoFontId],
  };
}
