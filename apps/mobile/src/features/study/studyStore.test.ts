import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { computeThreadStudyStats, createStudyStore, parseStudyStateMapJson } from "./studyStore";

function createMemoryStorage(initial: string | null = null) {
  let raw = initial;
  return {
    get raw() {
      return raw;
    },
    readJson: async () => raw,
    writeJson: async (json: string) => {
      raw = json;
    },
  };
}

describe("studyStore", () => {
  it("persists study mode toggle, notes, quiz attempts, flashcards, and checklist", async () => {
    const storage = createMemoryStorage();
    const registry = AtomRegistry.make();
    const store = createStudyStore(registry, storage);
    const key = "env-1:thread-1";

    await store.setEnabled(key, true, { style: "socratic", level: "advanced" });
    await store.addNote(key, {
      title: "Faraday's Law",
      content: "Induced EMF opposes flux change.",
      tag: "Physics",
      sourceMessageId: "msg-1",
    });
    await store.recordQuizAnswer(key, "quiz-1", "q1", 2, false, "What is the sign in Lenz's law?");
    await store.recordQuizAnswer(key, "quiz-1", "q2", 0, true, "Unit of magnetic flux?");
    await store.recordFlashcardStatus(
      key,
      "deck-1:c1",
      { front: "Magnetic flux unit", back: "Weber (Wb)" },
      "known",
    );
    await store.recordFlashcardStatus(
      key,
      "deck-1:c2",
      { front: "Gauss's law for magnetism", back: "∇·B = 0" },
      "again",
    );
    await store.toggleChecklistItem(key, "guide-1:check:0");

    const state = store.getThreadState(key);
    expect(state.enabled).toBe(true);
    expect(state.style).toBe("socratic");
    expect(state.level).toBe("advanced");
    expect(state.notes).toHaveLength(1);

    const stats = computeThreadStudyStats(state);
    expect(stats.notesCount).toBe(1);
    expect(stats.knownCards).toBe(1);
    expect(stats.againCards).toBe(1);
    expect(stats.totalCards).toBe(2);
    expect(stats.answeredQuestions).toBe(2);
    expect(stats.wrongQuestions).toBe(1);
    expect(stats.checkedChecklistItems).toBe(1);
    expect(stats.weakSpotLabels).toEqual([
      "Gauss's law for magnetism",
      "What is the sign in Lenz's law?",
    ]);

    // Reload into a fresh registry to verify disk round-trip.
    const reloaded = parseStudyStateMapJson(storage.raw);
    expect(reloaded[key]?.enabled).toBe(true);
    expect(reloaded[key]?.notes[0]?.title).toBe("Faraday's Law");
    expect(reloaded[key]?.flashcards["deck-1:c1"]?.status).toBe("known");
  });

  it("deduplicates notes saved from the same sourceMessageId", async () => {
    const storage = createMemoryStorage();
    const store = createStudyStore(AtomRegistry.make(), storage);
    const key = "env-1:thread-2";

    await store.addNote(key, {
      title: "First title",
      content: "Body 1",
      sourceMessageId: "msg-9",
    });
    await store.addNote(key, {
      title: "Updated title",
      content: "Body 2",
      sourceMessageId: "msg-9",
    });

    const notes = store.getThreadState(key).notes;
    expect(notes).toHaveLength(1);
    expect(notes[0]?.title).toBe("Updated title");
  });
});
