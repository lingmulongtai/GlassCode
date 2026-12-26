import { useAtomMount, useAtomSubscribe, useAtomValue } from "@effect/atom-react";
import { MarkedText, messageFromError, translatableMessage } from "@t3tools/client-runtime/errors";
import { resolveFilesystemReadAccess } from "@t3tools/client-runtime/state/filesystem";
import {
  assetUrlStateFromResult,
  blockedAssetUrlState,
  createAssetEnvironmentAtoms,
  createProjectFaviconUrlAtomFamily,
  EMPTY_ASSET_URL_ATOM,
  makeRevisionedAssetUrlFamily,
  type OpenAssetUrl,
  retainLoadedAssetUrl,
  retainShownAssetUrl,
  type ShownAssetUrl,
} from "@t3tools/client-runtime/state/assets";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg, useMessages } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { resolveLoopbackMobileHostAssetDataUri } from "../features/mobile-host/mobileHostTransport";
import { useDeadlinePassed } from "../lib/clock";
import { projectFaviconDatabaseCache } from "../lib/projectFaviconDatabaseCache";
import { type AssetUrlState, deriveAssetUrlState } from "./asset-url-state";
import { appAtomRegistry } from "./atom-registry";
import { environmentProjectCloneListAtom } from "./projectClones";
import { environmentSession, usePreparedConnection } from "./session";
import { useEnvironmentConnection } from "./presentation";
import { useEnvironmentQuery } from "./query";
import { useAtomQueryRunner } from "./use-atom-query-runner";

export type { AssetUrlFailureReason, AssetUrlState } from "./asset-url-state";

function rewriteMobileHostLoopbackUrl(url: string): string {
  return resolveLoopbackMobileHostAssetDataUri(url) ?? url;
}

export const assetEnvironment = createAssetEnvironmentAtoms(connectionAtomRuntime);

export const projectFaviconUrlAtom = createProjectFaviconUrlAtomFamily({
  runtime: connectionAtomRuntime,
  imageCache: projectFaviconDatabaseCache,
  projectClones: environmentProjectCloneListAtom,
});

const revisionedAssetUrl = makeRevisionedAssetUrlFamily(assetEnvironment.createUrl);

/**
 * Pass `revision` for a host file whose bytes can change under the same path; each new
 * revision re-mints the URL so the image reloads.
 */
export function useAssetUrlState(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision?: string | null,
): AssetUrlState {
  return useDerivedAssetUrlState(environmentId, resource, revision, true);
}

const EXPIRED_ASSET_URL_SKEW_MS = 15_000;
const EXPIRED_REFRESH_COOLDOWN_MS = 60_000;

interface RefreshedExpiredRecord {
  readonly tokenKey: string;
  readonly refreshedAt: number;
}

const refreshedExpiredByResource = new Map<string, RefreshedExpiredRecord>();
const refreshedExpiredListeners = new Set<() => void>();

function notifyRefreshedExpired() {
  for (const listener of refreshedExpiredListeners) listener();
}

function subscribeRefreshedExpired(listener: () => void) {
  refreshedExpiredListeners.add(listener);
  return () => {
    refreshedExpiredListeners.delete(listener);
  };
}

function recordExpiredRefresh(resourceKey: string, tokenKey: string) {
  if (refreshedExpiredByResource.size >= 512 && !refreshedExpiredByResource.has(resourceKey)) {
    const oldest = refreshedExpiredByResource.keys().next().value;
    if (oldest !== undefined) refreshedExpiredByResource.delete(oldest);
  }
  refreshedExpiredByResource.set(resourceKey, { tokenKey, refreshedAt: Date.now() });
  notifyRefreshedExpired();
}

function clearExpiredRefresh(resourceKey: string) {
  if (refreshedExpiredByResource.delete(resourceKey)) {
    notifyRefreshedExpired();
  }
}

/**
 * {@link useAssetUrlState} for an image or file shown in place: once resolved, the URL stays
 * through a dropped connection, so what is loaded stays on screen until the host refuses it or
 * its signed token expires.
 */
