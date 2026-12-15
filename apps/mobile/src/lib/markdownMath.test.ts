import { describe, expect, it } from "vite-plus/test";
import { parseMarkdown } from "react-native-enriched-markdown/src/web/parseMarkdown";
import type { ASTNode } from "react-native-enriched-markdown/src/web/types";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownForNativeRendering,
  markdownWithNativeMath,
  markdownWithTextDirection,
} from "./markdownDocument";

const MD4C_FLAGS = {
  latexMath: true,
  admonitions: true,
  preserveWindowsPaths: true,
} as const;

const parseNative = (markdown: string) => parseMarkdown(markdown, MD4C_FLAGS);

const textOf = (node: ASTNode): string =>
  (node.content ?? "") + (node.children ?? []).map(textOf).join("");

function collectMathNodes(node: ASTNode, out: Array<{ type: string; text: string }> = []) {
  if (node.type === "LatexMathInline" || node.type === "LatexMathDisplay") {
    out.push({ type: node.type, text: textOf(node) });
  }
  for (const child of node.children ?? []) {
    collectMathNodes(child, out);
  }
  return out;
}

function collectTypes(node: ASTNode, out: string[] = []): string[] {
  out.push(node.type);
  for (const child of node.children ?? []) {
    collectTypes(child, out);
  }
  return out;
}

