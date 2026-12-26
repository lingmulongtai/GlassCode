import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type * as RpcSession from "../rpc/session.ts";
import { BearerConnectionProfile, type ConnectionCatalogEntry } from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  BearerConnectionTarget,
  type ConnectionAttemptError,
  type ConnectionTarget,
  ConnectionTransientError,
  type NetworkStatus,
  type PreparedConnection,
  RelayConnectionTarget,
  type SupervisorConnectionState,
} from "./model.ts";
import { connectionRouteId } from "./routes.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as ConnectionWakeups from "./wakeups.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");
const TEST_RPC_CLIENT = {} as WsRpcProtocolClient;

const LAN_TARGET = new BearerConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "Test environment",
  connectionId: "bearer:lan",
});

const LAN_ENTRY: ConnectionCatalogEntry = {
  target: LAN_TARGET,
  profile: Option.some(
    new BearerConnectionProfile({
      connectionId: LAN_TARGET.connectionId,
      environmentId: ENVIRONMENT_ID,
      label: LAN_TARGET.label,
      httpBaseUrl: "http://192.168.1.10:3773/",
      wsBaseUrl: "ws://192.168.1.10:3773/",
    }),
  ),
  enabled: true,
};

const PROBE_CAPABLE_CONFIG = {
  environment: { capabilities: { connectionProbe: true } },
} as ServerConfig;

function preparedFor(target: ConnectionTarget): PreparedConnection {
  return {
    environmentId: target.environmentId,
    label: target.label,
    httpBaseUrl: "http://192.168.1.10:3773",
    socketUrl: "ws://192.168.1.10:3773/ws",
    httpAuthorization: null,
    target,
  };
}

function awaitState(
  state: SubscriptionRef.SubscriptionRef<SupervisorConnectionState>,
  predicate: (value: SupervisorConnectionState) => boolean,
) {
  return SubscriptionRef.changes(state).pipe(
    Stream.filter(predicate),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
}

const makeHarness = Effect.fn("TestSupervisorIdleWatchdog.make")(function* (options: {
  readonly probe: (attempt: number) => Effect.Effect<void, ConnectionAttemptError>;
  readonly inboundFrames: Effect.Effect<number>;
  readonly awaitingReply: (attempt: number) => Effect.Effect<boolean>;
  readonly waitForAwaitingReply?: (attempt: number) => Effect.Effect<void>;
  readonly awaitRequest?: (attempt: number) => Effect.Effect<void>;
  readonly checkHost: () => Effect.Effect<ConnectionDriver.RouteCheck>;
}) {
  const networkStatus = yield* SubscriptionRef.make<NetworkStatus>("online");
  const sessionCount = yield* Ref.make(0);

  const connect = Effect.fn("TestConnectionDriver.connect")(function* (
    entry: ConnectionCatalogEntry,
    reportProgress: (progress: ConnectionDriver.ConnectionDriverProgress) => Effect.Effect<void>,
  ) {
    yield* reportProgress({ stage: "preparing" });
    const prepared = preparedFor(entry.target);
    yield* reportProgress({ stage: "opening", prepared });

    const attempt = yield* Ref.updateAndGet(sessionCount, (count) => count + 1);
    const closed = yield* Deferred.make<never, ConnectionAttemptError>();
    const session: RpcSession.RpcSession = {
      client: TEST_RPC_CLIENT,
      initialConfig: Effect.succeed(PROBE_CAPABLE_CONFIG),
      subscribeServerConfig: () =>
        Stream.make({
          version: 1 as const,
          type: "snapshot" as const,
          config: PROBE_CAPABLE_CONFIG,
        }),
      ready: Effect.void,
      probe: options.probe(attempt),
      inboundFrames: options.inboundFrames,
      awaitingReply: options.awaitingReply(attempt),
      ...(options.awaitRequest ? { awaitRequest: options.awaitRequest(attempt) } : {}),
      ...(options.waitForAwaitingReply
        ? { waitForAwaitingReply: options.waitForAwaitingReply(attempt) }
        : {}),
      closed: Deferred.await(closed),
    };

    yield* reportProgress({ stage: "synchronizing", prepared, session });
    return {
      prepared,
      session,
      refusedRouteIds: [],
    } satisfies ConnectionDriver.EnvironmentConnectionLease;
  });

  const dependencies = Layer.mergeAll(
    Layer.succeed(Random.Random, {
      nextDoubleUnsafe: () => 1 - Number.EPSILON,
      nextIntUnsafe: () => 0,
    }),
    Layer.succeed(
      Connectivity.Connectivity,
      Connectivity.Connectivity.of({
        status: SubscriptionRef.get(networkStatus),
        changes: SubscriptionRef.changes(networkStatus),
      }),
    ),
    Layer.succeed(
      ConnectionWakeups.ConnectionWakeups,
      ConnectionWakeups.ConnectionWakeups.of({
        changes: Stream.empty,
      }),
    ),
    Layer.succeed(
      ConnectionDriver.ConnectionDriver,
      ConnectionDriver.ConnectionDriver.of({
        connect,
        preflight: () => Effect.succeed("unchecked"),
        checkHost: () => options.checkHost(),
      }),
    ),
  );

  return { sessionCount, dependencies };
});

describe("EnvironmentSupervisor idle request watchdog", () => {
  it.effect.each(["awaitRequest", "waitForAwaitingReply"] as const)(
    "does not poll inboundFrames while idle when %s is provided, then detects unanswered requests on signal",
    (signalField) =>
      Effect.gen(function* () {
        const frameReads = yield* Ref.make(0);
        const awaitingRef = yield* Ref.make(false);
        const awaitingSignal = yield* Deferred.make<void>();
        const hostChecks = yield* Ref.make(0);
        const signalOption = (attempt: number) =>
          attempt === 1 ? Deferred.await(awaitingSignal) : Effect.never;
        const harness = yield* makeHarness({
          probe: (attempt) => (attempt === 1 ? Effect.never : Effect.void),
          inboundFrames: Ref.updateAndGet(frameReads, (count) => count + 1).pipe(Effect.as(0)),
          awaitingReply: (attempt) =>
            attempt === 1 ? Ref.get(awaitingRef) : Effect.succeed(false),
          ...(signalField === "awaitRequest"
            ? { awaitRequest: signalOption }
            : { waitForAwaitingReply: signalOption }),
          checkHost: () =>
            Ref.update(hostChecks, (count) => count + 1).pipe(Effect.as("answered" as const)),
        });
        const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(harness.dependencies));

        yield* awaitState(supervisor.state, (state) => state.phase === "connected");
        // Advance 30 seconds on an idle socket: zero polling reads of inboundFrames.
        yield* TestClock.adjust("30 seconds");
        expect(yield* Ref.get(frameReads)).toBe(0);
        expect(yield* Ref.get(harness.sessionCount)).toBe(1);

        // Once a request goes out and stays unanswered across two checks, the silent socket is replaced.
        yield* Ref.set(awaitingRef, true);
        yield* Deferred.succeed(awaitingSignal, undefined);
        yield* TestClock.adjust("3 seconds");

        expect(yield* Ref.get(hostChecks)).toBeGreaterThanOrEqual(1);
        expect(yield* Ref.get(harness.sessionCount)).toBe(2);
      }).pipe(Effect.provide(TestClock.layer())),
  );
});

