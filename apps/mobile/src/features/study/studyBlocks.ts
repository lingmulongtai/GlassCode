import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import type {
  ParsedStudyBlock,
  StudyBlockKind,
  StudyConceptMapBlock,
  StudyConceptMapBranch,
  StudyConceptMapLeaf,
  StudyFlashcardItem,
  StudyFlashcardsBlock,
  StudyGuideBlock,
  StudyGuideConcept,
  StudyGuideFormula,
  StudyLessonBlock,
  StudyLessonStep,
  StudyQuizBlock,
  StudyQuizQuestion,
} from "./studyMode.types";

export type StudyMarkdownSegment =
  | {
      readonly kind: "markdown";
      readonly markdown: string;
      readonly sourceOffset: number;
    }
  | {
      readonly kind: "study-block";
      readonly block: ParsedStudyBlock;
      readonly sourceOffset: number;
      readonly blockId: string;
    }
  | {
      readonly kind: "study-pending";
      readonly blockKind: StudyBlockKind;
      readonly sourceOffset: number;
    };

const STUDY_BLOCK_KINDS: ReadonlySet<string> = new Set<StudyBlockKind>([
  "study-quiz",
  "study-flashcards",
  "study-lesson",
  "study-guide",
  "study-map",
]);

const OPENING_FENCE_PATTERN =
  /^ {0,3}(`{3,}|~{3,})[ \t]*(study-quiz|study-flashcards|study-lesson|study-guide|study-map)\b[^\r\n]*$/gm;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTrimmedString(value: unknown, maxLen = 4_000): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function readOptionalString(value: unknown, maxLen = 4_000): string | undefined {
  return readTrimmedString(value, maxLen) ?? undefined;
}

function hashBlockId(kind: StudyBlockKind, seed: string): string {
  let hash = 2166136261;
  const input = `${kind}:${seed}`;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${kind}:${(hash >>> 0).toString(36)}`;
}

/** Tolerant JSON parse that recovers trailing commas and stray text around the root object. */
export function parseRelaxedStudyJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    const candidate = trimmed.slice(start, end + 1).replace(/,\s*([}\]])/g, "$1");
    try {
      return JSON.parse(candidate);
    } catch {
      return null;
    }
  }
}

function parseQuizBlock(raw: unknown): StudyQuizBlock | null {
  if (!isRecord(raw) || !Array.isArray(raw.questions)) return null;
  const questions: StudyQuizQuestion[] = [];
  for (let i = 0; i < raw.questions.length; i += 1) {
    const item = raw.questions[i];
    if (!isRecord(item) || !Array.isArray(item.options)) continue;
    const prompt = readTrimmedString(item.prompt ?? item.question, 1_200);
    const options = item.options
      .map((entry) => readTrimmedString(entry, 500))
      .filter((entry): entry is string => entry !== null);
    if (!prompt || options.length < 2) continue;
    const rawAnswerIndex =
      typeof item.answerIndex === "number"
        ? item.answerIndex
        : typeof item.correctIndex === "number"
          ? item.correctIndex
          : typeof item.answer === "number"
            ? item.answer
            : 0;
    const answerIndex =
      Number.isInteger(rawAnswerIndex) && rawAnswerIndex >= 0 && rawAnswerIndex < options.length
        ? rawAnswerIndex
        : 0;
    const explanation = readTrimmedString(item.explanation ?? item.rationale, 2_000) ?? "";
    const id = readTrimmedString(item.id, 64) ?? `q${i + 1}`;
    questions.push({
      id,
      prompt,
      options,
      answerIndex,
      explanation,
      hint: readOptionalString(item.hint, 500),
    });
  }
  if (questions.length === 0) return null;
  return {
    kind: "study-quiz",
    title: readTrimmedString(raw.title, 180) ?? m(msg("Practice Quiz")),
    topic: readOptionalString(raw.topic, 120),
    questions,
  };
}

