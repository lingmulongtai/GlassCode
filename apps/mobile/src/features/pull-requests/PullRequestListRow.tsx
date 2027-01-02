import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { useGT, useMessages, select } from "gt-react-native";
import { memo } from "react";
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import { cn } from "../../lib/cn";
import { RelativeTime } from "../../components/RelativeTime";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  selectedThreadRowColors,
  THREAD_LIST_SIDEBAR_ROW_STYLE,
  THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE,
} from "../threads/thread-list-row-appearance";
import {
  PullRequestAvatar,
  PullRequestConflictBadge,
  PullRequestDiffStats,
} from "./PullRequestPresentation";
import {
  pullRequestLabelColor,
  pullRequestListDiffStatsLabel,
  pullRequestListReviewStatus,
  pullRequestListRowsAreEqual,
  type EnvironmentPullRequestListEntry,
} from "./pullRequestList";
import {
  pullRequestChecksStatus,
  pullRequestConflict,
  pullRequestStatus,
} from "./pullRequestStatus";
import { PullRequestGlyph } from "./pullRequestGlyphs";

export const ANDROID_LIST_CARD_CONTAINER_STYLE = {
  borderRadius: 20,
  overflow: "hidden",
  marginHorizontal: 12,
  marginVertical: 4,
} satisfies ViewStyle;

export const ANDROID_SIDEBAR_LIST_CARD_CONTAINER_STYLE = {
  borderRadius: 18,
  overflow: "hidden",
  marginHorizontal: 8,
  marginVertical: 3,
} satisfies ViewStyle;

export const ANDROID_LIST_CARD_PRESSABLE_STYLE = {
  paddingHorizontal: 14,
  paddingVertical: 12,
} satisfies ViewStyle;

export const ANDROID_SIDEBAR_LIST_CARD_PRESSABLE_STYLE = {
  paddingHorizontal: 12,
  paddingVertical: 10,
} satisfies ViewStyle;

export function AndroidBlurredListCard(props: {
  readonly isDark: boolean;
  readonly selected: boolean;
  readonly sidebar?: boolean;
  readonly children: React.ReactNode;
}) {
  // Keep full Liquid Glass on selected rows and phone list cards; unselected tablet sidebar rows
  // use a lightweight translucent hairline surface to eliminate 20-35 concurrent blur passes.
  if (props.sidebar && !props.selected) {
    return (
      <View
        style={[
          ANDROID_SIDEBAR_LIST_CARD_CONTAINER_STYLE,
          {
            borderCurve: "continuous",
            backgroundColor: props.isDark ? "rgba(18, 25, 40, 0.42)" : "rgba(255, 255, 255, 0.56)",
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: props.isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(17, 17, 20, 0.08)",
          },
        ]}
      >
        {props.children}
      </View>
    );
  }
  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={props.sidebar ? 18 : 20}
      blurRadius={16}
      refraction={0.18}
      tintColor={
        props.selected
          ? props.isDark
            ? "rgba(30, 74, 175, 0.54)"
            : "rgba(37, 99, 235, 0.20)"
          : undefined
      }
      rimColor={
        props.selected
          ? props.isDark
            ? "rgba(147, 197, 253, 0.55)"
            : "rgba(37, 99, 235, 0.42)"
          : undefined
      }
      style={
        props.sidebar
          ? ANDROID_SIDEBAR_LIST_CARD_CONTAINER_STYLE
          : ANDROID_LIST_CARD_CONTAINER_STYLE
      }
    >
      {props.children}
    </GlassSurface>
  );
}

/** A label as list rows show it: small, tinted by its color, truncating. */
export function ListRowLabel(props: {
  readonly label: { readonly name: string; readonly color: string | null };
  readonly textClassName: string;
}) {
  const color = pullRequestLabelColor(props.label.color);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <View
      className="min-w-0 shrink flex-row items-center gap-1 rounded-md border border-border-subtle bg-subtle px-1.5 py-0.5"
      style={{
        maxWidth: 160,
        ...(color
          ? {
              backgroundColor:
                Platform.OS === "android" || Platform.OS === "ios" ? `${color}2E` : `${color}20`,
              borderColor:
                Platform.OS === "android" || Platform.OS === "ios" ? `${color}48` : undefined,
            }
          : Platform.OS === "android" || Platform.OS === "ios"
            ? {
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
                borderColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.08)",
              }
            : {}),
      }}
    >
      {color ? (
        <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: color }} />
      ) : null}
      <Text className={cn("shrink text-2xs font-t3-medium", props.textClassName)} numberOfLines={1}>
        {props.label.name}
      </Text>
    </View>
  );
}

