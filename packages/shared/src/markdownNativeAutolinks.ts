import type { Link, Root, RootContent } from "mdast";
import remarkCjkFriendly from "remark-cjk-friendly";
import remarkCjkFriendlyGfmStrikethrough from "remark-cjk-friendly-gfm-strikethrough";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { SCRIPT_PUNCTUATION } from "./markdownLinks.ts";
import {
  isBareLink,
  remarkEndAutolinksAtScriptPunctuation,
} from "./markdownScriptPunctuationAutolinks.ts";
import { remarkKeepWindowsProsePaths } from "./markdownWindowsPaths.ts";

// md4c, which the mobile apps render with, autolinks a narrower set of bare URLs than GFM (ASCII
// only, a fixed character set per part) and ends some elsewhere, but links `<url>` as written. So
// mobile writes every bare URL GFM links as `<url>`, and each links and ends where it does on web.

const autolinkParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkFriendly)
  .use(remarkCjkFriendlyGfmStrikethrough)
  .use(remarkKeepWindowsProsePaths)
  .use(remarkEndAutolinksAtScriptPunctuation);

const CJK_LETTER = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}]/u;
// Cut CJK prose glued onto a completed ASCII host (TLD, port, localhost, or IPv4), never after
// a dot where an IDN subdomain begins (e.g. `https://www.日本語.jp/test`).
const HOST_END_CJK =
  /(?:^localhost|^(?:\d{1,3}\.){3}\d{1,3}|\.[a-z]{2,}|:\d+)(?=[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\p{Script=Hangul}])/iu;
// Cut Japanese kana prose glued directly onto an ASCII path segment (e.g. `/docsを開いて`)
// while leaving CJK path segments after `/` or `_` (e.g. `/wiki/東京`, `/wiki/東京_(曖昧さ回避)`) intact.
const PATH_ASCII_KANA = /[A-Za-z0-9](?=[\p{Script=Hiragana}\p{Script=Katakana}])/u;

/** Ending URLs at CJK punctuation or CJK-adjacent prose needs `markdownWithNativeAutolinks`' own parse. */
export const needsOwnAutolinkParse = (markdown: string): boolean =>
  SCRIPT_PUNCTUATION.test(markdown) || CJK_LETTER.test(markdown);

/**
 * Trims trailing CJK prose, unmatched closing parens, or emphasis markers (`**` / `~~`) that GFM
 * bare autolinks swallow when no ASCII whitespace separates a URL from CJK text.
 */
