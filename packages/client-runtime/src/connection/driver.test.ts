import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import * as Story from "../../testkit/story/Story.ts";

describe("ConnectionDriver optimizations", () => {
  it.effect(
    "reuses the in-attempt checkRoute descriptor on plain-HTTP LAN without persisting across attempts",
    () => {
      const lanOrigin = "http://192.168.1.40:3773";
      const relayOrigin = "https://driver-reuse.example.test";
      const box = Story.Host.define("env-driver-reuse", {
        label: "Driver Test Mac",
        httpBaseUrl: lanOrigin,
        aliasOrigins: [relayOrigin],
      });

      return Story.make({
        name: "plain-http-in-attempt-descriptor-reuse",
        initialCloudAccount: { accountId: "account-1" },
        hosts: [box],
      })(
        Story.Relay.linkHost(box, { httpBaseUrl: relayOrigin }),
        Story.do(
          "connect multi-route plain-HTTP LAN with 1 descriptor fetch, then verify no cross-attempt persistence",
          (state) =>
            Effect.gen(function* () {
              const host = state.host(box);
              const lanDescriptorFetches = () =>
                host.httpRequests.filter(
                  (req) =>
                    new URL(req.url).origin === lanOrigin &&
                    req.pathname === "/.well-known/t3/environment",
                ).length;

              yield* Story.Client.registerBearer(box, {
                httpBaseUrl: lanOrigin,
                connectionId: "bearer:lan-reuse",
                bearerToken: "lan-token",
              }).run(state);
              yield* Story.Client.registerRelay(box).run(state);
              yield* state.awaitState(box.environmentId, (s) => s.phase === "connected");

              // Multi-route connect: checkRoute fetched descriptor once, verifyDirectEndpoint reused it.
              expect(lanDescriptorFetches()).toBe(1);

              // Security invariant: plain-HTTP descriptors are never persisted across attempts.
              yield* state.auth().authorizeBearer({
                expectedEnvironmentId: box.environmentId,
                httpBaseUrl: `${lanOrigin}/`,
                wsBaseUrl: "ws://192.168.1.40:3773/",
                bearerToken: "lan-token",
                connectionMethod: "direct",
              });
              expect(lanDescriptorFetches()).toBe(2);
            }),
        ),
      );
    },
  );

  it.effect(
    "caps already-silent tailnet stillSilent descriptor fetch at 4.5s instead of 10s",
    () => {
      const tailnetOrigin1 = "http://100.101.102.40:3773";
      const tailnetOrigin2 = "http://100.101.102.41:3773";
      const box = Story.Host.define("env-driver-silent-tailnet", {
        label: "Silent Tailnet Mac",
        httpBaseUrl: tailnetOrigin1,
        aliasOrigins: [tailnetOrigin2],
      });

      return Story.make({
        name: "silent-tailnet-still-silent-timeout-cap",
        hosts: [box],
      })(
        Story.do("silent tailnet fails in ~7s (2.5s check + 4.5s cap) rather than 12.5s", (state) =>
          Effect.gen(function* () {
            const host = state.host(box);
            host.endpointBehavior(tailnetOrigin1).httpSilent = true;
            host.endpointBehavior(tailnetOrigin1).socketSilent = true;
            host.endpointBehavior(tailnetOrigin2).httpSilent = true;
            host.endpointBehavior(tailnetOrigin2).socketSilent = true;

            // Register two silent tailnet routes so checkRoute runs for both (2.5s) and
            // stillSilent dials a tailnet route with the 4.5s cap instead of 10s.
            yield* Story.Client.registerBearer(box, {
              httpBaseUrl: tailnetOrigin1,
              connectionId: "bearer:tailnet-silent-1",
              bearerToken: "tok",
            }).run(state);
            yield* Story.Client.registerBearer(box, {
              httpBaseUrl: tailnetOrigin2,
              connectionId: "bearer:tailnet-silent-2",
              bearerToken: "tok",
            }).run(state);

            const startedAt = yield* Clock.currentTimeMillis;
            const waiter = yield* state
              .awaitState(box.environmentId, (s) => s.phase === "backoff")
              .pipe(Effect.forkScoped({ startImmediately: true }));

            // 2.5s checkRoute + 4.5s silent-route descriptor cap = 7s (far below 12.5s).
            for (let step = 0; step < 80 && waiter.pollUnsafe() === undefined; step += 1) {
              yield* TestClock.adjust("100 millis");
            }
            expect(waiter.pollUnsafe()).toBeDefined();
            const backoff = yield* Fiber.join(waiter);
            const elapsed = (yield* Clock.currentTimeMillis) - startedAt;

            expect(backoff.lastFailure?._tag).toBe("ConnectionTransientError");
            expect(backoff.lastFailure?.reason).toBe("timeout");
            expect(elapsed).toBeGreaterThanOrEqual(6_500);
            expect(elapsed).toBeLessThanOrEqual(7_500);
          }),
        ),
      );
    },
  );
});
