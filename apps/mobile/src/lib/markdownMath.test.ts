import { describe, expect, it } from "vite-plus/test";
import { parseMarkdown } from "react-native-enriched-markdown/src/web/parseMarkdown";
import type { ASTNode } from "react-native-enriched-markdown/src/web/types";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import { markdownForNativeRendering, markdownWithTextDirection } from "./markdownDocument";
import { breakableTex, markdownWithNativeMath } from "./nativeMath";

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

function collectProseTexts(node: ASTNode, out: string[] = []): string[] {
  if (node.type === "LatexMathInline" || node.type === "LatexMathDisplay") return out;
  if (node.type === "Text" && node.content !== undefined) out.push(node.content);
  for (const child of node.children ?? []) {
    collectProseTexts(child, out);
  }
  return out;
}

describe("breakableTex", () => {
  it.each([
    ["braced exponent before =", "x^{a+b}=c", ["x^{a+b}", "=c"]],
    ["superscript plus before =", "x^+ = 1", ["x^+", "= 1"]],
    ["subscript minus before binary +", "x_- + 1", ["x_-", "+\\: 1"]],
    ["unary minus after relation", "a = -b", ["a", "= -b"]],
    ["unary minus at start", "-a + b", ["-a", "+\\: b"]],
    ["unary minus after comma", "a, -b + c", ["a, -b", "+\\: c"]],
    ["unary minus after binary op", "a + -b", ["a", "+\\: -b"]],
    [
      "unary minus after big operator limits",
      "\\int_0^1 -x\\,dx + y",
      ["\\int_0^1 -x\\,dx", "+\\: y"],
    ],
    ["parenthesized group", "f(a+b) = c", ["f(a+b)", "= c"]],
    [
      "left/right curly delimiters",
      "\\left\\{\\cos a - \\cos b\\right\\} = 1",
      ["\\left\\{\\cos a - \\cos b\\right\\}", "= 1"],
    ],
    ["mixed bracket pool interval", "[0,1) \\subset A", ["[0,1)", "\\subset A"]],
    ["braced set literal", "\\{x \\in A : x > 0\\} = B", ["\\{x \\in A : x > 0\\}", "= B"]],
    ["command boundary \\in vs \\int/\\infty", "\\int_0^\\infty", ["\\int_0^\\infty"]],
    ["command boundary \\to vs \\top", "a \\top b", ["a \\top b"]],
    ["command boundary \\leq vs \\leqq", "a \\leqq b", ["a", "\\leqq b"]],
    [
      "relations and binary operators",
      "\\sin x\\sin y = -\\frac{1}{2}z + c",
      ["\\sin x\\sin y", "= -\\frac{1}{2}z", "+\\: c"],
    ],
    [
      "pm and mp binary operators",
      "a \\pm b \\mp c \\fallingdotseq d",
      ["a", "\\pm\\: b", "\\mp\\: c", "\\fallingdotseq d"],
    ],
    [
      "escaped percent and ampersand",
      "50\\% + 50\\% = 100\\%",
      ["50\\%", "+\\: 50\\%", "= 100\\%"],
    ],
    ["\\not before operator or relation", "a \\not+ b", ["a \\not+ b"]],
    ["\\not before =", "a \\not= b", ["a \\not= b"]],
    [
      "cases environment after =",
      "f(x) = \\begin{cases} x & x \\ge 0 \\\\ -x & x < 0 \\end{cases}",
      ["f(x)", "= \\begin{cases} x & x \\ge 0 \\\\ -x & x < 0 \\end{cases}"],
    ],
    [
      "aligned environment unsplit",
      "\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}",
      ["\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}"],
    ],
    ["top-level line break unsplit", "a = b \\\\ c = d", ["a = b \\\\ c = d"]],
    ["top-level alignment tab unsplit", "a &= b + c", ["a &= b + c"]],
    ["comment % unsplit", "a + b % comment", ["a + b % comment"]],
    ["\\tag unsplit", "a + b = c \\tag{1}", ["a + b = c \\tag{1}"]],
    ["unbalanced paren", "a + (b = c", ["a + (b = c"]],
    ["extra closing paren", "a + b) = c", ["a + b) = c"]],
    ["unbalanced brace", "a + {b = c", ["a + {b = c"]],
    ["unbalanced \\left", "\\left(a + b", ["\\left(a + b"]],
    ["unbalanced \\begin", "\\begin{aligned} a = b", ["\\begin{aligned} a = b"]],
    [
      "mismatched \\end",
      "\\begin{aligned} a = b \\end{cases}",
      ["\\begin{aligned} a = b \\end{cases}"],
    ],
    ["top-level \\displaystyle switch", "\\displaystyle a + b = c", ["\\displaystyle a + b = c"]],
    ["top-level \\textstyle switch", "\\textstyle a + b", ["\\textstyle a + b"]],
    ["top-level \\scriptstyle switch", "\\scriptstyle a + b", ["\\scriptstyle a + b"]],
    ["top-level \\color switch", "\\color{red} a = b", ["\\color{red} a = b"]],
    ["top-level \\bf switch", "\\bf a + b", ["\\bf a + b"]],
    ["top-level \\large size switch", "\\large a + b", ["\\large a + b"]],
    ["scoped \\color inside braces splits", "{\\color{red} a} = b", ["{\\color{red} a}", "= b"]],
  ])("handles %s", (_label, input, expected) => {
    const pieces = breakableTex(input);
    expect(pieces).toEqual(expected);
    const rejoined = pieces.map((piece) => piece.replace(/^(\+|-|\\pm|\\mp)\\:/, "$1")).join(" ");
    expect(rejoined.replace(/\s+/g, "")).toBe(input.trim().replace(/\s+/g, ""));
  });
});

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
    expect(collectMathNodes(listDisplay)).toEqual([
      { type: "LatexMathDisplay", text: "\\displaystyle y=2" },
    ]);
    expect(collectTypes(listDisplay)).toContain("LineBreak");
    expect(collectProseTexts(listDisplay)).toEqual(["です"]);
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
    "環境変数$HOMEから長い日本語の説明を経て$PATHを確認します",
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

