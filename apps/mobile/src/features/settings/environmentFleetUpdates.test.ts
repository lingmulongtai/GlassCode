import {
  AuthEnvironmentMaintainScope,
  AuthProvidersManageScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ExecutionEnvironmentCapabilities } from "@t3tools/contracts/environment";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { AsyncResult } from "effect/reactivity";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  checkFleetServerReleases,
  clearFleetUpdateFeedback,
  FLEET_RELEASE_CACHE_TTL_MS,
  FLEET_RELEASE_CHECK_TIMEOUT_MS,
  formatFleetRunHeadline,
  formatFleetUpdateResultHeadline,
  formatMachineRunStageLabel,
  getFleetUpdatesStoreState,
  planEnvironmentFleetUpdates,
  resetFleetUpdatesStoreForTesting,
  resolveTargetServerVersion,
  runFleetUpdate,
  runMachineUpdate,
  subscribeFleetUpdatesStore,
  type FleetEnvironmentInput,
  type FleetUpdateExecutors,
} from "./environmentFleetUpdates";

const ENV_OMBP = EnvironmentId.make("env-ombp");
const ENV_OAP16 = EnvironmentId.make("env-oap16");
const ENV_LINUX = EnvironmentId.make("env-linux");
const ENV_NIGHTLY = EnvironmentId.make("env-nightly");
const ENV_PREVIEW = EnvironmentId.make("env-preview");
const DRIVER_CLAUDE = ProviderDriverKind.make("claudeAgent");
const DRIVER_CODEX = ProviderDriverKind.make("codex");

function makeSession(
  permissions: ReadonlyArray<
    "orchestration:read" | "orchestration:operate" | "environment:maintain" | "providers:manage"
  > = [AuthEnvironmentMaintainScope, AuthProvidersManageScope],
  authenticated = true,
): AuthSessionState {
  return {
    authenticated,
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "session",
      serverUpdateScope: "environment:maintain",
    },
    scopes: ["orchestration:operate"],
    permissions,
  };
}

function makeProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  const driver = overrides.driver ?? DRIVER_CLAUDE;
  return {
    instanceId: overrides.instanceId ?? ProviderInstanceId.make(`${driver}-default`),
    driver,
    displayName: overrides.displayName ?? (driver === DRIVER_CODEX ? "Codex" : "Claude Code"),
    enabled: overrides.enabled ?? true,
    installed: overrides.installed ?? true,
    version: overrides.version ?? "1.0.0",
    status: overrides.status ?? "ready",
    auth: overrides.auth ?? { status: "authenticated" },
    checkedAt: "2026-12-19T00:00:00.000Z",
    availability: overrides.availability ?? "available",
    models: [],
    slashCommands: [],
    skills: [],
    versionAdvisory: overrides.versionAdvisory ?? {
      status: "behind_latest",
      currentVersion: "1.0.0",
      latestVersion: "1.1.0",
      updateCommand: "npm i -g @anthropic-ai/claude-code",
      canUpdate: true,
      checkedAt: "2026-12-19T00:00:00.000Z",
      message: null,
    },
    ...(overrides.compatibilityAdvisory !== undefined
      ? { compatibilityAdvisory: overrides.compatibilityAdvisory }
      : {}),
    ...(overrides.updateState !== undefined ? { updateState: overrides.updateState } : {}),
    ...(overrides.installedVersion !== undefined
      ? { installedVersion: overrides.installedVersion }
      : {}),
  };
}

function makeConfig(
  options: {
    readonly environmentId?: EnvironmentId;
    readonly label?: string;
    readonly serverVersion?: string;
    readonly capabilities?: Partial<ExecutionEnvironmentCapabilities>;
    readonly providers?: ReadonlyArray<ServerProvider>;
    readonly managedPolicy?: ServerConfig["managedPolicy"];
  } = {},
): Pick<ServerConfig, "environment" | "providers" | "managedPolicy"> {
  return {
    environment: {
      environmentId: options.environmentId ?? ENV_OMBP,
      label: options.label ?? "OMBP",
      platform: { os: "darwin", arch: "arm64", machine: "laptop" },
      serverVersion: options.serverVersion ?? "0.1.2",
      capabilities: {
        repositoryIdentity: true,
        serverSelfUpdate: "boot-service",
        ...options.capabilities,
      },
    },
    providers: [...(options.providers ?? [])],
    ...(options.managedPolicy !== undefined ? { managedPolicy: options.managedPolicy } : {}),
  };
}

