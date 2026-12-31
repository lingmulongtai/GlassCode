import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { MachineUpdatePlan } from "../features/settings/environmentFleetUpdates";
import type { PreSendUpdateRunOutcome } from "../features/threads/environmentUpdatePrompt";
import { appAtomRegistry } from "./atom-registry";
import {
  activePreSendMachineUpdatesAtom,
  cancelPreSendMachineUpdate,
  createPreSendDraftFingerprint,
  getActivePreSendMachineUpdate,
  hasActivePreSendMachineUpdate,
  hasActivePreSendMachineUpdateForEnvironment,
  isSamePreSendDraftFingerprint,
  notifyBackgroundDraftDispatched,
  resetPreSendMachineUpdatesForTesting,
  startPreSendMachineUpdate,
  subscribeBackgroundDraftDispatched,
  waitForPreSendMachineUpdateForTesting,
  type PreSendMachineUpdateDeps,
  type PreSendMachineUpdateStage,
} from "./pre-send-machine-update";
import type { ComposerDraft } from "./use-composer-drafts";

const ENV_OMBP = EnvironmentId.make("env-ombp");
const ENV_OTHER = EnvironmentId.make("env-other");
const THREAD_1 = ThreadId.make("thread-1");
const THREAD_2 = ThreadId.make("thread-2");
const PROJECT_1 = ProjectId.make("project-1");
const MSG_1 = MessageId.make("msg-1");

function makePlan(overrides: Partial<MachineUpdatePlan> = {}): MachineUpdatePlan {
  return {
    environmentId: overrides.environmentId ?? ENV_OMBP,
    label: overrides.label ?? "OMBP",
    serverVersion: overrides.serverVersion ?? "0.1.17",
    targetServerVersion: overrides.targetServerVersion ?? "0.1.18",
    canUpdateServer: overrides.canUpdateServer ?? true,
    updatableProviders: overrides.updatableProviders ?? [],
    canUpdateProviders: overrides.canUpdateProviders ?? true,
    serverUpdating: overrides.serverUpdating ?? false,
    providerUpdating: overrides.providerUpdating ?? false,
    outdated: overrides.outdated ?? false,
    managedDenial: overrides.managedDenial ?? null,
  };
}

function makeDraft(overrides: Partial<ComposerDraft> = {}): ComposerDraft {
  return {
    text: overrides.text ?? "Ship the background update fix",
    attachments: overrides.attachments ?? [],
    ...(overrides.context !== undefined ? { context: overrides.context } : {}),
    ...(overrides.modelSelection !== undefined ? { modelSelection: overrides.modelSelection } : {}),
    ...(overrides.runtimeMode !== undefined ? { runtimeMode: overrides.runtimeMode } : {}),
    ...(overrides.interactionMode !== undefined
      ? { interactionMode: overrides.interactionMode }
      : {}),
    ...(overrides.freshContext !== undefined ? { freshContext: overrides.freshContext } : {}),
    ...(overrides.workspaceSelection !== undefined
      ? { workspaceSelection: overrides.workspaceSelection }
      : {}),
    ...(overrides.project !== undefined ? { project: overrides.project } : {}),
  };
}

function createDeferredUpdate() {
  let stageCallback: ((stage: PreSendMachineUpdateStage) => void) | undefined;
  let resolveRun!: (outcome: PreSendUpdateRunOutcome) => void;
  let rejectRun!: (error: unknown) => void;
  const executeUpdate = vi.fn<PreSendMachineUpdateDeps["executeUpdate"]>(({ onStageChange }) => {
    stageCallback = onStageChange;
    onStageChange?.("updating");
    return new Promise<PreSendUpdateRunOutcome>((resolve, reject) => {
      resolveRun = resolve;
      rejectRun = reject;
    });
  });

  return {
    executeUpdate,
    emitStage(stage: PreSendMachineUpdateStage) {
      stageCallback?.(stage);
    },
    resolve(outcome: PreSendUpdateRunOutcome) {
      resolveRun(outcome);
    },
    reject(error: unknown) {
      rejectRun(error);
    },
  };
}

beforeEach(() => {
  resetPreSendMachineUpdatesForTesting();
});

afterEach(() => {
  resetPreSendMachineUpdatesForTesting();
  vi.clearAllMocks();
});

