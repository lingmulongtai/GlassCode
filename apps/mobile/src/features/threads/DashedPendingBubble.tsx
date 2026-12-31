import type { ComponentProps, ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import {
  dashedPendingBubbleBorderClassName,
  type DashedPendingBubbleTone,
} from "./threadPendingFeedModel";

type SymbolName = ComponentProps<typeof SymbolView>["name"];

// Uniform border width across all four sides keeps Android's DashPathEffect intact around rounded corners.
export const DASHED_PENDING_BUBBLE_BORDER_STYLE: ViewStyle = {
  borderStyle: "dashed",
  borderWidth: 1.25,
  backgroundColor: "transparent",
};

export function DashedPendingBubble(props: {
  readonly tone?: DashedPendingBubbleTone;
  readonly maxWidth?: number | `${number}%`;
  readonly fullWidth?: boolean;
  readonly header?: ReactNode;
  readonly footer?: ReactNode;
  readonly children: ReactNode;
  readonly animated?: boolean;
  readonly className?: string;
  readonly bubbleClassName?: string;
  readonly bubbleStyle?: StyleProp<ViewStyle>;
  readonly testID?: string;
}) {
  const tone = props.tone ?? "default";
  const borderClass = dashedPendingBubbleBorderClassName(tone);

  return (
    <Animated.View
      testID={props.testID}
      className={cn("mb-3 items-end", props.className)}
      {...(props.animated !== false
        ? { entering: FadeInDown.duration(180).reduceMotion(ReduceMotion.System) }
        : {})}
    >
      {props.header}
      <View
        className={cn(
          "min-w-0 rounded-[20px] px-3.5 py-2.5",
          borderClass,
          props.fullWidth && "w-full",
          props.bubbleClassName,
        )}
        style={[
          DASHED_PENDING_BUBBLE_BORDER_STYLE,
          props.maxWidth !== undefined ? { maxWidth: props.maxWidth } : undefined,
          props.bubbleStyle,
        ]}
      >
        {props.children}
      </View>
      {props.footer ? (
        <View className="mt-1 flex-row flex-wrap items-center justify-end gap-x-2 gap-y-1 pr-0.5">
          {props.footer}
        </View>
      ) : null}
    </Animated.View>
  );
}

export function DashedPendingActionButton(props: {
  readonly icon?: SymbolName;
  readonly iconSize?: number;
  readonly label?: string;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly disabled?: boolean;
  readonly tone?: "muted" | "primary" | "danger";
  readonly onPress: () => void;
  readonly testID?: string;
}) {
  const tone = props.tone ?? "muted";
  const tintClass =
    tone === "primary"
      ? "accent-primary"
      : tone === "danger"
        ? "accent-danger-foreground"
        : "accent-icon-muted";
  const textClass =
    tone === "primary"
      ? "text-primary"
      : tone === "danger"
        ? "text-danger-foreground"
        : "text-foreground-muted";
  const iconOnly = props.label === undefined;

  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
      disabled={props.disabled}
      hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
      onPress={props.onPress}
      className={cn(
        "min-h-[28px] flex-row items-center justify-center gap-1 rounded-full active:opacity-65 disabled:opacity-35",
        iconOnly ? "min-w-[28px] px-1" : "px-1.5",
      )}
    >
      {props.icon ? (
        <SymbolView
          name={props.icon}
          size={props.iconSize ?? (iconOnly ? 14 : 13)}
          weight="medium"
          tintColorClassName={tintClass}
          type="monochrome"
        />
      ) : null}
      {props.label !== undefined ? (
        <Text className={cn("font-t3-medium text-xs", textClass)} numberOfLines={1}>
          {props.label}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function DashedPendingStatus(props: {
  readonly label: string;
  readonly busy?: boolean;
  readonly tone?: "muted" | "error";
  readonly accessibilityLiveRegion?: "none" | "polite" | "assertive";
}) {
  const isError = props.tone === "error";
  return (
    <View
      accessibilityLiveRegion={props.accessibilityLiveRegion ?? "polite"}
      className="min-w-0 shrink flex-row items-center gap-1.5 py-0.5"
    >
      {props.busy ? (
        <View className="size-3.5 shrink-0 items-center justify-center">
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        </View>
      ) : isError ? (
        <SymbolView
          name="exclamationmark.circle"
          size={13}
          tintColorClassName="accent-danger-foreground"
          type="monochrome"
        />
      ) : null}
      <Text
        accessibilityRole={isError ? "alert" : undefined}
        className={cn(
          "min-w-0 shrink font-t3-medium text-xs",
          isError ? "text-danger-foreground" : "text-foreground-muted",
        )}
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        {props.label}
      </Text>
    </View>
  );
}
