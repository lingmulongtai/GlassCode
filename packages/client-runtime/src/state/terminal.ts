import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  chunkTerminalWrite,
  DEFAULT_MAX_TERMINAL_BUFFER_BYTES,
  terminalWritePhase,
  type TerminalAttachInput,
  type TerminalAttachStreamEvent,
  type TerminalCloseInput,
  type TerminalOpenInput,
  type TerminalResizeInput,
  type TerminalSummary,
  type TerminalWriteInput,
} from "@t3tools/contracts/terminal";
import {
  buildSystemMonitorInstallChunks,
  buildSystemMonitorProbeCommand,
  detectSystemMonitorMarker,
  extractSystemMonitorSamples,
  isSystemMonitorSupportedOs,
  type SystemMonitorHistoryPoint,
  type SystemMonitorOs,
  type SystemMonitorSample,
} from "@t3tools/shared/systemMonitor";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  type AtomCommand,
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentSubscriptionAtomFamily,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "./runtime.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import type * as EnvironmentSupervisor from "../connection/supervisor.ts";
import {
  isAuthorizationFailure,
  subscribe,
  subscribeDynamicWithInput,
  type EnvironmentRpcInput,
} from "../rpc/client.ts";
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

interface CachedTerminalBuffer {
  readonly buffer: TerminalBufferState;
  readonly attachSignature: string | undefined;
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
  const MAX_CACHED_TERMINAL_BUFFERS = 64;
  const cachedBuffers = new Map<string, CachedTerminalBuffer>();
  const attachLaunchSignature = (
    input: EnvironmentRpcInput<typeof WS_METHODS.terminalAttach>,
  ): string => {
    const envEntries =
      input.env === undefined
        ? undefined
        : Object.entries(input.env).sort(([left], [right]) =>
            left < right ? -1 : left > right ? 1 : 0,
          );
    return JSON.stringify({
      cwd: input.cwd,
      worktreePath: input.worktreePath,
      env: envEntries && envEntries.length > 0 ? envEntries : undefined,
      providerInstanceId: input.providerInstanceId,
      stopOnSettle: input.stopOnSettle,
      restartIfNotRunning: input.restartIfNotRunning,
    });
  };
  const readCachedBuffer = (key: string): CachedTerminalBuffer | undefined => {
    const cached = cachedBuffers.get(key);
    if (!cached) return undefined;
    cachedBuffers.delete(key);
    cachedBuffers.set(key, cached);
    return cached;
  };
  const writeCachedBuffer = (
    key: string,
    buffer: TerminalBufferState,
    attachSignature?: string,
  ) => {
    const existingSignature = cachedBuffers.get(key)?.attachSignature;
    cachedBuffers.delete(key);
    if (buffer.version === 0 || buffer.status === "closed") return;
    cachedBuffers.set(key, {
      buffer,
      attachSignature: attachSignature ?? existingSignature,
    });
    if (cachedBuffers.size > MAX_CACHED_TERMINAL_BUFFERS) {
      const oldest = cachedBuffers.keys().next().value;
      if (oldest !== undefined) cachedBuffers.delete(oldest);
    }
  };
  const incrementalCursor = (buffer: TerminalBufferState) =>
    buffer.sessionGeneration !== null && buffer.lastSequence !== null
      ? {
          sessionGeneration: buffer.sessionGeneration,
          afterSequence: buffer.lastSequence,
        }
      : {};
  // An attach that reaches the server before a pending open is answered from the session that
  // open replaces. An ended one reads as a shell that just exited, and the viewer closes the launch.
  const pendingOpens = new Map<string, Set<Deferred.Deferred<void>>>();
  const awaitPendingOpens = (key: string) =>
    Effect.suspend(() =>
      Effect.forEach(pendingOpens.get(key) ?? [], (opened) => Deferred.await(opened), {
        discard: true,
      }),
    );
  const openCommand = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:terminal:open",
    tag: WS_METHODS.terminalOpen,
    scheduler: lifecycleScheduler,
    concurrency: lifecycleConcurrency,
  });
  const open: typeof openCommand = {
    ...openCommand,
    run: (registry, target) =>
      Effect.suspend(() => {
        const key = terminalSessionKey(target);
        const opened = Deferred.makeUnsafe<void>();
        const pending = pendingOpens.get(key) ?? new Set();
        pendingOpens.set(key, pending.add(opened));
        return openCommand.run(registry, target).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              pending.delete(opened);
              if (pending.size === 0) pendingOpens.delete(key);
              Deferred.doneUnsafe(opened, Effect.void);
            }),
          ),
        );
      }),
  };
  const subscribeTerminalBuffer = <Input, StreamError>(
    cacheKey: string,
    resumable: TerminalBufferState | undefined,
    buildInput: (latest: TerminalBufferState) => Input,
    subscribeAttempts: (
      makeInput: () => Effect.Effect<Input>,
    ) => Stream.Stream<
      readonly [attempt: unknown, event: TerminalAttachStreamEvent],
      StreamError,
      EnvironmentSupervisor.EnvironmentSupervisor
    >,
    options?: {
      readonly attachSignature?: string;
      readonly onReply?: () => void;
    },
  ) => {
    let latest = resumable ?? nextTerminalAttachSeedState();
    // Drop queued events from replaced attempts so a reconnect cannot apply them after sampling `latest`.
    let activeAttempt: unknown;
    const updates = subscribeAttempts(() =>
      Effect.sync(() => {
        const attempt = buildInput(latest);
        activeAttempt = attempt;
        return attempt;
      }),
    ).pipe(
      Stream.filterMap(([attempt, event]) => {
        if (attempt !== activeAttempt) return Result.failVoid;
        options?.onReply?.();
        const next = applyTerminalAttachStreamEvent(latest, event);
        latest = next;
        writeCachedBuffer(cacheKey, next, options?.attachSignature);
        return Result.succeed(next);
      }),
    );
    // Do not emit a cached pre-detach buffer as authoritative before the server responds.
    return resumable === undefined
      ? Stream.concat(Stream.fromEffect(Effect.sync(() => latest)), updates)
      : updates;
  };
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
      idleTtlMs: 0,
      subscribe: (
        input: EnvironmentRpcInput<typeof WS_METHODS.terminalObserve>,
        environmentId: EnvironmentId,
      ) => {
        const cacheKey = terminalSessionKey({ environmentId, input });
        const cached = readCachedBuffer(cacheKey)?.buffer;
        const resumable =
          cached !== undefined && cached.version > 0 && cached.status !== "closed"
            ? cached
            : undefined;
        return subscribeTerminalBuffer(
          cacheKey,
          resumable,
          (latest) => ({
            ...input,
            maxHistoryBytes: DEFAULT_MAX_TERMINAL_BUFFER_BYTES,
            ...incrementalCursor(latest),
            supportsSnapshotSequenceState: true,
          }),
          (makeInput) => subscribeDynamicWithInput(WS_METHODS.terminalObserve, makeInput),
        );
      },
    }),
    attach: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:terminal:attach",
      // The server sizes the PTY to every attached viewer, so a closed view must detach now.
      idleTtlMs: 0,
      subscribe: (
        input: EnvironmentRpcInput<typeof WS_METHODS.terminalAttach>,
        environmentId: EnvironmentId,
      ) => {
        const cacheKey = terminalSessionKey({ environmentId, input });
        const launchSignature = attachLaunchSignature(input);
        const cached = readCachedBuffer(cacheKey);
        const resumable =
          cached !== undefined && cached.buffer.version > 0 && cached.buffer.status !== "closed"
            ? cached.buffer
            : undefined;
        // Retry an unanswered first attach unchanged so it can still open or configure the shell;
        // only resume a prior matching attachment so fresh launches keep restartIfNotRunning and stopOnSettle.
        let replied =
          resumable !== undefined &&
          cached !== undefined &&
          cached.attachSignature !== undefined &&
          cached.attachSignature === launchSignature &&
          !(
            input.restartIfNotRunning === true &&
            resumable.status !== "running" &&
            resumable.status !== "starting"
          );
        return subscribeTerminalBuffer(
          cacheKey,
          resumable,
          (latest) => ({
            ...input,
            ...(replied ? { resume: true } : {}),
            ...incrementalCursor(latest),
            maxHistoryBytes: DEFAULT_MAX_TERMINAL_BUFFER_BYTES,
            supportsSnapshotSequenceState: true,
          }),
          (makeInput) =>
            subscribeDynamicWithInput(WS_METHODS.terminalAttach, () =>
              Effect.andThen(awaitPendingOpens(cacheKey), makeInput()),
            ),
          {
            attachSignature: launchSignature,
            onReply: () => {
              replied = true;
            },
          },
        );
      },
    }),
    metadataFeed,
    metadata: (target: { readonly environmentId: EnvironmentId; readonly input: null }) =>
      terminalMetadataSummaries(metadataFeed(target)),
    open,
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
  let generation: string | null = null;
  let liveLifecycleVersion: number | null = null;
  let initialInputPending = Boolean(options.initialInput);
  let lastStatus: TerminalBufferState["status"] | null = null;
  let loggedFirstOutput = false;
  let commandRegistry: AtomRegistry.AtomRegistry | null = null;
  // Only a successful resize of the current measured grid may release initial input.
  let shellResized: ReturnType<typeof runAtomCommand> | null = null;

  const writeInitialInput = async (registry: AtomRegistry.AtomRegistry, data: string) => {
    const chunks = chunkTerminalWrite(data);
    for (const [index, chunk] of chunks.entries()) {
      const phase = terminalWritePhase(index, chunks.length);
      const result = await runAtomCommand(registry, atoms.write, {
        environmentId,
        input: { threadId, terminalId, data: chunk, ...(phase ? { plainWrite: phase } : {}) },
      });
      if (result._tag === "Success") continue;
      // A split write the server may have started must be closed, or later input waits behind it.
      if (phase) {
        void runAtomCommand(registry, atoms.write, {
          environmentId,
          input: { threadId, terminalId, data: "", plainWrite: "abort" },
        });
      }
      return;
    }
  };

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
      void writeInitialInput(registry, data);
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
          ...(input.providerInstanceId !== undefined
            ? { providerInstanceId: input.providerInstanceId }
            : {}),
          ...(input.stopOnSettle !== undefined ? { stopOnSettle: input.stopOnSettle } : {}),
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
      buffer.version > 0 && status === "running"
        ? `${buffer.output.generation}:${buffer.attachGeneration}`
        : null;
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
export const SYSTEM_MONITOR_LINGER_MS = 8_000;
export const SYSTEM_MONITOR_CACHE_MAX_AGE_MS = 10 * 60_000;
export const SYSTEM_MONITOR_HISTORY_MAX_AGE_MS = 184 * 24 * 60 * 60_000;
export const SYSTEM_MONITOR_WATCHDOG_MS = 15_000;
const FIRST_SAMPLE_TIMEOUT_MS = 25_000;
const PROBE_RETRY_MS = 5_000;
const RECONNECT_BACKOFF_MS = [2_000, 5_000, 10_000, 20_000, 30_000] as const;
const SHELL_READY_FALLBACK_MS = 650;
const SUBSHELL_SETTLE_MS = 250;
const CHUNK_BATCH_SIZE = { windows: 12, darwin: 3, android: 1, ios: 1 } as const;
const CHUNK_PACING_MS = 20;
let systemMonitorSessionSeq = 0;