function makeEnvInput(overrides: Partial<FleetEnvironmentInput> = {}): FleetEnvironmentInput {
  const environmentId = overrides.environmentId ?? ENV_OMBP;
  const label = overrides.label ?? "OMBP";
  return {
    environmentId,
    label,
    connected: overrides.connected ?? true,
    outdated: overrides.outdated ?? false,
    config:
      overrides.config !== undefined ? overrides.config : makeConfig({ environmentId, label }),
    session: overrides.session !== undefined ? overrides.session : makeSession(),
    ...(overrides.sessionFailed !== undefined ? { sessionFailed: overrides.sessionFailed } : {}),
    ...(overrides.canManageProviders !== undefined
      ? { canManageProviders: overrides.canManageProviders }
      : {}),
    updateState: overrides.updateState ?? { status: "idle" },
    ...(overrides.outdatedDescriptor !== undefined
      ? { outdatedDescriptor: overrides.outdatedDescriptor }
      : {}),
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  resetFleetUpdatesStoreForTesting();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetFleetUpdatesStoreForTesting();
});

describe("resolveTargetServerVersion", () => {
  it("returns newer same-channel versions and rejects equal, older, or cross-channel versions", () => {
    expect(resolveTargetServerVersion("0.1.2", "0.1.3")).toBe("0.1.3");
    expect(resolveTargetServerVersion("0.1.3", "0.1.3")).toBeNull();
    expect(resolveTargetServerVersion("0.1.4", "0.1.3")).toBeNull();
    expect(resolveTargetServerVersion("0.1.2", "0.1.3-nightly.20261219.1")).toBeNull();
    expect(resolveTargetServerVersion("1.0.0-nightly.20261218.1", "1.0.0-nightly.20261219.2")).toBe(
      "1.0.0-nightly.20261219.2",
    );
    expect(resolveTargetServerVersion(null, "0.1.3")).toBeNull();
  });
});

