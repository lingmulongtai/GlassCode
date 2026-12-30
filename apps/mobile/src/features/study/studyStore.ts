import { useAtomValue } from "@effect/atom-react";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { useEffect } from "react";

import { writeFileAtomically } from "../../lib/atomic-file";
import { appAtomRegistry } from "../../state/atom-registry";

function generateStudyId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `study-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
import {
  createEmptyThreadStudyState,
  DEFAULT_STUDY_LEVEL,
  DEFAULT_STUDY_STYLE,
  type StudyFlashcardItem,
  type StudyFlashcardRecord,
  type StudyFlashcardStatus,
  type StudyLevel,
  type StudyNote,
  type StudyQuizAttempt,
  type StudyStyle,
  type ThreadStudyState,
} from "./studyMode.types";

export const STUDY_STATE_STORAGE_FILE = "thread-study-state.json";

export type StudyStateMap = Readonly<Record<string, ThreadStudyState>>;

export interface StudyStateStorage {
  readonly readJson: () => Promise<string | null>;
  readonly writeJson: (json: string) => Promise<void>;
}

const VALID_STYLES: ReadonlySet<string> = new Set<StudyStyle>([
  "explain",
  "socratic",
  "exam",
  "deep",
]);
const VALID_LEVELS: ReadonlySet<string> = new Set<StudyLevel>([
  "foundations",
  "standard",
  "advanced",
]);
const VALID_CARD_STATUSES: ReadonlySet<string> = new Set<StudyFlashcardStatus>([
  "new",
  "again",
  "known",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseNotes(value: unknown): StudyNote[] {
  if (!Array.isArray(value)) return [];
  const notes: StudyNote[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    if (
      typeof entry.id !== "string" ||
      typeof entry.title !== "string" ||
      typeof entry.content !== "string"
    ) {
      continue;
    }
    notes.push({
      id: entry.id,
      title: entry.title,
      content: entry.content,
      tag: typeof entry.tag === "string" ? entry.tag : undefined,
      sourceMessageId:
        typeof entry.sourceMessageId === "string" ? entry.sourceMessageId : undefined,
      createdAt: typeof entry.createdAt === "number" ? entry.createdAt : 0,
      updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
    });
  }
  return notes;
}

function parseQuizAttempts(value: unknown): Record<string, StudyQuizAttempt> {
  if (!isRecord(value)) return {};
  const result: Record<string, StudyQuizAttempt> = {};
  for (const [blockId, raw] of Object.entries(value)) {
    if (!isRecord(raw) || !isRecord(raw.selectedByQuestionId)) continue;
    const selectedByQuestionId: Record<string, number> = {};
    for (const [qId, optIdx] of Object.entries(raw.selectedByQuestionId)) {
      if (typeof optIdx === "number" && Number.isInteger(optIdx) && optIdx >= 0) {
        selectedByQuestionId[qId] = optIdx;
      }
    }
    const wrongPromptsByQuestionId: Record<string, string> = {};
    if (isRecord(raw.wrongPromptsByQuestionId)) {
      for (const [qId, prompt] of Object.entries(raw.wrongPromptsByQuestionId)) {
        if (typeof prompt === "string" && prompt.trim().length > 0) {
          wrongPromptsByQuestionId[qId] = prompt;
        }
      }
    }
    result[blockId] = {
      selectedByQuestionId,
      wrongPromptsByQuestionId,
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    };
  }
  return result;
}

function parseFlashcards(value: unknown): Record<string, StudyFlashcardRecord> {
  if (!isRecord(value)) return {};
  const result: Record<string, StudyFlashcardRecord> = {};
  for (const [cardKey, raw] of Object.entries(value)) {
    if (!isRecord(raw) || typeof raw.front !== "string" || typeof raw.back !== "string") continue;
    const status: StudyFlashcardStatus =
      typeof raw.status === "string" && VALID_CARD_STATUSES.has(raw.status)
        ? (raw.status as StudyFlashcardStatus)
        : "new";
    result[cardKey] = {
      front: raw.front,
      back: raw.back,
      hint: typeof raw.hint === "string" ? raw.hint : undefined,
      tag: typeof raw.tag === "string" ? raw.tag : undefined,
      status,
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    };
  }
  return result;
}

function parseChecklist(value: unknown): Record<string, boolean> {
  if (!isRecord(value)) return {};
  const result: Record<string, boolean> = {};
  for (const [key, checked] of Object.entries(value)) {
    if (typeof checked === "boolean") {
      result[key] = checked;
    }
  }
  return result;
}

export function parseStudyStateMapJson(raw: string | null | undefined): StudyStateMap {
  if (typeof raw !== "string" || raw.trim().length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) return {};
  const result: Record<string, ThreadStudyState> = {};
  for (const [threadKey, entry] of Object.entries(parsed)) {
    if (threadKey.trim().length === 0 || !isRecord(entry)) continue;
    const style: StudyStyle =
      typeof entry.style === "string" && VALID_STYLES.has(entry.style)
        ? (entry.style as StudyStyle)
        : DEFAULT_STUDY_STYLE;
    const level: StudyLevel =
      typeof entry.level === "string" && VALID_LEVELS.has(entry.level)
        ? (entry.level as StudyLevel)
        : DEFAULT_STUDY_LEVEL;
    result[threadKey] = {
      enabled: entry.enabled === true,
      style,
      level,
      notes: parseNotes(entry.notes),
      quizAttempts: parseQuizAttempts(entry.quizAttempts),
      flashcards: parseFlashcards(entry.flashcards),
      checklist: parseChecklist(entry.checklist),
      updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : 0,
    };
  }
  return result;
}

export interface ThreadStudyStats {
  readonly notesCount: number;
  readonly knownCards: number;
  readonly againCards: number;
  readonly totalCards: number;
  readonly answeredQuestions: number;
  readonly wrongQuestions: number;
  readonly checkedChecklistItems: number;
  readonly weakSpotLabels: ReadonlyArray<string>;
}

export function computeThreadStudyStats(
  state: ThreadStudyState | null | undefined,
): ThreadStudyStats {
  if (!state) {
    return {
      notesCount: 0,
      knownCards: 0,
      againCards: 0,
      totalCards: 0,
      answeredQuestions: 0,
      wrongQuestions: 0,
      checkedChecklistItems: 0,
      weakSpotLabels: [],
    };
  }
  const cards = Object.values(state.flashcards);
  let knownCards = 0;
  let againCards = 0;
  const weakSpotLabels: string[] = [];
  for (const card of cards) {
    if (card.status === "known") knownCards += 1;
    else if (card.status === "again") {
      againCards += 1;
      weakSpotLabels.push(card.front);
    }
  }
  let answeredQuestions = 0;
  let wrongQuestions = 0;
  for (const attempt of Object.values(state.quizAttempts)) {
    answeredQuestions += Object.keys(attempt.selectedByQuestionId).length;
    for (const prompt of Object.values(attempt.wrongPromptsByQuestionId)) {
      wrongQuestions += 1;
      weakSpotLabels.push(prompt);
    }
  }
  const checkedChecklistItems = Object.values(state.checklist).filter(Boolean).length;
  return {
    notesCount: state.notes.length,
    knownCards,
    againCards,
    totalCards: cards.length,
    answeredQuestions,
    wrongQuestions,
    checkedChecklistItems,
    weakSpotLabels,
  };
}

export function createStudyStore(registry: AtomRegistry.AtomRegistry, storage: StudyStateStorage) {
  const stateMapAtom = Atom.make<StudyStateMap>({}).pipe(
    Atom.keepAlive,
    Atom.withLabel("mobile:thread-study-state"),
  );

  let loaded = false;
  let loadPromise: Promise<void> | null = null;
  let writeQueue: Promise<void> = Promise.resolve();
  const modifiedBeforeLoad = new Set<string>();

  const loadFromDisk = async (): Promise<void> => {
    if (loaded) return;
    if (loadPromise === null) {
      const attempt = (async () => {
        const raw = await storage.readJson();
        const disk = parseStudyStateMapJson(raw);
        registry.update(stateMapAtom, (current) => {
          const merged: Record<string, ThreadStudyState> = { ...disk };
          for (const key of modifiedBeforeLoad) {
            const localEntry = current[key];
            if (localEntry === undefined) delete merged[key];
            else merged[key] = localEntry;
          }
          return merged;
        });
        loaded = true;
      })();
      loadPromise = attempt;
      try {
        await attempt;
      } finally {
        if (loadPromise === attempt) loadPromise = null;
      }
      return;
    }
    await loadPromise;
  };

  const ensureLoaded = async (): Promise<void> => {
    try {
      await loadFromDisk();
    } catch (error) {
      console.warn("[study-store] failed to load persisted study state", error);
    }
  };

  const mutateThread = (
    threadKey: string,
    updater: (current: ThreadStudyState) => ThreadStudyState,
  ): Promise<void> => {
    if (!loaded) modifiedBeforeLoad.add(threadKey);
    registry.update(stateMapAtom, (current) => {
      const base = current[threadKey] ?? createEmptyThreadStudyState();
      const next = updater(base);
      if (next === base) return current;
      return { ...current, [threadKey]: next };
    });
    const task = writeQueue.then(async () => {
      await loadFromDisk();
      await storage.writeJson(JSON.stringify(registry.get(stateMapAtom)));
    });
    writeQueue = task.catch((error) => {
      console.warn("[study-store] failed to persist study state", error);
    });
    return task;
  };

  return {
    stateMapAtom,
    ensureLoaded,
    getThreadState(threadKey: string): ThreadStudyState {
      return registry.get(stateMapAtom)[threadKey] ?? createEmptyThreadStudyState();
    },
    setEnabled(
      threadKey: string,
      enabled: boolean,
      defaults?: { readonly style?: StudyStyle; readonly level?: StudyLevel },
    ): Promise<void> {
      return mutateThread(threadKey, (current) => ({
        ...current,
        enabled,
        style: defaults?.style ?? current.style,
        level: defaults?.level ?? current.level,
        updatedAt: Date.now(),
      }));
    },
    updateSettings(
      threadKey: string,
      patch: { readonly style?: StudyStyle; readonly level?: StudyLevel },
    ): Promise<void> {
      return mutateThread(threadKey, (current) => ({
        ...current,
        style: patch.style ?? current.style,
        level: patch.level ?? current.level,
        updatedAt: Date.now(),
      }));
    },
    addNote(
      threadKey: string,
      input: {
        readonly title: string;
        readonly content: string;
        readonly tag?: string | undefined;
        readonly sourceMessageId?: string | undefined;
      },
    ): Promise<void> {
      const now = Date.now();
      return mutateThread(threadKey, (current) => {
        // Avoid duplicate notes for the exact same title & content.
        const existing = current.notes.find(
          (n) =>
            (input.sourceMessageId && n.sourceMessageId === input.sourceMessageId) ||
            (n.title === input.title && n.content === input.content),
        );
        if (existing) {
          return {
            ...current,
            notes: current.notes.map((n) =>
              n.id === existing.id
                ? {
                    ...n,
                    title: input.title,
                    content: input.content,
                    tag: input.tag ?? n.tag,
                    updatedAt: now,
                  }
                : n,
            ),
            updatedAt: now,
          };
        }
        const note: StudyNote = {
          id: generateStudyId(),
          title: input.title,
          content: input.content,
          tag: input.tag,
          sourceMessageId: input.sourceMessageId,
          createdAt: now,
          updatedAt: now,
        };
        return {
          ...current,
          notes: [note, ...current.notes],
          updatedAt: now,
        };
      });
    },
    updateNote(
      threadKey: string,
      noteId: string,
      patch: {
        readonly title?: string;
        readonly content?: string;
        readonly tag?: string | undefined;
      },
    ): Promise<void> {
      const now = Date.now();
      return mutateThread(threadKey, (current) => ({
        ...current,
        notes: current.notes.map((note) =>
          note.id === noteId
            ? {
                ...note,
                title: patch.title ?? note.title,
                content: patch.content ?? note.content,
                tag: patch.tag !== undefined ? patch.tag : note.tag,
                updatedAt: now,
              }
            : note,
        ),
        updatedAt: now,
      }));
    },
    deleteNote(threadKey: string, noteId: string): Promise<void> {
      return mutateThread(threadKey, (current) => ({
        ...current,
        notes: current.notes.filter((note) => note.id !== noteId),
        updatedAt: Date.now(),
      }));
    },
    recordQuizAnswer(
      threadKey: string,
      blockId: string,
      questionId: string,
      selectedIndex: number,
      isCorrect: boolean,
      promptText: string,
    ): Promise<void> {
      const now = Date.now();
      return mutateThread(threadKey, (current) => {
        const previous = current.quizAttempts[blockId] ?? {
          selectedByQuestionId: {},
          wrongPromptsByQuestionId: {},
          updatedAt: now,
        };
        const nextWrong = { ...previous.wrongPromptsByQuestionId };
        if (isCorrect) {
          delete nextWrong[questionId];
        } else {
          nextWrong[questionId] = promptText;
        }
        return {
          ...current,
          quizAttempts: {
            ...current.quizAttempts,
            [blockId]: {
              selectedByQuestionId: {
                ...previous.selectedByQuestionId,
                [questionId]: selectedIndex,
              },
              wrongPromptsByQuestionId: nextWrong,
              updatedAt: now,
            },
          },
          updatedAt: now,
        };
      });
    },
    resetQuizAttempt(threadKey: string, blockId: string): Promise<void> {
      return mutateThread(threadKey, (current) => {
        if (!(blockId in current.quizAttempts)) return current;
        const nextAttempts = { ...current.quizAttempts };
        delete nextAttempts[blockId];
        return {
          ...current,
          quizAttempts: nextAttempts,
          updatedAt: Date.now(),
        };
      });
    },
    recordFlashcardStatus(
      threadKey: string,
      cardKey: string,
      card: Pick<StudyFlashcardItem, "front" | "back" | "hint" | "tag">,
      status: StudyFlashcardStatus,
    ): Promise<void> {
      const now = Date.now();
      return mutateThread(threadKey, (current) => ({
        ...current,
        flashcards: {
          ...current.flashcards,
          [cardKey]: {
            front: card.front,
            back: card.back,
            hint: card.hint,
            tag: card.tag,
            status,
            updatedAt: now,
          },
        },
        updatedAt: now,
      }));
    },
    toggleChecklistItem(threadKey: string, itemKey: string): Promise<void> {
      return mutateThread(threadKey, (current) => ({
        ...current,
        checklist: {
          ...current.checklist,
          [itemKey]: !current.checklist[itemKey],
        },
        updatedAt: Date.now(),
      }));
    },
  } as const;
}

const fileSystemStorage: StudyStateStorage = {
  readJson: async () => {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, STUDY_STATE_STORAGE_FILE);
    return file.exists ? file.text() : null;
  },
  writeJson: async (json) => {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, STUDY_STATE_STORAGE_FILE);
    await writeFileAtomically(file, json);
  },
};

export const studyStore = createStudyStore(appAtomRegistry, fileSystemStorage);

const EMPTY_STUDY_STATE = createEmptyThreadStudyState();

export function useThreadStudyState(threadKey: string | null): ThreadStudyState {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates persisted study state from disk once on mount
  useEffect(() => {
    void studyStore.ensureLoaded();
  }, []);

  return useAtomValue(studyStore.stateMapAtom, (map) =>
    threadKey === null ? EMPTY_STUDY_STATE : (map[threadKey] ?? EMPTY_STUDY_STATE),
  );
}
