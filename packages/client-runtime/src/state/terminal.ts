import {
  DEFAULT_MAX_TERMINAL_BUFFER_BYTES,
  type EnvironmentId,
  type TerminalAttachInput,
  type TerminalCloseInput,
  type TerminalOpenInput,
  type TerminalResizeInput,
  type TerminalSummary,
  type TerminalWriteInput,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import {
  buildSystemMonitorBootstrapChunks,
  extractSystemMonitorSamples,
  type SystemMonitorSample,
} from "@t3tools/shared/systemMonitor";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";

import {
  type AtomCommand,
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentSubscriptionAtomFamily,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { subscribe, subscribeDynamic, type EnvironmentRpcInput } from "../rpc/client.ts";
import {
  applyTerminalAttachStreamEvent,
  applyTerminalMetadataStreamEvent,
  EMPTY_TERMINAL_BUFFER_STATE,
  INITIAL_TERMINAL_OUTPUT_CURSOR,
  nextTerminalAttachSeedState,
  readTerminalOutputUpdate,
  type TerminalBufferState,
} from "./terminalSession.ts";
import { terminalOutputText } from "./terminalOutput.ts";

interface TerminalMetadataFeed {
  readonly terminals: ReadonlyArray<TerminalSummary>;
  readonly snapshotId: string | symbol;
}

export function createTerminalEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const lifecycleScheduler = createAtomCommandScheduler();
  const resizeScheduler = createAtomCommandScheduler();
  const terminalThreadKey = ({
    environmentId,
    input,
  }: {
    readonly environmentId: string;
    readonly input: { readonly threadId: string; readonly terminalId?: string | undefined };
  }) => JSON.stringify([environmentId, input.threadId]);
  const terminalSessionKey = ({
    environmentId,
    input,
  }: {
    readonly environmentId: string;
    readonly input: { readonly threadId: string; readonly terminalId?: string | undefined };
  }) => JSON.stringify([environmentId, input.threadId, input.terminalId ?? null]);
  const lifecycleConcurrency = { mode: "serial" as const, key: terminalThreadKey };
  const metadataFeed = createEnvironmentSubscriptionAtomFamily(runtime, {
    label: "environment-data:terminal:metadata",
    subscribe: (_input: null) =>
      subscribe(WS_METHODS.subscribeTerminalMetadata, {}).pipe(
        Stream.scan(
          (): TerminalMetadataFeed => ({ terminals: [], snapshotId: Symbol() }),
          (feed, event): TerminalMetadataFeed => ({
            terminals: applyTerminalMetadataStreamEvent(feed.terminals, event),
            snapshotId: event.type === "snapshot" ? (event.managerId ?? Symbol()) : feed.snapshotId,
          }),
        ),
        // The scan seed is not an authoritative empty server snapshot.
        Stream.drop(1),
      ),
  });
  const terminalMetadataSummaries = Atom.family((feed: ReturnType<typeof metadataFeed>) =>
    Atom.mapResult(feed, ({ terminals }) => terminals),
  );
  const atoms = {
    observe: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:terminal:observe",
      subscribe: (input: EnvironmentRpcInput<typeof WS_METHODS.terminalObserve>) =>
        Stream.suspend(() =>
          subscribe(WS_METHODS.terminalObserve, {
            ...input,
            supportsSnapshotSequenceState: true,
          }).pipe(Stream.scan(nextTerminalAttachSeedState, applyTerminalAttachStreamEvent)),
        ),
    }),
    attach: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:terminal:attach",
      // The server sizes the PTY to every attached viewer, so a closed view must detach now.
      idleTtlMs: 0,
      subscribe: (input: EnvironmentRpcInput<typeof WS_METHODS.terminalAttach>) => {
        // Retry an unanswered first attach unchanged so it can still open the shell.
        let replied = false;
        return subscribeDynamic(WS_METHODS.terminalAttach, () =>
          Effect.sync(() => ({
            ...input,
            ...(replied ? { resume: true } : {}),
            maxHistoryBytes: DEFAULT_MAX_TERMINAL_BUFFER_BYTES,
            supportsSnapshotSequenceState: true,
          })),
        ).pipe(
          Stream.onFirst(() =>
            Effect.sync(() => {
              replied = true;
            }),
          ),
          Stream.scan(nextTerminalAttachSeedState, applyTerminalAttachStreamEvent),
        );
      },
    }),
    metadataFeed,
    metadata: (target: { readonly environmentId: EnvironmentId; readonly input: null }) =>
      terminalMetadataSummaries(metadataFeed(target)),
    open: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:terminal:open",
      tag: WS_METHODS.terminalOpen,
      scheduler: lifecycleScheduler,
      concurrency: lifecycleConcurrency,
    }),
    write: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:terminal:write",
      tag: WS_METHODS.terminalWrite,
    }),
    resize: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:terminal:resize",
      tag: WS_METHODS.terminalResize,
      scheduler: resizeScheduler,
      concurrency: { mode: "latest", key: terminalSessionKey },
    }),
    clear: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:terminal:clear",
      tag: WS_METHODS.terminalClear,
      scheduler: lifecycleScheduler,
      concurrency: lifecycleConcurrency,
    }),
    close: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:terminal:close",
      tag: WS_METHODS.terminalClose,
      scheduler: lifecycleScheduler,
      concurrency: lifecycleConcurrency,
    }),
  };
  return {
    ...atoms,
    createSession: (options: TerminalSessionOptions) => createTerminalSession(atoms, options),
  };
}

