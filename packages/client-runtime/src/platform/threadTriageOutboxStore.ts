import {
  CommandId,
  EnvironmentId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

export const PendingThreadTriage = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  commandId: CommandId,
  action: Schema.Union([
    Schema.Struct({ type: Schema.Literal("settle") }),
    Schema.Struct({ type: Schema.Literal("snooze"), snoozedUntil: Schema.String }),
  ]),
  queuedAt: Schema.DateTimeUtcFromString,
  /** Legacy fingerprint kept for backwards compatibility with previously persisted entries. */
  seen: Schema.String,
  seenRunId: Schema.optionalKey(Schema.NullOr(RunId)),
  seenPendingRequestId: Schema.optionalKey(Schema.NullOr(RuntimeRequestId)),
  seenSettledOverride: Schema.optionalKey(Schema.NullOr(Schema.Literals(["settled", "active"]))),
  seenUnsettledAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
  seenSnoozedAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
  seenPinnedAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
  /** Persisted before replay sends the entry so undo cannot assume it never reached the server. */
  attempted: Schema.optionalKey(Schema.Boolean),
});
export type PendingThreadTriage = typeof PendingThreadTriage.Type;
export type PendingThreadTriages = ReadonlyArray<PendingThreadTriage>;

const StoredEnvelope = Schema.fromJsonString(
  Schema.Struct({ entries: Schema.Array(Schema.Unknown) }),
);
const Stored = Schema.fromJsonString(Schema.Struct({ entries: Schema.Array(PendingThreadTriage) }));
const decodeEnvelope = Schema.decodeUnknownExit(StoredEnvelope);
const decodeEntry = Schema.decodeUnknownExit(PendingThreadTriage);
const encodeStored = Schema.encodeSync(Stored);

function decodeStoredEntries(raw: string | null): PendingThreadTriages {
  if (raw === null) return [];
  const envelope = decodeEnvelope(raw);
  if (Exit.isFailure(envelope)) return [];
  const entries: Array<PendingThreadTriage> = [];
  // Decode individually so one malformed entry never wipes other queued offline actions.
  for (const candidate of envelope.value.entries) {
    const decoded = decodeEntry(candidate);
    if (Exit.isSuccess(decoded)) entries.push(decoded.value);
  }
  return entries;
}

export class ThreadTriageOutboxStorageError extends Schema.TaggedError<ThreadTriageOutboxStorageError>()(
  "ThreadTriageOutboxStorageError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not save the change for later sync.";
  }
}

/**
 * Settle and snooze taken while an environment is offline, kept apart from the environment
 * cache so clearing the cache does not drop them. Removing the environment does.
 */
export interface ThreadTriageOutboxStoreShape {
  /** Stores `change(stored)` in one step and returns it. Returning `stored` itself only reads. */
  readonly update: (
    change: (stored: PendingThreadTriages) => PendingThreadTriages,
  ) => Effect.Effect<PendingThreadTriages, ThreadTriageOutboxStorageError>;
  readonly clearEnvironment: (
    environmentId: EnvironmentId,
  ) => Effect.Effect<void, ThreadTriageOutboxStorageError>;
  /** Emits when another writer, such as another tab, changed what is stored. */
  readonly changes: Stream.Stream<void>;
}

/**
 * `modify` replaces the stored text with `next(stored)`, or keeps it when that is null. Text that
 * no longer decodes reads as empty. `changes` defaults to none, for a store with one writer.
 */
export function makeThreadTriageOutboxStore(
  modify: (
    next: (stored: string | null) => string | null,
  ) => Effect.Effect<void, ThreadTriageOutboxStorageError>,
  changes: Stream.Stream<void> = Stream.empty,
): ThreadTriageOutboxStoreShape {
  // Platforms whose `modify` reads and writes in separate steps rely on this to not interleave.
  const lock = Semaphore.makeUnsafe(1);
  const update: ThreadTriageOutboxStoreShape["update"] = (change) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        let result: PendingThreadTriages = [];
        return modify((raw) => {
          const stored = decodeStoredEntries(raw);
          result = change(stored);
          return result === stored ? null : encodeStored({ entries: result });
        }).pipe(Effect.map(() => result));
      }),
    );
  return {
    update,
    changes,
    clearEnvironment: (environmentId) =>
      update((stored) =>
        stored.some((entry) => entry.environmentId === environmentId)
          ? stored.filter((entry) => entry.environmentId !== environmentId)
          : stored,
      ).pipe(Effect.asVoid),
  };
}

export class ThreadTriageOutboxStore extends Context.Reference<ThreadTriageOutboxStoreShape>(
  "@t3tools/client-runtime/state/ThreadTriageOutboxStore",
  {
    defaultValue: () => {
      let value: string | null = null;
      return makeThreadTriageOutboxStore((next) =>
        Effect.sync(() => {
          value = next(value) ?? value;
        }),
      );
    },
  },
) {}
