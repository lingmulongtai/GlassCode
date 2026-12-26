import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { isThreadNotificationHandled } from "@t3tools/client-runtime/state/thread-visits";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import * as Notifications from "expo-notifications";
import { msg, part, plural } from "gt-react-native";
import { Platform } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { m } from "../../i18n/messages";
import { isAppActive, subscribeAppActive } from "../../lib/appState";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { threadEnvironment } from "../../state/threads";
import { publishAndroidAgentActivitySources } from "../../widgets/publishAgentActivityWidget";
import { waitForThreadProjectIcon } from "../../state/entities";
import {
  setAndroidNotificationLargeIcon,
  stopAndroidLocalBackgroundMonitor,
  syncAndroidAlertSound,
  updateAndroidLocalBackgroundMonitor,
} from "./androidNotifications";
import { presentLocalNotification } from "./localNotificationDelivery";
import {
  COMPLETION_CONFIRM_GRACE_MS,
  collectThreadNotificationEvents,
  createCompletionConfirmationGate,
  enrichThreadAlertSources,
  evaluateThreadNotificationSweepTrigger,
  isThreadCompletionSuppressed,
  presentedThreadNotificationsToDismiss,
  threadNotificationIdentifier,
  type CollectedThreadNotification,
  type ThreadAlertRow,
} from "./notificationEvents";
import { parseThreadDeepLink } from "./notificationPayload";
import {
  getAgentNotificationDeepLinkOnScreen,
  subscribeAgentNotificationThreadOnScreen,
} from "./notificationNavigation";
import { backgroundMonitorEnabled, notificationEnabled } from "./notificationPreferences";
import { resolveNotificationSoundId, type NotificationSoundId } from "./notificationSounds";
import {
  agentAwarenessNotificationsReady,
  subscribeAgentAwarenessRegistrationStatus,
} from "./remoteRegistration";

const USAGE_REFRESH_COOLDOWN_MS = 30_000;

export { COMPLETION_CONFIRM_GRACE_MS };

function sameAlertRelevantThread(
  left: OrchestrationV2ThreadShell,
  right: OrchestrationV2ThreadShell,
): boolean {
  if (left === right) return true;
  return (
    left.id === right.id &&
    left.title === right.title &&
    left.status === right.status &&
    left.latestRunId === right.latestRunId &&
    left.latestRunCompletedAt === right.latestRunCompletedAt &&
    left.latestRunBackgroundWake === right.latestRunBackgroundWake &&
    left.latestRunStopRequested === right.latestRunStopRequested &&
    left.latestRunQuiet === right.latestRunQuiet &&
    left.pendingRuntimeRequest === right.pendingRuntimeRequest &&
    left.archivedAt === right.archivedAt &&
    left.deletedAt === right.deletedAt &&
    left.settledOverride === right.settledOverride &&
    left.lastVisitedAt === right.lastVisitedAt &&
    left.lineage === right.lineage &&
    left.delegatedFrom === right.delegatedFrom &&
    left.pendingBackgroundTasks === right.pendingBackgroundTasks &&
    left.activityRunStatus === right.activityRunStatus &&
    left.runningSubagentCount === right.runningSubagentCount &&
    left.blockedOnThreadWait === right.blockedOnThreadWait &&
    left.snoozedUntil === right.snoozedUntil &&
    left.snoozedAt === right.snoozedAt &&
    left.projectId === right.projectId &&
    left.modelSelection === right.modelSelection
  );
}

function sameAlertRelevantThreads(
  left: ReadonlyArray<OrchestrationV2ThreadShell>,
  right: ReadonlyArray<OrchestrationV2ThreadShell>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (!sameAlertRelevantThread(left[index]!, right[index]!)) return false;
  }
  return true;
}

function sameAlertRelevantProjects(
  left: ReadonlyArray<OrchestrationProjectShell>,
  right: ReadonlyArray<OrchestrationProjectShell>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a !== b && (a.id !== b.id || a.title !== b.title)) return false;
  }
  return true;
}