export function useImageAssetUrlState(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision?: string | null,
): AssetUrlState {
  const state = useDerivedAssetUrlState(environmentId, resource, revision, false);
  const key = JSON.stringify([environmentId, resource]);
  const [shown, setShown] = useState<ShownAssetUrl | null>(null);
  const shownExpired = useDeadlinePassed(
    shown !== null ? shown.state.expiresAt - EXPIRED_ASSET_URL_SKEW_MS : null,
  );
  const activeShown = shown !== null && shown.key === key && !shownExpired ? shown : null;
  const next = retainShownAssetUrl(
    activeShown,
    key,
    state,
    state._tag === "Failure" && state.reason !== "disconnected",
  );
  if (next !== shown) setShown(next);
  return state._tag === "Success" ? state : (next?.state ?? state);
}

function useDerivedAssetUrlState(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision: string | null | undefined,
  requiresConnection: boolean,
): AssetUrlState {
  const fileAccessSession = useEnvironmentQuery(
    environmentId === null ? null : environmentSession.sessionStateAtom(environmentId),
  );
  const messages = useMessages();
  const fileEnvironment = useEnvironmentConnection(environmentId);
  const fileAccess = resolveFilesystemReadAccess(
    {
      isCatalogReady: fileEnvironment.isReady,
      connection: fileEnvironment.connection,
      session: fileAccessSession.data,
      sessionError: fileAccessSession.error,
    },
    messages,
  );
  const blocked = blockedAssetUrlState(resource, fileAccess);
  const preparedConnection = usePreparedConnection(environmentId);
  const connectionPhase = fileEnvironment.connection?.phase ?? "available";
  const baseAtom =
    blocked !== null || environmentId === null || resource === null
      ? null
      : assetEnvironment.createUrl({ environmentId, input: { resource } });
  const result = useAtomValue(
    baseAtom === null
      ? EMPTY_ASSET_URL_ATOM
      : revision === undefined
        ? baseAtom
        : revisionedAssetUrl({
            environmentId: environmentId!,
            input: { resource: resource! },
            revision,
          }),
  );
  const shared =
    blocked ??
    assetUrlStateFromResult(
      result,
      preparedConnection._tag === "Some" ? preparedConnection.value.httpBaseUrl : null,
    );
  const resourceKey =
    environmentId !== null && resource !== null ? JSON.stringify([environmentId, resource]) : null;
  const expiredTokenKey = shared._tag === "Success" ? `${shared.url}@${shared.expiresAt}` : null;
  const isExpired = useDeadlinePassed(
    shared._tag === "Success" ? shared.expiresAt - EXPIRED_ASSET_URL_SKEW_MS : null,
  );
  const refreshedRecord = useSyncExternalStore(
    subscribeRefreshedExpired,
    () => (resourceKey !== null ? (refreshedExpiredByResource.get(resourceKey) ?? null) : null),
    () => null,
  );
  const cooldownExpired = useDeadlinePassed(
    refreshedRecord !== null ? refreshedRecord.refreshedAt + EXPIRED_REFRESH_COOLDOWN_MS : null,
  );
  const alreadyRefreshedExpired =
    isExpired &&
    refreshedRecord !== null &&
    (refreshedRecord.tokenKey === expiredTokenKey || !cooldownExpired);
  const shouldRefreshExpired =
    isExpired &&
    !result.waiting &&
    !alreadyRefreshedExpired &&
    connectionPhase === "connected" &&
    environmentId !== null &&
    resource !== null &&
    resourceKey !== null &&
    expiredTokenKey !== null &&
    baseAtom !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Triggers an imperative refresh in the external atom registry when a signed URL expires while mounted or suspended.
  useEffect(() => {
    if (shouldRefreshExpired) {
      recordExpiredRefresh(resourceKey, expiredTokenKey);
      assetEnvironment.invalidate?.(appAtomRegistry, { environmentId, resource });
      appAtomRegistry.refresh(baseAtom);
      return;
    }
    if (!isExpired && shared._tag === "Success" && resourceKey !== null) {
      clearExpiredRefresh(resourceKey);
    }
  }, [
    baseAtom,
    environmentId,
    expiredTokenKey,
    isExpired,
    resource,
    resourceKey,
    shared._tag,
    shouldRefreshExpired,
  ]);
  const hideExpired = isExpired && (result.waiting || !alreadyRefreshedExpired);
  const effectiveShared =
    hideExpired || (shared._tag === "Failure" && result.waiting)
      ? ({ _tag: "Loading" } as const)
      : shared;
  const derived = deriveAssetUrlState({
    connectionPhase,
    requiresConnection,
    shared: effectiveShared,
  });
  if (derived._tag !== "Success") return derived;
  const rewrittenUrl = rewriteMobileHostLoopbackUrl(derived.url);
  return rewrittenUrl === derived.url ? derived : { ...derived, url: rewrittenUrl };
}

