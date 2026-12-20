import * as Notifications from "expo-notifications";
import * as Effect from "effect/Effect";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { Platform } from "react-native";
import { getMessages, msg } from "gt-react-native";

import { markedTextEnglish, type MarkedText } from "@t3tools/client-runtime/errors";
import { loadPreferences } from "../../persistence/imperative";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { syncAndroidAlertSound } from "./androidNotifications";
import {
  findNotificationSound,
  notificationChannelIdForSound,
  notificationSoundAssetForSound,
  resolveNotificationSoundId,
  type NotificationSoundId,
} from "./notificationSounds";

export const AGENT_ALERTS_CHANNEL = "agent-alerts";

async function resolveStoredNotificationSoundId(): Promise<NotificationSoundId | null> {
  const current = appAtomRegistry.get(mobilePreferencesAtom);
  if (AsyncResult.isSuccess(current) && !current.waiting) {
    return resolveNotificationSoundId(current.value.notificationSound);
  }
  try {
    const loaded = await loadPreferences();
    return resolveNotificationSoundId(loaded.notificationSound);
  } catch {
    return null;
  }
}

export async function ensureAgentAlertsChannel(soundId?: NotificationSoundId): Promise<string> {
  if (Platform.OS !== "android") return AGENT_ALERTS_CHANNEL;
  const resolvedFromPrefs = soundId === undefined ? await resolveStoredNotificationSoundId() : null;
  const effectiveSoundId =
    soundId !== undefined ? resolveNotificationSoundId(soundId) : (resolvedFromPrefs ?? "default");
  const m = await getMessages();
  const channelId = notificationChannelIdForSound(effectiveSoundId);
  const soundAsset = notificationSoundAssetForSound(effectiveSoundId);
  const option = findNotificationSound(effectiveSoundId);
  const channelName =
    effectiveSoundId === "default"
      ? m(msg("Agent alerts"))
      : m(msg`Agent alerts (${{ sound: m(option.label) }})`);
  if (soundId !== undefined || resolvedFromPrefs !== null) {
    syncAndroidAlertSound(effectiveSoundId);
  }
  await Notifications.setNotificationChannelAsync(channelId, {
    name: channelName,
    importance: Notifications.AndroidImportance.HIGH,
    sound: soundAsset,
  });
  return channelId;
}

export type NotificationPermissionResult =
  | { readonly type: "unsupported" }
  | { readonly type: "granted" }
  | { readonly type: "denied"; readonly canAskAgain: boolean };

export class NotificationPermissionReadError extends Schema.TaggedError<NotificationPermissionReadError>()(
  "NotificationPermissionReadError",
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Failed to read notification permissions.")];
  }
}

export class NotificationPermissionRequestError extends Schema.TaggedError<NotificationPermissionRequestError>()(
  "NotificationPermissionRequestError",
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Failed to request notification permissions.")];
  }
}

export const requestAgentNotificationPermission: Effect.Effect<
  NotificationPermissionResult,
  NotificationPermissionReadError | NotificationPermissionRequestError
> = Effect.gen(function* () {
  if (Platform.OS !== "ios" && Platform.OS !== "android") {
    return { type: "unsupported" };
  }

  yield* Effect.tryPromise({
    try: () => ensureAgentAlertsChannel(),
    catch: (cause) => new NotificationPermissionRequestError({ cause }),
  });

  const existing = yield* Effect.tryPromise({
    try: () => Notifications.getPermissionsAsync(),
    catch: (cause) => new NotificationPermissionReadError({ cause }),
  });
  if (existing.granted) {
    return { type: "granted" };
  }

  if (!existing.canAskAgain) {
    return { type: "denied", canAskAgain: false };
  }

  const requested = yield* Effect.tryPromise({
    try: () =>
      Notifications.requestPermissionsAsync({
        ios: {
          allowAlert: true,
          allowBadge: true,
          allowSound: true,
        },
      }),
    catch: (cause) => new NotificationPermissionRequestError({ cause }),
  });
  return requested.granted
    ? { type: "granted" }
    : { type: "denied", canAskAgain: requested.canAskAgain };
});
