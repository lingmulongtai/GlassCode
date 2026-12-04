import { useAtomValue } from "@effect/atom-react";
import {
  IDLE_SYSTEM_MONITOR_STATE,
  resolveSystemMonitorCwd,
  startSystemMonitorSession,
  SYSTEM_MONITOR_HISTORY,
  SYSTEM_MONITOR_INTERVAL_MS,
  type SystemMonitorState,
  type SystemMonitorStatus,
} from "@t3tools/client-runtime/state/terminal";
import type { EnvironmentId, OrchestrationProjectShell } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { terminalEnvironment } from "../../state/terminal";

export { SYSTEM_MONITOR_HISTORY, SYSTEM_MONITOR_INTERVAL_MS };
export type { SystemMonitorState, SystemMonitorStatus };

const CWD_WAIT_TIMEOUT_MS = 10_000;
const nullServerConfigAtom = Atom.make(() => null);
const emptyProjectsAtom = Atom.make((): ReadonlyArray<OrchestrationProjectShell> => []);

/** Streams samples from a temporary terminal on `environmentId` while `active`. */
export function useSystemMonitor(
  environmentId: EnvironmentId | null,
  active: boolean,
): SystemMonitorState {
  const [state, setState] = useState<SystemMonitorState>(IDLE_SYSTEM_MONITOR_STATE);
  const config = useAtomValue(
    environmentId ? serverEnvironment.configValueAtom(environmentId) : nullServerConfigAtom,
  );
  const projects = useAtomValue(
    environmentId ? environmentProjects.environmentProjectsAtom(environmentId) : emptyProjectsAtom,
  );
  const cwd = resolveSystemMonitorCwd({
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot,
    cwd: config?.cwd,
    workspaceRoots: projects.map((project) => project.workspaceRoot),
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for reactive ServerConfig/project workspaceRoot before failing a newly connected host
  useEffect(() => {
    if (!environmentId || !active || cwd) return;
    const timer = setTimeout(() => setState({ status: "error", samples: [] }), CWD_WAIT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [environmentId, active, cwd]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns a remote terminal session: opens it while the tab is shown and closes it on leave
  useEffect(() => {
    if (!environmentId || !active || !cwd) return;
    return startSystemMonitorSession({
      registry: appAtomRegistry,
      environmentId,
      cwd,
      terminalAtoms: terminalEnvironment,
      intervalMs: SYSTEM_MONITOR_INTERVAL_MS,
      historyLimit: SYSTEM_MONITOR_HISTORY,
      onUpdate: setState,
    });
  }, [environmentId, active, cwd]);

  if (!environmentId || !active) return IDLE_SYSTEM_MONITOR_STATE;
  // The session is opening until its first sample or failure lands in state.
  return state.status === "idle" ? { status: "starting", samples: [] } : state;
}
