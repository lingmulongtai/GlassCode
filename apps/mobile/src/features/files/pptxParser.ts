import { boundedZip } from "@t3tools/client-runtime/zip/bounded-zip";

export {
  parsePptxSceneFromBuffer,
  parsePptxSceneFromExtractedPackage,
  PPTX_SCENE_MAX_BYTES,
} from "./pptx/parser";
export type {
  PptxAnimationAction,
  PptxAnimationClass,
  PptxAnimationDirection,
  PptxAnimationEffect,
  PptxAnimationStep,
  PptxAnimationTrigger,
  PptxAudioElement,
  PptxCropRect,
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
  PptxSlideTransition,
  PptxStroke,
  PptxTableElement,
  PptxTextBody,
  PptxTextRun,
  PptxTransitionDirection,
  PptxTransitionType,
  PptxVideoElement,
} from "./pptx/types";

export const PPTX_MAX_BYTES = 100 * 1024 * 1024;
const PPTX_MAX_SLIDES = 200;
const PPTX_MAX_IMAGES_PER_SLIDE = 8;
const PPTX_MAX_TOTAL_IMAGES = 96;
const PPTX_MAX_SINGLE_IMAGE_BYTES = 6 * 1024 * 1024;
const PPTX_MAX_TOTAL_IMAGE_BYTES = 36 * 1024 * 1024;
const PPTX_MAX_TABLE_ROWS = 40;
const PPTX_MAX_TABLE_COLS = 16;
const PPTX_DEFAULT_ASPECT_RATIO = 16 / 9;

export interface PptxParagraph {
  readonly id: string;
  readonly text: string;
  readonly level: number;
  readonly bullet: boolean;
}

export interface PptxTableCell {
  readonly id: string;
  readonly text: string;
}

export interface PptxTableRow {
  readonly id: string;
  readonly cells: ReadonlyArray<PptxTableCell>;
}

export interface PptxTable {
  readonly id: string;
  readonly rows: ReadonlyArray<PptxTableRow>;
}

export interface PptxSlideImage {
  readonly id: string;
  readonly uri: string;
  readonly mimeType: string;
  readonly alt: string | null;
  readonly width: number | null;
  readonly height: number | null;
}

export interface PptxSlide {
  readonly number: number;
  readonly title: string | null;
  readonly subtitle: string | null;
  readonly paragraphs: ReadonlyArray<PptxParagraph>;
  readonly tables: ReadonlyArray<PptxTable>;
  readonly images: ReadonlyArray<PptxSlideImage>;
  readonly notes: string | null;
  readonly hidden: boolean;
}

export interface ParsedPptxDeck {
  readonly aspectRatio: number;
  readonly slides: ReadonlyArray<PptxSlide>;
  readonly truncatedSlides: boolean;
  readonly totalSlideCount: number;
}

interface OoxmlRelationship {
  readonly id: string;
  readonly type: string;
  readonly target: string;
  readonly external: boolean;
}

const IMAGE_MIME_BY_EXTENSION = new Map<string, string>([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
  [".bmp", "image/bmp"],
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

function readImageDimensions(
  bytes: Uint8Array,
  mimeType: string,
): { readonly width: number; readonly height: number } | null {
  if (mimeType === "image/png" && bytes.length >= 24) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint32(16, false);
      const height = view.getUint32(20, false);
      if (width > 0 && height > 0) return { width, height };
    }
    return null;
  }
  if (mimeType === "image/gif" && bytes.length >= 10) {
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const width = view.getUint16(6, true);
      const height = view.getUint16(8, true);
      if (width > 0 && height > 0) return { width, height };
    }
    return null;
  }
  if (mimeType === "image/jpeg" && bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 9 <= bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      while (offset < bytes.length && bytes[offset] === 0xff) offset += 1;
      if (offset >= bytes.length) break;
      const marker = bytes[offset]!;
      offset += 1;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const segmentLength = view.getUint16(offset, false);
      if (segmentLength < 2 || offset + segmentLength > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (offset + 7 <= bytes.length) {
          const height = view.getUint16(offset + 3, false);
          const width = view.getUint16(offset + 5, false);
          if (width > 0 && height > 0) return { width, height };
        }
        break;
      }
      offset += segmentLength;
    }
    return null;
  }
  return null;
}

