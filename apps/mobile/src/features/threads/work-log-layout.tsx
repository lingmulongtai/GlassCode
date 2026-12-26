import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import { THREAD_WORK_ROW_MIN_HEIGHT, type deriveThreadWorkLogSizing } from "../../lib/layout";
import type { WorkLogTraceBarTone } from "./workLogTraceWaterfall";

const WORK_LOG_RADIUS = 14;
const TRACE_TRACK_WIDTH = 34;
const TRACE_TRACK_HEIGHT = 4;

const TRACE_BAR_COLORS: Readonly<
  Record<"dark" | "light", Readonly<Record<WorkLogTraceBarTone, string>>>
> = {
  dark: {
    default: "#38BDF8",
    slow: "#FBBF24",
    failure: "#FB7185",
  },
  light: {
    default: "#0284C7",
    slow: "#D97706",
    failure: "#E11D48",
  },
};

export function WorkLogTraceBar(props: {
  readonly durationLabel: string;
  readonly offsetFraction: number;
  readonly widthFraction: number;
  readonly showBar: boolean;
  readonly tone: WorkLogTraceBarTone;
  readonly themeAppearance: "light" | "dark";
}) {
  const trackColor =
    props.themeAppearance === "dark" ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)";
  const barColor = TRACE_BAR_COLORS[props.themeAppearance][props.tone];
  const barWidth = Math.max(4, Math.round(props.widthFraction * TRACE_TRACK_WIDTH));
  const barLeft = Math.min(
    TRACE_TRACK_WIDTH - barWidth,
    Math.max(0, Math.round(props.offsetFraction * TRACE_TRACK_WIDTH)),
  );

  return (
    <View className="shrink-0 flex-row items-center gap-1.5 pr-1">
      {props.showBar ? (
        <View
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            width: TRACE_TRACK_WIDTH,
            height: TRACE_TRACK_HEIGHT,
            borderRadius: TRACE_TRACK_HEIGHT / 2,
            backgroundColor: trackColor,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: barLeft,
              width: barWidth,
              borderRadius: TRACE_TRACK_HEIGHT / 2,
              backgroundColor: barColor,
            }}
          />
        </View>
      ) : null}
      <Text
        selectable={false}
        numberOfLines={1}
        className="text-3xs tabular-nums text-foreground-muted"
      >
        {props.durationLabel}
      </Text>
    </View>
  );
}

export function WorkLogBlock({
  children,
  layout = "standalone",
  continues = false,
  expanded = false,
  surface = "tinted",
  themeAppearance,
}: {
  children: ReactNode;
  layout?: "standalone" | "group-header" | "group-body";
  continues?: boolean | undefined;
  expanded?: boolean;
  surface?: "tinted" | "plain";
  themeAppearance?: "light" | "dark";
}) {
  const appearance = useAppearancePreferences().themeAppearance;
  const resolvedAppearance = themeAppearance ?? appearance;

  if (surface === "plain") {
    return (
      <View className={continues || layout === "group-header" ? "-mx-1 px-1" : "-mx-1 mb-1 px-1"}>
        {children}
      </View>
    );
  }

  // The feed sizes these rows from fixed heights without measuring, so the tint must not add
  // vertical padding or margin beyond the plain layout's.
  const backgroundColor =
    resolvedAppearance === "dark" ? "rgba(0, 0, 0, 0.22)" : "rgba(15, 23, 42, 0.05)";
  const surfaceStyle: ViewStyle =
    layout === "group-header" && expanded
      ? {
          backgroundColor,
          borderTopLeftRadius: WORK_LOG_RADIUS,
          borderTopRightRadius: WORK_LOG_RADIUS,
          borderCurve: "continuous",
          paddingHorizontal: 8,
        }
      : layout === "group-body"
        ? {
            backgroundColor,
            borderBottomLeftRadius: WORK_LOG_RADIUS,
            borderBottomRightRadius: WORK_LOG_RADIUS,
            borderCurve: "continuous",
            paddingHorizontal: 8,
          }
        : {
            backgroundColor,
            borderRadius: WORK_LOG_RADIUS,
            borderCurve: "continuous",
            paddingHorizontal: 8,
          };

  return (
    <View
      className={continues || layout === "group-header" ? "-mx-1" : "-mx-1 mb-1"}
      style={surfaceStyle}
    >
      {children}
    </View>
  );
}

export function WorkLogRows({
  children,
  onLayout,
}: {
  children: ReactNode;
  onLayout?: ComponentProps<typeof View>["onLayout"];
}) {
  return (
    <View className="gap-px" onLayout={onLayout}>
      {children}
    </View>
  );
}

export function WorkLogIconSlot({ children }: { children: ReactNode }) {
  return <View className="relative h-6 w-6 shrink-0 items-center justify-center">{children}</View>;
}

export function WorkLogPressable({
  children,
  rowSizing,
  trailing,
  ...props
}: Omit<ComponentProps<typeof Pressable>, "children" | "className" | "style" | "hitSlop"> & {
  children: ReactNode;
  rowSizing?: ReturnType<typeof deriveThreadWorkLogSizing>;
  trailing?: ReactNode;
}) {
  const pressable = (
    <Pressable {...props} hitSlop={4} className="rounded-md px-0.5 py-0 active:bg-subtle">
      <View
        className="flex-row items-center gap-1.5"
        style={{ minHeight: rowSizing?.estimatedRowHeight ?? THREAD_WORK_ROW_MIN_HEIGHT }}
      >
        {children}
      </View>
    </Pressable>
  );
  return trailing ? (
    <View className="flex-row items-center gap-2">
      <View className="min-w-0 flex-1">{pressable}</View>
      {trailing}
    </View>
  ) : (
    pressable
  );
}

export function WorkLogLabel({
  children,
  tone = "default",
  wrap = false,
}: {
  children: ReactNode;
  tone?: "default" | "danger" | "warning";
  wrap?: boolean;
}) {
  return (
    <Text
      selectable={false}
      numberOfLines={wrap ? 0 : 1}
      ellipsizeMode="tail"
      className={cn(
        "min-w-0 flex-1 text-sm text-foreground-muted",
        tone === "danger" && "font-t3-medium text-adaptive-rose-600-400",
        tone === "warning" && "font-t3-medium text-warning-foreground",
      )}
    >
      {children}
    </Text>
  );
}
