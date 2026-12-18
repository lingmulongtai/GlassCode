import type { Link, PhrasingContent, Root, RootContent } from "mdast";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkCjkFriendlyGfmStrikethrough from "remark-cjk-friendly-gfm-strikethrough";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { remarkKeepWindowsProsePaths } from "@t3tools/shared/markdownWindowsPaths";

const emphasisParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkFriendly)
  .use(remarkCjkFriendlyGfmStrikethrough)
  .use(remarkMath, { singleDollarTextMath: true })
  .use(remarkKeepWindowsProsePaths)
  .freeze();

const ZERO_WIDTH_SPACE_ENTITY = "&#x200B;";
const ASCII_WHITESPACE = /^[\t\n\v\f\r ]$/;
const UNICODE_SPACE = /^\p{Zs}$/u;
const UNICODE_PUNCT_OR_SYMBOL = /^[\p{P}\p{S}]$/u;
const BARE_AUTOLINK_BEFORE =
  /(?:^|[\s({[])(?:(?:https?:\/\/|www\.|mailto:)\S+|[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z0-9-]+)$/i;

type AstNode = Root | RootContent | PhrasingContent;

function charBeforeOffset(source: string, index: number): string {
  if (index <= 0) return "";
  const code = source.charCodeAt(index - 1);
  if (code >= 0xdc00 && code <= 0xdfff && index >= 2) {
    const high = source.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) {
      return source.slice(index - 2, index);
    }
  }
  return source[index - 1]!;
}

function charAtOffset(source: string, index: number): string {
  if (index >= source.length) return "";
  const codePoint = source.codePointAt(index);
  return codePoint === undefined ? "" : String.fromCodePoint(codePoint);
}

// Matches enrmrkd.c's delimiter flanking levels: 0 = line edge/whitespace, 1 = Unicode P/S, 2 = other.
function md4cFlankLevel(char: string): 0 | 1 | 2 {
  if (char === "" || ASCII_WHITESPACE.test(char) || UNICODE_SPACE.test(char)) return 0;
  if (UNICODE_PUNCT_OR_SYMBOL.test(char)) return 1;
  return 2;
}

function isEscaped(source: string, index: number): boolean {
  let backslashes = 0;
  while (index - 1 - backslashes >= 0 && source[index - 1 - backslashes] === "\\") {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function isBareAutolinkNode(node: Link, source: string): boolean {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start === undefined || end === undefined) return false;
  const raw = source.slice(start, end);
  return !raw.endsWith(")") && !raw.endsWith(">") && !raw.endsWith("]");
}

function followsBareAutolink(
  source: string,
  openRunStart: number,
  previousSibling: AstNode | undefined,
): boolean {
  if (openRunStart === 0) return false;
  if (
    previousSibling?.type === "link" &&
    previousSibling.position?.end.offset === openRunStart &&
    isBareAutolinkNode(previousSibling, source)
  ) {
    return true;
  }
  const lineStart =
    Math.max(
      source.lastIndexOf("\n", openRunStart - 1),
      source.lastIndexOf("\r", openRunStart - 1),
    ) + 1;
  const before = source.slice(lineStart, openRunStart);
  return !/[)>]$/.test(before) && BARE_AUTOLINK_BEFORE.test(before);
}

/**
 * Inserts `&#x200B;` at emphasis and strikethrough boundaries that `remark-cjk-friendly` parses
 * but native md4c rejects because punctuation/symbols sit next to non-punctuation characters.
 */
export function markdownWithNativeEmphasis(markdown: string): string {
  if (!/[*_~]/.test(markdown)) return markdown;
  const bom = markdown.startsWith("\uFEFF") ? "\uFEFF" : "";
  const source = bom ? markdown.slice(1) : markdown;
  const tree = emphasisParser.parse(markdown);
  const insertions = new Map<number, string>();

  const inspectEmphasisNode = (
    node: Extract<AstNode, { type: "strong" | "emphasis" | "delete" }>,
    previousSibling: AstNode | undefined,
  ) => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    const ch = source[start];
    if (node.type === "delete") {
      if (ch !== "~") return;
    } else if (ch !== "*" && ch !== "_") {
      return;
    }
    const minDelimiter = node.type === "strong" ? 2 : 1;
    if (end - start < minDelimiter * 2 + 1) return;
    for (let i = 0; i < minDelimiter; i += 1) {
      if (source[start + i] !== ch || source[end - 1 - i] !== ch) return;
    }

    let openRunStart = start;
    while (
      openRunStart > 0 &&
      source[openRunStart - 1] === ch &&
      !isEscaped(source, openRunStart - 1)
    ) {
      openRunStart -= 1;
    }
    if (isEscaped(source, openRunStart)) return;
    let openRunEnd = start;
    while (openRunEnd < end && source[openRunEnd] === ch) {
      openRunEnd += 1;
    }

    let closeRunEnd = end;
    while (closeRunEnd < source.length && source[closeRunEnd] === ch) {
      closeRunEnd += 1;
    }
    let closeRunStart = end;
    while (
      closeRunStart > openRunEnd &&
      source[closeRunStart - 1] === ch &&
      !isEscaped(source, closeRunStart - 1)
    ) {
      closeRunStart -= 1;
    }
    if (closeRunStart <= openRunEnd) return;
    if (ch === "~" && (openRunEnd - openRunStart > 2 || closeRunEnd - closeRunStart > 2)) return;

    const openLeft = md4cFlankLevel(charBeforeOffset(source, openRunStart));
    const openRight = md4cFlankLevel(charAtOffset(source, openRunEnd));
    const openerBlocked =
      (openLeft === 2 && openRight === 1) || (ch === "_" && openLeft === 2 && openRight === 2);
    if (openerBlocked && !followsBareAutolink(source, openRunStart, previousSibling)) {
      insertions.set(openRunStart, ZERO_WIDTH_SPACE_ENTITY);
    }

    const closeLeft = md4cFlankLevel(charBeforeOffset(source, closeRunStart));
    const closeRight = md4cFlankLevel(charAtOffset(source, closeRunEnd));
    const closerBlocked =
      (closeLeft === 1 && closeRight === 2) || (ch === "_" && closeLeft === 2 && closeRight === 2);
    if (closerBlocked) {
      insertions.set(closeRunEnd, ZERO_WIDTH_SPACE_ENTITY);
    }
  };

  const visit = (node: AstNode) => {
    if (!("children" in node)) return;
    const children = node.children as readonly AstNode[];
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!;
      if (child.type === "strong" || child.type === "emphasis" || child.type === "delete") {
        inspectEmphasisNode(child, children[index - 1]);
      }
      visit(child);
    }
  };

  visit(tree);
  if (insertions.size === 0) return markdown;

  const offsets = [...insertions.keys()].sort((a, b) => a - b);
  const parts: string[] = [bom];
  let cursor = 0;
  for (const offset of offsets) {
    parts.push(source.slice(cursor, offset), insertions.get(offset)!);
    cursor = offset;
  }
  parts.push(source.slice(cursor));
  return parts.join("");
}

export function cleanSelectionCopyText(
  event: { readonly text: string; readonly format: "plain" | "markdown" | "imageUrls" },
  context: {
    readonly originalMarkdown: string;
    readonly renderedMarkdown: string;
    readonly hasInjectedEmphasis: boolean;
  },
): string | null {
  if (!context.hasInjectedEmphasis) return null;
  if (event.format === "markdown") {
    if (event.text === context.renderedMarkdown) {
      return context.originalMarkdown === event.text ? null : context.originalMarkdown;
    }
    const cleaned = event.text.replaceAll(ZERO_WIDTH_SPACE_ENTITY, "").replaceAll("\u200B", "");
    return cleaned === event.text ? null : cleaned;
  }
  if (event.format === "plain") {
    const cleaned = event.text.replaceAll("\u200B", "");
    return cleaned === event.text ? null : cleaned;
  }
  return null;
}
