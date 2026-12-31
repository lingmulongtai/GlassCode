import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isProviderDriverKind,
  ProviderInstanceId,
  type ProviderDriverKind,
} from "@t3tools/contracts/providerInstance";
import { DEFAULT_RUNTIME_MODE, type RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useEffect } from "react";

import { writeFileAtomically } from "../../lib/atomic-file";
import { appAtomRegistry } from "../../state/atom-registry";
import { buildDefaultComboName, compareModelKey } from "./compareLogic";
import {
  MAX_PARALLEL_COMPARE_MODELS,
  type CompareAttachmentMeta,
  type CompareLaneRecord,
  type CompareLaneStatus,
  type CompareModelEntry,
  type ParallelCompareRun,
  type SavedModelCombo,
} from "./compareMode.types";

export const COMPARE_STATE_STORAGE_FILE = "parallel-compare-state.json";
export const MAX_SAVED_COMPARE_COMBOS = 20;
export const MAX_COMPARE_RUNS_PER_THREAD = 15;

export interface ComparePersistedState {
  readonly savedCombos: ReadonlyArray<SavedModelCombo>;
  readonly runsByThreadKey: Readonly<Record<string, ReadonlyArray<ParallelCompareRun>>>;
}

export interface CompareStateStorage {
  readonly readJson: () => Promise<string | null>;
  readonly writeJson: (json: string) => Promise<void>;
}

export interface SaveCompareComboInput {
  readonly name?: string;
  readonly models: ReadonlyArray<CompareModelEntry>;
  readonly worktreeIsolated: boolean;
  readonly nowMs?: number;
}

const VALID_LANE_STATUSES: ReadonlySet<string> = new Set<CompareLaneStatus>([
  "launching",
  "running",
  "completed",
  "failed",
  "interrupted",
]);

const VALID_RUNTIME_MODES: ReadonlySet<string> = new Set<RuntimeMode>([
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
]);

const EMPTY_COMPARE_STATE: ComparePersistedState = {
  savedCombos: [],
  runsByThreadKey: {},
};

const EMPTY_COMPARE_RUNS: ReadonlyArray<ParallelCompareRun> = [];

let compareIdSequence = 0;