export type SystemMonitorStatus = "idle" | "starting" | "live" | "unsupported" | "error";
export type SystemMonitorPhase = "opening" | "installing" | "attaching" | "live" | "reconnecting";

export interface SystemMonitorState {
  readonly status: SystemMonitorStatus;
  readonly phase: SystemMonitorPhase;
  readonly progress: number | null;
  readonly samples: readonly SystemMonitorSample[];
  /** Bucketed history points (up to 184 days), oldest first. */
  readonly history: readonly SystemMonitorHistoryPoint[];
  readonly permissionDenied?: boolean;
}

function isTerminalAuthorizationFailure(cause: Cause.Cause<unknown>): boolean {
  if (isAuthorizationFailure(cause)) return true;
  const squashed = Cause.squash(cause);
  if (typeof squashed === "object" && squashed !== null) {
    const record = squashed as Record<string, unknown>;
    if (
      record._tag === "EnvironmentAuthorizationError" ||
      record.name === "EnvironmentAuthorizationError" ||
      typeof record.requiredScope === "string" ||
      record.status === 403
    ) {
      return true;
    }
  }
  const message =
    squashed instanceof Error ? squashed.message : typeof squashed === "string" ? squashed : "";
  return /\b(?:forbidden|unauthorized|missing scope|requires?\s+terminal:operate|permission denied)\b/i.test(
    message,
  );
}

