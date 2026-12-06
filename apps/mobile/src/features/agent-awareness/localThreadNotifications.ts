import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom, AsyncResult } from "effect/reactivity";
import * as Option from "effect/Option";
import { msg } from "gt-react-native";
import { Platform } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { serverEnvironment } from "../../state/server";
import { environmentShell } from "../../state/shell";
import {
  stopAndroidLocalBackgroundMonitor,
  syncAndroidAlertSound,
  updateAndroidLocalBackgroundMonitor,
} from "./androidNotifications";
import { presentLocalNotification } from "./localNotificationDelivery";
import { collectThreadNotificationEvents, type ThreadAlertRow } from "./notificationEvents";
import { backgroundMonitorEnabled, notificationEnabled } from "./notificationPreferences";
import { resolveNotificationSoundId, type NotificationSoundId } from "./notificationSounds";
import {
  agentAwarenessNotificationsReady,
  subscribeAgentAwarenessRegistrationStatus,
} from "./remoteRegistration";

const USAGE_REFRESH_COOLDOWN_MS = 30_000;

const localThreadSourcesAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)), (environmentId) => ({
    environmentId,
    shell: get(environmentShell.stateValueAtom(environmentId)),
  })),
);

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
  const deliveredAlertKeys = new Set<string>();
  const lastUsageRefreshAt = new Map<EnvironmentId, number>();
  let lastSyncedSound: NotificationSoundId | null = null;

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
        msg("{count, plural, one {{count} active agent} other {{count} active agents}}", {
          count: runningThreads.length,
        }),
      ),
      body: runningThreads
        .slice(0, 3)
        .map((thread) => thread.title)
        .join(", "),
      path: `/threads/${encodeURIComponent(primary.environmentId)}/${encodeURIComponent(primary.id)}`,
      dismissLabel: m(msg("Dismiss", { $context: "notification action" })),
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
    const batch = collectThreadNotificationEvents({
      sources: sources.map(({ environmentId, shell }) => ({
        environmentId,
        isLive: shell.status === "live" && Option.isSome(shell.snapshot),
        keepMonitorWhileSyncing: shell.status === "synchronizing" && Option.isNone(shell.error),
        threads: Option.isSome(shell.snapshot) ? shell.snapshot.value.threads : null,
        remotePushHandlesAlerts:
          pushReady &&
          appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment
            .capabilities.agentActivityPublishing === true,
      })),
      lastLiveThreads,
      deliveredAlertKeys,
      preferences,
      now,
    });

    syncMonitor(batch.runningThreads);

    if (!AsyncResult.isSuccess(prefsResult)) return;

    for (const alert of batch.alerts) {
      void presentLocalNotification({
        title: m(titles[alert.kind]),
        body: alert.title,
        data: { environmentId: alert.environmentId, threadId: alert.threadId },
      }).catch(() => console.warn("Could not display thread notification"));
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

  return () => {
    unsubscribeSources();
    unsubscribePrefs();
    unsubscribeRegistration();
    stopAndroidLocalBackgroundMonitor();
  };
}
