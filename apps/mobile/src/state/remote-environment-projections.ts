import type {
  EnvironmentPresentation,
  PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { connectionCatalogDisplayUrl } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import type { SavedRemoteConnection } from "../lib/connection";
import type { EnvironmentRuntimeState } from "./remote-runtime-types";

const PROVIDER_CHECKED_AT_NESTED_KEYS = new Set(["usageLimits", "versionAdvisory"]);

function sameValueIgnoringCheckedAt(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!sameValueIgnoringCheckedAt(left[index], right[index])) return false;
    }
    return true;
  }
  const before = left as Record<string, unknown>;
  const after = right as Record<string, unknown>;
  const afterKeys = Object.keys(after);
  if (Object.keys(before).length !== afterKeys.length) return false;
  for (const key of afterKeys) {
    if (!Object.hasOwn(before, key)) return false;
    if (key === "checkedAt") continue;
    if (!sameValueIgnoringCheckedAt(before[key], after[key])) return false;
  }
  return true;
}

function sameProviderIgnoringCheckedAt(left: object, right: object, nested: boolean): boolean {
  if (Object.is(left, right)) return true;
  const before = left as Record<string, unknown>;
  const after = right as Record<string, unknown>;
  const afterKeys = Object.keys(after);
  if (Object.keys(before).length !== afterKeys.length) return false;
  for (const key of afterKeys) {
    if (!Object.hasOwn(before, key)) return false;
    if (key === "checkedAt") continue;
    const prevValue = before[key];
    const nextValue = after[key];
    if (Object.is(prevValue, nextValue)) continue;
    if (
      !nested &&
      PROVIDER_CHECKED_AT_NESTED_KEYS.has(key) &&
      typeof prevValue === "object" &&
      typeof nextValue === "object" &&
      prevValue !== null &&
      nextValue !== null &&
      !Array.isArray(prevValue) &&
      !Array.isArray(nextValue) &&
      sameProviderIgnoringCheckedAt(prevValue, nextValue, true)
    ) {
      continue;
    }
    return false;
  }
  return true;
}

function sameProvidersIgnoringCheckedAt(
  left: ServerConfig["providers"],
  right: ServerConfig["providers"],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (!sameProviderIgnoringCheckedAt(left[index]!, right[index]!, false)) return false;
  }
  return true;
}

function sameServerConfigIgnoringCheckedAt(
  left: ServerConfig | null,
  right: ServerConfig | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  const rightKeys = Object.keys(right) as Array<keyof ServerConfig>;
  if (Object.keys(left).length !== rightKeys.length) return false;
  for (const key of rightKeys) {
    if (!Object.hasOwn(left, key)) return false;
    const prevValue = left[key];
    const nextValue = right[key];
    if (Object.is(prevValue, nextValue)) continue;
    if (key === "providers") {
      if (!sameProvidersIgnoringCheckedAt(left.providers, right.providers)) return false;
      continue;
    }
    if (key === "usageLimitSources") {
      if (!sameValueIgnoringCheckedAt(prevValue, nextValue)) return false;
      continue;
    }
    return false;
  }
  return true;
}

