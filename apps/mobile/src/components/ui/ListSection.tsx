import { Children, Fragment, isValidElement, useEffect, type ReactNode } from "react";
import { AccessibilityInfo, Platform, StyleSheet, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import { AppText as Text } from "./AppText";
import { GlassSurface } from "./GlassSurface";
import { androidWallpaperTextShadow } from "./PickerGlassCard";

export const LIST_SECTION_RADIUS =
  Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios;

export function ListSection(props: {
  readonly title?: string;
  readonly titleIcon?: ReactNode;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
  /** Explains the section, or why its rows are locked. */
  readonly footer?: string;
  /** What is wrong with the section's values, above the footer and read out when it appears. */
  readonly problem?: string | undefined;
  /** Draws a hairline between rows, for forms. */
  readonly separated?: boolean;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const usesGlassCards = Platform.OS === "android" || Platform.OS === "ios";
  const wallpaperTextShadow = androidWallpaperTextShadow(isDark);

  return (
    <View className="gap-2">
      {props.title ? (
        <View className="flex-row items-center justify-between gap-3">
          <View
            className={
              usesGlassCards
                ? "min-w-0 flex-1 flex-row items-center gap-2 px-4"
                : "min-w-0 flex-1 flex-row items-center gap-2 px-2"
            }
          >
            {props.titleIcon}
            <Text
              textRole="footnote"
              className={
                usesGlassCards
                  ? "shrink font-t3-bold text-foreground"
                  : "shrink font-t3-medium text-foreground-muted"
              }
              style={wallpaperTextShadow}
            >
              {props.title}
            </Text>
          </View>
          {props.trailing}
        </View>
      ) : null}
      {(() => {
        const rows = props.separated
          ? Children.toArray(props.children).map((row, index) => (
              <Fragment key={isValidElement(row) ? row.key : index}>
                {index > 0 ? (
                  <View
                    className="ml-4 bg-border-subtle"
                    style={{ height: StyleSheet.hairlineWidth }}
                  />
                ) : null}
                {row}
              </Fragment>
            ))
          : props.children;
        return usesGlassCards ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="wallpaper"
            cornerRadius={26}
            blurRadius={22}
            refraction={0.22}
            className="overflow-hidden"
          >
            {rows}
          </GlassSurface>
        ) : (
          <View
            className="overflow-hidden border-continuous bg-grouped-card"
            style={{ borderRadius: LIST_SECTION_RADIUS }}
          >
            {rows}
          </View>
        );
      })()}
      {props.problem ? <SectionProblem message={props.problem} isDark={isDark} /> : null}
      {props.footer ? (
        usesGlassCards ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="wallpaper"
            cornerRadius={18}
            blurRadius={18}
            refraction={0.16}
            tintColor={
              Platform.OS === "android"
                ? null
                : isDark
                  ? "rgba(10, 14, 26, 0.48)"
                  : "rgba(255, 255, 255, 0.68)"
            }
            rimColor={isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(255, 255, 255, 0.36)"}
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

function SectionProblem(props: { readonly message: string; readonly isDark: boolean }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);
  return (
    <Text
      textRole="footnote"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      className="px-4 text-danger-foreground"
      style={androidWallpaperTextShadow(props.isDark)}
    >
      {props.message}
    </Text>
  );
}