function generateCompareId(): string {
  compareIdSequence += 1;
  return `compare-${Date.now().toString(36)}-${compareIdSequence.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function parseModelOptions(value: unknown): ReadonlyArray<ProviderOptionSelection> | undefined {
  if (!Array.isArray(value)) return undefined;
  const parsed: ProviderOptionSelection[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.id !== "string") continue;
    const id = item.id.trim();
    if (id.length === 0) continue;
    if (typeof item.value === "string") {
      const trimmed = item.value.trim();
      if (trimmed.length > 0) parsed.push({ id, value: trimmed });
    } else if (typeof item.value === "boolean") {
      parsed.push({ id, value: item.value });
    }
  }
  return parsed.length > 0 ? parsed : undefined;
}

function parseModelSelection(value: unknown): ModelSelection | null {
  if (!isRecord(value)) return null;
  if (typeof value.instanceId !== "string" || typeof value.model !== "string") return null;
  const rawInstanceId = value.instanceId.trim();
  const model = value.model.trim();
  if (rawInstanceId.length === 0 || model.length === 0) return null;
  let instanceId: ProviderInstanceId;
  try {
    instanceId = ProviderInstanceId.make(rawInstanceId);
  } catch {
    return null;
  }
  const options = parseModelOptions(value.options);
  return options === undefined ? { instanceId, model } : { instanceId, model, options };
}

function parseProviderDriver(value: unknown): ProviderDriverKind | undefined {
  return typeof value === "string" && isProviderDriverKind(value) ? value : undefined;
}

function parseCompareModelEntry(value: unknown): CompareModelEntry | null {
  if (!isRecord(value)) return null;
  const selection = parseModelSelection(value.selection);
  if (selection === null) return null;
  if (typeof value.label !== "string" || typeof value.shortName !== "string") return null;
  const providerDriver = parseProviderDriver(value.providerDriver);
  const providerIconUrl =
    typeof value.providerIconUrl === "string" ? value.providerIconUrl : undefined;
  return {
    selection,
    label: value.label,
    shortName: value.shortName,
    ...(providerDriver === undefined ? {} : { providerDriver }),
    ...(providerIconUrl === undefined ? {} : { providerIconUrl }),
  };
}

function deduplicateModelEntries(
  models: ReadonlyArray<CompareModelEntry>,
): ReadonlyArray<CompareModelEntry> {
  const seen = new Set<string>();
  const ordered: CompareModelEntry[] = [];
  for (const entry of models) {
    const key = compareModelKey(entry.selection);
    if (seen.has(key) || ordered.length >= MAX_PARALLEL_COMPARE_MODELS) continue;
    seen.add(key);
    ordered.push(entry);
  }
  return ordered;
}

function sameModelKeySet(
  left: ReadonlyArray<CompareModelEntry>,
  right: ReadonlyArray<CompareModelEntry>,
): boolean {
  if (left.length !== right.length) return false;
  const leftKeys = new Set(left.map((entry) => compareModelKey(entry.selection)));
  if (leftKeys.size !== right.length) return false;
  return right.every((entry) => leftKeys.has(compareModelKey(entry.selection)));
}

function parseSavedModelCombo(value: unknown): SavedModelCombo | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || value.id.trim().length === 0) return null;
  if (typeof value.name !== "string" || !Array.isArray(value.models)) return null;
  const models: CompareModelEntry[] = [];
  for (const item of value.models) {
    const entry = parseCompareModelEntry(item);
    if (entry !== null) models.push(entry);
  }
  const deduped = deduplicateModelEntries(models);
  if (deduped.length === 0) return null;
  return {
    id: value.id,
    name: value.name.trim().length > 0 ? value.name : buildDefaultComboName(deduped),
    models: deduped,
    worktreeIsolated: value.worktreeIsolated === true,
    createdAtMs: finiteNumberOr(value.createdAtMs, 0),
  };
}

function parseCompareLaneRecord(value: unknown): CompareLaneRecord | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    value.id.trim().length === 0 ||
    typeof value.threadId !== "string" ||
    value.threadId.trim().length === 0 ||
    typeof value.label !== "string" ||
    typeof value.shortName !== "string"
  ) {
    return null;
  }
  const selection = parseModelSelection(value.selection);
  if (selection === null) return null;
  const status: CompareLaneStatus =
    typeof value.status === "string" && VALID_LANE_STATUSES.has(value.status)
      ? (value.status as CompareLaneStatus)
      : "failed";
  const providerDriver = parseProviderDriver(value.providerDriver);
  return {
    id: value.id,
    threadId: ThreadId.make(value.threadId),
    selection,
    label: value.label,
    shortName: value.shortName,
    ...(providerDriver === undefined ? {} : { providerDriver }),
    ...(typeof value.providerIconUrl === "string"
      ? { providerIconUrl: value.providerIconUrl }
      : {}),
    status,
    ...(typeof value.errorMessage === "string" ? { errorMessage: value.errorMessage } : {}),
    ...(typeof value.cachedReplyText === "string"
      ? { cachedReplyText: value.cachedReplyText }
      : {}),
    ...(typeof value.cachedTokens === "number" && Number.isFinite(value.cachedTokens)
      ? { cachedTokens: value.cachedTokens }
      : {}),
    ...(typeof value.cachedDurationMs === "number" && Number.isFinite(value.cachedDurationMs)
      ? { cachedDurationMs: value.cachedDurationMs }
      : {}),
    ...(typeof value.branch === "string" || value.branch === null ? { branch: value.branch } : {}),
    ...(typeof value.worktreePath === "string" || value.worktreePath === null
      ? { worktreePath: value.worktreePath }
      : {}),
  };
}

function parseCompareAttachments(value: unknown): ReadonlyArray<CompareAttachmentMeta> | undefined {
  if (!Array.isArray(value)) return undefined;
  const parsed: CompareAttachmentMeta[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if ((item.type !== "image" && item.type !== "file") || typeof item.name !== "string") continue;
    const name = item.name.trim();
    if (name.length === 0) continue;
    parsed.push({ type: item.type, name });
  }
  return parsed.length > 0 ? parsed : undefined;
}

function parseParallelCompareRun(value: unknown): ParallelCompareRun | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    value.id.trim().length === 0 ||
    typeof value.environmentId !== "string" ||
    value.environmentId.trim().length === 0 ||
    typeof value.projectId !== "string" ||
    value.projectId.trim().length === 0 ||
    typeof value.sourceThreadId !== "string" ||
    value.sourceThreadId.trim().length === 0 ||
    typeof value.prompt !== "string" ||
    !Array.isArray(value.lanes)
  ) {
    return null;
  }
  const lanes: CompareLaneRecord[] = [];
  for (const item of value.lanes) {
    const lane = parseCompareLaneRecord(item);
    if (lane !== null) lanes.push(lane);
  }
  const runtimeMode: RuntimeMode =
    typeof value.runtimeMode === "string" && VALID_RUNTIME_MODES.has(value.runtimeMode)
      ? (value.runtimeMode as RuntimeMode)
      : DEFAULT_RUNTIME_MODE;
  const attachments = parseCompareAttachments(value.attachments);
  return {
    id: value.id,
    environmentId: EnvironmentId.make(value.environmentId),
    projectId: ProjectId.make(value.projectId),
    sourceThreadId: ThreadId.make(value.sourceThreadId),
    prompt: value.prompt,
    ...(attachments === undefined ? {} : { attachments }),
    createdAtMs: finiteNumberOr(value.createdAtMs, 0),
    updatedAtMs: finiteNumberOr(value.updatedAtMs, 0),
    worktreeIsolated: value.worktreeIsolated === true,
    runtimeMode,
    lanes,
    ...(typeof value.adoptedLaneId === "string" || value.adoptedLaneId === null
      ? { adoptedLaneId: value.adoptedLaneId }
      : {}),
    ...(typeof value.dismissed === "boolean" ? { dismissed: value.dismissed } : {}),
  };
}

function sortAndTrimThreadRuns(
  runs: ReadonlyArray<ParallelCompareRun>,
): ReadonlyArray<ParallelCompareRun> {
  return [...runs]
    .sort((left, right) => {
      const byCreated = right.createdAtMs - left.createdAtMs;
      return byCreated !== 0 ? byCreated : right.updatedAtMs - left.updatedAtMs;
    })
    .slice(0, MAX_COMPARE_RUNS_PER_THREAD);
}

export function createEmptyComparePersistedState(): ComparePersistedState {
  return EMPTY_COMPARE_STATE;
}

export function parseComparePersistedStateJson(
  raw: string | null | undefined,
): ComparePersistedState {
  if (typeof raw !== "string" || raw.trim().length === 0) return EMPTY_COMPARE_STATE;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return EMPTY_COMPARE_STATE;
  }
  if (!isRecord(parsed)) return EMPTY_COMPARE_STATE;

  const savedCombos: SavedModelCombo[] = [];
  if (Array.isArray(parsed.savedCombos)) {
    for (const item of parsed.savedCombos) {
      const combo = parseSavedModelCombo(item);
      if (combo !== null && !savedCombos.some((existing) => existing.id === combo.id)) {
        savedCombos.push(combo);
      }
      if (savedCombos.length >= MAX_SAVED_COMPARE_COMBOS) break;
    }
  }

  const runsByThreadKey: Record<string, ReadonlyArray<ParallelCompareRun>> = {};
  if (isRecord(parsed.runsByThreadKey)) {
    for (const [threadKey, rawRuns] of Object.entries(parsed.runsByThreadKey)) {
      if (threadKey.trim().length === 0 || !Array.isArray(rawRuns)) continue;
      const runs: ParallelCompareRun[] = [];
      for (const item of rawRuns) {
        const run = parseParallelCompareRun(item);
        if (run !== null && !runs.some((existing) => existing.id === run.id)) {
          runs.push(run);
        }
      }
      if (runs.length > 0) {
        runsByThreadKey[threadKey] = sortAndTrimThreadRuns(runs);
      }
    }
  }

  return {
    savedCombos,
    runsByThreadKey,
  };
}

const fileSystemStorage: CompareStateStorage = {
  readJson: async () => {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, COMPARE_STATE_STORAGE_FILE);
    return file.exists ? file.text() : null;
  },
  writeJson: async (json) => {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, COMPARE_STATE_STORAGE_FILE);
    await writeFileAtomically(file, json);
  },
};

export function createCompareStore(
  storage: CompareStateStorage = fileSystemStorage,
  registry: AtomRegistry.AtomRegistry = AtomRegistry.make(),
) {
  const stateAtom = Atom.make<ComparePersistedState>(EMPTY_COMPARE_STATE).pipe(
    Atom.keepAlive,
    Atom.withLabel("mobile:parallel-compare-state"),
  );

  let loaded = false;
  let loadPromise: Promise<void> | null = null;
  let writeQueue: Promise<void> = Promise.resolve();
  let combosModifiedBeforeLoad = false;
  const deletedComboIdsBeforeLoad = new Set<string>();
  const modifiedThreadsBeforeLoad = new Set<string>();

  const loadFromDisk = async (): Promise<void> => {
    if (loaded) return;
    if (loadPromise === null) {
      const attempt = (async () => {
        const raw = await storage.readJson();
        const disk = parseComparePersistedStateJson(raw);
        registry.update(stateAtom, (current) => {
          const savedCombos = combosModifiedBeforeLoad
            ? [
                ...current.savedCombos,
                ...disk.savedCombos.filter(
                  (diskCombo) =>
                    !deletedComboIdsBeforeLoad.has(diskCombo.id) &&
                    !current.savedCombos.some(
                      (localCombo) =>
                        localCombo.id === diskCombo.id ||
                        sameModelKeySet(localCombo.models, diskCombo.models),
                    ),
                ),
              ].slice(0, MAX_SAVED_COMPARE_COMBOS)
            : disk.savedCombos;

          const runsByThreadKey: Record<string, ReadonlyArray<ParallelCompareRun>> = {
            ...disk.runsByThreadKey,
          };
          for (const threadKey of modifiedThreadsBeforeLoad) {
            const merged = new Map<string, ParallelCompareRun>();
            for (const run of disk.runsByThreadKey[threadKey] ?? EMPTY_COMPARE_RUNS) {
              merged.set(run.id, run);
            }
            for (const run of current.runsByThreadKey[threadKey] ?? EMPTY_COMPARE_RUNS) {
              merged.set(run.id, run);
            }
            runsByThreadKey[threadKey] = sortAndTrimThreadRuns([...merged.values()]);
          }

          return { savedCombos, runsByThreadKey };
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

  const hydrate = async (): Promise<ComparePersistedState> => {
    try {
      await loadFromDisk();
    } catch (error) {
      console.warn("[compare-store] failed to load persisted compare state", error);
    }
    return registry.get(stateAtom);
  };

  const enqueuePersist = (afterLoad?: () => void): Promise<void> => {
    const task = writeQueue.then(async () => {
      await loadFromDisk();
      afterLoad?.();
      await storage.writeJson(JSON.stringify(registry.get(stateAtom)));
    });
    writeQueue = task.catch((error) => {
      console.warn("[compare-store] failed to persist compare state", error);
    });
    return task;
  };

  const updateRunInThread = (
    threadKey: string,
    runId: string,
    updater: (run: ParallelCompareRun) => ParallelCompareRun,
  ): Promise<void> => {
    const apply = (): boolean => {
      let matched = false;
      registry.update(stateAtom, (current) => {
        const existingRuns = current.runsByThreadKey[threadKey];
        if (!existingRuns || !existingRuns.some((run) => run.id === runId)) {
          return current;
        }
        matched = true;
        return {
          ...current,
          runsByThreadKey: {
            ...current.runsByThreadKey,
            [threadKey]: existingRuns.map((run) => (run.id === runId ? updater(run) : run)),
          },
        };
      });
      return matched;
    };

    const appliedImmediately = apply();
    if (appliedImmediately && !loaded) {
      modifiedThreadsBeforeLoad.add(threadKey);
    }
    return enqueuePersist(appliedImmediately ? undefined : () => void apply());
  };

  return {
    stateAtom,
    hydrate,
    getState(): ComparePersistedState {
      return registry.get(stateAtom);
    },
    async saveCombo(input: SaveCompareComboInput): Promise<SavedModelCombo> {
      const models = deduplicateModelEntries(input.models);
      const nowMs = input.nowMs ?? Date.now();
      const trimmedName = input.name?.trim() ?? "";
      const name = trimmedName.length > 0 ? trimmedName : buildDefaultComboName(models);
      let savedCombo: SavedModelCombo | null = null;

      if (!loaded) {
        combosModifiedBeforeLoad = true;
      }

      registry.update(stateAtom, (current) => {
        const existing = current.savedCombos.find((combo) => sameModelKeySet(combo.models, models));
        const nextCombo: SavedModelCombo = {
          id: existing?.id ?? generateCompareId(),
          name,
          models,
          worktreeIsolated: input.worktreeIsolated,
          createdAtMs: nowMs,
        };
        savedCombo = nextCombo;
        const remaining = current.savedCombos.filter(
          (combo) => combo.id !== nextCombo.id && !sameModelKeySet(combo.models, models),
        );
        return {
          ...current,
          savedCombos: [nextCombo, ...remaining].slice(0, MAX_SAVED_COMPARE_COMBOS),
        };
      });

      await enqueuePersist();
      return (
        savedCombo ?? {
          id: generateCompareId(),
          name,
          models,
          worktreeIsolated: input.worktreeIsolated,
          createdAtMs: nowMs,
        }
      );
    },
    deleteCombo(comboId: string): Promise<void> {
      if (!loaded) {
        combosModifiedBeforeLoad = true;
        deletedComboIdsBeforeLoad.add(comboId);
      }
      registry.update(stateAtom, (current) => {
        const next = current.savedCombos.filter((combo) => combo.id !== comboId);
        if (next.length === current.savedCombos.length) return current;
        return {
          ...current,
          savedCombos: next,
        };
      });
      return enqueuePersist();
    },
    upsertRun(threadKey: string, run: ParallelCompareRun): Promise<void> {
      if (!loaded) {
        modifiedThreadsBeforeLoad.add(threadKey);
      }
      registry.update(stateAtom, (current) => {
        const existing = current.runsByThreadKey[threadKey] ?? EMPTY_COMPARE_RUNS;
        const withoutCurrent = existing.filter((entry) => entry.id !== run.id);
        return {
          ...current,
          runsByThreadKey: {
            ...current.runsByThreadKey,
            [threadKey]: sortAndTrimThreadRuns([run, ...withoutCurrent]),
          },
        };
      });
      return enqueuePersist();
    },
    updateLane(
      threadKey: string,
      runId: string,
      laneId: string,
      patch: Partial<CompareLaneRecord>,
      nowMs?: number,
    ): Promise<void> {
      const updatedAtMs = nowMs ?? Date.now();
      return updateRunInThread(threadKey, runId, (run) => {
        if (!run.lanes.some((lane) => lane.id === laneId)) return run;
        return {
          ...run,
          updatedAtMs,
          lanes: run.lanes.map((lane) => (lane.id === laneId ? { ...lane, ...patch } : lane)),
        };
      });
    },
    markAdopted(threadKey: string, runId: string, laneId: string, nowMs?: number): Promise<void> {
      const updatedAtMs = nowMs ?? Date.now();
      return updateRunInThread(threadKey, runId, (run) => ({
        ...run,
        adoptedLaneId: laneId,
        updatedAtMs,
      }));
    },
    dismissRun(threadKey: string, runId: string): Promise<void> {
      const updatedAtMs = Date.now();
      return updateRunInThread(threadKey, runId, (run) => ({
        ...run,
        dismissed: true,
        updatedAtMs,
      }));
    },
  } as const;
}

export const compareStore = createCompareStore(fileSystemStorage, appAtomRegistry);

export function useSavedModelCombos(): ReadonlyArray<SavedModelCombo> {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates persisted compare combos from disk once on mount
  useEffect(() => {
    void compareStore.hydrate();
  }, []);

  return useAtomValue(compareStore.stateAtom, (state) => state.savedCombos);
}

export function useThreadCompareRuns(threadKey: string | null): ReadonlyArray<ParallelCompareRun> {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates persisted compare runs from disk once on mount
  useEffect(() => {
    void compareStore.hydrate();
  }, []);

  const runs = useAtomValue(compareStore.stateAtom, (state) =>
    threadKey === null
      ? EMPTY_COMPARE_RUNS
      : (state.runsByThreadKey[threadKey] ?? EMPTY_COMPARE_RUNS),
  );
  return runs.some((run) => run.dismissed === true)
    ? runs.filter((run) => run.dismissed !== true)
    : runs;
}
