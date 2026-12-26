import { delegatedChildIsWorking } from "@t3tools/client-runtime/state/models";
import { isThreadNotificationHandled } from "@t3tools/client-runtime/state/thread-visits";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { isPendingThreadOneShotTimer, subagentUserWait } from "@t3tools/shared/agentAwareness";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
  monitorHoldsWakeCompletion,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import {
  extractPresentedThreadNotification,
  parseThreadDeepLink,
  type PresentedNotificationLike,
} from "./notificationPayload";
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
  | "archivedAt"
  | "settledOverride"
  | "lastVisitedAt"
> &
  Partial<
    Pick<
      OrchestrationV2ThreadShell,
      | "lineage"
      | "delegatedFrom"
      | "pendingBackgroundTasks"
      | "activityRunStatus"
      | "runningSubagentCount"
      | "blockedOnThreadWait"
      | "latestRunStopRequested"
      | "latestRunQuiet"
      | "snoozedUntil"
      | "snoozedAt"
    >
  > & {
    readonly remoteWorking?: boolean | undefined;
    readonly pendingSubagentRequest?: string | null | undefined;
    readonly hasPendingOneShotTimer?: boolean | undefined;
  };

export const POST_ALERT_SWEEP_WINDOW_MS = 10_000;
export const COMPLETION_CONFIRM_GRACE_MS = 5_000;

export function createCompletionConfirmationGate(input: {
  readonly graceMs?: number;
  readonly canDeliver: (alert: CollectedThreadNotification) => boolean;
  readonly onDeliver: (alert: CollectedThreadNotification) => void;
  readonly onCancel?: (alert: CollectedThreadNotification) => void;
}) {
  const graceMs = input.graceMs ?? COMPLETION_CONFIRM_GRACE_MS;
  const pending = new Map<
    string,
    {
      readonly timer: ReturnType<typeof setTimeout>;
      readonly alert: CollectedThreadNotification;
    }
  >();
  let disposed = false;

  const keyFor = (environmentId: EnvironmentId, threadId: ThreadId) =>
    `${environmentId}|${threadId}`;

  const cancel = (environmentId: EnvironmentId, threadId: ThreadId, notifyCancel = true) => {
    const key = keyFor(environmentId, threadId);
    const entry = pending.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(key);
    if (notifyCancel) input.onCancel?.(entry.alert);
  };

  return {
    schedule(alert: CollectedThreadNotification) {
      if (disposed) return;
      const key = keyFor(alert.environmentId, alert.threadId);
      cancel(alert.environmentId, alert.threadId, false);
      const timer = setTimeout(() => {
        pending.delete(key);
        if (disposed) return;
        if (!input.canDeliver(alert)) {
          input.onCancel?.(alert);
          return;
        }
        input.onDeliver(alert);
      }, graceMs);
      pending.set(key, { timer, alert });
    },
    reconcile() {
      for (const [key, entry] of pending) {
        if (!input.canDeliver(entry.alert)) {
          clearTimeout(entry.timer);
          pending.delete(key);
          input.onCancel?.(entry.alert);
        }
      }
    },
    cancel,
    dispose() {
      disposed = true;
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
      }
      pending.clear();
    },
  };
}

export function threadNotificationIdentifier(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): string {
  return `glasscode-thread-alert:${JSON.stringify([environmentId, threadId])}`;
}

export function usageThresholdNotificationIdentifier(windowKey: string): string {
  return `glasscode-quota-threshold:${windowKey}`;
}

export interface ThreadNotificationEvent {
  readonly kind: "input" | "approval" | "completion" | "failure";
  readonly eventId: string;
}

const fresh = (time: number, now: number, maxAgeMs: number) => Math.abs(now - time) <= maxAgeMs;

export function isThreadCompletionHeldByWait(thread: ThreadAlertRow): boolean {
  const tasks = thread.pendingBackgroundTasks ?? [];
  return (
    backgroundWorkHoldsCompletion(tasks) ||
    backgroundWorkNeedsUserAction(tasks) ||
    monitorHoldsWakeCompletion({
      latestRunBackgroundWake: thread.latestRunBackgroundWake,
      pendingBackgroundTasks: tasks,
    }) ||
    (thread.runningSubagentCount ?? 0) > 0 ||
    thread.blockedOnThreadWait === true ||
    thread.remoteWorking === true ||
    thread.pendingSubagentRequest != null ||
    thread.hasPendingOneShotTimer === true
  );
}

