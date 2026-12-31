import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import type { CompareLaneRecord, CompareModelEntry, ParallelCompareRun } from "./compareMode.types";
import {
  createCompareStore,
  MAX_COMPARE_RUNS_PER_THREAD,
  MAX_SAVED_COMPARE_COMBOS,
} from "./compareStore";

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

function modelEntry(
  instanceId: string,
  model: string,
  shortName: string,
  label = `${shortName} (${model})`,
): CompareModelEntry {
  return {
    selection: {
      instanceId: ProviderInstanceId.make(instanceId),
      model,
      options: [{ id: "reasoning", value: "high" }],
    },
    label,
    shortName,
    providerDriver: ProviderDriverKind.make(instanceId),
  };
}

function makeRun(
  id: string,
  createdAtMs: number,
  lanes?: ReadonlyArray<CompareLaneRecord>,
): ParallelCompareRun {
  const claude = modelEntry("claude", "claude-sonnet-4-6", "Claude");
  const codex = modelEntry("codex", "gpt-5.4", "GPT-5.4");
  return {
    id,
    environmentId: EnvironmentId.make("env-1"),
    projectId: ProjectId.make("project-1"),
    sourceThreadId: ThreadId.make("thread-source"),
    prompt: `Prompt ${id}`,
    createdAtMs,
    updatedAtMs: createdAtMs,
    worktreeIsolated: true,
    runtimeMode: "full-access",
    lanes: lanes ?? [
      {
        id: `${id}-lane-1`,
        threadId: ThreadId.make(`${id}-thread-1`),
        selection: claude.selection,
        label: claude.label,
        shortName: claude.shortName,
        providerDriver: claude.providerDriver,
        status: "launching",
      },
      {
        id: `${id}-lane-2`,
        threadId: ThreadId.make(`${id}-thread-2`),
        selection: codex.selection,
        label: codex.label,
        shortName: codex.shortName,
        providerDriver: codex.providerDriver,
        status: "launching",
      },
    ],
  };
}

