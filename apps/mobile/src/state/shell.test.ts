import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

const envId = EnvironmentId.make("offline-env");

const shellAtomState = vi.hoisted(() => ({
  status: "cached" as "empty" | "cached" | "synchronizing" | "live",
  hasSnapshot: true,
}));

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make({
        isReady: true,
        entries: new Map([["offline-env", { enabled: true }]]),
      }),
    },
  };
});
vi.mock("@t3tools/client-runtime/state/shell", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@t3tools/client-runtime/state/shell")>();
  const { Atom } = await import("effect/reactivity");
  return {
    ...actual,
    createEnvironmentShellAtoms: () => ({
      stateAtom: Atom.family(() => Atom.make(null)),
      stateValueAtom: Atom.family(() =>
        Atom.make(() => ({
          snapshot: shellAtomState.hasSnapshot ? Option.some({}) : Option.none(),
          status: shellAtomState.status,
          error: Option.none(),
          generation: 1,
          removedAt: new Map(),
        })),
      ),
      statusAtom: Atom.family(() => Atom.make(() => shellAtomState.status)),
      hasSnapshotAtom: Atom.family(() => Atom.make(() => shellAtomState.hasSnapshot)),
      commandHistoryAtom: Atom.family(() => Atom.make(undefined)),
    }),
    createEnvironmentSnapshotAtom: () => Atom.family(() => Atom.make(null)),
    createEnvironmentShellSummaryAtom: () => Atom.make(null),
  };
});

import { appAtomRegistry } from "./atom-registry";
import {
  cachedTriageEnvironmentIdsAtom,
  registerTriageOutboxAtoms,
  shellCachesReadAtom,
} from "./shell";

describe("mobile shell triage outbox integration", () => {
  it("waits for triage outbox hydration before shellCachesReadAtom becomes true", () => {
    const hydratedAtom = Atom.make(false);
    const pendingEnvironmentIdsAtom = Atom.make<ReadonlySet<EnvironmentId>>(
      new Set<EnvironmentId>(),
    );
    registerTriageOutboxAtoms({ hydratedAtom, pendingEnvironmentIdsAtom });

    expect(appAtomRegistry.get(shellCachesReadAtom)).toBe(false);

    appAtomRegistry.set(hydratedAtom, true);
    expect(appAtomRegistry.get(shellCachesReadAtom)).toBe(true);
  });

  it("includes cached shell and pending triage environments in cachedTriageEnvironmentIdsAtom", () => {
    const extraPendingId = EnvironmentId.make("pending-only-env");
    const hydratedAtom = Atom.make(true);
    const pendingEnvironmentIdsAtom = Atom.make<ReadonlySet<EnvironmentId>>(
      new Set([extraPendingId]),
    );
    registerTriageOutboxAtoms({ hydratedAtom, pendingEnvironmentIdsAtom });

    const ids = appAtomRegistry.get(cachedTriageEnvironmentIdsAtom);
    expect(ids.has(envId)).toBe(true);
    expect(ids.has(extraPendingId)).toBe(true);
  });
});
