import { atomCommandFailureMessage, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  MessageId,
  ThreadId,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts/baseSchemas";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadEnvironment } from "../../state/threads";
import {
  buildCompareWorkerPrompt,
  buildCompareWorkerTitle,
  type ComparePriorMessage,
} from "./compareLogic";
import type {
  CompareLaneRecord,
  CompareLaneStatus,
  CompareModelEntry,
  ParallelCompareRun,
} from "./compareMode.types";
import { compareStore } from "./compareStore";

export interface LaunchParallelCompareRunInput {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly sourceThreadId: ThreadId;
  readonly threadKey: string;
  readonly prompt: string;
  readonly priorMessages: ReadonlyArray<ComparePriorMessage>;
  readonly models: ReadonlyArray<CompareModelEntry>;
  readonly runtimeMode: RuntimeMode;
  readonly worktreeIsolated: boolean;
  readonly baseBranch?: string | null;
  readonly currentBranch?: string | null;
  readonly currentWorktreePath?: string | null;
  readonly projectCwd?: string | null;
}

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

export async function launchParallelCompareRun(
  input: LaunchParallelCompareRunInput,
): Promise<ParallelCompareRun> {
  const nowMs = Date.now();
  const createdAtIso = new Date(nowMs).toISOString();
  const runId = uuidv4();
  const workerPrompt = buildCompareWorkerPrompt(input.prompt, input.priorMessages);
  const sharedBranch = input.worktreeIsolated ? null : (input.currentBranch ?? null);
  const sharedWorktreePath = input.worktreeIsolated ? null : (input.currentWorktreePath ?? null);

  const lanes: ReadonlyArray<CompareLaneRecord> = input.models.map((model) => ({
    id: uuidv4(),
    threadId: ThreadId.make(uuidv4()),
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
    prompt: input.prompt,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
    worktreeIsolated: input.worktreeIsolated,
    runtimeMode: input.runtimeMode,
    lanes,
  };

  await compareStore.upsertRun(input.threadKey, initialRun);

  const worktreeBaseBranch = input.baseBranch?.trim() || input.currentBranch?.trim() || "HEAD";

  await Promise.all(
    lanes.map(async (lane) => {
      const workerTitle = buildCompareWorkerTitle(lane.shortName, input.prompt);
      const result = await runAtomCommand(appAtomRegistry, threadEnvironment.startTurn, {
        environmentId: input.environmentId,
        input: {
          threadId: lane.threadId,
          creationSource: "mobile",
          modelSelection: lane.selection,
          runtimeMode: input.runtimeMode,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          createdAt: createdAtIso,
          message: {
            messageId: MessageId.make(uuidv4()),
            role: "user",
            text: workerPrompt,
            attachments: [],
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
        },
      });

      if (AsyncResult.isFailure(result)) {
        await compareStore.updateLane(input.threadKey, initialRun.id, lane.id, {
          status: "failed",
          errorMessage: atomCommandFailureMessage(result),
        });
        return;
      }

      const launchedThread =
        "projection" in result.value ? result.value.projection.thread : undefined;
      await compareStore.updateLane(input.threadKey, initialRun.id, lane.id, {
        status: "running",
        ...(launchedThread
          ? {
              branch: launchedThread.branch,
              worktreePath: launchedThread.worktreePath,
            }
          : {}),
      });
    }),
  );

  const latest = compareStore
    .getState()
    .runsByThreadKey[input.threadKey]?.find((entry) => entry.id === initialRun.id);
  return latest ?? initialRun;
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
