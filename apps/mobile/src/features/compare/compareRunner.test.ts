import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import type { CompareModelEntry, ParallelCompareRun } from "./compareMode.types";
import {
  executeParallelCompareRun,
  type CompareDraftAttachmentLike,
  type CompareLaneStartTurnPayload,
  type ComparePreparedAttachmentsResult,
  type CompareRunnerDeps,
} from "./compareRunnerCore";
import { createCompareStore } from "./compareStore";

const MODELS: ReadonlyArray<CompareModelEntry> = [
  {
    selection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-6.2-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    },
    label: "6.2 Sol",
    shortName: "6.2 Sol",
    providerDriver: ProviderDriverKind.make("codex"),
  },
  {
    selection: {
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
      options: [{ id: "reasoningEffort", value: "xhigh" }],
    },
    label: "Gemini 4 Neon",
    shortName: "Neon",
    providerDriver: ProviderDriverKind.make("antigravity"),
  },
];

function makeHarness(options: {
  readonly prepareAttachments: (
    environmentId: EnvironmentId,
    attachments: ReadonlyArray<CompareDraftAttachmentLike>,
  ) => Promise<ComparePreparedAttachmentsResult>;
}) {
  let rawStorage: string | null = null;
  const store = createCompareStore({
    readJson: async () => rawStorage,
    writeJson: async (json) => {
      rawStorage = json;
    },
  });
  let idSeq = 0;
  let retainedCount = 0;
  let releasedCount = 0;
  const dispatched: Array<CompareLaneStartTurnPayload> = [];

  const deps: CompareRunnerDeps = {
    now: () => 1_700_000_000_000,
    nextId: () => {
      idSeq += 1;
      return `id-${idSeq}`;
    },
    retainAttachmentFiles: (attachments) =>
      attachments
        .filter((item) => item.fileUri !== undefined)
        .map(() => {
          retainedCount += 1;
          return () => {
            releasedCount += 1;
          };
        }),
    prepareAttachments: options.prepareAttachments,
    upsertRun: (threadKey, run) => store.upsertRun(threadKey, run),
    updateLane: (threadKey, runId, laneId, patch) =>
      store.updateLane(threadKey, runId, laneId, patch),
    readRun: (threadKey, runId): ParallelCompareRun | undefined =>
      store.getState().runsByThreadKey[threadKey]?.find((entry) => entry.id === runId),
    startLaneTurn: async (_environmentId, payload) => {
      dispatched.push(payload);
      return { ok: true, branch: "main", worktreePath: null };
    },
  };

  return {
    deps,
    dispatched,
    get retainedCount() {
      return retainedCount;
    },
    get releasedCount() {
      return releasedCount;
    },
  };
}

