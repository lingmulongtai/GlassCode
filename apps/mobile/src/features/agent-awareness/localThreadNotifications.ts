import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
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
  collectThreadNotificationEvents,
  evaluateThreadNotificationSweepTrigger,
  presentedThreadNotificationsToDismiss,
  threadNotificationIdentifier,
  type ThreadAlertRow,
} from "./notificationEvents";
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

export const localThreadSourcesAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)), (environmentId) => {
    const shell = get(environmentShell.stateValueAtom(environmentId));
    const overlaid = get(threadEnvironment.snapshotAtom(environmentId));
    const snapshot = overlaid !== null ? Option.some(overlaid) : shell.snapshot;
    return {
      environmentId,
      shell: snapshot === shell.snapshot ? shell : { ...shell, snapshot },
    };
  }),
);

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
  let lastAlertPresentedAt = -Infinity;
  let sweepDirty = false;
  let sweepRunning = false;
  let disposed = false;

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
      stopAndroidLocalBackgroundMonitor();
      return;
    }
    const primary = runningThreads[0]!;
    updateAndroidLocalBackgroundMonitor({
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
    });
  };

  const evaluate = () => {
    const sources = appAtomRegistry.get(localThreadSourcesAtom);
    const prefsResult = appAtomRegistry.get(mobilePreferencesAtom);
    const preferences = AsyncResult.isSuccess(prefsResult) ? prefsResult.value : {};
    if (Platform.OS === "android" && AsyncResult.isSuccess(prefsResult)) {
      const soundId = resolveNotificationSoundId(prefsResult.value.notificationSound);
      if (soundId !== lastSyncedSound) {
        lastSyncedSound = soundId;
        syncAndroidAlertSound(soundId);
      }
    }
    const pushReady = agentAwarenessNotificationsReady();
    const now = Date.now();
    const liveSources = sources.map(({ environmentId, shell }) => ({
      environmentId,
      isLive: shell.status === "live" && Option.isSome(shell.snapshot),
      keepMonitorWhileSyncing: shell.status === "synchronizing" && Option.isNone(shell.error),
      threads: Option.isSome(shell.snapshot) ? shell.snapshot.value.threads : null,
      remotePushHandlesAlerts:
        pushReady &&
        appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment
          .capabilities.agentActivityPublishing === true,
    }));
    const batch = collectThreadNotificationEvents({
      sources: liveSources,
      lastLiveThreads,
      deliveredAlertKeys,
      preferences,
      now,
    });

    syncMonitor(batch.runningThreads);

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

    if (!AsyncResult.isSuccess(prefsResult)) return;

    if (batch.alerts.length > 0) {
      lastAlertPresentedAt = now;
    }
    for (const alert of batch.alerts) {
      const identifier = threadNotificationIdentifier(alert.environmentId, alert.threadId);
      const postedSince = Date.now();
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
    }

    if (
      batch.completedEnvironmentIds.length > 0 &&
      USAGE_KINDS.some((kind) => notificationEnabled(prefsResult.value, kind))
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

  const unsubscribeSources = appAtomRegistry.subscribe(localThreadSourcesAtom, evaluate, {
    immediate: true,
  });
  const unsubscribePrefs = appAtomRegistry.subscribe(mobilePreferencesAtom, evaluate);
  const unsubscribeRegistration = subscribeAgentAwarenessRegistrationStatus(evaluate);
  const unsubscribeActive = subscribeAppActive(scheduleSweep);
  const unsubscribeThreadOnScreen = subscribeAgentNotificationThreadOnScreen((deepLink) => {
    if (deepLink !== null) scheduleSweep();
  });

  return () => {
    disposed = true;
    unsubscribeSources();
    unsubscribePrefs();
    unsubscribeRegistration();
    unsubscribeActive();
    unsubscribeThreadOnScreen();
    stopAndroidLocalBackgroundMonitor();
  };
}
