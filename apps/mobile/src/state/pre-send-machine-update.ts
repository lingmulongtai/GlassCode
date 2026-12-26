import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-react-native";

import type { MachineUpdatePlan } from "../features/settings/environmentFleetUpdates";
import type { PreSendUpdateRunOutcome } from "../features/threads/environmentUpdatePrompt";
import { m, type MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "./atom-registry";
import type { SendThreadComposerDraftResult } from "./send-thread-composer-draft";
import type { ComposerDraft } from "./use-composer-drafts";

export type PreSendMachineUpdateStage = "updating" | "reconnecting";

export interface ActivePreSendMachineUpdate {
  readonly scopeKey: string;
  readonly environmentId: EnvironmentId;
  readonly machineLabel: string;
  readonly stage: PreSendMachineUpdateStage;
}

export const activePreSendMachineUpdatesAtom = Atom.make<
  Readonly<Record<string, ActivePreSendMachineUpdate>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:pre-send-machine-updates"));

export interface PreSendDraftFingerprint {
  readonly text: string;
  readonly attachmentIds: ReadonlyArray<string>;
  readonly contextKey: string;
  readonly modelSelectionKey: string;
  readonly runtimeMode: RuntimeMode | undefined;
  readonly interactionMode: ProviderInteractionMode | undefined;
  readonly freshContext: boolean;
  readonly workspaceSelectionKey: string;
  readonly projectKey: string;
}

export type PreSendBackgroundDispatchResult =
  | { readonly ok: true; readonly messageId?: MessageId | null }
  | { readonly ok: false; readonly reason: string };

export type PreSendUpdateTarget =
  | {
      readonly kind: "thread";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly threadTitle: string;
      readonly followUp?: ActiveTurnComposerAction;
    }
  | {
      readonly kind: "draft";
      readonly dispatchDetached: () => Promise<PreSendBackgroundDispatchResult>;
    };

export type StartPreSendMachineUpdateResult =
  | { readonly kind: "ready-mounted" }
  | { readonly kind: "backgrounded" }
  | { readonly kind: "already-in-flight" }
  | { readonly kind: "failed" }
  | { readonly kind: "reconnect-timeout" }
  | { readonly kind: "draft-changed" };

export interface StartPreSendMachineUpdateInput {
  readonly scopeKey: string;
  readonly draftKey: string;
  readonly plan: MachineUpdatePlan;
  readonly machineLabel: string;
  readonly capturedDraft: ComposerDraft;
  readonly mountedSignal: AbortSignal;
  readonly isMountedStillSendable?: () => boolean;
  readonly target: PreSendUpdateTarget;
  readonly resolve?: MessageResolver;
}

export interface PreSendMachineUpdateDeps {
  readonly executeUpdate: (input: {
    readonly plan: MachineUpdatePlan;
    readonly onStageChange?: (stage: PreSendMachineUpdateStage) => void;
  }) => Promise<PreSendUpdateRunOutcome>;
  readonly readDraftSnapshot: (draftKey: string) => ComposerDraft;
  readonly sendThreadDraft: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly followUpOverride?: ActiveTurnComposerAction;
    readonly resolve?: MessageResolver;
  }) => Promise<SendThreadComposerDraftResult>;
  readonly showAlert: (title: string, message?: string) => void;
  readonly armLiveActivity?: (input: {
    readonly environmentId: EnvironmentId;
    readonly threadTitle: string;
    readonly projectTitle: string;
  }) => void;
}

const activeJobTokens = new Map<string, object>();
const activeJobPromises = new Map<string, Promise<void>>();

type BackgroundDraftDispatchedListener = (target: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) => void;

const backgroundDraftDispatchedListeners = new Map<
  string,
  Set<BackgroundDraftDispatchedListener>
>();

export function subscribeBackgroundDraftDispatched(
  draftKey: string,
  listener: BackgroundDraftDispatchedListener,
): () => void {
  let listeners = backgroundDraftDispatchedListeners.get(draftKey);
  if (!listeners) {
    listeners = new Set();
    backgroundDraftDispatchedListeners.set(draftKey, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      backgroundDraftDispatchedListeners.delete(draftKey);
    }
  };
}

export function notifyBackgroundDraftDispatched(
  draftKey: string,
  target: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
): void {
  const listeners = backgroundDraftDispatchedListeners.get(draftKey);
  if (!listeners) return;
  for (const listener of listeners) {
    listener(target);
  }
}