export const IDLE_SYSTEM_MONITOR_STATE: SystemMonitorState = {
  status: "idle",
  phase: "opening",
  progress: null,
  samples: [],
  history: [],
};

function sampleRichness(sample: SystemMonitorSample): number {
  let score = 0;
  if (sample.procs !== undefined) score += 8;
  if (
    (sample.gpu?.engines && sample.gpu.engines.length > 0) ||
    sample.gpus?.some((gpu) => gpu.engines && gpu.engines.length > 0)
  ) {
    score += 4;
  }
  if (sample.disk.disks && sample.disk.disks.length > 0) score += 2;
  if (sample.net.adapters && sample.net.adapters.length > 0) score += 2;
  if (sample.top.length > 0) score += 2;
  if (sample.disk.volumes.length > 0) score += 2;
  if (sample.gpus && sample.gpus.length > 0) score += 1;
  return score;
}

export function mergeSystemMonitorSamples(
  existing: readonly SystemMonitorSample[],
  incoming: readonly SystemMonitorSample[],
  historyLimit = SYSTEM_MONITOR_HISTORY,
): SystemMonitorSample[] {
  if (incoming.length === 0) return existing.slice(-historyLimit);
  const byTimestamp = new Map<number, SystemMonitorSample>();
  let priorLatestProcs: SystemMonitorSample["procs"] | undefined;
  let priorLatestProcsT = -Infinity;
  for (const sample of existing) {
    byTimestamp.set(sample.t, sample);
    if (sample.procs !== undefined && sample.t >= priorLatestProcsT) {
      priorLatestProcs = sample.procs;
      priorLatestProcsT = sample.t;
    }
  }
  const incomingTimestamps = new Set<number>();
  for (const sample of incoming) {
    incomingTimestamps.add(sample.t);
    const prev = byTimestamp.get(sample.t);
    if (prev && sampleRichness(prev) > sampleRichness(sample)) {
      continue;
    }
    byTimestamp.set(sample.t, sample);
  }
  const merged = Array.from(byTimestamp.values()).sort((a, b) => a.t - b.t);
  const trimmed = merged.slice(-historyLimit);

  // Carry over the last known `procs` onto newer live frames emitted on odd ticks without `procs`.
  let carriedProcs = priorLatestProcs;
  let carriedProcsT = priorLatestProcsT;
  let carriedAny = false;
  const result = trimmed.map((sample) => {
    if (sample.procs !== undefined) {
      if (sample.t >= carriedProcsT) {
        carriedProcs = sample.procs;
        carriedProcsT = sample.t;
      }
      return sample;
    }
    if (
      carriedProcs !== undefined &&
      sample.t > carriedProcsT &&
      incomingTimestamps.has(sample.t)
    ) {
      carriedAny = true;
      return { ...sample, procs: carriedProcs };
    }
    return sample;
  });
  return carriedAny ? result : trimmed;
}

