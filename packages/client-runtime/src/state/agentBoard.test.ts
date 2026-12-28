import { describe, expect, it } from "@effect/vitest";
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

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import * as RpcHttp from "../rpc/http.ts";
import type { RpcSession } from "../rpc/session.ts";
import {
  createAgentBoardEnvironmentAtoms,
  registerAgentBoardRuntime,
  resolveAgentBoardAtoms,
} from "./agentBoard.ts";
import { awaitAtomResult, runAtomCommand, squashAtomCommandFailure } from "./runtime.ts";
import { createEnvironmentSessionAtoms } from "./session.ts";

const ENV_A = EnvironmentId.make("env-a");
const ENV_B = EnvironmentId.make("env-b");

function makeSessionState(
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
  const hostname = new URL(url).hostname;
  return EnvironmentId.make(hostname.replace(/\.example\.test$/u, ""));
}

function makeBoard(id: string, status: BoardState["status"] = "running"): BoardState {
  return {
    id,
    config: {
      projectId: ProjectId.make("project-1"),
      goal: `Goal for ${id}`,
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
    queue: ["builder"],
    active: null,
    updatedAt: 100,
  };
}

const CONNECTED_STATE: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  generation: 1,
};

function makeHarness(
  handler: (
    environmentId: EnvironmentId,
    action: BoardAction,
  ) => Effect.Effect<BoardSnapshot, BoardError>,
) {
  return Effect.gen(function* () {
    const sessionsByEnv = new Map<EnvironmentId, AuthSessionState>();
    const supervisors = new Map<
      EnvironmentId,
      {
        readonly state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>;
        readonly session: SubscriptionRef.SubscriptionRef<Option.Option<RpcSession>>;
        readonly prepared: SubscriptionRef.SubscriptionRef<Option.Option<PreparedConnection>>;
        readonly supervisor: EnvironmentSupervisor["Service"];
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
      } as unknown as EnvironmentSupervisor["Service"];
      supervisors.set(environmentId, { state, session, prepared, supervisor });
    }

    const runtime = Atom.runtime(
      Layer.mergeAll(
        Layer.succeed(EnvironmentRegistry, {
          run: <A, E, R>(environmentId: EnvironmentId, effect: Effect.Effect<A, E, R>) =>
            Effect.provideService(
              effect,
              EnvironmentSupervisor,
              supervisors.get(environmentId)!.supervisor,
            ),
          followStream: <A, E, R>(environmentId: EnvironmentId, stream: Stream.Stream<A, E, R>) =>
            Stream.provideService(
              stream,
              EnvironmentSupervisor,
              supervisors.get(environmentId)!.supervisor,
            ),
        } as unknown as EnvironmentRegistry["Service"]),
        RpcHttp.layerRemoteHttpClient(async (input) => {
          const environmentId = environmentIdFromRequest(input);
          const session = sessionsByEnv.get(environmentId);
          return session === undefined
            ? new Response(null, { status: 401 })
            : Response.json(session);
        }),
      ),
    );

    const registry = AtomRegistry.make();
    const sessionAtoms = createEnvironmentSessionAtoms(runtime);
    const mountedEnvs = new Set<EnvironmentId>();
    const unmounts: Array<() => void> = [];
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        for (const unmount of unmounts) unmount();
        registry.dispose();
      }),
    );

    const setSession = (
      environmentId: EnvironmentId,
      scopes: ReadonlyArray<AuthEnvironmentScope>,
      authenticated = true,
    ) => {
      sessionsByEnv.set(environmentId, makeSessionState(scopes, authenticated));
      const atom = sessionAtoms.sessionStateAtom(environmentId);
      if (!mountedEnvs.has(environmentId)) {
        mountedEnvs.add(environmentId);
        unmounts.push(registry.mount(atom));
      } else {
        registry.refresh(atom);
      }
      return awaitAtomResult(registry, atom);
    };

    const atoms = createAgentBoardEnvironmentAtoms(runtime);
    return { runtime, registry, atoms, supervisors, setSession };
  });
}

