import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import {
  createWidgetPresenceTracker,
  resolveSubscriptionUsageWidgetInstalled,
} from "./subscriptionUsageWidgetGate";

const SUBSCRIPTION_USAGE_WIDGET_NAME = "SubscriptionUsage";

interface AndroidWidgetExpiryNativeModule {
  readonly hasInstalledWidget?: (name: string) => boolean;
}

interface IosNativeControlsWidgetModule {
  readonly hasInstalledWidget?: (kind: string) => Promise<boolean>;
}

async function checkSubscriptionUsageWidgetInstalled(): Promise<boolean> {
  // Load expo lazily so Node/Vitest unit suites importing useSubscriptionUsage do not evaluate Expo's RN setup.
  let requireOptionalNativeModule: (<T = unknown>(moduleName: string) => T | null) | undefined;
  try {
    ({ requireOptionalNativeModule } = await import("expo"));
  } catch {
    return false;
  }
  if (Platform.OS === "android") {
    const t3AndroidWidgets = requireOptionalNativeModule<{
      readonly listPlacedWidgets?: () => Promise<string>;
    }>("T3AndroidWidgets");
    if (typeof t3AndroidWidgets?.listPlacedWidgets === "function") {
      try {
        const raw = await t3AndroidWidgets.listPlacedWidgets();
        const parsed = JSON.parse(raw) as Array<{ readonly kind?: string }>;
        if (Array.isArray(parsed) && parsed.some((entry) => entry.kind === "usage")) {
          return true;
        }
      } catch {
        // Fall through to ExpoWidgets check.
      }
    }
  }
  const hasExpoWidgets = requireOptionalNativeModule("ExpoWidgets") !== null;
  const androidModule =
    Platform.OS === "android"
      ? requireOptionalNativeModule<AndroidWidgetExpiryNativeModule>("T3WidgetExpiry")
      : null;
  const iosModule =
    Platform.OS === "ios"
      ? requireOptionalNativeModule<IosNativeControlsWidgetModule>("T3NativeControls")
      : null;
  const hasAndroidCheck = typeof androidModule?.hasInstalledWidget === "function";
  const hasIosCheck = typeof iosModule?.hasInstalledWidget === "function";
  return resolveSubscriptionUsageWidgetInstalled({
    hasExpoWidgets,
    platform: Platform.OS,
    ...(hasAndroidCheck && androidModule !== null
      ? {
          checkAndroid: () =>
            androidModule.hasInstalledWidget?.(SUBSCRIPTION_USAGE_WIDGET_NAME) ?? true,
        }
      : {}),
    ...(hasIosCheck && iosModule !== null
      ? {
          checkIos: () =>
            iosModule.hasInstalledWidget?.(SUBSCRIPTION_USAGE_WIDGET_NAME) ?? Promise.resolve(true),
        }
      : {}),
  });
}

export const subscriptionUsageWidgetPresence = createWidgetPresenceTracker(
  checkSubscriptionUsageWidgetInstalled,
);

export function useSubscriptionUsageWidgetInstalled(): boolean {
  return useSyncExternalStore(
    subscriptionUsageWidgetPresence.subscribe,
    subscriptionUsageWidgetPresence.getSnapshot,
  );
}
