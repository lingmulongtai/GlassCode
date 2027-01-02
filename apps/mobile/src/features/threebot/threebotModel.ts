import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

import type { StoredThreebotCachedBot } from "../../persistence/mobile-preferences";
import type { useThreadShells } from "../../state/entities";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";

export type ThreadShellLike = ReturnType<typeof useThreadShells>[number];
import { sanitizeThreebotAppearance } from "./threebotAppearance";
import { normalizeThreebotGatewayUrl } from "./threebotClient";
import type {
  EnrichedThreebotBot,
  ThreebotBot,
  ThreebotDraftContent,
  ThreebotMachineInfo,
  ThreebotNeedsYouItem,
  ThreebotPendingDraft,
  ThreebotReviewedAction,
  ThreebotRoutineItem,
} from "./threebotTypes";

export interface GatewayUrlSuggestion {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly url: string;
}

/**
 * Derives candidate Threebot gateway URLs (`:3780`) from already-connected T3 Code environments so
 * mobile users can pair a host like OAP16 in one tap instead of typing a Tailscale address.
 */
export function suggestThreebotGatewayUrls(
  environments: ReadonlyArray<ConnectedEnvironmentSummary>,
): readonly GatewayUrlSuggestion[] {
  const seen = new Set<string>();
  const suggestions: GatewayUrlSuggestion[] = [];

  for (const environment of environments) {
    if (environment.isRelayManaged) continue;
    const rawUrl = environment.displayUrl;
    if (!rawUrl) continue;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      continue;
    }
    if (
      parsed.hostname.endsWith(".t3.codes") ||
      parsed.hostname === "t3.codes" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1"
    ) {
      continue;
    }
    const isTailnetHost = parsed.hostname.toLowerCase().endsWith(".ts.net");
    const candidates = isTailnetHost
      ? [`https://${parsed.hostname}:8444`, `http://${parsed.hostname}:3780`]
      : [`${parsed.protocol}//${parsed.hostname}:3780`];

    for (const candidate of candidates) {
      const normalized = normalizeThreebotGatewayUrl(candidate);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      suggestions.push({
        environmentId: environment.environmentId,
        label:
          isTailnetHost && candidate.endsWith(":8444")
            ? `${environment.environmentLabel} (Tailscale)`
            : environment.environmentLabel,
        url: normalized,
      });
    }
  }

  return suggestions;
}

export function resolveBotEnvironmentId(
  bot: Pick<ThreebotBot, "environmentId" | "activeEnvironmentId">,
  gatewayEnvironmentId: EnvironmentId | null | undefined,
  environments: ReadonlyArray<Pick<ConnectedEnvironmentSummary, "environmentId">>,
): EnvironmentId | null {
  const raw = bot.activeEnvironmentId ?? bot.environmentId ?? "local";
  if (raw === "local") {
    if (gatewayEnvironmentId) return gatewayEnvironmentId;
    return environments.length === 1 ? environments[0]!.environmentId : null;
  }
  const match = environments.find((env) => env.environmentId === raw);
  if (match) return match.environmentId;
  return raw.trim().length > 0 ? EnvironmentId.make(raw) : null;
}

function threadShellPendingCount(shell: ThreadShellLike): number {
  let count = 0;
  if (shell.hasPendingApprovals) count += 1;
  if (shell.hasPendingUserInput) count += 1;
  if (shell.pendingSubagentRequest) count += 1;
  return count;
}

function threadShellIsWorking(shell: ThreadShellLike): boolean {
  const runStatus = shell.latestRun?.status;
  const runtimeStatus = shell.runtime?.status;
  return (
    shell.remoteWorking === true ||
    runtimeStatus === "running" ||
    runStatus === "running" ||
    runStatus === "starting" ||
    runStatus === "preparing"
  );
}

