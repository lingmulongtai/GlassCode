import type { PptxCropRect, PptxFill, PptxStroke } from "./types";
import {
  angleToDeg,
  attr,
  child,
  children,
  emuToPx,
  firstDescendant,
  numAttr,
  parseXml,
  percentToFraction,
  type XmlNode,
} from "./xml";

export interface PptxThemeFontSet {
  readonly latin?: string;
  readonly ea?: string;
  readonly cs?: string;
}

export interface PptxTheme {
  readonly colorScheme: Readonly<Record<string, string>>;
  readonly majorFont: PptxThemeFontSet;
  readonly minorFont: PptxThemeFontSet;
  readonly fillStyleNodes: readonly XmlNode[];
  readonly bgFillStyleNodes: readonly XmlNode[];
  readonly lnStyleNodes: readonly XmlNode[];
}

export type PptxColorMap = Readonly<Record<string, string>>;

export type BlipResolver = (embedId: string) => string | null;

export const DEFAULT_COLOR_SCHEME: Readonly<Record<string, string>> = {
  dk1: "000000",
  lt1: "ffffff",
  dk2: "44546a",
  lt2: "e7e6e6",
  accent1: "4472c4",
  accent2: "ed7d31",
  accent3: "a5a5a5",
  accent4: "ffc000",
  accent5: "5b9bd5",
  accent6: "70ad47",
  hlink: "0563c1",
  folHlink: "954f72",
};

export const DEFAULT_COLOR_MAP: PptxColorMap = {
  bg1: "lt1",
  tx1: "dk1",
  bg2: "lt2",
  tx2: "dk2",
  accent1: "accent1",
  accent2: "accent2",
  accent3: "accent3",
  accent4: "accent4",
  accent5: "accent5",
  accent6: "accent6",
  hlink: "hlink",
  folHlink: "folHlink",
};

export const DEFAULT_PPTX_THEME: PptxTheme = {
  colorScheme: DEFAULT_COLOR_SCHEME,
  majorFont: { latin: "Calibri Light" },
  minorFont: { latin: "Calibri" },
  fillStyleNodes: [],
  bgFillStyleNodes: [],
  lnStyleNodes: [],
};

