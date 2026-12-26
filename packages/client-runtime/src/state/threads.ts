import type {
  EnvironmentId as EnvironmentIdType,
  ThreadId as ThreadIdType,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { connectionProjectionPhase } from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as Persistence from "../platform/persistence.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import { restoreCachedProjectionVisibility } from "./orchestrationV2Projection.ts";
import { provideAtomRuntime } from "./runtime.ts";
import {
  oldestHistorySeam,
  type ThreadHistoryGap,
  type ThreadHistoryMeta,
} from "./threadHistoryMerge.ts";
import { THREAD_SNAPSHOT_IDLE_TTL_MS } from "./threadRetention.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  type EnvironmentThreadStatus,
} from "./threadState.ts";

const DEFAULT_MAX_RETAINED_THREADS = 20;
const DEFAULT_MAX_RETAINED_ESTIMATED_BYTES = 16 * 1024 * 1024;

export interface EnvironmentThreadStateAtomOptions {
  readonly maxRetainedThreads?: number;
  readonly maxRetainedEstimatedBytes?: number;
}

export type PrefetchThreadSnapshotResult =
  | { readonly _tag: "already-warm" }
  | { readonly _tag: "warmed-from-cache" }
  | { readonly _tag: "prefetched" }
  | { readonly _tag: "skipped" };

function statusWithoutLiveData(
  data: Option.Option<OrchestrationV2ThreadProjection>,
): EnvironmentThreadStatus {
  return Option.isSome(data) ? "cached" : "empty";
}

function historyMetaFromSnapshot(snapshot: OrchestrationV2ThreadDetailSnapshot): ThreadHistoryMeta {
  const historyCursor = snapshot.historyCursor ?? null;
  const hasMoreHistory = snapshot.hasMoreHistory ?? false;
  const visible = snapshot.projection.visibleTurnItems;
  const topSeam = historyCursor === null ? undefined : oldestHistorySeam(visible);
  const prompt = visible[0];
  const gapSeam =
    snapshot.historyGapCursor === undefined ? undefined : oldestHistorySeam(visible.slice(1));
  const seamRunId = visible.find((row) => row.sourceItemId === gapSeam?.seamItemId)?.item.runId;
  const gap: ThreadHistoryGap | undefined =
    snapshot.historyGapCursor === undefined || prompt === undefined || gapSeam === undefined
      ? undefined
      : {
          ...gapSeam,
          afterOrdinal: prompt.item.ordinal,
          cursor: snapshot.historyGapCursor,
          ...(prompt.item.runId !== null && prompt.item.runId === seamRunId
            ? { runId: prompt.item.runId }
            : {}),
        };
  return {
    historyCursor,
    ...(topSeam === undefined ? {} : { topSeam }),
    hasMoreHistory,
    loading: false,
    error: null,
    expanded: false,
    latestLocalTurnOrdinal: snapshot.latestLocalTurnOrdinal ?? null,
    ...(gap === undefined ? {} : { gaps: [gap] }),
  };
}

function shouldPersistPrefetchedThread(
  thread: OrchestrationV2ThreadProjection,
  history: ThreadHistoryMeta,
): boolean {
  if (history.expanded) return false;
  return !thread.runs.some(
    (run) => run.status === "preparing" || run.status === "starting" || run.status === "running",
  );
}

function hasMissingPendingQuestionCard(projection: OrchestrationV2ThreadProjection): boolean {
  const pending = new Set(
    projection.runtimeRequests
      .filter((request) => request.kind === "user_input" && request.status === "pending")
      .map((request) => request.id),
  );
  if (pending.size === 0) return false;
  for (const item of projection.turnItems) {
    if (item.type === "user_input_request") pending.delete(item.requestId);
    if (pending.size === 0) return false;
  }
  return true;
}

