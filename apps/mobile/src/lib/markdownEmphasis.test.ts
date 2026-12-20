import { describe, expect, it } from "vite-plus/test";
import {
  parseEnrichedMarkdown as parseMarkdown,
  type EnrichedMarkdownAstNode as ASTNode,
} from "./parseEnrichedMarkdown.test-support";

import { collectMobileAssistantTextSelectors } from "./assistantCitationSelection";
import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownForNativeRendering,
  markdownWithNativeEmphasis,
  markdownWithTextDirection,
} from "./markdownDocument";
import { cleanSelectionCopyText } from "./markdownEmphasis";
import { markdownWithNativeMath } from "./nativeMath";

const MD4C_FLAGS = {
  latexMath: true,
  admonitions: true,
  preserveWindowsPaths: true,
} as const;

const parseNative = (markdown: string, latexMath = true) =>
  parseMarkdown(markdown, { ...MD4C_FLAGS, latexMath });

const mobilePipelineWithoutEmphasis = (markdown: string, mathRenderingEnabled = true) =>
  markdownWithTextDirection(
    markdownForNativeRendering(
      mathRenderingEnabled ? markdownWithNativeMath(markdown) : markdown,
      ENRICHED_INLINE_FILE_LINK_REGEX,
    ),
  );

const fullMobilePipeline = (markdown: string, mathRenderingEnabled = true) =>
  markdownWithNativeEmphasis(mobilePipelineWithoutEmphasis(markdown, mathRenderingEnabled), {
    mathRenderingEnabled,
  });

const textOf = (node: ASTNode): string =>
  (node.content ?? "") + (node.children ?? []).map(textOf).join("");

function collectByType(
  node: ASTNode,
  target: ASTNode["type"],
  out: Array<ASTNode> = [],
): Array<ASTNode> {
  if (node.type === target) out.push(node);
  for (const child of node.children ?? []) {
    collectByType(child, target, out);
  }
  return out;
}

function collectProseTexts(node: ASTNode, out: string[] = []): string[] {
  if (
    node.type === "Code" ||
    node.type === "CodeBlock" ||
    node.type === "LatexMathInline" ||
    node.type === "LatexMathDisplay"
  ) {
    return out;
  }
  if (node.type === "Text" && node.content !== undefined) out.push(node.content);
  for (const child of node.children ?? []) {
    collectProseTexts(child, out);
  }
  return out;
}

