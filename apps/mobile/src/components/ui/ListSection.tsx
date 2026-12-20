import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { AppText as Text } from "./AppText";
import { GlassSurface } from "./GlassSurface";

export const LIST_SECTION_RADIUS =
  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

export function ListSection(props: {
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  readonly footer?: string;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const androidWallpaperTextShadow =
    Platform.OS === "android"
      ? {
          textShadowColor: isDark ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.85)",
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 4,
        }
      : undefined;

  return (
    <View className="gap-2">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              Platform.OS === "android"
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
            }
          >
            {props.titleIcon}
            <Text
              textRole="footnote"
              className={
                Platform.OS === "android"
                  ? "shrink font-t3-bold text-foreground"
                  : "shrink font-t3-medium text-foreground-muted"
              }
              style={androidWallpaperTextShadow}
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      {Platform.OS === "android" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={26}
          blurRadius={22}
          refraction={0.22}
          className="overflow-hidden"
        >
          {props.children}
        </GlassSurface>
      ) : (
        <View
          className="overflow-hidden border-continuous bg-grouped-card"
          style={{ borderRadius: LIST_SECTION_RADIUS }}
        >
          {props.children}
        </View>
      )}
      {props.footer ? (
        Platform.OS === "android" ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="wallpaper"
            cornerRadius={18}
            blurRadius={18}
            refraction={0.16}
            tintColor={isDark ? "rgba(16, 20, 32, 0.48)" : "rgba(255, 255, 255, 0.68)"}
            rimColor={isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(255, 255, 255, 0.55)"}
            className="px-4 py-2.5"
          >
            <Text textRole="caption" className="leading-relaxed text-foreground-secondary">
              {props.footer}
            </Text>
          </GlassSurface>
        ) : (
          <Text textRole="footnote" className="px-4 text-foreground-muted">
            {props.footer}
          </Text>
        )
      ) : null}
    </View>
  );
}
