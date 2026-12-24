import { msg, useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text } from "react-native";
import type { MarkdownStyle } from "react-native-enriched-markdown";

import { Menu } from "../components/ui/Menu";
import { CopyTextButton } from "../features/threads/CopyTextButton";
import { useMarkdownCodeHighlight } from "../features/threads/markdownCodeHighlightState";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import type { HighlightedLines, HighlightScheme } from "../lib/highlights";
import { themeColorWithAlpha } from "../lib/mobileTheme";
import { CodeBlockFrame, CodeBlockHeaderButton } from "./CodeBlockFrame";
import { fencedCodeMarkdown } from "./codeBlockMarkdown";
import type { NativeMarkdownTextStyle } from "./SelectableMarkdownText.types";

export const MAX_INLINE_HIGHLIGHT_LINES = 220;
export const MAX_INLINE_HIGHLIGHT_CHARS = 14_000;
const MAX_DIFF_HIGHLIGHT_LINES = 600;
const MAX_DIFF_HIGHLIGHT_CHARS = 40_000;

export interface CoalescedTextRun {
  readonly text: string;
  readonly color: string | null;
  readonly start: number;
}

const DIFF_LINE_COLORS: Record<
  HighlightScheme,
  {
    readonly added: string;
    readonly removed: string;
    readonly hunk: string;
    readonly header: string;
  }
> = {
  dark: {
    added: "#7ee787",
    removed: "#ff7b72",
    hunk: "#d2a8ff",
    header: "#8b949e",
  },
  light: {
    added: "#116329",
    removed: "#cf222e",
    hunk: "#8250df",
    header: "#6e7781",
  },
};

/** Splits code at a line boundary within the inline syntax-highlighting budget. */
export function splitCodeHighlightBudget(
  code: string,
  maxLines = MAX_INLINE_HIGHLIGHT_LINES,
  maxChars = MAX_INLINE_HIGHLIGHT_CHARS,
): { readonly highlighted: string; readonly remainder: string } {
  if (code.length === 0) return { highlighted: "", remainder: "" };
  let lines = 1;
  let cutIndex = -1;
  for (let i = 0; i < code.length; i += 1) {
    if (i >= maxChars) {
      cutIndex = i;
      break;
    }
    if (code.charCodeAt(i) === 10) {
      if (lines >= maxLines) {
        cutIndex = i + 1;
        break;
      }
      lines += 1;
    }
  }
  if (cutIndex === -1) return { highlighted: code, remainder: "" };
  const lastNewline = code.lastIndexOf("\n", cutIndex - 1);
  if (lastNewline >= 0) {
    return {
      highlighted: code.slice(0, lastNewline + 1),
      remainder: code.slice(lastNewline + 1),
    };
  }
  return { highlighted: "", remainder: code };
}

/** Merges adjacent same-color tokens (including line breaks) into minimal Text runs. */
export function coalesceHighlightedLines(lines: HighlightedLines): ReadonlyArray<CoalescedTextRun> {
  const runs: Array<{ text: string; color: string | null; start: number }> = [];
  let offset = 0;
  const push = (text: string, color: string | null) => {
    if (text.length === 0) return;
    const previous = runs.at(-1);
    if (previous && previous.color === color) {
      previous.text += text;
    } else {
      runs.push({ text, color, start: offset });
    }
    offset += text.length;
  };
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (lineIndex > 0) {
      // Keep newlines on the preceding run (or uncolored) to avoid splitting adjacent plain lines.
      push("\n", null);
    }
    for (const token of lines[lineIndex]!) {
      push(token.content, token.color);
    }
  }
  return runs;
}

function diffLineColor(line: string, scheme: HighlightScheme): string | null {
  const palette = DIFF_LINE_COLORS[scheme];
  if (line.startsWith("+++") || line.startsWith("---")) return palette.header;
  if (line.startsWith("+")) return palette.added;
  if (line.startsWith("-")) return palette.removed;
  if (line.startsWith("@@")) return palette.hunk;
  if (line.startsWith("diff ") || line.startsWith("index ")) return palette.header;
  return null;
}

/** Colors diff/patch fences by line prefix, coalescing consecutive same-color lines into one Text node. */
export function buildCoalescedDiffRuns(
  code: string,
  scheme: HighlightScheme,
): { readonly runs: ReadonlyArray<CoalescedTextRun>; readonly remainder: string } {
  const { highlighted, remainder } = splitCodeHighlightBudget(
    code,
    MAX_DIFF_HIGHLIGHT_LINES,
    MAX_DIFF_HIGHLIGHT_CHARS,
  );
  if (highlighted.length === 0) return { runs: [], remainder };
  const rawLines = highlighted.split("\n");
  const runs: Array<{ text: string; color: string | null; start: number }> = [];
  let offset = 0;
  for (let index = 0; index < rawLines.length; index += 1) {
    const line = rawLines[index]!;
    const suffix = index < rawLines.length - 1 ? "\n" : "";
    const text = line + suffix;
    if (text.length === 0) continue;
    const color = diffLineColor(line, scheme);
    const previous = runs.at(-1);
    if (previous && previous.color === color) {
      previous.text += text;
    } else {
      runs.push({ text, color, start: offset });
    }
    offset += text.length;
  }
  return { runs, remainder };
}