export interface TerminalLifecycleState {
  readonly wasRunning: boolean;
  /** The user has seen this terminal without operate permission. */
  readonly observed: boolean;
  readonly reopened: boolean;
}

export const INITIAL_TERMINAL_LIFECYCLE: TerminalLifecycleState = {
  wasRunning: false,
  observed: false,
  reopened: false,
};

export type TerminalLifecycleEvent =
  /** A viewer without operate permission is following this terminal. */
  | { readonly type: "observed" }
  | { readonly type: "detached"; readonly canOperate: boolean }
  | {
      readonly type: "status";
      readonly status: TerminalBufferState["status"];
      readonly version: number;
    }
  | { readonly type: "reopen-failed" };

export type TerminalLifecycleCommand = "exit" | "reopen" | null;

export function transitionTerminalLifecycle(
  state: TerminalLifecycleState,
  event: TerminalLifecycleEvent,
): { readonly state: TerminalLifecycleState; readonly command: TerminalLifecycleCommand } {
  switch (event.type) {
    case "observed":
      return { state: { ...state, observed: true }, command: null };
    case "detached":
      return {
        state: {
          ...state,
          // Losing operate while the shell runs leaves the viewer reading its history.
          observed: state.observed || (!event.canOperate && state.wasRunning),
          wasRunning: false,
        },
        command: null,
      };
    case "reopen-failed":
      return { state: { ...state, reopened: false }, command: null };
    case "status": {
      if (event.version === 0) return { state, command: null };
      if (event.status === "running" || event.status === "starting") {
        return { state: { ...state, wasRunning: true, reopened: false }, command: null };
      }
      if (event.status !== "closed" && event.status !== "exited") return { state, command: null };
      if (state.wasRunning) {
        return { state: { ...state, wasRunning: false, reopened: true }, command: "exit" };
      }
      // An explicit visit can reopen a cached ended session. Granting a viewer
      // operate permission must leave the history they were reading intact.
      if (state.observed || state.reopened) return { state, command: null };
      return { state: { ...state, reopened: true }, command: "reopen" };
    }
  }
}

export interface TerminalGridSize {
  readonly cols: number;
  readonly rows: number;
}

