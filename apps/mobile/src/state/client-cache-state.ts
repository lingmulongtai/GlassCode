import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";

import {
  clearFilePreviewCache,
  inspectFilePreviewCache,
  type FilePreviewCacheInspection,
} from "../lib/filePreviewCache";
import { projectFaviconDatabaseCache } from "../lib/projectFaviconDatabaseCache";
import * as Runtime from "../lib/runtime";
import * as MobileDatabase from "../persistence/mobile-database";
import { appAtomRegistry } from "./atom-registry";

export type FilePreviewCacheSummary = FilePreviewCacheInspection;

class ClientCacheOperationError extends Schema.TaggedError<ClientCacheOperationError>()(
  "ClientCacheOperationError",
  {
    operation: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Client cache operation '${this.operation}' failed.`;
  }
}

function tryCachePromise<A>(operation: string, run: () => Promise<A>) {
  return Effect.tryPromise({
    try: run,
    catch: (cause) => new ClientCacheOperationError({ operation, cause }),
  });
}

export interface EnvironmentClientCacheSummary {
  readonly environmentId: EnvironmentId;
  readonly recordCount: number;
  readonly payloadBytes: number;
  readonly kinds: Readonly<Partial<Record<MobileDatabase.ClientCacheKind, number>>>;
}

export interface ClientCacheSummary {
  readonly recordCount: number;
  readonly payloadBytes: number;
  readonly environments: ReadonlyArray<EnvironmentClientCacheSummary>;
  readonly fileCache: FilePreviewCacheSummary;
}

export type ClientCacheClearScope =
  | { readonly type: "all" }
  | { readonly type: "environment"; readonly environmentId: EnvironmentId }
  | { readonly type: "files" }
  | { readonly type: "images" };

const EMPTY_FILE_CACHE_SUMMARY: FilePreviewCacheSummary = {
  totalBytes: 0,
  entryCount: 0,
  legacyTempBytes: 0,
};

function aggregateCacheSummary(
  rows: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly kind: MobileDatabase.ClientCacheKind;
    readonly recordCount: number;
    readonly payloadBytes: number;
  }>,
  fileCache: FilePreviewCacheSummary,
): ClientCacheSummary {
  const environments = new Map<EnvironmentId, EnvironmentClientCacheSummary>();
  let recordCount = 0;
  let payloadBytes = 0;

  for (const row of rows) {
    recordCount += row.recordCount;
    payloadBytes += row.payloadBytes;
    const current = environments.get(row.environmentId) ?? {
      environmentId: row.environmentId,
      recordCount: 0,
      payloadBytes: 0,
      kinds: {},
    };
    environments.set(row.environmentId, {
      environmentId: row.environmentId,
      recordCount: current.recordCount + row.recordCount,
      payloadBytes: current.payloadBytes + row.payloadBytes,
      kinds: { ...current.kinds, [row.kind]: row.recordCount },
    });
  }

  return {
    recordCount,
    payloadBytes,
    environments: [...environments.values()],
    fileCache,
  };
}

export async function clearMobileImageCache(): Promise<void> {
  const { Image } = await import("expo-image");
  await Promise.all([Image.clearDiskCache(), Image.clearMemoryCache()]);
}

export async function clearMobileFilePreviewCache(): Promise<void> {
  await clearFilePreviewCache();
  appAtomRegistry.refresh(clientCacheSummaryAtom);
}

const clearAllCachesEffect = Effect.gen(function* () {
  const database = yield* MobileDatabase.MobileDatabase;
  yield* tryCachePromise("clearFavicons", () => projectFaviconDatabaseCache.clearAll());
  yield* database.clearAllCaches;
  yield* tryCachePromise("clearFilePreviewCache", () => clearFilePreviewCache());
  yield* tryCachePromise("clearMobileImageCache", () => clearMobileImageCache()).pipe(
    Effect.orElseSucceed(() => undefined),
  );
});

export async function clearAllMobileClientCaches(): Promise<void> {
  await Runtime.runtime.runPromise(clearAllCachesEffect);
  appAtomRegistry.refresh(clientCacheSummaryAtom);
}

const clientCacheRuntime = Atom.runtime(Runtime.layer);

export const clientCacheSummaryAtom = clientCacheRuntime
  .atom(
    Effect.all({
      rows: MobileDatabase.MobileDatabase.pipe(
        Effect.flatMap((database) => database.inspectCaches),
      ),
      fileCache: tryCachePromise("inspectFilePreviewCache", () => inspectFilePreviewCache()).pipe(
        Effect.orElseSucceed(() => EMPTY_FILE_CACHE_SUMMARY),
      ),
    }).pipe(Effect.map(({ rows, fileCache }) => aggregateCacheSummary(rows, fileCache))),
  )
  .pipe(Atom.withLabel("mobile:client-cache:summary"));

export const clearClientCacheAtom = clientCacheRuntime
  .fn((scope: ClientCacheClearScope, get) => {
    const clearEffect =
      scope.type === "files"
        ? tryCachePromise("clearFilePreviewCache", () => clearFilePreviewCache())
        : scope.type === "images"
          ? tryCachePromise("clearMobileImageCache", () => clearMobileImageCache())
          : scope.type === "all"
            ? clearAllCachesEffect
            : tryCachePromise("clearEnvironmentFavicons", () =>
                projectFaviconDatabaseCache.clearEnvironment(scope.environmentId),
              ).pipe(
                Effect.andThen(MobileDatabase.MobileDatabase),
                Effect.flatMap((database) => database.clearEnvironmentCache(scope.environmentId)),
              );

    return clearEffect.pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          get.refresh(clientCacheSummaryAtom);
        }),
      ),
    );
  })
  .pipe(Atom.withLabel("mobile:client-cache:clear"));