const TAILNET_TARGET = new BearerConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "Test environment",
  connectionId: "bearer:tailnet",
});

const RELAY_TARGET = new RelayConnectionTarget({
  environmentId: ENVIRONMENT_ID,
  label: "Test environment",
});

const MULTI_ROUTE_LAN_RELAY_ENTRY: ConnectionCatalogEntry = {
  ...LAN_ENTRY,
  alternateRoutes: [{ target: RELAY_TARGET, profile: Option.none() }],
};

const MULTI_ROUTE_LAN_TAILNET_ENTRY: ConnectionCatalogEntry = {
  ...LAN_ENTRY,
  alternateRoutes: [
    {
      target: TAILNET_TARGET,
      profile: Option.some(
        new BearerConnectionProfile({
          connectionId: TAILNET_TARGET.connectionId,
          environmentId: ENVIRONMENT_ID,
          label: TAILNET_TARGET.label,
          httpBaseUrl: "http://100.101.102.10:3773/",
          wsBaseUrl: "ws://100.101.102.10:3773/",
          network: "tailscale",
        }),
      ),
    },
  ],
};

function makeLiveSession(options?: {
  readonly probe?: Effect.Effect<void, ConnectionAttemptError>;
}): Effect.Effect<RpcSession.RpcSession> {
  return Effect.gen(function* () {
    const closed = yield* Deferred.make<never, ConnectionAttemptError>();
    return {
      client: TEST_RPC_CLIENT,
      initialConfig: Effect.succeed(PROBE_CAPABLE_CONFIG),
      subscribeServerConfig: () =>
        Stream.make({
          version: 1 as const,
          type: "snapshot" as const,
          config: PROBE_CAPABLE_CONFIG,
        }),
      ready: Effect.void,
      probe: options?.probe ?? Effect.void,
      inboundFrames: Effect.succeed(0),
      awaitingReply: Effect.succeed(false),
      closed: Deferred.await(closed),
    };
  });
}

