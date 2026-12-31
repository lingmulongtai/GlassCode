import type { ComponentType, Ref } from "react";
import { View, type ViewInstance, type ViewProps } from "react-native";

import type { GlassDeveloperSettings } from "../lib/liquidGlass";
import type {
  AndroidApkInstallLaunchResult,
  ApkDownloadNotificationOptions,
  ApkDownloadProgressEvent,
  ApkInstallStatusEvent,
  DownloadedAndroidApk,
  LiquidGlassCapabilities,
  NativeGlassBackdropScopeProps,
  NativeGlassButtonProps,
  NativeGlassFabProps,
  NativeGlassNavigationBarProps,
  NativeGlassSegmentedControlProps,
  NativeGlassSliderProps,
  NativeGlassSurfaceProps,
  NativeGlassSwitchProps,
  NativeGlassVerticalSegmentedControlProps,
  NativeGlassWallpaperProps,
} from "./T3LiquidGlass.types";

export type {
  AndroidApkInstallLaunchResult,
  AndroidApkInstallStatus,
  ApkDownloadNotificationOptions,
  ApkDownloadProgressEvent,
  ApkInstallStatusEvent,
  DownloadedAndroidApk,
  GlassSurfaceOpenEdges,
  LiquidGlassCapabilities,
  NativeGlassBackdropScopeProps,
  NativeGlassButtonProps,
  NativeGlassFabProps,
  NativeGlassNavigationBarProps,
  NativeGlassSegmentedControlProps,
  NativeGlassSliderProps,
  NativeGlassSurfaceProps,
  NativeGlassSwitchProps,
  NativeGlassVerticalSegmentItem,
  NativeGlassVerticalSegmentedControlProps,
  NativeGlassWallpaperProps,
} from "./T3LiquidGlass.types";

export function nativeArgbColor(_value: string | undefined, fallback = 0): number {
  return fallback;
}

export function getLiquidGlassCapabilities(): LiquidGlassCapabilities {
  return {
    apiLevel: 0,
    supportsRefraction: false,
    supportsBlur: false,
    deviceModel: "Other",
    systemAnimationScale: 1,
  };
}

export function getAndroidSystemAnimationScale(): number {
  return 1;
}

export async function trimNativeGlassMemoryCaches(): Promise<void> {}

export function syncNativeGlassSettings(
  _settings: GlassDeveloperSettings,
  _hapticsEnabled: boolean,
  _clarity?: number,
): void {}

export function syncNativeGlassClarity(_clarity: number): void {}

export function setNativeGlassPagerPosition(_position: number): void {}

export function pulseNativeGlassBackdrop(_durationMs?: number): void {}

export function updateAsciiBackdropFrame(_base64Jpeg: string): void {}

export function clearAsciiBackdropFrame(): void {}

export function triggerGlassSegmentTick(): void {}

export function canRequestAndroidPackageInstalls(): boolean {
  return false;
}

export async function downloadAndroidUpdateApk(_input: {
  readonly url: string;
  readonly fileName: string;
  readonly expectedSize: number;
  readonly expectedSha256: string | null;
  readonly notification?: ApkDownloadNotificationOptions | null;
}): Promise<DownloadedAndroidApk> {
  throw new Error("In-app APK download is only supported on Android.");
}

export async function installAndroidUpdateApk(
  _filePathOrUri: string,
): Promise<AndroidApkInstallLaunchResult> {
  return "unavailable";
}

export function subscribeApkDownloadProgress(
  _listener: (event: ApkDownloadProgressEvent) => void,
): () => void {
  return () => undefined;
}

export function subscribeApkInstallStatus(
  _listener: (event: ApkInstallStatusEvent) => void,
): () => void {
  return () => undefined;
}

export async function openAndroidApkInstaller(
  _fileUri: string,
): Promise<AndroidApkInstallLaunchResult> {
  return "unavailable";
}

function PassthroughView({
  ref,
  style,
  className,
  children,
}: ViewProps & { readonly ref?: Ref<ViewInstance> }) {
  return (
    <View ref={ref} style={style} className={className}>
      {children}
    </View>
  );
}

export const T3GlassWallpaperView =
  PassthroughView as unknown as ComponentType<NativeGlassWallpaperProps>;
export const T3GlassBackdropScopeView =
  PassthroughView as unknown as ComponentType<NativeGlassBackdropScopeProps>;
export const T3GlassSurfaceView =
  PassthroughView as unknown as ComponentType<NativeGlassSurfaceProps>;
export const T3GlassSwitchView =
  PassthroughView as unknown as ComponentType<NativeGlassSwitchProps>;
export const T3GlassSliderView =
  PassthroughView as unknown as ComponentType<NativeGlassSliderProps>;
export function hasNativeVerticalSegmentedControl(): boolean {
  return false;
}

export const T3GlassSegmentedControlView =
  PassthroughView as unknown as ComponentType<NativeGlassSegmentedControlProps>;
export const T3GlassVerticalSegmentedControlView =
  PassthroughView as unknown as ComponentType<NativeGlassVerticalSegmentedControlProps>;
export const T3GlassButtonView =
  PassthroughView as unknown as ComponentType<NativeGlassButtonProps>;
export const T3GlassFabView = PassthroughView as unknown as ComponentType<NativeGlassFabProps>;
export const T3GlassNavigationBarView =
  PassthroughView as unknown as ComponentType<NativeGlassNavigationBarProps>;
