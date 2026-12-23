import { boundedZip } from "@t3tools/client-runtime/zip/bounded-zip";

import { parseGeometry } from "./geometry";
import {
  DEFAULT_COLOR_MAP,
  DEFAULT_PPTX_THEME,
  parseBackgroundFill,
  parseColorMap,
  parseCropRect,
  parseFill,
  parseStroke,
  parseStyleRefFill,
  parseStyleRefStroke,
  parseThemeXml,
  resolveBlipUri,
  resolveColorFromContainer,
  resolveSchemeColorHex,
  resolveThemeFont,
  type BlipResolver,
  type PptxColorMap,
  type PptxTheme,
} from "./theme";
import { parseSlideTiming, parseSlideTransition, type MediaPlaybackHint } from "./timing";
import type {
  PptxAudioElement,
  PptxElement,
  PptxExtractedEmbeddedMediaEntry,
  PptxExtractedImageEntry,
  PptxExtractedPackageInput,
  PptxFill,
  PptxGeometry,
  PptxPictureElement,
  PptxRect,
  PptxRichParagraph,
  PptxSceneDeck,
  PptxSceneSlide,
  PptxSceneTableCell,
  PptxSceneTableRow,
  PptxShapeElement,
  PptxStroke,
  PptxTableElement,
  PptxTextBody,
  PptxTextRun,
  PptxVideoElement,
} from "./types";
import {
  angleToDeg,
  attr,
  boolAttr,
  child,
  children,
  DEFAULT_SLIDE_HEIGHT,
  DEFAULT_SLIDE_WIDTH,
  descendants,
  emuToPx,
  expandChildren,
  firstDescendant,
  normalizeZipPath,
  numAttr,
  parseRelationships,
  parseXml,
  percentToFraction,
  ptFromHundredths,
  relsPathForPart,
  resolveOoxmlTarget,
  type OoxmlRelationship,
  type XmlNode,
} from "./xml";

export const PPTX_SCENE_MAX_BYTES = 100 * 1024 * 1024;
const MAX_SLIDES = 200;
const MAX_TABLE_ROWS = 60;
const MAX_TABLE_COLS = 24;
const BUFFER_MAX_TOTAL_IMAGES = 256;
const BUFFER_MAX_SINGLE_IMAGE_BYTES = 6 * 1024 * 1024;
const BUFFER_MAX_TOTAL_IMAGE_BYTES = 48 * 1024 * 1024;

const DEFAULT_INSET_LR = Math.round(emuToPx(91440) * 100) / 100;
const DEFAULT_INSET_TB = Math.round(emuToPx(45720) * 100) / 100;

const IMAGE_MIME_BY_EXTENSION = new Map<string, string>([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".bmp", "image/bmp"],
  [".svg", "image/svg+xml"],
]);

const EMBEDDED_MEDIA_MIME_BY_EXTENSION = new Map<string, string>([
  [".mp4", "video/mp4"],
  [".m4v", "video/x-m4v"],
  [".mov", "video/quicktime"],
  [".webm", "video/webm"],
  [".mkv", "video/x-matroska"],
  [".3gp", "video/3gpp"],
  [".wmv", "video/x-ms-wmv"],
  [".asf", "video/x-ms-asf"],
  [".avi", "video/x-msvideo"],
  [".mpg", "video/mpeg"],
  [".mpeg", "video/mpeg"],
  [".flv", "video/x-flv"],
  [".ogv", "video/ogg"],
  [".mp3", "audio/mpeg"],
  [".m4a", "audio/mp4"],
  [".wav", "audio/wav"],
  [".aac", "audio/aac"],
  [".ogg", "audio/ogg"],
  [".wma", "audio/x-ms-wma"],
]);

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const utf8Decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });

function encodeBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const chunkSize = 0x6000;
  for (let start = 0; start < bytes.length; start += chunkSize) {
    const end = Math.min(start + chunkSize, bytes.length);
    let out = "";
    for (let i = start; i < end; i += 3) {
      const b0 = bytes[i] ?? 0;
      const b1 = i + 1 < end ? (bytes[i + 1] ?? 0) : 0;
      const b2 = i + 2 < end ? (bytes[i + 2] ?? 0) : 0;
      const triple = (b0 << 16) | (b1 << 8) | b2;
      out += BASE64_ALPHABET[(triple >> 18) & 63];
      out += BASE64_ALPHABET[(triple >> 12) & 63];
      out += i + 1 < end ? BASE64_ALPHABET[(triple >> 6) & 63] : "=";
      out += i + 2 < end ? BASE64_ALPHABET[triple & 63] : "=";
    }
    parts.push(out);
  }
  return parts.join("");
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

interface TextLevelStyle {
  readonly align?: "left" | "center" | "right" | "justify";
  readonly bullet?: string | null;
  readonly bulletAutoNum?: string;
  readonly spaceBeforePt?: number;
  readonly spaceAfterPt?: number;
  readonly lineSpacing?: number;
  readonly fontSizePt?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underline?: boolean;
  readonly strike?: boolean;
  readonly color?: string;
  readonly fontFamily?: string;
}

type LevelStyleMap = Readonly<Record<number, TextLevelStyle>>;

interface ParsedXfrm {
  readonly xEmu: number;
  readonly yEmu: number;
  readonly wEmu: number;
  readonly hEmu: number;
  readonly rotationDeg: number;
  readonly flipH: boolean;
  readonly flipV: boolean;
}

interface GroupTransform {
  readonly offX: number;
  readonly offY: number;
  readonly extX: number;
  readonly extY: number;
  readonly chOffX: number;
  readonly chOffY: number;
  readonly chExtX: number;
  readonly chExtY: number;
  readonly rotationDeg: number;
  readonly flipH: boolean;
  readonly flipV: boolean;
}

interface BodyProps {
  readonly anchor?: "top" | "center" | "bottom";
  readonly insets?: {
    readonly l: number;
    readonly t: number;
    readonly r: number;
    readonly b: number;
  };
  readonly fontScale?: number;
}

interface PlaceholderTemplate {
  readonly type: string | null;
  readonly idx: string | null;
  readonly xfrm: ParsedXfrm | null;
  readonly geometry: PptxGeometry | null;
  readonly fill: PptxFill | null;
  readonly stroke: PptxStroke | null;
  readonly bodyProps: BodyProps;
  readonly lstStyle: LevelStyleMap;
}

interface PlaceholderRegistry {
  readonly byTypeIdx: ReadonlyMap<string, PlaceholderTemplate>;
  readonly byIdx: ReadonlyMap<string, PlaceholderTemplate>;
  readonly byType: ReadonlyMap<string, PlaceholderTemplate>;
}

interface ParsedSlideMaster {
  readonly path: string;
  readonly theme: PptxTheme;
  readonly clrMap: PptxColorMap;
  readonly background: PptxFill | null;
  readonly titleStyle: LevelStyleMap;
  readonly bodyStyle: LevelStyleMap;
  readonly otherStyle: LevelStyleMap;
  readonly placeholders: PlaceholderRegistry;
  readonly decorativeElements: readonly PptxElement[];
}

interface ParsedSlideLayout {
  readonly path: string;
  readonly master: ParsedSlideMaster;
  readonly clrMap: PptxColorMap;
  readonly background: PptxFill | null;
  readonly showMasterSp: boolean;
  readonly placeholders: PlaceholderRegistry;
  readonly decorativeElements: readonly PptxElement[];
}

function parseXfrm(xfrmNode: XmlNode | null): ParsedXfrm | null {
  if (!xfrmNode) return null;
  const off = child(xfrmNode, "off");
  const ext = child(xfrmNode, "ext");
  if (!off || !ext) return null;
  const xEmu = numAttr(off, "x");
  const yEmu = numAttr(off, "y");
  const wEmu = numAttr(ext, "cx");
  const hEmu = numAttr(ext, "cy");
  if (xEmu === undefined || yEmu === undefined || wEmu === undefined || hEmu === undefined) {
    return null;
  }
  const rotRaw = numAttr(xfrmNode, "rot") ?? 0;
  return {
    xEmu,
    yEmu,
    wEmu,
    hEmu,
    rotationDeg: round2(((angleToDeg(rotRaw) % 360) + 360) % 360),
    flipH: boolAttr(xfrmNode, "flipH") ?? false,
    flipV: boolAttr(xfrmNode, "flipV") ?? false,
  };
}

