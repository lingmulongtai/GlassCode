import type { Root } from "mdast";
import { markdownMathRanges, parseMarkdownWithMath } from "@t3tools/shared/markdownMath";

import {
  applyMarkdownEdits,
  splitLeadingBom,
  type MarkdownEdit,
  type MarkdownNode,
} from "./markdownDocument";

const MAX_UNBROKEN_GLYPHS = 20;
const CJK_CLASS =
  "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\u3005\\u30FC]";
const CJK_CHAR = new RegExp(CJK_CLASS, "u");
const DOLLAR_TOUCHES_CJK = new RegExp(`${CJK_CLASS}\\$|\\$${CJK_CLASS}`, "u");
const LONG_DOLLAR_INLINE = /\$[^$\r\n]{21,}\$/;
const LIST_DISPLAY_LINE = /^(?:[ \t]+|[ \t>]*(?:[-+*]|\d+[.)])[ \t])[^\r\n]*(?:\$\$|\\\[)/m;
const LIST_MARKER_LINE = /^[ \t>]*(?:[-+*]|\d+[.)])[ \t]/m;
const LINE_CONTAINER_PREFIX = /^[ \t>]*(?:(?:[-+*]|\d+[.)])[ \t]+[ \t>]*)*/;
const ATX_HEADING = /^#{1,6}(?:[ \t]|$)/;
const STYLE_SWITCH_START = /^\\(?:display|text|script|scriptscript)style(?![A-Za-z])/;
const SPLIT_CONTINUATION = /^[ \t]+\\\(\\displaystyle(?![A-Za-z])/;
const TEX_TOKEN = /\\(?:[A-Za-z]+|[\s\S])|[^\s]/g;

const words = (list: string) => new Set(list.split(" "));
const RELATIONS = words(
  "= < > \\leq \\le \\leqq \\leqslant \\geq \\ge \\geqq \\geqslant \\neq \\ne \\equiv \\approx \\sim \\simeq \\cong \\propto \\ll \\gg \\prec \\preceq \\succ \\succeq \\doteq \\fallingdotseq \\risingdotseq \\asymp \\models \\perp \\parallel \\in \\ni \\notin \\subset \\subseteq \\supset \\supseteq \\subsetneq \\supsetneq \\to \\gets \\mapsto \\longmapsto \\rightarrow \\leftarrow \\leftrightarrow \\longrightarrow \\longleftarrow \\longleftrightarrow \\Rightarrow \\Leftarrow \\Leftrightarrow \\Longrightarrow \\Longleftarrow \\Longleftrightarrow \\implies \\impliedby \\iff",
);
const BINARY_OPS = words("+ - \\pm \\mp");
const SCOPING_SWITCHES = words(
  "\\displaystyle \\textstyle \\scriptstyle \\scriptscriptstyle \\color \\bf \\rm \\it \\sf \\tt \\cal \\mit \\oldstyle \\bfseries \\rmfamily \\itshape \\sffamily \\ttfamily \\mdseries \\upshape \\slshape \\scshape \\normalfont \\tiny \\scriptsize \\footnotesize \\small \\normalsize \\large \\Large \\LARGE \\huge \\Huge",
);
const NON_ATOM_OPS = words(
  ", ; : * / \\times \\cdot \\div \\ast \\star \\circ \\bullet \\oplus \\ominus \\otimes \\oslash \\odot \\wedge \\vee \\land \\lor \\cap \\cup \\setminus \\bmod \\pmod \\mid \\neg \\lnot",
);
const BIG_OPS = words(
  "\\sum \\prod \\coprod \\int \\iint \\iiint \\oint \\lim \\limsup \\liminf \\sup \\inf \\max \\min \\sin \\cos \\tan \\cot \\sec \\csc \\arcsin \\arccos \\arctan \\sinh \\cosh \\tanh \\log \\ln \\exp \\det \\arg \\deg \\gcd \\ker \\dim \\Pr \\bigcup \\bigcap \\bigoplus \\bigotimes \\bigwedge \\bigvee",
);
const SPACING_CMDS = new Set([
  "\\ ",
  ...words(
    "\\, \\; \\: \\! \\quad \\qquad \\enspace \\thinspace \\medspace \\thickspace \\negthinspace \\limits \\nolimits",
  ),
]);
const ZERO_GLYPHS = new Set([
  ...SPACING_CMDS,
  ...words(
    "{ } ^ _ & \\\\ \\left \\right \\middle \\big \\Big \\bigg \\Bigg \\bigl \\bigr \\Bigl \\Bigr \\biggl \\biggr \\Biggl \\Biggr \\frac \\dfrac \\tfrac \\cfrac \\sqrt \\overline \\underline \\hat \\bar \\vec \\tilde \\dot \\ddot \\widehat \\widetilde \\text \\mathrm \\mathbf \\mathit \\mathcal \\mathbb \\mathfrak \\mathsf \\mathtt \\operatorname \\boldsymbol \\bm \\displaystyle \\textstyle \\scriptstyle \\scriptscriptstyle",
  ),
]);

function visibleTexLength(tex: string): number {
  let glyphs = 0;
  for (const [token] of tex.matchAll(TEX_TOKEN)) {
    if (!ZERO_GLYPHS.has(token)) glyphs += 1;
  }
  return glyphs;
}

export function breakableTex(tex: string): string[] {
  const trimmed = tex.trim();
  if (trimmed === "") return [trimmed];

  let braces = 0;
  let lefts = 0;
  let brackets = 0;
  let afterBigOp = false;
  let braceKeepsBigOp = false;
  let prev: "start" | "atom" | "nonAtom" | "script" | "not" = "start";
  const envs: string[] = [];
  const splits: Array<{ index: number; opEnd: number; binary: boolean }> = [];
  const atTop = () => braces === 0 && lefts === 0 && brackets === 0 && envs.length === 0;
  const closeGroup = (keepBigOp = false) => {
    if (!atTop()) return;
    afterBigOp = keepBigOp;
    prev = keepBigOp ? "nonAtom" : "atom";
  };
  const re = new RegExp(TEX_TOKEN.source, "g");

  for (let match = re.exec(trimmed); match !== null; match = re.exec(trimmed)) {
    const token = match[0];
    const top = atTop();
    if (token === "%" || token === "\\tag") return [trimmed];

    if (token === "{") {
      if (top) braceKeepsBigOp = afterBigOp && prev === "script";
      braces += 1;
      prev = "nonAtom";
    } else if (token === "}") {
      if (--braces < 0) return [trimmed];
      closeGroup(braceKeepsBigOp);
      if (atTop()) braceKeepsBigOp = false;
    } else if (token === "\\left" || token === "\\right") {
      const delim = re.exec(trimmed);
      if (!delim || delim[0] === "\\") return [trimmed];
      if (token === "\\left") {
        lefts += 1;
        prev = "nonAtom";
      } else {
        if (--lefts < 0) return [trimmed];
        closeGroup();
      }
    } else if (token === "\\begin" || token === "\\end") {
      const env = /^\s*\{([^{}]+)\}/.exec(trimmed.slice(re.lastIndex));
      if (!env) return [trimmed];
      re.lastIndex += env[0].length;
      const name = env[1]!.trim();
      if (token === "\\begin") {
        envs.push(name);
        prev = "nonAtom";
      } else {
        if (envs.pop() !== name) return [trimmed];
        closeGroup();
      }
    } else if (token === "(" || token === "[" || token === "\\{") {
      brackets += 1;
      prev = "nonAtom";
    } else if (token === ")" || token === "]" || token === "\\}") {
      if (--brackets < 0) return [trimmed];
      closeGroup();
    } else if (top) {
      if (token === "\\\\" || token === "&" || SCOPING_SWITCHES.has(token)) return [trimmed];
      if (token === "^" || token === "_") {
        prev = "script";
      } else if (token === "\\not") {
        afterBigOp = false;
        prev = "not";
      } else if (!SPACING_CMDS.has(token)) {
        if (prev === "script") {
          prev = afterBigOp ? "nonAtom" : "atom";
        } else if (RELATIONS.has(token) || BINARY_OPS.has(token)) {
          if (prev === "atom" && re.lastIndex < trimmed.length) {
            splits.push({ index: match.index, opEnd: re.lastIndex, binary: BINARY_OPS.has(token) });
          }
          afterBigOp = false;
          prev = "nonAtom";
        } else if (BIG_OPS.has(token)) {
          afterBigOp = true;
          prev = "nonAtom";
        } else {
          afterBigOp = false;
          prev = NON_ATOM_OPS.has(token) ? "nonAtom" : "atom";
        }
      }
    }
  }

  if (!atTop() || splits.length === 0) return [trimmed];
  return [
    trimmed.slice(0, splits[0]!.index).trimEnd(),
    ...splits.map(({ index, opEnd, binary }, k) => {
      const next = splits[k + 1]?.index ?? trimmed.length;
      return binary
        ? `${trimmed.slice(index, opEnd)}\\:${trimmed.slice(opEnd, next).trimEnd()}`
        : trimmed.slice(index, next).trimEnd();
    }),
  ];
}

interface MathContext {
  readonly inList: boolean;
  readonly inLink: boolean;
  readonly inHeading: boolean;
  readonly follow: "" | "next-line" | "same-line";
}

function collectMathContexts(tree: Root, source: string, bomOffset: number) {
  const contexts = new Map<number, MathContext>();
  const visit = (node: MarkdownNode, inList: boolean, inLink: boolean, inHeading: boolean) => {
    const list = inList || node.type === "listItem";
    const link = inLink || node.type === "link" || node.type === "linkReference";
    const heading = inHeading || node.type === "heading";
    if (!("children" in node)) return;
    const children = node.children as readonly MarkdownNode[];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i]!;
      if (child.type !== "math" && child.type !== "inlineMath") {
        visit(child, list, link, heading);
        continue;
      }
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (start === undefined || end === undefined) continue;
      let follow: MathContext["follow"] = "";
      if (list && !link && !heading) {
        const next = children[i + 1];
        if (
          child.type === "math" &&
          next?.type === "paragraph" &&
          next.position?.start.offset !== undefined &&
          /^[ \t]*(?:\r\n|\r|\n)[ \t>]*$/.test(source.slice(end, next.position.start.offset))
        ) {
          follow = "next-line";
        } else if (
          child.type === "inlineMath" &&
          node.type === "paragraph" &&
          node.position?.end.offset !== undefined &&
          next?.type !== "break" &&
          children.slice(i + 1).some((s) => s.type !== "text" || s.value.trim() !== "")
        ) {
          follow = /^[ \t]*(?:\r\n|\r|\n)/.test(source.slice(end, node.position.end.offset))
            ? "next-line"
            : "same-line";
        }
      }
      contexts.set(start + bomOffset, { inList: list, inLink: link, inHeading: heading, follow });
    }
  };
  visit(tree, false, false, false);
  return contexts;
}