describe("CJK emphasis and strikethrough in native Markdown", () => {
  it.each([
    ["CJK closing paren", "**テスト（詳細）**です", "テスト（詳細）"],
    ["CJK full-width colon", "**重要：**内容", "重要："],
    ["ASCII + CJK colon + ASCII", "**abc：**def", "abc："],
    ["CJK corner brackets both sides", "日本語**「abc」**日本語", "「abc」"],
    ["CJK lenticular brackets", "**【重要】**確認", "【重要】"],
    ["CJK ideographic period", "**完了。**次へ", "完了。"],
    ["CJK exclamation mark", "**注意！**確認", "注意！"],
    ["ASCII paren before CJK", "**foo (bar)**です", "foo (bar)"],
    ["ASCII plus symbols before CJK", "**C++**開発", "C++"],
    ["ASCII percent before CJK", "**50%**オフ", "50%"],
    ["inline code inside bold", "**`code`**です", "code"],
    ["inline math inside bold", "**$x$**です", "x"],
    ["CJK + inline math inside bold", "**関数$x=1$**です", "関数x=1"],
    ["markdown link inside bold", "**[link](https://example.com)**です", "link"],
    ["auto-linked file path inside bold", "**ファイル /tmp/a.ts**です", "ファイル /tmp/a.ts"],
    ["inline-code file path inside bold", "**ファイル `/tmp/a.ts`**です", "ファイル /tmp/a.ts"],
    ["emoji symbol at bold opener", "日本語**🔥重要**です", "🔥重要"],
    ["emoji symbol at bold closer", "**完了✅**しました", "完了✅"],
    ["RTL RLM mark before CJK opener", "\u200F**「abc」**", "「abc」"],
    [
      "bare URL followed by Japanese period and bold",
      "参照：https://docs.example.com。**重要な設定（必須）**を確認してください",
      "重要な設定（必須）",
    ],
    [
      "bare URL followed by Japanese comma and bold",
      "https://example.com、**「重要」**です",
      "「重要」",
    ],
    [
      "bare URL followed by Japanese parens and bold",
      "https://example.com（補足）**「重要」**です",
      "「重要」",
    ],
    [
      "bare URL followed by Japanese prose and bold",
      "https://example.com、日本語**「重要」**です",
      "「重要」",
    ],
    [
      "bare URL followed directly by Japanese verb and bold",
      "https://example.comを参照して**「設定」**を開く",
      "「設定」",
    ],
    [
      "bare URL path followed directly by Japanese verb and bold",
      "https://example.com/docsを開いて**「確認」**する",
      "「確認」",
    ],
    [
      "parenthesized URL followed by bold",
      "詳細は(https://example.com)**テスト（詳細）**です",
      "テスト（詳細）",
    ],
    [
      "bold wrapping URL with parens",
      "**https://example.com/a(b)**です",
      "https://example.com/a(b)",
    ],
    ["shell variable pair around bold", "変数$HOMEと**重要（必須）**と$PATHです", "重要（必須）"],
    [
      "space-prefixed shell variable pair around bold",
      "変数 $HOMEと**重要（必須）**と$PATHです",
      "重要（必須）",
    ],
    [
      "ASCII shell variables around CJK bold",
      "Set $HOME/**テスト（詳細）**foo/$PATH",
      "テスト（詳細）",
    ],
    [
      "Japanese-prefixed email adjacent to bold",
      "連絡先foo@example.com**「重要」**です",
      "「重要」",
    ],
  ])("parses bold %s without literal **", async (_label, input, expectedStrongText) => {
    const beforeFixAst = await parseNative(mobilePipelineWithoutEmphasis(input));
    expect(collectByType(beforeFixAst, "Strong")).toEqual([]);

    const prepared = fullMobilePipeline(input);
    expect(markdownWithNativeEmphasis(prepared)).toBe(prepared);

    const ast = await parseNative(prepared);
    const strongNodes = collectByType(ast, "Strong");
    expect(strongNodes.map(textOf)).toEqual([expectedStrongText]);
    expect(collectProseTexts(ast).join("")).not.toContain("**");
  });

  it("parses single-asterisk italic, triple-asterisk nested emphasis, and GFM strikethrough", async () => {
    const italicAst = await parseNative(fullMobilePipeline("*テスト（詳細）*です"));
    expect(collectByType(italicAst, "Emphasis").map(textOf)).toEqual(["テスト（詳細）"]);
    expect(collectProseTexts(italicAst).join("")).not.toContain("*");

    const tripleAst = await parseNative(fullMobilePipeline("***テスト（詳細）***です"));
    expect(collectByType(tripleAst, "Strong").map(textOf)).toEqual(["テスト（詳細）"]);
    expect(collectByType(tripleAst, "Emphasis").map(textOf)).toEqual(["テスト（詳細）"]);
    expect(collectProseTexts(tripleAst).join("")).not.toContain("*");

    const strikeAst = await parseNative(fullMobilePipeline("~~テスト（詳細）~~です"));
    expect(collectByType(strikeAst, "Strikethrough").map(textOf)).toEqual(["テスト（詳細）"]);
    expect(collectProseTexts(strikeAst).join("")).not.toContain("~~");
  });

  it("parses CJK bold inside headings, lists, blockquotes, and tables", async () => {
    const headingAst = await parseNative(fullMobilePipeline("## **テスト（詳細）**です"));
    expect(collectByType(headingAst, "Heading")).toHaveLength(1);
    expect(collectByType(headingAst, "Strong").map(textOf)).toEqual(["テスト（詳細）"]);
    expect(collectProseTexts(headingAst).join("")).not.toContain("**");

    const listAst = await parseNative(fullMobilePipeline("- **重要：**内容"));
    expect(collectByType(listAst, "UnorderedList")).toHaveLength(1);
    expect(collectByType(listAst, "Strong").map(textOf)).toEqual(["重要："]);
    expect(collectProseTexts(listAst).join("")).not.toContain("**");

    const quoteAst = await parseNative(fullMobilePipeline("> **重要：**内容"));
    expect(collectByType(quoteAst, "Blockquote")).toHaveLength(1);
    expect(collectByType(quoteAst, "Strong").map(textOf)).toEqual(["重要："]);
    expect(collectProseTexts(quoteAst).join("")).not.toContain("**");

    const tableInput = "| 見出し |\n| - |\n| **テスト（詳細）**です |";
    const tableAst = await parseNative(fullMobilePipeline(tableInput));
    expect(collectByType(tableAst, "Table")).toHaveLength(1);
    expect(collectByType(tableAst, "Strong").map(textOf)).toEqual(["テスト（詳細）"]);
    expect(collectProseTexts(tableAst).join("")).not.toContain("**");
  });

  it("never corrupts fenced code blocks, inline code, math, or bare autolinks", async () => {
    const fenced = '```ts\nconst x = "**テスト（詳細）**です";\n```';
    expect(markdownWithNativeEmphasis(fenced)).toBe(fenced);
    const fencedAst = await parseNative(fullMobilePipeline(fenced));
    expect(collectByType(fencedAst, "CodeBlock").map(textOf)).toEqual([
      'const x = "**テスト（詳細）**です";\n',
    ]);

    const inlineCode = "`**テスト（詳細）**です`";
    expect(markdownWithNativeEmphasis(inlineCode)).toBe(inlineCode);
    const inlineCodeAst = await parseNative(fullMobilePipeline(inlineCode));
    expect(collectByType(inlineCodeAst, "Code").map(textOf)).toEqual(["**テスト（詳細）**です"]);

    const inlineMath = "$a ** b$";
    expect(markdownWithNativeEmphasis(inlineMath)).toBe(inlineMath);
    const displayMath = "$$\nx ** y\n$$";
    expect(markdownWithNativeEmphasis(displayMath)).toBe(displayMath);

    const bareUrl = "https://example.com**「abc」**";
    expect(markdownWithNativeEmphasis(bareUrl)).toBe(bareUrl);
    const bareUrlAst = await parseNative(fullMobilePipeline(bareUrl));
    expect(collectByType(bareUrlAst, "Link").map((node) => node.attributes?.url)).toEqual([
      "https://example.com",
    ]);

    const bareUrlWithTrailingJa = "https://example.com**「abc」**です";
    expect(markdownWithNativeEmphasis(bareUrlWithTrailingJa)).toBe(bareUrlWithTrailingJa);
    const bareUrlWithTrailingJaAst = await parseNative(fullMobilePipeline(bareUrlWithTrailingJa));
    expect(
      collectByType(bareUrlWithTrailingJaAst, "Link").map((node) => node.attributes?.url),
    ).toEqual(["https://example.com"]);

    const bareEmailWithSpace = "連絡先 foo@example.com**「重要」**です";
    expect(markdownWithNativeEmphasis(bareEmailWithSpace)).toBe(bareEmailWithSpace);

    for (const urlWithTilde of ["https://example.com/a~(b)~c", "https://example.com/a/~~(b)~~c"]) {
      expect(markdownWithNativeEmphasis(urlWithTilde)).toBe(urlWithTilde);
      const urlAst = await parseNative(fullMobilePipeline(urlWithTilde));
      expect(collectByType(urlAst, "Link").map((node) => node.attributes?.url)).toEqual([
        urlWithTilde,
      ]);
    }
  });

  it("parses CJK bold around dollar signs when math rendering is disabled", async () => {
    const input = "価格は$10から**（税込）**まで$";
    const beforeFixAst = await parseNative(mobilePipelineWithoutEmphasis(input, false), false);
    expect(collectByType(beforeFixAst, "Strong")).toEqual([]);

    const prepared = fullMobilePipeline(input, false);
    expect(markdownWithNativeEmphasis(prepared, { mathRenderingEnabled: false })).toBe(prepared);

    const ast = await parseNative(prepared, false);
    expect(collectByType(ast, "Strong").map(textOf)).toEqual(["（税込）"]);
    expect(collectProseTexts(ast).join("")).not.toContain("**");
  });

  it("preserves real inline math alongside shell variables and CJK bold", async () => {
    const input = "変数$HOMEと**重要（必須）**と$PATHと$x$";
    const prepared = fullMobilePipeline(input);
    const ast = await parseNative(prepared);
    expect(collectByType(ast, "Strong").map(textOf)).toEqual(["重要（必須）"]);
    expect(collectByType(ast, "LatexMathInline").map(textOf)).toEqual(["x"]);
    expect(collectProseTexts(ast).join("")).not.toContain("**");
  });

  it("preserves inline code containing literal ** inside bold list items", async () => {
    const input = "- **CJK 隣接 `**太字**` アスタリスク残り修正**:";
    const prepared = fullMobilePipeline(input);
    expect(prepared).toBe(input);

    const ast = await parseNative(prepared);
    expect(collectByType(ast, "UnorderedList")).toHaveLength(1);
    expect(collectByType(ast, "Strong").map(textOf)).toEqual([
      "CJK 隣接 **太字** アスタリスク残り修正",
    ]);
    expect(collectByType(ast, "Code").map(textOf)).toEqual(["**太字**"]);
    expect(collectProseTexts(ast).join("")).not.toContain("**");

    const blockedCloserInput = "- **CJK 隣接 `**太字**` アスタリスク残り（修正）**です";
    const blockedCloserAst = await parseNative(fullMobilePipeline(blockedCloserInput));
    expect(collectByType(blockedCloserAst, "Strong").map(textOf)).toEqual([
      "CJK 隣接 **太字** アスタリスク残り（修正）",
    ]);
    expect(collectByType(blockedCloserAst, "Code").map(textOf)).toEqual(["**太字**"]);
    expect(collectProseTexts(blockedCloserAst).join("")).not.toContain("**");
  });

  it("parses standalone <summary> containing CJK bold without doubled asterisks", async () => {
    const input = "<summary>**テスト（詳細）**です</summary>";
    const prepared = fullMobilePipeline(input);
    expect(prepared).not.toContain("****");

    const ast = await parseNative(prepared);
    expect(collectByType(ast, "Strong").map(textOf)).toEqual(["テスト（詳細）"]);
    expect(collectProseTexts(ast).join("")).not.toContain("**");
  });

  it("handles a leading BOM without shifting insertion offsets", async () => {
    const input = "**テスト（詳細）**です";
    expect(markdownWithNativeEmphasis(`\uFEFF${input}`)).toBe(
      `\uFEFF${markdownWithNativeEmphasis(input)}`,
    );
    const ast = await parseNative(fullMobilePipeline(`\uFEFF${input}`));
    expect(collectByType(ast, "Strong").map(textOf)).toEqual(["テスト（詳細）"]);
  });

  it("keeps copy and citation outputs free of injected zero-width spaces", async () => {
    const original = "**テスト（詳細）**です";
    const rendered = fullMobilePipeline(original);
    expect(rendered).toContain("&#x200B;");

    const ast = await parseNative(rendered);
    const renderedPlain = textOf(ast);
    expect(renderedPlain).toContain("\u200B");

    expect(
      cleanSelectionCopyText(
        { text: renderedPlain, format: "plain" },
        { originalMarkdown: original, renderedMarkdown: rendered, hasInjectedEmphasis: true },
      ),
    ).toBe("テスト（詳細）です");

    expect(
      cleanSelectionCopyText(
        { text: rendered, format: "markdown" },
        { originalMarkdown: original, renderedMarkdown: rendered, hasInjectedEmphasis: true },
      ),
    ).toBe(original);

    expect(
      cleanSelectionCopyText(
        { text: "**テスト（詳細）**\u200Bです", format: "markdown" },
        { originalMarkdown: original, renderedMarkdown: rendered, hasInjectedEmphasis: true },
      ),
    ).toBe(original);

    expect(
      cleanSelectionCopyText(
        { text: "テスト", format: "plain" },
        { originalMarkdown: original, renderedMarkdown: rendered, hasInjectedEmphasis: true },
      ),
    ).toBeNull();

    const selectors = collectMobileAssistantTextSelectors(original, "0:0", renderedPlain);
    expect(selectors).toHaveLength(1);
    expect(selectors[0]?.selector.text).toBe("テスト（詳細）です");
    expect(selectors[0]?.selector.text).not.toContain("\u200B");
  });
});
