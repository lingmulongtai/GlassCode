import {
  EnvironmentId,
  ThreadId,
  type TerminalOpenInput,
  type TerminalResizeInput,
  type TerminalWriteInput,
  type TerminalCloseInput,
} from "@t3tools/contracts";
import type {
  SystemMonitorHistoryPoint,
  SystemMonitorProcessGroup,
  SystemMonitorSample,
} from "@t3tools/shared/systemMonitor";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createSystemMonitorRegistry,
  createTerminalSession,
  INITIAL_TERMINAL_LIFECYCLE,
  mergeSystemMonitorHistory,
  mergeSystemMonitorSamples,
  pruneSystemMonitorCache,
  pruneSystemMonitorHistory,
  resolveSystemMonitorCwd,
  startSystemMonitorSession,
  SYSTEM_MONITOR_CACHE_MAX_AGE_MS,
  SYSTEM_MONITOR_HISTORY_MAX_AGE_MS,
  SYSTEM_MONITOR_LINGER_MS,
  SYSTEM_MONITOR_WATCHDOG_MS,
  transitionTerminalLifecycle,
  type SystemMonitorState,
  type TerminalLifecycleEvent,
  type TerminalSessionMode,
} from "./terminal.ts";
import { runAtomCommand } from "./runtime.ts";
import { EMPTY_TERMINAL_BUFFER_STATE, type TerminalBufferState } from "./terminalSession.ts";

function run(events: ReadonlyArray<TerminalLifecycleEvent>) {
  let state = INITIAL_TERMINAL_LIFECYCLE;
  const commands: Array<string> = [];
  for (const event of events) {
    const step = transitionTerminalLifecycle(state, event);
    state = step.state;
    if (step.command !== null) commands.push(step.command);
  }
  return commands;
}

const status = (value: TerminalBufferState["status"], version = 1): TerminalLifecycleEvent => ({
  type: "status",
  status: value,
  version,
});

it("does not respawn a terminal that exited after operate was revoked", () => {
  expect(
    run([status("running"), { type: "detached", canOperate: false }, status("exited")]),
  ).toEqual([]);
});

it("reopens an ended terminal on an explicit visit, once until it runs again", () => {
  expect(run([status("exited"), status("exited", 2)])).toEqual(["reopen"]);
  expect(run([status("exited"), status("running", 3), status("exited", 4)])).toEqual([
    "reopen",
    "exit",
  ]);
  expect(run([status("exited"), { type: "reopen-failed" }, status("exited", 2)])).toEqual([
    "reopen",
    "reopen",
  ]);
});

it("keeps a detached terminal from being mistaken for a live exit", () => {
  expect(
    run([status("running"), { type: "detached", canOperate: true }, status("exited")]),
  ).toEqual(["reopen"]);
});

it("leaves the history a viewer was reading when operate is granted", () => {
  expect(run([{ type: "observed" }, status("exited")])).toEqual([]);
});

const environmentId = EnvironmentId.make("environment");
const threadId = ThreadId.make("thread");

type CommandInput =
  | TerminalOpenInput
  | TerminalResizeInput
  | TerminalWriteInput
  | TerminalCloseInput;