const PRESET_COLORS: Readonly<Record<string, string>> = {
  aliceblue: "f0f8ff",
  antiquewhite: "faebd7",
  aqua: "00ffff",
  aquamarine: "7fffd4",
  azure: "f0ffff",
  beige: "f5f5dc",
  bisque: "ffe4c4",
  black: "000000",
  blanchedalmond: "ffebcd",
  blue: "0000ff",
  blueviolet: "8a2be2",
  brown: "a52a2a",
  burlywood: "deb887",
  cadetblue: "5f9ea0",
  chartreuse: "7fff00",
  chocolate: "d2691e",
  coral: "ff7f50",
  cornflowerblue: "6495ed",
  cornsilk: "fff8dc",
  crimson: "dc143c",
  cyan: "00ffff",
  darkblue: "00008b",
  darkcyan: "008b8b",
  darkgoldenrod: "b8860b",
  darkgray: "a9a9a9",
  darkgreen: "006400",
  darkgrey: "a9a9a9",
  darkkhaki: "bdb76b",
  darkmagenta: "8b008b",
  darkolivegreen: "556b2f",
  darkorange: "ff8c00",
  darkorchid: "9932cc",
  darkred: "8b0000",
  darksalmon: "e9967a",
  darkseagreen: "8fbc8f",
  darkslateblue: "483d8b",
  darkslategray: "2f4f4f",
  darkturquoise: "00ced1",
  darkviolet: "9400d3",
  deeppink: "ff1493",
  deepskyblue: "00bfff",
  dimgray: "696969",
  dimgrey: "696969",
  dkblue: "00008b",
  dkcyan: "008b8b",
  dkgoldenrod: "b8860b",
  dkgray: "a9a9a9",
  dkgreen: "006400",
  dkgrey: "a9a9a9",
  dkkhaki: "bdb76b",
  dkmagenta: "8b008b",
  dkolivegreen: "556b2f",
  dkorange: "ff8c00",
  dkorchid: "9932cc",
  dkred: "8b0000",
  dksalmon: "e9967a",
  dkseagreen: "8fbc8f",
  dkslateblue: "483d8b",
  dkslategray: "2f4f4f",
  dkturquoise: "00ced1",
  dkviolet: "9400d3",
  dodgerblue: "1e90ff",
  firebrick: "b22222",
  floralwhite: "fffaf0",
  forestgreen: "228b22",
  fuchsia: "ff00ff",
  gainsboro: "dcdcdc",
  ghostwhite: "f8f8ff",
  gold: "ffd700",
  goldenrod: "daa520",
  gray: "808080",
  green: "008000",
  greenyellow: "adff2f",
  grey: "808080",
  honeydew: "f0fff0",
  hotpink: "ff69b4",
  indianred: "cd5c5c",
  indigo: "4b0082",
  ivory: "fffff0",
  khaki: "f0e68c",
  lavender: "e6e6fa",
  lavenderblush: "fff0f5",
  lawngreen: "7cfc00",
  lemonchiffon: "fffacd",
  lightblue: "add8e6",
  lightcoral: "f08080",
  lightcyan: "e0ffff",
  lightgray: "d3d3d3",
  lightgreen: "90ee90",
  lightgrey: "d3d3d3",
  lightpink: "ffb6c1",
  lightsalmon: "ffa07a",
  lightseagreen: "20b2aa",
  lightskyblue: "87cefa",
  lightslategray: "778899",
  lightsteelblue: "b0c4de",
  lightyellow: "ffffe0",
  lime: "00ff00",
  limegreen: "32cd32",
  linen: "faf0e6",
  ltblue: "add8e6",
  ltcoral: "f08080",
  ltcyan: "e0ffff",
  ltgray: "d3d3d3",
  ltgreen: "90ee90",
  ltgrey: "d3d3d3",
  ltpink: "ffb6c1",
  ltsalmon: "ffa07a",
  ltseagreen: "20b2aa",
  ltskyblue: "87cefa",
  ltslategray: "778899",
  ltsteelblue: "b0c4de",
  ltyellow: "ffffe0",
  magenta: "ff00ff",
  maroon: "800000",
  medaquamarine: "66cdaa",
  medblue: "0000cd",
  mediumaquamarine: "66cdaa",
  mediumblue: "0000cd",
  mediumorchid: "ba55d3",
  mediumpurple: "9370db",
  mediumseagreen: "3cb371",
  mediumslateblue: "7b68ee",
  mediumspringgreen: "00fa9a",
  mediumturquoise: "48d1cc",
  mediumvioletred: "c71585",
  midnightblue: "191970",
  mintcream: "f5fffa",
  mistyrose: "ffe4e1",
  moccasin: "ffe4b5",
  navajowhite: "ffdead",
  navy: "000080",
  oldlace: "fdf5e6",
  olive: "808000",
  olivedrab: "6b8e23",
  orange: "ffa500",
  orangered: "ff4500",
  orchid: "da70d6",
  palegoldenrod: "eee8aa",
  palegreen: "98fb98",
  paleturquoise: "afeeee",
  palevioletred: "db7093",
  papayawhip: "ffefd5",
  peachpuff: "ffdab9",
  peru: "cd853f",
  pink: "ffc0cb",
  plum: "dda0dd",
  powderblue: "b0e0e6",
  purple: "800080",
  red: "ff0000",
  rosybrown: "bc8f8f",
  royalblue: "4169e1",
  saddlebrown: "8b4513",
  salmon: "fa8072",
  sandybrown: "f4a460",
  seagreen: "2e8b57",
  seashell: "fff5ee",
  sienna: "a0522d",
  silver: "c0c0c0",
  skyblue: "87ceeb",
  slateblue: "6a5acd",
  slategray: "708090",
  snow: "fffafa",
  springgreen: "00ff7f",
  steelblue: "4682b4",
  tan: "d2b48c",
  teal: "008080",
  thistle: "d8bfd8",
  tomato: "ff6347",
  turquoise: "40e0d0",
  violet: "ee82ee",
  wheat: "f5deb3",
  white: "ffffff",
  whitesmoke: "f5f5f5",
  yellow: "ffff00",
  yellowgreen: "9acd32",
};