export function pruneSystemMonitorCache(
  samples: readonly SystemMonitorSample[],
  nowMs: number,
  maxAgeMs = SYSTEM_MONITOR_CACHE_MAX_AGE_MS,
): SystemMonitorSample[] {
  return samples.filter((sample) => nowMs - sample.t <= maxAgeMs);
}

export function pruneSystemMonitorHistory(
  history: readonly SystemMonitorHistoryPoint[],
  nowMs: number,
  maxAgeMs = SYSTEM_MONITOR_HISTORY_MAX_AGE_MS,
): readonly SystemMonitorHistoryPoint[] {
  if (history.length === 0) return history;
  const minT = nowMs - maxAgeMs;
  if (history[0]!.t >= minT) return history;
  let firstValid = 0;
  while (firstValid < history.length && history[firstValid]!.t < minT) {
    firstValid += 1;
  }
  return firstValid >= history.length ? [] : history.slice(firstValid);
}

export function mergeSystemMonitorHistory(
  existing: readonly SystemMonitorHistoryPoint[],
  incoming: readonly SystemMonitorHistoryPoint[],
  nowMs: number,
  maxAgeMs = SYSTEM_MONITOR_HISTORY_MAX_AGE_MS,
): readonly SystemMonitorHistoryPoint[] {
  if (incoming.length === 0) {
    return pruneSystemMonitorHistory(existing, nowMs, maxAgeMs);
  }
  const minT = nowMs - maxAgeMs;
  // Fast path: appending a single newer minute bucket without rebuilding a Map or re-sorting.
  if (incoming.length === 1) {
    const point = incoming[0]!;
    if (point.t < minT) return pruneSystemMonitorHistory(existing, nowMs, maxAgeMs);
    if (existing.length === 0) return [point];
    const last = existing[existing.length - 1]!;
    if (point.t > last.t) {
      const pruned = pruneSystemMonitorHistory(existing, nowMs, maxAgeMs);
      return [...pruned, point];
    }
  }
  const byTimestamp = new Map<number, SystemMonitorHistoryPoint>();
  for (const point of existing) {
    if (point.t >= minT) byTimestamp.set(point.t, point);
  }
  for (const point of incoming) {
    if (point.t >= minT) byTimestamp.set(point.t, point);
  }
  return Array.from(byTimestamp.values()).sort((a, b) => a.t - b.t);
}