function isThreadSnoozedForCompletion(thread: ThreadAlertRow, now: number): boolean {
  if (thread.snoozedUntil == null) return false;
  const snoozedUntilMs = thread.snoozedUntil.epochMilliseconds;
  if (snoozedUntilMs > now) return true;
  if (thread.latestRunCompletedAt == null) return false;
  const completedAtMs = thread.latestRunCompletedAt.epochMilliseconds;
  if (thread.snoozedAt != null && completedAtMs < thread.snoozedAt.epochMilliseconds) {
    return false;
  }
  return snoozedUntilMs > completedAtMs;
}

export function isThreadCompletionSuppressed(thread: ThreadAlertRow, now: number): boolean {
  return (
    thread.activityRunStatus != null ||
    thread.pendingRuntimeRequest != null ||
    thread.latestRunStopRequested === true ||
    thread.latestRunQuiet === true ||
    isThreadSnoozedForCompletion(thread, now) ||
    isThreadCompletionHeldByWait(thread)
  );
}

export function enrichThreadAlertSources(
  sources: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly isLive: boolean;
    readonly keepMonitorWhileSyncing?: boolean;
    readonly threads: ReadonlyArray<OrchestrationV2ThreadShell> | null;
    readonly scheduledTasks?: ReadonlyArray<ScheduledTask> | null | undefined;
    readonly remotePushHandlesAlerts: boolean;
  }>,
): ReadonlyArray<LiveThreadSource> {
  const remoteWorkingParents = new Set<string>();
  const subagentWaitParents = new Set<string>();

  for (const source of sources) {
    if (!source.isLive || source.threads === null) continue;
    const byId = new Map<ThreadId, OrchestrationV2ThreadShell>();
    for (const thread of source.threads) byId.set(thread.id, thread);

    for (const thread of source.threads) {
      if (thread.archivedAt !== null) continue;
      if (
        thread.delegatedFrom != null &&
        thread.delegatedFrom.environmentId !== source.environmentId &&
        delegatedChildIsWorking(thread)
      ) {
        remoteWorkingParents.add(
          `${thread.delegatedFrom.environmentId}|${thread.delegatedFrom.threadId}`,
        );
      }

      const wait = subagentUserWait(thread);
      if (wait === null) continue;
      const seen = new Set<ThreadId>([thread.id]);
      let current: OrchestrationV2ThreadShell | undefined = thread;
      while (current !== undefined) {
        if (current.delegatedFrom != null) {
          subagentWaitParents.add(
            `${current.delegatedFrom.environmentId}|${current.delegatedFrom.threadId}`,
          );
          break;
        }
        const parentId = current.lineage.parentThreadId;
        if (parentId === null || seen.has(parentId)) break;
        seen.add(parentId);
        const parent = byId.get(parentId);
        if (parent === undefined) {
          subagentWaitParents.add(`${source.environmentId}|${parentId}`);
          break;
        }
        if (
          parent.lineage.relationshipToParent !== "subagent" &&
          parent.lineage.sideChat !== true
        ) {
          subagentWaitParents.add(`${source.environmentId}|${parent.id}`);
          break;
        }
        current = parent;
      }
    }
  }

  return sources.map((source) => {
    if (!source.isLive || source.threads === null) {
      return {
        environmentId: source.environmentId,
        isLive: source.isLive,
        keepMonitorWhileSyncing: source.keepMonitorWhileSyncing,
        threads: source.threads,
        remotePushHandlesAlerts: source.remotePushHandlesAlerts,
      };
    }

    const timerThreadIds = new Set<ThreadId>();
    for (const task of source.scheduledTasks ?? []) {
      if (task.threadId !== null && isPendingThreadOneShotTimer(task, task.threadId)) {
        timerThreadIds.add(task.threadId);
      }
    }

    let changed = false;
    const enriched = source.threads.map((thread): ThreadAlertRow => {
      const key = `${source.environmentId}|${thread.id}`;
      const remoteWorking = remoteWorkingParents.has(key);
      const pendingSubagentRequest = subagentWaitParents.has(key) ? "pending" : null;
      const hasPendingOneShotTimer = timerThreadIds.has(thread.id);
      if (!remoteWorking && pendingSubagentRequest === null && !hasPendingOneShotTimer) {
        return thread;
      }
      changed = true;
      return {
        ...thread,
        ...(remoteWorking ? { remoteWorking: true } : {}),
        ...(pendingSubagentRequest !== null ? { pendingSubagentRequest } : {}),
        ...(hasPendingOneShotTimer ? { hasPendingOneShotTimer: true } : {}),
      };
    });

    return {
      environmentId: source.environmentId,
      isLive: source.isLive,
      keepMonitorWhileSyncing: source.keepMonitorWhileSyncing,
      threads: changed ? enriched : source.threads,
      remotePushHandlesAlerts: source.remotePushHandlesAlerts,
    };
  });
}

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
    current.activityRunStatus != null
  ) {
    return null;
  }
  if (current.status === "completed" && isThreadCompletionSuppressed(current, now)) {
    return null;
  }
  const previousWasHeldWait =
    previous !== undefined &&
    previous.status === "completed" &&
    (previous.activityRunStatus != null || isThreadCompletionHeldByWait(previous));
  if (
    current.latestRunId === previous?.latestRunId &&
    current.status === previous.status &&
    !(current.status === "completed" && previousWasHeldWait)
  ) {
    return null;
  }
  const completedTime = (current.latestRunCompletedAt ?? current.updatedAt).epochMilliseconds;
  const eventTime =
    current.status === "completed" && previousWasHeldWait
      ? Math.max(completedTime, current.updatedAt.epochMilliseconds)
      : completedTime;
  if (!fresh(eventTime, now, maxAgeMs)) {
    return null;
  }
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
  githubCopilot: "GitHub Copilot",
  grok: "Grok",
  muse: "Muse Code",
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
    readonly notificationsOnlyWhenNeeded?: boolean;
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
        old !== undefined &&
        (old.status === "running" ||
          old.activityRunStatus != null ||
          Boolean(old.pendingRuntimeRequest) ||
          isThreadCompletionHeldByWait(old))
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
      // A subagent or delegated task finishing is its parent's business; its questions still alert.
      const childRunEnded =
        (event.kind === "completion" || event.kind === "failure") &&
        (thread.lineage?.relationshipToParent === "subagent" || thread.delegatedFrom != null);
      if (
        !childRunEnded &&
        !source.remotePushHandlesAlerts &&
        deviceEnabled &&
        notificationEnabled(input.preferences, event.kind) &&
        !isThreadNotificationHandled(thread)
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

export function evaluateThreadNotificationSweepTrigger(input: {
  readonly sources: ReadonlyArray<Pick<LiveThreadSource, "environmentId" | "isLive" | "threads">>;
  readonly previousLiveHandled: Map<EnvironmentId, Map<ThreadId, boolean>>;
  readonly lastAlertPresentedAt: number;
  readonly now: number;
}): boolean {
  const activeIds = new Set(input.sources.map((source) => source.environmentId));
  for (const existingId of input.previousLiveHandled.keys()) {
    if (!activeIds.has(existingId)) {
      input.previousLiveHandled.delete(existingId);
    }
  }

  let shouldSweep = false;
  for (const source of input.sources) {
    if (!source.isLive || source.threads === null) {
      input.previousLiveHandled.delete(source.environmentId);
      continue;
    }
    const previous = input.previousLiveHandled.get(source.environmentId);
    if (!previous) {
      shouldSweep = true;
    }
    const next = new Map<ThreadId, boolean>();
    for (const thread of source.threads) {
      const handled = thread.archivedAt !== null || isThreadNotificationHandled(thread);
      next.set(thread.id, handled);
      if (previous && handled && previous.get(thread.id) !== true) {
        shouldSweep = true;
      }
    }
    if (previous && !shouldSweep) {
      for (const previousThreadId of previous.keys()) {
        if (!next.has(previousThreadId)) {
          shouldSweep = true;
          break;
        }
      }
    }
    input.previousLiveHandled.set(source.environmentId, next);
  }

  if (!shouldSweep && input.now - input.lastAlertPresentedAt <= POST_ALERT_SWEEP_WINDOW_MS) {
    shouldSweep = true;
  }
  return shouldSweep;
}

export function presentedThreadNotificationsToDismiss(input: {
  readonly notifications: ReadonlyArray<PresentedNotificationLike>;
  readonly sources: ReadonlyArray<Pick<LiveThreadSource, "environmentId" | "isLive" | "threads">>;
  readonly appActive: boolean;
  readonly deepLinkOnScreen: string | null;
}): ReadonlyArray<string> {
  const liveByEnvironment = new Map<string, Map<string, ThreadAlertRow>>();
  for (const source of input.sources) {
    if (!source.isLive || source.threads === null) continue;
    const threads = new Map<string, ThreadAlertRow>();
    for (const thread of source.threads) {
      threads.set(thread.id, thread);
    }
    liveByEnvironment.set(source.environmentId, threads);
  }
  const onScreen =
    input.appActive && input.deepLinkOnScreen ? parseThreadDeepLink(input.deepLinkOnScreen) : null;
  const dismiss: string[] = [];
  for (const notification of input.notifications) {
    const ref = extractPresentedThreadNotification(notification);
    if (!ref) continue;
    if (
      onScreen !== null &&
      onScreen.environmentId === ref.environmentId &&
      onScreen.threadId === ref.threadId
    ) {
      dismiss.push(notification.request.identifier);
      continue;
    }
    const liveThreads = liveByEnvironment.get(ref.environmentId);
    if (!liveThreads) continue;
    const thread = liveThreads.get(ref.threadId);
    if (!thread || thread.archivedAt !== null || isThreadNotificationHandled(thread)) {
      dismiss.push(notification.request.identifier);
    }
  }
  return dismiss;
}

export function presentedUsageNotificationsToDismiss(input: {
  readonly notifications: ReadonlyArray<PresentedNotificationLike>;
  readonly dismissAll: boolean;
}): ReadonlyArray<string> {
  const dismiss: string[] = [];
  const resetsByWindow = new Map<
    string,
    Array<{
      readonly identifier: string;
      readonly at: number;
      readonly date: number;
      readonly index: number;
    }>
  >();

  for (let index = 0; index < input.notifications.length; index += 1) {
    const notification = input.notifications[index]!;
    const identifier = notification.request.identifier;
    if (typeof identifier !== "string" || identifier.length === 0) continue;
    const data = notification.request.content.data;
    if (data?.glasscodeUsageAlert !== true) continue;
    if (input.dismissAll) {
      dismiss.push(identifier);
      continue;
    }
    const windowKey = data.glasscodeUsageWindowKey;
    const resetAt = data.glasscodeUsageResetAt;
    if (
      typeof windowKey !== "string" ||
      windowKey.length === 0 ||
      typeof resetAt !== "number" ||
      !Number.isFinite(resetAt)
    ) {
      continue;
    }
    const entry = {
      identifier,
      at: resetAt,
      date:
        typeof notification.date === "number" && Number.isFinite(notification.date)
          ? notification.date
          : -Infinity,
      index,
    };
    const list = resetsByWindow.get(windowKey);
    if (list) list.push(entry);
    else resetsByWindow.set(windowKey, [entry]);
  }

  for (const group of resetsByWindow.values()) {
    if (group.length <= 1) continue;
    let newest = group[0]!;
    for (let index = 1; index < group.length; index += 1) {
      const candidate = group[index]!;
      if (
        candidate.at > newest.at ||
        (candidate.at === newest.at &&
          (candidate.date > newest.date ||
            (candidate.date === newest.date && candidate.index > newest.index)))
      ) {
        newest = candidate;
      }
    }
    for (const item of group) {
      if (item !== newest) dismiss.push(item.identifier);
    }
  }

  return dismiss;
}
