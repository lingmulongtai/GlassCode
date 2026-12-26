import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DESKTOP_STREAM_BASE_PATH } from "@t3tools/contracts/desktopStream";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { HttpClient } from "effect/http";
import * as Atom from "effect/reactivity/Atom";

import type { PreparedConnection } from "../connection/model.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { resolveDeviceHubAccess, type DeviceHubAccess } from "./deviceHubAccess.ts";
import { createAtomCommandScheduler, createEnvironmentRpcCommand } from "./runtime.ts";

export { type DeviceHubAccess };

export function createDesktopStreamEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { environmentId: string }) => environmentId,
  };
  return {
    listSources: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-stream:list-sources",
      tag: WS_METHODS.desktopStreamListSources,
      scheduler,
      concurrency,
    }),
    focusWindow: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:desktop-stream:focus-window",
      tag: WS_METHODS.desktopStreamFocusWindow,
      scheduler,
      concurrency,
    }),
  };
}

const resolveDesktopStreamAccess = Effect.fn("clientRuntime.state.resolveDesktopStreamAccess")(
  function* (prepared: PreparedConnection) {
    return yield* resolveDeviceHubAccess({
      prepared,
      hubBasePath: DESKTOP_STREAM_BASE_PATH,
    });
  },
);

/**
 * Per-viewer atom family resolving desktop stream WebSocket access (minting a fresh media ticket
 * for bearer/DPoP sessions, or reusing credentials for cookie sessions).
 */
export function createDesktopStreamAccessAtomFamily<R, E>(input: {
  readonly runtime: Atom.AtomRuntime<HttpClient.HttpClient | R, E>;
  readonly preparedConnectionAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<Option.Option<PreparedConnection>>;
}) {
  return Atom.family((environmentId: EnvironmentId) =>
    Atom.family((_viewer: string) =>
      input.runtime
        .atom((get) => {
          const prepared = Option.getOrNull(get(input.preparedConnectionAtom(environmentId)));
          return prepared === null ? Effect.never : resolveDesktopStreamAccess(prepared);
        })
        .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`desktop-stream-access:${environmentId}`)),
    ),
  );
}