function parseFlashcardsBlock(raw: unknown): StudyFlashcardsBlock | null {
  if (!isRecord(raw) || !Array.isArray(raw.cards)) return null;
  const cards: StudyFlashcardItem[] = [];
  for (let i = 0; i < raw.cards.length; i += 1) {
    const item = raw.cards[i];
    if (!isRecord(item)) continue;
    const front = readTrimmedString(item.front ?? item.question ?? item.term, 1_000);
    const back = readTrimmedString(item.back ?? item.answer ?? item.definition, 2_000);
    if (!front || !back) continue;
    cards.push({
      id: readTrimmedString(item.id, 64) ?? `c${i + 1}`,
      front,
      back,
      hint: readOptionalString(item.hint, 500),
      tag: readOptionalString(item.tag, 60),
    });
  }
  if (cards.length === 0) return null;
  return {
    kind: "study-flashcards",
    title: readTrimmedString(raw.title, 180) ?? m(msg("Flashcards")),
    topic: readOptionalString(raw.topic, 120),
    cards,
  };
}

function parseLessonBlock(raw: unknown): StudyLessonBlock | null {
  if (!isRecord(raw) || !Array.isArray(raw.steps)) return null;
  const steps: StudyLessonStep[] = [];
  for (let i = 0; i < raw.steps.length; i += 1) {
    const item = raw.steps[i];
    if (!isRecord(item)) continue;
    const title = readTrimmedString(item.title, 180);
    const content = readTrimmedString(item.content ?? item.body ?? item.explanation, 2_500);
    if (!title || !content) continue;
    steps.push({
      id: readTrimmedString(item.id, 64) ?? `s${i + 1}`,
      title,
      content,
      formula: readOptionalString(item.formula, 500),
      keyPoint: readOptionalString(item.keyPoint ?? item.takeaway, 500),
      visualDiagram: readOptionalString(item.visualDiagram ?? item.diagram, 1_500),
      narration: readOptionalString(item.narration ?? item.script, 1_500),
    });
  }
  if (steps.length === 0) return null;
  return {
    kind: "study-lesson",
    title: readTrimmedString(raw.title, 180) ?? m(msg("Step-by-Step Lesson")),
    topic: readOptionalString(raw.topic, 120),
    summary: readOptionalString(raw.summary, 600),
    steps,
  };
}

function parseGuideBlock(raw: unknown): StudyGuideBlock | null {
  if (!isRecord(raw)) return null;
  const title = readTrimmedString(raw.title, 180);
  const tldr = readTrimmedString(raw.tldr ?? raw.summary, 1_500);
  const concepts: StudyGuideConcept[] = [];
  if (Array.isArray(raw.concepts)) {
    for (const item of raw.concepts) {
      if (!isRecord(item)) continue;
      const term = readTrimmedString(item.term ?? item.name, 160);
      const definition = readTrimmedString(item.definition ?? item.description, 1_200);
      if (!term || !definition) continue;
      concepts.push({
        term,
        definition,
        example: readOptionalString(item.example, 600),
      });
    }
  }
  const formulas: StudyGuideFormula[] = [];
  if (Array.isArray(raw.formulas)) {
    for (const item of raw.formulas) {
      if (!isRecord(item)) continue;
      const label = readTrimmedString(item.label ?? item.name, 160);
      const expression = readTrimmedString(item.expression ?? item.formula, 600);
      if (!label || !expression) continue;
      formulas.push({
        label,
        expression,
        note: readOptionalString(item.note, 500),
      });
    }
  }
  const pitfalls = Array.isArray(raw.pitfalls)
    ? raw.pitfalls
        .map((entry) => readTrimmedString(entry, 500))
        .filter((entry): entry is string => entry !== null)
    : [];
  const checklist = Array.isArray(raw.checklist)
    ? raw.checklist
        .map((entry) => readTrimmedString(entry, 300))
        .filter((entry): entry is string => entry !== null)
    : [];

  if (!tldr && concepts.length === 0 && formulas.length === 0 && checklist.length === 0) {
    return null;
  }
  return {
    kind: "study-guide",
    title: title ?? m(msg("Study Guide")),
    tldr: tldr ?? "",
    concepts,
    formulas,
    pitfalls,
    checklist,
  };
}

