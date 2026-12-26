import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import {
  CommandId,
  type EnvironmentId,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadFamily,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { toServerClock } from "../clock.ts";
import {
  type PendingThreadTriage,
  type PendingThreadTriages,
  type ThreadTriageOutboxStorageError,
  ThreadTriageOutboxStore,
  type ThreadTriageOutboxStoreShape,
} from "../platform/threadTriageOutboxStore.ts";
import { EnvironmentRpcUnavailableError, isRpcClientError } from "../rpc/client.ts";
import { EMPTY_SHELL_STATE, type EnvironmentShells } from "./environmentShells.ts";
import * as ThreadShellUpdates from "./threadShellUpdates.ts";

const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);

const isOfflineOrTransportError = (error: unknown): boolean =>
  isUnavailable(error) || isRpcClientError(error);

/** Failures that say nothing about whether the server would permanently reject the change. */
const isTransient = (cause: Cause.Cause<unknown>) =>
  cause.reasons.some(
    (reason) =>
      Cause.isInterruptReason(reason) ||
      (Cause.isFailReason(reason) &&
        (isOfflineOrTransportError(reason.error) || isAuthorizationError(reason.error))),
  );

const REPLAY_RETRY_BASE_MS = 1_000;
const REPLAY_RETRY_MAX_MS = 15_000;
const STORAGE_READ_RETRY_BASE_MS = 250;
const STORAGE_READ_RETRY_MAX_MS = 5_000;

/** Preserves the outbound command id when an in-flight settle/snooze fails mid-flight and queues. */
export class PendingTriageCommandId extends Context.Reference<CommandId | undefined>(
  "@t3tools/client-runtime/state/PendingTriageCommandId",
  { defaultValue: () => undefined },
) {}

const toEpochMs = (time: DateTime.Utc | null | undefined): number | null =>
  time == null ? null : DateTime.toEpochMillis(time);

/**
 * What the user acted on: the thread's work and every triage decision with its time. A rename,
 * tag change or visit is left out, so it does not drop the queued change.
 */
function seenState(thread: OrchestrationV2ThreadShell, withOrder = true) {
  return JSON.stringify([
    thread.latestRunId,
    thread.status,
    thread.itemCount,
    thread.pendingRuntimeRequest?.id ?? null,
    thread.settledOverride,
    ...[
      thread.settledAt,
      thread.unsettledAt,
      thread.snoozedUntil,
      thread.snoozedAt,
      thread.pinnedAt,
    ].map((time) => (time == null ? null : DateTime.toEpochMillis(time))),
    ...(withOrder ? [[thread.pinOrderKey ?? null, thread.activeOrderKey ?? null]] : []),
  ]);
}

interface SeenBaseline {
  readonly runId: RunId | null;
  readonly pendingRequestId: RuntimeRequestId | null;
  readonly settledOverride: "settled" | "active" | null;
  readonly unsettledAtMs: number | null;
  readonly snoozedAtMs: number | null;
  readonly pinnedAtMs: number | null;
  readonly pinOrderKey: string | null | undefined;
  readonly activeOrderKey: string | null | undefined;
}

function legacyBaselineFromSeen(seen: string): SeenBaseline {
  try {
    const parsed: unknown = JSON.parse(seen);
    if (Array.isArray(parsed) && parsed.length >= 10) {
      const order = Array.isArray(parsed[10]) && parsed[10].length >= 2 ? parsed[10] : undefined;
      return {
        runId: typeof parsed[0] === "string" ? (parsed[0] as RunId) : null,
        pendingRequestId: typeof parsed[3] === "string" ? (parsed[3] as RuntimeRequestId) : null,
        settledOverride: parsed[4] === "settled" || parsed[4] === "active" ? parsed[4] : null,
        unsettledAtMs: typeof parsed[6] === "number" ? parsed[6] : null,
        snoozedAtMs: typeof parsed[8] === "number" ? parsed[8] : null,
        pinnedAtMs: typeof parsed[9] === "number" ? parsed[9] : null,
        pinOrderKey: order === undefined ? undefined : typeof order[0] === "string" ? order[0] : null,
        activeOrderKey:
          order === undefined ? undefined : typeof order[1] === "string" ? order[1] : null,
      };
    }
  } catch {
    // Unparseable legacy fingerprint falls back to timestamp-only conflict checks.
  }
  return {
    runId: null,
    pendingRequestId: null,
    settledOverride: null,
    unsettledAtMs: null,
    snoozedAtMs: null,
    pinnedAtMs: null,
    pinOrderKey: undefined,
    activeOrderKey: undefined,
  };
}