function mayNeedNativeMath(markdown: string): boolean {
  if (!markdown.includes("$") && !markdown.includes("\\(") && !markdown.includes("\\["))
    return false;
  if (DOLLAR_TOUCHES_CJK.test(markdown) || LONG_DOLLAR_INLINE.test(markdown)) return true;
  const openParen = markdown.indexOf("\\(");
  if (openParen !== -1 && markdown.lastIndexOf("\\)") - openParen >= 23) return true;
  return (
    LIST_DISPLAY_LINE.test(markdown) ||
    (markdown.includes("\\[") && LIST_MARKER_LINE.test(markdown))
  );
}

/**
 * Normalizes math for the native md4c renderer: rewrites CJK-adjacent `$`, splits long inline
 * formulas into wrappable spans, and gives list display formulas `\displaystyle` and line breaks.
 */
export function markdownWithNativeMath(markdown: string): string {
  if (!mayNeedNativeMath(markdown)) return markdown;
  const [bom, source] = splitLeadingBom(markdown);
  const bomOffset = bom.length;
  const tree = parseMarkdownWithMath(markdown);
  const ranges = markdownMathRanges(markdown, tree);
  if (ranges.length === 0) return markdown;
  const contexts = collectMathContexts(tree, source, bomOffset);
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const edits: MarkdownEdit[] = [];

  for (const range of ranges) {
    if (!range.source.startsWith("$") && !range.source.startsWith("\\")) continue;
    const start = range.start - bomOffset;
    const end = range.end - bomOffset;
    const context = contexts.get(range.start);
    const before = start > 0 ? source[start - 1]! : "";
    const after = source[end] ?? "";
    const dollarTouchesCjk =
      range.source.startsWith("$") && (CJK_CHAR.test(before) || CJK_CHAR.test(after));

    if (!range.display) {
      const body = range.source.startsWith("$")
        ? range.source.slice(1, -1)
        : range.source.slice(2, -2);
      // Keep shell variable pairs like `変数$HOMEと$PATHを` literal.
      if (
        range.source.startsWith("$") &&
        CJK_CHAR.test(body.at(-1) ?? "") &&
        /[A-Za-z0-9_{(@?]/.test(after)
      ) {
        continue;
      }
      if (!range.inTable && !context?.inLink) {
        const collapsed = range.tex.replace(/\s*(?:\r\n|\r|\n)\s*/g, " ").trim();
        if (visibleTexLength(collapsed) > MAX_UNBROKEN_GLYPHS) {
          const pieces = breakableTex(collapsed);
          if (pieces.length > 1) {
            edits.push({ start, end, content: pieces.map((piece) => `\\(${piece}\\)`).join(" ") });
            continue;
          }
        }
      }
      if (dollarTouchesCjk) edits.push({ start, end, content: `\\(${body}\\)` });
      continue;
    }

    if (context?.inList && !range.inTable && !context.inLink && !context.inHeading) {
      const collapsed = range.tex.replace(/\s*(?:\r\n|\r|\n)\s*/g, " ").trim();
      if (
        range.source.startsWith("\\[") &&
        STYLE_SWITCH_START.test(collapsed) &&
        SPLIT_CONTINUATION.test(source.slice(end))
      ) {
        continue;
      }
      const prefix =
        collapsed !== "" && !STYLE_SWITCH_START.test(collapsed) ? "\\displaystyle " : "";
      const pieces =
        visibleTexLength(collapsed) > MAX_UNBROKEN_GLYPHS ? breakableTex(collapsed) : [collapsed];
      const rendered = pieces
        .map((piece, i) => (i === 0 ? `\\[${prefix}${piece}\\]` : `\\(${prefix}${piece}\\)`))
        .join(" ");
      const trailingSpaces = context.follow ? /^[ \t]*/.exec(source.slice(end))![0].length : 0;
      const suffix =
        context.follow === "next-line" ? "\\" : context.follow === "same-line" ? `\\${eol}` : "";
      const content = `${rendered}${suffix}`;
      if (content !== source.slice(start, end + trailingSpaces)) {
        edits.push({ start, end: end + trailingSpaces, content });
      }
      continue;
    }

    if (!dollarTouchesCjk) continue;
    const delimiterLength = /^(\$+)/.exec(range.source)![1]!.length;
    const body = range.source.slice(delimiterLength, range.source.length - delimiterLength);
    let prefix = "";
    if (!range.inTable && !/[\r\n]/.test(range.source)) {
      const lineStart =
        start === 0
          ? 0
          : Math.max(source.lastIndexOf("\n", start - 1), source.lastIndexOf("\r", start - 1)) + 1;
      const nextBreak = source.slice(end).search(/[\r\n]/);
      const lineEnd = nextBreak === -1 ? source.length : end + nextBreak;
      const lineContentStart =
        lineStart + (LINE_CONTAINER_PREFIX.exec(source.slice(lineStart, start))?.[0].length ?? 0);
      if (
        source.slice(lineContentStart, start).trim() !== "" &&
        source.slice(end, lineEnd).trim() !== "" &&
        !ATX_HEADING.test(source.slice(lineContentStart, lineEnd))
      ) {
        prefix = "\n";
      }
    }
    edits.push({ start, end, content: `${prefix}\\[${body}\\]` });
  }

  return applyMarkdownEdits(markdown, edits);
}