describe("CJK math in native Markdown", () => {
  it.each([
    ["CJK before", "値は$x=1$", [{ type: "LatexMathInline", text: "x=1" }]],
    ["CJK after", "$x=1$のとき", [{ type: "LatexMathInline", text: "x=1" }]],
    [
      "CJK on both sides",
      "関数$y = -\\dfrac{1}{2}x^2$は、$x=1$のとき",
      [
        { type: "LatexMathInline", text: "y = -\\dfrac{1}{2}x^2" },
        { type: "LatexMathInline", text: "x=1" },
      ],
    ],
    [
      "prolonged sound mark and iteration mark",
      "ー$x$々",
      [{ type: "LatexMathInline", text: "x" }],
    ],
    ["Hangul", "함수$x+1$입니다", [{ type: "LatexMathInline", text: "x+1" }]],
    ["Simplified Chinese", "函数$x+1$的值", [{ type: "LatexMathInline", text: "x+1" }]],
  ])("parses inline math with %s", async (_label, input, expected) => {
    expect(collectMathNodes(await parseNative(input))).not.toEqual(expected);

    const normalized = markdownWithNativeMath(input);
    expect(collectMathNodes(await parseNative(normalized))).toEqual(expected);
  });

  it("prevents asterisks inside CJK-adjacent math from turning into emphasis", async () => {
    const input = "式は$a_1*b_1*c$だ";
    const rawAst = await parseNative(input);
    expect(collectTypes(rawAst)).toContain("Emphasis");
    expect(collectMathNodes(rawAst)).toEqual([]);

    const ast = await parseNative(markdownWithNativeMath(input));
    expect(collectTypes(ast)).not.toContain("Emphasis");
    expect(collectMathNodes(ast)).toEqual([{ type: "LatexMathInline", text: "a_1*b_1*c" }]);
  });

  it("parses math inside bold, list items, blockquotes, and table cells", async () => {
    const boldAst = await parseNative(markdownWithNativeMath("**関数$y=1$だ**"));
    expect(boldAst.children).toMatchObject([
      {
        type: "Paragraph",
        children: [
          {
            type: "Strong",
            children: [
              { type: "Text", content: "関数" },
              { type: "LatexMathInline", children: [{ type: "Text", content: "y=1" }] },
              { type: "Text", content: "だ" },
            ],
          },
        ],
      },
    ]);

    const listAst = await parseNative(markdownWithNativeMath("- 項目$x=1$です"));
    expect(listAst.children?.[0]?.type).toBe("UnorderedList");
    expect(collectMathNodes(listAst)).toEqual([{ type: "LatexMathInline", text: "x=1" }]);

    const quoteAst = await parseNative(markdownWithNativeMath("> 引用$x=1$です"));
    expect(quoteAst.children?.[0]?.type).toBe("Blockquote");
    expect(collectMathNodes(quoteAst)).toEqual([{ type: "LatexMathInline", text: "x=1" }]);

    const tableInput = "| 値 | 式 |\n| - | - |\n| 関数$y$は | 次に$$y=2$$です |";
    const tableAst = await parseNative(markdownWithNativeMath(tableInput));
    expect(tableAst.children).toHaveLength(1);
    expect(tableAst.children?.[0]?.type).toBe("Table");
    expect(collectMathNodes(tableAst)).toEqual([
      { type: "LatexMathInline", text: "y" },
      { type: "LatexMathDisplay", text: "y=2" },
    ]);
  });

  it("promotes mid-line display math between text to its own native block", async () => {
    const input = "次に$$y=2$$です";
    expect(collectMathNodes(await parseNative(input))).toEqual([]);

    const ast = await parseNative(markdownWithNativeMath(input));
    expect(ast.children).toMatchObject([
      { type: "Paragraph", children: [{ type: "Text", content: "次に" }] },
      { type: "LatexMathDisplay", children: [{ type: "Text", content: "y=2" }] },
      { type: "Paragraph", children: [{ type: "Text", content: "です" }] },
    ]);

    const quoteDisplay = await parseNative(markdownWithNativeMath("> $$y=2$$です"));
    expect(quoteDisplay.children).toHaveLength(1);
    expect(quoteDisplay.children?.[0]?.type).toBe("Blockquote");
    expect(collectMathNodes(quoteDisplay)).toEqual([{ type: "LatexMathDisplay", text: "y=2" }]);

    const listDisplay = await parseNative(markdownWithNativeMath("- $$y=2$$です"));
    expect(listDisplay.children).toHaveLength(1);
    expect(listDisplay.children?.[0]?.type).toBe("UnorderedList");
    expect(collectMathNodes(listDisplay)).toEqual([{ type: "LatexMathDisplay", text: "y=2" }]);
  });

  it("keeps ATX headings intact when display math appears between text", async () => {
    const input = "## 見出し$$y=2$$続き";
    const ast = await parseNative(markdownWithNativeMath(input));
    expect(ast.children).toHaveLength(1);
    expect(ast.children?.[0]?.type).toBe("Heading");
    expect(collectMathNodes(ast)).toEqual([{ type: "LatexMathDisplay", text: "y=2" }]);
  });

  it("leaves code spans, code fences, math fences, and standalone display blocks untouched", async () => {
    const codeSpan = "関数`$y$`は";
    expect(markdownWithNativeMath(codeSpan)).toBe(codeSpan);
    expect(collectMathNodes(await parseNative(markdownWithNativeMath(codeSpan)))).toEqual([]);

    const codeFence = "```\n関数$y$は\n```";
    expect(markdownWithNativeMath(codeFence)).toBe(codeFence);
    expect(collectMathNodes(await parseNative(markdownWithNativeMath(codeFence)))).toEqual([]);

    const mathFence = "関数$x$は\n\n```math\ny=2\n```";
    expect(markdownWithNativeMath(mathFence)).toBe("関数\\(x\\)は\n\n```math\ny=2\n```");

    const standaloneDisplay = "関数$x$は\n\n$$\ny=2\n$$";
    const normalizedStandalone = markdownWithNativeMath(standaloneDisplay);
    expect(normalizedStandalone).toBe("関数\\(x\\)は\n\n$$\ny=2\n$$");
    expect(collectMathNodes(await parseNative(normalizedStandalone))).toEqual([
      { type: "LatexMathInline", text: "x" },
      { type: "LatexMathDisplay", text: " y=2 " },
    ]);
  });

  it.each([
    "価格は$5から$10です",
    "$5、税込$6です",
    "$HOMEと$PATHを",
    "環境変数$HOMEと$PATHを確認",
  ])("keeps prices and shell variables literal: %s", async (input) => {
    const normalized = markdownWithNativeMath(input);
    expect(normalized).toBe(input);
    const ast = await parseNative(normalized);
    expect(collectMathNodes(ast)).toEqual([]);
    expect(textOf(ast)).toBe(input);
  });

  it("handles a leading byte-order mark without shifting offsets", async () => {
    const input = "\uFEFF関数$y$は、$x=1$のとき";
    const normalized = markdownWithNativeMath(input);
    expect(normalized).toBe("\uFEFF関数\\(y\\)は、\\(x=1\\)のとき");
    expect(collectMathNodes(await parseNative(normalized))).toEqual([
      { type: "LatexMathInline", text: "y" },
      { type: "LatexMathInline", text: "x=1" },
    ]);
  });

  it.each([
    "See $x = 1$ and $$y = 2$$.",
    "関数 $y$ は、 $x=1$ のとき",
    "「$x$」と（$y$）",
    "関数\n$$\ny=2\n$$\nです",
    "数式のない日本語テキスト",
  ])("returns input without CJK-adjacent dollars unchanged: %s", (input) => {
    expect(markdownWithNativeMath(input)).toBe(input);
  });

  it("survives the full native rendering pipeline afterwards", async () => {
    const input = [
      '関数$y = -\\dfrac{1}{2}x^2$は、$x=1$のとき `src/app.ts` と <a href="https://example.com">参照</a> を見る。',
      "次に$$y=2$$です",
      "式は$a_1*b_1*c$だ",
      "説明\n| 項目 | 式 |\n| - | - |\n| 値 | 関数$z=3$です |",
      "開く [app](C:\\work\\.t3\\app.ts)",
    ].join("\n\n");

    const rendered = markdownWithTextDirection(
      markdownForNativeRendering(markdownWithNativeMath(input), ENRICHED_INLINE_FILE_LINK_REGEX),
    );
    const ast = await parseNative(rendered);

    expect(collectMathNodes(ast)).toEqual([
      { type: "LatexMathInline", text: "y = -\\dfrac{1}{2}x^2" },
      { type: "LatexMathInline", text: "x=1" },
      { type: "LatexMathDisplay", text: "y=2" },
      { type: "LatexMathInline", text: "a_1*b_1*c" },
      { type: "LatexMathInline", text: "z=3" },
    ]);
    expect(collectTypes(ast)).not.toContain("Emphasis");
    expect(collectTypes(ast)).toContain("Table");
    expect(ast.children?.some((child) => child.type === "LatexMathDisplay")).toBe(true);
  });
});