describe("EnvironmentSupervisor connection recovery optimizations", () => {
  it.effect("interrupts hung setup on network-changed and retries immediately at 0ms", () =>
    Effect.gen(function* () {
      const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
      const connectCalls = yield* Ref.make(0);
      const firstAttemptStarted = yield* Deferred.make<void>();
      const dependencies = Layer.mergeAll(
        Layer.succeed(Random.Random, {
          nextDoubleUnsafe: () => 1 - Number.EPSILON,
          nextIntUnsafe: () => 0,
        }),
        Layer.succeed(
          Connectivity.Connectivity,
          Connectivity.Connectivity.of({
            status: Effect.succeed("online"),
            changes: Stream.empty,
          }),
        ),
        Layer.succeed(
          ConnectionWakeups.ConnectionWakeups,
          ConnectionWakeups.ConnectionWakeups.of({
            changes: Stream.fromQueue(wakeups),
          }),
        ),
        Layer.succeed(
          ConnectionDriver.ConnectionDriver,
          ConnectionDriver.ConnectionDriver.of({
            connect: Effect.fn("TestDriver.connect")(function* (entry, reportProgress) {
              const call = yield* Ref.updateAndGet(connectCalls, (count) => count + 1);
              yield* reportProgress({ stage: "preparing" });
              if (call === 1) {
                yield* Deferred.succeed(firstAttemptStarted, undefined);
                return yield* Effect.never;
              }
              const prepared = preparedFor(entry.target);
              const session = yield* makeLiveSession();
              yield* reportProgress({ stage: "opening", prepared });
              yield* reportProgress({ stage: "synchronizing", prepared, session });
              return { prepared, session, refusedRouteIds: [] };
            }),
            preflight: () => Effect.succeed("unchecked"),
            checkHost: () => Effect.succeed("answered"),
          }),
        ),
      );

      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(dependencies));

      yield* Deferred.await(firstAttemptStarted);
      yield* Queue.offer(wakeups, "network-changed");
      // Must connect immediately without waiting out the 15s setup timeout or 1-2s backoff.
      yield* TestClock.adjust("50 millis");
      const current = yield* SubscriptionRef.get(supervisor.state);
      expect(current.phase).toBe("connected");
      expect(yield* Ref.get(connectCalls)).toBe(2);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "keeps in-flight direct LAN setup alive on credentials-changed while still aborting relay setup",
    () =>
      Effect.gen(function* () {
        const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
        const lanConnectCalls = yield* Ref.make(0);
        const lanOpening = yield* Deferred.make<void>();
        const makeDeps = (connect: ConnectionDriver.ConnectionDriver["Service"]["connect"]) =>
          Layer.mergeAll(
            Layer.succeed(Random.Random, {
              nextDoubleUnsafe: () => 0.5,
              nextIntUnsafe: () => 0,
            }),
            Layer.succeed(
              Connectivity.Connectivity,
              Connectivity.Connectivity.of({
                status: Effect.succeed("online"),
                changes: Stream.empty,
              }),
            ),
            Layer.succeed(
              ConnectionWakeups.ConnectionWakeups,
              ConnectionWakeups.ConnectionWakeups.of({
                changes: Stream.fromQueue(wakeups),
              }),
            ),
            Layer.succeed(
              ConnectionDriver.ConnectionDriver,
              ConnectionDriver.ConnectionDriver.of({
                connect,
                preflight: () => Effect.succeed("unchecked"),
                checkHost: () => Effect.succeed("answered"),
              }),
            ),
          );

        const directDeps = makeDeps(
          Effect.fn("TestDriver.connectDirect")(function* (entry, reportProgress) {
            yield* Ref.update(lanConnectCalls, (count) => count + 1);
            const route = { target: entry.target, profile: entry.profile };
            yield* reportProgress({ stage: "preparing", route });
            const prepared = preparedFor(LAN_TARGET);
            yield* reportProgress({ stage: "opening", prepared });
            yield* Deferred.succeed(lanOpening, undefined);
            yield* Effect.sleep("200 millis");
            const session = yield* makeLiveSession();
            yield* reportProgress({ stage: "synchronizing", prepared, session });
            return { prepared, session, refusedRouteIds: [] };
          }),
        );

        const directSupervisor = yield* EnvironmentSupervisor.make(MULTI_ROUTE_LAN_RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(directDeps));

        yield* Deferred.await(lanOpening);
        yield* Queue.offer(wakeups, "credentials-changed");
        yield* TestClock.adjust("250 millis");
        expect((yield* SubscriptionRef.get(directSupervisor.state)).phase).toBe("connected");
        expect(yield* Ref.get(lanConnectCalls)).toBe(1);

        // When the in-flight attempt is preparing Relay, credentials-changed still aborts it.
        const relayWakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
        const relayConnectCalls = yield* Ref.make(0);
        const relayPreparing = yield* Deferred.make<void>();
        const relayDeps = Layer.mergeAll(
          Layer.succeed(Random.Random, {
            nextDoubleUnsafe: () => 0.5,
            nextIntUnsafe: () => 0,
          }),
          Layer.succeed(
            Connectivity.Connectivity,
            Connectivity.Connectivity.of({
              status: Effect.succeed("online"),
              changes: Stream.empty,
            }),
          ),
          Layer.succeed(
            ConnectionWakeups.ConnectionWakeups,
            ConnectionWakeups.ConnectionWakeups.of({
              changes: Stream.fromQueue(relayWakeups),
            }),
          ),
          Layer.succeed(
            ConnectionDriver.ConnectionDriver,
            ConnectionDriver.ConnectionDriver.of({
              connect: Effect.fn("TestDriver.connectRelay")(function* (_entry, reportProgress) {
                const call = yield* Ref.updateAndGet(relayConnectCalls, (count) => count + 1);
                yield* reportProgress({
                  stage: "preparing",
                  route: { target: RELAY_TARGET, profile: Option.none() },
                });
                if (call === 1) {
                  yield* Deferred.succeed(relayPreparing, undefined);
                  return yield* Effect.never;
                }
                const prepared: PreparedConnection = {
                  ...preparedFor(RELAY_TARGET),
                  httpBaseUrl: "https://relay.example.test",
                  socketUrl: "wss://relay.example.test/ws",
                };
                const session = yield* makeLiveSession();
                yield* reportProgress({ stage: "opening", prepared });
                yield* reportProgress({ stage: "synchronizing", prepared, session });
                return { prepared, session, refusedRouteIds: [] };
              }),
              preflight: () => Effect.succeed("unchecked"),
              checkHost: () => Effect.succeed("answered"),
            }),
          ),
        );

        const relaySupervisor = yield* EnvironmentSupervisor.make(MULTI_ROUTE_LAN_RELAY_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(relayDeps));

        yield* Deferred.await(relayPreparing);
        yield* Queue.offer(relayWakeups, "credentials-changed");
        yield* TestClock.adjust("50 millis");
        expect((yield* SubscriptionRef.get(relaySupervisor.state)).phase).toBe("connected");
        expect(yield* Ref.get(relayConnectCalls)).toBe(2);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "arms speculative replacement on network-changed and deprioritizes silent old route",
    () =>
      Effect.gen(function* () {
        const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
        const observedCooldowns = yield* Ref.make<Array<ReadonlySet<string> | undefined>>([]);
        const connectCalls = yield* Ref.make(0);
        const dependencies = Layer.mergeAll(
          Layer.succeed(Random.Random, {
            nextDoubleUnsafe: () => 0.5,
            nextIntUnsafe: () => 0,
          }),
          Layer.succeed(
            Connectivity.Connectivity,
            Connectivity.Connectivity.of({
              status: Effect.succeed("online"),
              changes: Stream.empty,
            }),
          ),
          Layer.succeed(
            ConnectionWakeups.ConnectionWakeups,
            ConnectionWakeups.ConnectionWakeups.of({
              changes: Stream.fromQueue(wakeups),
            }),
          ),
          Layer.succeed(
            ConnectionDriver.ConnectionDriver,
            ConnectionDriver.ConnectionDriver.of({
              connect: Effect.fn("TestDriver.connect")(function* (_entry, reportProgress, options) {
                const call = yield* Ref.updateAndGet(connectCalls, (count) => count + 1);
                yield* Ref.update(observedCooldowns, (list) => [
                  ...list,
                  options?.cooledDownRouteIds,
                ]);
                yield* reportProgress({ stage: "preparing" });
                const prepared: PreparedConnection =
                  call === 1
                    ? preparedFor(LAN_TARGET)
                    : {
                        ...preparedFor(TAILNET_TARGET),
                        httpBaseUrl: "http://100.101.102.10:3773",
                        socketUrl: "ws://100.101.102.10:3773/ws",
                      };
                const session = yield* makeLiveSession({
                  probe: call === 1 ? Effect.never : Effect.void,
                });
                yield* reportProgress({ stage: "opening", prepared });
                yield* reportProgress({ stage: "synchronizing", prepared, session });
                return { prepared, session, refusedRouteIds: [] };
              }),
              preflight: () => Effect.succeed("silent"),
              checkHost: () => Effect.never,
            }),
          ),
        );

        const supervisor = yield* EnvironmentSupervisor.make(MULTI_ROUTE_LAN_TAILNET_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(dependencies));

        yield* awaitState(supervisor.state, (s) => s.phase === "connected" && s.generation === 1);
        yield* Effect.yieldNow;
        yield* Queue.offer(wakeups, "network-changed");
        yield* Effect.yieldNow;
        // Must swap well before the 3s LAN probe timeout (150ms arm + 500ms multi-route check).
        for (let step = 0; step < 8; step += 1) {
          yield* TestClock.adjust("100 millis");
        }

        const current = yield* SubscriptionRef.get(supervisor.state);
        expect(current.phase).toBe("connected");
        expect(current.generation).toBe(2);
        const cooldowns = yield* Ref.get(observedCooldowns);
        expect(cooldowns[1]?.has(LAN_TARGET.connectionId)).toBe(true);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "keeps LAN preferred during multi-route replacement when old host answers within 500ms",
    () =>
      Effect.gen(function* () {
        const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
        const observedCooldowns = yield* Ref.make<Array<ReadonlySet<string> | undefined>>([]);
        const connectCalls = yield* Ref.make(0);
        const dependencies = Layer.mergeAll(
          Layer.succeed(Random.Random, {
            nextDoubleUnsafe: () => 0.5,
            nextIntUnsafe: () => 0,
          }),
          Layer.succeed(
            Connectivity.Connectivity,
            Connectivity.Connectivity.of({
              status: Effect.succeed("online"),
              changes: Stream.empty,
            }),
          ),
          Layer.succeed(
            ConnectionWakeups.ConnectionWakeups,
            ConnectionWakeups.ConnectionWakeups.of({
              changes: Stream.fromQueue(wakeups),
            }),
          ),
          Layer.succeed(
            ConnectionDriver.ConnectionDriver,
            ConnectionDriver.ConnectionDriver.of({
              connect: Effect.fn("TestDriver.connect")(function* (_entry, reportProgress, options) {
                const call = yield* Ref.updateAndGet(connectCalls, (count) => count + 1);
                yield* Ref.update(observedCooldowns, (list) => [
                  ...list,
                  options?.cooledDownRouteIds,
                ]);
                yield* reportProgress({ stage: "preparing" });
                const prepared = preparedFor(LAN_TARGET);
                const session = yield* makeLiveSession({
                  probe: call === 1 ? Effect.never : Effect.void,
                });
                yield* reportProgress({ stage: "opening", prepared });
                yield* reportProgress({ stage: "synchronizing", prepared, session });
                return { prepared, session, refusedRouteIds: [] };
              }),
              preflight: () => Effect.succeed("silent"),
              // Simulates a Wi-Fi wakeup answering after 350ms (within the 500ms check limit).
              checkHost: () => Effect.sleep("350 millis").pipe(Effect.as("answered" as const)),
            }),
          ),
        );

        const supervisor = yield* EnvironmentSupervisor.make(MULTI_ROUTE_LAN_TAILNET_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(dependencies));

        yield* awaitState(supervisor.state, (s) => s.phase === "connected" && s.generation === 1);
        yield* Effect.yieldNow;
        yield* Queue.offer(wakeups, "network-changed");
        yield* Effect.yieldNow;
        for (let step = 0; step < 7; step += 1) {
          yield* TestClock.adjust("100 millis");
        }

        const current = yield* SubscriptionRef.get(supervisor.state);
        expect(current.phase).toBe("connected");
        expect(current.generation).toBe(2);
        const cooldowns = yield* Ref.get(observedCooldowns);
        expect(cooldowns[1]?.has(LAN_TARGET.connectionId) ?? false).toBe(false);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "debounces burst network-changed wakeups during setup within 750ms and allows interrupt after cooldown",
    () =>
      Effect.gen(function* () {
        const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
        const connectCalls = yield* Ref.make(0);
        const firstAttemptStarted = yield* Deferred.make<void>();
        const secondAttemptStarted = yield* Deferred.make<void>();
        const dependencies = Layer.mergeAll(
          Layer.succeed(Random.Random, {
            nextDoubleUnsafe: () => 0.5,
            nextIntUnsafe: () => 0,
          }),
          Layer.succeed(
            Connectivity.Connectivity,
            Connectivity.Connectivity.of({
              status: Effect.succeed("online"),
              changes: Stream.empty,
            }),
          ),
          Layer.succeed(
            ConnectionWakeups.ConnectionWakeups,
            ConnectionWakeups.ConnectionWakeups.of({
              changes: Stream.fromQueue(wakeups),
            }),
          ),
          Layer.succeed(
            ConnectionDriver.ConnectionDriver,
            ConnectionDriver.ConnectionDriver.of({
              connect: Effect.fn("TestDriver.connect")(function* (entry, reportProgress) {
                const call = yield* Ref.updateAndGet(connectCalls, (count) => count + 1);
                yield* reportProgress({ stage: "preparing" });
                if (call === 1) {
                  yield* Deferred.succeed(firstAttemptStarted, undefined);
                  return yield* Effect.never;
                }
                if (call === 2) {
                  yield* Deferred.succeed(secondAttemptStarted, undefined);
                  return yield* Effect.never;
                }
                const prepared = preparedFor(entry.target);
                const session = yield* makeLiveSession();
                yield* reportProgress({ stage: "opening", prepared });
                yield* reportProgress({ stage: "synchronizing", prepared, session });
                return { prepared, session, refusedRouteIds: [] };
              }),
              preflight: () => Effect.succeed("unchecked"),
              checkHost: () => Effect.succeed("answered"),
            }),
          ),
        );

        const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(dependencies));

        yield* Deferred.await(firstAttemptStarted);
        yield* Queue.offer(wakeups, "network-changed");
        yield* Deferred.await(secondAttemptStarted);

        // Burst wakeups inside 750ms cooldown must not starve the active setup attempt.
        yield* TestClock.adjust("200 millis");
        yield* Queue.offer(wakeups, "network-changed");
        yield* TestClock.adjust("200 millis");
        yield* Queue.offer(wakeups, "network-changed");
        yield* TestClock.adjust("100 millis");
        expect(yield* Ref.get(connectCalls)).toBe(2);

        // Past the 750ms cooldown (total 800ms), another network-changed interrupts normally.
        yield* TestClock.adjust("300 millis");
        yield* Queue.offer(wakeups, "network-changed");
        yield* TestClock.adjust("50 millis");
        expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
        expect(yield* Ref.get(connectCalls)).toBe(3);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect(
    "retries immediately at 0ms when setup fails after a cooldown-suppressed network-changed",
    () =>
      Effect.gen(function* () {
        const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
        const connectCalls = yield* Ref.make(0);
        const firstAttemptStarted = yield* Deferred.make<void>();
        const secondAttemptStarted = yield* Deferred.make<void>();
        const failSecondAttempt = yield* Deferred.make<void>();
        const dependencies = Layer.mergeAll(
          Layer.succeed(Random.Random, {
            nextDoubleUnsafe: () => 1 - Number.EPSILON,
            nextIntUnsafe: () => 0,
          }),
          Layer.succeed(
            Connectivity.Connectivity,
            Connectivity.Connectivity.of({
              status: Effect.succeed("online"),
              changes: Stream.empty,
            }),
          ),
          Layer.succeed(
            ConnectionWakeups.ConnectionWakeups,
            ConnectionWakeups.ConnectionWakeups.of({
              changes: Stream.fromQueue(wakeups),
            }),
          ),
          Layer.succeed(
            ConnectionDriver.ConnectionDriver,
            ConnectionDriver.ConnectionDriver.of({
              connect: Effect.fn("TestDriver.connect")(function* (entry, reportProgress) {
                const call = yield* Ref.updateAndGet(connectCalls, (count) => count + 1);
                yield* reportProgress({ stage: "preparing" });
                if (call === 1) {
                  yield* Deferred.succeed(firstAttemptStarted, undefined);
                  return yield* Effect.never;
                }
                if (call === 2) {
                  yield* Deferred.succeed(secondAttemptStarted, undefined);
                  yield* Deferred.await(failSecondAttempt);
                  return yield* new ConnectionTransientError({
                    reason: "network",
                    detail: "stale interface",
                  });
                }
                const prepared = preparedFor(entry.target);
                const session = yield* makeLiveSession();
                yield* reportProgress({ stage: "opening", prepared });
                yield* reportProgress({ stage: "synchronizing", prepared, session });
                return { prepared, session, refusedRouteIds: [] };
              }),
              preflight: () => Effect.succeed("unchecked"),
              checkHost: () => Effect.succeed("answered"),
            }),
          ),
        );

        const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
          initiallyDesired: true,
        }).pipe(Effect.provide(dependencies));

        yield* Deferred.await(firstAttemptStarted);
        yield* Queue.offer(wakeups, "network-changed");
        yield* Deferred.await(secondAttemptStarted);

        yield* TestClock.adjust("100 millis");
        yield* Queue.offer(wakeups, "network-changed");
        yield* TestClock.adjust("100 millis");
        expect(yield* Ref.get(connectCalls)).toBe(2);

        // Failing after the suppressed wakeup must still trigger an immediate 0ms retry.
        yield* Deferred.succeed(failSecondAttempt, undefined);
        yield* TestClock.adjust("10 millis");
        expect((yield* SubscriptionRef.get(supervisor.state)).phase).toBe("connected");
        expect(yield* Ref.get(connectCalls)).toBe(3);
      }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("caps reconnect backoff delay at 60 seconds", () =>
    Effect.gen(function* () {
      const dependencies = Layer.mergeAll(
        Layer.succeed(Random.Random, {
          nextDoubleUnsafe: () => 1 - Number.EPSILON,
          nextIntUnsafe: () => 0,
        }),
        Layer.succeed(
          Connectivity.Connectivity,
          Connectivity.Connectivity.of({
            status: Effect.succeed("online"),
            changes: Stream.empty,
          }),
        ),
        Layer.succeed(
          ConnectionWakeups.ConnectionWakeups,
          ConnectionWakeups.ConnectionWakeups.of({
            changes: Stream.empty,
          }),
        ),
        Layer.succeed(
          ConnectionDriver.ConnectionDriver,
          ConnectionDriver.ConnectionDriver.of({
            connect: () =>
              Effect.fail(
                new ConnectionTransientError({
                  reason: "network",
                  detail: "host asleep",
                }),
              ),
            preflight: () => Effect.succeed("silent"),
            checkHost: () => Effect.succeed("silent"),
          }),
        ),
      );

      const supervisor = yield* EnvironmentSupervisor.make(LAN_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(dependencies));

      // Drive 7 failed attempts so exponential backoff reaches and holds the 60s cap.
      for (let expectedAttempt = 1; expectedAttempt <= 7; expectedAttempt += 1) {
        const backoff = yield* awaitState(
          supervisor.state,
          (s) => s.phase === "backoff" && s.attempt === expectedAttempt,
        );
        const now = yield* Clock.currentTimeMillis;
        const delayMs = (backoff.retryAt ?? now) - now;
        expect(delayMs).toBeLessThanOrEqual(60_000);
        if (expectedAttempt >= 6) {
          expect(delayMs).toBe(60_000);
        }
        if (expectedAttempt < 7) {
          yield* TestClock.adjust(`${delayMs} millis`);
        }
      }
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.effect("pauses periodic better-route preflight probes while backgrounded", () =>
    Effect.gen(function* () {
      const preflightCalls = yield* Ref.make(0);
      const dependencies = Layer.mergeAll(
        Layer.succeed(Random.Random, {
          nextDoubleUnsafe: () => 0.5,
          nextIntUnsafe: () => 0,
        }),
        Layer.succeed(
          Connectivity.Connectivity,
          Connectivity.Connectivity.of({
            status: Effect.succeed("online"),
            changes: Stream.empty,
          }),
        ),
        Layer.succeed(
          ConnectionWakeups.ConnectionWakeups,
          ConnectionWakeups.ConnectionWakeups.of({
            changes: Stream.empty,
          }),
        ),
        Layer.succeed(
          ConnectionDriver.ConnectionDriver,
          ConnectionDriver.ConnectionDriver.of({
            connect: Effect.fn("TestDriver.connectRelayFallback")(
              function* (_entry, reportProgress) {
                const prepared: PreparedConnection = {
                  ...preparedFor(RELAY_TARGET),
                  httpBaseUrl: "https://relay.example.test",
                  socketUrl: "wss://relay.example.test/ws",
                };
                const session = yield* makeLiveSession();
                yield* reportProgress({ stage: "opening", prepared });
                yield* reportProgress({ stage: "synchronizing", prepared, session });
                return { prepared, session, refusedRouteIds: [] };
              },
            ),
            preflight: () =>
              Ref.update(preflightCalls, (count) => count + 1).pipe(Effect.as("silent" as const)),
            checkHost: () => Effect.succeed("answered"),
          }),
        ),
      );

      EnvironmentSupervisor.setBetterRouteChecksForeground(false);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => EnvironmentSupervisor.setBetterRouteChecksForeground(true)),
      );

      const supervisor = yield* EnvironmentSupervisor.make(MULTI_ROUTE_LAN_RELAY_ENTRY, {
        initiallyDesired: true,
      }).pipe(Effect.provide(dependencies));

      yield* awaitState(supervisor.state, (s) => s.phase === "connected");
      const baselinePreflights = yield* Ref.get(preflightCalls);

      // Three full 60 s intervals pass while backgrounded -> zero periodic route probes.
      yield* TestClock.adjust("180 seconds");
      expect(yield* Ref.get(preflightCalls)).toBe(baselinePreflights);

      // Returning to foreground resumes periodic route checks.
      EnvironmentSupervisor.setBetterRouteChecksForeground(true);
      yield* TestClock.adjust("65 seconds");
      expect(yield* Ref.get(preflightCalls)).toBeGreaterThan(baselinePreflights);
    }).pipe(Effect.provide(TestClock.layer())),
  );
});

describe("EnvironmentSupervisor replacement route validation", () => {
  const environmentId = EnvironmentId.make("environment-1");
  const RELAY = new RelayConnectionTarget({ environmentId, label: "Host" });
  const LEARNED = new BearerConnectionTarget({
    environmentId,
    label: "Host",
    connectionId: "learned:environment-1:https://old.example.test",
  });
  const RELAY_ENTRY: ConnectionCatalogEntry = {
    target: RELAY,
    profile: Option.none(),
    enabled: true,
  };
  const LEARNED_THEN_RELAY_ENTRY: ConnectionCatalogEntry = {
    target: LEARNED,
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: LEARNED.connectionId,
        environmentId,
        label: "Host",
        httpBaseUrl: "https://old.example.test/",
        wsBaseUrl: "wss://old.example.test/",
        learned: true,
        authorization: "t3-connect",
      }),
    ),
    alternateRoutes: [{ target: RELAY, profile: Option.none() }],
    enabled: true,
  };

  it.effect("a resume does not adopt a route withdrawn while its replacement connected", () =>
    Effect.gen(function* () {
      const wakeups = yield* Queue.unbounded<ConnectionWakeups.ConnectionWakeup>();
      const probed = yield* Deferred.make<void>();
      const replacementDialing = yield* Deferred.make<void>();
      const finishReplacement = yield* Deferred.make<void>();
      let dials = 0;

      const dependencies = Layer.mergeAll(
        Layer.succeed(
          Connectivity.Connectivity,
          Connectivity.Connectivity.of({ status: Effect.succeed("online"), changes: Stream.never }),
        ),
        Layer.succeed(
          ConnectionWakeups.ConnectionWakeups,
          ConnectionWakeups.ConnectionWakeups.of({ changes: Stream.fromQueue(wakeups) }),
        ),
        Layer.succeed(
          ConnectionDriver.ConnectionDriver,
          ConnectionDriver.ConnectionDriver.of({
            connect: () =>
              Effect.gen(function* () {
                dials += 1;
                const dial = dials;
                // The relay stops answering, so the resume's replacement falls back to the other route.
                const target = dial === 2 ? LEARNED : RELAY;
                if (dial === 2) {
                  yield* Deferred.succeed(replacementDialing, undefined);
                  yield* Deferred.await(finishReplacement);
                }
                return {
                  prepared: {
                    environmentId,
                    label: "Host",
                    httpBaseUrl: "https://host.example.test",
                    socketUrl: "wss://host.example.test/ws",
                    httpAuthorization: null,
                    target,
                  },
                  session: {
                    client: {} as WsRpcProtocolClient,
                    initialConfig: Effect.never,
                    subscribeServerConfig: () => Stream.never,
                    ready: Effect.void,
                    probe: Deferred.succeed(probed, undefined).pipe(Effect.andThen(Effect.never)),
                    inboundFrames: Effect.succeed(0),
                    awaitingReply: Effect.succeed(false),
                    closed: Effect.never,
                  },
                  refusedRouteIds: [],
                };
              }),
            preflight: () => Effect.succeed("silent"),
            checkHost: () => Effect.succeed("unchecked"),
          }),
        ),
      );

      const supervisor = yield* EnvironmentSupervisor.make(LEARNED_THEN_RELAY_ENTRY, {
        initiallyDesired: true,
        initialPreferredRouteId: Option.some(connectionRouteId(RELAY)),
      }).pipe(Effect.provide(dependencies));
      const connected = (generation: number) =>
        SubscriptionRef.changes(supervisor.state).pipe(
          Stream.filter((state) => state.phase === "connected" && state.generation === generation),
          Stream.runHead,
        );

      yield* connected(1);
      yield* Queue.offer(wakeups, "application-active-probe");
      yield* Deferred.await(probed);
      yield* TestClock.adjust("150 millis");
      yield* Deferred.await(replacementDialing);

      yield* supervisor.updateEntry!(RELAY_ENTRY);
      yield* Deferred.succeed(finishReplacement, undefined);
      yield* connected(2);

      const active = Option.getOrThrow(yield* SubscriptionRef.get(supervisor.prepared));
      expect(connectionRouteId(active.target)).toBe(connectionRouteId(RELAY));
    }),
  );
});
