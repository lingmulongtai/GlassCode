export interface FileTouchThreadSummary {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string | null;
  readonly updatedAtMs: number;
  readonly isActive: boolean;
  readonly touchedPaths: ReadonlyArray<string>;
}

export interface SameFileConflictAlert {
  readonly environmentId: string;
  readonly threadId: string;
  readonly threadTitle: string;
  readonly conflictingPaths: ReadonlyArray<string>;
  readonly updatedAtMs: number;
}

export const SAME_FILE_CONFLICT_WINDOW_MS = 5 * 60 * 1000;

function normalizeRepoPath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\.\//, "").trim();
}

/**
 * Detects parallel threads in the same environment/project that edited any of the same file paths
 * within the last 5 minutes (or while actively running).
 */
export function detectSameFileConflicts(input: {
  readonly currentEnvironmentId: string;
  readonly currentThreadId: string;
  readonly currentProjectId?: string | null;
  readonly currentPaths: ReadonlyArray<string>;
  readonly otherThreads: ReadonlyArray<FileTouchThreadSummary>;
  readonly nowMs: number;
  readonly windowMs?: number;
}): ReadonlyArray<SameFileConflictAlert> {
  const windowMs = input.windowMs ?? SAME_FILE_CONFLICT_WINDOW_MS;
  const currentSet = new Set(
    input.currentPaths.map(normalizeRepoPath).filter((item) => item.length > 0),
  );
  if (currentSet.size === 0) return [];

  const alerts: SameFileConflictAlert[] = [];
  for (const candidate of input.otherThreads) {
    if (
      candidate.environmentId === input.currentEnvironmentId &&
      candidate.threadId === input.currentThreadId
    ) {
      continue;
    }
    if (candidate.environmentId !== input.currentEnvironmentId) continue;
    if (
      input.currentProjectId &&
      candidate.projectId &&
      candidate.projectId !== input.currentProjectId
    ) {
      continue;
    }
    const ageMs = input.nowMs - candidate.updatedAtMs;
    if (!candidate.isActive && ageMs > windowMs) continue;

    const overlap: string[] = [];
    for (const rawPath of candidate.touchedPaths) {
      const normalized = normalizeRepoPath(rawPath);
      if (currentSet.has(normalized) && !overlap.includes(normalized)) {
        overlap.push(normalized);
      }
    }
    if (overlap.length > 0) {
      alerts.push({
        environmentId: candidate.environmentId,
        threadId: candidate.threadId,
        threadTitle: candidate.title,
        conflictingPaths: overlap,
        updatedAtMs: candidate.updatedAtMs,
      });
    }
  }
  return alerts.sort((left, right) => right.updatedAtMs - left.updatedAtMs);
}