function parseGroupTransform(grpSpPr: XmlNode | null): GroupTransform | null {
  const xfrm = child(grpSpPr, "xfrm");
  if (!xfrm) return null;
  const off = child(xfrm, "off");
  const ext = child(xfrm, "ext");
  const chOff = child(xfrm, "chOff");
  const chExt = child(xfrm, "chExt");
  const offX = numAttr(off, "x");
  const offY = numAttr(off, "y");
  const extX = numAttr(ext, "cx");
  const extY = numAttr(ext, "cy");
  if (offX === undefined || offY === undefined || extX === undefined || extY === undefined) {
    return null;
  }
  const chOffX = numAttr(chOff, "x") ?? offX;
  const chOffY = numAttr(chOff, "y") ?? offY;
  const chExtX = numAttr(chExt, "cx") ?? extX;
  const chExtY = numAttr(chExt, "cy") ?? extY;
  const rotRaw = numAttr(xfrm, "rot") ?? 0;
  return {
    offX,
    offY,
    extX,
    extY,
    chOffX,
    chOffY,
    chExtX,
    chExtY,
    rotationDeg: round2(((angleToDeg(rotRaw) % 360) + 360) % 360),
    flipH: boolAttr(xfrm, "flipH") ?? false,
    flipV: boolAttr(xfrm, "flipV") ?? false,
  };
}

function applyGroupTransforms(
  raw: ParsedXfrm,
  transforms: readonly GroupTransform[],
): {
  readonly rect: PptxRect;
  readonly rotationDeg: number;
  readonly flipH: boolean;
  readonly flipV: boolean;
} {
  let x = raw.xEmu;
  let y = raw.yEmu;
  let w = raw.wEmu;
  let h = raw.hEmu;
  let rotationDeg = raw.rotationDeg;
  let flipH = raw.flipH;
  let flipV = raw.flipV;

  // Apply from innermost group outward.
  for (let i = transforms.length - 1; i >= 0; i -= 1) {
    const g = transforms[i]!;
    const sx = g.chExtX > 0 ? g.extX / g.chExtX : 1;
    const sy = g.chExtY > 0 ? g.extY / g.chExtY : 1;
    let relX = (x - g.chOffX) * sx;
    let relY = (y - g.chOffY) * sy;
    w *= sx;
    h *= sy;
    if (g.flipH) {
      relX = g.extX - relX - w;
      flipH = !flipH;
    }
    if (g.flipV) {
      relY = g.extY - relY - h;
      flipV = !flipV;
    }
    x = g.offX + relX;
    y = g.offY + relY;
    rotationDeg = round2((((rotationDeg + g.rotationDeg) % 360) + 360) % 360);
  }

  return {
    rect: {
      x: round2(emuToPx(x)),
      y: round2(emuToPx(y)),
      width: round2(Math.max(0, emuToPx(w))),
      height: round2(Math.max(0, emuToPx(h))),
    },
    rotationDeg,
    flipH,
    flipV,
  };
}

function mapAlign(raw: string | undefined): "left" | "center" | "right" | "justify" | undefined {
  switch (raw?.toLowerCase()) {
    case "l":
      return "left";
    case "ctr":
      return "center";
    case "r":
      return "right";
    case "just":
    case "justlow":
    case "dist":
      return "justify";
    default:
      return undefined;
  }
}

function mapAnchor(raw: string | undefined): "top" | "center" | "bottom" | undefined {
  switch (raw?.toLowerCase()) {
    case "t":
      return "top";
    case "ctr":
      return "center";
    case "b":
      return "bottom";
    default:
      return undefined;
  }
}

function parseSpacingPt(node: XmlNode | null): number | undefined {
  if (!node) return undefined;
  const pts = numAttr(child(node, "spcPts"), "val");
  if (pts !== undefined) return round2(ptFromHundredths(pts));
  return undefined;
}

function parseLineSpacing(node: XmlNode | null): number | undefined {
  if (!node) return undefined;
  const pct = numAttr(child(node, "spcPct"), "val");
  if (pct !== undefined && pct > 0) return round2(percentToFraction(pct));
  return undefined;
}

function parseRunStyle(
  rPr: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
): Omit<
  TextLevelStyle,
  "align" | "bullet" | "bulletAutoNum" | "spaceBeforePt" | "spaceAfterPt" | "lineSpacing"
> {
  if (!rPr) return {};
  const sz = numAttr(rPr, "sz");
  const bold = boolAttr(rPr, "b");
  const italic = boolAttr(rPr, "i");
  const uAttr = attr(rPr, "u");
  const underline = uAttr !== undefined ? uAttr.toLowerCase() !== "none" : undefined;
  const strikeAttr = attr(rPr, "strike");
  const strike = strikeAttr !== undefined ? strikeAttr.toLowerCase() !== "nostrike" : undefined;

  const solidFill = child(rPr, "solidFill");
  const color = solidFill
    ? (resolveColorFromContainer(solidFill, theme, clrMap) ?? undefined)
    : undefined;

  const latin = attr(child(rPr, "latin"), "typeface");
  const ea = attr(child(rPr, "ea"), "typeface");
  const cs = attr(child(rPr, "cs"), "typeface");
  const fontFamily = resolveThemeFont(latin ?? ea ?? cs, theme);

  return {
    ...(sz !== undefined && sz > 0 ? { fontSizePt: round2(ptFromHundredths(sz)) } : {}),
    ...(bold !== undefined ? { bold } : {}),
    ...(italic !== undefined ? { italic } : {}),
    ...(underline !== undefined ? { underline } : {}),
    ...(strike !== undefined ? { strike } : {}),
    ...(color ? { color } : {}),
    ...(fontFamily ? { fontFamily } : {}),
  };
}

function parseParagraphPropsStyle(
  pPr: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
): TextLevelStyle {
  if (!pPr) return {};
  const align = mapAlign(attr(pPr, "algn"));
  const spaceBeforePt = parseSpacingPt(child(pPr, "spcBef"));
  const spaceAfterPt = parseSpacingPt(child(pPr, "spcAft"));
  const lineSpacing = parseLineSpacing(child(pPr, "lnSpc"));

  let bullet: string | null | undefined;
  let bulletAutoNum: string | undefined;
  if (child(pPr, "buNone")) {
    bullet = null;
  } else {
    const buChar = child(pPr, "buChar");
    if (buChar) {
      bullet = attr(buChar, "char") ?? "•";
    } else {
      const buAutoNum = child(pPr, "buAutoNum");
      if (buAutoNum) {
        bulletAutoNum = attr(buAutoNum, "type") ?? "arabicPeriod";
      } else if (child(pPr, "buBlip")) {
        bullet = "•";
      }
    }
  }

  const defRPr = parseRunStyle(child(pPr, "defRPr"), theme, clrMap);

  return {
    ...(align ? { align } : {}),
    ...(bullet !== undefined ? { bullet } : {}),
    ...(bulletAutoNum ? { bulletAutoNum } : {}),
    ...(spaceBeforePt !== undefined ? { spaceBeforePt } : {}),
    ...(spaceAfterPt !== undefined ? { spaceAfterPt } : {}),
    ...(lineSpacing !== undefined ? { lineSpacing } : {}),
    ...defRPr,
  };
}

function parseLevelStyleMap(
  listNode: XmlNode | null,
  theme: PptxTheme,
  clrMap: PptxColorMap,
): LevelStyleMap {
  if (!listNode) return {};
  const map: Record<number, TextLevelStyle> = {};
  const defPPr = child(listNode, "defPPr");
  if (defPPr) {
    map[-1] = parseParagraphPropsStyle(defPPr, theme, clrMap);
  }
  for (let lvl = 1; lvl <= 9; lvl += 1) {
    const pPr = child(listNode, `lvl${lvl}pPr`);
    if (pPr) {
      map[lvl - 1] = parseParagraphPropsStyle(pPr, theme, clrMap);
    }
  }
  return map;
}