export type TerminalSessionMode =
  | { readonly kind: "observing" }
  | { readonly kind: "attached"; readonly input: TerminalAttachInput };

type EnvironmentCommand<Input> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: Input },
  unknown,
  unknown
>;

export interface TerminalSessionAtoms {
  readonly attach: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: TerminalAttachInput;
  }) => Atom.Atom<AsyncResult.AsyncResult<TerminalBufferState, unknown>>;
  readonly observe: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly threadId: ThreadId; readonly terminalId: string };
  }) => Atom.Atom<AsyncResult.AsyncResult<TerminalBufferState, unknown>>;
  readonly open: EnvironmentCommand<TerminalOpenInput>;
  readonly resize: EnvironmentCommand<TerminalResizeInput>;
  readonly write: EnvironmentCommand<TerminalWriteInput>;
  readonly close: EnvironmentCommand<TerminalCloseInput>;
}

export interface TerminalSessionOptions {
  readonly target: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly terminalId: string;
  };
  readonly gridSize: TerminalGridSize;
  /** Written once, after the first attachment snapshot lands and the shell has the measured grid. */
  readonly initialInput?: string | undefined;
  /** Read right before every command, so revoking operate stops them at once. */
  readonly canOperate: () => boolean;
  /** The shell ended while attached; the store has already closed it. */
  readonly onExit: () => void;
  /** Fires when the shell starts or stops accepting input, and on every restart. */
  readonly onLiveChange?: (live: boolean) => void;
  readonly debugLog?: (message: string, data: Record<string, unknown>) => void;
}

export interface TerminalSession {
  /**
   * Mount while the session follows a terminal: attached to operate it, or
   * observing it read-only. `null` follows nothing. A session keeps the first
   * attach input it is given; a different input needs a new session.
   */
  readonly driver: (mode: TerminalSessionMode | null) => Atom.Atom<void>;
  /** The surface measured a new grid; the shell is resized while it runs. */
  readonly reportGridSize: (size: TerminalGridSize) => void;
}

/**
 * Owns one shown terminal's lifecycle: it reopens an ended shell on an explicit
 * visit, closes and reports a shell that exits while attached, replays the
 * measured grid whenever the server starts a new output generation, and writes
 * the launch's initial input once that grid has reached the shell.
 */
