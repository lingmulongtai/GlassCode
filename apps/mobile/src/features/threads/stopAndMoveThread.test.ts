import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { stopAndMoveThread, waitForThreadToStop, type StopAndMoveStage } from "./stopAndMoveThread";

const ok = <A>(value: A): AtomCommandResult<A, never> => AsyncResult.success(value);
const fail = (error: unknown): AtomCommandResult<never, unknown> =>
  AsyncResult.fail(error) as AtomCommandResult<never, unknown>;
const interrupted = (): AtomCommandResult<never, never> =>
  AsyncResult.failure(Cause.interrupt()) as AtomCommandResult<never, never>;

describe("stopAndMoveThread", () => {
  it("starts handoff immediately without interrupting when the thread is idle", async () => {
    const stages: StopAndMoveStage[] = [];
    const interruptTurn = vi.fn(async () => ok(undefined));
    const waitUntilStopped = vi.fn(async () => "stopped" as const);
    const startHandoff = vi.fn(async () => ok({ state: "departed" as const }));

    const outcome = await stopAndMoveThread({
      isRunning: () => false,
      interruptTurn,
      waitUntilStopped,
      hasQueuedOutbox: () => false,
      startHandoff,
      onStage: (stage) => stages.push(stage),
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "moved", value: { state: "departed" } });
    expect(stages).toEqual(["moving"]);
    expect(interruptTurn).not.toHaveBeenCalled();
    expect(waitUntilStopped).not.toHaveBeenCalled();
    expect(startHandoff).toHaveBeenCalledTimes(1);
  });

  it("interrupts, waits for the thread to stop, and then starts handoff", async () => {
    let running = true;
    const stages: StopAndMoveStage[] = [];
    const callOrder: string[] = [];

    const outcome = await stopAndMoveThread({
      isRunning: () => running,
      interruptTurn: async () => {
        callOrder.push("interrupt");
        return ok(undefined);
      },
      waitUntilStopped: async () => {
        callOrder.push("wait");
        running = false;
        return "stopped";
      },
      hasQueuedOutbox: () => false,
      startHandoff: async () => {
        callOrder.push("start");
        return ok({ state: "departed" as const });
      },
      onStage: (stage) => stages.push(stage),
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "moved", value: { state: "departed" } });
    expect(stages).toEqual(["stopping", "moving"]);
    expect(callOrder).toEqual(["interrupt", "wait", "start"]);
  });

  it("proceeds to handoff when the turn ends on its own before interrupt completes", async () => {
    let running = true;
    const waitUntilStopped = vi.fn(async () => "stopped" as const);
    const startHandoff = vi.fn(async () => ok({ state: "departed" as const }));

    const outcome = await stopAndMoveThread({
      isRunning: () => running,
      interruptTurn: async () => {
        running = false;
        return fail(new Error("No active turn to interrupt"));
      },
      waitUntilStopped,
      hasQueuedOutbox: () => false,
      startHandoff,
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "moved", value: { state: "departed" } });
    expect(waitUntilStopped).not.toHaveBeenCalled();
    expect(startHandoff).toHaveBeenCalledTimes(1);
  });

  it("surfaces stop errors without starting handoff when the thread is still running", async () => {
    const startHandoff = vi.fn(async () => ok({ state: "departed" as const }));
    const stopError = new Error("Connection lost");

    const outcome = await stopAndMoveThread({
      isRunning: () => true,
      interruptTurn: async () => fail(stopError),
      waitUntilStopped: async () => "stopped",
      hasQueuedOutbox: () => false,
      startHandoff,
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "failed", stage: "stopping", error: stopError });
    expect(startHandoff).not.toHaveBeenCalled();
  });

  it("fails with timeout when the thread never stops running", async () => {
    const startHandoff = vi.fn(async () => ok({ state: "departed" as const }));

    const outcome = await stopAndMoveThread({
      isRunning: () => true,
      interruptTurn: async () => ok(undefined),
      waitUntilStopped: async () => "timeout",
      hasQueuedOutbox: () => false,
      startHandoff,
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "timeout" });
    expect(startHandoff).not.toHaveBeenCalled();
  });

  it("cancels without starting handoff when aborted while waiting to stop", async () => {
    const controller = new AbortController();
    const startHandoff = vi.fn(async () => ok({ state: "departed" as const }));

    const outcome = await stopAndMoveThread({
      isRunning: () => true,
      interruptTurn: async () => ok(undefined),
      waitUntilStopped: async () => {
        controller.abort();
        return "aborted";
      },
      hasQueuedOutbox: () => false,
      startHandoff,
      signal: controller.signal,
    });

    expect(outcome).toEqual({ kind: "cancelled" });
    expect(startHandoff).not.toHaveBeenCalled();
  });

  it("cancels cleanly when the interrupt command itself is interrupted", async () => {
    const startHandoff = vi.fn(async () => ok({ state: "departed" as const }));

    const outcome = await stopAndMoveThread({
      isRunning: () => true,
      interruptTurn: async () => interrupted(),
      waitUntilStopped: async () => "stopped",
      hasQueuedOutbox: () => false,
      startHandoff,
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "cancelled" });
    expect(startHandoff).not.toHaveBeenCalled();
  });

  it("refuses to move if an outbox message queued while waiting for the turn to stop", async () => {
    let running = true;
    let outbox = false;
    const startHandoff = vi.fn(async () => ok({ state: "departed" as const }));

    const outcome = await stopAndMoveThread({
      isRunning: () => running,
      interruptTurn: async () => ok(undefined),
      waitUntilStopped: async () => {
        running = false;
        outbox = true;
        return "stopped";
      },
      hasQueuedOutbox: () => outbox,
      startHandoff,
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "outbox_waiting" });
    expect(startHandoff).not.toHaveBeenCalled();
  });

  it("surfaces handoff start failures at the moving stage", async () => {
    const moveError = new Error("Peer unreachable");

    const outcome = await stopAndMoveThread({
      isRunning: () => false,
      interruptTurn: async () => ok(undefined),
      waitUntilStopped: async () => "stopped",
      hasQueuedOutbox: () => false,
      startHandoff: async () => fail(moveError),
      signal: new AbortController().signal,
    });

    expect(outcome).toEqual({ kind: "failed", stage: "moving", error: moveError });
  });
});

