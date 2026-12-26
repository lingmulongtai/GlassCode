import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import { describe, expect, it } from "@effect/vitest";

import { decodeJsonReply, fromRunner, PromptSuggestionOutput } from "./textGenerationOperations.ts";
import { toJsonSchemaObject } from "./textGenerationUtils.ts";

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
  it("exports a strict JSON schema requiring suggestions array", () => {
    expect(toJsonSchemaObject(PromptSuggestionOutput)).toEqual({
      type: "object",
      properties: {
        suggestions: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["suggestions"],
      additionalProperties: false,
    });
  });

  it.effect.each([true, false])(
    "decodes suggestions arrays and legacy suggestion payloads with schema enforcement %s",
    (enforcesOutputSchema) =>
      Effect.gen(function* () {
        let prompt = "";
        const runReply = (json: string) => {
          const generator = fromRunner(
            "test",
            (request) => {
              prompt = request.prompt;
              return decodeJsonReply(request, "test", json);
            },
            { enforcesOutputSchema },
          );
          return generator.generatePromptSuggestion({
            cwd: "/",
            modelSelection: { instanceId: ProviderInstanceId.make("test"), model: "test" },
            prompt: "Predict a follow-up.",
          });
        };

        const emptyLegacy = yield* runReply('{"suggestion":""}');
        expect(emptyLegacy).toEqual({ suggestion: "", suggestions: [] });
        expect(prompt.includes('"suggestions"')).toBe(!enforcesOutputSchema);

        const singleLegacy = yield* runReply('{"suggestion":"Add unit tests"}');
        expect(singleLegacy).toEqual({
          suggestion: "Add unit tests",
          suggestions: ["Add unit tests"],
        });

        const multi = yield* runReply('{"suggestions":["Add unit tests","Run lint"]}');
        expect(multi).toEqual({
          suggestion: "Add unit tests",
          suggestions: ["Add unit tests", "Run lint"],
        });

        const emptyArray = yield* runReply('{"suggestions":[]}');
        expect(emptyArray).toEqual({ suggestion: "", suggestions: [] });
      }),
  );
});
