import { assert, describe, it } from "@effect/vitest";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROMPT_SUGGESTION_LANGUAGES } from "@t3tools/contracts/settings";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";

import {
  buildPromptSuggestionInstruction,
  MAX_PROMPT_SUGGESTION_CHOICES,
  offerablePromptSuggestions,
  PROMPT_SUGGESTION_INSTRUCTION,
  repeatsAttachmentPrompt,
} from "./promptSuggestion.ts";

const makeTurn = (text = "Thanks, now fix the bug.") =>
  ({
    appThread: {
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: ThreadId.make("thread:root"),
      },
    },
    message: {
      messageId: MessageId.make("message:follow-up"),
      text,
      attachments: [],
      createdBy: "user",
      creationSource: "server",
    },
  }) as const;

describe("repeatsAttachmentPrompt", () => {
  it("rejects the attachment-only placeholder after a text-only turn", () => {
    const turn = makeTurn();
    assert.isTrue(repeatsAttachmentPrompt(turn, ATTACHMENT_ONLY_BOOTSTRAP_PROMPT));
    assert.isTrue(
      repeatsAttachmentPrompt(turn, `Ultrathink:\n${ATTACHMENT_ONLY_BOOTSTRAP_PROMPT}`),
    );
    assert.isTrue(
      repeatsAttachmentPrompt(turn, "[User attached one or more files without additional text.]"),
    );
    assert.isFalse(repeatsAttachmentPrompt(turn, "Run the tests."));
  });
});

describe("buildPromptSuggestionInstruction", () => {
  it("defaults PROMPT_SUGGESTION_INSTRUCTION to auto language", () => {
    assert.equal(PROMPT_SUGGESTION_INSTRUCTION, buildPromptSuggestionInstruction("auto"));
    assert.include(PROMPT_SUGGESTION_INSTRUCTION, "0 to 3");
    assert.include(
      PROMPT_SUGGESTION_INSTRUCTION,
      "Write every suggestion in the same language the user used in their latest message.",
    );
  });

  it("targets explicit languages strictly for every non-auto code", () => {
    for (const language of PROMPT_SUGGESTION_LANGUAGES) {
      if (language === "auto") continue;
      const instruction = buildPromptSuggestionInstruction(language);
      assert.include(instruction, "Write every suggestion strictly in ");
    }
    assert.include(buildPromptSuggestionInstruction("ja"), "Japanese (日本語)");
    assert.include(buildPromptSuggestionInstruction("pt-BR"), "Brazilian Portuguese");
  });
});

describe("offerablePromptSuggestions", () => {
  it("splits multiline text, strips bullets/numbering, dedupes, filters invalid entries, and caps at 3", () => {
    const turn = makeTurn();
    const raw = [
      "  - Run the unit tests  ",
      "• run the unit tests",
      "1. Add edge-case coverage",
      "2) Check the build logs",
      "...",
      "Delegated task finished",
      "Update on pull request #42: merged",
      "x".repeat(241),
      "4. Fourth suggestion should be dropped",
    ].join("\n");

    assert.deepEqual(offerablePromptSuggestions(turn, raw), [
      "Run the unit tests",
      "Add edge-case coverage",
      "Check the build logs",
    ]);
    assert.equal(MAX_PROMPT_SUGGESTION_CHOICES, 3);
  });

  it("accepts array input and preserves non-list leading decimals", () => {
    const turn = makeTurn();
    assert.deepEqual(
      offerablePromptSuggestions(turn, [
        "  2.5x faster with caching?  ",
        "* Add benchmark tests",
        "",
      ]),
      ["2.5x faster with caching?", "Add benchmark tests"],
    );
  });

  it("returns an empty array when there are no offerable suggestions", () => {
    assert.deepEqual(offerablePromptSuggestions(makeTurn(), "   \n---\n   "), []);
    assert.deepEqual(offerablePromptSuggestions(makeTurn(), []), []);
  });
});
