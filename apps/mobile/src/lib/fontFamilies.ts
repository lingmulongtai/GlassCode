import { Platform } from "react-native";

import {
  isMobileFontId,
  isMobileMonoFontId,
  type MobileFontId,
  type MobileMonoFontId,
} from "./fontCatalog";

export {
  MOBILE_FONT_CATALOG,
  MOBILE_FONT_CATEGORIES,
  MOBILE_FONT_IDS,
  MOBILE_MONO_FONT_CATALOG,
  MOBILE_MONO_FONT_IDS,
  isMobileFontId,
  isMobileMonoFontId,
  type MobileFontCatalogEntry,
  type MobileFontCategory,
  type MobileFontId,
  type MobileMonoFontCatalogEntry,
  type MobileMonoFontId,
} from "./fontCatalog";

export interface MobileFontFamilies {
  readonly regular: string;
  readonly medium: string;
  readonly semibold: string;
  readonly bold: string;
}

const SYSTEM_FAMILY = Platform.OS === "ios" ? "System" : "sans-serif";
// Android drops weights below 700 for system families, so semibold needs Roboto's named medium face.
const SYSTEM_SEMIBOLD_FAMILY = Platform.OS === "ios" ? "System" : "sans-serif-medium";
const SYSTEM_MONO_FAMILY = Platform.OS === "ios" ? "ui-monospace" : "monospace";

// Bundled names stay aligned with app.config.ts expo-font definitions and iOS PostScript names.
export const MOBILE_FONT_FAMILIES: Readonly<Record<MobileFontId, MobileFontFamilies>> = {
  inter: {
    regular: "Inter-Regular",
    medium: "Inter-Medium",
    semibold: "Inter-Bold",
    bold: "Inter-Bold",
  },
  system: {
    regular: SYSTEM_FAMILY,
    medium: SYSTEM_FAMILY,
    semibold: SYSTEM_SEMIBOLD_FAMILY,
    bold: SYSTEM_FAMILY,
  },
  "dm-sans": {
    regular: "DMSans-Regular",
    medium: "DMSans-Medium",
    semibold: "DMSans-Bold",
    bold: "DMSans-Bold",
  },
  "plus-jakarta-sans": {
    regular: "PlusJakartaSans-Regular",
    medium: "PlusJakartaSans-Medium",
    semibold: "PlusJakartaSans-Bold",
    bold: "PlusJakartaSans-Bold",
  },
  "ibm-plex-sans": {
    regular: "IBMPlexSans-Regular",
    medium: "IBMPlexSans-Medium",
    semibold: "IBMPlexSans-Bold",
    bold: "IBMPlexSans-Bold",
  },
  "space-grotesk": {
    regular: "SpaceGrotesk-Regular",
    medium: "SpaceGrotesk-Medium",
    semibold: "SpaceGrotesk-Bold",
    bold: "SpaceGrotesk-Bold",
  },
  outfit: {
    regular: "Outfit-Regular",
    medium: "Outfit-Medium",
    semibold: "Outfit-Bold",
    bold: "Outfit-Bold",
  },
  nunito: {
    regular: "Nunito-Regular",
    medium: "Nunito-Medium",
    semibold: "Nunito-Bold",
    bold: "Nunito-Bold",
  },
  lora: {
    regular: "Lora-Regular",
    medium: "Lora-Medium",
    semibold: "Lora-Bold",
    bold: "Lora-Bold",
  },
  newsreader: {
    regular: "NewsreaderRoman-Regular",
    medium: "NewsreaderRoman-Medium",
    semibold: "NewsreaderRoman-Bold",
    bold: "NewsreaderRoman-Bold",
  },
  "biz-udpgothic": {
    regular: "BIZUDPGothic-Regular",
    medium: "BIZUDPGothic-Regular",
    semibold: "BIZUDPGothic-Bold",
    bold: "BIZUDPGothic-Bold",
  },
  "zen-maru-gothic": {
    regular: "ZenMaruGothic-Regular",
    medium: "ZenMaruGothic-Regular",
    semibold: "ZenMaruGothic-Bold",
    bold: "ZenMaruGothic-Bold",
  },
  "shippori-mincho": {
    regular: "ShipporiMincho-Regular",
    medium: "ShipporiMincho-Regular",
    semibold: "ShipporiMincho-Bold",
    bold: "ShipporiMincho-Bold",
  },
};

export const MOBILE_MONO_FONT_FAMILIES: Readonly<Record<MobileMonoFontId, string>> = {
  "ibm-plex-mono": "IBMPlexMono-Regular",
  system: SYSTEM_MONO_FAMILY,
  meslo: "MesloLGS-NF-Regular",
  "jetbrains-mono": "JetBrainsMonoRoman-Regular",
  "fira-code": "FiraCode-Regular",
  "space-mono": "SpaceMono-Regular",
};

export const DEFAULT_MOBILE_FONT_ID: MobileFontId = Platform.OS === "ios" ? "system" : "inter";
export const DEFAULT_MOBILE_MONO_FONT_ID: MobileMonoFontId =
  Platform.OS === "android" ? "ibm-plex-mono" : "system";

export function resolveMobileFontId(value: unknown): MobileFontId {
  return isMobileFontId(value) ? value : DEFAULT_MOBILE_FONT_ID;
}

export function resolveMobileMonoFontId(value: unknown): MobileMonoFontId {
  return isMobileMonoFontId(value) ? value : DEFAULT_MOBILE_MONO_FONT_ID;
}

export function resolveFontFamilyVariables(
  fontId: MobileFontId,
  monoFontId: MobileMonoFontId,
): Record<string, string> {
  const families = MOBILE_FONT_FAMILIES[fontId];
  return {
    "--font-sans": families.regular,
    "--font-medium": families.medium,
    "--t3-font-semibold": families.semibold,
    "--font-bold": families.bold,
    "--font-mono": MOBILE_MONO_FONT_FAMILIES[monoFontId],
  };
}
