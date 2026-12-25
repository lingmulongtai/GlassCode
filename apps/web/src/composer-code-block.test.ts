import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { Editor, Node } from "@tiptap/core";
import { newlineInCode } from "@tiptap/pm/commands";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Decoration } from "@tiptap/pm/view";

import { composerCodeBlockHighlight } from "./components/composerCodeBlockHighlight";
import { getSyntaxHighlighterPromise } from "./lib/syntaxHighlighting";

import {
  indentCodeBlock,
  convertCodeFenceOnEnter,
  exitCodeBlockOnClosingFence,
  exitCodeBlockOnTrailingBlankLines,
  indentedNewlineInCodeBlock,
} from "@t3tools/client-runtime/composer-editor/code-block";
import StarterKit from "@tiptap/starter-kit";

import {
  buildTiptapContent,
  ComposerCodeBlockExtension,
  ComposerListExtensions,
  serializeEditorDoc,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";

const extensions = [
  StarterKit.configure({ codeBlock: false, trailingNode: false }),
  ComposerCodeBlockExtension,
  ...ComposerListExtensions,
  Node.create({
    name: "composer-mention",
    group: "inline",
    inline: true,
    atom: true,
    addAttributes: () => ({ path: { default: "" }, source: { default: "" } }),
  }),
];

function codeEditor(code: string, at?: { from: number; to?: number }) {
  const editor = new Editor({
    extensions,
    content: {
      type: "doc",
      content: [{ type: "codeBlock", content: [{ type: "text", text: code }] }],
    },
  });
  const start = 1;
  const from = start + (at?.from ?? code.length);
  const to = start + (at?.to ?? at?.from ?? code.length);
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)),
  );
  return editor;
}

const textOf = (editor: Editor) => editor.state.doc.textContent;

describe("indentedNewlineInCodeBlock", () => {
  it("carries the current indentation onto the new line", () => {
    const editor = codeEditor("function f() {\n  body()");
    const handled = indentedNewlineInCodeBlock(editor.state, (tr) => editor.view.dispatch(tr));
    expect(handled).toBe(true);
    expect(textOf(editor)).toBe("function f() {\n  body()\n  ");
  });
});

function pressEnter(editor: Editor) {
  const dispatch = (tr: Parameters<typeof editor.view.dispatch>[0]) => editor.view.dispatch(tr);
  return (
    exitCodeBlockOnTrailingBlankLines(editor.view) ||
    indentedNewlineInCodeBlock(editor.state, dispatch) ||
    newlineInCode(editor.state, dispatch)
  );
}

describe("exitCodeBlockOnTrailingBlankLines", () => {
  it("leaves the block once two blank lines end it", () => {
    const editor = codeEditor("flush()");
    pressEnter(editor);
    pressEnter(editor);
    expect(editor.state.doc.childCount).toBe(1);
    pressEnter(editor);
    expect(editor.state.doc.firstChild?.textContent).toBe("flush()");
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  });
});

describe("exitCodeBlockOnClosingFence", () => {
  const exit = (editor: Editor) =>
    exitCodeBlockOnClosingFence(editor.state, (tr) => editor.view.dispatch(tr));

  it("ends the block at a typed closing fence and starts a line after it", () => {
    const editor = codeEditor("const a = 1\n```");
    editor.view.dispatch(editor.state.tr.setNodeAttribute(0, "language", "ts"));
    expect(exit(editor)).toBe(true);
    editor.view.dispatch(editor.state.tr.insertText("explain this"));
    expect(serializeEditorDoc(editor.state.doc).value).toBe(
      "```ts\nconst a = 1\n```\nexplain this",
    );
  });
});

describe("indentCodeBlock", () => {
  it("indents every line a selection touches", () => {
    const editor = codeEditor("one\ntwo\nthree", { from: 1, to: 9 });
    indentCodeBlock(editor.state, "in", (tr) => editor.view.dispatch(tr));
    expect(textOf(editor)).toBe("  one\n  two\n  three");
  });

  it("outdents every line a selection touches", () => {
    const editor = codeEditor("  one\n  two", { from: 2, to: 9 });
    indentCodeBlock(editor.state, "out", (tr) => editor.view.dispatch(tr));
    expect(textOf(editor)).toBe("one\ntwo");
  });

  it.each([
    ["LF", "```\na\n\nb\n```", "```\n  a\n\n  b\n```"],
    ["CRLF", "```\r\na\r\n\r\nb\r\n```", "```\r\n  a\r\n\r\n  b\r\n```"],
  ])("leaves %s blank lines empty when indenting imported code", (_, raw, sent) => {
    const editor = new Editor({
      extensions,
      content: { type: "doc", content: buildTiptapContent(raw, () => null, { blocks: true }) },
    });
    const code = editor.state.doc.firstChild!.textContent;
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 1 + code.length)),
    );
    indentCodeBlock(editor.state, "in", (tr) => editor.view.dispatch(tr));
    expect(serializeEditorDoc(editor.state.doc).value).toBe(sent);
  });

  it("reports handled when outdenting can go no further, so Tab never escapes the editor", () => {
    const editor = codeEditor("one\ntwo", { from: 0, to: 7 });
    expect(indentCodeBlock(editor.state, "out", (tr) => editor.view.dispatch(tr))).toBe(true);
    expect(textOf(editor)).toBe("one\ntwo");
  });

  it.each([
    ["  a\n  b", 2, 5, "out", "a\nb", 0, 2],
    ["one\ntwo", 7, 0, "in", "  one\n  two", 11, 2],
  ] as const)(
    "maps selection endpoints when shifting %j from %i to %i %s",
    (code, anchor, head, direction, expected, nextAnchor, nextHead) => {
      const editor = codeEditor(code, { from: anchor, to: head });
      indentCodeBlock(editor.state, direction, (tr) => editor.view.dispatch(tr));
      expect(textOf(editor)).toBe(expected);
      expect(editor.state.selection.anchor - 1).toBe(nextAnchor);
      expect(editor.state.selection.head - 1).toBe(nextHead);
    },
  );
});

