import {
  isCompactionCommandMessage,
  isDelegatedAppThread,
} from "@t3tools/contracts/orchestrationV2";
import {
  DEFAULT_PROMPT_SUGGESTION_LANGUAGE,
  type PromptSuggestionLanguage,
} from "@t3tools/contracts/settings";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { causeErrorTag } from "@t3tools/shared/observability";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";

import type { ProviderAdapterTurnInput } from "./ProviderAdapter.ts";

// A delivered steer has its own sender and attachments, with no inline history from the opening prompt.
export function promptSuggestionSource(
  turn: ProviderAdapterTurnInput,
  steer: ProviderAdapterTurnInput["message"] | undefined,
) {
  if (steer === undefined) return turn;
  const { appThread, threadId, runId } = turn;
  return { appThread, threadId, runId, message: steer };
}

// Check the current send. Tasks inherit their author's identity and imports lose the original sender.
export function canSuggestPrompt(turn: {
  readonly appThread: ProviderAdapterTurnInput["appThread"];
  readonly message: Omit<ProviderAdapterTurnInput["message"], "messageId">;
  readonly resume?: boolean;
  readonly restartContinuationOfRunId?: ProviderAdapterTurnInput["restartContinuationOfRunId"];
}): boolean {
  const { message } = turn;
  return (
    !turn.resume &&
    turn.restartContinuationOfRunId === undefined &&
    message.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    message.scheduledTaskId === undefined &&
    !isDelegatedAppThread(turn.appThread) &&
    !isCompactionCommandMessage({
      role: "user",
      text: message.text,
      attachments: message.attachments,
    })
  );
}

export const MAX_PROMPT_SUGGESTION_CHOICES = 3;

const MAX_PROMPT_SUGGESTION_CHARS = 240;
const LEADING_LIST_MARKER = /^\s*(?:[-*•]|\d+[.)])\s+/;

const PROMPT_SUGGESTION_LANGUAGE_NAMES: Record<
  Exclude<PromptSuggestionLanguage, "auto">,
  string
> = {
  en: "English",
  ja: "Japanese (日本語)",
  zh: "Chinese (中文)",
  ko: "Korean (한국어)",
  de: "German (Deutsch)",
  es: "Spanish (Español)",
  fr: "French (Français)",
  pl: "Polish (Polski)",
  "pt-BR": "Brazilian Portuguese",
  ru: "Russian (Русский)",
  sv: "Swedish (Svenska)",
};

/** Builds the instruction for providers that predict the next prompt by sampling a throwaway turn. */
export function buildPromptSuggestionInstruction(
  language: PromptSuggestionLanguage = DEFAULT_PROMPT_SUGGESTION_LANGUAGE,
): string {
  const languageRule =
    language === "auto"
      ? "Write every suggestion in the same language the user used in their latest message."
      : `Write every suggestion strictly in ${PROMPT_SUGGESTION_LANGUAGE_NAMES[language]}.`;
  return [
    `Predict 0 to ${MAX_PROMPT_SUGGESTION_CHOICES} distinct, natural next messages the human user might send next, each concise (under 20 words).`,
    "Never mimic automatic notifications.",
    "Do not force filler suggestions: if the task looks finished or there is no genuinely helpful follow-up, reply with nothing.",
    languageRule,
    "Output one suggestion per line with no numbering, no bullet points, and no commentary. Do not use tools.",
  ].join(" ");
}

/** Default instruction for providers that predict the next prompt by sampling a throwaway turn. */
export const PROMPT_SUGGESTION_INSTRUCTION = buildPromptSuggestionInstruction(
  DEFAULT_PROMPT_SUGGESTION_LANGUAGE,
);

const ATTACHMENT_PLACEHOLDER_OPENING = ATTACHMENT_ONLY_BOOTSTRAP_PROMPT.slice(
  0,
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT.indexOf("."),
).toLowerCase();

// Suggestions insert only text. A model can echo the placeholder from any earlier upload,
// sometimes cut short, so match its opening rather than the whole string.
export function repeatsAttachmentPrompt(
  turn: Pick<ProviderAdapterTurnInput, "message" | "inlineContextLength">,
  suggestion: string,
): boolean {
  const unprefixed = suggestion.replace(/^Ultrathink:\s*/i, "").toLowerCase();
  if (unprefixed.startsWith(ATTACHMENT_PLACEHOLDER_OPENING)) return true;
  return (
    turn.message.attachments.length > 0 &&
    turn.message.text.slice(turn.inlineContextLength).trim().toLowerCase() ===
      suggestion.toLowerCase()
  );
}

/** The trimmed suggestion to offer after `turn`, or null when it is not worth offering. */
export function offerablePromptSuggestion(
  turn: Pick<ProviderAdapterTurnInput, "message" | "inlineContextLength"> & {
    readonly appThread: Parameters<typeof isDelegatedAppThread>[0];
  },
  suggestion: string,
): string | null {
  const text = suggestion.trim();
  // Delegated threads have no one typing. Delegated completion wakes and PR watch updates
  // arrive as user input, so a prediction can imitate one even after a human turn.
  // Models asked to "reply with nothing" sometimes send a lone dash or ellipsis instead.
  if (
    !/[\p{L}\p{N}]/u.test(text) ||
    isDelegatedAppThread(turn.appThread) ||
    text.startsWith("Delegated task") ||
    /^Update on pull request #\d+(?: \(|[,:])/i.test(text) ||
    repeatsAttachmentPrompt(turn, text)
  ) {
    return null;
  }
  return text;
}

/** Extracts up to `MAX_PROMPT_SUGGESTION_CHOICES` distinct, offerable suggestions after `turn`. */
export function offerablePromptSuggestions(
  turn: Pick<ProviderAdapterTurnInput, "message" | "inlineContextLength"> & {
    readonly appThread: Parameters<typeof isDelegatedAppThread>[0];
  },
  input: string | ReadonlyArray<string>,
): readonly string[] {
  const candidates = typeof input === "string" ? input.split(/\r?\n/) : input;
  const results: Array<string> = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const cleaned = candidate.replace(LEADING_LIST_MARKER, "");
    const text = offerablePromptSuggestion(turn, cleaned);
    if (text === null || text.length > MAX_PROMPT_SUGGESTION_CHARS) continue;
    const dedupeKey = text.toLocaleLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push(text);
    if (results.length >= MAX_PROMPT_SUGGESTION_CHOICES) break;
  }
  return results;
}

/**
 * Runs at most one prediction per thread in `scope`. A newer turn's prediction interrupts the
 * one it supersedes. Pass null to cancel it when the new turn needs no prediction.
 */
export const makeLatestPromptSampler = (scope: Scope.Scope, failureLog: string) => {
  const running = new Map<string, Fiber.Fiber<void>>();
  return Effect.fnUntraced(function* <E>(threadId: string, sample: Effect.Effect<void, E> | null) {
    const previous = running.get(threadId);
    if (previous !== undefined) yield* Fiber.interrupt(previous).pipe(Effect.forkDetach);
    if (sample === null) return;
    const fiber: Fiber.Fiber<void> = yield* sample.pipe(
      // Provider errors can carry response text, so only the tag is logged.
      Effect.catchCause((cause) => Effect.logDebug(failureLog, { error: causeErrorTag(cause) })),
      Effect.ensuring(
        Effect.sync(() => {
          if (running.get(threadId) === fiber) running.delete(threadId);
        }),
      ),
      // Adapters start predictions while settling a turn, often inside uninterruptible regions.
      Effect.interruptible,
      Effect.forkIn(scope),
    );
    running.set(threadId, fiber);
  });
};