function mergeTextStyle(
  base: TextLevelStyle,
  override: TextLevelStyle | undefined,
): TextLevelStyle {
  if (!override) return base;
  return {
    align: override.align ?? base.align,
    bullet:
      override.bullet !== undefined
        ? override.bullet
        : override.bulletAutoNum
          ? undefined
          : base.bullet,
    bulletAutoNum:
      override.bullet === null ? undefined : (override.bulletAutoNum ?? base.bulletAutoNum),
    spaceBeforePt: override.spaceBeforePt ?? base.spaceBeforePt,
    spaceAfterPt: override.spaceAfterPt ?? base.spaceAfterPt,
    lineSpacing: override.lineSpacing ?? base.lineSpacing,
    fontSizePt: override.fontSizePt ?? base.fontSizePt,
    bold: override.bold ?? base.bold,
    italic: override.italic ?? base.italic,
    underline: override.underline ?? base.underline,
    strike: override.strike ?? base.strike,
    color: override.color ?? base.color,
    fontFamily: override.fontFamily ?? base.fontFamily,
  };
}

function parseBodyProps(txBody: XmlNode | null): BodyProps {
  const bodyPr = child(txBody, "bodyPr");
  if (!bodyPr) return {};
  const anchor = mapAnchor(attr(bodyPr, "anchor"));
  const lIns = numAttr(bodyPr, "lIns");
  const tIns = numAttr(bodyPr, "tIns");
  const rIns = numAttr(bodyPr, "rIns");
  const bIns = numAttr(bodyPr, "bIns");
  const hasInsets =
    lIns !== undefined || tIns !== undefined || rIns !== undefined || bIns !== undefined;
  const insets = hasInsets
    ? {
        l: round2(emuToPx(lIns ?? 91440)),
        t: round2(emuToPx(tIns ?? 45720)),
        r: round2(emuToPx(rIns ?? 91440)),
        b: round2(emuToPx(bIns ?? 45720)),
      }
    : undefined;
  const normAutofit = child(bodyPr, "normAutofit");
  const fontScaleRaw = numAttr(normAutofit, "fontScale");
  const fontScale =
    fontScaleRaw !== undefined && fontScaleRaw > 0
      ? round2(Math.min(1, Math.max(0.25, percentToFraction(fontScaleRaw))))
      : undefined;

  return {
    ...(anchor ? { anchor } : {}),
    ...(insets ? { insets } : {}),
    ...(fontScale !== undefined ? { fontScale } : {}),
  };
}

function formatAutoNumBullet(type: string, index: number): string {
  const n = index + 1;
  switch (type) {
    case "alphaLcPeriod":
      return `${String.fromCharCode(97 + ((n - 1) % 26))}.`;
    case "alphaUcPeriod":
      return `${String.fromCharCode(65 + ((n - 1) % 26))}.`;
    case "alphaLcParenR":
      return `${String.fromCharCode(97 + ((n - 1) % 26))})`;
    case "arabicParenR":
      return `${n})`;
    case "romanLcPeriod":
      return `${toRoman(n).toLowerCase()}.`;
    case "romanUcPeriod":
      return `${toRoman(n)}.`;
    default:
      return `${n}.`;
  }
}

function toRoman(num: number): string {
  const pairs: readonly [number, string][] = [
    [1000, "M"],
    [900, "CM"],
    [500, "D"],
    [400, "CD"],
    [100, "C"],
    [90, "XC"],
    [50, "L"],
    [40, "XL"],
    [10, "X"],
    [9, "IX"],
    [5, "V"],
    [4, "IV"],
    [1, "I"],
  ];
  let remaining = Math.max(1, Math.min(3999, num));
  let out = "";
  for (const [value, symbol] of pairs) {
    while (remaining >= value) {
      out += symbol;
      remaining -= value;
    }
  }
  return out;
}

function extractPlaceholderKey(
  spNode: XmlNode,
): { readonly type: string | null; readonly idx: string | null } | null {
  const nvPr = child(child(spNode, "nvSpPr"), "nvPr");
  const ph = child(nvPr, "ph");
  if (!ph) return null;
  return {
    type: attr(ph, "type")?.toLowerCase() ?? null,
    idx: attr(ph, "idx") ?? null,
  };
}

function findPlaceholder(
  registry: PlaceholderRegistry | null,
  ph: { readonly type: string | null; readonly idx: string | null } | null,
): PlaceholderTemplate | null {
  if (!registry || !ph) return null;
  if (ph.type && ph.idx) {
    const exact = registry.byTypeIdx.get(`${ph.type}#${ph.idx}`);
    if (exact) return exact;
  }
  if (ph.idx) {
    const byIdx = registry.byIdx.get(ph.idx);
    if (byIdx) return byIdx;
  }
  if (ph.type) {
    const byType = registry.byType.get(ph.type);
    if (byType) return byType;
    if (ph.type === "ctrtitle") {
      return registry.byType.get("title") ?? null;
    }
    if (ph.type === "obj") {
      return registry.byType.get("body") ?? null;
    }
  }
  // When `<p:ph/>` has neither type nor idx, OOXML defaults to body placeholder.
  if (!ph.type && !ph.idx) {
    return registry.byType.get("body") ?? registry.byType.get("obj") ?? null;
  }
  return null;
}

function defaultFontSizeForPlaceholder(phType: string | null): number {
  switch (phType) {
    case "title":
    case "ctrtitle":
      return 44;
    case "subtitle":
      return 24;
    case "ftr":
    case "dt":
    case "sldnum":
      return 12;
    default:
      return 18;
  }
}