export function createRemoteEnvironmentProjectionAtoms(input: {
  readonly presentationAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentPresentation | null>;
  readonly preparedConnectionAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<Option.Option<PreparedConnection>>;
  readonly serverConfigAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>;
}) {
  const savedConnectionAtom = Atom.family((environmentId: EnvironmentId) => {
    let previousEntry: EnvironmentPresentation["entry"] | null = null;
    let previousPrepared: PreparedConnection | null = null;
    let previous: SavedRemoteConnection | null = null;

    return Atom.make((get) => {
      const presentation = get(input.presentationAtom(environmentId));
      if (presentation === null) {
        previousEntry = null;
        previousPrepared = null;
        previous = null;
        return null;
      }

      const prepared = Option.getOrNull(get(input.preparedConnectionAtom(environmentId)));
      if (
        previous !== null &&
        presentation.entry === previousEntry &&
        prepared === previousPrepared
      ) {
        return previous;
      }

      const displayUrl = connectionCatalogDisplayUrl(presentation.entry) ?? "";
      const httpBaseUrl = prepared?.httpBaseUrl ?? displayUrl;
      const socketUrl = prepared?.socketUrl ?? "";
      const wsBaseUrl =
        socketUrl === ""
          ? displayUrl.startsWith("https://")
            ? displayUrl.replace(/^https:/, "wss:")
            : displayUrl.replace(/^http:/, "ws:")
          : new URL(socketUrl).origin;
      const authorization = prepared?.httpAuthorization ?? null;
      // Credentials follow the route in use, which may not be the preferred one.
      const relayManaged = prepared
        ? prepared.target._tag === "RelayConnectionTarget"
        : presentation.entry.target._tag === "RelayConnectionTarget";

      previousEntry = presentation.entry;
      previousPrepared = prepared;
      previous = {
        environmentId,
        environmentLabel: presentation.entry.target.label,
        pairingUrl: displayUrl,
        displayUrl,
        httpBaseUrl,
        wsBaseUrl,
        bearerToken: authorization?._tag === "Bearer" ? authorization.token : null,
        ...(relayManaged
          ? {
              authenticationMethod: "dpop" as const,
              relayManaged: true as const,
              ...(authorization?._tag === "Dpop"
                ? { dpopAccessToken: authorization.accessToken }
                : {}),
            }
          : { authenticationMethod: "bearer" as const }),
      };
      return previous;
    }).pipe(Atom.withLabel(`mobile:saved-connection:${environmentId}`));
  });

  const runtimeStateAtom = Atom.family((environmentId: EnvironmentId) => {
    let previousConnection: EnvironmentPresentation["connection"] | null = null;
    let previousServerConfig: ServerConfig | null = null;
    let previous: EnvironmentRuntimeState | null = null;

    return Atom.make((get) => {
      const presentation = get(input.presentationAtom(environmentId));
      if (presentation === null) {
        previousConnection = null;
        previousServerConfig = null;
        previous = null;
        return null;
      }

      const connection = presentation.connection;
      const serverConfig = get(input.serverConfigAtom(environmentId));
      if (
        previous !== null &&
        connection.phase === previousConnection?.phase &&
        connection.error === previousConnection?.error &&
        connection.i18nError === previousConnection?.i18nError &&
        connection.traceId === previousConnection?.traceId &&
        connection.awaitingApproval === previousConnection?.awaitingApproval &&
        sameServerConfigIgnoringCheckedAt(previousServerConfig, serverConfig)
      ) {
        return previous;
      }

      previousConnection = connection;
      previousServerConfig = serverConfig;
      previous = {
        connectionState: connection.phase,
        connectionError: connection.error,
        ...(connection.i18nError !== undefined
          ? { i18nConnectionError: connection.i18nError }
          : {}),
        connectionErrorTraceId: connection.traceId,
        ...(connection.awaitingApproval ? { connectionAwaitingApproval: true as const } : {}),
        serverConfig,
      };
      return previous;
    }).pipe(Atom.withLabel(`mobile:environment-runtime-state:${environmentId}`));
  });

  return { savedConnectionAtom, runtimeStateAtom };
}

function sameEnvironmentLabels(
  left: ReadonlyMap<EnvironmentId, string>,
  right: ReadonlyMap<EnvironmentId, string>,
): boolean {
  if (left.size !== right.size) return false;
  for (const [environmentId, label] of left) {
    if (!right.has(environmentId) || right.get(environmentId) !== label) return false;
  }
  return true;
}

export function createSavedEnvironmentLabelsAtom(
  catalogValueAtom: Atom.Atom<{
    readonly entries: ReadonlyMap<EnvironmentId, { readonly target: { readonly label: string } }>;
  }>,
): Atom.Atom<ReadonlyMap<EnvironmentId, string>> {
  let previous: ReadonlyMap<EnvironmentId, string> = new Map();
  return Atom.make((get) => {
    const { entries } = get(catalogValueAtom);
    const next = new Map<EnvironmentId, string>();
    for (const [environmentId, entry] of entries) {
      next.set(environmentId, entry.target.label);
    }
    if (!sameEnvironmentLabels(previous, next)) {
      previous = next;
    }
    return previous;
  }).pipe(Atom.withLabel("mobile:saved-environment-labels"));
}