describe("agentBoard client-runtime bindings", () => {
  it.effect("isolates runtime registrations per AtomRegistry and falls back cleanly", () =>
    Effect.gen(function* () {
      const registryA = AtomRegistry.make();
      const registryB = AtomRegistry.make();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          registryA.dispose();
          registryB.dispose();
        }),
      );

      const runtimeA = Atom.runtime(
        Layer.succeed(EnvironmentRegistry, {} as EnvironmentRegistry["Service"]),
      );
      const runtimeB = Atom.runtime(
        Layer.succeed(EnvironmentRegistry, {} as EnvironmentRegistry["Service"]),
      );

      const unregisterA = registerAgentBoardRuntime(runtimeA, registryA);
      const unregisterB = registerAgentBoardRuntime(runtimeB, registryB);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          unregisterA();
          unregisterB();
        }),
      );

      expect(resolveAgentBoardAtoms(registryA)).toBe(createAgentBoardEnvironmentAtoms(runtimeA));
      expect(resolveAgentBoardAtoms(registryB)).toBe(createAgentBoardEnvironmentAtoms(runtimeB));
      expect(resolveAgentBoardAtoms(registryA)).not.toBe(resolveAgentBoardAtoms(registryB));

      unregisterA();
      expect(resolveAgentBoardAtoms(registryA)).toBeNull();
      expect(resolveAgentBoardAtoms(registryB)).toBe(createAgentBoardEnvironmentAtoms(runtimeB));
    }),
  );

  it.effect("enforces full owner permissions before transport and isolates environments", () =>
    Effect.gen(function* () {
      const calls: Array<{ readonly environmentId: EnvironmentId; readonly action: BoardAction }> =
        [];
      const { registry, atoms, setSession } = yield* makeHarness((environmentId, action) =>
        Effect.sync(() => {
          calls.push({ environmentId, action });
          return { boards: [makeBoard(`board-${environmentId}`)] };
        }),
      );

      // Narrowed session on ENV_A is blocked before any RPC leaves the client.
      yield* setSession(ENV_A, [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]);
      expect(registry.get(atoms.canManageAtom(ENV_A))).toBe(false);
      const denied = yield* Effect.promise(() =>
        runAtomCommand(
          registry,
          atoms.list,
          { environmentId: ENV_A, input: { type: "list" } },
          { reportFailure: false },
        ),
      );
      expect(denied._tag).toBe("Failure");
      if (denied._tag === "Failure") {
        expect(squashAtomCommandFailure(denied)).toMatchObject({
          _tag: "EnvironmentAuthorizationError",
        });
      }
      expect(calls).toEqual([]);

      // Full owner grant on ENV_A allows RPC on ENV_A only; ENV_B remains denied.
      yield* setSession(ENV_A, AuthStandardClientScopes);
      yield* setSession(ENV_B, [AuthOrchestrationReadScope]);
      expect(registry.get(atoms.canManageAtom(ENV_A))).toBe(true);
      expect(registry.get(atoms.canManageAtom(ENV_B))).toBe(false);

      const ok = yield* Effect.promise(() =>
        runAtomCommand(
          registry,
          atoms.list,
          { environmentId: ENV_A, input: { type: "list" } },
          { reportFailure: false },
        ),
      );
      expect(ok._tag).toBe("Success");
      if (ok._tag === "Success") {
        expect(ok.value.boards.map((board) => board.id)).toEqual(["board-env-a"]);
      }

      const deniedB = yield* Effect.promise(() =>
        runAtomCommand(
          registry,
          atoms.command,
          { environmentId: ENV_B, input: { type: "pause", id: "board-env-b" } },
          { reportFailure: false },
        ),
      );
      expect(deniedB._tag).toBe("Failure");
      expect(calls).toEqual([{ environmentId: ENV_A, action: { type: "list" } }]);
    }),
  );

  it.effect(
    "serializes mutations per environment and single-flights concurrent list requests",
    () =>
      Effect.gen(function* () {
        const order: string[] = [];
        const firstGate = yield* Deferred.make<void>();
        const listGate = yield* Deferred.make<void>();
        const firstStarted = yield* Deferred.make<void>();
        const listStarted = yield* Deferred.make<void>();

        const { registry, atoms, setSession } = yield* makeHarness((_environmentId, action) =>
          Effect.gen(function* () {
            if (action.type === "list") {
              order.push("list:start");
              yield* Deferred.succeed(listStarted, undefined);
              yield* Deferred.await(listGate);
              order.push("list:end");
              return { boards: [makeBoard("b1")] };
            }
            if (action.type === "pause") {
              order.push("pause:start");
              yield* Deferred.succeed(firstStarted, undefined);
              yield* Deferred.await(firstGate);
              order.push("pause:end");
              return { boards: [makeBoard("b1", "paused")] };
            }
            order.push(`${action.type}:run`);
            return { boards: [makeBoard("b1", "running")] };
          }),
        );

        yield* setSession(ENV_A, AuthStandardClientScopes);

        // Two concurrent list calls on the same environment share a single flight.
        const listA = runAtomCommand(
          registry,
          atoms.list,
          { environmentId: ENV_A, input: { type: "list" } },
          { reportFailure: false },
        );
        const listB = runAtomCommand(
          registry,
          atoms.list,
          { environmentId: ENV_A, input: { type: "list" } },
          { reportFailure: false },
        );
        yield* Deferred.await(listStarted);
        yield* Deferred.succeed(listGate, undefined);
        const [resA, resB] = yield* Effect.promise(() => Promise.all([listA, listB]));
        expect(resA._tag).toBe("Success");
        expect(resB._tag).toBe("Success");
        expect(order).toEqual(["list:start", "list:end"]);

        // Two mutations on the same environment run strictly serially.
        order.length = 0;
        const pausePromise = runAtomCommand(
          registry,
          atoms.command,
          { environmentId: ENV_A, input: { type: "pause", id: "b1" } },
          { reportFailure: false },
        );
        yield* Deferred.await(firstStarted);
        const resumePromise = runAtomCommand(
          registry,
          atoms.command,
          { environmentId: ENV_A, input: { type: "resume", id: "b1" } },
          { reportFailure: false },
        );
        yield* Deferred.succeed(firstGate, undefined);
        const [pauseRes, resumeRes] = yield* Effect.promise(() =>
          Promise.all([pausePromise, resumePromise]),
        );
        expect(pauseRes._tag).toBe("Success");
        expect(resumeRes._tag).toBe("Success");
        expect(order).toEqual(["pause:start", "pause:end", "resume:run"]);
      }),
  );

  it.effect("surfaces BoardError failures cleanly without swallowing them", () =>
    Effect.gen(function* () {
      const { registry, atoms, supervisors, setSession } = yield* makeHarness(() =>
        Effect.fail(new BoardError({ message: "Another board is already editing this project." })),
      );
      // Confirm non-null connection state references remain unused without crashing.
      yield* SubscriptionRef.set(supervisors.get(ENV_B)!.state, AVAILABLE_CONNECTION_STATE);

      yield* setSession(ENV_A, AuthStandardClientScopes);
      const failure = yield* Effect.promise(() =>
        runAtomCommand(
          registry,
          atoms.command,
          { environmentId: ENV_A, input: { type: "stop", id: "b1" } },
          { reportFailure: false },
        ),
      );
      expect(failure._tag).toBe("Failure");
      if (failure._tag === "Failure") {
        expect(squashAtomCommandFailure(failure)).toMatchObject({
          _tag: "BoardError",
          message: "Another board is already editing this project.",
        });
      }
    }),
  );
});
