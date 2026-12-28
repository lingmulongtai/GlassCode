import { RegistryContext } from "@effect/atom-react";
import { useAgentBoard, type UseAgentBoardResult } from "@t3tools/client-runtime/agentBoard";
import { registerAgentBoardRuntime } from "@t3tools/client-runtime/state/agent-board";
import { setQueryPollingForeground } from "@t3tools/client-runtime/state/runtime";
import {
  BoardError,
  type BoardAction,
  type BoardSnapshot,
  type BoardState,
} from "@t3tools/contracts/agentBoard";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import type { RpcSession } from "@t3tools/client-runtime/rpc";
import { act, render } from "../../test/render";

const sessionAtoms = vi.hoisted(() => ({
  byEnv: null as ReturnType<
    typeof Atom.family<
      EnvironmentId,
      Atom.Writable<AsyncResult.AsyncResult<AuthSessionState, unknown>>
    >
  > | null,
}));

vi.mock("@t3tools/client-runtime/state/session", async (original) => {
  const actual = await original<typeof import("@t3tools/client-runtime/state/session")>();
  return {
    ...actual,
    createEnvironmentSessionAtoms: () => ({
      sessionStateAtom: (environmentId: EnvironmentId) => sessionAtoms.byEnv!(environmentId),
    }),
  };
});

const ENV_A = EnvironmentId.make("board-env-a");
const ENV_B = EnvironmentId.make("board-env-b");

function makeSession(
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  authenticated = true,
): AuthSessionState {
  return {
    authenticated,
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    scopes,
    permissions: scopes,
  };
}

function makeBoard(id: string, status: BoardState["status"], updatedAt = 100): BoardState {
  return {
    id,
    config: {
      projectId: ProjectId.make("project-1"),
      goal: `Goal ${id}`,
      seats: [
        {
          id: "builder",
          role: "Implement",
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
          writer: true,
          enabled: true,
        },
        {
          id: "reviewer",
          role: "Review",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claude"),
            model: "claude-sonnet-4-6",
          },
          writer: false,
          enabled: true,
        },
      ],
      budgets: [],
      deadline: 0,
      maxTurns: 10,
      reservePercent: 10,
      autoAssign: false,
    },
    posts: [],
    status,
    reason: "",
    queue: status === "running" ? ["builder"] : [],
    active: null,
    updatedAt,
  };
}

const CONNECTED_STATE: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  generation: 1,
};

function setup(
  handler: (
    environmentId: EnvironmentId,
    action: BoardAction,
  ) => Effect.Effect<BoardSnapshot, BoardError>,
) {
  setQueryPollingForeground(true);
  sessionAtoms.byEnv = Atom.family((_id: EnvironmentId) =>
    Atom.make<AsyncResult.AsyncResult<AuthSessionState, unknown>>(AsyncResult.initial()),
  );
  const registry = AtomRegistry.make();
  const supervisors = new Map<
    EnvironmentId,
    {
      readonly state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>;
      readonly session: SubscriptionRef.SubscriptionRef<Option.Option<RpcSession>>;
      readonly supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"];
    }
  >();

  for (const environmentId of [ENV_A, ENV_B]) {
    const state = Effect.runSync(SubscriptionRef.make<SupervisorConnectionState>(CONNECTED_STATE));
    const rpcSession = {
      client: {
        [WS_METHODS.agentBoardCommand]: (action: BoardAction) => handler(environmentId, action),
      },
    } as unknown as RpcSession;
    const session = Effect.runSync(SubscriptionRef.make(Option.some(rpcSession)));
    const supervisor = {
      target: { environmentId, label: environmentId },
      state,
      session,
    } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
    supervisors.set(environmentId, { state, session, supervisor });
    registry.mount(sessionAtoms.byEnv(environmentId));
  }

  const runtime = Atom.runtime(
    Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
      run: <A, E, R>(environmentId: EnvironmentId, effect: Effect.Effect<A, E, R>) =>
        Effect.provideService(
          effect,
          EnvironmentSupervisor.EnvironmentSupervisor,
          supervisors.get(environmentId)!.supervisor,
        ),
      followStream: <A, E, R>(environmentId: EnvironmentId, stream: Stream.Stream<A, E, R>) =>
        Stream.provideService(
          stream,
          EnvironmentSupervisor.EnvironmentSupervisor,
          supervisors.get(environmentId)!.supervisor,
        ),
    } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
  );

  const unregister = registerAgentBoardRuntime(runtime, registry);

  const setSession = (
    environmentId: EnvironmentId,
    scopes: ReadonlyArray<AuthEnvironmentScope>,
    authenticated = true,
  ) => {
    registry.set(
      sessionAtoms.byEnv!(environmentId),
      AsyncResult.success(makeSession(scopes, authenticated)),
    );
  };

  const setConnection = (environmentId: EnvironmentId, state: SupervisorConnectionState) => {
    Effect.runSync(SubscriptionRef.set(supervisors.get(environmentId)!.state, state));
  };

  const dispose = () => {
    setQueryPollingForeground(true);
    unregister();
    registry.dispose();
  };

  return {
    registry,
    setSession,
    setConnection,
    [Symbol.dispose]: dispose,
  };
}

