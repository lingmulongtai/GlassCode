import { useGT } from "gt-react-native";
import { useEffect, type ReactNode } from "react";
import { AccessibilityInfo, Platform, Pressable, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { AppText } from "./AppText";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { GlassSurface } from "./GlassSurface";

function AndroidGlassNotice(props: {
  readonly danger: boolean;
  readonly floating?: boolean;
  readonly children: ReactNode;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={20}
      blurRadius={18}
      refraction={0.18}
      tintColor={
        props.danger ? (isDark ? "rgba(255, 100, 103, 0.16)" : "rgba(193, 0, 7, 0.10)") : undefined
      }
      rimColor={
        props.danger ? (isDark ? "rgba(255, 100, 103, 0.32)" : "rgba(193, 0, 7, 0.24)") : undefined
      }
      className={cn("px-3.5 py-3", props.floating && "p-4")}
    >
      {props.children}
    </GlassSurface>
  );
}

export function Notice(props: {
  readonly message: string;
  readonly tone?: "default" | "danger";
  readonly icon?: AppSymbolName;
  readonly iconTone?: "default" | "danger";
  readonly floating?: boolean;
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
}) {
  const gt = useGT();
  const danger = props.tone === "danger";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);

  const content = (
    <View className="flex-row items-start gap-3">
      {props.icon ? (
        <View className="pt-0.5">
          <SymbolView
            name={props.icon}
            size={16}
            tintColorClassName={
              danger || props.iconTone === "danger"
                ? "accent-danger-foreground"
                : "accent-icon-muted"
            }
          />
        </View>
      ) : null}
      <AppText
        selectable
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className={cn(
          "min-w-0 flex-1",
          danger ? "text-danger-foreground" : "text-foreground",
          !props.floating && "font-t3-medium",
        )}
      >
        {props.message}
      </AppText>
      {props.onDismiss ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.dismissLabel ?? gt`Dismiss message`}
          onPress={props.onDismiss}
          hitSlop={10}
          className="min-h-6 min-w-6 items-center justify-center active:opacity-60"
        >
          <SymbolView
            name="xmark"
            size={14}
            tintColorClassName={danger ? "accent-danger-foreground" : "accent-icon-muted"}
          />
        </Pressable>
      ) : null}
    </View>
  );
  if (Platform.OS === "android") {
    return (
      <AndroidGlassNotice danger={danger} floating={props.floating}>
        {content}
      </AndroidGlassNotice>
    );
  }
  if (props.floating && Platform.OS === "ios")
    return (
      <GlassSurface className="p-4" style={{ borderRadius: 20 }}>
        {content}
      </GlassSurface>
    );
  return (
    <View
      className={cn(
        "rounded-2xl border px-3.5 py-3",
        danger ? "border-danger-border bg-danger" : "border-border bg-card",
        props.floating && "p-4",
      )}
    >
      {content}
    </View>
  );
}