function trimCjkSwallowedUrlTail(raw: string): number {
  if (!CJK_LETTER.test(raw) && !SCRIPT_PUNCTUATION.test(raw)) return raw.length;
  let limit = raw.length;
  const schemeEnd = raw.indexOf("://") + 3;
  const firstDelimiter = raw.slice(schemeEnd).search(/[/?#]/);
  const hostEnd = firstDelimiter < 0 ? raw.length : schemeEnd + firstDelimiter;
  const hostCjk = HOST_END_CJK.exec(raw.slice(schemeEnd, hostEnd));
  if (hostCjk) {
    limit = Math.min(limit, schemeEnd + hostCjk.index + hostCjk[0].length);
  }

  if (hostEnd < limit) {
    const rest = raw.slice(hostEnd, limit);
    const pathKana = PATH_ASCII_KANA.exec(rest);
    if (pathKana && !/[^\x00-\x7F]/.test(rest.slice(0, pathKana.index))) {
      limit = Math.min(limit, hostEnd + pathKana.index + 1);
    }
  }

  // Cut before `**` or `~~` swallowed into a bare URL when it is an emphasis boundary (not a
  // path glob like `https://example.com/glob/**/東京`).
  const emphasisRegex = /\*\*|~~/g;
  emphasisRegex.lastIndex = schemeEnd;
  for (
    let match = emphasisRegex.exec(raw);
    match && match.index < limit;
    match = emphasisRegex.exec(raw)
  ) {
    const before = raw[match.index - 1] ?? "";
    const after = raw[match.index + 2] ?? "";
    if (before === "/" || after === "/") continue;
    const boundaryAfter =
      after === "" ||
      CJK_LETTER.test(after) ||
      SCRIPT_PUNCTUATION.test(after) ||
      /[\p{P}\p{S}]/u.test(after);
    const closingIndex = boundaryAfter ? -1 : raw.indexOf(match[0], match.index + 2);
    const closingAfter = closingIndex >= 0 ? (raw[closingIndex + 2] ?? "") : "";
    const pairedWithCjk =
      closingIndex >= 0 &&
      raw[closingIndex - 1] !== "/" &&
      closingAfter !== "/" &&
      (closingAfter === "" ||
        CJK_LETTER.test(closingAfter) ||
        SCRIPT_PUNCTUATION.test(closingAfter));
    if (boundaryAfter || pairedWithCjk) {
      limit = Math.min(limit, match.index);
      break;
    }
  }

  // Cut at an unbalanced `)` (e.g. `(https://example.com)**テスト**`).
  let openParens = 0;
  for (let i = schemeEnd; i < limit; i += 1) {
    const ch = raw[i];
    if (ch === "(") openParens += 1;
    else if (ch === ")") {
      if (openParens === 0) {
        limit = i;
        break;
      }
      openParens -= 1;
    }
  }

  // Strip trailing GFM-excluded punctuation left exposed by trimming above.
  if (limit < raw.length) {
    while (limit > schemeEnd && /[?!.,:*_~'"]/.test(raw[limit - 1]!)) {
      limit -= 1;
    }
  }
  return limit;
}

// md4c's `$` math rule: a run of one or two `$` opens after a line start, whitespace or punctuation
// and closes, with the same run length, before a line end, whitespace or punctuation.
// Pairing runs in one pass keeps text with many unclosed `$` linear, unlike a lazy regex.
const MATH_TOKEN = /\\[([]|(?<![\\$])\${1,2}(?!\$)/gu;
const AFTER_BOUNDARY = /(?<![^\s\p{P}\p{S}])/uy;
const BEFORE_BOUNDARY = /(?![^\s\p{P}\p{S}])/uy;

const atBoundary = (boundary: RegExp, text: string, index: number): boolean => {
  boundary.lastIndex = index;
  return boundary.test(text);
};

function holdsNativeMath(text: string): boolean {
  const opened = [false, false, false];
  MATH_TOKEN.lastIndex = 0;
  for (let token = MATH_TOKEN.exec(text); token; token = MATH_TOKEN.exec(text)) {
    if (token[0][0] === "\\") return true;
    const length = token[0].length;
    if (opened[length] && atBoundary(BEFORE_BOUNDARY, text, MATH_TOKEN.lastIndex)) return true;
    if (atBoundary(AFTER_BOUNDARY, text, token.index)) opened[length] = true;
  }
  return false;
}

/** md4c may read math in this block when math rendering is on, and a URL inside math is not a link. */
export function mayHoldNativeMath(node: Root | RootContent, source: string): boolean {
  return (
    (node.type === "paragraph" || node.type === "heading" || node.type === "tableCell") &&
    holdsNativeMath(source.slice(node.position?.start.offset, node.position?.end.offset))
  );
}

// `<img src="https://…` is an HTML attribute still streaming in, which brackets would break.
function inUnfinishedHtmlTag(source: string, start: number): boolean {
  const tag = source.lastIndexOf("<", start - 1);
  return tag >= 0 && /^<[a-z][^<>]*=["']?$/i.test(source.slice(tag, start));
}

/** The `<url>` edit for a bare `http(s)` URL GFM linked, given the node after it, or null. */
export function nativeAutolinkEdit(
  link: Link,
  next: RootContent | undefined,
  source: string,
): { start: number; end: number; content: string } | null {
  const label = link.children.length === 1 ? link.children[0] : undefined;
  const start = link.position?.start.offset;
  const end = link.position?.end.offset;
  if (
    label?.type !== "text" ||
    label.value !== link.url ||
    !/^https?:\/\/[^\s<>\\]+$/i.test(link.url) ||
    start === undefined ||
    end === undefined ||
    !isBareLink(link, source) ||
    inUnfinishedHtmlTag(source, start)
  )
    return null;
  const raw = source.slice(start, end);
  const trimmedLength = trimCjkSwallowedUrlTail(raw);
  if (trimmedLength < raw.length) {
    if (trimmedLength <= raw.indexOf("://") + 3) return null;
    const trimmedUrl = raw.slice(0, trimmedLength);
    const tail = raw.slice(trimmedLength);
    if (/https?:\/\//i.test(tail)) {
      return {
        start,
        end,
        content: `<${trimmedUrl}>${markdownWithNativeAutolinks(tail)}`,
      };
    }
    return { start, end: start + trimmedLength, content: `<${trimmedUrl}>` };
  }
  // Web keeps the `_` and `~` GFM drops from a URL's end (remarkKeepAutolinkSuffixes).
  const suffix = next?.type === "text" ? (/^[_~]+/.exec(next.value)?.[0] ?? "") : "";
  const to = source.startsWith(suffix, end) ? end + suffix.length : end;
  return { start, end: to, content: `<${source.slice(start, to)}>` };
}

/** Writes each bare `http(s)` URL GFM links as `<url>` (see above). */
export function markdownWithNativeAutolinks(markdown: string): string {
  if (!/https?:\/\//i.test(markdown)) return markdown;
  // remark-parse leaves one leading BOM out of its offsets.
  const bom = markdown.startsWith("\uFEFF") ? "\uFEFF" : "";
  const source = markdown.slice(bom.length);
  const parts = [bom];
  let cursor = 0;
  const visit = (node: Root | RootContent) => {
    if (mayHoldNativeMath(node, source)) return;
    if (node.type === "link" || node.type === "linkReference" || !("children" in node)) return;
    node.children.forEach((child, index) => {
      const edit =
        child.type === "link" ? nativeAutolinkEdit(child, node.children[index + 1], source) : null;
      if (edit) {
        parts.push(source.slice(cursor, edit.start), edit.content);
        cursor = edit.end;
      } else visit(child);
    });
  };
  visit(autolinkParser.runSync(autolinkParser.parse(source), source));
  return cursor === 0 ? markdown : parts.join("") + source.slice(cursor);
}