export function enrichThreebotBots(input: {
  readonly bots: ReadonlyArray<ThreebotBot>;
  readonly pendingDrafts: ReadonlyArray<ThreebotPendingDraft>;
  readonly threadShells: ReadonlyArray<ThreadShellLike>;
  readonly gatewayEnvironmentId: EnvironmentId | null | undefined;
  readonly environments: ReadonlyArray<Pick<ConnectedEnvironmentSummary, "environmentId">>;
  readonly includeHidden?: boolean;
}): readonly EnrichedThreebotBot[] {
  const shellByKey = new Map<string, ThreadShellLike>();
  const shellByThreadId = new Map<string, ThreadShellLike>();
  for (const shell of input.threadShells) {
    shellByKey.set(`${shell.environmentId}:${shell.id}`, shell);
    if (!shellByThreadId.has(shell.id)) {
      shellByThreadId.set(shell.id, shell);
    }
  }

  const draftCountByThread = new Map<string, number>();
  for (const draft of input.pendingDrafts) {
    draftCountByThread.set(
      draft.source.threadId,
      (draftCountByThread.get(draft.source.threadId) ?? 0) + 1,
    );
  }

  return input.bots
    .filter((bot) => input.includeHidden === true || !bot.hidden)
    .map((bot): EnrichedThreebotBot => {
      const resolvedEnvironmentId = resolveBotEnvironmentId(
        bot,
        input.gatewayEnvironmentId,
        input.environments,
      );
      const matchedShell =
        bot.mainThreadId && resolvedEnvironmentId
          ? (shellByKey.get(`${resolvedEnvironmentId}:${bot.mainThreadId}`) ??
            shellByThreadId.get(bot.mainThreadId) ??
            null)
          : bot.mainThreadId
            ? (shellByThreadId.get(bot.mainThreadId) ?? null)
            : null;
      const effectiveEnvId = matchedShell?.environmentId ?? resolvedEnvironmentId;
      const resolvedThreadId = bot.mainThreadId ? ThreadId.make(bot.mainThreadId) : null;
      const resolvedProjectId = bot.projectId ? ProjectId.make(bot.projectId) : null;
      const pendingDraftCount = bot.mainThreadId
        ? (draftCountByThread.get(bot.mainThreadId) ?? 0)
        : 0;
      const pendingApprovalCount = matchedShell ? threadShellPendingCount(matchedShell) : 0;

      const activity =
        pendingDraftCount > 0 || pendingApprovalCount > 0
          ? "needs_you"
          : matchedShell && threadShellIsWorking(matchedShell)
            ? "working"
            : effectiveEnvId && resolvedThreadId
              ? "idle"
              : "unlinked";

      const matchedGoal = matchedShell?.goal
        ? {
            title: matchedShell.goal.objective.trim(),
            status: matchedShell.goal.status,
            ...((matchedShell.goal.lastCheck ?? matchedShell.goal.startedAt)
              ? { updatedAt: matchedShell.goal.lastCheck ?? matchedShell.goal.startedAt }
              : {}),
          }
        : null;

      return {
        bot,
        resolvedEnvironmentId: effectiveEnvId,
        resolvedProjectId,
        resolvedThreadId,
        activity,
        pendingDraftCount,
        pendingApprovalCount,
        latestActivityAt: matchedShell?.updatedAt ?? bot.updatedAt ?? bot.createdAt ?? null,
        lastTitle: matchedShell?.title ?? null,
        goal: matchedGoal && matchedGoal.title.trim().length > 0 ? matchedGoal : null,
        canOpenChat: Boolean(effectiveEnvId && resolvedThreadId),
      };
    });
}

export interface ThreebotSectionGroup {
  readonly id: string;
  readonly kind: "pinned" | "default" | "custom";
  readonly customTitle: string | null;
  readonly bots: readonly EnrichedThreebotBot[];
}

export const THREEBOT_COMPANION_MIN_SIZE = 44;
export const THREEBOT_COMPANION_MAX_SIZE = 96;
export const THREEBOT_COMPANION_DEFAULT_SIZE = 64;

export function clampThreebotCompanionSize(
  size: number | null | undefined,
  fallback = THREEBOT_COMPANION_DEFAULT_SIZE,
): number {
  if (typeof size !== "number" || !Number.isFinite(size)) {
    return fallback;
  }
  return Math.min(
    THREEBOT_COMPANION_MAX_SIZE,
    Math.max(THREEBOT_COMPANION_MIN_SIZE, Math.round(size)),
  );
}

export function selectPrimaryThreebotCompanion(
  bots: ReadonlyArray<EnrichedThreebotBot>,
  preferredSlug?: string | null,
): EnrichedThreebotBot | null {
  if (bots.length === 0) return null;
  if (preferredSlug) {
    const preferred = bots.find((entry) => entry.bot.slug === preferredSlug);
    if (preferred) return preferred;
  }
  return (
    bots.find((entry) => entry.bot.primary) ??
    bots.find((entry) => entry.bot.pinned) ??
    bots[0] ??
    null
  );
}

