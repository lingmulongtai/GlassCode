import { EnvironmentId, type ServerConfig } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import type { WsRpcProtocolClient } from "../rpc/protocol.ts";
import type * as RpcSession from "../rpc/session.ts";
import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
} from "./catalog.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  BearerConnectionTarget,
  type ConnectionAttemptError,
  type ConnectionTarget,
  type NetworkStatus,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "./model.ts";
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
