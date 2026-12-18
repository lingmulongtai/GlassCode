import {
  CommandId,
  EnvironmentAuthorizationError,
  type EnvironmentId,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadFamily,
  type OrchestrationV2ThreadShell,
  type RunId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { toServerClock } from "../clock.ts";
import {
  type PendingThreadTriage,
  type PendingThreadTriages,
  ThreadTriageOutboxStore,
} from "../platform/threadTriageOutboxStore.ts";
import { EnvironmentRpcUnavailableError, isRpcClientError } from "../rpc/client.ts";
import type { EnvironmentShellStatus, ShellCommandReceipt } from "./shell.ts";
import { type AtomCommand, provideAtomRuntime } from "./runtime.ts";

type Target<I> = { readonly environmentId: EnvironmentId; readonly input: I };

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

const toEpochMs = (time: DateTime.Utc | null | undefined): number | null =>
  time == null ? null : DateTime.toEpochMillis(time);

/** Legacy fingerprint written alongside structured baseline fields for older clients. */
function seenState(thread: OrchestrationV2ThreadShell) {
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
  ]);
}

interface SeenBaseline {
  readonly runId: RunId | null;
  readonly pendingRequestId: RuntimeRequestId | null;
  readonly settledOverride: "settled" | "active" | null;
  readonly unsettledAtMs: number | null;
  readonly snoozedAtMs: number | null;
  readonly pinnedAtMs: number | null;
}

