import { requireNativeModule, requireNativeView } from "expo";
import { processColor } from "react-native";

import type { GlassDeveloperSettings } from "../lib/liquidGlass";
import type {
  LiquidGlassCapabilities,
  NativeGlassBackdropScopeProps,
  NativeGlassButtonProps,
  NativeGlassFabProps,
  NativeGlassNavigationBarProps,
  NativeGlassSegmentedControlProps,
  NativeGlassSliderProps,
  NativeGlassSurfaceProps,
  NativeGlassSwitchProps,
  NativeGlassWallpaperProps,
} from "./T3LiquidGlass.types";

export type {
  LiquidGlassCapabilities,
  NativeGlassBackdropScopeProps,
  NativeGlassButtonProps,
  NativeGlassFabProps,
  NativeGlassNavigationBarProps,
  NativeGlassSegmentedControlProps,
  NativeGlassSliderProps,
  NativeGlassSurfaceProps,
  NativeGlassSwitchProps,
  NativeGlassWallpaperProps,
} from "./T3LiquidGlass.types";

interface T3LiquidGlassNativeModule {
  getCapabilities(): LiquidGlassCapabilities;
  setGlassStyle(styleJson: string): Promise<void>;
  setAnimationSpeed(speed: number): Promise<void>;
  setHapticsEnabled(enabled: boolean): Promise<void>;
  triggerSegmentTick(): Promise<boolean>;
  openApkInstaller(fileUri: string): Promise<"launched" | "needs-permission">;
}

let cachedModule: T3LiquidGlassNativeModule | null | undefined;

function getNativeModule(): T3LiquidGlassNativeModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    cachedModule = requireNativeModule<T3LiquidGlassNativeModule>("T3LiquidGlass");
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

export function nativeArgbColor(value: string | undefined, fallback = 0): number {
  if (!value) return fallback;
  const processed = processColor(value);
  return typeof processed === "number" ? processed : fallback;
}

export function getLiquidGlassCapabilities(): LiquidGlassCapabilities {
  const mod = getNativeModule();
  if (!mod) {
    return { apiLevel: 0, supportsRefraction: false, supportsBlur: false, deviceModel: "Android" };
  }
  return mod.getCapabilities();
}

export function syncNativeGlassSettings(
  settings: GlassDeveloperSettings,
  hapticsEnabled: boolean,
): void {
  const mod = getNativeModule();
  if (!mod) return;
  const stylePayload = JSON.stringify({
    containers: settings.containers,
    header: settings.header,
    navigation: settings.navigation,
    controls: settings.controls,
  });
  void mod.setGlassStyle(stylePayload).catch(() => undefined);
  void mod.setAnimationSpeed(settings.animationSpeed).catch(() => undefined);
  void mod.setHapticsEnabled(hapticsEnabled).catch(() => undefined);
}

export function triggerGlassSegmentTick(): void {
  const mod = getNativeModule();
  if (!mod) return;
  void mod.triggerSegmentTick().catch(() => undefined);
}

export async function openAndroidApkInstaller(
  fileUri: string,
): Promise<"launched" | "needs-permission" | "unavailable"> {
  const mod = getNativeModule();
  if (!mod) return "unavailable";
  return mod.openApkInstaller(fileUri);
}

export const T3GlassWallpaperView = requireNativeView<NativeGlassWallpaperProps>(
  "T3LiquidGlass",
  "T3GlassWallpaperView",
);

export const T3GlassBackdropScopeView = requireNativeView<NativeGlassBackdropScopeProps>(
  "T3LiquidGlass",
  "T3GlassBackdropScopeView",
);

export const T3GlassSurfaceView = requireNativeView<NativeGlassSurfaceProps>(
  "T3LiquidGlass",
  "T3GlassSurfaceView",
);

export const T3GlassSwitchView = requireNativeView<NativeGlassSwitchProps>(
  "T3LiquidGlass",
  "T3GlassSwitchView",
);

export const T3GlassSliderView = requireNativeView<NativeGlassSliderProps>(
  "T3LiquidGlass",
  "T3GlassSliderView",
);

export const T3GlassSegmentedControlView = requireNativeView<NativeGlassSegmentedControlProps>(
  "T3LiquidGlass",
  "T3GlassSegmentedControlView",
);

export const T3GlassButtonView = requireNativeView<NativeGlassButtonProps>(
  "T3LiquidGlass",
  "T3GlassButtonView",
);

export const T3GlassFabView = requireNativeView<NativeGlassFabProps>(
  "T3LiquidGlass",
  "T3GlassFabView",
);

export const T3GlassNavigationBarView = requireNativeView<NativeGlassNavigationBarProps>(
  "T3LiquidGlass",
  "T3GlassNavigationBarView",
);
