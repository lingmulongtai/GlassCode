import type { ServerUpdateState } from "@t3tools/client-runtime/state/server";
import { parseCodexFeedbackCommand } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isClearComposerCommand, parseSideChatCommand } from "@t3tools/shared/composerTrigger";
import { trimMessageText } from "@t3tools/shared/model";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import {
  hasActionableMachineUpdates,
  type FleetUpdateRunResult,
  type MachineRunProgress,
  type MachineUpdatePlan,
} from "../settings/environmentFleetUpdates";

export const PRE_SEND_RECONNECT_TIMEOUT_MS = 60_000;
export const PRE_SEND_RECONNECT_WAKEUP_DELAY_MS = 2_500;
export const PRE_SEND_RESTART_DROP_GRACE_MS = 4_000;

const preSendUpdateSkips = new Map<string, string>();

function skipStoreKey(environmentId: EnvironmentId, threadOrDraftKey: string): string {
  return `${environmentId}:${threadOrDraftKey}`;
}

function formatDisplayVersion(version: string): string {
  const trimmed = version.trim();
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
}

export function environmentUpdateFingerprint(plan: MachineUpdatePlan): string | null {
  if (!hasActionableMachineUpdates(plan)) return null;
  const parts: string[] = [];
  if (plan.canUpdateServer && plan.targetServerVersion !== null) {
    parts.push(`server:${plan.targetServerVersion}`);
  }
  if (plan.canUpdateProviders && plan.updatableProviders.length > 0) {
    const providerParts = plan.updatableProviders
      .map((provider) => `${provider.driver}:${provider.instanceId}:${provider.latestVersion}`)
      .sort((left, right) => left.localeCompare(right));
    parts.push(...providerParts);
  }
  return parts.length > 0 ? parts.join("|") : null;
}

function formatUpdateSummaryParts(
  input: {
    readonly serverVersion: string | null;
    readonly targetServerVersion: string | null;
    readonly agentNames: string;
  },
  resolve: MessageResolver = m,
): string {
  if (input.targetServerVersion !== null) {
    const to = formatDisplayVersion(input.targetServerVersion);
    const from = input.serverVersion !== null ? formatDisplayVersion(input.serverVersion) : null;
    if (input.agentNames.length > 0) {
      return from !== null
        ? resolve(
            msg`${{ product: "T3 Code" }} ${{ from }} → ${{ to }} · ${{ agents: input.agentNames }}`,
          )
        : resolve(msg`${{ product: "T3 Code" }} → ${{ to }} · ${{ agents: input.agentNames }}`);
    }
    return from !== null
      ? resolve(msg`${{ product: "T3 Code" }} ${{ from }} → ${{ to }}`)
      : resolve(msg`${{ product: "T3 Code" }} → ${{ to }}`);
  }
  return input.agentNames;
}

export function formatMachineUpdateSummary(
  plan: MachineUpdatePlan,
  resolve: MessageResolver = m,
): string {
  const agentNames = plan.canUpdateProviders
    ? plan.updatableProviders.map((provider) => provider.displayName).join(", ")
    : "";
  return formatUpdateSummaryParts(
    {
      serverVersion: plan.serverVersion,
      targetServerVersion: plan.canUpdateServer ? plan.targetServerVersion : null,
      agentNames,
    },
    resolve,
  );
}

export function formatActiveMachineUpdateSummary(
  input: {
    readonly plan: MachineUpdatePlan | null;
    readonly runProgress: MachineRunProgress | null;
    readonly liveFromVersion?: string | null;
    readonly liveTargetVersion?: string | null;
  },
  resolve: MessageResolver = m,
): string | null {
  if (input.plan !== null && hasActionableMachineUpdates(input.plan)) {
    const summary = formatMachineUpdateSummary(input.plan, resolve);
    return summary.length > 0 ? summary : null;
  }
  const targetServerVersion =
    input.runProgress?.targetServerVersion ??
    input.liveTargetVersion ??
    (input.plan?.serverUpdating ? input.plan.targetServerVersion : null) ??
    null;
  const serverVersion = input.liveFromVersion ?? input.plan?.serverVersion ?? null;
  const providerNames: string[] = [];
  if (input.plan?.canUpdateProviders) {
    for (const provider of input.plan.updatableProviders) {
      if (!providerNames.includes(provider.displayName)) {
        providerNames.push(provider.displayName);
      }
    }
  }
  if (
    input.runProgress?.activeProviderName &&
    !providerNames.includes(input.runProgress.activeProviderName)
  ) {
    providerNames.push(input.runProgress.activeProviderName);
  }
  const summary = formatUpdateSummaryParts(
    {
      serverVersion,
      targetServerVersion,
      agentNames: providerNames.join(", "),
    },
    resolve,
  );
  return summary.length > 0 ? summary : null;
}

