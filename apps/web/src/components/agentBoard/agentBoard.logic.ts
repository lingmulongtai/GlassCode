import {
  AGENT_BOARD_PRESETS,
  boardAccountPool,
  buildPresetBoardSeats,
  getAgentBoardPreset,
  type AgentBoardPresetId,
} from "@t3tools/shared/agentBoard";
import type {
  BoardBudget,
  BoardConfig,
  BoardPost,
  BoardSeat,
  BoardState,
} from "@t3tools/contracts/agentBoard";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import {
  createModelSelection,
  formatModelSlugName,
  getProviderOptionCurrentLabel,
  getProviderOptionDescriptors,
} from "@t3tools/shared/model";
import {
  accountWindowEstimateKey,
  poolWindowEstimateKey,
  windowMatchesUsageModel,
  type LimitWindowTokenEstimate,
} from "@t3tools/shared/usageLimitEstimates";
import {
  displayLimitWindows,
  planUsageWindows,
  remainingPercent,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";

import { getProviderModelCapabilities } from "../../providerModels";
import type { ProviderInstanceEntry } from "../../providerInstances";

export const MIN_BOARD_SEATS = 2;
export const MAX_BOARD_SEATS = 8;
export const MIN_BOARD_TURNS = 2;
export const MAX_BOARD_TURNS = 100;
export const MAX_RESERVE_PERCENT = 90;
const DEFAULT_MAX_TURNS = 12;
const DEFAULT_RESERVE_PERCENT = 20;
const DEFAULT_HANDOFF_BUFFER_MINUTES = 15;
const DEFAULT_DURATION_MINUTES = 90;
const DEFAULT_FALLBACK_TURN_TOKENS = 250_000;

const HANDLE_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/;
const DEFAULT_HANDLES = ["nagi", "kai", "mio", "ren", "sora", "lumi", "rui", "tomo"] as const;

export type DeadlineMode = "none" | "reset" | "duration" | "clock";

export interface SeatBudgetOverride {
  readonly remainingTokens: number | null;
  readonly estimate: number | null;
}

export interface BoardDraft {
  readonly projectId: ProjectId;
  readonly sourceThreadId?: ThreadId | undefined;
  readonly goal: string;
  readonly seats: readonly BoardSeat[];
  readonly seatKeys: readonly string[];
  readonly budgetOverrides: Readonly<Record<string, SeatBudgetOverride>>;
  readonly deadlineMode: DeadlineMode;
  readonly deadlineResetKey: string;
  readonly deadlineDurationMinutes: number;
  readonly deadlineClockTime: string;
  readonly handoffBufferMinutes: number;
  readonly fixedDeadlineMs: number;
  readonly maxTurns: number;
  readonly reservePercent: number;
  readonly autoAssign: boolean;
}

export interface ProviderResetOption {
  readonly key: string;
  readonly driver: ProviderDriverKind;
  readonly poolId: string;
  readonly poolLabel: string;
  readonly windowId: string;
  readonly windowLabel: string;
  readonly resetsAtMs: number;
  readonly remainingPercent: number;
}

export interface ResolvedSeatPool {
  readonly poolId: string;
  readonly poolLabel: string;
  readonly driver: ProviderDriverKind | null;
  readonly estimatedRemainingTokens: number | null;
  readonly limitingWindowLabel: string | null;
  readonly nextResetAtMs: number | null;
  readonly remainingPercent: number | null;
  readonly blockedByWeekly: boolean;
}

export interface SeatTrackRecord {
  readonly hits: number;
  readonly ratings: number;
  readonly turns: number;
  readonly avgTokens: number | null;
  readonly avgDurationMs: number | null;
  readonly rate: number | null;
}

export interface PoolForecast {
  readonly poolId: string;
  readonly poolLabel: string;
  readonly seatIds: readonly string[];
  readonly totalRemainingTokens: number | null;
  readonly allocatableTokens: number | null;
  readonly spentTokens: number;
  readonly projectedRoundTokens: number;
  readonly estimatedRoundsLeft: number | null;
  readonly overBudget: boolean;
  readonly nextResetAtMs: number | null;
  readonly isManualOverride: boolean;
}

export interface PostTextSegment {
  readonly kind: "text" | "mention";
  readonly value: string;
  readonly start: number;
}

export interface BoardValidationError {
  readonly code:
    | "goal_empty"
    | "seat_count"
    | "handle_invalid"
    | "handle_reserved"
    | "handle_duplicate"
    | "role_empty"
    | "model_missing"
    | "enabled_minimum"
    | "writer_multiple"
    | "turns_range"
    | "reserve_range"
    | "deadline_past";
  readonly seatId?: string;
}

function sameModelSelection(
  left: ModelSelection | undefined,
  right: ModelSelection | undefined,
): boolean {
  if (!left || !right) return false;
  const leftOptions = left.options ?? [];
  const rightOptions = right.options ?? [];
  return (
    left.instanceId === right.instanceId &&
    left.model === right.model &&
    leftOptions.length === rightOptions.length &&
    leftOptions.every((option) =>
      rightOptions.some(
        (candidate) => candidate.id === option.id && candidate.value === option.value,
      ),
    )
  );
}

export function sanitizeHandle(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
}

export function nextAvailableHandle(existing: readonly BoardSeat[]): string {
  const taken = new Set(existing.map((seat) => seat.id.toLowerCase()));
  for (const handle of DEFAULT_HANDLES) {
    if (!taken.has(handle)) return handle;
  }
  for (let index = 1; index <= 99; index += 1) {
    const candidate = `agent-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `seat-${existing.length + 1}`;
}

export function pickDefaultModelSelection(
  entries: readonly ProviderInstanceEntry[],
  offset = 0,
): ModelSelection | null {
  const ready = entries.filter((entry) => entry.enabled && entry.models.length > 0);
  if (ready.length === 0) return null;
  const candidates: ModelSelection[] = [];
  for (const entry of ready) {
    const models = entry.models;
    const defaultModel = models.find((model) => model.isDefault) ?? models[0];
    if (defaultModel) {
      candidates.push(createModelSelection(entry.instanceId, defaultModel.slug));
    }
    for (const model of models) {
      if (model.slug !== defaultModel?.slug) {
        candidates.push(createModelSelection(entry.instanceId, model.slug));
      }
    }
  }
  if (candidates.length === 0) return null;
  return candidates[offset % candidates.length] ?? candidates[0] ?? null;
}

export function buildInitialBoardDraft(input: {
  readonly projectId: ProjectId;
  readonly entries: readonly ProviderInstanceEntry[];
  readonly preferredModel?: ModelSelection | null;
  readonly defaultRoles: readonly [string, string, string];
}): BoardDraft {
  const firstModel = input.preferredModel ?? pickDefaultModelSelection(input.entries);
  const secondModel = firstModel;
  const thirdModel = firstModel;
  const fallbackSelection = firstModel ?? {
    instanceId: "" as ModelSelection["instanceId"],
    model: "",
  };
  const seats: BoardSeat[] = [
    {
      id: DEFAULT_HANDLES[0],
      role: input.defaultRoles[0],
      modelSelection: firstModel ?? fallbackSelection,
      writer: true,
      enabled: true,
    },
    {
      id: DEFAULT_HANDLES[1],
      role: input.defaultRoles[1],
      modelSelection: secondModel ?? fallbackSelection,
      writer: false,
      enabled: true,
    },
    {
      id: DEFAULT_HANDLES[2],
      role: input.defaultRoles[2],
      modelSelection: thirdModel ?? fallbackSelection,
      writer: false,
      enabled: true,
    },
  ];
  return {
    projectId: input.projectId,
    goal: "",
    seats,
    seatKeys: seats.map((seat) => `seat:${seat.id}`),
    budgetOverrides: {},
    deadlineMode: "none",
    deadlineResetKey: "",
    deadlineDurationMinutes: DEFAULT_DURATION_MINUTES,
    deadlineClockTime: "06:00",
    handoffBufferMinutes: DEFAULT_HANDOFF_BUFFER_MINUTES,
    fixedDeadlineMs: 0,
    maxTurns: DEFAULT_MAX_TURNS,
    reservePercent: DEFAULT_RESERVE_PERCENT,
    autoAssign: true,
  };
}

export function boardConfigToDraft(
  config: BoardConfig,
  nowMs: number,
  liveSeatPools?: ReadonlyMap<string, ResolvedSeatPool>,
): BoardDraft {
  const budgetOverrides: Record<string, SeatBudgetOverride> = {};
  for (const budget of config.budgets) {
    const live = liveSeatPools?.get(budget.seatId);
    const matchesLive =
      live !== undefined &&
      live.poolId === budget.pool &&
      live.estimatedRemainingTokens !== null &&
      Math.round(live.estimatedRemainingTokens) === budget.remainingTokens;
    if (!matchesLive) {
      budgetOverrides[budget.seatId] = {
        remainingTokens: budget.remainingTokens,
        estimate: budget.estimate,
      };
    }
  }
  const hasFutureDeadline = config.deadline > nowMs;
  const remainingMinutes = hasFutureDeadline
    ? Math.max(5, Math.round((config.deadline - nowMs) / 60_000))
    : DEFAULT_DURATION_MINUTES;
  return {
    projectId: config.projectId,
    ...(config.sourceThreadId ? { sourceThreadId: config.sourceThreadId } : {}),
    goal: config.goal,
    seats: config.seats.map((seat) => ({ ...seat })),
    seatKeys: config.seats.map((seat, index) => `seat:${seat.id}:${index}`),
    budgetOverrides,
    deadlineMode: config.deadline > 0 ? "duration" : "none",
    deadlineResetKey: "",
    deadlineDurationMinutes: Math.min(10_080, remainingMinutes),
    deadlineClockTime: formatClockInput(config.deadline > 0 ? config.deadline : nowMs + 3_600_000),
    handoffBufferMinutes: DEFAULT_HANDOFF_BUFFER_MINUTES,
    fixedDeadlineMs: config.deadline,
    maxTurns: config.maxTurns,
    reservePercent: config.reservePercent,
    autoAssign: config.autoAssign,
  };
}

function formatClockInput(epochMs: number): string {
  const date = new Date(epochMs);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function resolveModelCanonicalSlug(
  entry: ProviderInstanceEntry | undefined,
  model: string,
): string {
  if (!entry) return model;
  return (
    entry.models.find((candidate) => candidate.slug === model || candidate.aliases?.includes(model))
      ?.slug ?? model
  );
}

export function formatSeatModelSummary(
  selection: ModelSelection,
  entries: readonly ProviderInstanceEntry[],
): {
  readonly providerLabel: string;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly fullLabel: string;
} {
  const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
  const providerLabel =
    entry?.displayName ?? (selection.instanceId ? String(selection.instanceId) : "");
  const matchedModel = entry?.models.find(
    (candidate) =>
      candidate.slug === selection.model || candidate.aliases?.includes(selection.model),
  );
  const modelLabel =
    matchedModel?.name ?? (selection.model ? formatModelSlugName(selection.model) : "");
  let effortLabel: string | null = null;
  if (entry && selection.model) {
    const caps = getProviderModelCapabilities(entry.models, selection.model, entry.driverKind);
    const descriptors = getProviderOptionDescriptors({
      caps,
      selections: selection.options ?? [],
    });
    const labels = descriptors
      .flatMap((descriptor) => {
        if (descriptor.type === "select") {
          const current = getProviderOptionCurrentLabel(descriptor, selection);
          const hasExplicit = (selection.options ?? []).some(
            (option) => option.id === descriptor.id,
          );
          return current && (hasExplicit || descriptor === descriptors[0]) ? [current] : [];
        }
        return descriptor.currentValue === true ? [descriptor.label] : [];
      })
      .slice(0, 2);
    if (labels.length > 0) {
      effortLabel = labels.join(" · ");
    } else if (selection.options && selection.options.length > 0) {
      effortLabel = selection.options
        .map((option) => (typeof option.value === "boolean" ? option.id : String(option.value)))
        .join(" · ");
    }
  } else if (selection.options && selection.options.length > 0) {
    effortLabel = selection.options
      .map((option) => (typeof option.value === "boolean" ? option.id : String(option.value)))
      .join(" · ");
  }
  const parts = [providerLabel, modelLabel, effortLabel].filter(Boolean);
  return {
    providerLabel,
    modelLabel,
    effortLabel,
    fullLabel: parts.join(" · "),
  };
}

function providerFamilyForModel(
  driver: ProviderDriverKind,
  canonicalSlug: string,
): { readonly familyKey: string; readonly familyLabel: string | null } {
  const lower = canonicalSlug.toLowerCase();
  if (driver === "antigravity") {
    if (lower.startsWith("gemini-")) {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- provider model family name
      return { familyKey: "gemini", familyLabel: "Gemini" };
    }
    if (
      !lower.startsWith("model-") &&
      !lower.startsWith("antigravity-model-") &&
      lower !== "unknown" &&
      lower !== "antigravity-unknown"
    ) {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- provider model family name
      return { familyKey: "3p", familyLabel: "Claude / GPT" };
    }
  }
  if (driver === "cursor") {
    if (/^(auto|default|grok|composer)/i.test(canonicalSlug)) {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- provider pool tier name
      return { familyKey: "auto", familyLabel: "Auto" };
    }
    return { familyKey: "api", familyLabel: "API" };
  }
  if (driver === "opencode" && canonicalSlug.startsWith("opencode-go/")) {
    return { familyKey: "go", familyLabel: "Go" };
  }
  return { familyKey: "default", familyLabel: null };
}

function poolFamilyForWindow(
  driver: ProviderDriverKind,
  window: Pick<LimitPoolWindow, "id">,
): { readonly familyKey: string; readonly familyLabel: string | null } {
  if (driver === "antigravity") {
    if (window.id.startsWith("gemini-")) {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- provider model family name
      return { familyKey: "gemini", familyLabel: "Gemini" };
    }
    if (window.id.startsWith("3p-")) {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- provider model family name
      return { familyKey: "3p", familyLabel: "Claude / GPT" };
    }
  }
  if (driver === "cursor") {
    if (window.id === "autoPercentUsed") {
      // oxlint-disable-next-line t3code/no-untranslated-copy -- provider pool tier name
      return { familyKey: "auto", familyLabel: "Auto" };
    }
    if (window.id === "apiPercentUsed") return { familyKey: "api", familyLabel: "API" };
  }
  if (driver === "opencode" && window.id.startsWith("go_")) {
    return { familyKey: "go", familyLabel: "Go" };
  }
  return { familyKey: "default", familyLabel: null };
}

function driverDisplayName(driver: ProviderDriverKind): string {
  return PROVIDER_DISPLAY_NAMES[driver] ?? driver;
}

export function extractProviderResetOptions(
  pools: readonly LimitPool[],
  nowMs: number,
): readonly ProviderResetOption[] {
  const options: ProviderResetOption[] = [];
  for (const pool of pools) {
    const baseName = driverDisplayName(pool.driver);
    const allWindows = displayLimitWindows(pool);
    const hasCodexPlanWindows =
      pool.driver === "codex" && allWindows.some((w) => w.id === "primary" || w.id === "secondary");
    const hasClaudePlanWindows =
      pool.driver === "claudeAgent" &&
      allWindows.some((w) => w.id === "five_hour" || w.id === "seven_day");
    const filteredWindows = allWindows.filter(
      (w) =>
        !(hasCodexPlanWindows && w.id === "individual") &&
        !(hasClaudePlanWindows && w.id === "monthly_spend"),
    );
    for (const poolWindow of filteredWindows) {
      const { familyKey, familyLabel } = poolFamilyForWindow(pool.driver, poolWindow);
      const basePoolLabel = familyLabel ? `${baseName} · ${familyLabel}` : baseName;
      if (pool.accounts.length > 1) {
        for (const member of poolWindow.members) {
          if (member.window.overageAllowed === true) continue;
          const resetAt = member.window.resetsAt ? Date.parse(member.window.resetsAt) : Number.NaN;
          if (!Number.isFinite(resetAt) || resetAt <= nowMs) continue;
          const ids = member.account.instanceIds?.length
            ? member.account.instanceIds
            : member.account.namedBy
              ? [member.account.namedBy.instanceId]
              : [];
          const poolId = boardAccountPool(pool.driver, familyKey, ids);
          const accountSuffix = member.account.displayName ?? ids[0] ?? member.account.key;
          options.push({
            key: `${pool.driver}:${poolWindow.id}:${member.account.key}`,
            driver: pool.driver,
            poolId,
            poolLabel: `${basePoolLabel} · ${accountSuffix}`,
            windowId: poolWindow.id,
            windowLabel: poolWindow.label,
            resetsAtMs: resetAt,
            remainingPercent: remainingPercent(member.window),
          });
        }
        continue;
      }
      const nextReset = poolWindow.resets
        .filter((entry) => entry.at > nowMs && entry.member.window.overageAllowed !== true)
        .toSorted((left, right) => left.at - right.at)[0];
      if (!nextReset) continue;
      const poolId = `${pool.driver}:${familyKey}`;
      options.push({
        key: `${pool.driver}:${poolWindow.id}`,
        driver: pool.driver,
        poolId,
        poolLabel: basePoolLabel,
        windowId: poolWindow.id,
        windowLabel: poolWindow.label,
        resetsAtMs: nextReset.at,
        remainingPercent: poolWindow.remainingPercent,
      });
    }
  }
  return options.toSorted((left, right) => left.resetsAtMs - right.resetsAtMs);
}

function estimateForPoolWindow(input: {
  readonly pool: LimitPool;
  readonly poolWindow: LimitPoolWindow;
  readonly instanceId: ModelSelection["instanceId"];
  readonly poolWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly accountWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
}): LimitWindowTokenEstimate | null {
  const member = input.poolWindow.members.find(
    (candidate) =>
      candidate.account.instanceIds?.includes(input.instanceId) ||
      candidate.account.namedBy?.instanceId === input.instanceId,
  );
  if (member) {
    const accountEstimate = input.accountWindowEstimates.get(
      accountWindowEstimateKey(member.account.key, member.window.kind, member.window.id),
    );
    if (accountEstimate) return accountEstimate;
  }
  if (!member || input.poolWindow.members.length !== 1) return null;
  return (
    input.poolWindowEstimates.get(
      poolWindowEstimateKey(
        input.pool.driver,
        input.poolWindow.id,
        input.poolWindow.members.length,
      ),
    ) ?? null
  );
}

export function resolveSeatPool(input: {
  readonly seat: BoardSeat;
  readonly entries: readonly ProviderInstanceEntry[];
  readonly pools: readonly LimitPool[];
  readonly poolWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly accountWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly nowMs: number;
}): ResolvedSeatPool {
  const entry = input.entries.find(
    (candidate) => candidate.instanceId === input.seat.modelSelection.instanceId,
  );
  if (!entry) {
    const fallbackId = input.seat.modelSelection.instanceId
      ? String(input.seat.modelSelection.instanceId)
      : "unassigned";
    return {
      poolId: fallbackId,
      poolLabel: fallbackId,
      driver: null,
      estimatedRemainingTokens: null,
      limitingWindowLabel: null,
      nextResetAtMs: null,
      remainingPercent: null,
      blockedByWeekly: false,
    };
  }
  const canonicalSlug = resolveModelCanonicalSlug(entry, input.seat.modelSelection.model);
  const { familyKey, familyLabel } = providerFamilyForModel(entry.driverKind, canonicalSlug);
  const baseName = driverDisplayName(entry.driverKind);

  const basePoolLabel = familyLabel ? `${baseName} · ${familyLabel}` : baseName;
  const pool = input.pools.find((candidate) => candidate.driver === entry.driverKind);
  const owner = pool?.accounts.find(
    (a) => a.instanceIds?.includes(entry.instanceId) || a.namedBy?.instanceId === entry.instanceId,
  );
  const poolLabel =
    pool && pool.accounts.length > 1 && owner
      ? `${basePoolLabel} · ${owner.displayName ?? entry.instanceId}`
      : basePoolLabel;
  const poolId = boardAccountPool(
    entry.driverKind,
    familyKey,
    owner?.instanceIds?.length ? owner.instanceIds : [entry.instanceId],
  );
  if (!pool || !owner) {
    return {
      poolId,
      poolLabel,
      driver: entry.driverKind,
      estimatedRemainingTokens: null,
      limitingWindowLabel: null,
      nextResetAtMs: null,
      remainingPercent: null,
      blockedByWeekly: false,
    };
  }
  const allWindows = displayLimitWindows(pool);
  const hasCodexPlanWindows =
    entry.driverKind === "codex" &&
    allWindows.some((w) => w.id === "primary" || w.id === "secondary");
  const hasClaudePlanWindows =
    entry.driverKind === "claudeAgent" &&
    allWindows.some((w) => w.id === "five_hour" || w.id === "seven_day");
  const matchingWindows = allWindows.filter(
    (poolWindow) =>
      !(hasCodexPlanWindows && poolWindow.id === "individual") &&
      !(hasClaudePlanWindows && poolWindow.id === "monthly_spend") &&
      windowMatchesUsageModel(entry.driverKind, poolWindow, canonicalSlug),
  );
  let minTokens: number | null = null;
  let limitingWindowLabel: string | null = null;
  let minRemainingPct: number | null = null;
  let nextResetAtMs: number | null = null;
  let blockedByWeekly = false;
  for (const poolWindow of matchingWindows) {
    const member = poolWindow.members.find((m) => m.account.key === owner.key);
    if (!member || !windowMatchesUsageModel(entry.driverKind, member.window, canonicalSlug))
      continue;
    if (member.window.overageAllowed === true) continue;
    if (planUsageWindows(entry.driverKind, [member.window]).length === 0) continue;
    const windowPct = remainingPercent(member.window);
    if ((member.window.usedPercent ?? 0) >= 100) {
      minTokens = 0;
      limitingWindowLabel = poolWindow.label;
    }
    if (minRemainingPct === null || windowPct < minRemainingPct) {
      minRemainingPct = windowPct;
    }
    for (const reset of poolWindow.resets) {
      if (reset.member.account.key !== owner.key) continue;
      if (reset.at > input.nowMs && (nextResetAtMs === null || reset.at < nextResetAtMs)) {
        nextResetAtMs = reset.at;
      }
    }
    const estimate = estimateForPoolWindow({
      pool,
      poolWindow,
      instanceId: entry.instanceId,
      poolWindowEstimates: input.poolWindowEstimates,
      accountWindowEstimates: input.accountWindowEstimates,
    });
    if (!estimate) continue;
    if (estimate.blockedByWeekly) blockedByWeekly = true;
    if (minTokens === null || estimate.estimatedRemainingTokens < minTokens) {
      minTokens = estimate.estimatedRemainingTokens;
      limitingWindowLabel = poolWindow.label;
    }
  }
  return {
    poolId,
    poolLabel,
    driver: entry.driverKind,
    estimatedRemainingTokens: minTokens,
    limitingWindowLabel,
    nextResetAtMs,
    remainingPercent: minRemainingPct,
    blockedByWeekly,
  };
}

export function computeSeatTrackRecord(
  boards: readonly BoardState[],
  projectId: ProjectId,
  seat: BoardSeat,
): SeatTrackRecord {
  let hits = 0;
  let ratings = 0;
  let turns = 0;
  let totalTokens = 0;
  let tokenSamples = 0;
  let totalDurationMs = 0;
  let durationSamples = 0;
  for (const board of boards) {
    if (board.config.projectId !== projectId) continue;
    for (const post of board.posts) {
      if (
        post.author !== seat.id ||
        post.role !== seat.role ||
        !sameModelSelection(post.modelSelection, seat.modelSelection)
      ) {
        continue;
      }
      turns += 1;
      if (post.rating !== undefined) {
        ratings += 1;
        if (post.rating) hits += 1;
      }
      if (!post.estimated && post.tokens !== undefined && post.tokens > 0) {
        totalTokens += post.tokens;
        tokenSamples += 1;
      }
      if (post.durationMs !== undefined && post.durationMs > 0) {
        totalDurationMs += post.durationMs;
        durationSamples += 1;
      }
    }
  }
  return {
    hits,
    ratings,
    turns,
    avgTokens: tokenSamples > 0 ? Math.ceil(totalTokens / tokenSamples) : null,
    avgDurationMs: durationSamples > 0 ? Math.ceil(totalDurationMs / durationSamples) : null,
    rate: ratings > 0 ? hits / ratings : null,
  };
}

export function resolveDeadlineTimestamp(input: {
  readonly draft: BoardDraft;
  readonly resetOptions: readonly ProviderResetOption[];
  readonly nowMs: number;
}): number {
  const { draft, resetOptions, nowMs } = input;
  if (draft.deadlineMode !== "none" && draft.fixedDeadlineMs > 0) return draft.fixedDeadlineMs;
  switch (draft.deadlineMode) {
    case "none":
      return 0;
    case "reset": {
      const selected = draft.deadlineResetKey
        ? resetOptions.find((option) => option.key === draft.deadlineResetKey)
        : resetOptions[0];
      if (!selected) return 0;
      const bufferMs = Math.max(0, Math.round(draft.handoffBufferMinutes)) * 60_000;
      const target = selected.resetsAtMs - bufferMs;
      return target;
    }
    case "duration": {
      if (!Number.isFinite(draft.deadlineDurationMinutes) || draft.deadlineDurationMinutes < 1) {
        return 0;
      }
      const mins = Math.min(10_080, Math.round(draft.deadlineDurationMinutes));
      return nowMs + mins * 60_000;
    }
    case "clock": {
      const match = /^(\d{1,2}):(\d{2})$/.exec(draft.deadlineClockTime.trim());
      if (!match) return 0;
      const hours = Number(match[1]);
      const minutes = Number(match[2]);
      if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return 0;
      const candidate = new Date(nowMs);
      candidate.setHours(hours, minutes, 0, 0);
      if (candidate.getTime() <= nowMs) {
        candidate.setDate(candidate.getDate() + 1);
      }
      return candidate.getTime();
    }
  }
}

function buildBoardBudgets(input: {
  readonly draft: BoardDraft;
  readonly seatPools: ReadonlyMap<string, ResolvedSeatPool>;
  readonly trackRecords: ReadonlyMap<string, SeatTrackRecord>;
}): readonly BoardBudget[] {
  const budgets: BoardBudget[] = [];
  for (const seat of input.draft.seats) {
    const resolved = input.seatPools.get(seat.id);
    const override = input.draft.budgetOverrides[seat.id];
    const record = input.trackRecords.get(seat.id);
    const remainingTokens = override?.remainingTokens ?? resolved?.estimatedRemainingTokens ?? null;
    if (remainingTokens === null) continue;
    const estimate = Math.max(
      1,
      Math.round(override?.estimate ?? record?.avgTokens ?? DEFAULT_FALLBACK_TURN_TOKENS),
    );
    budgets.push({
      seatId: seat.id,
      pool: resolved?.poolId ?? String(seat.modelSelection.instanceId || seat.id),
      remainingTokens: Math.max(0, Math.round(remainingTokens)),
      estimate,
    });
  }
  return budgets;
}

export function computePoolForecasts(input: {
  readonly draft: BoardDraft;
  readonly activeBoard: BoardState | null;
  readonly allBoards?: readonly BoardState[];
  readonly seatPools: ReadonlyMap<string, ResolvedSeatPool>;
  readonly trackRecords: ReadonlyMap<string, SeatTrackRecord>;
}): readonly PoolForecast[] {
  const groups = new Map<
    string,
    {
      poolLabel: string;
      seatIds: string[];
      remainingCandidates: number[];
      projectedRoundTokens: number;
      nextResetAtMs: number | null;
      isManualOverride: boolean;
    }
  >();

  for (const seat of input.draft.seats) {
    if (!seat.enabled) continue;
    const resolved = input.seatPools.get(seat.id);
    const override = input.draft.budgetOverrides[seat.id];
    const record = input.trackRecords.get(seat.id);
    const poolId = resolved?.poolId ?? String(seat.modelSelection.instanceId || seat.id);
    const poolLabel = resolved?.poolLabel ?? poolId;
    const existing = groups.get(poolId) ?? {
      poolLabel,
      seatIds: [],
      remainingCandidates: [],
      projectedRoundTokens: 0,
      nextResetAtMs: resolved?.nextResetAtMs ?? null,
      isManualOverride: false,
    };
    existing.seatIds.push(seat.id);
    const remaining = override?.remainingTokens ?? resolved?.estimatedRemainingTokens ?? null;
    if (remaining !== null) existing.remainingCandidates.push(Math.max(0, Math.round(remaining)));
    if (override?.remainingTokens !== null && override?.remainingTokens !== undefined) {
      existing.isManualOverride = true;
    }
    const perTurn = Math.max(
      1,
      Math.round(override?.estimate ?? record?.avgTokens ?? DEFAULT_FALLBACK_TURN_TOKENS),
    );
    existing.projectedRoundTokens += perTurn;
    if (
      resolved?.nextResetAtMs !== null &&
      resolved?.nextResetAtMs !== undefined &&
      (existing.nextResetAtMs === null || resolved.nextResetAtMs < existing.nextResetAtMs)
    ) {
      existing.nextResetAtMs = resolved.nextResetAtMs;
    }
    groups.set(poolId, existing);
  }

  const reserveRatio = Math.max(0, Math.min(MAX_RESERVE_PERCENT, input.draft.reservePercent)) / 100;
  const scopeBoards = input.allBoards ?? (input.activeBoard ? [input.activeBoard] : []);
  return [...groups.entries()].map(([poolId, group]) => {
    const activeBudgetsForPool =
      input.activeBoard?.config.budgets.filter((budget) => budget.pool === poolId) ?? [];
    const measuredAt =
      activeBudgetsForPool.length > 0
        ? Math.min(...activeBudgetsForPool.map((budget) => budget.measuredAt ?? 0))
        : 0;
    let spentTokens = 0;
    for (const board of scopeBoards) {
      if (
        board.id !== input.activeBoard?.id &&
        board.status === "running" &&
        board.active !== null
      ) {
        const reservation = board.config.budgets.find(
          (budget) => budget.seatId === board.active && budget.pool === poolId,
        );
        if (reservation) {
          spentTokens += board.activeEstimate ?? reservation.estimate;
        }
      }
      for (const post of board.posts) {
        if (post.pool === poolId && post.at >= measuredAt) {
          spentTokens += post.tokens ?? 0;
        }
      }
    }
    const totalRemainingTokens =
      group.remainingCandidates.length > 0 ? Math.min(...group.remainingCandidates) : null;
    const allocatableTokens =
      totalRemainingTokens !== null
        ? Math.max(0, Math.floor(totalRemainingTokens * (1 - reserveRatio) - spentTokens))
        : null;
    const estimatedRoundsLeft =
      allocatableTokens !== null && group.projectedRoundTokens > 0
        ? Math.floor(allocatableTokens / group.projectedRoundTokens)
        : null;
    return {
      poolId,
      poolLabel: group.poolLabel,
      seatIds: group.seatIds,
      totalRemainingTokens,
      allocatableTokens,
      spentTokens,
      projectedRoundTokens: group.projectedRoundTokens,
      estimatedRoundsLeft,
      overBudget: allocatableTokens !== null && group.projectedRoundTokens > allocatableTokens,
      nextResetAtMs: group.nextResetAtMs,
      isManualOverride: group.isManualOverride,
    };
  });
}

export function validateBoardDraft(input: {
  readonly draft: BoardDraft;
  readonly resolvedDeadlineMs: number;
  readonly nowMs: number;
}): readonly BoardValidationError[] {
  const { draft, resolvedDeadlineMs, nowMs } = input;
  const errors: BoardValidationError[] = [];
  if (!draft.goal.trim()) {
    errors.push({ code: "goal_empty" });
  }
  if (draft.seats.length < MIN_BOARD_SEATS || draft.seats.length > MAX_BOARD_SEATS) {
    errors.push({ code: "seat_count" });
  }
  const seenHandles = new Set<string>();
  let enabledCount = 0;
  let writerCount = 0;
  for (const seat of draft.seats) {
    const lower = seat.id.toLowerCase();
    if (!HANDLE_PATTERN.test(seat.id)) {
      errors.push({ code: "handle_invalid", seatId: seat.id });
    } else if (lower === "user") {
      errors.push({ code: "handle_reserved", seatId: seat.id });
    } else if (seenHandles.has(lower)) {
      errors.push({ code: "handle_duplicate", seatId: seat.id });
    } else {
      seenHandles.add(lower);
    }
    if (!seat.role.trim()) {
      errors.push({ code: "role_empty", seatId: seat.id });
    }
    if (!seat.modelSelection.instanceId || !seat.modelSelection.model.trim()) {
      errors.push({ code: "model_missing", seatId: seat.id });
    }
    if (seat.enabled) enabledCount += 1;
    if (seat.writer) writerCount += 1;
  }
  if (enabledCount < MIN_BOARD_SEATS) {
    errors.push({ code: "enabled_minimum" });
  }
  if (writerCount > 1) {
    errors.push({ code: "writer_multiple" });
  }
  if (
    !Number.isInteger(draft.maxTurns) ||
    draft.maxTurns < MIN_BOARD_TURNS ||
    draft.maxTurns > MAX_BOARD_TURNS
  ) {
    errors.push({ code: "turns_range" });
  }
  if (
    !Number.isInteger(draft.reservePercent) ||
    draft.reservePercent < 0 ||
    draft.reservePercent > MAX_RESERVE_PERCENT
  ) {
    errors.push({ code: "reserve_range" });
  }
  if (draft.deadlineMode !== "none" && resolvedDeadlineMs <= nowMs) {
    errors.push({ code: "deadline_past" });
  }
  return errors;
}

export function buildBoardConfigFromDraft(input: {
  readonly draft: BoardDraft;
  readonly resolvedDeadlineMs: number;
  readonly seatPools: ReadonlyMap<string, ResolvedSeatPool>;
  readonly trackRecords: ReadonlyMap<string, SeatTrackRecord>;
}): BoardConfig {
  return {
    projectId: input.draft.projectId,
    ...(input.draft.sourceThreadId ? { sourceThreadId: input.draft.sourceThreadId } : {}),
    goal: input.draft.goal.trim(),
    seats: input.draft.seats.map((seat) => ({
      ...seat,
      id: seat.id.trim(),
      role: seat.role.trim(),
    })),
    budgets: buildBoardBudgets({
      draft: input.draft,
      seatPools: input.seatPools,
      trackRecords: input.trackRecords,
    }),
    deadline: Math.max(0, Math.round(input.resolvedDeadlineMs)),
    maxTurns: Math.max(
      MIN_BOARD_TURNS,
      Math.min(MAX_BOARD_TURNS, Math.round(input.draft.maxTurns)),
    ),
    reservePercent: Math.max(
      0,
      Math.min(MAX_RESERVE_PERCENT, Math.round(input.draft.reservePercent)),
    ),
    autoAssign: input.draft.autoAssign,
  };
}

export function segmentPostMentions(
  text: string,
  seatHandles: readonly string[],
): readonly PostTextSegment[] {
  if (seatHandles.length === 0) return [{ kind: "text", value: text, start: 0 }];
  const allowed = new Set(seatHandles.map((handle) => handle.toLowerCase()));
  // Mask code blocks, inline code, and blockquotes to match server mention parsing.
  const masked = text
    .replace(/(```|~~~)[\s\S]*?(?:\1|$)|`[^`\n]*`/g, (match) => " ".repeat(match.length))
    .replace(/^\s*>.*$/gm, (match) => " ".repeat(match.length));
  const segments: PostTextSegment[] = [];
  const regex = /(^|[^\w@.\\/+-])@([\w-]{1,40})(?![\w-])/g;
  let lastIndex = 0;
  for (const match of masked.matchAll(regex)) {
    const matchIndex = match.index ?? 0;
    const prefix = match[1] ?? "";
    const handle = match[2] ?? "";
    if (!allowed.has(handle.toLowerCase())) continue;
    const mentionStart = matchIndex + prefix.length;
    if (mentionStart > lastIndex) {
      segments.push({
        kind: "text",
        value: text.slice(lastIndex, mentionStart),
        start: lastIndex,
      });
    }
    segments.push({
      kind: "mention",
      value: text.slice(mentionStart, mentionStart + handle.length + 1),
      start: mentionStart,
    });
    lastIndex = mentionStart + handle.length + 1;
  }
  if (lastIndex < text.length) {
    segments.push({ kind: "text", value: text.slice(lastIndex), start: lastIndex });
  }
  return segments.length > 0 ? segments : [{ kind: "text", value: text, start: 0 }];
}

export function formatCountdownMs(remainingMs: number): string {
  const clamped = Math.max(0, remainingMs);
  const totalSeconds = Math.floor(clamped / 1_000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
  return `${seconds}s`;
}

export function countAgentTurns(posts: readonly BoardPost[]): number {
  return posts.reduce((count, post) => (post.author === "user" ? count : count + 1), 0);
}

export function detectActiveBoardPreset(draft: BoardDraft): AgentBoardPresetId | null {
  for (const preset of AGENT_BOARD_PRESETS) {
    if (draft.maxTurns !== preset.maxTurns || draft.autoAssign !== preset.autoAssign) {
      continue;
    }
    if (draft.seats.length !== preset.seats.length) continue;
    const handlesMatch = preset.seats.every(
      (template, index) => draft.seats[index]?.id.toLowerCase() === template.id.toLowerCase(),
    );
    if (handlesMatch) return preset.id;
  }
  return null;
}

export function applyBoardPresetToDraft(input: {
  readonly draft: BoardDraft;
  readonly presetId: AgentBoardPresetId;
  readonly fallbackSelection: ModelSelection | null;
  readonly resetOptions: readonly ProviderResetOption[];
}): BoardDraft {
  const preset = getAgentBoardPreset(input.presetId);
  const nextSeats = buildPresetBoardSeats({
    presetId: input.presetId,
    existingSeats: input.draft.seats,
    fallbackSelection: input.fallbackSelection,
    isLocalMobileHost: false,
    lowercaseHandles: true,
  });
  const seats = nextSeats.length > 0 ? nextSeats : input.draft.seats;
  const seatIds = new Set(seats.map((seat) => seat.id));
  const budgetOverrides = Object.fromEntries(
    Object.entries(input.draft.budgetOverrides).filter(([seatId]) => seatIds.has(seatId)),
  );
  const trimmedGoal = input.draft.goal.trim();
  const isGoalFromPreset = AGENT_BOARD_PRESETS.some(
    (candidate) => candidate.goalTemplate.trim() === trimmedGoal,
  );
  const nextGoal =
    trimmedGoal.length === 0 || isGoalFromPreset ? preset.goalTemplate : input.draft.goal;
  const alignToReset =
    preset.preferResetDeadline &&
    input.draft.deadlineMode === "none" &&
    input.resetOptions.length > 0;
  return {
    ...input.draft,
    goal: nextGoal,
    seats,
    seatKeys: seats.map((seat, index) => `seat:${seat.id}:${index}`),
    budgetOverrides,
    maxTurns: preset.maxTurns,
    reservePercent: preset.reservePercent,
    autoAssign: preset.autoAssign,
    ...(alignToReset
      ? {
          fixedDeadlineMs: 0,
          deadlineMode: "reset" as const,
          deadlineResetKey: input.resetOptions[0]!.key,
        }
      : {}),
  };
}
