import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { Atom, AtomRegistry } from "effect/reactivity";

export const STOP_BEFORE_HANDOFF_TIMEOUT_MS = 20_000;

export type StopAndMoveStage = "stopping" | "moving";

export type StopAndMoveOutcome<Value> =
  | { readonly kind: "moved"; readonly value: Value }
  | { readonly kind: "cancelled" }
  | { readonly kind: "timeout" }
  | { readonly kind: "outbox_waiting" }
  | { readonly kind: "failed"; readonly stage: StopAndMoveStage; readonly error: unknown };

export type StopAndMoveWaitResult = "stopped" | "aborted" | "timeout";

export interface StopAndMoveThreadOptions<Value> {
  readonly isRunning: () => boolean;
  readonly interruptTurn: () => Promise<AtomCommandResult<unknown, unknown>>;
  readonly waitUntilStopped: (signal: AbortSignal) => Promise<StopAndMoveWaitResult>;
  readonly hasQueuedOutbox: () => boolean;
  readonly startHandoff: () => Promise<AtomCommandResult<Value, unknown>>;
  readonly onStage?: (stage: StopAndMoveStage) => void;
  readonly signal: AbortSignal;
}

/**
 * Stops an active turn (if one is running), waits for the thread to settle out of active
 * runtime states, and then starts the handoff. Never bypasses the server's idle requirement.
 */
export async function stopAndMoveThread<Value>(
  options: StopAndMoveThreadOptions<Value>,
): Promise<StopAndMoveOutcome<Value>> {
  if (options.signal.aborted) {
    return { kind: "cancelled" };
  }

  if (options.isRunning()) {
    options.onStage?.("stopping");
    const stopResult = await options.interruptTurn();
    if (options.signal.aborted || isAtomCommandInterrupted(stopResult)) {
      return { kind: "cancelled" };
    }
    if (stopResult._tag === "Failure" && options.isRunning()) {
      return {
        kind: "failed",
        stage: "stopping",
        error: squashAtomCommandFailure(stopResult),
      };
    }

    if (options.isRunning()) {
      const waitResult = await options.waitUntilStopped(options.signal);
      if (waitResult === "aborted" || options.signal.aborted) {
        return { kind: "cancelled" };
      }
      if (waitResult === "timeout") {
        return { kind: "timeout" };
      }
    }
  }

  if (options.signal.aborted) {
    return { kind: "cancelled" };
  }
  if (options.hasQueuedOutbox()) {
    return { kind: "outbox_waiting" };
  }

  options.onStage?.("moving");
  const moveResult = await options.startHandoff();
  if (options.signal.aborted || isAtomCommandInterrupted(moveResult)) {
    return { kind: "cancelled" };
  }
  if (moveResult._tag === "Failure") {
    return {
      kind: "failed",
      stage: "moving",
      error: squashAtomCommandFailure(moveResult),
    };
  }
  return { kind: "moved", value: moveResult.value };
}

/**
 * Subscribes to a thread shell atom until its runtime leaves active states.
 * Resolves immediately if already stopped, or resolves with `"aborted"` / `"timeout"`.
 */
export function waitForThreadToStop(
  registry: Pick<AtomRegistry.AtomRegistry, "get" | "subscribe">,
  shellAtom: Atom.Atom<Pick<EnvironmentThreadShell, "runtime"> | null>,
  signal: AbortSignal,
  timeoutMs: number = STOP_BEFORE_HANDOFF_TIMEOUT_MS,
): Promise<StopAndMoveWaitResult> {
  if (signal.aborted) return Promise.resolve("aborted");
  if (!threadRuntimeIsActive(registry.get(shellAtom)?.runtime)) {
    return Promise.resolve("stopped");
  }

  return new Promise<StopAndMoveWaitResult>((resolve) => {
    let settled = false;
    let unsubscribe = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (outcome: StopAndMoveWaitResult) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      signal.removeEventListener("abort", onAbort);
      unsubscribe();
      resolve(outcome);
    };

    const onAbort = () => finish("aborted");

    signal.addEventListener("abort", onAbort, { once: true });
    timer = setTimeout(() => finish("timeout"), timeoutMs);
    unsubscribe = registry.subscribe(shellAtom, (shell) => {
      if (!threadRuntimeIsActive(shell?.runtime)) {
        finish("stopped");
      }
    });

    // Guard against a state transition between the initial check and subscribe.
    if (!threadRuntimeIsActive(registry.get(shellAtom)?.runtime)) {
      finish("stopped");
    }
  });
}
