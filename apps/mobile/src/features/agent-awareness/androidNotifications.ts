import Constants from "expo-constants";
import { requireOptionalNativeModule } from "expo";
import { Linking, Platform } from "react-native";

import { resolveNotificationSoundId, type NotificationSoundId } from "./notificationSounds";

interface AndroidAgentNotifications {
  isPushConfigured?(): boolean;
  configure(deviceId: string, userId: string, scheme: string, ongoingEnabled: boolean): void;
  clear(): void;
  setThreadOnScreen?(path: string | null): void;
  openLiveUpdateSettings?(): boolean;
  showShowcaseActivity?(scheme: string, data: Record<string, string>): void;
  updateLocalMonitor?(
    activeCount: number,
    title: string,
    body: string,
    path: string | null,
    scheme: string,
    dismissLabel: string,
  ): boolean;
  stopLocalMonitor?(): void;
  setNotificationLargeIcon?(tag: string, uri: string, postedSinceMs: number): Promise<boolean>;
  setAlertSound?(soundId: string): string;
  getActiveAlertChannelId?(): string;
  previewAlertSound?(soundId: string): boolean;
  stopAlertSoundPreview?(): void;
  openNotificationChannelSettings?(channelId: string | null): boolean;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<AndroidAgentNotifications>("T3AgentNotifications")
    : null;

export function supportsAndroidAgentNotifications(): boolean {
  return (
    typeof native?.configure === "function" &&
    typeof native?.clear === "function" &&
    (native.isPushConfigured?.() ?? true)
  );
}

function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "t3code";
}

export function configureAndroidAgentNotifications(
  deviceId: string,
  userId: string,
  ongoingEnabled: boolean,
): void {
  native?.configure?.(deviceId, userId, appScheme(), ongoingEnabled);
}

export function showAndroidShowcaseAgentActivity(data: Record<string, string>): boolean {
  if (!native?.showShowcaseActivity) return false;
  native.showShowcaseActivity(appScheme(), data);
  return true;
}

export function clearAndroidAgentNotifications(): void {
  native?.clear?.();
}

export function setAndroidThreadOnScreen(path: string | null): void {
  native?.setThreadOnScreen?.(path);
}

export function supportsAndroidLiveUpdateSettings(): boolean {
  return Platform.OS === "android" && Number(Platform.Version) >= 36;
}

export async function openAndroidLiveUpdateSettings(): Promise<void> {
  if (!native?.openLiveUpdateSettings?.()) {
    await Linking.openSettings();
  }
}

export function updateAndroidLocalBackgroundMonitor(input: {
  readonly activeCount: number;
  readonly title: string;
  readonly body: string;
  readonly path: string | null;
  readonly dismissLabel: string;
}): boolean {
  if (Platform.OS !== "android" || !native?.updateLocalMonitor) return false;
  return native.updateLocalMonitor(
    input.activeCount,
    input.title,
    input.body,
    input.path,
    appScheme(),
    input.dismissLabel,
  );
}

export function stopAndroidLocalBackgroundMonitor(): void {
  if (Platform.OS !== "android") return;
  native?.stopLocalMonitor?.();
}

export async function setAndroidNotificationLargeIcon(
  tag: string,
  uri: string,
  postedSinceMs: number,
): Promise<boolean> {
  return (await native?.setNotificationLargeIcon?.(tag, uri, postedSinceMs)) ?? false;
}

export function supportsAndroidCustomNotificationSounds(): boolean {
  return Platform.OS === "android" && typeof native?.setAlertSound === "function";
}

export function syncAndroidAlertSound(soundId: NotificationSoundId): string | null {
  if (Platform.OS !== "android") return null;
  const resolved = resolveNotificationSoundId(soundId);
  return native?.setAlertSound?.(resolved) ?? null;
}

export function previewAndroidAlertSound(soundId: NotificationSoundId): boolean {
  if (Platform.OS !== "android" || !native?.previewAlertSound) return false;
  return native.previewAlertSound(resolveNotificationSoundId(soundId));
}

export function stopAndroidAlertSoundPreview(): void {
  if (Platform.OS !== "android") return;
  native?.stopAlertSoundPreview?.();
}

export async function openAndroidNotificationChannelSettings(
  soundId?: NotificationSoundId,
): Promise<void> {
  if (Platform.OS !== "android") {
    await Linking.openSettings();
    return;
  }
  const channelId = soundId ? (syncAndroidAlertSound(soundId) ?? null) : null;
  if (!native?.openNotificationChannelSettings?.(channelId)) {
    await Linking.openSettings();
  }
}
