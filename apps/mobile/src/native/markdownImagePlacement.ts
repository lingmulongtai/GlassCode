import type { Root, RootContent } from "mdast";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkCjkFriendlyGfmStrikethrough from "remark-cjk-friendly-gfm-strikethrough";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import type { MarkdownImageOccurrence } from "react-native-enriched-markdown";
import { unified } from "unified";

import { applyMarkdownEdits, splitLeadingBom, type MarkdownEdit } from "../lib/markdownDocument";

type MarkdownAstNode = Root | RootContent;

// Parses already-normalized markdown without re-running Windows destination escaping.
const markdownImageClassifierParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkFriendly)
  .use(remarkCjkFriendlyGfmStrikethrough);

const EMPTY_IMAGE_URL_SET: ReadonlySet<string> = new Set();

export interface MarkdownImagePlacementClassification {
  readonly hasNonStandalone: boolean;
  readonly standaloneOnlyUrls: ReadonlySet<string>;
}

const NO_NON_STANDALONE_IMAGES: MarkdownImagePlacementClassification = {
  hasNonStandalone: false,
  standaloneOnlyUrls: EMPTY_IMAGE_URL_SET,
};

function isImageOnlyParagraph(node: MarkdownAstNode): boolean {
  if (node.type !== "paragraph" || node.children.length <= 1) return false;
  let imageCount = 0;
  for (const child of node.children) {
    if (child.type === "image" || child.type === "imageReference") {
      imageCount += 1;
      continue;
    }
    if (child.type === "break") continue;
    if (child.type === "text" && child.value.trim() === "") continue;
    return false;
  }
  return imageCount > 0;
}

function promoteSoftBreakImageParagraphsFromRoot(markdown: string, root: Root): string {
  const [, source] = splitLeadingBom(markdown);
  const edits: MarkdownEdit[] = [];
  for (const block of root.children) {
    if (!isImageOnlyParagraph(block) || block.type !== "paragraph") continue;
    const blockStart = block.position?.start.offset;
    const blockEnd = block.position?.end.offset;
    if (blockStart === undefined || blockEnd === undefined) continue;
    const imageSlices: string[] = [];
    let valid = true;
    for (const child of block.children) {
      if (child.type !== "image" && child.type !== "imageReference") continue;
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (start === undefined || end === undefined) {
        valid = false;
        break;
      }
      imageSlices.push(source.slice(start, end));
    }
    if (!valid || imageSlices.length === 0) continue;
    const blockSlice = source.slice(blockStart, blockEnd);
    const separator = blockSlice.includes("\r\n") ? "\r\n\r\n" : "\n\n";
    const replacement = imageSlices.join(separator);
    if (replacement !== blockSlice) {
      edits.push({ start: blockStart, end: blockEnd, content: replacement });
    }
  }
  return applyMarkdownEdits(markdown, edits);
}

/**
 * Splits top-level paragraphs made solely of images separated by soft/hard breaks or whitespace
 * into standalone image blocks so `renderers.image` handles them instead of native inline spans.
 */
export function promoteSoftBreakImageParagraphs(markdown: string): string {
  if (!markdown.includes("![")) return markdown;
  return promoteSoftBreakImageParagraphsFromRoot(
    markdown,
    markdownImageClassifierParser.parse(markdown),
  );
}