describe("createPreSendDraftFingerprint / isSamePreSendDraftFingerprint", () => {
  it("ignores attachment upload metadata changes while detecting content or settings edits", () => {
    const baseAttachment = {
      id: "att-1",
      type: "image" as const,
      name: "shot.png",
      mimeType: "image/png",
      sizeBytes: 1200,
      fileUri: "file:///shot.png",
      previewUri: "file:///shot.png",
    };
    const captured = createPreSendDraftFingerprint(
      makeDraft({
        text: "Check screenshot",
        attachments: [baseAttachment],
      }),
    );
    const afterUploadMetadata = createPreSendDraftFingerprint(
      makeDraft({
        text: "Check screenshot",
        attachments: [
          {
            ...baseAttachment,
            uploadedAttachmentId: "server-att-99",
            uploadEnvironmentId: ENV_OMBP,
          },
        ],
      }),
    );
    expect(isSamePreSendDraftFingerprint(captured, afterUploadMetadata)).toBe(true);

    const editedText = createPreSendDraftFingerprint(
      makeDraft({
        text: "Check screenshot (edited)",
        attachments: [baseAttachment],
      }),
    );
    const removedAttachment = createPreSendDraftFingerprint(
      makeDraft({
        text: "Check screenshot",
        attachments: [],
      }),
    );
    const changedModel = createPreSendDraftFingerprint(
      makeDraft({
        text: "Check screenshot",
        attachments: [baseAttachment],
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5.4",
        },
      }),
    );
    const changedFresh = createPreSendDraftFingerprint(
      makeDraft({
        text: "Check screenshot",
        attachments: [baseAttachment],
        freshContext: true,
      }),
    );
    const changedProject = createPreSendDraftFingerprint(
      makeDraft({
        text: "Check screenshot",
        attachments: [baseAttachment],
        project: {
          environmentId: ENV_OMBP,
          projectId: PROJECT_1,
          createdAt: "2026-12-22T00:00:00.000Z",
        },
      }),
    );

    expect(isSamePreSendDraftFingerprint(captured, editedText)).toBe(false);
    expect(isSamePreSendDraftFingerprint(captured, removedAttachment)).toBe(false);
    expect(isSamePreSendDraftFingerprint(captured, changedModel)).toBe(false);
    expect(isSamePreSendDraftFingerprint(captured, changedFresh)).toBe(false);
    expect(isSamePreSendDraftFingerprint(captured, changedProject)).toBe(false);
  });
});

