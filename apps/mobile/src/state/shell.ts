import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import {
  createEnvironmentShellAtoms,
  createEnvironmentSnapshotAtom,
  createShellEnvironmentAtoms,
  EMPTY_SHELL_STATE,
  type EnvironmentShellState,
} from "@t3tools/client-runtime/state/shell";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "./atom-registry";

export const shellEnvironment = createShellEnvironmentAtoms(connectionAtomRuntime);
export const environmentShell = createEnvironmentShellAtoms(connectionAtomRuntime);
export const environmentSnapshotAtom = createEnvironmentSnapshotAtom(environmentShell.stateAtom);

interface RegisteredTriageOutboxAtoms {
  readonly hydratedAtom: Atom.Atom<boolean>;
  readonly pendingEnvironmentIdsAtom: Atom.Atom<ReadonlySet<EnvironmentId>>;
}

// Registered by `threads.ts` to keep the mobile state module graph acyclic while letting
// shell readiness and cached environment capabilities observe the persisted triage outbox.
let registeredTriageOutboxAtoms: RegisteredTriageOutboxAtoms | null = null;
const triageOutboxAtomsAtom = Atom.make<RegisteredTriageOutboxAtoms | null>(null).pipe(
  Atom.keepAlive,
);

export function registerTriageOutboxAtoms(atoms: RegisteredTriageOutboxAtoms): void {
  registeredTriageOutboxAtoms = atoms;
  appAtomRegistry.set(triageOutboxAtomsAtom, atoms);
}

const EMPTY_ENVIRONMENT_SHELL_STATE_ATOM = Atom.make<EnvironmentShellState>(EMPTY_SHELL_STATE);

const shellStatus = (state: EnvironmentShellState) => state.status;
const shellHasError = (state: EnvironmentShellState) => Option.isSome(state.error);
// The empty placeholder stands until the environment has read its cached shell.
const shellCacheRead = (state: EnvironmentShellState) => state !== EMPTY_SHELL_STATE;
// Only a live shell has current rows: cached rows, and rows kept through a disconnect, can predate a removal.
const shellSynced = (state: EnvironmentShellState) => state.status === "live";

const shellCacheReadAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => shellCacheRead(get(environmentShell.stateValueAtom(environmentId)))),
);

/**
 * True once every enabled environment has read its cached shell and the triage outbox has
 * hydrated. A list that paints before then gets raw cached rows or one environment at a time.
 */
export const shellCachesReadAtom = Atom.make((get) => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  if (!catalog.isReady) return false;
  // Reads every environment, so each one loads its cache now and not after the one before it.
  let allRead = true;
  for (const environmentId of enabledEnvironmentIds(catalog)) {
    if (!get(shellCacheReadAtom(environmentId))) allRead = false;
  }
  const triageOutbox = get(triageOutboxAtomsAtom) ?? registeredTriageOutboxAtoms;
  if (triageOutbox !== null && !get(triageOutbox.hydratedAtom)) allRead = false;
  return allRead;
}).pipe(Atom.withLabel("mobile-shell-caches-read"));

let previousCachedTriageIds: ReadonlySet<EnvironmentId> = new Set();

/**
 * Enabled environments that have a cached v2 shell snapshot or pending offline triage entries.
 * Keeps settlement and snooze available while offline even if server config has not loaded.
 */
export const cachedTriageEnvironmentIdsAtom = Atom.make((get): ReadonlySet<EnvironmentId> => {
  const catalog = get(environmentCatalog.catalogValueAtom);
  const next = new Set<EnvironmentId>();
  for (const environmentId of enabledEnvironmentIds(catalog)) {
    if (get(environmentShell.hasSnapshotAtom(environmentId))) {
      next.add(environmentId);
    }
  }
  const triageOutbox = get(triageOutboxAtomsAtom) ?? registeredTriageOutboxAtoms;
  if (triageOutbox !== null) {
    for (const environmentId of get(triageOutbox.pendingEnvironmentIdsAtom)) {
      next.add(environmentId);
    }
  }
  if (
    next.size === previousCachedTriageIds.size &&
    [...next].every((id) => previousCachedTriageIds.has(id))
  ) {
    return previousCachedTriageIds;
  }
  previousCachedTriageIds = next;
  return next;
}).pipe(Atom.withLabel("mobile-cached-triage-environments"));

/** Whether the shell applied this thread's removal (archived or deleted) in this session. */
export function useShellRemovedThread(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
) {
  return useAtomValue(
    environmentId === null
      ? EMPTY_ENVIRONMENT_SHELL_STATE_ATOM
      : environmentShell.stateValueAtom(environmentId),
    (state) => threadId !== null && state.removedAt.has(threadId),
  );
}
export function useEnvironmentShellReadiness(environmentId: EnvironmentId | null) {
  const atom =
    environmentId === null
      ? EMPTY_ENVIRONMENT_SHELL_STATE_ATOM
      : environmentShell.stateValueAtom(environmentId);
  return {
    status: useAtomValue(atom, shellStatus),
    hasError: useAtomValue(atom, shellHasError),
    cacheRead: useAtomValue(atom, shellCacheRead),
    synced: useAtomValue(atom, shellSynced),
  };
}
