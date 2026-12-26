import {
  managedNightlyDeniedMessage,
  managedUpdatesDenial,
} from "@t3tools/client-runtime/contract-labels";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { ServerUpdateStage, ServerUpdateState } from "@t3tools/client-runtime/state/server";
import {
  AuthProvidersManageScope,
  sessionGrantsScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ExecutionEnvironmentCapabilities,
  ExecutionEnvironmentDescriptor,
  ServerSelfUpdateCapability,
} from "@t3tools/contracts/environment";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { cliReleaseChannelOf, type CliReleaseChannel } from "@t3tools/shared/cliRelease";
import { compareSemverVersions } from "@t3tools/shared/semver";
import { AsyncResult } from "effect/reactivity";
import { msg, part, plural } from "gt-react-native";
import { useSyncExternalStore } from "react";

import { m, type MessageResolver } from "../../i18n/messages";
import {
  canMaintainEnvironment,
  canUpdateEnvironmentProvider,
  findEnvironmentUpdate,
  supportsEnvironmentUpdate,
} from "./environment-maintenance";

export const FLEET_RELEASE_CACHE_TTL_MS = 5 * 60_000;
export const FLEET_RELEASE_CHECK_TIMEOUT_MS = 20_000;

// Sentinel below every real release so one lookup yields the channel's newest version for all hosts.
const CHANNEL_PROBE_VERSION: Record<CliReleaseChannel, string> = {
  stable: "0.0.0",
  nightly: "0.0.0-nightly.00000000.0",
  preview: "0.0.0-preview.00000000.0",
};

export interface UpdatableProviderPlan {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly displayName: string;
  readonly currentVersion: string | null;
  readonly latestVersion: string;
}

export interface MachineUpdatePlan {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly serverVersion: string | null;
  readonly targetServerVersion: string | null;
  readonly canUpdateServer: boolean;
  readonly serverSelfUpdateKind?: ServerSelfUpdateCapability | undefined;
  readonly updatableProviders: ReadonlyArray<UpdatableProviderPlan>;
  readonly canUpdateProviders: boolean;
  readonly serverUpdating: boolean;
  readonly providerUpdating: boolean;
  readonly outdated: boolean;
  readonly managedDenial: string | null;
}

export interface FleetUpdateSummary {
  readonly machines: ReadonlyArray<MachineUpdatePlan>;
  readonly serverUpdateCount: number;
  readonly providerUpdateCount: number;
  readonly totalUpdateCount: number;
  readonly updatableMachineCount: number;
}

export interface FleetEnvironmentInput {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connected: boolean;
  readonly outdated: boolean;
  readonly config: Pick<ServerConfig, "environment" | "providers" | "managedPolicy"> | null;
  readonly session: AuthSessionState | null;
  readonly sessionFailed?: boolean;
  readonly canManageProviders?: boolean;
  readonly updateState: ServerUpdateState;
  readonly outdatedDescriptor?: Pick<
    ExecutionEnvironmentDescriptor,
    "serverVersion" | "capabilities"
  > | null;
}

export interface CachedChannelRelease {
  readonly channel: CliReleaseChannel;
  readonly latestVersion: string | null;
  readonly checkedAt: number;
}

export interface CachedOutdatedDescriptor {
  readonly environmentId: EnvironmentId;
  readonly serverVersion: string;
  readonly capabilities: ExecutionEnvironmentCapabilities;
  readonly checkedAt: number;
}

export interface CachedReleaseLookup {
  readonly channelReleases?: Readonly<
    Partial<Record<CliReleaseChannel, Pick<CachedChannelRelease, "latestVersion">>>
  >;
  readonly targetVersionsByEnv?: Readonly<Record<string, string | null | undefined>>;
}

export type FleetUpdatePhase = "idle" | "checking" | "updating" | "done" | "error";

export type MachineRunStage =
  | "queued"
  | "updating-providers"
  | "updating-server"
  | "done"
  | "failed";

export interface MachineRunProgress {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly stage: MachineRunStage;
  readonly activeProviderName: string | null;
  readonly targetServerVersion: string | null;
  readonly updatedServer: boolean;
  readonly updatedProviders: number;
  readonly failures: ReadonlyArray<string>;
}

export interface FleetUpdateRunResult {
  readonly updatedServers: number;
  readonly updatedProviders: number;
  readonly updatedMachines: number;
  readonly failures: ReadonlyArray<string>;
}

