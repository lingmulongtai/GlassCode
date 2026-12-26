import type { ServerUpdateState } from "@t3tools/client-runtime/state/server";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { MachineUpdatePlan, UpdatableProviderPlan } from "../settings/environmentFleetUpdates";
import {
  clearPreSendUpdateSkipsForTesting,
  confirmPreSendUpdate,
  environmentUpdateFingerprint,
  formatActiveMachineUpdateSummary,
  formatMachineUpdateSummary,
  formatPreSendUpdatePromptMessage,
  getSkippedPreSendUpdateFingerprint,
  isNonDispatchDraftText,
  markPreSendUpdateSkipped,
  PRE_SEND_RECONNECT_TIMEOUT_MS,
  PRE_SEND_RECONNECT_WAKEUP_DELAY_MS,
  PRE_SEND_RESTART_DROP_GRACE_MS,
  runPreSendUpdateAndWait,
  shouldPromptBeforeSend,
  waitForEnvironmentConnected,
} from "./environmentUpdatePrompt";

const ENV_OMBP = EnvironmentId.make("env-ombp");
const ENV_OAP16 = EnvironmentId.make("env-oap16");
const DRIVER_CLAUDE = ProviderDriverKind.make("claudeAgent");
const DRIVER_CODEX = ProviderDriverKind.make("codex");

function makeProviderPlan(overrides: Partial<UpdatableProviderPlan> = {}): UpdatableProviderPlan {
  const driver = overrides.driver ?? DRIVER_CLAUDE;
  return {
    instanceId: overrides.instanceId ?? ProviderInstanceId.make(`${driver}-default`),
    driver,
    displayName: overrides.displayName ?? (driver === DRIVER_CODEX ? "Codex" : "Claude Code"),
    currentVersion: overrides.currentVersion ?? "1.0.0",
    latestVersion: overrides.latestVersion ?? "1.1.0",
  };
}

function makePlan(overrides: Partial<MachineUpdatePlan> = {}): MachineUpdatePlan {
  return {
    environmentId: overrides.environmentId ?? ENV_OMBP,
    label: overrides.label ?? "OMBP",
    serverVersion: overrides.serverVersion !== undefined ? overrides.serverVersion : "0.1.17",
    targetServerVersion:
      overrides.targetServerVersion !== undefined ? overrides.targetServerVersion : "0.1.18",
    canUpdateServer: overrides.canUpdateServer ?? true,
    ...(overrides.serverSelfUpdateKind !== undefined
      ? { serverSelfUpdateKind: overrides.serverSelfUpdateKind }
      : {}),
    updatableProviders: overrides.updatableProviders ?? [],
    canUpdateProviders: overrides.canUpdateProviders ?? true,
    serverUpdating: overrides.serverUpdating ?? false,
    providerUpdating: overrides.providerUpdating ?? false,
    outdated: overrides.outdated ?? false,
    managedDenial: overrides.managedDenial ?? null,
  };
}

beforeEach(() => {
  clearPreSendUpdateSkipsForTesting();
});

afterEach(() => {
  vi.useRealTimers();
  clearPreSendUpdateSkipsForTesting();
});

describe("environmentUpdateFingerprint", () => {
  it("returns null when no updates are actionable", () => {
    expect(
      environmentUpdateFingerprint(
        makePlan({
          canUpdateServer: false,
          targetServerVersion: "0.1.18",
          canUpdateProviders: true,
          updatableProviders: [],
        }),
      ),
    ).toBeNull();

    expect(
      environmentUpdateFingerprint(
        makePlan({
          canUpdateServer: false,
          canUpdateProviders: false,
          updatableProviders: [makeProviderPlan()],
        }),
      ),
    ).toBeNull();
  });

  it("is deterministic across provider order and sensitive to version changes", () => {
    const claude = makeProviderPlan({ driver: DRIVER_CLAUDE, latestVersion: "1.2.0" });
    const codex = makeProviderPlan({ driver: DRIVER_CODEX, latestVersion: "0.9.0" });

    const first = environmentUpdateFingerprint(
      makePlan({ targetServerVersion: "0.1.18", updatableProviders: [claude, codex] }),
    );
    const reordered = environmentUpdateFingerprint(
      makePlan({ targetServerVersion: "0.1.18", updatableProviders: [codex, claude] }),
    );
    const newerServer = environmentUpdateFingerprint(
      makePlan({ targetServerVersion: "0.1.19", updatableProviders: [claude, codex] }),
    );
    const newerProvider = environmentUpdateFingerprint(
      makePlan({
        targetServerVersion: "0.1.18",
        updatableProviders: [
          claude,
          makeProviderPlan({ driver: DRIVER_CODEX, latestVersion: "0.9.1" }),
        ],
      }),
    );

    expect(first).not.toBeNull();
    expect(first).toBe(reordered);
    expect(newerServer).not.toBe(first);
    expect(newerProvider).not.toBe(first);
  });
});