export function createTerminalSession(
  atoms: TerminalSessionAtoms,
  options: TerminalSessionOptions,
): TerminalSession {
  const { environmentId, threadId, terminalId } = options.target;
  let lifecycle = INITIAL_TERMINAL_LIFECYCLE;
  let gridSize = options.gridSize;
  // The seeded grid is a cache or default guess; launch input waits for the surface's own measurement.
  let gridMeasured = false;
  let generation: number | null = null;
  let liveLifecycleVersion: number | null = null;
  let initialInputPending = Boolean(options.initialInput);
  let lastStatus: TerminalBufferState["status"] | null = null;
  let loggedFirstOutput = false;
  let commandRegistry: AtomRegistry.AtomRegistry | null = null;
  // Only a successful resize of the current measured grid may release initial input.
  let shellResized: ReturnType<typeof runAtomCommand> | null = null;

  const sendResize = (retry = false) => {
    const registry = commandRegistry;
    if (generation === null || registry === null || !options.canOperate()) return;
    const resized = runAtomCommand(registry, atoms.resize, {
      environmentId,
      input: { threadId, terminalId, cols: gridSize.cols, rows: gridSize.rows },
    });
    shellResized = resized;
    void resized.then((result) => {
      // Only a new grid or generation sends again, so retry a failure once, unless a newer
      // resize already replaced this one.
      if (
        !retry &&
        resized === shellResized &&
        result._tag === "Failure" &&
        !isAtomCommandInterrupted(result)
      ) {
        sendResize(true);
        return;
      }
      const data = options.initialInput;
      if (
        result._tag !== "Success" ||
        resized !== shellResized ||
        !gridMeasured ||
        generation === null ||
        !initialInputPending ||
        !data ||
        !options.canOperate()
      )
        return;
      initialInputPending = false;
      void runAtomCommand(registry, atoms.write, {
        environmentId,
        input: { threadId, terminalId, data },
      });
    });
  };

  const setLive = (next: number | null) => {
    if (next === liveLifecycleVersion) return;
    liveLifecycleVersion = next;
    options.onLiveChange?.(next !== null);
  };

  const apply = (
    event: TerminalLifecycleEvent,
    registry: AtomRegistry.AtomRegistry,
    input: TerminalAttachInput,
  ) => {
    const step = transitionTerminalLifecycle(lifecycle, event);
    lifecycle = step.state;
    if (step.command === "exit") {
      if (!options.canOperate()) return;
      void runAtomCommand(registry, atoms.close, {
        environmentId,
        input: { threadId, terminalId },
      });
      options.onExit();
      return;
    }
    if (step.command !== "reopen") return;
    const reopen = async () => {
      if (input.cwd === undefined || !options.canOperate()) return false;
      const result = await runAtomCommand(registry, atoms.open, {
        environmentId,
        input: {
          threadId,
          terminalId,
          cwd: input.cwd,
          worktreePath: input.worktreePath,
          cols: input.cols,
          rows: input.rows,
          ...(input.env ? { env: input.env } : {}),
        },
      });
      return result._tag === "Success";
    };
    void reopen().then((succeeded) => {
      if (!succeeded)
        lifecycle = transitionTerminalLifecycle(lifecycle, { type: "reopen-failed" }).state;
    });
  };

  const onAttachment = (
    registry: AtomRegistry.AtomRegistry,
    input: TerminalAttachInput,
    result: AsyncResult.AsyncResult<TerminalBufferState, unknown>,
  ) => {
    commandRegistry = registry;
    const buffer = AsyncResult.getOrElse(result, () => EMPTY_TERMINAL_BUFFER_STATE);
    const status = result._tag === "Failure" ? "error" : buffer.status;
    if (status !== lastStatus) {
      lastStatus = status;
      options.debugLog?.("session:status", {
        terminalId,
        status,
        error: buffer.error,
        version: buffer.version,
      });
    }
    if (!loggedFirstOutput && options.debugLog) {
      const text = terminalOutputText(buffer.output);
      if (text.length > 0) {
        loggedFirstOutput = true;
        options.debugLog("session:first-nonempty-buffer", {
          terminalId,
          length: text.length,
          preview: text.slice(0, 160),
        });
      }
    }

    setLive(status === "running" || status === "starting" ? buffer.lifecycleVersion : null);

    // Resize before the initial input so a launched command starts at the measured grid.
    const nextGeneration =
      buffer.version > 0 && status === "running" ? buffer.output.generation : null;
    if (nextGeneration !== generation) {
      generation = nextGeneration;
      shellResized = null;
      sendResize();
    }

    apply({ type: "status", status, version: buffer.version }, registry, input);
  };

  const label = `terminal-session:${environmentId}:${threadId}:${terminalId}`;
  const idle = Atom.make<void>(undefined);
  // Viewing read-only counts as observed before the first snapshot lands, so a
  // grant that arrives early still leaves the ended shell's history alone.
  const observing = Atom.make((get) => {
    // `subscribe`, not `get`: a rebuild would resubscribe on every output chunk.
    get.subscribe(
      atoms.observe({ environmentId, input: { threadId, terminalId } }),
      () => {
        if (options.canOperate()) return;
        lifecycle = transitionTerminalLifecycle(lifecycle, { type: "observed" }).state;
      },
      { immediate: true },
    );
  }).pipe(Atom.withLabel(`${label}:observing`));
  const makeAttached = (input: TerminalAttachInput) =>
    Atom.make((get) => {
      const registry = get.registry;
      get.addFinalizer(() => {
        generation = null;
        shellResized = null;
        lastStatus = null;
        setLive(null);
        lifecycle = transitionTerminalLifecycle(lifecycle, {
          type: "detached",
          canOperate: options.canOperate(),
        }).state;
      });
      get.subscribe(
        atoms.attach({ environmentId, input }),
        (result) => onAttachment(registry, input, result),
        { immediate: true },
      );
    }).pipe(Atom.withLabel(`${label}:attached`));
  let attached: Atom.Atom<void> | null = null;

  return {
    driver: (mode) => {
      if (mode === null) return idle;
      if (mode.kind === "observing") return observing;
      attached ??= makeAttached(mode.input);
      return attached;
    },
    reportGridSize: (size) => {
      if (gridMeasured && size.cols === gridSize.cols && size.rows === gridSize.rows) return;
      gridMeasured = true;
      gridSize = size;
      sendResize();
    },
  };
}

