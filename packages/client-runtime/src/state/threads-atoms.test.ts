import {
  EnvironmentId,
  EventId,
  ORCHESTRATION_V2_WS_METHODS,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadDetailSnapshot,
  type OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type NetworkStatus,
  type PreparedConnection,
} from "../connection/model.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type { RpcSession } from "../rpc/session.ts";
import { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
import { v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import * as ThreadHistoryController from "./threadHistoryController.ts";
import { createEnvironmentThreadStateAtoms, type EnvironmentThreadState } from "./threads.ts";
import * as ThreadSnapshotLoader from "./threadSnapshotHttp.ts";

const TARGET = new PrimaryConnectionTarget({
  environmentId: EnvironmentId.make("environment-1"),
  label: "Test environment",
  httpBaseUrl: "https://environment.example.test",
  wsBaseUrl: "wss://environment.example.test",
});
const THREAD_ID = v2ThreadId;
const THREAD: OrchestrationV2ThreadProjection = {
  ...v2Projection,
  thread: { ...v2Projection.thread, title: "Cached thread" },
};
const SNAPSHOT: OrchestrationV2ThreadDetailSnapshot = { snapshotSequence: 7, projection: THREAD };

const makeHarness = Effect.fn("TestThreadAtoms.makeHarness")(function* (options?: {
  readonly snapshot?: OrchestrationV2ThreadDetailSnapshot;
  readonly socketSnapshot?: false;
  readonly cachedSnapshots?: ReadonlyMap<ThreadId, OrchestrationV2ThreadDetailSnapshot>;
  readonly httpSnapshots?: ReadonlyMap<ThreadId, OrchestrationV2ThreadDetailSnapshot>;
  readonly networkStatus?: NetworkStatus;
  readonly connectionPhase?: "connected" | "available";
  readonly maxRetainedThreads?: number;
  readonly maxRetainedEstimatedBytes?: number;
}) {
  const subscriptions = yield* Queue.unbounded<{
    readonly threadId: ThreadId;
    readonly afterSequence: number | undefined;
    readonly events: Queue.Queue<OrchestrationV2ThreadStreamItem>;
    readonly closed: Deferred.Deferred<void>;
  }>();
  const olderLoads = yield* Queue.unbounded<{
    readonly cursor: string | null;
    readonly response: Deferred.Deferred<OrchestrationV2ThreadHistoryPage>;
    readonly closed: Deferred.Deferred<void>;
  }>();
  const snapshot = options?.snapshot ?? SNAPSHOT;
  const cachedByThreadId = new Map<ThreadId, OrchestrationV2ThreadDetailSnapshot>(
    options?.cachedSnapshots ?? [],
  );
  const savedSnapshots: Array<OrchestrationV2ThreadDetailSnapshot> = [];
  const savedQueue = yield* Queue.unbounded<OrchestrationV2ThreadDetailSnapshot>();
  let httpLoads = 0;
  let diskLoads = 0;
  let opened = 0;
  let active = 0;
  const client = {
    [ORCHESTRATION_V2_WS_METHODS.subscribeThread]: (input: {
      readonly threadId: ThreadId;
      readonly afterSequence?: number;
    }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<OrchestrationV2ThreadStreamItem>();
          const closed = yield* Deferred.make<void>();
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              opened += 1;
              active += 1;
            }),
            () =>
              Effect.sync(() => {
                active -= 1;
              }).pipe(Effect.andThen(Deferred.succeed(closed, undefined))),
          );
          yield* Queue.offer(subscriptions, {
            threadId: input.threadId,
            afterSequence: input.afterSequence,
            events,
            closed,
          });
          // Like a paging server, a fresh subscribe opens with the bounded snapshot.
          if (input.afterSequence === undefined && options?.socketSnapshot !== false) {
            const initial = options?.httpSnapshots?.get(input.threadId) ?? snapshot;
            yield* Queue.offer(events, { kind: "snapshot", ...initial });
          }
          return Stream.fromQueue(events);
        }),
      ),
  } as unknown as WsRpcProtocolClient;
  const session: RpcSession = {
    client,
    initialConfig: Effect.succeed({
      threadResumeCompletionMarker: true,
      threadSnapshotPagination: true,
    } as never),
    subscribeServerConfig: (input = {}) => client.subscribeServerConfig(input),
    ready: Effect.void,
    probe: Effect.void,
    inboundFrames: Effect.succeed(0),
    awaitingReply: Effect.succeed(false),
    closed: Effect.never,
  };
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: TARGET,
    state: yield* SubscriptionRef.make(
      options?.connectionPhase === "connected"
        ? { ...AVAILABLE_CONNECTION_STATE, phase: "connected" as const }
        : AVAILABLE_CONNECTION_STATE,
    ),
    session: yield* SubscriptionRef.make(Option.some(session)),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
      Option.some({
        environmentId: TARGET.environmentId,
        label: TARGET.label,
        httpBaseUrl: TARGET.httpBaseUrl,
        socketUrl: TARGET.wsBaseUrl,
        httpAuthorization: null,
        target: TARGET,
      }),
    ),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  });
  const networkStatusRef = yield* SubscriptionRef.make<NetworkStatus>(
    options?.networkStatus ?? "online",
  );
  const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
    entries: yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(
      new Map(),
    ),
    networkStatus: networkStatusRef,
    start: Effect.void,
    register: () => Effect.die("Unexpected environment registration"),
    assertKnownAddress: () => Effect.die("Unexpected address check"),
    reconcilePlatform: () => Effect.die("Unexpected environment reconciliation"),
    remove: () => Effect.die("Unexpected environment removal"),
    removeRoute: () => Effect.die("Unexpected route removal"),
    reorderRoutes: () => Effect.die("Unexpected route reorder"),
    setLabel: () => Effect.die("Unexpected label update"),
    removeRelayEnvironments: () => Effect.die("Unexpected environment removal"),
    retryNow: () => Effect.void,
    setEnabled: () => Effect.die("Unexpected environment toggle"),
    setCompatibility: () => Effect.die("Unexpected compatibility update"),
    state: () => SubscriptionRef.get(supervisor.state),
    stateChanges: () => SubscriptionRef.changes(supervisor.state),
    run: (_environmentId, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    runStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
  });
  const historyController = yield* Effect.service(
    ThreadHistoryController.ThreadHistoryController,
  ).pipe(Effect.provide(ThreadHistoryController.layer));
  const historyHttpClient = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const response = yield* Deferred.make<OrchestrationV2ThreadHistoryPage>();
      const closed = yield* Deferred.make<void>();
      yield* Effect.addFinalizer(() => Deferred.succeed(closed, undefined));
      yield* Queue.offer(olderLoads, { cursor: url.searchParams.get("cursor"), response, closed });
      const page = yield* Deferred.await(response);
      return HttpClientResponse.fromWeb(request, Response.json(page));
    }).pipe(Effect.scoped),
  );
  const runtime = Atom.runtime(
    Layer.mergeAll(
      Layer.succeed(ThreadHistoryController.ThreadHistoryController, historyController),
      Layer.succeed(HttpClient.HttpClient, historyHttpClient),
      Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry),
      Layer.succeed(
        Persistence.EnvironmentCacheStore,
        Persistence.EnvironmentCacheStore.of({
          loadShell: () => Effect.succeedNone,
          saveShell: () => Effect.void,
          loadThread: (_environmentId, threadId) =>
            Effect.sync(() => {
              diskLoads += 1;
              return Option.fromNullishOr(cachedByThreadId.get(threadId));
            }),
          saveThread: (_environmentId, saved) =>
            Effect.sync(() => {
              cachedByThreadId.set(saved.projection.thread.id, saved);
              savedSnapshots.push(saved);
            }).pipe(Effect.andThen(Queue.offer(savedQueue, saved))),
          removeThread: () => Effect.void,
          loadServerConfig: () => Effect.succeedNone,
          saveServerConfig: () => Effect.void,
          loadVcsRefs: () => Effect.succeedNone,
          saveVcsRefs: () => Effect.void,
          removeVcsRefs: () => Effect.void,
          clearVcsRefs: () => Effect.void,
          clear: () => Effect.void,
        }),
      ),
      Layer.succeed(
        ThreadSnapshotLoader.ThreadSnapshotLoader,
        ThreadSnapshotLoader.ThreadSnapshotLoader.of({
          load: (_prepared, threadId) =>
            Effect.sync(() => {
              httpLoads += 1;
              const target = options?.httpSnapshots?.get(threadId) ?? snapshot;
              return {
                _tag: "present" as const,
                snapshot: target,
                ...(target.historyCursor === undefined
                  ? {}
                  : {
                      history: {
                        historyCursor: target.historyCursor,
                        hasMoreHistory: target.hasMoreHistory ?? false,
                        latestLocalTurnOrdinal: target.latestLocalTurnOrdinal ?? null,
                      },
                    }),
              };
            }),
        }),
      ),
    ),
  );
  const raw = createEnvironmentThreadStateAtoms(runtime, {
    ...(options?.maxRetainedThreads === undefined
      ? {}
      : { maxRetainedThreads: options.maxRetainedThreads }),
    ...(options?.maxRetainedEstimatedBytes === undefined
      ? {}
      : { maxRetainedEstimatedBytes: options.maxRetainedEstimatedBytes }),
  });
  const details = createEnvironmentThreadDetailAtoms(raw.stateAtom);
  const ref = { environmentId: TARGET.environmentId, threadId: THREAD_ID };
  const stateAtom = details.stateAtom(ref);
  const makeRegistry = Effect.acquireRelease(
    Effect.sync(() => AtomRegistry.make({ defaultIdleTTL: 60_000, timeoutResolution: 1 })),
    (registry) => Effect.sync(() => registry.dispose()),
  );
  const registry = yield* makeRegistry;

  return {
    registry,
    makeRegistry,
    rawAtoms: raw,
    stateAtom,
    details,
    ref,
    subscriptions,
    olderLoads,
    savedSnapshots,
    savedQueue,
    setNetworkStatus: (status: NetworkStatus) => SubscriptionRef.set(networkStatusRef, status),
    replaceSession: SubscriptionRef.set(supervisor.session, Option.some({ ...session })),
    loadEarlier: () => historyController.loadEarlier(TARGET.environmentId, THREAD_ID),
    counts: () => ({ httpLoads, diskLoads, opened, active }),
  };
});

