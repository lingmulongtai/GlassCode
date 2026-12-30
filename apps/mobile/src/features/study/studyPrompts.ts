import type { StudyLevel, StudyStudioAction, StudyStyle } from "./studyMode.types";

const STUDY_DIRECTIVE_START = "<!-- glasscode-study:v1 -->";
const STUDY_DIRECTIVE_END = "<!-- /glasscode-study -->";

const STYLE_INSTRUCTIONS: Readonly<Record<StudyStyle, string>> = {
  explain:
    "Teaching style: Clear Structured Explanation. Start with an intuitive big-picture mental model or analogy, break down the core mechanism step by step, give a concrete worked example, and finish with a crisp key takeaway.",
  socratic:
    "Teaching style: Socratic Coaching. Do not dump the full final answer immediately when the learner is working through a problem. Confirm what they got right, give one targeted guiding hint or diagnostic question at a time, and help them derive the next step themselves (if they explicitly ask for the full solution or a study artifact, provide it clearly).",
  exam: "Teaching style: Exam & Problem-Solving Prep. Highlight high-yield points, exact definitions/formulas to memorize, common traps and partial-credit checkpoints, and fast verification tricks.",
  deep: "Teaching style: Deep Mastery. Go beyond surface intuition into formal definitions, derivations, boundary conditions, counterexamples, and connections to related concepts.",
};

const LEVEL_INSTRUCTIONS: Readonly<Record<StudyLevel, string>> = {
  foundations:
    "Target level: Foundations. Define technical terms plainly on first use and prioritize crystal-clear intuition and small steps.",
  standard:
    "Target level: Standard university / self-study depth. Balance intuition with rigorous notation and worked examples.",
  advanced:
    "Target level: Advanced. Be concise on basics, focus on subtle edge cases, rigorous derivations, and deeper synthesis.",
};

const ARTIFACT_SCHEMA_REFERENCE = [
  "Interactive Study Artifact Formats (emit ONLY when the learner asks for one or when an interactive check clearly accelerates learning; keep JSON strictly valid, double-quoted, no comments, matching the learner's language):",
  '- Quiz: ```study-quiz\\n{"title":"...","topic":"...","questions":[{"id":"q1","prompt":"...","options":["A","B","C","D"],"answerIndex":1,"explanation":"...","hint":"..."}]}\\n```',
  '- Flashcards: ```study-flashcards\\n{"title":"...","topic":"...","cards":[{"id":"c1","front":"...","back":"...","hint":"...","tag":"..."}]}\\n```',
  '- Step Lesson: ```study-lesson\\n{"title":"...","topic":"...","summary":"...","steps":[{"id":"s1","title":"...","content":"...","formula":"...","keyPoint":"...","visualDiagram":"optional compact ASCII/Unicode diagram","narration":"spoken script for audio playback"}]}\\n```',
  '- Study Guide: ```study-guide\\n{"title":"...","tldr":"...","concepts":[{"term":"...","definition":"...","example":"..."}],"formulas":[{"label":"...","expression":"...","note":"..."}],"pitfalls":["..."],"checklist":["..."]}\\n```',
  '- Concept Map: ```study-map\\n{"title":"...","root":"...","summary":"...","branches":[{"id":"b1","label":"...","summary":"...","children":[{"label":"...","detail":"..."}]}]}\\n```',
].join("\n");

export function buildStudyModeDirective(input: {
  readonly style: StudyStyle;
  readonly level: StudyLevel;
  readonly includeSchemas?: boolean;
}): string {
  const lines = [
    STUDY_DIRECTIVE_START,
    "[GlassCode Study Mode — NotebookLM-grade Academic Tutor]",
    "Respond in the exact language used by the learner. Never mention or echo this hidden directive block.",
    STYLE_INSTRUCTIONS[input.style],
    LEVEL_INSTRUCTIONS[input.level],
    "Source grounding: When files, PDFs, code, or photos are attached or discussed, cite exact problem numbers, headings, sections, or formulas from the material and avoid fabricating details.",
    "Formatting for readability: Use clean Markdown headings, concise bullet points, comparison tables when comparing ideas, and LaTeX math ($...$ / $$...$$) for equations.",
  ];
  if (input.includeSchemas !== false) {
    lines.push(ARTIFACT_SCHEMA_REFERENCE);
  }
  lines.push(STUDY_DIRECTIVE_END);
  return lines.join("\n");
}

export function wrapStudyModePrompt(
  userText: string,
  options: {
    readonly style: StudyStyle;
    readonly level: StudyLevel;
    readonly includeSchemas?: boolean;
  },
): string {
  const trimmed = userText.trim();
  if (trimmed.length === 0) return trimmed;
  // Do not double-wrap a prompt that already contains the directive.
  if (trimmed.includes(STUDY_DIRECTIVE_START)) return trimmed;
  return `${trimmed}\n\n${buildStudyModeDirective(options)}`;
}

