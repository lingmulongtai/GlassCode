import { collectLimitAccounts } from "@t3tools/shared/usageLimits";
import { Atom, AsyncResult } from "effect/reactivity";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import * as Notifications from "expo-notifications";
import { msg } from "gt-react-native";
import { Platform } from "react-native";

import { environmentCatalog } from "../../connection/catalog";
import { m } from "../../i18n/messages";
import { isAppActive, subscribeAppActive } from "../../lib/appState";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { presentLocalNotification } from "./localNotificationDelivery";
import {
  formatUsageProviderLabel,
  LIMIT_RESET_REMINDER_MINUTES,
  presentedUsageNotificationsToDismiss,
  usageResetNotifications,
  usageThresholdNotification,
  usageThresholdNotificationIdentifier,
  type ObservedUsageWindow,
} from "./notificationEvents";
import { ensureAgentAlertsChannel } from "./notificationPermissions";
import { notificationEnabled } from "./notificationPreferences";
import {
  notificationSoundAssetForSound,
  resolveNotificationSoundId,
  type NotificationSoundId,
} from "./notificationSounds";

const RESET_PREFIX = "glasscode-quota-reset-";
const USAGE_THREAD_IDENTIFIER = "glasscode-usage-alerts";
const USAGE_DATA = { glasscodeUsageAlert: true };

type UsageWindow = ObservedUsageWindow & {
  readonly key: string;
  readonly provider: string;
  readonly window: string;
};

type ResetNotification = {
  readonly key: string;
  readonly at: number;
  readonly kind: "resetReminderHour" | "resetReminder" | "resetDue";
  readonly title: string;
  readonly body: string;
};

function areUsageWindowsSnapshotsEqual(
  left: { readonly windows: ReadonlyArray<UsageWindow>; readonly ready: boolean },
  right: { readonly windows: ReadonlyArray<UsageWindow>; readonly ready: boolean },
): boolean {
  if (left === right) return true;
  if (left.ready !== right.ready || left.windows.length !== right.windows.length) return false;
  for (let index = 0; index < left.windows.length; index += 1) {
    const a = left.windows[index]!;
    const b = right.windows[index]!;
    if (
      a.key !== b.key ||
      a.provider !== b.provider ||
      a.window !== b.window ||
      a.checkedAt !== b.checkedAt ||
      a.usedPercent !== b.usedPercent ||
      a.resetsAt !== b.resetsAt
    ) {
      return false;
    }
  }
  return true;
}

const usageWindowsAtom = Atom.make((get) => {
  const presentations = get(environmentPresentations.presentationsWithProvidersAtom);
  const windows: UsageWindow[] = collectLimitAccounts(presentations).flatMap((account) => {
    const checkedAt = Date.parse(account.limits.checkedAt);
    if (!Number.isFinite(checkedAt) || account.limits.needsUsageAccess) return [];
    const provider = formatUsageProviderLabel(
      account.driver,
      account.displayName,
      account.sourceLabel,
    );
    return account.limits.windows.map((window) => {
      const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
      return {
        key: JSON.stringify([account.key, window.id]),
        provider,
        window: window.label,
        checkedAt,
        usedPercent: window.usedPercent,
        resetsAt: Number.isFinite(resetsAt) ? resetsAt : null,
      };
    });
  });
  return {
    windows,
    ready:
      get(environmentCatalog.catalogValueAtom).isReady &&
      [...presentations.values()].every((presentation) => presentation.serverConfig !== null),
  };
}).pipe(Atom.withEquality(areUsageWindowsSnapshotsEqual));

function usageLabel(window: UsageWindow): string {
  return m(msg("{provider} · {window}", { provider: window.provider, window: window.window }));
}

async function reconcileResetNotifications(
  schedule: ReadonlyArray<ResetNotification>,
  options: {
    readonly ready: boolean;
    readonly windowKeys: ReadonlySet<string>;
    readonly reminderHour: boolean;
    readonly reminder: boolean;
    readonly due: boolean;
    readonly soundId: NotificationSoundId;
  },
): Promise<void> {
  const existing = (await Notifications.getAllScheduledNotificationsAsync()).filter((request) =>
    request.identifier.startsWith(RESET_PREFIX),
  );
  const permitted =
    (options.reminderHour || options.reminder || options.due) &&
    (existing.length > 0 || schedule.length > 0) &&
    (await Notifications.getPermissionsAsync()).granted;
  const desired = new Map(
    await Promise.all(
      (permitted ? schedule : []).map(
        async (event) =>
          [
            RESET_PREFIX +
              (await digestStringAsync(
                CryptoDigestAlgorithm.SHA256,
                JSON.stringify([2, event.key, event.kind, event.at, options.soundId]),
              )),
            event,
          ] as const,
      ),
    ),
  );
  await Promise.all(
    existing
      .filter((request) => {
        if (desired.has(request.identifier)) return false;
        if (!permitted || options.ready) return true;
        // An offline environment keeps its reminders; a known window's moved reset drops them,
        // as do reminders scheduled before they carried a window key.
        const windowKey = request.content.data?.glasscodeUsageWindowKey;
        if (typeof windowKey !== "string" || options.windowKeys.has(windowKey)) return true;
        const kind = request.content.data?.glasscodeUsageResetKind;
        if (kind === "resetReminderHour") return !options.reminderHour;
        if (kind === "resetReminder") return !options.reminder;
        return !options.due;
      })
      .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier)),
  );
  if (desired.size === 0) return;
  const channelId = await ensureAgentAlertsChannel(options.soundId);
  const soundAsset = notificationSoundAssetForSound(options.soundId);
  const scheduled = new Set(existing.map((request) => request.identifier));
  await Promise.all(
    [...desired].flatMap(([identifier, event]) =>
      scheduled.has(identifier) || event.at <= Date.now()
        ? []
        : [
            Notifications.scheduleNotificationAsync({
              identifier,
              content: {
                title: event.title,
                body: event.body,
                data: {
                  ...USAGE_DATA,
                  glasscodeUsageResetKind: event.kind,
                  glasscodeUsageWindowKey: event.key,
                  glasscodeUsageResetAt: event.at,
                },
                sound: soundAsset,
                threadIdentifier: USAGE_THREAD_IDENTIFIER,
              },
              trigger: {
                type: Notifications.SchedulableTriggerInputTypes.DATE,
                date: event.at,
                ...(Platform.OS === "android" ? { channelId } : {}),
              },
            }),
          ],
    ),
  );
}