function observeState(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<EnvironmentThreadState>,
  predicate: (state: EnvironmentThreadState) => boolean,
) {
  return AtomRegistry.toStream(registry, atom).pipe(
    Stream.filter(predicate),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
}

function currentThread(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<EnvironmentThreadState>,
) {
  return Option.getOrThrow(registry.get(atom).data);
}

describe("createEnvironmentThreadStateAtoms", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.effect("keeps warm data and resumes a completed cursor without loading another snapshot", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, {
        kind: "event",
        sequence: 8,
        event: {
          id: EventId.make("metadata-1"),
          type: "thread.metadata-updated",
          threadId: THREAD_ID,
          occurredAt: THREAD.thread.updatedAt,
          payload: { ...THREAD.thread, title: "Retained title" },
        },
      });
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      const before = currentThread(h.registry, h.stateAtom);
      unmount();
      yield* Deferred.await(first.closed);
      const remount = h.registry.mount(h.stateAtom);
      expect(currentThread(h.registry, h.stateAtom)).toBe(before);
      const next = yield* Queue.take(h.subscriptions);
      expect(next.afterSequence).toBe(8);
      expect(h.counts()).toEqual({ httpLoads: 0, diskLoads: 1, opened: 2, active: 1 });
      remount();
      yield* Deferred.await(next.closed);
    }),
  );

  it.effect("reloads a re-imported thread deleted while its view stays open", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({
        socketSnapshot: false,
        snapshot: { ...SNAPSHOT, snapshotSequence: 9 },
      });
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, { kind: "snapshot", ...SNAPSHOT });
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      yield* Queue.offer(first.events, {
        kind: "event",
        sequence: 8,
        event: {
          id: EventId.make("delete-open-thread"),
          type: "thread.deleted",
          threadId: THREAD_ID,
          occurredAt: THREAD.thread.updatedAt,
          payload: { ...THREAD.thread, deletedAt: THREAD.thread.updatedAt },
        },
      });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "deleted");

      yield* h.replaceSession;
      const next = yield* Queue.take(h.subscriptions);
      expect(h.counts().httpLoads).toBe(1);
      yield* Queue.offer(next.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      expect(currentThread(h.registry, h.stateAtom)).toEqual(THREAD);
      unmount();
    }),
  );

  it.effect("cancels older-page work on unmount and permits it again on a warm return", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({
        snapshot: {
          ...SNAPSHOT,
          historyCursor: "older-1",
          hasMoreHistory: true,
        },
      });
      const unmount = h.registry.mount(h.stateAtom);
      const first = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(first.events, { kind: "synchronized" });
      yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");
      const loading = yield* h.loadEarlier().pipe(Effect.forkScoped);
      const older = yield* Queue.take(h.olderLoads);
      expect(h.registry.get(h.stateAtom).history.loading).toBe(true);
      unmount();
      yield* Deferred.await(first.closed);
      yield* Deferred.await(older.closed);
      yield* Fiber.await(loading);
      const remount = h.registry.mount(h.stateAtom);
      const next = yield* Queue.take(h.subscriptions);
      expect(h.registry.get(h.stateAtom).history.loading).toBe(false);
      const retrying = yield* h.loadEarlier().pipe(Effect.forkScoped);
      const retried = yield* Queue.take(h.olderLoads);
      expect(retried.cursor).toBe("older-1");
      expect(h.counts().httpLoads).toBe(0);
      remount();
      yield* Deferred.await(next.closed);
      yield* Deferred.await(retried.closed);
      yield* Fiber.await(retrying);
    }),
  );

  it.effect("opens from the bounded socket snapshot without HTTP and merges older history", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({ socketSnapshot: false });
      const unmount = h.registry.mount(h.stateAtom);
      const subscription = yield* Queue.take(h.subscriptions);
      expect(subscription.afterSequence).toBeUndefined();

      yield* Queue.offer(subscription.events, {
        kind: "snapshot",
        snapshotSequence: 12,
        projection: THREAD,
        historyCursor: "socket-older-1",
        hasMoreHistory: true,
        latestLocalTurnOrdinal: 4,
      });
      yield* Queue.offer(subscription.events, { kind: "synchronized" });
      yield* observeState(
        h.registry,
        h.stateAtom,
        (state) => state.status === "live" && state.history.historyCursor === "socket-older-1",
      );

      const loading = yield* h.loadEarlier().pipe(Effect.forkScoped);
      const request = yield* Queue.take(h.olderLoads);
      expect(request.cursor).toBe("socket-older-1");
      const olderItem = {
        id: TurnItemId.make("socket-fallback-older-item"),
        type: "command_execution" as const,
        threadId: THREAD_ID,
        runId: null,
        nodeId: null,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "completed" as const,
        title: "Earlier command",
        input: "pwd",
        output: "/workspace",
        exitCode: 0,
        startedAt: THREAD.thread.createdAt,
        completedAt: THREAD.thread.createdAt,
        updatedAt: THREAD.thread.createdAt,
      };
      yield* Deferred.succeed(request.response, {
        snapshotSequence: 12,
        items: [
          {
            position: 0,
            visibility: "local",
            sourceThreadId: THREAD_ID,
            sourceItemId: olderItem.id,
            item: olderItem,
          },
        ],
        nextCursor: null,
        hasMoreHistory: false,
      });
      expect(yield* Fiber.join(loading)).toEqual({ _tag: "loaded" });

      const state = h.registry.get(h.stateAtom);
      expect(Option.getOrThrow(state.data).visibleTurnItems.map((row) => row.sourceItemId)).toEqual(
        [olderItem.id],
      );
      expect(state.history).toMatchObject({
        historyCursor: null,
        hasMoreHistory: false,
        loading: false,
        error: null,
        expanded: true,
        latestLocalTurnOrdinal: 4,
      });
      expect(h.counts().httpLoads).toBe(0);

      unmount();
      yield* Deferred.await(subscription.closed);
    }),
  );
});

