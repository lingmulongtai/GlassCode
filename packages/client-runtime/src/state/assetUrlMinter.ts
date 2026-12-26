import {
  type AssetCreateUrlInput,
  type AssetCreateUrlResult,
  type AssetResource,
  AssetWorkspaceAssetInspectionError,
} from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import { yieldToHostTimer } from "../platform/hostYield.ts";
import { currentSession, request, requestInSession } from "../rpc/client.ts";
import type { RpcSession } from "../rpc/session.ts";

export const ASSET_URL_MAX_IN_FLIGHT = 16;
export const ASSET_URL_BATCH_MAX_SIZE = 32;

const requestAssetUrl = (input: AssetCreateUrlInput) => request(WS_METHODS.assetsCreateUrl, input);

export function resolveAssetUrl(httpBaseUrl: string, relativeUrl: string): string | null {
  try {
    return new URL(relativeUrl, httpBaseUrl).toString();
  } catch {
    return null;
  }
}

export type AssetUrlMintError = Effect.Error<ReturnType<typeof requestAssetUrl>>;

type ScopeBucket = "file" | "orchestration";

const scopeBucketForResource = (resource: AssetResource): ScopeBucket =>
  resource._tag === "workspace-file" ||
  resource._tag === "media-file" ||
  resource._tag === "draft-workspace-file" ||
  (resource._tag === "native-app-icon" && resource.app._tag === "app-path")
    ? "file"
    : "orchestration";

const UNKNOWN_METHOD_PATTERN =
  /unknown request tag|unknowntag|unknown method|method not found|unsupported method|is not a function/i;

function resourceBatchKey(resource: AssetResource): string {
  switch (resource._tag) {
    case "workspace-file":
      return `workspace-file\0${resource.threadId}\0${resource.path}`;
    case "media-file":
      return `media-file\0${resource.threadId}\0${resource.path}\0${resource.disposition ?? ""}\0${resource.hostOnly === true ? "1" : "0"}`;
    case "draft-workspace-file":
      return `draft-workspace-file\0${resource.cwd}\0${resource.path}\0${resource.disposition ?? ""}`;
    case "attachment":
      return `attachment\0${resource.attachmentId}\0${resource.fileName ?? ""}\0${resource.mimeType ?? ""}\0${resource.disposition ?? ""}\0${resource.renderIntent ?? ""}\0${resource.mcpAppDocumentId ?? ""}`;
    case "tool-output-image":
      return `tool-output-image\0${resource.threadId}\0${resource.itemId}\0${resource.index}`;
    case "project-favicon":
      return `project-favicon\0${resource.cwd}\0${resource.path ?? ""}`;
    case "native-app-icon":
      return `native-app-icon\0${resource.app._tag}\0${resource.app._tag === "app-path" ? resource.app.path : resource.app._tag === "app-id" ? resource.app.appId : resource.app.displayName}`;
    case "environment-theme-background":
      return `environment-theme-background\0${resource.themeId}`;
    default:
      return `${resource._tag}\0${resource.cwd}\0${resource.url}\0${resource.repository ?? ""}`;
  }
}

function errorText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) {
    const causeText =
      "cause" in value && value.cause !== undefined ? ` ${errorText(value.cause)}` : "";
    return `${value.message}${causeText}`;
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const parts: Array<string> = [];
    if (typeof record._tag === "string") parts.push(record._tag);
    if (typeof record.message === "string") parts.push(record.message);
    if (record.reason !== undefined) parts.push(errorText(record.reason));
    if (record.cause !== undefined) parts.push(errorText(record.cause));
    return parts.join(" ");
  }
  return "";
}

function isUnknownMethodCause(cause: Cause.Cause<unknown>): boolean {
  return cause.reasons.some((reason) => {
    if (reason._tag === "Die") {
      return UNKNOWN_METHOD_PATTERN.test(errorText(reason.defect));
    }
    if (reason._tag === "Fail") {
      return UNKNOWN_METHOD_PATTERN.test(errorText(reason.error));
    }
    return false;
  });
}

interface PendingEntry {
  readonly input: AssetCreateUrlInput;
  readonly deferred: Deferred.Deferred<AssetCreateUrlResult, AssetUrlMintError>;
  cancelled: boolean;
}

