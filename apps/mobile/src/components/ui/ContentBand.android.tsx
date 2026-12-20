import { View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { AppText as Text } from "./AppText";
import { GlassSurface } from "./GlassSurface";
import type { ContentBandProps, ContentStatusProps } from "./ContentBand.types";
export type { ContentBandProps, ContentStatusProps } from "./ContentBand.types";

/** A rounded card floating in the content's margin. */
export function ContentBand(props: ContentBandProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const warning = props.tone === "warning";

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={20}
      blurRadius={16}
      refraction={0.18}
      tintColor={
        warning ? (isDark ? "rgba(255, 185, 0, 0.16)" : "rgba(187, 77, 0, 0.10)") : undefined
      }
      rimColor={
        warning ? (isDark ? "rgba(255, 185, 0, 0.34)" : "rgba(187, 77, 0, 0.24)") : undefined
      }
      className={cn("m-2 px-4", props.spacing === "roomy" ? "gap-3 py-4" : "py-3")}
    >
      {props.children}
    </GlassSurface>
  );
}

/** Material centers an empty state in the space it has. */
export function ContentStatus(props: ContentStatusProps) {
  if (props.loading) {
    return (
      <View className="items-center gap-3 px-4 py-6">
        <AppActivityIndicator size="small" />
        <Text className="text-xs text-foreground-muted">{props.detail}</Text>
      </View>
    );
  }
  return (
    <View className="items-center px-6 py-5">
      {props.title ? (
        <Text className="text-sm font-t3-bold text-foreground">{props.title}</Text>
      ) : null}
      <Text className="mt-2 text-center text-xs leading-normal text-foreground-muted">
        {props.detail}
      </Text>
    </View>
  );
}

export const contentStatusContainerStyle = { flexGrow: 1, justifyContent: "center" } as const;
