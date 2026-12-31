import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";

export const MAX_PARALLEL_COMPARE_MODELS = 4;

export interface CompareAttachmentMeta {
  readonly type: "image" | "file";
  readonly name: string;
}

export interface CompareModelEntry {
  readonly selection: ModelSelection;
  readonly label: string;
  readonly shortName: string;
  readonly providerDriver?: string | undefined;
  readonly providerIconUrl?: string | undefined;
}

export interface SavedModelCombo {
  readonly id: string;
  readonly name: string;
  readonly models: ReadonlyArray<CompareModelEntry>;
  readonly worktreeIsolated: boolean;
  readonly createdAtMs: number;
}

export type CompareLaneStatus = "launching" | "running" | "completed" | "failed" | "interrupted";

export interface CompareLaneRecord {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly selection: ModelSelection;
  readonly label: string;
  readonly shortName: string;
  readonly providerDriver?: string | undefined;
  readonly providerIconUrl?: string | undefined;
  readonly status: CompareLaneStatus;
  readonly errorMessage?: string | undefined;
  readonly cachedReplyText?: string | undefined;
  readonly cachedTokens?: number | undefined;
  readonly cachedDurationMs?: number | undefined;
  readonly branch?: string | null | undefined;
  readonly worktreePath?: string | null | undefined;
}

export interface ParallelCompareRun {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly sourceThreadId: ThreadId;
  readonly prompt: string;
  readonly attachments?: ReadonlyArray<CompareAttachmentMeta> | undefined;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly worktreeIsolated: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly lanes: ReadonlyArray<CompareLaneRecord>;
  readonly adoptedLaneId?: string | null | undefined;
  readonly dismissed?: boolean | undefined;
}