function areLocalThreadSourcesEqual(
  left: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly shell: {
      readonly status: string;
      readonly error: Option.Option<unknown>;
      readonly snapshot: Option.Option<{
        readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
        readonly projects: ReadonlyArray<OrchestrationProjectShell>;
      }>;
    };
    readonly scheduledTasks: ReadonlyArray<ScheduledTask> | null;
  }>,
  right: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly shell: {
      readonly status: string;
      readonly error: Option.Option<unknown>;
      readonly snapshot: Option.Option<{
        readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
        readonly projects: ReadonlyArray<OrchestrationProjectShell>;
      }>;
    };
    readonly scheduledTasks: ReadonlyArray<ScheduledTask> | null;
  }>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.environmentId !== b.environmentId ||
      a.shell.status !== b.shell.status ||
      Option.isNone(a.shell.error) !== Option.isNone(b.shell.error) ||
      a.scheduledTasks !== b.scheduledTasks
    ) {
      return false;
    }
    const aSnapshot = Option.getOrNull(a.shell.snapshot);
    const bSnapshot = Option.getOrNull(b.shell.snapshot);
    if (aSnapshot === bSnapshot) continue;
    if (aSnapshot === null || bSnapshot === null) return false;
    if (
      !sameAlertRelevantThreads(aSnapshot.threads, bSnapshot.threads) ||
      !sameAlertRelevantProjects(aSnapshot.projects, bSnapshot.projects)
    ) {
      return false;
    }
  }
  return true;
}

export const localThreadSourcesAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)), (environmentId) => {
    const shell = get(environmentShell.stateValueAtom(environmentId));
    const overlaid = get(threadEnvironment.snapshotAtom(environmentId));
    const snapshot = overlaid !== null ? Option.some(overlaid) : shell.snapshot;
    let scheduledTasks: ReadonlyArray<ScheduledTask> | null = null;
    if (shell.status === "live" && typeof serverEnvironment.scheduledTasksLive === "function") {
      const tasksResult = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
      if (AsyncResult.isSuccess(tasksResult)) {
        scheduledTasks = tasksResult.value.tasks;
      }
    }
    return {
      environmentId,
      shell: snapshot === shell.snapshot ? shell : { ...shell, snapshot },
      scheduledTasks,
    };
  }),
).pipe(Atom.withEquality(areLocalThreadSourcesEqual));

async function attachProjectIcon(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  identifier: string,
  postedSince: number,
): Promise<void> {
  const icon = await waitForThreadProjectIcon(environmentId, threadId);
  if (icon === null) return;
  await setAndroidNotificationLargeIcon(identifier, icon, postedSince).catch(() => false);
}

const titles = {
  approval: msg("Agent needs approval"),
  input: msg("Agent needs input"),
  completion: msg("Thread finished"),
  failure: msg("Thread failed"),
};

const USAGE_KINDS = [
  "limitNear",
  "limitReached",
  "resetReminderHour",
  "resetReminder",
  "resetDue",
] as const;