export function matchThreebotCompanionForThread(
  bots: ReadonlyArray<EnrichedThreebotBot>,
  environmentId: EnvironmentId,
  threadId: ThreadId,
): EnrichedThreebotBot | null {
  return (
    bots.find(
      (entry) =>
        entry.resolvedThreadId === threadId &&
        (!entry.resolvedEnvironmentId || entry.resolvedEnvironmentId === environmentId),
    ) ??
    bots.find((entry) => entry.bot.mainThreadId === String(threadId)) ??
    null
  );
}

export function groupThreebotBots(
  bots: ReadonlyArray<EnrichedThreebotBot>,
): readonly ThreebotSectionGroup[] {
  const pinned: EnrichedThreebotBot[] = [];
  const sectionOrder: string[] = [];
  const bySection = new Map<string, EnrichedThreebotBot[]>();

  for (const item of bots) {
    if (item.bot.pinned || item.bot.primary) {
      pinned.push(item);
      continue;
    }
    const sectionKey = item.bot.section?.trim() || "";
    if (!bySection.has(sectionKey)) {
      sectionOrder.push(sectionKey);
      bySection.set(sectionKey, []);
    }
    bySection.get(sectionKey)!.push(item);
  }

  const groups: ThreebotSectionGroup[] = [];
  if (pinned.length > 0) {
    groups.push({ id: "__pinned__", kind: "pinned", customTitle: null, bots: pinned });
  }
  for (const sectionKey of sectionOrder) {
    const items = bySection.get(sectionKey) ?? [];
    if (items.length === 0) continue;
    groups.push({
      id: sectionKey || "__default__",
      kind: sectionKey ? "custom" : "default",
      customTitle: sectionKey || null,
      bots: items,
    });
  }
  return groups;
}

export function summarizeDraftContent(content: ThreebotDraftContent): {
  readonly recipient: string;
  readonly preview: string;
} {
  if (content.kind === "bot") {
    return {
      recipient: content.to.name,
      preview: content.text.trim(),
    };
  }
  if (content.kind === "email") {
    return {
      recipient: content.to,
      preview: content.subject ? `${content.subject}: ${content.text.trim()}` : content.text.trim(),
    };
  }
  return {
    recipient: content.to,
    preview: content.text.trim(),
  };
}

export function buildNeedsYouItems(input: {
  readonly bots: ReadonlyArray<EnrichedThreebotBot>;
  readonly pendingDrafts: ReadonlyArray<ThreebotPendingDraft>;
  readonly draftDetailsById: ReadonlyMap<string, ThreebotReviewedAction>;
}): readonly ThreebotNeedsYouItem[] {
  const botByThreadId = new Map<string, EnrichedThreebotBot>();
  for (const entry of input.bots) {
    if (entry.bot.mainThreadId) {
      botByThreadId.set(entry.bot.mainThreadId, entry);
    }
  }

  const items: ThreebotNeedsYouItem[] = [];
  for (const draft of input.pendingDrafts) {
    const bot = botByThreadId.get(draft.source.threadId) ?? null;
    const detail = input.draftDetailsById.get(draft.id);
    const summary = detail ? summarizeDraftContent(detail.content) : null;
    items.push({
      id: `draft:${draft.id}`,
      kind: "reviewed_draft",
      bot,
      pendingDraft: draft,
      reviewedAction: detail,
      recipient: summary?.recipient ?? draft.to,
      preview: summary?.preview ?? null,
      createdAt: draft.createdAt,
    });
  }

  for (const entry of input.bots) {
    if (entry.pendingApprovalCount <= 0) continue;
    items.push({
      id: `thread:${entry.bot.slug}`,
      kind: "thread_request",
      bot: entry,
      recipient: null,
      preview: entry.lastTitle ?? (entry.bot.label || null),
      createdAt: entry.latestActivityAt,
    });
  }

  return items;
}

export function matchBotRoutines(input: {
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<EnrichedThreebotBot>;
}): readonly ThreebotRoutineItem[] {
  const botByProjectId = new Map<string, EnrichedThreebotBot>();
  const botByThreadId = new Map<string, EnrichedThreebotBot>();
  for (const entry of input.bots) {
    if (entry.bot.projectId) {
      botByProjectId.set(entry.bot.projectId, entry);
    }
    if (entry.bot.mainThreadId) {
      botByThreadId.set(entry.bot.mainThreadId, entry);
    }
  }

  const matched: ThreebotRoutineItem[] = [];
  for (const task of input.tasks) {
    const bot =
      (task.threadId ? botByThreadId.get(task.threadId) : undefined) ??
      botByProjectId.get(task.projectId) ??
      null;
    if (!bot) continue;
    matched.push({
      task,
      environmentId: input.environmentId,
      bot,
    });
  }
  return matched;
}

