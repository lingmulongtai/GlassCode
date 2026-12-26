import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import { projectThreadAwarenessV2 } from "@t3tools/shared/agentAwareness";
import { msg, part, plural } from "gt-react-native";

import { m, type MessageResolver } from "../i18n/messages";
import type { AgentActivityPhase } from "./AgentActivity";
import { AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS } from "./agentActivityWidgetTimeline";
import type { WidgetTheme } from "./widgetTheme";

export const MAX_ANDROID_AGENT_WIDGET_ROWS = 7;
export const MAX_ANDROID_AGENT_STORED_ROWS = 16;
export const ANDROID_AGENT_RECENT_OUTCOME_WINDOW_MS = 2 * 60 * 60_000;

export type AndroidAgentThreadRow = Pick<
  OrchestrationV2ThreadShell,
  | "activityRunStatus"
  | "archivedAt"
  | "delegatedFrom"
  | "deletedAt"
  | "id"
  | "latestRunBackgroundWake"
  | "latestRunCompletedAt"
  | "latestRunStopRequested"
  | "lineage"
  | "modelSelection"
  | "pendingBackgroundTasks"
  | "pendingRuntimeRequest"
  | "projectId"
  | "settledOverride"
  | "status"
  | "title"
  | "updatedAt"
>;

export type AndroidAgentProjectRow = Pick<OrchestrationProjectShell, "id" | "title">;

export interface AndroidAgentActivitySource {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string;
  readonly threads: ReadonlyArray<AndroidAgentThreadRow> | null;
  readonly projects?: ReadonlyArray<AndroidAgentProjectRow> | null;
}

export interface AndroidAgentActivityRow {
  readonly id: string;
  readonly environmentId: string;
  readonly environmentLabel?: string;
  readonly threadId: string;
  readonly projectKey?: string;
  readonly projectTitle: string;
  readonly threadTitle: string;
  readonly phase: AgentActivityPhase;
  readonly status: string;
  readonly model?: string;
  readonly provider?: string;
  readonly updatedAtMs: number;
  readonly relativeTime: string;
  readonly deepLink: string;
  readonly launchUrl?: string;
}

export interface AndroidAgentActivityCounts {
  readonly needsYou: number;
  readonly working: number;
  readonly done: number;
  readonly failed: number;
}

export interface AndroidAgentActivityChips {
  readonly needsYou?: string;
  readonly working?: string;
  readonly done?: string;
  readonly failed?: string;
}

export interface AndroidAgentActivityText {
  readonly title: string;
  readonly updated: string;
  readonly outOfDate: string;
  readonly noActiveAgents: string;
  readonly emptyHint: string;
  readonly moreCount: Readonly<Record<string, string>>;
}

export interface AndroidAgentActivitySnapshot {
  readonly theme?: WidgetTheme;
  readonly openUrls: Readonly<Record<string, string>>;
  readonly publishedAt: number;
  readonly staleAt: number;
  readonly counts: AndroidAgentActivityCounts;
  readonly chips: AndroidAgentActivityChips;
  readonly rows: ReadonlyArray<AndroidAgentActivityRow>;
  readonly totalRows: number;
  readonly text: AndroidAgentActivityText;
}

export function agentActivityPhasePriority(phase: AgentActivityPhase): number {
  if (phase === "waiting_for_approval" || phase === "waiting_for_input") return 0;
  if (phase === "failed") return 1;
  if (phase === "running" || phase === "starting") return 2;
  if (phase === "completed") return 3;
  return 4;
}

function isInFlightPhase(phase: AgentActivityPhase): boolean {
  return (
    phase === "waiting_for_approval" ||
    phase === "waiting_for_input" ||
    phase === "running" ||
    phase === "starting"
  );
}

function phaseStatusLabel(phase: AgentActivityPhase, resolve: MessageResolver): string {
  switch (phase) {
    case "waiting_for_approval":
      return resolve(msg({ context: "agent widget row status" })`Needs approval`);
    case "waiting_for_input":
      return resolve(msg({ context: "agent widget row status" })`Needs input`);
    case "failed":
      return resolve(msg({ context: "agent work status" })`Failed`);
    case "starting":
      return resolve(msg({ context: "agent widget row status" })`Starting`);
    case "running":
      return resolve(msg({ context: "agent widget row status" })`Working`);
    case "completed":
      return resolve(msg({ context: "agent work status" })`Done`);
    case "stale":
      return resolve(msg("Out of date"));
  }
}

export function formatRelativeWidgetTime(
  updatedAtMs: number,
  now: number,
  resolve: MessageResolver = m,
): string {
  const diffMs = Math.max(0, now - updatedAtMs);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) {
    return resolve(msg({ context: "relative time in widget row" })`just now`);
  }
  if (minutes < 60) {
    return resolve(msg({ context: "minutes ago in widget row" })`${{ count: minutes }}m ago`);
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return resolve(msg({ context: "hours ago in widget row" })`${{ count: hours }}h ago`);
  }
  const days = Math.floor(hours / 24);
  return resolve(msg({ context: "days ago in widget row" })`${{ count: days }}d ago`);
}