function parseTextBody(input: {
  readonly txBody: XmlNode | null;
  readonly phType: string | null;
  readonly theme: PptxTheme;
  readonly clrMap: PptxColorMap;
  readonly masterTxStyle: LevelStyleMap;
  readonly masterPh?: PlaceholderTemplate | null;
  readonly layoutPh?: PlaceholderTemplate | null;
  readonly styleFontColor?: string;
  readonly fallbackFontSizePt?: number;
}): PptxTextBody | undefined {
  const { txBody, phType, theme, clrMap, masterTxStyle, masterPh, layoutPh, styleFontColor } =
    input;
  if (!txBody) return undefined;

  const shapeBodyProps = parseBodyProps(txBody);
  const shapeLstStyle = parseLevelStyleMap(child(txBody, "lstStyle"), theme, clrMap);

  const anchor =
    shapeBodyProps.anchor ?? layoutPh?.bodyProps.anchor ?? masterPh?.bodyProps.anchor ?? "top";
  const insets = shapeBodyProps.insets ??
    layoutPh?.bodyProps.insets ??
    masterPh?.bodyProps.insets ?? {
      l: DEFAULT_INSET_LR,
      t: DEFAULT_INSET_TB,
      r: DEFAULT_INSET_LR,
      b: DEFAULT_INSET_TB,
    };
  const fontScale =
    shapeBodyProps.fontScale ?? layoutPh?.bodyProps.fontScale ?? masterPh?.bodyProps.fontScale ?? 1;

  const defaultTextColor =
    styleFontColor ??
    (resolveSchemeColorHex("tx1", theme, clrMap)
      ? `#${resolveSchemeColorHex("tx1", theme, clrMap)!}`
      : "#111111");
  const defaultSize = input.fallbackFontSizePt ?? defaultFontSizeForPlaceholder(phType);
  const defaultFont =
    phType === "title" || phType === "ctrtitle" ? theme.majorFont.latin : theme.minorFont.latin;

  const pNodes = children(txBody, "p");
  const paragraphs: PptxRichParagraph[] = [];
  const autoNumCounters = new Map<number, number>();

  for (const pNode of pNodes) {
    const pPr = child(pNode, "pPr");
    const levelRaw = numAttr(pPr, "lvl") ?? 0;
    const level = Math.max(0, Math.min(8, Math.round(levelRaw)));
    const pPrStyle = parseParagraphPropsStyle(pPr, theme, clrMap);

    let resolved: TextLevelStyle = {};
    resolved = mergeTextStyle(resolved, masterTxStyle[-1]);
    resolved = mergeTextStyle(resolved, masterTxStyle[level]);
    resolved = mergeTextStyle(resolved, masterPh?.lstStyle[-1]);
    resolved = mergeTextStyle(resolved, masterPh?.lstStyle[level]);
    resolved = mergeTextStyle(resolved, layoutPh?.lstStyle[-1]);
    resolved = mergeTextStyle(resolved, layoutPh?.lstStyle[level]);
    resolved = mergeTextStyle(resolved, shapeLstStyle[-1]);
    resolved = mergeTextStyle(resolved, shapeLstStyle[level]);
    resolved = mergeTextStyle(resolved, pPrStyle);

    const runs: PptxTextRun[] = [];
    for (const ch of expandChildren(pNode)) {
      if (ch.name === "r" || ch.name === "fld") {
        const tNode = child(ch, "t");
        const text = tNode?.text ?? "";
        if (!text) continue;
        const rPr = parseRunStyle(child(ch, "rPr"), theme, clrMap);
        const fontSizePt = rPr.fontSizePt ?? resolved.fontSizePt ?? defaultSize;
        const bold = rPr.bold ?? resolved.bold;
        const italic = rPr.italic ?? resolved.italic;
        const underline = rPr.underline ?? resolved.underline;
        const strike = rPr.strike ?? resolved.strike;
        const color = rPr.color ?? resolved.color ?? defaultTextColor;
        const fontFamily = rPr.fontFamily ?? resolved.fontFamily ?? defaultFont;
        runs.push({
          text,
          fontSizePt,
          ...(bold ? { bold: true } : {}),
          ...(italic ? { italic: true } : {}),
          ...(underline ? { underline: true } : {}),
          ...(strike ? { strike: true } : {}),
          ...(color ? { color } : {}),
          ...(fontFamily ? { fontFamily } : {}),
        });
      } else if (ch.name === "br") {
        const rPr = parseRunStyle(child(ch, "rPr"), theme, clrMap);
        runs.push({
          text: "\n",
          fontSizePt: rPr.fontSizePt ?? resolved.fontSizePt ?? defaultSize,
          isLineBreak: true,
        });
      }
    }

    if (runs.length === 0) continue;

    let bullet: string | null | undefined = resolved.bullet;
    if (bullet === undefined && resolved.bulletAutoNum) {
      const count = autoNumCounters.get(level) ?? 0;
      autoNumCounters.set(level, count + 1);
      bullet = formatAutoNumBullet(resolved.bulletAutoNum, count);
    }

    paragraphs.push({
      align: resolved.align ?? (phType === "ctrtitle" || phType === "subtitle" ? "center" : "left"),
      level,
      ...(bullet !== undefined ? { bullet } : {}),
      ...(resolved.spaceBeforePt !== undefined ? { spaceBeforePt: resolved.spaceBeforePt } : {}),
      ...(resolved.spaceAfterPt !== undefined ? { spaceAfterPt: resolved.spaceAfterPt } : {}),
      ...(resolved.lineSpacing !== undefined ? { lineSpacing: resolved.lineSpacing } : {}),
      runs,
    });
  }

  if (paragraphs.length === 0) return undefined;

  return {
    anchor,
    insets,
    fontScale,
    paragraphs,
  };
}

function makeBlipResolver(
  partPath: string,
  rels: ReadonlyMap<string, OoxmlRelationship>,
  mediaMap: ReadonlyMap<string, PptxExtractedImageEntry>,
): BlipResolver {
  return (embedId: string): string | null => {
    const rel = rels.get(embedId);
    if (!rel || rel.external) return null;
    const targetPath = resolveOoxmlTarget(partPath, rel.target);
    if (!targetPath) return null;
    return mediaMap.get(targetPath)?.uri ?? null;
  };
}

function inferEmbeddedMediaMime(path: string): string | null {
  const dot = path.lastIndexOf(".");
  if (dot <= 0) return null;
  return EMBEDDED_MEDIA_MIME_BY_EXTENSION.get(path.slice(dot).toLowerCase()) ?? null;
}

interface ParseTreeContext {
  readonly partPath: string;
  readonly rels: ReadonlyMap<string, OoxmlRelationship>;
  readonly theme: PptxTheme;
  readonly clrMap: PptxColorMap;
  readonly mediaMap: ReadonlyMap<string, PptxExtractedImageEntry>;
  readonly embeddedMediaMap: ReadonlyMap<string, PptxExtractedEmbeddedMediaEntry>;
  readonly master: ParsedSlideMaster | null;
  readonly layout: ParsedSlideLayout | null;
  readonly skipPlaceholders: boolean;
  readonly spidPrefix: string;
  readonly mediaHints?: ReadonlyMap<string, MediaPlaybackHint>;
}

function resolveEmbeddedMediaOnPic(
  picNode: XmlNode,
  ctx: ParseTreeContext,
): {
  readonly kind: "video" | "audio";
  readonly mediaEntryPath: string;
  readonly mimeType: string;
  readonly sizeBytes?: number;
} | null {
  const nvPicPr = child(picNode, "nvPicPr");
  const nvPr = child(nvPicPr, "nvPr");
  if (!nvPr) return null;

  const videoFiles = descendants(nvPr, "videoFile");
  const audioFiles = descendants(nvPr, "audioFile");
  const p14Medias = descendants(nvPr, "media");

  const candidateRelIds: { readonly relId: string; readonly hintKind: "video" | "audio" | null }[] =
    [];

  // Prefer `<p14:media r:embed="..."/>` first because PowerPoint stores embedded media target there.
  for (const mediaNode of p14Medias) {
    const embedId = attr(mediaNode, "r:embed", "embed", "r:link", "link");
    if (embedId) candidateRelIds.push({ relId: embedId, hintKind: null });
  }
  for (const videoNode of videoFiles) {
    const relId = attr(videoNode, "r:embed", "embed", "r:link", "link");
    if (relId) candidateRelIds.push({ relId, hintKind: "video" });
  }
  for (const audioNode of audioFiles) {
    const relId = attr(audioNode, "r:embed", "embed", "r:link", "link");
    if (relId) candidateRelIds.push({ relId, hintKind: "audio" });
  }

  if (candidateRelIds.length === 0) return null;

  for (const candidate of candidateRelIds) {
    const rel = ctx.rels.get(candidate.relId);
    if (!rel || rel.external) continue;
    const targetPath = resolveOoxmlTarget(ctx.partPath, rel.target);
    if (!targetPath) continue;

    const catalogEntry = ctx.embeddedMediaMap.get(targetPath);
    const inferredMime = catalogEntry?.mimeType ?? inferEmbeddedMediaMime(targetPath);
    const relTypeLower = rel.type.toLowerCase();
    const mimeType = inferredMime ?? "application/octet-stream";

    const kind: "video" | "audio" =
      mimeType.startsWith("audio/") ||
      ((candidate.hintKind === "audio" || relTypeLower.endsWith("/audio")) &&
        !mimeType.startsWith("video/"))
        ? "audio"
        : "video";

    return {
      kind,
      mediaEntryPath: catalogEntry?.entryPath ?? targetPath,
      mimeType,
      ...(catalogEntry ? { sizeBytes: catalogEntry.sizeBytes } : {}),
    };
  }

  return null;
}

