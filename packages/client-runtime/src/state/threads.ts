import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import {
  isOrchestrationV2WorkActive,
  ORCHESTRATION_V2_WS_METHODS,
  type EnvironmentId as EnvironmentIdType,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadDetailSnapshot,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
  type ThreadId as ThreadIdType,
} from "@t3tools/contracts";
import { boundedSnapshotProjection } from "@t3tools/shared/orchestrationV2BoundedSnapshot";
import { pendingBackgroundTurnItems } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Base64 from "effect/encoding/Base64";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient } from "effect/http";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { observeServerTime } from "../clock.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import { connectionProjectionPhase } from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as ConnectionWakeups from "../connection/wakeups.ts";
import * as Persistence from "../platform/persistence.ts";
import { runCachePersistence } from "./cachePersistence.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import {
  isAuthorizationFailure,
  request,
  subscribeDynamicWithInput,
  subscriptionRetryDelay,
} from "../rpc/client.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import {
  applyOrchestrationV2ProjectionEvent,
  restoreCachedProjectionVisibility,
} from "./orchestrationV2Projection.ts";
import { THREAD_SNAPSHOT_IDLE_TTL_MS } from "./threadRetention.ts";
import { followStreamInEnvironment, provideAtomRuntime } from "./runtime.ts";
import * as ThreadHistoryController from "./threadHistoryController.ts";
import { fetchEnvironmentThreadHistoryPage } from "./threadHistoryHttp.ts";
import {
  applyHistoryPageMeta,
  clearActiveHistoryLoading,
  EMPTY_THREAD_HISTORY_META,
  isActiveHistoryRequestCursor,
  mergeOlderHistoryIntoProjection,
  mergeOlderSubagentsIntoProjection,
  type ThreadHistoryMeta,
} from "./threadHistoryMerge.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";
import { makeThreadRequestsResolvedAnnouncer } from "./threadRequests.ts";
import {
  EMPTY_ENVIRONMENT_THREAD_STATE,
  type EnvironmentThreadState,
  type EnvironmentThreadStatus,
} from "./threadState.ts";

const THREAD_SUBSCRIPTION_RETRY_DELAY = "250 millis";
const PERSIST_TAIL_MAX_USER_TURNS = 10;
const PERSIST_TAIL_MAX_ITEMS = 75;
const PERSIST_TAIL_MAX_TURN_ITEMS = 500;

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

const THREAD_SYNC_ERROR = msg("Could not synchronize the thread.");
const HISTORY_LOAD_ERROR = msg("Could not load earlier activity.");
const WORK_HISTORY_CHANGED_ERROR = msg("Work history changed. Retry loading it.");
const THREAD_ERRORS: ReadonlySet<string> = new Set([
  THREAD_SYNC_ERROR,
  HISTORY_LOAD_ERROR,
  WORK_HISTORY_CHANGED_ERROR,
]);

/**
 * A thread or history error in the active language. Errors this module wrote translate;
 * messages from the server or another error stay as they are.
 * @public
 */
export function threadErrorText(error: string, resolve: MFunctionType = mFallback): string {
  return THREAD_ERRORS.has(error) ? resolve(error) : error;
}

function formatThreadError(cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : THREAD_SYNC_ERROR;
}

function formatHistoryError(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return HISTORY_LOAD_ERROR;
}

// Steers join a running turn; every other user message opens one. The timeline shows every
// notification as a response boundary, whether it opened its run or arrived mid-run.
function startsTurn(item: OrchestrationV2TurnItem): boolean {
  return (
    item.type === "notification" ||
    (item.type === "user_message" &&
      item.inputIntent !== "steer" &&
      item.inputIntent !== "promoted_queued_to_steer")
  );
}

function historyMetaFromCachedSnapshot(
  snapshot: OrchestrationV2ThreadDetailSnapshot,
): ThreadHistoryMeta {
  const historyCursor = snapshot.historyCursor ?? null;
  const hasMoreHistory = snapshot.hasMoreHistory ?? false;
  return {
    historyCursor,
    hasMoreHistory,
    loading: false,
    error: null,
    expanded: false,
    latestLocalTurnOrdinal: snapshot.latestLocalTurnOrdinal ?? null,
  };
}

interface UnexpandedHistoryBoundary {
  readonly anchorKey: string;
  readonly historyCursor: string | null;
  readonly hasMoreHistory: boolean;
}

function visibleRowKey(
  row: Pick<OrchestrationV2ProjectedTurnItem, "sourceThreadId" | "sourceItemId">,
): string {
  return `${row.sourceThreadId}\u0000${row.sourceItemId}`;
}

function unexpandedBoundaryFromWindow(
  projection: OrchestrationV2ThreadProjection,
  history: Pick<ThreadHistoryMeta, "historyCursor" | "hasMoreHistory">,
): UnexpandedHistoryBoundary | undefined {
  const first = projection.visibleTurnItems[0];
  if (first === undefined || (!history.hasMoreHistory && history.historyCursor === null)) {
    return undefined;
  }
  return {
    anchorKey: visibleRowKey(first),
    historyCursor: history.historyCursor,
    hasMoreHistory: history.hasMoreHistory,
  };
}

function isUserTurnStart(item: OrchestrationV2TurnItem): boolean {
  return (
    item.type === "user_message" &&
    item.createdBy === "user" &&
    (item.inputIntent === "turn_start" || item.inputIntent === "queued_turn")
  );
}

function computeBoundedTailStartIndex(
  rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): number {
  if (rows.length <= PERSIST_TAIL_MAX_ITEMS) return 0;
  const scanStart = Math.max(0, rows.length - PERSIST_TAIL_MAX_TURN_ITEMS);
  let hasUserTurn = false;
  for (let index = rows.length - 1; index >= scanStart; index -= 1) {
    if (isUserTurnStart(rows[index]!.item)) {
      hasUserTurn = true;
      break;
    }
  }
  if (!hasUserTurn) {
    return Math.max(0, rows.length - PERSIST_TAIL_MAX_ITEMS);
  }
  let userTurns = 0;
  let startIndex = rows.length;
  for (let index = rows.length - 1; index >= scanStart; index -= 1) {
    startIndex = index;
    if (isUserTurnStart(rows[index]!.item)) {
      userTurns += 1;
      if (userTurns >= PERSIST_TAIL_MAX_USER_TURNS) break;
    }
  }
  return startIndex;
}

function encodeTailHistoryCursor(
  snapshotSequence: number,
  row: OrchestrationV2ProjectedTurnItem,
): string {
  const payload = JSON.stringify({
    v: 1,
    seq: snapshotSequence,
    st: String(row.sourceThreadId),
    si: String(row.sourceItemId),
    p: row.position,
  });
  return Base64.encodeUnpadded(payload).replaceAll("+", "-").replaceAll("/", "_");
}