export function installLocalThreadNotifications(): () => void {
  const lastLiveThreads = new Map<EnvironmentId, Map<ThreadId, ThreadAlertRow>>();
  const previousLiveHandled = new Map<EnvironmentId, Map<ThreadId, boolean>>();
  const deliveredAlertKeys = new Set<string>();
  const lastUsageRefreshAt = new Map<EnvironmentId, number>();
  let lastSyncedSound: NotificationSoundId | null = null;
  let lastMonitorPayload:
    | {
        readonly activeCount: number;
        readonly title: string;
        readonly body: string;
        readonly path: string;
        readonly dismissLabel: string;
      }
    | null
    | undefined = undefined;
  let lastAlertPresentedAt = -Infinity;
  let sweepDirty = false;
  let sweepRunning = false;
  let disposed = false;

  const readEnrichedLiveSources = () => {
    const sources = appAtomRegistry.get(localThreadSourcesAtom);
    const pushReady = agentAwarenessNotificationsReady();
    const liveSources = enrichThreadAlertSources(
      sources.map(({ environmentId, shell, scheduledTasks }) => ({
        environmentId,
        isLive: shell.status === "live" && Option.isSome(shell.snapshot),
        keepMonitorWhileSyncing: shell.status === "synchronizing" && Option.isNone(shell.error),
        threads: Option.isSome(shell.snapshot) ? shell.snapshot.value.threads : null,
        scheduledTasks,
        remotePushHandlesAlerts:
          pushReady &&
          typeof serverEnvironment.configValueAtom === "function" &&
          appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment
            .capabilities.agentActivityPublishing === true,
      })),
    );
    return { sources, liveSources };
  };

  const canDeliverPendingCompletion = (
    alert: CollectedThreadNotification,
    liveSources: ReturnType<typeof enrichThreadAlertSources>,
    now: number,
  ): boolean => {
    const prefsResult = appAtomRegistry.get(mobilePreferencesAtom);
    if (!AsyncResult.isSuccess(prefsResult)) return false;
    const prefs = prefsResult.value;
    if (prefs.deviceNotificationsEnabled === false || !notificationEnabled(prefs, "completion")) {
      return false;
    }
    const onScreen = isAppActive()
      ? parseThreadDeepLink(getAgentNotificationDeepLinkOnScreen() ?? "")
      : null;
    if (
      onScreen !== null &&
      onScreen.environmentId === alert.environmentId &&
      onScreen.threadId === alert.threadId
    ) {
      return false;
    }
    const source = liveSources.find((candidate) => candidate.environmentId === alert.environmentId);
    if (!source || !source.isLive || source.threads === null || source.remotePushHandlesAlerts) {
      return false;
    }
    const thread = source.threads.find((candidate) => candidate.id === alert.threadId);
    if (!thread || thread.archivedAt !== null) return false;
    if (thread.status !== "completed" || `${thread.latestRunId}:completed` !== alert.eventId) {
      return false;
    }
    if (isThreadCompletionSuppressed(thread, now) || isThreadNotificationHandled(thread)) {
      return false;
    }
    return true;
  };

  const deliverAlert = (alert: CollectedThreadNotification) => {
    const identifier = threadNotificationIdentifier(alert.environmentId, alert.threadId);
    const postedSince = Date.now();
    lastAlertPresentedAt = postedSince;
    void presentLocalNotification(
      {
        title: m(titles[alert.kind]),
        body: alert.title,
        data: { environmentId: alert.environmentId, threadId: alert.threadId },
      },
      { identifier },
    )
      .then((presented) => {
        if (!presented || disposed) return;
        lastAlertPresentedAt = Date.now();
        scheduleSweep();
        if (Platform.OS === "android") {
          void attachProjectIcon(alert.environmentId, alert.threadId, identifier, postedSince);
        }
      })
      .catch(() => console.warn("Could not display thread notification"));
  };

  let latestSourcesForGate: ReturnType<typeof enrichThreadAlertSources> | null = null;
  let latestNowForGate: number | null = null;
  const completionGate = createCompletionConfirmationGate({
    canDeliver: (alert) => {
      const liveSources = latestSourcesForGate ?? readEnrichedLiveSources().liveSources;
      const now = latestNowForGate ?? Date.now();
      return canDeliverPendingCompletion(alert, liveSources, now);
    },
    onDeliver: deliverAlert,
    onCancel: (alert) => {
      deliveredAlertKeys.delete(alert.dedupKey);
    },
  });

  const runSweep = async () => {
    if (sweepRunning) return;
    sweepRunning = true;
    try {
      while (sweepDirty) {
        if (disposed) break;
        sweepDirty = false;
        const presented = await Notifications.getPresentedNotificationsAsync();
        if (disposed || presented.length === 0) continue;
        const sources = appAtomRegistry
          .get(localThreadSourcesAtom)
          .map(({ environmentId, shell }) => ({
            environmentId,
            isLive: shell.status === "live" && Option.isSome(shell.snapshot),
            threads: Option.isSome(shell.snapshot) ? shell.snapshot.value.threads : null,
          }));
        const toDismiss = presentedThreadNotificationsToDismiss({
          notifications: presented,
          sources,
          appActive: isAppActive(),
          deepLinkOnScreen: getAgentNotificationDeepLinkOnScreen(),
        });
        if (toDismiss.length === 0) continue;
        await Promise.allSettled(
          toDismiss.map((identifier) => Notifications.dismissNotificationAsync(identifier)),
        );
      }
    } catch {
      // Best-effort notification tray cleanup; never interrupt shell observation.
    } finally {
      sweepRunning = false;
      if (sweepDirty && !disposed) void runSweep();
    }
  };

  const scheduleSweep = () => {
    if (disposed) return;
    sweepDirty = true;
    void runSweep();
  };

  const syncMonitor = (
    runningThreads: ReadonlyArray<{
      readonly environmentId: EnvironmentId;
      readonly id: ThreadId;
      readonly title: string;
    }>,
  ) => {
    if (Platform.OS !== "android") return;
    const prefs = appAtomRegistry.get(mobilePreferencesAtom);
    if (
      !AsyncResult.isSuccess(prefs) ||
      !backgroundMonitorEnabled(prefs.value) ||
      agentAwarenessNotificationsReady() ||
      runningThreads.length === 0
    ) {
      if (lastMonitorPayload !== null) {
        lastMonitorPayload = null;
        stopAndroidLocalBackgroundMonitor();
      }
      return;
    }
    const primary = runningThreads[0]!;
    const nextPayload = {
      activeCount: runningThreads.length,
      title: m(
        msg`${plural(
          { count: runningThreads.length },
          {
            one: part`${{ count: runningThreads.length }} active agent`,
            other: part`${{ count: runningThreads.length }} active agents`,
          },
        )}`,
      ),
      body: runningThreads
        .slice(0, 3)
        .map((thread) => thread.title)
        .join(", "),
      path: `/threads/${encodeURIComponent(primary.environmentId)}/${encodeURIComponent(primary.id)}`,
      dismissLabel: m(msg({ context: "notification action" })`Dismiss`),
    };
    if (
      lastMonitorPayload != null &&
      lastMonitorPayload.activeCount === nextPayload.activeCount &&
      lastMonitorPayload.title === nextPayload.title &&
      lastMonitorPayload.body === nextPayload.body &&
      lastMonitorPayload.path === nextPayload.path &&
      lastMonitorPayload.dismissLabel === nextPayload.dismissLabel
    ) {
      return;
    }
    lastMonitorPayload = nextPayload;
    updateAndroidLocalBackgroundMonitor(nextPayload);
  };

  const evaluate = () => {
    const { sources, liveSources } = readEnrichedLiveSources();
    const prefsResult = appAtomRegistry.get(mobilePreferencesAtom);
    const now = Date.now();

    if (Platform.OS === "android") {
      publishAndroidAgentActivitySources(
        sources.map(({ environmentId, shell }) => ({
          environmentId,
          threads: Option.isSome(shell.snapshot) ? shell.snapshot.value.threads : null,
          projects: Option.isSome(shell.snapshot) ? shell.snapshot.value.projects : null,
        })),
      );
    }

    if (
      evaluateThreadNotificationSweepTrigger({
        sources: liveSources,
        previousLiveHandled,
        lastAlertPresentedAt,
        now,
      })
    ) {
      scheduleSweep();
    }

    if (!AsyncResult.isSuccess(prefsResult)) {
      syncMonitor([]);
      // Seed cold-start baselines once per live environment without consuming transitions
      // or mutating deliveredAlertKeys while preferences are still loading.
      for (const source of liveSources) {
        if (
          !source.isLive ||
          source.threads === null ||
          lastLiveThreads.has(source.environmentId)
        ) {
          continue;
        }
        const baseline = new Map<ThreadId, ThreadAlertRow>();
        for (const thread of source.threads) {
          baseline.set(thread.id, thread);
        }
        lastLiveThreads.set(source.environmentId, baseline);
      }
      return;
    }

    const preferences = prefsResult.value;
    if (Platform.OS === "android") {
      const soundId = resolveNotificationSoundId(preferences.notificationSound);
      if (soundId !== lastSyncedSound) {
        lastSyncedSound = soundId;
        syncAndroidAlertSound(soundId);
      }
    }

    const batch = collectThreadNotificationEvents({
      sources: liveSources,
      lastLiveThreads,
      deliveredAlertKeys,
      preferences,
      now,
    });

    // Cancel any held completion if the thread resumed, entered a wait, or was handled.
    latestSourcesForGate = liveSources;
    latestNowForGate = now;
    try {
      completionGate.reconcile();
    } finally {
      latestSourcesForGate = null;
      latestNowForGate = null;
    }

    syncMonitor(batch.runningThreads);

    const onScreen = isAppActive()
      ? parseThreadDeepLink(getAgentNotificationDeepLinkOnScreen() ?? "")
      : null;

    for (const alert of batch.alerts) {
      if (alert.kind === "completion") {
        if (
          onScreen !== null &&
          onScreen.environmentId === alert.environmentId &&
          onScreen.threadId === alert.threadId
        ) {
          continue;
        }
        completionGate.schedule(alert);
        continue;
      }
      completionGate.cancel(alert.environmentId, alert.threadId, true);
      deliverAlert(alert);
    }

    if (
      batch.completedEnvironmentIds.length > 0 &&
      USAGE_KINDS.some((kind) => notificationEnabled(preferences, kind))
    ) {
      for (const environmentId of batch.completedEnvironmentIds) {
        if (now - (lastUsageRefreshAt.get(environmentId) ?? 0) < USAGE_REFRESH_COOLDOWN_MS) {
          continue;
        }
        lastUsageRefreshAt.set(environmentId, now);
        void runAtomCommand(
          appAtomRegistry,
          serverEnvironment.refreshProviders,
          { environmentId, input: { limitsOnly: true } },
          { label: serverEnvironment.refreshProviders.label, reportFailure: false },
        );
      }
    }
  };

  const cancelOnScreenPendingCompletion = (deepLink: string | null) => {
    if (!isAppActive() || deepLink === null) return;
    const onScreen = parseThreadDeepLink(deepLink);
    if (onScreen === null) return;
    completionGate.cancel(
      onScreen.environmentId as EnvironmentId,
      onScreen.threadId as ThreadId,
      true,
    );
  };

  const unsubscribeSources = appAtomRegistry.subscribe(localThreadSourcesAtom, evaluate, {
    immediate: true,
  });
  const unsubscribePrefs = appAtomRegistry.subscribe(mobilePreferencesAtom, evaluate);
  const unsubscribeRegistration = subscribeAgentAwarenessRegistrationStatus(evaluate);
  const unsubscribeActive = subscribeAppActive(() => {
    cancelOnScreenPendingCompletion(getAgentNotificationDeepLinkOnScreen());
    scheduleSweep();
  });
  const unsubscribeThreadOnScreen = subscribeAgentNotificationThreadOnScreen((deepLink) => {
    cancelOnScreenPendingCompletion(deepLink);
    if (deepLink !== null) scheduleSweep();
  });

  return () => {
    disposed = true;
    completionGate.dispose();
    unsubscribeSources();
    unsubscribePrefs();
    unsubscribeRegistration();
    unsubscribeActive();
    unsubscribeThreadOnScreen();
    stopAndroidLocalBackgroundMonitor();
  };
}
