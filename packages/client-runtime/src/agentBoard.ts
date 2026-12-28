import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { BoardAction, BoardSnapshot, BoardState } from "@t3tools/contracts/agentBoard";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useCallback, useContext, useEffect, useRef, useState } from "react";

import { isAuthorizationFailure, scopeRequiredError } from "./rpc/client.ts";
import { resolveAgentBoardAtoms } from "./state/agentBoard.ts";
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

interface BoardViewState {
  readonly environmentId: EnvironmentId | null;
  readonly boards: readonly BoardState[];
  readonly loaded: boolean;
  readonly loadingInitial: boolean;
  readonly error: string | null;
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

function emptyBoardState(environmentId: EnvironmentId | null): BoardViewState {
  return {
    environmentId,
    boards: EMPTY_BOARDS,
    loaded: false,
    loadingInitial: false,
    error: null,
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

  const [state, setState] = useState<BoardViewState>(() => emptyBoardState(environmentId));
  const [inFlightState, setInFlightState] = useState<{
    readonly environmentId: EnvironmentId | null;
    readonly count: number;
  }>({ environmentId, count: 0 });

  const mountedRef = useRef(false);
  const currentEnvRef = useRef<EnvironmentId | null>(environmentId);
  const canManageRef = useRef(canManage);
  const boardsRef = useRef<readonly BoardState[]>(EMPTY_BOARDS);
  const mutationEpochRef = useRef(0);
  const inFlightSendsRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const reschedulePollRef = useRef<((boards: readonly BoardState[]) => void) | null>(null);

  currentEnvRef.current = environmentId;
  canManageRef.current = canManage;
  boardsRef.current =
    canManage && state.environmentId === environmentId ? state.boards : EMPTY_BOARDS;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Track mount lifetime across React StrictMode remounts so settled async RPCs never update an unmounted component.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize board state with the environment's authenticated RPC while mounted, connected, and foregrounded.
  useEffect(() => {
    setState((previous) =>
      previous.environmentId === environmentId && canManage
        ? previous
        : emptyBoardState(environmentId),
    );
    inFlightSendsRef.current = 0;
    setInFlightState((previous) =>
      previous.environmentId === environmentId && previous.count === 0
        ? previous
        : { environmentId, count: 0 },
    );

    if (atoms === null || environmentId === null || !canManage || !isConnected) {
      reschedulePollRef.current = null;
      listAbortRef.current?.abort();
      listAbortRef.current = null;
      return;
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
        if (inFlightSendsRef.current > 0) return;
        void fetchList(false);
      }, delayMs);
    };

    const scheduleAfterBoards = (boards: readonly BoardState[]) => {
      lastPollIntervalMs = pollIntervalFor(boards);
      // oxlint-disable-next-line effecttsgo/global-date -- Record completion timestamp for foreground resume checks.
      lastPollAtMs = Date.now();
      armPollTimer(lastPollIntervalMs);
    };

    reschedulePollRef.current = (boards) => {
      if (!active || !authorized) return;
      scheduleAfterBoards(boards);
    };

    const fetchList = async (initial: boolean) => {
      if (!active || !authorized) return;
      clearPollTimer();
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      const requestEpoch = mutationEpochRef.current;

      if (initial) {
        setState((previous) => {
          if (previous.environmentId === environmentId && previous.loaded) return previous;
          return {
            environmentId,
            boards: previous.environmentId === environmentId ? previous.boards : EMPTY_BOARDS,
            loaded: false,
            loadingInitial: true,
            error: null,
          };
        });
      }

      const result = await runAtomCommand(
        registry,
        atoms.list,
        { environmentId, input: LIST_ACTION },
        { signal: controller.signal, reportFailure: false },
      );

      if (listAbortRef.current === controller) {
        listAbortRef.current = null;
      }
      if (!active || !mountedRef.current || currentEnvRef.current !== environmentId) {
        return;
      }
      if (isAtomCommandInterrupted(result)) {
        return;
      }
      if (requestEpoch !== mutationEpochRef.current || inFlightSendsRef.current > 0) {
        return;
      }

      if (AsyncResult.isSuccess(result)) {
        const nextBoards = result.value.boards;
        setState((previous) => ({
          environmentId,
          boards:
            previous.environmentId === environmentId
              ? reuseUnchanged(previous.boards, nextBoards)
              : nextBoards,
          loaded: true,
          loadingInitial: false,
          error: null,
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
      setState((previous) => ({
        environmentId,
        boards:
          !authFailed && previous.environmentId === environmentId ? previous.boards : EMPTY_BOARDS,
        loaded: !authFailed && previous.environmentId === environmentId ? previous.loaded : false,
        loadingInitial: false,
        error: message,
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
      if (inFlightSendsRef.current > 0) return;
      // oxlint-disable-next-line effecttsgo/global-date -- Elapsed background time determines whether an immediate refresh is due.
      const elapsed = Date.now() - lastPollAtMs;
      if (elapsed >= lastPollIntervalMs) {
        void fetchList(false);
      } else {
        armPollTimer(lastPollIntervalMs - elapsed);
      }
    };

    const unsubscribeForeground = subscribeQueryPollingForeground(handleVisibilityChange);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    void fetchList(true);

    return () => {
      active = false;
      reschedulePollRef.current = null;
      clearPollTimer();
      listAbortRef.current?.abort();
      listAbortRef.current = null;
      unsubscribeForeground();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [atoms, registry, environmentId, canManage, isConnected, sessionGeneration]);

  const send = useCallback(
    async (action: BoardAction): Promise<BoardSnapshot> => {
      const targetEnvironmentId = environmentId;
      if (atoms === null || targetEnvironmentId === null) {
        const denied = scopeRequiredError(AuthOrchestrationOperateScope);
        if (mountedRef.current && currentEnvRef.current === targetEnvironmentId) {
          setState((previous) => ({
            ...(previous.environmentId === targetEnvironmentId
              ? previous
              : emptyBoardState(targetEnvironmentId)),
            error: denied.message,
          }));
        }
        throw denied;
      }

      if (action.type !== "list") {
        mutationEpochRef.current += 1;
        listAbortRef.current?.abort();
        listAbortRef.current = null;
      }

      const adjustInFlight = (delta: 1 | -1) => {
        if (currentEnvRef.current !== targetEnvironmentId) return;
        inFlightSendsRef.current = Math.max(0, inFlightSendsRef.current + delta);
        if (!mountedRef.current) return;
        setInFlightState((previous) => ({
          environmentId: targetEnvironmentId,
          count: Math.max(
            0,
            (previous.environmentId === targetEnvironmentId ? previous.count : 0) + delta,
          ),
        }));
      };

      adjustInFlight(1);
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
          const snapshot = result.value;
          if (mountedRef.current && currentEnvRef.current === targetEnvironmentId) {
            setState((previous) => ({
              environmentId: targetEnvironmentId,
              boards: canManageRef.current
                ? previous.environmentId === targetEnvironmentId
                  ? reuseUnchanged(previous.boards, snapshot.boards)
                  : snapshot.boards
                : EMPTY_BOARDS,
              loaded: canManageRef.current,
              loadingInitial: false,
              error: null,
            }));
            reschedulePollRef.current?.(snapshot.boards);
          }
          return snapshot;
        }

        const thrown = squashAtomCommandFailure(result);
        const message = atomCommandFailureMessage(result);
        const authFailed = isAuthorizationFailure(result.cause);
        if (
          mountedRef.current &&
          currentEnvRef.current === targetEnvironmentId &&
          !isAtomCommandInterrupted(result)
        ) {
          setState((previous) => ({
            environmentId: targetEnvironmentId,
            boards:
              !authFailed && canManageRef.current && previous.environmentId === targetEnvironmentId
                ? previous.boards
                : EMPTY_BOARDS,
            loaded:
              !authFailed && canManageRef.current && previous.environmentId === targetEnvironmentId
                ? previous.loaded
                : false,
            loadingInitial: false,
            error: message,
          }));
          if (!authFailed) {
            reschedulePollRef.current?.(boardsRef.current);
          }
        }
        throw thrown;
      } finally {
        adjustInFlight(-1);
      }
    },
    [atoms, registry, environmentId],
  );

  const sameEnvironment = state.environmentId === environmentId;
  const boards = canManage && sameEnvironment ? state.boards : EMPTY_BOARDS;
  const error = sameEnvironment ? state.error : null;
  const inFlightSends = inFlightState.environmentId === environmentId ? inFlightState.count : 0;
  const pending =
    inFlightSends > 0 ||
    (canManage && isConnected && sameEnvironment && state.loadingInitial && !state.loaded);

  return {
    boards,
    send,
    pending,
    error,
    canManage,
  };
}