function parseTableElement(
  graphicFrame: XmlNode,
  spid: string,
  groupSpids: readonly string[],
  groupTransforms: readonly GroupTransform[],
  ctx: ParseTreeContext,
): PptxTableElement | null {
  const tbl = firstDescendant(graphicFrame, "tbl");
  if (!tbl) return null;

  const rawXfrm = parseXfrm(child(graphicFrame, "xfrm"));
  if (!rawXfrm) return null;
  const { rect } = applyGroupTransforms(rawXfrm, groupTransforms);
  if (rect.width <= 0 && rect.height <= 0) return null;

  const tblPr = child(tbl, "tblPr");
  const firstRowHighlight = boolAttr(tblPr, "firstRow") ?? false;
  const bandRowHighlight = boolAttr(tblPr, "bandRow") ?? false;

  const gridCols = children(child(tbl, "tblGrid"), "gridCol").slice(0, MAX_TABLE_COLS);
  const rawWidths = gridCols.map((col) => Math.max(0, emuToPx(numAttr(col, "w") ?? 0)));
  const sumRawWidths = rawWidths.reduce((sum, w) => sum + w, 0);
  const columnWidths =
    rawWidths.length > 0 && sumRawWidths > 0 && rect.width > 0
      ? rawWidths.map((w) => round2((w / sumRawWidths) * rect.width))
      : rawWidths.map(round2);

  const resolveBlip = makeBlipResolver(ctx.partPath, ctx.rels, ctx.mediaMap);
  const accent1Hex = resolveSchemeColorHex("accent1", ctx.theme, ctx.clrMap) ?? "4472c4";
  const lt2Hex = resolveSchemeColorHex("lt2", ctx.theme, ctx.clrMap) ?? "e7e6e6";

  const trNodes = children(tbl, "tr").slice(0, MAX_TABLE_ROWS);
  const rows: PptxSceneTableRow[] = [];

  for (let rowIndex = 0; rowIndex < trNodes.length; rowIndex += 1) {
    const tr = trNodes[rowIndex]!;
    const height = round2(Math.max(16, emuToPx(numAttr(tr, "h") ?? 370840)));
    const tcNodes = children(tr, "tc").slice(0, MAX_TABLE_COLS);
    const cells: PptxSceneTableCell[] = [];

    for (const tc of tcNodes) {
      const colSpan = Math.max(1, Math.round(numAttr(tc, "gridSpan") ?? 1));
      const rowSpan = Math.max(1, Math.round(numAttr(tc, "rowSpan") ?? 1));
      const merged = boolAttr(tc, "hMerge") === true || boolAttr(tc, "vMerge") === true;

      const tcPr = child(tc, "tcPr");
      let fill = parseFill(tcPr, ctx.theme, ctx.clrMap, resolveBlip) ?? undefined;
      if (!fill) {
        if (firstRowHighlight && rowIndex === 0) {
          fill = { kind: "solid", color: `#${accent1Hex}` };
        } else if (bandRowHighlight && rowIndex % 2 === 1) {
          fill = { kind: "solid", color: `#${lt2Hex}` };
        }
      }

      const stroke =
        parseStroke(child(tcPr, "lnB"), ctx.theme, ctx.clrMap) ??
        parseStroke(child(tcPr, "lnR"), ctx.theme, ctx.clrMap) ??
        parseStroke(child(tcPr, "lnT"), ctx.theme, ctx.clrMap) ??
        parseStroke(child(tcPr, "lnL"), ctx.theme, ctx.clrMap) ??
        undefined;

      const txBody = parseTextBody({
        txBody: child(tc, "txBody"),
        phType: null,
        theme: ctx.theme,
        clrMap: ctx.clrMap,
        masterTxStyle: ctx.master?.otherStyle ?? {},
        ...(firstRowHighlight &&
        rowIndex === 0 &&
        !parseFill(tcPr, ctx.theme, ctx.clrMap, resolveBlip)
          ? { styleFontColor: "#ffffff" }
          : {}),
        fallbackFontSizePt: 14,
      });

      const text = txBody
        ? txBody.paragraphs
            .map((p) => p.runs.map((r) => r.text).join(""))
            .join("\n")
            .trim()
        : "";

      cells.push({
        colSpan,
        rowSpan,
        ...(merged ? { merged: true } : {}),
        ...(fill ? { fill } : {}),
        ...(stroke ? { stroke } : {}),
        ...(txBody ? { textBody: txBody } : {}),
        text,
      });
    }

    rows.push({ height, cells });
  }

  return {
    kind: "table",
    spid,
    ...(groupSpids.length > 0 ? { groupSpids } : {}),
    rect,
    columnWidths,
    rows,
  };
}

