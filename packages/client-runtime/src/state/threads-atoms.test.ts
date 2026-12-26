import { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ThreadDetailSnapshot,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadStreamItem,
} from "@t3tools/contracts/orchestrationV2";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { ConnectionCatalogEntry } from "../connection/catalog.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type NetworkStatus,
  type PreparedConnection,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import * as Persistence from "../platform/persistence.ts";
import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type { RpcSession } from "../rpc/session.ts";
import * as EnvironmentThreads from "./environmentThreads.ts";
import { v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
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
          if (input.afterSequence === undefined && options?.socketSnapshot !== false) {
            const initial = options?.httpSnapshots?.get(input.threadId) ?? snapshot;
            yield* Queue.offer(events, { kind: "snapshot", ...initial });
          }
          return Stream.fromQueue(events);
        }),
      ),
  } as unknown as WsRpcProtocolClient;
  const session = {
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
  } as unknown as RpcSession;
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
  const run: EnvironmentRegistry.EnvironmentRegistry["Service"]["run"] = (_environmentId, effect) =>
    Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
  const runStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["runStream"] = (
    _environmentId,
    stream,
  ) => Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
  const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
    _environmentId,
    stream,
  ) => Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
  const environmentRegistry = EnvironmentRegistry.EnvironmentRegistry.of({
    entries: yield* SubscriptionRef.make<ReadonlyMap<EnvironmentId, ConnectionCatalogEntry>>(
      new Map(),
    ),
    networkStatus: networkStatusRef,
    start: Effect.void,
    state: () => SubscriptionRef.get(supervisor.state),
    stateChanges: () => SubscriptionRef.changes(supervisor.state),
    run,
    runStream,
    followStream,
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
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
  const baseLayer = Layer.mergeAll(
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
        saveThreadIfNewer: (_environmentId, saved, wanted) =>
          Effect.suspend(() => {
            if (!wanted()) return Effect.succeed(false);
            const existing = cachedByThreadId.get(saved.projection.thread.id);
            if (existing !== undefined && existing.snapshotSequence >= saved.snapshotSequence) {
              return Effect.succeed(false);
            }
            cachedByThreadId.set(saved.projection.thread.id, saved);
            savedSnapshots.push(saved);
            return Queue.offer(savedQueue, saved).pipe(Effect.as(true));
          }),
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
  );
  const runtime = Atom.runtime(EnvironmentThreads.layer.pipe(Layer.provideMerge(baseLayer)));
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

describe("bounded LRU, resume cache seeding, and background prefetch", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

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

      // Mounting the seeded thread emits cached data immediately without waiting for the socket.
      const atom = h.details.stateAtom({ environmentId: TARGET.environmentId, threadId: seededId });
      const unmount = h.registry.mount(atom);
      expect(Option.getOrThrow(h.registry.get(atom).data).thread.title).toBe(
        "Thread seeded-thread",
      );
      const sub = yield* Queue.take(h.subscriptions);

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

        // Opening the prefetched thread paints from RAM immediately and resumes via afterSequence.
        const staleAtom = h.details.stateAtom({
          environmentId: TARGET.environmentId,
          threadId: staleId,
        });
        const unmountStale = h.registry.mount(staleAtom);
        expect(Option.getOrThrow(h.registry.get(staleAtom).data).thread.title).toBe(
          "Thread prefetch-stale",
        );
        const staleSub = yield* Queue.take(h.subscriptions);
        expect(staleSub.afterSequence).toBe(18);
        unmountStale();
        yield* Deferred.await(staleSub.closed);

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
});
