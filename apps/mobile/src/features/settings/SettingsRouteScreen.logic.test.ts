import { describe, expect, it } from "vite-plus/test";
import {
  resolveDeviceNotificationsSwitchValue,
  shouldAlertIncompleteNotificationRegistration,
} from "./SettingsRouteScreen.logic";

describe("SettingsNotifications logic", () => {
  it("does not raise an incomplete registration alert when device registration succeeded without FCM push token", () => {
    expect(
      shouldAlertIncompleteNotificationRegistration({
        isSignedIn: true,
        registrationStatus: "registered",
      }),
    ).toBe(false);
    expect(
      shouldAlertIncompleteNotificationRegistration({
        isSignedIn: true,
        registrationStatus: "pending",
      }),
    ).toBe(false);
    expect(
      shouldAlertIncompleteNotificationRegistration({
        isSignedIn: true,
        registrationStatus: "failed",
      }),
    ).toBe(true);
    expect(
      shouldAlertIncompleteNotificationRegistration({
        isSignedIn: true,
        registrationStatus: "unknown",
      }),
    ).toBe(true);
  });

  it("tracks Device Notifications switch from OS permission and local preference without requiring cloud push", () => {
    expect(
      resolveDeviceNotificationsSwitchValue({
        agentAwarenessPushAvailable: false,
        isSignedIn: false,
        notificationStatus: "enabled",
        deviceNotificationsEnabled: true,
        notificationsReady: false,
        deviceRegistered: false,
      }),
    ).toBe(true);
    expect(
      resolveDeviceNotificationsSwitchValue({
        notificationStatus: "enabled",
        deviceNotificationsEnabled: false,
      }),
    ).toBe(false);
    expect(
      resolveDeviceNotificationsSwitchValue({
        notificationStatus: "disabled",
        deviceNotificationsEnabled: true,
      }),
    ).toBe(false);
  });
});
