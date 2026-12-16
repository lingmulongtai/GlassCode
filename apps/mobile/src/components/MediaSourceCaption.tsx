import { View } from "react-native";

import { AppText } from "./ui/AppText";
import { extractMediaFolderPath } from "./ui/imageViewerGeometry";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const SUBTITLE_TEXT_SHADOW = {
  textShadowColor: "rgba(0, 0, 0, 0.45)",
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 2,
} as const;

export function MediaSourceCaption(props: {
  readonly source: string | undefined;
  readonly fileName?: string;
  readonly galleryPosition?: string | null;
}) {
  const { scale } = useAndroidControlSizing();
  const folderPath = extractMediaFolderPath(props.source, props.fileName);
  const position = props.galleryPosition ?? null;
  if (!folderPath && !position) return null;

  const fontSize = Math.round(12.5 * scale);
  const lineHeight = Math.round(16 * scale);
  const textStyle = {
    color: "rgba(255, 255, 255, 0.72)",
    fontSize,
    lineHeight,
    ...SUBTITLE_TEXT_SHADOW,
  };

  return (
    <View className="flex-row items-center">
      {folderPath ? (
        <AppText numberOfLines={1} ellipsizeMode="middle" style={[textStyle, { flexShrink: 1 }]}>
          {folderPath}
        </AppText>
      ) : null}
      {folderPath && position ? (
        <AppText
          numberOfLines={1}
          style={[textStyle, { color: "rgba(255, 255, 255, 0.54)", flexShrink: 0 }]}
        >
          {" · "}
        </AppText>
      ) : null}
      {position ? (
        <AppText numberOfLines={1} style={[textStyle, { flexShrink: 0 }]}>
          {position}
        </AppText>
      ) : null}
    </View>
  );
}
