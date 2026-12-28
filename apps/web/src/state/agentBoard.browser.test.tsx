import { RegistryContext } from "@effect/atom-react";
import { it } from "@effect/vitest";
import { useAgentBoard, type UseAgentBoardResult } from "@t3tools/client-runtime/agentBoard";
import {
  AVAILABLE_CONNECTION_STATE,
  EnvironmentRegistry,
  EnvironmentSupervisor,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";
import { layerRemoteHttpClient, type RpcSession } from "@t3tools/client-runtime/rpc";
import { registerAgentBoardRuntime } from "@t3tools/client-runtime/state/agent-board";
import { executeAtomQuery, setQueryPollingForeground } from "@t3tools/client-runtime/state/runtime";
import { createEnvironmentSessionAtoms } from "@t3tools/client-runtime/state/session";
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
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../test/render";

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

function makePreparedConnection(environmentId: EnvironmentId): PreparedConnection {
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: environmentId,
    httpBaseUrl: `https://${environmentId}.example.test`,
    wsBaseUrl: `wss://${environmentId}.example.test`,
  });
  return {
    environmentId,
    label: environmentId,
    httpBaseUrl: target.httpBaseUrl,
    socketUrl: `${target.wsBaseUrl}/ws`,
    httpAuthorization: { _tag: "Bearer", token: `token-${environmentId}` },
    target,
  };
}

function environmentIdFromRequest(input: RequestInfo | URL): EnvironmentId {
  const url =
    typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  return EnvironmentId.make(new URL(url).hostname.replace(/\.example\.test$/u, ""));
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
  return Effect.gen(function* () {
    setQueryPollingForeground(true);
    const sessionsByEnv = new Map<EnvironmentId, AuthSessionState>();
    const registry = AtomRegistry.make();
    const supervisors = new Map<
      EnvironmentId,
      {
        readonly state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>;
        readonly session: SubscriptionRef.SubscriptionRef<Option.Option<RpcSession>>;
        readonly prepared: SubscriptionRef.SubscriptionRef<Option.Option<PreparedConnection>>;
        readonly supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"];
      }
    >();

    for (const environmentId of [ENV_A, ENV_B]) {
      const preparedConnection = makePreparedConnection(environmentId);
      const state = yield* SubscriptionRef.make<SupervisorConnectionState>(CONNECTED_STATE);
      const rpcSession = {
        closed: Effect.never,
        client: {
          [WS_METHODS.agentBoardCommand]: (action: BoardAction) => handler(environmentId, action),
        },
      } as unknown as RpcSession;
      const session = yield* SubscriptionRef.make(Option.some(rpcSession));
      const prepared = yield* SubscriptionRef.make(Option.some(preparedConnection));
      const supervisor = {
        target: preparedConnection.target,
        state,
        session,
        prepared,
        connect: Effect.void,
        disconnect: Effect.void,
        retryNow: Effect.void,
        checkHttpOrigin: Effect.void,
      } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
      supervisors.set(environmentId, { state, session, prepared, supervisor });
    }

    const runtime = Atom.runtime(
      Layer.mergeAll(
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
        layerRemoteHttpClient(async (input) => {
          const environmentId = environmentIdFromRequest(input);
          const session = sessionsByEnv.get(environmentId);
          return session === undefined
            ? new Response(null, { status: 401 })
            : Response.json(session);
        }),
      ),
    );

    const sessionAtoms = createEnvironmentSessionAtoms(runtime);
    const mountedEnvs = new Set<EnvironmentId>();
    const unmounts: Array<() => void> = [];
    const unregister = registerAgentBoardRuntime(runtime, registry);

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        setQueryPollingForeground(true);
        unregister();
        for (const unmount of unmounts) unmount();
        registry.dispose();
      }),
    );

    const setSession = async (
      environmentId: EnvironmentId,
      scopes: ReadonlyArray<AuthEnvironmentScope>,
      authenticated = true,
    ) => {
      sessionsByEnv.set(environmentId, makeSession(scopes, authenticated));
      const atom = sessionAtoms.sessionStateAtom(environmentId);
      if (!mountedEnvs.has(environmentId)) {
        mountedEnvs.add(environmentId);
        unmounts.push(registry.mount(atom));
      } else {
        registry.refresh(atom);
      }
      await executeAtomQuery(registry, atom, {
        reportFailure: false,
      });
    };

    const setConnection = (environmentId: EnvironmentId, state: SupervisorConnectionState) =>
      SubscriptionRef.set(supervisors.get(environmentId)!.state, state);

    return {
      registry,
      setSession,
      setConnection,
    };
  });
}