function setup(
  options: {
    readonly initialInput?: string;
    readonly beforeCommand?: (name: string, input: CommandInput) => Promise<void>;
    readonly resizeFailure?: () => boolean;
  } = {},
) {
  // Tests flush the registry's scheduled work to control when driver finalizers run.
  const scheduled: Array<() => void> = [];
  const registry = AtomRegistry.make({
    scheduleTask: (task) => {
      scheduled.push(task);
      return () => {};
    },
  });
  const flush = () => {
    for (const task of scheduled.splice(0)) task();
  };
  const attachment = Atom.make<AsyncResult.AsyncResult<TerminalBufferState, unknown>>(
    AsyncResult.initial(true),
  );
  const observation = Atom.make<AsyncResult.AsyncResult<TerminalBufferState, unknown>>(
    AsyncResult.initial(true),
  );
  const access = { canOperate: true };
  const calls: Array<{ readonly command: string; readonly input: CommandInput }> = [];
  const pending: Promise<unknown>[] = [];
  const command = (name: string) => ({
    label: name,
    run: (_registry: AtomRegistry.AtomRegistry, value: { readonly input: CommandInput }) => {
      const settled = Promise.withResolvers<void>();
      pending.push(settled.promise);
      return Effect.promise(async () => {
        calls.push({ command: name, input: value.input });
        if (options.beforeCommand) await options.beforeCommand(name, value.input);
      }).pipe(
        Effect.flatMap(() =>
          name === "resize" && options.resizeFailure?.()
            ? Effect.fail("resize rejected")
            : Effect.void,
        ),
        Effect.ensuring(Effect.sync(settled.resolve)),
      );
    },
  });
  const write = command("write");
  // Await command completion, then a normal input receipt through the same command runner.
  const completeCommands = async (count = pending.length) => {
    await Promise.all(pending.slice(0, count));
    await runAtomCommand(registry, write, {
      input: { threadId, terminalId: "term-1", data: "typed" },
    });
  };
  const exits: Array<true> = [];
  const live: Array<boolean> = [];
  const session = createTerminalSession(
    {
      attach: () => attachment,
      observe: () => observation,
      open: command("open"),
      resize: command("resize"),
      write,
      close: command("close"),
    },
    {
      target: { environmentId, threadId, terminalId: "term-1" },
      gridSize: { cols: 120, rows: 40 },
      initialInput: options.initialInput,
      canOperate: () => access.canOperate,
      onExit: () => exits.push(true),
      onLiveChange: (value) => live.push(value),
    },
  );
  const attached: TerminalSessionMode = {
    kind: "attached",
    input: { threadId, terminalId: "term-1", cwd: "/repo", cols: 80, rows: 24 },
  };
  const snapshot = (state: Partial<TerminalBufferState> & { readonly generation?: number }) => {
    const { generation = 1, ...rest } = state;
    return AsyncResult.success({
      ...EMPTY_TERMINAL_BUFFER_STATE,
      output: { ...EMPTY_TERMINAL_BUFFER_STATE.output, generation },
      ...rest,
    });
  };
  const emit = (state: Partial<TerminalBufferState> & { readonly generation?: number }) =>
    registry.set(attachment, snapshot(state));
  // A new attach subscription starts from an empty seed.
  const detach = () => registry.set(attachment, AsyncResult.initial(true));
  const observe = (state: Partial<TerminalBufferState>) =>
    registry.set(observation, snapshot(state));
  const mount = (mode: TerminalSessionMode) => registry.mount(session.driver(mode));
  const of = (name: string) => calls.filter((call) => call.command === name).map((c) => c.input);
  return {
    session,
    attached,
    access,
    flush,
    detach,
    emit,
    observe,
    mount,
    calls,
    of,
    exits,
    live,
    completeCommands,
  };
}

it("replays the measured grid on every new attachment generation", () => {
  const { session, attached, emit, mount, of } = setup();
  mount(attached);
  emit({ status: "running", version: 1 });
  expect(of("resize")).toEqual([{ threadId, terminalId: "term-1", cols: 120, rows: 40 }]);

  session.reportGridSize({ cols: 100, rows: 30 });
  expect(of("resize")).toHaveLength(2);
  session.reportGridSize({ cols: 100, rows: 30 });
  expect(of("resize")).toHaveLength(2);

  // A reconnect seeds an empty state first, then the new generation's snapshot.
  emit({ status: "running", version: 0, generation: 2 });
  expect(of("resize")).toHaveLength(2);
  emit({ status: "running", version: 1, generation: 2 });
  expect(of("resize")).toHaveLength(3);
  emit({ status: "running", version: 2, generation: 3 });
  expect(of("resize")).toEqual([
    { threadId, terminalId: "term-1", cols: 120, rows: 40 },
    { threadId, terminalId: "term-1", cols: 100, rows: 30 },
    { threadId, terminalId: "term-1", cols: 100, rows: 30 },
    { threadId, terminalId: "term-1", cols: 100, rows: 30 },
  ]);
});

it("sends each failed resize again once, in every attachment generation", async () => {
  // Resizes stay in flight until the test settles them, and every one fails.
  const resizes: Array<() => void> = [];
  const { session, attached, emit, detach, mount, of } = setup({
    resizeFailure: () => true,
    beforeCommand: (name) =>
      name === "resize" ? new Promise<void>((resolve) => resizes.push(resolve)) : Promise.resolve(),
  });
  const failResize = async (index: number) => {
    resizes[index]!();
    // No promise marks the retry decision, so flush the command's continuation chain.
    for (let tick = 0; tick < 20; tick++) await Promise.resolve();
  };
  mount(attached);
  emit({ status: "running", version: 1 });
  detach();
  await failResize(0);
  expect(of("resize")).toHaveLength(1);

  emit({ status: "running", version: 1, generation: 2 });
  await failResize(1);
  expect(of("resize")).toHaveLength(3);
  await failResize(2);
  session.reportGridSize({ cols: 100, rows: 30 });
  await failResize(3);
  await failResize(4);
  expect(of("resize")).toEqual([
    { threadId, terminalId: "term-1", cols: 120, rows: 40 },
    { threadId, terminalId: "term-1", cols: 120, rows: 40 },
    { threadId, terminalId: "term-1", cols: 120, rows: 40 },
    { threadId, terminalId: "term-1", cols: 100, rows: 30 },
    { threadId, terminalId: "term-1", cols: 100, rows: 30 },
  ]);
});

