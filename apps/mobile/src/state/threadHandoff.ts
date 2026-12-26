import { useAtomValue } from "@effect/atom-react";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@t3tools/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentPresentations } from "./presentation";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export interface LinkedEnvironmentsStatus {
  readonly loaded: boolean;
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly managed: boolean;
}

const linkedEnvironmentsStatusAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get): LinkedEnvironmentsStatus => {
    const config =
      environmentId === null
        ? undefined
        : get(environmentPresentations.serverConfigsAtom).get(environmentId);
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
  }).pipe(Atom.withLabel(`thread-handoff:linked-status:${environmentId ?? "none"}`)),
);

export function useLinkedEnvironmentsStatus(
  environmentId: EnvironmentId | null,
): LinkedEnvironmentsStatus {
  return useAtomValue(linkedEnvironmentsStatusAtom(environmentId));
}

export function useOffersLinkedEnvironments(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(linkedEnvironmentsStatusAtom(environmentId), (status) => status.enabled);
}

/** Whether `environmentId` offers links and this app may move its threads over one. */
export function useCanMoveThreads(environmentId: EnvironmentId | null): boolean {
  const permitted = useAtomValue(threadHandoffEnvironment.start.permissionAtom(environmentId));
  const offered = useOffersLinkedEnvironments(environmentId);
  return permitted && offered;
}
