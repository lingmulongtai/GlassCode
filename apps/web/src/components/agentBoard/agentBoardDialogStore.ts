import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";

export interface AgentBoardDialogRequest {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
}

export const agentBoardDialogRequestAtom = Atom.make<AgentBoardDialogRequest | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("agent-board:dialog-request"),
);

export function openAgentBoard(request: Partial<AgentBoardDialogRequest> = {}): void {
  appAtomRegistry.set(agentBoardDialogRequestAtom, {
    environmentId: request.environmentId ?? null,
    projectId: request.projectId ?? null,
  });
}

export function closeAgentBoard(): void {
  appAtomRegistry.set(agentBoardDialogRequestAtom, null);
}