describe("formatMachineUpdateSummary", () => {
  it("formats server + providers, server-only, unknown current version, and providers-only", () => {
    const claude = makeProviderPlan({ driver: DRIVER_CLAUDE, displayName: "Claude Code" });
    const codex = makeProviderPlan({ driver: DRIVER_CODEX, displayName: "Codex" });

    expect(
      formatMachineUpdateSummary(
        makePlan({
          serverVersion: "0.1.17",
          targetServerVersion: "0.1.18",
          updatableProviders: [claude, codex],
        }),
      ),
    ).toBe("T3 Code v0.1.17 → v0.1.18 · Claude Code, Codex");

    expect(
      formatMachineUpdateSummary(
        makePlan({
          serverVersion: null,
          targetServerVersion: "0.1.18",
          updatableProviders: [],
        }),
      ),
    ).toBe("T3 Code → v0.1.18");

    expect(
      formatMachineUpdateSummary(
        makePlan({
          serverVersion: "v0.1.17",
          targetServerVersion: "v0.1.18",
          updatableProviders: [],
        }),
      ),
    ).toBe("T3 Code v0.1.17 → v0.1.18");

    expect(
      formatMachineUpdateSummary(
        makePlan({
          canUpdateServer: false,
          targetServerVersion: "0.1.18",
          updatableProviders: [claude, codex],
        }),
      ),
    ).toBe("Claude Code, Codex");

    expect(
      formatMachineUpdateSummary(
        makePlan({
          canUpdateServer: true,
          serverVersion: "0.1.17",
          targetServerVersion: "0.1.18",
          canUpdateProviders: false,
          updatableProviders: [claude],
        }),
      ),
    ).toBe("T3 Code v0.1.17 → v0.1.18");
  });

  it("keeps formatting active update summaries while serverUpdating hides canUpdateServer", () => {
    expect(
      formatActiveMachineUpdateSummary({
        plan: makePlan({
          serverVersion: "0.1.17",
          targetServerVersion: "0.1.18",
          canUpdateServer: false,
          serverUpdating: true,
        }),
        runProgress: {
          environmentId: ENV_OMBP,
          label: "OMBP",
          stage: "updating-server",
          activeProviderName: null,
          targetServerVersion: "0.1.18",
          updatedServer: false,
          updatedProviders: 0,
          failures: [],
        },
        liveFromVersion: "0.1.17",
        liveTargetVersion: "0.1.18",
      }),
    ).toBe("T3 Code v0.1.17 → v0.1.18");

    expect(
      formatActiveMachineUpdateSummary({
        plan: makePlan({
          canUpdateServer: false,
          targetServerVersion: null,
          canUpdateProviders: false,
          updatableProviders: [],
          providerUpdating: true,
        }),
        runProgress: {
          environmentId: ENV_OMBP,
          label: "OMBP",
          stage: "updating-providers",
          activeProviderName: "Claude Code",
          targetServerVersion: null,
          updatedServer: false,
          updatedProviders: 0,
          failures: [],
        },
      }),
    ).toBe("Claude Code");
  });
});

