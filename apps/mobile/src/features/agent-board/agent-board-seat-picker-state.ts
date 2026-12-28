import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../state/atom-registry";

export interface AgentBoardSeatModelPickerSession {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly cwd: string | null;
  readonly seatHandle: string;
  readonly writer: boolean;
  readonly selection: ModelSelection;
  readonly onApply: (selection: ModelSelection) => void;
}

export const agentBoardSeatModelPickerAtom = Atom.make<AgentBoardSeatModelPickerSession | null>(
  null,
).pipe(Atom.keepAlive, Atom.withLabel("mobile:agent-board:seat-model-picker"));

export function openAgentBoardSeatModelPicker(session: AgentBoardSeatModelPickerSession): void {
  appAtomRegistry.set(agentBoardSeatModelPickerAtom, session);
}

export function updateAgentBoardSeatModelPickerSelection(selection: ModelSelection): void {
  const current = appAtomRegistry.get(agentBoardSeatModelPickerAtom);
  if (!current) return;
  appAtomRegistry.set(agentBoardSeatModelPickerAtom, { ...current, selection });
  current.onApply(selection);
}

export function clearAgentBoardSeatModelPicker(): void {
  appAtomRegistry.set(agentBoardSeatModelPickerAtom, null);
}
