import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { BoardBudget, BoardState } from "@t3tools/contracts/agentBoard";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import type { AgentBoardPresetId } from "@t3tools/shared/agentBoard";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  AGENT_BOARD_MAX_GOAL_LENGTH,
  AGENT_BOARD_MAX_RESERVE_PERCENT,
  AGENT_BOARD_MAX_TURNS,
  AGENT_BOARD_MIN_RESERVE_PERCENT,
  AGENT_BOARD_MIN_TURNS,
  applyBoardPresetToDraft,
  buildBudgetsFromLiveEstimates,
  defaultTurnTokenEstimate,
  detectActiveBoardPreset,
  formatCountdownCompact,
  matchSeatToEnvironmentPool,
  seatProviderDriver,
  type BoardDraft,
  type BoardValidationError,
  type EnvironmentPoolInsight,
  type PoolBudgetProjection,
  type ProviderResetOption,
} from "./agentBoard.logic";
import {
  BoardGlassCard,
  BoardInsetBox,
  formatBoardTokenCount,
  useBoardValidationText,
} from "./AgentBoardPrimitives";
import { TeamPermissionPicker } from "./ThreadInlineTeamBoard";

function NumericStepper(props: {
  readonly label: string;
  readonly value: number;
  readonly suffix?: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}) {
  const gt = useGT();
  const clamp = (next: number) => Math.max(props.min, Math.min(props.max, Math.round(next)));
  return (
    <View className="flex-1 gap-1.5">
      <Text className="text-xs font-t3-medium text-foreground-muted">{props.label}</Text>
      <View className="flex-row items-center justify-between rounded-xl border border-border-subtle bg-subtle px-2 py-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Decrease ${{ label: props.label }}`}
          disabled={props.disabled || props.value <= props.min}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onChange(clamp(props.value - props.step));
          }}
          className="size-8 items-center justify-center rounded-lg bg-subtle-strong active:opacity-70 disabled:opacity-35"
        >
          <SymbolView
            name="minus"
            size={14}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </Pressable>
        <Text className="text-sm font-t3-bold tabular-nums text-foreground">
          {props.suffix ? `${props.value}${props.suffix}` : `${props.value}`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Increase ${{ label: props.label }}`}
          disabled={props.disabled || props.value >= props.max}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onChange(clamp(props.value + props.step));
          }}
          className="size-8 items-center justify-center rounded-lg bg-subtle-strong active:opacity-70 disabled:opacity-35"
        >
          <SymbolView
            name="plus"
            size={14}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );
}

export function AgentBoardAutoTab(props: {
  readonly draft: BoardDraft;
  readonly boards: readonly BoardState[];
  readonly projects: readonly EnvironmentProject[];
  readonly serverConfig: T3ServerConfig | null;
  readonly poolInsights: readonly EnvironmentPoolInsight[];
  readonly poolProjections: readonly PoolBudgetProjection[];
  readonly resetOptions: readonly ProviderResetOption[];
  readonly fallbackSelection: ModelSelection | null;
  readonly isLocalMobileHost: boolean;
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
  readonly onSubmit: () => void;
  readonly onDiscardChanges: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const validationText = useBoardValidationText();
  const [editingBudgets, setEditingBudgets] = useState(false);

  const editable = props.canManage && !props.isRunningLocked && !props.isStoppedLocked;
  const selectedProject =
    props.projects.find((project) => project.id === props.draft.projectId) ?? null;
  const errorMessage = validationText(props.validationError);
  const activePresetId = detectActiveBoardPreset(props.draft);
  const presetOptions: readonly {
    readonly id: AgentBoardPresetId;
    readonly label: string;
    readonly summary: string;
    readonly icon: AppSymbolName;
  }[] = props.isLocalMobileHost
    ? [
        {
          id: "discussion",
          label: gt`Multi-angle discussion`,
          summary: gt`3 perspectives · debate trade-offs · 10 turns`,
          icon: "bubble.left.and.bubble.right",
        },
        {
          id: "architecture_review",
          label: gt`Architecture review`,
          summary: gt`Blueprint & risk critique · 12 turns`,
          icon: "checkmark.shield",
        },
      ]
    : [
        {
          id: "overnight_build",
          label: gt`Overnight build`,
          summary: gt`Blueprint first · self-healing checks · 24 turns`,
          icon: "moon",
        },
        {
          id: "architecture_review",
          label: gt`Build & review`,
          summary: gt`1 writer + 2 independent reviewers · 12 turns`,
          icon: "checkmark.shield",
        },
        {
          id: "discussion",
          label: gt`Discussion`,
          summary: gt`No file edits · multi-angle critique · 10 turns`,
          icon: "bubble.left.and.bubble.right",
        },
      ];

  const handleApplyPreset = (presetId: AgentBoardPresetId) => {
    if (!editable) return;
    void Haptics.selectionAsync();
    props.onUpdateDraft((current) =>
      applyBoardPresetToDraft({
        draft: current,
        presetId,
        fallbackSelection: props.fallbackSelection,
        isLocalMobileHost: props.isLocalMobileHost,
        resetOptions: props.resetOptions,
      }),
    );
  };

  const upsertSeatBudget = (
    seatId: string,
    updater: (current: BoardBudget | null) => BoardBudget | null,
  ) => {
    props.onUpdateDraft((current) => {
      const existing = current.budgets.find((budget) => budget.seatId === seatId) ?? null;
      const next = updater(existing);
      const filtered = current.budgets.filter((budget) => budget.seatId !== seatId);
      return {
        ...current,
        budgets: next ? [...filtered, next] : filtered,
      };
    });
  };

  const handleSyncLiveEstimates = () => {
    if (!editable) return;
    void Haptics.selectionAsync();
    props.onUpdateDraft((current) => ({
      ...current,
      budgets: buildBudgetsFromLiveEstimates({
        seats: current.seats,
        existingBudgets: current.budgets,
        poolInsights: props.poolInsights,
        serverConfig: props.serverConfig,
        boards: props.boards,
        projectId: current.projectId,
      }),
    }));
  };

  const handleClearBudgets = () => {
    if (!editable) return;
    void Haptics.selectionAsync();
    props.onUpdateDraft((current) => ({ ...current, budgets: [] }));
  };

  return (
    <View className="gap-3">
      <BoardGlassCard className="gap-3.5 p-4">
        <Text className="text-base font-t3-bold text-foreground">
          {props.isNewBoard ? gt`Board setup` : gt`Routing & goal`}
        </Text>

        {props.isRunningLocked ? (
          <BoardInsetBox className="flex-row items-center justify-between gap-3">
            <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
              <T>Pause the board to change goal, routing, or budgets.</T>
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

        {props.isNewBoard && editable ? (
          <View className="gap-2">
            <Text className="text-xs font-t3-medium text-foreground-muted">
              <T>Workflow preset</T>
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {presetOptions.map((preset) => {
                const selected = activePresetId === preset.id;
                return (
                  <Pressable
                    key={preset.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => handleApplyPreset(preset.id)}
                    className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-75"
                    style={{
                      borderColor: selected
                        ? isDark
                          ? "rgba(110, 155, 255, 0.72)"
                          : "rgba(37, 99, 235, 0.52)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.14)"
                          : "rgba(15, 23, 42, 0.12)",
                      backgroundColor: selected
                        ? isDark
                          ? "rgba(59, 130, 246, 0.24)"
                          : "rgba(37, 99, 235, 0.12)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.06)"
                          : "rgba(15, 23, 42, 0.04)",
                    }}
                  >
                    <SymbolView
                      name={preset.icon}
                      size={13}
                      tintColor={selected ? (isDark ? "#93c5fd" : "#1d4ed8") : undefined}
                      tintColorClassName={selected ? undefined : "accent-foreground-muted"}
                      type="monochrome"
                    />
                    <Text
                      className={
                        selected
                          ? "text-xs font-t3-semibold"
                          : "text-xs font-t3-semibold text-foreground"
                      }
                      style={selected ? { color: isDark ? "#dbeafe" : "#1d4ed8" } : undefined}
                    >
                      {preset.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {activePresetId ? (
              <Text className="text-2xs text-foreground-muted">
                {presetOptions.find((preset) => preset.id === activePresetId)?.summary}
              </Text>
            ) : null}
          </View>
        ) : null}

        <View className="gap-1.5">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            <T>Project</T>
          </Text>
          {props.isNewBoard && props.projects.length > 0 ? (
            <Menu
              accessible
              accessibilityRole="button"
              accessibilityLabel={gt`Choose project`}
              actions={props.projects.map((project) => ({
                id: String(project.id),
                title: project.title,
                subtitle: project.workspaceRoot,
                state: project.id === props.draft.projectId ? "on" : "off",
              }))}
              onPressAction={({ nativeEvent }) => {
                const picked = props.projects.find(
                  (project) => String(project.id) === nativeEvent.event,
                );
                if (!picked) return;
                void Haptics.selectionAsync();
                props.onUpdateDraft((current) => ({
                  ...current,
                  projectId: picked.id as ProjectId,
                }));
              }}
            >
              <View className="flex-row items-center justify-between gap-2 rounded-xl border border-border-subtle bg-subtle px-3.5 py-2.5">
                <View className="min-w-0 flex-1 flex-row items-center gap-2">
                  <SymbolView
                    name="folder"
                    size={15}
                    tintColorClassName="accent-foreground-secondary"
                    type="monochrome"
                  />
                  <Text
                    className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                    numberOfLines={1}
                  >
                    {selectedProject?.title ?? gt`Select a project`}
                  </Text>
                </View>
                <SymbolView
                  name="chevron.up.chevron.down"
                  size={12}
                  tintColorClassName="accent-icon-subtle"
                  type="monochrome"
                />
              </View>
            </Menu>
          ) : (
            <BoardInsetBox className="flex-row items-center gap-2">
              <SymbolView
                name="folder"
                size={15}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
              <Text
                className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                numberOfLines={1}
              >
                {selectedProject?.title ??
                  (props.draft.projectId
                    ? String(props.draft.projectId)
                    : gt`No projects in this environment`)}
              </Text>
            </BoardInsetBox>
          )}
        </View>

        <View className="gap-2">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            <T>Team permissions</T>
          </Text>
          <TeamPermissionPicker
            value={props.draft.runtimeMode}
            disabled={!editable}
            onChange={(runtimeMode) =>
              props.onUpdateDraft((current) => ({ ...current, runtimeMode }))
            }
          />
        </View>

        <View className="gap-1.5">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            <T>Goal</T>
          </Text>
          <AppTextInput
            value={props.draft.goal}
            editable={editable}
            multiline
            maxLength={AGENT_BOARD_MAX_GOAL_LENGTH}
            onChangeText={(goal) => props.onUpdateDraft((current) => ({ ...current, goal }))}
            placeholder={gt`What should the team discuss, build, or verify?`}
            accessibilityLabel={gt`Board goal`}
            textAlignVertical="top"
            className="min-h-20 rounded-2xl border border-border-subtle bg-subtle px-3.5 py-2.5 text-sm text-foreground"
          />
          <Text className="text-xs text-foreground-muted">
            <T>
              Queue one task per line with - [ ]. Add #tags to goals and roles to guide assignments.
            </T>
          </Text>
        </View>

        <View className="flex-row items-center justify-between gap-3 pt-1">
          <View className="min-w-0 flex-1">
            <Text className="text-sm font-t3-semibold text-foreground">
              <T>Auto-assign next seat</T>
            </Text>
            <Text className="text-xs text-foreground-muted">
              <T>
                Rank queued seats by past ratings and remaining token headroom when no one is
                @mentioned.
              </T>
            </Text>
          </View>
          <ThemedSwitch
            value={props.draft.autoAssign}
            disabled={!editable}
            accessibilityLabel={gt`Auto-assign next seat`}
            onValueChange={(autoAssign) => {
              void Haptics.selectionAsync();
              props.onUpdateDraft((current) => ({ ...current, autoAssign }));
            }}
          />
        </View>

        <View className="flex-row gap-3 pt-1">
          <NumericStepper
            label={gt`Max turns`}
            value={props.draft.maxTurns}
            min={AGENT_BOARD_MIN_TURNS}
            max={AGENT_BOARD_MAX_TURNS}
            step={2}
            disabled={!editable}
            onChange={(maxTurns) => props.onUpdateDraft((current) => ({ ...current, maxTurns }))}
          />
          <NumericStepper
            label={gt`Reserve quota`}
            value={props.draft.reservePercent}
            suffix="%"
            min={AGENT_BOARD_MIN_RESERVE_PERCENT}
            max={AGENT_BOARD_MAX_RESERVE_PERCENT}
            step={5}
            disabled={!editable}
            onChange={(reservePercent) =>
              props.onUpdateDraft((current) => ({ ...current, reservePercent }))
            }
          />
        </View>
      </BoardGlassCard>

      <BoardGlassCard className="gap-3 p-4">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1">
            <Text className="text-base font-t3-bold text-foreground">
              <T>Estimated remaining tokens</T>
            </Text>
            <Text className="text-xs text-foreground-muted">
              <T>Current environment limits and optional per-seat token budgets.</T>
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Refresh provider limits`}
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

        {props.poolInsights.length > 0 ? (
          <View className="gap-2">
            {props.poolInsights.map((insight) => {
              const resetsIn =
                insight.resetsAtMs !== null && insight.resetsAtMs > props.nowMs
                  ? formatCountdownCompact(insight.resetsAtMs - props.nowMs)
                  : null;
              const lowQuota = insight.remainingPercent <= 20;
              return (
                <BoardInsetBox
                  key={`${insight.poolKey}:${insight.windowKind}:${insight.windowId}`}
                  className="gap-1.5"
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <View className="min-w-0 flex-1 flex-row items-center gap-2">
                      <ProviderIcon provider={insight.driver} size={15} />
                      <Text
                        className="min-w-0 flex-1 text-xs font-t3-semibold text-foreground"
                        numberOfLines={1}
                      >
                        {insight.label}
                      </Text>
                    </View>
                    <Text className="text-xs font-t3-bold tabular-nums text-foreground">
                      {insight.estimatedRemainingTokens !== null
                        ? gt`~${{ tokens: formatBoardTokenCount(insight.estimatedRemainingTokens, locale) }} tok`
                        : `${insight.remainingPercent}%`}
                    </Text>
                  </View>
                  <View className="h-1.5 overflow-hidden rounded-full bg-subtle-strong">
                    <View
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(0, Math.min(100, insight.remainingPercent))}%`,
                        backgroundColor: lowQuota
                          ? isDark
                            ? "#ffc27c"
                            : "#d97706"
                          : isDark
                            ? "#70dfc2"
                            : "#059669",
                      }}
                    />
                  </View>
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="text-2xs tabular-nums text-foreground-muted">
                      {gt`${{ percent: insight.remainingPercent }}% left`}
                    </Text>
                    <Text className="text-2xs tabular-nums text-foreground-muted">
                      {resetsIn ? gt`Resets in ${{ duration: resetsIn }}` : gt`No reset window`}
                    </Text>
                  </View>
                </BoardInsetBox>
              );
            })}
          </View>
        ) : (
          <BoardInsetBox>
            <Text className="text-xs text-foreground-muted">
              <T>
                No live provider limit windows are reported on this environment. You can run without
                budgets or enter manual estimates below.
              </T>
            </Text>
          </BoardInsetBox>
        )}

        {props.poolProjections.length > 0 ? (
          <View className="gap-2 border-t border-border-subtle pt-3">
            <Text className="text-xs font-t3-semibold text-foreground-muted">
              <T>Planned cycle vs allocatable budget</T>
            </Text>
            {props.poolProjections.map((projection) => {
              const barColor = projection.overBudget
                ? isDark
                  ? "#ffc27c"
                  : "#d97706"
                : isDark
                  ? "#70dfc2"
                  : "#059669";
              return (
                <View key={projection.pool} className="gap-1">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text
                      className="min-w-0 flex-1 text-xs font-t3-semibold text-foreground"
                      numberOfLines={1}
                    >
                      {projection.label}
                    </Text>
                    <Text className="text-xs tabular-nums text-foreground-muted">
                      {gt`~${{ planned: formatBoardTokenCount(projection.plannedTokens, locale) }} / ${{ cap: formatBoardTokenCount(projection.allocatableTokens, locale) }} tok`}
                    </Text>
                  </View>
                  <View className="h-1.5 overflow-hidden rounded-full bg-subtle-strong">
                    <View
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.round(projection.usedRatio * 100)}%`,
                        backgroundColor: barColor,
                      }}
                    />
                  </View>
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="text-2xs text-foreground-tertiary" numberOfLines={1}>
                      {projection.seatHandles.map((handle) => `@${handle}`).join(", ")}
                    </Text>
                    <Text
                      className="text-2xs font-t3-semibold tabular-nums"
                      style={{ color: barColor }}
                    >
                      {projection.overBudget
                        ? gt`${{ tokens: formatBoardTokenCount(Math.abs(projection.headroomTokens), locale) }} short`
                        : gt`${{ tokens: formatBoardTokenCount(projection.headroomTokens, locale) }} left`}
                    </Text>
                  </View>
                </View>
              );
            })}
            <Text className="text-2xs text-foreground-tertiary">
              {gt`Excludes ${{ reserve: props.draft.reservePercent }}% reserve and tokens already spent on this board.`}
            </Text>
          </View>
        ) : null}

        <View className="flex-row flex-wrap items-center gap-2 pt-1">
          {props.poolInsights.some((insight) => insight.estimatedRemainingTokens !== null) ? (
            <Button
              label={gt`Sync live estimates`}
              icon="arrow.clockwise"
              tone="secondary"
              size="compact"
              disabled={!editable}
              onPress={handleSyncLiveEstimates}
            />
          ) : null}
          <Button
            label={editingBudgets ? gt`Hide manual budgets` : gt`Manual budgets`}
            icon="slider.horizontal.3"
            tone="secondary"
            size="compact"
            onPress={() => {
              void Haptics.selectionAsync();
              setEditingBudgets((open) => !open);
            }}
          />
          {props.draft.budgets.length > 0 ? (
            <Button
              label={gt`Clear`}
              tone="text"
              size="compact"
              disabled={!editable}
              onPress={handleClearBudgets}
            />
          ) : null}
        </View>

        {editingBudgets ? (
          <View className="gap-2.5 border-t border-border-subtle pt-3">
            <Text className="text-xs text-foreground-muted">
              <T>
                Seats with the same pool name share one remaining token ceiling. Leave toggled off
                to run without a budget cap.
              </T>
            </Text>
            {props.draft.seats.map((seat) => {
              const entry = props.draft.budgets.find((budget) => budget.seatId === seat.id) ?? null;
              const matched = matchSeatToEnvironmentPool(
                seat,
                props.poolInsights,
                props.serverConfig,
              );
              return (
                <BoardInsetBox key={seat.id} className="gap-2">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="text-sm font-t3-semibold text-foreground">{`@${seat.id}`}</Text>
                    <ThemedSwitch
                      value={entry !== null}
                      disabled={!editable}
                      accessibilityLabel={gt`Track token budget for @${{ handle: seat.id }}`}
                      onValueChange={(enabled) => {
                        void Haptics.selectionAsync();
                        upsertSeatBudget(seat.id, () =>
                          enabled
                            ? {
                                seatId: seat.id,
                                pool:
                                  matched?.poolKey ?? seatProviderDriver(seat, props.serverConfig),
                                remainingTokens:
                                  matched?.estimatedRemainingTokens !== null &&
                                  matched?.estimatedRemainingTokens !== undefined
                                    ? Math.max(0, Math.round(matched.estimatedRemainingTokens))
                                    : 1_000_000,
                                estimate: defaultTurnTokenEstimate(seat),
                              }
                            : null,
                        );
                      }}
                    />
                  </View>
                  {entry ? (
                    <View className="gap-2">
                      <View className="gap-1">
                        <Text className="text-2xs text-foreground-muted">
                          <T>Shared pool ID</T>
                        </Text>
                        <AppTextInput
                          value={entry.pool}
                          editable={editable}
                          autoCapitalize="none"
                          autoCorrect={false}
                          onChangeText={(pool) =>
                            upsertSeatBudget(seat.id, (current) =>
                              current ? { ...current, pool } : null,
                            )
                          }
                          className="rounded-lg border border-border-subtle bg-subtle px-2.5 py-1.5 text-xs text-foreground"
                        />
                      </View>
                      <View className="flex-row gap-2">
                        <View className="flex-1 gap-1">
                          <Text className="text-2xs text-foreground-muted">
                            <T>Remaining tokens</T>
                          </Text>
                          <AppTextInput
                            value={entry.remainingTokens > 0 ? String(entry.remainingTokens) : ""}
                            placeholder="0"
                            editable={editable}
                            keyboardType="number-pad"
                            onChangeText={(raw) => {
                              const digits = raw.replace(/[^0-9]/g, "");
                              const parsed = digits.length > 0 ? Number(digits) : 0;
                              upsertSeatBudget(seat.id, (current) =>
                                current
                                  ? {
                                      ...current,
                                      remainingTokens: Number.isFinite(parsed) ? parsed : 0,
                                    }
                                  : null,
                              );
                            }}
                            className="rounded-lg border border-border-subtle bg-subtle px-2.5 py-1.5 text-xs tabular-nums text-foreground"
                          />
                        </View>
                        <View className="flex-1 gap-1">
                          <Text className="text-2xs text-foreground-muted">
                            <T>Est. tokens / turn</T>
                          </Text>
                          <AppTextInput
                            value={entry.estimate > 0 ? String(entry.estimate) : ""}
                            placeholder="1"
                            editable={editable}
                            keyboardType="number-pad"
                            onChangeText={(raw) => {
                              const digits = raw.replace(/[^0-9]/g, "");
                              const parsed = digits.length > 0 ? Number(digits) : 0;
                              upsertSeatBudget(seat.id, (current) =>
                                current
                                  ? {
                                      ...current,
                                      estimate: Number.isFinite(parsed) ? parsed : 0,
                                    }
                                  : null,
                              );
                            }}
                            className="rounded-lg border border-border-subtle bg-subtle px-2.5 py-1.5 text-xs tabular-nums text-foreground"
                          />
                        </View>
                      </View>
                    </View>
                  ) : null}
                </BoardInsetBox>
              );
            })}
          </View>
        ) : null}
      </BoardGlassCard>

      {errorMessage ? (
        <BoardInsetBox className="flex-row items-center gap-2">
          <SymbolView
            name="exclamationmark.circle"
            size={15}
            tintColorClassName="accent-danger-foreground"
            type="monochrome"
          />
          <Text className="min-w-0 flex-1 text-xs font-t3-medium text-danger-foreground">
            {errorMessage}
          </Text>
        </BoardInsetBox>
      ) : null}

      {props.isNewBoard ? (
        <Button
          label={gt`Start board`}
          icon="play.fill"
          tone="primary"
          fullWidth
          loading={props.pending}
          disabled={!editable || props.validationError !== null}
          onPress={props.onSubmit}
        />
      ) : props.dirty && editable ? (
        <View className="flex-row items-center justify-end gap-2">
          <Button
            label={gt`Discard`}
            tone="secondary"
            size="compact"
            disabled={props.pending}
            onPress={props.onDiscardChanges}
          />
          <Button
            label={gt`Save configuration`}
            icon="checkmark"
            tone="primary"
            size="compact"
            loading={props.pending}
            disabled={props.validationError !== null}
            onPress={props.onSubmit}
          />
        </View>
      ) : null}
    </View>
  );
}