function legacyBaselineFromSeen(seen: string): SeenBaseline {
  try {
    const parsed: unknown = JSON.parse(seen);
    if (Array.isArray(parsed) && parsed.length >= 10) {
      return {
        runId: typeof parsed[0] === "string" ? (parsed[0] as RunId) : null,
        pendingRequestId: typeof parsed[3] === "string" ? (parsed[3] as RuntimeRequestId) : null,
        settledOverride: parsed[4] === "settled" || parsed[4] === "active" ? parsed[4] : null,
        unsettledAtMs: typeof parsed[6] === "number" ? parsed[6] : null,
        snoozedAtMs: typeof parsed[8] === "number" ? parsed[8] : null,
        pinnedAtMs: typeof parsed[9] === "number" ? parsed[9] : null,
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
  };
}

function baselineOf(entry: PendingThreadTriage): SeenBaseline {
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
    };
  }
  return legacyBaselineFromSeen(entry.seen);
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

const sameEnvironmentIds = (a: ReadonlySet<EnvironmentId>, b: ReadonlySet<EnvironmentId>) =>
  a.size === b.size && [...a].every((id) => b.has(id));

/**
 * Settle and snooze for an environment that is not connected: the change is stored on the
 * device, shown at once, and sent when the environment's shell is synchronized again.
 */
export function createThreadTriageOutbox<R, E, SendError, RE>(input: {
  readonly runtime: Atom.AtomRuntime<SecureRandom.SecureRandom | R, E>;
  readonly sourceSnapshotAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<OrchestrationV2ShellSnapshot | null>;
  readonly shellStatusAtom: (environmentId: EnvironmentId) => Atom.Atom<EnvironmentShellStatus>;
  /** Returns the thread itself when the action cannot apply to it. */
  readonly apply: (
    thread: OrchestrationV2ThreadShell,
    action: PendingThreadTriage["action"],
    queuedAt: DateTime.Utc,
  ) => OrchestrationV2ThreadShell;
  /** Sends the action under its command id, which the server answers only once. */
  readonly send: (
    registry: AtomRegistry.AtomRegistry,
    entry: PendingThreadTriage,
  ) => Effect.Effect<unknown, SendError>;
  readonly readFamily: AtomCommand<Target<{ threadId: ThreadId }>, OrchestrationV2ThreadFamily, RE>;
}) {
  const entriesAtom = Atom.make<PendingThreadTriages>([]).pipe(Atom.keepAlive);
  const hydratedStateAtom = Atom.make(false).pipe(Atom.keepAlive);
  const retryTriggerAtom = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make(0).pipe(Atom.keepAlive),
  );
  const activeReplays = new Set<EnvironmentId>();
  const delayedRetryEnvironments = new Set<EnvironmentId>();
  // Storage is shared with other tabs, so memory takes each result in the order storage gave it.
  const order = Semaphore.makeUnsafe(1);
  const update = Effect.fn("ThreadTriageOutbox.update")(function* (
    registry: AtomRegistry.AtomRegistry,
    change: (stored: PendingThreadTriages) => PendingThreadTriages,
  ) {
    const store = yield* ThreadTriageOutboxStore;
    return yield* store.update(change).pipe(
      Effect.tap((entries) =>
        Effect.sync(() => {
          if (!sameEntries(registry.get(entriesAtom), entries)) {
            registry.set(entriesAtom, entries);
          }
          if (!registry.get(hydratedStateAtom)) {
            registry.set(hydratedStateAtom, true);
          }
        }),
      ),
      order.withPermit,
    );
  });
  const read = (registry: AtomRegistry.AtomRegistry) => update(registry, (stored) => stored);
  const readWithRetry = Effect.fn("ThreadTriageOutbox.readWithRetry")(function* (
    registry: AtomRegistry.AtomRegistry,
  ) {
    let attempt = 0;
    while (true) {
      const exit = yield* Effect.exit(read(registry));
      if (Exit.isSuccess(exit)) return exit.value;
      if (Cause.hasInterruptsOnly(exit.cause)) return yield* Effect.failCause(exit.cause);
      const delayMs = Math.min(
        STORAGE_READ_RETRY_BASE_MS * 2 ** attempt,
        STORAGE_READ_RETRY_MAX_MS,
      );
      attempt += 1;
      yield* Effect.sleep(Duration.millis(delayMs));
    }
  });

  const hydrateAtom = input.runtime.atom((get) =>
    get.once(hydratedStateAtom) ? Effect.void : Effect.asVoid(readWithRetry(get.registry)),
  );
  const hydratedAtom = Atom.make((get) => {
    get.mount(hydrateAtom);
    return get(hydratedStateAtom);
  }).pipe(Atom.withLabel("thread-triage-outbox:hydrated"));

  let previousPendingEnvIds: ReadonlySet<EnvironmentId> = new Set();
  const pendingEnvironmentIdsAtom = Atom.make((get): ReadonlySet<EnvironmentId> => {
    get.mount(hydrateAtom);
    const next = new Set(get(entriesAtom).map((entry) => entry.environmentId));
    if (sameEnvironmentIds(previousPendingEnvIds, next)) return previousPendingEnvIds;
    previousPendingEnvIds = next;
    return next;
  }).pipe(Atom.withLabel("thread-triage-outbox:pending-environments"));

  const pendingFor = (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    threadId: ThreadId,
  ) =>
    registry
      .get(entriesAtom)
      .find((entry) => entry.environmentId === environmentId && entry.threadId === threadId);
  /** Never fails: a change that stays stored is judged again on the next synchronized shell. */
  const forget = (registry: AtomRegistry.AtomRegistry, commandId: CommandId | undefined) =>
    commandId === undefined
      ? Effect.void
      : update(registry, (stored) =>
          stored.some((entry) => entry.commandId === commandId)
            ? stored.filter((entry) => entry.commandId !== commandId)
            : stored,
        ).pipe(provideAtomRuntime(registry, input.runtime), Effect.ignore);

  // The live shell is the server's state: drop only on already-satisfied state or a newer conflict.
  const replay = Effect.fn("ThreadTriageOutbox.replay")(function* (
    registry: AtomRegistry.AtomRegistry,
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
      while (registry.get(input.shellStatusAtom(environmentId)) === "live") {
        const entries = (yield* readWithRetry(registry)).filter(
          (entry) => entry.environmentId === environmentId,
        );
        if (entries.length === 0) return;

        let hadTransientFailure = false;
        let madeProgress = false;
        let needsRescan = false;

        for (const entry of entries) {
          if (registry.get(input.shellStatusAtom(environmentId)) !== "live") return;
          const find = (rows: OrchestrationV2ThreadFamily | null) =>
            rows?.threads.find((candidate) => candidate.id === entry.threadId);
          const shell = () => registry.get(input.sourceSnapshotAtom(environmentId));
          const target = { environmentId, input: { threadId: entry.threadId } };
          const family =
            find(shell()) === undefined && shell()?.olderSettled !== undefined
              ? yield* Effect.exit(input.readFamily.run(registry, target))
              : undefined;
          if (family?._tag === "Failure") {
            if (isTransient(family.cause)) {
              hadTransientFailure = true;
              continue;
            }
            yield* forget(registry, entry.commandId);
            madeProgress = true;
            continue;
          }
          // Read again: this or another tab may have cancelled or replaced it while an earlier
          // change was being sent.
          const stored = yield* readWithRetry(registry);
          if (!stored.some((current) => current.commandId === entry.commandId)) {
            madeProgress = true;
            continue;
          }
          // A shell past the host's read may have changed or removed the row: replay with a new read.
          if (family && (shell()?.snapshotSequence ?? 0) > family.value.snapshotSequence) {
            needsRescan = true;
            break;
          }
          // The shell may have trimmed the row while storage was read; the host may still have it.
          if (!family && find(shell()) === undefined && shell()?.olderSettled !== undefined) {
            needsRescan = true;
            break;
          }
          const thread = find(family?.value ?? shell());
          if (
            thread !== undefined &&
            !isAlreadySatisfied(thread, entry.action) &&
            !hasPostQueueConflict(thread, entry, DateTime.nowUnsafe(), input.apply)
          ) {
            const sent = yield* Effect.exit(input.send(registry, entry));
            if (Exit.isFailure(sent) && isTransient(sent.cause)) {
              hadTransientFailure = true;
              continue;
            }
          }
          yield* forget(registry, entry.commandId);
          madeProgress = true;
        }

        if (needsRescan) continue;
        if (!hadTransientFailure) {
          const remaining = (yield* readWithRetry(registry)).some(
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
  // Rebuilt on each shell status, which stops a replay when the shell is no longer synchronized
  // and so keeps one replay per environment. Any other status only loads what is stored.
  const syncAtom = Atom.family((environmentId: EnvironmentId) =>
    input.runtime.atom((get) => {
      const status = get(input.shellStatusAtom(environmentId));
      get(retryTriggerAtom(environmentId));
      if (status !== "live") {
        delayedRetryEnvironments.delete(environmentId);
        return Effect.asVoid(readWithRetry(get.registry));
      }
      const delayFirstPass = delayedRetryEnvironments.delete(environmentId);
      return replay(get.registry, environmentId, delayFirstPass);
    }),
  );
  const environmentEntriesAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      get.mount(syncAtom(environmentId));
      return get(entriesAtom).filter((entry) => entry.environmentId === environmentId);
    }),
  );

  const pendingTriageFamily = Atom.family((key: string) => {
    const [environmentId, threadId] = JSON.parse(key) as [EnvironmentId, ThreadId];
    return Atom.make(
      (get): PendingThreadTriage | null =>
        get(environmentEntriesAtom(environmentId)).find((entry) => entry.threadId === threadId) ??
        null,
    );
  });
  const pendingTriageAtom = (environmentId: EnvironmentId, threadId: ThreadId) =>
    pendingTriageFamily(JSON.stringify([environmentId, threadId]));

  const applyPendingTriage = (
    thread: OrchestrationV2ThreadShell,
    entry: PendingThreadTriage | null,
  ): OrchestrationV2ThreadShell =>
    entry === null ? thread : input.apply(thread, entry.action, entry.queuedAt);

  const snapshotAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const snapshot = get(input.sourceSnapshotAtom(environmentId));
      const entries = get(environmentEntriesAtom(environmentId));
      if (snapshot === null || entries.length === 0) return snapshot;
      const byThread = new Map(entries.map((entry) => [entry.threadId, entry]));
      return {
        ...snapshot,
        threads: snapshot.threads.map((thread) => {
          const entry = byThread.get(thread.id);
          return entry === undefined ? thread : input.apply(thread, entry.action, entry.queuedAt);
        }),
      };
    }),
  );

  const pendingSyncAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make(
      (get): ReadonlySet<ThreadId> =>
        new Set(get(environmentEntriesAtom(environmentId)).map((entry) => entry.threadId)),
    ),
  );

  const queue = Effect.fn("ThreadTriageOutbox.queue")(function* (
    registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
    thread: OrchestrationV2ThreadShell,
    action: PendingThreadTriage["action"],
    queuedAt: DateTime.Utc,
    existingCommandId?: CommandId,
  ) {
    const commandId =
      existingCommandId ?? CommandId.make(yield* (yield* SecureRandom.SecureRandom).uuidV4());
    const stored = yield* update(registry, (current) => {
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
            },
          ];
    });
    const inserted = stored.some((entry) => entry.commandId === commandId);
    if (
      inserted &&
      !activeReplays.has(environmentId) &&
      registry.get(input.shellStatusAtom(environmentId)) === "live"
    ) {
      delayedRetryEnvironments.add(environmentId);
      registry.update(retryTriggerAtom(environmentId), (count) => count + 1);
    }
    return inserted;
  });

  /** Queues the action on the device when its environment is not connected or drops mid-flight. */
  function queueWhenOffline<
    I extends { readonly threadId: ThreadId; readonly commandId?: CommandId },
    CE,
  >(
    command: AtomCommand<Target<I>, ShellCommandReceipt, CE>,
    toAction: (input: I) => PendingThreadTriage["action"],
  ): typeof command {
    return {
      label: command.label,
      run: (registry, target) =>
        Effect.suspend(() => {
          const { environmentId } = target;
          const { threadId } = target.input;
          // Read before sending: the change is judged against what the user saw when acting.
          const snapshot = registry.get(input.sourceSnapshotAtom(environmentId));
          const thread = snapshot?.threads.find((candidate) => candidate.id === threadId);
          return command.run(registry, target).pipe(
            // The server now has a newer decision than the queued one.
            Effect.tap(() =>
              forget(registry, pendingFor(registry, environmentId, threadId)?.commandId),
            ),
            Effect.catchIf(isOfflineOrTransportError, (unavailable) => {
              const action = toAction(target.input);
              const queuedAt = DateTime.nowUnsafe();
              if (
                snapshot == null ||
                thread === undefined ||
                input.apply(thread, action, queuedAt) === thread
              ) {
                return Effect.fail(unavailable);
              }
              return queue(
                registry,
                environmentId,
                thread,
                action,
                queuedAt,
                target.input.commandId,
              ).pipe(
                provideAtomRuntime(registry, input.runtime),
                Effect.exit,
                Effect.flatMap((queued) =>
                  Exit.isSuccess(queued) && queued.value
                    ? Effect.succeed({
                        value: { sequence: snapshot.snapshotSequence },
                        dispatched: undefined,
                      })
                    : Effect.fail(unavailable),
                ),
              );
            }),
          );
        }),
    };
  }

  /**
   * Undo of a queued change removes it from storage first, so a replay that has not reached it
   * skips it; storage decides, so the change removed is the one stored now, also by another tab.
   * Offline that is the whole undo, reported as `cancelledOnDevice`. While the shell is
   * synchronized the environment is asked too, after any send already in its lane.
   */
  function cancelQueued<I extends { readonly threadId: ThreadId }, CE>(
    command: AtomCommand<Target<I>, { readonly sequence: number }, CE>,
    cancels: PendingThreadTriage["action"]["type"],
  ) {
    const cancelled = { sequence: 0, cancelledOnDevice: true } as const;
    return {
      label: command.label,
      run: (registry: AtomRegistry.AtomRegistry, target: Target<I>) =>
        Effect.suspend(() => {
          const { environmentId } = target;
          const { threadId } = target.input;
          const live = registry.get(input.shellStatusAtom(environmentId)) === "live";
          let removed = false;
          const remove = update(registry, (stored) => {
            const kept = stored.filter(
              (entry) =>
                entry.environmentId !== environmentId ||
                entry.threadId !== threadId ||
                entry.action.type !== cancels,
            );
            removed = kept.length !== stored.length;
            return removed ? kept : stored;
          }).pipe(provideAtomRuntime(registry, input.runtime));
          const sent = command.run(registry, target).pipe(
            Effect.tap(() =>
              forget(registry, pendingFor(registry, environmentId, threadId)?.commandId),
            ),
            // The connection dropped before the shell noticed, so nothing was sent.
            Effect.catchIf(isOfflineOrTransportError, (unavailable) =>
              removed ? Effect.succeed(cancelled) : Effect.fail(unavailable),
            ),
          );
          return remove.pipe(
            Effect.flatMap(() => (removed && !live ? Effect.succeed(cancelled) : sent)),
          );
        }),
    };
  }

  return {
    snapshotAtom,
    pendingSyncAtom,
    hydratedAtom,
    pendingEnvironmentIdsAtom,
    pendingTriageAtom,
    applyPendingTriage,
    queueWhenOffline,
    cancelQueued,
  };
}