it.effect("keeps snapshot boundaries and completion markers ordered inside a replay batch", () =>
  Effect.gen(function* () {
    const h = yield* makeHarness();
    const unmount = h.registry.mount(h.stateAtom);
    const first = yield* Queue.take(h.subscriptions);
    const title = (sequence: number, value: string): OrchestrationV2ThreadStreamItem => ({
      kind: "event",
      sequence,
      event: {
        id: EventId.make(`batch-title-${sequence}`),
        type: "thread.metadata-updated",
        threadId: THREAD_ID,
        occurredAt: THREAD.thread.updatedAt,
        payload: { ...THREAD.thread, title: value },
      },
    });
    yield* Queue.offerAll(first.events, [
      title(8, "Before snapshot"),
      {
        kind: "snapshot",
        snapshotSequence: 20,
        projection: THREAD,
        historyCursor: "older-batch",
        hasMoreHistory: true,
        latestLocalTurnOrdinal: 10,
      },
      title(21, "After snapshot"),
      title(19, "Stale replay"),
      { kind: "synchronized" },
    ]);
    const state = yield* observeState(h.registry, h.stateAtom, (value) => value.status === "live");
    expect(Option.getOrThrow(state.data).thread.title).toBe("After snapshot");
    expect(state.history.historyCursor).toBe("older-batch");
    expect(state.history.latestLocalTurnOrdinal).toBe(10);
    unmount();
    yield* Deferred.await(first.closed);
    const remount = h.registry.mount(h.stateAtom);
    const next = yield* Queue.take(h.subscriptions);
    expect(next.afterSequence).toBe(21);
    remount();
    yield* Deferred.await(next.closed);
  }),
);

