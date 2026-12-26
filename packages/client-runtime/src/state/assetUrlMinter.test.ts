import { describe, expect, it } from "@effect/vitest";
import {
  type AssetCreateUrlInput,
  type AssetCreateUrlsInput,
  type AssetCreateUrlsItemResult,
  AssetWorkspaceAssetNotFoundError,
} from "@t3tools/contracts/assets";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as RpcClientError from "effect/rpc/RpcClientError";

import {
  AVAILABLE_CONNECTION_STATE,
  type PreparedConnection,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { yieldToHostTimer } from "../platform/hostYield.ts";
import type * as RpcSession from "../rpc/session.ts";
import * as AssetUrlMinter from "./assetUrlMinter.ts";

const makeTestSupervisor = Effect.fn("TestAssetUrlMinter.makeSupervisor")(function* (
  environmentId: EnvironmentId,
  session: RpcSession.RpcSession,
) {
  return EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: new PrimaryConnectionTarget({
      environmentId,
      label: environmentId,
      httpBaseUrl: "https://assets.example.test",
      wsBaseUrl: "wss://assets.example.test",
    }),
    state: yield* SubscriptionRef.make<SupervisorConnectionState>({
      ...AVAILABLE_CONNECTION_STATE,
      desired: true,
      network: "online",
      phase: "connected",
      attempt: 1,
      generation: 1,
    }),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(Option.none()),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
});

describe("AssetUrlMinter batching", () => {
  const envId = EnvironmentId.make("batch-env");
  const threadId = ThreadId.make("thread-batch");

  it.effect("coalesces 20 same-tick mint calls into 1 assets.createUrls RPC", () =>
    Effect.gen(function* () {
      const batchCalls: Array<AssetCreateUrlsInput> = [];
      const unaryCalls: Array<AssetCreateUrlInput> = [];
      const session = {
        client: {
          [WS_METHODS.assetsCreateUrl]: (input: AssetCreateUrlInput) =>
            Effect.sync(() => {
              unaryCalls.push(input);
              return { relativeUrl: "/api/assets/unary/file.png", expiresAt: 4_000_000_000_000 };
            }),
          [WS_METHODS.assetsCreateUrls]: (input: AssetCreateUrlsInput) =>
            Effect.sync(() => {
              batchCalls.push(input);
              return {
                results: input.resources.map((resource, index): AssetCreateUrlsItemResult => ({
                  ok: true,
                  value: {
                    relativeUrl: `/api/assets/batch-${index}/${resource._tag === "media-file" ? resource.path : "item"}`,
                    expiresAt: 4_000_000_000_000,
                  },
                })),
              };
            }),
        },
      } as unknown as RpcSession.RpcSession;

      const supervisor = yield* makeTestSupervisor(envId, session);
      const minter = yield* AssetUrlMinter.AssetUrlMinter;
      const results = yield* Effect.all(
        Array.from({ length: 20 }, (_, index) =>
          minter.mint({
            resource: {
              _tag: "media-file",
              threadId,
              path: `photo-${index}.png`,
            },
          }),
        ),
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor));

      expect(unaryCalls).toHaveLength(0);
      expect(batchCalls).toHaveLength(1);
      expect(batchCalls[0]!.resources).toHaveLength(20);
      expect(results.map((item) => item.relativeUrl)).toEqual(
        Array.from({ length: 20 }, (_, index) => `/api/assets/batch-${index}/photo-${index}.png`),
      );
    }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );

  it.effect("splits >ASSET_URL_BATCH_MAX_SIZE same-tick calls into bounded batches", () =>
    Effect.gen(function* () {
      const batchSizes: Array<number> = [];
      const session = {
        client: {
          [WS_METHODS.assetsCreateUrl]: () =>
            Effect.die("unary should not be called for batched calls"),
          [WS_METHODS.assetsCreateUrls]: (input: AssetCreateUrlsInput) =>
            Effect.sync(() => {
              batchSizes.push(input.resources.length);
              return {
                results: input.resources.map((resource): AssetCreateUrlsItemResult => ({
                  ok: true,
                  value: {
                    relativeUrl: `/api/assets/b/${resource._tag === "media-file" ? resource.path : "item"}`,
                    expiresAt: 4_000_000_000_000,
                  },
                })),
              };
            }),
        },
      } as unknown as RpcSession.RpcSession;

      const supervisor = yield* makeTestSupervisor(envId, session);
      const minter = yield* AssetUrlMinter.AssetUrlMinter;
      const total = AssetUrlMinter.ASSET_URL_BATCH_MAX_SIZE + 8;
      const results = yield* Effect.all(
        Array.from({ length: total }, (_, index) =>
          minter.mint({
            resource: { _tag: "media-file", threadId, path: `img-${index}.png` },
          }),
        ),
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor));

      expect(batchSizes).toEqual([AssetUrlMinter.ASSET_URL_BATCH_MAX_SIZE, 8]);
      expect(results).toHaveLength(total);
    }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );

  it.effect("resolves valid items and rejects only failed items on partial batch failure", () =>
    Effect.gen(function* () {
      const missingResource = {
        _tag: "media-file" as const,
        threadId,
        path: "missing.png",
      };
      const session = {
        client: {
          [WS_METHODS.assetsCreateUrl]: () =>
            Effect.die("unary should not be called when batch succeeds"),
          [WS_METHODS.assetsCreateUrls]: (input: AssetCreateUrlsInput) =>
            Effect.sync(() => ({
              results: input.resources.map((resource): AssetCreateUrlsItemResult => {
                if (resource._tag === "media-file" && resource.path === "missing.png") {
                  const err = new AssetWorkspaceAssetNotFoundError({ resource });
                  return { ok: false, error: err.message, accessError: err };
                }
                if (resource._tag === "media-file" && resource.path === "plain-fail.png") {
                  return { ok: false, error: "disk read failed" };
                }
                return {
                  ok: true,
                  value: {
                    relativeUrl: `/api/assets/ok/${resource._tag === "media-file" ? resource.path : "item"}`,
                    expiresAt: 4_000_000_000_000,
                  },
                };
              }),
            })),
        },
      } as unknown as RpcSession.RpcSession;

      const supervisor = yield* makeTestSupervisor(envId, session);
      const minter = yield* AssetUrlMinter.AssetUrlMinter;
      const inputs: ReadonlyArray<AssetCreateUrlInput> = [
        { resource: { _tag: "media-file", threadId, path: "ok-1.png" } },
        { resource: missingResource },
        { resource: { _tag: "media-file", threadId, path: "ok-2.png" } },
        { resource: { _tag: "media-file", threadId, path: "plain-fail.png" } },
      ];
      const outcomes = yield* Effect.forEach(
        inputs,
        (input) => minter.mint(input).pipe(Effect.result),
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor));

      expect(Result.isSuccess(outcomes[0]!)).toBe(true);
      if (Result.isSuccess(outcomes[0]!)) {
        expect(outcomes[0]!.success.relativeUrl).toBe("/api/assets/ok/ok-1.png");
      }

      expect(Result.isFailure(outcomes[1]!)).toBe(true);
      if (Result.isFailure(outcomes[1]!)) {
        expect(outcomes[1]!.failure._tag).toBe("AssetWorkspaceAssetNotFoundError");
      }

      expect(Result.isSuccess(outcomes[2]!)).toBe(true);
      if (Result.isSuccess(outcomes[2]!)) {
        expect(outcomes[2]!.success.relativeUrl).toBe("/api/assets/ok/ok-2.png");
      }

      expect(Result.isFailure(outcomes[3]!)).toBe(true);
      if (Result.isFailure(outcomes[3]!)) {
        expect(outcomes[3]!.failure._tag).toBe("AssetWorkspaceAssetInspectionError");
      }
    }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );

  it.effect(
    "falls back cleanly to unary assets.createUrl when an older server returns unknown-method and remembers per session",
    () =>
      Effect.gen(function* () {
        let batchAttempts = 0;
        const unaryPaths: Array<string> = [];
        const session = {
          client: {
            [WS_METHODS.assetsCreateUrls]: () =>
              Effect.suspend(() => {
                batchAttempts += 1;
                return Effect.die(`Unknown request tag: ${WS_METHODS.assetsCreateUrls}`);
              }),
            [WS_METHODS.assetsCreateUrl]: (input: AssetCreateUrlInput) =>
              Effect.sync(() => {
                const path = input.resource._tag === "media-file" ? input.resource.path : "item";
                unaryPaths.push(path);
                return {
                  relativeUrl: `/api/assets/fallback/${path}`,
                  expiresAt: 4_000_000_000_000,
                };
              }),
          },
        } as unknown as RpcSession.RpcSession;

        const supervisor = yield* makeTestSupervisor(envId, session);
        const minter = yield* AssetUrlMinter.AssetUrlMinter;

        const wave1 = yield* Effect.all(
          Array.from({ length: 4 }, (_, index) =>
            minter.mint({
              resource: { _tag: "media-file", threadId, path: `w1-${index}.png` },
            }),
          ),
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor));

        expect(batchAttempts).toBe(1);
        expect(wave1.map((item) => item.relativeUrl)).toEqual([
          "/api/assets/fallback/w1-0.png",
          "/api/assets/fallback/w1-1.png",
          "/api/assets/fallback/w1-2.png",
          "/api/assets/fallback/w1-3.png",
        ]);

        // Second wave on the same session goes directly to unary without retrying assets.createUrls.
        const wave2 = yield* Effect.all(
          Array.from({ length: 3 }, (_, index) =>
            minter.mint({
              resource: { _tag: "media-file", threadId, path: `w2-${index}.png` },
            }),
          ),
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor));

        expect(batchAttempts).toBe(1);
        expect(wave2.map((item) => item.relativeUrl)).toEqual([
          "/api/assets/fallback/w2-0.png",
          "/api/assets/fallback/w2-1.png",
          "/api/assets/fallback/w2-2.png",
        ]);
        expect(unaryPaths).toHaveLength(7);
      }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );

  it.effect("separates file-scoped and orchestration-scoped resources into distinct batches", () =>
    Effect.gen(function* () {
      const batches: Array<ReadonlyArray<string>> = [];
      const session = {
        client: {
          [WS_METHODS.assetsCreateUrl]: () =>
            Effect.die("unary should not be called for 2-item batches"),
          [WS_METHODS.assetsCreateUrls]: (input: AssetCreateUrlsInput) =>
            Effect.sync(() => {
              batches.push(input.resources.map((resource) => resource._tag));
              return {
                results: input.resources.map((resource, index): AssetCreateUrlsItemResult => ({
                  ok: true,
                  value: {
                    relativeUrl: `/api/assets/${resource._tag}/${index}.png`,
                    expiresAt: 4_000_000_000_000,
                  },
                })),
              };
            }),
        },
      } as unknown as RpcSession.RpcSession;

      const supervisor = yield* makeTestSupervisor(envId, session);
      const minter = yield* AssetUrlMinter.AssetUrlMinter;
      const results = yield* Effect.all(
        [
          minter.mint({ resource: { _tag: "attachment", attachmentId: "a1" } }),
          minter.mint({ resource: { _tag: "attachment", attachmentId: "a2" } }),
          minter.mint({ resource: { _tag: "media-file", threadId, path: "m1.png" } }),
          minter.mint({ resource: { _tag: "media-file", threadId, path: "m2.png" } }),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor));

      expect(batches).toHaveLength(2);
      expect(batches).toEqual([
        ["attachment", "attachment"],
        ["media-file", "media-file"],
      ]);
      expect(results).toHaveLength(4);
    }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );

  it.effect("also falls back when unknown-method arrives wrapped in RpcClientDefect", () =>
    Effect.gen(function* () {
      let batchAttempts = 0;
      const session = {
        client: {
          [WS_METHODS.assetsCreateUrls]: () =>
            Effect.suspend(() => {
              batchAttempts += 1;
              return Effect.fail(
                new RpcClientError.RpcClientError({
                  reason: new RpcClientError.RpcClientDefect({
                    message: `Unknown request tag: ${WS_METHODS.assetsCreateUrls}`,
                    cause: new Error("Unknown request tag"),
                  }),
                }),
              );
            }),
          [WS_METHODS.assetsCreateUrl]: (input: AssetCreateUrlInput) =>
            Effect.succeed({
              relativeUrl: `/api/assets/u/${input.resource._tag}`,
              expiresAt: 4_000_000_000_000,
            }),
        },
      } as unknown as RpcSession.RpcSession;

      const supervisor = yield* makeTestSupervisor(envId, session);
      const minter = yield* AssetUrlMinter.AssetUrlMinter;
      const results = yield* Effect.all(
        [
          minter.mint({ resource: { _tag: "attachment", attachmentId: "a1" } }),
          minter.mint({ resource: { _tag: "attachment", attachmentId: "a2" } }),
        ],
        { concurrency: "unbounded" },
      ).pipe(Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor));

      expect(batchAttempts).toBe(1);
      expect(results.map((item) => item.relativeUrl)).toEqual([
        "/api/assets/u/attachment",
        "/api/assets/u/attachment",
      ]);
    }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );

  it.effect("cancels pending batch without sending an RPC when all callers interrupt", () =>
    Effect.gen(function* () {
      let rpcCalls = 0;
      const session = {
        client: {
          [WS_METHODS.assetsCreateUrls]: () =>
            Effect.sync(() => {
              rpcCalls += 1;
              return { results: [] };
            }),
          [WS_METHODS.assetsCreateUrl]: () =>
            Effect.sync(() => {
              rpcCalls += 1;
              return { relativeUrl: "/api/assets/x/y.png", expiresAt: 4_000_000_000_000 };
            }),
        },
      } as unknown as RpcSession.RpcSession;

      const supervisor = yield* makeTestSupervisor(envId, session);
      const minter = yield* AssetUrlMinter.AssetUrlMinter;
      const f1 = yield* minter
        .mint({ resource: { _tag: "attachment", attachmentId: "c1" } })
        .pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.forkChild,
        );
      const f2 = yield* minter
        .mint({ resource: { _tag: "attachment", attachmentId: "c2" } })
        .pipe(
          Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
          Effect.forkChild,
        );
      yield* Fiber.interrupt(f1);
      yield* Fiber.interrupt(f2);
      yield* yieldToHostTimer;
      yield* yieldToHostTimer;
      expect(rpcCalls).toBe(0);
    }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );

  it.effect(
    "resolves remaining callers cleanly when Caller 1 interrupts immediately in the same tick",
    () =>
      Effect.gen(function* () {
        const unaryIds: Array<string> = [];
        const batchIds: Array<ReadonlyArray<string>> = [];
        const session = {
          client: {
            [WS_METHODS.assetsCreateUrl]: (input: AssetCreateUrlInput) =>
              Effect.sync(() => {
                const id =
                  input.resource._tag === "attachment" ? input.resource.attachmentId : "other";
                unaryIds.push(id);
                return {
                  relativeUrl: `/api/assets/unary/${id}`,
                  expiresAt: 4_000_000_000_000,
                };
              }),
            [WS_METHODS.assetsCreateUrls]: (input: AssetCreateUrlsInput) =>
              Effect.sync(() => {
                batchIds.push(
                  input.resources.map((resource) =>
                    resource._tag === "attachment" ? resource.attachmentId : "other",
                  ),
                );
                return {
                  results: input.resources.map((resource): AssetCreateUrlsItemResult => ({
                    ok: true,
                    value: {
                      relativeUrl: `/api/assets/batch/${resource._tag === "attachment" ? resource.attachmentId : "other"}`,
                      expiresAt: 4_000_000_000_000,
                    },
                  })),
                };
              }),
          },
        } as unknown as RpcSession.RpcSession;

        const supervisor = yield* makeTestSupervisor(envId, session);
        const minter = yield* AssetUrlMinter.AssetUrlMinter;
        const provideSupervisor = Effect.provideService(
          EnvironmentSupervisor.EnvironmentSupervisor,
          supervisor,
        );

        // Case 1: Caller 1 interrupts right after Caller 2 joins the same batch -> Caller 2 resolves.
        const f1 = yield* minter
          .mint({ resource: { _tag: "attachment", attachmentId: "caller-1" } })
          .pipe(provideSupervisor, Effect.forkChild);
        const f2 = yield* minter
          .mint({ resource: { _tag: "attachment", attachmentId: "caller-2" } })
          .pipe(provideSupervisor, Effect.forkChild);
        yield* Fiber.interrupt(f1);

        const result2 = yield* Fiber.join(f2);
        expect(result2.relativeUrl).toBe("/api/assets/unary/caller-2");
        expect(unaryIds).toEqual(["caller-2"]);
        expect(batchIds).toEqual([]);

        // Case 2: Caller 1 interrupts immediately BEFORE Caller 2 starts -> fresh batch resolves Caller 2 & 3.
        const solo = yield* minter
          .mint({ resource: { _tag: "attachment", attachmentId: "solo-interrupted" } })
          .pipe(provideSupervisor, Effect.forkChild);
        yield* Fiber.interrupt(solo);

        const [resA, resB] = yield* Effect.all(
          [
            minter.mint({ resource: { _tag: "attachment", attachmentId: "after-a" } }),
            minter.mint({ resource: { _tag: "attachment", attachmentId: "after-b" } }),
          ],
          { concurrency: "unbounded" },
        ).pipe(provideSupervisor);

        expect(resA.relativeUrl).toBe("/api/assets/batch/after-a");
        expect(resB.relativeUrl).toBe("/api/assets/batch/after-b");
        expect(batchIds).toEqual([["after-a", "after-b"]]);
      }).pipe(Effect.provide(AssetUrlMinter.layer)),
  );
});