describe("compareStore", () => {
  it("saves combos with auto-generated names, deduplicates identical model sets, and caps at 20", async () => {
    const storage = createMemoryStorage();
    const store = createCompareStore(storage);
    const claude = modelEntry("claude", "claude-sonnet-4-6", "Claude");
    const codex = modelEntry("codex", "gpt-5.4", "GPT-5.4");

    const first = await store.saveCombo({
      name: "   ",
      models: [claude, codex],
      worktreeIsolated: false,
      nowMs: 1_000,
    });
    expect(first.name).toBe("Claude + GPT-5.4");
    expect(first.worktreeIsolated).toBe(false);

    const replaced = await store.saveCombo({
      name: "Review Duo",
      models: [codex, claude],
      worktreeIsolated: true,
      nowMs: 2_000,
    });
    expect(replaced.id).toBe(first.id);
    expect(replaced.name).toBe("Review Duo");
    expect(replaced.worktreeIsolated).toBe(true);
    expect(store.getState().savedCombos).toHaveLength(1);

    for (let index = 0; index < MAX_SAVED_COMPARE_COMBOS + 5; index += 1) {
      await store.saveCombo({
        models: [claude, modelEntry("codex", `gpt-variant-${index}`, `GPT-${index}`)],
        worktreeIsolated: index % 2 === 0,
        nowMs: 3_000 + index,
      });
    }
    expect(store.getState().savedCombos).toHaveLength(MAX_SAVED_COMPARE_COMBOS);
    expect(store.getState().savedCombos[0]?.name).toBe(
      `Claude + GPT-${MAX_SAVED_COMPARE_COMBOS + 4}`,
    );
  });

  it("deletes saved combos by id", async () => {
    const storage = createMemoryStorage();
    const store = createCompareStore(storage);
    const claude = modelEntry("claude", "claude-sonnet-4-6", "Claude");
    const codex = modelEntry("codex", "gpt-5.4", "GPT-5.4");
    const gemini = modelEntry("gemini", "gemini-2.5-pro", "Gemini");

    const comboA = await store.saveCombo({
      name: "Pair A",
      models: [claude, codex],
      worktreeIsolated: false,
      nowMs: 1_000,
    });
    const comboB = await store.saveCombo({
      name: "Pair B",
      models: [claude, gemini],
      worktreeIsolated: true,
      nowMs: 2_000,
    });

    await store.deleteCombo(comboA.id);
    expect(store.getState().savedCombos.map((combo) => combo.id)).toEqual([comboB.id]);
  });

  it("upserts runs newest-first, caps at 15 per thread, updates lanes, marks adopted, and dismisses", async () => {
    const storage = createMemoryStorage();
    const store = createCompareStore(storage);
    const threadKey = "env-1:thread-source";

    for (let index = 1; index <= MAX_COMPARE_RUNS_PER_THREAD + 3; index += 1) {
      await store.upsertRun(threadKey, makeRun(`run-${index}`, index * 100));
    }

    const runs = store.getState().runsByThreadKey[threadKey] ?? [];
    expect(runs).toHaveLength(MAX_COMPARE_RUNS_PER_THREAD);
    expect(runs[0]?.id).toBe(`run-${MAX_COMPARE_RUNS_PER_THREAD + 3}`);
    expect(runs.at(-1)?.id).toBe("run-4");

    const targetRunId = `run-${MAX_COMPARE_RUNS_PER_THREAD + 3}`;
    await store.updateLane(
      threadKey,
      targetRunId,
      `${targetRunId}-lane-1`,
      {
        status: "completed",
        cachedReplyText: "Use an isolated worktree per lane.",
        cachedTokens: 420,
        cachedDurationMs: 1_850,
        branch: "compare/claude",
      },
      9_500,
    );
    await store.updateLane(
      threadKey,
      targetRunId,
      `${targetRunId}-lane-2`,
      {
        status: "failed",
        errorMessage: "Provider rate limit",
      },
      9_600,
    );
    await store.markAdopted(threadKey, targetRunId, `${targetRunId}-lane-1`, 9_700);
    await store.dismissRun(threadKey, "run-4");

    const updatedTarget = store
      .getState()
      .runsByThreadKey[threadKey]?.find((run) => run.id === targetRunId);
    expect(updatedTarget?.adoptedLaneId).toBe(`${targetRunId}-lane-1`);
    expect(updatedTarget?.updatedAtMs).toBe(9_700);
    expect(updatedTarget?.lanes[0]?.status).toBe("completed");
    expect(updatedTarget?.lanes[0]?.cachedReplyText).toBe("Use an isolated worktree per lane.");
    expect(updatedTarget?.lanes[1]?.status).toBe("failed");
    expect(updatedTarget?.lanes[1]?.errorMessage).toBe("Provider rate limit");

    const dismissed = store
      .getState()
      .runsByThreadKey[threadKey]?.find((run) => run.id === "run-4");
    expect(dismissed?.dismissed).toBe(true);
  });

  it("round-trips combos and thread runs cleanly across reload from JSON storage", async () => {
    const storage = createMemoryStorage();
    const store1 = createCompareStore(storage);
    const threadKey = "env-1:thread-source";

    const combo = await store1.saveCombo({
      name: "Worktree Bench",
      models: [
        modelEntry("claude", "claude-sonnet-4-6", "Claude"),
        modelEntry("codex", "gpt-5.4", "GPT-5.4"),
      ],
      worktreeIsolated: true,
      nowMs: 5_000,
    });
    const run: ParallelCompareRun = {
      ...makeRun("run-persist", 6_000),
      attachments: [
        { type: "image", name: "photo.jpg" },
        { type: "file", name: "notes.pdf" },
      ],
    };
    await store1.upsertRun(threadKey, run);
    await store1.updateLane(
      threadKey,
      run.id,
      "run-persist-lane-1",
      { status: "completed", cachedReplyText: "Persisted answer" },
      6_500,
    );
    await store1.markAdopted(threadKey, run.id, "run-persist-lane-1", 6_600);

    expect(storage.raw).not.toBeNull();

    const store2 = createCompareStore(storage);
    const hydrated = await store2.hydrate();

    expect(hydrated.savedCombos).toHaveLength(1);
    expect(hydrated.savedCombos[0]?.id).toBe(combo.id);
    expect(hydrated.savedCombos[0]?.name).toBe("Worktree Bench");
    expect(hydrated.savedCombos[0]?.worktreeIsolated).toBe(true);
    expect(hydrated.savedCombos[0]?.models[0]?.selection.options).toEqual([
      { id: "reasoning", value: "high" },
    ]);

    const reloadedRun = hydrated.runsByThreadKey[threadKey]?.[0];
    expect(reloadedRun?.id).toBe("run-persist");
    expect(reloadedRun?.attachments).toEqual([
      { type: "image", name: "photo.jpg" },
      { type: "file", name: "notes.pdf" },
    ]);
    expect(reloadedRun?.adoptedLaneId).toBe("run-persist-lane-1");
    expect(reloadedRun?.lanes[0]?.status).toBe("completed");
    expect(reloadedRun?.lanes[0]?.cachedReplyText).toBe("Persisted answer");
  });

  it("recovers safely from corrupted storage JSON", async () => {
    const storage = createMemoryStorage("{not-valid-json");
    const store = createCompareStore(storage);
    const hydrated = await store.hydrate();
    expect(hydrated).toEqual({ savedCombos: [], runsByThreadKey: {} });
  });
});