function parseSpTreeElements(
  containerNode: XmlNode,
  ctx: ParseTreeContext,
  groupTransforms: readonly GroupTransform[],
  groupSpids: readonly string[],
  out: PptxElement[],
): void {
  const resolveBlip = makeBlipResolver(ctx.partPath, ctx.rels, ctx.mediaMap);

  for (const node of expandChildren(containerNode)) {
    switch (node.name) {
      case "grpSp": {
        const nvGrp = child(node, "nvGrpSpPr");
        const cNvPr = child(nvGrp, "cNvPr");
        const groupId = attr(cNvPr, "id");
        const gTransform = parseGroupTransform(child(node, "grpSpPr"));
        const nextTransforms = gTransform ? [...groupTransforms, gTransform] : groupTransforms;
        const nextGroupSpids = groupId
          ? [...groupSpids, `${ctx.spidPrefix}${groupId}`]
          : groupSpids;
        parseSpTreeElements(node, ctx, nextTransforms, nextGroupSpids, out);
        break;
      }

      case "sp":
      case "cxnSp": {
        const isConnector = node.name === "cxnSp";
        const ph = isConnector ? null : extractPlaceholderKey(node);
        if (ctx.skipPlaceholders && ph !== null) break;

        const nvPrContainer = child(node, isConnector ? "nvCxnSpPr" : "nvSpPr");
        const cNvPr = child(nvPrContainer, "cNvPr");
        if (boolAttr(cNvPr, "hidden") === true) break;
        const rawId = attr(cNvPr, "id") ?? `el-${out.length}`;
        const spid = `${ctx.spidPrefix}${rawId}`;

        const layoutPh = findPlaceholder(ctx.layout?.placeholders ?? null, ph);
        const masterPh = findPlaceholder(ctx.master?.placeholders ?? null, ph);

        const spPr = child(node, "spPr");
        const rawXfrm = parseXfrm(child(spPr, "xfrm")) ?? layoutPh?.xfrm ?? masterPh?.xfrm ?? null;
        if (!rawXfrm) break;
        const { rect, rotationDeg, flipH, flipV } = applyGroupTransforms(rawXfrm, groupTransforms);
        if (!isConnector && rect.width <= 0 && rect.height <= 0) break;
        if (isConnector && rect.width === 0 && rect.height === 0) break;

        const styleNode = child(node, "style");
        const geometry: PptxGeometry =
          parseGeometry(spPr, rawXfrm.wEmu, rawXfrm.hEmu) ??
          layoutPh?.geometry ??
          masterPh?.geometry ??
          (isConnector ? { kind: "line", x1: 0, y1: 0, x2: 1, y2: 1 } : { kind: "rect" });

        const fill: PptxFill = parseFill(spPr, ctx.theme, ctx.clrMap, resolveBlip) ??
          parseStyleRefFill(styleNode, ctx.theme, ctx.clrMap, resolveBlip) ??
          layoutPh?.fill ??
          masterPh?.fill ?? { kind: "none" };

        const stroke: PptxStroke | undefined =
          parseStroke(child(spPr, "ln"), ctx.theme, ctx.clrMap) ??
          parseStyleRefStroke(styleNode, ctx.theme, ctx.clrMap) ??
          layoutPh?.stroke ??
          masterPh?.stroke ??
          undefined;

        const fontRef = child(styleNode, "fontRef");
        const styleFontColor =
          resolveColorFromContainer(fontRef, ctx.theme, ctx.clrMap) ?? undefined;

        const phType = ph?.type ?? layoutPh?.type ?? masterPh?.type ?? null;
        const masterTxStyle =
          phType === "title" || phType === "ctrtitle"
            ? (ctx.master?.titleStyle ?? {})
            : ph !== null
              ? (ctx.master?.bodyStyle ?? {})
              : (ctx.master?.otherStyle ?? {});

        const textBody = isConnector
          ? undefined
          : parseTextBody({
              txBody: child(node, "txBody"),
              phType,
              theme: ctx.theme,
              clrMap: ctx.clrMap,
              masterTxStyle,
              masterPh,
              layoutPh,
              ...(styleFontColor ? { styleFontColor } : {}),
            });

        // Skip empty non-visible placeholders (e.g. blank footer/date/slide-number slots).
        if (fill.kind === "none" && !stroke && !textBody) break;

        const element: PptxShapeElement = {
          kind: "shape",
          spid,
          ...(groupSpids.length > 0 ? { groupSpids } : {}),
          rect,
          rotationDeg,
          ...(flipH ? { flipH: true } : {}),
          ...(flipV ? { flipV: true } : {}),
          geometry,
          fill,
          ...(stroke ? { stroke } : {}),
          ...(textBody ? { textBody } : {}),
        };
        out.push(element);
        break;
      }

      case "pic": {
        const nvPicPr = child(node, "nvPicPr");
        const cNvPr = child(nvPicPr, "cNvPr");
        if (boolAttr(cNvPr, "hidden") === true) break;
        const rawId = attr(cNvPr, "id") ?? `pic-${out.length}`;
        const spid = `${ctx.spidPrefix}${rawId}`;

        const spPr = child(node, "spPr");
        const rawXfrm = parseXfrm(child(spPr, "xfrm"));
        if (!rawXfrm) break;
        const { rect, rotationDeg, flipH, flipV } = applyGroupTransforms(rawXfrm, groupTransforms);
        if (rect.width <= 0 || rect.height <= 0) break;

        const blipFill = child(node, "blipFill");
        const posterUri = resolveBlipUri(blipFill, resolveBlip) ?? undefined;
        const alt = attr(cNvPr, "descr")?.trim() || attr(cNvPr, "name")?.trim() || undefined;

        const embeddedAv = resolveEmbeddedMediaOnPic(node, ctx);
        if (embeddedAv) {
          const hint = ctx.mediaHints?.get(spid);
          if (embeddedAv.kind === "video") {
            const videoEl: PptxVideoElement = {
              kind: "video",
              spid,
              ...(groupSpids.length > 0 ? { groupSpids } : {}),
              rect,
              rotationDeg,
              ...(posterUri ? { posterUri } : {}),
              mediaEntryPath: embeddedAv.mediaEntryPath,
              mimeType: embeddedAv.mimeType,
              ...(embeddedAv.sizeBytes !== undefined ? { sizeBytes: embeddedAv.sizeBytes } : {}),
              ...(hint?.autoPlay ? { autoPlay: true } : {}),
              ...(hint?.loop ? { loop: true } : {}),
              ...(alt ? { title: alt } : {}),
            };
            out.push(videoEl);
          } else {
            const audioEl: PptxAudioElement = {
              kind: "audio",
              spid,
              ...(groupSpids.length > 0 ? { groupSpids } : {}),
              rect,
              mediaEntryPath: embeddedAv.mediaEntryPath,
              mimeType: embeddedAv.mimeType,
              ...(embeddedAv.sizeBytes !== undefined ? { sizeBytes: embeddedAv.sizeBytes } : {}),
              ...(hint?.autoPlay ? { autoPlay: true } : {}),
              ...(hint?.loop ? { loop: true } : {}),
              ...(alt ? { title: alt } : {}),
            };
            out.push(audioEl);
          }
          break;
        }

        if (!posterUri) break;
        const crop = parseCropRect(blipFill);
        const rawGeom = parseGeometry(spPr, rawXfrm.wEmu, rawXfrm.hEmu);
        const geometry = rawGeom && rawGeom.kind !== "rect" ? rawGeom : undefined;

        const picEl: PptxPictureElement = {
          kind: "picture",
          spid,
          ...(groupSpids.length > 0 ? { groupSpids } : {}),
          rect,
          rotationDeg,
          ...(flipH ? { flipH: true } : {}),
          ...(flipV ? { flipV: true } : {}),
          uri: posterUri,
          ...(crop ? { crop } : {}),
          ...(geometry ? { geometry } : {}),
          ...(alt ? { alt } : {}),
        };
        out.push(picEl);
        break;
      }

      case "graphicFrame": {
        const nvGf = child(node, "nvGraphicFramePr");
        const cNvPr = child(nvGf, "cNvPr");
        if (boolAttr(cNvPr, "hidden") === true) break;
        const rawId = attr(cNvPr, "id") ?? `tbl-${out.length}`;
        const spid = `${ctx.spidPrefix}${rawId}`;
        const table = parseTableElement(node, spid, groupSpids, groupTransforms, ctx);
        if (table) out.push(table);
        break;
      }

      default:
        break;
    }
  }
}

function collectPlaceholders(
  spTree: XmlNode | null,
  partPath: string,
  rels: ReadonlyMap<string, OoxmlRelationship>,
  theme: PptxTheme,
  clrMap: PptxColorMap,
  mediaMap: ReadonlyMap<string, PptxExtractedImageEntry>,
): PlaceholderRegistry {
  const byTypeIdx = new Map<string, PlaceholderTemplate>();
  const byIdx = new Map<string, PlaceholderTemplate>();
  const byType = new Map<string, PlaceholderTemplate>();
  if (!spTree) return { byTypeIdx, byIdx, byType };

  const resolveBlip = makeBlipResolver(partPath, rels, mediaMap);
  for (const sp of children(spTree, "sp")) {
    const ph = extractPlaceholderKey(sp);
    if (!ph) continue;
    const spPr = child(sp, "spPr");
    const xfrm = parseXfrm(child(spPr, "xfrm"));
    const styleNode = child(sp, "style");
    const txBody = child(sp, "txBody");

    const template: PlaceholderTemplate = {
      type: ph.type,
      idx: ph.idx,
      xfrm,
      geometry: parseGeometry(spPr, xfrm?.wEmu, xfrm?.hEmu),
      fill:
        parseFill(spPr, theme, clrMap, resolveBlip) ??
        parseStyleRefFill(styleNode, theme, clrMap, resolveBlip),
      stroke:
        parseStroke(child(spPr, "ln"), theme, clrMap) ??
        parseStyleRefStroke(styleNode, theme, clrMap),
      bodyProps: parseBodyProps(txBody),
      lstStyle: parseLevelStyleMap(child(txBody, "lstStyle"), theme, clrMap),
    };

    if (ph.type && ph.idx) byTypeIdx.set(`${ph.type}#${ph.idx}`, template);
    if (ph.idx && !byIdx.has(ph.idx)) byIdx.set(ph.idx, template);
    if (ph.type && !byType.has(ph.type)) byType.set(ph.type, template);
  }

  return { byTypeIdx, byIdx, byType };
}

function extractNotesText(notesXml: string): string {
  const root = parseXml(notesXml);
  if (!root) return "";
  const spTree = child(child(root, "cSld"), "spTree");
  if (!spTree) return "";
  const lines: string[] = [];

  for (const sp of descendants(spTree, "sp")) {
    const ph = extractPlaceholderKey(sp);
    if (
      ph?.type === "sldnum" ||
      ph?.type === "sldimg" ||
      ph?.type === "hdr" ||
      ph?.type === "ftr" ||
      ph?.type === "dt"
    ) {
      continue;
    }
    const txBody = child(sp, "txBody");
    for (const p of children(txBody, "p")) {
      let line = "";
      for (const ch of expandChildren(p)) {
        if (ch.name === "r" || ch.name === "fld") {
          line += child(ch, "t")?.text ?? "";
        } else if (ch.name === "br") {
          line += "\n";
        } else if (ch.name === "tab") {
          line += "\t";
        }
      }
      const trimmed = line.replace(/[ \t]+$/gm, "").trim();
      if (trimmed) lines.push(trimmed);
    }
  }

  return lines.join("\n").trim();
}

