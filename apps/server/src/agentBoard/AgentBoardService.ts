import {
  BoardError,
  BoardSnapshot,
  type BoardAction,
  type BoardState,
} from "@t3tools/contracts/agentBoard";
import {
  applyBoardAction,
  boardPrompt,
  finishBoardTurn,
  prepareBoardTurn,
  replaceBoard,
} from "@t3tools/shared/agentBoard";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ServerConfig } from "../config.ts";
import { BoardTurn } from "./BoardTurn.ts";

export class AgentBoardService extends Context.Service<
  AgentBoardService,
  {
    readonly command: (action: BoardAction) => Effect.Effect<BoardSnapshot, BoardError>;
  }
>()("t3/agentBoard/AgentBoardService") {}

const isBoardError = Schema.is(BoardError);
const storage = Schema.fromJsonString(BoardSnapshot);
const load = Schema.decodeUnknownEffect(storage);
const encode = Schema.encodeEffect(storage);
const storageError = () => new BoardError({ message: "Cannot read or save agent boards." });

const make = Effect.gen(function* () {
  const config = yield* ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const turns = yield* BoardTurn;
  const scope = yield* Effect.scope;
  const filePath = path.join(config.stateDir, "agent-boards.json");
  const lock = yield* Semaphore.make(1);
  const commands = yield* Semaphore.make(1);
  const workers = new Map<string, Fiber.Fiber<void>>();
  let stored: BoardSnapshot | undefined;

  const read = Effect.fn("AgentBoard.read")(function* () {
    if (stored) return stored;
    const data = yield* fs.readFileString(filePath).pipe(
      Effect.flatMap(load),
      Effect.catchIf(
        (e) => e._tag === "PlatformError" && e.reason._tag === "NotFound",
        () => Effect.succeed({ boards: [] } satisfies BoardSnapshot),
      ),
      Effect.mapError(storageError),
    );
    const now = yield* Clock.currentTimeMillis;
    let snapshot: BoardSnapshot = data;
    let recovered = false;
    // A disconnected provider may have changed the workspace before the last durable reply.
    for (const board of data.boards) {
      if (board.status === "running") {
        recovered = true;
        snapshot = applyBoardAction(snapshot, { type: "pause", id: board.id }, now);
        const paused = snapshot.boards.find((b) => b.id === board.id);
        if (paused)
          snapshot = replaceBoard(snapshot, {
            ...paused,
            reason: "Server restarted. Check the last thread before resuming.",
          });
      }
    }
    if (recovered) {
      const contents = yield* encode(snapshot).pipe(Effect.mapError(storageError));
      yield* writeFileStringAtomically({ filePath, contents }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.mapError(storageError),
      );
    }
    stored = snapshot;
    return snapshot;
  });

  const change = Effect.fn("AgentBoard.change")(
    function* (fn: (snapshot: BoardSnapshot, now: number) => BoardSnapshot) {
      const current = yield* read();
      const now = yield* Clock.currentTimeMillis;
      const next = yield* Effect.try({
        try: () => fn(current, now),
        catch: (error) =>
          new BoardError({
            message: error instanceof Error ? error.message : "Invalid board action.",
          }),
      });
      if (current !== next) {
        const contents = yield* encode(next).pipe(Effect.mapError(storageError));
        yield* writeFileStringAtomically({ filePath, contents }).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
          Effect.mapError(storageError),
        );
        stored = next;
      }
      return next;
    },
    lock.withPermits(1),
    Effect.uninterruptible,
  );

  const update = (id: string, fn: (b: BoardState, now: number) => BoardState) =>
    change((snapshot, now) => {
      const board = snapshot.boards.find((b) => b.id === id);
      return board?.status === "running" ? replaceBoard(snapshot, fn(board, now)) : snapshot;
    });

  const run = Effect.fn("AgentBoard.run")(function* (id: string) {
    while (true) {
      const snapshot = yield* change((s, now) => {
        const board = prepareBoardTurn(s, id, now);
        return board.status === "running" || board !== s.boards.find((b) => b.id === id)
          ? replaceBoard(s, board)
          : s;
      });
      const board = snapshot.boards.find((b) => b.id === id);
      const seat = board?.config.seats.find((s) => s.id === board.active);
      if (!board || !seat || board.status !== "running") return;
      const start = yield* Clock.currentTimeMillis;
      const execute = turns.run({
        board,
        seat,
        prompt: boardPrompt(board, seat),
        onThread: (threadId) =>
          update(id, (current) => ({
            ...current,
            activeThreadId: threadId,
            activeThreadSeat: seat.id,
          })).pipe(Effect.asVoid),
      });
      const until = board.config.deadline;
      const result =
        until === 0
          ? Option.some(yield* execute)
          : until <= start
            ? Option.none()
            : yield* execute.pipe(Effect.timeoutOption(Duration.millis(until - start)));
      if (Option.isNone(result)) {
        yield* update(id, (current, now) => ({
          ...applyBoardAction({ boards: [current] }, { type: "pause", id }, now).boards[0]!,
          reason: "Deadline reached",
        }));
        return;
      }
      const next = yield* update(id, (current, now) =>
        finishBoardTurn(current, { ...result.value, durationMs: Math.max(0, now - start) }, now),
      );
      if (!next.boards.some((b) => b.id === id && b.status === "running")) return;
    }
  });

  const command = Effect.fn("AgentBoard.command")(
    function* (action: BoardAction) {
      if (action.type === "list") return yield* lock.withPermits(1)(read());
      const id = action.id;
      let starting = false;
      const next = yield* change((s, now) => {
        const snapshot = applyBoardAction(s, action, now);
        const board = snapshot.boards.find((b) => b.id === id);
        if (
          board?.status === "running" &&
          board.config.seats.some((seat) => seat.enabled && seat.writer) &&
          snapshot.boards.some(
            (b) =>
              b.id !== id &&
              b.status === "running" &&
              b.config.projectId === board.config.projectId &&
              b.config.seats.some((seat) => seat.enabled && seat.writer),
          )
        ) {
          throw new Error("Another board is already editing this project.");
        }
        starting =
          board?.status === "running" &&
          !s.boards.some((b) => b.id === id && b.status === "running");
        return snapshot;
      });
      const existing = workers.get(id);
      const running = next.boards.some((b) => b.id === id && b.status === "running");
      // A completed worker can still be finalizing when a post reopens the board.
      if (existing && (!running || starting)) {
        yield* Fiber.interrupt(existing);
        workers.delete(id);
      }
      if (running && !workers.has(id)) {
        const task = run(id).pipe(
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.void;
            const error = Cause.squash(cause);
            return update(id, (board, now) => ({
              ...applyBoardAction({ boards: [board] }, { type: "pause", id }, now).boards[0]!,
              status: "failed",
              reason: isBoardError(error) ? error.message : "Failed to run this seat.",
            })).pipe(Effect.ignore({ log: true }));
          }),
          Effect.ensuring(
            Effect.sync(() => {
              workers.delete(id);
            }),
          ),
          Effect.interruptible,
        );
        const fiber = yield* Effect.forkIn(task, scope);
        workers.set(id, fiber);
      }
      return next;
    },
    commands.withPermits(1),
    Effect.uninterruptible,
  );
  return AgentBoardService.of({ command });
});
export const layer = Layer.effect(AgentBoardService, make);
