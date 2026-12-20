import * as Expo from "expo";
import { Platform } from "react-native";

import {
  createHomeWidgetNativeBridge,
  type T3AndroidHomeWidgetsNativeModule,
} from "./homeWidgetsModel";

export * from "./homeWidgetsModel";

let cachedNativeModule: T3AndroidHomeWidgetsNativeModule | null | undefined;
let nativeModuleOverride: T3AndroidHomeWidgetsNativeModule | null | undefined;

export function setNativeHomeWidgetsModuleForTests(
  module: T3AndroidHomeWidgetsNativeModule | null | undefined,
): void {
  nativeModuleOverride = module;
  cachedNativeModule = undefined;
}

function getNativeHomeWidgetsModule(): T3AndroidHomeWidgetsNativeModule | null {
  if (nativeModuleOverride !== undefined) return nativeModuleOverride;
  if (Platform.OS !== "android") return null;
  if (cachedNativeModule !== undefined) return cachedNativeModule;
  try {
    const resolver = (
      Expo as {
        readonly requireOptionalNativeModule?: <T = unknown>(moduleName: string) => T | null;
      }
    ).requireOptionalNativeModule;
    cachedNativeModule =
      typeof resolver === "function"
        ? resolver<T3AndroidHomeWidgetsNativeModule>("T3AndroidWidgets")
        : null;
  } catch {
    cachedNativeModule = null;
  }
  return cachedNativeModule;
}

const nativeBridge = createHomeWidgetNativeBridge(getNativeHomeWidgetsModule);

export const {
  syncNativeHomeWidgets,
  requestPinNativeHomeWidget,
  readNativeHomeWidgetEdits,
  removeNativeHomeWidgetEdits,
  consumeNativeHomeWidgetEdits,
  getPinnedNativeHomeWidgetKeys,
  canPinNativeHomeWidgets,
  consumePendingNativeHomeWidgetActions,
  subscribeNativeHomeWidgetActions,
} = nativeBridge;
