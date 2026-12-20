import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { buildUnsplashAttributionUrl } from "../../lib/liquidGlassWallpaper";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useOptionalLiquidGlass } from "./LiquidGlassProvider";

const UNSPLASH_BRAND = "Unsplash";

/**
 * Exact CodexBar-android photographer/Unsplash attribution pill placed at the end of each
 * scrollable page, never fixed above the floating navigation bar.
 */
export function WallpaperAttributionFooter() {
  const { themeAppearance } = useAppearancePreferences();
  const glass = useOptionalLiquidGlass();
  const gt = useGT();
  const [changing, setChanging] = useState(false);
  if ((Platform.OS !== "android" && Platform.OS !== "ios") || !glass) return null;
  const { wallpaper } = glass;
  if (!wallpaper.enabled || !wallpaper.photo || !wallpaper.fileUri) return null;
  const isDark = themeAppearance === "dark";

  const { photo } = wallpaper;
  const openUrl = (url: string) => {
    const referralUrl = buildUnsplashAttributionUrl(url);
    if (referralUrl) {
      void tryOpenExternalUrl(referralUrl);
    }
  };

  return (
    <View className="w-full items-center py-3">
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="wallpaper"
        cornerRadius={999}
        blurRadius={8}
        refraction={0.14}
        tintColor={isDark ? "rgba(28, 30, 42, 0.48)" : "rgba(255, 255, 255, 0.68)"}
        className="flex-row items-center gap-1.5 px-3 py-1"
      >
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
        {/* A photo can wash out the UI, so a new one is one tap away wherever its credit shows. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Change wallpaper`}
          accessibilityState={{ disabled: changing, busy: changing }}
          disabled={changing}
          hitSlop={12}
          className="ml-1"
          style={{ opacity: changing ? 0.4 : 1 }}
          onPress={() => {
            setChanging(true);
            void glass.refreshWallpaper(true).finally(() => setChanging(false));
          }}
        >
          <SymbolView name="arrow.clockwise" size={14} tintColorClassName="accent-foreground" />
        </Pressable>
      </GlassSurface>
    </View>
  );
}