function baselineOf(entry: PendingThreadTriage): SeenBaseline {
  const legacy = legacyBaselineFromSeen(entry.seen);
  if (
    entry.seenRunId !== undefined ||
    entry.seenPendingRequestId !== undefined ||
    entry.seenSettledOverride !== undefined ||
    entry.seenUnsettledAt !== undefined ||
    entry.seenSnoozedAt !== undefined ||
    entry.seenPinnedAt !== undefined
  ) {
    return {
      runId: entry.seenRunId ?? null,
      pendingRequestId: entry.seenPendingRequestId ?? null,
      settledOverride: entry.seenSettledOverride ?? null,
      unsettledAtMs: toEpochMs(entry.seenUnsettledAt),
      snoozedAtMs: toEpochMs(entry.seenSnoozedAt),
      pinnedAtMs: toEpochMs(entry.seenPinnedAt),
      pinOrderKey: legacy.pinOrderKey,
      activeOrderKey: legacy.activeOrderKey,
    };
  }
  return legacy;
}

function isAlreadySatisfied(
  thread: OrchestrationV2ThreadShell,
  action: PendingThreadTriage["action"],
): boolean {
  if (action.type === "settle") {
    return thread.settledOverride === "settled" || thread.archivedAt !== null;
  }
  if (thread.snoozedUntil == null) return false;
  if (DateTime.toEpochMillis(thread.snoozedUntil) !== Date.parse(action.snoozedUntil)) {
    return false;
  }
  if (thread.pendingRuntimeRequest?.kind === "user_input") {
    const snoozedAtMs = toEpochMs(thread.snoozedAt);
    return (
      snoozedAtMs !== null &&
      snoozedAtMs >= DateTime.toEpochMillis(thread.pendingRuntimeRequest.createdAt)
    );
  }
  return true;
}

function hasPostQueueConflict(
  thread: OrchestrationV2ThreadShell,
  entry: PendingThreadTriage,
  now: DateTime.Utc,
  apply: (
    thread: OrchestrationV2ThreadShell,
    action: PendingThreadTriage["action"],
    now: DateTime.Utc,
  ) => OrchestrationV2ThreadShell,
): boolean {
  if (apply(thread, entry.action, now) === thread) return true;
  const queuedAtMs = toServerClock(entry.environmentId, DateTime.toEpochMillis(entry.queuedAt));
  const baseline = baselineOf(entry);
  const changedAfterQueue = (currentMs: number | null, seenMs: number | null) =>
    currentMs !== null && currentMs !== seenMs && currentMs > queuedAtMs;

  const updatedAtMs = DateTime.toEpochMillis(thread.updatedAt);
  if (
    thread.settledOverride === "active" &&
    (changedAfterQueue(toEpochMs(thread.unsettledAt), baseline.unsettledAtMs) ||
      (baseline.settledOverride !== "active" && updatedAtMs > queuedAtMs))
  ) {
    return true;
  }
  if (changedAfterQueue(toEpochMs(thread.pinnedAt), baseline.pinnedAtMs)) return true;
  if (changedAfterQueue(toEpochMs(thread.snoozedAt), baseline.snoozedAtMs)) return true;
  if (
    baseline.pinOrderKey !== undefined &&
    (thread.pinOrderKey ?? null) !== baseline.pinOrderKey
  ) {
    return true;
  }
  if (
    baseline.activeOrderKey !== undefined &&
    (thread.activeOrderKey ?? null) !== baseline.activeOrderKey
  ) {
    return true;
  }

  if (
    thread.pendingRuntimeRequest !== null &&
    thread.pendingRuntimeRequest.id !== baseline.pendingRequestId &&
    DateTime.toEpochMillis(thread.pendingRuntimeRequest.createdAt) > queuedAtMs
  ) {
    return true;
  }

  if (thread.latestRunId !== null && thread.latestRunId !== baseline.runId) {
    const runActivityMs =
      toEpochMs(thread.latestRunRequestedAt) ??
      toEpochMs(thread.latestRunStartedAt) ??
      toEpochMs(thread.latestRunCompletedAt);
    if ((runActivityMs !== null && runActivityMs > queuedAtMs) || updatedAtMs > queuedAtMs) {
      return true;
    }
  }

  return false;
}

