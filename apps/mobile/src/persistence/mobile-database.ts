import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SQLiteDatabase } from "expo-sqlite";

import { decompressText } from "../native/textCompression";

const DATABASE_NAME = "t3code-client.db";
const DATABASE_SCHEMA_VERSION = 2;

export interface CachePruneLimits {
  readonly maxRows: number;
  readonly maxBytes: number;
  readonly maxAgeMs: number;
}

const PULL_REQUEST_CACHE_LIMITS = {
  maxRows: 256,
  maxBytes: 32 * 1024 * 1024,
  maxAgeMs: 30 * 24 * 60 * 60_000,
  maxEntryBytes: 4 * 1024 * 1024,
} as const;

export const THREAD_CACHE_LIMITS: CachePruneLimits = {
  maxRows: 80,
  maxBytes: 48 * 1024 * 1024,
  maxAgeMs: 30 * 24 * 60 * 60_000,
};

const THREAD_CACHE_TOUCH_INTERVAL_MS = 60 * 60_000;
const CACHE_PRUNE_WRITE_INTERVAL = 8;

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

interface CacheScopePruneState {
  estimatedRows: number;
  estimatedBytes: number;
  oldestUpdatedAt: number;
  writesSincePrune: number;
  readonly knownKeys: Set<string>;
}

export const ClientCacheKind = Schema.Literals([
  "shell",
  "thread",
  "server-config",
  "vcs-refs",
  "project-favicon",
  "pull-request",
]);
export type ClientCacheKind = typeof ClientCacheKind.Type;

export interface ClientCacheSummaryRow {
  readonly environmentId: EnvironmentId;
  readonly kind: ClientCacheKind;
  readonly recordCount: number;
  readonly payloadBytes: number;
}

export interface StoredPreferencesJson {
  readonly payload: string;
  readonly updatedAt: number;
}

const ClientCacheSummaryRows = Schema.Array(
  Schema.Struct({
    environmentId: Schema.String,
    kind: ClientCacheKind,
    recordCount: Schema.Number,
    payloadBytes: Schema.Number,
  }),
);
const decodeClientCacheSummaryRows = Schema.decodeUnknownEffect(ClientCacheSummaryRows);

const MobileDatabaseOperation = Schema.Literals([
  "open",
  "close",
  "migrate",
  "load-cache",
  "list-cache",
  "save-cache",
  "remove-cache",
  "clear-cache-kind",
  "clear-environment-cache",
  "clear-all-caches",
  "inspect-caches",
  "load-preferences",
  "save-preferences",
]);