export function resolveSystemMonitorCwd(input: {
  readonly scratchWorkspaceRoot?: string | null | undefined;
  readonly cwd?: string | null | undefined;
  readonly workspaceRoots?: readonly string[];
}): string | null {
  // The server creates its cwd on start; the scratch root only exists after the first scratch thread.
  const serverCwd = input.cwd?.trim();
  if (serverCwd) return serverCwd;
  const scratch = input.scratchWorkspaceRoot?.trim();
  if (scratch) return scratch;
  for (const root of input.workspaceRoots ?? []) {
    const trimmed = root.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

const monitorDelay = (ms: number) =>
  new Promise<void>((resolve) => {
    // oxlint-disable-next-line effecttsgo/global-timers -- Imperative ConPTY pacing runs outside an Effect runtime.
    setTimeout(resolve, ms);
  });

export type SystemMonitorTerminalAtoms = Pick<
  TerminalSessionAtoms,
  "open" | "observe" | "write" | "close"
>;

export interface StartSystemMonitorSessionInput {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly os: SystemMonitorOs;
  readonly terminalAtoms: SystemMonitorTerminalAtoms;
  readonly intervalMs?: number;
  readonly historyLimit?: number;
  readonly historyMaxAgeMs?: number;
  readonly now?: () => number;
  readonly reconnecting?: boolean;
  readonly onUpdate: (updater: (current: SystemMonitorState) => SystemMonitorState) => void;
}

export function startSystemMonitorSession(input: StartSystemMonitorSessionInput): () => void {
  if (!isSystemMonitorSupportedOs(input.os)) {
    input.onUpdate((current) => ({
      ...current,
      status: "unsupported",
      phase: "opening",
      progress: null,
    }));
    return () => {};
  }

  const os = input.os;
  const intervalMs = input.intervalMs ?? SYSTEM_MONITOR_INTERVAL_MS;
  const historyLimit = input.historyLimit ?? SYSTEM_MONITOR_HISTORY;
  const historyMaxAgeMs = input.historyMaxAgeMs ?? SYSTEM_MONITOR_HISTORY_MAX_AGE_MS;
  const getNow =
    input.now ??
    (() => {
      // oxlint-disable-next-line effecttsgo/global-date -- Imperative session history pruning runs outside an Effect runtime.
      return Date.now();
    });
  let disposed = false;
  let everLive = Boolean(input.reconnecting);
  let reconnectFailures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let disposeActiveAttempt: (() => void) | null = null;

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleReconnect = (immediate: boolean) => {
    if (disposed) return;
    disposeActiveAttempt?.();
    disposeActiveAttempt = null;
    clearRetryTimer();
    input.onUpdate((current) => ({
      ...current,
      phase: "reconnecting",
      progress: null,
    }));
    if (immediate) {
      void runAttempt(true);
      return;
    }
    const delayMs =
      RECONNECT_BACKOFF_MS[Math.min(reconnectFailures, RECONNECT_BACKOFF_MS.length - 1)]!;
    reconnectFailures += 1;
    // oxlint-disable-next-line effecttsgo/global-timers -- Session cleanup owns and clears this reconnect backoff timer.
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (!disposed) void runAttempt(true);
    }, delayMs);
  };

  const runAttempt = async (isReconnect: boolean): Promise<void> => {
    if (disposed) return;
    const target = {
      threadId: SYSTEM_MONITOR_THREAD_ID,
      terminalId: `system-monitor-${(++systemMonitorSessionSeq).toString(36)}`,
    };
    let attemptDisposed = false;
    let attemptReceivedSample = false;
    let installStarted = false;
    let openedTerminal = false;
    let unsubscribe: (() => void) | null = null;
    let cursor = INITIAL_TERMINAL_OUTPUT_CURSOR;
    let pending = "";
    let markerTail = "";
    let shellFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let probeRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
    let watchdogTimer: ReturnType<typeof setTimeout> | null = null;
    let resolveShellReady: (() => void) | null = null;
    const shellReadyPromise = new Promise<void>((resolve) => {
      resolveShellReady = resolve;
    });

    const clearAttemptTimers = () => {
      if (shellFallbackTimer !== null) {
        clearTimeout(shellFallbackTimer);
        shellFallbackTimer = null;
      }
      if (probeRetryTimer !== null) {
        clearTimeout(probeRetryTimer);
        probeRetryTimer = null;
      }
      if (deadlineTimer !== null) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      if (watchdogTimer !== null) {
        clearTimeout(watchdogTimer);
        watchdogTimer = null;
      }
    };

    const cleanupAttempt = (closeTerminal: boolean) => {
      if (attemptDisposed) return;
      attemptDisposed = true;
      resolveShellReady?.();
      clearAttemptTimers();
      unsubscribe?.();
      unsubscribe = null;
      if (closeTerminal && openedTerminal) {
        openedTerminal = false;
        void runAtomCommand(
          input.registry,
          input.terminalAtoms.close,
          { environmentId: input.environmentId, input: { ...target, deleteHistory: true } },
          { reportFailure: false },
        );
      }
    };

    disposeActiveAttempt = () => cleanupAttempt(true);

    const resetWatchdog = () => {
      if (watchdogTimer !== null) clearTimeout(watchdogTimer);
      // oxlint-disable-next-line effecttsgo/global-timers -- Attempt cleanup owns and clears this watchdog timer.
      watchdogTimer = setTimeout(() => {
        watchdogTimer = null;
        if (disposed || attemptDisposed) return;
        reconnectFailures = 0;
        scheduleReconnect(true);
      }, SYSTEM_MONITOR_WATCHDOG_MS);
    };

    const resetDeadline = (ms: number) => {
      if (deadlineTimer !== null) clearTimeout(deadlineTimer);
      // oxlint-disable-next-line effecttsgo/global-timers -- Attempt cleanup owns and clears this sample deadline timer.
      deadlineTimer = setTimeout(() => {
        deadlineTimer = null;
        if (disposed || attemptDisposed || attemptReceivedSample) return;
        if (everLive) {
          scheduleReconnect(false);
          return;
        }
        cleanupAttempt(true);
        input.onUpdate((current) =>
          current.samples.length === 0
            ? { ...current, status: "unsupported", phase: "opening", progress: null }
            : current,
        );
      }, ms);
    };

    const streamInstall = async () => {
      const chunks = buildSystemMonitorInstallChunks(os, intervalMs, historyLimit);
      if (!chunks || chunks.length === 0) return;
      input.onUpdate((current) => ({
        ...current,
        phase: "installing",
        progress: 0,
      }));
      let lines = chunks;
      if (os === "windows") {
        const [launchCmd, ...rest] = chunks;
        if (!launchCmd) return;
        const launchWrite = await runAtomCommand(
          input.registry,
          input.terminalAtoms.write,
          { environmentId: input.environmentId, input: { ...target, data: launchCmd } },
          { reportFailure: false },
        );
        if (launchWrite._tag !== "Success" || disposed || attemptDisposed) return;
        await monitorDelay(SUBSHELL_SETTLE_MS);
        lines = rest;
      }
      const batchSize = CHUNK_BATCH_SIZE[os];
      const totalLines = Math.max(1, lines.length);
      for (let index = 0; index < lines.length; index += batchSize) {
        if (disposed || attemptDisposed || attemptReceivedSample) return;
        const batch = lines.slice(index, index + batchSize).join("");
        const written = await runAtomCommand(
          input.registry,
          input.terminalAtoms.write,
          { environmentId: input.environmentId, input: { ...target, data: batch } },
          { reportFailure: false },
        );
        if (written._tag !== "Success" || disposed || attemptDisposed) return;
        // Slow links may need longer than one deadline to receive the whole script.
        if (!attemptReceivedSample) resetDeadline(FIRST_SAMPLE_TIMEOUT_MS);
        const sent = Math.min(lines.length, index + batchSize);
        input.onUpdate((current) =>
          current.phase === "installing" ? { ...current, progress: sent / totalLines } : current,
        );
        await monitorDelay(CHUNK_PACING_MS);
      }
      if (!disposed && !attemptDisposed && !attemptReceivedSample) {
        input.onUpdate((current) => ({
          ...current,
          phase: isReconnect ? "reconnecting" : "attaching",
          progress: null,
        }));
      }
    };

    input.onUpdate((current) => ({
      ...current,
      status: current.samples.length > 0 || isReconnect ? current.status : "starting",
      phase: isReconnect ? "reconnecting" : "opening",
      progress: null,
    }));

    const opened = await runAtomCommand(
      input.registry,
      input.terminalAtoms.open,
      {
        environmentId: input.environmentId,
        input: { ...target, cwd: input.cwd, cols: 500, rows: 12 },
      },
      { reportFailure: false },
    );
    if (opened._tag === "Success") {
      openedTerminal = true;
    }
    if (disposed || attemptDisposed) {
      cleanupAttempt(true);
      return;
    }
    if (opened._tag !== "Success") {
      if (isTerminalAuthorizationFailure(opened.cause)) {
        cleanupAttempt(true);
        input.onUpdate((current) => ({
          ...current,
          status: "error",
          phase: "opening",
          progress: null,
          permissionDenied: true,
        }));
        return;
      }
      if (!everLive) input.onUpdate((current) => ({ ...current, status: "error" }));
      // The environment may still be connecting, so keep trying while someone is watching.
      scheduleReconnect(false);
      return;
    }
    input.onUpdate((current) =>
      current.status === "error" || current.permissionDenied
        ? { ...current, status: "starting", permissionDenied: false }
        : current,
    );

    // oxlint-disable-next-line effecttsgo/global-timers -- Attempt cleanup owns and clears this shell readiness timer.
    shellFallbackTimer = setTimeout(() => resolveShellReady?.(), SHELL_READY_FALLBACK_MS);

    const observeAtom = input.terminalAtoms.observe({
      environmentId: input.environmentId,
      input: target,
    });
    unsubscribe = input.registry.subscribe(observeAtom, (result) => {
      if (disposed || attemptDisposed || !AsyncResult.isSuccess(result)) return;
      const update = readTerminalOutputUpdate(result.value.output, cursor);
      cursor = update.cursor;
      if (update.type === "none") return;
      resolveShellReady?.();

      const { samples, history, rest } = extractSystemMonitorSamples(
        update.type === "reset" ? update.data : pending + update.data,
      );
      pending = rest;

      markerTail = (update.type === "reset" ? update.data : markerTail + update.data).slice(-256);
      const marker = detectSystemMonitorMarker(markerTail);
      if (marker === "unsupported" && !attemptReceivedSample) {
        cleanupAttempt(true);
        input.onUpdate((current) => ({
          ...current,
          status: "unsupported",
          phase: "opening",
          progress: null,
        }));
        return;
      }
      if (marker === "install" && !installStarted && !attemptReceivedSample) {
        installStarted = true;
        if (probeRetryTimer !== null) {
          clearTimeout(probeRetryTimer);
          probeRetryTimer = null;
        }
        resetDeadline(FIRST_SAMPLE_TIMEOUT_MS);
        void streamInstall();
      }

      if (samples.length === 0 && history.length === 0) return;
      if (samples.length > 0) {
        attemptReceivedSample = true;
        everLive = true;
        reconnectFailures = 0;
        if (probeRetryTimer !== null) {
          clearTimeout(probeRetryTimer);
          probeRetryTimer = null;
        }
        if (deadlineTimer !== null) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        resetWatchdog();
      }
      const nowMs = getNow();
      input.onUpdate((current) => ({
        status: samples.length > 0 ? "live" : current.status,
        phase: samples.length > 0 ? "live" : current.phase,
        progress: samples.length > 0 ? null : current.progress,
        samples:
          samples.length > 0
            ? mergeSystemMonitorSamples(current.samples, samples, historyLimit)
            : current.samples,
        history:
          history.length > 0
            ? mergeSystemMonitorHistory(current.history, history, nowMs, historyMaxAgeMs)
            : current.history,
      }));
    });

    await shellReadyPromise;
    if (disposed || attemptDisposed) return;

    const probe = buildSystemMonitorProbeCommand(os);
    if (!probe) return;
    if (!attemptReceivedSample) {
      input.onUpdate((current) => ({
        ...current,
        phase: isReconnect ? "reconnecting" : "attaching",
        progress: null,
      }));
    }
    const probeWrite = await runAtomCommand(
      input.registry,
      input.terminalAtoms.write,
      { environmentId: input.environmentId, input: { ...target, data: probe } },
      { reportFailure: false },
    );
    if (disposed || attemptDisposed) return;
    if (probeWrite._tag !== "Success") {
      if (isTerminalAuthorizationFailure(probeWrite.cause)) {
        cleanupAttempt(true);
        input.onUpdate((current) => ({
          ...current,
          status: "error",
          phase: "opening",
          progress: null,
          permissionDenied: true,
        }));
        return;
      }
      if (everLive) {
        scheduleReconnect(false);
      } else {
        cleanupAttempt(true);
        input.onUpdate((current) => ({
          ...current,
          status: "error",
          phase: "opening",
          progress: null,
        }));
      }
      return;
    }

    resetDeadline(FIRST_SAMPLE_TIMEOUT_MS);
    // oxlint-disable-next-line effecttsgo/global-timers -- Attempt cleanup owns and clears this probe retry timer.
    probeRetryTimer = setTimeout(() => {
      probeRetryTimer = null;
      if (disposed || attemptDisposed || attemptReceivedSample || installStarted) return;
      void runAtomCommand(
        input.registry,
        input.terminalAtoms.write,
        { environmentId: input.environmentId, input: { ...target, data: probe } },
        { reportFailure: false },
      );
    }, PROBE_RETRY_MS);
  };

  void runAttempt(Boolean(input.reconnecting));

  return () => {
    disposed = true;
    clearRetryTimer();
    disposeActiveAttempt?.();
    disposeActiveAttempt = null;
  };
}