export function useAssetUrl(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
): string | null {
  const state = useAssetUrlState(environmentId, resource);
  return state._tag === "Success" ? state.url : null;
}

/** Explicit playback and sharing must reauthorize files that may have been replaced on disk. */
export function useRefreshAssetUrl(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
): () => Promise<string | null> {
  const refresh = useRefreshAssetUrlSuccess(environmentId, resource);
  return async () => (await refresh())?.url ?? null;
}

/** {@link useRefreshAssetUrl} that also returns the server's file revision. */
export function useRefreshAssetUrlSuccess(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
) {
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  return async () => {
    if (environmentId === null || resource === null || httpBaseUrl === null) return null;
    assetEnvironment.invalidate?.(appAtomRegistry, { environmentId, resource });
    const state = assetUrlStateFromResult(
      await createUrl({ environmentId, input: { resource } }),
      httpBaseUrl,
    );
    if (state._tag !== "Success") return null;
    const rewrittenUrl = rewriteMobileHostLoopbackUrl(state.url);
    return rewrittenUrl === state.url ? state : { ...state, url: rewrittenUrl };
  };
}

const MIN_CACHED_ASSET_URL_LIFE_MS = 5 * 60_000;

export interface ResolvedAssetUrlResult {
  readonly url: string;
  readonly expiresAt: number;
  readonly fileRevision?: string;
}

export interface ResolveAssetUrlOptions {
  readonly signal?: AbortSignal;
  readonly forceRefresh?: boolean;
}

/**
 * Reuses a still-fresh URL from the atom cache with zero WS RPCs; otherwise joins an
 * in-flight mint or mints a fresh URL when forced, failed, or near expiry.
 */