function trimProjectionToVisibleTail(
  projection: OrchestrationV2ThreadProjection,
  startIndex: number,
): OrchestrationV2ThreadProjection {
  const keptVisible = projection.visibleTurnItems
    .slice(startIndex)
    .map((row, position) => (row.position === position ? row : { ...row, position }));
  const threadId = projection.thread.id;
  const turnItemById = new Map<string, OrchestrationV2TurnItem>();
  for (const row of keptVisible) {
    if (row.visibility === "local" || row.sourceThreadId === threadId) {
      turnItemById.set(String(row.item.id), row.item);
    }
  }
  const pendingRequestIds = new Set(
    projection.runtimeRequests
      .filter((request) => request.status === "pending")
      .map((request) => String(request.id)),
  );
  const visibleRunIds = new Set(
    keptVisible.flatMap((row) => (row.item.runId === null ? [] : [row.item.runId])),
  );
  for (const item of projection.turnItems) {
    if (turnItemById.has(String(item.id))) continue;
    const retainPendingCard =
      (item.type === "user_input_request" || item.type === "approval_request") &&
      pendingRequestIds.has(String(item.requestId));
    const retainInterruptRequest =
      item.type === "run_interrupt_request" && item.runId !== null && visibleRunIds.has(item.runId);
    if (retainPendingCard || retainInterruptRequest) {
      turnItemById.set(String(item.id), item);
    }
  }
  const turnItems = [...turnItemById.values()];
  const keptMessageIds = new Set(
    turnItems.flatMap((item) =>
      item.type === "user_message" || item.type === "assistant_message"
        ? [String(item.messageId)]
        : [],
    ),
  );
  const messages = projection.messages.filter((message) => keptMessageIds.has(String(message.id)));
  return {
    ...projection,
    messages,
    turnItems,
    visibleTurnItems: keptVisible,
  };
}

function canPersistExpandedTail(
  projection: OrchestrationV2ThreadProjection,
  history: ThreadHistoryMeta,
  unexpandedBoundary?: UnexpandedHistoryBoundary,
): boolean {
  return (
    unexpandedBoundary !== undefined ||
    history.hasMoreHistory ||
    computeBoundedTailStartIndex(projection.visibleTurnItems) > 0
  );
}

function snapshotToPersist(
  snapshotSequence: number,
  projection: OrchestrationV2ThreadProjection,
  history: ThreadHistoryMeta,
  acceptsBoundedSnapshots: boolean,
  unexpandedBoundary?: UnexpandedHistoryBoundary,
): OrchestrationV2ThreadDetailSnapshot {
  if (history.expanded) {
    const boundedTailStart = computeBoundedTailStartIndex(projection.visibleTurnItems);
    const boundaryIndex =
      unexpandedBoundary === undefined
        ? -1
        : projection.visibleTurnItems.findIndex(
            (row) => visibleRowKey(row) === unexpandedBoundary.anchorKey,
          );
    if (boundedTailStart > 0 && (boundaryIndex <= 0 || boundedTailStart > boundaryIndex)) {
      const firstKept = projection.visibleTurnItems[boundedTailStart]!;
      return {
        snapshotSequence,
        projection: trimProjectionToVisibleTail(projection, boundedTailStart),
        historyCursor: encodeTailHistoryCursor(snapshotSequence, firstKept),
        hasMoreHistory: true,
        latestLocalTurnOrdinal: history.latestLocalTurnOrdinal,
      };
    }
    if (boundaryIndex > 0 && unexpandedBoundary !== undefined) {
      return {
        snapshotSequence,
        projection: trimProjectionToVisibleTail(projection, boundaryIndex),
        historyCursor: unexpandedBoundary.historyCursor,
        hasMoreHistory: true,
        latestLocalTurnOrdinal: history.latestLocalTurnOrdinal,
      };
    }
    const fallbackCursor = history.historyCursor ?? unexpandedBoundary?.historyCursor ?? null;
    const fallbackHasMore = history.hasMoreHistory || (unexpandedBoundary?.hasMoreHistory ?? false);
    if (acceptsBoundedSnapshots || fallbackHasMore || fallbackCursor !== null) {
      return {
        snapshotSequence,
        projection,
        historyCursor: fallbackCursor,
        hasMoreHistory: fallbackHasMore,
        latestLocalTurnOrdinal: history.latestLocalTurnOrdinal,
      };
    }
    return { snapshotSequence, projection };
  }
  // A complete bounded snapshot still proves paging support. Retain that evidence
  // so a thread that grows while closed can resume with a bounded fallback.
  if (acceptsBoundedSnapshots || history.hasMoreHistory || history.historyCursor !== null) {
    return {
      snapshotSequence,
      projection,
      historyCursor: history.historyCursor,
      hasMoreHistory: history.hasMoreHistory,
      latestLocalTurnOrdinal: history.latestLocalTurnOrdinal,
    };
  }
  return { snapshotSequence, projection };
}

function shouldPersistThread(
  thread: OrchestrationV2ThreadProjection,
  history: ThreadHistoryMeta,
  unexpandedBoundary?: UnexpandedHistoryBoundary,
): boolean {
  if (
    thread.runs.some(
      (run) => run.status === "preparing" || run.status === "starting" || run.status === "running",
    )
  ) {
    return false;
  }
  if (!history.expanded) {
    return true;
  }
  return canPersistExpandedTail(thread, history, unexpandedBoundary);
}

// Only still-active local copies take the server's item: events applied meanwhile win,
// and inherited rows belong to another thread.
function settleTurnItems(
  threadId: ThreadIdType,
  projection: OrchestrationV2ThreadProjection,
  settled: ReadonlyMap<string, OrchestrationV2TurnItem>,
): OrchestrationV2ThreadProjection {
  let changed = false;
  const settle = (item: OrchestrationV2TurnItem, id: string) => {
    const server = settled.get(id);
    if (server === undefined || !isOrchestrationV2WorkActive(item.status)) return item;
    changed = true;
    return server;
  };
  const turnItems = projection.turnItems.map((item) => settle(item, item.id));
  const visibleTurnItems = projection.visibleTurnItems.map((row) => {
    if (row.sourceThreadId !== threadId) return row;
    const item = settle(row.item, row.sourceItemId);
    return item === row.item ? row : { ...row, item };
  });
  return changed ? { ...projection, turnItems, visibleTurnItems } : projection;
}

interface ThreadResumeSnapshot {
  readonly state: EnvironmentThreadState;
  readonly sequence: number;
  readonly persisted: boolean;
  readonly acceptsBoundedSnapshots?: boolean;
  readonly unexpandedBoundary?: UnexpandedHistoryBoundary | undefined;
}