const sameEntries = (a: PendingThreadTriages, b: PendingThreadTriages) =>
  a.length === b.length && a.every((entry, index) => entry.commandId === b[index]!.commandId);

/** `stored` with the entries `current` already holds: storage decodes new objects on every read. */
function reuseEntries(current: PendingThreadTriages, stored: PendingThreadTriages) {
  const held = new Map(current.map((entry) => [entry.commandId, entry]));
  return stored.map((entry) => {
    const same = held.get(entry.commandId);
    return same !== undefined && same.attempted === entry.attempted ? same : entry;
  });
}

/** The queued action as seen before the server took it; the thread itself when it cannot apply. */
const applyQueuedTriage = (
  thread: OrchestrationV2ThreadShell,
  action: PendingThreadTriage["action"],
  queuedAt: DateTime.Utc,
) =>
  (action.type === "settle" ? ThreadShellUpdates.settle : ThreadShellUpdates.snooze(action))(
    thread,
    queuedAt,
    false,
  );

/** Applies a single pending triage entry to a thread shell, or returns the thread unchanged. */
export const applyPendingTriage = (
  thread: OrchestrationV2ThreadShell,
  entry: PendingThreadTriage | null,
): OrchestrationV2ThreadShell =>
  entry === null ? thread : applyQueuedTriage(thread, entry.action, entry.queuedAt);

/** The snapshot with the environment's queued changes; the snapshot itself when there are none. */
export function applyQueuedTriages(
  snapshot: OrchestrationV2ShellSnapshot,
  entries: PendingThreadTriages,
): OrchestrationV2ShellSnapshot {
  if (entries.length === 0) return snapshot;
  const byThread = new Map(entries.map((entry) => [entry.threadId, entry]));
  return {
    ...snapshot,
    threads: snapshot.threads.map((thread) => {
      const entry = byThread.get(thread.id);
      if (entry === undefined) return thread;
      return ThreadShellUpdates.applyOnce(entry, thread, (row) =>
        applyQueuedTriage(row, entry.action, entry.queuedAt),
      );
    }),
  };
}

export const CANCELLED_ON_DEVICE = { sequence: 0, cancelledOnDevice: true } as const;

export interface ThreadTriageOutboxSnapshot {
  readonly entries: PendingThreadTriages;
  readonly hydrated: boolean;
}

export interface ThreadTriageOutboxStoreState {
  readonly state: SubscriptionRef.SubscriptionRef<ThreadTriageOutboxSnapshot>;
  readonly update: (
    change: (stored: PendingThreadTriages) => PendingThreadTriages,
  ) => Effect.Effect<PendingThreadTriages, ThreadTriageOutboxStorageError>;
  readonly readWithRetry: Effect.Effect<PendingThreadTriages>;
}

const storeStates = new WeakMap<ThreadTriageOutboxStoreShape, ThreadTriageOutboxStoreState>();