export async function resolveCachedOrFreshAssetUrl(
  environmentId: EnvironmentId,
  resource: AssetResource,
  options?: ResolveAssetUrlOptions,
): Promise<ResolvedAssetUrlResult | null> {
  const connectionAtom = environmentSession.preparedConnectionValueAtom(environmentId);
  const initialConnection = appAtomRegistry.get(connectionAtom);
  if (initialConnection._tag === "None") return null;
  const atom = assetEnvironment.createUrl({ environmentId, input: { resource } });
  const forceRefresh = options?.forceRefresh === true;
  let shouldRefresh = forceRefresh;
  if (!forceRefresh) {
    const cached = appAtomRegistry.get(atom);
    if (
      AsyncResult.isSuccess(cached) &&
      cached.value.expiresAt - Date.now() > MIN_CACHED_ASSET_URL_LIFE_MS
    ) {
      const state = assetUrlStateFromResult(cached, initialConnection.value.httpBaseUrl);
      if (state._tag === "Success") {
        return {
          url: rewriteMobileHostLoopbackUrl(state.url),
          expiresAt: state.expiresAt,
          ...(state.fileRevision !== undefined ? { fileRevision: state.fileRevision } : {}),
        };
      }
    }
    shouldRefresh =
      AsyncResult.isFailure(cached) ||
      (AsyncResult.isSuccess(cached) &&
        cached.value.expiresAt - Date.now() <= MIN_CACHED_ASSET_URL_LIFE_MS);
  }
  if (shouldRefresh) {
    assetEnvironment.invalidate?.(appAtomRegistry, { environmentId, resource });
  }
  const result = await executeAtomQuery(appAtomRegistry, atom, {
    label: atom.label?.[0] ?? "asset url",
    refresh: shouldRefresh,
    reportFailure: false,
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  // A route can change while the query runs; resolve against the connection now current.
  const connection = appAtomRegistry.get(connectionAtom);
  if (connection._tag === "None") return null;
  const state = assetUrlStateFromResult(result, connection.value.httpBaseUrl);
  return state._tag === "Success"
    ? {
        url: rewriteMobileHostLoopbackUrl(state.url),
        expiresAt: state.expiresAt,
        ...(state.fileRevision !== undefined ? { fileRevision: state.fileRevision } : {}),
      }
    : null;
}

/**
 * {@link useRefreshAssetUrl} for async tasks that resolve several resources at once. Resolves
 * null without a connection and rejects with the server's error when it refuses the URL.
 */
export async function refreshAssetUrl(
  environmentId: EnvironmentId,
  resource: AssetResource,
  signal?: AbortSignal,
): Promise<string | null> {
  const resolved = await resolveCachedOrFreshAssetUrl(environmentId, resource, {
    forceRefresh: true,
    ...(signal ? { signal } : {}),
  });
  return resolved?.url ?? null;
}

export interface AuthorizedAssetUrl {
  readonly url: string;
  readonly authorizedAt: number;
}

interface FreshAssetUrlKey {
  readonly environmentId: EnvironmentId | null;
  readonly resource: AssetResource;
  /** A reconnect changes the base URL, and any URL minted against the old one is unusable. */
  readonly httpBaseUrl: string | null;
  /** Bumped by Retry so a file replaced on disk is reauthorized. */
  readonly revision: number;
}

class AssetUrlUnavailableError extends Schema.TaggedError<AssetUrlUnavailableError>()(
  "AssetUrlUnavailableError",
  {
    message: Schema.String,
    i18nMessage: Schema.optionalKey(MarkedText),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

// Plain-object keys compare structurally (Effect `Equal`/`Hash`).
const freshAssetUrlFamily = Atom.family((key: FreshAssetUrlKey) =>
  Atom.make(
    Effect.tryPromise({
      try: async (signal) =>
        key.environmentId === null
          ? null
          : await refreshAssetUrl(key.environmentId, key.resource, signal).catch(() => null),
      catch: (cause) =>
        new AssetUrlUnavailableError({
          ...(cause instanceof Error
            ? messageFromError(cause)
            : translatableMessage(msg("The attachment is unavailable."))),
          cause,
        }),
    }).pipe(
      Effect.flatMap((url) =>
        url
          ? Effect.map(Clock.currentTimeMillis, (authorizedAt): AuthorizedAssetUrl => ({
              url,
              authorizedAt,
            }))
          : Effect.fail(
              new AssetUrlUnavailableError({
                ...translatableMessage(msg("Reconnect to this environment and try again.")),
              }),
            ),
      ),
    ),
  ).pipe(Atom.withLabel("fresh-asset-url")),
);

const noFreshAssetUrl = Atom.make(
  AsyncResult.initial<AuthorizedAssetUrl, AssetUrlUnavailableError>(),
).pipe(Atom.withLabel("fresh-asset-url:none"));
const noSessionGeneration = Atom.make(0);

/** The URL of an open file (see `retainLoadedAssetUrl`), and whether the file has loaded. */
export function useUnloadedAssetUrl(url: string | null) {
  const [open, setOpen] = useState<OpenAssetUrl>({ url, isLoaded: false });
  const next = retainLoadedAssetUrl(open, url);
  if (next !== open) setOpen(next);
  return {
    url: next.url,
    /** Call with false when the file fails after all. */
    setLoaded: (isLoaded: boolean) =>
      setOpen((current) => (current.isLoaded === isLoaded ? current : { ...current, isLoaded })),
  };
}

/** Runs `onSession` each time the environment has connected again. */
export function useNewSession(environmentId: EnvironmentId | null, onSession: () => void) {
  const sessionGeneration =
    environmentId === null
      ? noSessionGeneration
      : environmentCatalog.sessionGenerationAtom(environmentId);
  // A listener alone does not compute the atom, so nothing would follow the connection.
  useAtomMount(sessionGeneration);
  useAtomSubscribe(sessionGeneration, onSession);
}

/**
 * A signed URL minted when the reader mounts, not a cached one: cached links can
 * expire while the client is suspended.
 */
export function useFreshAssetUrl(
  environmentId: EnvironmentId | null,
  resource: AssetResource | null,
  revision: number,
): AsyncResult.AsyncResult<AuthorizedAssetUrl, Error> {
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = connection._tag === "Some" ? connection.value.httpBaseUrl : null;
  const atom =
    resource === null
      ? noFreshAssetUrl
      : freshAssetUrlFamily({ environmentId, resource, httpBaseUrl, revision });
  // Minting fails at once while the environment is unreachable; mint again once a new session is
  // up instead of keeping the error until Retry.
  useNewSession(environmentId, () => {
    if (AsyncResult.isFailure(appAtomRegistry.get(atom))) appAtomRegistry.refresh(atom);
  });
  return useAtomValue(atom);
}