function parseConceptMapBlock(raw: unknown): StudyConceptMapBlock | null {
  if (!isRecord(raw) || !Array.isArray(raw.branches)) return null;
  const root = readTrimmedString(raw.root ?? raw.central ?? raw.title, 180);
  if (!root) return null;
  const branches: StudyConceptMapBranch[] = [];
  for (let i = 0; i < raw.branches.length; i += 1) {
    const item = raw.branches[i];
    if (!isRecord(item)) continue;
    const label = readTrimmedString(item.label ?? item.name, 180);
    if (!label) continue;
    const children: StudyConceptMapLeaf[] = [];
    if (Array.isArray(item.children)) {
      for (const child of item.children) {
        if (typeof child === "string") {
          const leafLabel = readTrimmedString(child, 200);
          if (leafLabel) children.push({ label: leafLabel });
        } else if (isRecord(child)) {
          const leafLabel = readTrimmedString(child.label ?? child.name, 200);
          if (leafLabel) {
            children.push({
              label: leafLabel,
              detail: readOptionalString(child.detail ?? child.description, 800),
            });
          }
        }
      }
    }
    branches.push({
      id: readTrimmedString(item.id, 64) ?? `b${i + 1}`,
      label,
      summary: readOptionalString(item.summary ?? item.description, 500),
      children,
    });
  }
  if (branches.length === 0) return null;
  return {
    kind: "study-map",
    title: readTrimmedString(raw.title, 180) ?? root,
    root,
    summary: readOptionalString(raw.summary, 600),
    branches,
  };
}

export function parseStudyBlockPayload(
  kind: StudyBlockKind,
  rawBody: string,
): ParsedStudyBlock | null {
  const parsed = parseRelaxedStudyJson(rawBody);
  if (parsed === null) return null;
  switch (kind) {
    case "study-quiz":
      return parseQuizBlock(parsed);
    case "study-flashcards":
      return parseFlashcardsBlock(parsed);
    case "study-lesson":
      return parseLessonBlock(parsed);
    case "study-guide":
      return parseGuideBlock(parsed);
    case "study-map":
      return parseConceptMapBlock(parsed);
  }
}

