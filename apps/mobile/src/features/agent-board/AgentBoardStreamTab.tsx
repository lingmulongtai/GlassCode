import type { BoardPost, BoardState } from "@t3tools/contracts/agentBoard";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { ModelOption } from "../../lib/modelOptions";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AgentBotAvatar } from "./AgentBotAvatar";
import {
  formatClockTime,
  formatCountdownCompact,
  insertSeatMention,
  seatAccentColor,
  splitPostMentions,
  type PoolBudgetProjection,
} from "./agentBoard.logic";
import {
  BoardGlassCard,
  BoardInsetBox,
  formatBoardDurationMs,
  formatBoardModelSummary,
  formatBoardTokenCount,
} from "./AgentBoardPrimitives";

function PostBodyText(props: {
  readonly text: string;
  readonly knownHandles: ReadonlySet<string>;
  readonly mentionColor: string;
}) {
  const segments = splitPostMentions(props.text, props.knownHandles);
  return (
    <Text className="text-sm leading-relaxed text-foreground" selectable>
      {segments.map((segment) =>
        segment.isMention ? (
          <Text
            key={`m:${segment.offset}`}
            className="text-sm font-t3-semibold"
            style={{ color: props.mentionColor }}
          >
            {segment.text}
          </Text>
        ) : (
          <Text key={`p:${segment.offset}`} className="text-sm text-foreground">
            {segment.text}
          </Text>
        ),
      )}
    </Text>
  );
}

