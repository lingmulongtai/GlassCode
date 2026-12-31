import {
  MessageId,
  ThreadId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import { restoreAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { msg } from "gt-react-native";

import type { UploadedMobileAttachment } from "../../lib/attachmentUpload";
import {
  serializeComposerMessageForServer,
  uploadedComposerContext,
} from "../../lib/composerContext";
import { m } from "../../i18n/messages";
import {
  buildCompareWorkerPrompt,
  buildCompareWorkerTitle,
  cleanComparePromptForDisplay,
  compareAttachmentFallbackLabel,
  type ComparePriorMessage,
} from "./compareLogic";
import type {
  CompareAttachmentMeta,
  CompareLaneRecord,
  CompareModelEntry,
  ParallelCompareRun,
} from "./compareMode.types";

export interface CompareDraftAttachmentLike {
  readonly type: "image" | "file";
  readonly id: string;
  readonly name: string;
  readonly fileUri?: string | undefined;
}

export type ComparePreparedAttachmentsResult =
  | {
      readonly status: "ready";
      readonly attachments: ReadonlyArray<UploadedMobileAttachment>;
    }
  | {
      readonly status: "abandoned";
    };

export interface CompareLaneStartTurnPayload {
  readonly threadId: ThreadId;
  readonly creationSource: "mobile";
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: typeof DEFAULT_PROVIDER_INTERACTION_MODE;
  readonly createdAt: string;
  readonly message: {
    readonly messageId: MessageId;
    readonly role: "user";
    readonly text: string;
    readonly attachments: ReadonlyArray<UploadedMobileAttachment>;
    readonly context?: OrchestrationMessageContext;
  };
  readonly bootstrap: {
    readonly createThread: {
      readonly projectId: ProjectId;
      readonly title: string;
      readonly modelSelection: ModelSelection;
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: typeof DEFAULT_PROVIDER_INTERACTION_MODE;
      readonly branch: string | null;
      readonly worktreePath: string | null;
      readonly createdAt: string;
    };
    readonly prepareWorktree?: {
      readonly projectCwd: string;
      readonly baseBranch: string;
      readonly startFromOrigin: false;
    };
  };
}

export type CompareLaneStartTurnOutcome =
  | {
      readonly ok: true;
      readonly branch?: string | null | undefined;
      readonly worktreePath?: string | null | undefined;
    }
  | {
      readonly ok: false;
      readonly errorMessage: string;
    };

export interface ExecuteParallelCompareRunInput<
  TAttachment extends CompareDraftAttachmentLike = CompareDraftAttachmentLike,
> {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly sourceThreadId: ThreadId;
  readonly threadKey: string;
  readonly prompt: string;
  readonly attachments?: ReadonlyArray<TAttachment>;
  readonly context?: OrchestrationMessageContext | undefined;
  readonly priorMessages: ReadonlyArray<ComparePriorMessage>;
  readonly models: ReadonlyArray<CompareModelEntry>;
  readonly runtimeMode: RuntimeMode;
  readonly worktreeIsolated: boolean;
  readonly baseBranch?: string | null;
  readonly currentBranch?: string | null;
  readonly currentWorktreePath?: string | null;
  readonly projectCwd?: string | null;
}

export interface CompareRunnerDeps<
  TAttachment extends CompareDraftAttachmentLike = CompareDraftAttachmentLike,
> {
  readonly now: () => number;
  readonly nextId: () => string;
  readonly retainAttachmentFiles: (
    attachments: ReadonlyArray<TAttachment>,
  ) => ReadonlyArray<() => void>;
  readonly prepareAttachments: (
    environmentId: EnvironmentId,
    attachments: ReadonlyArray<TAttachment>,
  ) => Promise<ComparePreparedAttachmentsResult>;
  readonly upsertRun: (threadKey: string, run: ParallelCompareRun) => Promise<void>;
  readonly updateLane: (
    threadKey: string,
    runId: string,
    laneId: string,
    patch: Partial<CompareLaneRecord>,
  ) => Promise<void>;
  readonly readRun: (threadKey: string, runId: string) => ParallelCompareRun | undefined;
  readonly startLaneTurn: (
    environmentId: EnvironmentId,
    payload: CompareLaneStartTurnPayload,
  ) => Promise<CompareLaneStartTurnOutcome>;
}

export async function executeParallelCompareRun<TAttachment extends CompareDraftAttachmentLike>(
  input: ExecuteParallelCompareRunInput<TAttachment>,
  deps: CompareRunnerDeps<TAttachment>,
): Promise<ParallelCompareRun> {
  const draftAttachments = input.attachments ?? [];
  // Retain local files synchronously before callers clear the composer draft.
  const fileHolds = deps.retainAttachmentFiles(draftAttachments);

  const nowMs = deps.now();
  const createdAtIso = new Date(nowMs).toISOString();
  const runId = deps.nextId();
  const displayPrompt = cleanComparePromptForDisplay(input.prompt);
  const attachmentMetas: ReadonlyArray<CompareAttachmentMeta> = draftAttachments.map((item) => ({
    type: item.type,
    name: item.name,
  }));
  const sharedBranch = input.worktreeIsolated ? null : (input.currentBranch ?? null);
  const sharedWorktreePath = input.worktreeIsolated ? null : (input.currentWorktreePath ?? null);

  const lanes: ReadonlyArray<CompareLaneRecord> = input.models.map((model) => ({
    id: deps.nextId(),
    threadId: ThreadId.make(deps.nextId()),
    selection: model.selection,
    label: model.label,
    shortName: model.shortName,
    ...(model.providerDriver === undefined ? {} : { providerDriver: model.providerDriver }),
    ...(model.providerIconUrl === undefined ? {} : { providerIconUrl: model.providerIconUrl }),
    status: "launching",
    branch: sharedBranch,
    worktreePath: sharedWorktreePath,
  }));

  const initialRun: ParallelCompareRun = {
    id: runId,
    environmentId: input.environmentId,
    projectId: input.projectId,
    sourceThreadId: input.sourceThreadId,
    prompt: displayPrompt,
    ...(attachmentMetas.length > 0 ? { attachments: attachmentMetas } : {}),
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    worktreeIsolated: input.worktreeIsolated,
    runtimeMode: input.runtimeMode,
    lanes,
  };

  try {
    await deps.upsertRun(input.threadKey, initialRun);

    let uploadedAttachments: ReadonlyArray<UploadedMobileAttachment> = [];
    if (draftAttachments.length > 0) {
      try {
        const prepared = await deps.prepareAttachments(input.environmentId, draftAttachments);
        if (prepared.status !== "ready") {
          const cancelledMessage = m(msg("Attachment upload was cancelled."));
          await Promise.all(
            lanes.map((lane) =>
              deps.updateLane(input.threadKey, initialRun.id, lane.id, {
                status: "failed",
                errorMessage: cancelledMessage,
              }),
            ),
          );
          return deps.readRun(input.threadKey, initialRun.id) ?? initialRun;
        }
        uploadedAttachments = prepared.attachments;
      } catch (error) {
        const errorMessage =
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : m(msg("Failed to upload attachments."));
        await Promise.all(
          lanes.map((lane) =>
            deps.updateLane(input.threadKey, initialRun.id, lane.id, {
              status: "failed",
              errorMessage,
            }),
          ),
        );
        return deps.readRun(input.threadKey, initialRun.id) ?? initialRun;
      }
    }

    const reboundContext = uploadedComposerContext(
      input.context,
      draftAttachments,
      uploadedAttachments,
    );
    const serialized = serializeComposerMessageForServer(
      restoreAttachmentOnlyBootstrapPrompt(input.prompt.trim(), uploadedAttachments.length > 0),
      reboundContext,
    );
    const workerPrompt = buildCompareWorkerPrompt(serialized.text, input.priorMessages);
    const workerTitleFallback = compareAttachmentFallbackLabel(attachmentMetas, m);
    const worktreeBaseBranch = input.baseBranch?.trim() || input.currentBranch?.trim() || "HEAD";

    await Promise.all(
      lanes.map(async (lane) => {
        const workerTitle = buildCompareWorkerTitle(
          lane.shortName,
          input.prompt,
          workerTitleFallback,
        );
        const outcome = await deps.startLaneTurn(input.environmentId, {
          threadId: lane.threadId,
          creationSource: "mobile",
          modelSelection: lane.selection,
          runtimeMode: input.runtimeMode,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          createdAt: createdAtIso,
          message: {
            messageId: MessageId.make(deps.nextId()),
            role: "user",
            text: workerPrompt,
            attachments: uploadedAttachments,
            ...(serialized.context ? { context: serialized.context } : {}),
          },
          bootstrap: {
            createThread: {
              projectId: input.projectId,
              title: workerTitle,
              modelSelection: lane.selection,
              runtimeMode: input.runtimeMode,
              interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
              branch: sharedBranch,
              worktreePath: sharedWorktreePath,
              createdAt: createdAtIso,
            },
            ...(input.worktreeIsolated
              ? {
                  prepareWorktree: {
                    projectCwd: input.projectCwd ?? "",
                    baseBranch: worktreeBaseBranch,
                    startFromOrigin: false,
                  },
                }
              : {}),
          },
        });

        if (!outcome.ok) {
          await deps.updateLane(input.threadKey, initialRun.id, lane.id, {
            status: "failed",
            errorMessage: outcome.errorMessage,
          });
          return;
        }

        await deps.updateLane(input.threadKey, initialRun.id, lane.id, {
          status: "running",
          ...(outcome.branch !== undefined ? { branch: outcome.branch } : {}),
          ...(outcome.worktreePath !== undefined ? { worktreePath: outcome.worktreePath } : {}),
        });
      }),
    );

    return deps.readRun(input.threadKey, initialRun.id) ?? initialRun;
  } finally {
    for (const release of fileHolds) {
      release();
    }
  }
}
