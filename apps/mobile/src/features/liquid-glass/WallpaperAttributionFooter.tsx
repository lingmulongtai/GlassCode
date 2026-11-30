import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { buildUnsplashAttributionUrl } from "../../lib/liquidGlassWallpaper";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useOptionalLiquidGlass } from "./LiquidGlassProvider";

const UNSPLASH_BRAND = "Unsplash";

/**
 * Exact CodexBar-android photographer/Unsplash attribution pill placed at the end of each
 * scrollable page, never fixed above the floating navigation bar.
 */
export function WallpaperAttributionFooter() {
  const glass = useOptionalLiquidGlass();
  if (Platform.OS !== "android" || !glass) return null;
  const { wallpaper } = glass;
  if (!wallpaper.enabled || !wallpaper.photo || !wallpaper.fileUri) return null;

  const { photo } = wallpaper;
  const openUrl = (url: string) => {
    const referralUrl = buildUnsplashAttributionUrl(url);
    if (referralUrl) {
      void tryOpenExternalUrl(referralUrl);
    }
  };

  return (
    <View className="w-full items-center py-3">
      <View className="flex-row items-center gap-1.5 rounded-full border border-border bg-grouped-card/90 px-3 py-1">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={photo.photographer}
          onPress={() => openUrl(photo.profileUrl)}
        >
          <Text textRole="micro" className="font-t3-medium text-foreground">
            {photo.photographer}
          </Text>
        </Pressable>
        <Text textRole="micro" className="text-foreground-muted">
          ·
        </Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={UNSPLASH_BRAND}
          onPress={() => openUrl("https://unsplash.com")}
        >
          <Text textRole="micro" className="font-t3-medium text-foreground">
            {UNSPLASH_BRAND}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