it("does not retry a failed resize that a newer one replaced", async () => {
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const written = Promise.withResolvers<void>();
  let resizes = 0;
  let settling = -1;
  const { session, attached, emit, mount, of, completeCommands } = setup({
    initialInput: "pnpm dev\r",
    // The newer resize succeeds; the superseded one, and any retry of it, fail.
    resizeFailure: () => settling !== 1,
    beforeCommand: async (name, input) => {
      if (name === "resize") {
        const call = resizes++;
        await gates[call]?.promise;
        settling = call;
      }
      if (name === "write" && "data" in input && input.data === "pnpm dev\r") written.resolve();
    },
  });
  session.reportGridSize({ cols: 120, rows: 40 });
  mount(attached);
  emit({ status: "running", version: 1 });
  session.reportGridSize({ cols: 100, rows: 30 });
  gates[0]!.resolve();
  await completeCommands(1);
  gates[1]!.resolve();
  await completeCommands();
  await written.promise;
  expect(of("resize")).toEqual([
    { threadId, terminalId: "term-1", cols: 120, rows: 40 },
    { threadId, terminalId: "term-1", cols: 100, rows: 30 },
  ]);
});

it("writes the launch's initial input once, after the measured resize lands", async () => {
  const resize = Promise.withResolvers<void>();
  const latestResize = Promise.withResolvers<void>();
  const written = Promise.withResolvers<void>();
  let shellCols = 80;
  let resizes = 0;
  const commandWidths: number[] = [];
  const { session, attached, emit, mount, calls, of, completeCommands } = setup({
    initialInput: "stty size\r",
    beforeCommand: async (name, input) => {
      if (name === "resize") {
        await (++resizes === 1 ? resize : latestResize).promise;
        if ("cols" in input && input.cols !== undefined) shellCols = input.cols;
      }
      if (name === "write" && "data" in input && input.data === "stty size\r") {
        commandWidths.push(shellCols);
        written.resolve();
      }
    },
  });
  mount(attached);
  emit({ status: "running", version: 1 });
  emit({ status: "running", version: 2 });
  session.reportGridSize({ cols: 100, rows: 30 });
  resize.resolve();
  await completeCommands(1);
  expect(of("write")).toEqual([{ threadId, terminalId: "term-1", data: "typed" }]);
  latestResize.resolve();
  await written.promise;
  expect(commandWidths).toEqual([100]);
  expect(of("write")).toEqual([
    { threadId, terminalId: "term-1", data: "typed" },
    { threadId, terminalId: "term-1", data: "stty size\r" },
  ]);
  expect(calls.map((call) => call.command)).toEqual(["resize", "resize", "write", "write"]);
});

it.each(["failed resize", "starting snapshot", "unmeasured grid"] as const)(
  "keeps launch input pending after a %s until a running shell is successfully resized",
  async (scenario) => {
    let failResize = scenario === "failed resize";
    const written = Promise.withResolvers<void>();
    const { session, attached, emit, mount, of, completeCommands } = setup({
      initialInput: "pnpm dev\r",
      resizeFailure: () => failResize,
      beforeCommand: async (name, input) => {
        if (name === "write" && "data" in input && input.data === "pnpm dev\r") written.resolve();
      },
    });
    // The seeded grid is 120x40; only "unmeasured grid" never hears from the surface.
    if (scenario !== "unmeasured grid") session.reportGridSize({ cols: 120, rows: 40 });
    mount(attached);
    emit({ status: scenario === "starting snapshot" ? "starting" : "running", version: 1 });
    await completeCommands();
    expect(of("write")).toEqual([{ threadId, terminalId: "term-1", data: "typed" }]);
    // A failed resize is sent again once, and the retry fails too.
    expect(of("resize")).toHaveLength(
      { "failed resize": 2, "starting snapshot": 0, "unmeasured grid": 1 }[scenario],
    );

    failResize = false;
    session.reportGridSize(
      scenario === "unmeasured grid" ? { cols: 120, rows: 40 } : { cols: 100, rows: 30 },
    );
    emit({ status: "running", version: 2 });
    await written.promise;
    emit({ status: "running", version: 3 });
    await completeCommands();
    expect(of("write")).toEqual([
      { threadId, terminalId: "term-1", data: "typed" },
      { threadId, terminalId: "term-1", data: "pnpm dev\r" },
      { threadId, terminalId: "term-1", data: "typed" },
    ]);
  },
);