function findClosingFence(
  markdown: string,
  fromIndex: number,
  fenceChar: string,
  fenceLen: number,
): { readonly contentEnd: number; readonly blockEnd: number } | null {
  const closePattern = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`, "gm");
  closePattern.lastIndex = fromIndex;
  const match = closePattern.exec(markdown);
  if (!match) return null;
  const blockEnd =
    match.index +
    match[0].length +
    (markdown[match.index + match[0].length] === "\r" &&
    markdown[match.index + match[0].length + 1] === "\n"
      ? 2
      : markdown[match.index + match[0].length] === "\n"
        ? 1
        : 0);
  return {
    contentEnd: match.index,
    blockEnd,
  };
}

export function hasStudyBlockFence(markdown: string): boolean {
  return (
    markdown.includes("study-quiz") ||
    markdown.includes("study-flashcards") ||
    markdown.includes("study-lesson") ||
    markdown.includes("study-guide") ||
    markdown.includes("study-map")
  );
}

/**
 * Splits markdown into regular markdown segments and interactive study block cards.
 * Unclosed study fences while streaming become `study-pending` placeholders instead of raw JSON.
 */
export function splitStudyBlocks(
  markdown: string,
  options?: { readonly streaming?: boolean },
): ReadonlyArray<StudyMarkdownSegment> {
  if (!hasStudyBlockFence(markdown)) {
    return [{ kind: "markdown", markdown, sourceOffset: 0 }];
  }

  const segments: StudyMarkdownSegment[] = [];
  let cursor = 0;
  OPENING_FENCE_PATTERN.lastIndex = 0;

  while (cursor < markdown.length) {
    OPENING_FENCE_PATTERN.lastIndex = cursor;
    const match = OPENING_FENCE_PATTERN.exec(markdown);
    if (!match) break;

    const fence = match[1]!;
    const rawKind = match[2]!;
    if (!STUDY_BLOCK_KINDS.has(rawKind)) {
      cursor = match.index + match[0].length;
      continue;
    }
    const blockKind = rawKind as StudyBlockKind;
    const lineEndIdx = markdown.indexOf("\n", match.index + match[0].length);
    const bodyStart = lineEndIdx >= 0 ? lineEndIdx + 1 : markdown.length;
    const closing = findClosingFence(markdown, bodyStart, fence[0]!, fence.length);

    if (!closing) {
      if (options?.streaming) {
        if (match.index > cursor) {
          segments.push({
            kind: "markdown",
            markdown: markdown.slice(cursor, match.index),
            sourceOffset: cursor,
          });
        }
        segments.push({
          kind: "study-pending",
          blockKind,
          sourceOffset: match.index,
        });
        cursor = markdown.length;
        break;
      }
      // Finished reply with an unclosed fence falls back to plain markdown.
      break;
    }

    const body = markdown.slice(bodyStart, closing.contentEnd);
    const parsed = parseStudyBlockPayload(blockKind, body);
    if (parsed !== null) {
      if (match.index > cursor) {
        segments.push({
          kind: "markdown",
          markdown: markdown.slice(cursor, match.index),
          sourceOffset: cursor,
        });
      }
      segments.push({
        kind: "study-block",
        block: parsed,
        sourceOffset: match.index,
        blockId: hashBlockId(blockKind, `${parsed.title}:${body.slice(0, 120)}`),
      });
      cursor = closing.blockEnd;
    } else {
      cursor = closing.blockEnd;
      segments.push({
        kind: "markdown",
        markdown: markdown.slice(segments.length === 0 ? 0 : match.index, closing.blockEnd),
        sourceOffset: segments.length === 0 ? 0 : match.index,
      });
    }
  }

  if (cursor < markdown.length) {
    const tail = markdown.slice(cursor);
    const last = segments[segments.length - 1];
    if (last && last.kind === "markdown" && last.sourceOffset + last.markdown.length === cursor) {
      segments[segments.length - 1] = {
        kind: "markdown",
        markdown: last.markdown + tail,
        sourceOffset: last.sourceOffset,
      };
    } else {
      segments.push({
        kind: "markdown",
        markdown: tail,
        sourceOffset: cursor,
      });
    }
  }

  if (segments.length === 0) {
    return [{ kind: "markdown", markdown, sourceOffset: 0 }];
  }
  return segments;
}

/** Extracts a concise note title & clean markdown body from an assistant reply. */
export function extractNoteDraftFromMarkdown(rawMarkdown: string): {
  readonly title: string;
  readonly content: string;
} {
  const withoutBlocks = rawMarkdown
    .replace(
      /^ {0,3}(`{3,}|~{3,})[ \t]*(?:study-quiz|study-flashcards|study-lesson|study-guide|study-map)\b[\s\S]*?^ {0,3}\1[ \t]*$/gm,
      "",
    )
    .trim();
  const source = withoutBlocks.length > 0 ? withoutBlocks : rawMarkdown.trim();
  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const headingLine = lines.find((line) => /^#{1,4}\s+/.test(line));
  const rawTitle = (headingLine ?? lines[0] ?? "Study note")
    .replace(/^#{1,6}\s+/, "")
    .replace(/[*_`~]/g, "")
    .trim();
  const title = rawTitle.length > 72 ? `${rawTitle.slice(0, 71)}…` : rawTitle || "Study note";
  const content = source.length > 4_000 ? `${source.slice(0, 3_999)}…` : source;
  return { title, content };
}
