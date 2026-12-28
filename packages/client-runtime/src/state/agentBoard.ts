import type { BoardAction, BoardSnapshot } from "@t3tools/contracts/agentBoard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  environmentConnectionAtom,
  environmentSessionGenerationAtom,
} from "./runtime.ts";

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
}

const FALSE_ATOM: Atom.Atom<boolean> = Atom.make(false).pipe(
  Atom.withLabel("environment-data:agent-board:false"),
);
const ZERO_ATOM: Atom.Atom<number> = Atom.make(0).pipe(
  Atom.withLabel("environment-data:agent-board:zero"),
);

const atomsByRuntime = new WeakMap<object, AgentBoardEnvironmentAtoms>();
const atomsByRegistry = new WeakMap<AtomRegistry.AtomRegistry, AgentBoardEnvironmentAtoms>();
let defaultAgentBoardAtoms: AgentBoardEnvironmentAtoms | null = null;

function makeAgentBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
): AgentBoardEnvironmentAtoms {
  const list = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:agent-board:list",
    tag: WS_METHODS.agentBoardCommand,
    concurrency: {
      mode: "singleFlight",
      key: ({ environmentId }) => environmentId,
    },
  });

  const command = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:agent-board:command",
    tag: WS_METHODS.agentBoardCommand,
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
  };
}

export function createAgentBoardEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
): AgentBoardEnvironmentAtoms {
  const existing = atomsByRuntime.get(runtime);
  if (existing !== undefined) return existing;
  const created = makeAgentBoardEnvironmentAtoms(runtime);
  atomsByRuntime.set(runtime, created);
  return created;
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