it("closes and reports a shell that exits while attached", () => {
  const { attached, emit, mount, of, exits, live } = setup();
  mount(attached);
  emit({ status: "running", version: 1, lifecycleVersion: 0 });
  emit({ status: "exited", version: 2 });
  expect(of("close")).toEqual([{ threadId, terminalId: "term-1" }]);
  expect(of("open")).toEqual([]);
  expect(exits).toHaveLength(1);
  expect(live).toEqual([true, false]);
});

it("does not reopen an ended shell after a viewer is granted operate", () => {
  const { attached, flush, access, emit, observe, mount, of } = setup();
  access.canOperate = false;
  const unmountViewer = mount({ kind: "observing" });
  observe({ status: "exited", version: 1 });
  access.canOperate = true;
  unmountViewer();
  flush();
  mount(attached);
  emit({ status: "exited", version: 1 });
  expect(of("open")).toEqual([]);
});

it("does not reopen on grant when the viewer had no snapshot yet", () => {
  const { attached, flush, access, emit, mount, of } = setup();
  access.canOperate = false;
  const unmountViewer = mount({ kind: "observing" });
  access.canOperate = true;
  unmountViewer();
  flush();
  mount(attached);
  emit({ status: "exited", version: 1 });
  expect(of("open")).toEqual([]);
});

it("leaves a shell that exited after operate was revoked mid-run", () => {
  const { attached, flush, access, detach, emit, mount, of, exits } = setup();
  const unmountAttached = mount(attached);
  emit({ status: "running", version: 1 });
  access.canOperate = false;
  unmountAttached();
  flush();
  detach();
  access.canOperate = true;
  mount(attached);
  emit({ status: "exited", version: 2 });
  expect(of("open")).toEqual([]);
  expect(of("close")).toEqual([]);
  expect(exits).toEqual([]);
});

it("reopens instead of closing a shell that ended while detached", () => {
  const { attached, flush, detach, emit, mount, of, exits } = setup();
  const unmountAttached = mount(attached);
  emit({ status: "running", version: 1 });
  unmountAttached();
  flush();
  detach();
  mount(attached);
  emit({ status: "exited", version: 2 });
  expect(of("close")).toEqual([]);
  expect(exits).toEqual([]);
  expect(of("open")).toHaveLength(1);
});

it("keeps one attached driver, so a remount before release keeps its state", () => {
  const { session, attached, flush, emit, mount, of, exits } = setup();
  const driver = session.driver(attached);
  expect(session.driver({ ...attached })).toBe(driver);
  const unmountFirst = mount(attached);
  emit({ status: "running", version: 1 });
  // A brief disconnect unmounts and remounts the driver before its release runs.
  unmountFirst();
  mount(attached);
  flush();
  emit({ status: "exited", version: 2 });
  expect(of("close")).toHaveLength(1);
  expect(exits).toHaveLength(1);
});

const BASE_SAMPLE_TIME = 1_700_000_000_000;

function makeMonitorSample(
  t: number,
  options?: {
    readonly cpuTotal?: number;
    readonly compact?: boolean;
    readonly procs?: readonly SystemMonitorProcessGroup[];
  },
): SystemMonitorSample {
  return {
    v: 3,
    t,
    static: {
      host: "test-pc",
      os: "Windows 11",
      cpuName: "Test CPU",
      cores: 8,
      threads: 16,
      memTotal: 32 * 1024 ** 3,
    },
    uptime: 3600,
    processes: 100,
    cpu: { total: options?.cpuTotal ?? 25, cores: [25, 25], mhz: 3600 },
    mem: { used: 16 * 1024 ** 3, total: 32 * 1024 ** 3 },
    disk: {
      read: 0,
      write: 0,
      active: 2,
      volumes: options?.compact
        ? []
        : [{ name: "C:", label: "OS", size: 500 * 1024 ** 3, free: 200 * 1024 ** 3 }],
    },
    net: { down: 1000, up: 500 },
    gpu: null,
    battery: null,
    top: options?.compact ? [] : [{ name: "node", cpu: 3.2, mem: 100 * 1024 ** 2 }],
    ...(options?.procs ? { procs: options.procs } : {}),
    sampleMs: 120,
  };
}