interface ThreadResumeCache {
  snapshot: ThreadResumeSnapshot | undefined;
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
      bytes += estimateStringBytes(item.text);
      break;
    case "command_execution":
      bytes += estimateStringBytes(item.input) + estimateStringBytes(item.output);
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

function estimateThreadSnapshotBytes(snapshot: ThreadResumeSnapshot | undefined): number {
  if (snapshot === undefined || Option.isNone(snapshot.state.data)) return 0;
  return estimateThreadProjectionBytes(snapshot.state.data.value);
}

function matchesThreadSnapshot(
  current: ThreadResumeSnapshot,
  projection: OrchestrationV2ThreadProjection | null,
  sequence: number,
  history: Pick<ThreadHistoryMeta, "historyCursor" | "hasMoreHistory" | "latestLocalTurnOrdinal">,
): boolean {
  if (current.sequence !== sequence || Option.getOrNull(current.state.data) !== projection)
    return false;
  const currentHistory = current.state.history;
  return (
    currentHistory.historyCursor === history.historyCursor &&
    currentHistory.hasMoreHistory === history.hasMoreHistory &&
    (!(history.hasMoreHistory || history.historyCursor !== null) ||
      currentHistory.latestLocalTurnOrdinal === history.latestLocalTurnOrdinal)
  );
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

export const makeEnvironmentThreadState = Effect.fn("EnvironmentThreadState.make")(function* (
  threadId: ThreadIdType,
  resumeCache?: ThreadResumeCache,
) {
  const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
  const cache = yield* Persistence.EnvironmentCacheStore;
  const snapshotLoader = yield* ThreadSnapshotLoader.ThreadSnapshotLoader;
  const historyController = yield* Effect.serviceOption(
    ThreadHistoryController.ThreadHistoryController,
  );
  const httpClient = yield* Effect.serviceOption(HttpClient.HttpClient);
  const dpopSigner = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const remoteAuthorization = yield* Effect.serviceOption(
    RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
  );
  const wakeups = yield* Effect.serviceOption(ConnectionWakeups.ConnectionWakeups);
  const environmentId = supervisor.target.environmentId;
  const candidate = resumeCache?.snapshot;
  const retained =
    candidate &&
    Option.isSome(candidate.state.data) &&
    hasMissingPendingQuestionCard(candidate.state.data.value)
      ? undefined
      : candidate;
  const owner = {};
  if (resumeCache) {
    resumeCache.owner = owner;
    // Registered before the persist finalizer so Effect's LIFO teardown clears ownership only after flush completes.
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (resumeCache.owner === owner) {
          resumeCache.owner = undefined;
          resumeCache.onSnapshotUpdated?.();
        }
      }),
    );
  }
  const loaded =
    retained === undefined
      ? yield* cache.loadThread(environmentId, threadId).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not load cached thread.").pipe(
              Effect.annotateLogs({
                environmentId,
                threadId,
                error: error.message,
              }),
              Effect.as(Option.none<OrchestrationV2ThreadDetailSnapshot>()),
            ),
          ),
        )
      : Option.none<OrchestrationV2ThreadDetailSnapshot>();
  // Old bounded caches can omit a pending question's card; replay alone cannot restore it.
  const cached = Option.filter(
    loaded,
    (snapshot) => !hasMissingPendingQuestionCard(snapshot.projection),
  );
  const cachedThread = Option.map(cached, (snapshot) =>
    restoreCachedProjectionVisibility(snapshot.projection),
  );
  // Seed the resume cursor from the cached snapshot so a warm cache can catch up
  // via `afterSequence` instead of re-downloading the full thread body.
  const initialSequence =
    retained?.sequence ??
    Option.match(cached, { onNone: () => 0, onSome: (snapshot) => snapshot.snapshotSequence });
  const initialState: EnvironmentThreadState = retained
    ? cachedThreadState(retained.state)
    : {
        data: cachedThread,
        status: statusWithoutLiveData(cachedThread),
        error: Option.none(),
        history: Option.match(cached, {
          onNone: () => EMPTY_THREAD_HISTORY_META,
          onSome: historyMetaFromCachedSnapshot,
        }),
        sequence: initialSequence,
      };
  const state = yield* SubscriptionRef.make(initialState);
  const canLoadHistory = Option.isSome(httpClient) && Option.isSome(historyController);
  const acceptsBoundedSocketSnapshots = yield* Ref.make(canLoadHistory);
  const lastSequence = yield* SubscriptionRef.make(initialSequence);
  let unexpandedBoundary: UnexpandedHistoryBoundary | undefined =
    retained?.unexpandedBoundary ??
    Option.match(cached, {
      onNone: () => undefined,
      onSome: (snapshot) =>
        unexpandedBoundaryFromWindow(snapshot.projection, historyMetaFromCachedSnapshot(snapshot)),
    });
  let committed: ThreadResumeSnapshot = {
    state: initialState,
    sequence: initialSequence,
    persisted: retained?.persisted ?? Option.isSome(cached),
    acceptsBoundedSnapshots: canLoadHistory,
    unexpandedBoundary,
  };
  if (resumeCache?.owner === owner) {
    resumeCache.snapshot = committed;
    resumeCache.onSnapshotUpdated?.();
  }
  const awaitingCompletion = yield* Ref.make(false);
  const applyLock = yield* Semaphore.make(1);
  // Save only completed data/cursor updates. A canceled scope must not cache
  // a cursor whose event has not reached the data yet.
  const announceRequests = makeThreadRequestsResolvedAnnouncer(environmentId, threadId);
  const remember = Effect.gen(function* () {
    const current = yield* SubscriptionRef.get(state);
    const sequence = yield* SubscriptionRef.get(lastSequence);
    // Only a synchronized projection from the scope that owns the thread is
    // authoritative: a cached one can predate a request the user already has
    // drafts for, and a superseded scope can lag its successor.
    const owns = resumeCache === undefined || resumeCache.owner === owner;
    if (owns && current.status === "deleted") announceRequests([]);
    else if (owns && current.status === "live" && Option.isSome(current.data))
      announceRequests(current.data.value.runtimeRequests);
    committed = {
      state: current,
      sequence,
      acceptsBoundedSnapshots: yield* Ref.get(acceptsBoundedSocketSnapshots),
      unexpandedBoundary,
      persisted:
        committed.persisted &&
        matchesThreadSnapshot(committed, Option.getOrNull(current.data), sequence, current.history),
    };
    if (resumeCache?.owner === owner) {
      resumeCache.snapshot = committed;
      resumeCache.onSnapshotUpdated?.();
    }
  });
  const persistence = yield* Queue.sliding<OrchestrationV2ThreadDetailSnapshot>(1);
  const persistedSourceBySnapshot = new WeakMap<
    OrchestrationV2ThreadDetailSnapshot,
    OrchestrationV2ThreadProjection
  >();
  let queuedSnapshot = Option.getOrUndefined(cached);
  let savedSnapshot = queuedSnapshot;
  let savedSourceProjection: OrchestrationV2ThreadProjection | undefined =
    queuedSnapshot?.projection;
  const queuePersist = (
    snapshot: OrchestrationV2ThreadDetailSnapshot,
    sourceProjection: OrchestrationV2ThreadProjection = snapshot.projection,
  ) =>
    Effect.suspend(() => {
      persistedSourceBySnapshot.set(snapshot, sourceProjection);
      queuedSnapshot = snapshot;
      return Queue.offer(persistence, snapshot);
    });

  const persist = Effect.fn("EnvironmentThreadState.persist")(function* (
    snapshot: OrchestrationV2ThreadDetailSnapshot,
  ) {
    if (resumeCache !== undefined && resumeCache.owner !== owner) return;
    if (committed.state.status === "deleted") return;
    if (
      committed.persisted &&
      matchesThreadSnapshot(
        committed,
        snapshot.projection,
        snapshot.snapshotSequence,
        historyMetaFromCachedSnapshot(snapshot),
      )
    )
      return;
    yield* cache.saveThread(environmentId, snapshot).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          savedSnapshot = snapshot;
          savedSourceProjection = persistedSourceBySnapshot.get(snapshot) ?? snapshot.projection;
          if (
            !matchesThreadSnapshot(
              committed,
              snapshot.projection,
              snapshot.snapshotSequence,
              historyMetaFromCachedSnapshot(snapshot),
            )
          )
            return;
          committed = { ...committed, persisted: true };
          if (resumeCache?.owner === owner) {
            resumeCache.snapshot = committed;
            resumeCache.onSnapshotUpdated?.();
          }
        }),
      ),
      Effect.catch((error) =>
        Effect.logWarning("Could not persist the thread cache.").pipe(
          Effect.annotateLogs({
            environmentId,
            threadId,
            error: error.message,
          }),
        ),
      ),
    );
  });

  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      const { state: current, sequence: snapshotSequence } = committed;
      return Option.match(current.data, {
        onNone: () => Effect.void,
        onSome: (projection) => {
          if (
            !current.history.expanded ||
            canPersistExpandedTail(projection, current.history, committed.unexpandedBoundary)
          ) {
            if (
              savedSnapshot !== undefined &&
              savedSourceProjection === projection &&
              savedSnapshot.snapshotSequence === snapshotSequence
            ) {
              return Effect.void;
            }
            const nextSnapshot = snapshotToPersist(
              snapshotSequence,
              projection,
              current.history,
              committed.acceptsBoundedSnapshots === true,
              committed.unexpandedBoundary,
            );
            persistedSourceBySnapshot.set(nextSnapshot, projection);
            return persist(nextSnapshot);
          }
          // The consumer may still be waiting out its delay; a resumed expanded cache without a
          // boundary queues only cache repairs, which must survive leaving the thread.
          return queuedSnapshot !== undefined && queuedSnapshot !== savedSnapshot
            ? persist(queuedSnapshot)
            : Effect.void;
        },
      });
    }),
  );

  yield* runCachePersistence(persistence, persist).pipe(Effect.forkScoped);

  const setConnecting = SubscriptionRef.update(state, (current) =>
    current.status === "deleted" || Option.isSome(current.error)
      ? current
      : {
          ...current,
          status: "synchronizing" as const,
          error: Option.none(),
        },
  );
  const setReady = SubscriptionRef.update(state, (current) =>
    current.status === "live" || current.status === "deleted" || Option.isSome(current.error)
      ? current
      : {
          ...current,
          status: "synchronizing" as const,
          error: Option.none(),
        },
  );
  const setDisconnected = Effect.gen(function* () {
    yield* Ref.set(awaitingCompletion, false);
    yield* SubscriptionRef.update(state, (current) => ({
      ...current,
      status: current.status === "deleted" ? current.status : statusWithoutLiveData(current.data),
    }));
  });
  const setStreamError = (message: string) =>
    Ref.set(awaitingCompletion, false).pipe(
      Effect.andThen(
        SubscriptionRef.update(state, (current) => ({
          ...current,
          status:
            current.status === "deleted" ? current.status : statusWithoutLiveData(current.data),
          error: Option.some(message),
        })),
      ),
    );

  const setThread = Effect.fn("EnvironmentThreadState.setThread")(function* (
    thread: OrchestrationV2ThreadProjection,
    options?: {
      readonly resetHistory?: boolean;
      readonly history?: ThreadHistoryMeta;
    },
  ) {
    const waiting = yield* Ref.get(awaitingCompletion);
    const sequence = yield* SubscriptionRef.get(lastSequence);
    // Atomic with concurrent history meta updates: never get-then-set the whole
    // state when only the projection changes. Bounded installs pass history so
    // projection + cursor persist together in one enqueue.
    const next = yield* SubscriptionRef.updateAndGet(state, (previous) => {
      const history =
        options?.history !== undefined
          ? options.history
          : options?.resetHistory === true
            ? EMPTY_THREAD_HISTORY_META
            : previous.history;
      return {
        ...previous,
        data: Option.some(thread),
        status: Option.isSome(previous.error)
          ? ("cached" as const)
          : waiting
            ? ("synchronizing" as const)
            : ("live" as const),
        error: previous.error,
        history,
        sequence,
      };
    });
    if (
      options?.resetHistory === true ||
      (options?.history !== undefined && !options.history.expanded)
    ) {
      unexpandedBoundary = unexpandedBoundaryFromWindow(thread, next.history);
    }
    // Active projections can update many times per second and retain large tool
    // payloads. Persist once the run settles so cache encoding stays off the
    // streaming path. Progressive meta rides along when the window is incomplete.
    if (shouldPersistThread(thread, next.history, unexpandedBoundary)) {
      const snapshotSequence = yield* SubscriptionRef.get(lastSequence);
      yield* queuePersist(
        snapshotToPersist(
          snapshotSequence,
          thread,
          next.history,
          yield* Ref.get(acceptsBoundedSocketSnapshots),
          unexpandedBoundary,
        ),
        thread,
      );
    }
  });

  const patchHistoryMeta = (patch: (history: ThreadHistoryMeta) => ThreadHistoryMeta) =>
    SubscriptionRef.update(state, (current) => ({
      ...current,
      history: patch(current.history),
    }));

  // A 404 can arrive before the thread exists, so a miss asks HTTP again while mounted.
  let httpMisses = 0;
  const setDeleted = Effect.fn("EnvironmentThreadState.setDeleted")(function* () {
    yield* Ref.set(awaitingCompletion, false);
    yield* SubscriptionRef.set(state, {
      data: Option.none(),
      status: "deleted",
      error: Option.none(),
      history: EMPTY_THREAD_HISTORY_META,
      sequence: yield* SubscriptionRef.get(lastSequence),
    });
    yield* remember;
    if (resumeCache !== undefined && resumeCache.owner !== owner) return;
    yield* cache.removeThread(environmentId, threadId).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not remove the cached thread.").pipe(
          Effect.annotateLogs({
            environmentId,
            threadId,
            error: error.message,
          }),
        ),
      ),
    );
  });

  type EventItem = Extract<OrchestrationV2ThreadStreamItem, { kind: "event" }>;
  type SequencedItem = Extract<
    OrchestrationV2ThreadStreamItem,
    { kind: "event" | "unknown-event" }
  >;
  // Per-batch streaming spans add trace volume without a useful timing boundary.
  const applyEventsLocked = Effect.fnUntraced(function* (
    items: ReadonlyArray<SequencedItem>,
    // Replayed catch-up events may predate a backward host clock correction.
    live: boolean,
  ) {
    const appliedSequence = yield* SubscriptionRef.get(lastSequence);
    let sequence = appliedSequence;
    const fresh: EventItem[] = [];
    for (const item of items) {
      if (item.sequence <= sequence) continue;
      sequence = item.sequence;
      if (item.kind === "event") {
        fresh.push(item);
        continue;
      }
      yield* Effect.logDebug("Skipped a thread event type this client does not know.").pipe(
        Effect.annotateLogs({
          environmentId,
          threadId,
          eventType: item.eventType.slice(0, 64),
          sequence: item.sequence,
        }),
      );
    }
    if (sequence === appliedSequence) return;
    yield* SubscriptionRef.set(lastSequence, sequence);
    if (fresh.length === 0) return;

    if (live) {
      const receivedAtMs = yield* Clock.currentTimeMillis;
      for (const item of fresh) {
        observeServerTime(
          environmentId,
          DateTime.toEpochMillis(item.event.occurredAt),
          receivedAtMs,
        );
      }
    }

    const waiting = yield* Ref.get(awaitingCompletion);
    // Apply against the latest projection/history in one update so a concurrent
    // loadEarlier merge (or history-meta patch) cannot be clobbered by a stale
    // get-then-set rebuild.
    type EventApplyResult =
      | { readonly _tag: "noop" }
      | { readonly _tag: "delete" }
      | {
          readonly _tag: "applied";
          readonly projection: OrchestrationV2ThreadProjection;
          readonly history: ThreadHistoryMeta;
        };

    const applyEvent = (
      current: EnvironmentThreadState,
      item: EventItem,
    ): readonly [EventApplyResult, EnvironmentThreadState] => {
      if (current.status === "deleted") {
        return [{ _tag: "noop" }, current];
      }
      if (Option.isNone(current.data)) {
        return [
          item.event.type === "thread.deleted" ? { _tag: "delete" } : { _tag: "noop" },
          current,
        ];
      }
      if (item.event.type === "thread.deleted") {
        return [{ _tag: "delete" }, current];
      }

      // Incomplete progressive windows only (hasMore or open cursor). Do not
      // use expanded: it remains true after the last page as a cache marker.
      const partial =
        current.history.hasMoreHistory || current.history.historyCursor !== null
          ? {
              partialTimeline: true as const,
              latestLocalTurnOrdinal: current.history.latestLocalTurnOrdinal,
            }
          : undefined;
      const next = applyOrchestrationV2ProjectionEvent(current.data.value, item.event, partial);
      if (next === null || next === current.data.value) {
        return [{ _tag: "noop" }, current];
      }

      let history = current.history;
      if (partial !== undefined && item.event.type === "turn-item.updated") {
        const ordinal = item.event.payload.ordinal;
        const watermark = history.latestLocalTurnOrdinal;
        if (watermark === null || ordinal > watermark) {
          history = { ...history, latestLocalTurnOrdinal: ordinal };
        }
      }

      const updated: EnvironmentThreadState = {
        ...current,
        data: Option.some(next),
        status: waiting ? "synchronizing" : "live",
        error: Option.none(),
        history,
      };
      return [{ _tag: "applied", projection: next, history: updated.history }, updated];
    };

    const result = yield* SubscriptionRef.modify(
      state,
      (current): readonly [EventApplyResult, EnvironmentThreadState] => {
        let result: EventApplyResult = { _tag: "noop" };
        for (const item of fresh) {
          const [applied, next] = applyEvent(current, item);
          current = next;
          if (applied._tag !== "noop") result = applied;
          if (applied._tag === "delete") break;
        }
        // A batch that changed nothing keeps its state object, so readers do not re-render.
        return [result, result._tag === "noop" ? current : { ...current, sequence }];
      },
    );

    if (result._tag === "delete") {
      httpMisses = 0;
      yield* setDeleted();
      return;
    }
    if (
      result._tag === "applied" &&
      shouldPersistThread(result.projection, result.history, unexpandedBoundary)
    ) {
      const snapshotSequence = yield* SubscriptionRef.get(lastSequence);
      yield* queuePersist(
        snapshotToPersist(
          snapshotSequence,
          result.projection,
          result.history,
          yield* Ref.get(acceptsBoundedSocketSnapshots),
          unexpandedBoundary,
        ),
        result.projection,
      );
    }
  });

  const applyItemLocked = Effect.fn("EnvironmentThreadState.applyItemLocked")(function* (
    item: OrchestrationV2ThreadStreamItem,
  ) {
    if (item.kind === "synchronized") {
      yield* Ref.set(awaitingCompletion, false);
      yield* SubscriptionRef.updateSome(state, (current) =>
        Option.isSome(current.data) &&
        current.status !== "deleted" &&
        current.status !== "live" &&
        Option.isNone(current.error)
          ? Option.some({ ...current, status: "live" as const })
          : Option.none(),
      );
      return;
    }

    if (item.kind === "snapshot") {
      yield* Ref.set(forceSnapshot, false);
      yield* SubscriptionRef.set(lastSequence, item.snapshotSequence);
      const hasProgressiveHistory =
        item.historyCursor !== undefined ||
        item.hasMoreHistory !== undefined ||
        item.latestLocalTurnOrdinal !== undefined;
      yield* setThread(
        boundedSnapshotProjection(item),
        hasProgressiveHistory
          ? {
              history: {
                historyCursor: item.historyCursor ?? null,
                hasMoreHistory: item.hasMoreHistory ?? false,
                loading: false,
                error: null,
                expanded: false,
                latestLocalTurnOrdinal: item.latestLocalTurnOrdinal ?? null,
              },
            }
          : { resetHistory: true },
      );
      return;
    }

    yield* applyEventsLocked([item], false);
  });

  // Items held until the completion marker apply together, so a replay-only resume renders once.
  // A new attempt drops the previous attempt's held and late items (unapplied, so its cursor
  // replays them). Both run under applyLock: each batch lands wholly before or after an attempt.
  let attempt: unknown;
  let catchUp: OrchestrationV2ThreadStreamItem[] = [];
  const startAttempt = applyLock.withPermits(1)(
    Effect.sync(() => {
      attempt = undefined;
      catchUp = [];
    }),
  );
  // Keep this per-batch streaming path untraced for the same reason as applyEventsLocked.
  const receiveItems = Effect.fnUntraced(function* (
    received: ReadonlyArray<readonly [input: unknown, item: OrchestrationV2ThreadStreamItem]>,
  ) {
    yield* applyLock.withPermits(1)(
      Effect.gen(function* () {
        let completes = false;
        for (const [input, item] of received) {
          if (input !== attempt) continue;
          catchUp.push(item);
          if (item.kind === "synchronized") completes = true;
        }
        if (catchUp.length === 0) return;
        if (!completes && (yield* Ref.get(awaitingCompletion))) {
          // A warm resume keeps its "live" status until it learns it is behind.
          yield* SubscriptionRef.updateSome(state, (current) =>
            current.status === "live"
              ? Option.some({ ...current, status: "synchronizing" as const })
              : Option.none(),
          );
          return;
        }
        const items = catchUp;
        catchUp = [];
        let live = !(yield* Ref.get(awaitingCompletion));
        let events: SequencedItem[] = [];
        for (const item of items) {
          if (
            item.kind === "unknown-event" ||
            (item.kind === "event" && item.event.type !== "thread.deleted")
          ) {
            events.push(item);
            continue;
          }
          // Clearing the flag first lets the events before the marker publish
          // "live", so a catch-up ending in the marker is one state change.
          if (item.kind === "synchronized") yield* Ref.set(awaitingCompletion, false);
          yield* applyEventsLocked(events, live);
          events = [];
          yield* applyItemLocked(item);
          if (item.kind === "synchronized") live = true;
        }
        yield* applyEventsLocked(events, live);
        yield* remember;
      }),
    );
  });

  const loadEarlier = Effect.fn("EnvironmentThreadState.loadEarlier")(function* (
    throughEntryId?: string,
    workAnchorId?: string,
  ): Effect.fn.Return<ThreadHistoryController.ThreadHistoryLoadEarlierResult> {
    const workCursor = (latest: EnvironmentThreadState) =>
      Option.getOrNull(latest.data)?.visibleTurnItems.find(
        (row) => row.sourceItemId === workAnchorId,
      )?.item.deferredWork?.cursor ?? null;
    const current = yield* SubscriptionRef.get(state);
    const initialCursor =
      workAnchorId === undefined ? current.history.historyCursor : workCursor(current);
    if (
      current.status === "deleted" ||
      Option.isNone(current.data) ||
      initialCursor === null ||
      (workAnchorId === undefined && !current.history.hasMoreHistory)
    )
      return { _tag: "noop" };
    if (workAnchorId === undefined && current.history.loading) return { _tag: "busy" };
    let requestCursor = initialCursor;
    const isCurrent = (latest: EnvironmentThreadState) =>
      workAnchorId === undefined
        ? isActiveHistoryRequestCursor(requestCursor, latest.history)
        : workCursor(latest) === requestCursor;
    const staleResult = (
      latest: EnvironmentThreadState,
    ): ThreadHistoryController.ThreadHistoryLoadEarlierResult =>
      workAnchorId !== undefined && workCursor(latest) !== null
        ? { _tag: "error", message: WORK_HISTORY_CHANGED_ERROR }
        : { _tag: "noop" };
    if (workAnchorId === undefined)
      yield* patchHistoryMeta((history) =>
        isActiveHistoryRequestCursor(requestCursor, history)
          ? { ...history, loading: true, error: null }
          : history,
      );
    const failLoad = (message: string) =>
      SubscriptionRef.modify(
        state,
        (
          latest,
        ): readonly [
          ThreadHistoryController.ThreadHistoryLoadEarlierResult,
          EnvironmentThreadState,
        ] =>
          isCurrent(latest)
            ? [
                { _tag: "error", message },
                {
                  ...latest,
                  history:
                    workAnchorId === undefined
                      ? { ...latest.history, loading: false, error: message }
                      : latest.history,
                },
              ]
            : [staleResult(latest), latest],
      );

    const runLoad = Effect.gen(function* () {
      while (true) {
        const preparedOption = yield* SubscriptionRef.get(supervisor.prepared);
        if (Option.isNone(preparedOption) || Option.isNone(httpClient))
          return yield* failLoad("Environment is not connected.");
        const views =
          workAnchorId !== undefined
            ? ["work" as const]
            : throughEntryId === undefined
              ? [undefined]
              : ["conversation" as const, undefined];
        let nextCursor: string | null = null;
        for (const view of views) {
          const pageResult = yield* fetchEnvironmentThreadHistoryPage({
            prepared: preparedOption.value,
            threadId,
            cursor: requestCursor,
            throughEntryId: workAnchorId ?? throughEntryId,
            view,
            signer: dpopSigner,
            remoteAuthorization,
          }).pipe(Effect.provideService(HttpClient.HttpClient, httpClient.value), Effect.result);
          if (Result.isFailure(pageResult))
            return yield* failLoad(formatHistoryError(pageResult.failure));
          const page = pageResult.success;
          const complete = view !== "conversation";
          const keepPaging =
            complete &&
            (workAnchorId !== undefined
              ? page.nextCursor !== null
              : throughEntryId === undefined &&
                page.hasMoreHistory &&
                !page.items.some(({ item }) => startsTurn(item)));
          if (keepPaging && (page.nextCursor === null || page.nextCursor === requestCursor))
            return yield* failLoad(
              workAnchorId === undefined
                ? "History did not advance."
                : "Work history did not advance.",
            );
          const waiting = yield* Ref.get(awaitingCompletion);
          const result = yield* applyLock.withPermits(1)(
            SubscriptionRef.modify(
              state,
              (
                latest,
              ): readonly [
                ThreadHistoryController.ThreadHistoryLoadEarlierResult,
                EnvironmentThreadState,
              ] => {
                if (!isCurrent(latest)) return [staleResult(latest), latest];
                if (Option.isNone(latest.data) || latest.status === "deleted")
                  return [{ _tag: "noop" }, { ...latest, history: EMPTY_THREAD_HISTORY_META }];
                if (
                  workAnchorId === undefined &&
                  !latest.history.expanded &&
                  unexpandedBoundary === undefined
                ) {
                  unexpandedBoundary = unexpandedBoundaryFromWindow(
                    latest.data.value,
                    latest.history,
                  );
                }
                return [
                  { _tag: "loaded" },
                  {
                    ...latest,
                    data: Option.some(
                      mergeOlderSubagentsIntoProjection(
                        mergeOlderHistoryIntoProjection(
                          latest.data.value,
                          page.items,
                          workAnchorId === undefined
                            ? undefined
                            : { anchorId: workAnchorId, nextCursor: page.nextCursor },
                        ),
                        page.subagents,
                      ),
                    ),
                    status:
                      workAnchorId === undefined && complete && waiting
                        ? "synchronizing"
                        : latest.status,
                    history:
                      workAnchorId === undefined && complete
                        ? { ...applyHistoryPageMeta(latest.history, page), loading: keepPaging }
                        : { ...latest.history, expanded: true },
                  },
                ];
              },
            ),
          );
          if (result._tag !== "loaded") return result;
          if (complete) yield* applyLock.withPermits(1)(remember);
          nextCursor = keepPaging ? page.nextCursor : null;
        }
        if (nextCursor === null) return { _tag: "loaded" } as const;
        requestCursor = nextCursor;
      }
    });
    return yield* runLoad.pipe(
      Effect.onInterrupt(() =>
        SubscriptionRef.update(state, (latest) => ({
          ...latest,
          history: clearActiveHistoryLoading(requestCursor, latest.history),
        })),
      ),
    );
  });

  // A cached item can stay running after the server finished it, and no event will ever
  // name it again: it can sit outside every bounded window, and a repeated Stop records
  // nothing new. Stop asks the server about each pending item instead of
  // inferring status from what a snapshot omits, and settles only those items.
  const reconcilePendingWork = Effect.fn("EnvironmentThreadState.reconcilePendingWork")(
    function* () {
      const current = yield* SubscriptionRef.get(state);
      if (current.status === "deleted" || Option.isNone(current.data)) return;
      const pending = pendingBackgroundTurnItems(current.data.value);
      if (pending.length === 0) return;
      const queried = new Set<string>(pending.map((item) => item.id));
      const fetched = yield* Effect.forEach(
        pending,
        (item) =>
          request(ORCHESTRATION_V2_WS_METHODS.getTurnItem, { threadId, itemId: item.id }).pipe(
            Effect.timeout("10 seconds"),
            Effect.map((result) => result.item),
            Effect.orElseSucceed(() => null),
          ),
        { concurrency: 4 },
      );
      const settled = new Map(
        fetched.flatMap((item) =>
          item === null || isOrchestrationV2WorkActive(item.status) ? [] : [[item.id, item]],
        ),
      );
      yield* applyLock.withPermits(1)(
        Effect.gen(function* () {
          const latest = yield* SubscriptionRef.get(state);
          if (latest.status === "deleted" || Option.isNone(latest.data)) return;
          const thread = settleTurnItems(threadId, latest.data.value, settled);
          if (thread !== latest.data.value) {
            yield* setThread(thread);
            yield* remember;
          }
          // A resumed expanded cache without a boundary cannot synthesize a tail cursor;
          // repair the snapshot last handed to the cache instead, keeping its window and cursor.
          if (shouldPersistThread(thread, latest.history, unexpandedBoundary)) return;
          // A terminal event that landed during the lookup is newer than any reply, and the
          // expanded live state never saves it, whatever the lookup returned.
          const latestItems = new Map(settled);
          for (const item of thread.turnItems) {
            if (queried.has(item.id) && !isOrchestrationV2WorkActive(item.status)) {
              latestItems.set(item.id, item);
            }
          }
          if (latestItems.size === 0) return;
          const saved =
            queuedSnapshot ??
            Option.getOrUndefined(
              yield* cache
                .loadThread(environmentId, threadId)
                .pipe(Effect.orElseSucceed(() => Option.none())),
            );
          if (saved === undefined) return;
          const projection = settleTurnItems(threadId, saved.projection, latestItems);
          if (projection !== saved.projection) yield* queuePersist({ ...saved, projection });
        }),
      );
    },
  );

  // A stream defect parks the subscription until something resubscribes it.
  const resubscribes = yield* Queue.unbounded<void>();
  // A subagent can settle on the server without an event a replay would carry, so a cached
  // live subagent opens with a snapshot rather than resuming from the saved cursor.
  const forceSnapshot = yield* Ref.make(
    Option.exists(cachedThread, (thread) =>
      thread.subagents.some((subagent) => isOrchestrationV2WorkActive(subagent.status)),
    ),
  );
  const refresh = Effect.fn("EnvironmentThreadState.refresh")(function* () {
    yield* Ref.set(forceSnapshot, true);
    yield* Queue.offer(resubscribes, undefined);
    yield* reconcilePendingWork().pipe(
      Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
      Effect.timeout("5 seconds"),
      Effect.orElseSucceed(() => undefined),
    );
  });

  if (Option.isSome(historyController)) {
    const scope = yield* Scope.Scope;
    const registration = yield* historyController.value.register(environmentId, threadId, {
      loadEarlier: (throughEntryId, workAnchorId) =>
        loadEarlier(throughEntryId, workAnchorId).pipe(
          Effect.forkIn(scope),
          Effect.flatMap(Fiber.join),
        ),
      reconcilePendingWork: () =>
        reconcilePendingWork().pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.forkIn(scope),
          Effect.flatMap(Fiber.join),
        ),
      refresh: () => refresh().pipe(Effect.forkIn(scope), Effect.flatMap(Fiber.join)),
    });
    yield* Effect.addFinalizer(() => historyController.value.unregister(registration));
  }

  yield* SubscriptionRef.changes(supervisor.state).pipe(
    Stream.runForEach((connectionState) => {
      switch (connectionProjectionPhase(connectionState)) {
        case "synchronizing":
          return setConnecting;
        case "disconnected":
          return setDisconnected;
        case "ready":
          return setReady;
      }
    }),
    Effect.forkScoped,
  );

  const foregroundResubscriptions = Option.match(wakeups, {
    onNone: () => Stream.never,
    onSome: (service) =>
      service.changes.pipe(Stream.filter(ConnectionWakeups.shouldResubscribeAfterWakeup)),
  });

  // Only the first subscription after a warm live resume keeps the retained
  // status. A replacement session or foreground resubscribe on the same scope
  // may have missed events, so those show sync progress until confirmed.
  const resumingLive = yield* Ref.make(initialState.status === "live");
  // A cold open tries the socket snapshot once. Any later cold attempt, after a
  // failure or a dropped session, asks HTTP, which also tells a missing thread
  // apart from a failed load.
  const socketOpenTried = yield* Ref.make(false);
  const socketOnlyOpen = yield* Ref.make(false);
  const failedSocketOnlyOpen = Effect.gen(function* () {
    return (
      (yield* Ref.get(socketOnlyOpen)) && Option.isNone((yield* SubscriptionRef.get(state)).data)
    );
  });
  // A resumed replay that dies (an event this client cannot decode) dies the same
  // way from the same cursor, so later attempts reload the full snapshot until one applies.
  const resuming = yield* Ref.make(false);
  const markSynchronizing = Effect.gen(function* () {
    if (yield* Ref.get(resumingLive)) return;
    yield* SubscriptionRef.update(state, (current) =>
      current.status === "deleted"
        ? current
        : { ...current, status: "synchronizing" as const, error: Option.none() },
    );
  });

  yield* markSynchronizing;
  let defectRetries = 0;
  const backOffAfterDefect = Effect.suspend(() => {
    const retryDelay = subscriptionRetryDelay(THREAD_SUBSCRIPTION_RETRY_DELAY, defectRetries);
    defectRetries += 1;
    return setStreamError(THREAD_SYNC_ERROR).pipe(Effect.andThen(Effect.sleep(retryDelay)));
  });
  const followThread = (): Effect.Effect<
    void,
    never,
    EnvironmentSupervisor.EnvironmentSupervisor
  > =>
    subscribeDynamicWithInput(
      ORCHESTRATION_V2_WS_METHODS.subscribeThread,
      Effect.fn("EnvironmentThreadState.makeSubscribeInput")(function* (session) {
        yield* startAttempt;
        let current = yield* SubscriptionRef.get(state);
        // Imports can restore a deleted thread under its id. Check once per attempt
        // for an event-confirmed deletion, distinct from a cold open that got a 404.
        const recheckDeletion = current.status === "deleted" && httpMisses === 0;

        const config = yield* Effect.option(session.initialConfig);
        yield* Ref.set(awaitingCompletion, true);
        yield* markSynchronizing;
        yield* Ref.set(resumingLive, false);

        // A server that pages snapshots sends the same bounded window over the
        // socket, so a cold open can skip the HTTP round trip.
        const socketOnly =
          !recheckDeletion &&
          Option.isNone(current.data) &&
          canLoadHistory &&
          Option.exists(config, (value) => value.threadSnapshotPagination === true) &&
          !(yield* Ref.getAndSet(socketOpenTried, true));
        yield* Ref.set(socketOnlyOpen, socketOnly);

        if (Option.isNone(current.data) && !socketOnly) {
          const prepared = yield* SubscriptionRef.get(supervisor.prepared).pipe(
            Effect.flatMap(
              Option.match({
                onSome: Effect.succeed,
                onNone: () =>
                  SubscriptionRef.changes(supervisor.prepared).pipe(
                    Stream.filter(Option.isSome),
                    Stream.map((value) => value.value),
                    Stream.runHead,
                    Effect.map(Option.getOrThrow),
                  ),
              }),
            ),
          );
          const httpResult: ThreadSnapshotLoader.ThreadSnapshotLoadResult =
            yield* snapshotLoader.load(prepared, threadId);
          switch (httpResult._tag) {
            case "present": {
              httpMisses = 0;
              if (canLoadHistory && httpResult.history !== undefined) {
                yield* Ref.set(acceptsBoundedSocketSnapshots, true);
              }
              // Atomic projection + progressive meta so a settled bounded window
              // never persists as a complete full-timeline cache entry. Socket
              // snapshots still go through applyItem (resetHistory).
              yield* applyLock.withPermits(1)(
                Effect.gen(function* () {
                  yield* SubscriptionRef.set(lastSequence, httpResult.snapshot.snapshotSequence);
                  const history: ThreadHistoryMeta =
                    httpResult.history !== undefined
                      ? {
                          historyCursor: httpResult.history.historyCursor,
                          hasMoreHistory: httpResult.history.hasMoreHistory,
                          loading: false,
                          error: null,
                          expanded: false,
                          latestLocalTurnOrdinal: httpResult.history.latestLocalTurnOrdinal ?? null,
                        }
                      : EMPTY_THREAD_HISTORY_META;
                  yield* setThread(httpResult.snapshot.projection, { history });
                  yield* remember;
                }),
              );
              current = yield* SubscriptionRef.get(state);
              break;
            }
            case "missing": {
              if (recheckDeletion) return yield* Effect.never;
              if (current.status !== "deleted") yield* setDeleted();
              // A 404 also means "not created yet". Only a delete event may outlive this mount.
              if (resumeCache?.owner === owner) {
                resumeCache.snapshot = undefined;
                resumeCache.onSnapshotUpdated?.();
              }
              yield* Effect.sleep(
                subscriptionRetryDelay(THREAD_SUBSCRIPTION_RETRY_DELAY, httpMisses++),
              );
              yield* Queue.offer(resubscribes, undefined);
              return yield* Effect.never;
            }
            case "unavailable": {
              if (recheckDeletion) return yield* Effect.never;
              break;
            }
          }
        }

        const sequence = yield* SubscriptionRef.get(lastSequence);
        const canResume = Option.isSome(current.data) && !(yield* Ref.get(forceSnapshot));
        yield* Ref.set(resuming, canResume);
        const acceptBoundedSnapshot = yield* Ref.get(acceptsBoundedSocketSnapshots);

        const input = {
          threadId,
          ...(canResume ? { afterSequence: sequence } : {}),
          requestCompletionMarker: true as const,
          ...(acceptBoundedSnapshot
            ? {
                acceptBoundedSnapshot: true as const,
                acceptDeferredWork: true as const,
                acceptCompactTurnItems: true as const,
                acceptCompactIds: true as const,
              }
            : {}),
          acceptDedupedBodies: true as const,
        };
        attempt = input;
        return input;
      }),
      {
        // A socket-only open that fails retries over HTTP, which tells a
        // missing thread apart from a failure, before showing an error.
        onDefect: Effect.fn("EnvironmentThreadState.onDefect")(function* (cause) {
          if (yield* failedSocketOnlyOpen) {
            yield* Ref.set(socketOnlyOpen, false);
            return yield* Queue.offer(resubscribes, undefined);
          }
          if (!Cause.hasDies(cause)) {
            return yield* setStreamError(THREAD_SYNC_ERROR);
          }
          yield* Ref.set(forceSnapshot, true);
          if (yield* Ref.getAndSet(resuming, false)) {
            return yield* Queue.offer(resubscribes, undefined);
          }
          yield* backOffAfterDefect;
          yield* Queue.offer(resubscribes, undefined);
        }),
        onExpectedFailure: Effect.fn("EnvironmentThreadState.onExpectedFailure")(function* (cause) {
          const retryOverHttp = !isAuthorizationFailure(cause) && (yield* failedSocketOnlyOpen);
          if (!retryOverHttp) yield* setStreamError(formatThreadError(cause));
        }),
        retryExpectedFailureAfter: THREAD_SUBSCRIPTION_RETRY_DELAY,
        resubscribe: Stream.merge(foregroundResubscriptions, Stream.fromQueue(resubscribes)),
      },
    ).pipe(
      Stream.runForEachArray((items) =>
        receiveItems(items).pipe(
          Effect.andThen(
            Effect.sync(() => {
              defectRetries = 0;
            }),
          ),
        ),
      ),
      // A defect while applying items ends the stream; resubscribe for a fresh snapshot.
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.interrupt
          : Effect.logWarning("Thread subscription failed; resubscribing.", {
              cause: Cause.pretty(cause),
              environmentId,
              threadId,
            }).pipe(
              Effect.andThen(Ref.set(forceSnapshot, true)),
              Effect.andThen(backOffAfterDefect),
              Effect.andThen(Effect.suspend(followThread)),
            ),
      ),
    );
  yield* Effect.forkScoped(followThread());

  return state;
});

