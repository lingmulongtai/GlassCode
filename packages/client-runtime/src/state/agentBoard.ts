import type { BoardAction, BoardSnapshot } from "@t3tools/contracts/agentBoard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { requestGuarded } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";
import {
  createAgentBoardFallbackManager,
  type AgentBoardFallbackManager,
  type AgentBoardFallbackOptions,
  type AgentBoardFallbackStorage,
} from "./agentBoardFallback.ts";
import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  environmentConnectionAtom,
  environmentSessionGenerationAtom,
} from "./runtime.ts";
import { isUnknownRequestTag } from "./server.ts";

export type { AgentBoardFallbackOptions, AgentBoardFallbackStorage };

export interface AgentBoardEnvironmentAtoms {
  readonly list: AtomCommand<
    {
      readonly environmentId: EnvironmentId;
      readonly input: Extract<BoardAction, { readonly type: "list" }>;
    },
    BoardSnapshot,
    unknown
  >;
  readonly command: AtomCommand<
    { readonly environmentId: EnvironmentId; readonly input: BoardAction },
    BoardSnapshot,
    unknown
  >;
  readonly canManageAtom: (environmentId: EnvironmentId | null) => Atom.Atom<boolean>;
  readonly isConnectedAtom: (environmentId: EnvironmentId | null) => Atom.Atom<boolean>;
  readonly sessionGenerationAtom: (environmentId: EnvironmentId | null) => Atom.Atom<number>;
  readonly subscribeFallback: (
    environmentId: EnvironmentId,
    listener: (snapshot: BoardSnapshot) => void,
  ) => () => void;
  readonly getFallbackSnapshot: (environmentId: EnvironmentId) => BoardSnapshot | undefined;
  readonly isFallbackActive: (environmentId: EnvironmentId) => boolean;
  readonly clearFallbackEnvironment: (environmentId: EnvironmentId) => Effect.Effect<void>;
}

const FALSE_ATOM: Atom.Atom<boolean> = Atom.make(false).pipe(
  Atom.withLabel("environment-data:agent-board:false"),
);
const ZERO_ATOM: Atom.Atom<number> = Atom.make(0).pipe(
  Atom.withLabel("environment-data:agent-board:zero"),
);

const atomsByRuntime = new WeakMap<object, AgentBoardEnvironmentAtoms>();
const atomsByRegistry = new WeakMap<AtomRegistry.AtomRegistry, AgentBoardEnvironmentAtoms>();
const registeredFallbackManagers = new Set<WeakRef<AgentBoardFallbackManager>>();
let defaultAgentBoardAtoms: AgentBoardEnvironmentAtoms | null = null;
let defaultFallbackStorage: AgentBoardFallbackStorage | null = null;

function activeFallbackManagers(): ReadonlyArray<AgentBoardFallbackManager> {
  const active: Array<AgentBoardFallbackManager> = [];
  for (const ref of registeredFallbackManagers) {
    const manager = ref.deref();
    if (manager === undefined) {
      registeredFallbackManagers.delete(ref);
    } else {
      active.push(manager);
    }
  }
  return active;
}

function makeAgentBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  fallbackOptions?: AgentBoardFallbackOptions,
): AgentBoardEnvironmentAtoms {
  const fallback = createAgentBoardFallbackManager(fallbackOptions);
  if (defaultFallbackStorage !== null) {
    fallback.setStorage(defaultFallbackStorage);
  }
  registeredFallbackManagers.add(new WeakRef(fallback));

  const fallbackSessionByEnv = new Map<EnvironmentId, RpcSession>();

  const executeWithFallback = Effect.fn("AgentBoard.executeWithFallback")(function* (
    input: BoardAction,
    _registry: AtomRegistry.AtomRegistry,
    environmentId: EnvironmentId,
  ) {
    const supervisor = yield* EnvironmentSupervisor;
    const sessionOption = yield* SubscriptionRef.get(supervisor.session);
    const activeSession = Option.isSome(sessionOption) ? sessionOption.value : null;

    if (activeSession !== null && fallbackSessionByEnv.get(environmentId) === activeSession) {
      return yield* fallback.command(environmentId, input);
    }

    return yield* requestGuarded(WS_METHODS.agentBoardCommand, input).pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (activeSession !== null && fallbackSessionByEnv.get(environmentId) !== undefined) {
            fallbackSessionByEnv.delete(environmentId);
          }
        }),
      ),
      Effect.catchCause((cause) => {
        if (!isUnknownRequestTag(cause)) {
          return Effect.failCause(cause);
        }
        if (activeSession !== null) {
          fallbackSessionByEnv.set(environmentId, activeSession);
        }
        return fallback.command(environmentId, input);
      }),
    );
  });

  const list = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:agent-board:list",
    tag: WS_METHODS.agentBoardCommand,
    execute: executeWithFallback,
    concurrency: {
      mode: "singleFlight",
      key: ({ environmentId }) => environmentId,
    },
  });

  const command = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:agent-board:command",
    tag: WS_METHODS.agentBoardCommand,
    execute: executeWithFallback,
    concurrency: {
      mode: "serial",
      key: ({ environmentId }) => environmentId,
    },
  });

  const connectedByEnvironment = Atom.family((environmentId: EnvironmentId) => {
    const connection = environmentConnectionAtom(runtime, environmentId);
    return Atom.make((get) => {
      const result = get(connection);
      const current = AsyncResult.getOrElse(result, () => null);
      return current !== null && current[0].phase === "connected" && Option.isSome(current[1]);
    }).pipe(Atom.withLabel(`environment-data:agent-board:connected:${environmentId}`));
  });

  return {
    list: list as AgentBoardEnvironmentAtoms["list"],
    command: command as AgentBoardEnvironmentAtoms["command"],
    canManageAtom: (environmentId) =>
      environmentId === null ? FALSE_ATOM : command.permissionAtom(environmentId),
    isConnectedAtom: (environmentId) =>
      environmentId === null ? FALSE_ATOM : connectedByEnvironment(environmentId),
    sessionGenerationAtom: (environmentId) =>
      environmentId === null ? ZERO_ATOM : environmentSessionGenerationAtom(runtime, environmentId),
    subscribeFallback: (environmentId, listener) => fallback.subscribe(environmentId, listener),
    getFallbackSnapshot: (environmentId) => fallback.getSnapshot(environmentId),
    isFallbackActive: (environmentId) => fallbackSessionByEnv.has(environmentId),
    clearFallbackEnvironment: (environmentId) =>
      Effect.sync(() => {
        fallbackSessionByEnv.delete(environmentId);
      }).pipe(Effect.andThen(fallback.clearEnvironment(environmentId))),
  };
}

export function createAgentBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options?: { readonly fallbackOptions?: AgentBoardFallbackOptions },
): AgentBoardEnvironmentAtoms {
  const existing = atomsByRuntime.get(runtime);
  if (existing !== undefined) return existing;
  const created = makeAgentBoardEnvironmentAtoms(runtime, options?.fallbackOptions);
  atomsByRuntime.set(runtime, created);
  return created;
}

/**
 * Configures client-side persistence used when a connected server does not expose
 * `agentBoard.command` (for example, official upstream T3 Code servers).
 */
export function registerAgentBoardFallbackStorage(storage: AgentBoardFallbackStorage | null): void {
  defaultFallbackStorage = storage;
  for (const manager of activeFallbackManagers()) {
    manager.setStorage(storage);
  }
}

export function clearAgentBoardFallbackEnvironment(
  environmentId: EnvironmentId,
): Effect.Effect<void> {
  return Effect.forEach(
    activeFallbackManagers(),
    (manager) => manager.clearEnvironment(environmentId),
    { concurrency: "unbounded", discard: true },
  );
}

/**
 * Registers the client connection runtime that powers `useAgentBoard`.
 * When `registry` is supplied, the binding is isolated to that `AtomRegistry` (for tests or
 * multi-registry hosts); otherwise it serves as the app-wide fallback runtime.
 */
export function registerAgentBoardRuntime<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  registry?: AtomRegistry.AtomRegistry,
): () => void {
  const atoms = createAgentBoardEnvironmentAtoms(runtime);
  if (registry !== undefined) {
    atomsByRegistry.set(registry, atoms);
    return () => {
      if (atomsByRegistry.get(registry) === atoms) {
        atomsByRegistry.delete(registry);
      }
    };
  }
  defaultAgentBoardAtoms = atoms;
  return () => {
    if (defaultAgentBoardAtoms === atoms) {
      defaultAgentBoardAtoms = null;
    }
  };
}

export function resolveAgentBoardAtoms(
  registry: AtomRegistry.AtomRegistry,
): AgentBoardEnvironmentAtoms | null {
  return atomsByRegistry.get(registry) ?? defaultAgentBoardAtoms;
}
