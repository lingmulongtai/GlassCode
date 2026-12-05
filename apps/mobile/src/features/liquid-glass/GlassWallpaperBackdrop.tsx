import { Platform, StyleSheet } from "react-native";

import { T3GlassWallpaperView } from "../../native/T3LiquidGlass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AsciiAnimalsWebView } from "./AsciiAnimalsBackdrop";
import { useLiquidGlass } from "./LiquidGlassProvider";
import { useAsciiAnimalsSettings } from "./useAsciiAnimalsSettings";

/** Android backdrop selector shared by GlassWallpaperBackdrop and unit tests. */
export function AndroidGlassWallpaperBackdrop() {
  const { themeAppearance } = useAppearancePreferences();
  const { wallpaper } = useLiquidGlass();
  const ascii = useAsciiAnimalsSettings();

  if (ascii.isReady && ascii.settings.enabled) {
    return <AsciiAnimalsWebView settings={ascii.settings} />;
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

/**
 * Full-screen root daily Unsplash wallpaper + scrim publishing the WALLPAPER RenderNode.
 * With ASCII Animals on, unmount the static wallpaper so glass cards stay translucent over it.
 * Never publish the WebView into the glass backdrop: lenses would draw its functor inside
 * offscreen blur layers, which aborts Chromium's Vulkan draw on the RenderThread.
 */
export function GlassWallpaperBackdrop() {
  if (Platform.OS !== "android") return null;
  return <AndroidGlassWallpaperBackdrop />;
}