describe("formatPreSendUpdatePromptMessage", () => {
  it("omits restart notice when only agents update and includes active-turn warning when busy", () => {
    const claude = makeProviderPlan({ driver: DRIVER_CLAUDE, displayName: "Claude Code" });
    expect(
      formatPreSendUpdatePromptMessage(
        makePlan({ canUpdateServer: false, updatableProviders: [claude] }),
        { activeThreadBusy: true },
      ),
    ).toBe("Claude Code");

    expect(
      formatPreSendUpdatePromptMessage(
        makePlan({ serverVersion: "0.1.17", targetServerVersion: "0.1.18" }),
        { activeThreadBusy: false },
      ),
    ).toBe("T3 Code v0.1.17 → v0.1.18\n\nUpdating T3 Code briefly restarts the server.");

    expect(
      formatPreSendUpdatePromptMessage(
        makePlan({ serverVersion: "0.1.17", targetServerVersion: "0.1.18" }),
        { activeThreadBusy: true },
      ),
    ).toBe(
      "T3 Code v0.1.17 → v0.1.18\n\nUpdating T3 Code briefly restarts the server and will interrupt the active turn.",
    );

    expect(
      formatPreSendUpdatePromptMessage(
        makePlan({
          serverVersion: "0.1.17",
          targetServerVersion: "0.1.18",
          serverSelfUpdateKind: "desktop-managed",
        }),
        { activeThreadBusy: true },
      ),
    ).toBe(
      "T3 Code v0.1.17 → v0.1.18\n\nUpdating T3 Code briefly restarts the desktop app and will interrupt the active turn.",
    );
  });
});

describe("shouldPromptBeforeSend and session skip store", () => {
  it("skips once per thread/draft for the same fingerprint, re-prompts on newer version or other thread", () => {
    const planV18 = makePlan({ serverVersion: "0.1.17", targetServerVersion: "0.1.18" });
    const planV19 = makePlan({ serverVersion: "0.1.17", targetServerVersion: "0.1.19" });
    const fp18 = environmentUpdateFingerprint(planV18)!;

    expect(
      shouldPromptBeforeSend({
        plan: null,
        skippedFingerprint: null,
        isUpdating: false,
      }),
    ).toBe(false);
    expect(
      shouldPromptBeforeSend({
        plan: planV18,
        skippedFingerprint: null,
        isUpdating: true,
      }),
    ).toBe(false);
    expect(
      shouldPromptBeforeSend({
        plan: planV18,
        skippedFingerprint: null,
        isUpdating: false,
        anotherMachineUpdating: true,
      }),
    ).toBe(false);
    expect(
      shouldPromptBeforeSend({
        plan: planV18,
        skippedFingerprint: null,
        isUpdating: false,
        anotherMachineUpdating: false,
      }),
    ).toBe(true);
    expect(
      shouldPromptBeforeSend({
        plan: planV18,
        skippedFingerprint: getSkippedPreSendUpdateFingerprint(ENV_OMBP, "thread-a"),
        isUpdating: false,
      }),
    ).toBe(true);

    // Skip on thread-a -> suppressed on thread-a for v0.1.18.
    markPreSendUpdateSkipped(ENV_OMBP, "thread-a", fp18);
    expect(
      shouldPromptBeforeSend({
        plan: planV18,
        skippedFingerprint: getSkippedPreSendUpdateFingerprint(ENV_OMBP, "thread-a"),
        isUpdating: false,
      }),
    ).toBe(false);

    // Newer release v0.1.19 -> re-prompts on thread-a.
    expect(
      shouldPromptBeforeSend({
        plan: planV19,
        skippedFingerprint: getSkippedPreSendUpdateFingerprint(ENV_OMBP, "thread-a"),
        isUpdating: false,
      }),
    ).toBe(true);

    // Different thread on same environment -> still prompts.
    expect(
      shouldPromptBeforeSend({
        plan: planV18,
        skippedFingerprint: getSkippedPreSendUpdateFingerprint(ENV_OMBP, "thread-b"),
        isUpdating: false,
      }),
    ).toBe(true);

    // Same draft key on a different environment -> still prompts.
    expect(
      shouldPromptBeforeSend({
        plan: makePlan({ environmentId: ENV_OAP16, targetServerVersion: "0.1.18" }),
        skippedFingerprint: getSkippedPreSendUpdateFingerprint(ENV_OAP16, "thread-a"),
        isUpdating: false,
      }),
    ).toBe(true);
  });
});