function normalizeZipPath(path: string): string {
  return path
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .toLowerCase();
}

function resolveOoxmlTarget(sourcePartPath: string, target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  const normalizedTarget = trimmed.replaceAll("\\", "/").split("#", 1)[0]!.split("?", 1)[0]!;
  const segments = normalizedTarget.startsWith("/")
    ? []
    : sourcePartPath.replaceAll("\\", "/").replace(/^\/+/, "").split("/").slice(0, -1);

  for (const part of normalizedTarget.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(part);
  }
  return segments.length > 0 ? segments.join("/").toLowerCase() : null;
}

function relsPathForPart(partPath: string): string {
  const normalized = partPath.replaceAll("\\", "/").replace(/^\/+/, "");
  const slash = normalized.lastIndexOf("/");
  if (slash < 0) return `_rels/${normalized}.rels`.toLowerCase();
  const dir = normalized.slice(0, slash);
  const name = normalized.slice(slash + 1);
  return `${dir}/_rels/${name}.rels`.toLowerCase();
}

function decodeXmlEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const codePoint = entity.startsWith("#x")
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10);
          if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) {
            return match;
          }
          try {
            return String.fromCodePoint(codePoint);
          } catch {
            return match;
          }
        }
      }
    },
  );
}

function stripXmlComments(xml: string): string {
  return xml.replace(/<!--[\s\S]*?-->/g, "");
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrPattern = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (const match of rawAttrs.matchAll(attrPattern)) {
    const name = match[1];
    const value = match[2] ?? match[3] ?? "";
    if (name) {
      const decoded = decodeXmlEntities(value);
      attrs[name] = decoded;
      const colon = name.indexOf(":");
      if (colon >= 0) {
        attrs[name.slice(colon + 1)] = decoded;
      }
    }
  }
  return attrs;
}

function extractBalancedBlocks(xml: string, localTagName: string): string[] {
  const blocks: string[] = [];
  const tokenPattern = new RegExp(`<(\\/)?(?:[A-Za-z_][\\w.-]*:)?${localTagName}(?=[\\s/>])`, "g");
  let depth = 0;
  let blockStart = -1;

  for (const match of xml.matchAll(tokenPattern)) {
    const index = match.index;
    const isClosing = match[1] === "/";
    const tagEnd = xml.indexOf(">", index);
    if (tagEnd < 0) break;
    const selfClosing = !isClosing && xml[tagEnd - 1] === "/";

    if (isClosing) {
      if (depth > 0) {
        depth -= 1;
        if (depth === 0 && blockStart >= 0) {
          blocks.push(xml.slice(blockStart, tagEnd + 1));
          blockStart = -1;
        }
      }
      continue;
    }

    if (selfClosing) {
      if (depth === 0) {
        blocks.push(xml.slice(index, tagEnd + 1));
      }
      continue;
    }

    if (depth === 0) {
      blockStart = index;
    }
    depth += 1;
  }

  return blocks;
}

function parseRelationships(relsXml: string): Map<string, OoxmlRelationship> {
  const rels = new Map<string, OoxmlRelationship>();
  const cleaned = stripXmlComments(relsXml);
  const tagPattern = /<(?:[A-Za-z_][\w.-]*:)?Relationship\b([^>]*)\/?>/g;
  for (const match of cleaned.matchAll(tagPattern)) {
    const attrs = parseXmlAttributes(match[1] ?? "");
    const id = attrs.Id;
    const target = attrs.Target;
    if (!id || !target) continue;
    rels.set(id, {
      id,
      type: attrs.Type ?? "",
      target,
      external: attrs.TargetMode?.toLowerCase() === "external",
    });
  }
  return rels;
}

function extractParagraphText(paragraphXml: string): string {
  let text = "";
  const tokenPattern =
    /<(?:[A-Za-z_][\w.-]*:)?(t|br|tab)(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?\1>)/g;
  for (const match of paragraphXml.matchAll(tokenPattern)) {
    const tag = match[1];
    if (tag === "t") {
      text += decodeXmlEntities(match[2] ?? "");
    } else if (tag === "br") {
      text += "\n";
    } else if (tag === "tab") {
      text += "\t";
    }
  }
  return text.replace(/[ \t]+$/gm, "").trim();
}