export const PullRequestListRow = memo(
  function PullRequestListRow(props: {
    readonly item: EnvironmentPullRequestListEntry;
    readonly onSelect: (item: EnvironmentPullRequestListEntry) => void;
    readonly selected: boolean;
    readonly sidebar: boolean;
    readonly busy: boolean;
    readonly getActions: (item: EnvironmentPullRequestListEntry) => MenuProps["actions"];
    readonly onAction: (item: EnvironmentPullRequestListEntry, action: string) => void;
  }) {
    const { item } = props;
    const { themeAppearance } = useAppearancePreferences();
    const isDark = themeAppearance === "dark";
    const androidGlassCard = Platform.OS === "android" || Platform.OS === "ios";
    const foreground = props.selected
      ? selectedThreadRowColors.foregroundClassName
      : props.sidebar && !androidGlassCard
        ? "text-drawer-foreground"
        : "text-foreground";
    const mutedForeground = props.selected
      ? selectedThreadRowColors.mutedForegroundClassName
      : props.sidebar && !androidGlassCard
        ? "text-drawer-foreground-muted"
        : "text-foreground-muted";
    const tertiaryForeground = props.selected
      ? selectedThreadRowColors.mutedForegroundClassName
      : props.sidebar && !androidGlassCard
        ? "text-drawer-foreground-muted"
        : androidGlassCard
          ? "text-foreground-muted"
          : "text-foreground-tertiary";
    const gt = useGT();
    const m = useMessages();
    const status = pullRequestStatus(item, m);
    const conflict = pullRequestConflict(item, m);
    const review = pullRequestListReviewStatus(item, m);
    const checksSpoken = item.checksState
      ? {
          passing: gt`checks passing`,
          failing: gt`checks failing`,
          pending: gt`checks pending`,
        }[item.checksState]
      : null;
    const checksLabel = item.checksState
      ? {
          passing: gt`Checks passing`,
          failing: gt`Checks failing`,
          pending: gt`Checks pending`,
        }[item.checksState]
      : undefined;
    const checks = item.checksState ? pullRequestChecksStatus(item.checksState) : null;
    const content = (
      <Menu
        shouldOpenOnLongPress
        title={`#${item.number} · ${item.repository}`}
        actions={props.getActions(item)}
        onPressAction={({ nativeEvent }) => props.onAction(item, nativeEvent.event)}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: props.selected, busy: props.busy }}
          accessibilityLabel={[
            gt`${select(
              {
                term: changeRequestTermKind(sourceControlClients.get(item.provider).changeRequest),
              },
              {
                mr: "Merge request",
                cr: "Change request",
                other: "Pull request",
              },
            )} ${{ number: item.number }}`,
            item.title,
            status.label,
            item.visibility === "private" ? gt`Private` : null,
            conflict ? conflict.label.toLowerCase() : null,
            gt`by ${{ author: item.author?.login ?? gt`unknown author` }}`,
            review ? review.accessibleLabel : null,
            checksSpoken,
            item.stack
              ? gt`stack ${{ position: item.stack.position }} of ${{ size: item.stack.size }}`
              : null,
            item.labels.length ? item.labels.map((label) => label.name).join(", ") : null,
            pullRequestListDiffStatsLabel(item, m),
          ]
            .filter((part) => part !== null)
            .join(", ")}
          accessibilityHint={gt`Double tap to open. Touch and hold for quick actions.`}
          onPress={() => props.onSelect(item)}
          disabled={props.busy}
          style={
            androidGlassCard
              ? props.sidebar
                ? ANDROID_SIDEBAR_LIST_CARD_PRESSABLE_STYLE
                : ANDROID_LIST_CARD_PRESSABLE_STYLE
              : props.sidebar
                ? THREAD_LIST_SIDEBAR_ROW_STYLE
                : undefined
          }
          className={cn(
            "flex-row gap-3 overflow-hidden",
            !props.sidebar && !androidGlassCard && "px-4 active:bg-row-hover",
            androidGlassCard && !props.selected && "active:opacity-80",
            props.sidebar && !androidGlassCard && "bg-drawer",
            props.sidebar && !androidGlassCard && !props.selected && "active:bg-thread-hover",
            props.selected && !androidGlassCard && "bg-thread-selected",
            props.busy && "opacity-50",
          )}
        >
          <View
            className={cn("self-start", props.sidebar || androidGlassCard ? "pt-0.5" : "pt-2.5")}
          >
            <SymbolView name={status.icon} size={20} tintColorClassName={status.tint} />
            {conflict ? (
              <PullRequestConflictBadge
                surfaceClassName={
                  props.selected
                    ? "text-thread-selected"
                    : androidGlassCard
                      ? "text-grouped-card"
                      : props.sidebar
                        ? "text-drawer"
                        : "text-screen"
                }
              />
            ) : null}
          </View>
          <View
            className={cn(
              "min-w-0 flex-1 gap-1.5",
              !props.sidebar && !androidGlassCard && "border-b border-border-subtle py-2.5",
            )}
          >
            <View className="flex-row items-center gap-1.5">
              <PullRequestAvatar actor={item.author} size={16} />
              <Text className={cn("min-w-0 flex-1 text-xs", mutedForeground)} numberOfLines={1}>
                {item.repository} <Text className={tertiaryForeground}>#{item.number}</Text>
              </Text>
              {item.visibility === "private" ? (
                <View>
                  <SymbolView
                    name={PullRequestGlyph.private}
                    size={11}
                    tintColorClassName={
                      props.sidebar && !androidGlassCard
                        ? "accent-drawer-foreground-muted"
                        : "accent-foreground-muted"
                    }
                  />
                </View>
              ) : null}
              {item.stack ? (
                <View className="flex-row items-center gap-1">
                  <SymbolView
                    name={PullRequestGlyph.stack}
                    size={12}
                    tintColorClassName={
                      props.selected
                        ? selectedThreadRowColors.mutedIconTintClassName
                        : props.sidebar && !androidGlassCard
                          ? "accent-drawer-foreground-muted"
                          : "accent-foreground-muted"
                    }
                  />
                  <Text className={cn("text-2xs tabular-nums", mutedForeground)}>
                    {item.stack.position}/{item.stack.size}
                  </Text>
                </View>
              ) : null}
              <Text className={cn("text-2xs tabular-nums", tertiaryForeground)}>
                <RelativeTime timestamp={item.updatedAt} />
              </Text>
            </View>
            <Text
              className={cn("text-base leading-5 font-t3-medium", foreground)}
              numberOfLines={2}
              ellipsizeMode="tail"
            >
              {item.title}
            </Text>
            <View className="min-h-[20px] flex-row items-center gap-1.5">
              <View className="min-w-0 flex-1 flex-row items-center gap-1">
                {item.labels.slice(0, 2).map((label) => (
                  <ListRowLabel key={label.name} label={label} textClassName={mutedForeground} />
                ))}
                {item.labels.length > 2 ? (
                  <Text className={cn("shrink-0 text-2xs", tertiaryForeground)}>
                    +{item.labels.length - 2}
                  </Text>
                ) : null}
              </View>
              {checks ? (
                <View className="shrink-0" accessibilityLabel={checksLabel}>
                  <SymbolView name={checks.icon} size={13} tintColorClassName={checks.tint} />
                </View>
              ) : null}
              {review ? (
                <View className="shrink-0" accessibilityLabel={review.accessibleLabel}>
                  <SymbolView name={review.icon} size={13} tintColorClassName={review.tint} />
                </View>
              ) : null}
              {item.additions || item.deletions ? (
                <PullRequestDiffStats
                  additions={item.additions}
                  deletions={item.deletions}
                  compact
                />
              ) : null}
            </View>
          </View>
        </Pressable>
      </Menu>
    );
    if (androidGlassCard) {
      return (
        <AndroidBlurredListCard isDark={isDark} selected={props.selected} sidebar={props.sidebar}>
          {content}
        </AndroidBlurredListCard>
      );
    }
    return (
      <View style={props.sidebar ? THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE : undefined}>
        {content}
      </View>
    );
  },
  (previous, next) =>
    pullRequestListRowsAreEqual(previous.item, next.item) &&
    previous.selected === next.selected &&
    previous.sidebar === next.sidebar &&
    previous.busy === next.busy &&
    previous.onSelect === next.onSelect &&
    previous.onAction === next.onAction &&
    previous.getActions === next.getActions,
);
