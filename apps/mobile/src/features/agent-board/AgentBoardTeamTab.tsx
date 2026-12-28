import type { BoardSeat, BoardState } from "@t3tools/contracts/agentBoard";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { getProviderOptionCurrentValue } from "@t3tools/shared/model";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { Pressable, StyleSheet, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { ModelOption } from "../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { AgentBotAvatar } from "./AgentBotAvatar";
import {
  AGENT_BOARD_MAX_ROLE_LENGTH,
  AGENT_BOARD_MAX_SEATS,
  AGENT_BOARD_MIN_SEATS,
  computeSeatTrackRecord,
  nextDefaultSeatHandle,
  sanitizeSeatHandle,
  seatAccentColor,
  setSeatWriter,
  type BoardDraft,
  type BoardValidationError,
} from "./agentBoard.logic";
import {
  BoardGlassCard,
  BoardInsetBox,
  formatBoardDurationMs,
  formatBoardModelSummary,
  formatBoardTokenCount,
  useBoardValidationText,
} from "./AgentBoardPrimitives";

export function AgentBoardTeamTab(props: {
  readonly draft: BoardDraft;
  readonly boards: readonly BoardState[];
  readonly projectId: ProjectId | null;
  readonly modelOptions: readonly ModelOption[];
  readonly fallbackSelection: ModelSelection | null;
  readonly isLocalMobileHost: boolean;
  readonly isRunningLocked: boolean;
  readonly isStoppedLocked: boolean;
  readonly canManage: boolean;
  readonly pending: boolean;
  readonly dirty: boolean;
  readonly isNewBoard: boolean;
  readonly validationError: BoardValidationError | null;
  readonly editingSeatIndex: number | null;
  readonly onChangeEditingSeatIndex: (index: number | null) => void;
  readonly onUpdateDraft: (updater: (current: BoardDraft) => BoardDraft) => void;
  readonly onPickSeatModel: (seatIndex: number) => void;
  readonly onPauseToEdit: () => void;
  readonly onSaveChanges: () => void;
  readonly onDiscardChanges: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const validationText = useBoardValidationText();

  const editable = props.canManage && !props.isRunningLocked && !props.isStoppedLocked;
  const enabledCount = props.draft.seats.filter((seat) => seat.enabled).length;

  const handleAddSeat = () => {
    if (!editable || props.draft.seats.length >= AGENT_BOARD_MAX_SEATS) return;
    const defaultModel =
      props.draft.seats[0]?.modelSelection ??
      props.fallbackSelection ??
      props.modelOptions[0]?.selection;
    if (!defaultModel) return;
    const handle = nextDefaultSeatHandle(props.draft.seats);
    const nextIndex = props.draft.seats.length;
    void Haptics.selectionAsync();
    props.onUpdateDraft((current) => ({
      ...current,
      seats: [
        ...current.seats,
        {
          id: handle,
          role: "Review changes independently and surface concrete evidence.",
          modelSelection: defaultModel,
          writer: false,
          enabled: true,
        },
      ],
    }));
    props.onChangeEditingSeatIndex(nextIndex);
  };

  if (
    props.editingSeatIndex !== null &&
    props.editingSeatIndex >= 0 &&
    props.editingSeatIndex < props.draft.seats.length
  ) {
    const seatIndex = props.editingSeatIndex;
    const seat = props.draft.seats[seatIndex]!;
    const summary = formatBoardModelSummary(seat.modelSelection, props.modelOptions);
    const descriptors = resolveProviderOptionDescriptors({
      capabilities: summary.option?.capabilities,
      selections: seat.modelSelection.options,
    });
    const trackRecord = computeSeatTrackRecord(props.boards, props.projectId, seat);
    const canDisableSeat = !seat.enabled || enabledCount > AGENT_BOARD_MIN_SEATS;
    const canRemoveSeat = editable && props.draft.seats.length > AGENT_BOARD_MIN_SEATS;
    const accent = seatAccentColor(seatIndex, isDark);

    const updateSeat = (updater: (target: BoardSeat) => BoardSeat) => {
      if (!editable) return;
      props.onUpdateDraft((current) => {
        const previousId = current.seats[seatIndex]?.id;
        const updatedSeat = current.seats[seatIndex] ? updater(current.seats[seatIndex]!) : null;
        if (!updatedSeat) return current;
        const nextSeats = current.seats.map((entry, idx) =>
          idx === seatIndex ? updatedSeat : entry,
        );
        const nextBudgets =
          previousId && previousId !== updatedSeat.id
            ? current.budgets.map((budget) =>
                budget.seatId === previousId ? { ...budget, seatId: updatedSeat.id } : budget,
              )
            : current.budgets;
        return { ...current, seats: nextSeats, budgets: nextBudgets };
      });
    };

    return (
      <View className="gap-3">
        <BoardGlassCard className="gap-4 p-4">
          <View className="flex-row items-center justify-between gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Back to team`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onChangeEditingSeatIndex(null);
              }}
              className="min-h-10 flex-row items-center gap-1 rounded-full pr-3 active:opacity-70"
            >
              <SymbolView
                name="chevron.left"
                size={15}
                tintColorClassName="accent-primary"
                type="monochrome"
              />
              <Text className="text-sm font-t3-semibold text-primary">
                <T>Team</T>
              </Text>
            </Pressable>
            <Text className="text-sm font-t3-bold text-foreground">
              <T>Seat settings</T>
            </Text>
            <View className="w-12" />
          </View>

          {props.isRunningLocked ? (
            <BoardInsetBox className="flex-row items-center justify-between gap-3">
              <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
                <T>Pause the board to edit seats or models.</T>
              </Text>
              <Button
                label={gt`Pause`}
                icon="pause.fill"
                size="compact"
                tone="primary"
                loading={props.pending}
                disabled={!props.canManage}
                onPress={props.onPauseToEdit}
              />
            </BoardInsetBox>
          ) : null}

          <View className="flex-row items-center gap-3">
            <AgentBotAvatar
              index={seatIndex}
              size={54}
              circular
              disabled={!seat.enabled}
              mark={seat.writer ? "writer" : !seat.enabled ? "paused" : undefined}
            />
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                <T>Handle (no @)</T>
              </Text>
              <AppTextInput
                value={seat.id}
                editable={editable}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={40}
                onChangeText={(value) =>
                  updateSeat((target) => ({ ...target, id: sanitizeSeatHandle(value) }))
                }
                placeholder={gt`e.g. Kai`}
                accessibilityLabel={gt`Seat handle`}
                className="rounded-xl border border-border-subtle bg-subtle px-3 py-2 text-base font-t3-semibold text-foreground"
              />
            </View>
          </View>

          <View className="gap-3 border-t border-border-subtle pt-3">
            <View className="flex-row items-center justify-between gap-3">
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-t3-semibold text-foreground">
                  <T>Active on board</T>
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {canDisableSeat
                    ? gt`Disabled seats stay saved without joining turns.`
                    : gt`At least two seats must remain active.`}
                </Text>
              </View>
              <ThemedSwitch
                value={seat.enabled}
                disabled={!editable || !canDisableSeat}
                accessibilityLabel={gt`Active on board`}
                onValueChange={(nextEnabled) => {
                  void Haptics.selectionAsync();
                  updateSeat((target) => ({ ...target, enabled: nextEnabled }));
                }}
              />
            </View>

            <View className="flex-row items-center justify-between gap-3 border-t border-border-subtle pt-3">
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-t3-semibold text-foreground">
                  <T>Workspace writer</T>
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {props.isLocalMobileHost
                    ? gt`Discussion only on this device. Seats cannot edit files locally.`
                    : gt`At most one seat may edit files; others review independently.`}
                </Text>
              </View>
              <ThemedSwitch
                value={props.isLocalMobileHost ? false : seat.writer}
                disabled={!editable || props.isLocalMobileHost}
                accessibilityLabel={gt`Workspace writer`}
                onValueChange={(nextWriter) => {
                  void Haptics.selectionAsync();
                  props.onUpdateDraft((current) => ({
                    ...current,
                    seats: setSeatWriter(
                      current.seats,
                      seatIndex,
                      nextWriter,
                      props.isLocalMobileHost,
                    ),
                  }));
                }}
              />
            </View>
          </View>

          <View className="gap-2.5 border-t border-border-subtle pt-3">
            <Text className="text-xs font-t3-semibold text-foreground-muted">
              <T>Provider, model & effort</T>
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Choose provider and model for @${{ handle: seat.id }}`}
              disabled={!editable}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onPickSeatModel(seatIndex);
              }}
              className="flex-row items-center gap-3 rounded-2xl border border-border-subtle bg-subtle px-3.5 py-3 active:opacity-75 disabled:opacity-55"
            >
              <View className="size-8 items-center justify-center rounded-xl bg-subtle-strong">
                <ProviderIcon
                  provider={summary.option?.providerDriver ?? seat.modelSelection.instanceId}
                  size={18}
                />
              </View>
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={1}>
                  {summary.modelLabel}
                </Text>
                <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                  {summary.effortLabel
                    ? `${summary.providerLabel} · ${summary.effortLabel}`
                    : summary.providerLabel}
                </Text>
              </View>
              <SymbolView
                name="chevron.right"
                size={13}
                tintColorClassName="accent-foreground-tertiary"
                type="monochrome"
              />
            </Pressable>

            {descriptors.map((descriptor) => {
              if (descriptor.type === "select") {
                const currentValue = getProviderOptionCurrentValue(descriptor);
                return (
                  <View key={descriptor.id} className="gap-1.5 pt-1">
                    <Text className="text-xs font-t3-medium text-foreground-muted">
                      {descriptor.label}
                    </Text>
                    <View className="flex-row flex-wrap gap-1.5">
                      {descriptor.options.map((choice) => {
                        const selected = currentValue === choice.id;
                        return (
                          <Pressable
                            key={choice.id}
                            accessibilityRole="button"
                            accessibilityState={{ selected, disabled: !editable }}
                            disabled={!editable}
                            onPress={() => {
                              const nextOptions = applyProviderOptionSelection(descriptors, {
                                id: descriptor.id,
                                value: choice.id,
                              });
                              if (!nextOptions) return;
                              void Haptics.selectionAsync();
                              updateSeat((target) => ({
                                ...target,
                                modelSelection: {
                                  ...target.modelSelection,
                                  options: nextOptions,
                                },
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
                              {choice.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              }
              const checked = getProviderOptionCurrentValue(descriptor) === true;
              return (
                <View
                  key={descriptor.id}
                  className="flex-row items-center justify-between gap-3 pt-1"
                >
                  <Text className="text-sm text-foreground">{descriptor.label}</Text>
                  <ThemedSwitch
                    value={checked}
                    disabled={!editable}
                    accessibilityLabel={descriptor.label}
                    onValueChange={(nextValue) => {
                      const nextOptions = applyProviderOptionSelection(descriptors, {
                        id: descriptor.id,
                        value: nextValue,
                      });
                      if (!nextOptions) return;
                      void Haptics.selectionAsync();
                      updateSeat((target) => ({
                        ...target,
                        modelSelection: {
                          ...target.modelSelection,
                          options: nextOptions,
                        },
                      }));
                    }}
                  />
                </View>
              );
            })}
          </View>

          <View className="gap-1.5 border-t border-border-subtle pt-3">
            <Text className="text-xs font-t3-semibold text-foreground-muted">
              <T>Role & custom instructions</T>
            </Text>
            <AppTextInput
              value={seat.role}
              editable={editable}
              multiline
              maxLength={AGENT_BOARD_MAX_ROLE_LENGTH}
              onChangeText={(value) => updateSeat((target) => ({ ...target, role: value }))}
              placeholder={gt`Describe this seat's responsibility and review lens…`}
              accessibilityLabel={gt`Seat role instructions`}
              textAlignVertical="top"
              className="min-h-24 rounded-2xl border border-border-subtle bg-subtle px-3.5 py-2.5 text-sm text-foreground"
            />
          </View>

          <BoardInsetBox className="gap-2">
            <Text className="text-xs font-t3-semibold text-foreground-muted">
              <T>Recorded performance (this role & model)</T>
            </Text>
            {trackRecord.ratedCount > 0 || trackRecord.totalPosts > 0 ? (
              <View className="gap-2">
                <View className="flex-row items-center justify-between gap-2">
                  <Text className="text-sm font-t3-semibold text-foreground">
                    {trackRecord.ratedCount > 0
                      ? gt`${{ hits: trackRecord.positiveCount }} / ${{ total: trackRecord.ratedCount }} rated helpful`
                      : gt`No ratings yet`}
                  </Text>
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {gt`${{ posts: trackRecord.totalPosts }} turns`}
                  </Text>
                </View>
                {trackRecord.ratedCount > 0 ? (
                  <View className="h-1.5 overflow-hidden rounded-full bg-subtle-strong">
                    <View
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.round((100 * trackRecord.positiveCount) / trackRecord.ratedCount)}%`,
                        backgroundColor: accent,
                      }}
                    />
                  </View>
                ) : null}
                <View className="flex-row flex-wrap gap-x-4 gap-y-1">
                  {trackRecord.avgTokens !== null ? (
                    <Text className="text-xs tabular-nums text-foreground-muted">
                      {gt`Avg ~${{ tokens: formatBoardTokenCount(trackRecord.avgTokens, locale) }} tok/turn`}
                    </Text>
                  ) : null}
                  {trackRecord.avgDurationMs !== null ? (
                    <Text className="text-xs tabular-nums text-foreground-muted">
                      {gt`Avg ${{ time: formatBoardDurationMs(trackRecord.avgDurationMs) }}/turn`}
                    </Text>
                  ) : null}
                </View>
              </View>
            ) : (
              <Text className="text-xs text-foreground-muted">
                <T>
                  No recorded turns yet for this seat, role, and model in this project. Rate replies
                  on the board to guide auto-assign.
                </T>
              </Text>
            )}
          </BoardInsetBox>

          <View className="flex-row flex-wrap items-center justify-between gap-2 pt-1">
            {canRemoveSeat ? (
              <Button
                label={gt`Remove seat`}
                icon="trash"
                tone="danger"
                size="compact"
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onUpdateDraft((current) => {
                    const removedId = current.seats[seatIndex]?.id;
                    return {
                      ...current,
                      seats: current.seats.filter((_, idx) => idx !== seatIndex),
                      budgets: current.budgets.filter((budget) => budget.seatId !== removedId),
                    };
                  });
                  props.onChangeEditingSeatIndex(null);
                }}
              />
            ) : (
              <View />
            )}

            {!props.isNewBoard && props.dirty && editable ? (
              <Button
                label={gt`Save changes`}
                icon="checkmark"
                tone="primary"
                size="compact"
                loading={props.pending}
                disabled={props.validationError !== null}
                onPress={props.onSaveChanges}
              />
            ) : null}
          </View>
        </BoardGlassCard>
      </View>
    );
  }

  const errorMessage = validationText(props.validationError);

  return (
    <View className="gap-3">
      <BoardGlassCard className="gap-3 p-4">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1">
            <Text className="text-base font-t3-bold text-foreground">
              {gt`Seats (${{ count: props.draft.seats.length }}/${{ max: AGENT_BOARD_MAX_SEATS }})`}
            </Text>
            <Text className="text-xs text-foreground-muted">
              <T>Each seat keeps its own role, model, effort, and rating history.</T>
            </Text>
          </View>
          {props.draft.seats.length < AGENT_BOARD_MAX_SEATS ? (
            <Button
              label={gt`Add`}
              icon="plus"
              tone="secondary"
              size="compact"
              disabled={!editable || props.modelOptions.length === 0}
              onPress={handleAddSeat}
            />
          ) : null}
        </View>

        {props.isLocalMobileHost ? (
          <BoardInsetBox className="flex-row items-center gap-2.5">
            <SymbolView
              name="iphone"
              size={15}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
            <Text className="min-w-0 flex-1 text-xs text-foreground-secondary">
              <T>
                This device runs discussion-only boards. Workspace editing is turned off for every
                seat.
              </T>
            </Text>
          </BoardInsetBox>
        ) : null}

        {props.isRunningLocked ? (
          <BoardInsetBox className="flex-row items-center justify-between gap-3">
            <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
              <T>Pause the board before modifying seats or models.</T>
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

        <View>
          {props.draft.seats.map((seat, index) => {
            const summary = formatBoardModelSummary(seat.modelSelection, props.modelOptions);
            const record = computeSeatTrackRecord(props.boards, props.projectId, seat);
            const isLast = index === props.draft.seats.length - 1;
            return (
              <Pressable
                key={`${seat.id}:${seat.modelSelection.instanceId}:${seat.modelSelection.model}`}
                accessibilityRole="button"
                accessibilityLabel={gt`Edit seat @${{ handle: seat.id }}`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onChangeEditingSeatIndex(index);
                }}
                className="flex-row items-center gap-3 py-3 active:opacity-70"
                style={
                  !isLast
                    ? {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: isDark
                          ? "rgba(255, 255, 255, 0.08)"
                          : "rgba(15, 23, 42, 0.08)",
                      }
                    : undefined
                }
              >
                <AgentBotAvatar
                  index={index}
                  size={42}
                  disabled={!seat.enabled}
                  mark={seat.writer ? "writer" : !seat.enabled ? "paused" : undefined}
                />
                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row items-center gap-1.5">
                    <Text className="text-sm font-t3-bold text-foreground" numberOfLines={1}>
                      {`@${seat.id}`}
                    </Text>
                    <View
                      className="rounded-full px-2 py-0.5"
                      style={{
                        backgroundColor: seat.writer
                          ? isDark
                            ? "rgba(189, 163, 255, 0.16)"
                            : "rgba(91, 61, 245, 0.1)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.07)"
                            : "rgba(15, 23, 42, 0.06)",
                      }}
                    >
                      <Text
                        className="text-2xs font-t3-semibold"
                        style={{
                          color: seat.writer
                            ? isDark
                              ? "#bda3ff"
                              : "#5b3df5"
                            : isDark
                              ? "#94a3b8"
                              : "#475569",
                        }}
                      >
                        {!seat.enabled
                          ? gt({ context: "seat status" })`Off`
                          : seat.writer
                            ? gt({ context: "seat permission" })`Writer`
                            : gt({ context: "seat permission" })`Reviewer`}
                      </Text>
                    </View>
                  </View>
                  <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                    {summary.fullLabel}
                  </Text>
                  <Text className="text-xs text-foreground-tertiary" numberOfLines={1}>
                    {seat.role}
                  </Text>
                </View>

                <View className="items-end gap-0.5">
                  <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                    {!seat.enabled
                      ? gt`Paused`
                      : record.ratedCount > 0
                        ? `${record.positiveCount} / ${record.ratedCount}`
                        : gt`New`}
                  </Text>
                  {seat.enabled ? (
                    <Text className="text-2xs text-foreground-tertiary">
                      {record.ratedCount > 0 ? gt`helpful` : `0 ${gt`ratings`}`}
                    </Text>
                  ) : null}
                </View>

                <SymbolView
                  name="chevron.right"
                  size={13}
                  tintColorClassName="accent-foreground-tertiary"
                  type="monochrome"
                />
              </Pressable>
            );
          })}
        </View>

        {errorMessage && props.dirty ? (
          <Text className="text-xs font-t3-medium text-danger-foreground">{errorMessage}</Text>
        ) : null}

        {!props.isNewBoard && props.dirty && editable ? (
          <View className="flex-row items-center justify-end gap-2 border-t border-border-subtle pt-3">
            <Button
              label={gt`Discard`}
              tone="secondary"
              size="compact"
              disabled={props.pending}
              onPress={props.onDiscardChanges}
            />
            <Button
              label={gt`Save team`}
              icon="checkmark"
              tone="primary"
              size="compact"
              loading={props.pending}
              disabled={props.validationError !== null}
              onPress={props.onSaveChanges}
            />
          </View>
        ) : null}
      </BoardGlassCard>
    </View>
  );
}
