import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { BoardAction } from "@t3tools/contracts/agentBoard";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as ServerConfig from "../config.ts";
import { AgentBoardService, layer } from "./AgentBoardService.ts";
import { BoardTurn } from "./BoardTurn.ts";

const start = {
  type: "start",
  id: "test",
  config: {
    projectId: ProjectId.make("demo"),
    goal: "Build a widget",
    deadline: 0,
    maxTurns: 8,
    reservePercent: 10,
    budgets: [],
    autoAssign: true,
    seats: ["dev", "review"].map((id) => ({
      id,
      role: id,
      writer: id === "dev",
      enabled: true,
      modelSelection: { instanceId: ProviderInstanceId.make("replay"), model: "example" },
    })),
  },
} as const satisfies BoardAction;

const services = ServerConfig.layerTest(process.cwd(), { prefix: "board-test-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const withTurn = (run: BoardTurn["Service"]["run"]) =>
  Layer.fresh(layer.pipe(Layer.provide(Layer.succeed(BoardTurn, BoardTurn.of({ run })))));
it.effect(
  "shares one writer per project, persists replies and cancels a blocked reviewer on pause",
  () =>
    Effect.gen(function* () {
      const ready = yield* Deferred.make<void>();
      const cancelled = yield* Deferred.make<void>();
      const turns = withTurn(({ seat, onThread }) =>
        Effect.gen(function* () {
          const threadId = ThreadId.make("seat-" + seat.id);
          yield* onThread(threadId);
          if (seat.writer) return { text: "Implemented", threadId, tokens: 123 };
          yield* Deferred.succeed(ready, undefined);
          return yield* Effect.never.pipe(
            Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
          );
        }),
      );
      yield* Effect.gen(function* () {
        const { command } = yield* AgentBoardService;
        yield* command(start);
        yield* Deferred.await(ready);
        const current = (yield* command(start)).boards[0]!;
        assert.equal(current.active, "review");
        assert.equal(current.posts.length, 1);
        assert.equal(current.posts[0]?.tokens, 123);
        assert.equal(current.activeThreadId, "seat-review");
        const failure = yield* Effect.flip(command({ ...start, id: "second" }));
        assert.match(failure.message, /already editing/);
        yield* command({ type: "pause", id: "test" });
        yield* Deferred.await(cancelled);
      }).pipe(Effect.provide(turns));
      const recovered = yield* Effect.gen(function* () {
        const service = yield* AgentBoardService;
        return (yield* service.command({ type: "list" })).boards[0]!;
      }).pipe(Effect.provide(turns));
      assert.equal(recovered.status, "paused");
      assert.equal(recovered.activeThreadId, "seat-review");
      assert.deepEqual(recovered.queue, ["review"]);
      assert.equal(recovered.posts[0]?.text, "Implemented");
    }).pipe(Effect.provide(services)),
);

it.effect("interrupts an in-flight seat at the absolute deadline without a connected client", () =>
  Effect.gen(function* () {
    const ready = yield* Deferred.make<void>();
    const interrupted = yield* Deferred.make<void>();
    const turns = withTurn(() =>
      Effect.gen(function* () {
        yield* Deferred.succeed(ready, undefined);
        return yield* Effect.never.pipe(
          Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
        );
      }),
    );
    yield* Effect.gen(function* () {
      const { command } = yield* AgentBoardService;
      yield* command({ ...start, config: { ...start.config, deadline: 1000 } });
      yield* Deferred.await(ready);
      yield* TestClock.adjust("1 second");
      yield* Deferred.await(interrupted);
    }).pipe(Effect.provide(turns));
  }).pipe(Effect.provide(services)),
);