export function formatRelativeBotActivity(iso: string | null, nowMs: number): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1_000));
  if (diffSec < 60) return "now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d`;
  return `${Math.floor(diffDays / 30)}mo`;
}

export function serializeCachedThreebotBots(
  bots: ReadonlyArray<ThreebotBot>,
): readonly StoredThreebotCachedBot[] {
  return bots.slice(0, 40).map((bot) => ({
    slug: bot.slug,
    name: bot.name,
    ...(bot.label ? { label: bot.label } : {}),
    ...(bot.color ? { color: bot.color } : {}),
    ...(bot.shape ? { shape: bot.shape } : {}),
    ...(bot.avatarImage ? { avatarImage: bot.avatarImage } : {}),
    ...(bot.pinned ? { pinned: true } : {}),
    ...(bot.hidden ? { hidden: true } : {}),
    ...(bot.primary ? { primary: true } : {}),
    ...(bot.notifications ? { notifications: true } : {}),
    ...(bot.projectId ? { projectId: bot.projectId } : {}),
    ...(bot.mainThreadId ? { mainThreadId: bot.mainThreadId } : {}),
    ...(bot.environmentId ? { environmentId: bot.environmentId } : {}),
    ...(bot.activeEnvironmentId ? { activeEnvironmentId: bot.activeEnvironmentId } : {}),
    ...(bot.appearance ? { appearance: bot.appearance } : {}),
  }));
}

export function hydrateCachedThreebotBots(
  cached: ReadonlyArray<StoredThreebotCachedBot> | undefined,
): readonly ThreebotBot[] {
  if (!cached || cached.length === 0) return [];
  return cached.map((entry) => ({
    slug: entry.slug,
    workspaceRoot: "",
    name: entry.name,
    label: entry.label ?? "",
    shape: entry.shape ?? "circle",
    color: entry.color ?? "#6E9BFF",
    avatarImage: entry.avatarImage ?? null,
    section: null,
    pinned: entry.pinned === true,
    hidden: entry.hidden === true,
    primary: entry.primary === true,
    notifications: entry.notifications === true,
    projectId: entry.projectId ?? null,
    mainThreadId: entry.mainThreadId ?? null,
    createdAt: "",
    ...(entry.environmentId ? { environmentId: entry.environmentId } : {}),
    ...(entry.activeEnvironmentId ? { activeEnvironmentId: entry.activeEnvironmentId } : {}),
    ...(entry.appearance
      ? { appearance: sanitizeThreebotAppearance(entry.appearance) ?? null }
      : {}),
  }));
}

export function cachedThreebotBotsSignature(
  bots: ReadonlyArray<
    Pick<
      ThreebotBot,
      | "slug"
      | "name"
      | "label"
      | "mainThreadId"
      | "projectId"
      | "primary"
      | "pinned"
      | "hidden"
      | "environmentId"
      | "activeEnvironmentId"
    >
  >,
): string {
  return bots
    .map(
      (bot) =>
        `${bot.slug}|${bot.name}|${bot.label}|${bot.mainThreadId ?? ""}|${bot.projectId ?? ""}|${bot.primary ? 1 : 0}|${bot.pinned ? 1 : 0}|${bot.hidden ? 1 : 0}|${bot.environmentId ?? ""}|${bot.activeEnvironmentId ?? ""}`,
    )
    .join(";");
}

/**
 * Hides Threebot Bot threads and non-adopted Bot-only projects from the Home Chats list so
 * companions live exclusively behind the floating companion orb instead of duplicating rows.
 */
export function filterHomeThreebotItems<
  TThread extends { readonly id: string; readonly projectId: string },
  TProject extends { readonly id: string },
>(input: {
  readonly threads: ReadonlyArray<TThread>;
  readonly projects: ReadonlyArray<TProject>;
  readonly bots: ReadonlyArray<Pick<ThreebotBot, "mainThreadId" | "projectId" | "adopted">>;
}): {
  readonly threads: ReadonlyArray<TThread>;
  readonly projects: ReadonlyArray<TProject>;
} {
  if (input.bots.length === 0) {
    return { threads: input.threads, projects: input.projects };
  }

  const hiddenThreadIds = new Set<string>();
  const dedicatedBotProjectIds = new Set<string>();
  for (const bot of input.bots) {
    if (bot.mainThreadId) hiddenThreadIds.add(bot.mainThreadId);
    if (bot.projectId && bot.adopted !== true) {
      dedicatedBotProjectIds.add(bot.projectId);
    }
  }

  if (hiddenThreadIds.size === 0 && dedicatedBotProjectIds.size === 0) {
    return { threads: input.threads, projects: input.projects };
  }

  const threads = input.threads.filter(
    (thread) =>
      !hiddenThreadIds.has(String(thread.id)) &&
      !dedicatedBotProjectIds.has(String(thread.projectId)),
  );
  const projects = input.projects.filter(
    (project) => !dedicatedBotProjectIds.has(String(project.id)),
  );
  return { threads, projects };
}

