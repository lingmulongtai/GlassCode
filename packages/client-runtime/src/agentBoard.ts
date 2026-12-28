import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { BoardAction, BoardSnapshot, BoardState } from "@t3tools/contracts/agentBoard";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";

import { isAuthorizationFailure, scopeRequiredError } from "./rpc/client.ts";
import { type AgentBoardEnvironmentAtoms, resolveAgentBoardAtoms } from "./state/agentBoard.ts";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  isQueryPollingForeground,
  runAtomCommand,
  squashAtomCommandFailure,
  subscribeQueryPollingForeground,
} from "./state/runtime.ts";
import { reuseUnchanged } from "./state/serverConfigProjection.ts";

export interface UseAgentBoardResult {
  readonly boards: readonly BoardState[];
  readonly send: (action: BoardAction) => Promise<BoardSnapshot>;
  readonly pending: boolean;
  readonly error: string | null;
  readonly canManage: boolean;
}

interface BoardViewSnapshot {
  readonly environmentId: EnvironmentId | null;
  readonly boards: readonly BoardState[];
  readonly loaded: boolean;
  readonly loadingInitial: boolean;
  readonly error: string | null;
  readonly inFlightSends: number;
}

interface SyncInput {
  readonly atoms: AgentBoardEnvironmentAtoms | null;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId | null;
  readonly canManage: boolean;
  readonly isConnected: boolean;
  readonly sessionGeneration: number;
}

interface SendTarget {
  readonly atoms: AgentBoardEnvironmentAtoms | null;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId | null;
}

const EMPTY_BOARDS: readonly BoardState[] = Object.freeze([]);
const LIST_ACTION: Extract<BoardAction, { readonly type: "list" }> = Object.freeze({
  type: "list",
});
const ACTIVE_POLL_INTERVAL_MS = 2_000;
const IDLE_POLL_INTERVAL_MS = 15_000;

const FALSE_ATOM: Atom.Atom<boolean> = Atom.make(false).pipe(
  Atom.withLabel("agent-board-hook:false"),
);
const ZERO_ATOM: Atom.Atom<number> = Atom.make(0).pipe(Atom.withLabel("agent-board-hook:zero"));

function hasRunningBoard(boards: readonly BoardState[]): boolean {
  return boards.some((board) => board.status === "running");
}

function isDocumentVisible(): boolean {
  if (typeof document === "undefined") return true;
  return document.visibilityState !== "hidden";
}

function isForegroundVisible(): boolean {
  return isQueryPollingForeground() && isDocumentVisible();
}

function pollIntervalFor(boards: readonly BoardState[]): number {
  return hasRunningBoard(boards) ? ACTIVE_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS;
}

function emptyBoardSnapshot(environmentId: EnvironmentId | null): BoardViewSnapshot {
  return {
    environmentId,
    boards: EMPTY_BOARDS,
    loaded: false,
    loadingInitial: false,
    error: null,
    inFlightSends: 0,
  };
}

