import { ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "@effect/vitest";

import { decodeJsonReply, fromRunner } from "./textGenerationOperations.ts";

const cleanupPromptSentBy = (options?: { readonly enforcesOutputSchema?: boolean }) => {
  let prompt = "";
  const textGeneration = fromRunner(
    "test",
    (request) => {
      prompt = request.prompt;
      return decodeJsonReply(request, "test", '{"transcription":"Hello world."}');
    },
    options,
  );
  return textGeneration
    .generateTranscriptionPostProcessing({
      cwd: "/",
      prompt: "Clean up the transcript.",
      modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
    })
    .pipe(
      Effect.map(() => prompt),
      Effect.runPromise,
    );
};

describe("generateTranscriptionPostProcessing", () => {
  it("asks prompt-only runners for the JSON reply they decode", async () => {
    expect(await cleanupPromptSentBy()).toContain(
      'Return only a JSON object with a single "transcription"',
    );
  });

  it("does not ask for JSON when the runner enforces the output schema", async () => {
    expect(await cleanupPromptSentBy({ enforcesOutputSchema: true })).toBe(
      "Clean up the transcript.",
    );
  });
});

describe("generatePromptSuggestion", () => {
  it.effect.each([true, false])(
    "preserves an empty suggestion with schema enforcement %s",
    (enforcesOutputSchema) =>
      Effect.gen(function* () {
        let prompt = "";
        const generator = fromRunner(
          "test",
          (request) => {
            prompt = request.prompt;
            return decodeJsonReply(request, "test", '{"suggestion":""}');
          },
          { enforcesOutputSchema },
        );
        const result = yield* generator.generatePromptSuggestion({
          cwd: "/",
          modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
          prompt: "Predict a follow-up.",
        });
        expect(result.suggestion).toBe("");
        expect(prompt.includes('"suggestion"')).toBe(!enforcesOutputSchema);
      }),
  );
});