describe("startPreSendMachineUpdate", () => {
  it("continues update -> reconnect -> background send after navigating away and clears active stage", async () => {
    const scopeKey = `${ENV_OMBP}:${THREAD_1}`;
    const draft = makeDraft({ text: "Run the deploy check" });
    const controller = new AbortController();
    const update = createDeferredUpdate();
    const sendThreadDraft = vi.fn(async () => ({ ok: true as const, messageId: MSG_1 }));
    const showAlert = vi.fn();
    const armLiveActivity = vi.fn();

    const callerPromise = startPreSendMachineUpdate(
      {
        scopeKey,
        draftKey: scopeKey,
        plan: makePlan(),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: controller.signal,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Deploy thread",
          followUp: "steer",
        },
      },
      {
        executeUpdate: update.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert,
        armLiveActivity,
      },
    );

    expect(getActivePreSendMachineUpdate(scopeKey)).toEqual({
      scopeKey,
      environmentId: ENV_OMBP,
      machineLabel: "OMBP",
      stage: "updating",
      previewText: "Run the deploy check",
      attachmentCount: 0,
      imagePreviewUris: [],
    });
    expect(hasActivePreSendMachineUpdate(scopeKey)).toBe(true);
    expect(hasActivePreSendMachineUpdateForEnvironment(ENV_OMBP)).toBe(true);

    // User navigates away -> screen unmounts and aborts its scope signal.
    controller.abort();
    await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });

    // Background update is STILL running and advances to reconnecting.
    expect(hasActivePreSendMachineUpdate(scopeKey)).toBe(true);
    update.emitStage("reconnecting");
    expect(getActivePreSendMachineUpdate(scopeKey)?.stage).toBe("reconnecting");

    // Reconnect succeeds -> dispatches automatically in the background.
    const jobPromise = waitForPreSendMachineUpdateForTesting(scopeKey);
    expect(jobPromise).toBeDefined();
    update.resolve({ kind: "ready" });
    await jobPromise;

    expect(sendThreadDraft).toHaveBeenCalledTimes(1);
    expect(sendThreadDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENV_OMBP,
        threadId: THREAD_1,
        followUpOverride: "steer",
      }),
    );
    expect(armLiveActivity).toHaveBeenCalledWith({
      environmentId: ENV_OMBP,
      threadTitle: "Deploy thread",
      projectTitle: "OMBP",
    });
    expect(showAlert).not.toHaveBeenCalled();
    expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
    expect(hasActivePreSendMachineUpdate(scopeKey)).toBe(false);
    expect(hasActivePreSendMachineUpdateForEnvironment(ENV_OMBP)).toBe(false);
  });

  it("delegates back to the mounted screen when the user stays on the thread", async () => {
    const scopeKey = `${ENV_OMBP}:${THREAD_1}`;
    const draft = makeDraft();
    const controller = new AbortController();
    const update = createDeferredUpdate();
    const sendThreadDraft = vi.fn(async () => ({ ok: true as const, messageId: MSG_1 }));
    const showAlert = vi.fn();

    const callerPromise = startPreSendMachineUpdate(
      {
        scopeKey,
        draftKey: scopeKey,
        plan: makePlan(),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: controller.signal,
        isMountedStillSendable: () => true,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Active thread",
        },
      },
      {
        executeUpdate: update.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert,
      },
    );

    update.emitStage("reconnecting");
    update.resolve({ kind: "ready" });

    await expect(callerPromise).resolves.toEqual({ kind: "ready-mounted" });
    expect(sendThreadDraft).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
    expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
    expect(hasActivePreSendMachineUpdate(scopeKey)).toBe(false);
  });

  it("exposes live updating -> reconnecting -> null stages to a returning screen via the reactive atom", async () => {
    const scopeKey = `${ENV_OMBP}:${THREAD_1}`;
    const draft = makeDraft();
    const controller = new AbortController();
    const update = createDeferredUpdate();
    const sendThreadDraft = vi.fn(async () => ({ ok: true as const, messageId: MSG_1 }));

    const callerPromise = startPreSendMachineUpdate(
      {
        scopeKey,
        draftKey: scopeKey,
        plan: makePlan(),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: controller.signal,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Returning thread",
        },
      },
      {
        executeUpdate: update.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert: vi.fn(),
      },
    );

    // Leave the thread first.
    controller.abort();
    await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });

    // Simulate a newly mounted screen returning to the thread and subscribing to the atom.
    const observedStages: Array<PreSendMachineUpdateStage | null> = [
      appAtomRegistry.get(activePreSendMachineUpdatesAtom)[scopeKey]?.stage ?? null,
    ];
    const unsubscribe = appAtomRegistry.subscribe(activePreSendMachineUpdatesAtom, (records) => {
      observedStages.push(records[scopeKey]?.stage ?? null);
    });

    update.emitStage("reconnecting");
    const jobPromise = waitForPreSendMachineUpdateForTesting(scopeKey);
    update.resolve({ kind: "ready" });
    await jobPromise;
    unsubscribe();

    expect(observedStages).toEqual(["updating", "reconnecting", null]);
    expect(sendThreadDraft).toHaveBeenCalledTimes(1);
  });

  it("dispatches a detached new-task draft in the background after navigating away", async () => {
    const draftKey = "new-task-draft:abc";
    const draft = makeDraft({
      text: "Create a brand new task",
      project: {
        environmentId: ENV_OMBP,
        projectId: PROJECT_1,
        createdAt: "2026-12-22T00:00:00.000Z",
      },
    });
    const controller = new AbortController();
    const update = createDeferredUpdate();
    const dispatchedTargets: Array<{ environmentId: EnvironmentId; threadId: ThreadId }> = [];
    const unsubscribe = subscribeBackgroundDraftDispatched(draftKey, (target) => {
      dispatchedTargets.push(target);
    });
    const dispatchDetached = vi.fn(async () => {
      notifyBackgroundDraftDispatched(draftKey, {
        environmentId: ENV_OMBP,
        threadId: THREAD_2,
      });
      return { ok: true as const, messageId: MSG_1 };
    });
    const sendThreadDraft = vi.fn();
    const showAlert = vi.fn();

    const callerPromise = startPreSendMachineUpdate(
      {
        scopeKey: draftKey,
        draftKey,
        plan: makePlan(),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: controller.signal,
        target: {
          kind: "draft",
          dispatchDetached,
        },
      },
      {
        executeUpdate: update.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert,
      },
    );

    controller.abort();
    await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });

    const jobPromise = waitForPreSendMachineUpdateForTesting(draftKey);
    update.resolve({ kind: "ready" });
    await jobPromise;
    unsubscribe();

    expect(dispatchDetached).toHaveBeenCalledTimes(1);
    expect(sendThreadDraft).not.toHaveBeenCalled();
    expect(dispatchedTargets).toEqual([{ environmentId: ENV_OMBP, threadId: THREAD_2 }]);
    expect(showAlert).not.toHaveBeenCalled();
    expect(getActivePreSendMachineUpdate(draftKey)).toBeNull();
  });

  it("clears the job, preserves the draft, alerts, and does NOT send on update failure, exception, or reconnect timeout", async () => {
    const scopeKey = `${ENV_OMBP}:${THREAD_1}`;
    const draft = makeDraft();

    // 1. Update failed outcome after navigating away.
    {
      const controller = new AbortController();
      const update = createDeferredUpdate();
      const sendThreadDraft = vi.fn();
      const showAlert = vi.fn();

      const callerPromise = startPreSendMachineUpdate(
        {
          scopeKey,
          draftKey: scopeKey,
          plan: makePlan(),
          machineLabel: "OMBP",
          capturedDraft: draft,
          mountedSignal: controller.signal,
          target: {
            kind: "thread",
            environmentId: ENV_OMBP,
            threadId: THREAD_1,
            threadTitle: "Thread",
          },
        },
        {
          executeUpdate: update.executeUpdate,
          readDraftSnapshot: () => draft,
          sendThreadDraft,
          showAlert,
        },
      );

      controller.abort();
      await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });
      const jobPromise = waitForPreSendMachineUpdateForTesting(scopeKey);
      update.resolve({ kind: "failed", failures: ["OMBP: Download failed"] });
      await jobPromise;

      expect(sendThreadDraft).not.toHaveBeenCalled();
      expect(showAlert).toHaveBeenCalledWith("Update failed", "OMBP: Download failed");
      expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
      expect(hasActivePreSendMachineUpdate(scopeKey)).toBe(false);
    }

    // 2. Reconnect timeout after navigating away.
    {
      const controller = new AbortController();
      const update = createDeferredUpdate();
      const sendThreadDraft = vi.fn();
      const showAlert = vi.fn();

      const callerPromise = startPreSendMachineUpdate(
        {
          scopeKey,
          draftKey: scopeKey,
          plan: makePlan(),
          machineLabel: "OMBP",
          capturedDraft: draft,
          mountedSignal: controller.signal,
          target: {
            kind: "thread",
            environmentId: ENV_OMBP,
            threadId: THREAD_1,
            threadTitle: "Thread",
          },
        },
        {
          executeUpdate: update.executeUpdate,
          readDraftSnapshot: () => draft,
          sendThreadDraft,
          showAlert,
        },
      );

      controller.abort();
      await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });
      const jobPromise = waitForPreSendMachineUpdateForTesting(scopeKey);
      update.emitStage("reconnecting");
      update.resolve({ kind: "reconnect-timeout" });
      await jobPromise;

      expect(sendThreadDraft).not.toHaveBeenCalled();
      expect(showAlert).toHaveBeenCalledWith(
        "Update complete",
        "OMBP did not reconnect in time. Your draft is still in the composer.",
      );
      expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
    }

    // 3. Unexpected rejection from executeUpdate while navigated away.
    {
      const controller = new AbortController();
      const update = createDeferredUpdate();
      const sendThreadDraft = vi.fn();
      const showAlert = vi.fn();

      const callerPromise = startPreSendMachineUpdate(
        {
          scopeKey,
          draftKey: scopeKey,
          plan: makePlan(),
          machineLabel: "OMBP",
          capturedDraft: draft,
          mountedSignal: controller.signal,
          target: {
            kind: "thread",
            environmentId: ENV_OMBP,
            threadId: THREAD_1,
            threadTitle: "Thread",
          },
        },
        {
          executeUpdate: update.executeUpdate,
          readDraftSnapshot: () => draft,
          sendThreadDraft,
          showAlert,
        },
      );

      controller.abort();
      await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });
      const jobPromise = waitForPreSendMachineUpdateForTesting(scopeKey);
      update.reject(new Error("Socket crashed"));
      await jobPromise;

      expect(sendThreadDraft).not.toHaveBeenCalled();
      expect(showAlert).toHaveBeenCalledWith("Update failed", "Socket crashed");
      expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
    }

    // 4. Background dispatch failure surfaces alert and clears active stage.
    {
      const controller = new AbortController();
      const update = createDeferredUpdate();
      const sendThreadDraft = vi.fn(async () => ({
        ok: false as const,
        reason: "Open the thread to respond to the pending request.",
      }));
      const showAlert = vi.fn();

      const callerPromise = startPreSendMachineUpdate(
        {
          scopeKey,
          draftKey: scopeKey,
          plan: makePlan(),
          machineLabel: "OMBP",
          capturedDraft: draft,
          mountedSignal: controller.signal,
          target: {
            kind: "thread",
            environmentId: ENV_OMBP,
            threadId: THREAD_1,
            threadTitle: "Thread",
          },
        },
        {
          executeUpdate: update.executeUpdate,
          readDraftSnapshot: () => draft,
          sendThreadDraft,
          showAlert,
        },
      );

      controller.abort();
      await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });
      const jobPromise = waitForPreSendMachineUpdateForTesting(scopeKey);
      update.resolve({ kind: "ready" });
      await jobPromise;

      expect(sendThreadDraft).toHaveBeenCalledTimes(1);
      expect(showAlert).toHaveBeenCalledWith(
        "Update complete",
        "Open the thread to respond to the pending request.",
      );
      expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
    }
  });

  it("ignores duplicate concurrent submissions for the same scopeKey while allowing distinct scopes", async () => {
    const scopeA = `${ENV_OMBP}:${THREAD_1}`;
    const scopeB = `${ENV_OTHER}:${THREAD_2}`;
    const draft = makeDraft();
    const controllerA = new AbortController();
    const controllerB = new AbortController();
    const updateA = createDeferredUpdate();
    const updateB = createDeferredUpdate();
    const sendThreadDraft = vi.fn(async () => ({ ok: true as const, messageId: MSG_1 }));

    const firstPromise = startPreSendMachineUpdate(
      {
        scopeKey: scopeA,
        draftKey: scopeA,
        plan: makePlan({ environmentId: ENV_OMBP }),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: controllerA.signal,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Thread A",
        },
      },
      {
        executeUpdate: updateA.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert: vi.fn(),
      },
    );

    // Duplicate submission on the same thread is ignored immediately.
    const duplicateResult = await startPreSendMachineUpdate(
      {
        scopeKey: scopeA,
        draftKey: scopeA,
        plan: makePlan({ environmentId: ENV_OMBP }),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: new AbortController().signal,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Thread A",
        },
      },
      {
        executeUpdate: updateA.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert: vi.fn(),
      },
    );
    expect(duplicateResult).toEqual({ kind: "already-in-flight" });
    expect(updateA.executeUpdate).toHaveBeenCalledTimes(1);

    // Different scopeKey tracks independently.
    const secondPromise = startPreSendMachineUpdate(
      {
        scopeKey: scopeB,
        draftKey: scopeB,
        plan: makePlan({ environmentId: ENV_OTHER, label: "Other" }),
        machineLabel: "Other",
        capturedDraft: draft,
        mountedSignal: controllerB.signal,
        target: {
          kind: "thread",
          environmentId: ENV_OTHER,
          threadId: THREAD_2,
          threadTitle: "Thread B",
        },
      },
      {
        executeUpdate: updateB.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert: vi.fn(),
      },
    );
    expect(getActivePreSendMachineUpdate(scopeA)?.machineLabel).toBe("OMBP");
    expect(getActivePreSendMachineUpdate(scopeB)?.machineLabel).toBe("Other");

    updateA.resolve({ kind: "ready" });
    updateB.resolve({ kind: "ready" });
    await expect(firstPromise).resolves.toEqual({ kind: "ready-mounted" });
    await expect(secondPromise).resolves.toEqual({ kind: "ready-mounted" });
    expect(appAtomRegistry.get(activePreSendMachineUpdatesAtom)).toEqual({});
  });

  it("blocks stale background send if the draft was edited or cleared while updating", async () => {
    const scopeKey = `${ENV_OMBP}:${THREAD_1}`;
    let liveDraft = makeDraft({ text: "Original message" });
    const controller = new AbortController();
    const update = createDeferredUpdate();
    const sendThreadDraft = vi.fn();
    const showAlert = vi.fn();

    const callerPromise = startPreSendMachineUpdate(
      {
        scopeKey,
        draftKey: scopeKey,
        plan: makePlan(),
        machineLabel: "OMBP",
        capturedDraft: liveDraft,
        mountedSignal: controller.signal,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Thread",
        },
      },
      {
        executeUpdate: update.executeUpdate,
        readDraftSnapshot: () => liveDraft,
        sendThreadDraft,
        showAlert,
      },
    );

    controller.abort();
    await expect(callerPromise).resolves.toEqual({ kind: "backgrounded" });

    // User returned or modified/cleared the draft before update completed.
    liveDraft = makeDraft({ text: "Different draft text" });

    const jobPromise = waitForPreSendMachineUpdateForTesting(scopeKey);
    update.resolve({ kind: "ready" });
    await jobPromise;

    expect(sendThreadDraft).not.toHaveBeenCalled();
    expect(showAlert).toHaveBeenCalledWith(
      "Update complete",
      "Message was not sent because the draft changed during the update.",
    );
    expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
  });

  it("respects isMountedStillSendable when still mounted", async () => {
    const scopeKey = `${ENV_OMBP}:${THREAD_1}`;
    const draft = makeDraft();
    const controller = new AbortController();
    const update = createDeferredUpdate();
    const sendThreadDraft = vi.fn();
    const showAlert = vi.fn();

    const callerPromise = startPreSendMachineUpdate(
      {
        scopeKey,
        draftKey: scopeKey,
        plan: makePlan(),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: controller.signal,
        isMountedStillSendable: () => false,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Thread",
        },
      },
      {
        executeUpdate: update.executeUpdate,
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert,
      },
    );

    update.resolve({ kind: "ready" });
    await expect(callerPromise).resolves.toEqual({ kind: "draft-changed" });
    expect(sendThreadDraft).not.toHaveBeenCalled();
    expect(showAlert).toHaveBeenCalledWith(
      "Update complete",
      "Message was not sent because the draft changed during the update.",
    );
    expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();
  });

  it("exposes captured draft preview metadata and supports cancelling wait-and-send without alerting", async () => {
    const scopeKey = `${ENV_OMBP}:${THREAD_1}`;
    const draft = makeDraft({ text: "  もっとリアルに  " });
    const controller = new AbortController();
    let capturedSignal: AbortSignal | undefined;
    const update = createDeferredUpdate();
    const sendThreadDraft = vi.fn();
    const showAlert = vi.fn();

    const callerPromise = startPreSendMachineUpdate(
      {
        scopeKey,
        draftKey: scopeKey,
        plan: makePlan(),
        machineLabel: "OMBP",
        capturedDraft: draft,
        mountedSignal: controller.signal,
        target: {
          kind: "thread",
          environmentId: ENV_OMBP,
          threadId: THREAD_1,
          threadTitle: "Thread",
        },
      },
      {
        executeUpdate: (input) => {
          capturedSignal = input.signal;
          return update.executeUpdate(input);
        },
        readDraftSnapshot: () => draft,
        sendThreadDraft,
        showAlert,
      },
    );

    expect(getActivePreSendMachineUpdate(scopeKey)).toMatchObject({
      scopeKey,
      machineLabel: "OMBP",
      stage: "updating",
      previewText: "もっとリアルに",
      attachmentCount: 0,
      imagePreviewUris: [],
    });

    expect(cancelPreSendMachineUpdate(scopeKey)).toBe(true);
    expect(capturedSignal?.aborted).toBe(true);
    expect(getActivePreSendMachineUpdate(scopeKey)).toBeNull();

    update.resolve({ kind: "aborted" });
    await expect(callerPromise).resolves.toEqual({ kind: "failed" });
    expect(sendThreadDraft).not.toHaveBeenCalled();
    expect(showAlert).not.toHaveBeenCalled();
  });
});
