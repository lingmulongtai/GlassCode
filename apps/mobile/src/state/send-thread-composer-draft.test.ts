import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import { AsyncResult, Atom } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  granted: true,
  connectionState: "connected" as "connected" | "disconnected",
  serverConfig: {
    providers: [{ instanceId: "codex", driver: "codex", enabled: true }],
    environment: { capabilities: { freshContext: true } },
    settings: {},
  } as unknown as ServerConfig,
  thread: {
    environmentId: "env-1",
    id: "thread-1",
    projectId: "project-1",
    title: "Voice thread",
    modelSelection: { instanceId: "codex", model: "gpt-5.4" },
    runtimeMode: "full-access",
    latestRun: null,
    runtime: { status: "idle", activeRunId: null },
    source: { pendingRuntimeRequest: null },
  } as Record<string, unknown> | null,
  projection: null as Record<string, unknown> | null,
  queueWorkflow: null as { readonly canPromoteToSteer?: boolean } | null,
  pendingRequests: { approvals: [] as unknown[], userInputs: [] as unknown[] },
  queuedEdit: null as Record<string, unknown> | null,
  attachmentBlockReason: null as string | null,
  preparingAttachments: false,
  draft: {
    text: "Dictated prompt",
    attachments: [] as Array<Record<string, unknown>>,
    context: undefined,
    modelSelection: undefined,
    runtimeMode: undefined,
  },
  followUpBehavior: "queue" as "queue" | "steer",
  enqueue: vi.fn(async () => {}),
  clearDraft: vi.fn(),
  mergeDraft: vi.fn(async () => {}),
  appendAttachments: vi.fn(),
  setFreshPending: vi.fn(),
}));

vi.mock("./threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentThreadShells: {
      threadShellAtom: () => Atom.make(state.thread),
    },
    environmentThreadDetails: {
      threadAtom: () =>
        Atom.make(state.projection === null ? null : { projection: state.projection }),
      visibleTurnItemsAtom: () => Atom.make([]),
      queueWorkflowAtom: () => Atom.make(state.queueWorkflow),
      pendingRequestsAtom: () => Atom.make(state.pendingRequests),
    },
  };
});

vi.mock("./use-remote-environment-registry", () => ({
  getEnvironmentRuntimeState: () => ({
    connectionState: state.connectionState,
    serverConfig: state.serverConfig,
  }),
}));

vi.mock("./session", async () => {
  const { Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  return {
    environmentSession: {
      preparedConnectionValueAtom: Atom.family(() => Atom.make(Option.none())),
    },
    readEnvironmentScope: (_environmentId: string, scope: string) =>
      scope === AuthOrchestrationOperateScope && state.granted,
  };
});

vi.mock("./thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    threadOutboxManager: {
      queuedMessagesByThreadKeyAtom: Atom.make({}),
    },
    enqueueThreadOutboxMessage: state.enqueue,
  };
});

vi.mock("./pending-thread-creation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    pendingThreadCreationOutcomesAtom: Atom.make({}),
    selectThreadCreationDetail: () => ({ pendingCreation: null, detailRef: null }),
  };
});

vi.mock("./queued-run-edit", () => ({
  getQueuedRunEdit: () => state.queuedEdit,
}));

vi.mock("./composer-attachment-uploads", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerAttachmentUploadsAtom: Atom.make({}),
    composerAttachmentUploadBlockReason: () => state.attachmentBlockReason,
  };
});

vi.mock("./composer-preparing-attachments", () => ({
  hasPreparingComposerAttachments: () => state.preparingAttachments,
}));

vi.mock("./use-composer-drafts", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerContextImportsAtom: Atom.make({}),
    getComposerDraftSnapshot: () => state.draft,
    flushComposerDrafts: vi.fn(async () => {}),
    isFreshSessionPending: () => false,
    setFreshSessionPending: state.setFreshPending,
    clearComposerDraftContent: state.clearDraft,
    mergeComposerDraftContent: state.mergeDraft,
    appendComposerDraftAttachments: state.appendAttachments,
    scheduleUnusedComposerAttachmentCleanup: vi.fn(),
  };
});

vi.mock("./preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: Atom.make(
      AsyncResult.success({ followUpBehavior: "queue" as "queue" | "steer" }),
    ),
  };
});

vi.mock("../lib/modelOptions", () => ({
  isModelSelectionUnavailable: () => false,
  describeUnavailableModelSelection: () => ({ title: "Unavailable", detail: "Model unavailable" }),
}));

vi.mock("../lib/commandMetadata", () => ({
  makeQueuedMessageMetadata: () => ({
    messageId: "msg-1",
    commandId: "cmd-1",
    createdAt: "2026-12-05T14:00:00.000Z",
  }),
}));