describe("checkFleetServerReleases", () => {
  it("deduplicates requests by release channel: 3 stable machines make 1 fetch", async () => {
    let clock = 1_000;
    const findUpdate = vi.fn(async () => "0.1.3");

    const result = await checkFleetServerReleases(
      {
        [ENV_OMBP]: "0.1.1",
        [ENV_OAP16]: "0.1.2",
        [ENV_LINUX]: "0.1.3",
      },
      { findUpdate, now: () => clock },
    );

    expect(findUpdate).toHaveBeenCalledTimes(1);
    expect(result.errors).toEqual([]);
    expect(result.latestByChannel).toEqual({ stable: "0.1.3" });
    expect(result.targetVersionsByEnv).toEqual({
      [ENV_OMBP]: "0.1.3",
      [ENV_OAP16]: "0.1.3",
      [ENV_LINUX]: null,
    });

    // Re-checking within 5 minutes uses the in-memory channel cache with 0 network calls
    // and 0 store broadcasts.
    const listener = vi.fn();
    const unsubscribe = subscribeFleetUpdatesStore(listener);
    clock += FLEET_RELEASE_CACHE_TTL_MS - 1_000;
    const cached = await checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.1", [ENV_OAP16]: "0.1.2" },
      { findUpdate, now: () => clock },
    );
    unsubscribe();
    expect(findUpdate).toHaveBeenCalledTimes(1);
    expect(listener).not.toHaveBeenCalled();
    expect(cached.targetVersionsByEnv).toEqual({
      [ENV_OMBP]: "0.1.3",
      [ENV_OAP16]: "0.1.3",
    });

    // Explicit force bypasses the cache.
    findUpdate.mockResolvedValueOnce("0.1.4");
    const forced = await checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.3" },
      { force: true, findUpdate, now: () => clock },
    );
    expect(findUpdate).toHaveBeenCalledTimes(2);
    expect(forced.targetVersionsByEnv[ENV_OMBP]).toBe("0.1.4");

    // Advancing past the 5-minute TTL expires the cache automatically.
    clock += FLEET_RELEASE_CACHE_TTL_MS + 1;
    findUpdate.mockResolvedValueOnce("0.1.5");
    const expired = await checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.4" },
      { findUpdate, now: () => clock },
    );
    expect(findUpdate).toHaveBeenCalledTimes(3);
    expect(expired.targetVersionsByEnv[ENV_OMBP]).toBe("0.1.5");
  });

  it("makes exactly 1 fetch per distinct channel across mixed stable, nightly, and preview hosts", async () => {
    const findUpdate = vi.fn(async (probeVersion: string) => {
      if (probeVersion.includes("nightly")) return "1.0.0-nightly.20261219.2";
      if (probeVersion.includes("preview")) return "1.0.0-preview.20261219.3";
      return "1.0.0";
    });

    const result = await checkFleetServerReleases(
      {
        [ENV_OMBP]: "0.9.0",
        [ENV_OAP16]: "1.0.0",
        [ENV_NIGHTLY]: "1.0.0-nightly.20261218.1",
        [ENV_PREVIEW]: "1.0.0-preview.20261218.1",
        [ENV_LINUX]: "1.0.0-nightly.20261219.2",
      },
      { findUpdate, now: () => 5_000 },
    );

    expect(findUpdate).toHaveBeenCalledTimes(3);
    expect(result.targetVersionsByEnv).toEqual({
      [ENV_OMBP]: "1.0.0",
      [ENV_OAP16]: null,
      [ENV_NIGHTLY]: "1.0.0-nightly.20261219.2",
      [ENV_PREVIEW]: "1.0.0-preview.20261219.3",
      [ENV_LINUX]: null,
    });
  });

  it("shares an in-flight channel fetch across concurrent callers", async () => {
    const deferred = createDeferred<string | null>();
    const findUpdate = vi.fn(() => deferred.promise);

    const first = checkFleetServerReleases({ [ENV_OMBP]: "0.1.2" }, { findUpdate, now: () => 100 });
    const second = checkFleetServerReleases(
      { [ENV_OAP16]: "0.1.1" },
      { findUpdate, now: () => 100 },
    );

    expect(findUpdate).toHaveBeenCalledTimes(1);
    deferred.resolve("0.1.3");

    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult.targetVersionsByEnv[ENV_OMBP]).toBe("0.1.3");
    expect(secondResult.targetVersionsByEnv[ENV_OAP16]).toBe("0.1.3");
  });

  it("describes outdated environments and deduplicates their release channel with connected hosts", async () => {
    const findUpdate = vi.fn(async () => "0.2.0");
    const describe = vi.fn(async () => ({
      serverVersion: "0.0.9",
      capabilities: { repositoryIdentity: false, serverSelfUpdate: "boot-service" as const },
    }));

    const result = await checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.5" },
      {
        findUpdate,
        now: () => 2_000,
        outdatedEnvironments: [{ environmentId: ENV_OAP16, label: "OAP16", describe }],
      },
    );

    expect(describe).toHaveBeenCalledTimes(1);
    expect(findUpdate).toHaveBeenCalledTimes(1);
    expect(result.targetVersionsByEnv).toEqual({
      [ENV_OMBP]: "0.2.0",
      [ENV_OAP16]: "0.2.0",
    });
    expect(getFleetUpdatesStoreState().outdatedDescriptors[ENV_OAP16]?.serverVersion).toBe("0.0.9");
  });

  it("reports failed channel lookups without caching the failure", async () => {
    const findUpdate = vi.fn(async (probeVersion: string) => {
      if (probeVersion.includes("nightly")) {
        throw new Error("Could not check releases (403). Try again.");
      }
      return "0.2.0";
    });

    const result = await checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.5", [ENV_NIGHTLY]: "1.0.0-nightly.20261218.1" },
      { findUpdate, now: () => 3_000 },
    );

    expect(result.targetVersionsByEnv[ENV_OMBP]).toBe("0.2.0");
    expect(result.targetVersionsByEnv[ENV_NIGHTLY]).toBeNull();
    expect(result.errors).toEqual(["Could not check releases (403). Try again."]);
    expect(getFleetUpdatesStoreState().phase).toBe("error");
    expect(getFleetUpdatesStoreState().channelReleases.stable?.latestVersion).toBe("0.2.0");
    expect(getFleetUpdatesStoreState().channelReleases.nightly).toBeUndefined();

    // Retrying later fetches nightly again while reusing cached stable.
    findUpdate.mockResolvedValueOnce("1.0.0-nightly.20261219.1");
    const retry = await checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.5", [ENV_NIGHTLY]: "1.0.0-nightly.20261218.1" },
      { findUpdate, now: () => 4_000 },
    );
    expect(findUpdate).toHaveBeenCalledTimes(3);
    expect(retry.errors).toEqual([]);
    expect(retry.targetVersionsByEnv[ENV_NIGHTLY]).toBe("1.0.0-nightly.20261219.1");
    expect(getFleetUpdatesStoreState().phase).toBe("idle");
  });

  it("aborts and reports a timeout after 20 seconds", async () => {
    vi.useFakeTimers();
    let observedSignal: AbortSignal | undefined;
    const findUpdate = vi.fn((_version: string, signal: AbortSignal) => {
      observedSignal = signal;
      return new Promise<string | null>((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    });

    const checkPromise = checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.2" },
      { findUpdate, now: () => 10_000 },
    );

    await vi.advanceTimersByTimeAsync(FLEET_RELEASE_CHECK_TIMEOUT_MS);
    const result = await checkPromise;

    expect(observedSignal?.aborted).toBe(true);
    expect(result.errors).toEqual(["Checking for updates timed out. Try again."]);
  });

  it("surfaces provider refresh failures on explicit refresh checks", async () => {
    const findUpdate = vi.fn(async () => "0.1.2");
    const result = await checkFleetServerReleases(
      { [ENV_OMBP]: "0.1.2" },
      {
        force: true,
        findUpdate,
        now: () => 1_000,
        refreshProviders: [
          {
            label: "OMBP",
            refresh: async () => AsyncResult.fail(new Error("Host unreachable")),
          },
        ],
      },
    );

    expect(result.errors).toEqual(["OMBP: Host unreachable"]);
  });
});

