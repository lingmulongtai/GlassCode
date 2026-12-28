import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentAuthInvalidError } from "@t3tools/contracts/environmentHttp";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { EnvironmentRegistry } from "../connection/registry.ts";
import {
  RemoteEnvironmentAuthFetchError,
  RemoteEnvironmentAuthUndeclaredStatusError,
} from "../rpc/http.ts";
import { createCommandPermissions } from "./commandPermissions.ts";

vi.mock("./session.ts", () => ({
  createEnvironmentSessionAtoms: () => ({ sessionStateAtom: sessions }),
}));

const sessions = Atom.family((_id: EnvironmentId) =>
  Atom.make<AsyncResult.AsyncResult<AuthSessionState, unknown>>(AsyncResult.initial()),
);
const env = EnvironmentId.make("target");
const grant = (allowed: boolean): AuthSessionState => ({
  authenticated: true,
  auth: {
    policy: "remote-reachable",
    bootstrapMethods: [],
    sessionMethods: [],
    sessionCookieName: "test",
  },
  scopes: allowed ? [AuthOrchestrationOperateScope] : [],
  permissions: allowed ? [AuthOrchestrationOperateScope] : [],
});
const runtime = Atom.runtime(
  Layer.succeed(EnvironmentRegistry, {
    run: (_id: EnvironmentId, effect: Effect.Effect<unknown>) => effect,
  } as unknown as EnvironmentRegistry["Service"]),
);
const permissions = createCommandPermissions(runtime, WS_METHODS.scheduledTasksDelete);
const setup = Effect.gen(function* () {
  const registry = AtomRegistry.make();
  registry.mount(sessions(env));
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));
  return registry;
});

