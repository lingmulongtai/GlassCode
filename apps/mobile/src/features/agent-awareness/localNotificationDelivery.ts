import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { ensureAgentAlertsChannel } from "./notificationPermissions";
import {
  notificationSoundAssetForSound,
  resolveNotificationSoundId,
  type NotificationSoundId,
} from "./notificationSounds";

export type LocalNotification = Notifications.NotificationContentInput;

function activeNotificationSoundId(overrideSoundId?: NotificationSoundId): NotificationSoundId {
  if (overrideSoundId) return resolveNotificationSoundId(overrideSoundId);
  const prefs = appAtomRegistry.get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(prefs)
    ? resolveNotificationSoundId(prefs.value.notificationSound)
    : "default";
}

export async function presentLocalNotification(
  content: LocalNotification,
  options?: {
    readonly soundId?: NotificationSoundId;
    readonly identifier?: string;
  },
): Promise<boolean> {
  const soundId = activeNotificationSoundId(options?.soundId);
  const channelId = await ensureAgentAlertsChannel(soundId);
  if (!(await Notifications.getPermissionsAsync()).granted) return false;
  if (
    Platform.OS === "android" &&
    (await Notifications.getNotificationChannelAsync(channelId))?.importance ===
      Notifications.AndroidImportance.NONE
  ) {
    return false;
  }
  await Notifications.scheduleNotificationAsync({
    ...(options?.identifier ? { identifier: options.identifier } : {}),
    content: { ...content, sound: notificationSoundAssetForSound(soundId) },
    trigger: Platform.OS === "android" ? { channelId } : null,
  });
  return true;
}

export function sendTestNotification(soundId?: NotificationSoundId): Promise<boolean> {
  return presentLocalNotification(
    {
      title: m(msg("Test notification")),
      body: m(msg("This device can display trine notifications.")),
    },
    soundId ? { soundId } : undefined,
  );
}