describe("isNonDispatchDraftText", () => {
  it("flags empty drafts and non-dispatch slash commands without flagging real prompts", () => {
    const base = {
      hasAttachments: false,
      hasContext: false,
      hasPendingApprovals: false,
      supportsFreshContext: true,
      hasLatestRun: true,
      providerDriver: "codex",
    };

    expect(isNonDispatchDraftText({ ...base, text: "   " })).toBe(true);
    expect(isNonDispatchDraftText({ ...base, text: "", hasAttachments: true })).toBe(false);
    expect(isNonDispatchDraftText({ ...base, text: "/clear" })).toBe(true);
    expect(isNonDispatchDraftText({ ...base, text: "/clear", hasLatestRun: false })).toBe(false);
    expect(isNonDispatchDraftText({ ...base, text: "/clear", hasPendingApprovals: true })).toBe(
      false,
    );
    expect(isNonDispatchDraftText({ ...base, text: "/feedback great job" })).toBe(true);
    expect(
      isNonDispatchDraftText({
        ...base,
        text: "/feedback great job",
        providerDriver: "claudeAgent",
      }),
    ).toBe(false);
    expect(isNonDispatchDraftText({ ...base, text: "/side" })).toBe(true);
    expect(isNonDispatchDraftText({ ...base, text: "/side explain this" })).toBe(false);
    expect(
      isNonDispatchDraftText({ ...base, text: "/side explain this", offersSideChat: false }),
    ).toBe(true);
    expect(
      isNonDispatchDraftText({
        ...base,
        text: "/side explain this",
        offersSideChat: false,
        hasPendingApprovals: true,
      }),
    ).toBe(false);
    expect(isNonDispatchDraftText({ ...base, text: "/feedback great job", isDraft: true })).toBe(
      false,
    );
    expect(isNonDispatchDraftText({ ...base, text: "/side", isDraft: true })).toBe(false);
    expect(isNonDispatchDraftText({ ...base, text: "/clear", isDraft: true })).toBe(false);
    expect(isNonDispatchDraftText({ ...base, text: "   ", isDraft: true })).toBe(true);
    expect(isNonDispatchDraftText({ ...base, text: "Fix the bug" })).toBe(false);
  });
});

