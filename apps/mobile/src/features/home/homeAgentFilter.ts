import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { formatModelSlugName } from "@t3tools/shared/model";

import { scopedProjectKey } from "../../lib/scopedEntities";
import type { ThreadListProvider } from "../../state/thread-list-environments";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

export interface HomeAgentFilterOption {
  readonly key: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly kind: "provider" | "model";
}

const PROVIDER_PREFIX = "provider:";
const MODEL_PREFIX = "model:";

export function resolveHomeProviderLabel(providerDriver: string): string {
  const known = PROVIDER_DISPLAY_NAMES[providerDriver as ProviderDriverKind];
  if (known) return known;
  const trimmed = providerDriver.trim();
  if (!trimmed) return providerDriver;
  return trimmed.slice(0, 1).toUpperCase() + trimmed.slice(1);
}

function resolveProviderDriverFromSelection(
  environmentId: EnvironmentId,
  selection: Pick<ModelSelection, "instanceId">,
  providersByEnvironmentId?: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>,
  runtimeInstanceId?: string,
): string {
  const instanceId = runtimeInstanceId ?? selection.instanceId;
  const providers = providersByEnvironmentId?.get(environmentId);
  const snapshot = providers?.find((provider) => provider.instanceId === instanceId);
  return snapshot?.driver ?? instanceId;
}

function resolvePendingTaskModelSelection(task: PendingNewTask): ModelSelection | null {
  return task.kind === "pending"
    ? (task.message.modelSelection ?? null)
    : (task.draft.modelSelection ?? null);
}

export function buildHomeAgentFilterOptions(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<ScopedProjectRef> | null;
  readonly providersByEnvironmentId?: ReadonlyMap<EnvironmentId, ReadonlyArray<ThreadListProvider>>;
}): ReadonlyArray<HomeAgentFilterOption> {
  const projectKeySet =
    input.projectRefs && input.projectRefs.length > 0
      ? new Set(input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)))
      : null;

  const providerCounts = new Map<string, number>();
  const modelCounts = new Map<
    string,
    { readonly provider: string; readonly model: string; count: number }
  >();

  const recordSelection = (
    environmentId: EnvironmentId,
    projectId: EnvironmentThreadShell["projectId"],
    selection: Pick<ModelSelection, "instanceId" | "model"> | null,
    runtimeInstanceId?: string,
  ) => {
    if (!selection) return;
    if (input.environmentId !== null && environmentId !== input.environmentId) return;
    if (projectKeySet !== null && !projectKeySet.has(scopedProjectKey(environmentId, projectId))) {
      return;
    }
    const provider = resolveProviderDriverFromSelection(
      environmentId,
      selection,
      input.providersByEnvironmentId,
      runtimeInstanceId,
    );
    const model = selection.model.trim();
    if (!provider || !model) return;

    providerCounts.set(provider, (providerCounts.get(provider) ?? 0) + 1);
    const modelKey = `${MODEL_PREFIX}${provider}:${model}`;
    const existing = modelCounts.get(modelKey);
    if (existing) {
      existing.count += 1;
    } else {
      modelCounts.set(modelKey, { provider, model, count: 1 });
    }
  };

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    recordSelection(
      thread.environmentId,
      thread.projectId,
      thread.modelSelection,
      thread.runtime?.providerInstanceId,
    );
  }

  for (const task of input.pendingTasks) {
    recordSelection(task.environmentId, task.projectId, resolvePendingTaskModelSelection(task));
  }

  const options: HomeAgentFilterOption[] = [];

  if (providerCounts.size >= 2) {
    const providerOptions = [...providerCounts.keys()]
      .map((provider) => ({
        key: `${PROVIDER_PREFIX}${provider}`,
        label: resolveHomeProviderLabel(provider),
        kind: "provider" as const,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
    options.push(...providerOptions);
  }

  const modelOptions = [...modelCounts.entries()]
    .map(([key, entry]) => ({
      key,
      label: formatModelSlugName(entry.model),
      subtitle: resolveHomeProviderLabel(entry.provider),
      kind: "model" as const,
      count: entry.count,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .map(({ count: _count, ...option }) => option);

  options.push(...modelOptions);
  return options;
}

export function matchesHomeAgentFilter(
  target: { readonly provider?: string | null; readonly model?: string | null },
  selectedAgentKey: string | null,
): boolean {
  if (selectedAgentKey === null) return true;
  if (selectedAgentKey.startsWith(PROVIDER_PREFIX)) {
    return target.provider === selectedAgentKey.slice(PROVIDER_PREFIX.length);
  }
  if (selectedAgentKey.startsWith(MODEL_PREFIX)) {
    const rest = selectedAgentKey.slice(MODEL_PREFIX.length);
    const separatorIndex = rest.indexOf(":");
    if (separatorIndex <= 0) return false;
    const provider = rest.slice(0, separatorIndex);
    const model = rest.slice(separatorIndex + 1);
    return target.provider === provider && target.model === model;
  }
  return true;
}

export function matchesThreadHomeAgentFilter(
  thread: EnvironmentThreadShell,
  selectedAgentKey: string | null,
  providers?: ReadonlyArray<ThreadListProvider>,
): boolean {
  if (selectedAgentKey === null) return true;
  const instanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  const provider =
    providers?.find((candidate) => candidate.instanceId === instanceId)?.driver ?? instanceId;
  return matchesHomeAgentFilter({ provider, model: thread.modelSelection.model }, selectedAgentKey);
}

export function matchesPendingTaskHomeAgentFilter(
  task: PendingNewTask,
  selectedAgentKey: string | null,
  providers?: ReadonlyArray<ThreadListProvider>,
): boolean {
  if (selectedAgentKey === null) return true;
  const selection = resolvePendingTaskModelSelection(task);
  if (!selection) return false;
  const provider =
    providers?.find((candidate) => candidate.instanceId === selection.instanceId)?.driver ??
    selection.instanceId;
  return matchesHomeAgentFilter({ provider, model: selection.model }, selectedAgentKey);
}

export function resolveHomeAgentFilterLabel(
  selectedAgentKey: string | null,
  options: ReadonlyArray<HomeAgentFilterOption>,
): string | null {
  if (selectedAgentKey === null) return null;
  const existing = options.find((option) => option.key === selectedAgentKey);
  if (existing) return existing.label;
  if (selectedAgentKey.startsWith(PROVIDER_PREFIX)) {
    return resolveHomeProviderLabel(selectedAgentKey.slice(PROVIDER_PREFIX.length));
  }
  if (selectedAgentKey.startsWith(MODEL_PREFIX)) {
    const rest = selectedAgentKey.slice(MODEL_PREFIX.length);
    const separatorIndex = rest.indexOf(":");
    if (separatorIndex > 0) {
      return formatModelSlugName(rest.slice(separatorIndex + 1));
    }
  }
  return selectedAgentKey;
}