function cachedThreadState(value: EnvironmentThreadState): EnvironmentThreadState {
  return {
    ...value,
    data: Option.map(value.data, restoreCachedProjectionVisibility),
    status:
      value.status === "deleted" || (value.status === "live" && Option.isSome(value.data))
        ? value.status
        : statusWithoutLiveData(value.data),
    error: Option.none(),
    history: { ...value.history, loading: false, error: null },
  };
}

interface ThreadWarmSnapshot {
  readonly state: EnvironmentThreadState;
  readonly sequence: number;
  readonly persisted: boolean;
  readonly acceptsBoundedSnapshots?: boolean;
}

interface ThreadWarmCacheEntry {
  snapshot: ThreadWarmSnapshot | undefined;
  owner: object | undefined;
  readonly onSnapshotUpdated?: () => void;
}

function estimateStringBytes(value: unknown): number {
  return typeof value === "string" ? value.length * 2 : 0;
}

function estimateTurnItemBytes(item: OrchestrationV2TurnItem): number {
  let bytes = 256 + estimateStringBytes(item.title);
  switch (item.type) {
    case "user_message":
    case "assistant_message":
    case "reasoning":
      if ("text" in item) bytes += estimateStringBytes(item.text);
      break;
    case "command_execution":
      if ("input" in item) bytes += estimateStringBytes(item.input);
      if ("output" in item) bytes += estimateStringBytes(item.output);
      break;
    case "system_notice":
    case "error":
    case "compaction":
    case "fork":
    case "handoff":
      if ("message" in item) bytes += estimateStringBytes(item.message);
      if ("summary" in item) bytes += estimateStringBytes(item.summary);
      if ("summaryText" in item) bytes += estimateStringBytes(item.summaryText);
      break;
    case "proposed_plan":
      if ("markdown" in item) bytes += estimateStringBytes(item.markdown);
      break;
    case "dynamic_tool":
      if ("input" in item) bytes += estimateStringBytes(item.input);
      if ("output" in item) bytes += estimateStringBytes(item.output);
      break;
    case "file_change":
      if ("files" in item && Array.isArray(item.files)) {
        bytes += item.files.length * 256;
      }
      break;
    default:
      break;
  }
  return bytes;
}

function estimateThreadProjectionBytes(projection: OrchestrationV2ThreadProjection): number {
  let bytes =
    2048 +
    estimateStringBytes(projection.thread.title) +
    projection.runs.length * 256 +
    projection.attempts.length * 192 +
    projection.nodes.length * 160 +
    projection.subagents.length * 256 +
    projection.runtimeRequests.length * 256 +
    projection.plans.length * 512 +
    projection.checkpoints.length * 192;
  for (const message of projection.messages) {
    bytes += 256 + estimateStringBytes(message.text);
  }
  for (const item of projection.turnItems) {
    bytes += estimateTurnItemBytes(item);
  }
  const threadId = projection.thread.id;
  for (const row of projection.visibleTurnItems) {
    bytes +=
      row.visibility === "local" || row.sourceThreadId === threadId
        ? 128
        : 128 + estimateTurnItemBytes(row.item);
  }
  return bytes;
}

function estimateThreadSnapshotBytes(snapshot: ThreadWarmSnapshot | undefined): number {
  if (snapshot === undefined || Option.isNone(snapshot.state.data)) return 0;
  return estimateThreadProjectionBytes(snapshot.state.data.value);
}

interface ThreadResumeLruRecord {
  readonly entry: ThreadWarmCacheEntry;
  bytes: number;
}