it("loads only when mounted and authorized, isolates environments, and stops polling on unmount or background", async () => {
  const calls: Array<{ readonly environmentId: EnvironmentId; readonly action: BoardAction }> = [];
  const snapshots = new Map<EnvironmentId, BoardSnapshot>([
    [ENV_A, { boards: [makeBoard("board-a", "running", 100)] }],
    [ENV_B, { boards: [makeBoard("board-b", "paused", 200)] }],
  ]);

  using env = setup((environmentId, action) =>
    Effect.sync(() => {
      calls.push({ environmentId, action });
      if (action.type === "pause") {
        const next: BoardSnapshot = { boards: [makeBoard(action.id, "paused", 150)] };
        snapshots.set(environmentId, next);
        return next;
      }
      return snapshots.get(environmentId) ?? { boards: [] };
    }),
  );

  // Narrowed session on ENV_A (missing access:write) must neither fetch nor allow send.
  env.setSession(ENV_A, [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]);
  env.setSession(ENV_B, AuthStandardClientScopes);

  let latest: UseAgentBoardResult | null = null;
  function Probe({ environmentId }: { readonly environmentId: EnvironmentId }) {
    latest = useAgentBoard(environmentId);
    return null;
  }

  // Test the hook directly without routing chrome.
  await using screen = await render(
    <RegistryContext.Provider value={env.registry}>
      <Probe environmentId={ENV_A} />
    </RegistryContext.Provider>,
    { router: false },
  );

  expect(latest!.canManage).toBe(false);
  expect(latest!.boards).toEqual([]);
  expect(calls).toEqual([]);

  await expect(latest!.send({ type: "pause", id: "board-a" })).rejects.toMatchObject({
    _tag: "EnvironmentAuthorizationError",
  });
  expect(calls).toEqual([]);

  // Switching to authorized ENV_B loads ENV_B's boards without leaking ENV_A's error.
  await screen.rerender(
    <RegistryContext.Provider value={env.registry}>
      <Probe environmentId={ENV_B} />
    </RegistryContext.Provider>,
  );
  await vi.waitFor(() => {
    expect(latest!.canManage).toBe(true);
    expect(latest!.boards.map((board) => board.id)).toEqual(["board-b"]);
    expect(latest!.error).toBeNull();
  });

  // Activate fake timers after mounting so subsequent polling timers run on the fake clock.
  vi.useFakeTimers();
  using _timers = {
    [Symbol.dispose]: () => {
      vi.useRealTimers();
    },
  };

  // Granting full owner scopes on ENV_A and switching back fetches ENV_A and drops ENV_B's boards immediately.
  await act(() => {
    env.setSession(ENV_A, AuthStandardClientScopes);
  });
  await screen.rerender(
    <RegistryContext.Provider value={env.registry}>
      <Probe environmentId={ENV_A} />
    </RegistryContext.Provider>,
  );
  await vi.waitFor(() => {
    expect(latest!.boards.map((board) => board.id)).toEqual(["board-a"]);
  });

  // Running board polls at 2s and keeps referential stability when snapshot data is unchanged.
  const runningBoardsRef = latest!.boards;
  const callsBeforeActivePoll = calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2_100);
  });
  await vi.waitFor(() => {
    expect(calls.length).toBe(callsBeforeActivePoll + 1);
  });
  expect(latest!.boards).toBe(runningBoardsRef);

  // Trigger a mutation (`pause`), verify immediate snapshot update and slower idle polling.
  const paused = await act(() => latest!.send({ type: "pause", id: "board-a" }));
  expect(paused.boards[0]?.status).toBe("paused");
  expect(latest!.boards[0]?.status).toBe("paused");
  const callsAfterPause = calls.length;

  // Idle board should NOT poll at 2s.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3_000);
  });
  expect(calls.length).toBe(callsAfterPause);

  // Backgrounding pauses idle polling even past 15s.
  await act(() => {
    setQueryPollingForeground(false);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(calls.length).toBe(callsAfterPause);

  // Foregrounding resumes with one overdue refresh.
  await act(async () => {
    setQueryPollingForeground(true);
    await vi.advanceTimersByTimeAsync(0);
  });
  await vi.waitFor(() => {
    expect(calls.length).toBe(callsAfterPause + 1);
  });

  // Revoking permissions immediately clears boards and stops future polls.
  const callsBeforeRevoke = calls.length;
  await act(() => {
    env.setSession(ENV_A, [AuthOrchestrationReadScope]);
  });
  expect(latest!.canManage).toBe(false);
  expect(latest!.boards).toEqual([]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(calls.length).toBe(callsBeforeRevoke);

  // Re-granting resumes polling, and unmounting stops all timers immediately.
  await act(() => {
    env.setSession(ENV_A, AuthStandardClientScopes);
  });
  await vi.waitFor(() => {
    expect(calls.length).toBe(callsBeforeRevoke + 1);
  });
  const callsBeforeUnmount = calls.length;
  await screen.unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000);
  });
  expect(calls.length).toBe(callsBeforeUnmount);
});

