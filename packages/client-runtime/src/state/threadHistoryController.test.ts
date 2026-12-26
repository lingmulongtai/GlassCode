import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as ThreadHistoryController from "./threadHistoryController.ts";

const ENV = "env-history" as EnvironmentId;
const THREAD = "thread-history" as ThreadId;

function handler(
  tag: string,
): ThreadHistoryController.ThreadHistoryHandler & { readonly tag: string; readonly calls: number } {
  const state = { tag, calls: 0 };
  return {
    get tag() {
      return state.tag;
    },
    get calls() {
      return state.calls;
    },
    loadEarlier: () => {
      state.calls += 1;
      return Effect.succeed({
        _tag: "loaded",
      } satisfies ThreadHistoryController.ThreadHistoryLoadEarlierResult);
    },
    reconcilePendingWork: () => Effect.void,
    refresh: () => Effect.void,
  };
}

describe("ThreadHistoryController", () => {
  it.effect("does not let an older finalizer delete a newer registration", () =>
    Effect.gen(function* () {
      const controller = yield* ThreadHistoryController.ThreadHistoryController;
      const older = handler("older");
      const newer = handler("newer");

      const olderRegistration = yield* controller.register(ENV, THREAD, older);
      const newerRegistration = yield* controller.register(ENV, THREAD, newer);

      yield* controller.unregister(olderRegistration);

      const result = yield* controller.loadEarlier(ENV, THREAD);
      expect(result).toEqual({ _tag: "loaded" });
      expect(newer.calls).toBe(1);
      expect(older.calls).toBe(0);

      yield* controller.unregister(newerRegistration);
      expect(yield* controller.loadEarlier(ENV, THREAD)).toEqual({ _tag: "noop" });
    }).pipe(Effect.provide(ThreadHistoryController.layer)),
  );

  it.effect("forwards refresh to the active registration and no-ops after unregister", () =>
    Effect.gen(function* () {
      const controller = yield* ThreadHistoryController.ThreadHistoryController;
      let refreshed = 0;
      const registration = yield* controller.register(ENV, THREAD, {
        ...handler("active"),
        refresh: () =>
          Effect.sync(() => {
            refreshed += 1;
          }),
      });

      yield* controller.refresh(ENV, THREAD);
      expect(refreshed).toBe(1);

      yield* controller.unregister(registration);
      yield* controller.refresh(ENV, THREAD);
      expect(refreshed).toBe(1);
    }).pipe(Effect.provide(ThreadHistoryController.layer)),
  );
});