export interface ThreebotEnvironmentOption {
  readonly id: string;
  readonly label: string;
  readonly isLocal: boolean;
  readonly online: boolean;
}

/**
 * Builds the environment choices for creating a new Threebot Bot.
 * When `/api/machines` responds, that list is authoritative for the Threebot gateway;
 * client-side connected environments are used only as a fallback when no machines were returned.
 */
export function buildBotEnvironmentOptions(input: {
  readonly machines?: ReadonlyArray<ThreebotMachineInfo>;
  readonly connectedEnvironments?: ReadonlyArray<ConnectedEnvironmentSummary>;
  readonly gatewayEnvironmentId?: EnvironmentId | null;
  readonly gatewayLabel?: string | null;
}): readonly ThreebotEnvironmentOption[] {
  const options: ThreebotEnvironmentOption[] = [];
  const seenIds = new Set<string>();
  const seenLabels = new Set<string>();

  const gatewayMachines = (input.machines ?? []).filter(
    (machine) => machine.local || machine.canHandoff !== false,
  );
  const sortedMachines = [...gatewayMachines].sort((a, b) => {
    const localDiff = Number(b.local) - Number(a.local);
    if (localDiff !== 0) return localDiff;
    return Number(b.status === "online") - Number(a.status === "online");
  });

  for (const machine of sortedMachines) {
    const id = machine.local ? "local" : machine.environmentId;
    const normalizedLabel = machine.label.trim().toLowerCase();
    if (!id || seenIds.has(id) || (normalizedLabel && seenLabels.has(normalizedLabel))) continue;
    seenIds.add(id);
    if (machine.environmentId) seenIds.add(machine.environmentId);
    if (normalizedLabel) seenLabels.add(normalizedLabel);
    options.push({
      id,
      label: machine.label,
      isLocal: machine.local,
      online: machine.status === "online" || machine.local,
    });
  }

  if (options.length > 0) {
    return options;
  }

  if (input.gatewayLabel?.trim()) {
    const label = input.gatewayLabel.trim();
    seenIds.add("local");
    seenLabels.add(label.toLowerCase());
    options.push({
      id: "local",
      label,
      isLocal: true,
      online: true,
    });
  }

  const sortedEnvs = [...(input.connectedEnvironments ?? [])]
    .filter(
      (env) => env.isEnabled && env.displayUrl.trim().length > 0 && env.displayUrl !== "local",
    )
    .sort((a, b) => {
      const aGateway = Number(
        input.gatewayEnvironmentId !== null &&
          input.gatewayEnvironmentId !== undefined &&
          a.environmentId === input.gatewayEnvironmentId,
      );
      const bGateway = Number(
        input.gatewayEnvironmentId !== null &&
          input.gatewayEnvironmentId !== undefined &&
          b.environmentId === input.gatewayEnvironmentId,
      );
      if (bGateway !== aGateway) return bGateway - aGateway;
      return Number(b.connectionState === "connected") - Number(a.connectionState === "connected");
    });

  for (const env of sortedEnvs) {
    const isGatewayHost =
      input.gatewayEnvironmentId !== null &&
      input.gatewayEnvironmentId !== undefined &&
      env.environmentId === input.gatewayEnvironmentId;
    const id = isGatewayHost ? "local" : String(env.environmentId);
    const normalizedLabel = env.environmentLabel.trim().toLowerCase();
    if (
      seenIds.has(id) ||
      seenIds.has(String(env.environmentId)) ||
      (normalizedLabel && seenLabels.has(normalizedLabel))
    ) {
      continue;
    }
    seenIds.add(id);
    seenIds.add(String(env.environmentId));
    if (normalizedLabel) seenLabels.add(normalizedLabel);
    options.push({
      id,
      label: env.environmentLabel,
      isLocal: isGatewayHost,
      online: env.connectionState === "connected" || isGatewayHost,
    });
  }

  return options.sort((a, b) => Number(b.isLocal) - Number(a.isLocal));
}
