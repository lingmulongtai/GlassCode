import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { AgentAwarenessRegistrationStatus } from "../agent-awareness/remoteRegistration";

export function resolveAgentAwarenessPlatformPresentation(
  platform: string,
  resolve: MessageResolver = m,
): {
  readonly supported: boolean;
  readonly subtitle: string | undefined;
} {
  return platform === "ios" || platform === "android"
    ? { supported: true, subtitle: undefined }
    : { supported: false, subtitle: resolve(msg("Unavailable on this platform")) };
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
  readonly agentAwarenessPushAvailable: boolean;
  readonly isSignedIn: boolean | undefined;
  readonly notificationStatus: "checking" | "enabled" | "disabled" | "unsupported";
  readonly notificationsReady: boolean;
  readonly deviceRegistered: boolean;
}): boolean {
  return (
    input.agentAwarenessPushAvailable &&
    Boolean(input.isSignedIn) &&
    input.notificationStatus === "enabled" &&
    (input.notificationsReady || input.deviceRegistered)
  );
}