const getStoreTriageState = Effect.fnUntraced(function* (store: ThreadTriageOutboxStoreShape) {
  const existing = storeStates.get(store);
  if (existing !== undefined) return existing;
  const state = yield* SubscriptionRef.make<ThreadTriageOutboxSnapshot>({
    entries: [],
    hydrated: false,
  });
  // Storage is shared with other tabs, so memory takes each result in the order storage gave it.
  const order = yield* Semaphore.make(1);
  const update = (change: (stored: PendingThreadTriages) => PendingThreadTriages) =>
    store.update(change).pipe(
      Effect.tap((stored) =>
        SubscriptionRef.update(state, (current) => {
          const nextEntries = sameEntries(current.entries, stored)
            ? current.entries
            : reuseEntries(current.entries, stored);
          if (current.hydrated && nextEntries === current.entries) return current;
          return { entries: nextEntries, hydrated: true };
        }),
      ),
      order.withPermit,
    );
  const read = update((stored) => stored);
  const readWithRetry = Effect.gen(function* () {
    let attempt = 0;
    while (true) {
      const exit = yield* Effect.exit(read);
      if (Exit.isSuccess(exit)) return exit.value;
      if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.interrupt;
      const delayMs = Math.min(
        STORAGE_READ_RETRY_BASE_MS * 2 ** attempt,
        STORAGE_READ_RETRY_MAX_MS,
      );
      attempt += 1;
      yield* Effect.sleep(Duration.millis(delayMs));
    }
  });
  const created: ThreadTriageOutboxStoreState = { state, update, readWithRetry };
  const raced = storeStates.get(store);
  if (raced !== undefined) return raced;
  storeStates.set(store, created);
  return created;
});

/** Exposes shared hydration and entries streams for the current `ThreadTriageOutboxStore`. */
export const observeThreadTriageOutboxStore = Effect.fn("ThreadTriageOutbox.observeStore")(
  function* () {
    const store = yield* ThreadTriageOutboxStore;
    return yield* getStoreTriageState(store);
  },
);

/**
 * Settle and snooze for an environment that is not connected: the change is stored on the
 * device, shown at once, and sent when the environment's shell is synchronized again.
 */
