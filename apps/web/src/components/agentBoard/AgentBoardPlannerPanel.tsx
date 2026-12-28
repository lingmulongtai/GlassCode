import type { AgentBoardPresetId } from "@t3tools/shared/agentBoard";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import {
  AlertTriangleIcon,
  ClockIcon,
  GaugeIcon,
  MessageSquareIcon,
  MoonIcon,
  ShieldCheckIcon,
  ShuffleIcon,
} from "lucide-react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { textDirection } from "../../textDirection";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import {
  detectActiveBoardPreset,
  formatCountdownMs,
  MAX_BOARD_TURNS,
  MAX_RESERVE_PERCENT,
  MIN_BOARD_TURNS,
  type BoardDraft,
  type DeadlineMode,
  type PoolForecast,
  type ProviderResetOption,
  type SeatTrackRecord,
} from "./agentBoard.logic";

const DURATION_PRESETS = [30, 60, 120, 240] as const;

export function AgentBoardPlannerPanel({
  draft,
  nowMs,
  readOnly,
  isNewBoard,
  resetOptions,
  resolvedDeadlineMs,
  forecasts,
  trackRecords,
  onPatchDraft,
  onApplyPreset,
}: {
  readonly draft: BoardDraft;
  readonly nowMs: number;
  readonly readOnly: boolean;
  readonly isNewBoard: boolean;
  readonly resetOptions: readonly ProviderResetOption[];
  readonly resolvedDeadlineMs: number;
  readonly forecasts: readonly PoolForecast[];
  readonly trackRecords: ReadonlyMap<string, SeatTrackRecord>;
  readonly onPatchDraft: (patch: Partial<BoardDraft>) => void;
  readonly onApplyPreset: (presetId: AgentBoardPresetId) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);

  const selectedReset =
    resetOptions.find((option) => option.key === draft.deadlineResetKey) ?? resetOptions[0] ?? null;

  const avgTurnDurations = draft.seats.flatMap((seat) => {
    if (!seat.enabled) return [];
    const avg = trackRecords.get(seat.id)?.avgDurationMs;
    return avg ? [avg] : [];
  });
  const averageObservedTurnMs =
    avgTurnDurations.length > 0
      ? Math.round(
          avgTurnDurations.reduce((sum, value) => sum + value, 0) / avgTurnDurations.length,
        )
      : null;
  const remainingWindowMs = resolvedDeadlineMs > nowMs ? resolvedDeadlineMs - nowMs : 0;
  const estimatedTurnsBeforeDeadline =
    remainingWindowMs > 0 && averageObservedTurnMs !== null && averageObservedTurnMs > 0
      ? Math.floor(remainingWindowMs / averageObservedTurnMs)
      : null;

  const deadlineModes: readonly { readonly mode: DeadlineMode; readonly label: string }[] = [
    { mode: "none", label: gt`No deadline` },
    { mode: "reset", label: gt`Until provider reset` },
    { mode: "duration", label: gt`Duration` },
    { mode: "clock", label: gt`Specific time` },
  ];
  const activePresetId = detectActiveBoardPreset(draft);
  const presets: readonly {
    readonly id: AgentBoardPresetId;
    readonly label: string;
    readonly summary: string;
  }[] = [
    {
      id: "overnight_build",
      label: gt`Overnight build`,
      summary: gt`Blueprint first · self-healing build/test loop · 24 turns`,
    },
    {
      id: "architecture_review",
      label: gt`Build & review`,
      summary: gt`1 writer + 2 independent reviewers · 12 turns`,
    },
    {
      id: "discussion",
      label: gt`Discussion`,
      summary: gt`Read-only multi-angle debate & synthesis · 10 turns`,
    },
  ];

  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-xl border border-border/70 bg-card/70 p-4">
        {isNewBoard && !readOnly ? (
          <div className="space-y-2">
            <Label>
              <T>Workflow preset</T>
            </Label>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <Button
                  key={preset.id}
                  size="xs"
                  variant={activePresetId === preset.id ? "secondary" : "outline"}
                  onClick={() => onApplyPreset(preset.id)}
                >
                  {preset.id === "overnight_build" ? (
                    <MoonIcon className="size-3.5" />
                  ) : preset.id === "architecture_review" ? (
                    <ShieldCheckIcon className="size-3.5" />
                  ) : (
                    <MessageSquareIcon className="size-3.5" />
                  )}
                  {preset.label}
                </Button>
              ))}
            </div>
            {activePresetId ? (
              <p className="text-xs text-muted-foreground">
                {presets.find((preset) => preset.id === activePresetId)?.summary}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-1">
          <Label htmlFor="agent-board-goal">
            <T>Goal</T>
          </Label>
          <Textarea
            id="agent-board-goal"
            rows={3}
            disabled={readOnly}
            maxLength={12_000}
            dir={textDirection(draft.goal)}
            placeholder={gt`Describe what the board should investigate, implement, or review. Mention @handle to route the opening turn.`}
            value={draft.goal}
            onChange={(event) => onPatchDraft({ goal: event.currentTarget.value })}
          />
          <p className="text-xs text-muted-foreground">
            <T>
              Queue one task per line with - [ ]. Add #tags to goals and roles to guide assignments.
            </T>
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <ShuffleIcon className="size-3.5 text-primary" />
                <T>Auto-assign</T>
              </div>
              <p className="text-xs text-muted-foreground">
                <T>Rank by ratings &amp; headroom</T>
              </p>
            </div>
            <Switch
              size="sm"
              checked={draft.autoAssign}
              disabled={readOnly}
              aria-label={gt`Automatic assignment`}
              onCheckedChange={(checked) => onPatchDraft({ autoAssign: checked })}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="agent-board-max-turns">
              <T>Max agent turns</T>
            </Label>
            <Input
              id="agent-board-max-turns"
              size="compact"
              font="mono"
              type="number"
              min={MIN_BOARD_TURNS}
              max={MAX_BOARD_TURNS}
              disabled={readOnly}
              value={draft.maxTurns > 0 ? String(draft.maxTurns) : ""}
              onChange={(event) => {
                const raw = event.currentTarget.value.trim();
                if (raw === "") {
                  onPatchDraft({ maxTurns: 0 });
                  return;
                }
                const value = Number(raw);
                if (Number.isFinite(value)) {
                  onPatchDraft({
                    maxTurns: Math.min(MAX_BOARD_TURNS, Math.max(0, Math.round(value))),
                  });
                }
              }}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="agent-board-reserve">
              <T>Reserve headroom (%)</T>
            </Label>
            <Input
              id="agent-board-reserve"
              size="compact"
              font="mono"
              type="number"
              min={0}
              max={MAX_RESERVE_PERCENT}
              disabled={readOnly}
              value={String(draft.reservePercent)}
              onChange={(event) => {
                const raw = event.currentTarget.value.trim();
                const value = raw === "" ? 0 : Number(raw);
                if (Number.isFinite(value)) {
                  onPatchDraft({
                    reservePercent: Math.max(0, Math.min(MAX_RESERVE_PERCENT, Math.round(value))),
                  });
                }
              }}
            />
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-border/70 bg-card/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClockIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              <T>Timer &amp; deadline</T>
            </h3>
          </div>
          {resolvedDeadlineMs > nowMs ? (
            <Badge variant="info" size="sm">
              <span className="tabular-nums">
                <T>
                  <Var>{formatCountdownMs(resolvedDeadlineMs - nowMs)}</Var> remaining
                </T>
              </span>
            </Badge>
          ) : draft.deadlineMode !== "none" ? (
            <Badge variant="warning" size="sm">
              <T>Deadline reached</T>
            </Badge>
          ) : (
            <Badge variant="outline" size="sm">
              <T>No deadline</T>
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {deadlineModes.map(({ mode, label }) => (
            <Button
              key={mode}
              size="xs"
              variant={draft.deadlineMode === mode ? "secondary" : "outline"}
              disabled={readOnly}
              onClick={() =>
                onPatchDraft({
                  fixedDeadlineMs: 0,
                  deadlineMode: mode,
                  ...(mode === "reset" && !draft.deadlineResetKey && resetOptions[0]
                    ? { deadlineResetKey: resetOptions[0].key }
                    : {}),
                })
              }
            >
              {label}
            </Button>
          ))}
        </div>

        {draft.deadlineMode === "reset" ? (
          resetOptions.length > 0 ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <div className="space-y-1">
                <Label htmlFor="agent-board-reset-window">
                  <T>Provider reset window</T>
                </Label>
                <Select
                  disabled={readOnly}
                  value={selectedReset?.key ?? ""}
                  onValueChange={(value) => {
                    if (value) onPatchDraft({ fixedDeadlineMs: 0, deadlineResetKey: value });
                  }}
                >
                  <SelectTrigger id="agent-board-reset-window" size="sm">
                    <SelectValue>
                      {selectedReset
                        ? `${selectedReset.poolLabel} · ${selectedReset.windowLabel} (${formatCountdownMs(selectedReset.resetsAtMs - nowMs)})`
                        : gt`Select reset window`}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {resetOptions.map((option) => (
                      <SelectItem
                        key={option.key}
                        value={option.key}
                        label={`${option.poolLabel} · ${option.windowLabel}`}
                      >
                        <div className="flex min-w-0 flex-col">
                          <span className="truncate font-medium">
                            {option.poolLabel} · {option.windowLabel}
                          </span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {gt`Resets ${{
                              time: formatUpcomingTimestamp(
                                new Date(option.resetsAtMs).toISOString(),
                                timestampFormat,
                                nowMs,
                                undefined,
                                m,
                              ),
                            }} · ${{ countdown: formatCountdownMs(option.resetsAtMs - nowMs) }} · ${{
                              pct: Math.round(option.remainingPercent),
                            }}% left`}
                          </span>
                        </div>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="agent-board-handoff-buffer">
                  <T>Handoff buffer (min)</T>
                </Label>
                <Input
                  id="agent-board-handoff-buffer"
                  size="compact"
                  font="mono"
                  type="number"
                  min={0}
                  max={120}
                  disabled={readOnly}
                  value={String(draft.handoffBufferMinutes)}
                  onChange={(event) => {
                    const value = Number(event.currentTarget.value);
                    if (Number.isFinite(value)) {
                      onPatchDraft({
                        handoffBufferMinutes: Math.max(0, Math.min(120, Math.round(value))),
                      });
                    }
                  }}
                />
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
              <T>
                No provider on this environment currently reports an upcoming reset window. Use
                Duration or Specific time instead.
              </T>
            </p>
          )
        ) : null}

        {draft.deadlineMode === "duration" ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {DURATION_PRESETS.map((minutes) => (
                <Button
                  key={minutes}
                  size="xs"
                  variant={draft.deadlineDurationMinutes === minutes ? "secondary" : "outline"}
                  disabled={readOnly}
                  onClick={() =>
                    onPatchDraft({ fixedDeadlineMs: 0, deadlineDurationMinutes: minutes })
                  }
                >
                  {minutes >= 60 ? gt`${{ hours: minutes / 60 }}h` : gt`${{ minutes }}m`}
                </Button>
              ))}
            </div>
            <div className="max-w-48 space-y-1">
              <Label htmlFor="agent-board-duration-mins">
                <T>Custom duration (minutes)</T>
              </Label>
              <Input
                id="agent-board-duration-mins"
                size="compact"
                font="mono"
                type="number"
                min={1}
                max={10_080}
                disabled={readOnly}
                value={
                  draft.deadlineDurationMinutes > 0 ? String(draft.deadlineDurationMinutes) : ""
                }
                onChange={(event) => {
                  const raw = event.currentTarget.value.trim();
                  if (raw === "") {
                    onPatchDraft({ fixedDeadlineMs: 0, deadlineDurationMinutes: 0 });
                    return;
                  }
                  const value = Number(raw);
                  if (Number.isFinite(value)) {
                    onPatchDraft({
                      fixedDeadlineMs: 0,
                      deadlineDurationMinutes: Math.max(0, Math.min(10_080, Math.round(value))),
                    });
                  }
                }}
              />
            </div>
          </div>
        ) : null}

        {draft.deadlineMode === "clock" ? (
          <div className="max-w-48 space-y-1">
            <Label htmlFor="agent-board-clock-time">
              <T>Stop at next occurrence</T>
            </Label>
            <Input
              id="agent-board-clock-time"
              size="compact"
              nativeInput
              type="time"
              disabled={readOnly}
              value={draft.deadlineClockTime}
              onChange={(event) =>
                onPatchDraft({
                  fixedDeadlineMs: 0,
                  deadlineClockTime: event.currentTarget.value || "06:00",
                })
              }
            />
          </div>
        ) : null}

        {resolvedDeadlineMs > nowMs ? (
          <div className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <p className="text-foreground">
              <T>
                Deadline locks at{" "}
                <strong className="tabular-nums">
                  <Var>
                    {formatUpcomingTimestamp(
                      new Date(resolvedDeadlineMs).toISOString(),
                      timestampFormat,
                      nowMs,
                      undefined,
                      m,
                    )}
                  </Var>
                </strong>{" "}
                (<Var>{formatCountdownMs(resolvedDeadlineMs - nowMs)}</Var> from now).
              </T>
            </p>
            {estimatedTurnsBeforeDeadline !== null && averageObservedTurnMs !== null ? (
              <p className="mt-0.5 tabular-nums">
                <T>
                  Based on observed turns (~<Var>{formatCountdownMs(averageObservedTurnMs)}</Var>{" "}
                  avg), roughly <Var>{estimatedTurnsBeforeDeadline}</Var> turns fit before the
                  deadline.
                </T>
              </p>
            ) : (
              <p className="mt-0.5">
                <T>
                  Turn pacing refines automatically as real turn durations are recorded on this
                  project.
                </T>
              </p>
            )}
          </div>
        ) : null}
      </section>

      <section className="space-y-3 rounded-xl border border-border/70 bg-card/70 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GaugeIcon className="size-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              <T>Real token forecasts by pool</T>
            </h3>
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            <T>
              Keeping <Var>{draft.reservePercent}</Var>% reserve
            </T>
          </span>
        </div>

        {forecasts.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            <T>Enable at least two seats with models to inspect pooled token forecasts.</T>
          </p>
        ) : (
          <div className="space-y-3">
            {forecasts.map((forecast) => {
              const ratio =
                forecast.allocatableTokens !== null && forecast.allocatableTokens > 0
                  ? Math.min(
                      100,
                      (forecast.projectedRoundTokens / forecast.allocatableTokens) * 100,
                    )
                  : forecast.overBudget
                    ? 100
                    : 0;
              return (
                <div
                  key={forecast.poolId}
                  className="space-y-1.5 rounded-lg border border-border/60 bg-muted/25 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-foreground">
                        {forecast.poolLabel}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground" dir="ltr">
                        {forecast.seatIds.map((id) => `@${id}`).join(", ")}
                      </span>
                      {forecast.isManualOverride ? (
                        <Badge variant="outline" size="sm">
                          <T>Manual override</T>
                        </Badge>
                      ) : null}
                    </div>
                    {forecast.overBudget ? (
                      <Badge variant="warning" size="sm">
                        <AlertTriangleIcon />
                        <T>Over allocatable budget</T>
                      </Badge>
                    ) : forecast.estimatedRoundsLeft !== null ? (
                      <Badge variant="success" size="sm">
                        <span className="tabular-nums">
                          <T>
                            ~<Var>{forecast.estimatedRoundsLeft}</Var> rounds fit
                          </T>
                        </span>
                      </Badge>
                    ) : (
                      <Badge variant="outline" size="sm">
                        <T>Unmetered</T>
                      </Badge>
                    )}
                  </div>

                  {forecast.allocatableTokens !== null ? (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={
                          forecast.overBudget
                            ? "h-full rounded-full bg-warning"
                            : "h-full rounded-full bg-primary"
                        }
                        style={{ width: `${ratio}%` }}
                      />
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    <span>
                      <T>
                        Projected round: ~
                        <Var>{formatTokens(forecast.projectedRoundTokens, locale)}</Var> tok
                      </T>
                    </span>
                    <span>
                      {forecast.allocatableTokens !== null &&
                      forecast.totalRemainingTokens !== null ? (
                        <T>
                          Allocatable: ~
                          <Var>{formatTokens(forecast.allocatableTokens, locale)}</Var> / ~
                          <Var>{formatTokens(forecast.totalRemainingTokens, locale)}</Var> tok
                        </T>
                      ) : (
                        <T>No live remaining token estimate reported for this pool</T>
                      )}
                    </span>
                    {forecast.spentTokens > 0 ? (
                      <span>
                        <T>
                          Spent on board: <Var>{formatTokens(forecast.spentTokens, locale)}</Var>{" "}
                          tok
                        </T>
                      </span>
                    ) : null}
                    {forecast.nextResetAtMs !== null && forecast.nextResetAtMs > nowMs ? (
                      <span>
                        <T>
                          Next reset in{" "}
                          <Var>{formatCountdownMs(forecast.nextResetAtMs - nowMs)}</Var>
                        </T>
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
