import { requireNativeModule, requireNativeView } from "expo";
import type { ComponentType, Ref } from "react";
import { processColor, View, type ViewInstance, type ViewProps } from "react-native";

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

interface T3LiquidGlassNativeModule {
  getCapabilities(): LiquidGlassCapabilities;
  getSystemAnimationScale?(): number;
  trimMemoryCaches?(): Promise<void>;
  setGlassStyle(styleJson: string): Promise<void>;
  setGlassClarity?(clarity: number): Promise<void>;
  setAnimationSpeed(speed: number): Promise<void>;
  setHapticsEnabled(enabled: boolean): Promise<void>;
  setPagerPosition(position: number): void;
  pulseBackdropTransition(durationMs: number): void;
  updateAsciiBackdropFrame?(base64Jpeg: string): void;
  clearAsciiBackdropFrame?(): void;
  triggerSegmentTick(): Promise<boolean>;
  canRequestPackageInstalls(): boolean;
  downloadApk(
    url: string,
    fileName: string,
    expectedSize: number,
    expectedSha256: string | null,
    notificationOptions: Record<string, string> | null,
  ): Promise<DownloadedAndroidApk>;
  installApk(filePathOrUri: string): Promise<AndroidApkInstallLaunchResult>;
  openApkInstaller(fileUri: string): Promise<AndroidApkInstallLaunchResult>;
  addListener(
    event: "onApkDownloadProgress",
    listener: (event: ApkDownloadProgressEvent) => void,
  ): { remove(): void };
  addListener(
    event: "onApkInstallStatus",
    listener: (event: ApkInstallStatusEvent) => void,
  ): { remove(): void };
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

function FallbackNativeView(props: ViewProps & { readonly ref?: Ref<ViewInstance> }) {
  return <View {...props} />;
}

interface ExpoGlobalWithViewConfig {
  readonly expo?: {
    readonly getViewConfig?: (moduleName: string, viewName?: string) => unknown;
  };
}

function hasNativeViewConfig(viewName: string): boolean {
  const getViewConfig = (globalThis as ExpoGlobalWithViewConfig).expo?.getViewConfig;
  if (typeof getViewConfig !== "function") {
    return true;
  }
  try {
    return Boolean(getViewConfig("T3LiquidGlass", viewName));
  } catch {
    return false;
  }
}

function safeRequireNativeView<P extends object>(viewName: string): ComponentType<P> {
  if (!hasNativeViewConfig(viewName)) {
    return FallbackNativeView as unknown as ComponentType<P>;
  }
  try {
    return requireNativeView<P>("T3LiquidGlass", viewName);
  } catch {
    return FallbackNativeView as unknown as ComponentType<P>;
  }
}

export function nativeArgbColor(value: string | undefined, fallback = 0): number {
  if (!value) return fallback;
  const processed = processColor(value);
  return typeof processed === "number" ? processed : fallback;
}

export function getLiquidGlassCapabilities(): LiquidGlassCapabilities {
  const mod = getNativeModule();
  if (!mod) {
    return {
      apiLevel: 0,
      supportsRefraction: false,
      supportsBlur: false,
      deviceModel: "Android",
      systemAnimationScale: 1,
    };
  }
  try {
    return mod.getCapabilities();
  } catch {
    return {
      apiLevel: 0,
      supportsRefraction: false,
      supportsBlur: false,
      deviceModel: "Android",
      systemAnimationScale: 1,
    };
  }
}

export function getAndroidSystemAnimationScale(): number {
  const mod = getNativeModule();
  if (!mod) return 1;
  try {
    const scale =
      typeof mod.getSystemAnimationScale === "function"
        ? mod.getSystemAnimationScale()
        : mod.getCapabilities().systemAnimationScale;
    return typeof scale === "number" && Number.isFinite(scale) && scale >= 0 ? scale : 1;
  } catch {
    return 1;
  }
}

export async function trimNativeGlassMemoryCaches(): Promise<void> {
  const mod = getNativeModule();
  if (!mod || typeof mod.trimMemoryCaches !== "function") return;
  await mod.trimMemoryCaches().catch(() => undefined);
}

export function syncNativeGlassSettings(
  settings: GlassDeveloperSettings,
  hapticsEnabled: boolean,
  clarity?: number,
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
  if (typeof clarity === "number" && Number.isFinite(clarity)) {
    void mod.setGlassClarity?.(clarity)?.catch(() => undefined);
  }
}

export function syncNativeGlassClarity(clarity: number): void {
  const mod = getNativeModule();
  if (!mod || !Number.isFinite(clarity)) return;
  void mod.setGlassClarity?.(clarity)?.catch(() => undefined);
}

let lastSentPagerPosition = Number.NaN;

export function setNativeGlassPagerPosition(position: number): void {
  const isInteger = position >= 0 && Math.abs(position - Math.round(position)) < 0.0001;
  const normalized = isInteger ? Math.round(position) : position;
  if (
    normalized === lastSentPagerPosition ||
    (!isInteger &&
      Number.isFinite(lastSentPagerPosition) &&
      Math.abs(lastSentPagerPosition - normalized) < 0.0005)
  ) {
    return;
  }
  lastSentPagerPosition = normalized;
  const mod = getNativeModule();
  if (!mod) return;
  try {
    mod.setPagerPosition(normalized);
  } catch {
    // Best-effort sync during horizontal swipe animations.
  }
}

export function pulseNativeGlassBackdrop(durationMs = 480): void {
  const mod = getNativeModule();
  if (!mod) return;
  try {
    mod.pulseBackdropTransition(durationMs);
  } catch {
    // Best-effort transition refresh.
  }
}

export function updateAsciiBackdropFrame(base64Jpeg: string): void {
  if (!base64Jpeg) return;
  const mod = getNativeModule();
  if (!mod || typeof mod.updateAsciiBackdropFrame !== "function") return;
  try {
    mod.updateAsciiBackdropFrame(base64Jpeg);
  } catch {
    // Best-effort live ASCII backdrop sync.
  }
}

export function clearAsciiBackdropFrame(): void {
  const mod = getNativeModule();
  if (!mod || typeof mod.clearAsciiBackdropFrame !== "function") return;
  try {
    mod.clearAsciiBackdropFrame();
  } catch {
    // Best-effort cleanup.
  }
}

export function triggerGlassSegmentTick(): void {
  const mod = getNativeModule();
  if (!mod) return;
  void mod.triggerSegmentTick().catch(() => undefined);
}

export function canRequestAndroidPackageInstalls(): boolean {
  const mod = getNativeModule();
  if (!mod) return false;
  try {
    return mod.canRequestPackageInstalls();
  } catch {
    return false;
  }
}

function serializeNotificationOptions(
  notification: ApkDownloadNotificationOptions | null | undefined,
): Record<string, string> | null {
  if (!notification) return null;
  const serialized: Record<string, string> = {};
  if (notification.version) serialized.version = notification.version;
  if (notification.channelName) serialized.channelName = notification.channelName;
  if (notification.progressTitleTemplate) {
    serialized.progressTitleTemplate = notification.progressTitleTemplate;
  }
  if (notification.readyTitle) serialized.readyTitle = notification.readyTitle;
  if (notification.readyBody) serialized.readyBody = notification.readyBody;
  return Object.keys(serialized).length > 0 ? serialized : null;
}

export async function downloadAndroidUpdateApk(input: {
  readonly url: string;
  readonly fileName: string;
  readonly expectedSize: number;
  readonly expectedSha256: string | null;
  readonly notification?: ApkDownloadNotificationOptions | null;
}): Promise<DownloadedAndroidApk> {
  const mod = getNativeModule();
  if (!mod) {
    throw new Error("T3LiquidGlass native updater module is unavailable.");
  }
  return mod.downloadApk(
    input.url,
    input.fileName,
    input.expectedSize,
    input.expectedSha256,
    serializeNotificationOptions(input.notification),
  );
}

export async function installAndroidUpdateApk(
  filePathOrUri: string,
): Promise<AndroidApkInstallLaunchResult> {
  const mod = getNativeModule();
  if (!mod) return "unavailable";
  return mod.installApk(filePathOrUri);
}

export function subscribeApkDownloadProgress(
  listener: (event: ApkDownloadProgressEvent) => void,
): () => void {
  const mod = getNativeModule();
  if (!mod) return () => undefined;
  const sub = mod.addListener("onApkDownloadProgress", listener);
  return () => sub.remove();
}

export function subscribeApkInstallStatus(
  listener: (event: ApkInstallStatusEvent) => void,
): () => void {
  const mod = getNativeModule();
  if (!mod) return () => undefined;
  const sub = mod.addListener("onApkInstallStatus", listener);
  return () => sub.remove();
}

export async function openAndroidApkInstaller(
  fileUri: string,
): Promise<AndroidApkInstallLaunchResult> {
  return installAndroidUpdateApk(fileUri);
}

export const T3GlassWallpaperView =
  safeRequireNativeView<NativeGlassWallpaperProps>("T3GlassWallpaperView");

export const T3GlassBackdropScopeView = safeRequireNativeView<NativeGlassBackdropScopeProps>(
  "T3GlassBackdropScopeView",
);

export const T3GlassSurfaceView =
  safeRequireNativeView<NativeGlassSurfaceProps>("T3GlassSurfaceView");

export const T3GlassSwitchView = safeRequireNativeView<NativeGlassSwitchProps>("T3GlassSwitchView");

export const T3GlassSliderView = safeRequireNativeView<NativeGlassSliderProps>("T3GlassSliderView");

export function hasNativeVerticalSegmentedControl(): boolean {
  return hasNativeViewConfig("T3GlassVerticalSegmentedControlView");
}

export const T3GlassSegmentedControlView = safeRequireNativeView<NativeGlassSegmentedControlProps>(
  "T3GlassSegmentedControlView",
);

export const T3GlassVerticalSegmentedControlView =
  safeRequireNativeView<NativeGlassVerticalSegmentedControlProps>(
    "T3GlassVerticalSegmentedControlView",
  );

export const T3GlassButtonView = safeRequireNativeView<NativeGlassButtonProps>("T3GlassButtonView");

export const T3GlassFabView = safeRequireNativeView<NativeGlassFabProps>("T3GlassFabView");

export const T3GlassNavigationBarView = safeRequireNativeView<NativeGlassNavigationBarProps>(
  "T3GlassNavigationBarView",
);