function classifyMarkdownImagePlacementsFromRoot(root: Root): MarkdownImagePlacementClassification {
  const definitions = new Map<string, string>();
  const collectDefinitions = (node: MarkdownAstNode) => {
    if (node.type === "definition") {
      const identifier = node.identifier.toUpperCase();
      if (!definitions.has(identifier)) definitions.set(identifier, node.url);
      return;
    }
    if ("children" in node) {
      for (const child of node.children) collectDefinitions(child as MarkdownAstNode);
    }
  };
  collectDefinitions(root);

  const standaloneUrls = new Set<string>();
  const nonStandaloneUrls = new Set<string>();
  let hasNonStandalone = false;

  const visit = (
    node: MarkdownAstNode,
    parentType: string,
    inList: boolean,
    inTable: boolean,
    inLink: boolean,
  ) => {
    if (
      node.type === "paragraph" &&
      (parentType === "root" || parentType === "blockquote") &&
      !inList &&
      !inTable &&
      !inLink &&
      node.children.length === 1
    ) {
      const only = node.children[0]!;
      if (only.type === "image") {
        standaloneUrls.add(only.url);
        return;
      }
      if (only.type === "imageReference") {
        const resolved = definitions.get(only.identifier.toUpperCase());
        if (resolved !== undefined) standaloneUrls.add(resolved);
        return;
      }
    }
    if (node.type === "image") {
      hasNonStandalone = true;
      nonStandaloneUrls.add(node.url);
      return;
    }
    if (node.type === "imageReference") {
      const resolved = definitions.get(node.identifier.toUpperCase());
      if (resolved !== undefined) {
        hasNonStandalone = true;
        nonStandaloneUrls.add(resolved);
      }
      return;
    }
    if (node.type === "code" || node.type === "inlineCode" || node.type === "html") return;
    if ("children" in node) {
      const nextInList = inList || node.type === "listItem";
      const nextInTable = inTable || node.type === "table";
      const nextInLink = inLink || node.type === "link" || node.type === "linkReference";
      for (const child of node.children) {
        visit(child as MarkdownAstNode, node.type, nextInList, nextInTable, nextInLink);
      }
    }
  };

  visit(root, "document", false, false, false);
  if (!hasNonStandalone) {
    return standaloneUrls.size === 0
      ? NO_NON_STANDALONE_IMAGES
      : { hasNonStandalone: false, standaloneOnlyUrls: standaloneUrls };
  }
  const standaloneOnlyUrls = new Set<string>();
  for (const url of standaloneUrls) {
    if (!nonStandaloneUrls.has(url)) standaloneOnlyUrls.add(url);
  }
  return { hasNonStandalone: true, standaloneOnlyUrls };
}

/**
 * Splits image URLs in normalized markdown into block-slot-only images (rendered by
 * `renderers.image`) versus non-standalone images (inline, list, table, or link) that still
 * require native `resolveImageSource` resolution.
 */
export function classifyMarkdownImagePlacements(
  markdown: string,
): MarkdownImagePlacementClassification {
  if (!markdown.includes("![")) return NO_NON_STANDALONE_IMAGES;
  return classifyMarkdownImagePlacementsFromRoot(markdownImageClassifierParser.parse(markdown));
}

export function prepareMarkdownImages(markdown: string): {
  readonly markdown: string;
  readonly placements: MarkdownImagePlacementClassification;
} {
  if (!markdown.includes("![")) {
    return { markdown, placements: NO_NON_STANDALONE_IMAGES };
  }
  const root = markdownImageClassifierParser.parse(markdown);
  const promoted = promoteSoftBreakImageParagraphsFromRoot(markdown, root);
  const placements =
    promoted === markdown
      ? classifyMarkdownImagePlacementsFromRoot(root)
      : classifyMarkdownImagePlacements(promoted);
  return { markdown: promoted, placements };
}

export function isBlockSlotImagePlacement(
  placement: MarkdownImageOccurrence["placement"],
): boolean {
  return placement === "root" || placement === "blockquote" || placement === "admonition";
}

export function createEffectiveNativeImageSourceResolver(input: {
  readonly hasRenderImage: boolean;
  readonly placements: MarkdownImagePlacementClassification | null;
  readonly resolveNativeImageSource:
    | ((
        image: MarkdownImageOccurrence,
      ) => Promise<{ uri: string } | undefined> | { uri: string } | undefined)
    | undefined;
}) {
  if (!input.resolveNativeImageSource) return undefined;
  if (!input.hasRenderImage || !input.placements) return input.resolveNativeImageSource;
  if (!input.placements.hasNonStandalone) return undefined;
  const { resolveNativeImageSource, placements } = input;
  return (image: MarkdownImageOccurrence) => {
    if (
      isBlockSlotImagePlacement(image.placement) ||
      placements.standaloneOnlyUrls.has(image.url)
    ) {
      return undefined;
    }
    return resolveNativeImageSource(image);
  };
}
