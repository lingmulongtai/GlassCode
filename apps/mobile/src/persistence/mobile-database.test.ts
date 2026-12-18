import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

const openDatabaseAsync = vi.hoisted(() => vi.fn());

vi.mock("expo-sqlite", () => ({ openDatabaseAsync }));

import * as MobileDatabase from "./mobile-database";

describe("offline pull request cache", () => {
  const environmentId = "cached-environment" as import("@t3tools/contracts").EnvironmentId;
  const otherEnvironment = "other-environment" as import("@t3tools/contracts").EnvironmentId;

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
        const secondHandle = yield* MobileDatabase.make;
        expect(second.withExclusiveTransactionAsync).not.toHaveBeenCalled();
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
});