export class MobileDatabaseError extends Schema.TaggedError<MobileDatabaseError>()(
  "MobileDatabaseError",
  {
    operation: MobileDatabaseOperation,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Mobile database operation failed: ${this.operation}.`;
  }
}

function databaseError(operation: typeof MobileDatabaseOperation.Type) {
  return (cause: unknown) => new MobileDatabaseError({ operation, cause });
}

export class MobileDatabase extends Context.Service<
  MobileDatabase,
  {
    readonly loadCache: (
      environmentId: EnvironmentId,
      kind: ClientCacheKind,
      cacheKey: string,
    ) => Effect.Effect<Option.Option<string>, MobileDatabaseError>;
    readonly listCache: (
      kind: ClientCacheKind,
    ) => Effect.Effect<ReadonlyArray<string>, MobileDatabaseError>;
    readonly saveCache: (
      environmentId: EnvironmentId,
      kind: ClientCacheKind,
      cacheKey: string,
      schemaVersion: number,
      payload: string | Uint8Array,
    ) => Effect.Effect<void, MobileDatabaseError>;
    readonly removeCache: (
      environmentId: EnvironmentId,
      kind: ClientCacheKind,
      cacheKey: string,
    ) => Effect.Effect<void, MobileDatabaseError>;
    readonly clearCacheKind: (
      environmentId: EnvironmentId,
      kind: ClientCacheKind,
    ) => Effect.Effect<void, MobileDatabaseError>;
    readonly clearEnvironmentCache: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<void, MobileDatabaseError>;
    readonly clearAllCaches: Effect.Effect<void, MobileDatabaseError>;
    readonly inspectCaches: Effect.Effect<
      ReadonlyArray<ClientCacheSummaryRow>,
      MobileDatabaseError
    >;
    readonly loadPreferencesJson: Effect.Effect<
      Option.Option<StoredPreferencesJson>,
      MobileDatabaseError
    >;
    readonly savePreferencesJson: (
      payload: string,
      updatedAt: number,
    ) => Effect.Effect<void, MobileDatabaseError>;
  }
>()("@t3tools/mobile/persistence/mobile-database/MobileDatabase") {}

// Synchronous in Metro/Hermes so native SQLite open starts before App's UI module graph evaluates;
// kept lazy inside a function so Node tests importing this module never load expo-sqlite.
function openSqliteDatabase(): Promise<SQLiteDatabase> {
  try {
    const SQLite = require("expo-sqlite") as typeof import("expo-sqlite");
    return SQLite.openDatabaseAsync(DATABASE_NAME);
  } catch {
    return import("expo-sqlite").then((SQLite) => SQLite.openDatabaseAsync(DATABASE_NAME));
  }
}

type DatabaseReady =
  | { readonly _tag: "Success"; readonly database: SQLiteDatabase }
  | { readonly _tag: "Failure"; readonly error: MobileDatabaseError };

const makeLazy = Effect.fn("MobileDatabase.make")(function* (options?: {
  readonly threadCacheLimits?: CachePruneLimits;
}) {
  const threadCacheLimits = options?.threadCacheLimits ?? THREAD_CACHE_LIMITS;
  const limitsForKind = (kind: ClientCacheKind): CachePruneLimits | null =>
    kind === "pull-request"
      ? PULL_REQUEST_CACHE_LIMITS
      : kind === "thread"
        ? threadCacheLimits
        : null;
  const scopePruneStates = new Map<string, CacheScopePruneState>();
  const scopeKeyFor = (environmentId: EnvironmentId, kind: ClientCacheKind) =>
    `${environmentId}\u0000${kind}`;
  const clearScopePruneState = (environmentId: EnvironmentId, kind?: ClientCacheKind) => {
    if (kind !== undefined) {
      scopePruneStates.delete(scopeKeyFor(environmentId, kind));
      return;
    }
    const prefix = `${environmentId}\u0000`;
    for (const key of scopePruneStates.keys()) {
      if (key.startsWith(prefix)) scopePruneStates.delete(key);
    }
  };
  let closed = false;
  let openedDatabase: SQLiteDatabase | null = null;

  const readyPromise: Promise<DatabaseReady> = (async (): Promise<DatabaseReady> => {
    let database: SQLiteDatabase;
    try {
      database = await openSqliteDatabase();
    } catch (cause) {
      return { _tag: "Failure", error: databaseError("open")(cause) };
    }
    if (closed) {
      await database.closeAsync().catch(() => undefined);
      return { _tag: "Failure", error: databaseError("close")(new Error("Database closed.")) };
    }
    openedDatabase = database;
    try {
      await database.execAsync("PRAGMA foreign_keys = ON;");
      const schema = await database.getFirstAsync<{ readonly user_version: number }>(
        "PRAGMA user_version",
      );
      if ((schema?.user_version ?? 0) < DATABASE_SCHEMA_VERSION) {
        await database.execAsync("PRAGMA journal_mode = WAL;");
        await database.withExclusiveTransactionAsync(async (transaction) => {
          await transaction.execAsync(`
                CREATE TABLE IF NOT EXISTS client_cache (
                  environment_id TEXT NOT NULL,
                  kind TEXT NOT NULL,
                  cache_key TEXT NOT NULL,
                  schema_version INTEGER NOT NULL,
                  payload TEXT NOT NULL,
                  updated_at INTEGER NOT NULL,
                  PRIMARY KEY (environment_id, kind, cache_key)
                ) WITHOUT ROWID;

                CREATE INDEX IF NOT EXISTS client_cache_environment_updated
                  ON client_cache (environment_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS client_preferences (
                  singleton INTEGER PRIMARY KEY NOT NULL CHECK (singleton = 1),
                  payload TEXT NOT NULL,
                  updated_at INTEGER NOT NULL
                );
              `);
        });
        await database.execAsync(`PRAGMA user_version = ${DATABASE_SCHEMA_VERSION};`);
      }
      return { _tag: "Success", database };
    } catch (cause) {
      return { _tag: "Failure", error: databaseError("migrate")(cause) };
    }
  })();

  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      closed = true;
      const ready = await readyPromise;
      const handle = openedDatabase ?? (ready._tag === "Success" ? ready.database : null);
      if (handle !== null) {
        await handle.closeAsync().catch(() => undefined);
      }
    }),
  );

  const withDatabase = <A>(
    operation: typeof MobileDatabaseOperation.Type,
    run: (database: SQLiteDatabase) => Promise<A>,
  ): Effect.Effect<A, MobileDatabaseError> =>
    Effect.promise(() => readyPromise).pipe(
      Effect.flatMap((ready) =>
        ready._tag === "Failure"
          ? Effect.fail(ready.error)
          : Effect.tryPromise({
              try: () => run(ready.database),
              catch: databaseError(operation),
            }),
      ),
    );

  return {
    readyPromise,
    service: MobileDatabase.of({
      loadCache: Effect.fn("MobileDatabase.loadCache")(function* (environmentId, kind, cacheKey) {
        const now = yield* Clock.currentTimeMillis;
        const limits = limitsForKind(kind);
        const row = yield* withDatabase("load-cache", async (database) => {
          const found =
            limits === null
              ? await database.getFirstAsync<{
                  readonly payload: string | Uint8Array;
                  readonly updated_at: number;
                }>(
                  `SELECT payload, updated_at
                   FROM client_cache
                   WHERE environment_id = ? AND kind = ? AND cache_key = ?`,
                  environmentId,
                  kind,
                  cacheKey,
                )
              : await database.getFirstAsync<{
                  readonly payload: string | Uint8Array;
                  readonly updated_at: number;
                }>(
                  `SELECT payload, updated_at
                   FROM client_cache
                   WHERE environment_id = ? AND kind = ? AND cache_key = ?
                     AND updated_at >= ?`,
                  environmentId,
                  kind,
                  cacheKey,
                  now - limits.maxAgeMs,
                );
          if (found == null) return null;
          const payload =
            found.payload instanceof Uint8Array
              ? await decompressText(found.payload)
              : found.payload;
          return payload == null ? null : { payload, updated_at: found.updated_at };
        });
        if (
          row != null &&
          kind === "thread" &&
          now - row.updated_at >= THREAD_CACHE_TOUCH_INTERVAL_MS
        ) {
          yield* withDatabase("save-cache", (database) =>
            database.runAsync(
              `UPDATE client_cache
               SET updated_at = ?
               WHERE environment_id = ? AND kind = 'thread' AND cache_key = ?`,
              now,
              environmentId,
              cacheKey,
            ),
          ).pipe(Effect.ignore);
        }
        return Option.fromNullishOr(row?.payload);
      }),
      listCache: Effect.fn("MobileDatabase.listCache")((kind) =>
        withDatabase("list-cache", (database) =>
          database.getAllAsync<{ readonly payload: string }>(
            "SELECT payload FROM client_cache WHERE kind = ? ORDER BY updated_at",
            kind,
          ),
        ).pipe(Effect.map((rows) => rows.map((row) => row.payload))),
      ),
      saveCache: Effect.fn("MobileDatabase.saveCache")(
        function* (environmentId, kind, cacheKey, schemaVersion, payload) {
          const now = yield* Clock.currentTimeMillis;
          const limits = limitsForKind(kind);
          const payloadBytes =
            limits !== null
              ? typeof payload === "string"
                ? utf8ByteLength(payload)
                : payload.byteLength
              : 0;
          // Bound offline PR caches to 32 MiB and 256 responses per environment; reject huge diffs that would evict everything.
          if (kind === "pull-request" && payloadBytes > PULL_REQUEST_CACHE_LIMITS.maxEntryBytes) {
            return;
          }
          yield* withDatabase("save-cache", async (database) => {
            await database.runAsync(
              `INSERT INTO client_cache
                (environment_id, kind, cache_key, schema_version, payload, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (environment_id, kind, cache_key) DO UPDATE SET
                 schema_version = excluded.schema_version,
                 payload = excluded.payload,
                 updated_at = excluded.updated_at`,
              environmentId,
              kind,
              cacheKey,
              schemaVersion,
              payload,
              now,
            );
            if (limits === null) return;
            const scopeKey = scopeKeyFor(environmentId, kind);
            const state = scopePruneStates.get(scopeKey);
            const nextEstimatedRows =
              state === undefined
                ? Number.POSITIVE_INFINITY
                : state.estimatedRows + (state.knownKeys.has(cacheKey) ? 0 : 1);
            const nextEstimatedBytes =
              state === undefined ? Number.POSITIVE_INFINITY : state.estimatedBytes + payloadBytes;
            const shouldPrune =
              state === undefined ||
              state.writesSincePrune + 1 >= CACHE_PRUNE_WRITE_INTERVAL ||
              nextEstimatedRows > limits.maxRows ||
              nextEstimatedBytes > limits.maxBytes ||
              now - state.oldestUpdatedAt > limits.maxAgeMs;
            if (!shouldPrune) {
              state.estimatedRows = nextEstimatedRows;
              state.estimatedBytes = nextEstimatedBytes;
              state.writesSincePrune += 1;
              state.knownKeys.add(cacheKey);
              return;
            }
            await database.runAsync(
              `DELETE FROM client_cache WHERE environment_id = ? AND kind = ?
                 AND cache_key IN (
                   SELECT cache_key FROM (
                     SELECT cache_key, updated_at,
                       ROW_NUMBER() OVER (ORDER BY updated_at DESC, cache_key) AS position,
                       -- octet_length counts UTF-8 bytes without copying each diff like CAST(payload AS BLOB).
                       SUM(octet_length(payload)) OVER (
                         ORDER BY updated_at DESC, cache_key
                       ) AS total_bytes
                     FROM client_cache WHERE environment_id = ? AND kind = ?
                   ) WHERE position > ? OR total_bytes > ? OR updated_at < ?
                 )`,
              environmentId,
              kind,
              environmentId,
              kind,
              limits.maxRows,
              limits.maxBytes,
              now - limits.maxAgeMs,
            );
            const summary = await database.getFirstAsync<{
              readonly rowCount: number;
              readonly totalBytes: number;
              readonly oldestUpdatedAt: number | null;
            }>(
              `SELECT
                 COUNT(*) AS rowCount,
                 COALESCE(SUM(octet_length(payload)), 0) AS totalBytes,
                 MIN(updated_at) AS oldestUpdatedAt
               FROM client_cache
               WHERE environment_id = ? AND kind = ?`,
              environmentId,
              kind,
            );
            const rowCount = summary?.rowCount ?? 0;
            scopePruneStates.set(scopeKey, {
              estimatedRows: rowCount,
              estimatedBytes: summary?.totalBytes ?? 0,
              oldestUpdatedAt: summary?.oldestUpdatedAt ?? now,
              writesSincePrune: 0,
              knownKeys: rowCount === 0 ? new Set() : new Set([cacheKey]),
            });
          }).pipe(Effect.asVoid);
        },
      ),
      removeCache: Effect.fn("MobileDatabase.removeCache")((environmentId, kind, cacheKey) =>
        withDatabase("remove-cache", (database) =>
          database.runAsync(
            `DELETE FROM client_cache
                   WHERE environment_id = ? AND kind = ? AND cache_key = ?`,
            environmentId,
            kind,
            cacheKey,
          ),
        ).pipe(
          Effect.tap(() => Effect.sync(() => clearScopePruneState(environmentId, kind))),
          Effect.asVoid,
        ),
      ),
      clearCacheKind: Effect.fn("MobileDatabase.clearCacheKind")((environmentId, kind) =>
        withDatabase("clear-cache-kind", (database) =>
          database.runAsync(
            "DELETE FROM client_cache WHERE environment_id = ? AND kind = ?",
            environmentId,
            kind,
          ),
        ).pipe(
          Effect.tap(() => Effect.sync(() => clearScopePruneState(environmentId, kind))),
          Effect.asVoid,
        ),
      ),
      clearEnvironmentCache: Effect.fn("MobileDatabase.clearEnvironmentCache")((environmentId) =>
        withDatabase("clear-environment-cache", (database) =>
          database.runAsync("DELETE FROM client_cache WHERE environment_id = ?", environmentId),
        ).pipe(
          Effect.tap(() => Effect.sync(() => clearScopePruneState(environmentId))),
          Effect.asVoid,
        ),
      ),
      clearAllCaches: withDatabase("clear-all-caches", (database) =>
        database.runAsync("DELETE FROM client_cache"),
      ).pipe(
        Effect.tap(() => Effect.sync(() => scopePruneStates.clear())),
        Effect.asVoid,
      ),
      inspectCaches: withDatabase("inspect-caches", (database) =>
        database.getAllAsync<unknown>(`
              SELECT
                environment_id AS environmentId,
                kind,
                COUNT(*) AS recordCount,
                COALESCE(SUM(LENGTH(CAST(payload AS BLOB))), 0) AS payloadBytes
              FROM client_cache
              GROUP BY environment_id, kind
              ORDER BY environment_id, kind
            `),
      ).pipe(
        Effect.flatMap((rows) =>
          decodeClientCacheSummaryRows(rows).pipe(Effect.mapError(databaseError("inspect-caches"))),
        ),
        Effect.map((rows): ReadonlyArray<ClientCacheSummaryRow> =>
          rows.map((row) => ({
            environmentId: row.environmentId as EnvironmentId,
            kind: row.kind,
            recordCount: row.recordCount,
            payloadBytes: row.payloadBytes,
          })),
        ),
      ),
      loadPreferencesJson: withDatabase("load-preferences", (database) =>
        database.getFirstAsync<StoredPreferencesJson>(
          `SELECT payload, updated_at AS updatedAt
               FROM client_preferences
               WHERE singleton = 1`,
        ),
      ).pipe(Effect.map(Option.fromNullishOr)),
      savePreferencesJson: Effect.fn("MobileDatabase.savePreferencesJson")((payload, updatedAt) =>
        withDatabase("save-preferences", (database) =>
          database.runAsync(
            `INSERT INTO client_preferences (singleton, payload, updated_at)
                 VALUES (1, ?, ?)
                 ON CONFLICT (singleton) DO UPDATE SET
                   payload = excluded.payload,
                   updated_at = excluded.updated_at`,
            payload,
            updatedAt,
          ),
        ).pipe(Effect.asVoid),
      ),
    }),
  };
});

export function makeWithOptions(options?: { readonly threadCacheLimits?: CachePruneLimits }) {
  return makeLazy(options).pipe(
    Effect.flatMap(({ readyPromise, service }) =>
      Effect.promise(() => readyPromise).pipe(Effect.as(service)),
    ),
  );
}

export const make = makeWithOptions();

export const layer = Layer.effect(
  MobileDatabase,
  makeLazy().pipe(Effect.map(({ service }) => service)),
);
