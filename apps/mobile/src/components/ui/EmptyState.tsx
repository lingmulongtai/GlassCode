import { Platform, View } from "react-native";
import type { ReactNode } from "react";

import { AppText as Text } from "./AppText";
import { Button } from "./Button";
import { GlassSurface } from "./GlassSurface";

export function EmptyState(props: {
  readonly title: string;
  readonly detail: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly action?: ReactNode;
  readonly variant?: "card" | "plain";
}) {
  if (props.variant === "plain") {
    const content = (
      <>
        <Text textRole="title" className="text-center font-t3-bold text-foreground">
          {props.title}
        </Text>
        <Text
          textRole="body"
          className="mt-2 text-center font-sans leading-normal text-foreground-secondary"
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
        <Text textRole="headline" className="font-t3-bold text-foreground">
          {props.title}
        </Text>
        <Text
          textRole="footnote"
          className="mt-2 font-sans leading-relaxed text-foreground-secondary"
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
      <Text textRole="headline" className="font-t3-bold text-foreground">
        {props.title}
      </Text>
      <Text textRole="footnote" className="mt-2 font-sans leading-relaxed text-foreground-muted">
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