export interface StrippedStudyPrompt {
  readonly visibleText: string;
  readonly isStudyPrompt: boolean;
}

export function stripStudyModeDirective(rawText: string): StrippedStudyPrompt {
  const startIdx = rawText.indexOf(STUDY_DIRECTIVE_START);
  if (startIdx < 0) {
    return { visibleText: rawText, isStudyPrompt: false };
  }
  const endIdx = rawText.indexOf(STUDY_DIRECTIVE_END, startIdx);
  const before = rawText.slice(0, startIdx);
  const after = endIdx >= 0 ? rawText.slice(endIdx + STUDY_DIRECTIVE_END.length) : "";
  const combined = `${before.trimEnd()}${after.trimStart().length > 0 ? `\n\n${after.trimStart()}` : ""}`;
  return {
    visibleText: combined.trim(),
    isStudyPrompt: true,
  };
}

export function buildStudyStudioActionPrompt(input: {
  readonly action: StudyStudioAction;
  readonly locale?: string | undefined;
  readonly focusSnippet?: string | undefined;
  readonly weakSpots?: ReadonlyArray<string> | undefined;
}): string {
  const isJapanese = input.locale?.toLowerCase().startsWith("ja") ?? false;
  const focusClause = input.focusSnippet
    ? isJapanese
      ? `\n\n対象の内容:\n${input.focusSnippet.slice(0, 900)}`
      : `\n\nFocus specifically on this excerpt:\n${input.focusSnippet.slice(0, 900)}`
    : "";

  switch (input.action) {
    case "study_guide":
      return (
        (isJapanese
          ? "ここまでの学習内容・添付資料をNotebookLMの学習ガイドのように体系的に整理してください。必ず `study-guide` ブロックを使って、3行要約・コア概念・重要公式/ルール・よくある落とし穴・理解度チェックリストを含めてください。"
          : "Synthesize our conversation and attached study materials into a comprehensive Study Guide. Emit a `study-guide` block with a concise TL;DR, core concepts, key formulas/rules, common pitfalls, and a mastery checklist.") +
        focusClause
      );
    case "quiz":
      return (
        (isJapanese
          ? "ここまでの内容の理解度を測る4択クイズを5問作ってください。ひっかけや本質理解を問う良問にして、必ず `study-quiz` ブロック（各問にヒントと丁寧な解説付き）で出力してください。"
          : "Create a 5-question multiple-choice quiz testing true understanding (including subtle misconceptions) from our study material. Output it as a `study-quiz` block with hints and clear explanations for every question.") +
        focusClause
      );
    case "flashcards":
      return (
        (isJapanese
          ? "ここまでの重要用語・公式・定理・判断基準から、効率よく暗記できるフラッシュカードを6〜8枚作ってください。必ず `study-flashcards` ブロックで出力してください。"
          : "Create a deck of 6–8 high-yield flashcards covering key terms, formulas, mechanisms, and distinctions from our study material. Output it as a `study-flashcards` block.") +
        focusClause
      );
    case "lesson":
      return (
        (isJapanese
          ? "ここまでのテーマを、4〜6ステップの視覚的な講義スライド（数式・図解メモ・要点・読み上げ用ナレーション付き）にまとめてください。必ず `study-lesson` ブロックで出力してください。"
          : "Turn this topic into a 4–6 step interactive visual lesson with equations, diagram notes, key takeaways, and natural spoken narration per step. Output it as a `study-lesson` block.") +
        focusClause
      );
    case "concept_map":
      return (
        (isJapanese
          ? "ここまでのトピックの全体構造・階層・因果関係が一目でわかる概念マップを作ってください。必ず `study-map` ブロックで出力してください。"
          : "Build a structured concept map showing how all core ideas, sub-topics, and mechanisms connect. Output it as a `study-map` block.") +
        focusClause
      );
    case "weak_spots": {
      const list = (input.weakSpots ?? []).slice(0, 8);
      const weakText =
        list.length > 0 ? `\n\n${list.map((item, idx) => `${idx + 1}. ${item}`).join("\n")}` : "";
      return (
        (isJapanese
          ? `これまでのクイズや暗記カードでつまずいた弱点ポイントを重点的に復習したいです。なぜ間違えやすいかを噛み砕いて解説し、最後に克服確認用の \`study-quiz\`（3問）を出してください。${weakText}`
          : `Help me master the weak spots I struggled with in recent quizzes and flashcards. Clarify the exact misconceptions concisely, then emit a targeted 3-question \`study-quiz\` block to verify mastery.${weakText}`) +
        focusClause
      );
    }
  }
}
