import { Platform, StyleSheet } from "react-native";

import { T3GlassWallpaperView } from "../../native/T3LiquidGlass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useLiquidGlass } from "./LiquidGlassProvider";

/** Full-screen root daily Unsplash wallpaper + scrim publishing the WALLPAPER RenderNode. */
export function GlassWallpaperBackdrop() {
  const { themeAppearance } = useAppearancePreferences();
  const { wallpaper } = useLiquidGlass();
  if (Platform.OS !== "android") return null;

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