function makeSnapshot(
  id: string,
  opts?: {
    readonly sequence?: number;
    readonly updatedAt?: string;
    readonly itemCount?: number;
    readonly ordinalOffset?: number;
    readonly textLength?: number;
    readonly historyCursor?: string | null;
    readonly hasMoreHistory?: boolean;
  },
): OrchestrationV2ThreadDetailSnapshot {
  const threadId = ThreadId.make(id);
  const updatedAt = DateTime.makeUnsafe(opts?.updatedAt ?? "2026-06-20T00:00:00.000Z");
  const itemCount = opts?.itemCount ?? 1;
  const ordinalOffset = opts?.ordinalOffset ?? 0;
  const body = "x".repeat(opts?.textLength ?? 16);
  const turnItems = Array.from({ length: itemCount }, (_, index) => ({
    id: TurnItemId.make(`${id}-item-${index}`),
    type: "system_notice" as const,
    threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: ordinalOffset + index,
    status: "completed" as const,
    title: null,
    startedAt: updatedAt,
    completedAt: updatedAt,
    updatedAt,
    message: `${id}:${index}:${body}`,
  }));
  const projection: OrchestrationV2ThreadProjection = {
    ...THREAD,
    thread: { ...THREAD.thread, id: threadId, title: `Thread ${id}`, updatedAt },
    turnItems,
    visibleTurnItems: turnItems.map((item, position) => ({
      position,
      visibility: "local" as const,
      sourceThreadId: threadId,
      sourceItemId: item.id,
      item,
    })),
    updatedAt,
  };
  return {
    snapshotSequence: opts?.sequence ?? 10,
    projection,
    ...(opts?.historyCursor === undefined ? {} : { historyCursor: opts.historyCursor }),
    ...(opts?.hasMoreHistory === undefined ? {} : { hasMoreHistory: opts.hasMoreHistory }),
  };
}