interface Rgba {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
  a: number; // 0..1
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clamp255(value: number): number {
  const rounded = Math.round(value);
  return rounded < 0 ? 0 : rounded > 255 ? 255 : rounded;
}

function hexToRgba(hex: string): Rgba | null {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: Number.parseInt(clean.slice(0, 2), 16),
      g: Number.parseInt(clean.slice(2, 4), 16),
      b: Number.parseInt(clean.slice(4, 6), 16),
      a: 1,
    };
  }
  if (clean.length === 8 && /^[0-9a-fA-F]{8}$/.test(clean)) {
    return {
      r: Number.parseInt(clean.slice(0, 2), 16),
      g: Number.parseInt(clean.slice(2, 4), 16),
      b: Number.parseInt(clean.slice(4, 6), 16),
      a: Number.parseInt(clean.slice(6, 8), 16) / 255,
    };
  }
  return null;
}

function parseCssColorToRgba(color: string): Rgba | null {
  const trimmed = color.trim();
  if (trimmed.startsWith("#")) return hexToRgba(trimmed);
  const rgbaMatch =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(trimmed);
  if (rgbaMatch) {
    return {
      r: clamp255(Number(rgbaMatch[1])),
      g: clamp255(Number(rgbaMatch[2])),
      b: clamp255(Number(rgbaMatch[3])),
      a: rgbaMatch[4] !== undefined ? clamp01(Number(rgbaMatch[4])) : 1,
    };
  }
  return hexToRgba(trimmed);
}

function rgbToHsl(r255: number, g255: number, b255: number): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case r:
      h = (g - b) / d + (g < b ? 6 : 0);
      break;
    case g:
      h = (b - r) / d + 2;
      break;
    default:
      h = (r - g) / d + 4;
      break;
  }
  return [h * 60, s, l];
}