it.live(
  "loads only when mounted and authorized, isolates environments, and stops polling on unmount or background",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const calls: Array<{
          readonly environmentId: EnvironmentId;
          readonly action: BoardAction;
        }> = [];
        const snapshots = new Map<EnvironmentId, BoardSnapshot>([
          [ENV_A, { boards: [makeBoard("board-a", "running", 100)] }],
          [ENV_B, { boards: [makeBoard("board-b", "paused", 200)] }],
        ]);

        const env = yield* setup((environmentId, action) =>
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
        yield* Effect.promise(() =>
          env.setSession(ENV_A, [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]),
        );
        yield* Effect.promise(() => env.setSession(ENV_B, AuthStandardClientScopes));

        let latest: UseAgentBoardResult | null = null;
        function Probe({ environmentId }: { readonly environmentId: EnvironmentId }) {
          latest = useAgentBoard(environmentId);
          return null;
        }

        // Test the hook directly without routing chrome.
        const screen = yield* Effect.acquireDisposable(
          Effect.promise(() =>
            render(
              <RegistryContext.Provider value={env.registry}>
                <Probe environmentId={ENV_A} />
              </RegistryContext.Provider>,
              { router: false },
            ),
          ),
        );

        expect(latest!.canManage).toBe(false);
        expect(latest!.boards).toEqual([]);
        expect(calls).toEqual([]);

        yield* Effect.promise(async () => {
          await expect(latest!.send({ type: "pause", id: "board-a" })).rejects.toMatchObject({
            _tag: "EnvironmentAuthorizationError",
          });
        });
        expect(calls).toEqual([]);

        // Switching to authorized ENV_B loads ENV_B's boards without leaking ENV_A's error.
        yield* Effect.promise(() =>
          screen.rerender(
            <RegistryContext.Provider value={env.registry}>
              <Probe environmentId={ENV_B} />
            </RegistryContext.Provider>,
          ),
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(latest!.canManage).toBe(true);
            expect(latest!.boards.map((board) => board.id)).toEqual(["board-b"]);
            expect(latest!.error).toBeNull();
          }),
        );

        // Activate fake timers after mounting so subsequent polling timers run on the fake clock.
        yield* Effect.acquireDisposable(Effect.sync(() => fakeTimers()));

        // Granting full owner scopes on ENV_A and switching back fetches ENV_A and drops ENV_B's boards immediately.
        yield* Effect.promise(() =>
          act(async () => {
            await env.setSession(ENV_A, AuthStandardClientScopes);
          }),
        );
        yield* Effect.promise(() =>
          screen.rerender(
            <RegistryContext.Provider value={env.registry}>
              <Probe environmentId={ENV_A} />
            </RegistryContext.Provider>,
          ),
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(latest!.boards.map((board) => board.id)).toEqual(["board-a"]);
          }),
        );

        // Running board polls at 2s and keeps referential stability when snapshot data is unchanged.
        const runningBoardsRef = latest!.boards;
        const callsBeforeActivePoll = calls.length;
        yield* Effect.promise(() =>
          act(async () => {
            await vi.advanceTimersByTimeAsync(2_100);
          }),
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(calls.length).toBe(callsBeforeActivePoll + 1);
          }),
        );
        expect(latest!.boards).toBe(runningBoardsRef);

        // Trigger a mutation (`pause`), verify immediate snapshot update and slower idle polling.
        const paused = yield* Effect.promise(() =>
          act(() => latest!.send({ type: "pause", id: "board-a" })),
        );
        expect(paused.boards[0]?.status).toBe("paused");
        expect(latest!.boards[0]?.status).toBe("paused");
        const callsAfterPause = calls.length;

        // Idle board should NOT poll at 2s.
        yield* Effect.promise(() =>
          act(async () => {
            await vi.advanceTimersByTimeAsync(3_000);
          }),
        );
        expect(calls.length).toBe(callsAfterPause);

        // Backgrounding pauses idle polling even past 15s.
        yield* Effect.promise(() =>
          act(() => {
            setQueryPollingForeground(false);
          }),
        );
        yield* Effect.promise(() =>
          act(async () => {
            await vi.advanceTimersByTimeAsync(20_000);
          }),
        );
        expect(calls.length).toBe(callsAfterPause);

        // Foregrounding resumes with one overdue refresh.
        yield* Effect.promise(() =>
          act(async () => {
            setQueryPollingForeground(true);
            await vi.advanceTimersByTimeAsync(0);
          }),
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(calls.length).toBe(callsAfterPause + 1);
          }),
        );

        // Revoking permissions immediately clears boards and stops future polls.
        const callsBeforeRevoke = calls.length;
        yield* Effect.promise(() =>
          act(async () => {
            await env.setSession(ENV_A, [AuthOrchestrationReadScope]);
          }),
        );
        expect(latest!.canManage).toBe(false);
        expect(latest!.boards).toEqual([]);
        yield* Effect.promise(() =>
          act(async () => {
            await vi.advanceTimersByTimeAsync(20_000);
          }),
        );
        expect(calls.length).toBe(callsBeforeRevoke);

        // Re-granting resumes polling, and unmounting stops all timers immediately.
        yield* Effect.promise(() =>
          act(async () => {
            await env.setSession(ENV_A, AuthStandardClientScopes);
          }),
        );
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(calls.length).toBe(callsBeforeRevoke + 1);
          }),
        );
        const callsBeforeUnmount = calls.length;
        yield* Effect.promise(() => screen.unmount());
        yield* Effect.promise(() =>
          act(async () => {
            await vi.advanceTimersByTimeAsync(20_000);
          }),
        );
        expect(calls.length).toBe(callsBeforeUnmount);
      }),
    ),
);