describe("bounded LRU, resume cache seeding, prefetch, and expanded persistence", () => {
  it.effect("evicts oldest idle entries by count while never evicting actively owned threads", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({ maxRetainedThreads: 2 });
      const activeId = ThreadId.make("thread-active");
      const idleA = ThreadId.make("thread-idle-a");
      const idleB = ThreadId.make("thread-idle-b");
      const idleC = ThreadId.make("thread-idle-c");

      // Mount activeId so it holds an active owner.
      const activeAtom = h.details.stateAtom({
        environmentId: TARGET.environmentId,
        threadId: activeId,
      });
      const unmountActive = h.registry.mount(activeAtom);
      const sub = yield* Queue.take(h.subscriptions);
      yield* Queue.offer(sub.events, { kind: "synchronized" });
      yield* observeState(h.registry, activeAtom, (state) => state.status === "live");

      expect(
        h.rawAtoms.seedThreadResumeCache(
          h.registry,
          TARGET.environmentId,
          idleA,
          makeSnapshot("thread-idle-a"),
        ),
      ).toBe(true);
      expect(
        h.rawAtoms.seedThreadResumeCache(
          h.registry,
          TARGET.environmentId,
          idleB,
          makeSnapshot("thread-idle-b"),
        ),
      ).toBe(true);

      // activeId + idleB stay; idleA (oldest idle) was evicted, while owned activeId is protected.
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, activeId)).toBe(
        true,
      );
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, idleA)).toBe(false);
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, idleB)).toBe(true);

      // Seeding idleC evicts idleB while activeId stays protected.
      expect(
        h.rawAtoms.seedThreadResumeCache(
          h.registry,
          TARGET.environmentId,
          idleC,
          makeSnapshot("thread-idle-c"),
        ),
      ).toBe(true);
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, activeId)).toBe(
        true,
      );
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, idleB)).toBe(false);
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, idleC)).toBe(true);
      expect(h.counts().opened).toBe(1);

      unmountActive();
      yield* Deferred.await(sub.closed);
    }),
  );

  it.effect("evicts oldest idle entries when estimated bytes exceed cap", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness({ maxRetainedThreads: 20, maxRetainedEstimatedBytes: 12_000 });
      const firstId = ThreadId.make("byte-1");
      const secondId = ThreadId.make("byte-2");
      const thirdId = ThreadId.make("byte-3");

      // Each snapshot is ~7-8 KiB estimated (2048 base + 2500 UTF-16 chars * 2 = 5000+).
      h.rawAtoms.seedThreadResumeCache(
        h.registry,
        TARGET.environmentId,
        firstId,
        makeSnapshot("byte-1", { textLength: 2_500 }),
      );
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, firstId)).toBe(
        true,
      );

      h.rawAtoms.seedThreadResumeCache(
        h.registry,
        TARGET.environmentId,
        secondId,
        makeSnapshot("byte-2", { textLength: 2_500 }),
      );
      // Total > 12_000 bytes, so firstId is evicted.
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, firstId)).toBe(
        false,
      );
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, secondId)).toBe(
        true,
      );

      h.rawAtoms.seedThreadResumeCache(
        h.registry,
        TARGET.environmentId,
        thirdId,
        makeSnapshot("byte-3", { textLength: 2_500 }),
      );
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, secondId)).toBe(
        false,
      );
      expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, thirdId)).toBe(
        true,
      );
    }),
  );

  it.effect("seedThreadResumeCache ignores stale snapshots and never opens a socket", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness();
      const seededId = ThreadId.make("seeded-thread");
      const fresh = makeSnapshot("seeded-thread", {
        sequence: 25,
        updatedAt: "2026-06-20T01:00:00.000Z",
      });
      const stale = makeSnapshot("seeded-thread", {
        sequence: 20,
        updatedAt: "2026-06-20T00:30:00.000Z",
      });

      expect(
        h.rawAtoms.seedThreadResumeCache(h.registry, TARGET.environmentId, seededId, fresh),
      ).toBe(true);
      expect(
        h.rawAtoms.seedThreadResumeCache(h.registry, TARGET.environmentId, seededId, stale),
      ).toBe(false);
      expect(h.rawAtoms.getWarmThreadUpdatedAt(h.registry, TARGET.environmentId, seededId)).toBe(
        "2026-06-20T01:00:00.000Z",
      );
      expect(h.counts()).toEqual({ httpLoads: 0, diskLoads: 0, opened: 0, active: 0 });

      // Mounting the seeded thread emits cached data immediately and resumes via afterSequence.
      const atom = h.details.stateAtom({ environmentId: TARGET.environmentId, threadId: seededId });
      const unmount = h.registry.mount(atom);
      expect(Option.getOrThrow(h.registry.get(atom).data).thread.title).toBe(
        "Thread seeded-thread",
      );
      const sub = yield* Queue.take(h.subscriptions);
      expect(sub.afterSequence).toBe(25);
      expect(h.counts().diskLoads).toBe(0);

      // While owned, seedThreadResumeCache refuses to overwrite.
      const newerWhileOwned = makeSnapshot("seeded-thread", {
        sequence: 30,
        updatedAt: "2026-06-20T02:00:00.000Z",
      });
      expect(
        h.rawAtoms.seedThreadResumeCache(
          h.registry,
          TARGET.environmentId,
          seededId,
          newerWhileOwned,
        ),
      ).toBe(false);

      unmount();
      yield* Deferred.await(sub.closed);
    }),
  );

  it.effect(
    "prefetchThreadSnapshot warms from SQLite with zero network when fresh and falls back to HTTP when stale or missing",
    () =>
      Effect.gen(function* () {
        const cachedId = ThreadId.make("prefetch-cached");
        const staleId = ThreadId.make("prefetch-stale");
        const cachedSnap = makeSnapshot("prefetch-cached", {
          sequence: 15,
          updatedAt: "2026-06-20T02:00:00.000Z",
        });
        const staleDiskSnap = makeSnapshot("prefetch-stale", {
          sequence: 10,
          updatedAt: "2026-06-20T01:00:00.000Z",
        });
        const freshHttpSnap = makeSnapshot("prefetch-stale", {
          sequence: 18,
          updatedAt: "2026-06-20T03:00:00.000Z",
          historyCursor: "cursor-18",
          hasMoreHistory: true,
        });
        const h = yield* makeHarness({
          connectionPhase: "connected",
          cachedSnapshots: new Map([
            [cachedId, cachedSnap],
            [staleId, staleDiskSnap],
          ]),
          httpSnapshots: new Map([[staleId, freshHttpSnap]]),
        });

        // Stage 1: Disk-to-RAM hit with 0 HTTP requests and 0 WS subscriptions.
        const stage1 = yield* Effect.promise(() =>
          h.rawAtoms.prefetchThreadSnapshot(h.registry, TARGET.environmentId, cachedId, {
            expectedUpdatedAt: "2026-06-20T02:00:00.000Z",
          }),
        );
        expect(stage1).toEqual({ _tag: "warmed-from-cache" });
        expect(h.rawAtoms.hasWarmThreadSnapshot(h.registry, TARGET.environmentId, cachedId)).toBe(
          true,
        );
        expect(h.counts()).toEqual({ httpLoads: 0, diskLoads: 1, opened: 0, active: 0 });

        // Repeat call hits RAM in O(1) without touching SQLite or HTTP.
        const repeat = yield* Effect.promise(() =>
          h.rawAtoms.prefetchThreadSnapshot(h.registry, TARGET.environmentId, cachedId, {
            expectedUpdatedAt: "2026-06-20T02:00:00.000Z",
          }),
        );
        expect(repeat).toEqual({ _tag: "already-warm" });
        expect(h.counts()).toEqual({ httpLoads: 0, diskLoads: 1, opened: 0, active: 0 });

        // Stage 2: Stale SQLite snapshot fetches bounded HTTP snapshot, seeds RAM, and persists to SQLite.
        const stage2 = yield* Effect.promise(() =>
          h.rawAtoms.prefetchThreadSnapshot(h.registry, TARGET.environmentId, staleId, {
            expectedUpdatedAt: "2026-06-20T03:00:00.000Z",
          }),
        );
        expect(stage2).toEqual({ _tag: "prefetched" });
        expect(h.rawAtoms.getWarmThreadUpdatedAt(h.registry, TARGET.environmentId, staleId)).toBe(
          "2026-06-20T03:00:00.000Z",
        );
        expect(h.savedSnapshots.at(-1)?.snapshotSequence).toBe(18);
        expect(h.counts().httpLoads).toBe(1);
        expect(h.counts().opened).toBe(0);

        // When offline, Stage 2 network fetch is skipped.
        const missingId = ThreadId.make("prefetch-offline");
        yield* h.setNetworkStatus("offline");
        const offlineResult = yield* Effect.promise(() =>
          h.rawAtoms.prefetchThreadSnapshot(h.registry, TARGET.environmentId, missingId, {
            expectedUpdatedAt: "2026-06-20T03:00:00.000Z",
          }),
        );
        expect(offlineResult).toEqual({ _tag: "skipped" });
        expect(h.counts().httpLoads).toBe(1);
      }),
  );

  it.effect(
    "persists a bounded tail snapshot for expanded threads without mutating live in-memory history",
    () =>
      Effect.gen(function* () {
        const baseSnapshot = makeSnapshot(THREAD_ID, {
          sequence: 12,
          itemCount: 5,
          ordinalOffset: 100,
          historyCursor: "older-cursor-1",
          hasMoreHistory: true,
        });
        const h = yield* makeHarness({ snapshot: baseSnapshot });
        const unmount = h.registry.mount(h.stateAtom);
        const sub = yield* Queue.take(h.subscriptions);
        yield* Queue.offer(sub.events, { kind: "synchronized" });
        yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");

        // Expand history by loading 80 older items so total exceeds the 75-item bounded tail.
        const loading = yield* h.loadEarlier().pipe(Effect.forkScoped);
        const olderRequest = yield* Queue.take(h.olderLoads);
        const olderItems = Array.from({ length: 80 }, (_, index) => {
          const item = {
            id: TurnItemId.make(`older-item-${index}`),
            type: "system_notice" as const,
            threadId: THREAD_ID,
            runId: null,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: index,
            status: "completed" as const,
            title: null,
            startedAt: THREAD.thread.createdAt,
            completedAt: THREAD.thread.createdAt,
            updatedAt: THREAD.thread.createdAt,
            message: `Older ${index}`,
          };
          return {
            position: index,
            visibility: "local" as const,
            sourceThreadId: THREAD_ID,
            sourceItemId: item.id,
            item,
          };
        });
        yield* Deferred.succeed(olderRequest.response, {
          snapshotSequence: 12,
          items: olderItems,
          nextCursor: null,
          hasMoreHistory: false,
        });
        expect(yield* Fiber.join(loading)).toEqual({ _tag: "loaded" });

        // Live state holds all 85 rows and history.expanded === true.
        const expandedState = h.registry.get(h.stateAtom);
        expect(expandedState.history.expanded).toBe(true);
        expect(Option.getOrThrow(expandedState.data).visibleTurnItems).toHaveLength(85);

        // A subsequent update on the expanded thread persists on unmount with a bounded tail.
        yield* Queue.offer(sub.events, {
          kind: "event",
          sequence: 13,
          event: {
            id: EventId.make("expanded-title-update"),
            type: "thread.metadata-updated",
            threadId: THREAD_ID,
            occurredAt: THREAD.thread.updatedAt,
            payload: { ...THREAD.thread, id: THREAD_ID, title: "Updated After Expand" },
          },
        });
        yield* observeState(
          h.registry,
          h.stateAtom,
          (state) => Option.getOrNull(state.data)?.thread.title === "Updated After Expand",
        );

        unmount();
        yield* Deferred.await(sub.closed);

        const persisted = yield* Queue.take(h.savedQueue);
        expect(persisted.snapshotSequence).toBe(13);
        expect(persisted.projection.thread.title).toBe("Updated After Expand");
        expect(persisted.hasMoreHistory).toBe(true);
        expect(persisted.historyCursor).toBe("older-cursor-1");
        expect(persisted.projection.visibleTurnItems).toHaveLength(5);

        // Live retained resume snapshot was NOT mutated by persistence trimming.
        const remount = h.registry.mount(h.stateAtom);
        expect(Option.getOrThrow(h.registry.get(h.stateAtom).data).visibleTurnItems).toHaveLength(
          85,
        );
        const sub2 = yield* Queue.take(h.subscriptions);
        remount();
        yield* Deferred.await(sub2.closed);
      }),
  );

  it.effect(
    "trims an expanded thread past the tail cap to the bounded tail window with a valid cursor",
    () =>
      Effect.gen(function* () {
        const baseSnapshot = makeSnapshot(THREAD_ID, {
          sequence: 20,
          itemCount: 80,
          ordinalOffset: 100,
          historyCursor: "older-cursor-wide",
          hasMoreHistory: true,
        });
        const h = yield* makeHarness({ snapshot: baseSnapshot });
        const unmount = h.registry.mount(h.stateAtom);
        const sub = yield* Queue.take(h.subscriptions);
        yield* Queue.offer(sub.events, { kind: "synchronized" });
        yield* observeState(h.registry, h.stateAtom, (state) => state.status === "live");

        const loading = yield* h.loadEarlier().pipe(Effect.forkScoped);
        const olderRequest = yield* Queue.take(h.olderLoads);
        const olderItem = {
          id: TurnItemId.make("older-item-0"),
          type: "system_notice" as const,
          threadId: THREAD_ID,
          runId: null,
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 0,
          status: "completed" as const,
          title: null,
          startedAt: THREAD.thread.createdAt,
          completedAt: THREAD.thread.createdAt,
          updatedAt: THREAD.thread.createdAt,
          message: "Older 0",
        };
        yield* Deferred.succeed(olderRequest.response, {
          snapshotSequence: 20,
          items: [
            {
              position: 0,
              visibility: "local" as const,
              sourceThreadId: THREAD_ID,
              sourceItemId: olderItem.id,
              item: olderItem,
            },
          ],
          nextCursor: null,
          hasMoreHistory: false,
        });
        expect(yield* Fiber.join(loading)).toEqual({ _tag: "loaded" });
        expect(Option.getOrThrow(h.registry.get(h.stateAtom).data).visibleTurnItems).toHaveLength(
          81,
        );

        unmount();
        yield* Deferred.await(sub.closed);

        const persisted = yield* Queue.take(h.savedQueue);
        expect(persisted.hasMoreHistory).toBe(true);
        expect(persisted.historyCursor).not.toBeNull();
        expect(persisted.historyCursor).not.toBe("older-cursor-wide");
        expect(persisted.projection.visibleTurnItems).toHaveLength(75);
        expect(persisted.projection.visibleTurnItems[0]!.sourceItemId).toBe(
          TurnItemId.make(`${THREAD_ID}-item-5`),
        );
      }),
  );
});