function createThreadResumeLru(maxThreads: number, maxBytes: number) {
  const entries = new Map<string, ThreadResumeLruRecord>();
  let totalBytes = 0;

  const evict = () => {
    if (entries.size <= maxThreads && totalBytes <= maxBytes) return;
    for (const [key, record] of entries) {
      if (entries.size <= maxThreads && totalBytes <= maxBytes) break;
      if (record.entry.owner !== undefined) continue;
      record.entry.snapshot = undefined;
      totalBytes -= record.bytes;
      entries.delete(key);
    }
  };

  return {
    get: (key: string) => entries.get(key),
    touch: (key: string, entry: ThreadWarmCacheEntry) => {
      const existing = entries.get(key);
      if (existing !== undefined) {
        totalBytes -= existing.bytes;
        entries.delete(key);
      }
      if (entry.snapshot !== undefined) {
        const bytes = estimateThreadSnapshotBytes(entry.snapshot);
        entries.set(key, { entry, bytes });
        totalBytes += bytes;
      }
      evict();
    },
    remove: (key: string, entry: ThreadWarmCacheEntry) => {
      const existing = entries.get(key);
      if (existing === undefined || existing.entry !== entry) return;
      totalBytes -= existing.bytes;
      entries.delete(key);
    },
    size: () => entries.size,
    totalBytes: () => totalBytes,
  };
}

function warmSnapshotUpdatedAt(snapshot: ThreadWarmSnapshot | undefined): string | null {
  if (snapshot === undefined || Option.isNone(snapshot.state.data)) return null;
  return DateTime.formatIso(snapshot.state.data.value.thread.updatedAt);
}

export function createEnvironmentThreadStateAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentThreads.EnvironmentThreads | R, E>,
  options?: EnvironmentThreadStateAtomOptions,
) {
  const maxRetainedThreads = options?.maxRetainedThreads ?? DEFAULT_MAX_RETAINED_THREADS;
  const maxRetainedEstimatedBytes =
    options?.maxRetainedEstimatedBytes ?? DEFAULT_MAX_RETAINED_ESTIMATED_BYTES;
  const lruByRegistry = new WeakMap<
    AtomRegistry.AtomRegistry,
    ReturnType<typeof createThreadResumeLru>
  >();
  const getLru = (registry: AtomRegistry.AtomRegistry) => {
    let lru = lruByRegistry.get(registry);
    if (lru === undefined) {
      lru = createThreadResumeLru(maxRetainedThreads, maxRetainedEstimatedBytes);
      lruByRegistry.set(registry, lru);
    }
    return lru;
  };

  // Cache definitions must outlive collectible live-atom definitions. The
  // registry retains these nodes without retaining environment or RPC scopes.
  const resumeFamily = Atom.family((key: string) =>
    Atom.make((get): ThreadWarmCacheEntry => {
      const lru = getLru(get.registry);
      const cache: ThreadWarmCacheEntry = {
        snapshot: undefined,
        owner: undefined,
        onSnapshotUpdated: () => lru.touch(key, cache),
      };
      get.addFinalizer(() => {
        lru.remove(key, cache);
      });
      return cache;
    }).pipe(
      Atom.setIdleTTL(THREAD_SNAPSHOT_IDLE_TTL_MS),
      Atom.withLabel(`environment-thread-resume:${key}`),
    ),
  );

  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    const resumeAtom = resumeFamily(key);
    return runtime
      .atom(
        (get) => {
          get.mount(resumeAtom);
          const resume = get.once(resumeAtom);
          const owner = {};
          resume.owner = owner;
          if (resume.snapshot !== undefined) resume.onSnapshotUpdated?.();
          const warmState =
            resume.snapshot === undefined ? undefined : cachedThreadState(resume.snapshot.state);
          const releaseOwner = () => {
            if (resume.owner === owner) {
              resume.owner = undefined;
              resume.onSnapshotUpdated?.();
            }
          };
          get.addFinalizer(releaseOwner);
          let sawNonEmpty = false;
          let droppingInitialEmpty = warmState !== undefined;
          const live = Stream.unwrap(
            Effect.map(EnvironmentThreads.EnvironmentThreads, (threads) => threads.changes(ref)),
          ).pipe(
            Stream.filter((next) => {
              const isEmpty =
                next.status === "empty" && Option.isNone(next.data) && Option.isNone(next.error);
              if (droppingInitialEmpty && isEmpty) return false;
              droppingInitialEmpty = false;
              return true;
            }),
            Stream.tap((next) =>
              Effect.sync(() => {
                if (resume.owner !== owner) return;
                const isEmpty =
                  next.status === "empty" && Option.isNone(next.data) && Option.isNone(next.error);
                if (isEmpty) {
                  if (sawNonEmpty) {
                    resume.snapshot = undefined;
                    resume.onSnapshotUpdated?.();
                  }
                  return;
                }
                sawNonEmpty = true;
                if (next.status === "deleted" || Option.isSome(next.data)) {
                  resume.snapshot = {
                    state: next,
                    sequence: next.sequence,
                    persisted: true,
                  };
                  resume.onSnapshotUpdated?.();
                }
              }),
            ),
            Stream.ensuring(Effect.sync(releaseOwner)),
          );
          return warmState === undefined ? live : Stream.concat(Stream.succeed(warmState), live);
        },
        { initialValue: EMPTY_ENVIRONMENT_THREAD_STATE },
      )
      .pipe(Atom.setIdleTTL(0), Atom.withLabel(`environment-thread-state:${key}`));
  });

  const getWarmThreadUpdatedAt = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentIdType,
    threadId: ThreadIdType,
  ): string | null => {
    const key = threadKey({ environmentId, threadId });
    return warmSnapshotUpdatedAt(getLru(registry).get(key)?.entry.snapshot);
  };

  const hasWarmThreadSnapshot = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentIdType,
    threadId: ThreadIdType,
  ): boolean => getWarmThreadUpdatedAt(registry, environmentId, threadId) !== null;

  const seedThreadResumeCache = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentIdType,
    threadId: ThreadIdType,
    snapshot: OrchestrationV2ThreadDetailSnapshot,
    seedOptions?: {
      readonly persisted?: boolean;
      readonly acceptsBoundedSnapshots?: boolean;
    },
  ): boolean => {
    if (hasMissingPendingQuestionCard(snapshot.projection)) return false;
    const key = threadKey({ environmentId, threadId });
    const lru = getLru(registry);
    const existingRecord = lru.get(key);
    if (existingRecord !== undefined) {
      if (existingRecord.entry.owner !== undefined) return false;
      const existing = existingRecord.entry.snapshot;
      if (existing !== undefined) {
        if (existing.state.status === "deleted" && snapshot.snapshotSequence <= existing.sequence) {
          return false;
        }
        if (Option.isSome(existing.state.data)) {
          if (snapshot.snapshotSequence < existing.sequence) return false;
          if (snapshot.snapshotSequence === existing.sequence) {
            const incomingUpdatedAt = DateTime.formatIso(snapshot.projection.thread.updatedAt);
            const existingUpdatedAt = DateTime.formatIso(
              existing.state.data.value.thread.updatedAt,
            );
            if (incomingUpdatedAt < existingUpdatedAt) return false;
          }
        }
      }
    }
    const resumeAtom = resumeFamily(key);
    const release = registry.mount(resumeAtom);
    try {
      const resume = registry.get(resumeAtom);
      if (resume.owner !== undefined) return false;
      const projection = restoreCachedProjectionVisibility(snapshot.projection);
      const history = historyMetaFromSnapshot(snapshot);
      resume.snapshot = {
        state: {
          data: Option.some(projection),
          status: "cached",
          error: Option.none(),
          history,
          sequence: snapshot.snapshotSequence,
        },
        sequence: snapshot.snapshotSequence,
        persisted: seedOptions?.persisted ?? true,
        acceptsBoundedSnapshots:
          seedOptions?.acceptsBoundedSnapshots ??
          (snapshot.hasMoreHistory !== undefined || snapshot.historyCursor !== undefined),
      };
      resume.onSnapshotUpdated?.();
      return true;
    } finally {
      release();
    }
  };

  const prefetchThreadSnapshot = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentIdType,
    threadId: ThreadIdType,
    prefetchOptions?: {
      readonly expectedUpdatedAt?: string | null;
      readonly allowNetwork?: boolean;
      readonly signal?: AbortSignal;
    },
  ): Promise<PrefetchThreadSnapshotResult> => {
    if (prefetchOptions?.signal?.aborted) {
      return Promise.resolve({ _tag: "skipped" });
    }
    const key = threadKey({ environmentId, threadId });
    const lru = getLru(registry);
    const existing = lru.get(key);
    if (existing !== undefined) {
      if (existing.entry.owner !== undefined) {
        return Promise.resolve({ _tag: "already-warm" });
      }
      const warmUpdatedAt = warmSnapshotUpdatedAt(existing.entry.snapshot);
      if (
        warmUpdatedAt !== null &&
        (prefetchOptions?.expectedUpdatedAt == null ||
          warmUpdatedAt >= prefetchOptions.expectedUpdatedAt)
      ) {
        lru.touch(key, existing.entry);
        return Promise.resolve({ _tag: "already-warm" });
      }
    }

    const effect = Effect.gen(function* () {
      const cacheOption = yield* Effect.serviceOption(Persistence.EnvironmentCacheStore);
      let warmedFromCache = false;
      if (Option.isSome(cacheOption)) {
        const cachedOption = yield* cacheOption.value
          .loadThread(environmentId, threadId)
          .pipe(Effect.orElseSucceed(() => Option.none<OrchestrationV2ThreadDetailSnapshot>()));
        if (Option.isSome(cachedOption)) {
          const cached = cachedOption.value;
          if (!hasMissingPendingQuestionCard(cached.projection)) {
            seedThreadResumeCache(registry, environmentId, threadId, cached, { persisted: true });
            warmedFromCache = true;
            const cachedUpdatedAt = DateTime.formatIso(cached.projection.thread.updatedAt);
            if (
              prefetchOptions?.expectedUpdatedAt == null ||
              cachedUpdatedAt >= prefetchOptions.expectedUpdatedAt
            ) {
              return { _tag: "warmed-from-cache" } satisfies PrefetchThreadSnapshotResult;
            }
          }
        }
      }

      if (prefetchOptions?.allowNetwork === false) {
        return warmedFromCache
          ? ({ _tag: "warmed-from-cache" } satisfies PrefetchThreadSnapshotResult)
          : ({ _tag: "skipped" } satisfies PrefetchThreadSnapshotResult);
      }

      if (lru.get(key)?.entry.owner !== undefined) {
        return { _tag: "already-warm" } satisfies PrefetchThreadSnapshotResult;
      }

      const envRegistryOption = yield* Effect.serviceOption(
        EnvironmentRegistry.EnvironmentRegistry,
      );
      const snapshotLoaderOption = yield* Effect.serviceOption(
        ThreadSnapshotLoader.ThreadSnapshotLoader,
      );
      if (Option.isNone(envRegistryOption) || Option.isNone(snapshotLoaderOption)) {
        return warmedFromCache
          ? ({ _tag: "warmed-from-cache" } satisfies PrefetchThreadSnapshotResult)
          : ({ _tag: "skipped" } satisfies PrefetchThreadSnapshotResult);
      }

      const envRegistry = envRegistryOption.value;
      const networkStatus = yield* SubscriptionRef.get(envRegistry.networkStatus);
      if (networkStatus !== "online") {
        return warmedFromCache
          ? ({ _tag: "warmed-from-cache" } satisfies PrefetchThreadSnapshotResult)
          : ({ _tag: "skipped" } satisfies PrefetchThreadSnapshotResult);
      }

      const historyGap = yield* ClientCapabilities.TimelineHistoryGaps;
      const snapshotLoader = snapshotLoaderOption.value;
      const loaded = yield* envRegistry
        .run(
          environmentId,
          Effect.gen(function* () {
            const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
            const connectionState = yield* SubscriptionRef.get(supervisor.state);
            if (connectionProjectionPhase(connectionState) !== "ready") return null;
            const sessionOption = yield* SubscriptionRef.get(supervisor.session);
            if (Option.isNone(sessionOption)) return null;
            const config = yield* Effect.option(sessionOption.value.initialConfig);
            if (!Option.exists(config, (value) => value.threadSnapshotPagination === true)) {
              return null;
            }
            const preparedOption = yield* SubscriptionRef.get(supervisor.prepared);
            if (Option.isNone(preparedOption)) return null;
            return yield* snapshotLoader.load(
              preparedOption.value,
              threadId,
              historyGap ? { historyGap: true } : undefined,
            );
          }),
        )
        .pipe(Effect.orElseSucceed(() => null));

      if (loaded === null || loaded._tag !== "present") {
        return warmedFromCache
          ? ({ _tag: "warmed-from-cache" } satisfies PrefetchThreadSnapshotResult)
          : ({ _tag: "skipped" } satisfies PrefetchThreadSnapshotResult);
      }

      const snapshot: OrchestrationV2ThreadDetailSnapshot = {
        ...loaded.snapshot,
        ...(loaded.history === undefined
          ? {}
          : {
              historyCursor: loaded.history.historyCursor,
              hasMoreHistory: loaded.history.hasMoreHistory,
              latestLocalTurnOrdinal: loaded.history.latestLocalTurnOrdinal ?? null,
              ...(loaded.history.historyGapCursor === undefined
                ? {}
                : { historyGapCursor: loaded.history.historyGapCursor }),
            }),
      };

      const seeded = seedThreadResumeCache(registry, environmentId, threadId, snapshot, {
        persisted: false,
        acceptsBoundedSnapshots: loaded.history !== undefined,
      });

      const history = historyMetaFromSnapshot(snapshot);
      if (Option.isSome(cacheOption) && shouldPersistPrefetchedThread(snapshot.projection, history)) {
        yield* cacheOption.value
          .saveThreadIfNewer(
            environmentId,
            snapshot,
            () => lru.get(key)?.entry.owner === undefined,
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                const current = lru.get(key)?.entry;
                if (
                  seeded &&
                  current !== undefined &&
                  current.owner === undefined &&
                  current.snapshot?.sequence === snapshot.snapshotSequence
                ) {
                  current.snapshot = { ...current.snapshot, persisted: true };
                }
              }),
            ),
            Effect.ignore,
          );
      }

      return { _tag: "prefetched" } satisfies PrefetchThreadSnapshotResult;
    }).pipe(provideAtomRuntime(registry, runtime));

    return Effect.runPromise(
      effect,
      prefetchOptions?.signal ? { signal: prefetchOptions.signal } : undefined,
    ).catch((): PrefetchThreadSnapshotResult => ({ _tag: "skipped" }));
  };

  return {
    stateAtom: (environmentId: EnvironmentIdType, threadId: ThreadIdType) =>
      family(threadKey({ environmentId, threadId })),
    seedThreadResumeCache,
    hasWarmThreadSnapshot,
    getWarmThreadUpdatedAt,
    prefetchThreadSnapshot,
  };
}

export { threadErrorText } from "./environmentThreads.ts";
export * as EnvironmentThreads from "./environmentThreads.ts";
export * as ThreadCommandQueue from "./threadCommandQueue.ts";
export * as ThreadShellUpdates from "./threadShellUpdates.ts";
export * from "./archivedThreads.ts";
export * from "./checkpointDiff.ts";
export * as BoundedThreadSnapshotLoader from "./boundedThreadSnapshotHttp.ts";
export * as ThreadHistoryController from "./threadHistoryController.ts";
export type { ThreadHistoryLoadEarlierResult } from "./threadHistoryController.ts";
export * from "./threadHistoryAutoLoad.ts";
export * from "./threadHistoryMerge.ts";
export * from "./threadSnapshotHttp.ts";
export * from "./composerPathSearch.ts";
export * from "./threadCommands.ts";
export * from "./threadFeedback.ts";
export * from "./threadDetail.ts";
export * from "./threadFamilies.ts";
export * from "./olderSettledThreads.ts";
export * from "./threadShell.ts";
export * from "./threadState.ts";
export * from "./threadTagFilter.ts";
export * from "./idleThreadPages.ts";
