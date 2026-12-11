import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";
import { THREAD_WORK_ROW_MIN_HEIGHT, type deriveThreadWorkLogSizing } from "../../lib/layout";

const WORK_LOG_RADIUS = 14;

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
          paddingTop: 4,
          paddingBottom: 2,
        }
      : layout === "group-body"
        ? {
            backgroundColor,
            borderBottomLeftRadius: WORK_LOG_RADIUS,
            borderBottomRightRadius: WORK_LOG_RADIUS,
            borderCurve: "continuous",
            paddingHorizontal: 8,
            paddingTop: 2,
            paddingBottom: 4,
          }
        : {
            backgroundColor,
            borderRadius: WORK_LOG_RADIUS,
            borderCurve: "continuous",
            paddingHorizontal: 8,
            paddingVertical: 4,
          };

  return (
    <View
      className={continues || (layout === "group-header" && expanded) ? "-mx-1" : "-mx-1 mb-1.5"}
      style={surfaceStyle}
    >
      {children}
    </View>
  );
}

export function WorkLogRows({ children }: { children: ReactNode }) {
  return <View className="gap-px">{children}</View>;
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
}: {
  children: ReactNode;
  tone?: "default" | "danger" | "warning";
}) {
  return (
    <Text
      selectable={false}
      numberOfLines={1}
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