function extractShapeParagraphs(
  containerXml: string,
  slideNumber: number,
  blockOffset: number,
  defaultBullet: boolean,
): PptxParagraph[] {
  const paragraphs: PptxParagraph[] = [];
  const pBlocks = extractBalancedBlocks(containerXml, "p");
  for (let index = 0; index < pBlocks.length; index += 1) {
    const pXml = pBlocks[index]!;
    const text = extractParagraphText(pXml);
    if (!text) continue;
    const pPrMatch =
      /<(?:[A-Za-z_][\w.-]*:)?pPr\b([^>]*)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?pPr>)/.exec(
        pXml,
      );
    const pPrAttrs = pPrMatch ? parseXmlAttributes(pPrMatch[1] ?? "") : {};
    const pPrInner = pPrMatch?.[2] ?? "";
    const parsedLevel = Number.parseInt(pPrAttrs.lvl ?? "0", 10);
    const level = Number.isInteger(parsedLevel) ? Math.min(4, Math.max(0, parsedLevel)) : 0;
    const hasBuNone = /<(?:[A-Za-z_][\w.-]*:)?buNone\b/.test(pPrInner);
    const hasExplicitBullet = /<(?:[A-Za-z_][\w.-]*:)?(?:buChar|buAutoNum|buBlip)\b/.test(pPrInner);
    const bullet = !hasBuNone && (hasExplicitBullet || level > 0 || defaultBullet);
    paragraphs.push({
      id: `s${slideNumber}-p${blockOffset}-${index}`,
      text,
      level,
      bullet,
    });
  }
  return paragraphs;
}

function extractPlaceholderType(shapeXml: string): string | null {
  const match = /<(?:[A-Za-z_][\w.-]*:)?ph\b([^>]*)\/?>/.exec(shapeXml);
  if (!match) return null;
  const attrs = parseXmlAttributes(match[1] ?? "");
  return attrs.type?.toLowerCase() ?? "body";
}