export function formatPreSendUpdatePromptMessage(
  plan: MachineUpdatePlan,
  options?: {
    readonly activeThreadBusy?: boolean;
    readonly resolve?: MessageResolver;
  },
): string {
  const resolve = options?.resolve ?? m;
  const summary = formatMachineUpdateSummary(plan, resolve);
  if (!plan.canUpdateServer) {
    return summary;
  }
  const isDesktopManaged = plan.serverSelfUpdateKind === "desktop-managed";
  const restartNote = options?.activeThreadBusy
    ? isDesktopManaged
      ? resolve(
          msg`Updating ${{ product: "T3 Code" }} briefly restarts the desktop app and will interrupt the active turn.`,
        )
      : resolve(
          msg`Updating ${{ product: "T3 Code" }} briefly restarts the server and will interrupt the active turn.`,
        )
    : isDesktopManaged
      ? resolve(msg`Updating ${{ product: "T3 Code" }} briefly restarts the desktop app.`)
      : resolve(msg`Updating ${{ product: "T3 Code" }} briefly restarts the server.`);
  return summary.length > 0 ? `${summary}\n\n${restartNote}` : restartNote;
}

export function shouldPromptBeforeSend(input: {
  readonly plan: MachineUpdatePlan | null;
  readonly skippedFingerprint: string | null;
  readonly isUpdating: boolean;
  readonly anotherMachineUpdating?: boolean;
}): boolean {
  if (
    input.plan === null ||
    input.isUpdating ||
    input.anotherMachineUpdating === true ||
    !hasActionableMachineUpdates(input.plan)
  ) {
    return false;
  }
  const fingerprint = environmentUpdateFingerprint(input.plan);
  return fingerprint !== null && fingerprint !== input.skippedFingerprint;
}

export function isNonDispatchDraftText(input: {
  readonly text: string;
  readonly hasAttachments: boolean;
  readonly hasContext: boolean;
  readonly hasPendingApprovals: boolean;
  readonly supportsFreshContext: boolean;
  readonly hasLatestRun: boolean;
  readonly providerDriver: string | null;
  readonly isDraft?: boolean;
  readonly offersSideChat?: boolean;
}): boolean {
  const trimmed = trimMessageText(input.text);
  if (trimmed.length === 0 && !input.hasAttachments) {
    return true;
  }
  if (input.isDraft === true) {
    return false;
  }
  if (
    !input.hasPendingApprovals &&
    !input.hasAttachments &&
    !input.hasContext &&
    input.supportsFreshContext &&
    input.hasLatestRun &&
    isClearComposerCommand(trimmed)
  ) {
    return true;
  }
  if (
    !input.hasAttachments &&
    input.providerDriver === "codex" &&
    parseCodexFeedbackCommand(trimmed) !== null
  ) {
    return true;
  }
  const sideChatCommand = !input.hasPendingApprovals ? parseSideChatCommand(trimmed) : null;
  if (
    sideChatCommand !== null &&
    (input.offersSideChat === false ||
      (sideChatCommand.prompt.length === 0 && !input.hasAttachments && !input.hasContext))
  ) {
    return true;
  }
  return false;
}

export function markPreSendUpdateSkipped(
  environmentId: EnvironmentId,
  threadOrDraftKey: string,
  fingerprint: string,
): void {
  preSendUpdateSkips.set(skipStoreKey(environmentId, threadOrDraftKey), fingerprint);
}

export function getSkippedPreSendUpdateFingerprint(
  environmentId: EnvironmentId,
  threadOrDraftKey: string,
): string | null {
  return preSendUpdateSkips.get(skipStoreKey(environmentId, threadOrDraftKey)) ?? null;
}

export function clearPreSendUpdateSkipsForTesting(): void {
  preSendUpdateSkips.clear();
}

export type WaitForEnvironmentConnectedResult = "connected" | "timeout" | "aborted";

