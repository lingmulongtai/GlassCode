import type { GitHubActionsJob, GitHubActionsRun } from "@t3tools/contracts/githubActions";
import { mSource, msg } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import type { MessageResolver } from "../../i18n/messages";

export interface ActionsStatusPresentation {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly tint: string;
  readonly text: string;
  readonly active: boolean;
}

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);

/**
 * Maps a GitHub Actions run/job/step `(status, conclusion)` pair to the same
 * visual status language used by PR checks.
 */
export function actionsItemStatus(
  item: { readonly status: string; readonly conclusion: string | null },
  resolve: MessageResolver = mSource,
): ActionsStatusPresentation {
  if (item.status !== "completed") {
    switch (item.status) {
      case "in_progress":
        return {
          label: resolve(msg({ context: "GitHub Actions status" })`In progress`),
          icon: "clock",
          tint: "accent-warning-foreground",
          text: "text-warning-foreground",
          active: true,
        };
      case "waiting":
        return {
          label: resolve(msg({ context: "GitHub Actions status" })`Waiting`),
          icon: "clock",
          tint: "accent-warning-foreground",
          text: "text-warning-foreground",
          active: true,
        };
      case "queued":
      case "requested":
      case "pending":
      default:
        return {
          label: resolve(msg({ context: "GitHub Actions status" })`Queued`),
          icon: "clock",
          tint: "accent-warning-foreground",
          text: "text-warning-foreground",
          active: true,
        };
    }
  }

  switch (item.conclusion) {
    case "success":
      return {
        label: resolve(msg({ context: "GitHub Actions conclusion" })`Success`),
        icon: "checkmark.circle",
        tint: "accent-adaptive-emerald-600-400",
        text: "text-adaptive-emerald-600-400",
        active: false,
      };
    case "failure":
    case "startup_failure":
      return {
        label: resolve(msg({ context: "GitHub Actions conclusion" })`Failure`),
        icon: "exclamationmark.circle",
        tint: "accent-danger-foreground",
        text: "text-danger-foreground",
        active: false,
      };
    case "timed_out":
      return {
        label: resolve(msg({ context: "GitHub Actions conclusion" })`Timed out`),
        icon: "exclamationmark.circle",
        tint: "accent-danger-foreground",
        text: "text-danger-foreground",
        active: false,
      };
    case "action_required":
      return {
        label: resolve(msg({ context: "GitHub Actions conclusion" })`Action required`),
        icon: "exclamationmark.circle",
        tint: "accent-warning-foreground",
        text: "text-warning-foreground",
        active: false,
      };
    case "cancelled":
      return {
        label: resolve(msg({ context: "GitHub Actions conclusion" })`Cancelled`),
        icon: "minus",
        tint: "accent-icon-muted",
        text: "text-foreground-muted",
        active: false,
      };
    case "skipped":
      return {
        label: resolve(msg({ context: "GitHub Actions conclusion" })`Skipped`),
        icon: "slash.circle",
        tint: "accent-icon-muted",
        text: "text-foreground-muted",
        active: false,
      };
    case "neutral":
    case "stale":
    default:
      return {
        label: resolve(msg({ context: "GitHub Actions conclusion" })`Neutral`),
        icon: "minus",
        tint: "accent-icon-muted",
        text: "text-foreground-muted",
        active: false,
      };
  }
}

export function isActionsRunCompleted(run: Pick<GitHubActionsRun, "status">): boolean {
  return run.status === "completed";
}

export function canRerunFailedActionsJobs(
  run: Pick<GitHubActionsRun, "status" | "conclusion" | "jobs">,
): boolean {
  if (run.status !== "completed") return false;
  if (run.conclusion !== null && FAILED_CONCLUSIONS.has(run.conclusion)) return true;
  return run.jobs.some((job) => job.conclusion !== null && FAILED_CONCLUSIONS.has(job.conclusion));
}

/** Formats an elapsed duration in seconds as `12s`, `3m 05s`, or `1h 04m`. */
export function formatActionsDuration(
  startedAt: string | null,
  completedAt: string | null,
  nowMs?: number,
): string | null {
  if (!startedAt) return null;
  const start = Date.parse(startedAt);
  const end = completedAt ? Date.parse(completedAt) : nowMs;
  if (!Number.isFinite(start) || end === undefined || !Number.isFinite(end)) return null;
  const totalSeconds = Math.max(0, Math.round((end - start) / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export function actionsRunDuration(
  run: Pick<GitHubActionsRun, "status" | "runStartedAt" | "createdAt" | "updatedAt" | "jobs">,
  nowMs: number,
): string | null {
  const start = run.runStartedAt ?? run.createdAt;
  if (run.status !== "completed") {
    return formatActionsDuration(start, null, nowMs);
  }
  let latestCompleted: string | null = null;
  let latestCompletedMs = -Infinity;
  for (const job of run.jobs) {
    if (!job.completedAt) continue;
    const ms = Date.parse(job.completedAt);
    if (Number.isFinite(ms) && ms > latestCompletedMs) {
      latestCompletedMs = ms;
      latestCompleted = job.completedAt;
    }
  }
  return formatActionsDuration(start, latestCompleted ?? run.updatedAt);
}

export function initialExpandedJobId(
  jobs: ReadonlyArray<Pick<GitHubActionsJob, "id" | "conclusion">>,
  linkedJobId: number | undefined,
): number | null {
  if (linkedJobId !== undefined && jobs.some((job) => job.id === linkedJobId)) {
    return linkedJobId;
  }
  const firstFailed = jobs.find(
    (job) => job.conclusion !== null && FAILED_CONCLUSIONS.has(job.conclusion),
  );
  if (firstFailed !== undefined) return firstFailed.id;
  return jobs.length === 1 ? (jobs[0]?.id ?? null) : null;
}