function findRelTarget(
  partPath: string,
  rels: ReadonlyMap<string, OoxmlRelationship>,
  typeSuffix: string,
  targetPattern: RegExp,
): string | null {
  for (const rel of rels.values()) {
    if (rel.external) continue;
    if (rel.type.toLowerCase().endsWith(typeSuffix) || targetPattern.test(rel.target)) {
      const resolved = resolveOoxmlTarget(partPath, rel.target);
      if (resolved) return resolved;
    }
  }
  return null;
}

function parsePresentationMeta(
  presentationXml: string | null,
  presentationRels: ReadonlyMap<string, OoxmlRelationship>,
  entryPaths: readonly string[],
): { readonly width: number; readonly height: number; readonly slidePaths: readonly string[] } {
  let width = DEFAULT_SLIDE_WIDTH;
  let height = DEFAULT_SLIDE_HEIGHT;
  const slidePaths: string[] = [];

  if (presentationXml) {
    const root = parseXml(presentationXml);
    const sldSz = child(root, "sldSz");
    const cx = numAttr(sldSz, "cx");
    const cy = numAttr(sldSz, "cy");
    if (cx !== undefined && cy !== undefined && cx > 0 && cy > 0) {
      width = round2(emuToPx(cx));
      height = round2(emuToPx(cy));
    }

    const sldIdLst = child(root, "sldIdLst");
    const seen = new Set<string>();
    for (const sldId of children(sldIdLst, "sldId")) {
      const relId = attr(sldId, "r:id", "id");
      if (!relId) continue;
      const rel = presentationRels.get(relId);
      if (!rel || rel.external) continue;
      const resolved = resolveOoxmlTarget("ppt/presentation.xml", rel.target);
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        slidePaths.push(resolved);
      }
    }
  }

  if (slidePaths.length === 0) {
    const discovered = entryPaths
      .map((path) => {
        const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(path);
        return match ? { path, order: Number.parseInt(match[1]!, 10) } : null;
      })
      .filter((item): item is { readonly path: string; readonly order: number } => item !== null);
    discovered.sort((a, b) => a.order - b.order);
    for (const item of discovered) {
      slidePaths.push(item.path);
    }
  }

  return { width, height, slidePaths };
}

export function parsePptxSceneFromExtractedPackage(
  pkg: PptxExtractedPackageInput,
  options?: { readonly signal?: AbortSignal },
): PptxSceneDeck {
  options?.signal?.throwIfAborted();

  const xmlMap = new Map<string, string>();
  for (const [rawPath, xml] of Object.entries(pkg.xmlEntries)) {
    xmlMap.set(normalizeZipPath(rawPath), xml);
  }
  const mediaMap = new Map<string, PptxExtractedImageEntry>();
  for (const [rawPath, media] of Object.entries(pkg.mediaEntries)) {
    mediaMap.set(normalizeZipPath(rawPath), media);
  }
  const embeddedMediaMap = new Map<string, PptxExtractedEmbeddedMediaEntry>();
  if (pkg.embeddedMedia) {
    for (const [rawPath, media] of Object.entries(pkg.embeddedMedia)) {
      embeddedMediaMap.set(normalizeZipPath(rawPath), media);
    }
  }

  const relsCache = new Map<string, ReadonlyMap<string, OoxmlRelationship>>();
  const getRels = (partPath: string): ReadonlyMap<string, OoxmlRelationship> => {
    const key = relsPathForPart(partPath);
    const cached = relsCache.get(key);
    if (cached) return cached;
    const xml = xmlMap.get(key);
    const parsed = xml ? parseRelationships(xml) : new Map<string, OoxmlRelationship>();
    relsCache.set(key, parsed);
    return parsed;
  };

  const presentationXml = xmlMap.get("ppt/presentation.xml") ?? null;
  const presentationRels = getRels("ppt/presentation.xml");
  const { width, height, slidePaths } = parsePresentationMeta(presentationXml, presentationRels, [
    ...xmlMap.keys(),
  ]);

  const existingSlidePaths = slidePaths.filter((path) => xmlMap.has(path));
  if (existingSlidePaths.length === 0) {
    throw new Error("This file does not contain any readable slides.");
  }

  const totalSlideCount = existingSlidePaths.length;
  const truncatedSlides = totalSlideCount > MAX_SLIDES;
  const boundedSlidePaths = existingSlidePaths.slice(0, MAX_SLIDES);

  const themeCache = new Map<string, PptxTheme>();
  const getTheme = (themePath: string | null): PptxTheme => {
    const resolvedPath =
      themePath ??
      findRelTarget("ppt/presentation.xml", presentationRels, "/theme", /theme\/theme\d*\.xml$/i) ??
      (xmlMap.has("ppt/theme/theme1.xml") ? "ppt/theme/theme1.xml" : null);
    if (!resolvedPath) return DEFAULT_PPTX_THEME;
    const cached = themeCache.get(resolvedPath);
    if (cached) return cached;
    const parsed = parseThemeXml(xmlMap.get(resolvedPath) ?? null);
    themeCache.set(resolvedPath, parsed);
    return parsed;
  };

  const masterCache = new Map<string, ParsedSlideMaster>();
  const getSlideMaster = (masterPath: string | null): ParsedSlideMaster => {
    const key = masterPath ?? "__default_master__";
    const cached = masterCache.get(key);
    if (cached) return cached;

    if (!masterPath || !xmlMap.has(masterPath)) {
      const theme = getTheme(null);
      const fallback: ParsedSlideMaster = {
        path: key,
        theme,
        clrMap: DEFAULT_COLOR_MAP,
        background: null,
        titleStyle: {},
        bodyStyle: {},
        otherStyle: {},
        placeholders: { byTypeIdx: new Map(), byIdx: new Map(), byType: new Map() },
        decorativeElements: [],
      };
      masterCache.set(key, fallback);
      return fallback;
    }

    const masterRels = getRels(masterPath);
    const themePath = findRelTarget(masterPath, masterRels, "/theme", /theme\/theme\d*\.xml$/i);
    const theme = getTheme(themePath);
    const root = parseXml(xmlMap.get(masterPath)!);
    const clrMap = parseColorMap(child(root, "clrMap"), DEFAULT_COLOR_MAP);

    const cSld = child(root, "cSld");
    const resolveBlip = makeBlipResolver(masterPath, masterRels, mediaMap);
    const background = parseBackgroundFill(child(cSld, "bg"), theme, clrMap, resolveBlip);

    const txStyles = child(root, "txStyles");
    const titleStyle = parseLevelStyleMap(child(txStyles, "titleStyle"), theme, clrMap);
    const bodyStyle = parseLevelStyleMap(child(txStyles, "bodyStyle"), theme, clrMap);
    const otherStyle = parseLevelStyleMap(child(txStyles, "otherStyle"), theme, clrMap);

    const spTree = child(cSld, "spTree");
    const placeholders = collectPlaceholders(
      spTree,
      masterPath,
      masterRels,
      theme,
      clrMap,
      mediaMap,
    );

    const decorativeElements: PptxElement[] = [];
    if (spTree) {
      parseSpTreeElements(
        spTree,
        {
          partPath: masterPath,
          rels: masterRels,
          theme,
          clrMap,
          mediaMap,
          embeddedMediaMap,
          master: null,
          layout: null,
          skipPlaceholders: true,
          spidPrefix: "master-",
        },
        [],
        [],
        decorativeElements,
      );
    }

    const parsed: ParsedSlideMaster = {
      path: masterPath,
      theme,
      clrMap,
      background,
      titleStyle,
      bodyStyle,
      otherStyle,
      placeholders,
      decorativeElements,
    };
    masterCache.set(key, parsed);
    return parsed;
  };

  const layoutCache = new Map<string, ParsedSlideLayout>();
  const getSlideLayout = (layoutPath: string | null): ParsedSlideLayout => {
    const key = layoutPath ?? "__default_layout__";
    const cached = layoutCache.get(key);
    if (cached) return cached;

    if (!layoutPath || !xmlMap.has(layoutPath)) {
      const defaultMasterPath =
        findRelTarget(
          "ppt/presentation.xml",
          presentationRels,
          "/slidemaster",
          /slidemasters\/slidemaster\d+\.xml$/i,
        ) ??
        (xmlMap.has("ppt/slidemasters/slidemaster1.xml")
          ? "ppt/slidemasters/slidemaster1.xml"
          : null);
      const master = getSlideMaster(defaultMasterPath);
      const fallback: ParsedSlideLayout = {
        path: key,
        master,
        clrMap: master.clrMap,
        background: null,
        showMasterSp: true,
        placeholders: { byTypeIdx: new Map(), byIdx: new Map(), byType: new Map() },
        decorativeElements: [],
      };
      layoutCache.set(key, fallback);
      return fallback;
    }

    const layoutRels = getRels(layoutPath);
    const masterPath = findRelTarget(
      layoutPath,
      layoutRels,
      "/slidemaster",
      /slidemasters\/slidemaster\d+\.xml$/i,
    );
    const master = getSlideMaster(masterPath);
    const root = parseXml(xmlMap.get(layoutPath)!);

    const overrideMapNode = child(child(root, "clrMapOvr"), "overrideClrMapping");
    const clrMap = parseColorMap(overrideMapNode, master.clrMap);
    const showMasterSp = boolAttr(root, "showMasterSp") !== false;

    const cSld = child(root, "cSld");
    const resolveBlip = makeBlipResolver(layoutPath, layoutRels, mediaMap);
    const background = parseBackgroundFill(child(cSld, "bg"), master.theme, clrMap, resolveBlip);
    const spTree = child(cSld, "spTree");
    const placeholders = collectPlaceholders(
      spTree,
      layoutPath,
      layoutRels,
      master.theme,
      clrMap,
      mediaMap,
    );

    const decorativeElements: PptxElement[] = [];
    if (spTree) {
      parseSpTreeElements(
        spTree,
        {
          partPath: layoutPath,
          rels: layoutRels,
          theme: master.theme,
          clrMap,
          mediaMap,
          embeddedMediaMap,
          master,
          layout: null,
          skipPlaceholders: true,
          spidPrefix: "layout-",
        },
        [],
        [],
        decorativeElements,
      );
    }

    const parsed: ParsedSlideLayout = {
      path: layoutPath,
      master,
      clrMap,
      background,
      showMasterSp,
      placeholders,
      decorativeElements,
    };
    layoutCache.set(key, parsed);
    return parsed;
  };

  const slides: PptxSceneSlide[] = [];

  for (let slideIndex = 0; slideIndex < boundedSlidePaths.length; slideIndex += 1) {
    options?.signal?.throwIfAborted();
    const slidePath = boundedSlidePaths[slideIndex]!;
    const slideXml = xmlMap.get(slidePath);
    if (!slideXml) continue;

    const slideRoot = parseXml(slideXml);
    if (!slideRoot) continue;

    const slideRels = getRels(slidePath);
    const layoutPath = findRelTarget(
      slidePath,
      slideRels,
      "/slidelayout",
      /slidelayouts\/slidelayout\d+\.xml$/i,
    );
    const layout = getSlideLayout(layoutPath);
    const master = layout.master;

    const overrideMapNode = child(child(slideRoot, "clrMapOvr"), "overrideClrMapping");
    const clrMap = parseColorMap(overrideMapNode, layout.clrMap);
    const hidden = boolAttr(slideRoot, "show") === false;
    const showMasterSp = boolAttr(slideRoot, "showMasterSp") !== false;

    const cSld = child(slideRoot, "cSld");
    const resolveBlip = makeBlipResolver(slidePath, slideRels, mediaMap);
    const defaultBgHex = resolveSchemeColorHex("bg1", master.theme, clrMap) ?? "ffffff";
    const background: PptxFill = parseBackgroundFill(
      child(cSld, "bg"),
      master.theme,
      clrMap,
      resolveBlip,
    ) ??
      layout.background ??
      master.background ?? { kind: "solid", color: `#${defaultBgHex}` };

    const transition = parseSlideTransition(slideRoot);
    const { animationSteps, initialHiddenSpids, mediaPlaybackHints } = parseSlideTiming(slideRoot);

    const elements: PptxElement[] = [];
    if (showMasterSp) {
      if (layout.showMasterSp) {
        elements.push(...master.decorativeElements);
      }
      elements.push(...layout.decorativeElements);
    }

    const spTree = child(cSld, "spTree");
    if (spTree) {
      parseSpTreeElements(
        spTree,
        {
          partPath: slidePath,
          rels: slideRels,
          theme: master.theme,
          clrMap,
          mediaMap,
          embeddedMediaMap,
          master,
          layout,
          skipPlaceholders: false,
          spidPrefix: "",
          mediaHints: mediaPlaybackHints,
        },
        [],
        [],
        elements,
      );
    }

    const notesPath = findRelTarget(
      slidePath,
      slideRels,
      "/notesslide",
      /notesslides\/notesslide\d+\.xml$/i,
    );
    const notesXml = notesPath ? xmlMap.get(notesPath) : undefined;
    const notes = notesXml ? extractNotesText(notesXml) : "";

    slides.push({
      slideNumber: slideIndex + 1,
      ...(hidden ? { hidden: true } : {}),
      background,
      elements,
      transition,
      animationSteps,
      initialHiddenSpids,
      notes,
    });
  }

  return {
    width,
    height,
    slideCount: slides.length,
    totalSlideCount,
    truncatedSlides,
    slides,
  };
}

