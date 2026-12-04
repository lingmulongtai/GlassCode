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

  const asciiEnabled = ascii.isReady && ascii.settings.enabled;

  return (
    <T3GlassWallpaperView
      collapsable={false}
      pointerEvents="none"
      dark={themeAppearance === "dark"}
      wallpaperEnabled={wallpaper.enabled}
      imageUri={wallpaper.fileUri}
      liveChildren={asciiEnabled}
      style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
    >
      {asciiEnabled ? <AsciiAnimalsWebView settings={ascii.settings} /> : null}
    </T3GlassWallpaperView>
  );
}

/**
 * Full-screen root daily Unsplash wallpaper + scrim publishing the WALLPAPER RenderNode.
 * With ASCII Animals on, the same view records the live WebView instead so glass keeps refracting it.
 */
export function GlassWallpaperBackdrop() {
  if (Platform.OS !== "android") return null;
  return <AndroidGlassWallpaperBackdrop />;
}
