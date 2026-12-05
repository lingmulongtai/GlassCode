import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
});
