import Constants from "expo-constants";
import { Image } from "expo-image";
import { msg, T, useMessages } from "gt-react-native";
import { Text as RNText, View } from "react-native";

import { TRINE_BRAND_WORDMARK_FONT } from "../lib/mobileBranding";
import { AppText as Text } from "./ui/AppText";
import { GLASSCODE_BRAND_MARK_SOURCE } from "./brandAssets";

const appVariant = Constants.expoConfig?.extra?.appVariant;
const DEFAULT_STAGE_LABEL =
  appVariant === "development"
    ? msg({ context: "app release stage badge" })`Dev`
    : appVariant === "preview"
      ? msg({ context: "app release stage badge" })`Preview`
      : null;

export function BrandMark(props: { readonly compact?: boolean; readonly stageLabel?: string }) {
  const m = useMessages();
  const compact = props.compact ?? false;
  const iconSize = compact ? 32 : 44;
  const stageLabel =
    props.stageLabel ?? (DEFAULT_STAGE_LABEL !== null ? m(DEFAULT_STAGE_LABEL) : "");

  return (
    <View className="flex-row items-center gap-3">
      <Image
        source={GLASSCODE_BRAND_MARK_SOURCE}
        accessibilityIgnoresInvertColors
        style={{
          width: iconSize,
          height: iconSize,
          borderRadius: compact ? 10 : 14,
        }}
      />
      <View className="min-w-0 flex-1 gap-1">
        <View className="flex-row items-center gap-2">
          <RNText
            className="text-lg tracking-[-0.5px] text-foreground"
            style={{ fontFamily: TRINE_BRAND_WORDMARK_FONT }}
          >
            trine
          </RNText>
          {stageLabel ? (
            <View className="rounded-full bg-subtle px-2 py-1">
              <Text className="text-3xs font-t3-bold tracking-[1.1px] text-foreground-muted">
                {stageLabel.toUpperCase()}
              </Text>
            </View>
          ) : null}
        </View>
        {!compact ? (
          <Text className="text-xs font-medium text-foreground-muted">
            <T>Unofficial mobile client for your T3 Code environments</T>
          </Text>
        ) : null}
      </View>
    </View>
  );
}
