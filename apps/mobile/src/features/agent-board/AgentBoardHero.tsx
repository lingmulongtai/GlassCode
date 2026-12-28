import { currentBoardGoal } from "@t3tools/shared/agentBoard";
import type { BoardState } from "@t3tools/contracts/agentBoard";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AgentBotAvatar, type AgentBotMark } from "./AgentBotAvatar";
import { seatAccentColor } from "./agentBoard.logic";
import { BoardGlassCard, BoardInsetBox, BoardStatusPill } from "./AgentBoardPrimitives";

export function AgentBoardHero(props: {
  readonly board: BoardState;
  readonly environmentLabel: string;
  readonly projectTitle: string;
  readonly isLocalMobileHost: boolean;
  readonly pending: boolean;
  readonly canManage: boolean;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  readonly onNewBoard: () => void;
  readonly onSelectSeat: (index: number) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onOpenTimer: () => void;
  readonly onOpenAuto: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { board, canManage, pending } = props;
  const postedHandles = new Set(
    board.posts.filter((post) => post.author !== "user").map((post) => post.author),
  );
  const queuedHandles = new Set(board.queue);

  const confirmStop = () => {
    Dialog.confirm({
      title: gt`Stop this board?`,
      message: gt`Stopping permanently ends this board. You can still read past posts or start a new board.`,
      confirmText: gt({ context: "verb, stops an agent board" })`Stop`,
      destructive: true,
      onConfirm: props.onStop,
    });
  };

  const reasonText = board.reason.trim();
  const isDeadlineReason = reasonText.toLowerCase().includes("deadline");
  const isBudgetReason = reasonText.toLowerCase().includes("budget");

  return (
    <BoardGlassCard className="gap-4 p-4">
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
          <View
            className="max-w-full flex-row items-center gap-1.5 rounded-full px-2.5 py-1"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
            }}
          >
            <SymbolView
              name={props.isLocalMobileHost ? "iphone" : "desktopcomputer"}
              size={12}
              tintColorClassName="accent-foreground-secondary"
              type="monochrome"
            />
            <Text
              className="shrink text-xs font-t3-medium text-foreground-secondary"
              numberOfLines={1}
            >
              {`${props.environmentLabel} · ${props.projectTitle}`}
            </Text>
          </View>
          {props.isLocalMobileHost ? (
            <View
              className="rounded-full px-2 py-0.5"
              style={{
                backgroundColor: isDark ? "rgba(120, 196, 255, 0.14)" : "rgba(29, 116, 216, 0.1)",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: isDark ? "rgba(120, 196, 255, 0.3)" : "rgba(29, 116, 216, 0.24)",
              }}
            >
              <Text
                className="text-2xs font-t3-semibold"
                style={{ color: isDark ? "#78c4ff" : "#1d74d8" }}
              >
                <T>Discussion only</T>
              </Text>
            </View>
          ) : null}
        </View>
        <BoardStatusPill status={board.status} />
      </View>

      <Text className="text-lg font-t3-bold leading-snug text-foreground" selectable>
        {currentBoardGoal(board)}
      </Text>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 14, paddingVertical: 4, paddingHorizontal: 2 }}
      >
        {board.config.seats.map((seat, index) => {
          const isActive = board.active === seat.id;
          const isQueued = queuedHandles.has(seat.id);
          const hasPosted = postedHandles.has(seat.id);
          const mark: AgentBotMark | undefined = isActive
            ? "active"
            : !seat.enabled
              ? "paused"
              : board.status === "done" && hasPosted
                ? "done"
                : seat.writer
                  ? "writer"
                  : isQueued
                    ? "queued"
                    : hasPosted
                      ? "done"
                      : undefined;
          const accent = seatAccentColor(index, isDark);
          const subtitle = !seat.enabled
            ? gt({ context: "seat is disabled" })`Off`
            : isActive
              ? gt({ context: "seat is running a turn" })`Working`
              : seat.writer
                ? gt({ context: "seat can edit files" })`Writer`
                : gt({ context: "seat reviews without editing" })`Review`;

          return (
            <Pressable
              key={seat.id}
              accessibilityRole="button"
              accessibilityLabel={gt`Seat @${{ handle: seat.id }}, ${{ role: subtitle }}`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onSelectSeat(index);
              }}
              className="w-[68px] items-center gap-1 active:opacity-70"
            >
              <AgentBotAvatar
                index={index}
                size={50}
                circular
                live={isActive}
                disabled={!seat.enabled}
                mark={mark}
              />
              <Text
                className="text-xs font-t3-semibold text-foreground"
                style={isActive ? { color: accent } : undefined}
                numberOfLines={1}
              >
                {seat.id}
              </Text>
              <Text
                className="text-2xs text-foreground-muted"
                style={isActive ? { color: accent } : undefined}
                numberOfLines={1}
              >
                {subtitle}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {reasonText.length > 0 ? (
        <BoardInsetBox className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <SymbolView
              name="exclamationmark.triangle"
              size={15}
              tintColorClassName="accent-warning-foreground"
              type="monochrome"
            />
            <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground">
              {reasonText}
            </Text>
          </View>
          {isDeadlineReason ? (
            <Pressable
              accessibilityRole="button"
              onPress={props.onOpenTimer}
              className="rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-70"
            >
              <Text className="text-xs font-t3-semibold text-primary">
                <T>Extend</T>
              </Text>
            </Pressable>
          ) : isBudgetReason ? (
            <Pressable
              accessibilityRole="button"
              onPress={props.onOpenAuto}
              className="rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-70"
            >
              <Text className="text-xs font-t3-semibold text-primary">
                <T>Budgets</T>
              </Text>
            </Pressable>
          ) : null}
        </BoardInsetBox>
      ) : null}

      <View className="flex-row flex-wrap items-center gap-2">
        {board.status === "running" ? (
          <>
            <Button
              label={gt({ context: "verb, pauses an agent board" })`Pause`}
              icon="pause.fill"
              tone="primary"
              size="compact"
              loading={pending}
              disabled={!canManage}
              onPress={props.onPause}
            />
            <Button
              label={gt({ context: "verb, stops an agent board" })`Stop`}
              icon="stop.fill"
              tone="danger"
              size="compact"
              disabled={!canManage || pending}
              onPress={confirmStop}
            />
          </>
        ) : board.status === "paused" || board.status === "failed" || board.status === "done" ? (
          <>
            <Button
              label={gt({ context: "verb, resumes an agent board" })`Resume`}
              icon="play.fill"
              tone="primary"
              size="compact"
              loading={pending}
              disabled={!canManage}
              onPress={props.onResume}
            />
            {board.status !== "done" ? (
              <Button
                label={gt({ context: "verb, stops an agent board" })`Stop`}
                icon="stop.fill"
                tone="secondary"
                size="compact"
                disabled={!canManage || pending}
                onPress={confirmStop}
              />
            ) : null}
          </>
        ) : (
          <Button
            label={gt`New board`}
            icon="plus"
            tone="primary"
            size="compact"
            disabled={!canManage || pending}
            onPress={props.onNewBoard}
          />
        )}

        {board.activeThreadId ? (
          <Button
            label={gt`Live thread`}
            icon="arrow.up.right"
            tone="secondary"
            size="compact"
            onPress={() => {
              if (board.activeThreadId) props.onOpenThread(board.activeThreadId);
            }}
          />
        ) : null}
      </View>

      {!canManage ? (
        <Text className="text-xs text-foreground-muted">
          <T>Read-only connection: this session cannot manage agent boards.</T>
        </Text>
      ) : null}
    </BoardGlassCard>
  );
}