export async function parsePptxSceneFromBuffer(
  bytes: ArrayBuffer,
  options?: { readonly signal?: AbortSignal },
): Promise<PptxSceneDeck> {
  if (bytes.byteLength > PPTX_SCENE_MAX_BYTES) {
    throw new Error("Presentation exceeds the 100 MB preview limit.");
  }
  options?.signal?.throwIfAborted();

  const rawFiles = await boundedZip(bytes, 25 * 1024 * 1024, {
    totalLimit: 150 * 1024 * 1024,
    xmlLimit: 4 * 1024 * 1024,
    signal: options?.signal,
  });
  options?.signal?.throwIfAborted();

  const xmlEntries: Record<string, string> = {};
  const mediaEntries: Record<string, PptxExtractedImageEntry> = {};
  const embeddedMedia: Record<string, PptxExtractedEmbeddedMediaEntry> = {};

  let totalImages = 0;
  let totalImageBytes = 0;

  for (const [rawPath, file] of rawFiles) {
    if (file.directory) continue;
    const normalized = normalizeZipPath(rawPath);
    if (normalized.endsWith(".xml") || normalized.endsWith(".rels")) {
      xmlEntries[normalized] = utf8Decoder.decode(file.bytes);
      continue;
    }

    const dot = normalized.lastIndexOf(".");
    const ext = dot > 0 ? normalized.slice(dot).toLowerCase() : "";
    const avMime = EMBEDDED_MEDIA_MIME_BY_EXTENSION.get(ext);
    if (avMime) {
      embeddedMedia[normalized] = {
        entryPath: normalized,
        mimeType: avMime,
        sizeBytes: file.bytes.byteLength,
      };
      continue;
    }

    const imageMime = IMAGE_MIME_BY_EXTENSION.get(ext);
    if (
      imageMime &&
      totalImages < BUFFER_MAX_TOTAL_IMAGES &&
      file.bytes.byteLength > 0 &&
      file.bytes.byteLength <= BUFFER_MAX_SINGLE_IMAGE_BYTES &&
      totalImageBytes + file.bytes.byteLength <= BUFFER_MAX_TOTAL_IMAGE_BYTES
    ) {
      mediaEntries[normalized] = {
        uri: `data:${imageMime};base64,${encodeBase64(file.bytes)}`,
        mimeType: imageMime,
        width: null,
        height: null,
      };
      totalImages += 1;
      totalImageBytes += file.bytes.byteLength;
    }
  }

  return parsePptxSceneFromExtractedPackage({ xmlEntries, mediaEntries, embeddedMedia }, options);
}