function parsePresentationMeta(
  presentationXml: string | null,
  presentationRels: ReadonlyMap<string, OoxmlRelationship>,
  entryPaths: ReadonlyArray<string>,
): { readonly aspectRatio: number; readonly slidePaths: ReadonlyArray<string> } {
  let aspectRatio = PPTX_DEFAULT_ASPECT_RATIO;
  const slidePaths: string[] = [];

  if (presentationXml) {
    const cleaned = stripXmlComments(presentationXml);
    const sizeMatch = /<(?:[A-Za-z_][\w.-]*:)?sldSz\b([^>]*)\/?>/.exec(cleaned);
    if (sizeMatch) {
      const attrs = parseXmlAttributes(sizeMatch[1] ?? "");
      const cx = Number(attrs.cx);
      const cy = Number(attrs.cy);
      if (Number.isFinite(cx) && Number.isFinite(cy) && cx > 0 && cy > 0) {
        aspectRatio = Math.min(3, Math.max(0.5, cx / cy));
      }
    }

    const sldIdPattern = /<(?:[A-Za-z_][\w.-]*:)?sldId\b([^>]*)\/?>/g;
    const seen = new Set<string>();
    for (const match of cleaned.matchAll(sldIdPattern)) {
      const attrs = parseXmlAttributes(match[1] ?? "");
      const relId = attrs["r:id"] ?? attrs.id;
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
      .filter((item): item is { readonly path: string; readonly order: number } => item !== null)
      .sort((left, right) => left.order - right.order);
    for (const item of discovered) {
      slidePaths.push(item.path);
    }
  }

  return { aspectRatio, slidePaths };
}

function extractNotesText(notesXml: string): string | null {
  const cleaned = stripXmlComments(notesXml);
  const shapes = extractBalancedBlocks(cleaned, "sp");
  const lines: string[] = [];

  for (const shapeXml of shapes) {
    const phType = extractPlaceholderType(shapeXml);
    if (
      phType === "sldnum" ||
      phType === "sldimg" ||
      phType === "hdr" ||
      phType === "ftr" ||
      phType === "dt"
    ) {
      continue;
    }
    const txBodies = extractBalancedBlocks(shapeXml, "txBody");
    for (const txBody of txBodies) {
      for (const pXml of extractBalancedBlocks(txBody, "p")) {
        const text = extractParagraphText(pXml);
        if (text) lines.push(text);
      }
    }
  }

  const joined = lines.join("\n").trim();
  return joined.length > 0 ? joined : null;
}

interface ResolvedPptxMedia {
  readonly uri: string;
  readonly mimeType: string;
  readonly width: number | null;
  readonly height: number | null;
}

function parsePptxDeckCore(
  input: {
    readonly entryPaths: ReadonlyArray<string>;
    readonly hasEntry: (normalizedPath: string) => boolean;
    readonly readText: (normalizedPath: string) => string | null;
    readonly resolveMedia: (mediaPath: string) => ResolvedPptxMedia | null;
  },
  options?: { readonly signal?: AbortSignal },
): ParsedPptxDeck {
  options?.signal?.throwIfAborted();

  const presentationXml = input.readText("ppt/presentation.xml");
  const presentationRelsXml = input.readText("ppt/_rels/presentation.xml.rels");
  const presentationRels = presentationRelsXml
    ? parseRelationships(presentationRelsXml)
    : new Map<string, OoxmlRelationship>();

  const { aspectRatio, slidePaths } = parsePresentationMeta(
    presentationXml,
    presentationRels,
    input.entryPaths,
  );
  const existingSlidePaths = slidePaths.filter((path) => input.hasEntry(path));

  if (existingSlidePaths.length === 0) {
    throw new Error("This file does not contain any readable slides.");
  }

  const totalSlideCount = existingSlidePaths.length;
  const truncatedSlides = totalSlideCount > PPTX_MAX_SLIDES;
  const boundedSlidePaths = existingSlidePaths.slice(0, PPTX_MAX_SLIDES);

  const slides: PptxSlide[] = [];

  for (let slideIndex = 0; slideIndex < boundedSlidePaths.length; slideIndex += 1) {
    options?.signal?.throwIfAborted();
    const slidePath = boundedSlidePaths[slideIndex]!;
    const slideNumber = slideIndex + 1;
    const slideXml = input.readText(slidePath);
    if (!slideXml) continue;

    const cleanedSlide = stripXmlComments(slideXml);
    const sldRootMatch = /<(?:[A-Za-z_][\w.-]*:)?sld\b([^>]*)>/.exec(cleanedSlide);
    const sldRootAttrs = sldRootMatch ? parseXmlAttributes(sldRootMatch[1] ?? "") : {};
    const hidden = sldRootAttrs.show === "0" || sldRootAttrs.show === "false";

    const slideRelsXml = input.readText(relsPathForPart(slidePath));
    const slideRels = slideRelsXml
      ? parseRelationships(slideRelsXml)
      : new Map<string, OoxmlRelationship>();

    let title: string | null = null;
    let subtitle: string | null = null;
    const paragraphs: PptxParagraph[] = [];

    const shapes = extractBalancedBlocks(cleanedSlide, "sp");
    for (let shapeIndex = 0; shapeIndex < shapes.length; shapeIndex += 1) {
      const shapeXml = shapes[shapeIndex]!;
      const phType = extractPlaceholderType(shapeXml);
      if (phType === "sldnum" || phType === "ftr" || phType === "dt" || phType === "hdr") {
        continue;
      }
      const txBodies = extractBalancedBlocks(shapeXml, "txBody");
      if (txBodies.length === 0) continue;
      const isTitle = phType === "title" || phType === "ctrtitle";
      const isSubtitle = phType === "subtitle";
      const isBodyPlaceholder = phType === "body" || phType === "obj";

      const shapeParagraphs = txBodies.flatMap((txBody, bodyIndex) =>
        extractShapeParagraphs(
          txBody,
          slideNumber,
          shapeIndex * 100 + bodyIndex,
          isBodyPlaceholder,
        ),
      );
      if (shapeParagraphs.length === 0) continue;

      if (isTitle && title === null) {
        title = shapeParagraphs.map((paragraph) => paragraph.text).join("\n");
      } else if (isSubtitle && subtitle === null) {
        subtitle = shapeParagraphs.map((paragraph) => paragraph.text).join("\n");
      } else {
        paragraphs.push(...shapeParagraphs);
      }
    }

    if (title === null && paragraphs.length > 0) {
      const first = paragraphs[0]!;
      if (!first.bullet && first.level === 0 && first.text.length <= 140) {
        title = first.text;
        paragraphs.shift();
      }
    }

    const tables: PptxTable[] = [];
    const tableBlocks = extractBalancedBlocks(cleanedSlide, "tbl");
    for (let tableIndex = 0; tableIndex < tableBlocks.length; tableIndex += 1) {
      const tableXml = tableBlocks[tableIndex]!;
      const rowBlocks = extractBalancedBlocks(tableXml, "tr").slice(0, PPTX_MAX_TABLE_ROWS);
      const rows: PptxTableRow[] = [];
      for (let rowIndex = 0; rowIndex < rowBlocks.length; rowIndex += 1) {
        const cellBlocks = extractBalancedBlocks(rowBlocks[rowIndex]!, "tc").slice(
          0,
          PPTX_MAX_TABLE_COLS,
        );
        const cells: PptxTableCell[] = cellBlocks.map((cellXml, cellIndex) => {
          const text = extractBalancedBlocks(cellXml, "p")
            .map(extractParagraphText)
            .filter(Boolean)
            .join("\n");
          return {
            id: `s${slideNumber}-t${tableIndex}-r${rowIndex}-c${cellIndex}`,
            text,
          };
        });
        if (cells.length > 0) {
          rows.push({ id: `s${slideNumber}-t${tableIndex}-r${rowIndex}`, cells });
        }
      }
      if (rows.some((row) => row.cells.some((cell) => cell.text.length > 0))) {
        tables.push({ id: `s${slideNumber}-t${tableIndex}`, rows });
      }
    }

    const images: PptxSlideImage[] = [];
    const seenEmbedIds = new Set<string>();
    const picBlocks = extractBalancedBlocks(cleanedSlide, "pic");
    for (let picIndex = 0; picIndex < picBlocks.length; picIndex += 1) {
      if (images.length >= PPTX_MAX_IMAGES_PER_SLIDE) {
        break;
      }
      const picXml = picBlocks[picIndex]!;
      const blipMatch = /<(?:[A-Za-z_][\w.-]*:)?blip\b([^>]*)\/?>/.exec(picXml);
      if (!blipMatch) continue;
      const blipAttrs = parseXmlAttributes(blipMatch[1] ?? "");
      const embedId = blipAttrs["r:embed"] ?? blipAttrs.embed;
      if (!embedId || seenEmbedIds.has(embedId)) continue;
      seenEmbedIds.add(embedId);

      const rel = slideRels.get(embedId);
      if (!rel || rel.external) continue;
      const mediaPath = resolveOoxmlTarget(slidePath, rel.target);
      if (!mediaPath) continue;

      const resolved = input.resolveMedia(mediaPath);
      if (!resolved) continue;

      const cNvPrMatch = /<(?:[A-Za-z_][\w.-]*:)?cNvPr\b([^>]*)\/?>/.exec(picXml);
      const cNvPrAttrs = cNvPrMatch ? parseXmlAttributes(cNvPrMatch[1] ?? "") : {};
      const alt = cNvPrAttrs.descr?.trim() || cNvPrAttrs.name?.trim() || null;

      images.push({
        id: `s${slideNumber}-img-${picIndex}-${embedId}`,
        uri: resolved.uri,
        mimeType: resolved.mimeType,
        alt,
        width: resolved.width,
        height: resolved.height,
      });
    }

    let notes: string | null = null;
    for (const rel of slideRels.values()) {
      if (rel.external) continue;
      if (
        rel.type.toLowerCase().endsWith("/notesslide") ||
        /notesslides\/notesslide\d+\.xml$/i.test(rel.target)
      ) {
        const notesPath = resolveOoxmlTarget(slidePath, rel.target);
        const notesXml = notesPath ? input.readText(notesPath) : null;
        if (notesXml) {
          notes = extractNotesText(notesXml);
          if (notes) break;
        }
      }
    }

    slides.push({
      number: slideNumber,
      title,
      subtitle,
      paragraphs,
      tables,
      images,
      notes,
      hidden,
    });
  }

  return {
    aspectRatio,
    slides,
    truncatedSlides,
    totalSlideCount,
  };
}

export function parsePptxFromEntries(
  input: {
    readonly xmlEntries: Readonly<Record<string, string>>;
    readonly mediaEntries: Readonly<
      Record<
        string,
        {
          readonly uri: string;
          readonly mimeType: string;
          readonly width: number | null;
          readonly height: number | null;
        }
      >
    >;
  },
  options?: { readonly signal?: AbortSignal },
): ParsedPptxDeck {
  const xmlMap = new Map<string, string>();
  for (const [rawPath, xml] of Object.entries(input.xmlEntries)) {
    xmlMap.set(normalizeZipPath(rawPath), xml);
  }
  const mediaMap = new Map<string, ResolvedPptxMedia>();
  for (const [rawPath, media] of Object.entries(input.mediaEntries)) {
    mediaMap.set(normalizeZipPath(rawPath), media);
  }

  return parsePptxDeckCore(
    {
      entryPaths: [...xmlMap.keys()],
      hasEntry: (normalizedPath) => xmlMap.has(normalizedPath),
      readText: (normalizedPath) => xmlMap.get(normalizedPath) ?? null,
      resolveMedia: (mediaPath) => mediaMap.get(mediaPath) ?? null,
    },
    options,
  );
}

export async function parsePptxBuffer(
  bytes: ArrayBuffer,
  options?: { readonly signal?: AbortSignal },
): Promise<ParsedPptxDeck> {
  if (bytes.byteLength > PPTX_MAX_BYTES) {
    throw new Error("Presentation exceeds the 100 MB preview limit.");
  }
  options?.signal?.throwIfAborted();

  const rawFiles = await boundedZip(bytes, 25 * 1024 * 1024, {
    totalLimit: 150 * 1024 * 1024,
    xmlLimit: 4 * 1024 * 1024,
    signal: options?.signal,
  });
  options?.signal?.throwIfAborted();

  const entries = new Map<string, Uint8Array>();
  for (const [rawPath, file] of rawFiles) {
    if (file.directory) continue;
    entries.set(normalizeZipPath(rawPath), file.bytes);
  }

  let totalImageCount = 0;
  let totalImageBytes = 0;
  const encodedByPath = new Map<string, ResolvedPptxMedia>();

  return parsePptxDeckCore(
    {
      entryPaths: [...entries.keys()],
      hasEntry: (normalizedPath) => entries.has(normalizedPath),
      readText: (normalizedPath) => {
        const fileBytes = entries.get(normalizedPath);
        return fileBytes ? utf8Decoder.decode(fileBytes) : null;
      },
      resolveMedia: (mediaPath) => {
        if (totalImageCount >= PPTX_MAX_TOTAL_IMAGES) return null;
        const cached = encodedByPath.get(mediaPath);
        if (cached) {
          totalImageCount += 1;
          return cached;
        }
        const mediaBytes = entries.get(mediaPath);
        if (!mediaBytes || mediaBytes.byteLength === 0) return null;
        if (
          mediaBytes.byteLength > PPTX_MAX_SINGLE_IMAGE_BYTES ||
          totalImageBytes + mediaBytes.byteLength > PPTX_MAX_TOTAL_IMAGE_BYTES
        ) {
          return null;
        }
        const dot = mediaPath.lastIndexOf(".");
        const mimeType = dot > 0 ? IMAGE_MIME_BY_EXTENSION.get(mediaPath.slice(dot)) : undefined;
        if (!mimeType) return null;
        const dimensions = readImageDimensions(mediaBytes, mimeType);
        const resolved: ResolvedPptxMedia = {
          uri: `data:${mimeType};base64,${encodeBase64(mediaBytes)}`,
          mimeType,
          width: dimensions?.width ?? null,
          height: dimensions?.height ?? null,
        };
        totalImageCount += 1;
        totalImageBytes += mediaBytes.byteLength;
        encodedByPath.set(mediaPath, resolved);
        return resolved;
      },
    },
    options,
  );
}
