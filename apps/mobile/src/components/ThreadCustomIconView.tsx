import { groupIconSvg } from "@t3tools/client-runtime/thread-group-editor";
import { PROJECT_ICON_COLORS, themeColorWithAlpha } from "@t3tools/shared/mobileTheme";
import { Image } from "expo-image";
import { memo } from "react";
import { StyleSheet, View } from "react-native";
import { SvgXml } from "react-native-svg";

import type { ThreadCustomIcon } from "../state/thread-custom-icons";
import { AppText } from "./ui/AppText";
import { useControlTheme } from "./ui/useControlTheme";

export interface ThreadCustomIconViewProps {
  readonly icon: ThreadCustomIcon;
  readonly size: number;
}

export const ThreadCustomIconView = memo(function ThreadCustomIconView({
  icon,
  size,
}: ThreadCustomIconViewProps) {
  const { colorScheme } = useControlTheme();
  const isDark = colorScheme === "dark";
  const borderRadius = Math.round(size * 0.28);

  if (icon.kind === "image") {
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius,
          overflow: "hidden",
        }}
      >
        <Image
          source={{ uri: icon.uri }}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={icon.uri}
          style={{ width: size, height: size, borderRadius }}
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.10)",
            },
          ]}
        />
      </View>
    );
  }

  if (icon.kind === "emoji") {
    const tint = icon.color ? PROJECT_ICON_COLORS[icon.color] : null;
    const backgroundColor = tint
      ? themeColorWithAlpha(tint, isDark ? 0.22 : 0.16)
      : isDark
        ? "rgba(255, 255, 255, 0.10)"
        : "rgba(0, 0, 0, 0.06)";
    const borderColor = tint
      ? themeColorWithAlpha(tint, isDark ? 0.34 : 0.24)
      : isDark
        ? "rgba(255, 255, 255, 0.14)"
        : "rgba(0, 0, 0, 0.08)";
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius,
          overflow: "hidden",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor,
        }}
      >
        <AppText
          allowFontScaling={false}
          style={{
            fontSize: Math.round(size * 0.72),
            lineHeight: size,
            textAlign: "center",
            includeFontPadding: false,
          }}
        >
          {icon.emoji}
        </AppText>
      </View>
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <SvgXml
        xml={groupIconSvg({ kind: "lucide", name: icon.name, color: icon.color })}
        width={size}
        height={size}
      />
    </View>
  );
});