describe("executeParallelCompareRun", () => {
  it("uploads draft images once, rebinds t3-context ids, and forwards attachments to every lane", async () => {
    const attachment: CompareDraftAttachmentLike = {
      type: "image",
      id: "draft-img-1",
      name: "1000333132.jpg",
      fileUri: "file:///tmp/1000333132.jpg",
    };
    const uploadedAttachment = {
      type: "image" as const,
      id: ChatAttachmentId.make("pending-11111111-1111-4111-8111-111111111111"),
      name: "1000333132.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 12_345,
    };
    let prepareCalls = 0;
    const harness = makeHarness({
      prepareAttachments: async () => {
        prepareCalls += 1;
        return {
          status: "ready",
          attachments: [uploadedAttachment],
        };
      },
    });

    const contextId = ComposerContextId.make("4435c6a9-c94f-457f-bbfb-3465c1e21462");
    const run = await executeParallelCompareRun(
      {
        environmentId: EnvironmentId.make("env-1"),
        projectId: ProjectId.make("proj-1"),
        sourceThreadId: ThreadId.make("thread-source"),
        threadKey: "env-1:thread-source",
        prompt: `これどう？ ![1000333132.jpg](t3-context://v1/image/${contextId})`,
        attachments: [attachment],
        context: {
          version: 1,
          records: [
            {
              version: 1,
              kind: "image",
              contextId,
              label: "1000333132.jpg",
              attachmentId: "draft-img-1",
              name: "1000333132.jpg",
              mimeType: "image/jpeg",
              sizeBytes: 12_345,
            },
          ],
        },
        priorMessages: [],
        models: MODELS,
        runtimeMode: "full-access",
        worktreeIsolated: false,
      },
      harness.deps,
    );

    expect(run.prompt).toBe("これどう？");
    expect(run.attachments).toEqual([{ type: "image", name: "1000333132.jpg" }]);
    expect(harness.retainedCount).toBe(1);
    expect(harness.releasedCount).toBe(1);
    expect(prepareCalls).toBe(1);
    expect(harness.dispatched).toHaveLength(2);

    for (const [index, payload] of harness.dispatched.entries()) {
      expect(payload.modelSelection).toEqual(MODELS[index]?.selection);
      expect(payload.message.attachments).toEqual([uploadedAttachment]);
      const imageRecord = payload.message.context?.records[0];
      expect(imageRecord && "attachmentId" in imageRecord ? imageRecord.attachmentId : null).toBe(
        uploadedAttachment.id,
      );
      expect(payload.bootstrap.createThread.title).not.toContain("t3-context://");
      expect(payload.bootstrap.createThread.title).toContain("これどう？");
    }
    expect(run.lanes.every((lane) => lane.status === "running")).toBe(true);
  });

  it("supports image-only prompts with bootstrap text and clean worker titles", async () => {
    const attachment: CompareDraftAttachmentLike = {
      type: "image",
      id: "draft-img-2",
      name: "photo.jpg",
      fileUri: "file:///tmp/photo.jpg",
    };
    const uploadedAttachment = {
      type: "image" as const,
      id: ChatAttachmentId.make("pending-22222222-2222-4222-8222-222222222222"),
      name: "photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 4_096,
    };
    const harness = makeHarness({
      prepareAttachments: async () => ({
        status: "ready",
        attachments: [uploadedAttachment],
      }),
    });

    const contextId = ComposerContextId.make("99999999-9999-4999-8999-999999999999");
    await executeParallelCompareRun(
      {
        environmentId: EnvironmentId.make("env-1"),
        projectId: ProjectId.make("proj-1"),
        sourceThreadId: ThreadId.make("thread-source"),
        threadKey: "env-1:thread-source",
        prompt: `![photo.jpg](t3-context://v1/image/${contextId})`,
        attachments: [attachment],
        context: {
          version: 1,
          records: [
            {
              version: 1,
              kind: "image",
              contextId,
              label: "photo.jpg",
              attachmentId: "draft-img-2",
              name: "photo.jpg",
              mimeType: "image/jpeg",
              sizeBytes: 4_096,
            },
          ],
        },
        priorMessages: [],
        models: MODELS,
        runtimeMode: "full-access",
        worktreeIsolated: false,
      },
      harness.deps,
    );

    expect(harness.dispatched[0]?.message.text).toBe(ATTACHMENT_ONLY_BOOTSTRAP_PROMPT);
    expect(harness.dispatched[0]?.message.attachments).toEqual([uploadedAttachment]);
    expect(harness.dispatched[0]?.bootstrap.createThread.title).toBe(
      "Compare [6.2 Sol]: Attached image",
    );
  });

  it("marks all lanes failed and releases file holds if attachment upload fails", async () => {
    const attachment: CompareDraftAttachmentLike = {
      type: "image",
      id: "draft-img-3",
      name: "broken.jpg",
      fileUri: "file:///tmp/broken.jpg",
    };
    const harness = makeHarness({
      prepareAttachments: async () => {
        throw new Error("Upload failed for 'broken.jpg'.");
      },
    });

    const run = await executeParallelCompareRun(
      {
        environmentId: EnvironmentId.make("env-1"),
        projectId: ProjectId.make("proj-1"),
        sourceThreadId: ThreadId.make("thread-source"),
        threadKey: "env-1:thread-source",
        prompt: "Check this",
        attachments: [attachment],
        priorMessages: [],
        models: MODELS,
        runtimeMode: "full-access",
        worktreeIsolated: false,
      },
      harness.deps,
    );

    expect(harness.dispatched).toHaveLength(0);
    expect(harness.retainedCount).toBe(1);
    expect(harness.releasedCount).toBe(1);
    expect(run.lanes.map((lane) => ({ status: lane.status, err: lane.errorMessage }))).toEqual([
      { status: "failed", err: "Upload failed for 'broken.jpg'." },
      { status: "failed", err: "Upload failed for 'broken.jpg'." },
    ]);
  });
});
