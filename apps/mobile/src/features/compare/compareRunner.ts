import { atomCommandFailureMessage, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { prepareTurnAttachments } from "../../lib/attachmentUpload";
import { retainComposerAttachmentFileForPreview } from "../../lib/composerAttachmentPreviewRetention";
import {
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
} from "../../lib/composerImages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { uploadComposerAttachmentShared } from "../../state/composer-attachment-uploads";
import { threadEnvironment } from "../../state/threads";
import type { CompareLaneStatus, ParallelCompareRun } from "./compareMode.types";
import {
  executeParallelCompareRun,
  type ExecuteParallelCompareRunInput,
} from "./compareRunnerCore";
import { compareStore } from "./compareStore";

export type LaunchParallelCompareRunInput = ExecuteParallelCompareRunInput<DraftComposerAttachment>;

const TERMINAL_LANE_STATUSES: ReadonlySet<CompareLaneStatus> = new Set<CompareLaneStatus>([
  "completed",
  "failed",
  "interrupted",
]);

function findThreadKeyForRun(
  runsByThreadKey: Readonly<Record<string, ReadonlyArray<ParallelCompareRun>>>,
  runId: string,
): string | null {
  for (const [threadKey, runs] of Object.entries(runsByThreadKey)) {
    if (runs.some((run) => run.id === runId)) {
      return threadKey;
    }
  }
  return null;
}

export function launchParallelCompareRun(
  input: LaunchParallelCompareRunInput,
): Promise<ParallelCompareRun> {
  return executeParallelCompareRun(input, {
    now: Date.now,
    nextId: uuidv4,
    retainAttachmentFiles: (attachments) =>
      attachments
        .filter(isFileBackedComposerAttachment)
        .map(retainComposerAttachmentFileForPreview),
    prepareAttachments: (environmentId, attachments) =>
      Effect.runPromise(
        prepareTurnAttachments({
          environmentId,
          attachments,
          supportsImageUploads: true,
          uploadAttachment: (attachment) =>
            uploadComposerAttachmentShared(environmentId, attachment),
        }),
      ),
    upsertRun: (threadKey, run) => compareStore.upsertRun(threadKey, run),
    updateLane: (threadKey, runId, laneId, patch) =>
      compareStore.updateLane(threadKey, runId, laneId, patch),
    readRun: (threadKey, runId) =>
      compareStore.getState().runsByThreadKey[threadKey]?.find((entry) => entry.id === runId),
    startLaneTurn: async (environmentId, payload) => {
      const result = await runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, {
        environmentId,
        input: payload,
      });
      if (AsyncResult.isFailure(result)) {
        return {
          ok: false,
          errorMessage: atomCommandFailureMessage(result),
        };
      }
      const launchedThread =
        "projection" in result.value ? result.value.projection.thread : undefined;
      return {
        ok: true,
        ...(launchedThread
          ? {
              branch: launchedThread.branch,
              worktreePath: launchedThread.worktreePath,
            }
          : {}),
      };
    },
  });
}

export async function stopParallelCompareRun(
  run: ParallelCompareRun,
  threadKey?: string,
): Promise<void> {
  const state = compareStore.getState();
  const resolvedThreadKey =
    threadKey ??
    findThreadKeyForRun(state.runsByThreadKey, run.id) ??
    scopedThreadKey(run.environmentId, run.sourceThreadId);
  const latestRun =
    state.runsByThreadKey[resolvedThreadKey]?.find((entry) => entry.id === run.id) ?? run;
  const activeLanes = latestRun.lanes.filter((lane) => !TERMINAL_LANE_STATUSES.has(lane.status));

  await Promise.all(
    activeLanes.map(async (lane) => {
      await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.stopSession,
        {
          environmentId: run.environmentId,
          input: { threadId: lane.threadId },
        },
        { reportFailure: false },
      );
      await compareStore.updateLane(resolvedThreadKey, run.id, lane.id, {
        status: "interrupted",
      });
    }),
  );
}
