import type { BoardSeat } from "@t3tools/contracts/agentBoard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { createModelSelection } from "@t3tools/shared/model";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { T, useGT, useLocale, Var } from "gt-react";
import { PlusIcon, Trash2Icon } from "lucide-react";

import { getCustomModelOptionsByInstance } from "../../modelSelection";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { textDirection } from "../../textDirection";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { AgentBoardAvatar } from "./AgentBoardAvatar";
import {
  formatCountdownMs,
  formatSeatModelSummary,
  MAX_BOARD_SEATS,
  MIN_BOARD_SEATS,
  sanitizeHandle,
  type ResolvedSeatPool,
  type SeatBudgetOverride,
  type SeatTrackRecord,
} from "./agentBoard.logic";

function selectsPlanAgent(options: BoardSeat["modelSelection"]["options"]): boolean {
  return options?.some((option) => option.id === "agent" && option.value === "plan") === true;
}

export function AgentBoardSeatEditor({
  environmentId,
  providers,
  settings,
  entries,
  seats,
  seatKeys,
  budgetOverrides,
  seatPools,
  trackRecords,
  highlightedSeatId,
  readOnly,
  onUpdateSeat,
  onToggleWriter,
  onAddSeat,
  onRemoveSeat,
  onUpdateBudgetOverride,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
  readonly settings: UnifiedSettings;
  readonly entries: readonly ProviderInstanceEntry[];
  readonly seats: readonly BoardSeat[];
  readonly seatKeys: readonly string[];
  readonly budgetOverrides: Readonly<Record<string, SeatBudgetOverride>>;
  readonly seatPools: ReadonlyMap<string, ResolvedSeatPool>;
  readonly trackRecords: ReadonlyMap<string, SeatTrackRecord>;
  readonly highlightedSeatId: string | null;
  readonly readOnly: boolean;
  readonly onUpdateSeat: (index: number, patch: Partial<BoardSeat>) => void;
  readonly onToggleWriter: (index: number, writer: boolean) => void;
  readonly onAddSeat: () => void;
  readonly onRemoveSeat: (index: number) => void;
  readonly onUpdateBudgetOverride: (seatId: string, patch: Partial<SeatBudgetOverride>) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const enabledCount = seats.filter((seat) => seat.enabled).length;
  const hasWriter = seats.some((seat) => seat.writer);
  const rolePresets = [
    {
      label: gt`Implementation`,
      text: gt`Implement the requested changes, run targeted tests, and report files and evidence.`,
    },
    {
      label: gt`Design review`,
      text: gt`Review architecture, contracts, edge cases, and maintainability without editing files.`,
    },
    {
      label: gt`UX review`,
      text: gt`Check interaction flows, visual hierarchy, accessibility, and responsive ergonomics.`,
    },
    {
      label: gt`Regression testing`,
      text: gt`Verify edge cases, error paths, and regression coverage with concrete reproduction steps.`,
    },
    {
      label: gt`Spec & coordination`,
      text: gt`Clarify scope, track open questions, and summarize agreed decisions concisely.`,
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-foreground">
            <T>
              Team seats (<Var>{seats.length}</Var> / <Var>{MAX_BOARD_SEATS}</Var>)
            </T>
          </h3>
          <p className="text-xs text-muted-foreground">
            {hasWriter ? (
              <T>
                Multiple seats can share a provider with different models and Effort levels. Only
                the Writer seat edits files.
              </T>
            ) : (
              <T>
                Discussion mode: no seat is marked Writer, so every seat reviews and discusses
                without editing files.
              </T>
            )}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={readOnly || seats.length >= MAX_BOARD_SEATS}
          onClick={onAddSeat}
        >
          <PlusIcon />
          <T>Add seat</T>
        </Button>
      </div>

      <div className="space-y-3">
        {seats.map((seat, index) => {
          const activeEntry = entries.find(
            (candidate) => candidate.instanceId === seat.modelSelection.instanceId,
          );
          const modelOptionsByInstance = getCustomModelOptionsByInstance(
            settings,
            providers,
            seat.modelSelection.instanceId,
            seat.modelSelection.model,
            { keepHiddenSelection: true },
          );
          const summary = formatSeatModelSummary(seat.modelSelection, entries);
          const pool = seatPools.get(seat.id);
          const record = trackRecords.get(seat.id);
          const override = budgetOverrides[seat.id];
          const isHighlighted = highlightedSeatId === seat.id;
          const canDisable = !seat.enabled || enabledCount > MIN_BOARD_SEATS;
          const handleInputId = `agent-board-seat-handle-${index}`;
          const roleInputId = `agent-board-seat-role-${index}`;
          const remainingInputId = `agent-board-seat-remaining-${index}`;
          const estimateInputId = `agent-board-seat-estimate-${index}`;

          return (
            <section
              key={seatKeys[index] ?? seat.id}
              data-seat-card={seat.id}
              className={
                isHighlighted
                  ? "rounded-xl border border-primary/50 bg-card p-4 shadow-xs"
                  : "rounded-xl border border-border/70 bg-card/70 p-4"
              }
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <AgentBoardAvatar
                    index={index}
                    size="md"
                    mark={seat.writer ? "writer" : null}
                    dimmed={!seat.enabled}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1">
                        <span className="text-sm font-medium text-muted-foreground">@</span>
                        <div className="w-40">
                          <Input
                            id={handleInputId}
                            size="compact"
                            font="mono"
                            aria-label={gt`Seat handle`}
                            disabled={readOnly}
                            maxLength={40}
                            value={seat.id}
                            onChange={(event) =>
                              onUpdateSeat(index, {
                                id: sanitizeHandle(event.currentTarget.value),
                              })
                            }
                          />
                        </div>
                      </div>
                      {seat.writer ? (
                        <Badge variant="info" size="sm">
                          <T>Writer</T>
                        </Badge>
                      ) : (
                        <Badge variant="secondary" size="sm">
                          <T>Reviewer</T>
                        </Badge>
                      )}
                      {!seat.enabled ? (
                        <Badge variant="outline" size="sm">
                          <T>Disabled</T>
                        </Badge>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">
                      {summary.fullLabel || gt`Choose a model below`}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                    <Switch
                      size="sm"
                      checked={seat.writer}
                      disabled={readOnly}
                      aria-label={gt`Allow @${{ handle: seat.id }} to edit workspace`}
                      onCheckedChange={(checked) => onToggleWriter(index, checked)}
                    />
                    <span>
                      <T>Writer</T>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                    <Switch
                      size="sm"
                      checked={seat.enabled}
                      disabled={readOnly || !canDisable}
                      aria-label={gt`Enable @${{ handle: seat.id }}`}
                      onCheckedChange={(checked) => onUpdateSeat(index, { enabled: checked })}
                    />
                    <span>
                      <T>Enabled</T>
                    </span>
                  </label>
                  <Button
                    size="icon-xs"
                    variant="ghost-destructive"
                    disabled={readOnly || seats.length <= MIN_BOARD_SEATS}
                    aria-label={gt`Remove @${{ handle: seat.id }}`}
                    onClick={() => onRemoveSeat(index)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              </div>

              <div className="mt-3 space-y-3">
                <div className="space-y-1.5">
                  <Label>
                    <T>Model &amp; Effort</T>
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <ProviderModelPicker
                      environmentId={environmentId}
                      disabled={readOnly || entries.length === 0}
                      activeInstanceId={seat.modelSelection.instanceId}
                      model={seat.modelSelection.model}
                      lockedProvider={null}
                      instanceEntries={entries}
                      modelOptionsByInstance={modelOptionsByInstance}
                      isComposerOwned={false}
                      triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                      onInstanceModelChange={(instanceId, model) => {
                        if (
                          instanceId === seat.modelSelection.instanceId &&
                          model === seat.modelSelection.model
                        ) {
                          return;
                        }
                        onUpdateSeat(index, {
                          modelSelection: createModelSelection(instanceId, model),
                        });
                      }}
                    />
                    {activeEntry && seat.modelSelection.model ? (
                      <TraitsPicker
                        provider={activeEntry.driverKind}
                        instanceId={seat.modelSelection.instanceId}
                        models={activeEntry.models}
                        model={seat.modelSelection.model}
                        modelOptions={seat.modelSelection.options ?? []}
                        allowPromptInjectedEffort={false}
                        includePlanAgent={selectsPlanAgent(seat.modelSelection.options)}
                        disabled={readOnly}
                        triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                        onModelOptionsChange={(options) =>
                          onUpdateSeat(index, {
                            modelSelection: createModelSelection(
                              seat.modelSelection.instanceId,
                              seat.modelSelection.model,
                              options,
                            ),
                          })
                        }
                      />
                    ) : null}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor={roleInputId}>
                      <T>Role &amp; instructions</T>
                    </Label>
                    {!readOnly ? (
                      <div className="flex flex-wrap gap-1">
                        {rolePresets.map((preset) => (
                          <Button
                            key={preset.label}
                            size="micro"
                            variant="ghost"
                            onClick={() => onUpdateSeat(index, { role: preset.text })}
                          >
                            {preset.label}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <Textarea
                    id={roleInputId}
                    size="sm"
                    rows={2}
                    disabled={readOnly}
                    maxLength={1000}
                    dir={textDirection(seat.role)}
                    placeholder={gt`Describe this seat's responsibility and review lens…`}
                    value={seat.role}
                    onChange={(event) => onUpdateSeat(index, { role: event.currentTarget.value })}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium text-foreground">
                      {pool?.poolLabel ?? gt`No pool data`}
                    </span>
                    <span className="tabular-nums">
                      {pool?.estimatedRemainingTokens !== null &&
                      pool?.estimatedRemainingTokens !== undefined ? (
                        <T>
                          ~<Var>{formatTokens(pool.estimatedRemainingTokens, locale)}</Var> tok left
                        </T>
                      ) : (
                        <T>Live token estimate unavailable</T>
                      )}
                    </span>
                    {pool?.remainingPercent !== null && pool?.remainingPercent !== undefined ? (
                      <span className="tabular-nums">
                        <T>
                          <Var>{Math.round(pool.remainingPercent)}</Var>% window left
                        </T>
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                    {record && record.ratings > 0 ? (
                      <span className="font-medium text-foreground">
                        <T>
                          Track record: <Var>{record.hits}</Var>/<Var>{record.ratings}</Var> helpful
                        </T>
                      </span>
                    ) : (
                      <span>
                        <T>No rated turns for this model &amp; Effort yet</T>
                      </span>
                    )}
                    {record?.avgTokens ? (
                      <span>
                        <T>
                          ~<Var>{formatTokens(record.avgTokens, locale)}</Var> tok/turn
                        </T>
                      </span>
                    ) : null}
                    {record?.avgDurationMs ? (
                      <span>
                        <T>
                          ~<Var>{formatCountdownMs(record.avgDurationMs)}</Var>/turn
                        </T>
                      </span>
                    ) : null}
                  </div>
                </div>

                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer select-none py-0.5 hover:text-foreground">
                    <T>Optional manual token budget override</T>
                  </summary>
                  <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor={remainingInputId}>
                        <T>Remaining pool tokens (override)</T>
                      </Label>
                      <Input
                        id={remainingInputId}
                        size="compact"
                        font="mono"
                        type="number"
                        min={0}
                        step={50_000}
                        disabled={readOnly}
                        placeholder={
                          pool?.estimatedRemainingTokens !== null &&
                          pool?.estimatedRemainingTokens !== undefined
                            ? String(pool.estimatedRemainingTokens)
                            : gt`Auto`
                        }
                        value={
                          override?.remainingTokens !== null &&
                          override?.remainingTokens !== undefined
                            ? String(override.remainingTokens)
                            : ""
                        }
                        onChange={(event) => {
                          const raw = event.currentTarget.value.trim();
                          const parsed = raw === "" ? null : Math.max(0, Math.round(Number(raw)));
                          onUpdateBudgetOverride(seat.id, {
                            remainingTokens:
                              parsed !== null && Number.isFinite(parsed) ? parsed : null,
                          });
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={estimateInputId}>
                        <T>Estimated tokens per turn</T>
                      </Label>
                      <Input
                        id={estimateInputId}
                        size="compact"
                        font="mono"
                        type="number"
                        min={1}
                        step={25_000}
                        disabled={readOnly}
                        placeholder={record?.avgTokens ? String(record.avgTokens) : gt`Auto`}
                        value={
                          override?.estimate !== null && override?.estimate !== undefined
                            ? String(override.estimate)
                            : ""
                        }
                        onChange={(event) => {
                          const raw = event.currentTarget.value.trim();
                          const parsed = raw === "" ? null : Math.max(1, Math.round(Number(raw)));
                          onUpdateBudgetOverride(seat.id, {
                            estimate: parsed !== null && Number.isFinite(parsed) ? parsed : null,
                          });
                        }}
                      />
                    </div>
                  </div>
                </details>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
