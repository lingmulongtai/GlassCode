import {
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type EnvironmentMachineKind,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

export type ThreadListProvider = Pick<
  ServerProvider,
  "instanceId" | "driver" | "enabled" | "displayName" | "accentColor" | "iconUrl"
>;

const EMPTY_ENVIRONMENT_IDS: ReadonlySet<EnvironmentId> = new Set();

function sameEnvironmentIdSet(
  left: ReadonlySet<EnvironmentId>,
  right: ReadonlySet<EnvironmentId>,
): boolean {
  return left.size === right.size && [...left].every((id) => right.has(id));
}

function selectEnvironment(config: ServerConfig, isConnected: boolean) {
  return {
    isConnected,
    providers: config.providers.map(
      ({ instanceId, driver, enabled, displayName, accentColor, iconUrl }) => ({
        instanceId,
        driver,
        enabled,
        displayName,
        accentColor,
        iconUrl,
      }),
    ),
    machineKind: resolveEnvironmentMachineKind(config),
    capabilities: config.environment.capabilities,
    snoozePresets: config.settings.snoozePresets,
  };
}

type ListEnvironment = ReturnType<typeof selectEnvironment>;

function sameProviders(
  left: ReadonlyArray<ThreadListProvider>,
  right: ReadonlyArray<ThreadListProvider>,
) {
  return (
    left.length === right.length &&
    left.every((provider, index) => {
      const other = right[index]!;
      return (
        provider.instanceId === other.instanceId &&
        provider.driver === other.driver &&
        provider.enabled === other.enabled &&
        provider.displayName === other.displayName &&
        provider.accentColor === other.accentColor &&
        provider.iconUrl === other.iconUrl
      );
    })
  );
}

function collectEnvironments(
  environments: ReadonlyMap<EnvironmentId, ListEnvironment>,
  cachedTriageEnvironmentIds: ReadonlySet<EnvironmentId>,
) {
  const providersByEnvironmentId = new Map<EnvironmentId, ReadonlyArray<ThreadListProvider>>();
  const machineByEnvironmentId = new Map<EnvironmentId, EnvironmentMachineKind>();
  // Every protocol-2 server supports these thread actions; they only wait for its config.
  const loadedEnvironmentIds = new Set<EnvironmentId>();
  const settlementEnvironmentIds = new Set<EnvironmentId>();
  const snoozeEnvironmentIds = new Set<EnvironmentId>();
  const autoSettleOptOutEnvironmentIds = new Set<EnvironmentId>();
  const reorderableEnvironmentIds = new Set<EnvironmentId>();
  const snoozePresetsByEnvironmentId = new Map<EnvironmentId, ListEnvironment["snoozePresets"]>();
  for (const [
    id,
    { providers, machineKind, capabilities, isConnected, snoozePresets },
  ] of environments) {
    providersByEnvironmentId.set(id, providers);
    snoozePresetsByEnvironmentId.set(id, snoozePresets);
    machineByEnvironmentId.set(id, machineKind);
    loadedEnvironmentIds.add(id);
    if (capabilities.threadSettlement !== false) settlementEnvironmentIds.add(id);
    if (capabilities.threadSnooze !== false) snoozeEnvironmentIds.add(id);
    if (capabilities.threadAutoSettleOptOut === true) autoSettleOptOutEnvironmentIds.add(id);
    if (isConnected) reorderableEnvironmentIds.add(id);
  }
  // Offline v2 environments with cached rows or pending triage entries stay settleable and
  // snoozable by default until an explicit server config reports otherwise.
  for (const id of cachedTriageEnvironmentIds) {
    if (environments.has(id)) continue;
    settlementEnvironmentIds.add(id);
    snoozeEnvironmentIds.add(id);
  }
  return {
    providersByEnvironmentId,
    machineByEnvironmentId,
    settlementEnvironmentIds,
    snoozeEnvironmentIds,
    pinningEnvironmentIds: loadedEnvironmentIds,
    autoSettleOptOutEnvironmentIds,
    pinReorderEnvironmentIds: reorderableEnvironmentIds,
    activeReorderEnvironmentIds: reorderableEnvironmentIds,
    titleRegenerationEnvironmentIds: loadedEnvironmentIds,
    snoozePresetsByEnvironmentId,
  };
}

export function createThreadListEnvironmentsAtom(
  configsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, ServerConfig>>,
  connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>,
  cachedTriageEnvironmentIdsAtom?: Atom.Atom<ReadonlySet<EnvironmentId>>,
) {
  let previous = new Map<EnvironmentId, ListEnvironment>();
  let previousCachedTriageIds: ReadonlySet<EnvironmentId> = EMPTY_ENVIRONMENT_IDS;
  let result = collectEnvironments(previous, previousCachedTriageIds);
  return Atom.make((get) => {
    const configs = get(configsAtom);
    const connectedEnvironmentIds = new Set(get(connectedEnvironmentIdsAtom));
    const cachedTriageIds =
      cachedTriageEnvironmentIdsAtom === undefined
        ? EMPTY_ENVIRONMENT_IDS
        : get(cachedTriageEnvironmentIdsAtom);
    const next = new Map<EnvironmentId, ListEnvironment>();
    let changed =
      configs.size !== previous.size ||
      !sameEnvironmentIdSet(previousCachedTriageIds, cachedTriageIds);
    for (const [id, config] of configs) {
      const selected = selectEnvironment(config, connectedEnvironmentIds.has(id));
      const prior = previous.get(id);
      if (prior && sameProviders(prior.providers, selected.providers)) {
        selected.providers = prior.providers;
      }
      if (prior && JSON.stringify(prior.snoozePresets) === JSON.stringify(selected.snoozePresets)) {
        selected.snoozePresets = prior.snoozePresets;
      }
      const unchanged =
        prior &&
        prior.providers === selected.providers &&
        prior.machineKind === selected.machineKind &&
        prior.isConnected === selected.isConnected &&
        prior.snoozePresets === selected.snoozePresets &&
        (prior.capabilities.threadAutoSettleOptOut === true) ===
          (selected.capabilities.threadAutoSettleOptOut === true) &&
        (prior.capabilities.threadSettlement !== false) ===
          (selected.capabilities.threadSettlement !== false) &&
        (prior.capabilities.threadSnooze !== false) ===
          (selected.capabilities.threadSnooze !== false);
      next.set(id, unchanged ? prior : selected);
      if (!unchanged) changed = true;
    }
    if (changed) {
      previous = next;
      previousCachedTriageIds = cachedTriageIds;
      result = collectEnvironments(next, cachedTriageIds);
    }
    return result;
  }).pipe(Atom.withLabel("thread-list-environments"));
}
