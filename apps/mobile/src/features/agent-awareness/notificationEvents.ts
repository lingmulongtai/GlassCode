import type { EnvironmentId, OrchestrationV2ThreadShell, ThreadId } from "@t3tools/contracts";

import { notificationEnabled, type NotificationKinds } from "./notificationPreferences";

export type ThreadAlertRow = Pick<
  OrchestrationV2ThreadShell,
  | "id"
  | "title"
  | "status"
  | "latestRunId"
  | "latestRunCompletedAt"
  | "latestRunBackgroundWake"
  | "pendingRuntimeRequest"
  | "updatedAt"
>;

export interface ThreadNotificationEvent {
  readonly kind: "input" | "approval" | "completion" | "failure";
  readonly eventId: string;
}

const fresh = (time: number, now: number, maxAgeMs: number) => Math.abs(now - time) <= maxAgeMs;

export function threadNotificationEvent(
  previous: ThreadAlertRow | undefined,
  current: ThreadAlertRow,
  now: number,
  maxAgeMs = 2 * 60_000,
): ThreadNotificationEvent | null {
  const pending = current.pendingRuntimeRequest;
  if (
    pending &&
    pending.kind !== "dynamic_tool_call" &&
    pending.id !== previous?.pendingRuntimeRequest?.id &&
    fresh(pending.createdAt.epochMilliseconds, now, maxAgeMs)
  ) {
    return {
      kind:
        pending.kind === "user_input" ||
        pending.kind === "auth_refresh" ||
        pending.kind === "mcp-elicitation"
          ? "input"
          : "approval",
      eventId: pending.id,
    };
  }
  if (
    (current.status !== "completed" && current.status !== "failed") ||
    !current.latestRunId ||
    current.latestRunBackgroundWake ||
    (current.latestRunId === previous?.latestRunId && current.status === previous.status) ||
    !fresh((current.latestRunCompletedAt ?? current.updatedAt).epochMilliseconds, now, maxAgeMs)
  )
    return null;
  return {
    kind: current.status === "completed" ? "completion" : "failure",
    eventId: `${current.latestRunId}:${current.status}`,
  };
}

export function threadNotificationKind(
  previous: ThreadAlertRow | undefined,
  current: ThreadAlertRow,
  now: number,
): "input" | "approval" | "completion" | "failure" | null {
  return threadNotificationEvent(previous, current, now)?.kind ?? null;
}

const PROVIDER_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  codex: "Codex",
  claudeAgent: "Claude",
  antigravity: "Antigravity",
  cursor: "Cursor",
  grok: "Grok",
  opencode: "OpenCode",
  kiro: "Kiro",
  pi: "Pi",
};

export function formatUsageProviderLabel(
  driver: string,
  displayName?: string | null,
  sourceLabel?: string | null,
): string {
  const mapped = PROVIDER_DISPLAY_NAMES[driver] ?? driver;
  const label = (displayName ?? sourceLabel)?.trim();
  if (label && !label.includes("@") && label !== driver) {
    return label;
  }
  return mapped;
}

export const LIMIT_RESET_REMINDER_HOUR_MINUTES = 60;
export const LIMIT_RESET_REMINDER_MINUTES = 30;
const NEAR_LIMIT_PERCENT = 90;

export interface ObservedUsageWindow {
  readonly usedPercent: number;
  readonly checkedAt: number;
  readonly resetsAt: number | null;
}

export function usageThresholdNotification(
  previous: ObservedUsageWindow | undefined,
  next: ObservedUsageWindow,
  now: number,
): "limitReached" | "limitNear" | null {
  if (!previous || next.checkedAt <= previous.checkedAt || now - next.checkedAt > 15 * 60_000)
    return null;
  if (next.usedPercent >= 100 && previous.usedPercent < 100) return "limitReached";
  if (next.usedPercent >= NEAR_LIMIT_PERCENT && previous.usedPercent < NEAR_LIMIT_PERCENT)
    return "limitNear";
  return null;
}

export function usageResetNotifications(window: ObservedUsageWindow, now: number) {
  const resetsAt = window.resetsAt;
  if (
    window.usedPercent <= 0 ||
    resetsAt === null ||
    resetsAt <= window.checkedAt ||
    resetsAt <= now
  )
    return [];
  const roundedResetAt = Math.round(resetsAt / 60_000) * 60_000;
  const bucketedResetAt =
    roundedResetAt > window.checkedAt && roundedResetAt > now ? roundedResetAt : resetsAt;
  const reminderHourAt = bucketedResetAt - LIMIT_RESET_REMINDER_HOUR_MINUTES * 60_000;
  const reminderAt = bucketedResetAt - LIMIT_RESET_REMINDER_MINUTES * 60_000;
  return [
    ...(reminderHourAt > now ? [{ kind: "resetReminderHour" as const, at: reminderHourAt }] : []),
    ...(reminderAt > now ? [{ kind: "resetReminder" as const, at: reminderAt }] : []),
    { kind: "resetDue" as const, at: bucketedResetAt },
  ];
}

