import { useAtomValue } from "@effect/atom-react";
import {
  IDLE_SYSTEM_MONITOR_STATE,
  resolveSystemMonitorCwd,
  subscribeSystemMonitor,
  SYSTEM_MONITOR_HISTORY,
  SYSTEM_MONITOR_INTERVAL_MS,
  type SystemMonitorPhase,
  type SystemMonitorState,
} from "@t3tools/client-runtime/state/terminal";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import { isSystemMonitorSupportedOs } from "@t3tools/shared/systemMonitor";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";

const CWD_WAIT_TIMEOUT_MS = 10_000;
const nullServerConfigAtom = Atom.make(() => null);
const emptyProjectsAtom = Atom.make((): ReadonlyArray<OrchestrationProjectShell> => []);

const UNSUPPORTED_STATE: SystemMonitorState = {
  status: "unsupported",
  phase: "opening",
  progress: null,
  samples: [],
  history: [],
};

const STARTING_STATE: SystemMonitorState = {
  status: "starting",
  phase: "opening",
  progress: null,
  samples: [],
  history: [],
};

const ERROR_STATE: SystemMonitorState = {
  status: "error",
  phase: "opening",
  progress: null,
  samples: [],
  history: [],
};

const PERMISSION_DENIED_STATE: SystemMonitorState = {
  status: "error",
  phase: "opening",
  progress: null,
  samples: [],
  history: [],
  permissionDenied: true,
};

export type { SystemMonitorPhase, SystemMonitorState };

/** Streams live system stats from a sticky remote monitor session on `environmentId` while `active`. */
export function useWebSystemMonitor(
  environmentId: EnvironmentId | null,
  active: boolean,
): SystemMonitorState {
  const [entry, setEntry] = useState<{
    readonly environmentId: EnvironmentId | null;
    readonly state: SystemMonitorState;
  }>({ environmentId: null, state: IDLE_SYSTEM_MONITOR_STATE });
  const config = useAtomValue(
    environmentId ? serverEnvironment.configValueAtom(environmentId) : nullServerConfigAtom,
  );
  const projects = useAtomValue(
    environmentId ? environmentProjects.environmentProjectsAtom(environmentId) : emptyProjectsAtom,
  );
  const canOperateTerminal = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const terminalScopeDenied = useEnvironmentScopeDenied(environmentId, AuthTerminalOperateScope);
  const os = config?.environment.platform.os ?? null;
  const cwd = resolveSystemMonitorCwd({
    scratchWorkspaceRoot: config?.scratchWorkspaceRoot,
    cwd: config?.cwd,
    workspaceRoots: projects.map((project) => project.workspaceRoot),
  });
  const unsupportedOs = os !== null && !isSystemMonitorSupportedOs(os);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for reactive ServerConfig/project workspaceRoot before failing a newly connected host
  useEffect(() => {
    if (
      !environmentId ||
      !active ||
      unsupportedOs ||
      terminalScopeDenied ||
      (canOperateTerminal && cwd && os)
    ) {
      return;
    }
    const timer = setTimeout(
      () => setEntry({ environmentId, state: ERROR_STATE }),
      CWD_WAIT_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [environmentId, active, unsupportedOs, terminalScopeDenied, canOperateTerminal, cwd, os]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the shared sticky system monitor session while the System tab is shown
  useEffect(() => {
    if (!environmentId || !active || unsupportedOs || !canOperateTerminal || !cwd || !os) return;
    return subscribeSystemMonitor({
      registry: appAtomRegistry,
      environmentId,
      cwd,
      os,
      terminalAtoms: terminalEnvironment,
      intervalMs: SYSTEM_MONITOR_INTERVAL_MS,
      historyLimit: WEB_SYSTEM_MONITOR_HISTORY,
      onState: (state) => setEntry({ environmentId, state }),
    });
  }, [environmentId, active, unsupportedOs, canOperateTerminal, cwd, os]);

  if (!environmentId || !active) return IDLE_SYSTEM_MONITOR_STATE;
  if (unsupportedOs) return UNSUPPORTED_STATE;
  if (terminalScopeDenied) return PERMISSION_DENIED_STATE;
  const state = entry.environmentId === environmentId ? entry.state : IDLE_SYSTEM_MONITOR_STATE;
  return state.status === "idle" ? STARTING_STATE : state;
}

export const WEB_SYSTEM_MONITOR_HISTORY = SYSTEM_MONITOR_HISTORY;
