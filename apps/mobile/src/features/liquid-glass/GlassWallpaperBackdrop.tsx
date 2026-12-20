import { Image, Platform, StyleSheet, View } from "react-native";

import { T3GlassWallpaperView } from "../../native/T3LiquidGlass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AsciiAnimalsWebView } from "./AsciiAnimalsBackdrop";
import { useLiquidGlass } from "./LiquidGlassProvider";
import { useAsciiAnimalsSettings } from "./useAsciiAnimalsSettings";

const IOS_WALLPAPER_BASE_COLOR = "#0B1122";
const IOS_WALLPAPER_DARK_SCRIM = "rgba(8, 12, 22, 0.24)";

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

export function IosGlassWallpaperBackdrop() {
  const { wallpaper } = useLiquidGlass();
  const ascii = useAsciiAnimalsSettings();

  if (ascii.isReady && ascii.settings.enabled) {
    return <AsciiAnimalsWebView settings={ascii.settings} />;
  }

  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { zIndex: 0, backgroundColor: IOS_WALLPAPER_BASE_COLOR }]}
    >
      {wallpaper.enabled && wallpaper.fileUri ? (
        <Image
          source={{ uri: wallpaper.fileUri }}
          resizeMode="cover"
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: IOS_WALLPAPER_DARK_SCRIM }]}
      />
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
