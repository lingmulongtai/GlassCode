import type { RelayDeviceRegistrationRequest } from "@t3tools/contracts/relay";

import type { Preferences } from "../../persistence/mobile-preferences";
import { supportsAgentAwarenessPush } from "./capabilities";
import { notificationEnabled } from "./notificationPreferences";

// Development builds use sandbox APNs; distribution builds use production APNs.
export function resolveApsEnvironment(appVariant: unknown): "sandbox" | "production" {
  return appVariant === "development" ? "sandbox" : "production";
}

export function makeRelayDeviceRegistrationRequest(
  input: {
    readonly deviceId: string;
    readonly label: string;
    readonly appVersion?: string;
    readonly bundleId?: string;
    readonly apsEnvironment?: "sandbox" | "production";
    readonly pushToken?: string;
    readonly pushToStartToken?: string;
    readonly notificationsEnabled: boolean;
    readonly preferences: Preferences;
  } & (
    | { readonly platform?: "ios"; readonly iosMajorVersion: number }
    | {
        readonly platform: "android";
        readonly androidApiLevel: number;
        readonly notificationPermissionGranted: boolean;
      }
  ),
): RelayDeviceRegistrationRequest {
  const pushAvailable = supportsAgentAwarenessPush();
  const liveActivitiesEnabled =
    pushAvailable &&
    input.preferences.liveActivitiesEnabled !== false &&
    (input.platform !== "android" ||
      (input.notificationPermissionGranted && Boolean(input.pushToken)));
  return {
    deviceId: input.deviceId,
    label: input.label,
    platform: input.platform ?? "ios",
    ...(input.platform === "android"
      ? { androidApiLevel: input.androidApiLevel }
      : { iosMajorVersion: input.iosMajorVersion }),
    appVersion: input.appVersion,
    ...(input.bundleId ? { bundleId: input.bundleId } : {}),
    ...(input.apsEnvironment ? { apsEnvironment: input.apsEnvironment } : {}),
    ...(input.pushToken ? { pushToken: input.pushToken } : {}),
    ...(input.pushToStartToken ? { pushToStartToken: input.pushToStartToken } : {}),
    preferences: {
      liveActivitiesEnabled,
      notificationsEnabled:
        pushAvailable &&
        input.notificationsEnabled &&
        input.preferences.deviceNotificationsEnabled !== false,
      notifyOnApproval: notificationEnabled(input.preferences, "approval"),
      notifyOnInput: notificationEnabled(input.preferences, "input"),
      notifyOnCompletion:
        notificationEnabled(input.preferences, "completion") &&
        input.preferences.notificationsOnlyWhenNeeded !== true,
      notifyOnFailure: notificationEnabled(input.preferences, "failure"),
    },
  };
}
