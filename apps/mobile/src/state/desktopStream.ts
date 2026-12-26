import {
  createDesktopStreamAccessAtomFamily,
  createDesktopStreamEnvironmentAtoms,
} from "@t3tools/client-runtime/state/desktopStream";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "./query";
import { environmentSession, usePreparedConnection } from "./session";

export const desktopStreamEnvironment = createDesktopStreamEnvironmentAtoms(connectionAtomRuntime);

const desktopStreamAccessAtom = createDesktopStreamAccessAtomFamily({
  runtime: connectionAtomRuntime,
  preparedConnectionAtom: (environmentId) =>
    environmentSession.preparedConnectionValueAtom(environmentId),
});

export function useDesktopStreamAccess(environmentId: EnvironmentId, viewer: string) {
  const prepared = usePreparedConnection(environmentId);
  const query = useEnvironmentQuery(desktopStreamAccessAtom(environmentId)(viewer));
  const access = query.data && query.error === null && Option.isSome(prepared) ? query.data : null;
  return { access, error: query.error, refresh: query.refresh };
}