import { appAtomRegistry } from "./atom-registry";
import { mobilePreferencesAtom } from "./preferences";
import { sendThreadComposerDraft } from "./send-thread-composer-draft";

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_ID = ThreadId.make("thread-1");

describe("sendThreadComposerDraft", () => {
  beforeEach(() => {
    state.granted = true;
    state.connectionState = "connected";
    state.thread = {
      environmentId: ENV_ID,
      id: THREAD_ID,
      projectId: ProjectId.make("project-1"),
      title: "Voice thread",
      modelSelection: { instanceId: "codex", model: "gpt-5.4" },
      runtimeMode: "full-access",
      latestRun: null,
      runtime: { status: "idle", activeRunId: null },
      source: { pendingRuntimeRequest: null },
    };
    state.projection = null;
    state.queueWorkflow = null;
    state.pendingRequests = { approvals: [], userInputs: [] };
    state.queuedEdit = null;
    state.attachmentBlockReason = null;
    state.preparingAttachments = false;
    state.followUpBehavior = "queue";
    appAtomRegistry.set(
      mobilePreferencesAtom as Atom.Writable<
        AsyncResult.AsyncResult<{ followUpBehavior: "queue" | "steer" }>
      >,
      AsyncResult.success({ followUpBehavior: "queue" }),
    );
    state.draft = {
      text: "Dictated prompt",
      attachments: [],
      context: undefined,
      modelSelection: undefined,
      runtimeMode: undefined,
    };
    vi.clearAllMocks();
  });

  it("enqueues the draft and clears composer content when sendable", async () => {
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
    });
    expect(result).toEqual({ ok: true, messageId: "msg-1" });
    expect(state.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        text: "Dictated prompt",
      }),
    );
    expect(state.clearDraft).toHaveBeenCalledWith("env-1:thread-1", {
      deferAttachmentCleanup: true,
    });
  });

  it("returns a clear reason when the draft is empty", async () => {
    state.draft.text = "   ";
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
    });
    expect(result).toEqual({ ok: false, reason: "Nothing to send." });
    expect(state.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { preparing: true, reason: "Preparing attachments…" },
    { preparing: false, reason: "Uploading attachment…" },
  ])("blocks and explains unfinished attachments: $reason", async ({ preparing, reason }) => {
    state.preparingAttachments = preparing;
    if (!preparing) state.attachmentBlockReason = reason;
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
    });
    expect(result).toEqual({ ok: false, reason });
    expect(state.enqueue).not.toHaveBeenCalled();
  });

  it("blocks and explains when the thread has a pending approval request", async () => {
    state.pendingRequests = { approvals: [{ requestId: "req-1" }], userInputs: [] };
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
    });
    expect(result).toEqual({
      ok: false,
      reason: "Open the thread to respond to the pending request.",
    });
    expect(state.enqueue).not.toHaveBeenCalled();
  });

  it("respects busy thread queue/steer rules via the shared dispatch resolver", async () => {
    state.thread = {
      ...state.thread!,
      runtime: { status: "running", activeRunId: "run-1" },
    };
    state.queueWorkflow = { canPromoteToSteer: true };
    state.followUpBehavior = "steer";
    appAtomRegistry.set(
      mobilePreferencesAtom as Atom.Writable<
        AsyncResult.AsyncResult<{ followUpBehavior: "queue" | "steer" }>
      >,
      AsyncResult.success({ followUpBehavior: "steer" }),
    );
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
    });
    expect(result).toEqual({ ok: true, messageId: "msg-1" });
    expect(state.enqueue).toHaveBeenCalledWith(expect.objectContaining({ dispatchMode: "steer" }));
  });

  it("applies followUpOverride when explicitly requested", async () => {
    state.thread = {
      ...state.thread!,
      runtime: { status: "running", activeRunId: "run-1" },
    };
    state.queueWorkflow = { canPromoteToSteer: true };
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      followUpOverride: "steer",
    });
    expect(result).toEqual({ ok: true, messageId: "msg-1" });
    expect(state.enqueue).toHaveBeenCalledWith(expect.objectContaining({ dispatchMode: "steer" }));
  });

  it("blocks connected read-only threads with an explicit reason", async () => {
    state.granted = false;
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
    });
    expect(result).toEqual({
      ok: false,
      reason: "This connection cannot control this task.",
    });
    expect(state.enqueue).not.toHaveBeenCalled();
  });

  it("dispatches a detached voice draft snapshot without clearing the live composer draft", async () => {
    state.draft.text = "Prompt 2 currently being typed";
    const result = await sendThreadComposerDraft({
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      detachedDraft: {
        text: "Prompt 1 dictated earlier",
        attachments: [],
      },
    });
    expect(result).toEqual({ ok: true, messageId: "msg-1" });
    expect(state.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        text: "Prompt 1 dictated earlier",
      }),
    );
    expect(state.clearDraft).not.toHaveBeenCalled();
  });
});
