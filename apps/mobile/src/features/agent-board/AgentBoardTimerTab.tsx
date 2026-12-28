import type { BoardState } from "@t3tools/contracts/agentBoard";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  formatClockTime,
  formatCountdownCompact,
  resolveDraftDeadlineEpochMs,
  type BoardDeadlineMode,
  type BoardDraft,
  type BoardValidationError,
  type ProviderResetOption,
} from "./agentBoard.logic";
import {
  BoardGlassCard,
  BoardInsetBox,
  formatBoardTokenCount,
  useBoardValidationText,
} from "./AgentBoardPrimitives";

const DURATION_PRESETS = [30, 60, 120, 240, 480] as const;

export function AgentBoardTimerTab(props: {
  readonly draft: BoardDraft;
  readonly activeBoard: BoardState | null;
  readonly resetOptions: readonly ProviderResetOption[];
  readonly nowMs: number;
  readonly refreshingLimits: boolean;
  readonly isNewBoard: boolean;
  readonly isRunningLocked: boolean;
  readonly isStoppedLocked: boolean;
  readonly canManage: boolean;
  readonly pending: boolean;
  readonly dirty: boolean;
  readonly validationError: BoardValidationError | null;
  readonly onUpdateDraft: (updater: (current: BoardDraft) => BoardDraft) => void;
  readonly onRefreshLimits: () => void;
  readonly onPauseToEdit: () => void;
  readonly onSaveChanges: () => void;
  readonly onSaveAndResume: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const validationText = useBoardValidationText();

  const editable = props.canManage && !props.isRunningLocked && !props.isStoppedLocked;
  const resolvedDeadlineMs = resolveDraftDeadlineEpochMs(
    props.draft,
    props.resetOptions,
    props.nowMs,
  );
  const remainingMs = resolvedDeadlineMs > 0 ? Math.max(0, resolvedDeadlineMs - props.nowMs) : 0;
  const isPastDeadline = resolvedDeadlineMs > 0 && resolvedDeadlineMs <= props.nowMs;
  const completedTurns =
    props.activeBoard?.posts.filter((post) => post.author !== "user").length ?? 0;

  const modes: ReadonlyArray<{ readonly id: BoardDeadlineMode; readonly label: string }> = [
    { id: "provider_reset", label: gt`Until reset` },
    { id: "duration", label: gt`Duration` },
    { id: "clock", label: gt`Clock time` },
    { id: "none", label: gt`No limit` },
  ];

  const errorMessage = validationText(props.validationError);

  return (
    <View className="gap-3">
      <BoardGlassCard className="gap-4 p-4">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1">
            <Text className="text-base font-t3-bold text-foreground">
              <T>Run timer & deadline</T>
            </Text>
            <Text className="text-xs text-foreground-muted">
              <T>Pause automatically when a provider reset or chosen stop time arrives.</T>
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Refresh provider reset windows`}
            disabled={props.refreshingLimits}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onRefreshLimits();
            }}
            className="size-9 items-center justify-center rounded-full bg-subtle-strong active:opacity-70"
          >
            {props.refreshingLimits ? (
              <AppActivityIndicator size="small" />
            ) : (
              <SymbolView
                name="arrow.clockwise"
                size={15}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            )}
          </Pressable>
        </View>

        {props.isRunningLocked ? (
          <BoardInsetBox className="flex-row items-center justify-between gap-3">
            <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
              <T>Pause the board to adjust its deadline.</T>
            </Text>
            <Button
              label={gt`Pause`}
              icon="pause.fill"
              tone="primary"
              size="compact"
              loading={props.pending}
              disabled={!props.canManage}
              onPress={props.onPauseToEdit}
            />
          </BoardInsetBox>
        ) : null}

        <View className="flex-row flex-wrap gap-2">
          {modes.map((mode) => {
            const selected = props.draft.deadlineMode === mode.id;
            return (
              <Pressable
                key={mode.id}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: !editable }}
                disabled={!editable}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onUpdateDraft((current) => {
                    const hasCurrentReset =
                      current.deadlineResetKey !== null &&
                      props.resetOptions.some((option) => option.key === current.deadlineResetKey);
                    return {
                      ...current,
                      deadlineEpochMs: 0,
                      deadlineMode: mode.id,
                      deadlineResetKey:
                        mode.id === "provider_reset"
                          ? hasCurrentReset
                            ? current.deadlineResetKey
                            : (props.resetOptions[0]?.key ?? null)
                          : current.deadlineResetKey,
                    };
                  });
                }}
                className="rounded-full px-3 py-1.5 active:opacity-75 disabled:opacity-45"
                style={{
                  backgroundColor: selected
                    ? isDark
                      ? "rgba(189, 163, 255, 0.2)"
                      : "rgba(91, 61, 245, 0.12)"
                    : isDark
                      ? "rgba(255, 255, 255, 0.06)"
                      : "rgba(15, 23, 42, 0.05)",
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: selected
                    ? isDark
                      ? "rgba(189, 163, 255, 0.5)"
                      : "rgba(91, 61, 245, 0.4)"
                    : isDark
                      ? "rgba(255, 255, 255, 0.12)"
                      : "rgba(15, 23, 42, 0.1)",
                }}
              >
                <Text
                  className="text-xs font-t3-semibold"
                  style={{
                    color: selected
                      ? isDark
                        ? "#d5cfff"
                        : "#5b3df5"
                      : isDark
                        ? "#cbd5e1"
                        : "#475569",
                  }}
                >
                  {mode.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {props.draft.deadlineMode === "provider_reset" ? (
          props.resetOptions.length > 0 ? (
            <View className="gap-2">
              {props.resetOptions.map((option) => {
                const selected =
                  (props.draft.deadlineResetKey ?? props.resetOptions[0]?.key) === option.key;
                const countdown = formatCountdownCompact(
                  Math.max(0, option.resetsAtMs - props.nowMs),
                );
                const resetStamp = new Date(option.resetsAtMs).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                });
                return (
                  <Pressable
                    key={option.key}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: !editable }}
                    disabled={!editable}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onUpdateDraft((current) => ({
                        ...current,
                        deadlineMode: "provider_reset",
                        deadlineResetKey: option.key,
                        deadlineEpochMs: option.resetsAtMs,
                      }));
                    }}
                    className="flex-row items-center gap-3 rounded-2xl px-3.5 py-3 active:opacity-75 disabled:opacity-50"
                    style={{
                      backgroundColor: selected
                        ? isDark
                          ? "rgba(189, 163, 255, 0.14)"
                          : "rgba(91, 61, 245, 0.08)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.04)"
                          : "rgba(15, 23, 42, 0.04)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: selected
                        ? isDark
                          ? "rgba(189, 163, 255, 0.45)"
                          : "rgba(91, 61, 245, 0.36)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.1)"
                          : "rgba(15, 23, 42, 0.09)",
                    }}
                  >
                    <ProviderIcon provider={option.driver} size={18} />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
                        {`${option.providerLabel} · ${option.windowLabel}`}
                      </Text>
                      <Text
                        className="text-xs tabular-nums text-foreground-muted"
                        numberOfLines={1}
                      >
                        {option.estimatedRemainingTokens !== null
                          ? gt`Resets ${{ when: resetStamp }} · ~${{ tokens: formatBoardTokenCount(option.estimatedRemainingTokens, locale) }} tok left`
                          : gt`Resets ${{ when: resetStamp }} · ${{ percent: option.remainingPercent }}% left`}
                      </Text>
                    </View>
                    <View className="items-end gap-0.5">
                      <Text className="text-xs font-t3-bold tabular-nums text-primary">
                        {countdown}
                      </Text>
                      <SymbolView
                        name={selected ? "checkmark.circle.fill" : "circle"}
                        size={16}
                        tintColorClassName={
                          selected ? "accent-primary" : "accent-foreground-tertiary"
                        }
                        type="monochrome"
                      />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <BoardInsetBox>
              <Text className="text-xs text-foreground-muted">
                <T>
                  No active provider reset timestamps are available on this environment. Switch to
                  Duration or Clock time to set a deadline.
                </T>
              </Text>
            </BoardInsetBox>
          )
        ) : null}

        {props.draft.deadlineMode === "duration" ? (
          <View className="gap-2.5">
            <View className="flex-row flex-wrap gap-2">
              {DURATION_PRESETS.map((mins) => {
                const selected = props.draft.deadlineDurationMins === mins;
                const label = mins >= 60 ? `${mins / 60}h` : `${mins}m`;
                return (
                  <Pressable
                    key={mins}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: !editable }}
                    disabled={!editable}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onUpdateDraft((current) => ({
                        ...current,
                        deadlineDurationMins: mins,
                      }));
                    }}
                    className="rounded-full px-3 py-1.5 active:opacity-75 disabled:opacity-45"
                    style={{
                      backgroundColor: selected
                        ? isDark
                          ? "rgba(189, 163, 255, 0.2)"
                          : "rgba(91, 61, 245, 0.12)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.06)"
                          : "rgba(15, 23, 42, 0.05)",
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: selected
                        ? isDark
                          ? "rgba(189, 163, 255, 0.45)"
                          : "rgba(91, 61, 245, 0.36)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.12)"
                          : "rgba(15, 23, 42, 0.1)",
                    }}
                  >
                    <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View className="gap-1">
              <Text className="text-xs text-foreground-muted">
                <T>Minutes from now (1–10080)</T>
              </Text>
              <AppTextInput
                value={
                  props.draft.deadlineDurationMins > 0
                    ? String(props.draft.deadlineDurationMins)
                    : ""
                }
                placeholder="90"
                editable={editable}
                keyboardType="number-pad"
                onChangeText={(raw) => {
                  const digits = raw.replace(/[^0-9]/g, "");
                  const parsed = digits.length > 0 ? Number(digits) : 0;
                  props.onUpdateDraft((current) => ({
                    ...current,
                    deadlineEpochMs: 0,
                    deadlineDurationMins: Number.isFinite(parsed) ? parsed : 0,
                  }));
                }}
                className="rounded-xl border border-border-subtle bg-subtle px-3 py-2 text-sm tabular-nums text-foreground"
              />
            </View>
          </View>
        ) : null}

        {props.draft.deadlineMode === "clock" ? (
          <View className="gap-1.5">
            <Text className="text-xs text-foreground-muted">
              <T>Next occurrence of local time (HH:MM, 24-hour)</T>
            </Text>
            <AppTextInput
              value={props.draft.deadlineClockTime}
              editable={editable}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={5}
              placeholder="06:00"
              onChangeText={(deadlineClockTime) =>
                props.onUpdateDraft((current) => ({
                  ...current,
                  deadlineEpochMs: 0,
                  deadlineClockTime,
                }))
              }
              className="rounded-xl border border-border-subtle bg-subtle px-3 py-2 text-base font-t3-semibold tabular-nums text-foreground"
            />
          </View>
        ) : null}

        <BoardInsetBox className="gap-2">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-lg font-t3-bold tabular-nums text-foreground">
              {resolvedDeadlineMs > 0
                ? gt`Stop at ${{ time: formatClockTime(resolvedDeadlineMs) }}`
                : gt`No automatic stop`}
            </Text>
            <View
              className="rounded-full px-2.5 py-1"
              style={{
                backgroundColor: isPastDeadline
                  ? isDark
                    ? "rgba(255, 194, 124, 0.2)"
                    : "rgba(217, 119, 6, 0.14)"
                  : isDark
                    ? "rgba(189, 163, 255, 0.18)"
                    : "rgba(91, 61, 245, 0.1)",
              }}
            >
              <Text
                className="text-xs font-t3-semibold tabular-nums"
                style={{
                  color: isPastDeadline
                    ? isDark
                      ? "#ffc27c"
                      : "#b45309"
                    : isDark
                      ? "#d5cfff"
                      : "#5b3df5",
                }}
              >
                {resolvedDeadlineMs === 0
                  ? gt`Manual stop`
                  : isPastDeadline
                    ? gt`Elapsed`
                    : gt`${{ left: formatCountdownCompact(remainingMs) }} left`}
              </Text>
            </View>
          </View>

          {resolvedDeadlineMs > 0 ? (
            <Text className="text-xs text-foreground-muted">
              {new Date(resolvedDeadlineMs).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </Text>
          ) : null}

          <Text className="text-xs text-foreground-muted">
            {props.activeBoard
              ? gt`${{ done: completedTurns }} of ${{ max: props.draft.maxTurns }} turns used. The board pauses when the deadline arrives instead of extending automatically.`
              : gt`Up to ${{ max: props.draft.maxTurns }} agent turns. The board pauses when the deadline arrives instead of extending automatically.`}
          </Text>
        </BoardInsetBox>

        {errorMessage ? (
          <Text className="text-xs font-t3-medium text-danger-foreground">{errorMessage}</Text>
        ) : null}

        {!props.isNewBoard && editable ? (
          <View className="flex-row flex-wrap items-center justify-end gap-2">
            {(props.activeBoard?.status === "paused" ||
              props.activeBoard?.status === "failed" ||
              props.activeBoard?.status === "done") &&
            !isPastDeadline ? (
              <Button
                label={gt`Apply & resume`}
                icon="play.fill"
                tone="primary"
                size="compact"
                loading={props.pending}
                disabled={props.validationError !== null}
                onPress={props.onSaveAndResume}
              />
            ) : null}
            {props.dirty ? (
              <Button
                label={gt`Apply deadline`}
                icon="checkmark"
                tone="secondary"
                size="compact"
                loading={props.pending}
                disabled={props.validationError !== null}
                onPress={props.onSaveChanges}
              />
            ) : null}
          </View>
        ) : null}
      </BoardGlassCard>
    </View>
  );
}