export * from "./terminalSession.ts";

const SYSTEM_MONITOR_THREAD_ID = ThreadId.make("__glasscode_system_monitor__");
export const SYSTEM_MONITOR_INTERVAL_MS = 2_000;
/** Three minutes of history at the sample interval. */
export const SYSTEM_MONITOR_HISTORY = 90;
const FIRST_SAMPLE_TIMEOUT_MS = 25_000;
const SHELL_READY_FALLBACK_MS = 650;
const SUBSHELL_SETTLE_MS = 250;
const CHUNK_BATCH_SIZE = 3;
const CHUNK_PACING_MS = 20;
let systemMonitorSessionSeq = 0;

export type SystemMonitorStatus = "idle" | "starting" | "live" | "unsupported" | "error";

export interface SystemMonitorState {
  readonly status: SystemMonitorStatus;
  readonly samples: readonly SystemMonitorSample[];
}

export const IDLE_SYSTEM_MONITOR_STATE: SystemMonitorState = { status: "idle", samples: [] };

export function resolveSystemMonitorCwd(input: {
  readonly scratchWorkspaceRoot?: string | null | undefined;
  readonly cwd?: string | null | undefined;
  readonly workspaceRoots?: readonly string[];
}): string | null {
  const scratch = input.scratchWorkspaceRoot?.trim();
  if (scratch) return scratch;
  const serverCwd = input.cwd?.trim();
  if (serverCwd) return serverCwd;
  for (const root of input.workspaceRoots ?? []) {
    const trimmed = root.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

const monitorDelay = (ms: number) =>
  new Promise<void>((resolve) => {
    // @effect-diagnostics-next-line globalTimers:off - Imperative ConPTY pacing runs outside an Effect runtime.
    setTimeout(resolve, ms);
  });

export function startSystemMonitorSession<R, E>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly terminalAtoms: Pick<
    ReturnType<typeof createTerminalEnvironmentAtoms<R, E>>,
    "open" | "observe" | "write" | "close"
  >;
  readonly intervalMs?: number;
  readonly historyLimit?: number;
  readonly onUpdate: (updater: (current: SystemMonitorState) => SystemMonitorState) => void;
}): () => void {
  const intervalMs = input.intervalMs ?? SYSTEM_MONITOR_INTERVAL_MS;
  const historyLimit = input.historyLimit ?? SYSTEM_MONITOR_HISTORY;
  const target = {
    threadId: SYSTEM_MONITOR_THREAD_ID,
    terminalId: `system-monitor-${(++systemMonitorSessionSeq).toString(36)}`,
  };
  let disposed = false;
  let receivedSample = false;
  let unsubscribe: (() => void) | null = null;
  let cursor = INITIAL_TERMINAL_OUTPUT_CURSOR;
  let pending = "";
  let resolveShellReady: (() => void) | null = null;
  const shellReadyPromise = new Promise<void>((resolve) => {
    resolveShellReady = resolve;
  });
  // @effect-diagnostics-next-line globalTimers:off - React hook cleanup owns and clears this fallback timer.
  const shellFallbackTimer = setTimeout(() => resolveShellReady?.(), SHELL_READY_FALLBACK_MS);
  // @effect-diagnostics-next-line globalTimers:off - React hook cleanup owns and clears this sample deadline timer.
  const firstSampleTimer = setTimeout(() => {
    if (!disposed) {
      input.onUpdate((current) =>
        current.status === "idle" ? { ...current, status: "unsupported" } : current,
      );
    }
  }, FIRST_SAMPLE_TIMEOUT_MS);

  void (async () => {
    const opened = await runAtomCommand(
      input.registry,
      input.terminalAtoms.open,
      {
        environmentId: input.environmentId,
        input: { ...target, cwd: input.cwd, cols: 500, rows: 12 },
      },
      { reportFailure: false },
    );
    if (opened._tag === "Success" && disposed) {
      void runAtomCommand(
        input.registry,
        input.terminalAtoms.close,
        { environmentId: input.environmentId, input: { ...target, deleteHistory: true } },
        { reportFailure: false },
      );
      return;
    }
    if (disposed) return;
    if (opened._tag !== "Success") {
      input.onUpdate(() => ({ status: "error", samples: [] }));
      return;
    }
    const observeAtom = input.terminalAtoms.observe({
      environmentId: input.environmentId,
      input: target,
    });
    unsubscribe = input.registry.subscribe(observeAtom, (result) => {
      if (!AsyncResult.isSuccess(result)) return;
      const update = readTerminalOutputUpdate(result.value.output, cursor);
      cursor = update.cursor;
      if (update.type === "none") return;
      resolveShellReady?.();
      const { samples, rest } = extractSystemMonitorSamples(
        update.type === "reset" ? update.data : pending + update.data,
      );
      pending = rest;
      if (samples.length === 0) return;
      receivedSample = true;
      input.onUpdate((current) => ({
        status: "live",
        samples: [...current.samples, ...samples].slice(-historyLimit),
      }));
    });

    await shellReadyPromise;
    if (disposed) return;

    const sendBootstrap = async (): Promise<boolean> => {
      const [launchCmd, ...scriptLines] = buildSystemMonitorBootstrapChunks(intervalMs);
      if (!launchCmd) return false;
      const launchWrite = await runAtomCommand(
        input.registry,
        input.terminalAtoms.write,
        { environmentId: input.environmentId, input: { ...target, data: launchCmd } },
        { reportFailure: false },
      );
      if (launchWrite._tag !== "Success" || disposed) return false;
      await monitorDelay(SUBSHELL_SETTLE_MS);
      for (let index = 0; index < scriptLines.length; index += CHUNK_BATCH_SIZE) {
        if (disposed || receivedSample) return true;
        const batch = scriptLines.slice(index, index + CHUNK_BATCH_SIZE).join("");
        const written = await runAtomCommand(
          input.registry,
          input.terminalAtoms.write,
          { environmentId: input.environmentId, input: { ...target, data: batch } },
          { reportFailure: false },
        );
        if (written._tag !== "Success" || disposed) return false;
        await monitorDelay(CHUNK_PACING_MS);
      }
      return true;
    };

    const sent = await sendBootstrap();
    if (!sent || disposed) return;
    await monitorDelay(7_000);
    if (!disposed && !receivedSample) {
      await sendBootstrap();
    }
  })();

  return () => {
    disposed = true;
    resolveShellReady?.();
    clearTimeout(shellFallbackTimer);
    clearTimeout(firstSampleTimer);
    unsubscribe?.();
    void runAtomCommand(
      input.registry,
      input.terminalAtoms.close,
      { environmentId: input.environmentId, input: { ...target, deleteHistory: true } },
      { reportFailure: false },
    );
    input.onUpdate(() => IDLE_SYSTEM_MONITOR_STATE);
  };
}
