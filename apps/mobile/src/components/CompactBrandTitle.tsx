import { NATIVE_WORKSPACE_COLUMNS_SUPPORTED } from "../native/NativeWorkspaceColumns";
import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";

import { AppText as Text } from "./ui/AppText";
import { GlassCodeMark } from "./T3Wordmark";
import { IPAD_HOME_TITLE_OFFSET } from "../lib/layoutMetrics";
import { resolveMobileStageLabel } from "../lib/mobileBranding";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const BRAND_MAX_FONT_SCALE = 1.4;
const WORDMARK_PREFIX = "Glass";
const WORDMARK_SUFFIX = "Code";

export function brandTitleOffset(): number {
  if (Platform.OS !== "ios") return 0;
  return Platform.isPad && !NATIVE_WORKSPACE_COLUMNS_SUPPORTED ? IPAD_HOME_TITLE_OFFSET : 0;
}

export function CompactBrandTitle(
  props: {
    readonly allowFontScaling?: boolean;
    readonly accessibilityLabel?: string;
    /** Fills the row and hides the stage badge when the full title does not fit. */
    readonly fit?: boolean;
  } = {},
) {
  const gt = useGT();
  const stageLabel = resolveMobileStageLabel(Constants.expoConfig?.extra?.appVariant);
  const titleOffset = brandTitleOffset();
  const { themeAppearance } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);
  // Measured only while the badge shows, so hiding it does not make it look like it fits.
  const [fullWidth, setFullWidth] = useState<number | null>(null);
  const showStage =
    stageLabel !== null &&
    (!props.fit || availableWidth === null || fullWidth === null || fullWidth <= availableWidth);

  const useGlassBrandStyle = Platform.OS === "android" || Platform.OS === "ios";

  const title = (
    <View
      onLayout={
        props.fit && showStage ? (event) => setFullWidth(event.nativeEvent.layout.width) : undefined
      }
      aria-level={1}
      accessibilityLabel={props.accessibilityLabel ?? gt`GlassCode, Threads`}
      accessible
      role="heading"
      className="flex-row items-center gap-1.5"
      style={[
        { marginLeft: titleOffset },
        useGlassBrandStyle && { gap: 6 * scale },
        props.fit && { flexShrink: 0 },
      ]}
    >
      <GlassCodeMark
        color={useGlassBrandStyle ? ink : undefined}
        colorClassName={useGlassBrandStyle ? undefined : "accent-icon"}
        height={Math.round((useGlassBrandStyle ? 23 : 18) * scale)}
      />
      <View className="flex-row items-baseline">
        <Text
          allowFontScaling={props.allowFontScaling}
          maxFontSizeMultiplier={BRAND_MAX_FONT_SCALE}
          className={useGlassBrandStyle ? "font-t3-bold" : "font-t3-bold text-foreground"}
          style={{
            fontSize: (useGlassBrandStyle ? 24 : 19) * scale,
            lineHeight: useGlassBrandStyle ? Math.round(30 * scale) : undefined,
            letterSpacing: (useGlassBrandStyle ? -0.55 : -0.45) * scale,
            ...(useGlassBrandStyle ? { color: ink } : null),
          }}
        >
          {WORDMARK_PREFIX}
        </Text>
        <Text
          allowFontScaling={props.allowFontScaling}
          maxFontSizeMultiplier={BRAND_MAX_FONT_SCALE}
          className={useGlassBrandStyle ? "font-t3-bold" : "font-t3-medium text-foreground-muted"}
          style={{
            fontSize: (useGlassBrandStyle ? 24 : 19) * scale,
            lineHeight: useGlassBrandStyle ? Math.round(30 * scale) : undefined,
            letterSpacing: (useGlassBrandStyle ? -0.55 : -0.45) * scale,
            ...(useGlassBrandStyle ? { color: ink } : null),
          }}
        >
          {WORDMARK_SUFFIX}
        </Text>
      </View>
      {showStage ? (
        <View
          className={
            useGlassBrandStyle
              ? "rounded-full px-1.5 py-0.5"
              : "rounded-full bg-subtle px-1.5 py-0.5"
          }
          style={
            useGlassBrandStyle
              ? {
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.08)",
                  borderWidth: 0.75,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(0, 0, 0, 0.18)",
                  paddingHorizontal: 6 * scale,
                  paddingVertical: 1.75 * scale,
                }
              : undefined
          }
        >
          <Text
            allowFontScaling={props.allowFontScaling}
            maxFontSizeMultiplier={BRAND_MAX_FONT_SCALE}
            className={
              useGlassBrandStyle
                ? "font-t3-bold uppercase"
                : "font-t3-bold text-foreground-muted uppercase"
            }
            style={{
              fontSize: 9 * scale,
              letterSpacing: 0.9 * scale,
              ...(useGlassBrandStyle ? { color: ink } : null),
            }}
          >
            {stageLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );

  return props.fit ? (
    <View
      className="min-w-0 flex-1 flex-row items-center"
      onLayout={
        stageLabel !== null
          ? (event) => setAvailableWidth(event.nativeEvent.layout.width)
          : undefined
      }
    >
      {title}
    </View>
  ) : (
    title
  );
}