async function sweepPresentedUsageNotifications(dismissAll: boolean): Promise<void> {
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    if (presented.length === 0) return;
    const toDismiss = presentedUsageNotificationsToDismiss({
      notifications: presented,
      dismissAll,
    });
    if (toDismiss.length === 0) return;
    await Promise.allSettled(
      toDismiss.map((identifier) => Notifications.dismissNotificationAsync(identifier)),
    );
  } catch {
    // Best-effort tray cleanup; never interrupt schedule reconciliation.
  }
}

export function installUsageNotifications(): () => void {
  let previous = new Map<string, UsageWindow>();
  let dirty = false;
  let running = false;
  let disposed = false;
  let pendingDismissAll = isAppActive();
  const updateSchedules = async () => {
    if (running) return;
    running = true;
    try {
      while (dirty) {
        if (disposed) break;
        dirty = false;
        const dismissAll = pendingDismissAll;
        pendingDismissAll = false;
        const prefs = appAtomRegistry.get(mobilePreferencesAtom);
        if (AsyncResult.isSuccess(prefs)) {
          const reminderHour = notificationEnabled(prefs.value, "resetReminderHour");
          const reminder = notificationEnabled(prefs.value, "resetReminder");
          const due = notificationEnabled(prefs.value, "resetDue");
          const soundId = resolveNotificationSoundId(prefs.value.notificationSound);
          const { ready, windows } = appAtomRegistry.get(usageWindowsAtom);
          const now = Date.now();
          const schedule = windows
            .flatMap((window) =>
              usageResetNotifications(window, now)
                .filter(({ kind }) =>
                  kind === "resetReminderHour"
                    ? reminderHour
                    : kind === "resetReminder"
                      ? reminder
                      : due,
                )
                .map(({ at, kind }) => ({
                  key: window.key,
                  at,
                  kind,
                  title:
                    kind === "resetReminderHour"
                      ? m(msg("Limit resets in 1 hour"))
                      : kind === "resetReminder"
                        ? m(
                            msg("Limit resets in {minutes} minutes", {
                              minutes: LIMIT_RESET_REMINDER_MINUTES,
                            }),
                          )
                        : m(msg("Scheduled limit reset time")),
                  body: usageLabel(window),
                })),
            )
            .sort((a, b) => a.at - b.at)
            .slice(0, 36);
          await reconcileResetNotifications(schedule, {
            ready,
            windowKeys: new Set(windows.map((window) => window.key)),
            reminderHour,
            reminder,
            due,
            soundId,
          });
        }
        if (disposed) break;
        await sweepPresentedUsageNotifications(dismissAll && isAppActive());
      }
    } catch {
      console.warn("Could not update usage reset notifications");
    } finally {
      running = false;
      if (dirty && !disposed) void updateSchedules();
    }
  };
  const scheduleUpdate = () => {
    dirty = true;
    void updateSchedules();
  };
  const unsubscribeWindows = appAtomRegistry.subscribe(
    usageWindowsAtom,
    ({ windows }) => {
      const baseline = previous;
      previous = new Map(windows.map((window) => [window.key, window]));
      scheduleUpdate();
      const prefs = appAtomRegistry.get(mobilePreferencesAtom);
      if (!AsyncResult.isSuccess(prefs)) return;
      const now = Date.now();
      for (const window of windows) {
        const kind = usageThresholdNotification(baseline.get(window.key), window, now);
        if (!kind || !notificationEnabled(prefs.value, kind)) continue;
        void presentLocalNotification(
          {
            title:
              kind === "limitReached"
                ? m(msg("Usage limit reached"))
                : m(msg("Usage limit approaching")),
            body: m(
              msg("{limit} · {percent}% used", {
                limit: usageLabel(window),
                percent: Math.floor(window.usedPercent),
              }),
            ),
            data: USAGE_DATA,
            threadIdentifier: USAGE_THREAD_IDENTIFIER,
          },
          { identifier: usageThresholdNotificationIdentifier(window.key) },
        ).catch(() => console.warn("Could not display usage limit notification"));
      }
    },
    { immediate: true },
  );
  const unsubscribeSettings = appAtomRegistry.subscribe(mobilePreferencesAtom, scheduleUpdate);
  const unsubscribeActive = subscribeAppActive(() => {
    pendingDismissAll = true;
    scheduleUpdate();
  });
  return () => {
    disposed = true;
    unsubscribeWindows();
    unsubscribeSettings();
    unsubscribeActive();
  };
}
