export const MOBILE_FONT_IDS = [
  "inter",
  "system",
  "dm-sans",
  "plus-jakarta-sans",
  "ibm-plex-sans",
  "space-grotesk",
  "outfit",
  "nunito",
  "lora",
  "newsreader",
  "biz-udpgothic",
  "zen-maru-gothic",
  "shippori-mincho",
] as const;

export type MobileFontId = (typeof MOBILE_FONT_IDS)[number];

export const MOBILE_MONO_FONT_IDS = [
  "ibm-plex-mono",
  "system",
  "meslo",
  "jetbrains-mono",
  "fira-code",
  "space-mono",
] as const;

export type MobileMonoFontId = (typeof MOBILE_MONO_FONT_IDS)[number];

export const MOBILE_FONT_CATEGORIES = ["sans", "rounded", "serif", "japanese"] as const;
export type MobileFontCategory = (typeof MOBILE_FONT_CATEGORIES)[number];

export interface MobileFontCatalogEntry {
  readonly id: MobileFontId;
  readonly displayName: string;
  readonly category: MobileFontCategory;
  readonly specimen: string;
}

export interface MobileMonoFontCatalogEntry {
  readonly id: MobileMonoFontId;
  readonly displayName: string;
  readonly category: "mono";
  readonly specimen: string;
}

const LATIN_SPECIMEN = "The quick brown fox 0123";
const JAPANESE_SPECIMEN = "あいうえお 漢字 Aa 0123";
const MONO_SPECIMEN = "const glass = () => 42;";

export const MOBILE_FONT_CATALOG: ReadonlyArray<MobileFontCatalogEntry> = [
  { id: "inter", displayName: "Inter", category: "sans", specimen: LATIN_SPECIMEN },
  { id: "system", displayName: "System", category: "sans", specimen: LATIN_SPECIMEN },
  { id: "dm-sans", displayName: "DM Sans", category: "sans", specimen: LATIN_SPECIMEN },
  {
    id: "plus-jakarta-sans",
    displayName: "Plus Jakarta Sans",
    category: "sans",
    specimen: LATIN_SPECIMEN,
  },
  { id: "ibm-plex-sans", displayName: "IBM Plex Sans", category: "sans", specimen: LATIN_SPECIMEN },
  { id: "space-grotesk", displayName: "Space Grotesk", category: "sans", specimen: LATIN_SPECIMEN },
  { id: "outfit", displayName: "Outfit", category: "rounded", specimen: LATIN_SPECIMEN },
  { id: "nunito", displayName: "Nunito", category: "rounded", specimen: LATIN_SPECIMEN },
  { id: "lora", displayName: "Lora", category: "serif", specimen: LATIN_SPECIMEN },
  { id: "newsreader", displayName: "Newsreader", category: "serif", specimen: LATIN_SPECIMEN },
  {
    id: "biz-udpgothic",
    displayName: "BIZ UDPGothic",
    category: "japanese",
    specimen: JAPANESE_SPECIMEN,
  },
  {
    id: "zen-maru-gothic",
    displayName: "Zen Maru Gothic",
    category: "japanese",
    specimen: JAPANESE_SPECIMEN,
  },
  {
    id: "shippori-mincho",
    displayName: "Shippori Mincho",
    category: "japanese",
    specimen: JAPANESE_SPECIMEN,
  },
];

export const MOBILE_MONO_FONT_CATALOG: ReadonlyArray<MobileMonoFontCatalogEntry> = [
  { id: "ibm-plex-mono", displayName: "IBM Plex Mono", category: "mono", specimen: MONO_SPECIMEN },
  { id: "system", displayName: "System", category: "mono", specimen: MONO_SPECIMEN },
  { id: "meslo", displayName: "MesloLGS NF", category: "mono", specimen: MONO_SPECIMEN },
  {
    id: "jetbrains-mono",
    displayName: "JetBrains Mono",
    category: "mono",
    specimen: MONO_SPECIMEN,
  },
  { id: "fira-code", displayName: "Fira Code", category: "mono", specimen: MONO_SPECIMEN },
  { id: "space-mono", displayName: "Space Mono", category: "mono", specimen: MONO_SPECIMEN },
];

const MOBILE_FONT_ID_SET: ReadonlySet<string> = new Set(MOBILE_FONT_IDS);
const MOBILE_MONO_FONT_ID_SET: ReadonlySet<string> = new Set(MOBILE_MONO_FONT_IDS);

export function isMobileFontId(value: unknown): value is MobileFontId {
  return typeof value === "string" && MOBILE_FONT_ID_SET.has(value);
}

export function isMobileMonoFontId(value: unknown): value is MobileMonoFontId {
  return typeof value === "string" && MOBILE_MONO_FONT_ID_SET.has(value);
}