it("ignores stale list replies after a mutation, surfaces BoardError, and stops after unmount", async () => {
  const listGate = Deferred.makeUnsafe<void>();
  let listCount = 0;

  using env = setup((_environmentId, action) => {
    if (action.type === "list") {
      listCount += 1;
      const attempt = listCount;
      return attempt === 1
        ? Deferred.await(listGate).pipe(
            Effect.as({ boards: [makeBoard("stale-board", "running", 50)] }),
          )
        : Effect.succeed({ boards: [makeBoard("fresh-board", "running", 200)] });
    }
    if (action.type === "stop" && action.id === "fail") {
      return Effect.fail(new BoardError({ message: "Cannot stop failed board." }));
    }
    return Effect.succeed({ boards: [makeBoard("mutated-board", "paused", 300)] });
  });

  env.setSession(ENV_A, AuthStandardClientScopes);

  let latest: UseAgentBoardResult | null = null;
  function Probe() {
    latest = useAgentBoard(ENV_A);
    return null;
  }

  // Test the hook directly without routing chrome.
  await using screen = await render(
    <RegistryContext.Provider value={env.registry}>
      <Probe />
    </RegistryContext.Provider>,
    { router: false },
  );

  // Initial list is suspended; sending a mutation must supersede it cleanly.
  await vi.waitFor(() => {
    expect({
      canManage: latest!.canManage,
      pending: latest!.pending,
      error: latest!.error,
      listCount,
    }).toEqual({
      canManage: true,
      pending: true,
      error: null,
      listCount: 1,
    });
  });

  const mutated = await act(() => latest!.send({ type: "pause", id: "mutated-board" }));
  expect(mutated.boards.map((board) => board.id)).toEqual(["mutated-board"]);
  expect(latest!.boards.map((board) => board.id)).toEqual(["mutated-board"]);

  // Release the old list attempt; it must NOT clobber the newer mutation snapshot.
  Effect.runSync(Deferred.succeed(listGate, undefined));
  await act(async () => {
    await Promise.resolve();
  });
  expect(latest!.boards.map((board) => board.id)).toEqual(["mutated-board"]);

  // BoardError rejects send() and sets error while keeping existing boards visible.
  let caught: unknown;
  await act(async () => {
    try {
      await latest!.send({ type: "stop", id: "fail" });
    } catch (error) {
      caught = error;
    }
  });
  expect(caught).toMatchObject({
    _tag: "BoardError",
    message: "Cannot stop failed board.",
  });
  await vi.waitFor(() => {
    expect(latest!.error).toBe("Cannot stop failed board.");
    expect(latest!.boards.map((board) => board.id)).toEqual(["mutated-board"]);
  });

  // Disconnecting pauses polling cleanly.
  await act(() => {
    env.setConnection(ENV_A, AVAILABLE_CONNECTION_STATE);
  });
  await screen.unmount();
  expect(listCount).toBe(1);
});