export interface FleetUpdatesStoreState {
  readonly phase: FleetUpdatePhase;
  readonly runStage: "providers" | "servers" | null;
  readonly channelReleases: Readonly<Partial<Record<CliReleaseChannel, CachedChannelRelease>>>;
  readonly outdatedDescriptors: Readonly<Record<string, CachedOutdatedDescriptor>>;
  readonly checkError: string | null;
  readonly lastCheckedAt: number | null;
  readonly activeMachineIds: ReadonlyArray<EnvironmentId>;
  readonly machineProgress: Readonly<Record<string, MachineRunProgress>>;
  readonly lastResult: FleetUpdateRunResult | null;
}

export interface CheckFleetServerReleasesOptions {
  readonly force?: boolean;
  readonly signal?: AbortSignal;
  readonly findUpdate?: (currentVersion: string, signal: AbortSignal) => Promise<string | null>;
  readonly now?: () => number;
  readonly outdatedEnvironments?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label?: string;
    readonly describe: () => Promise<Pick<
      ExecutionEnvironmentDescriptor,
      "serverVersion" | "capabilities"
    > | null>;
  }>;
  readonly refreshProviders?: ReadonlyArray<{
    readonly label: string;
    readonly refresh: () => Promise<AtomCommandResult<unknown, unknown>>;
  }>;
}

export interface FleetServerReleaseCheckResult {
  readonly targetVersionsByEnv: Readonly<Record<string, string | null>>;
  readonly latestByChannel: Readonly<Partial<Record<CliReleaseChannel, string | null>>>;
  readonly errors: ReadonlyArray<string>;
}

export interface FleetUpdateExecutors {
  readonly canManageProviders: (environmentId: EnvironmentId) => boolean;
  readonly canMaintainServer: (environmentId: EnvironmentId) => boolean;
  readonly updateProvider: (target: {
    readonly environmentId: EnvironmentId;
    readonly provider: ProviderDriverKind;
    readonly instanceId: ProviderInstanceId;
  }) => Promise<AtomCommandResult<{ readonly providers: ReadonlyArray<ServerProvider> }, unknown>>;
  readonly updateServer: (target: {
    readonly environmentId: EnvironmentId;
    readonly targetVersion: string;
  }) => Promise<AtomCommandResult<{ readonly targetVersion: string }, unknown>>;
  readonly updateOutdatedServer: (target: {
    readonly environmentId: EnvironmentId;
    readonly targetVersion: string;
    readonly fromVersion?: string;
  }) => Promise<AtomCommandResult<{ readonly targetVersion: string }, unknown>>;
}

export interface RunFleetUpdateOptions {
  readonly resolve?: MessageResolver;
}

const INITIAL_STORE_STATE: FleetUpdatesStoreState = {
  phase: "idle",
  runStage: null,
  channelReleases: {},
  outdatedDescriptors: {},
  checkError: null,
  lastCheckedAt: null,
  activeMachineIds: [],
  machineProgress: {},
  lastResult: null,
};

let storeState: FleetUpdatesStoreState = INITIAL_STORE_STATE;
const listeners = new Set<() => void>();
const inFlightChannelChecks = new Map<CliReleaseChannel, Promise<CachedChannelRelease>>();
let activeRunPromise: Promise<FleetUpdateRunResult> | null = null;

function setStoreState(updater: (current: FleetUpdatesStoreState) => FleetUpdatesStoreState): void {
  storeState = updater(storeState);
  for (const listener of listeners) {
    listener();
  }
}

export function getFleetUpdatesStoreState(): FleetUpdatesStoreState {
  return storeState;
}

export function subscribeFleetUpdatesStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFleetUpdatesState(): FleetUpdatesStoreState {
  return useSyncExternalStore(
    subscribeFleetUpdatesStore,
    getFleetUpdatesStoreState,
    getFleetUpdatesStoreState,
  );
}

export function clearFleetUpdateFeedback(): void {
  setStoreState((current) => ({
    ...current,
    phase: current.phase === "done" || current.phase === "error" ? "idle" : current.phase,
    checkError: null,
    lastResult: null,
    machineProgress: current.phase === "updating" ? current.machineProgress : {},
  }));
}

export function resetFleetUpdatesStoreForTesting(): void {
  inFlightChannelChecks.clear();
  activeRunPromise = null;
  storeState = INITIAL_STORE_STATE;
  for (const listener of listeners) {
    listener();
  }
}

export function resolveTargetServerVersion(
  currentVersion: string | null | undefined,
  latestChannelVersion: string | null | undefined,
): string | null {
  if (!currentVersion || !latestChannelVersion) return null;
  if (cliReleaseChannelOf(currentVersion) !== cliReleaseChannelOf(latestChannelVersion)) {
    return null;
  }
  return compareSemverVersions(latestChannelVersion, currentVersion) > 0
    ? latestChannelVersion
    : null;
}