export function createPreSendDraftFingerprint(draft: ComposerDraft): PreSendDraftFingerprint {
  return {
    text: draft.text,
    attachmentIds: draft.attachments.map((attachment) => attachment.id),
    contextKey: JSON.stringify(draft.context ?? null),
    modelSelectionKey: JSON.stringify(draft.modelSelection ?? null),
    runtimeMode: draft.runtimeMode,
    interactionMode: draft.interactionMode,
    freshContext: draft.freshContext === true,
    workspaceSelectionKey: JSON.stringify(draft.workspaceSelection ?? null),
    projectKey: draft.project ? `${draft.project.environmentId}:${draft.project.projectId}` : "",
  };
}

export function isSamePreSendDraftFingerprint(
  expected: PreSendDraftFingerprint,
  live: PreSendDraftFingerprint,
): boolean {
  return (
    expected.text === live.text &&
    expected.contextKey === live.contextKey &&
    expected.modelSelectionKey === live.modelSelectionKey &&
    expected.runtimeMode === live.runtimeMode &&
    expected.interactionMode === live.interactionMode &&
    expected.freshContext === live.freshContext &&
    expected.workspaceSelectionKey === live.workspaceSelectionKey &&
    expected.projectKey === live.projectKey &&
    expected.attachmentIds.length === live.attachmentIds.length &&
    expected.attachmentIds.every((id, index) => id === live.attachmentIds[index])
  );
}

export function getActivePreSendMachineUpdate(scopeKey: string): ActivePreSendMachineUpdate | null {
  return appAtomRegistry.get(activePreSendMachineUpdatesAtom)[scopeKey] ?? null;
}

export function hasActivePreSendMachineUpdate(scopeKey: string): boolean {
  return activeJobTokens.has(scopeKey);
}

export function hasActivePreSendMachineUpdateForEnvironment(
  environmentId: EnvironmentId,
  records: Readonly<Record<string, ActivePreSendMachineUpdate>> = appAtomRegistry.get(
    activePreSendMachineUpdatesAtom,
  ),
): boolean {
  for (const job of Object.values(records)) {
    if (job.environmentId === environmentId) {
      return true;
    }
  }
  return false;
}

function setActiveJobRecord(scopeKey: string, entry: ActivePreSendMachineUpdate): void {
  const current = appAtomRegistry.get(activePreSendMachineUpdatesAtom);
  appAtomRegistry.set(activePreSendMachineUpdatesAtom, {
    ...current,
    [scopeKey]: entry,
  });
}

function updateActiveJobStage(
  scopeKey: string,
  token: object,
  stage: PreSendMachineUpdateStage,
): void {
  if (activeJobTokens.get(scopeKey) !== token) return;
  const current = appAtomRegistry.get(activePreSendMachineUpdatesAtom);
  const existing = current[scopeKey];
  if (!existing || existing.stage === stage) return;
  appAtomRegistry.set(activePreSendMachineUpdatesAtom, {
    ...current,
    [scopeKey]: {
      ...existing,
      stage,
    },
  });
}

function releaseActiveJob(scopeKey: string, token: object): void {
  if (activeJobTokens.get(scopeKey) !== token) return;
  activeJobTokens.delete(scopeKey);
  activeJobPromises.delete(scopeKey);
  const current = appAtomRegistry.get(activePreSendMachineUpdatesAtom);
  if (!(scopeKey in current)) return;
  const { [scopeKey]: _removed, ...rest } = current;
  appAtomRegistry.set(activePreSendMachineUpdatesAtom, rest);
}

async function dispatchPreSendBackgroundTarget(
  input: StartPreSendMachineUpdateInput,
  resolve: MessageResolver,
  deps: PreSendMachineUpdateDeps,
): Promise<PreSendBackgroundDispatchResult> {
  if (input.target.kind === "draft") {
    return input.target.dispatchDetached();
  }
  const result = await deps.sendThreadDraft({
    environmentId: input.target.environmentId,
    threadId: input.target.threadId,
    ...(input.target.followUp !== undefined ? { followUpOverride: input.target.followUp } : {}),
    resolve,
  });
  if (result.ok && result.messageId !== null) {
    deps.armLiveActivity?.({
      environmentId: input.target.environmentId,
      threadTitle: input.target.threadTitle,
      projectTitle: input.machineLabel,
    });
  }
  return result;
}

/**
 * Runs a pre-send update detached from screen unmount. Stays attached while `mountedSignal` is
 * live (`ready-mounted`), or finishes update -> reconnect -> background dispatch once aborted.
 */
