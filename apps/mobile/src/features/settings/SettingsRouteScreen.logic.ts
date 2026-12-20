import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { AgentAwarenessRegistrationStatus } from "../agent-awareness/remoteRegistration";

export function resolveAgentAwarenessPlatformPresentation(
  platform: string,
  resolve: MessageResolver = mSource,
): {
  readonly supported: boolean;
  readonly subtitle: string | undefined;
} {
  return platform === "ios" || platform === "android"
    ? { supported: true, subtitle: undefined }
    : { supported: false, subtitle: resolve(msg`Unavailable on this platform`) };
}

export function shouldAlertIncompleteNotificationRegistration(input: {
  readonly isSignedIn: boolean | undefined;
  readonly registrationStatus: AgentAwarenessRegistrationStatus;
}): boolean {
  return (
    input.registrationStatus === "failed" ||
    (Boolean(input.isSignedIn) &&
      input.registrationStatus !== "registered" &&
      input.registrationStatus !== "pending")
  );
}

export function resolveDeviceNotificationsSwitchValue(input: {
  readonly deviceNotificationsEnabled?: boolean;
  readonly notificationStatus: "checking" | "enabled" | "disabled" | "unsupported";
  readonly agentAwarenessPushAvailable?: boolean;
  readonly isSignedIn?: boolean | undefined;
  readonly notificationsReady?: boolean;
  readonly deviceRegistered?: boolean;
}): boolean {
  return input.notificationStatus === "enabled" && input.deviceNotificationsEnabled !== false;
}