describe("command permissions", () => {
  it.effect(
    "keeps a cached grant across transient SWR revalidation failures but revokes on auth rejection",
    () =>
      Effect.gen(function* () {
        const registry = yield* setup;
        registry.set(sessions(env), AsyncResult.failure(Cause.fail("offline")));
        expect(registry.get(permissions.permissionAtom(env))).toBe(false);
        expect((yield* permissions.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
          "EnvironmentAuthorizationError",
        );

        const cached = Option.some(AsyncResult.success(grant(true)));
        registry.set(
          sessions(env),
          AsyncResult.failure(Cause.fail("network timeout"), { previousSuccess: cached }),
        );
        expect(registry.get(permissions.permissionAtom(env))).toBe(true);
        yield* permissions.authorize(registry, env);

        for (const rejection of [
          new RemoteEnvironmentAuthUndeclaredStatusError({
            status: 401,
            requestUrl: "https://env.test/api/auth/session",
          }),
          new RemoteEnvironmentAuthUndeclaredStatusError({
            status: 403,
            requestUrl: "https://env.test/api/auth/session",
          }),
          new EnvironmentAuthInvalidError({
            code: "auth_invalid",
            reason: "invalid_credential",
            traceId: "trace-1",
          }),
          new RemoteEnvironmentAuthFetchError({
            message: "Unauthorized",
            cause: { ...grant(true), authenticated: false },
          }),
        ]) {
          registry.set(
            sessions(env),
            AsyncResult.failure(Cause.fail(rejection), { previousSuccess: cached }),
          );
          expect(registry.get(permissions.permissionAtom(env))).toBe(false);
          expect((yield* permissions.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
            "EnvironmentAuthorizationError",
          );
        }
      }),
  );

  it.effect("gates server.updateSettings by patch and providerInstanceMutation scopes", () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const update = createCommandPermissions(runtime, WS_METHODS.serverUpdateSettings);
      const setScopes = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
        registry.set(
          sessions(env),
          AsyncResult.success({ ...grant(false), scopes, permissions: scopes }),
        );
      const plainSettingsInput = { patch: { defaultAutoPull: true } };
      const providerMutation = {
        operation: "upsert" as const,
        instanceId: ProviderInstanceId.make("codex"),
        instance: { driver: ProviderDriverKind.make("codex"), enabled: false },
      };
      const providerOnlyInput = { patch: {}, providerInstanceMutation: providerMutation };
      const mixedInput = {
        patch: { defaultAutoPull: true },
        providerInstanceMutation: providerMutation,
      };
      const accessOnlyInput = { patch: { requireConnectDeviceApproval: false } };

      // Unloaded session denies settings updates.
      expect(registry.get(update.permissionAtom(env))).toBe(false);
      expect(registry.get(update.permissionAtom(env, plainSettingsInput))).toBe(false);

      // Operate-only session cannot update settings.
      setScopes([AuthOrchestrationOperateScope]);
      expect(registry.get(update.permissionAtom(env))).toBe(false);
      expect(registry.get(update.permissionAtom(env, plainSettingsInput))).toBe(false);
      expect(
        (yield* update.authorize(registry, env, plainSettingsInput).pipe(Effect.flip))
          .requiredPermission,
      ).toBe(AuthSettingsWriteScope);

      // Settings-write session allows plain settings patches (with or without input),
      // but not provider mutations or access-only settings.
      setScopes([AuthSettingsWriteScope]);
      expect(registry.get(update.permissionAtom(env))).toBe(true);
      expect(registry.get(update.permissionAtom(env, plainSettingsInput))).toBe(true);
      yield* update.authorize(registry, env, plainSettingsInput);
      expect(registry.get(update.permissionAtom(env, providerOnlyInput))).toBe(false);
      expect(registry.get(update.permissionAtom(env, mixedInput))).toBe(false);
      expect(registry.get(update.permissionAtom(env, accessOnlyInput))).toBe(false);
      expect(
        (yield* update.authorize(registry, env, providerOnlyInput).pipe(Effect.flip))
          .requiredPermission,
      ).toBe(AuthProvidersManageScope);

      // Provider-only mutation stays allowed with providers:manage alone (no settings:write).
      setScopes([AuthProvidersManageScope]);
      expect(registry.get(update.permissionAtom(env))).toBe(false);
      expect(registry.get(update.permissionAtom(env, providerOnlyInput))).toBe(true);
      yield* update.authorize(registry, env, providerOnlyInput);
      expect(registry.get(update.permissionAtom(env, mixedInput))).toBe(false);
      expect(
        (yield* update.authorize(registry, env, mixedInput).pipe(Effect.flip)).requiredPermission,
      ).toBe(AuthSettingsWriteScope);

      // Access-only patch stays allowed with access:write alone.
      setScopes([AuthAccessWriteScope]);
      expect(registry.get(update.permissionAtom(env, accessOnlyInput))).toBe(true);
      yield* update.authorize(registry, env, accessOnlyInput);

      // Mixed patch + provider mutation requires both scopes.
      setScopes([AuthSettingsWriteScope, AuthProvidersManageScope]);
      expect(registry.get(update.permissionAtom(env, mixedInput))).toBe(true);
      yield* update.authorize(registry, env, mixedInput);
    }),
  );

  it.effect("gates agentBoard.command to full trusted owner sessions per environment", () =>
    Effect.gen(function* () {
      const registry = yield* setup;
      const otherEnv = EnvironmentId.make("other-target");
      registry.mount(sessions(otherEnv));
      const boardPermissions = createCommandPermissions(runtime, WS_METHODS.agentBoardCommand);
      const setScopes = (
        environmentId: EnvironmentId,
        scopes: ReadonlyArray<AuthEnvironmentScope>,
        authenticated = true,
      ) =>
        registry.set(
          sessions(environmentId),
          AsyncResult.success({ ...grant(false), authenticated, scopes, permissions: scopes }),
        );

      expect(registry.get(boardPermissions.permissionAtom(env))).toBe(false);

      // Unauthenticated / guest-like session is denied.
      setScopes(env, AuthStandardClientScopes, false);
      expect(registry.get(boardPermissions.permissionAtom(env))).toBe(false);
      expect((yield* boardPermissions.authorize(registry, env).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );

      // Read-only session is denied.
      setScopes(env, [AuthOrchestrationReadScope]);
      expect(registry.get(boardPermissions.permissionAtom(env))).toBe(false);
      expect(
        (yield* boardPermissions.authorize(registry, env).pipe(Effect.flip)).requiredPermission,
      ).toBe(AuthOrchestrationOperateScope);

      // Narrowed session without access:write is denied.
      setScopes(env, [AuthOrchestrationReadScope, AuthOrchestrationOperateScope]);
      expect(registry.get(boardPermissions.permissionAtom(env))).toBe(false);
      expect(
        (yield* boardPermissions.authorize(registry, env).pipe(Effect.flip)).requiredPermission,
      ).toBe(AuthAccessWriteScope);

      // Access-write without thread create/send operate scope is denied.
      setScopes(env, [AuthOrchestrationReadScope, AuthAccessWriteScope]);
      expect(registry.get(boardPermissions.permissionAtom(env))).toBe(false);
      expect(
        (yield* boardPermissions.authorize(registry, env).pipe(Effect.flip)).requiredPermission,
      ).toBe(AuthOrchestrationOperateScope);

      // Full trusted owner session on `env` is allowed without leaking to `otherEnv`.
      setScopes(env, AuthStandardClientScopes);
      setScopes(otherEnv, [AuthOrchestrationReadScope]);
      expect(registry.get(boardPermissions.permissionAtom(env))).toBe(true);
      yield* boardPermissions.authorize(registry, env);
      expect(registry.get(boardPermissions.permissionAtom(otherEnv))).toBe(false);
      expect((yield* boardPermissions.authorize(registry, otherEnv).pipe(Effect.flip))._tag).toBe(
        "EnvironmentAuthorizationError",
      );
    }),
  );
});