describe("waitForEnvironmentConnected", () => {
  function createHarness(initial: {
    connected: boolean;
    ready?: boolean;
    updateState?: ServerUpdateState;
    serverVersion?: string | null;
  }) {
    let connected = initial.connected;
    let ready = initial.ready ?? true;
    let updateState: ServerUpdateState = initial.updateState ?? { status: "idle" };
    let serverVersion: string | null =
      initial.serverVersion !== undefined ? initial.serverVersion : "0.1.17";
    const connectedListeners = new Set<(value: boolean) => void>();
    const readyListeners = new Set<() => void>();
    const updateListeners = new Set<(value: ServerUpdateState) => void>();
    const versionListeners = new Set<(value: string | null) => void>();
    const emitWakeup = vi.fn();

    return {
      options: {
        isConnected: () => connected,
        isReady: () => ready,
        getUpdateState: () => updateState,
        getServerVersion: () => serverVersion,
        subscribeConnected: (listener: (value: boolean) => void) => {
          connectedListeners.add(listener);
          return () => connectedListeners.delete(listener);
        },
        subscribeReady: (listener: () => void) => {
          readyListeners.add(listener);
          return () => readyListeners.delete(listener);
        },
        subscribeUpdateState: (listener: (value: ServerUpdateState) => void) => {
          updateListeners.add(listener);
          return () => updateListeners.delete(listener);
        },
        subscribeServerVersion: (listener: (value: string | null) => void) => {
          versionListeners.add(listener);
          return () => versionListeners.delete(listener);
        },
        emitWakeup,
      },
      emitWakeup,
      listenerCounts: () => ({
        connected: connectedListeners.size,
        ready: readyListeners.size,
        update: updateListeners.size,
        version: versionListeners.size,
      }),
      setConnected(next: boolean) {
        connected = next;
        for (const listener of connectedListeners) listener(next);
      },
      setReady(next: boolean) {
        ready = next;
        for (const listener of readyListeners) listener();
      },
      setUpdateState(next: ServerUpdateState) {
        updateState = next;
        for (const listener of updateListeners) listener(next);
      },
      setServerVersion(next: string | null) {
        serverVersion = next;
        for (const listener of versionListeners) listener(next);
      },
    };
  }

  it("resolves immediately when already connected, idle, and on the target version", async () => {
    const harness = createHarness({ connected: true, serverVersion: "0.1.18" });
    const outcome = await waitForEnvironmentConnected(ENV_OMBP, {
      ...harness.options,
      targetServerVersion: "0.1.18",
    });

    expect(outcome).toBe("connected");
    expect(harness.emitWakeup).not.toHaveBeenCalled();
    expect(harness.listenerCounts()).toEqual({ connected: 0, ready: 0, update: 0, version: 0 });
  });

  it("waits until session/config readiness settles even after the socket reconnects", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ connected: false, ready: false, serverVersion: "0.1.17" });
    let resolved: string | null = null;

    const promise = waitForEnvironmentConnected(ENV_OMBP, {
      ...harness.options,
      targetServerVersion: "0.1.18",
    }).then((value) => {
      resolved = value;
      return value;
    });

    harness.setServerVersion("0.1.18");
    harness.setConnected(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(resolved).toBeNull();
    expect(harness.listenerCounts().ready).toBe(1);

    harness.setReady(true);
    await expect(promise).resolves.toBe("connected");
    expect(harness.listenerCounts()).toEqual({ connected: 0, ready: 0, update: 0, version: 0 });
  });

  it("nudges connection wakeup once after delay while disconnected and resolves on reconnect", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ connected: false, serverVersion: "0.1.17" });

    const promise = waitForEnvironmentConnected(ENV_OMBP, {
      ...harness.options,
      targetServerVersion: "0.1.18",
    });

    await vi.advanceTimersByTimeAsync(PRE_SEND_RECONNECT_WAKEUP_DELAY_MS - 100);
    expect(harness.emitWakeup).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(100);
    expect(harness.emitWakeup).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(harness.emitWakeup).toHaveBeenCalledTimes(1);

    harness.setServerVersion("0.1.18");
    harness.setConnected(true);

    await expect(promise).resolves.toBe("connected");
    expect(harness.listenerCounts()).toEqual({ connected: 0, ready: 0, update: 0, version: 0 });
  });

  it("waits through a delayed restart drop after RPC resolves before resolving on reconnect", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ connected: true, serverVersion: "0.1.17" });

    const promise = waitForEnvironmentConnected(ENV_OMBP, {
      ...harness.options,
      targetServerVersion: "0.1.18",
    });

    // Server drops socket 1.5s after RPC returned.
    await vi.advanceTimersByTimeAsync(1_500);
    harness.setConnected(false);

    // Stay disconnected past the initial drop grace window — must NOT resolve early!
    await vi.advanceTimersByTimeAsync(PRE_SEND_RESTART_DROP_GRACE_MS);
    expect(harness.emitWakeup).toHaveBeenCalledTimes(1);

    // Reconnects on v0.1.18 -> resolves cleanly.
    harness.setServerVersion("0.1.18");
    harness.setConnected(true);
    await expect(promise).resolves.toBe("connected");
  });

  it("waits until server updateState leaves running even if connected", async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      connected: true,
      serverVersion: "0.1.17",
      updateState: {
        status: "running",
        stage: "resuming",
        fromVersion: "0.1.17",
        targetVersion: "0.1.18",
      },
    });

    const promise = waitForEnvironmentConnected(ENV_OMBP, {
      ...harness.options,
      targetServerVersion: "0.1.18",
    });

    await vi.advanceTimersByTimeAsync(PRE_SEND_RESTART_DROP_GRACE_MS + 1_000);
    expect(harness.listenerCounts().update).toBe(1);

    harness.setServerVersion("0.1.18");
    harness.setUpdateState({ status: "idle" });
    await expect(promise).resolves.toBe("connected");
  });

  it("resolves on timeout and cleans up listeners if the host never reconnects", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ connected: false, serverVersion: "0.1.17" });

    const promise = waitForEnvironmentConnected(ENV_OMBP, {
      ...harness.options,
      targetServerVersion: "0.1.18",
    });

    await vi.advanceTimersByTimeAsync(PRE_SEND_RECONNECT_TIMEOUT_MS);
    await expect(promise).resolves.toBe("timeout");
    expect(harness.listenerCounts()).toEqual({ connected: 0, ready: 0, update: 0, version: 0 });
  });

  it("resolves aborted when AbortSignal fires mid-wait", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const harness = createHarness({ connected: false, serverVersion: "0.1.17" });

    const promise = waitForEnvironmentConnected(ENV_OMBP, {
      ...harness.options,
      targetServerVersion: "0.1.18",
      signal: controller.signal,
    });

    controller.abort();
    await expect(promise).resolves.toBe("aborted");
    expect(harness.listenerCounts()).toEqual({ connected: 0, ready: 0, update: 0, version: 0 });
  });
});