describe("planEnvironmentFleetUpdates", () => {
  it("computes accurate fleet counts while honoring scopes, capabilities, and managed policies", () => {
    const claudeUpdatable = makeProvider({
      driver: DRIVER_CLAUDE,
      instanceId: ProviderInstanceId.make("claudeAgent-default"),
      displayName: "Claude Code",
      version: "1.0.0",
    });
    const codexUpdatable = makeProvider({
      driver: DRIVER_CODEX,
      instanceId: ProviderInstanceId.make("codex-default"),
      displayName: "Codex",
      version: "0.5.0",
      versionAdvisory: {
        status: "behind_latest",
        currentVersion: "0.5.0",
        latestVersion: "0.6.0",
        updateCommand: "npm i -g @openai/codex",
        canUpdate: true,
        checkedAt: "2026-12-19T00:00:00.000Z",
        message: null,
      },
    });

    const summary = planEnvironmentFleetUpdates(
      [
        // Full permissions: server + 2 agents updatable
        makeEnvInput({
          environmentId: ENV_OMBP,
          label: "OMBP",
          config: makeConfig({
            environmentId: ENV_OMBP,
            label: "OMBP",
            serverVersion: "0.1.2",
            capabilities: { serverSelfUpdate: "desktop-managed", desktopAppUpdate: true },
            providers: [claudeUpdatable, codexUpdatable],
          }),
          session: makeSession([AuthEnvironmentMaintainScope, AuthProvidersManageScope]),
        }),
        // Missing environment:maintain scope: only provider update is actionable
        makeEnvInput({
          environmentId: ENV_OAP16,
          label: "OAP16",
          config: makeConfig({
            environmentId: ENV_OAP16,
            label: "OAP16",
            serverVersion: "0.1.2",
            providers: [claudeUpdatable],
          }),
          session: makeSession([AuthProvidersManageScope]),
        }),
        // Managed policy blocks server updates; missing providers:manage blocks provider updates
        makeEnvInput({
          environmentId: ENV_LINUX,
          label: "Linux Box",
          config: makeConfig({
            environmentId: ENV_LINUX,
            label: "Linux Box",
            serverVersion: "0.1.2",
            managedPolicy: {
              organization: "Acme Corp",
              lockedSettings: [],
              limits: { updates: { mode: "off" } },
            },
            providers: [claudeUpdatable],
          }),
          session: makeSession([AuthEnvironmentMaintainScope]),
        }),
        // Outdated protocol-v1 server with descriptor supporting self-update
        makeEnvInput({
          environmentId: ENV_PREVIEW,
          label: "Old Server",
          connected: false,
          outdated: true,
          config: null,
          session: null,
          outdatedDescriptor: {
            serverVersion: "0.0.9",
            capabilities: { repositoryIdentity: false, serverSelfUpdate: "respawn" },
          },
        }),
      ],
      { channelReleases: { stable: { latestVersion: "0.1.3" } } },
    );

    expect(summary.serverUpdateCount).toBe(2); // OMBP + Old Server
    expect(summary.providerUpdateCount).toBe(3); // 2 on OMBP + 1 on OAP16
    expect(summary.totalUpdateCount).toBe(5);
    expect(summary.updatableMachineCount).toBe(3); // OMBP, OAP16, Old Server

    const ombp = summary.machines[0]!;
    expect(ombp.canUpdateServer).toBe(true);
    expect(ombp.serverSelfUpdateKind).toBe("desktop-managed");
    expect(ombp.targetServerVersion).toBe("0.1.3");
    expect(ombp.canUpdateProviders).toBe(true);
    expect(ombp.updatableProviders).toHaveLength(2);

    const oap16 = summary.machines[1]!;
    expect(oap16.targetServerVersion).toBe("0.1.3");
    expect(oap16.canUpdateServer).toBe(false);
    expect(oap16.canUpdateProviders).toBe(true);

    const linux = summary.machines[2]!;
    expect(linux.managedDenial).toBe("Acme Corp manages T3 Code updates.");
    expect(linux.targetServerVersion).toBeNull();
    expect(linux.canUpdateServer).toBe(false);
    expect(linux.canUpdateProviders).toBe(false);

    const oldServer = summary.machines[3]!;
    expect(oldServer.outdated).toBe(true);
    expect(oldServer.canUpdateServer).toBe(true);
    expect(oldServer.targetServerVersion).toBe("0.1.3");
    expect(oldServer.canUpdateProviders).toBe(false);
  });

  it("blocks nightly updates when managed policy disallows nightly releases", () => {
    const summary = planEnvironmentFleetUpdates(
      [
        makeEnvInput({
          environmentId: ENV_NIGHTLY,
          label: "Nightly Mac",
          config: makeConfig({
            environmentId: ENV_NIGHTLY,
            label: "Nightly Mac",
            serverVersion: "1.0.0-nightly.20261218.1",
            managedPolicy: {
              organization: "Acme Corp",
              lockedSettings: [],
              limits: { updates: { mode: "auto", allowNightly: false } },
            },
          }),
        }),
      ],
      { channelReleases: { nightly: { latestVersion: "1.0.0-nightly.20261219.2" } } },
    );

    const machine = summary.machines[0]!;
    expect(machine.managedDenial).toContain("Acme Corp");
    expect(machine.canUpdateServer).toBe(false);
    expect(machine.targetServerVersion).toBeNull();
    expect(summary.serverUpdateCount).toBe(0);
  });

  it("filters out disabled, incompatible, non-updatable, running, and queued providers", () => {
    const summary = planEnvironmentFleetUpdates(
      [
        makeEnvInput({
          config: makeConfig({
            serverVersion: "0.1.3",
            providers: [
              makeProvider({
                instanceId: ProviderInstanceId.make("p-disabled"),
                enabled: false,
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("p-broken"),
                compatibilityAdvisory: {
                  status: "supported",
                  latestVersionStatus: "broken",
                  message: "Broken",
                  recommendedVersion: null,
                  recommendedRange: null,
                },
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("p-unsupported"),
                compatibilityAdvisory: {
                  status: "supported",
                  latestVersionStatus: "unsupported",
                  message: "Unsupported",
                  recommendedVersion: null,
                  recommendedRange: null,
                },
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("p-running"),
                updateState: {
                  status: "running",
                  startedAt: "2026-12-19T00:00:00.000Z",
                  finishedAt: null,
                  message: null,
                  output: null,
                },
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("p-queued"),
                updateState: {
                  status: "queued",
                  startedAt: null,
                  finishedAt: null,
                  message: null,
                  output: null,
                },
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("p-manual"),
                versionAdvisory: {
                  status: "behind_latest",
                  currentVersion: "1.0.0",
                  latestVersion: "1.1.0",
                  updateCommand: null,
                  canUpdate: false,
                  checkedAt: "2026-12-19T00:00:00.000Z",
                  message: null,
                },
              }),
              makeProvider({
                instanceId: ProviderInstanceId.make("p-good"),
                driver: DRIVER_CODEX,
                displayName: "Codex",
              }),
            ],
          }),
        }),
      ],
      { channelReleases: { stable: { latestVersion: "0.1.3" } } },
    );

    const machine = summary.machines[0]!;
    expect(machine.providerUpdating).toBe(true);
    expect(machine.updatableProviders.map((p) => p.instanceId)).toEqual([
      ProviderInstanceId.make("p-good"),
    ]);
    expect(summary.providerUpdateCount).toBe(1);
    expect(summary.serverUpdateCount).toBe(0);
  });

  it("blocks server updates when capabilities lack self-update or server is already updating", () => {
    const summary = planEnvironmentFleetUpdates(
      [
        makeEnvInput({
          environmentId: ENV_OMBP,
          config: makeConfig({
            environmentId: ENV_OMBP,
            serverVersion: "0.1.2",
            capabilities: { serverSelfUpdate: "desktop-managed", desktopAppUpdate: false },
          }),
        }),
        makeEnvInput({
          environmentId: ENV_OAP16,
          config: makeConfig({
            environmentId: ENV_OAP16,
            serverVersion: "0.1.2",
            capabilities: { serverSelfUpdate: "boot-service" },
          }),
          updateState: {
            status: "running",
            stage: "downloading",
            fromVersion: "0.1.2",
            targetVersion: "0.1.3",
          },
        }),
      ],
      { channelReleases: { stable: { latestVersion: "0.1.3" } } },
    );

    expect(summary.machines[0]!.canUpdateServer).toBe(false);
    expect(summary.machines[0]!.targetServerVersion).toBe("0.1.3");
    expect(summary.machines[1]!.canUpdateServer).toBe(false);
    expect(summary.machines[1]!.serverUpdating).toBe(true);
    expect(summary.serverUpdateCount).toBe(0);
  });
});

