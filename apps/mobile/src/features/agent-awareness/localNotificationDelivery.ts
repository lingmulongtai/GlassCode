import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { AGENT_ALERTS_CHANNEL, ensureAgentAlertsChannel } from "./notificationPermissions";

export type LocalNotification = Notifications.NotificationContentInput;

export async function presentLocalNotification(content: LocalNotification): Promise<boolean> {
  await ensureAgentAlertsChannel();
  if (!(await Notifications.getPermissionsAsync()).granted) return false;
  if (
    Platform.OS === "android" &&
    (await Notifications.getNotificationChannelAsync(AGENT_ALERTS_CHANNEL))?.importance ===
      Notifications.AndroidImportance.NONE
  ) {
    return false;
  }
  await Notifications.scheduleNotificationAsync({
    content: { ...content, sound: "default" },
    trigger: Platform.OS === "android" ? { channelId: AGENT_ALERTS_CHANNEL } : null,
  });
  return true;
}

export function sendTestNotification(): Promise<boolean> {
  return presentLocalNotification({
    title: m(msg("Test notification")),
    body: m(msg("This device can display GlassCode notifications.")),
  });
}
