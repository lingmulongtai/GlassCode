import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  INITIAL_TERMINAL_OUTPUT_CURSOR,
  readTerminalOutputUpdate,
} from "@t3tools/client-runtime/state/terminal";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useEffect, useState } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";
import { terminalEnvironment } from "../../state/terminal";
import {
  buildSystemMonitorCommand,
  extractSystemMonitorSamples,
  type SystemMonitorSample,
} from "./systemMonitor";

const MONITOR_THREAD_ID = ThreadId.make("__glasscode_system_monitor__");
const MONITOR_TERMINAL_ID = "system-monitor";
export const SYSTEM_MONITOR_INTERVAL_MS = 2_000;
/** Three minutes of history at the sample interval. */
export const SYSTEM_MONITOR_HISTORY = 90;
const FIRST_SAMPLE_TIMEOUT_MS = 25_000;

export type SystemMonitorStatus = "idle" | "starting" | "live" | "unsupported" | "error";

export interface SystemMonitorState {
  readonly status: SystemMonitorStatus;
  readonly samples: readonly SystemMonitorSample[];
}

const IDLE: SystemMonitorState = { status: "idle", samples: [] };

/** Streams samples from a temporary terminal on `environmentId` while `active`. */
export function useSystemMonitor(
  environmentId: EnvironmentId | null,
  active: boolean,
): SystemMonitorState {
  const [state, setState] = useState<SystemMonitorState>(IDLE);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns a remote terminal session: opens it while the tab is shown and closes it on leave
  useEffect(() => {
    if (!environmentId || !active) return;
    const registry = appAtomRegistry;
    const config = registry.get(serverEnvironment.configValueAtom(environmentId));
    const cwd = config?.scratchWorkspaceRoot?.trim() || config?.cwd?.trim();
    if (!cwd) {
      const failed = setTimeout(() => setState({ status: "error", samples: [] }), 0);
      return () => clearTimeout(failed);
    }
    const target = { threadId: MONITOR_THREAD_ID, terminalId: MONITOR_TERMINAL_ID };
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    let cursor = INITIAL_TERMINAL_OUTPUT_CURSOR;
    let pending = "";
    const firstSampleTimer = setTimeout(() => {
      if (!disposed)
        setState((current) =>
          current.status === "idle" ? { ...current, status: "unsupported" } : current,
        );
    }, FIRST_SAMPLE_TIMEOUT_MS);

    void (async () => {
      const opened = await runAtomCommand(
        registry,
        terminalEnvironment.open,
        // Wide columns keep each frame on one line in the common case; the parser tolerates wraps.
        { environmentId, input: { ...target, cwd, cols: 1000, rows: 12 } },
        { reportFailure: false },
      );
      if (opened._tag === "Success" && disposed) {
        // Left before the shell came up; the cleanup's close may have raced ahead of the open.
        void runAtomCommand(
          registry,
          terminalEnvironment.close,
          { environmentId, input: { ...target, deleteHistory: true } },
          { reportFailure: false },
        );
        return;
      }
      if (disposed) return;
      if (opened._tag !== "Success") {
        setState({ status: "error", samples: [] });
        return;
      }
      const observeAtom = terminalEnvironment.observe({ environmentId, input: target });
      unsubscribe = registry.subscribe(observeAtom, (result) => {
        if (!AsyncResult.isSuccess(result)) return;
        const update = readTerminalOutputUpdate(result.value.output, cursor);
        cursor = update.cursor;
        if (update.type === "none") return;
        const { samples, rest } = extractSystemMonitorSamples(
          update.type === "reset" ? update.data : pending + update.data,
        );
        pending = rest;
        if (samples.length === 0) return;
        setState((current) => ({
          status: "live",
          samples: [...current.samples, ...samples].slice(-SYSTEM_MONITOR_HISTORY),
        }));
      });
      await runAtomCommand(
        registry,
        terminalEnvironment.write,
        {
          environmentId,
          input: { ...target, data: buildSystemMonitorCommand(SYSTEM_MONITOR_INTERVAL_MS) },
        },
        { reportFailure: false },
      );
    })();

    return () => {
      disposed = true;
      clearTimeout(firstSampleTimer);
      unsubscribe?.();
      void runAtomCommand(
        registry,
        terminalEnvironment.close,
        { environmentId, input: { ...target, deleteHistory: true } },
        { reportFailure: false },
      );
      setState(IDLE);
    };
  }, [environmentId, active]);

  if (!environmentId || !active) return IDLE;
  // The session is opening until its first sample or failure lands in state.
  return state.status === "idle" ? { status: "starting", samples: [] } : state;
}
