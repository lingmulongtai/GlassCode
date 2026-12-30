import { createContext } from "react";

import type { StudyStudioAction } from "./studyMode.types";

export interface StudyModeFeedContextValue {
  readonly enabled: boolean;
  readonly threadKey: string | null;
  readonly busy: boolean;
  readonly savedMessageIds: ReadonlySet<string>;
  readonly onSaveNote: (note: {
    readonly title: string;
    readonly content: string;
    readonly tag?: string;
    readonly sourceMessageId?: string;
  }) => void;
  readonly onSendStudyPrompt: (prompt: string) => void;
  readonly onRunMessageAction: (
    action: Extract<StudyStudioAction, "quiz" | "flashcards" | "lesson">,
    messageText: string,
  ) => void;
}

export const StudyModeFeedContext = createContext<StudyModeFeedContextValue | null>(null);