export function startPreSendMachineUpdate(
  input: StartPreSendMachineUpdateInput,
  deps: PreSendMachineUpdateDeps,
): Promise<StartPreSendMachineUpdateResult> {
  if (activeJobTokens.has(input.scopeKey)) {
    return Promise.resolve({ kind: "already-in-flight" });
  }

  const resolve = input.resolve ?? m;
  const token = {};
  const capturedFingerprint = createPreSendDraftFingerprint(input.capturedDraft);

  activeJobTokens.set(input.scopeKey, token);
  setActiveJobRecord(input.scopeKey, {
    scopeKey: input.scopeKey,
    environmentId: input.plan.environmentId,
    machineLabel: input.machineLabel,
    stage: "updating",
  });

  let resolveCaller!: (result: StartPreSendMachineUpdateResult) => void;
  let callerSettled = false;
  const onMountedAbort = () => {
    settleCaller({ kind: "backgrounded" });
  };
  const settleCaller = (result: StartPreSendMachineUpdateResult) => {
    if (callerSettled) return;
    callerSettled = true;
    input.mountedSignal.removeEventListener("abort", onMountedAbort);
    resolveCaller(result);
  };
  const callerPromise = new Promise<StartPreSendMachineUpdateResult>((resolvePromise) => {
    resolveCaller = resolvePromise;
  });

  if (input.mountedSignal.aborted) {
    settleCaller({ kind: "backgrounded" });
  } else {
    input.mountedSignal.addEventListener("abort", onMountedAbort, { once: true });
  }

  const runJob = async () => {
    try {
      const settled = await settlePromise(() =>
        deps.executeUpdate({
          plan: input.plan,
          onStageChange: (stage) => {
            updateActiveJobStage(input.scopeKey, token, stage);
          },
        }),
      );

      if (AsyncResult.isFailure(settled)) {
        releaseActiveJob(input.scopeKey, token);
        const error = squashAtomCommandFailure(settled);
        deps.showAlert(
          resolve(msg`Update failed`),
          errorDisplayMessage(error, resolve) ?? resolve(msg`Your draft is still in the composer.`),
        );
        settleCaller({ kind: "failed" });
        return;
      }

      const outcome = settled.value;
      if (outcome.kind === "aborted") {
        releaseActiveJob(input.scopeKey, token);
        settleCaller({ kind: "failed" });
        return;
      }
      if (outcome.kind === "failed") {
        releaseActiveJob(input.scopeKey, token);
        deps.showAlert(resolve(msg`Update failed`), outcome.failures.join("\n"));
        settleCaller({ kind: "failed" });
        return;
      }
      if (outcome.kind === "reconnect-timeout") {
        releaseActiveJob(input.scopeKey, token);
        deps.showAlert(
          resolve(msg`Update complete`),
          resolve(
            msg`${{ machine: input.machineLabel }} did not reconnect in time. Your draft is still in the composer.`,
          ),
        );
        settleCaller({ kind: "reconnect-timeout" });
        return;
      }

      const liveDraft = deps.readDraftSnapshot(input.draftKey);
      const liveFingerprint = createPreSendDraftFingerprint(liveDraft);
      const draftUnchanged =
        isSamePreSendDraftFingerprint(capturedFingerprint, liveFingerprint) &&
        (input.mountedSignal.aborted || input.isMountedStillSendable?.() !== false);

      if (!draftUnchanged) {
        releaseActiveJob(input.scopeKey, token);
        deps.showAlert(
          resolve(msg`Update complete`),
          resolve(msg`Message was not sent because the draft changed during the update.`),
        );
        settleCaller({ kind: "draft-changed" });
        return;
      }

      if (!input.mountedSignal.aborted) {
        releaseActiveJob(input.scopeKey, token);
        settleCaller({ kind: "ready-mounted" });
        return;
      }

      const dispatchSettled = await settlePromise(() =>
        dispatchPreSendBackgroundTarget(input, resolve, deps),
      );
      releaseActiveJob(input.scopeKey, token);

      if (AsyncResult.isFailure(dispatchSettled)) {
        const error = squashAtomCommandFailure(dispatchSettled);
        deps.showAlert(
          resolve(msg`Update complete`),
          errorDisplayMessage(error, resolve) ?? resolve(msg`Your draft is still in the composer.`),
        );
        return;
      }
      if (!dispatchSettled.value.ok) {
        deps.showAlert(
          resolve(msg`Update complete`),
          dispatchSettled.value.reason || resolve(msg`Your draft is still in the composer.`),
        );
      }
    } finally {
      releaseActiveJob(input.scopeKey, token);
      settleCaller({ kind: "failed" });
    }
  };

  const jobPromise = runJob();
  activeJobPromises.set(input.scopeKey, jobPromise);

  return callerPromise;
}

export function waitForPreSendMachineUpdateForTesting(scopeKey: string): Promise<void> | undefined {
  return activeJobPromises.get(scopeKey);
}

export function resetPreSendMachineUpdatesForTesting(): void {
  activeJobTokens.clear();
  activeJobPromises.clear();
  backgroundDraftDispatchedListeners.clear();
  appAtomRegistry.set(activePreSendMachineUpdatesAtom, {});
}