function makeHistoryPoint(t: number, cpu = 20): SystemMonitorHistoryPoint {
  return {
    t,
    cpu,
    mem: 50,
    gpu: 10,
    cpuTemp: 55,
    gpuTemp: 45,
    read: 1000,
    write: 500,
    down: 2000,
    up: 1000,
    top: [{ name: "node", cpu: 5, mem: 100 * 1024 ** 2 }],
  };
}

function encodeSampleFrame(sample: SystemMonitorSample): string {
  return `@@SM:\r\n${btoa(JSON.stringify(sample))}\r\n:MS@@\r\n`;
}

function encodeHistoryFrame(points: readonly SystemMonitorHistoryPoint[]): string {
  return `@@SM:\r\n${btoa(JSON.stringify({ k: "history", points }))}\r\n:MS@@\r\n`;
}

function setupMonitorHarness(options?: { readonly shouldFailOpen?: (attempt: number) => boolean }) {
  const registry = AtomRegistry.make();
  const observations = new Map<
    string,
    {
      readonly atom: Atom.Writable<AsyncResult.AsyncResult<TerminalBufferState, unknown>>;
      buffer: TerminalBufferState["output"];
    }
  >();
  const opens: Array<TerminalOpenInput> = [];
  const writes: Array<TerminalWriteInput> = [];
  const closes: Array<TerminalCloseInput> = [];
  let openAttempts = 0;

  const ensureObservation = (terminalId: string) => {
    let entry = observations.get(terminalId);
    if (!entry) {
      const buffer = { ...EMPTY_TERMINAL_BUFFER_STATE.output, generation: 1 };
      entry = {
        atom: Atom.make<AsyncResult.AsyncResult<TerminalBufferState, unknown>>(
          AsyncResult.success({ ...EMPTY_TERMINAL_BUFFER_STATE, output: buffer }),
        ),
        buffer,
      };
      observations.set(terminalId, entry);
    }
    return entry;
  };

  const terminalAtoms = {
    observe: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: { readonly threadId: ThreadId; readonly terminalId: string };
    }) => ensureObservation(target.input.terminalId).atom,
    open: {
      label: "open",
      run: (_registry: AtomRegistry.AtomRegistry, value: { readonly input: TerminalOpenInput }) => {
        openAttempts += 1;
        opens.push(value.input);
        if (options?.shouldFailOpen?.(openAttempts)) {
          return Effect.fail("open failed");
        }
        ensureObservation(value.input.terminalId);
        return Effect.void;
      },
    },
    write: {
      label: "write",
      run: (
        _registry: AtomRegistry.AtomRegistry,
        value: { readonly input: TerminalWriteInput },
      ) => {
        writes.push(value.input);
        return Effect.void;
      },
    },
    close: {
      label: "close",
      run: (
        _registry: AtomRegistry.AtomRegistry,
        value: { readonly input: TerminalCloseInput },
      ) => {
        closes.push(value.input);
        return Effect.void;
      },
    },
  };

  const emitOutput = (terminalId: string, data: string) => {
    const entry = ensureObservation(terminalId);
    const nextBuffer: TerminalBufferState["output"] = {
      ...entry.buffer,
      chunks: [
        ...entry.buffer.chunks,
        { startOffset: entry.buffer.nextOffset, data, byteLength: data.length },
      ],
      nextOffset: entry.buffer.nextOffset + data.length,
      retainedBytes: entry.buffer.retainedBytes + data.length,
    };
    entry.buffer = nextBuffer;
    registry.set(
      entry.atom,
      AsyncResult.success({
        ...EMPTY_TERMINAL_BUFFER_STATE,
        status: "running",
        output: nextBuffer,
      }),
    );
  };

  const latestTerminalId = () => opens.at(-1)?.terminalId ?? "";

  return { registry, terminalAtoms, opens, writes, closes, emitOutput, latestTerminalId };
}

