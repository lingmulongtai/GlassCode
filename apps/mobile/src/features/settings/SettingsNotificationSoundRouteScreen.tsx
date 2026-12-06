import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  openAndroidNotificationChannelSettings,
  previewAndroidAlertSound,
  stopAndroidAlertSoundPreview,
  syncAndroidAlertSound,
} from "../agent-awareness/androidNotifications";
import { sendTestNotification } from "../agent-awareness/localNotificationDelivery";
import {
  formatNotificationSoundDuration,
  NOTIFICATION_SOUNDS,
  resolveNotificationSoundId,
  type NotificationSoundCategory,
  type NotificationSoundOption,
} from "../agent-awareness/notificationSounds";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const CATEGORY_SECTIONS: ReadonlyArray<{
  readonly category: NotificationSoundCategory;
  readonly title: string;
}> = [
  { category: "cool", title: msg("Cool", { $context: "notification sound category" }) },
  { category: "cute", title: msg("Cute", { $context: "notification sound category" }) },
  { category: "fun", title: msg("Playful", { $context: "notification sound category" }) },
  { category: "standard", title: msg("Standard", { $context: "notification sound category" }) },
];

export function SettingsNotificationSoundRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const selectedSoundId = AsyncResult.isSuccess(preferencesResult)
    ? resolveNotificationSoundId(preferencesResult.value.notificationSound)
    : "default";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stop native notification sound preview playback when leaving the sound picker
  useEffect(() => () => stopAndroidAlertSoundPreview(), []);

  const defaultOption = NOTIFICATION_SOUNDS.find((option) => option.id === "default");

  const handleSelectSound = (option: NotificationSoundOption) => {
    previewAndroidAlertSound(option.id);
    syncAndroidAlertSound(option.id);
    if (selectedSoundId !== option.id) {
      void savePreferences({ notificationSound: option.id });
    }
  };

  const renderChoice = (option: NotificationSoundOption, index: number) => (
    <ListChoiceRow
      key={option.id}
      label={m(option.label)}
      description={m(option.description)}
      meta={formatNotificationSoundDuration(option.durationMs)}
      selected={preferencesReady && selectedSoundId === option.id}
      separated={index > 0}
      disabled={!preferencesReady}
      onPress={() => handleSelectSound(option)}
    />
  );

  return (
    <SettingsScreen title={gt("Notification sound")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-5 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {defaultOption ? <SettingsSection>{renderChoice(defaultOption, 0)}</SettingsSection> : null}

        {CATEGORY_SECTIONS.map(({ category, title }) => {
          const items = NOTIFICATION_SOUNDS.filter((option) => option.category === category);
          if (items.length === 0) return null;
          return (
            <SettingsSection key={category} title={m(title)}>
              {items.map((option, index) => renderChoice(option, index))}
            </SettingsSection>
          );
        })}

        <SettingsSection title={gt("Test & system")}>
          <SettingsRow
            icon="bell.badge"
            label={gt("Test notification")}
            value={gt("Send a sample notification with the selected sound.")}
            valuePosition="below"
            onPress={() => {
              void sendTestNotification(selectedSoundId)
                .then((delivered) => {
                  if (!delivered) {
                    Dialog.alert(
                      gt("Notifications disabled"),
                      gt("Check the Agent alerts channel in system notification settings."),
                    );
                  }
                })
                .catch(() =>
                  Dialog.alert(
                    gt("Notifications unavailable"),
                    gt("Could not show the test notification."),
                  ),
                );
            }}
          />
          {Platform.OS === "android" ? (
            <SettingsRow
              icon="gearshape"
              label={gt("Android channel settings")}
              value={gt(
                "Adjust vibration, Do Not Disturb, or override the sound in system Settings.",
              )}
              valuePosition="below"
              onPress={() => void openAndroidNotificationChannelSettings(selectedSoundId)}
            />
          ) : null}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}
