import { Platform, StyleSheet } from "react-native";

import { T3GlassWallpaperView } from "../../native/T3LiquidGlass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AsciiAnimalsBackdrop } from "./AsciiAnimalsBackdrop";
import { useLiquidGlass } from "./LiquidGlassProvider";
import { useAsciiAnimalsSettings } from "./useAsciiAnimalsSettings";

/**
 * Full-screen root daily Unsplash wallpaper + scrim publishing the WALLPAPER RenderNode.
 * With ASCII Animals on, the scene covers it and glass samples only the photo-free gradient.
 */
export function GlassWallpaperBackdrop() {
  const { themeAppearance } = useAppearancePreferences();
  const { wallpaper } = useLiquidGlass();
  const ascii = useAsciiAnimalsSettings();
  if (Platform.OS !== "android") return null;

  return (
    <>
      <T3GlassWallpaperView
        collapsable={false}
        pointerEvents="none"
        dark={themeAppearance === "dark"}
        wallpaperEnabled={wallpaper.enabled && !ascii.settings.enabled}
        imageUri={wallpaper.fileUri}
        style={[StyleSheet.absoluteFill, { zIndex: 0 }]}
      />
      <AsciiAnimalsBackdrop />
    </>
  );
}
