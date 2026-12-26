import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@t3tools/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { createThreadDialog } from "../components/chat/threadOverlayRetention";
import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export interface LinkedEnvironmentsStatus {
  readonly loaded: boolean;
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly managed: boolean;
}

export const linkedEnvironmentsStatusAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): LinkedEnvironmentsStatus => {
    const config = get(environmentPresentations.serverConfigsAtom).get(environmentId);
    const loaded = config !== undefined;
    const supported = config?.environment.capabilities.peerLinks === true;
    const enabled = offersLinkedEnvironments(config);
    const managed = isManagedSettingPath(config?.managedPolicy, "linkedEnvironmentsEnabled");
    const previous = Option.getOrNull(get.self<LinkedEnvironmentsStatus>());
    if (
      previous !== null &&
      previous.loaded === loaded &&
      previous.supported === supported &&
      previous.enabled === enabled &&
      previous.managed === managed
    ) {
      return previous;
    }
    return { loaded, supported, enabled, managed };
  }).pipe(Atom.withLabel(`thread-handoff:linked-status:${environmentId}`)),
);

/** Whether `environmentId` offers links and this client may move its threads over one. */
export const canMoveThreadsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(linkedEnvironmentsStatusAtom(environmentId)).enabled &&
      get(threadHandoffEnvironment.start.permissionAtom(environmentId)),
  ).pipe(Atom.withLabel(`thread-handoff:available:${environmentId}`)),
);

export function readCanMoveThreads(environmentId: EnvironmentId): boolean {
  return appAtomRegistry.get(canMoveThreadsAtom(environmentId));
}

export const threadHandoffDialog = createThreadDialog("thread-handoff:dialog-thread");
export const openThreadHandoffDialog = threadHandoffDialog.open;

/** Failed moves this client closed, hidden until the environment clears them. */
export const dismissedThreadHandoffsAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("thread-handoff:dismissed"),
);