function buildThreadLaunchUrl(appUrl: string, environmentId: string, threadId: string): string {
  const base = appUrl.endsWith("/") ? appUrl : `${appUrl}/`;
  return `${base}threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}

/**
 * Applies the 10-minute staleness cutoff to working/waiting rows while preserving terminal outcomes.
 */
export function resolveAndroidAgentRowsForDisplay(
  rows: ReadonlyArray<AndroidAgentActivityRow>,
  staleAt: number,
  now: number,
  outOfDateLabel: string,
): ReadonlyArray<AndroidAgentActivityRow> {
  if (staleAt <= 0 || now < staleAt) return rows;
  return rows.map((row) =>
    row.phase === "completed" || row.phase === "failed"
      ? row
      : { ...row, phase: "stale", status: outOfDateLabel },
  );
}

export function buildAndroidAgentActivitySnapshot(input: {
  readonly sources: ReadonlyArray<AndroidAgentActivitySource>;
  readonly now: number;
  readonly appUrl: string;
  readonly resolve?: MessageResolver;
  readonly theme?: WidgetTheme;
  readonly recentOutcomeWindowMs?: number;
  readonly maxRows?: number;
}): AndroidAgentActivitySnapshot {
  const resolve = input.resolve ?? m;
  const recentOutcomeWindowMs =
    input.recentOutcomeWindowMs ?? ANDROID_AGENT_RECENT_OUTCOME_WINDOW_MS;
  const maxRows = Math.max(
    1,
    Math.min(MAX_ANDROID_AGENT_STORED_ROWS, input.maxRows ?? MAX_ANDROID_AGENT_WIDGET_ROWS),
  );

  const candidates: Array<{
    readonly environmentId: string;
    readonly environmentLabel: string;
    readonly threadId: string;
    readonly projectKey: string;
    readonly projectTitle: string;
    readonly threadTitle: string;
    readonly phase: AgentActivityPhase;
    readonly status: string;
    readonly model: string;
    readonly provider: string;
    readonly updatedAtMs: number;
    readonly relativeTime: string;
    readonly deepLink: string;
  }> = [];

  for (const source of input.sources) {
    if (!source.threads || source.threads.length === 0) continue;
    const projectTitles = new Map<string, string>();
    for (const project of source.projects ?? []) {
      projectTitles.set(project.id, project.title);
    }

    for (const thread of source.threads) {
      if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
      const projectTitle = projectTitles.get(thread.projectId) ?? "";
      const awareness = projectThreadAwarenessV2({
        environmentId: source.environmentId,
        project: {
          title: projectTitle || resolve(msg({ context: "fallback project name" })`Project`),
        },
        thread,
      });
      if (awareness === null) continue;

      const parsedUpdatedAt = Date.parse(awareness.updatedAt);
      const completedAtMs = thread.latestRunCompletedAt?.epochMilliseconds;
      const updatedAtMs =
        (awareness.phase === "completed" || awareness.phase === "failed") &&
        typeof completedAtMs === "number" &&
        Number.isFinite(completedAtMs)
          ? completedAtMs
          : Number.isFinite(parsedUpdatedAt)
            ? parsedUpdatedAt
            : input.now;

      if (
        (awareness.phase === "completed" || awareness.phase === "failed") &&
        input.now - updatedAtMs > recentOutcomeWindowMs
      ) {
        continue;
      }

      const model = thread.modelSelection?.model ?? "";
      const provider = thread.modelSelection?.instanceId ?? "";
      candidates.push({
        environmentId: source.environmentId,
        environmentLabel: source.environmentLabel ?? "",
        threadId: thread.id,
        projectKey: `${source.environmentId}:${thread.projectId}`,
        projectTitle,
        threadTitle: thread.title.trim() || resolve(msg("Untitled thread")),
        phase: awareness.phase,
        status: phaseStatusLabel(awareness.phase, resolve),
        model,
        provider,
        updatedAtMs,
        relativeTime: formatRelativeWidgetTime(updatedAtMs, input.now, resolve),
        deepLink: awareness.deepLink,
      });
    }
  }

  candidates.sort((left, right) => {
    const priorityDiff =
      agentActivityPhasePriority(left.phase) - agentActivityPhasePriority(right.phase);
    if (priorityDiff !== 0) return priorityDiff;
    if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
    return left.threadId.localeCompare(right.threadId);
  });

  let needsYou = 0;
  let working = 0;
  let done = 0;
  let failed = 0;
  for (const row of candidates) {
    if (row.phase === "waiting_for_approval" || row.phase === "waiting_for_input") {
      needsYou += 1;
    } else if (row.phase === "running" || row.phase === "starting") {
      working += 1;
    } else if (row.phase === "failed") {
      failed += 1;
    } else if (row.phase === "completed") {
      done += 1;
    }
  }

  const counts: AndroidAgentActivityCounts = { needsYou, working, done, failed };
  const chips: AndroidAgentActivityChips = {
    ...(needsYou > 0
      ? {
          needsYou: resolve(
            msg`${plural(
              { count: needsYou },
              {
                one: part`${{ count: needsYou }} needs you`,
                other: part`${{ count: needsYou }} need you`,
              },
            )}`,
          ),
        }
      : {}),
    ...(working > 0
      ? {
          working: resolve(
            msg({ context: "number of agents currently working" })`${plural(
              { count: working },
              {
                one: part`${{ count: working }} working`,
                other: part`${{ count: working }} working`,
              },
            )}`,
          ),
        }
      : {}),
    ...(failed > 0
      ? {
          failed: resolve(
            msg({ context: "number of recently failed agents" })`${plural(
              { count: failed },
              {
                one: part`${{ count: failed }} failed`,
                other: part`${{ count: failed }} failed`,
              },
            )}`,
          ),
        }
      : {}),
    ...(done > 0
      ? {
          done: resolve(
            msg({ context: "number of recently finished agents" })`${plural(
              { count: done },
              {
                one: part`${{ count: done }} done`,
                other: part`${{ count: done }} done`,
              },
            )}`,
          ),
        }
      : {}),
  };

  const openUrls: Record<string, string> = { "*": input.appUrl };
  const rows: AndroidAgentActivityRow[] = candidates.slice(0, maxRows).map((row, index) => {
    const id = `row-${index}`;
    const launchUrl = buildThreadLaunchUrl(input.appUrl, row.environmentId, row.threadId);
    openUrls[id] = launchUrl;
    return { id, ...row, launchUrl };
  });

  const hasInFlight = rows.some((row) => isInFlightPhase(row.phase));
  const totalRows = candidates.length;
  const moreCount: Record<string, string> = {};
  for (let hidden = 1; hidden <= totalRows; hidden += 1) {
    moreCount[String(hidden)] = resolve(
      msg({ context: "overflow count in agent widget" })`+${{ count: hidden }} more`,
    );
  }

  const text: AndroidAgentActivityText = {
    title: resolve(msg({ context: "home screen widget title for active agents" })`Agents`),
    updated: resolve(msg`Updated ${{ time: "{time}" }}`),
    outOfDate: resolve(msg("Out of date")),
    noActiveAgents: resolve(msg("No active agents")),
    emptyHint: resolve(msg`Tap to open ${{ app: "GlassCode" }}`),
    moreCount,
  };

  return {
    ...(input.theme ? { theme: input.theme } : {}),
    openUrls,
    publishedAt: input.now,
    staleAt: hasInFlight ? input.now + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS : 0,
    counts,
    chips,
    rows,
    totalRows,
    text,
  };
}

function areThemesEqual(left: WidgetTheme | undefined, right: WidgetTheme | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.mode === right.mode &&
    left.light.background === right.light.background &&
    left.light.foreground === right.light.foreground &&
    left.light.secondary === right.light.secondary &&
    left.light.track === right.light.track &&
    left.light.danger === right.light.danger &&
    left.dark.background === right.dark.background &&
    left.dark.foreground === right.dark.foreground &&
    left.dark.secondary === right.dark.secondary &&
    left.dark.track === right.dark.track &&
    left.dark.danger === right.dark.danger
  );
}

function areStringRecordsEqual(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

/**
 * Compares rendered widget content, ignoring publish timestamps when nothing user-visible changed.
 */
export function areAndroidAgentActivitySnapshotsEqual(
  left: AndroidAgentActivitySnapshot,
  right: AndroidAgentActivitySnapshot,
): boolean {
  if (left === right) return true;
  if (
    left.totalRows !== right.totalRows ||
    left.staleAt > 0 !== right.staleAt > 0 ||
    left.counts.needsYou !== right.counts.needsYou ||
    left.counts.working !== right.counts.working ||
    left.counts.done !== right.counts.done ||
    left.counts.failed !== right.counts.failed ||
    left.chips.needsYou !== right.chips.needsYou ||
    left.chips.working !== right.chips.working ||
    left.chips.done !== right.chips.done ||
    left.chips.failed !== right.chips.failed ||
    left.text.title !== right.text.title ||
    left.text.updated !== right.text.updated ||
    left.text.outOfDate !== right.text.outOfDate ||
    left.text.noActiveAgents !== right.text.noActiveAgents ||
    left.text.emptyHint !== right.text.emptyHint ||
    left.rows.length !== right.rows.length ||
    !areThemesEqual(left.theme, right.theme) ||
    !areStringRecordsEqual(left.openUrls, right.openUrls) ||
    !areStringRecordsEqual(left.text.moreCount, right.text.moreCount)
  ) {
    return false;
  }
  for (let index = 0; index < left.rows.length; index += 1) {
    const a = left.rows[index]!;
    const b = right.rows[index]!;
    if (
      a.id !== b.id ||
      a.environmentId !== b.environmentId ||
      a.environmentLabel !== b.environmentLabel ||
      a.threadId !== b.threadId ||
      a.projectKey !== b.projectKey ||
      a.projectTitle !== b.projectTitle ||
      a.threadTitle !== b.threadTitle ||
      a.phase !== b.phase ||
      a.status !== b.status ||
      a.model !== b.model ||
      a.provider !== b.provider ||
      a.relativeTime !== b.relativeTime ||
      a.deepLink !== b.deepLink
    ) {
      return false;
    }
  }
  return true;
}