describe("convertCodeFenceOnEnter", () => {
  function paragraphEditor(text: string) {
    const editor = new Editor({
      extensions,
      content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
    });
    editor.view.dispatch(
      editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1 + text.length)),
    );
    return editor;
  }

  it.each([
    ["```ts", "```", "ts"],
    ["~~~py", "~~~", "py"],
  ])("turns %s into a code block", (text, fence, language) => {
    const editor = paragraphEditor(text);
    expect(convertCodeFenceOnEnter(editor.state, (tr) => editor.view.dispatch(tr))).toBe(true);
    const block = editor.state.doc.firstChild!;
    expect(block.type.name).toBe("codeBlock");
    expect(block.attrs).toMatchObject({ fence, language, close: `\n${fence}` });
    expect(block.textContent).toBe("");
    expect(editor.state.selection.from).toBe(1);
  });
});

describe("composerCodeBlockHighlight", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mountHighlightedEditor(content: {
    type: "doc";
    content: Array<Record<string, unknown>>;
  }) {
    const editor = new Editor({
      extensions: [
        ...extensions,
        composerCodeBlockHighlight({ resolveTheme: () => "pierre-dark" }),
      ],
      content,
    });
    vi.stubGlobal("document", { documentElement: {} });
    vi.stubGlobal(
      "MutationObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const plugin = editor.extensionManager.plugins.find((candidate) =>
      String((candidate as { key?: string }).key).startsWith("composerCodeBlockHighlight"),
    )!;
    let state = EditorState.create({ doc: editor.state.doc, plugins: [plugin] });
    let pluginView: ReturnType<NonNullable<typeof plugin.spec.view>> | undefined;
    const fakeView = {
      get state() {
        return state;
      },
      dispatch(transaction: Transaction) {
        const previous = state;
        state = state.apply(transaction);
        pluginView?.update?.(fakeView as never, previous);
      },
    };
    pluginView = plugin.spec.view!(fakeView as never);
    return {
      get state() {
        return state;
      },
      dispatch: fakeView.dispatch,
      decorations: () =>
        (plugin.getState(state) as { find: () => Array<{ from: number; to: number }> }).find(),
      destroy() {
        pluginView?.destroy?.();
        editor.destroy();
      },
    };
  }

  it("keeps mapped decorations on prose edits outside code blocks without rebuilding", async () => {
    const highlighter = await getSyntaxHighlighterPromise("typescript");
    const tokenizeSpy = vi.spyOn(highlighter, "codeToTokens");
    const mounted = mountHighlightedEditor({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "hi" }] },
        {
          type: "codeBlock",
          attrs: { language: "ts" },
          content: [{ type: "text", text: "const x = 1;" }],
        },
      ],
    });
    try {
      await vi.waitFor(() => expect(mounted.decorations().length).toBeGreaterThan(0));
      const initialSpans = mounted.decorations().map(({ from, to }) => ({ from, to }));
      expect(tokenizeSpy).toHaveBeenCalledTimes(1);

      const inlineSpy = vi.spyOn(Decoration, "inline");
      mounted.dispatch(mounted.state.tr.insertText(" there", 3));

      expect(inlineSpy).not.toHaveBeenCalled();
      expect(tokenizeSpy).toHaveBeenCalledTimes(1);
      const shiftedSpans = mounted.decorations().map(({ from, to }) => ({ from, to }));
      expect(shiftedSpans).toEqual(
        initialSpans.map(({ from, to }) => ({
          from: from + " there".length,
          to: to + " there".length,
        })),
      );
    } finally {
      mounted.destroy();
    }
  });

  it("debounces short code block edits by 120ms and long edits by 300ms", async () => {
    const highlighter = await getSyntaxHighlighterPromise("typescript");
    const tokenizeSpy = vi.spyOn(highlighter, "codeToTokens");
    vi.useFakeTimers();
    const mounted = mountHighlightedEditor({
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "ts" },
          content: [{ type: "text", text: "const a = 1;" }],
        },
      ],
    });
    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(tokenizeSpy).toHaveBeenCalledTimes(1);
      tokenizeSpy.mockClear();

      mounted.dispatch(mounted.state.tr.insertText("2", 12));
      mounted.dispatch(mounted.state.tr.insertText("3", 13));
      await vi.advanceTimersByTimeAsync(119);
      expect(tokenizeSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(tokenizeSpy).toHaveBeenCalledTimes(1);
      tokenizeSpy.mockClear();

      const longCode = "x".repeat(2_050);
      mounted.dispatch(mounted.state.tr.insertText(longCode, 1));
      await vi.advanceTimersByTimeAsync(299);
      expect(tokenizeSpy).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(tokenizeSpy).toHaveBeenCalledTimes(1);
    } finally {
      mounted.destroy();
    }
  });
});