export const makeThreadTriageOutbox = Effect.fn("ThreadTriageOutbox.make")(function* <
  SendError,
  ReadError,
>(input: {
  readonly shells: EnvironmentShells["Service"];
  /** Runs the stored-entry recheck and send inside the thread's command lane so undo cannot race. */
  readonly runInLane: <A, E, R>(
    thread: ScopedThreadRef,
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  /** Sends the action under its command id, which the server answers only once. */
  readonly send: (entry: PendingThreadTriage) => Effect.Effect<unknown, SendError>;
  /** The host's rows for the thread's family, for a thread the shell left out as older settled. */
  readonly readFamily: (
    thread: ScopedThreadRef,
  ) => Effect.Effect<OrchestrationV2ThreadFamily, ReadError>;
}) {
  const store = yield* ThreadTriageOutboxStore;
  const random = yield* SecureRandom.SecureRandom;
  const { state: outboxState, update, readWithRetry } = yield* getStoreTriageState(store);
  const activeReplays = new Set<EnvironmentId>();
  const delayedRetryEnvironments = new Set<EnvironmentId>();
  const shellState = (environmentId: EnvironmentId) =>
    input.shells
      .changes(environmentId)
      .pipe(Stream.runHead, Effect.map(Option.getOrElse(() => EMPTY_SHELL_STATE)));
  const pendingFor = (thread: ScopedThreadRef) =>
    SubscriptionRef.get(outboxState).pipe(
      Effect.map(({ entries: current }) =>
        current.find(
          (entry) =>
            entry.environmentId === thread.environmentId && entry.threadId === thread.threadId,
        ),
      ),
    );
  /** Never fails: a change that stays stored is judged again on the next synchronized shell. */
  const forget = (commandId: CommandId | undefined) =>
    commandId === undefined
      ? Effect.void
      : update((stored) =>
          stored.some((entry) => entry.commandId === commandId)
            ? stored.filter((entry) => entry.commandId !== commandId)
            : stored,
        ).pipe(Effect.ignore);

  // What the current live replay read first; a change stored after that needs a new replay.
  const replayed = new Map<EnvironmentId, ReadonlySet<CommandId>>();
  // The live shell is the server's state: drop only on already-satisfied state or a newer conflict.
  // Untraced: it runs on every shell status of every environment, mostly to read an empty store,
  // and a traced call captures a stack each time.
  const replay = Effect.fnUntraced(function* (
    environmentId: EnvironmentId,
    delayFirstPass: boolean,
  ) {
    yield* Effect.sync(() => {
      activeReplays.add(environmentId);
    });
    yield* Effect.gen(function* () {
      let attempt = 0;
      if (delayFirstPass) {
        yield* Effect.sleep(Duration.millis(REPLAY_RETRY_BASE_MS));
      }
      while ((yield* shellState(environmentId)).status === "live") {
        const pending = yield* readWithRetry;
        replayed.set(environmentId, new Set(pending.map((entry) => entry.commandId)));
        const envEntries = pending.filter((entry) => entry.environmentId === environmentId);
        if (envEntries.length === 0) return;

        let hadTransientFailure = false;
        let madeProgress = false;
        let needsRescan = false;

        for (const entry of envEntries) {
          if ((yield* shellState(environmentId)).status !== "live") return;
          const find = (rows: OrchestrationV2ThreadFamily | null | undefined) =>
            rows?.threads.find((candidate) => candidate.id === entry.threadId);
          const shell = () =>
            shellState(environmentId).pipe(Effect.map((state) => Option.getOrNull(state.snapshot)));
          const before = yield* shell();
          const family =
            find(before) === undefined && before?.olderSettled !== undefined
              ? yield* Effect.exit(input.readFamily({ environmentId, threadId: entry.threadId }))
              : undefined;
          if (family?._tag === "Failure") {
            if (isTransient(family.cause)) {
              hadTransientFailure = true;
              continue;
            }
            yield* forget(entry.commandId);
            madeProgress = true;
            continue;
          }
          const outcome = yield* input.runInLane(
            { environmentId, threadId: entry.threadId },
            Effect.gen(function* () {
              // Read again inside the lane: undo or another tab may have cancelled or replaced it.
              const stored = yield* readWithRetry;
              if (!stored.some((current) => current.commandId === entry.commandId)) {
                return "skip" as const;
              }
              const current = yield* shell();
              // A shell past the host's read may have changed or removed the row: replay with a new read.
              if (family && (current?.snapshotSequence ?? 0) > family.value.snapshotSequence) {
                return "restart" as const;
              }
              // The shell may have trimmed the row while storage was read; the host may still have it.
              if (!family && find(current) === undefined && current?.olderSettled !== undefined) {
                return "restart" as const;
              }
              const thread = find(family?.value ?? current);
              if (
                thread !== undefined &&
                !isAlreadySatisfied(thread, entry.action) &&
                !hasPostQueueConflict(thread, entry, yield* DateTime.now, applyQueuedTriage)
              ) {
                let present = false;
                yield* update((currentStored) => {
                  const target = currentStored.find(
                    (candidate) => candidate.commandId === entry.commandId,
                  );
                  if (target === undefined) return currentStored;
                  present = true;
                  return target.attempted === true
                    ? currentStored
                    : currentStored.map((candidate) =>
                        candidate.commandId === entry.commandId
                          ? { ...candidate, attempted: true }
                          : candidate,
                      );
                });
                if (!present) return "skip" as const;
                const sent = yield* Effect.exit(input.send(entry));
                if (Exit.isFailure(sent) && isTransient(sent.cause)) {
                  return "transient" as const;
                }
              }
              yield* forget(entry.commandId);
              return "done" as const;
            }),
          );
          if (outcome === "restart") {
            needsRescan = true;
            break;
          }
          if (outcome === "transient") {
            hadTransientFailure = true;
            continue;
          }
          madeProgress = true;
        }

        if (needsRescan) continue;
        if (!hadTransientFailure) {
          const remaining = (yield* readWithRetry).some(
            (entry) => entry.environmentId === environmentId,
          );
          if (!remaining) return;
          attempt = 0;
          continue;
        }
        if (madeProgress) attempt = 0;
        const delayMs = Math.min(REPLAY_RETRY_BASE_MS * 2 ** attempt, REPLAY_RETRY_MAX_MS);
        attempt += 1;
        yield* Effect.sleep(Duration.millis(delayMs));
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          activeReplays.delete(environmentId);
        }),
      ),
    );
  });
  const logFailure = <E>(sync: Effect.Effect<void, E>) =>
    Stream.fromEffect(
      sync.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Queued thread changes could not sync", cause),
        ),
      ),
    );
  // Bumped to restart an environment's live replay.
  const replayRestarts = new Map<EnvironmentId, SubscriptionRef.SubscriptionRef<number>>();
  // Restarted on each shell status, which stops a replay when the shell is no longer synchronized
  // and so keeps one replay per environment. Any other status only loads what is stored.
  const syncs = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (environmentId: EnvironmentId) {
      const restarts = yield* SubscriptionRef.make(0);
      replayRestarts.set(environmentId, restarts);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          replayRestarts.delete(environmentId);
          replayed.delete(environmentId);
          delayedRetryEnvironments.delete(environmentId);
        }),
      );
      return yield* input.shells.changes(environmentId).pipe(
        Stream.map((state) => state.status),
        Stream.changesWith((a, b) => a === b),
        Stream.switchMap((status) =>
          status === "live"
            ? SubscriptionRef.changes(restarts).pipe(
                Stream.switchMap(() =>
                  logFailure(
                    Effect.suspend(() => {
                      const delayFirstPass = delayedRetryEnvironments.delete(environmentId);
                      return replay(environmentId, delayFirstPass);
                    }),
                  ),
                ),
              )
            : logFailure(
                Effect.suspend(() => {
                  replayed.delete(environmentId);
                  delayedRetryEnvironments.delete(environmentId);
                  return Effect.asVoid(readWithRetry);
                }),
              ),
        ),
        Stream.runDrain,
        Effect.forkScoped,
      );
    }),
  });
  // Another tab's change arrives only through storage; the next shell status would be too late.
  yield* Stream.runForEach(store.changes, () =>
    readWithRetry.pipe(
      Effect.flatMap((stored) =>
        Effect.forEach(
          new Set(
            stored
              .filter((entry) => replayed.get(entry.environmentId)?.has(entry.commandId) === false)
              .map((entry) => entry.environmentId),
          ),
          (environmentId) => {
            const restarts = replayRestarts.get(environmentId);
            return restarts === undefined
              ? Effect.void
              : SubscriptionRef.update(restarts, (count) => count + 1);
          },
          { discard: true },
        ),
      ),
      Effect.ignore,
    ),
  ).pipe(Effect.forkScoped);

  const queue = Effect.fn("ThreadTriageOutbox.queue")(function* (
    environmentId: EnvironmentId,
    thread: OrchestrationV2ThreadShell,
    action: PendingThreadTriage["action"],
    queuedAt: DateTime.Utc,
    existingCommandId?: CommandId,
    wasAttempted = false,
  ) {
    const commandId = existingCommandId ?? CommandId.make(yield* random.uuidV4());
    const stored = yield* update((current) => {
      const sameThread = (entry: PendingThreadTriage) =>
        entry.environmentId === environmentId && entry.threadId === thread.id;
      // One change per thread. A snooze cannot replace a settle, which online it keeps.
      return action.type === "snooze" && current.find(sameThread)?.action.type === "settle"
        ? current
        : [
            ...current.filter((entry) => !sameThread(entry)),
            {
              environmentId,
              threadId: thread.id,
              commandId,
              action,
              queuedAt,
              seen: seenState(thread),
              seenRunId: thread.latestRunId,
              seenPendingRequestId: thread.pendingRuntimeRequest?.id ?? null,
              seenSettledOverride: thread.settledOverride,
              seenUnsettledAt: thread.unsettledAt ?? null,
              seenSnoozedAt: thread.snoozedAt ?? null,
              seenPinnedAt: thread.pinnedAt ?? null,
              attempted:
                wasAttempted ||
                current.some(
                  (entry) =>
                    sameThread(entry) &&
                    entry.action.type === action.type &&
                    entry.attempted !== false,
                ),
            },
          ];
    });
    return stored.some((entry) => entry.commandId === commandId) ? commandId : undefined;
  });

  /** Sends `send`, or queues the action on the device when its environment is not connected or drops mid-flight. */
  const queueWhenOffline = Effect.fn("ThreadTriageOutbox.queueWhenOffline")(function* <
    A extends { readonly sequence: number },
    E,
    R,
  >(thread: ScopedThreadRef, action: PendingThreadTriage["action"], send: Effect.Effect<A, E, R>) {
    // Read before sending: the change is judged against what the user saw when acting.
    const snapshot = Option.getOrNull((yield* shellState(thread.environmentId)).snapshot);
    const row = snapshot?.threads.find((candidate) => candidate.id === thread.threadId);
    const priorCommandId = (yield* pendingFor(thread))?.commandId;
    const existingCommandId = yield* PendingTriageCommandId;
    return yield* send.pipe(
      // The server now has a newer decision than the action queued before this send.
      Effect.tap(() => forget(priorCommandId)),
      Effect.catchIf(
        (error): error is E => isOfflineOrTransportError(error),
        (unavailable) =>
          Effect.gen(function* () {
            const queuedAt = yield* DateTime.now;
            if (
              snapshot === null ||
              row === undefined ||
              applyQueuedTriage(row, action, queuedAt) === row
            ) {
              return yield* Effect.fail(unavailable);
            }
            const queued = yield* Effect.exit(
              queue(
                thread.environmentId,
                row,
                action,
                queuedAt,
                existingCommandId,
                !isUnavailable(unavailable),
              ),
            );
            if (Exit.isFailure(queued) || queued.value === undefined) {
              return yield* Effect.fail(unavailable);
            }
            // If the shell is live (either turned live before the write landed or dropped mid-flight),
            // wake its replay; delay the first pass on a half-open transport drop so reconnect settles.
            const restarts = replayRestarts.get(thread.environmentId);
            if (
              restarts !== undefined &&
              !activeReplays.has(thread.environmentId) &&
              replayed.get(thread.environmentId)?.has(queued.value) !== true
            ) {
              if (!isUnavailable(unavailable)) {
                delayedRetryEnvironments.add(thread.environmentId);
              }
              yield* SubscriptionRef.update(restarts, (count) => count + 1);
            }
            return { sequence: snapshot.snapshotSequence };
          }),
      ),
    );
  });

  /**
   * Removes matching queued changes from storage first so replay skips them; offline, a change
   * never attempted on the wire returns `cancelledOnDevice`. Once attempted or while live, the
   * server is asked too (after any send already in the thread's lane).
   */
  const cancelQueued = Effect.fn("ThreadTriageOutbox.cancelQueued")(function* <
    A extends { readonly sequence: number },
    E,
    R,
  >(
    thread: ScopedThreadRef,
    cancels: PendingThreadTriage["action"]["type"],
    send: Effect.Effect<A, E, R>,
  ) {
    const live = (yield* shellState(thread.environmentId)).status === "live";
    const isTarget = (entry: PendingThreadTriage) =>
      entry.environmentId === thread.environmentId &&
      entry.threadId === thread.threadId &&
      entry.action.type === cancels;
    let removed = false;
    let attempted = false;
    yield* update((stored) => {
      const matching = stored.filter(isTarget);
      if (matching.length === 0) return stored;
      removed = true;
      attempted = matching.some((entry) => entry.attempted !== false);
      return stored.filter((entry) => !isTarget(entry));
    });
    const cancelledOnDevice = removed && !attempted;
    if (cancelledOnDevice && !live) return CANCELLED_ON_DEVICE;
    const priorCommandId = (yield* pendingFor(thread))?.commandId;
    return yield* send.pipe(
      Effect.tap(() => forget(priorCommandId)),
      // Only a never-sent entry can be treated as cancelled when the send cannot reach the server.
      Effect.catchIf(
        (error): error is E => isOfflineOrTransportError(error),
        (unavailable) =>
          cancelledOnDevice ? Effect.succeed(CANCELLED_ON_DEVICE) : Effect.fail(unavailable),
      ),
    );
  });

  /** The environment's queued changes, then each change; they are sent while its shell is live. */
  const queued = (environmentId: EnvironmentId) =>
    Stream.unwrap(
      Effect.as(
        RcMap.get(syncs, environmentId),
        SubscriptionRef.changes(outboxState).pipe(
          Stream.map(({ entries: current }) =>
            current.filter((entry) => entry.environmentId === environmentId),
          ),
          Stream.changesWith(sameEntries),
        ),
      ),
    );

  return { queueWhenOffline, cancelQueued, queued };
});

/** Thread ids with a change queued on the device. */
export const queuedThreadIds = (entries: PendingThreadTriages): ReadonlySet<ThreadId> =>
  new Set(entries.map((entry) => entry.threadId));
