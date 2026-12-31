import { Image, Platform, StyleSheet, View, useWindowDimensions } from "react-native";

import { T3GlassWallpaperView } from "../../native/T3LiquidGlass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AsciiAnimalsWebView } from "./AsciiAnimalsBackdrop";
import { useLiquidGlass } from "./LiquidGlassProvider";
import { useAsciiAnimalsSettings } from "./useAsciiAnimalsSettings";

const IOS_WALLPAPER_DARK_BASE_COLOR = "#0B1122";
const IOS_WALLPAPER_LIGHT_BASE_COLOR = "#E8EEF7";
const IOS_WALLPAPER_DARK_SCRIM = "rgba(8, 12, 22, 0.22)";
const IOS_WALLPAPER_LIGHT_SCRIM = "rgba(244, 247, 252, 0.24)";
const IOS_NAVIGATION_DARK_VEIL = "rgba(6, 10, 20, 0.42)";
const IOS_NAVIGATION_LIGHT_VEIL = "rgba(244, 247, 252, 0.46)";
const IOS_CONTENT_DARK_VEIL = "rgba(6, 10, 20, 0.44)";
const IOS_CONTENT_LIGHT_VEIL = "rgba(244, 247, 252, 0.44)";
const IOS_INSPECTOR_DARK_VEIL = "rgba(6, 10, 20, 0.42)";
const IOS_INSPECTOR_LIGHT_VEIL = "rgba(244, 247, 252, 0.44)";
const IOS_ASCII_AUXILIARY_DARK = "#0A0C11";

export type IosWallpaperBackdropTone = "navigation" | "content" | "inspector" | "screen";

/** Android backdrop selector shared by GlassWallpaperBackdrop and unit tests. */
export function AndroidGlassWallpaperBackdrop() {
  const { themeAppearance } = useAppearancePreferences();
  const { wallpaper } = useLiquidGlass();
  const ascii = useAsciiAnimalsSettings();

  if (ascii.isReady && ascii.settings.enabled) {
    return (
      <>
        <T3GlassWallpaperView
          collapsable={false}
          pointerEvents="none"
          dark={themeAppearance === "dark"}
          wallpaperEnabled={false}
          liveFrameMode
          style={[StyleSheet.absoluteFill, { zIndex: -1 }]}
        />
        <AsciiAnimalsWebView settings={ascii.settings} captureBackdrop />
      </>
    );
  }

  return (
    <T3GlassWallpaperView
      collapsable={false}
      pointerEvents="none"
      dark={themeAppearance === "dark"}
      wallpaperEnabled={wallpaper.enabled}
      imageUri={wallpaper.fileUri}
      style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
    />
  );
}

export function IosGlassWallpaperBackdrop(props?: {
  readonly tone?: IosWallpaperBackdropTone;
  /** Horizontal offset of this split column in window coordinates for continuous wallpaper alignment. */
  readonly backdropOffsetX?: number;
  readonly alignToWindow?: boolean;
  /** Avoid spawning duplicate ASCII Animals WebViews in secondary split columns or hidden tabs. */
  readonly disableAsciiWebView?: boolean;
  /** Keep a mounted WebView paused while covered (e.g. directly below the top card for smooth swipe-back). */
  readonly pauseAsciiWebView?: boolean;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const { wallpaper } = useLiquidGlass();
  const ascii = useAsciiAnimalsSettings();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isDark = themeAppearance === "dark";
  const tone = props?.tone ?? "screen";
  const paneVeil =
    tone === "navigation"
      ? isDark
        ? IOS_NAVIGATION_DARK_VEIL
        : IOS_NAVIGATION_LIGHT_VEIL
      : tone === "content"
        ? isDark
          ? IOS_CONTENT_DARK_VEIL
          : IOS_CONTENT_LIGHT_VEIL
        : tone === "inspector"
          ? isDark
            ? IOS_INSPECTOR_DARK_VEIL
            : IOS_INSPECTOR_LIGHT_VEIL
          : null;

  if (ascii.isReady && ascii.settings.enabled) {
    if (props?.disableAsciiWebView) {
      const asciiPaneVeil =
        tone === "navigation"
          ? IOS_NAVIGATION_DARK_VEIL
          : tone === "content"
            ? IOS_CONTENT_DARK_VEIL
            : tone === "inspector"
              ? IOS_INSPECTOR_DARK_VEIL
              : null;
      return (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              zIndex: 0,
              backgroundColor: IOS_ASCII_AUXILIARY_DARK,
            },
          ]}
        >
          {asciiPaneVeil ? (
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: asciiPaneVeil }]}
            />
          ) : null}
        </View>
      );
    }
    return (
      <AsciiAnimalsWebView
        settings={ascii.settings}
        paused={props?.pauseAsciiWebView}
        backdropOffsetX={props?.backdropOffsetX}
      />
    );
  }

  const offsetX = Math.max(0, Math.min(windowWidth, props?.backdropOffsetX ?? 0));
  const usesWindowAlignedImage =
    (props?.alignToWindow === true || offsetX > 0) && windowWidth > 0 && windowHeight > 0;

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          zIndex: 0,
          overflow: "hidden",
          backgroundColor: isDark ? IOS_WALLPAPER_DARK_BASE_COLOR : IOS_WALLPAPER_LIGHT_BASE_COLOR,
        },
      ]}
    >
      {wallpaper.enabled && wallpaper.fileUri ? (
        <Image
          source={{ uri: wallpaper.fileUri }}
          resizeMode="cover"
          style={
            usesWindowAlignedImage
              ? {
                  position: "absolute",
                  top: 0,
                  left: -offsetX,
                  width: windowWidth,
                  height: windowHeight,
                }
              : StyleSheet.absoluteFill
          }
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: isDark ? IOS_WALLPAPER_DARK_SCRIM : IOS_WALLPAPER_LIGHT_SCRIM },
        ]}
      />
      {paneVeil ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: paneVeil }]}
        />
      ) : null}
    </View>
  );
}

/**
 * Full-screen root daily Unsplash wallpaper + scrim behind frosted surfaces.
 * With ASCII Animals on, unmount the static wallpaper so glass cards stay translucent over it.
 */
export function GlassWallpaperBackdrop() {
  if (Platform.OS === "android") return <AndroidGlassWallpaperBackdrop />;
  return null;
}