function hueToChannel(p: number, q: number, tInput: number): number {
  let t = tInput;
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  if (s <= 0) {
    const v = clamp255(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clamp255(hueToChannel(p, q, h + 1 / 3) * 255),
    clamp255(hueToChannel(p, q, h) * 255),
    clamp255(hueToChannel(p, q, h - 1 / 3) * 255),
  ];
}

function formatRgba(rgba: Rgba): string {
  const r = clamp255(rgba.r);
  const g = clamp255(rgba.g);
  const b = clamp255(rgba.b);
  const a = clamp01(rgba.a);
  if (a >= 0.999) {
    const hex = ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
    return `#${hex}`;
  }
  const roundedAlpha = Math.round(a * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${roundedAlpha})`;
}

function applyColorTransforms(base: Rgba, colorNode: XmlNode): Rgba {
  let { r, g, b, a } = base;
  for (const mod of colorNode.children) {
    const val = numAttr(mod, "val");
    switch (mod.name) {
      case "tint": {
        if (val === undefined) break;
        const f = clamp01(percentToFraction(val));
        r = r * f + 255 * (1 - f);
        g = g * f + 255 * (1 - f);
        b = b * f + 255 * (1 - f);
        break;
      }
      case "shade": {
        if (val === undefined) break;
        const f = clamp01(percentToFraction(val));
        r = r * f;
        g = g * f;
        b = b * f;
        break;
      }
      case "lumMod": {
        if (val === undefined) break;
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, s, clamp01(l * percentToFraction(val)));
        break;
      }
      case "lumOff": {
        if (val === undefined) break;
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, s, clamp01(l + percentToFraction(val)));
        break;
      }
      case "satMod": {
        if (val === undefined) break;
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, clamp01(s * percentToFraction(val)), l);
        break;
      }
      case "satOff": {
        if (val === undefined) break;
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h, clamp01(s + percentToFraction(val)), l);
        break;
      }
      case "hueMod": {
        if (val === undefined) break;
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h * percentToFraction(val), s, l);
        break;
      }
      case "hueOff": {
        if (val === undefined) break;
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h + angleToDeg(val), s, l);
        break;
      }
      case "alpha": {
        if (val === undefined) break;
        a = clamp01(percentToFraction(val));
        break;
      }
      case "alphaMod": {
        if (val === undefined) break;
        a = clamp01(a * percentToFraction(val));
        break;
      }
      case "alphaOff": {
        if (val === undefined) break;
        a = clamp01(a + percentToFraction(val));
        break;
      }
      case "inv": {
        r = 255 - r;
        g = 255 - g;
        b = 255 - b;
        break;
      }
      case "comp": {
        const [h, s, l] = rgbToHsl(r, g, b);
        [r, g, b] = hslToRgb(h + 180, s, l);
        break;
      }
      default:
        break;
    }
  }
  return { r, g, b, a };
}

function parseFontSet(node: XmlNode | null): PptxThemeFontSet {
  if (!node) return {};
  const latin = attr(child(node, "latin"), "typeface")?.trim() || undefined;
  const ea = attr(child(node, "ea"), "typeface")?.trim() || undefined;
  const cs = attr(child(node, "cs"), "typeface")?.trim() || undefined;
  return {
    ...(latin ? { latin } : {}),
    ...(ea ? { ea } : {}),
    ...(cs ? { cs } : {}),
  };
}

export function parseThemeXml(themeXml: string | null): PptxTheme {
  if (!themeXml) return DEFAULT_PPTX_THEME;
  const root = parseXml(themeXml);
  if (!root) return DEFAULT_PPTX_THEME;
  const elements = child(root, "themeElements") ?? root;

  const colorScheme: Record<string, string> = { ...DEFAULT_COLOR_SCHEME };
  const clrScheme = child(elements, "clrScheme");
  if (clrScheme) {
    for (const slot of clrScheme.children) {
      const srgb = child(slot, "srgbClr");
      const sys = child(slot, "sysClr");
      const hex = attr(srgb, "val") ?? attr(sys, "lastClr");
      if (hex && /^[0-9a-fA-F]{6}$/.test(hex)) {
        colorScheme[slot.name] = hex.toLowerCase();
      } else if (sys) {
        const sysVal = attr(sys, "val")?.toLowerCase();
        if (sysVal === "windowtext") colorScheme[slot.name] = "000000";
        else if (sysVal === "window") colorScheme[slot.name] = "ffffff";
      }
    }
  }

  const fontScheme = child(elements, "fontScheme");
  const majorFont = fontScheme
    ? parseFontSet(child(fontScheme, "majorFont"))
    : DEFAULT_PPTX_THEME.majorFont;
  const minorFont = fontScheme
    ? parseFontSet(child(fontScheme, "minorFont"))
    : DEFAULT_PPTX_THEME.minorFont;

  const fmtScheme = child(elements, "fmtScheme");
  const fillStyleNodes = children(child(fmtScheme, "fillStyleLst"));
  const bgFillStyleNodes = children(child(fmtScheme, "bgFillStyleLst"));
  const lnStyleNodes = children(child(fmtScheme, "lnStyleLst"));

  return {
    colorScheme,
    majorFont,
    minorFont,
    fillStyleNodes,
    bgFillStyleNodes,
    lnStyleNodes,
  };
}

export function parseColorMap(
  node: XmlNode | null,
  base: PptxColorMap = DEFAULT_COLOR_MAP,
): PptxColorMap {
  if (!node) return base;
  const map: Record<string, string> = { ...base };
  const keys = [
    "bg1",
    "tx1",
    "bg2",
    "tx2",
    "accent1",
    "accent2",
    "accent3",
    "accent4",
    "accent5",
    "accent6",
    "hlink",
    "folHlink",
  ];
  for (const key of keys) {
    const mapped = attr(node, key);
    if (mapped) map[key] = mapped;
  }
  return map;
}

export function resolveThemeFont(
  typeface: string | undefined,
  theme: PptxTheme,
): string | undefined {
  if (!typeface) return undefined;
  const trimmed = typeface.trim();
  if (!trimmed) return undefined;
  switch (trimmed) {
    case "+mj-lt":
      return theme.majorFont.latin;
    case "+mn-lt":
      return theme.minorFont.latin;
    case "+mj-ea":
      return theme.majorFont.ea ?? theme.majorFont.latin;
    case "+mn-ea":
      return theme.minorFont.ea ?? theme.minorFont.latin;
    case "+mj-cs":
      return theme.majorFont.cs ?? theme.majorFont.latin;
    case "+mn-cs":
      return theme.minorFont.cs ?? theme.minorFont.latin;
    default:
      return trimmed;
  }
}

export function resolveSchemeColorHex(
  schemeKey: string,
  theme: PptxTheme,
  clrMap: PptxColorMap,
): string | null {
  const mapped = clrMap[schemeKey] ?? schemeKey;
  return theme.colorScheme[mapped] ?? theme.colorScheme[schemeKey] ?? null;
}

export function resolveColorNode(
  colorNode: XmlNode,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  phColor?: string,
): string | null {
  let base: Rgba | null = null;

  switch (colorNode.name) {
    case "srgbClr": {
      const hex = attr(colorNode, "val");
      if (hex) base = hexToRgba(hex);
      break;
    }
    case "schemeClr": {
      const val = attr(colorNode, "val");
      if (!val) break;
      if (val === "phClr") {
        base = phColor ? parseCssColorToRgba(phColor) : null;
      } else {
        const hex = resolveSchemeColorHex(val, theme, clrMap);
        if (hex) base = hexToRgba(hex);
      }
      break;
    }
    case "prstClr": {
      const val = attr(colorNode, "val")?.toLowerCase();
      const hex = val ? PRESET_COLORS[val] : undefined;
      if (hex) base = hexToRgba(hex);
      break;
    }
    case "sysClr": {
      const lastClr = attr(colorNode, "lastClr");
      if (lastClr) {
        base = hexToRgba(lastClr);
      } else {
        const sysVal = attr(colorNode, "val")?.toLowerCase();
        if (sysVal === "windowtext") base = { r: 0, g: 0, b: 0, a: 1 };
        else if (sysVal === "window") base = { r: 255, g: 255, b: 255, a: 1 };
      }
      break;
    }
    case "scrgbClr": {
      const rPct = numAttr(colorNode, "r");
      const gPct = numAttr(colorNode, "g");
      const bPct = numAttr(colorNode, "b");
      if (rPct !== undefined && gPct !== undefined && bPct !== undefined) {
        base = {
          r: clamp255(percentToFraction(rPct) * 255),
          g: clamp255(percentToFraction(gPct) * 255),
          b: clamp255(percentToFraction(bPct) * 255),
          a: 1,
        };
      }
      break;
    }
    case "hslClr": {
      const hue = numAttr(colorNode, "hue");
      const sat = numAttr(colorNode, "sat");
      const lum = numAttr(colorNode, "lum");
      if (hue !== undefined && sat !== undefined && lum !== undefined) {
        const [r, g, b] = hslToRgb(
          angleToDeg(hue),
          clamp01(percentToFraction(sat)),
          clamp01(percentToFraction(lum)),
        );
        base = { r, g, b, a: 1 };
      }
      break;
    }
    default:
      return null;
  }

  if (!base) return null;
  const transformed = applyColorTransforms(base, colorNode);
  return formatRgba(transformed);
}

const COLOR_TAG_NAMES = new Set([
  "srgbClr",
  "schemeClr",
  "prstClr",
  "sysClr",
  "scrgbClr",
  "hslClr",
]);

export function resolveColorFromContainer(
  container: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  phColor?: string,
): string | null {
  if (!container) return null;
  for (const ch of container.children) {
    if (COLOR_TAG_NAMES.has(ch.name)) {
      return resolveColorNode(ch, theme, clrMap, phColor);
    }
  }
  return null;
}

export function parseCropRect(blipFillNode: XmlNode | null): PptxCropRect | undefined {
  const srcRect = child(blipFillNode, "srcRect");
  if (!srcRect) return undefined;
  const l = clamp01(percentToFraction(numAttr(srcRect, "l") ?? 0));
  const t = clamp01(percentToFraction(numAttr(srcRect, "t") ?? 0));
  const r = clamp01(percentToFraction(numAttr(srcRect, "r") ?? 0));
  const b = clamp01(percentToFraction(numAttr(srcRect, "b") ?? 0));
  if (l === 0 && t === 0 && r === 0 && b === 0) return undefined;
  return { l, t, r, b };
}

export function resolveBlipUri(
  blipFillNode: XmlNode | null,
  resolveBlip: BlipResolver,
): string | null {
  if (!blipFillNode) return null;
  const blip = child(blipFillNode, "blip");
  if (!blip) return null;
  const svgBlip = firstDescendant(blip, "svgBlip");
  const svgEmbed = attr(svgBlip, "r:embed", "embed");
  if (svgEmbed) {
    const svgUri = resolveBlip(svgEmbed);
    if (svgUri) return svgUri;
  }
  const rasterEmbed = attr(blip, "r:embed", "embed");
  return rasterEmbed ? resolveBlip(rasterEmbed) : null;
}

export function extractBlipEmbedId(blipFillNode: XmlNode | null): string | null {
  if (!blipFillNode) return null;
  const blip = child(blipFillNode, "blip");
  if (!blip) return null;
  const svgBlip = firstDescendant(blip, "svgBlip");
  const svgEmbed = attr(svgBlip, "r:embed", "embed");
  if (svgEmbed) return svgEmbed;
  return attr(blip, "r:embed", "embed") ?? null;
}

export function parseFillNode(
  fillNode: XmlNode,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  resolveBlip: BlipResolver,
  phColor?: string,
): PptxFill | null {
  switch (fillNode.name) {
    case "noFill":
      return { kind: "none" };
    case "solidFill": {
      const color = resolveColorFromContainer(fillNode, theme, clrMap, phColor);
      return color ? { kind: "solid", color } : null;
    }
    case "gradFill": {
      const gsLst = child(fillNode, "gsLst");
      const stops: { pos: number; color: string }[] = [];
      for (const gs of children(gsLst, "gs")) {
        const posRaw = numAttr(gs, "pos") ?? 0;
        const color = resolveColorFromContainer(gs, theme, clrMap, phColor);
        if (color) {
          stops.push({ pos: clamp01(percentToFraction(posRaw)), color });
        }
      }
      if (stops.length === 0) return null;
      stops.sort((a, b) => a.pos - b.pos);
      const lin = child(fillNode, "lin");
      const angRaw = numAttr(lin, "ang");
      const angleDeg = angRaw !== undefined ? ((angleToDeg(angRaw) % 360) + 360) % 360 : 90;
      return { kind: "gradient", angleDeg, stops };
    }
    case "blipFill": {
      const uri = resolveBlipUri(fillNode, resolveBlip);
      if (!uri) return null;
      const crop = parseCropRect(fillNode);
      const blip = child(fillNode, "blip");
      const alphaNode = child(blip, "alphaModFix");
      const amt = numAttr(alphaNode, "amt");
      const alpha = amt !== undefined ? clamp01(percentToFraction(amt)) : undefined;
      return {
        kind: "image",
        uri,
        ...(crop ? { crop } : {}),
        ...(alpha !== undefined && alpha < 0.999 ? { alpha } : {}),
      };
    }
    case "pattFill": {
      const fg = child(fillNode, "fgClr");
      const color = resolveColorFromContainer(fg, theme, clrMap, phColor);
      return color ? { kind: "solid", color } : null;
    }
    default:
      return null;
  }
}

const FILL_TAG_NAMES = new Set(["noFill", "solidFill", "gradFill", "blipFill", "pattFill"]);

export function parseFill(
  container: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  resolveBlip: BlipResolver,
  phColor?: string,
): PptxFill | null {
  if (!container) return null;
  for (const ch of container.children) {
    if (FILL_TAG_NAMES.has(ch.name)) {
      return parseFillNode(ch, theme, clrMap, resolveBlip, phColor);
    }
  }
  return null;
}

export function parseBackgroundFill(
  bgNode: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  resolveBlip: BlipResolver,
): PptxFill | null {
  if (!bgNode) return null;
  const bgPr = child(bgNode, "bgPr");
  if (bgPr) {
    return parseFill(bgPr, theme, clrMap, resolveBlip);
  }
  const bgRef = child(bgNode, "bgRef");
  if (bgRef) {
    const idx = numAttr(bgRef, "idx") ?? 0;
    const phColor = resolveColorFromContainer(bgRef, theme, clrMap) ?? undefined;
    if (idx >= 1001) {
      const styleNode = theme.bgFillStyleNodes[idx - 1001];
      if (styleNode) {
        const parsed = parseFillNode(styleNode, theme, clrMap, resolveBlip, phColor);
        if (parsed) return parsed;
      }
    } else if (idx >= 1 && idx <= 999) {
      const styleNode = theme.fillStyleNodes[idx - 1];
      if (styleNode) {
        const parsed = parseFillNode(styleNode, theme, clrMap, resolveBlip, phColor);
        if (parsed) return parsed;
      }
    }
    if (phColor) {
      return { kind: "solid", color: phColor };
    }
  }
  return null;
}

export function parseStyleRefFill(
  styleNode: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  resolveBlip: BlipResolver,
): PptxFill | null {
  const fillRef = child(styleNode, "fillRef");
  if (!fillRef) return null;
  const idx = numAttr(fillRef, "idx") ?? 0;
  if (idx === 0) return { kind: "none" };
  const phColor = resolveColorFromContainer(fillRef, theme, clrMap) ?? undefined;
  if (idx >= 1001) {
    const node = theme.bgFillStyleNodes[idx - 1001];
    if (node) {
      const parsed = parseFillNode(node, theme, clrMap, resolveBlip, phColor);
      if (parsed) return parsed;
    }
  } else if (idx >= 1) {
    const node = theme.fillStyleNodes[idx - 1];
    if (node) {
      const parsed = parseFillNode(node, theme, clrMap, resolveBlip, phColor);
      if (parsed) return parsed;
    }
  }
  return phColor ? { kind: "solid", color: phColor } : null;
}

function mapDashPreset(val: string | undefined): "solid" | "dash" | "dot" | undefined {
  if (!val) return undefined;
  const lower = val.toLowerCase();
  if (lower === "solid") return "solid";
  if (lower === "dot" || lower === "sysdot") return "dot";
  return "dash";
}

export function parseStroke(
  lnNode: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  phColor?: string,
): PptxStroke | null {
  if (!lnNode) return null;
  if (child(lnNode, "noFill")) return null;
  let color: string | null = null;
  const solid = child(lnNode, "solidFill");
  if (solid) {
    color = resolveColorFromContainer(solid, theme, clrMap, phColor);
  } else {
    const grad = child(lnNode, "gradFill");
    const firstGs = child(child(grad, "gsLst"), "gs");
    if (firstGs) {
      color = resolveColorFromContainer(firstGs, theme, clrMap, phColor);
    }
  }
  if (!color) return null;
  const widthEmu = numAttr(lnNode, "w") ?? 12700; // Default 1pt
  const width = Math.max(0.5, Math.round(emuToPx(widthEmu) * 100) / 100);
  const dash = mapDashPreset(attr(child(lnNode, "prstDash"), "val"));
  return {
    color,
    width,
    ...(dash ? { dash } : {}),
  };
}

export function parseStyleRefStroke(
  styleNode: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
): PptxStroke | null {
  const lnRef = child(styleNode, "lnRef");
  if (!lnRef) return null;
  const idx = numAttr(lnRef, "idx") ?? 0;
  if (idx <= 0) return null;
  const phColor = resolveColorFromContainer(lnRef, theme, clrMap) ?? undefined;
  const styleLn = theme.lnStyleNodes[idx - 1] ?? null;
  if (styleLn) {
    const parsed = parseStroke(styleLn, theme, clrMap, phColor);
    if (parsed) return parsed;
  }
  return phColor ? { color: phColor, width: 1.33 } : null;
}
