import type { BoardPost, BoardSeat, BoardState } from "@t3tools/contracts/agentBoard";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import { getAgentBoardPreset, type AgentBoardPresetId } from "@t3tools/shared/agentBoard";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT, useLocale } from "gt-react-native";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { formatCountdownCompact, seatAccentColor } from "./agentBoard.logic";
import { BoardStatusPill, formatBoardTokenCount } from "./AgentBoardPrimitives";

function formatShortTime(epochMs: number): string {
  const date = new Date(epochMs);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function seatModelBadge(
  seat: Pick<BoardSeat, "modelSelection">,
  serverConfig: T3ServerConfig | null,
): string {
  const provider = serverConfig?.providers.find(
    (entry) => entry.instanceId === seat.modelSelection.instanceId,
  );
  const model = provider?.models.find((entry) => entry.slug === seat.modelSelection.model);
  const name = model?.name ?? seat.modelSelection.model;
  const effortOption = seat.modelSelection.options?.find(
    (option) =>
      option.id === "reasoningEffort" ||
      option.id === "effort" ||
      option.id === "thinkingLevel" ||
      option.id === "thought_level",
  );
  const effort =
    typeof effortOption?.value === "string" && effortOption.value.trim().length > 0
      ? effortOption.value.trim()
      : null;
  return effort ? `${name} · ${effort}` : name;
}

export function ThreadTeamModeButton(props: {
  readonly active: boolean;
  readonly running?: boolean;
  readonly disabled: boolean;
  readonly size?: "regular" | "large";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const dim = props.size === "large" ? 36 : 32;
  const iconSize = props.size === "large" ? 17 : 15;

  const surfaceBg = props.active
    ? isDark
      ? "rgba(139, 92, 246, 0.28)"
      : "rgba(124, 58, 237, 0.16)"
    : isDark
      ? "rgba(255, 255, 255, 0.07)"
      : "rgba(15, 23, 42, 0.06)";
  const surfaceBorder = props.active
    ? isDark
      ? "rgba(167, 139, 250, 0.54)"
      : "rgba(124, 58, 237, 0.38)"
    : isDark
      ? "rgba(255, 255, 255, 0.13)"
      : "rgba(15, 23, 42, 0.11)";
  const iconColor = props.active
    ? isDark
      ? "#DDD6FE"
      : "#6D28D9"
    : isDark
      ? "rgba(255, 255, 255, 0.78)"
      : "rgba(15, 23, 42, 0.72)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.active ? gt`Disable team group chat mode` : gt`Enable team group chat mode`
      }
      accessibilityState={{ selected: props.active, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      style={{
        width: dim,
        height: dim,
        borderRadius: dim / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: surfaceBg,
        borderWidth: 1,
        borderColor: surfaceBorder,
        opacity: props.disabled ? 0.45 : 1,
      }}
      className="active:opacity-75"
    >
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={iconSize}
        tintColor={iconColor}
        type="monochrome"
      />
      {props.running ? (
        <View
          style={{
            position: "absolute",
            top: 2,
            right: 2,
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: "#34D399",
          }}
        />
      ) : null}
    </Pressable>
  );
}

export function ThreadTeamModeSetupStrip(props: {
  readonly presetId: AgentBoardPresetId;
  readonly isLocalMobileHost: boolean;
  readonly onSelectPreset: (presetId: AgentBoardPresetId) => void;
  readonly onOpenAdvanced?: () => void;
  readonly onDismiss?: () => void;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const presets: readonly {
    readonly id: AgentBoardPresetId;
    readonly label: string;
    readonly icon: AppSymbolName;
  }[] = props.isLocalMobileHost
    ? [
        { id: "discussion", label: gt`Discussion`, icon: "bubble.left.and.bubble.right" },
        { id: "architecture_review", label: gt`Review`, icon: "checkmark.shield" },
      ]
    : [
        { id: "overnight_build", label: gt`Overnight build`, icon: "moon" },
        { id: "architecture_review", label: gt`Build & review`, icon: "checkmark.shield" },
        { id: "discussion", label: gt`Discussion`, icon: "bubble.left.and.bubble.right" },
      ];

  const activePreset = getAgentBoardPreset(
    props.isLocalMobileHost && props.presetId === "overnight_build" ? "discussion" : props.presetId,
  );

  const cardInner = (
    <View className="gap-2.5 p-3.5">
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-2">
          <View
            className="size-6 items-center justify-center rounded-full"
            style={{
              backgroundColor: isDark ? "rgba(139, 92, 246, 0.28)" : "rgba(124, 58, 237, 0.14)",
            }}
          >
            <SymbolView
              name="bubble.left.and.bubble.right"
              size={13}
              tintColor={isDark ? "#DDD6FE" : "#6D28D9"}
              type="monochrome"
            />
          </View>
          <Text className="text-sm font-t3-bold text-foreground">
            <T>Team group chat</T>
          </Text>
          <View
            className="rounded-full px-2 py-0.5"
            style={{
              backgroundColor: isDark ? "rgba(139, 92, 246, 0.22)" : "rgba(124, 58, 237, 0.12)",
            }}
          >
            <Text
              className="text-[10px] font-t3-semibold"
              style={{ color: isDark ? "#DDD6FE" : "#6D28D9" }}
            >
              {gt`${plural(
                { count: activePreset.seats.length },
                {
                  one: part`${{ count: activePreset.seats.length }} agent`,
                  other: part`${{ count: activePreset.seats.length }} agents`,
                },
              )}`}
            </Text>
          </View>
        </View>
        <View className="flex-row items-center gap-2">
          {props.onOpenAdvanced ? (
            <Pressable
              accessibilityRole="button"
              onPress={props.onOpenAdvanced}
              className="rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.06)",
              }}
            >
              <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                {gt`Customize`}
              </Text>
            </Pressable>
          ) : null}
          {props.onDismiss ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Exit team group chat mode`}
              onPress={props.onDismiss}
              hitSlop={6}
              className="size-6 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView
                name="xmark"
                size={12}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      <View className="flex-row flex-wrap gap-1.5">
        {presets.map((preset) => {
          const selected = activePreset.id === preset.id;
          return (
            <Pressable
              key={preset.id}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onSelectPreset(preset.id);
              }}
              className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-75"
              style={{
                borderColor: selected
                  ? isDark
                    ? "rgba(167, 139, 250, 0.70)"
                    : "rgba(124, 58, 237, 0.45)"
                  : isDark
                    ? "rgba(255, 255, 255, 0.14)"
                    : "rgba(15, 23, 42, 0.12)",
                backgroundColor: selected
                  ? isDark
                    ? "rgba(139, 92, 246, 0.26)"
                    : "rgba(124, 58, 237, 0.12)"
                  : isDark
                    ? "rgba(255, 255, 255, 0.06)"
                    : "rgba(15, 23, 42, 0.04)",
              }}
            >
              <SymbolView
                name={preset.icon}
                size={12}
                tintColor={selected ? (isDark ? "#DDD6FE" : "#6D28D9") : undefined}
                tintColorClassName={selected ? undefined : "accent-foreground-muted"}
                type="monochrome"
              />
              <Text
                className="text-xs font-t3-semibold"
                style={{
                  color: selected
                    ? isDark
                      ? "#EDE9FE"
                      : "#6D28D9"
                    : isDark
                      ? "rgba(255, 255, 255, 0.84)"
                      : "rgba(15, 23, 42, 0.78)",
                }}
              >
                {preset.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View className="flex-row flex-wrap items-center gap-2">
        {activePreset.seats.map((seat, index) => {
          const accent = seatAccentColor(index, isDark);
          return (
            <View key={seat.id} className="flex-row items-center gap-1.5">
              <View
                className="size-5 items-center justify-center rounded-full"
                style={{ backgroundColor: `${accent}30` }}
              >
                <Text className="text-[10px] font-t3-bold" style={{ color: accent }}>
                  {seat.id.slice(0, 1).toUpperCase()}
                </Text>
              </View>
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {`@${seat.id}${!props.isLocalMobileHost && seat.writer ? ` · ${gt`Writer`}` : ""}`}
              </Text>
            </View>
          );
        })}
      </View>

      {!props.compact ? (
        <Text className="text-xs text-foreground-muted">
          <T>
            Send a message below to start a live multi-agent conversation right inside this chat.
          </T>
        </Text>
      ) : null}
    </View>
  );

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={20}
        blurRadius={16}
        refraction={0.18}
        shadeColor={Platform.OS === "android" && isDark ? "rgba(10, 13, 22, 0.56)" : undefined}
        rimColor={isDark ? "rgba(167, 139, 250, 0.30)" : "rgba(124, 58, 237, 0.22)"}
        className="w-full overflow-hidden"
      >
        {cardInner}
      </GlassSurface>
    );
  }

  return (
    <View className="w-full overflow-hidden rounded-[20px] border border-border-subtle bg-grouped-card">
      {cardInner}
    </View>
  );
}

export function ThreadInlineTeamBoard(props: {
  readonly environmentId: EnvironmentId;
  readonly board: BoardState | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly isLocalMobileHost: boolean;
  readonly teamModeActive: boolean;
  readonly presetId: AgentBoardPresetId;
  readonly pending: boolean;
  readonly canManage: boolean;
  readonly nowMs: number;
  readonly onSelectPreset: (presetId: AgentBoardPresetId) => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  readonly onRatePost: (postId: string, rating: boolean | null) => void;
  readonly onInsertMention: (handle: string) => void;
  readonly onOpenAgentThread: (threadId: ThreadId) => void;
  readonly onOpenBoardSettings: (boardId?: string) => void;
  readonly onDismissSetup: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const markdownStyles = useMarkdownPreviewStyles();

  if (!props.board) {
    if (!props.teamModeActive) return null;
    return (
      <View className="px-4 pb-4 pt-3">
        <ThreadTeamModeSetupStrip
          presetId={props.presetId}
          isLocalMobileHost={props.isLocalMobileHost}
          onSelectPreset={props.onSelectPreset}
          onOpenAdvanced={() => props.onOpenBoardSettings()}
          onDismiss={props.onDismissSetup}
        />
      </View>
    );
  }

  const board = props.board;
  const seatIndexById = new Map<string, number>();
  const seatById = new Map<string, BoardSeat>();
  board.config.seats.forEach((seat, index) => {
    seatIndexById.set(seat.id.toLowerCase(), index);
    seatById.set(seat.id.toLowerCase(), seat);
  });
  const agentTurnCount = board.posts.filter((post) => post.author !== "user").length;
  const remainingDeadlineMs =
    board.config.deadline > props.nowMs ? board.config.deadline - props.nowMs : 0;
  const activeSeatIndex = board.active ? (seatIndexById.get(board.active.toLowerCase()) ?? 0) : 0;
  const activeSeatColor = seatAccentColor(activeSeatIndex, isDark);

  const renderPost = (post: BoardPost) => {
    const isUser = post.author === "user";
    if (isUser) {
      return (
        <View
          key={post.id}
          className="ml-8 self-end rounded-2xl px-3.5 py-2.5"
          style={{
            backgroundColor: isDark ? "rgba(59, 130, 246, 0.24)" : "rgba(37, 99, 235, 0.14)",
            borderWidth: 1,
            borderColor: isDark ? "rgba(96, 165, 250, 0.34)" : "rgba(37, 99, 235, 0.24)",
          }}
        >
          <View className="mb-1 flex-row items-center justify-between gap-3">
            <Text
              className="text-[11px] font-t3-semibold"
              style={{ color: isDark ? "#93C5FD" : "#1D4ED8" }}
            >
              {gt`You`}
            </Text>
            <Text className="text-[10px] tabular-nums text-foreground-muted">
              {formatShortTime(post.at)}
            </Text>
          </View>
          <Text selectable className="text-sm leading-5 text-foreground">
            {post.text}
          </Text>
        </View>
      );
    }

    const seatIdx = seatIndexById.get(post.author.toLowerCase()) ?? 0;
    const seat = seatById.get(post.author.toLowerCase());
    const accent = seatAccentColor(seatIdx, isDark);
    const modelText = seat
      ? seatModelBadge(seat, props.serverConfig)
      : (post.modelSelection?.model ?? null);

    const bubbleBody = (
      <View className="gap-2 p-3.5">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <View
              className="size-7 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: `${accent}2E` }}
            >
              <Text className="text-xs font-t3-bold" style={{ color: accent }}>
                {post.author.slice(0, 1).toUpperCase()}
              </Text>
            </View>
            <View className="min-w-0 flex-1">
              <View className="flex-row items-center gap-1.5">
                <Text className="text-sm font-t3-bold" style={{ color: accent }} numberOfLines={1}>
                  {`@${post.author}`}
                </Text>
                {seat?.writer ? (
                  <View
                    className="rounded-full px-1.5 py-0.5"
                    style={{
                      backgroundColor: isDark
                        ? "rgba(52, 211, 153, 0.16)"
                        : "rgba(5, 150, 105, 0.12)",
                    }}
                  >
                    <Text
                      className="text-[10px] font-t3-semibold"
                      style={{ color: isDark ? "#34D399" : "#059669" }}
                    >
                      {gt`Writer`}
                    </Text>
                  </View>
                ) : null}
              </View>
              {modelText ? (
                <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                  {modelText}
                </Text>
              ) : null}
            </View>
          </View>
          <View className="items-end">
            <Text className="text-[10px] tabular-nums text-foreground-muted">
              {formatShortTime(post.at)}
            </Text>
            {post.tokens !== undefined && post.tokens > 0 ? (
              <Text className="text-[10px] tabular-nums text-foreground-muted">
                {formatBoardTokenCount(post.tokens, locale)}
              </Text>
            ) : null}
          </View>
        </View>

        <SelectableMarkdownText markdown={post.text} textStyle={markdownStyles.nativeTextStyle} />

        <View className="flex-row items-center justify-between gap-2 pt-1">
          <View className="flex-row items-center gap-1.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Mark helpful`}
              disabled={!props.canManage || props.pending}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onRatePost(post.id, post.rating === true ? null : true);
              }}
              className="flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor:
                  post.rating === true
                    ? isDark
                      ? "rgba(52, 211, 153, 0.24)"
                      : "rgba(5, 150, 105, 0.14)"
                    : isDark
                      ? "rgba(255,255,255,0.07)"
                      : "rgba(15,23,42,0.05)",
              }}
            >
              <SymbolView
                name="checkmark"
                size={12}
                tintColor={post.rating === true ? (isDark ? "#34D399" : "#059669") : undefined}
                tintColorClassName={post.rating === true ? undefined : "accent-foreground-muted"}
                type="monochrome"
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Mark unhelpful`}
              disabled={!props.canManage || props.pending}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onRatePost(post.id, post.rating === false ? null : false);
              }}
              className="flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor:
                  post.rating === false
                    ? isDark
                      ? "rgba(248, 113, 113, 0.22)"
                      : "rgba(220, 38, 38, 0.12)"
                    : isDark
                      ? "rgba(255,255,255,0.07)"
                      : "rgba(15,23,42,0.05)",
              }}
            >
              <SymbolView
                name="xmark"
                size={12}
                tintColor={post.rating === false ? (isDark ? "#F87171" : "#DC2626") : undefined}
                tintColorClassName={post.rating === false ? undefined : "accent-foreground-muted"}
                type="monochrome"
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                props.onInsertMention(post.author);
              }}
              className="rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.05)",
              }}
            >
              <Text className="text-[11px] font-t3-medium text-foreground-muted">{gt`Reply`}</Text>
            </Pressable>
          </View>

          {post.threadId ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                props.onOpenAgentThread(post.threadId!);
              }}
              className="flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(255,255,255,0.07)" : "rgba(15,23,42,0.05)",
              }}
            >
              <Text className="text-[11px] font-t3-medium text-foreground-muted">
                {gt`Agent log`}
              </Text>
              <SymbolView
                name="arrow.up.right"
                size={10}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          ) : null}
        </View>
      </View>
    );

    if (Platform.OS === "android" || Platform.OS === "ios") {
      return (
        <GlassSurface
          key={post.id}
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={20}
          blurRadius={16}
          refraction={0.16}
          shadeColor={Platform.OS === "android" && isDark ? "rgba(10, 13, 22, 0.54)" : undefined}
          rimColor={`${accent}44`}
          className="overflow-hidden"
        >
          {bubbleBody}
        </GlassSurface>
      );
    }

    return (
      <View
        key={post.id}
        className="overflow-hidden rounded-[20px] border bg-grouped-card"
        style={{ borderColor: `${accent}44` }}
      >
        {bubbleBody}
      </View>
    );
  };

  return (
    <View className="gap-3 px-4 pb-6 pt-3">
      <View className="flex-row items-center gap-2.5 py-1">
        <View
          className="flex-1"
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: isDark ? "rgba(167, 139, 250, 0.36)" : "rgba(124, 58, 237, 0.25)",
          }}
        />
        <View
          className="flex-row items-center gap-1.5 rounded-full px-3 py-1"
          style={{
            backgroundColor: isDark ? "rgba(139, 92, 246, 0.20)" : "rgba(124, 58, 237, 0.12)",
          }}
        >
          <SymbolView
            name="bubble.left.and.bubble.right"
            size={12}
            tintColor={isDark ? "#DDD6FE" : "#6D28D9"}
            type="monochrome"
          />
          <Text
            className="text-xs font-t3-semibold"
            style={{ color: isDark ? "#EDE9FE" : "#6D28D9" }}
          >
            {gt`Team group chat · ${plural(
              { count: board.config.seats.filter((seat) => seat.enabled).length },
              {
                one: part`${{ count: board.config.seats.filter((seat) => seat.enabled).length }} agent`,
                other: part`${{ count: board.config.seats.filter((seat) => seat.enabled).length }} agents`,
              },
            )}`}
          </Text>
        </View>
        <View
          className="flex-1"
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: isDark ? "rgba(167, 139, 250, 0.36)" : "rgba(124, 58, 237, 0.25)",
          }}
        />
      </View>

      <View
        className="flex-row flex-wrap items-center justify-between gap-2 rounded-2xl px-3.5 py-2.5"
        style={{
          backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.04)",
          borderWidth: 1,
          borderColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.08)",
        }}
      >
        <View className="flex-row flex-wrap items-center gap-2">
          <BoardStatusPill status={board.status} />
          <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
            {`${agentTurnCount}/${board.config.maxTurns}`}
          </Text>
          {remainingDeadlineMs > 0 ? (
            <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
              {`· ${formatCountdownCompact(remainingDeadlineMs)}`}
            </Text>
          ) : null}
        </View>

        <View className="flex-row items-center gap-1.5">
          {board.status === "running" ? (
            <Pressable
              accessibilityRole="button"
              disabled={!props.canManage || props.pending}
              onPress={props.onPause}
              className="rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.07)",
              }}
            >
              <Text className="text-xs font-t3-semibold text-foreground">{gt`Pause`}</Text>
            </Pressable>
          ) : board.status === "paused" ? (
            <Pressable
              accessibilityRole="button"
              disabled={!props.canManage || props.pending}
              onPress={props.onResume}
              className="rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(59, 130, 246, 0.28)" : "rgba(37, 99, 235, 0.14)",
              }}
            >
              <Text
                className="text-xs font-t3-semibold"
                style={{ color: isDark ? "#DBEAFE" : "#1D4ED8" }}
              >
                {gt`Resume`}
              </Text>
            </Pressable>
          ) : null}
          {board.status === "running" || board.status === "paused" ? (
            <Pressable
              accessibilityRole="button"
              disabled={!props.canManage || props.pending}
              onPress={props.onStop}
              className="rounded-full px-2.5 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(239, 68, 68, 0.22)" : "rgba(220, 38, 38, 0.12)",
              }}
            >
              <Text
                className="text-xs font-t3-semibold"
                style={{ color: isDark ? "#FCA5A5" : "#DC2626" }}
              >
                {gt`Stop`}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Configure team and timer`}
            onPress={() => props.onOpenBoardSettings(board.id)}
            className="size-7 items-center justify-center rounded-full active:opacity-70"
            style={{
              backgroundColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.07)",
            }}
          >
            <SymbolView
              name="slider.horizontal.3"
              size={13}
              tintColorClassName="accent-foreground"
              type="monochrome"
            />
          </Pressable>
        </View>
      </View>

      <View className="flex-row flex-wrap items-center gap-1.5">
        {board.config.seats
          .filter((seat) => seat.enabled)
          .map((seat, index) => {
            const accent = seatAccentColor(index, isDark);
            const isSpeaking = board.active?.toLowerCase() === seat.id.toLowerCase();
            return (
              <Pressable
                key={seat.id}
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onInsertMention(seat.id);
                }}
                className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-75"
                style={{
                  borderColor: isSpeaking ? accent : `${accent}44`,
                  backgroundColor: isSpeaking ? `${accent}2A` : `${accent}14`,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: isSpeaking ? "#34D399" : accent,
                  }}
                />
                <Text className="text-xs font-t3-semibold" style={{ color: accent }}>
                  {`@${seat.id}`}
                </Text>
              </Pressable>
            );
          })}
      </View>

      {board.posts.map(renderPost)}

      {board.status === "running" ? (
        <View
          className="flex-row items-center gap-2.5 rounded-2xl px-3.5 py-2.5"
          style={{
            backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.04)",
            borderWidth: 1,
            borderColor: `${activeSeatColor}44`,
          }}
        >
          <AppActivityIndicator size="small" />
          <View className="min-w-0 flex-1">
            <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
              {board.active
                ? gt`@${{ handle: board.active }} is working and writing a reply…`
                : gt`Coordinating next agent…`}
            </Text>
            {board.queue.length > 0 ? (
              <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                {gt`Up next: ${{ handles: board.queue.map((id) => `@${id}`).join(", ") }}`}
              </Text>
            ) : null}
          </View>
        </View>
      ) : board.reason ? (
        <Text className="px-1 text-xs text-foreground-muted">{board.reason}</Text>
      ) : null}
    </View>
  );
}