export function hasActionableMachineUpdates(machine: MachineUpdatePlan): boolean {
  return (
    machine.canUpdateServer || (machine.canUpdateProviders && machine.updatableProviders.length > 0)
  );
}

export function planEnvironmentFleetUpdates(
  environments: ReadonlyArray<FleetEnvironmentInput>,
  cachedReleases?: CachedReleaseLookup,
  resolve: MessageResolver = m,
): FleetUpdateSummary {
  const machines: MachineUpdatePlan[] = [];
  let serverUpdateCount = 0;
  let providerUpdateCount = 0;
  let updatableMachineCount = 0;

  for (const env of environments) {
    const serverVersion = env.outdated
      ? (env.outdatedDescriptor?.serverVersion ?? env.config?.environment.serverVersion ?? null)
      : (env.config?.environment.serverVersion ?? null);
    const capabilities = env.outdated
      ? (env.outdatedDescriptor?.capabilities ?? env.config?.environment.capabilities)
      : env.config?.environment.capabilities;
    const serverUpdating = env.updateState.status === "running";

    const baseManagedDenial = managedUpdatesDenial(env.config?.managedPolicy, resolve) ?? null;

    let rawTargetVersion: string | null = null;
    if (baseManagedDenial === null) {
      const envOverrides = cachedReleases?.targetVersionsByEnv;
      if (
        envOverrides !== undefined &&
        Object.prototype.hasOwnProperty.call(envOverrides, env.environmentId)
      ) {
        const overrideVersion = envOverrides[env.environmentId] ?? null;
        rawTargetVersion =
          serverVersion !== null
            ? resolveTargetServerVersion(serverVersion, overrideVersion)
            : overrideVersion;
      } else if (serverVersion !== null) {
        const channel = cliReleaseChannelOf(serverVersion);
        const cachedChannel = cachedReleases?.channelReleases?.[channel];
        rawTargetVersion = resolveTargetServerVersion(serverVersion, cachedChannel?.latestVersion);
      }
    }

    const managedPolicy = env.config?.managedPolicy;
    const nightlyDenial =
      baseManagedDenial === null &&
      rawTargetVersion !== null &&
      managedPolicy !== undefined &&
      managedPolicy.limits?.updates?.allowNightly === false &&
      cliReleaseChannelOf(rawTargetVersion) !== "stable"
        ? managedNightlyDeniedMessage(managedPolicy.organization, resolve)
        : null;
    const managedDenial = baseManagedDenial ?? nightlyDenial;
    const targetServerVersion = managedDenial !== null ? null : rawTargetVersion;

    const canMaintain = env.outdated
      ? true
      : !env.sessionFailed && canMaintainEnvironment(env.session, env.connected);
    const supportsUpdate = capabilities !== undefined && supportsEnvironmentUpdate(capabilities);
    const canUpdateServer =
      targetServerVersion !== null &&
      managedDenial === null &&
      canMaintain &&
      supportsUpdate &&
      !serverUpdating &&
      (env.connected || env.outdated);

    const canUpdateProviders =
      env.outdated || !env.connected || env.config === null
        ? false
        : env.canManageProviders !== undefined
          ? env.canManageProviders
          : !env.sessionFailed &&
            env.session?.authenticated === true &&
            sessionGrantsScope(env.session, AuthProvidersManageScope);

    const providers =
      env.connected && !env.outdated && env.config !== null ? env.config.providers : [];
    const providerUpdating = providers.some(
      (provider) =>
        provider.updateState?.status === "running" || provider.updateState?.status === "queued",
    );

    const updatableProviders: UpdatableProviderPlan[] = [];
    for (const provider of providers) {
      if (!provider.enabled || !canUpdateEnvironmentProvider(provider)) continue;
      const latestVersion = provider.versionAdvisory?.latestVersion;
      if (!latestVersion) continue;
      updatableProviders.push({
        instanceId: provider.instanceId,
        driver: provider.driver,
        displayName:
          provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver,
        currentVersion:
          provider.installedVersion ??
          provider.version ??
          provider.versionAdvisory?.currentVersion ??
          null,
        latestVersion,
      });
    }

    const plan: MachineUpdatePlan = {
      environmentId: env.environmentId,
      label: env.label,
      serverVersion,
      targetServerVersion,
      canUpdateServer,
      ...(capabilities?.serverSelfUpdate !== undefined
        ? { serverSelfUpdateKind: capabilities.serverSelfUpdate }
        : {}),
      updatableProviders,
      canUpdateProviders,
      serverUpdating,
      providerUpdating,
      outdated: env.outdated,
      managedDenial,
    };

    machines.push(plan);

    const actionableProviders = plan.canUpdateProviders ? plan.updatableProviders.length : 0;
    if (plan.canUpdateServer) serverUpdateCount += 1;
    providerUpdateCount += actionableProviders;
    if (plan.canUpdateServer || actionableProviders > 0) updatableMachineCount += 1;
  }

  return {
    machines,
    serverUpdateCount,
    providerUpdateCount,
    totalUpdateCount: serverUpdateCount + providerUpdateCount,
    updatableMachineCount,
  };
}