export interface LiveThreadSource {
  readonly environmentId: EnvironmentId;
  readonly isLive: boolean;
  readonly keepMonitorWhileSyncing?: boolean;
  readonly threads: ReadonlyArray<ThreadAlertRow> | null;
  readonly remotePushHandlesAlerts: boolean;
}

export interface CollectedThreadNotification {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly kind: "input" | "approval" | "completion" | "failure";
  readonly eventId: string;
  readonly dedupKey: string;
}

export interface ActiveRunningThread {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
}

export interface CollectedThreadBatch {
  readonly alerts: ReadonlyArray<CollectedThreadNotification>;
  readonly completedEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly runningThreads: ReadonlyArray<ActiveRunningThread>;
}

const MAX_DELIVERED_ALERT_KEYS = 256;

export function collectThreadNotificationEvents(input: {
  readonly sources: ReadonlyArray<LiveThreadSource>;
  readonly lastLiveThreads: Map<EnvironmentId, Map<ThreadId, ThreadAlertRow>>;
  readonly deliveredAlertKeys: Set<string>;
  readonly preferences: {
    readonly deviceNotificationsEnabled?: boolean;
    readonly notificationKinds?: NotificationKinds;
  };
  readonly now: number;
}): CollectedThreadBatch {
  const activeIds = new Set(input.sources.map((source) => source.environmentId));
  for (const existingId of input.lastLiveThreads.keys()) {
    if (!activeIds.has(existingId)) {
      input.lastLiveThreads.delete(existingId);
    }
  }

  const alerts: CollectedThreadNotification[] = [];
  const completedEnvs = new Set<EnvironmentId>();
  const runningThreads: ActiveRunningThread[] = [];
  const deviceEnabled = input.preferences.deviceNotificationsEnabled !== false;

  for (const source of input.sources) {
    if (!source.isLive || source.threads === null) {
      if (source.keepMonitorWhileSyncing) {
        const cached = input.lastLiveThreads.get(source.environmentId);
        if (cached) {
          for (const thread of cached.values()) {
            if (thread.status === "running") {
              runningThreads.push({
                environmentId: source.environmentId,
                id: thread.id,
                title: thread.title,
              });
            }
          }
        }
      }
      continue;
    }

    const previousMap = input.lastLiveThreads.get(source.environmentId);
    const nextMap = new Map<ThreadId, ThreadAlertRow>();
    for (const thread of source.threads) {
      nextMap.set(thread.id, thread);
      if (thread.status === "running") {
        runningThreads.push({
          environmentId: source.environmentId,
          id: thread.id,
          title: thread.title,
        });
      }
      if (!previousMap) continue;
      const old = previousMap.get(thread.id);
      if (old === thread) continue;
      const maxAgeMs =
        old !== undefined && (old.status === "running" || Boolean(old.pendingRuntimeRequest))
          ? 10 * 60_000
          : 2 * 60_000;
      const event = threadNotificationEvent(old, thread, input.now, maxAgeMs);
      if (!event) continue;

      const dedupKey = `${source.environmentId}|${thread.id}|${event.kind}|${event.eventId}`;
      if (input.deliveredAlertKeys.has(dedupKey)) continue;
      input.deliveredAlertKeys.add(dedupKey);
      if (input.deliveredAlertKeys.size > MAX_DELIVERED_ALERT_KEYS) {
        const oldest = input.deliveredAlertKeys.values().next().value;
        if (oldest !== undefined) input.deliveredAlertKeys.delete(oldest);
      }

      if (event.kind === "completion" || event.kind === "failure") {
        completedEnvs.add(source.environmentId);
      }
      if (
        !source.remotePushHandlesAlerts &&
        deviceEnabled &&
        notificationEnabled(input.preferences, event.kind)
      ) {
        alerts.push({
          environmentId: source.environmentId,
          threadId: thread.id,
          title: thread.title,
          kind: event.kind,
          eventId: event.eventId,
          dedupKey,
        });
      }
    }
    input.lastLiveThreads.set(source.environmentId, nextMap);
  }

  return {
    alerts,
    completedEnvironmentIds: [...completedEnvs],
    runningThreads,
  };
}
