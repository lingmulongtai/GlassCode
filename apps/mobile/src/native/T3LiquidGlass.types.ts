import type { Ref } from "react";
import type { NativeSyntheticEvent, ViewInstance, ViewProps } from "react-native";

import type { GlassSurfaceGroup } from "../lib/liquidGlass";

export interface LiquidGlassCapabilities {
  readonly apiLevel: number;
  readonly supportsRefraction: boolean;
  readonly supportsBlur: boolean;
  readonly deviceModel: string;
  readonly systemAnimationScale?: number;
}

export interface ApkDownloadProgressEvent {
  readonly bytesWritten: number;
  readonly totalBytes: number;
  readonly progress: number;
}

export interface ApkDownloadNotificationOptions {
  readonly version?: string;
  readonly channelName?: string;
  readonly progressTitleTemplate?: string;
  readonly readyTitle?: string;
  readonly readyBody?: string;
}

export interface DownloadedAndroidApk {
  readonly filePath: string;
  readonly fileUri: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly cached: boolean;
}

export type AndroidApkInstallLaunchResult =
  | "installing"
  | "launched"
  | "needs-permission"
  | "unavailable";

export type AndroidApkInstallStatus = "pending-user-action" | "installed" | "cancelled" | "failed";

export interface ApkInstallStatusEvent {
  readonly status: AndroidApkInstallStatus;
  readonly message?: string | null;
}

export interface NativeGlassWallpaperProps extends ViewProps {
  readonly dark: boolean;
  readonly wallpaperEnabled: boolean;
  readonly imageUri?: string | null;
  readonly liveFrameMode?: boolean;
}

export interface NativeGlassBackdropScopeProps extends ViewProps {
  readonly active?: boolean;
  readonly veilColor?: number;
}

export interface GlassSurfaceOpenEdges {
  readonly left?: boolean;
  readonly right?: boolean;
}

export interface NativeGlassSurfaceProps extends ViewProps {
  readonly ref?: Ref<ViewInstance>;
  readonly tuningGroup?: GlassSurfaceGroup;
  readonly backdropChannel?: "beneath" | "wallpaper" | "content" | "none";
  readonly nested?: boolean;
  readonly dark?: boolean;
  readonly glassMaterial?: "regular" | "clear";
  readonly sampleSiblingScopes?: boolean;
  readonly headerScrim?: boolean;
  readonly allowAsymmetricCorners?: boolean;
  readonly followStyleBorderRadius?: boolean;
  readonly openEdges?: GlassSurfaceOpenEdges;
  readonly cornerRadius?: number;
  readonly topLeftRadius?: number;
  readonly topRightRadius?: number;
  readonly bottomRightRadius?: number;
  readonly bottomLeftRadius?: number;
  readonly tintColor?: number;
  readonly fallbackColor?: number;
  readonly rimColor?: number;
  readonly blurRadius?: number;
  readonly refraction?: number;
  readonly dispersion?: number;
  readonly bendReachScale?: number;
  readonly shaderRimShine?: number;
  readonly saturation?: number;
}

export interface NativeGlassSwitchProps extends ViewProps {
  readonly value: boolean;
  readonly enabled?: boolean;
  readonly dark: boolean;
  readonly onValueChange?: (event: NativeSyntheticEvent<{ readonly value: boolean }>) => void;
}

export interface NativeGlassSliderProps extends ViewProps {
  readonly value: number;
  readonly minValue: number;
  readonly maxValue: number;
  readonly steps?: number;
  readonly enabled?: boolean;
  readonly dark: boolean;
  readonly onValueChange?: (event: NativeSyntheticEvent<{ readonly value: number }>) => void;
  readonly onValueChangeFinished?: (
    event: NativeSyntheticEvent<{ readonly value: number }>,
  ) => void;
}

export interface NativeGlassSegmentedControlProps extends ViewProps {
  readonly labels: readonly string[];
  readonly icons?: readonly string[];
  readonly selectedIndex: number;
  readonly dark: boolean;
  readonly nested?: boolean;
  readonly accentColor?: number;
  readonly onSegmentSelect?: (event: NativeSyntheticEvent<{ readonly index: number }>) => void;
}

export interface NativeGlassVerticalSegmentItem {
  readonly label: string;
  readonly subtitle?: string | null;
  readonly badge?: string | null;
  readonly icon?: string | null;
}

export interface NativeGlassVerticalSegmentedControlProps extends ViewProps {
  readonly items: readonly NativeGlassVerticalSegmentItem[];
  readonly selectedIndex: number;
  readonly dark: boolean;
  readonly accentColor?: number;
  readonly rowHeightDp?: number;
  readonly onSegmentSelect?: (event: NativeSyntheticEvent<{ readonly index: number }>) => void;
}

export interface NativeGlassButtonProps extends ViewProps {
  readonly label: string;
  readonly tone?: string;
  readonly enabled?: boolean;
  readonly loading?: boolean;
  readonly dark: boolean;
  readonly fullWidth?: boolean;
  readonly containerColor?: number;
  readonly contentColor?: number;
  readonly onPress?: () => void;
}

export interface NativeGlassFabProps extends ViewProps {
  readonly label: string;
  readonly expanded?: boolean;
  readonly dark: boolean;
  readonly accentColor?: number;
  readonly contentColor?: number;
  readonly onPress?: () => void;
}

export interface NativeGlassNavigationBarProps extends ViewProps {
  readonly rail: boolean;
  readonly tabs: readonly string[];
  readonly tabTitles: Readonly<Record<string, string>>;
  readonly expandedTabTitles: Readonly<Record<string, string>>;
  readonly newThreadTitle: string;
  readonly selectedTab: string;
  readonly dark: boolean;
  readonly textScale: number;
  readonly newEnabled: boolean;
  readonly safeAreaTop: number;
  readonly safeAreaBottom: number;
  readonly headerHeight: number;
  readonly pagerPosition: number;
  readonly useLivePager?: boolean;
  readonly actionColor: number;
  readonly actionContentColor: number;
  readonly visible?: boolean;
  readonly onTabSelected?: (event: NativeSyntheticEvent<{ readonly tab: string }>) => void;
  readonly onNewThread?: () => void;
  readonly onOverlayChange?: (event: NativeSyntheticEvent<{ readonly overlay: boolean }>) => void;
}
