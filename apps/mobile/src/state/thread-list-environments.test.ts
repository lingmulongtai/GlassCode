import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { createThreadListEnvironmentsAtom } from "./thread-list-environments";

function makeConfig(capabilities: Record<string, boolean> = {}): ServerConfig {
  return {
    providers: [{ instanceId: "codex", driver: "codex", enabled: true }],
    environment: { capabilities, platform: { machine: "laptop" } },
    settings: {},
  } as unknown as ServerConfig;
}

describe("createThreadListEnvironmentsAtom", () => {
  it("preserves settlement and snooze support for offline cached v2 environments without server config", () => {
    const offlineId = EnvironmentId.make("offline-env");
    const onlineId = EnvironmentId.make("online-env");
    const configs = Atom.make<ReadonlyMap<EnvironmentId, ServerConfig>>(
      new Map([[onlineId, makeConfig()]]),
    );
    const connected = Atom.make<ReadonlyArray<EnvironmentId>>([onlineId]);
    const cachedTriage = Atom.make<ReadonlySet<EnvironmentId>>(new Set([offlineId]));
    const atom = createThreadListEnvironmentsAtom(configs, connected, cachedTriage);
    const registry = AtomRegistry.make();
    registry.mount(atom);
    try {
      const initial = registry.get(atom);
      expect(initial.settlementEnvironmentIds.has(offlineId)).toBe(true);
      expect(initial.snoozeEnvironmentIds.has(offlineId)).toBe(true);
      expect(initial.settlementEnvironmentIds.has(onlineId)).toBe(true);
      expect(initial.pinningEnvironmentIds.has(offlineId)).toBe(false);

      // Equal cached set preserves referential identity.
      registry.set(cachedTriage, new Set([offlineId]));
      expect(registry.get(atom)).toBe(initial);

      // Explicit server config false overrides the cached v2 fallback.
      registry.set(
        configs,
        new Map([
          [onlineId, makeConfig()],
          [offlineId, makeConfig({ threadSettlement: false, threadSnooze: false })],
        ]),
      );
      const explicitFalse = registry.get(atom);
      expect(explicitFalse.settlementEnvironmentIds.has(offlineId)).toBe(false);
      expect(explicitFalse.snoozeEnvironmentIds.has(offlineId)).toBe(false);

      // Evicting server config restores offline cached v2 support.
      registry.set(configs, new Map([[onlineId, makeConfig()]]));
      const evicted = registry.get(atom);
      expect(evicted.settlementEnvironmentIds.has(offlineId)).toBe(true);
      expect(evicted.snoozeEnvironmentIds.has(offlineId)).toBe(true);
    } finally {
      registry.dispose();
    }
  });
});