function BoardPostRow(props: {
  readonly post: BoardPost;
  readonly seatIndex: number;
  readonly knownHandles: ReadonlySet<string>;
  readonly modelOptions: readonly ModelOption[];
  readonly canManage: boolean;
  readonly pending: boolean;
  readonly locale: string;
  readonly isLast: boolean;
  readonly onRate: (postId: string, rating: boolean | null) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { post } = props;
  const isUser = post.author === "user";
  const authorColor = isUser
    ? isDark
      ? "#e2e8f0"
      : "#1e293b"
    : seatAccentColor(Math.max(0, props.seatIndex), isDark);
  const mentionColor = isDark ? "#c0b4ff" : "#5b3df5";
  const modelLabel = post.modelSelection
    ? formatBoardModelSummary(post.modelSelection, props.modelOptions).fullLabel
    : null;
  const timestamp = formatClockTime(post.at);

  const metaParts: string[] = [];
  if (post.tokens !== undefined && post.tokens > 0) {
    metaParts.push(gt`${{ tokens: formatBoardTokenCount(post.tokens, props.locale) }} tok`);
  }
  if (post.durationMs !== undefined && post.durationMs > 0) {
    metaParts.push(formatBoardDurationMs(post.durationMs));
  }

  return (
    <View
      className="flex-row gap-3 py-3"
      style={
        !props.isLast
          ? {
              borderBottomWidth: StyleSheet.hairlineWidth,
              borderBottomColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.08)",
            }
          : undefined
      }
    >
      {isUser ? (
        <View
          className="size-9 shrink-0 items-center justify-center rounded-xl"
          style={{
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15, 23, 42, 0.07)",
          }}
        >
          <SymbolView
            name="person.fill"
            size={16}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </View>
      ) : (
        <AgentBotAvatar index={Math.max(0, props.seatIndex)} size={36} />
      )}

      <View className="min-w-0 flex-1 gap-1.5">
        <View className="flex-row flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <View className="min-w-0 flex-row flex-wrap items-center gap-1.5">
            <Text className="text-sm font-t3-bold" style={{ color: authorColor }}>
              {isUser ? gt`You` : `@${post.author}`}
            </Text>
            {modelLabel ? (
              <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                {modelLabel}
              </Text>
            ) : null}
          </View>
          <Text className="text-2xs tabular-nums text-foreground-tertiary">{timestamp}</Text>
        </View>

        <PostBodyText
          text={post.text}
          knownHandles={props.knownHandles}
          mentionColor={mentionColor}
        />

        {!isUser || metaParts.length > 0 ? (
          <View className="mt-1 flex-row flex-wrap items-center justify-between gap-2">
            <View className="flex-row flex-wrap items-center gap-1.5">
              {!isUser ? (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Mark reply from @${{ handle: post.author }} as helpful`}
                    accessibilityState={{
                      selected: post.rating === true,
                      disabled: !props.canManage || props.pending,
                    }}
                    disabled={!props.canManage || props.pending}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onRate(post.id, post.rating === true ? null : true);
                    }}
                    className="min-h-8 flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70 disabled:opacity-45"
                    style={{
                      backgroundColor:
                        post.rating === true
                          ? isDark
                            ? "rgba(112, 223, 194, 0.2)"
                            : "rgba(5, 150, 105, 0.14)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.06)"
                            : "rgba(15, 23, 42, 0.05)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor:
                        post.rating === true
                          ? isDark
                            ? "rgba(112, 223, 194, 0.45)"
                            : "rgba(5, 150, 105, 0.36)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.12)"
                            : "rgba(15, 23, 42, 0.1)",
                    }}
                  >
                    <SymbolView
                      name={post.rating === true ? "checkmark.circle.fill" : "checkmark.circle"}
                      size={13}
                      tintColor={
                        post.rating === true
                          ? isDark
                            ? "#70dfc2"
                            : "#047857"
                          : isDark
                            ? "#94a3b8"
                            : "#64748b"
                      }
                      type="monochrome"
                    />
                    <Text
                      className="text-2xs font-t3-semibold"
                      style={{
                        color:
                          post.rating === true
                            ? isDark
                              ? "#70dfc2"
                              : "#047857"
                            : isDark
                              ? "#cbd5e1"
                              : "#475569",
                      }}
                    >
                      <T>Helpful</T>
                    </Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Mark reply from @${{ handle: post.author }} as not helpful`}
                    accessibilityState={{
                      selected: post.rating === false,
                      disabled: !props.canManage || props.pending,
                    }}
                    disabled={!props.canManage || props.pending}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onRate(post.id, post.rating === false ? null : false);
                    }}
                    className="min-h-8 flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70 disabled:opacity-45"
                    style={{
                      backgroundColor:
                        post.rating === false
                          ? isDark
                            ? "rgba(255, 194, 124, 0.2)"
                            : "rgba(217, 119, 6, 0.14)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.06)"
                            : "rgba(15, 23, 42, 0.05)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor:
                        post.rating === false
                          ? isDark
                            ? "rgba(255, 194, 124, 0.45)"
                            : "rgba(217, 119, 6, 0.36)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.12)"
                            : "rgba(15, 23, 42, 0.1)",
                    }}
                  >
                    <SymbolView
                      name={post.rating === false ? "xmark.circle.fill" : "xmark.circle"}
                      size={13}
                      tintColor={
                        post.rating === false
                          ? isDark
                            ? "#ffc27c"
                            : "#b45309"
                          : isDark
                            ? "#94a3b8"
                            : "#64748b"
                      }
                      type="monochrome"
                    />
                    <Text
                      className="text-2xs font-t3-semibold"
                      style={{
                        color:
                          post.rating === false
                            ? isDark
                              ? "#ffc27c"
                              : "#b45309"
                            : isDark
                              ? "#cbd5e1"
                              : "#475569",
                      }}
                    >
                      <T>Needs work</T>
                    </Text>
                  </Pressable>
                </>
              ) : null}

              {post.threadId ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Open thread for @${{ handle: post.author }}`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    if (post.threadId) props.onOpenThread(post.threadId);
                  }}
                  className="min-h-8 flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-70"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.06)"
                      : "rgba(15, 23, 42, 0.05)",
                  }}
                >
                  <SymbolView
                    name="arrow.up.right"
                    size={12}
                    tintColorClassName="accent-primary"
                    type="monochrome"
                  />
                  <Text className="text-2xs font-t3-semibold text-primary">
                    <T>Thread</T>
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {metaParts.length > 0 ? (
              <Text className="text-2xs tabular-nums text-foreground-tertiary">
                {metaParts.join(" · ")}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function AgentBoardStreamTab(props: {
  readonly board: BoardState;
  readonly modelOptions: readonly ModelOption[];
  readonly poolProjections: readonly PoolBudgetProjection[];
  readonly nowMs: number;
  readonly pending: boolean;
  readonly canManage: boolean;
  readonly onPost: (text: string) => Promise<boolean>;
  readonly onRate: (postId: string, rating: boolean | null) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenTimer: () => void;
  readonly onOpenAuto: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { board } = props;

  const [draft, setDraft] = useState("");
  const [mentionPickerOpen, setMentionPickerOpen] = useState(false);

  const seatIndexById = new Map<string, number>();
  const knownHandles = new Set<string>();
  board.config.seats.forEach((seat, index) => {
    seatIndexById.set(seat.id, index);
    knownHandles.add(seat.id);
  });

  const enabledSeats = board.config.seats.filter((seat) => seat.enabled);
  const agentTurnCount = board.posts.filter((post) => post.author !== "user").length;
  const canPost = props.canManage && board.status !== "stopped" && board.posts.length < 150;
  const activeSeatIndex = board.active ? (seatIndexById.get(board.active) ?? 0) : -1;

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || !canPost || props.pending) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const ok = await props.onPost(trimmed);
    if (ok) {
      setDraft("");
      setMentionPickerOpen(false);
    }
  };

  const deadlineMs = board.config.deadline;
  const deadlineRemainingMs = deadlineMs > 0 ? Math.max(0, deadlineMs - props.nowMs) : 0;
  const overBudgetPools = props.poolProjections.filter((entry) => entry.overBudget);
  const totalPlannedTokens = props.poolProjections.reduce(
    (sum, entry) => sum + entry.plannedTokens,
    0,
  );

  return (
    <View className="gap-3">
      <BoardGlassCard className="gap-2 p-4">
        <View className="flex-row items-center justify-between gap-2 pb-1">
          <Text className="text-base font-t3-bold text-foreground">
            <T>Collaboration</T>
          </Text>
          <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
            {gt`${{ done: agentTurnCount }} / ${{ max: board.config.maxTurns }} turns`}
          </Text>
        </View>

        {board.active ? (
          <BoardInsetBox className="flex-row items-center justify-between gap-3">
            <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
              <AgentBotAvatar index={Math.max(0, activeSeatIndex)} size={32} live />
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
                  {gt`@${{ handle: board.active }} is taking a turn…`}
                </Text>
                {board.queue.length > 0 ? (
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {gt`Up next: ${{ handles: board.queue.map((handle) => `@${handle}`).join(", ") }}`}
                  </Text>
                ) : null}
              </View>
            </View>
            {board.activeThreadId ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  if (board.activeThreadId) props.onOpenThread(board.activeThreadId);
                }}
                className="flex-row items-center gap-1 rounded-full bg-subtle-strong px-2.5 py-1.5 active:opacity-70"
              >
                <AppActivityIndicator size="small" />
                <Text className="text-xs font-t3-semibold text-primary">
                  <T>View</T>
                </Text>
              </Pressable>
            ) : (
              <AppActivityIndicator size="small" />
            )}
          </BoardInsetBox>
        ) : board.queue.length > 0 ? (
          <BoardInsetBox className="flex-row items-center gap-2">
            <SymbolView
              name="clock"
              size={14}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
              {gt`Queued: ${{ handles: board.queue.map((handle) => `@${handle}`).join(", ") }}`}
            </Text>
          </BoardInsetBox>
        ) : null}

        {board.posts.length === 0 ? (
          <View className="items-center gap-1.5 py-6">
            <SymbolView
              name="bubble.left.and.bubble.right"
              size={24}
              tintColorClassName="accent-foreground-tertiary"
              type="monochrome"
            />
            <Text className="text-center text-sm font-t3-medium text-foreground-muted">
              {board.status === "running"
                ? gt`Waiting for the first update from the team…`
                : gt`No updates yet. Post an instruction or resume the board.`}
            </Text>
          </View>
        ) : (
          <View>
            {board.posts.map((post, index) => (
              <BoardPostRow
                key={post.id}
                post={post}
                seatIndex={seatIndexById.get(post.author) ?? index}
                knownHandles={knownHandles}
                modelOptions={props.modelOptions}
                canManage={props.canManage}
                pending={props.pending}
                locale={locale}
                isLast={index === board.posts.length - 1}
                onRate={props.onRate}
                onOpenThread={props.onOpenThread}
              />
            ))}
          </View>
        )}

        {canPost ? (
          <View className="mt-2 gap-2 pt-2">
            {mentionPickerOpen ? (
              <View className="flex-row flex-wrap gap-1.5">
                {enabledSeats.map((seat, index) => {
                  const color = seatAccentColor(seatIndexById.get(seat.id) ?? index, isDark);
                  return (
                    <Pressable
                      key={seat.id}
                      accessibilityRole="button"
                      accessibilityLabel={gt`Mention @${{ handle: seat.id }}`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setDraft((current) => insertSeatMention(current, seat.id));
                        setMentionPickerOpen(false);
                      }}
                      className="rounded-full px-2.5 py-1.5 active:opacity-70"
                      style={{
                        backgroundColor: themeColorWithAlpha(color, isDark ? 0.16 : 0.12),
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: themeColorWithAlpha(color, isDark ? 0.36 : 0.3),
                      }}
                    >
                      <Text className="text-xs font-t3-semibold" style={{ color }}>
                        {`@${seat.id}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View
              className="flex-row items-end gap-2 rounded-2xl px-2.5 py-2"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.04)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)",
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Mention a seat`}
                accessibilityState={{ expanded: mentionPickerOpen }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setMentionPickerOpen((open) => !open);
                }}
                className="size-9 items-center justify-center rounded-xl active:opacity-70"
                style={{
                  backgroundColor: mentionPickerOpen
                    ? isDark
                      ? "rgba(189, 163, 255, 0.2)"
                      : "rgba(91, 61, 245, 0.12)"
                    : "transparent",
                }}
              >
                <SymbolView
                  name="at"
                  size={17}
                  tintColorClassName={
                    mentionPickerOpen ? "accent-primary" : "accent-foreground-muted"
                  }
                  type="monochrome"
                />
              </Pressable>

              <AppTextInput
                value={draft}
                onChangeText={setDraft}
                multiline
                maxLength={4000}
                placeholder={gt`Steer the board or @mention a seat…`}
                accessibilityLabel={gt`Post a message to the agent board`}
                className="max-h-28 min-h-9 flex-1 py-1.5 text-sm text-foreground"
              />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Post to board`}
                accessibilityState={{ disabled: draft.trim().length === 0 || props.pending }}
                disabled={draft.trim().length === 0 || props.pending}
                onPress={() => void handleSubmit()}
                className="size-9 items-center justify-center rounded-xl bg-primary active:opacity-75 disabled:opacity-35"
              >
                <SymbolView
                  name="arrow.up"
                  size={16}
                  tintColorClassName="accent-primary-foreground"
                  type="monochrome"
                />
              </Pressable>
            </View>
          </View>
        ) : null}
      </BoardGlassCard>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open board timer`}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onOpenTimer();
        }}
        className="active:opacity-80"
      >
        <BoardGlassCard className="flex-row items-center gap-3 p-4">
          <View className="size-9 items-center justify-center rounded-xl bg-subtle-strong">
            <SymbolView
              name="clock"
              size={18}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
              {deadlineMs > 0
                ? deadlineRemainingMs > 0
                  ? gt`Stops by ${{ time: formatClockTime(deadlineMs) }} · ${{ left: formatCountdownCompact(deadlineRemainingMs) }} left`
                  : gt`Deadline reached (${{ time: formatClockTime(deadlineMs) }})`
                : gt`No deadline set`}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              <T>Set a stop time or align with a provider reset window</T>
            </Text>
          </View>
          <SymbolView
            name="chevron.right"
            size={13}
            tintColorClassName="accent-foreground-tertiary"
            type="monochrome"
          />
        </BoardGlassCard>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Open auto-assign and budgets`}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onOpenAuto();
        }}
        className="active:opacity-80"
      >
        <BoardGlassCard className="flex-row items-center gap-3 p-4">
          <View className="size-9 items-center justify-center rounded-xl bg-subtle-strong">
            <SymbolView
              name="gauge.medium"
              size={18}
              tintColorClassName={
                overBudgetPools.length > 0 ? "accent-warning-foreground" : "accent-primary"
              }
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
              {board.config.autoAssign
                ? gt`Auto-assign on · ${{ reserve: board.config.reservePercent }}% reserve`
                : gt`Manual turn order · ${{ reserve: board.config.reservePercent }}% reserve`}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {overBudgetPools.length > 0
                ? gt`${plural(
                    { count: overBudgetPools.length },
                    {
                      one: part`${{ count: overBudgetPools.length }} pool exceeds allocatable budget`,
                      other: part`${{ count: overBudgetPools.length }} pools exceed allocatable budget`,
                    },
                  )}`
                : props.poolProjections.length > 0
                  ? gt`~${{ tokens: formatBoardTokenCount(totalPlannedTokens, locale) }} tok estimated per cycle`
                  : gt`Optional token budgets not configured`}
            </Text>
          </View>
          <SymbolView
            name="chevron.right"
            size={13}
            tintColorClassName="accent-foreground-tertiary"
            type="monochrome"
          />
        </BoardGlassCard>
      </Pressable>
    </View>
  );
}