interface PendingBatch {
  readonly session: RpcSession;
  readonly environmentId: EnvironmentId;
  readonly scopeBucket: ScopeBucket;
  readonly entries: Array<PendingEntry>;
  readonly flushTrigger: Deferred.Deferred<void>;
  activeWaiters: number;
  detached: boolean;
  fiber: Fiber.Fiber<void, never> | null;
}

/**
 * Signs asset URLs. A thread with hundreds of images asks for hundreds at once; same-tick requests
 * coalesce into batched `assets.createUrls` RPCs (falling back to unary `assets.createUrl` on older
 * servers), and each environment caps concurrent in-flight calls. A mint that is interrupted, such
 * as by a new session, gives its slot back.
 */
export class AssetUrlMinter extends Context.Service<
  AssetUrlMinter,
  {
    /** Mints in the environment the caller runs in, waiting for one of its slots. */
    readonly mint: (
      input: AssetCreateUrlInput,
    ) => Effect.Effect<
      Effect.Success<ReturnType<typeof requestAssetUrl>>,
      AssetUrlMintError,
      EnvironmentSupervisor.EnvironmentSupervisor
    >;
  }
>()("@t3tools/client-runtime/state/assetUrlMinter") {}

const make = Effect.sync(() => {
  const limits = new Map<
    EnvironmentId,
    { readonly semaphore: Semaphore.Semaphore; users: number }
  >();
  const unsupportedSessions = new WeakSet<RpcSession>();
  const pendingBySession = new WeakMap<RpcSession, Map<ScopeBucket, PendingBatch>>();

  const withLimit = <A, E, R>(environmentId: EnvironmentId, effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const entry = limits.get(environmentId) ?? {
          semaphore: Semaphore.makeUnsafe(ASSET_URL_MAX_IN_FLIGHT),
          users: 0,
        };
        limits.set(environmentId, entry);
        entry.users += 1;
        return entry;
      }),
      (entry) => entry.semaphore.withPermit(effect),
      (entry) =>
        Effect.sync(() => {
          if (--entry.users === 0 && limits.get(environmentId) === entry) {
            limits.delete(environmentId);
          }
        }),
    );

  const detachBatch = (batch: PendingBatch) => {
    batch.detached = true;
    const byScope = pendingBySession.get(batch.session);
    if (byScope?.get(batch.scopeBucket) === batch) {
      byScope.delete(batch.scopeBucket);
    }
  };

  const sessionSupportsBatch = Effect.fn("AssetUrlMinter.sessionSupportsBatch")(function* (
    session: RpcSession,
  ) {
    if (unsupportedSessions.has(session)) return false;
    if (session.initialConfig !== undefined) {
      const config = yield* session.initialConfig.pipe(Effect.option);
      if (Option.isSome(config) && config.value.environment.capabilities.batchAssetUrls !== true) {
        return false;
      }
    }
    return true;
  });

  const completeGroupWithExit = (
    entries: ReadonlyArray<PendingEntry>,
    exit: Exit.Exit<AssetCreateUrlResult, AssetUrlMintError>,
  ) =>
    Effect.forEach(
      entries,
      (entry) =>
        entry.cancelled ? Effect.void : Deferred.done(entry.deferred, exit).pipe(Effect.asVoid),
      { discard: true },
    );

  const runUnaryForGroup = Effect.fn("AssetUrlMinter.runUnaryForGroup")(function* (
    session: RpcSession,
    environmentId: EnvironmentId,
    input: AssetCreateUrlInput,
    entries: ReadonlyArray<PendingEntry>,
  ) {
    if (entries.every((entry) => entry.cancelled)) return;
    const exit = yield* withLimit(
      environmentId,
      requestInSession(session, WS_METHODS.assetsCreateUrl, input),
    ).pipe(Effect.exit);
    yield* completeGroupWithExit(entries, exit);
  });

  const runBatch = Effect.fn("AssetUrlMinter.runBatch")(function* (batch: PendingBatch) {
    yield* Effect.raceFirst(yieldToHostTimer, Deferred.await(batch.flushTrigger));
    detachBatch(batch);

    const activeEntries = batch.entries.filter((entry) => !entry.cancelled);
    if (activeEntries.length === 0) return;

    const groups: Array<{
      readonly input: AssetCreateUrlInput;
      readonly entries: Array<PendingEntry>;
    }> = [];
    const groupByKey = new Map<string, (typeof groups)[number]>();
    for (const entry of activeEntries) {
      const key = resourceBatchKey(entry.input.resource);
      const existing = groupByKey.get(key);
      if (existing !== undefined) {
        existing.entries.push(entry);
      } else {
        const group = { input: entry.input, entries: [entry] };
        groupByKey.set(key, group);
        groups.push(group);
      }
    }

    if (groups.length === 1 || unsupportedSessions.has(batch.session)) {
      yield* Effect.forEach(
        groups,
        (group) => runUnaryForGroup(batch.session, batch.environmentId, group.input, group.entries),
        { concurrency: "unbounded", discard: true },
      );
      return;
    }

    const resources = groups.map((group) => group.input.resource);
    const batchExit = yield* withLimit(
      batch.environmentId,
      requestInSession(batch.session, WS_METHODS.assetsCreateUrls, { resources }),
    ).pipe(Effect.exit);

    if (Exit.isSuccess(batchExit)) {
      const { results } = batchExit.value;
      yield* Effect.forEach(
        groups,
        (group, index) => {
          const item = results[index];
          const itemExit: Exit.Exit<AssetCreateUrlResult, AssetUrlMintError> =
            item === undefined
              ? Exit.fail(
                  new AssetWorkspaceAssetInspectionError({
                    resource: group.input.resource,
                    cause: new Error("Missing batch asset URL result."),
                  }),
                )
              : item.ok
                ? Exit.succeed(item.value)
                : Exit.fail(
                    item.accessError ??
                      new AssetWorkspaceAssetInspectionError({
                        resource: group.input.resource,
                        cause: new Error(item.error),
                      }),
                  );
          return completeGroupWithExit(group.entries, itemExit);
        },
        { discard: true },
      );
      return;
    }

    if (isUnknownMethodCause(batchExit.cause)) {
      unsupportedSessions.add(batch.session);
      yield* Effect.forEach(
        groups,
        (group) => runUnaryForGroup(batch.session, batch.environmentId, group.input, group.entries),
        { concurrency: "unbounded", discard: true },
      );
      return;
    }

    yield* Effect.forEach(
      groups,
      (group) => completeGroupWithExit(group.entries, Exit.failCause(batchExit.cause)),
      { discard: true },
    );
  });

  return AssetUrlMinter.of({
    mint: Effect.fn("AssetUrlMinter.mint")(function* (input: AssetCreateUrlInput) {
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const session = yield* currentSession();
      const canBatch = yield* sessionSupportsBatch(session);
      if (!canBatch) {
        return yield* withLimit(
          supervisor.target.environmentId,
          requestInSession(session, WS_METHODS.assetsCreateUrl, input),
        );
      }

      const scopeBucket = scopeBucketForResource(input.resource);
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const deferred = yield* Deferred.make<AssetCreateUrlResult, AssetUrlMintError>();
          const entry: PendingEntry = { input, deferred, cancelled: false };

          let byScope = pendingBySession.get(session);
          if (byScope === undefined) {
            byScope = new Map();
            pendingBySession.set(session, byScope);
          }

          let batch = byScope.get(scopeBucket);
          if (batch === undefined) {
            const context = yield* Effect.context<EnvironmentSupervisor.EnvironmentSupervisor>();
            const created: PendingBatch = {
              session,
              environmentId: supervisor.target.environmentId,
              scopeBucket,
              entries: [entry],
              flushTrigger: Deferred.makeUnsafe<void>(),
              activeWaiters: 1,
              detached: false,
              fiber: null,
            };
            created.fiber = yield* runBatch(created).pipe(
              Effect.provide(context),
              Effect.forkDetach({ startImmediately: true }),
            );
            if (!created.detached) {
              byScope.set(scopeBucket, created);
            }
            batch = created;
          } else {
            batch.entries.push(entry);
            batch.activeWaiters += 1;
            if (batch.entries.length >= ASSET_URL_BATCH_MAX_SIZE) {
              detachBatch(batch);
              yield* Deferred.succeed(batch.flushTrigger, undefined);
            }
          }

          const joined = batch;
          return yield* restore(Deferred.await(deferred)).pipe(
            Effect.onInterrupt(() =>
              Effect.suspend(() => {
                entry.cancelled = true;
                joined.activeWaiters -= 1;
                if (joined.activeWaiters <= 0) {
                  detachBatch(joined);
                  return joined.fiber !== null ? Fiber.interrupt(joined.fiber) : Effect.void;
                }
                return Effect.void;
              }),
            ),
          );
        }),
      );
    }),
  });
});

export const layer = Layer.effect(AssetUrlMinter, make);
