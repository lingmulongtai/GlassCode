import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { AppText as Text } from "./AppText";
import { Button } from "./Button";
import { GlassSurface } from "./GlassSurface";

function EmptyStateMedallion(props: {
  readonly icon?: AppSymbolName;
  readonly iconNode?: ReactNode;
  readonly centered?: boolean;
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const primaryColor = themeVariables["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={
        props.centered
          ? "mb-3.5 items-center justify-center"
          : "mb-3.5 items-center justify-center self-start"
      }
      style={{
        width: 48,
        height: 48,
        borderRadius: 15,
        borderCurve: "continuous",
        backgroundColor: themeColorWithAlpha(primaryColor, isDark ? 0.14 : 0.08),
        borderWidth: 1,
        borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.09)",
      }}
    >
      {props.iconNode ??
        (props.icon ? (
          <SymbolView
            name={props.icon}
            size={22}
            weight="medium"
            tintColorClassName="accent-primary-text"
            type="monochrome"
          />
        ) : null)}
    </View>
  );
}

export function EmptyState(props: {
  readonly title: string;
  readonly detail: string;
  readonly icon?: AppSymbolName;
  readonly iconNode?: ReactNode;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly action?: ReactNode;
  readonly variant?: "card" | "plain";
}) {
  const hasMedallion = props.icon !== undefined || props.iconNode !== undefined;

  if (props.variant === "plain") {
    const content = (
      <>
        {hasMedallion ? (
          <EmptyStateMedallion icon={props.icon} iconNode={props.iconNode} centered />
        ) : null}
        <Text textRole="title" className="text-center font-t3-bold text-foreground">
          {props.title}
        </Text>
        <Text
          textRole="body"
          className="mt-1.5 max-w-[300px] text-center font-sans leading-snug text-foreground-secondary"
        >
          {props.detail}
        </Text>
        {props.action ? (
          <View className="mt-5">{props.action}</View>
        ) : props.actionLabel && props.onAction ? (
          <View className="mt-5">
            <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
          </View>
        ) : null}
      </>
    );

    if (Platform.OS === "android" || Platform.OS === "ios") {
      return (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={28}
          blurRadius={18}
          refraction={0.18}
          className="items-center px-7 py-7"
        >
          {content}
        </GlassSurface>
      );
    }

    return <View className="items-center px-8 py-8">{content}</View>;
  }

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        blurRadius={16}
        refraction={0.18}
        className="p-5"
      >
        {hasMedallion ? <EmptyStateMedallion icon={props.icon} iconNode={props.iconNode} /> : null}
        <Text textRole="headline" className="font-t3-bold text-foreground">
          {props.title}
        </Text>
        <Text
          textRole="footnote"
          className="mt-1.5 font-sans leading-relaxed text-foreground-secondary"
        >
          {props.detail}
        </Text>
        {props.action ? (
          <View className="mt-4 self-start">{props.action}</View>
        ) : props.actionLabel && props.onAction ? (
          <View className="mt-4 self-start">
            <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
          </View>
        ) : null}
      </GlassSurface>
    );
  }

  return (
    <View className="rounded-[22px] border border-border bg-card p-5">
      {hasMedallion ? <EmptyStateMedallion icon={props.icon} iconNode={props.iconNode} /> : null}
      <Text textRole="headline" className="font-t3-bold text-foreground">
        {props.title}
      </Text>
      <Text textRole="footnote" className="mt-1.5 font-sans leading-relaxed text-foreground-muted">
        {props.detail}
      </Text>
      {props.action ? (
        <View className="mt-4 self-start">{props.action}</View>
      ) : props.actionLabel && props.onAction ? (
        <View className="mt-4 self-start">
          <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
        </View>
      ) : null}
    </View>
  );
}
