import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  terminalOutputText,
  type TerminalBufferState,
} from "@t3tools/client-runtime/state/terminal";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { AsyncResult, type AtomRegistry } from "effect/reactivity";

import { serverEnvironment } from "../../state/server";
import { terminalEnvironment } from "../../state/terminal";

const SYNC_THREAD_ID = ThreadId.make("__glasscode_gh_sync__");
const SYNC_TERMINAL_ID = "gh-token";
const DEFAULT_SYNC_TIMEOUT_MS = 6_000;

const MODERN_GH_TOKEN_RE = /\b(gh[opusr]_[A-Za-z0-9_]{20,255}|github_pat_[A-Za-z0-9_]{20,255})\b/;
const CLASSIC_HEX_TOKEN_RE = /^[a-f0-9]{40}$/i;
// Strip OSC and CSI escape sequences before scanning PTY output lines.
const OSC_SEQUENCE_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const ANSI_CSI_SEQUENCE_RE = /\x1b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

const attemptedEnvironments = new Set<string>();
const inFlightByEnvironment = new Map<string, Promise<string | null>>();
let suppressedUntilManualRefresh = false;

export function extractGitHubCliTokenFromOutput(output: string): string | null {
  if (!output) return null;
  const cleaned = output
    .replace(OSC_SEQUENCE_RE, "\n")
    .replace(ANSI_CSI_SEQUENCE_RE, "")
    .replace(/\r/g, "\n");
  for (const rawLine of cleaned.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const modern = MODERN_GH_TOKEN_RE.exec(line);
    if (modern?.[1]) return modern[1];
    if (CLASSIC_HEX_TOKEN_RE.test(line)) return line;
  }
  return null;
}

export function resetAttemptedServerTokenSync(): void {
  attemptedEnvironments.clear();
  suppressedUntilManualRefresh = false;
}

export function suppressAutoServerTokenSync(): void {
  suppressedUntilManualRefresh = true;
}

export function isAutoServerTokenSyncSuppressed(): boolean {
  return suppressedUntilManualRefresh;
}

export function canAttemptServerTokenSync(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  fallbackCwd?: string | null,
): boolean {
  if (attemptedEnvironments.has(environmentId)) return false;
  return resolveTerminalSyncCwd(registry, environmentId, fallbackCwd) !== null;
}

function resolveTerminalSyncCwd(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  fallbackCwd?: string | null,
): string | null {
  const serverConfig = registry.get(serverEnvironment.configValueAtom(environmentId));
  const candidates = [serverConfig?.scratchWorkspaceRoot, serverConfig?.cwd, fallbackCwd];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function syncGitHubTokenFromConnectedEnvironment(args: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly fallbackCwd?: string | null;
  readonly timeoutMs?: number;
}): Promise<string | null> {
  if (attemptedEnvironments.has(args.environmentId)) {
    return inFlightByEnvironment.get(args.environmentId) ?? Promise.resolve(null);
  }
  const cwd = resolveTerminalSyncCwd(args.registry, args.environmentId, args.fallbackCwd);
  // Wait until ServerConfig or a project workspace path has arrived before consuming this attempt.
  if (!cwd) {
    return Promise.resolve(null);
  }
  attemptedEnvironments.add(args.environmentId);

  const run = (async (): Promise<string | null> => {
    const openResult = await runAtomCommand(
      args.registry,
      terminalEnvironment.open,
      {
        environmentId: args.environmentId,
        input: {
          threadId: SYNC_THREAD_ID,
          terminalId: SYNC_TERMINAL_ID,
          cwd,
          cols: 240,
          rows: 24,
        },
      },
      { reportFailure: false },
    );
    if (openResult._tag !== "Success") {
      return null;
    }

    const observeAtom = terminalEnvironment.observe({
      environmentId: args.environmentId,
      input: {
        threadId: SYNC_THREAD_ID,
        terminalId: SYNC_TERMINAL_ID,
      },
    });

    let settled = false;
    let wroteCommand = false;
    const cleanup: {
      unsubscribe: (() => void) | null;
      timer: ReturnType<typeof setTimeout> | null;
    } = {
      unsubscribe: null,
      timer: null,
    };

    try {
      return await new Promise<string | null>((resolve) => {
        const finish = (token: string | null) => {
          if (settled) return;
          settled = true;
          if (cleanup.timer !== null) {
            clearTimeout(cleanup.timer);
            cleanup.timer = null;
          }
          cleanup.unsubscribe?.();
          cleanup.unsubscribe = null;
          resolve(token);
        };

        const inspect = (result: AsyncResult.AsyncResult<TerminalBufferState, unknown>) => {
          if (!AsyncResult.isSuccess(result)) {
            if (AsyncResult.isFailure(result)) finish(null);
            return;
          }
          const buffer = result.value;
          const token = extractGitHubCliTokenFromOutput(terminalOutputText(buffer.output));
          if (token) {
            finish(token);
            return;
          }
          if (
            wroteCommand &&
            buffer.version > 0 &&
            (buffer.status === "exited" || buffer.status === "closed" || buffer.status === "error")
          ) {
            finish(null);
          }
        };

        cleanup.timer = setTimeout(() => finish(null), args.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS);
        cleanup.unsubscribe = args.registry.subscribe(observeAtom, inspect);
        inspect(args.registry.get(observeAtom));

        void runAtomCommand(
          args.registry,
          terminalEnvironment.write,
          {
            environmentId: args.environmentId,
            input: {
              threadId: SYNC_THREAD_ID,
              terminalId: SYNC_TERMINAL_ID,
              data: "gh auth token -h github.com\rexit\r",
            },
          },
          { reportFailure: false },
        ).then((writeResult) => {
          wroteCommand = true;
          if (writeResult._tag !== "Success") {
            finish(null);
            return;
          }
          inspect(args.registry.get(observeAtom));
        });
      });
    } finally {
      if (cleanup.timer !== null) clearTimeout(cleanup.timer);
      cleanup.unsubscribe?.();
      void runAtomCommand(
        args.registry,
        terminalEnvironment.close,
        {
          environmentId: args.environmentId,
          input: {
            threadId: SYNC_THREAD_ID,
            terminalId: SYNC_TERMINAL_ID,
            deleteHistory: true,
          },
        },
        { reportFailure: false },
      );
    }
  })().finally(() => {
    if (inFlightByEnvironment.get(args.environmentId) === run) {
      inFlightByEnvironment.delete(args.environmentId);
    }
  });

  inFlightByEnvironment.set(args.environmentId, run);
  return run;
}
