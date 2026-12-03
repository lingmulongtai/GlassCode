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

  it("keeps Device Notifications switch enabled when permission is granted and device registration is registered", () => {
    expect(
      resolveDeviceNotificationsSwitchValue({
        agentAwarenessPushAvailable: true,
        isSignedIn: true,
        notificationStatus: "enabled",
        notificationsReady: false,
        deviceRegistered: true,
      }),
    ).toBe(true);
    expect(
      resolveDeviceNotificationsSwitchValue({
        agentAwarenessPushAvailable: true,
        isSignedIn: true,
        notificationStatus: "enabled",
        notificationsReady: false,
        deviceRegistered: false,
      }),
    ).toBe(false);
    expect(
      resolveDeviceNotificationsSwitchValue({
        agentAwarenessPushAvailable: true,
        isSignedIn: true,
        notificationStatus: "disabled",
        notificationsReady: true,
        deviceRegistered: true,
      }),
    ).toBe(false);
  });
});