function threadStateChanges(
  environmentId: EnvironmentIdType,
  threadId: ThreadIdType,
  resumeCache?: ThreadResumeCache,
) {
  return followStreamInEnvironment(
    environmentId,
    Stream.unwrap(
      makeEnvironmentThreadState(threadId, resumeCache).pipe(Effect.map(SubscriptionRef.changes)),
    ),
  );
}

interface ThreadResumeLruRecord {
  readonly entry: ThreadResumeCache;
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
    touch: (key: string, entry: ThreadResumeCache) => {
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
    remove: (key: string, entry: ThreadResumeCache) => {
      const existing = entries.get(key);
      if (existing === undefined || existing.entry !== entry) return;
      totalBytes -= existing.bytes;
      entries.delete(key);
    },
    size: () => entries.size,
    totalBytes: () => totalBytes,
  };
}

function warmSnapshotUpdatedAt(snapshot: ThreadResumeSnapshot | undefined): string | null {
  if (snapshot === undefined || Option.isNone(snapshot.state.data)) return null;
  return DateTime.formatIso(snapshot.state.data.value.thread.updatedAt);
}

export function createEnvironmentThreadStateAtoms<R, E>(
  runtime: Atom.AtomRuntime<
    | EnvironmentRegistry.EnvironmentRegistry
    | Persistence.EnvironmentCacheStore
    | ThreadSnapshotLoader.ThreadSnapshotLoader
    | R,
    E
  >,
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
    Atom.make((get): ThreadResumeCache => {
      const lru = getLru(get.registry);
      const cache: ThreadResumeCache = {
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
    const { environmentId, threadId } = parseThreadKey(key);
    const resumeAtom = resumeFamily(key);
    return runtime
      .atom(
        (get) => {
          get.mount(resumeAtom);
          const resume = get.once(resumeAtom);
          if (resume.snapshot !== undefined) resume.onSnapshotUpdated?.();
          const live = threadStateChanges(environmentId, threadId, resume);
          return resume.snapshot === undefined
            ? live
            : Stream.concat(Stream.succeed(cachedThreadState(resume.snapshot.state)), live);
        },
        {
          initialValue: EMPTY_ENVIRONMENT_THREAD_STATE,
        },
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
      const history = historyMetaFromCachedSnapshot(snapshot);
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
        unexpandedBoundary: unexpandedBoundaryFromWindow(projection, history),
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
      const cache = yield* Persistence.EnvironmentCacheStore;
      const cachedOption = yield* cache
        .loadThread(environmentId, threadId)
        .pipe(Effect.orElseSucceed(() => Option.none<OrchestrationV2ThreadDetailSnapshot>()));
      let warmedFromCache = false;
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

      if (prefetchOptions?.allowNetwork === false) {
        return warmedFromCache
          ? ({ _tag: "warmed-from-cache" } satisfies PrefetchThreadSnapshotResult)
          : ({ _tag: "skipped" } satisfies PrefetchThreadSnapshotResult);
      }

      if (lru.get(key)?.entry.owner !== undefined) {
        return { _tag: "already-warm" } satisfies PrefetchThreadSnapshotResult;
      }

      const envRegistry = yield* EnvironmentRegistry.EnvironmentRegistry;
      const networkStatus = yield* SubscriptionRef.get(envRegistry.networkStatus);
      if (networkStatus !== "online") {
        return warmedFromCache
          ? ({ _tag: "warmed-from-cache" } satisfies PrefetchThreadSnapshotResult)
          : ({ _tag: "skipped" } satisfies PrefetchThreadSnapshotResult);
      }

      const snapshotLoader = yield* ThreadSnapshotLoader.ThreadSnapshotLoader;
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
            return yield* snapshotLoader.load(preparedOption.value, threadId);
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
            }),
      };

      const seeded = seedThreadResumeCache(registry, environmentId, threadId, snapshot, {
        persisted: false,
        acceptsBoundedSnapshots: loaded.history !== undefined,
      });

      const history = historyMetaFromCachedSnapshot(snapshot);
      if (shouldPersistThread(snapshot.projection, history)) {
        yield* cache.saveThread(environmentId, snapshot).pipe(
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

export * from "./archivedThreads.ts";
export * from "./checkpointDiff.ts";
export * as BoundedThreadSnapshotLoader from "./boundedThreadSnapshotHttp.ts";
export * as ThreadHistoryController from "./threadHistoryController.ts";
export type { ThreadHistoryLoadEarlierResult } from "./threadHistoryController.ts";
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