describe("confirmPreSendUpdate and runPreSendUpdateAndWait", () => {
  it("resolves all 3 alert actions and dismissal cleanly", async () => {
    const plan = makePlan({ serverVersion: "0.1.17", targetServerVersion: "0.1.18" });

    for (const [index, expected] of [
      [0, "cancel"],
      [1, "skip"],
      [2, "update"],
    ] as const) {
      const choice = await confirmPreSendUpdate({
        plan,
        machineLabel: "OMBP",
        activeThreadBusy: false,
        showAlert: (_title, _message, buttons) => {
          expect(buttons).toHaveLength(3);
          buttons?.[index]?.onPress?.();
        },
      });
      expect(choice).toBe(expected);
    }

    const dismissed = await confirmPreSendUpdate({
      plan,
      machineLabel: "OMBP",
      activeThreadBusy: false,
      showAlert: (_title, _message, _buttons, options) => {
        options?.onDismiss?.();
      },
    });
    expect(dismissed).toBe("cancel");
  });

  it("waits for reconnect only when a server updated and surfaces failures or timeouts", async () => {
    const plan = makePlan({ serverVersion: "0.1.17", targetServerVersion: "0.1.18" });
    const stages: string[] = [];
    const waitForReconnect = vi.fn(async () => "connected" as const);

    // Providers-only update skips reconnect wait.
    const providersOnly = await runPreSendUpdateAndWait({
      plan,
      onStageChange: (stage) => stages.push(stage),
      runUpdate: async () => ({
        updatedServers: 0,
        updatedProviders: 1,
        updatedMachines: 1,
        failures: [],
      }),
      waitForReconnect,
    });
    expect(providersOnly).toEqual({ kind: "ready" });
    expect(waitForReconnect).not.toHaveBeenCalled();
    expect(stages).toEqual(["updating"]);

    // Server update waits for reconnect.
    stages.length = 0;
    const withServer = await runPreSendUpdateAndWait({
      plan,
      onStageChange: (stage) => stages.push(stage),
      runUpdate: async () => ({
        updatedServers: 1,
        updatedProviders: 0,
        updatedMachines: 1,
        failures: [],
      }),
      waitForReconnect,
    });
    expect(withServer).toEqual({ kind: "ready" });
    expect(waitForReconnect).toHaveBeenCalledTimes(1);
    expect(stages).toEqual(["updating", "reconnecting"]);

    // Failure short-circuits before reconnect wait.
    waitForReconnect.mockClear();
    const failed = await runPreSendUpdateAndWait({
      plan,
      runUpdate: async () => ({
        updatedServers: 0,
        updatedProviders: 0,
        updatedMachines: 0,
        failures: ["OMBP: Download failed"],
      }),
      waitForReconnect,
    });
    expect(failed).toEqual({ kind: "failed", failures: ["OMBP: Download failed"] });
    expect(waitForReconnect).not.toHaveBeenCalled();

    // Reconnect timeout surfaces reconnect-timeout.
    const timedOut = await runPreSendUpdateAndWait({
      plan,
      runUpdate: async () => ({
        updatedServers: 1,
        updatedProviders: 0,
        updatedMachines: 1,
        failures: [],
      }),
      waitForReconnect: async () => "timeout",
    });
    expect(timedOut).toEqual({ kind: "reconnect-timeout" });
  });
});