export interface SubscribeSystemMonitorInput {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly os: SystemMonitorOs;
  readonly terminalAtoms: SystemMonitorTerminalAtoms;
  readonly intervalMs?: number;
  readonly historyLimit?: number;
  readonly onState: (state: SystemMonitorState) => void;
}

interface SystemMonitorRegistryEntry {
  state: SystemMonitorState;
  readonly subscribers: Set<(state: SystemMonitorState) => void>;
  disposeSession: (() => void) | null;
  lingerTimer: ReturnType<typeof setTimeout> | null;
  cachedSamples: SystemMonitorSample[];
  cachedHistory: readonly SystemMonitorHistoryPoint[];
  sessionKey: string | null;
}

export interface SystemMonitorSessionRegistry {
  readonly subscribe: (input: SubscribeSystemMonitorInput) => () => void;
  readonly peek: (environmentId: EnvironmentId) => SystemMonitorState | null;
  readonly disposeAll: () => void;
}

/**
 * Shared sticky session registry keyed by `environmentId`. Keeps the remote monitor terminal
 * open for `lingerMs` after the last subscriber leaves, and caches recent samples in memory
 * (up to `cacheMaxAgeMs`) and history (up to `historyMaxAgeMs`) so reopening shows the previous
 * graphs immediately while reconnecting.
 */
