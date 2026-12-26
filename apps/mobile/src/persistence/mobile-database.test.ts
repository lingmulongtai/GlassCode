import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

const openDatabaseAsync = vi.hoisted(() => vi.fn());

vi.mock("expo-sqlite", () => ({ openDatabaseAsync }));

import * as MobileDatabase from "./mobile-database";

describe("offline pull request cache", () => {
  const environmentId =
    "cached-environment" as import("@t3tools/contracts/baseSchemas").EnvironmentId;
  const otherEnvironment =
    "other-environment" as import("@t3tools/contracts/baseSchemas").EnvironmentId;

  async function sqliteDatabase(
    existing?: InstanceType<typeof import("node:sqlite").DatabaseSync>,
  ) {
    const { DatabaseSync } = await import("node:sqlite");
    const sqlite = existing ?? new DatabaseSync(":memory:");
    const withExclusiveTransactionAsync = vi.fn(
      async (run: (transaction: unknown) => Promise<void>) => {
        await run(database);
      },
    );
    const database = {
      execAsync: async (sql: string) => {
        sqlite.exec(sql);
      },
      runAsync: async (sql: string, ...args: Array<string | number>) =>
        sqlite.prepare(sql).run(...args),
      getFirstAsync: async (sql: string, ...args: Array<string | number>) =>
        sqlite.prepare(sql).get(...args),
      getAllAsync: async (sql: string, ...args: Array<string | number>) =>
        sqlite.prepare(sql).all(...args),
      withExclusiveTransactionAsync,
      closeAsync: async () => {
        if (!existing) sqlite.close();
      },
    };
    openDatabaseAsync.mockResolvedValueOnce(database);
    return { sqlite, withExclusiveTransactionAsync };
  }

  it.effect("restores saved records and clears them with the environment", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase());
      const database = yield* MobileDatabase.make;
      yield* database.saveCache(environmentId, "pull-request", "v1:list", 1, '{"entries":[]}');
      yield* database.saveCache(otherEnvironment, "pull-request", "v1:list", 1, "other");
      expect(yield* database.loadCache(environmentId, "pull-request", "v1:list")).toEqual(
        Option.some('{"entries":[]}'),
      );
      yield* database.clearEnvironmentCache(environmentId);
      expect((yield* database.loadCache(environmentId, "pull-request", "v1:list"))._tag).toBe(
        "None",
      );
      expect((yield* database.loadCache(otherEnvironment, "pull-request", "v1:list"))._tag).toBe(
        "Some",
      );
    }),
  );
  it.effect(
    "skips exclusive DDL transaction when user_version already matches schema version",
    () =>
      Effect.gen(function* () {
        const first = yield* Effect.promise(() => sqliteDatabase());
        const firstHandle = yield* MobileDatabase.make;
        expect(first.withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
        yield* firstHandle.savePreferencesJson('{"baseFontSize":16}', 100);

        const second = yield* Effect.promise(() => sqliteDatabase(first.sqlite));
        first.sqlite.exec("PRAGMA foreign_keys = OFF;");
        const secondHandle = yield* MobileDatabase.make;
        expect(second.withExclusiveTransactionAsync).not.toHaveBeenCalled();
        expect(first.sqlite.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
        expect(yield* secondHandle.loadPreferencesJson).toEqual(
          Option.some({ payload: '{"baseFontSize":16}', updatedAt: 100 }),
        );
        first.sqlite.close();
      }),
  );

  it.effect("prunes kind='thread' rows by row-count LRU and keeps read-touched entries warm", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase());
      const database = yield* MobileDatabase.makeWithOptions({
        threadCacheLimits: {
          maxRows: 3,
          maxBytes: 1024 * 1024,
          maxAgeMs: 30 * 24 * 60 * 60_000,
        },
      });
      yield* TestClock.setTime(1_000_000);
      yield* database.saveCache(environmentId, "thread", "thread-1", 6, "payload-1");
      yield* TestClock.adjust("10 seconds");
      yield* database.saveCache(environmentId, "thread", "thread-2", 6, "payload-2");
      yield* TestClock.adjust("10 seconds");
      yield* database.saveCache(environmentId, "thread", "thread-3", 6, "payload-3");

      // Advance >1 hour and read thread-1 so its updated_at touches to MRU.
      yield* TestClock.adjust("2 hours");
      expect(yield* database.loadCache(environmentId, "thread", "thread-1")).toEqual(
        Option.some("payload-1"),
      );

      yield* TestClock.adjust("10 seconds");
      yield* database.saveCache(environmentId, "thread", "thread-4", 6, "payload-4");

      // thread-2 is now the oldest and should be evicted; thread-1, thread-3, thread-4 survive.
      expect(yield* database.loadCache(environmentId, "thread", "thread-1")).toEqual(
        Option.some("payload-1"),
      );
      expect(yield* database.loadCache(environmentId, "thread", "thread-2")).toEqual(Option.none());
      expect(yield* database.loadCache(environmentId, "thread", "thread-3")).toEqual(
        Option.some("payload-3"),
      );
      expect(yield* database.loadCache(environmentId, "thread", "thread-4")).toEqual(
        Option.some("payload-4"),
      );
    }),
  );

  it.effect("prunes kind='thread' rows when cumulative payload bytes exceed maxBytes", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase());
      const database = yield* MobileDatabase.makeWithOptions({
        threadCacheLimits: {
          maxRows: 80,
          maxBytes: 250,
          maxAgeMs: 30 * 24 * 60 * 60_000,
        },
      });
      const payload = "a".repeat(100);
      yield* TestClock.setTime(1_000_000);
      yield* database.saveCache(environmentId, "thread", "t-1", 6, payload);
      yield* TestClock.adjust("1 second");
      yield* database.saveCache(environmentId, "thread", "t-2", 6, payload);
      yield* TestClock.adjust("1 second");
      yield* database.saveCache(environmentId, "thread", "t-3", 6, payload);

      // 300 > 250 bytes, so oldest row (t-1) is pruned while t-2 and t-3 remain (200 bytes).
      expect(yield* database.loadCache(environmentId, "thread", "t-1")).toEqual(Option.none());
      expect(yield* database.loadCache(environmentId, "thread", "t-2")).toEqual(
        Option.some(payload),
      );
      expect(yield* database.loadCache(environmentId, "thread", "t-3")).toEqual(
        Option.some(payload),
      );
      const summary = yield* database.inspectCaches;
      expect(summary).toEqual([
        { environmentId, kind: "thread", recordCount: 2, payloadBytes: 200 },
      ]);
    }),
  );

  it.effect("prunes and hides kind='thread' rows older than maxAgeMs", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase());
      const database = yield* MobileDatabase.make;
      yield* TestClock.setTime(1_000_000);
      yield* database.saveCache(environmentId, "thread", "stale-thread", 6, "old-payload");

      yield* TestClock.adjust("31 days");
      // Expired row is invisible on read even before the next write.
      expect(yield* database.loadCache(environmentId, "thread", "stale-thread")).toEqual(
        Option.none(),
      );

      yield* database.saveCache(environmentId, "thread", "fresh-thread", 6, "new-payload");
      const summary = yield* database.inspectCaches;
      expect(summary).toEqual([
        {
          environmentId,
          kind: "thread",
          recordCount: 1,
          payloadBytes: "new-payload".length,
        },
      ]);
    }),
  );

  it.effect(
    "trims pull-request caches by expiry, count, and UTF-8 bytes without touching other scopes",
    () =>
      Effect.gen(function* () {
        const { sqlite } = yield* Effect.promise(() => sqliteDatabase());
        const database = yield* MobileDatabase.make;
        const now = 1_700_000_000_000;
        yield* TestClock.setTime(now);

        const insert = sqlite.prepare(
          `INSERT INTO client_cache (environment_id, kind, cache_key, schema_version, payload, updated_at)
         VALUES (?, ?, ?, 1, ?, ?)`,
        );
        // 30-day expired entry and other environment / kind entries that must be untouched.
        insert.run(
          environmentId,
          "pull-request",
          "expired",
          "old",
          now - 30 * 24 * 60 * 60_000 - 1,
        );
        insert.run(
          otherEnvironment,
          "pull-request",
          "other-env",
          "x".repeat(1024),
          now - 40 * 24 * 60 * 60_000,
        );
        insert.run(environmentId, "other-kind", "other-kind", "keep", now - 40 * 24 * 60 * 60_000);

        // Fill 8 entries of 4 MiB each using 4-byte UTF-8 emojis (1,048,576 code points = 4 MiB)
        // plus tied timestamps to exercise deterministic `ORDER BY updated_at DESC, cache_key` eviction.
        const fourMibUtf8 = "😀".repeat(1024 * 1024);
        for (let index = 0; index < 8; index += 1) {
          insert.run(environmentId, "pull-request", `patch-${index}`, fourMibUtf8, now - 1_000);
        }

        // Adding a newest entry pushes total over 32 MiB, evicting the expired entry and `patch-7` (highest key on tie).
        yield* database.saveCache(environmentId, "pull-request", "newest", 1, "ok");

        const remaining = (
          sqlite
            .prepare(
              "SELECT cache_key FROM client_cache WHERE environment_id = ? AND kind = 'pull-request' ORDER BY cache_key",
            )
            .all(environmentId) as Array<{ readonly cache_key: string }>
        ).map((row) => row.cache_key);

        expect(remaining).toEqual([
          "newest",
          "patch-0",
          "patch-1",
          "patch-2",
          "patch-3",
          "patch-4",
          "patch-5",
          "patch-6",
        ]);

        // Verify other environment and other kind rows survived intact.
        const untouched = sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM client_cache WHERE environment_id = ? OR kind = ?",
          )
          .get(otherEnvironment, "other-kind") as { readonly count: number };
        expect(untouched.count).toBe(2);

        // Verify 256-row cap with small entries.
        yield* database.clearCacheKind(environmentId, "pull-request");
        for (let index = 0; index < 257; index += 1) {
          insert.run(
            environmentId,
            "pull-request",
            `row-${String(index).padStart(3, "0")}`,
            "x",
            now - 1_000,
          );
        }
        yield* database.saveCache(environmentId, "pull-request", "row-top", 1, "x");
        const countRow = sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM client_cache WHERE environment_id = ? AND kind = 'pull-request'",
          )
          .get(environmentId) as { readonly count: number };
        expect(countRow.count).toBe(256);
      }),
  );

  it.effect("skips schema migration on reopen once user_version is current", () =>
    Effect.gen(function* () {
      const { DatabaseSync } = yield* Effect.promise(() => import("node:sqlite"));
      const sqlite = new DatabaseSync(":memory:");
      sqlite.exec("PRAGMA user_version = 1");
      const withExclusiveTransactionAsync = vi.fn(
        async (run: (transaction: unknown) => Promise<void>) => {
          await run(database);
        },
      );
      const database = {
        execAsync: async (sql: string) => {
          sqlite.exec(sql);
        },
        runAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).run(...args),
        getFirstAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).get(...args),
        getAllAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).all(...args),
        withExclusiveTransactionAsync,
        closeAsync: async () => undefined,
      };
      openDatabaseAsync.mockResolvedValueOnce(database).mockResolvedValueOnce(database);

      const first = yield* MobileDatabase.make;
      yield* first.saveCache(environmentId, "shell", "snapshot", 1, '{"ok":true}');
      expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);

      const reopened = yield* MobileDatabase.make;
      expect(withExclusiveTransactionAsync).toHaveBeenCalledTimes(1);
      expect(yield* reopened.loadCache(environmentId, "shell", "snapshot")).toEqual(
        Option.some('{"ok":true}'),
      );
      sqlite.close();
    }),
  );

  it.effect("skips window-function prune queries on repeated writes well below cache limits", () =>
    Effect.gen(function* () {
      const { DatabaseSync } = yield* Effect.promise(() => import("node:sqlite"));
      const sqlite = new DatabaseSync(":memory:");
      let pruneDeleteCalls = 0;
      const database = {
        execAsync: async (sql: string) => {
          sqlite.exec(sql);
        },
        runAsync: async (sql: string, ...args: Array<string | number>) => {
          if (sql.includes("ROW_NUMBER() OVER")) pruneDeleteCalls += 1;
          return sqlite.prepare(sql).run(...args);
        },
        getFirstAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).get(...args),
        getAllAsync: async (sql: string, ...args: Array<string | number>) =>
          sqlite.prepare(sql).all(...args),
        withExclusiveTransactionAsync: async (run: (transaction: unknown) => Promise<void>) => {
          await run(database);
        },
        closeAsync: async () => {
          sqlite.close();
        },
      };
      openDatabaseAsync.mockResolvedValueOnce(database);

      const handle = yield* MobileDatabase.make;
      yield* TestClock.setTime(1_000_000);
      for (let index = 0; index < 8; index += 1) {
        yield* handle.saveCache(environmentId, "thread", `t-${index}`, 6, "small");
      }
      // First write initializes & prunes once; writes 2..8 stay well under limits and skip pruning.
      expect(pruneDeleteCalls).toBe(1);
      // 9th write hits the periodic prune interval (8 writes since last prune).
      yield* handle.saveCache(environmentId, "thread", "t-8", 6, "small");
      expect(pruneDeleteCalls).toBe(2);
    }),
  );

  it.effect("clears knownKeys when a prune evicts the just-written oversized entry", () =>
    Effect.gen(function* () {
      yield* Effect.promise(() => sqliteDatabase());
      const database = yield* MobileDatabase.makeWithOptions({
        threadCacheLimits: {
          maxRows: 1,
          maxBytes: 10,
          maxAgeMs: 30 * 24 * 60 * 60_000,
        },
      });
      yield* TestClock.setTime(1_000_000);

      // Oversized payload is evicted immediately, leaving 0 rows in the scope.
      yield* database.saveCache(environmentId, "thread", "t-1", 6, "x".repeat(20));
      expect(yield* database.loadCache(environmentId, "thread", "t-1")).toEqual(Option.none());

      // Writing t-1 again must increment estimatedRows to 1 so a second key triggers pruning.
      yield* TestClock.adjust("1 second");
      yield* database.saveCache(environmentId, "thread", "t-1", 6, "ok");
      yield* TestClock.adjust("1 second");
      yield* database.saveCache(environmentId, "thread", "t-2", 6, "ok");

      expect(yield* database.loadCache(environmentId, "thread", "t-1")).toEqual(Option.none());
      expect(yield* database.loadCache(environmentId, "thread", "t-2")).toEqual(Option.some("ok"));
      expect(yield* database.inspectCaches).toEqual([
        { environmentId, kind: "thread", recordCount: 1, payloadBytes: 2 },
      ]);
    }),
  );
});