describe("system monitor session", () => {
  it("merges incoming samples by t, preserves richer frames, carries over procs, and trims to historyLimit", () => {
    const procs: SystemMonitorProcessGroup[] = [
      {
        name: "node",
        cpu: 3.2,
        mem: 100 * 1024 ** 2,
        count: 2,
        pid: 42,
        threads: 12,
        handles: 300,
        read: 1024,
        write: 512,
      },
    ];
    const s1 = makeMonitorSample(1000, { cpuTotal: 10 });
    const s2Rich = makeMonitorSample(2000, { cpuTotal: 20, procs });
    const s2Compact = makeMonitorSample(2000, { cpuTotal: 20, compact: true });
    const s3 = makeMonitorSample(3000, { cpuTotal: 30 });
    const s4NoProcs = makeMonitorSample(4000, { cpuTotal: 40 });

    const merged = mergeSystemMonitorSamples([s3, s2Rich], [s1, s2Compact, s4NoProcs], 3);
    expect(merged.map((s) => s.t)).toEqual([2000, 3000, 4000]);
    expect(merged[0]!.procs).toEqual(procs);
    expect(merged[0]!.top).toHaveLength(1);
    expect(merged[0]!.disk.volumes).toHaveLength(1);
    // Newer live sample arriving without procs inherits the previous sample's procs.
    expect(merged[2]!.procs).toEqual(procs);

    const pruned = pruneSystemMonitorCache(
      [
        makeMonitorSample(BASE_SAMPLE_TIME - SYSTEM_MONITOR_CACHE_MAX_AGE_MS - 1),
        makeMonitorSample(BASE_SAMPLE_TIME),
      ],
      BASE_SAMPLE_TIME,
    );
    expect(pruned.map((s) => s.t)).toEqual([BASE_SAMPLE_TIME]);
  });

  it("merges and prunes 184d history sorted/deduped without rebuilding when nothing changed", () => {
    expect(SYSTEM_MONITOR_HISTORY_MAX_AGE_MS).toBe(184 * 24 * 60 * 60_000);
    const expired = makeHistoryPoint(BASE_SAMPLE_TIME - SYSTEM_MONITOR_HISTORY_MAX_AGE_MS - 1, 5);
    const longPoint = makeHistoryPoint(BASE_SAMPLE_TIME - 180 * 24 * 60 * 60_000, 12);
    const h1 = makeHistoryPoint(BASE_SAMPLE_TIME - 120_000, 10);
    const h2 = makeHistoryPoint(BASE_SAMPLE_TIME - 60_000, 20);
    const h2Updated = makeHistoryPoint(BASE_SAMPLE_TIME - 60_000, 25);
    const h3 = makeHistoryPoint(BASE_SAMPLE_TIME, 30);

    const initial = mergeSystemMonitorHistory([], [h2, expired, longPoint, h1], BASE_SAMPLE_TIME);
    expect(initial.map((p) => p.t)).toEqual([longPoint.t, h1.t, h2.t]);

    // Empty incoming with no expired points preserves the exact array reference.
    expect(mergeSystemMonitorHistory(initial, [], BASE_SAMPLE_TIME)).toBe(initial);
    expect(pruneSystemMonitorHistory(initial, BASE_SAMPLE_TIME)).toBe(initial);

    // Fast-path append of a newer point + dedupe replacement on out-of-order point.
    const appended = mergeSystemMonitorHistory(initial, [h3], BASE_SAMPLE_TIME);
    expect(appended.map((p) => p.t)).toEqual([longPoint.t, h1.t, h2.t, h3.t]);
    const deduped = mergeSystemMonitorHistory(appended, [h2Updated], BASE_SAMPLE_TIME);
    expect(deduped.find((p) => p.t === h2.t)?.cpu).toBe(25);
  });

  it("prefers the server cwd because the scratch root may not exist yet", () => {
    const scratchWorkspaceRoot = "/data/scratch";
    expect(resolveSystemMonitorCwd({ scratchWorkspaceRoot, cwd: "/srv" })).toBe("/srv");
    expect(resolveSystemMonitorCwd({ scratchWorkspaceRoot })).toBe(scratchWorkspaceRoot);
    expect(resolveSystemMonitorCwd({ workspaceRoots: [" ", "/repo"] })).toBe("/repo");
    expect(resolveSystemMonitorCwd({})).toBeNull();
  });

  it("resolves unsupported OSes immediately without opening a terminal", () => {
    const { registry, terminalAtoms, opens } = setupMonitorHarness();
    const states: SystemMonitorState[] = [];
    const sessionRegistry = createSystemMonitorRegistry();

    const unsubLinux = sessionRegistry.subscribe({
      registry,
      environmentId,
      cwd: "/repo",
      os: "linux",
      terminalAtoms,
      onState: (state) => states.push(state),
    });
    expect(states.at(-1)?.status).toBe("unsupported");
    expect(opens).toHaveLength(0);
    unsubLinux();

    const unsubUnknown = sessionRegistry.subscribe({
      registry,
      environmentId,
      cwd: "/repo",
      os: "unknown",
      terminalAtoms,
      onState: (state) => states.push(state),
    });
    expect(states.at(-1)?.status).toBe("unsupported");
    expect(opens).toHaveLength(0);
    unsubUnknown();
    sessionRegistry.disposeAll();
  });

  it("streams install chunks with progress when probe emits the install marker", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_SAMPLE_TIME);
      const { registry, terminalAtoms, writes, emitOutput, latestTerminalId } =
        setupMonitorHarness();
      const states: SystemMonitorState[] = [];
      let current: SystemMonitorState = {
        status: "idle",
        phase: "opening",
        progress: null,
        samples: [],
        history: [],
      };
      const dispose = startSystemMonitorSession({
        registry,
        environmentId,
        cwd: "C:\\repo",
        os: "windows",
        terminalAtoms,
        onUpdate: (updater) => {
          current = updater(current);
          states.push(current);
        },
      });

      await vi.advanceTimersByTimeAsync(700);
      expect(writes).toHaveLength(1);
      expect(states.some((s) => s.phase === "attaching")).toBe(true);

      emitOutput(latestTerminalId(), "@@SM-INSTALL@@\r\n");
      await vi.advanceTimersByTimeAsync(5_000);
      const installStates = states.filter((s) => s.phase === "installing");
      expect(installStates.length).toBeGreaterThan(1);
      expect(installStates[0]?.progress).toBe(0);
      expect(installStates.at(-1)?.progress).toBe(1);
      expect(states.at(-1)?.phase).toBe("attaching");

      emitOutput(latestTerminalId(), encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME)));
      expect(states.at(-1)?.status).toBe("live");
      expect(states.at(-1)?.phase).toBe("live");
      expect(states.at(-1)?.samples).toHaveLength(1);
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the terminal open during the 60 s linger window and closes it afterwards with cached samples", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_SAMPLE_TIME);
      const { registry, terminalAtoms, opens, closes, emitOutput, latestTerminalId } =
        setupMonitorHarness();
      const sessionRegistry = createSystemMonitorRegistry();
      const firstStates: SystemMonitorState[] = [];

      const unsub1 = sessionRegistry.subscribe({
        registry,
        environmentId,
        cwd: "C:\\repo",
        os: "windows",
        terminalAtoms,
        onState: (state) => firstStates.push(state),
      });
      await vi.advanceTimersByTimeAsync(700);
      expect(opens).toHaveLength(1);
      emitOutput(
        latestTerminalId(),
        encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME)) +
          encodeHistoryFrame([makeHistoryPoint(BASE_SAMPLE_TIME - 60_000)]),
      );
      expect(firstStates.at(-1)?.status).toBe("live");
      expect(firstStates.at(-1)?.history).toHaveLength(1);
      const histRef = firstStates.at(-1)?.history;

      // Leave and return within 60 s while samples continue -> reuses the same terminal instantly
      // without rebuilding the history array on live-only ticks.
      unsub1();
      for (let step = 1; step <= 3; step += 1) {
        await vi.advanceTimersByTimeAsync(10_000);
        emitOutput(
          latestTerminalId(),
          encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME + step * 10_000)),
        );
      }
      expect(closes).toHaveLength(0);
      expect(sessionRegistry.peek(environmentId)?.status).toBe("live");
      expect(sessionRegistry.peek(environmentId)?.samples).toHaveLength(4);
      expect(sessionRegistry.peek(environmentId)?.history).toBe(histRef);

      const secondStates: SystemMonitorState[] = [];
      const unsub2 = sessionRegistry.subscribe({
        registry,
        environmentId,
        cwd: "C:\\repo",
        os: "windows",
        terminalAtoms,
        onState: (state) => secondStates.push(state),
      });
      expect(opens).toHaveLength(1);
      expect(secondStates.at(-1)?.status).toBe("live");
      expect(secondStates.at(-1)?.samples).toHaveLength(4);
      expect(secondStates.at(-1)?.history).toHaveLength(1);

      // Leave and wait the full 60 s linger -> terminal closes, samples + history stay cached.
      unsub2();
      for (let step = 4; step <= 8; step += 1) {
        await vi.advanceTimersByTimeAsync(10_000);
        emitOutput(
          latestTerminalId(),
          encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME + step * 10_000)),
        );
      }
      await vi.advanceTimersByTimeAsync(SYSTEM_MONITOR_LINGER_MS - 50_000);
      expect(closes).toHaveLength(1);
      expect(sessionRegistry.peek(environmentId)?.phase).toBe("reconnecting");
      expect(sessionRegistry.peek(environmentId)?.samples).toHaveLength(9);
      expect(sessionRegistry.peek(environmentId)?.history).toHaveLength(1);

      // Return after close (still under 10 min) -> shows cached samples & history while reconnecting.
      const thirdStates: SystemMonitorState[] = [];
      const unsub3 = sessionRegistry.subscribe({
        registry,
        environmentId,
        cwd: "C:\\repo",
        os: "windows",
        terminalAtoms,
        onState: (state) => thirdStates.push(state),
      });
      expect(thirdStates[0]?.phase).toBe("reconnecting");
      expect(thirdStates[0]?.samples).toHaveLength(9);
      expect(thirdStates[0]?.history).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(700);
      expect(opens).toHaveLength(2);
      emitOutput(
        latestTerminalId(),
        encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME + 80_000)) +
          encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME + 95_000)) +
          encodeHistoryFrame([makeHistoryPoint(BASE_SAMPLE_TIME + 60_000)]),
      );
      expect(thirdStates.at(-1)?.phase).toBe("live");
      expect(thirdStates.at(-1)?.samples).toHaveLength(10);
      expect(thirdStates.at(-1)?.samples.at(-1)?.t).toBe(BASE_SAMPLE_TIME + 95_000);
      expect(thirdStates.at(-1)?.history).toHaveLength(2);

      unsub3();
      sessionRegistry.disposeAll();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps retrying when the first terminal open fails, then goes live", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_SAMPLE_TIME);
      const { registry, terminalAtoms, opens, emitOutput, latestTerminalId } = setupMonitorHarness({
        shouldFailOpen: (attempt) => attempt === 1,
      });
      let current: SystemMonitorState = {
        status: "idle",
        phase: "opening",
        progress: null,
        samples: [],
        history: [],
      };
      const dispose = startSystemMonitorSession({
        registry,
        environmentId,
        cwd: "C:\\repo",
        os: "windows",
        terminalAtoms,
        onUpdate: (updater) => {
          current = updater(current);
        },
      });
      await vi.advanceTimersByTimeAsync(100);
      expect(current.status).toBe("error");

      await vi.advanceTimersByTimeAsync(2_000);
      expect(opens).toHaveLength(2);
      expect(current.status).toBe("starting");
      await vi.advanceTimersByTimeAsync(700);
      emitOutput(latestTerminalId(), encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME)));
      expect(current.status).toBe("live");
      dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reconnects on 15 s watchdog silence with backoff while preserving samples", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(BASE_SAMPLE_TIME);
      let failAttempts = new Set<number>([2, 3]);
      const { registry, terminalAtoms, opens, closes, emitOutput, latestTerminalId } =
        setupMonitorHarness({ shouldFailOpen: (attempt) => failAttempts.has(attempt) });
      const states: SystemMonitorState[] = [];
      let current: SystemMonitorState = {
        status: "idle",
        phase: "opening",
        progress: null,
        samples: [],
        history: [],
      };

      const dispose = startSystemMonitorSession({
        registry,
        environmentId,
        cwd: "C:\\repo",
        os: "windows",
        terminalAtoms,
        onUpdate: (updater) => {
          current = updater(current);
          states.push(current);
        },
      });
      await vi.advanceTimersByTimeAsync(700);
      expect(opens).toHaveLength(1);
      emitOutput(latestTerminalId(), encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME)));
      expect(current.phase).toBe("live");

      // 15 s silence triggers watchdog -> closes terminal, attempts immediate reconnect (#2, fails),
      // then backs off 2 s (#3, fails), then 5 s (#4, succeeds).
      await vi.advanceTimersByTimeAsync(SYSTEM_MONITOR_WATCHDOG_MS);
      expect(closes).toHaveLength(1);
      expect(opens).toHaveLength(2);
      expect(current.phase).toBe("reconnecting");
      expect(current.status).not.toBe("error");
      expect(current.samples).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(2_000);
      expect(opens).toHaveLength(3);
      expect(current.phase).toBe("reconnecting");

      await vi.advanceTimersByTimeAsync(5_000);
      expect(opens).toHaveLength(4);
      await vi.advanceTimersByTimeAsync(700);
      emitOutput(
        latestTerminalId(),
        encodeSampleFrame(makeMonitorSample(BASE_SAMPLE_TIME + 25_000)),
      );
      expect(current.phase).toBe("live");
      expect(current.samples).toHaveLength(2);

      dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