export function createSystemMonitorRegistry(options?: {
  readonly lingerMs?: number;
  readonly cacheMaxAgeMs?: number;
  readonly historyMaxAgeMs?: number;
  readonly now?: () => number;
}): SystemMonitorSessionRegistry {
  const lingerMs = options?.lingerMs ?? SYSTEM_MONITOR_LINGER_MS;
  const cacheMaxAgeMs = options?.cacheMaxAgeMs ?? SYSTEM_MONITOR_CACHE_MAX_AGE_MS;
  const historyMaxAgeMs = options?.historyMaxAgeMs ?? SYSTEM_MONITOR_HISTORY_MAX_AGE_MS;
  const getNow =
    options?.now ??
    (() => {
      // oxlint-disable-next-line effecttsgo/global-date -- Imperative registry cache pruning runs outside an Effect runtime.
      return Date.now();
    });
  const entries = new Map<EnvironmentId, SystemMonitorRegistryEntry>();

  const notify = (entry: SystemMonitorRegistryEntry) => {
    for (const listener of entry.subscribers) listener(entry.state);
  };

  const stopSession = (entry: SystemMonitorRegistryEntry) => {
    if (entry.lingerTimer !== null) {
      clearTimeout(entry.lingerTimer);
      entry.lingerTimer = null;
    }
    const nowMs = getNow();
    entry.cachedSamples = pruneSystemMonitorCache(entry.state.samples, nowMs, cacheMaxAgeMs);
    entry.cachedHistory = pruneSystemMonitorHistory(entry.state.history, nowMs, historyMaxAgeMs);
    const dispose = entry.disposeSession;
    entry.disposeSession = null;
    entry.sessionKey = null;
    dispose?.();
    entry.state = {
      status: "idle",
      phase: "opening",
      progress: null,
      samples: entry.cachedSamples,
      history: entry.cachedHistory,
    };
  };

  return {
    subscribe: (input) => {
      let entry = entries.get(input.environmentId);
      if (!entry) {
        entry = {
          state: IDLE_SYSTEM_MONITOR_STATE,
          subscribers: new Set(),
          disposeSession: null,
          lingerTimer: null,
          cachedSamples: [],
          cachedHistory: [],
          sessionKey: null,
        };
        entries.set(input.environmentId, entry);
      }

      if (entry.lingerTimer !== null) {
        clearTimeout(entry.lingerTimer);
        entry.lingerTimer = null;
      }

      entry.subscribers.add(input.onState);
      const nextKey = `${input.cwd}\0${input.os}`;

      if (!isSystemMonitorSupportedOs(input.os)) {
        if (entry.disposeSession) stopSession(entry);
        entry.state = {
          status: "unsupported",
          phase: "opening",
          progress: null,
          samples: [],
          history: [],
        };
        input.onState(entry.state);
      } else if (
        entry.disposeSession !== null &&
        entry.sessionKey === nextKey &&
        entry.state.status !== "error"
      ) {
        input.onState(entry.state);
      } else {
        if (entry.disposeSession !== null) stopSession(entry);
        const nowMs = getNow();
        const cached = pruneSystemMonitorCache(entry.cachedSamples, nowMs, cacheMaxAgeMs);
        const cachedHistory = pruneSystemMonitorHistory(
          entry.cachedHistory,
          nowMs,
          historyMaxAgeMs,
        );
        entry.cachedSamples = cached;
        entry.cachedHistory = cachedHistory;
        const hasCached = cached.length > 0;
        entry.state = {
          status: hasCached ? "live" : "starting",
          phase: hasCached ? "reconnecting" : "opening",
          progress: null,
          samples: cached,
          history: cachedHistory,
        };
        entry.sessionKey = nextKey;
        input.onState(entry.state);
        const activeEntry = entry;
        activeEntry.disposeSession = startSystemMonitorSession({
          registry: input.registry,
          environmentId: input.environmentId,
          cwd: input.cwd,
          os: input.os,
          terminalAtoms: input.terminalAtoms,
          ...(input.intervalMs !== undefined ? { intervalMs: input.intervalMs } : {}),
          ...(input.historyLimit !== undefined ? { historyLimit: input.historyLimit } : {}),
          historyMaxAgeMs,
          now: getNow,
          reconnecting: hasCached,
          onUpdate: (updater) => {
            const prevHistory = activeEntry.state.history;
            const next = updater(activeEntry.state);
            activeEntry.state = next;
            if (next.samples.length > 0) {
              activeEntry.cachedSamples = pruneSystemMonitorCache(
                next.samples,
                getNow(),
                cacheMaxAgeMs,
              );
            }
            if (next.history !== prevHistory) {
              activeEntry.cachedHistory = next.history;
            }
            notify(activeEntry);
          },
        });
      }

      let unsubscribed = false;
      return () => {
        if (unsubscribed) return;
        unsubscribed = true;
        const current = entries.get(input.environmentId);
        if (!current) return;
        current.subscribers.delete(input.onState);
        if (current.subscribers.size > 0) return;
        if (current.disposeSession === null) return;
        if (current.state.status === "error" || current.state.status === "unsupported") {
          stopSession(current);
          return;
        }
        // oxlint-disable-next-line effecttsgo/global-timers -- Sticky session linger timer is cleared on re-subscribe or disposeAll.
        current.lingerTimer = setTimeout(() => {
          current.lingerTimer = null;
          if (current.subscribers.size === 0) {
            stopSession(current);
          }
        }, lingerMs);
      };
    },
    peek: (environmentId) => {
      const entry = entries.get(environmentId);
      if (!entry) return null;
      if (entry.disposeSession !== null && entry.state.samples.length > 0) {
        return entry.state;
      }
      const nowMs = getNow();
      const cached = pruneSystemMonitorCache(entry.cachedSamples, nowMs, cacheMaxAgeMs);
      const cachedHistory = pruneSystemMonitorHistory(entry.cachedHistory, nowMs, historyMaxAgeMs);
      if (cached.length === 0 && cachedHistory.length === 0) return null;
      return {
        status: cached.length > 0 ? "live" : "starting",
        phase: cached.length > 0 ? "reconnecting" : "opening",
        progress: null,
        samples: cached,
        history: cachedHistory,
      };
    },
    disposeAll: () => {
      for (const entry of entries.values()) {
        stopSession(entry);
        entry.subscribers.clear();
      }
      entries.clear();
    },
  };
}

const defaultSystemMonitorRegistry = createSystemMonitorRegistry();

export function subscribeSystemMonitor(input: SubscribeSystemMonitorInput): () => void {
  return defaultSystemMonitorRegistry.subscribe(input);
}

export function peekSystemMonitorState(environmentId: EnvironmentId): SystemMonitorState | null {
  return defaultSystemMonitorRegistry.peek(environmentId);
}
