import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { PrimaryConnectionTarget, type EnvironmentPresentation } from "../connection/index.ts";
import {
  createWorkspaceConnectionAtoms,
  leftOutEnvironmentIds,
  type WorkspaceEnvironment,
} from "./workspace.ts";

function machine(id: string, overrides: Partial<WorkspaceEnvironment>): WorkspaceEnvironment {
  return {
    environmentId: id as EnvironmentId,
    environmentLabel: id,
    displayUrl: id,
    isRelayManaged: false,
    isEnabled: true,
    isPinned: false,
    connectionState: "connecting",
    connectionError: null,
    connectionErrorTraceId: null,
    ...overrides,
  };
}

describe("leftOutEnvironmentIds", () => {
  const laptop = machine("laptop", { isExpectedOffline: true });

  it("leaves out an expected-offline machine next to one that can connect", () => {
    expect(
      leftOutEnvironmentIds([laptop, machine("server", { connectionState: "connected" })]),
    ).toEqual(new Set([laptop.environmentId]));
  });

  it("keeps an expected-offline machine when the other one awaits approval", () => {
    const pending = machine("server", { connectionState: "reconnecting", awaitingApproval: true });
    expect(leftOutEnvironmentIds([laptop, pending])).toEqual(new Set());
  });
});

describe("createWorkspaceConnectionAtoms", () => {
  it("keeps stateAtom referentially stable when presentation churn leaves connection state unchanged", () => {
    const envId = EnvironmentId.make("env-1");
    const makeEntry = (label: string) => ({
      target: new PrimaryConnectionTarget({
        environmentId: envId,
        label,
        httpBaseUrl: "https://example.test",
        wsBaseUrl: "wss://example.test",
      }),
      enabled: true,
      profile: Option.none(),
    });
    const catalogAtom = Atom.make({
      isReady: true,
      entries: new Map([[envId, makeEntry("Mac")]]),
    });
    const networkAtom = Atom.make<"online" | "offline" | "unknown">("online");
    const presentationAtom = Atom.make<EnvironmentPresentation | null>({
      entry: makeEntry("Mac"),
      connection: { phase: "connected", error: null, traceId: null },
      serverConfig: null,
      refusedRouteIds: [],
    });
    const workspace = createWorkspaceConnectionAtoms({
      catalogValueAtom: catalogAtom,
      networkStatusValueAtom: networkAtom,
      presentationAtom: () => presentationAtom,
    });
    const registry = AtomRegistry.make();
    let notifications = 0;
    const stop = registry.subscribe(workspace.stateAtom, () => {
      notifications += 1;
    });
    try {
      const initial = registry.get(workspace.stateAtom);
      // Rename triggers environmentsAtom update, but WorkspaceConnectionState is unchanged.
      const renamedEntry = makeEntry("Studio Mac");
      registry.set(catalogAtom, {
        isReady: true,
        entries: new Map([[envId, renamedEntry]]),
      });
      registry.set(presentationAtom, {
        entry: renamedEntry,
        connection: { phase: "connected", error: null, traceId: null },
        serverConfig: null,
        refusedRouteIds: [],
      });
      expect(registry.get(workspace.stateAtom)).toBe(initial);
      expect(notifications).toBe(0);
    } finally {
      stop();
      registry.dispose();
    }
  });
});