describe("waitForThreadToStop", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const makeShell = (status: NonNullable<EnvironmentThreadShell["runtime"]>["status"]) =>
    ({
      runtime: {
        status,
        activeRunId: status === "running" ? ("run-1" as never) : null,
        providerInstanceId: "prov-1" as never,
        providerName: null,
        lastError: null,
        updatedAt: "2026-12-12T00:00:00Z",
      },
    }) satisfies Pick<EnvironmentThreadShell, "runtime">;

  it("resolves immediately when the thread is already idle", async () => {
    const registry = AtomRegistry.make();
    const shellAtom = Atom.make<Pick<EnvironmentThreadShell, "runtime"> | null>(makeShell("idle"));

    await expect(
      waitForThreadToStop(registry, shellAtom, new AbortController().signal, 5_000),
    ).resolves.toBe("stopped");
  });

  it("resolves once the thread runtime transitions from running to interrupted", async () => {
    const registry = AtomRegistry.make();
    const shellAtom = Atom.make<Pick<EnvironmentThreadShell, "runtime"> | null>(
      makeShell("running"),
    );

    const waiting = waitForThreadToStop(registry, shellAtom, new AbortController().signal, 5_000);
    registry.set(shellAtom, makeShell("interrupted"));

    await expect(waiting).resolves.toBe("stopped");
  });

  it("resolves with aborted when the abort signal fires", async () => {
    const registry = AtomRegistry.make();
    const shellAtom = Atom.make<Pick<EnvironmentThreadShell, "runtime"> | null>(
      makeShell("running"),
    );
    const controller = new AbortController();

    const waiting = waitForThreadToStop(registry, shellAtom, controller.signal, 5_000);
    controller.abort();

    await expect(waiting).resolves.toBe("aborted");
  });

  it("resolves with timeout if the thread stays running", async () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    const shellAtom = Atom.make<Pick<EnvironmentThreadShell, "runtime"> | null>(
      makeShell("running"),
    );

    const waiting = waitForThreadToStop(registry, shellAtom, new AbortController().signal, 2_000);
    await vi.advanceTimersByTimeAsync(2_000);

    await expect(waiting).resolves.toBe("timeout");
  });
});
