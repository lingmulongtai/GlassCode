import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as Story from "../../testkit/story/Story.ts";

const encodeDescriptor = Schema.encodeSync(Schema.fromJsonString(ExecutionEnvironmentDescriptor));

describe("RemoteEnvironmentAuthorization parallel exchangeDpopToken", () => {
  it.effect(
    "runs fetchDescriptor and exchangeRemoteDpopAccessToken concurrently to save one tunnel RTT",
    () => {
      const box = Story.Host.define("env-auth-parallel", {
        label: "My Studio Mac",
        httpBaseUrl: "https://parallel-tunnel.example.test",
        dpopEnabled: true,
      });

      return Story.make({
        name: "parallel-dpop-exchange",
        initialCloudAccount: { accountId: "account-1" },
        hosts: [box],
      })(
        Story.Relay.linkHost(box),
        Story.do("authorize DPoP concurrently and assert 1-RTT latency", (state) =>
          Effect.gen(function* () {
            const host = state.host(box);
            const inFlight = yield* Ref.make(0);
            const maxInFlight = yield* Ref.make(0);
            const track = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
              Effect.acquireUseRelease(
                Ref.updateAndGet(inFlight, (count) => count + 1).pipe(
                  Effect.flatMap((current) =>
                    Ref.update(maxInFlight, (peak) => Math.max(peak, current)),
                  ),
                ),
                () => effect,
                () => Ref.update(inFlight, (count) => count - 1),
              );

            host.setHttpHandler("/.well-known/t3/environment", () =>
              track(
                Effect.sleep("400 millis").pipe(
                  Effect.as(new Response(encodeDescriptor(host.descriptor))),
                ),
              ),
            );
            host.setHttpHandler("/oauth/token", () =>
              track(
                Effect.sleep("400 millis").pipe(
                  Effect.as(
                    Response.json({
                      access_token: "parallel-dpop-token",
                      issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
                      token_type: "DPoP",
                      expires_in: 3600,
                      scope: "orchestration:read",
                    }),
                  ),
                ),
              ),
            );

            const startedAt = yield* Clock.currentTimeMillis;
            const fiber = yield* state
              .auth()
              .authorizeDpopHttp({ expectedEnvironmentId: box.environmentId })
              .pipe(Effect.forkScoped({ startImmediately: true }));

            // One RTT (400ms), not two sequential RTTs (800ms).
            for (let step = 0; step < 20 && fiber.pollUnsafe() === undefined; step += 1) {
              yield* TestClock.adjust("50 millis");
            }
            expect(fiber.pollUnsafe()).toBeDefined();
            const result = yield* Fiber.join(fiber);
            const elapsed = (yield* Clock.currentTimeMillis) - startedAt;

            expect(result.httpAuthorization.accessToken).toBe("parallel-dpop-token");
            expect(result.label).toBe("My Studio Mac");
            expect(yield* Ref.get(maxInFlight)).toBe(2);
            expect(elapsed).toBeLessThanOrEqual(500);
          }),
        ),
      );
    },
  );

  it.effect(
    "preserves approval-pending error with host label even when /oauth/token finishes before descriptor",
    () => {
      const box = Story.Host.define("env-auth-approval-parallel", {
        label: "My Studio Mac",
        httpBaseUrl: "https://approval-parallel.example.test",
        dpopEnabled: true,
      });

      return Story.make({
        name: "parallel-dpop-approval-pending",
        initialCloudAccount: { accountId: "account-1" },
        hosts: [box],
      })(
        Story.Relay.linkHost(box),
        Story.do(
          "wait for descriptor label when /oauth/token returns approval-pending early",
          (state) =>
            Effect.gen(function* () {
              const host = state.host(box);
              host.setHttpHandler("/oauth/token", () =>
                Effect.sleep("50 millis").pipe(
                  Effect.as(
                    Response.json(
                      {
                        _tag: "EnvironmentConnectApprovalPendingError",
                        code: "connect_approval_pending",
                        traceId: "trace-parallel-approval",
                      },
                      { status: 403 },
                    ),
                  ),
                ),
              );
              host.setHttpHandler("/.well-known/t3/environment", () =>
                Effect.sleep("300 millis").pipe(
                  Effect.as(new Response(encodeDescriptor(host.descriptor))),
                ),
              );

              const fiber = yield* state
                .auth()
                .authorizeDpopHttp({ expectedEnvironmentId: box.environmentId })
                .pipe(Effect.result, Effect.forkScoped({ startImmediately: true }));

              for (let step = 0; step < 20 && fiber.pollUnsafe() === undefined; step += 1) {
                yield* TestClock.adjust("50 millis");
              }
              expect(fiber.pollUnsafe()).toBeDefined();
              const result = yield* Fiber.join(fiber);

              expect(result._tag).toBe("Failure");
              if (result._tag === "Failure") {
                expect(result.failure._tag).toBe("ConnectionTransientError");
                expect(result.failure.reason).toBe("approval-pending");
                expect(result.failure.traceId).toBe("trace-parallel-approval");
                expect(result.failure.detail).toContain("My Studio Mac");
              }
              expect(state.storage.dpopTokens.get(box.environmentId)).toBeUndefined();
            }),
        ),
      );
    },
  );

  it.effect(
    "blocks and persists no token when descriptor environmentId mismatches even if /oauth/token succeeds first",
    () => {
      const box = Story.Host.define("env-auth-mismatch-parallel", {
        label: "My Studio Mac",
        httpBaseUrl: "https://mismatch-parallel.example.test",
        dpopEnabled: true,
      });

      return Story.make({
        name: "parallel-dpop-descriptor-mismatch",
        initialCloudAccount: { accountId: "account-1" },
        hosts: [box],
      })(
        Story.Relay.linkHost(box),
        Story.do("reject mismatched descriptor without persisting token", (state) =>
          Effect.gen(function* () {
            const host = state.host(box);
            host.setHttpHandler("/oauth/token", () =>
              Effect.sleep("50 millis").pipe(
                Effect.as(
                  Response.json({
                    access_token: "impostor-token",
                    issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
                    token_type: "DPoP",
                    expires_in: 3600,
                    scope: "orchestration:read",
                  }),
                ),
              ),
            );
            host.setHttpHandler("/.well-known/t3/environment", () =>
              Effect.sleep("200 millis").pipe(
                Effect.as(
                  new Response(
                    encodeDescriptor({
                      ...host.descriptor,
                      environmentId: EnvironmentId.make("impostor-env"),
                      orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
                    }),
                  ),
                ),
              ),
            );

            const fiber = yield* state
              .auth()
              .authorizeDpopHttp({ expectedEnvironmentId: box.environmentId })
              .pipe(Effect.result, Effect.forkScoped({ startImmediately: true }));

            for (let step = 0; step < 20 && fiber.pollUnsafe() === undefined; step += 1) {
              yield* TestClock.adjust("50 millis");
            }
            expect(fiber.pollUnsafe()).toBeDefined();
            const result = yield* Fiber.join(fiber);

            expect(result._tag).toBe("Failure");
            if (result._tag === "Failure") {
              expect(result.failure._tag).toBe("ConnectionBlockedError");
              expect(result.failure.reason).toBe("configuration");
            }
            expect(state.storage.dpopTokens.get(box.environmentId)).toBeUndefined();
          }),
        ),
      );
    },
  );
});