// Header names from enriched-markdown's CodeBlockLanguages.cpp that are not the fence capitalized.
const FENCE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  cc: "C++",
  cpp: "C++",
  cxx: "C++",
  cs: "C#",
  csharp: "C#",
  graphql: "GraphQL",
  objc: "Objective-C",
  objectivec: "Objective-C",
  php: "PHP",
  rb: "Ruby",
  scss: "SCSS",
  sql: "SQL",
  toml: "TOML",
  xml: "XML",
};

// The native block's long-press menu, with its labels and iOS symbols.
const CODE_MENU_ACTIONS = [
  {
    id: "copy-code",
    title: msg({ context: "verb, copies the code" })`Copy`,
    image: "doc.on.doc",
  },
  { id: "copy-markdown", title: msg("Copy as Markdown"), image: "doc.text" },
];

/** A fence in a language enriched-markdown cannot colour, drawn like its native block. */
export function HighlightedCodeBlock(props: {
  readonly code: string;
  readonly fence: string;
  readonly language: string;
  /** False while an enclosing message streams an unclosed fence; highlighting waits for completion. */
  readonly complete: boolean;
  readonly scheme: HighlightScheme;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly codeStyle: NonNullable<MarkdownStyle["codeBlock"]>;
}) {
  const { code, codeStyle, textStyle } = props;
  const gt = useGT();
  const resolve = useMessages();
  const [wrapped, setWrapped] = useState(false);
  const fence = props.fence.toLowerCase();
  const isDiffFence = props.language === "diff" || fence === "diff" || fence === "patch";
  const budget = useMemo(
    () => (isDiffFence ? { highlighted: "", remainder: code } : splitCodeHighlightBudget(code)),
    [code, isDiffFence],
  );
  const lines = useMarkdownCodeHighlight({
    code: budget.highlighted,
    language: props.language,
    theme: props.scheme,
    enabled: props.complete && !isDiffFence && budget.highlighted.length > 0,
  });
  const renderedRuns = useMemo(() => {
    if (!props.complete) return null;
    if (isDiffFence) return buildCoalescedDiffRuns(code, props.scheme);
    if (!lines) return null;
    return {
      runs: coalesceHighlightedLines(lines),
      remainder: budget.remainder,
    };
  }, [budget.remainder, code, isDiffFence, lines, props.complete, props.scheme]);
  const text = (
    // Not selectable: as in the native block, a long-press opens the copy menu instead.
    <Text
      style={{
        color: codeStyle.color,
        fontFamily: codeStyle.fontFamily,
        fontSize: codeStyle.fontSize,
        lineHeight: codeStyle.lineHeight,
      }}
    >
      {renderedRuns ? (
        <>
          {renderedRuns.runs.map((run) =>
            run.color ? (
              <Text key={run.start} style={{ color: run.color }}>
                {run.text}
              </Text>
            ) : (
              run.text
            ),
          )}
          {renderedRuns.remainder}
        </>
      ) : (
        code
      )}
    </Text>
  );
  // Inside the scroller: on iOS an ancestor JS responder disables a ScrollView's panning.
  const content = (
    <Menu
      shouldOpenOnLongPress
      actions={CODE_MENU_ACTIONS.map((action) => ({ ...action, title: resolve(action.title) }))}
      style={{ flexGrow: 1 }}
      onPressAction={({ nativeEvent }) => {
        copyTextWithHaptic(
          nativeEvent.event === "copy-markdown" ? fencedCodeMarkdown(code, props.fence) : code,
        );
      }}
    >
      <Pressable style={{ padding: codeStyle.padding }}>{text}</Pressable>
    </Menu>
  );
  return (
    <CodeBlockFrame
      label={FENCE_DISPLAY_NAMES[fence] ?? fence.charAt(0).toUpperCase() + fence.slice(1)}
      textStyle={textStyle}
      actions={
        <>
          <CodeBlockHeaderButton
            icon="text.alignleft"
            label={wrapped ? gt`Disable line wrap` : gt`Wrap lines`}
            textStyle={textStyle}
            active={wrapped}
            onPress={() => setWrapped((value) => !value)}
          />
          <CopyTextButton
            accessibilityLabel={gt`Copy code`}
            text={code}
            buttonSize={18}
            iconSize={14}
            tintColor={themeColorWithAlpha(textStyle.codeColor, 0.6)}
            copiedTintColor={textStyle.codeColor}
          />
        </>
      }
    >
      {wrapped ? (
        content
      ) : (
        <ScrollView
          horizontal
          // As in the thread feed: with the keyboard open, the first long-press reaches the copy menu.
          keyboardShouldPersistTaps="always"
          contentContainerStyle={{ flexGrow: 1 }}
        >
          {content}
        </ScrollView>
      )}
    </CodeBlockFrame>
  );
}