export interface WaitForEnvironmentConnectedOptions {
  readonly timeoutMs?: number;
  readonly wakeupDelayMs?: number;
  readonly restartDropGraceMs?: number;
  readonly targetServerVersion?: string | null;
  readonly signal?: AbortSignal;
  readonly isConnected: () => boolean;
  readonly isReady?: () => boolean;
  readonly getUpdateState: () => ServerUpdateState;
  readonly getServerVersion: () => string | null;
  readonly subscribeConnected: (listener: (connected: boolean) => void) => () => void;
  readonly subscribeReady?: (listener: () => void) => () => void;
  readonly subscribeUpdateState: (listener: (state: ServerUpdateState) => void) => () => void;
  readonly subscribeServerVersion: (listener: (version: string | null) => void) => () => void;
  readonly emitWakeup: () => void;
}

export function waitForEnvironmentConnected(
  _environmentId: EnvironmentId,
  options: WaitForEnvironmentConnectedOptions,
): Promise<WaitForEnvironmentConnectedResult> {
  const signal = options.signal;
  if (signal?.aborted) {
    return Promise.resolve("aborted");
  }

  const timeoutMs = options.timeoutMs ?? PRE_SEND_RECONNECT_TIMEOUT_MS;
  const wakeupDelayMs = options.wakeupDelayMs ?? PRE_SEND_RECONNECT_WAKEUP_DELAY_MS;
  const restartDropGraceMs = options.restartDropGraceMs ?? PRE_SEND_RESTART_DROP_GRACE_MS;
  const targetServerVersion = options.targetServerVersion ?? null;

  const {
    isConnected,
    getUpdateState,
    getServerVersion,
    subscribeConnected,
    subscribeReady,
    subscribeUpdateState,
    subscribeServerVersion,
    emitWakeup,
  } = options;
  const isReady = options.isReady ?? (() => true);

  const isTargetVersionMatched = (version: string | null): boolean =>
    targetServerVersion === null || version === targetServerVersion;

  const initialConnected = isConnected();
  const initialReady = isReady();
  const initialUpdateState = getUpdateState();
  const initialVersion = getServerVersion();
  if (
    initialConnected &&
    initialReady &&
    initialUpdateState.status !== "running" &&
    isTargetVersionMatched(initialVersion)
  ) {
    return Promise.resolve("connected");
  }

  return new Promise<WaitForEnvironmentConnectedResult>((resolve) => {
    let settled = false;
    let sawDisconnect = !initialConnected;
    let sawRunning = initialUpdateState.status === "running";
    let dropGraceElapsed = false;
    let wakeupSent = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let wakeupTimer: ReturnType<typeof setTimeout> | null = null;
    let dropGraceTimer: ReturnType<typeof setTimeout> | null = null;
    let unsubConnected = () => {};
    let unsubReady = () => {};
    let unsubUpdateState = () => {};
    let unsubServerVersion = () => {};

    const clearDropGraceTimer = () => {
      if (dropGraceTimer !== null) {
        clearTimeout(dropGraceTimer);
        dropGraceTimer = null;
      }
    };

    const clearWakeupTimer = () => {
      if (wakeupTimer !== null) {
        clearTimeout(wakeupTimer);
        wakeupTimer = null;
      }
    };

    const finish = (outcome: WaitForEnvironmentConnectedResult) => {
      if (settled) return;
      settled = true;
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
      clearWakeupTimer();
      clearDropGraceTimer();
      signal?.removeEventListener("abort", onAbort);
      unsubConnected();
      unsubReady();
      unsubUpdateState();
      unsubServerVersion();
      resolve(outcome);
    };

    const onAbort = () => finish("aborted");

    const scheduleWakeupIfDisconnected = () => {
      if (wakeupSent || wakeupTimer !== null || isConnected()) return;
      wakeupTimer = setTimeout(() => {
        wakeupTimer = null;
        if (!settled && !wakeupSent && !isConnected()) {
          wakeupSent = true;
          emitWakeup();
        }
      }, wakeupDelayMs);
    };

    const evaluate = () => {
      if (settled) return;
      const connectedNow = isConnected();
      const updateStateNow = getUpdateState();
      const versionNow = getServerVersion();

      if (!connectedNow) {
        sawDisconnect = true;
        clearDropGraceTimer();
        scheduleWakeupIfDisconnected();
        return;
      }

      if (updateStateNow.status === "running") {
        sawRunning = true;
        clearDropGraceTimer();
        return;
      }

      if (!isReady()) {
        return;
      }

      if (sawDisconnect || sawRunning || dropGraceElapsed || isTargetVersionMatched(versionNow)) {
        finish("connected");
      }
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    timeoutTimer = setTimeout(() => finish("timeout"), timeoutMs);

    unsubConnected = subscribeConnected(() => evaluate());
    unsubReady = subscribeReady ? subscribeReady(() => evaluate()) : () => {};
    unsubUpdateState = subscribeUpdateState(() => evaluate());
    unsubServerVersion = subscribeServerVersion(() => evaluate());

    // If the RPC resolved before the host dropped its socket, wait briefly for either a
    // disconnect/reconnect cycle or the new version before treating the socket as settled.
    if (!sawDisconnect && !sawRunning && !isTargetVersionMatched(initialVersion)) {
      dropGraceTimer = setTimeout(() => {
        dropGraceTimer = null;
        dropGraceElapsed = true;
        evaluate();
      }, restartDropGraceMs);
    }

    scheduleWakeupIfDisconnected();
    evaluate();
  });
}

export type PreSendUpdateChoice = "update" | "skip" | "cancel";

export interface PreSendUpdateAlertButton {
  readonly text?: string;
  readonly style?: "default" | "cancel" | "destructive";
  readonly onPress?: () => void;
}

export interface PreSendUpdateAlertOptions {
  readonly cancelable?: boolean;
  readonly onDismiss?: () => void;
}

export type PreSendUpdateShowAlert = (
  title: string,
  message?: string,
  buttons?: PreSendUpdateAlertButton[],
  options?: PreSendUpdateAlertOptions,
) => void;

export function confirmPreSendUpdate(input: {
  readonly plan: MachineUpdatePlan;
  readonly machineLabel: string;
  readonly activeThreadBusy: boolean;
  readonly resolve?: MessageResolver;
  readonly showAlert: PreSendUpdateShowAlert;
}): Promise<PreSendUpdateChoice> {
  const resolve = input.resolve ?? m;
  const title = resolve(msg`Updates available on ${{ machine: input.machineLabel }}`);
  const message = formatPreSendUpdatePromptMessage(input.plan, {
    activeThreadBusy: input.activeThreadBusy,
    resolve,
  });

  return new Promise<PreSendUpdateChoice>((resolveChoice) => {
    let settled = false;
    const finish = (choice: PreSendUpdateChoice) => {
      if (settled) return;
      settled = true;
      resolveChoice(choice);
    };

    input.showAlert(
      title,
      message,
      [
        {
          text: resolve(msg`Cancel`),
          style: "cancel",
          onPress: () => finish("cancel"),
        },
        {
          text: resolve(msg`Send without updating`),
          onPress: () => finish("skip"),
        },
        {
          text: resolve(msg`Update and send`),
          onPress: () => finish("update"),
        },
      ],
      {
        cancelable: true,
        onDismiss: () => finish("cancel"),
      },
    );
  });
}

export type PreSendUpdateRunOutcome =
  | { readonly kind: "ready" }
  | { readonly kind: "aborted" }
  | { readonly kind: "failed"; readonly failures: ReadonlyArray<string> }
  | { readonly kind: "reconnect-timeout" };

export async function runPreSendUpdateAndWait(input: {
  readonly plan: MachineUpdatePlan;
  readonly signal?: AbortSignal;
  readonly onStageChange?: (stage: "updating" | "reconnecting") => void;
  readonly runUpdate: (plan: MachineUpdatePlan) => Promise<FleetUpdateRunResult>;
  readonly waitForReconnect: (
    environmentId: EnvironmentId,
    options: { readonly targetServerVersion: string | null; readonly signal?: AbortSignal },
  ) => Promise<WaitForEnvironmentConnectedResult>;
}): Promise<PreSendUpdateRunOutcome> {
  if (input.signal?.aborted) {
    return { kind: "aborted" };
  }

  input.onStageChange?.("updating");
  const result = await input.runUpdate(input.plan);

  if (input.signal?.aborted) {
    return { kind: "aborted" };
  }
  if (result.failures.length > 0) {
    return { kind: "failed", failures: result.failures };
  }
  if (result.updatedServers > 0) {
    input.onStageChange?.("reconnecting");
    const connected = await input.waitForReconnect(input.plan.environmentId, {
      targetServerVersion: input.plan.targetServerVersion,
      signal: input.signal,
    });
    if (connected === "aborted" || input.signal?.aborted) {
      return { kind: "aborted" };
    }
    if (connected === "timeout") {
      return { kind: "reconnect-timeout" };
    }
  }
  return { kind: "ready" };
}
