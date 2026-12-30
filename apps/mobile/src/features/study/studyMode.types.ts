export type ThreadChatMode = "standard" | "team" | "study";

export type StudyStyle = "explain" | "socratic" | "exam" | "deep";

export type StudyLevel = "foundations" | "standard" | "advanced";

export type StudyStudioAction =
  | "study_guide"
  | "quiz"
  | "flashcards"
  | "lesson"
  | "concept_map"
  | "weak_spots";

export type StudyBlockKind =
  | "study-quiz"
  | "study-flashcards"
  | "study-lesson"
  | "study-guide"
  | "study-map";

export interface StudyQuizQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly options: ReadonlyArray<string>;
  readonly answerIndex: number;
  readonly explanation: string;
  readonly hint?: string | undefined;
}

export interface StudyQuizBlock {
  readonly kind: "study-quiz";
  readonly title: string;
  readonly topic?: string | undefined;
  readonly questions: ReadonlyArray<StudyQuizQuestion>;
}

export interface StudyFlashcardItem {
  readonly id: string;
  readonly front: string;
  readonly back: string;
  readonly hint?: string | undefined;
  readonly tag?: string | undefined;
}

export interface StudyFlashcardsBlock {
  readonly kind: "study-flashcards";
  readonly title: string;
  readonly topic?: string | undefined;
  readonly cards: ReadonlyArray<StudyFlashcardItem>;
}

export interface StudyLessonStep {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly formula?: string | undefined;
  readonly keyPoint?: string | undefined;
  readonly visualDiagram?: string | undefined;
  readonly narration?: string | undefined;
}

export interface StudyLessonBlock {
  readonly kind: "study-lesson";
  readonly title: string;
  readonly topic?: string | undefined;
  readonly summary?: string | undefined;
  readonly steps: ReadonlyArray<StudyLessonStep>;
}

export interface StudyGuideConcept {
  readonly term: string;
  readonly definition: string;
  readonly example?: string | undefined;
}

export interface StudyGuideFormula {
  readonly label: string;
  readonly expression: string;
  readonly note?: string | undefined;
}

export interface StudyGuideBlock {
  readonly kind: "study-guide";
  readonly title: string;
  readonly tldr: string;
  readonly concepts: ReadonlyArray<StudyGuideConcept>;
  readonly formulas: ReadonlyArray<StudyGuideFormula>;
  readonly pitfalls: ReadonlyArray<string>;
  readonly checklist: ReadonlyArray<string>;
}

export interface StudyConceptMapLeaf {
  readonly label: string;
  readonly detail?: string | undefined;
}

export interface StudyConceptMapBranch {
  readonly id: string;
  readonly label: string;
  readonly summary?: string | undefined;
  readonly children: ReadonlyArray<StudyConceptMapLeaf>;
}

export interface StudyConceptMapBlock {
  readonly kind: "study-map";
  readonly title: string;
  readonly root: string;
  readonly summary?: string | undefined;
  readonly branches: ReadonlyArray<StudyConceptMapBranch>;
}

export type ParsedStudyBlock =
  | StudyQuizBlock
  | StudyFlashcardsBlock
  | StudyLessonBlock
  | StudyGuideBlock
  | StudyConceptMapBlock;

export interface StudyNote {
  readonly id: string;
  readonly title: string;
  readonly content: string;
  readonly tag?: string | undefined;
  readonly sourceMessageId?: string | undefined;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface StudyQuizAttempt {
  readonly selectedByQuestionId: Readonly<Record<string, number>>;
  readonly wrongPromptsByQuestionId: Readonly<Record<string, string>>;
  readonly updatedAt: number;
}

export type StudyFlashcardStatus = "new" | "again" | "known";

export interface StudyFlashcardRecord {
  readonly front: string;
  readonly back: string;
  readonly hint?: string | undefined;
  readonly tag?: string | undefined;
  readonly status: StudyFlashcardStatus;
  readonly updatedAt: number;
}

export interface ThreadStudyState {
  readonly enabled: boolean;
  readonly style: StudyStyle;
  readonly level: StudyLevel;
  readonly notes: ReadonlyArray<StudyNote>;
  readonly quizAttempts: Readonly<Record<string, StudyQuizAttempt>>;
  readonly flashcards: Readonly<Record<string, StudyFlashcardRecord>>;
  readonly checklist: Readonly<Record<string, boolean>>;
  readonly updatedAt: number;
}

export const DEFAULT_STUDY_STYLE: StudyStyle = "explain";
export const DEFAULT_STUDY_LEVEL: StudyLevel = "standard";

export function createEmptyThreadStudyState(
  overrides?: Partial<Pick<ThreadStudyState, "enabled" | "style" | "level">>,
): ThreadStudyState {
  return {
    enabled: overrides?.enabled ?? false,
    style: overrides?.style ?? DEFAULT_STUDY_STYLE,
    level: overrides?.level ?? DEFAULT_STUDY_LEVEL,
    notes: [],
    quizAttempts: {},
    flashcards: {},
    checklist: {},
    updatedAt: 0,
  };
}