describe("runFleetUpdate and runMachineUpdate", () => {
  it("always updates all provider CLIs BEFORE restarting any T3 Code server", async () => {
    const events: string[] = [];
    const providerA = makeProvider({
      instanceId: ProviderInstanceId.make("claudeAgent-default"),
      driver: DRIVER_CLAUDE,
      displayName: "Claude Code",
    });
    const providerB = makeProvider({
      instanceId: ProviderInstanceId.make("codex-default"),
      driver: DRIVER_CODEX,
      displayName: "Codex",
    });

    const plan = planEnvironmentFleetUpdates(
      [
        makeEnvInput({
          environmentId: ENV_OMBP,
          label: "OMBP",
          config: makeConfig({
            environmentId: ENV_OMBP,
            label: "OMBP",
            serverVersion: "0.1.2",
            providers: [providerA, providerB],
          }),
        }),
        makeEnvInput({
          environmentId: ENV_OAP16,
          label: "OAP16",
          config: makeConfig({
            environmentId: ENV_OAP16,
            label: "OAP16",
            serverVersion: "0.1.2",
            providers: [providerA],
          }),
        }),
      ],
      { channelReleases: { stable: { latestVersion: "0.1.3" } } },
    );

    const executors: FleetUpdateExecutors = {
      canManageProviders: () => true,
      canMaintainServer: () => true,
      updateProvider: async ({ environmentId, provider, instanceId }) => {
        events.push(`provider:start:${environmentId}:${provider}`);
        await Promise.resolve();
        events.push(`provider:end:${environmentId}:${provider}`);
        return AsyncResult.success({
          providers: [
            makeProvider({
              instanceId,
              driver: provider,
              updateState: {
                status: "succeeded",
                startedAt: "2026-12-19T00:00:00.000Z",
                finishedAt: "2026-12-19T00:00:01.000Z",
                message: null,
                output: null,
              },
            }),
          ],
        });
      },
      updateServer: async ({ environmentId, targetVersion }) => {
        events.push(`server:start:${environmentId}:${targetVersion}`);
        await Promise.resolve();
        events.push(`server:end:${environmentId}:${targetVersion}`);
        return AsyncResult.success({ targetVersion });
      },
      updateOutdatedServer: async ({ targetVersion }) => AsyncResult.success({ targetVersion }),
    };

    const result = await runFleetUpdate(plan.machines, executors);

    expect(result).toEqual({
      updatedServers: 2,
      updatedProviders: 3,
      updatedMachines: 2,
      failures: [],
    });

    const lastProviderEnd = Math.max(
      ...events
        .map((event, index) => (event.startsWith("provider:end:") ? index : -1))
        .filter((index) => index >= 0),
    );
    const firstServerStart = events.findIndex((event) => event.startsWith("server:start:"));
    expect(lastProviderEnd).toBeGreaterThanOrEqual(0);
    expect(firstServerStart).toBeGreaterThan(lastProviderEnd);

    // Providers on the same machine run sequentially (claudeAgent finishes before codex starts).
    expect(events.indexOf(`provider:end:${ENV_OMBP}:claudeAgent`)).toBeLessThan(
      events.indexOf(`provider:start:${ENV_OMBP}:codex`),
    );

    const store = getFleetUpdatesStoreState();
    expect(store.phase).toBe("done");
    expect(store.lastResult).toEqual(result);
    expect(formatFleetUpdateResultHeadline(result)).toBe("Updated 2 servers and 3 agents.");
  });

  it("isolates partial failures without crashing other providers or machines", async () => {
    const claude = makeProvider({
      instanceId: ProviderInstanceId.make("claudeAgent-default"),
      driver: DRIVER_CLAUDE,
      displayName: "Claude Code",
    });
    const codex = makeProvider({
      instanceId: ProviderInstanceId.make("codex-default"),
      driver: DRIVER_CODEX,
      displayName: "Codex",
    });

    const plan = planEnvironmentFleetUpdates(
      [
        makeEnvInput({
          environmentId: ENV_OMBP,
          label: "OMBP",
          config: makeConfig({
            environmentId: ENV_OMBP,
            label: "OMBP",
            serverVersion: "0.1.2",
            providers: [claude, codex],
          }),
        }),
        makeEnvInput({
          environmentId: ENV_OAP16,
          label: "OAP16",
          config: makeConfig({
            environmentId: ENV_OAP16,
            label: "OAP16",
            serverVersion: "0.1.2",
            providers: [claude],
          }),
        }),
      ],
      { channelReleases: { stable: { latestVersion: "0.1.3" } } },
    );

    const executors: FleetUpdateExecutors = {
      canManageProviders: () => true,
      canMaintainServer: () => true,
      updateProvider: async ({ environmentId, provider, instanceId }) => {
        if (environmentId === ENV_OMBP && provider === DRIVER_CLAUDE) {
          return AsyncResult.success({
            providers: [
              makeProvider({
                instanceId,
                driver: provider,
                updateState: {
                  status: "failed",
                  startedAt: "2026-12-19T00:00:00.000Z",
                  finishedAt: "2026-12-19T00:00:01.000Z",
                  message: "npm exited with code 1",
                  output: null,
                },
              }),
            ],
          });
        }
        return AsyncResult.success({
          providers: [
            makeProvider({
              instanceId,
              driver: provider,
              updateState: {
                status: "succeeded",
                startedAt: "2026-12-19T00:00:00.000Z",
                finishedAt: "2026-12-19T00:00:01.000Z",
                message: null,
                output: null,
              },
            }),
          ],
        });
      },
      updateServer: async ({ environmentId, targetVersion }) => {
        if (environmentId === ENV_OAP16) {
          return AsyncResult.fail(new Error("Disk full"));
        }
        return AsyncResult.success({ targetVersion });
      },
      updateOutdatedServer: async ({ targetVersion }) => AsyncResult.success({ targetVersion }),
    };

    const result = await runFleetUpdate(plan.machines, executors);

    expect(result.updatedServers).toBe(1);
    expect(result.updatedProviders).toBe(2);
    expect(result.updatedMachines).toBe(2);
    expect(result.failures).toEqual([
      "OMBP · Claude Code: npm exited with code 1",
      "OAP16: Disk full",
    ]);
    expect(getFleetUpdatesStoreState().phase).toBe("error");
    expect(formatFleetUpdateResultHeadline(result)).toBe("Updated 1 server and 2 agents.");

    clearFleetUpdateFeedback();
    expect(getFleetUpdatesStoreState().phase).toBe("idle");
    expect(getFleetUpdatesStoreState().lastResult).toBeNull();
  });

  it("re-checks permissions at execution time and dispatches updateOutdatedServer for outdated hosts", async () => {
    await checkFleetServerReleases(
      {},
      {
        findUpdate: async () => "0.2.0",
        now: () => 1_000,
        outdatedEnvironments: [
          {
            environmentId: ENV_LINUX,
            label: "Legacy Box",
            describe: async () => ({
              serverVersion: "0.0.9",
              capabilities: { repositoryIdentity: false, serverSelfUpdate: "boot-service" },
            }),
          },
        ],
      },
    );

    const plan = planEnvironmentFleetUpdates(
      [
        makeEnvInput({
          environmentId: ENV_OMBP,
          label: "OMBP",
          config: makeConfig({
            environmentId: ENV_OMBP,
            label: "OMBP",
            serverVersion: "0.1.2",
            providers: [makeProvider()],
          }),
        }),
        makeEnvInput({
          environmentId: ENV_LINUX,
          label: "Legacy Box",
          connected: false,
          outdated: true,
          config: null,
          session: null,
          outdatedDescriptor: getFleetUpdatesStoreState().outdatedDescriptors[ENV_LINUX] ?? null,
        }),
      ],
      { channelReleases: getFleetUpdatesStoreState().channelReleases },
    );

    const updateProvider = vi.fn();
    const updateServer = vi.fn();
    const updateOutdatedServer = vi.fn(async ({ targetVersion }: { targetVersion: string }) =>
      AsyncResult.success({ targetVersion }),
    );

    const result = await runFleetUpdate(plan.machines, {
      canManageProviders: () => false,
      canMaintainServer: () => false,
      updateProvider,
      updateServer,
      updateOutdatedServer,
    });

    expect(updateProvider).not.toHaveBeenCalled();
    expect(updateServer).not.toHaveBeenCalled();
    expect(updateOutdatedServer).toHaveBeenCalledWith({
      environmentId: ENV_LINUX,
      targetVersion: "0.2.0",
      fromVersion: "0.0.9",
    });
    expect(result.updatedServers).toBe(1);
    expect(result.updatedProviders).toBe(0);
    expect(result.failures).toHaveLength(2);
    expect(getFleetUpdatesStoreState().outdatedDescriptors[ENV_LINUX]).toBeUndefined();
  });

  it("coalesces overlapping runMachineUpdate calls while an update is already running", async () => {
    const serverGate =
      createDeferred<AsyncResult.Success<{ readonly targetVersion: string }, never>>();
    const plan = planEnvironmentFleetUpdates(
      [makeEnvInput({ environmentId: ENV_OMBP, label: "OMBP" })],
      { channelReleases: { stable: { latestVersion: "0.1.3" } } },
    );
    const machine = plan.machines[0]!;
    const updateServer = vi.fn(() => serverGate.promise);

    const executors: FleetUpdateExecutors = {
      canManageProviders: () => true,
      canMaintainServer: () => true,
      updateProvider: async () => AsyncResult.success({ providers: [] }),
      updateServer,
      updateOutdatedServer: async ({ targetVersion }) => AsyncResult.success({ targetVersion }),
    };

    const run1 = runMachineUpdate(machine, executors);
    const run2 = runMachineUpdate(machine, executors);

    expect(run2).toBe(run1);
    expect(getFleetUpdatesStoreState().phase).toBe("updating");
    expect(formatFleetRunHeadline(getFleetUpdatesStoreState())).toBe("Updating OMBP…");
    expect(
      formatMachineRunStageLabel(
        getFleetUpdatesStoreState().machineProgress[ENV_OMBP]!,
        "resuming",
      ),
    ).toBe("Restarting and reconnecting…");

    serverGate.resolve(AsyncResult.success({ targetVersion: "0.1.3" }));
    const settled = await run1;

    expect(updateServer).toHaveBeenCalledTimes(1);
    expect(settled.updatedServers).toBe(1);
    expect(formatFleetUpdateResultHeadline(settled)).toBe("Updated 1 server.");
  });
});