function normalizeVersionsInput(
  versionsByEnv:
    | Readonly<Record<string, string | null | undefined>>
    | ReadonlyMap<EnvironmentId, string | null | undefined>,
): Map<string, string> {
  const normalized = new Map<string, string>();
  if (versionsByEnv instanceof Map) {
    for (const [environmentId, version] of versionsByEnv.entries()) {
      if (typeof version === "string" && version.trim().length > 0) {
        normalized.set(environmentId, version.trim());
      }
    }
    return normalized;
  }
  for (const [environmentId, version] of Object.entries(versionsByEnv)) {
    if (typeof version === "string" && version.trim().length > 0) {
      normalized.set(environmentId, version.trim());
    }
  }
  return normalized;
}

function formatThrownError(cause: unknown, fallback: string, resolve: MessageResolver = m): string {
  if (cause instanceof Error) {
    return errorDisplayMessage(cause, resolve) ?? (cause.message || fallback);
  }
  return fallback;
}

async function fetchChannelLatestRelease(
  channel: CliReleaseChannel,
  findUpdate: (currentVersion: string, signal: AbortSignal) => Promise<string | null>,
  now: () => number,
  externalSignal?: AbortSignal,
): Promise<CachedChannelRelease> {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onExternalAbort);
    }
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(m(msg`Checking for updates timed out. Try again.`)));
  }, FLEET_RELEASE_CHECK_TIMEOUT_MS);

  try {
    const latestVersion = await findUpdate(CHANNEL_PROBE_VERSION[channel], controller.signal);
    return {
      channel,
      latestVersion,
      checkedAt: now(),
    };
  } catch (error) {
    if (timedOut) {
      throw new Error(m(msg`Checking for updates timed out. Try again.`), { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

export async function checkFleetServerReleases(
  versionsByEnv:
    | Readonly<Record<string, string | null | undefined>>
    | ReadonlyMap<EnvironmentId, string | null | undefined>,
  options?: CheckFleetServerReleasesOptions,
): Promise<FleetServerReleaseCheckResult> {
  const force = options?.force === true;
  const now = options?.now ?? Date.now;
  const findUpdate = options?.findUpdate ?? findEnvironmentUpdate;
  const resolvedVersions = normalizeVersionsInput(versionsByEnv);
  const errors: string[] = [];

  const outdatedEnvironments = options?.outdatedEnvironments ?? [];
  const refreshProviders = options?.refreshProviders ?? [];

  const needsOutdatedDescribe = outdatedEnvironments.some((env) => {
    const cached = storeState.outdatedDescriptors[env.environmentId];
    return force || cached === undefined || now() - cached.checkedAt >= FLEET_RELEASE_CACHE_TTL_MS;
  });

  const initialChannels = new Set<CliReleaseChannel>();
  for (const version of resolvedVersions.values()) {
    initialChannels.add(cliReleaseChannelOf(version));
  }
  for (const env of outdatedEnvironments) {
    const cached = storeState.outdatedDescriptors[env.environmentId];
    if (!force && cached !== undefined && now() - cached.checkedAt < FLEET_RELEASE_CACHE_TTL_MS) {
      initialChannels.add(cliReleaseChannelOf(cached.serverVersion));
    }
  }
  const hasUncachedInitialChannel = Array.from(initialChannels).some((channel) => {
    const cached = storeState.channelReleases[channel];
    return force || cached === undefined || now() - cached.checkedAt >= FLEET_RELEASE_CACHE_TTL_MS;
  });

  const willDoNetworkWork =
    needsOutdatedDescribe || hasUncachedInitialChannel || refreshProviders.length > 0;

  if (!willDoNetworkWork) {
    for (const env of outdatedEnvironments) {
      const cached = storeState.outdatedDescriptors[env.environmentId];
      if (cached !== undefined) {
        resolvedVersions.set(env.environmentId, cached.serverVersion);
      }
    }
    const latestByChannel: Partial<Record<CliReleaseChannel, string | null>> = {};
    for (const channel of initialChannels) {
      latestByChannel[channel] = storeState.channelReleases[channel]?.latestVersion ?? null;
    }
    const targetVersionsByEnv: Record<string, string | null> = {};
    for (const [environmentId, currentVersion] of resolvedVersions.entries()) {
      const channel = cliReleaseChannelOf(currentVersion);
      targetVersionsByEnv[environmentId] = resolveTargetServerVersion(
        currentVersion,
        latestByChannel[channel],
      );
    }
    return {
      targetVersionsByEnv,
      latestByChannel,
      errors,
    };
  }

  if (storeState.phase !== "updating") {
    setStoreState((current) =>
      current.phase === "updating"
        ? current
        : {
            ...current,
            phase: "checking",
            checkError: null,
          },
    );
  }

  // Describe outdated hosts first so their channel participates in the same deduplicated fetch.
  if (outdatedEnvironments.length > 0) {
    const nextDescriptors: Record<string, CachedOutdatedDescriptor> = {};
    await Promise.all(
      outdatedEnvironments.map(async (env) => {
        const cached = storeState.outdatedDescriptors[env.environmentId];
        if (
          !force &&
          cached !== undefined &&
          now() - cached.checkedAt < FLEET_RELEASE_CACHE_TTL_MS
        ) {
          resolvedVersions.set(env.environmentId, cached.serverVersion);
          return;
        }
        try {
          const descriptor = await env.describe();
          if (descriptor !== null) {
            nextDescriptors[env.environmentId] = {
              environmentId: env.environmentId,
              serverVersion: descriptor.serverVersion,
              capabilities: descriptor.capabilities,
              checkedAt: now(),
            };
            resolvedVersions.set(env.environmentId, descriptor.serverVersion);
          }
        } catch (error) {
          const message = formatThrownError(error, m(msg`Could not check for updates.`));
          errors.push(env.label ? `${env.label}: ${message}` : message);
        }
      }),
    );
    if (Object.keys(nextDescriptors).length > 0) {
      setStoreState((current) => ({
        ...current,
        outdatedDescriptors: {
          ...current.outdatedDescriptors,
          ...nextDescriptors,
        },
      }));
    }
  }

  const channels = new Set<CliReleaseChannel>();
  for (const version of resolvedVersions.values()) {
    channels.add(cliReleaseChannelOf(version));
  }

  const latestByChannel: Partial<Record<CliReleaseChannel, string | null>> = {};
  const updatedChannelEntries: Partial<Record<CliReleaseChannel, CachedChannelRelease>> = {};

  const channelTask = Promise.all(
    Array.from(channels).map(async (channel) => {
      const cached = storeState.channelReleases[channel];
      if (!force && cached !== undefined && now() - cached.checkedAt < FLEET_RELEASE_CACHE_TTL_MS) {
        latestByChannel[channel] = cached.latestVersion;
        return;
      }

      let requestPromise = !force ? inFlightChannelChecks.get(channel) : undefined;
      if (requestPromise === undefined) {
        const created = fetchChannelLatestRelease(
          channel,
          findUpdate,
          now,
          options?.signal,
        ).finally(() => {
          if (inFlightChannelChecks.get(channel) === created) {
            inFlightChannelChecks.delete(channel);
          }
        });
        inFlightChannelChecks.set(channel, created);
        requestPromise = created;
      }

      try {
        const entry = await requestPromise;
        latestByChannel[channel] = entry.latestVersion;
        updatedChannelEntries[channel] = entry;
      } catch (error) {
        errors.push(formatThrownError(error, m(msg`Could not check for updates.`)));
      }
    }),
  );

  const providerRefreshTask = Promise.all(
    refreshProviders.map(async (target) => {
      try {
        const result = await target.refresh();
        if (AsyncResult.isFailure(result) && !isAtomCommandInterrupted(result)) {
          const cause = squashAtomCommandFailure(result);
          const message = formatThrownError(cause, m(msg`Could not refresh providers.`));
          errors.push(`${target.label}: ${message}`);
        }
      } catch (error) {
        const message = formatThrownError(error, m(msg`Could not refresh providers.`));
        errors.push(`${target.label}: ${message}`);
      }
    }),
  );

  await Promise.all([channelTask, providerRefreshTask]);

  const targetVersionsByEnv: Record<string, string | null> = {};
  for (const [environmentId, currentVersion] of resolvedVersions.entries()) {
    const channel = cliReleaseChannelOf(currentVersion);
    targetVersionsByEnv[environmentId] = resolveTargetServerVersion(
      currentVersion,
      latestByChannel[channel],
    );
  }

  const completedAt = now();
  const hasAnyChannelUpdate = Object.keys(updatedChannelEntries).length > 0;
  const checkError = errors.length > 0 ? errors.join("\n") : null;

  setStoreState((current) => {
    const nextPhase: FleetUpdatePhase =
      current.phase === "updating"
        ? "updating"
        : checkError !== null
          ? "error"
          : current.phase === "checking"
            ? "idle"
            : current.phase;
    return {
      ...current,
      phase: nextPhase,
      channelReleases: hasAnyChannelUpdate
        ? { ...current.channelReleases, ...updatedChannelEntries }
        : current.channelReleases,
      checkError,
      lastCheckedAt:
        resolvedVersions.size > 0 || refreshProviders.length > 0
          ? completedAt
          : current.lastCheckedAt,
    };
  });

  return {
    targetVersionsByEnv,
    latestByChannel,
    errors,
  };
}

function updateMachineProgress(
  environmentId: EnvironmentId,
  patch: Partial<MachineRunProgress>,
): void {
  setStoreState((current) => {
    const existing = current.machineProgress[environmentId];
    if (!existing) return current;
    return {
      ...current,
      machineProgress: {
        ...current.machineProgress,
        [environmentId]: {
          ...existing,
          ...patch,
        },
      },
    };
  });
}

async function executeFleetUpdateRun(
  targets: ReadonlyArray<MachineUpdatePlan>,
  executors: FleetUpdateExecutors,
  resolve: MessageResolver,
): Promise<FleetUpdateRunResult> {
  const initialProgress: Record<string, MachineRunProgress> = {};
  for (const machine of targets) {
    initialProgress[machine.environmentId] = {
      environmentId: machine.environmentId,
      label: machine.label,
      stage: "queued",
      activeProviderName: null,
      targetServerVersion: machine.canUpdateServer ? machine.targetServerVersion : null,
      updatedServer: false,
      updatedProviders: 0,
      failures: [],
    };
  }

  const hasProvidersPhase = targets.some(
    (machine) => machine.canUpdateProviders && machine.updatableProviders.length > 0,
  );

  setStoreState((current) => ({
    ...current,
    phase: "updating",
    runStage: hasProvidersPhase ? "providers" : "servers",
    checkError: null,
    lastResult: null,
    activeMachineIds: targets.map((machine) => machine.environmentId),
    machineProgress: initialProgress,
  }));

  const failures: string[] = [];
  const machineFailures = new Map<EnvironmentId, string[]>();
  const machineUpdatedProviders = new Map<EnvironmentId, number>();
  const updatedMachineIds = new Set<EnvironmentId>();
  let updatedProvidersTotal = 0;
  let updatedServersTotal = 0;

  const recordFailure = (environmentId: EnvironmentId, line: string) => {
    failures.push(line);
    const list = machineFailures.get(environmentId) ?? [];
    list.push(line);
    machineFailures.set(environmentId, list);
  };

  // Phase 1: Update all provider/agent CLIs first (parallel across machines, sequential per machine)
  // so no server restart can interrupt an in-flight agent CLI installation.
  const providerMachines = targets.filter(
    (machine) => machine.canUpdateProviders && machine.updatableProviders.length > 0,
  );
  if (providerMachines.length > 0) {
    await Promise.all(
      providerMachines.map(async (machine) => {
        let machineProviderSuccesses = 0;
        for (const provider of machine.updatableProviders) {
          const itemLabel = `${machine.label} · ${provider.displayName}`;
          updateMachineProgress(machine.environmentId, {
            stage: "updating-providers",
            activeProviderName: provider.displayName,
          });

          if (!executors.canManageProviders(machine.environmentId)) {
            recordFailure(
              machine.environmentId,
              resolve(msg`${{ target: itemLabel }}: Missing permission to update providers.`),
            );
            break;
          }

          try {
            const result = await executors.updateProvider({
              environmentId: machine.environmentId,
              provider: provider.driver,
              instanceId: provider.instanceId,
            });
            if (isAtomCommandInterrupted(result)) {
              recordFailure(
                machine.environmentId,
                resolve(msg`${{ target: itemLabel }}: Update was interrupted.`),
              );
              continue;
            }
            if (AsyncResult.isFailure(result)) {
              const cause = squashAtomCommandFailure(result);
              const reason = formatThrownError(
                cause,
                resolve(msg`Provider update failed.`),
                resolve,
              );
              recordFailure(machine.environmentId, `${itemLabel}: ${reason}`);
              continue;
            }
            const updated = result.value.providers.find(
              (candidate) => candidate.instanceId === provider.instanceId,
            );
            const status = updated?.updateState?.status;
            if (status === "failed" || status === "unchanged") {
              const reason =
                updated?.updateState?.message ??
                (status === "unchanged"
                  ? resolve(msg`Provider still appears outdated.`)
                  : resolve(msg`Provider update failed.`));
              recordFailure(machine.environmentId, `${itemLabel}: ${reason}`);
              continue;
            }
            machineProviderSuccesses += 1;
            updatedProvidersTotal += 1;
            updatedMachineIds.add(machine.environmentId);
          } catch (error) {
            const reason = formatThrownError(error, resolve(msg`Provider update failed.`), resolve);
            recordFailure(machine.environmentId, `${itemLabel}: ${reason}`);
          }
        }

        machineUpdatedProviders.set(machine.environmentId, machineProviderSuccesses);
        const failuresForMachine = machineFailures.get(machine.environmentId) ?? [];
        if (!machine.canUpdateServer) {
          updateMachineProgress(machine.environmentId, {
            stage: failuresForMachine.length > 0 ? "failed" : "done",
            activeProviderName: null,
            updatedProviders: machineProviderSuccesses,
            failures: [...failuresForMachine],
          });
        } else {
          updateMachineProgress(machine.environmentId, {
            activeProviderName: null,
            updatedProviders: machineProviderSuccesses,
            failures: [...failuresForMachine],
          });
        }
      }),
    );
  }

  // Phase 2: Update T3 Code servers in parallel across independent machines.
  const serverMachines = targets.filter(
    (machine) => machine.canUpdateServer && machine.targetServerVersion !== null,
  );
  if (serverMachines.length > 0) {
    setStoreState((current) => ({
      ...current,
      runStage: "servers",
    }));

    await Promise.all(
      serverMachines.map(async (machine) => {
        const targetVersion = machine.targetServerVersion;
        if (!targetVersion) return;

        updateMachineProgress(machine.environmentId, {
          stage: "updating-server",
          activeProviderName: null,
          targetServerVersion: targetVersion,
        });

        let serverSucceeded = false;

        if (!machine.outdated && !executors.canMaintainServer(machine.environmentId)) {
          recordFailure(
            machine.environmentId,
            resolve(
              msg`${{ machine: machine.label }}: Missing permission to update this environment.`,
            ),
          );
        } else {
          try {
            const result = machine.outdated
              ? await executors.updateOutdatedServer({
                  environmentId: machine.environmentId,
                  targetVersion,
                  ...(machine.serverVersion !== null ? { fromVersion: machine.serverVersion } : {}),
                })
              : await executors.updateServer({
                  environmentId: machine.environmentId,
                  targetVersion,
                });

            if (isAtomCommandInterrupted(result)) {
              recordFailure(
                machine.environmentId,
                resolve(msg`${{ machine: machine.label }}: Server update was interrupted.`),
              );
            } else if (AsyncResult.isFailure(result)) {
              const cause = squashAtomCommandFailure(result);
              const reason = formatThrownError(cause, resolve(msg`Server update failed.`), resolve);
              recordFailure(machine.environmentId, `${machine.label}: ${reason}`);
            } else {
              serverSucceeded = true;
              updatedServersTotal += 1;
              updatedMachineIds.add(machine.environmentId);
              if (machine.outdated) {
                setStoreState((current) => {
                  if (!(machine.environmentId in current.outdatedDescriptors)) return current;
                  const nextDescriptors = { ...current.outdatedDescriptors };
                  delete nextDescriptors[machine.environmentId];
                  return {
                    ...current,
                    outdatedDescriptors: nextDescriptors,
                  };
                });
              }
            }
          } catch (error) {
            const reason = formatThrownError(error, resolve(msg`Server update failed.`), resolve);
            recordFailure(machine.environmentId, `${machine.label}: ${reason}`);
          }
        }

        const failuresForMachine = machineFailures.get(machine.environmentId) ?? [];
        updateMachineProgress(machine.environmentId, {
          stage: failuresForMachine.length > 0 ? "failed" : "done",
          updatedServer: serverSucceeded,
          updatedProviders: machineUpdatedProviders.get(machine.environmentId) ?? 0,
          failures: [...failuresForMachine],
        });
      }),
    );
  }

  const runResult: FleetUpdateRunResult = {
    updatedServers: updatedServersTotal,
    updatedProviders: updatedProvidersTotal,
    updatedMachines: updatedMachineIds.size,
    failures,
  };

  setStoreState((current) => ({
    ...current,
    phase: failures.length > 0 ? "error" : "done",
    runStage: null,
    activeMachineIds: [],
    lastResult: runResult,
  }));

  return runResult;
}

export function runFleetUpdate(
  machines: ReadonlyArray<MachineUpdatePlan>,
  executors: FleetUpdateExecutors,
  options?: RunFleetUpdateOptions,
): Promise<FleetUpdateRunResult> {
  if (activeRunPromise !== null) {
    return activeRunPromise;
  }

  const targets = machines.filter(hasActionableMachineUpdates);
  if (targets.length === 0) {
    return Promise.resolve({
      updatedServers: 0,
      updatedProviders: 0,
      updatedMachines: 0,
      failures: [],
    });
  }

  const resolve = options?.resolve ?? m;
  const run = executeFleetUpdateRun(targets, executors, resolve).finally(() => {
    if (activeRunPromise === run) {
      activeRunPromise = null;
    }
  });
  activeRunPromise = run;
  return run;
}

export function runMachineUpdate(
  machine: MachineUpdatePlan,
  executors: FleetUpdateExecutors,
  options?: RunFleetUpdateOptions,
): Promise<FleetUpdateRunResult> {
  return runFleetUpdate([machine], executors, options);
}

export function formatFleetUpdateResultHeadline(
  result: FleetUpdateRunResult,
  resolve: MessageResolver = m,
): string {
  const { updatedServers, updatedProviders, failures } = result;
  if (updatedServers > 0 && updatedProviders > 0) {
    return resolve(
      msg`Updated ${plural(
        { servers: updatedServers },
        {
          one: part`${{ servers: updatedServers }} server`,
          other: part`${{ servers: updatedServers }} servers`,
        },
      )} and ${plural(
        { agents: updatedProviders },
        {
          one: part`${{ agents: updatedProviders }} agent`,
          other: part`${{ agents: updatedProviders }} agents`,
        },
      )}.`,
    );
  }
  if (updatedServers > 0) {
    return resolve(
      msg`Updated ${plural(
        { servers: updatedServers },
        {
          one: part`${{ servers: updatedServers }} server`,
          other: part`${{ servers: updatedServers }} servers`,
        },
      )}.`,
    );
  }
  if (updatedProviders > 0) {
    return resolve(
      msg`Updated ${plural(
        { agents: updatedProviders },
        {
          one: part`${{ agents: updatedProviders }} agent`,
          other: part`${{ agents: updatedProviders }} agents`,
        },
      )}.`,
    );
  }
  if (failures.length > 0) {
    return resolve(msg`Update failed.`);
  }
  return resolve(msg`No updates were needed.`);
}

export function formatFleetRunHeadline(
  state: Pick<FleetUpdatesStoreState, "runStage" | "activeMachineIds" | "machineProgress">,
  resolve: MessageResolver = m,
): string {
  if (state.activeMachineIds.length === 1) {
    const onlyId = state.activeMachineIds[0];
    const progress = onlyId ? state.machineProgress[onlyId] : undefined;
    if (progress) {
      if (progress.stage === "updating-providers") {
        return progress.activeProviderName
          ? resolve(msg`Updating ${{ provider: progress.activeProviderName }}…`)
          : resolve(msg`Updating agents on ${{ machine: progress.label }}…`);
      }
      return resolve(msg`Updating ${{ machine: progress.label }}…`);
    }
  }
  if (state.runStage === "providers") {
    return resolve(msg`Updating agents…`);
  }
  return resolve(msg`Updating environments…`);
}

export function formatMachineRunStageLabel(
  progress: MachineRunProgress,
  liveServerStage?: ServerUpdateStage,
  resolve: MessageResolver = m,
): string {
  switch (progress.stage) {
    case "queued":
      return resolve(msg`Waiting…`);
    case "updating-providers":
      return progress.activeProviderName
        ? resolve(msg`Updating ${{ provider: progress.activeProviderName }}…`)
        : resolve(msg`Updating agents…`);
    case "updating-server":
      if (liveServerStage === "resuming") {
        return resolve(msg`Restarting and reconnecting…`);
      }
      if (liveServerStage === "installing") {
        return resolve(msg`Installing update…`);
      }
      if (liveServerStage === "downloading") {
        return resolve(msg`Downloading update…`);
      }
      return progress.targetServerVersion
        ? resolve(
            msg`Updating ${{ product: "T3 Code" }} to ${{ version: progress.targetServerVersion }}…`,
          )
        : resolve(msg`Updating ${{ product: "T3 Code" }}…`);
    case "done":
      return resolve(msg`Updated`);
    case "failed":
      return progress.failures[0] ?? resolve(msg`Update failed`);
  }
}
