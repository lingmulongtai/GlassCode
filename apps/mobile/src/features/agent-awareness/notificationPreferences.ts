import * as Schema from "effect/Schema";

const optionalSwitch = Schema.optionalKey(Schema.Boolean);
export const NotificationKinds = Schema.Struct({
  completion: optionalSwitch,
  failure: optionalSwitch,
  approval: optionalSwitch,
  input: optionalSwitch,
  limitNear: optionalSwitch,
  limitReached: optionalSwitch,
  resetReminderHour: optionalSwitch,
  resetReminder: optionalSwitch,
  resetDue: optionalSwitch,
});
export type NotificationKinds = typeof NotificationKinds.Type;
export type NotificationKind = keyof NotificationKinds;
export const isNotificationKinds = Schema.is(NotificationKinds);

export function notificationEnabled(
  preferences: {
    readonly deviceNotificationsEnabled?: boolean;
    readonly notificationsOnlyWhenNeeded?: boolean;
    readonly notificationKinds?: NotificationKinds;
  },
  kind: NotificationKind,
): boolean {
  if (kind === "completion" && preferences.notificationsOnlyWhenNeeded === true) {
    return false;
  }
  return (
    preferences.deviceNotificationsEnabled !== false &&
    preferences.notificationKinds?.[kind] !== false
  );
}

export function backgroundMonitorEnabled(preferences: {
  readonly deviceNotificationsEnabled?: boolean;
  readonly backgroundNotificationMonitorEnabled?: boolean;
}): boolean {
  return (
    preferences.deviceNotificationsEnabled !== false &&
    preferences.backgroundNotificationMonitorEnabled !== false
  );
}
