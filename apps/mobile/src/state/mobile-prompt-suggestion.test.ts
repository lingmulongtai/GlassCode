import { RunId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import { mobilePromptSuggestion } from "./mobile-prompt-suggestion";

const runId = RunId.make("current");
const latest = { runId, status: "completed" };
const labels = { review: "review", sources: "sources", next: "next" };
const edit = { item: { runId, type: "file_change" } };
const search = { item: { runId, type: "web_search" } };

describe("mobile follow-ups", () => {
  it("uses the last relevant action of this run until a prediction arrives", () => {
    const items = [search, edit, { item: { runId, type: "assistant_message" } }];
    expect(mobilePromptSuggestion(null, latest, items, labels)?.text).toBe(labels.review);
    expect(mobilePromptSuggestion(null, latest, [edit, search], labels)?.text).toBe(labels.sources);
    const prediction = { runId, text: "Check on iPad" };
    expect(mobilePromptSuggestion(prediction, latest, items, labels)).toEqual({
      ...prediction,
      source: "provider",
    });
  });
  it("does not borrow work from a previous turn or suggest during unfinished work", () => {
    const other = { runId: RunId.make("other"), status: "completed" };
    expect(mobilePromptSuggestion(null, other, [edit], labels)?.text).toBe(labels.next);
    for (const status of ["running", "cancelled", "failed", "rolled_back"]) {
      expect(mobilePromptSuggestion(null, { runId, status }, [search], labels)).toBeNull();
    }
  });
});