describe("wrappable inline math and list display math", () => {
  const longFormula = "a_1 + a_2 + a_3 + a_4 + a_5 + a_6 = b_1 + b_2";

  it("splits long inline formulas for both $...$ and \\(...\\) and leaves short ones whole", async () => {
    for (const input of [
      `Compute $${longFormula}$`.replace("$$", "$"),
      `Compute \\(${longFormula}\\)`,
    ]) {
      const normalized = markdownWithNativeMath(input);
      expect(markdownWithNativeMath(normalized)).toBe(normalized);
      const ast = await parseNative(normalized);
      expect(collectMathNodes(ast)).toEqual([
        { type: "LatexMathInline", text: "a_1" },
        { type: "LatexMathInline", text: "+\\: a_2" },
        { type: "LatexMathInline", text: "+\\: a_3" },
        { type: "LatexMathInline", text: "+\\: a_4" },
        { type: "LatexMathInline", text: "+\\: a_5" },
        { type: "LatexMathInline", text: "+\\: a_6" },
        { type: "LatexMathInline", text: "= b_1" },
        { type: "LatexMathInline", text: "+\\: b_2" },
      ]);
    }

    const shortFormula = "Short $f(x) = ax^2 + bx + c$ and \\(g(x) = x + 1\\).";
    expect(markdownWithNativeMath(shortFormula)).toBe(shortFormula);
  });

  it("leaves long inline math inside table cells and link labels untouched", async () => {
    const table = `| Expr |\n| - |\n| $${longFormula}$ |`.replace("$$", "$");
    expect(markdownWithNativeMath(table)).toBe(table);
    const tableAst = await parseNative(markdownWithNativeMath(table));
    expect(collectMathNodes(tableAst)).toEqual([{ type: "LatexMathInline", text: longFormula }]);

    const link = `See [$${longFormula}$](https://example.com) now.`.replace("$$", "$");
    expect(markdownWithNativeMath(link)).toBe(link);
    const linkAst = await parseNative(markdownWithNativeMath(link));
    expect(collectMathNodes(linkAst)).toEqual([{ type: "LatexMathInline", text: longFormula }]);
  });

  it("renders the real-world list and long-inline Japanese message cleanly and idempotently", async () => {
    const input = [
      "1. 両辺を積分する：",
      "   $$\\int_0^1 \\frac{x^2}{\\sqrt{1+x^2}}\\,dx + \\sum_{k=1}^{n} \\frac{1}{k(k+1)} + \\lim_{x \\to 0}\\frac{\\sin x}{x} = 1 + \\frac{n}{n+1}$$",
      "   したがって最小値は $1$ である。",
      "2. 長い式 $\\sin\\left(x\\right)\\sin\\left(x+\\frac{\\pi}{3}\\right) = -\\frac{1}{2}\\left\\{\\cos\\left(2x+\\frac{\\pi}{3}\\right) - \\cos\\left(-\\frac{\\pi}{3}\\right)\\right\\}$ を整理する。",
      "   - 入れ子 $$y = \\frac{1}{2}x^2$$",
    ].join("\n");

    const normalized = markdownWithNativeMath(input);
    expect(markdownWithNativeMath(normalized)).toBe(normalized);

    const ast = await parseNative(normalized);
    expect(ast.children).toHaveLength(1);
    const list = ast.children?.[0];
    expect(list?.type).toBe("OrderedList");
    expect(list?.children).toHaveLength(2);

    const [item1, item2] = list!.children!;
    expect(collectMathNodes(item1!)).toEqual([
      {
        type: "LatexMathDisplay",
        text: "\\displaystyle \\int_0^1 \\frac{x^2}{\\sqrt{1+x^2}}\\,dx",
      },
      { type: "LatexMathInline", text: "\\displaystyle +\\: \\sum_{k=1}^{n} \\frac{1}{k(k+1)}" },
      { type: "LatexMathInline", text: "\\displaystyle +\\: \\lim_{x \\to 0}\\frac{\\sin x}{x}" },
      { type: "LatexMathInline", text: "\\displaystyle = 1" },
      { type: "LatexMathInline", text: "\\displaystyle +\\: \\frac{n}{n+1}" },
      { type: "LatexMathInline", text: "1" },
    ]);
    expect(collectTypes(item1!)).toContain("LineBreak");

    expect(item2?.children?.some((child) => child.type === "UnorderedList")).toBe(true);
    const nestedList = item2!.children!.find((child) => child.type === "UnorderedList")!;
    expect(collectMathNodes(item2!)).toEqual([
      {
        type: "LatexMathInline",
        text: "\\sin\\left(x\\right)\\sin\\left(x+\\frac{\\pi}{3}\\right)",
      },
      {
        type: "LatexMathInline",
        text: "= -\\frac{1}{2}\\left\\{\\cos\\left(2x+\\frac{\\pi}{3}\\right) - \\cos\\left(-\\frac{\\pi}{3}\\right)\\right\\}",
      },
      { type: "LatexMathDisplay", text: "\\displaystyle y = \\frac{1}{2}x^2" },
    ]);
    expect(collectTypes(nestedList)).not.toContain("LineBreak");
    expect(collectProseTexts(ast).some((text) => text.includes("\\"))).toBe(false);
  });

  it("handles multiline list display math, style switches, and trailing break boundaries", async () => {
    const multiline = [
      "1. 展開する：",
      "   $$",
      "   a_1 + a_2 + a_3",
      "   + a_4 + a_5 + a_6 = b_1 + b_2",
      "   $$   ",
      "   続く文。",
      "2. 末尾の式：",
      "   \\[",
      "   \\textstyle x + y",
      "   \\]",
      "3. 空行の後：",
      "   \\[z = 1\\]",
      "",
      "   別段落。",
      "4. 引用内：",
      "   > $$",
      "   > p + q",
      "   > $$",
      "   > 引用続き。",
    ].join("\n");

    const normalized = markdownWithNativeMath(multiline);
    expect(markdownWithNativeMath(normalized)).toBe(normalized);
    const ast = await parseNative(normalized);
    expect(ast.children).toHaveLength(1);
    const list = ast.children?.[0];
    expect(list?.type).toBe("OrderedList");
    expect(list?.children).toHaveLength(4);

    const [item1, item2, item3, item4] = list!.children!;
    expect(collectTypes(item1!)).toContain("LineBreak");
    expect(collectMathNodes(item1!)[0]).toEqual({
      type: "LatexMathDisplay",
      text: "\\displaystyle a_1",
    });
    expect(collectTypes(item2!)).not.toContain("LineBreak");
    expect(collectMathNodes(item2!)).toEqual([
      { type: "LatexMathDisplay", text: "\\textstyle x + y" },
    ]);
    expect(collectTypes(item3!)).not.toContain("LineBreak");
    expect(collectMathNodes(item3!)).toEqual([
      { type: "LatexMathDisplay", text: "\\displaystyle z = 1" },
    ]);
    expect(collectTypes(item4!)).toContain("Blockquote");
    expect(collectTypes(item4!)).toContain("LineBreak");
    expect(collectMathNodes(item4!)).toEqual([
      { type: "LatexMathDisplay", text: "\\displaystyle p + q" },
    ]);
    expect(collectProseTexts(ast).some((text) => text.includes("\\"))).toBe(false);
  });

  it("leaves non-list display formulas and unclosed streaming formulas untouched", () => {
    const standalone = `$$\n${longFormula}\n$$`;
    expect(markdownWithNativeMath(standalone)).toBe(standalone);

    const unclosedSamples = [
      "Compute $a_1 + a_2 + a_3 + a_4 + a_5 + a_6 = b",
      "Compute \\(a_1 + a_2 + a_3 + a_4 + a_5 + a_6 = b",
      "1. item\n   $$\\int_0^1 \\frac{x^2}{\\sqrt{1+x^2}}\\,dx",
      "1. item\n   \\[\\int_0^1 \\frac{x^2}{\\sqrt{1+x^2}}\\,dx",
    ];
    for (const sample of unclosedSamples) {
      expect(markdownWithNativeMath(sample)).toBe(sample);
    }

    const streamingMessage =
      "1. 計算：\n   $$\\int_0^1 x\\,dx + \\sum_{k=1}^n \\frac{1}{k(k+1)} = 1 + a_1 + a_2$$\n   次の式 $a_1 + a_2 + a_3 + a_4 + a_5 + a_6 = b_1 + b_2$ 終わり。";
    for (let end = 0; end <= streamingMessage.length; end += 1) {
      expect(() => markdownWithNativeMath(streamingMessage.slice(0, end))).not.toThrow();
    }
  });
});