it.live(
  "ignores stale list replies after a mutation, surfaces BoardError, and stops after unmount",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const listGate = yield* Deferred.make<void>();
        let listCount = 0;

        const env = yield* setup((_environmentId, action) => {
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

        yield* Effect.promise(() => env.setSession(ENV_A, AuthStandardClientScopes));

        let latest: UseAgentBoardResult | null = null;
        function Probe() {
          latest = useAgentBoard(ENV_A);
          return null;
        }

        // Test the hook directly without routing chrome.
        const screen = yield* Effect.acquireDisposable(
          Effect.promise(() =>
            render(
              <RegistryContext.Provider value={env.registry}>
                <Probe />
              </RegistryContext.Provider>,
              { router: false },
            ),
          ),
        );

        // Initial list is suspended; sending a mutation must supersede it cleanly.
        yield* Effect.promise(() =>
          vi.waitFor(() => {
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
          }),
        );

        const mutated = yield* Effect.promise(() =>
          act(() => latest!.send({ type: "pause", id: "mutated-board" })),
        );
        expect(mutated.boards.map((board) => board.id)).toEqual(["mutated-board"]);
        expect(latest!.boards.map((board) => board.id)).toEqual(["mutated-board"]);

        // Release the old list attempt; it must NOT clobber the newer mutation snapshot.
        yield* Deferred.succeed(listGate, undefined);
        yield* Effect.promise(() =>
          act(async () => {
            await Promise.resolve();
          }),
        );
        expect(latest!.boards.map((board) => board.id)).toEqual(["mutated-board"]);

        // BoardError rejects send() and sets error while keeping existing boards visible.
        let caught: unknown;
        yield* Effect.promise(() =>
          act(async () => {
            try {
              await latest!.send({ type: "stop", id: "fail" });
            } catch (error) {
              caught = error;
            }
          }),
        );
        expect(caught).toMatchObject({
          _tag: "BoardError",
          message: "Cannot stop failed board.",
        });
        yield* Effect.promise(() =>
          vi.waitFor(() => {
            expect(latest!.error).toBe("Cannot stop failed board.");
            expect(latest!.boards.map((board) => board.id)).toEqual(["mutated-board"]);
          }),
        );

        // Disconnecting pauses polling cleanly.
        yield* env.setConnection(ENV_A, AVAILABLE_CONNECTION_STATE);
        yield* Effect.promise(() => screen.unmount());
        expect(listCount).toBe(1);
      }),
    ),
);