function createAgentBoardController(initialEnvironmentId: EnvironmentId | null) {
  let snapshot = emptyBoardSnapshot(initialEnvironmentId);
  const listeners = new Set<() => void>();

  let mounted = false;
  let currentEnvironmentId: EnvironmentId | null = initialEnvironmentId;
  let currentCanManage = false;
  let currentSessionGeneration = 0;
  let mutationEpoch = 0;
  let inFlightSends = 0;
  let sendScopeEpoch = 0;
  let listAbort: AbortController | null = null;
  let reschedulePoll: ((boards: readonly BoardState[]) => void) | null = null;

  const setSnapshot = (next: BoardViewSnapshot) => {
    if (
      snapshot.environmentId === next.environmentId &&
      snapshot.boards === next.boards &&
      snapshot.loaded === next.loaded &&
      snapshot.loadingInitial === next.loadingInitial &&
      snapshot.error === next.error &&
      snapshot.inFlightSends === next.inFlightSends
    ) {
      return;
    }
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const updateSnapshot = (updater: (previous: BoardViewSnapshot) => BoardViewSnapshot) => {
    setSnapshot(updater(snapshot));
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const getSnapshot = () => snapshot;

  const sync = (input: SyncInput): (() => void) => {
    const { atoms, registry, environmentId, canManage, isConnected, sessionGeneration } = input;
    const switchedEnvironment = currentEnvironmentId !== environmentId;
    mounted = true;
    currentEnvironmentId = environmentId;
    currentCanManage = canManage;
    currentSessionGeneration = sessionGeneration;

    if (switchedEnvironment || !canManage) {
      sendScopeEpoch += 1;
      inFlightSends = 0;
    }
    updateSnapshot((previous) =>
      previous.environmentId === environmentId && canManage
        ? previous.inFlightSends === inFlightSends
          ? previous
          : { ...previous, inFlightSends }
        : emptyBoardSnapshot(environmentId),
    );

    if (atoms === null || environmentId === null || !canManage || !isConnected) {
      reschedulePoll = null;
      listAbort?.abort();
      listAbort = null;
      return () => {
        mounted = false;
      };
    }

    let active = true;
    let authorized = true;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let lastPollIntervalMs = IDLE_POLL_INTERVAL_MS;
    // oxlint-disable-next-line effecttsgo/global-date -- Elapsed background visibility interval uses wall clock, matching `runtime.ts`.
    let lastPollAtMs = Date.now();

    const clearPollTimer = () => {
      if (pollTimer !== null) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const armPollTimer = (delayMs: number) => {
      clearPollTimer();
      if (!active || !authorized || !isForegroundVisible()) return;
      // oxlint-disable-next-line effecttsgo/global-timers -- Adaptive poll schedule outside an Effect runtime, cleared on unmount/background.
      pollTimer = setTimeout(() => {
        pollTimer = null;
        if (!active || !authorized || !isForegroundVisible()) return;
        if (inFlightSends > 0) return;
        void fetchList(false);
      }, delayMs);
    };

    const scheduleAfterBoards = (boards: readonly BoardState[]) => {
      if (atoms.isFallbackActive(environmentId)) {
        clearPollTimer();
        return;
      }
      lastPollIntervalMs = pollIntervalFor(boards);
      // oxlint-disable-next-line effecttsgo/global-date -- Record completion timestamp for foreground resume checks.
      lastPollAtMs = Date.now();
      armPollTimer(lastPollIntervalMs);
    };

    reschedulePoll = (boards) => {
      if (!active || !authorized) return;
      scheduleAfterBoards(boards);
    };

    const fetchList = async (initial: boolean) => {
      if (!active || !authorized) return;
      clearPollTimer();
      listAbort?.abort();
      const controller = new AbortController();
      listAbort = controller;
      const requestEpoch = mutationEpoch;
      const requestGeneration = currentSessionGeneration;

      if (initial) {
        updateSnapshot((previous) => {
          if (previous.environmentId === environmentId && previous.loaded) return previous;
          return {
            environmentId,
            boards: previous.environmentId === environmentId ? previous.boards : EMPTY_BOARDS,
            loaded: false,
            loadingInitial: true,
            error: null,
            inFlightSends: previous.environmentId === environmentId ? previous.inFlightSends : 0,
          };
        });
      }

      const result = await runAtomCommand(
        registry,
        atoms.list,
        { environmentId, input: LIST_ACTION },
        { signal: controller.signal, reportFailure: false },
      );

      if (listAbort === controller) {
        listAbort = null;
      }
      if (
        !active ||
        !mounted ||
        currentEnvironmentId !== environmentId ||
        currentSessionGeneration !== requestGeneration
      ) {
        return;
      }
      if (isAtomCommandInterrupted(result)) {
        return;
      }
      if (requestEpoch !== mutationEpoch || inFlightSends > 0) {
        return;
      }

      if (AsyncResult.isSuccess(result)) {
        const nextBoards = result.value.boards;
        updateSnapshot((previous) => ({
          environmentId,
          boards:
            previous.environmentId === environmentId
              ? reuseUnchanged(previous.boards, nextBoards)
              : nextBoards,
          loaded: true,
          loadingInitial: false,
          error: null,
          inFlightSends: previous.environmentId === environmentId ? previous.inFlightSends : 0,
        }));
        scheduleAfterBoards(nextBoards);
        return;
      }

      const message = atomCommandFailureMessage(result);
      const authFailed = isAuthorizationFailure(result.cause);
      if (authFailed) {
        authorized = false;
        clearPollTimer();
      }
      updateSnapshot((previous) => ({
        environmentId,
        boards:
          !authFailed && previous.environmentId === environmentId ? previous.boards : EMPTY_BOARDS,
        loaded: !authFailed && previous.environmentId === environmentId ? previous.loaded : false,
        loadingInitial: false,
        error: message,
        inFlightSends: previous.environmentId === environmentId ? previous.inFlightSends : 0,
      }));
      if (!authFailed) {
        lastPollIntervalMs = IDLE_POLL_INTERVAL_MS;
        // oxlint-disable-next-line effecttsgo/global-date -- Record failure timestamp for foreground resume checks.
        lastPollAtMs = Date.now();
        armPollTimer(IDLE_POLL_INTERVAL_MS);
      }
    };

    const handleVisibilityChange = () => {
      if (!active || !authorized) return;
      if (!isForegroundVisible()) {
        clearPollTimer();
        return;
      }
      if (atoms.isFallbackActive(environmentId)) return;
      if (inFlightSends > 0) return;
      // oxlint-disable-next-line effecttsgo/global-date -- Elapsed background time determines whether an immediate refresh is due.
      const elapsed = Date.now() - lastPollAtMs;
      if (elapsed >= lastPollIntervalMs) {
        void fetchList(false);
      } else {
        armPollTimer(lastPollIntervalMs - elapsed);
      }
    };

    const unsubscribeFallback = atoms.subscribeFallback(environmentId, (nextSnapshot) => {
      if (!active || !authorized || !mounted || currentEnvironmentId !== environmentId) return;
      if (inFlightSends > 0) return;
      const nextBoards = nextSnapshot.boards;
      updateSnapshot((previous) => ({
        environmentId,
        boards:
          previous.environmentId === environmentId
            ? reuseUnchanged(previous.boards, nextBoards)
            : nextBoards,
        loaded: true,
        loadingInitial: false,
        error: null,
        inFlightSends: previous.environmentId === environmentId ? previous.inFlightSends : 0,
      }));
    });

    const unsubscribeForeground = subscribeQueryPollingForeground(handleVisibilityChange);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    void fetchList(true);

    return () => {
      active = false;
      mounted = false;
      reschedulePoll = null;
      clearPollTimer();
      listAbort?.abort();
      listAbort = null;
      unsubscribeFallback();
      unsubscribeForeground();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  };

  const send = async (action: BoardAction, target: SendTarget): Promise<BoardSnapshot> => {
    const { atoms, registry, environmentId: targetEnvironmentId } = target;
    if (atoms === null || targetEnvironmentId === null) {
      const denied = scopeRequiredError(AuthOrchestrationOperateScope);
      if (mounted && currentEnvironmentId === targetEnvironmentId) {
        updateSnapshot((previous) => ({
          ...(previous.environmentId === targetEnvironmentId
            ? previous
            : emptyBoardSnapshot(targetEnvironmentId)),
          error: denied.message,
        }));
      }
      throw denied;
    }

    const requestEpoch = action.type === "list" ? mutationEpoch : ++mutationEpoch;
    if (action.type !== "list") {
      listAbort?.abort();
      listAbort = null;
    }

    const callScopeEpoch = sendScopeEpoch;
    let counted = false;
    const adjustInFlight = (delta: 1 | -1) => {
      if (currentEnvironmentId !== targetEnvironmentId || callScopeEpoch !== sendScopeEpoch) return;
      if (delta === 1) {
        counted = true;
      } else if (!counted) {
        return;
      }
      inFlightSends = Math.max(0, inFlightSends + delta);
      if (!mounted) return;
      updateSnapshot((previous) => ({
        ...(previous.environmentId === targetEnvironmentId
          ? previous
          : emptyBoardSnapshot(targetEnvironmentId)),
        inFlightSends,
      }));
    };

    adjustInFlight(1);
    let rescheduled = false;
    let authRejected = false;
    try {
      const result =
        action.type === "list"
          ? await runAtomCommand(
              registry,
              atoms.list,
              { environmentId: targetEnvironmentId, input: action },
              { reportFailure: false },
            )
          : await runAtomCommand(
              registry,
              atoms.command,
              { environmentId: targetEnvironmentId, input: action },
              { reportFailure: false },
            );

      if (AsyncResult.isSuccess(result)) {
        const nextSnapshot = atoms.isFallbackActive(targetEnvironmentId)
          ? (atoms.getFallbackSnapshot(targetEnvironmentId) ?? result.value)
          : result.value;
        const staleList = action.type === "list" && requestEpoch !== mutationEpoch;
        if (mounted && currentEnvironmentId === targetEnvironmentId && !staleList) {
          updateSnapshot((previous) => ({
            environmentId: targetEnvironmentId,
            boards: currentCanManage
              ? previous.environmentId === targetEnvironmentId
                ? reuseUnchanged(previous.boards, nextSnapshot.boards)
                : nextSnapshot.boards
              : EMPTY_BOARDS,
            loaded: currentCanManage,
            loadingInitial: false,
            error: null,
            inFlightSends:
              previous.environmentId === targetEnvironmentId ? previous.inFlightSends : 0,
          }));
          reschedulePoll?.(nextSnapshot.boards);
          rescheduled = true;
        }
        return nextSnapshot;
      }

      const thrown = squashAtomCommandFailure(result);
      const message = atomCommandFailureMessage(result);
      const authFailed = isAuthorizationFailure(result.cause);
      authRejected = authFailed;
      if (
        mounted &&
        currentEnvironmentId === targetEnvironmentId &&
        !isAtomCommandInterrupted(result)
      ) {
        let preservedBoards: readonly BoardState[] = EMPTY_BOARDS;
        updateSnapshot((previous) => {
          preservedBoards =
            !authFailed && currentCanManage && previous.environmentId === targetEnvironmentId
              ? previous.boards
              : EMPTY_BOARDS;
          return {
            environmentId: targetEnvironmentId,
            boards: preservedBoards,
            loaded:
              !authFailed && currentCanManage && previous.environmentId === targetEnvironmentId
                ? previous.loaded
                : false,
            loadingInitial: false,
            error: message,
            inFlightSends:
              previous.environmentId === targetEnvironmentId ? previous.inFlightSends : 0,
          };
        });
        if (!authFailed) {
          reschedulePoll?.(preservedBoards);
          rescheduled = true;
        }
      }
      throw thrown;
    } finally {
      adjustInFlight(-1);
      if (
        !rescheduled &&
        !authRejected &&
        mounted &&
        currentEnvironmentId === targetEnvironmentId &&
        inFlightSends === 0
      ) {
        reschedulePoll?.(snapshot.boards);
      }
    }
  };

  return {
    subscribe,
    getSnapshot,
    sync,
    send,
  };
}

/**
 * Environment-scoped Agent Board hook for web and mobile clients.
 * Only fetches or polls while mounted, connected, foregrounded, and authorized as a full owner.
 */
export function useAgentBoard(environmentId: EnvironmentId | null): UseAgentBoardResult {
  const registry = useContext(RegistryContext);
  const atoms = resolveAgentBoardAtoms(registry);

  const canManage = useAtomValue(
    atoms !== null && environmentId !== null ? atoms.canManageAtom(environmentId) : FALSE_ATOM,
  );
  const isConnected = useAtomValue(
    atoms !== null && environmentId !== null ? atoms.isConnectedAtom(environmentId) : FALSE_ATOM,
  );
  const sessionGeneration = useAtomValue(
    atoms !== null && environmentId !== null
      ? atoms.sessionGenerationAtom(environmentId)
      : ZERO_ATOM,
  );

  const [controller] = useState(() => createAgentBoardController(environmentId));
  const view = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize board state with the environment's authenticated RPC, visibility listeners, and adaptive poll timer while mounted, connected, and foregrounded.
  useEffect(
    () =>
      controller.sync({
        atoms,
        registry,
        environmentId,
        canManage,
        isConnected,
        sessionGeneration,
      }),
    [controller, atoms, registry, environmentId, canManage, isConnected, sessionGeneration],
  );

  const send = useCallback(
    (action: BoardAction) => controller.send(action, { atoms, registry, environmentId }),
    [controller, atoms, registry, environmentId],
  );

  const sameEnvironment = view.environmentId === environmentId;
  const boards = canManage && sameEnvironment ? view.boards : EMPTY_BOARDS;
  const error = sameEnvironment ? view.error : null;
  const inFlightSends = sameEnvironment ? view.inFlightSends : 0;
  const pending =
    inFlightSends > 0 ||
    (canManage && isConnected && sameEnvironment && view.loadingInitial && !view.loaded);

  return {
    boards,
    send,
    pending,
    error,
    canManage,
  };
}
