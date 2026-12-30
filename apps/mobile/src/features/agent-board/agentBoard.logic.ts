import {
  AGENT_BOARD_PRESETS,
  DEFAULT_BOARD_RUNTIME_MODE,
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
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import {
  poolWindowEstimateKey,
  windowMatchesUsageModel,
  accountWindowEstimateKey,
  type LimitWindowTokenEstimate,
} from "@t3tools/shared/usageLimitEstimates";
import {
  displayLimitWindows,
  planUsageWindows,
  remainingPercent,
  type LimitPool,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";

import type { ModelOption } from "../../lib/modelOptions";

export const AGENT_BOARD_MIN_SEATS = 2;
export const AGENT_BOARD_MAX_SEATS = 8;
export const AGENT_BOARD_MIN_TURNS = 2;
export const AGENT_BOARD_MAX_TURNS = 100;
export const AGENT_BOARD_MIN_RESERVE_PERCENT = 0;
export const AGENT_BOARD_MAX_RESERVE_PERCENT = 90;
export const AGENT_BOARD_MAX_GOAL_LENGTH = 12_000;
export const AGENT_BOARD_MAX_ROLE_LENGTH = 1_000;
export const AGENT_BOARD_HANDLE_PATTERN = /^[a-zA-Z0-9_-]{1,40}$/;

const DEFAULT_HANDLES = ["Nagi", "Kai", "Mio", "Ren", "Sora", "Lumi", "Rui", "Tomo"] as const;

export const SEAT_COLORS_DARK = [
  "#bda3ff",
  "#78c4ff",
  "#ff9ebc",
  "#ffbf69",
  "#67e0c0",
  "#e1eb86",
  "#90e4ff",
  "#e5abff",
] as const;

export const SEAT_COLORS_LIGHT = [
  "#6d4aff",
  "#1d74d8",
  "#d63c73",
  "#c96c00",
  "#0f8f70",
  "#7a8800",
  "#0b7fa8",
  "#9c3ed1",
] as const;

export function seatAccentColor(index: number, isDark: boolean): string {
  const palette = isDark ? SEAT_COLORS_DARK : SEAT_COLORS_LIGHT;
  const safeIndex = ((index % palette.length) + palette.length) % palette.length;
  return palette[safeIndex]!;
}

export type BoardDeadlineMode = "none" | "provider_reset" | "duration" | "clock";

export interface BoardDraft {
  readonly projectId: ProjectId | null;
  readonly sourceThreadId?: ThreadId | undefined;
  readonly goal: string;
  readonly seats: readonly BoardSeat[];
  readonly budgets: readonly BoardBudget[];
  readonly deadlineMode: BoardDeadlineMode;
  readonly deadlineResetKey: string | null;
  readonly deadlineDurationMins: number;
  readonly deadlineClockTime: string;
  readonly deadlineEpochMs: number;
  readonly maxTurns: number;
  readonly reservePercent: number;
  readonly autoAssign: boolean;
  readonly runtimeMode: RuntimeMode;
}

export interface ProviderResetOption {
  readonly key: string;
  readonly poolKey: string;
  readonly driver: string;
  readonly providerLabel: string;
  readonly windowId: string;
  readonly windowLabel: string;
  readonly windowKind: LimitPoolWindow["kind"];
  readonly resetsAtMs: number;
  readonly remainingPercent: number;
  readonly estimatedRemainingTokens: number | null;
}

export interface EnvironmentPoolInsight {
  readonly instanceIds?: readonly string[];
  readonly sourceWindow?: LimitPoolWindow["members"][number]["window"];
  readonly poolKey: string;
  readonly label: string;
  readonly driver: string;
  readonly providerLabel: string;
  readonly windowId: string;
  readonly windowLabel: string;
  readonly windowKind: LimitPoolWindow["kind"];
  readonly remainingPercent: number;
  readonly estimatedRemainingTokens: number | null;
  readonly resetsAtMs: number | null;
  readonly antigravityFamily: "gemini" | "3p" | null;
}

export interface SeatTrackRecord {
  readonly ratedCount: number;
  readonly positiveCount: number;
  readonly totalPosts: number;
  readonly totalTokens: number;
  readonly avgTokens: number | null;
  readonly avgDurationMs: number | null;
}

export interface PoolBudgetProjection {
  readonly pool: string;
  readonly label: string;
  readonly seatHandles: readonly string[];
  readonly remainingTokens: number;
  readonly allocatableTokens: number;
  readonly spentTokens: number;
  readonly plannedTokens: number;
  readonly headroomTokens: number;
  readonly overBudget: boolean;
  readonly usedRatio: number;
  readonly resetsAtMs: number | null;
}

export type BoardValidationError =
  | "missing_project"
  | "empty_goal"
  | "goal_too_long"
  | "seat_count"
  | "enabled_seat_count"
  | "invalid_handle"
  | "reserved_handle"
  | "duplicate_handle"
  | "empty_role"
  | "role_too_long"
  | "multiple_writers"
  | "local_host_writer_forbidden"
  | "invalid_max_turns"
  | "invalid_reserve_percent"
  | "deadline_in_past"
  | "invalid_budget";

export interface PostMentionSegment {
  readonly offset: number;
  readonly text: string;
  readonly isMention: boolean;
  readonly handle?: string;
}

export function sameBoardModelSelection(
  left: ModelSelection | undefined,
  right: ModelSelection,
): boolean {
  if (!left || left.instanceId !== right.instanceId || left.model !== right.model) {
    return false;
  }
  const leftOptions = left.options ?? [];
  const rightOptions = right.options ?? [];
  return (
    leftOptions.length === rightOptions.length &&
    leftOptions.every((option) =>
      rightOptions.some(
        (candidate) => candidate.id === option.id && candidate.value === option.value,
      ),
    )
  );
}

export function sanitizeSeatHandle(raw: string): string {
  const cleaned = raw
    .replace(/^@+/, "")
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 40);
  return cleaned;
}

export function nextDefaultSeatHandle(seats: readonly Pick<BoardSeat, "id">[]): string {
  const used = new Set(seats.map((seat) => seat.id.toLowerCase()));
  for (const candidate of DEFAULT_HANDLES) {
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
  for (let index = seats.length + 1; index <= 99; index += 1) {
    const candidate = `seat-${index}`;
    if (!used.has(candidate)) return candidate;
  }
  return `seat-${Date.now().toString(36).slice(-4)}`;
}

export function normalizeSeatsForHost(
  seats: readonly BoardSeat[],
  isLocalMobileHost: boolean,
): readonly BoardSeat[] {
  if (isLocalMobileHost) {
    let changed = false;
    const next = seats.map((seat) => {
      if (!seat.writer) return seat;
      changed = true;
      return { ...seat, writer: false };
    });
    return changed ? next : seats;
  }
  let sawWriter = false;
  let changed = false;
  const next = seats.map((seat) => {
    if (!seat.writer) return seat;
    if (!sawWriter) {
      sawWriter = true;
      return seat;
    }
    changed = true;
    return { ...seat, writer: false };
  });
  return changed ? next : seats;
}

export function setSeatWriter(
  seats: readonly BoardSeat[],
  targetIndex: number,
  writer: boolean,
  isLocalMobileHost: boolean,
): readonly BoardSeat[] {
  if (isLocalMobileHost) {
    return normalizeSeatsForHost(seats, true);
  }
  return seats.map((seat, index) => {
    if (index === targetIndex) {
      return { ...seat, writer };
    }
    if (writer && seat.writer) {
      return { ...seat, writer: false };
    }
    return seat;
  });
}

export function pickInitialModelSelections(
  options: readonly ModelOption[],
  fallbackSelection: ModelSelection | null,
  count: number,
): readonly ModelSelection[] {
  if (fallbackSelection) return Array.from({ length: count }, () => fallbackSelection);
  const usable = options.filter((option) => !option.isUnavailable && !option.isRetired);
  const pool = usable.length > 0 ? usable : options;
  const defaults = pool.filter((option) => option.isDefault);
  const ordered = [
    ...defaults.map((option) => option.selection),
    ...pool.map((option) => option.selection),
  ];
  const deduped: ModelSelection[] = [];
  for (const selection of ordered) {
    if (
      !deduped.some(
        (existing) =>
          existing.instanceId === selection.instanceId && existing.model === selection.model,
      )
    ) {
      deduped.push(selection);
    }
  }
  if (deduped.length === 0) return [];
  return Array.from({ length: count }, (_, index) => deduped[index % deduped.length]!);
}

export function createInitialBoardDraft(input: {
  readonly projectId: ProjectId | null;
  readonly modelOptions: readonly ModelOption[];
  readonly fallbackSelection: ModelSelection | null;
  readonly isLocalMobileHost: boolean;
  readonly nowMs: number;
}): BoardDraft {
  const selections = pickInitialModelSelections(input.modelOptions, input.fallbackSelection, 3);
  const defaultSelection = selections[0] ?? input.fallbackSelection;
  const seats: BoardSeat[] = defaultSelection
    ? input.isLocalMobileHost
      ? [
          {
            id: "Nagi",
            role: "Lead the discussion, weigh trade-offs, and synthesize clear recommendations.",
            modelSelection: selections[0] ?? defaultSelection,
            writer: false,
            enabled: true,
          },
          {
            id: "Mio",
            role: "Review user experience, ergonomics, and edge cases independently.",
            modelSelection: selections[1] ?? defaultSelection,
            writer: false,
            enabled: true,
          },
          {
            id: "Ren",
            role: "Challenge assumptions, verify technical accuracy, and surface risks.",
            modelSelection: selections[2] ?? defaultSelection,
            writer: false,
            enabled: true,
          },
        ]
      : [
          {
            id: "Kai",
            role: "Implement the requested changes cleanly, run checks, and report concrete evidence.",
            modelSelection: selections[0] ?? defaultSelection,
            writer: true,
            enabled: true,
          },
          {
            id: "Mio",
            role: "Review user experience, edge cases, and clarity without modifying files.",
            modelSelection: selections[1] ?? defaultSelection,
            writer: false,
            enabled: true,
          },
          {
            id: "Ren",
            role: "Verify tests, regressions, and architectural correctness without modifying files.",
            modelSelection: selections[2] ?? defaultSelection,
            writer: false,
            enabled: true,
          },
        ]
    : [];

  return {
    projectId: input.projectId,
    goal: "",
    seats: normalizeSeatsForHost(seats, input.isLocalMobileHost),
    budgets: [],
    deadlineMode: "none",
    deadlineResetKey: null,
    deadlineDurationMins: 90,
    deadlineClockTime: formatClockTime(input.nowMs + 60 * 60_000),
    deadlineEpochMs: 0,
    maxTurns: 12,
    reservePercent: 20,
    autoAssign: true,
    runtimeMode: DEFAULT_BOARD_RUNTIME_MODE,
  };
}

export function formatClockTime(epochMs: number): string {
  const date = new Date(epochMs);
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function parseClockTimeNextEpochMs(clockTime: string, nowMs: number): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clockTime.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }
  const target = new Date(nowMs);
  target.setSeconds(0, 0);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= nowMs) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

export function createDraftFromBoard(
  board: BoardState,
  resetOptions: readonly ProviderResetOption[],
  isLocalMobileHost: boolean,
  nowMs: number,
): BoardDraft {
  const deadline = board.config.deadline;
  let deadlineMode: BoardDeadlineMode = "none";
  let deadlineResetKey: string | null = null;
  let deadlineDurationMins = 90;
  let deadlineClockTime = formatClockTime(nowMs + 60 * 60_000);

  if (deadline > 0) {
    const matchedReset = resetOptions.find(
      (option) => Math.abs(option.resetsAtMs - deadline) <= 2 * 60_000,
    );
    if (matchedReset) {
      deadlineMode = "provider_reset";
      deadlineResetKey = matchedReset.key;
    } else {
      deadlineMode = "clock";
      deadlineClockTime = formatClockTime(deadline);
      deadlineDurationMins = Math.max(15, Math.round(Math.max(0, deadline - nowMs) / 60_000));
    }
  }

  return {
    projectId: board.config.projectId,
    ...(board.config.sourceThreadId ? { sourceThreadId: board.config.sourceThreadId } : {}),
    goal: board.config.goal,
    seats: normalizeSeatsForHost(board.config.seats, isLocalMobileHost),
    budgets: board.config.budgets,
    deadlineMode,
    deadlineResetKey,
    deadlineDurationMins,
    deadlineClockTime,
    deadlineEpochMs: deadline,
    maxTurns: board.config.maxTurns,
    reservePercent: board.config.reservePercent,
    autoAssign: board.config.autoAssign,
    runtimeMode: board.config.runtimeMode ?? DEFAULT_BOARD_RUNTIME_MODE,
  };
}

export function resolveDraftDeadlineEpochMs(
  draft: BoardDraft,
  resetOptions: readonly ProviderResetOption[],
  nowMs: number,
): number {
  if (draft.deadlineMode !== "none" && draft.deadlineEpochMs > 0) return draft.deadlineEpochMs;
  switch (draft.deadlineMode) {
    case "none":
      return 0;
    case "provider_reset": {
      const selected = draft.deadlineResetKey
        ? resetOptions.find((option) => option.key === draft.deadlineResetKey)
        : resetOptions[0];
      return selected ? selected.resetsAtMs : draft.deadlineEpochMs;
    }
    case "duration": {
      if (!Number.isFinite(draft.deadlineDurationMins) || draft.deadlineDurationMins < 1) {
        return 0;
      }
      const clampedMins = Math.min(10_080, Math.round(draft.deadlineDurationMins));
      return nowMs + clampedMins * 60_000;
    }
    case "clock": {
      const parsed = parseClockTimeNextEpochMs(draft.deadlineClockTime, nowMs);
      return parsed ?? draft.deadlineEpochMs;
    }
  }
}

export function validateBoardDraft(
  draft: BoardDraft,
  resetOptions: readonly ProviderResetOption[],
  nowMs: number,
  options: {
    readonly isLocalMobileHost: boolean;
    readonly requireFutureDeadline: boolean;
  },
): BoardValidationError | null {
  if (!draft.projectId) return "missing_project";
  const goal = draft.goal.trim();
  if (goal.length === 0) return "empty_goal";
  if (goal.length > AGENT_BOARD_MAX_GOAL_LENGTH) return "goal_too_long";
  if (draft.seats.length < AGENT_BOARD_MIN_SEATS || draft.seats.length > AGENT_BOARD_MAX_SEATS) {
    return "seat_count";
  }
  const enabledCount = draft.seats.filter((seat) => seat.enabled).length;
  if (enabledCount < AGENT_BOARD_MIN_SEATS) return "enabled_seat_count";

  const seenHandles = new Set<string>();
  let writerCount = 0;
  for (const seat of draft.seats) {
    if (!AGENT_BOARD_HANDLE_PATTERN.test(seat.id)) return "invalid_handle";
    const lower = seat.id.toLowerCase();
    if (lower === "user") return "reserved_handle";
    if (seenHandles.has(lower)) return "duplicate_handle";
    seenHandles.add(lower);
    const role = seat.role.trim();
    if (role.length === 0) return "empty_role";
    if (role.length > AGENT_BOARD_MAX_ROLE_LENGTH) return "role_too_long";
    if (seat.writer) writerCount += 1;
  }
  if (options.isLocalMobileHost && writerCount > 0) return "local_host_writer_forbidden";
  if (writerCount > 1) return "multiple_writers";

  if (
    !Number.isInteger(draft.maxTurns) ||
    draft.maxTurns < AGENT_BOARD_MIN_TURNS ||
    draft.maxTurns > AGENT_BOARD_MAX_TURNS
  ) {
    return "invalid_max_turns";
  }
  if (
    !Number.isInteger(draft.reservePercent) ||
    draft.reservePercent < AGENT_BOARD_MIN_RESERVE_PERCENT ||
    draft.reservePercent > AGENT_BOARD_MAX_RESERVE_PERCENT
  ) {
    return "invalid_reserve_percent";
  }

  const deadline = resolveDraftDeadlineEpochMs(draft, resetOptions, nowMs);
  if (deadline > 8_640_000_000_000_000) {
    return "deadline_in_past";
  }
  if (
    draft.deadlineMode !== "none" &&
    (deadline === 0 || (options.requireFutureDeadline && deadline <= nowMs))
  ) {
    return "deadline_in_past";
  }

  const budgetSeatIds = new Set<string>();
  for (const budget of draft.budgets) {
    if (
      !draft.seats.some((seat) => seat.id === budget.seatId) ||
      budgetSeatIds.has(budget.seatId) ||
      budget.pool.trim().length === 0 ||
      budget.pool.trim().length > 512 ||
      !Number.isInteger(budget.remainingTokens) ||
      budget.remainingTokens < 0 ||
      !Number.isInteger(budget.estimate) ||
      budget.estimate < 1
    ) {
      return "invalid_budget";
    }
    budgetSeatIds.add(budget.seatId);
  }

  return null;
}

export function buildBoardConfigFromDraft(
  draft: BoardDraft,
  resetOptions: readonly ProviderResetOption[],
  nowMs: number,
  isLocalMobileHost: boolean,
): BoardConfig | null {
  if (!draft.projectId) return null;
  const seats = normalizeSeatsForHost(
    draft.seats.map((seat) => ({
      ...seat,
      id: seat.id.trim(),
      role: seat.role.trim(),
    })),
    isLocalMobileHost,
  );
  const validSeatIds = new Set(seats.map((seat) => seat.id));
  const budgets = draft.budgets
    .filter((budget) => validSeatIds.has(budget.seatId) && budget.pool.trim().length > 0)
    .map((budget) => ({
      seatId: budget.seatId,
      pool: budget.pool.trim(),
      remainingTokens: Math.max(0, Math.round(budget.remainingTokens)),
      estimate: Math.max(1, Math.round(budget.estimate)),
    }));
  const deadline = Math.max(0, Math.round(resolveDraftDeadlineEpochMs(draft, resetOptions, nowMs)));

  return {
    projectId: draft.projectId,
    ...(draft.sourceThreadId ? { sourceThreadId: draft.sourceThreadId } : {}),
    goal: draft.goal.trim(),
    seats,
    budgets,
    deadline,
    maxTurns: Math.max(
      AGENT_BOARD_MIN_TURNS,
      Math.min(AGENT_BOARD_MAX_TURNS, Math.round(draft.maxTurns)),
    ),
    reservePercent: Math.max(
      AGENT_BOARD_MIN_RESERVE_PERCENT,
      Math.min(AGENT_BOARD_MAX_RESERVE_PERCENT, Math.round(draft.reservePercent)),
    ),
    autoAssign: draft.autoAssign,
    runtimeMode: draft.runtimeMode,
  };
}

export function computeSeatTrackRecord(
  boards: readonly BoardState[],
  projectId: ProjectId | null,
  seat: Pick<BoardSeat, "id" | "role" | "modelSelection">,
): SeatTrackRecord {
  let ratedCount = 0;
  let positiveCount = 0;
  let totalPosts = 0;
  let totalTokens = 0;
  let tokenSamples = 0;
  let totalDurationMs = 0;
  let durationSamples = 0;

  for (const board of boards) {
    if (projectId !== null && board.config.projectId !== projectId) continue;
    for (const post of board.posts) {
      if (
        post.author !== seat.id ||
        post.role !== seat.role ||
        !sameBoardModelSelection(post.modelSelection, seat.modelSelection)
      ) {
        continue;
      }
      totalPosts += 1;
      if (post.rating !== undefined) {
        ratedCount += 1;
        if (post.rating) positiveCount += 1;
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
    ratedCount,
    positiveCount,
    totalPosts,
    totalTokens,
    avgTokens: tokenSamples > 0 ? Math.ceil(totalTokens / tokenSamples) : null,
    avgDurationMs: durationSamples > 0 ? Math.round(totalDurationMs / durationSamples) : null,
  };
}

function providerDisplayName(driver: string, serverConfig: T3ServerConfig | null): string {
  const configured = serverConfig?.providers.find((provider) => provider.driver === driver);
  if (configured?.displayName) return configured.displayName;
  const known = (PROVIDER_DISPLAY_NAMES as Readonly<Record<string, string | undefined>>)[driver];
  return known ?? driver;
}

function antigravityWindowFamily(windowId: string): "gemini" | "3p" | null {
  if (windowId.startsWith("gemini-")) return "gemini";
  if (windowId.startsWith("3p-")) return "3p";
  return null;
}

export function buildEnvironmentLimitInsights(input: {
  readonly pools: readonly LimitPool[];
  readonly accountWindowEstimates?: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly poolWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly serverConfig: T3ServerConfig | null;
  readonly nowMs: number;
}): {
  readonly poolInsights: readonly EnvironmentPoolInsight[];
  readonly resetOptions: readonly ProviderResetOption[];
} {
  const poolInsights: EnvironmentPoolInsight[] = [];
  const resetOptions: ProviderResetOption[] = [];

  for (const pool of input.pools) {
    const providerLabel = providerDisplayName(pool.driver, input.serverConfig);
    const allWindows = displayLimitWindows(pool);
    const hasCodexPlanWindows =
      pool.driver === "codex" && allWindows.some((w) => w.id === "primary" || w.id === "secondary");
    const hasClaudePlanWindows =
      pool.driver === "claudeAgent" &&
      allWindows.some((w) => w.id === "five_hour" || w.id === "seven_day");
    const windows = allWindows.filter(
      (w) =>
        !(hasCodexPlanWindows && w.id === "individual") &&
        !(hasClaudePlanWindows && w.id === "monthly_spend"),
    );

    for (const window of windows) {
      for (const member of window.members) {
        if (member.window.overageAllowed === true) continue;
        if (planUsageWindows(pool.driver, [member.window]).length === 0) continue;
        const account = member.account;
        const ids = account?.instanceIds?.length
          ? account.instanceIds
          : account?.namedBy
            ? [account.namedBy.instanceId]
            : [];
        if (account && !ids.length) continue;
        const estimate =
          (account &&
            input.accountWindowEstimates?.get(
              accountWindowEstimateKey(account.key, member.window.kind, member.window.id),
            )) ??
          (window.members.length === 1
            ? input.poolWindowEstimates.get(
                poolWindowEstimateKey(pool.driver, window.id, window.members.length),
              )
            : null);
        const agyFamily = pool.driver === "antigravity" ? antigravityWindowFamily(window.id) : null;
        const family =
          agyFamily ??
          (window.id === "autoPercentUsed"
            ? "auto"
            : window.id === "apiPercentUsed"
              ? "api"
              : window.id.startsWith("go_")
                ? "go"
                : "default");
        const poolKey = boardAccountPool(pool.driver, family, ids);
        const label =
          agyFamily === "gemini"
            ? `${providerLabel} · Gemini (${window.label})`
            : agyFamily === "3p"
              ? `${providerLabel} · Claude / GPT (${window.label})`
              : `${providerLabel} · ${window.label}`;

        const parsed = member.window.resetsAt ? Date.parse(member.window.resetsAt) : Number.NaN;
        const soonestResetMs = Number.isFinite(parsed) && parsed > input.nowMs ? parsed : null;
        const remaining = remainingPercent(member.window);
        const exhausted = (member.window.usedPercent ?? 0) >= 100;
        const estimatedRemainingTokens = exhausted
          ? 0
          : (estimate?.estimatedRemainingTokens ?? null);
        const accountLabel =
          pool.accounts.length > 1 ? `${label} · ${account.displayName ?? ids[0]}` : label;
        const insight: EnvironmentPoolInsight = {
          poolKey,
          instanceIds: ids,
          sourceWindow: member.window,
          label: accountLabel,
          driver: pool.driver,
          providerLabel,
          windowId: window.id,
          windowLabel: window.label,
          windowKind: window.kind,
          remainingPercent: remaining,
          estimatedRemainingTokens,
          resetsAtMs: soonestResetMs,
          antigravityFamily: agyFamily,
        };
        poolInsights.push(insight);

        if (soonestResetMs !== null) {
          resetOptions.push({
            key: `${poolKey}:${window.kind}:${window.id}`,
            poolKey,
            driver: pool.driver,
            providerLabel: pool.accounts.length > 1 ? accountLabel : providerLabel,
            windowId: window.id,
            windowLabel: window.label,
            windowKind: window.kind,
            resetsAtMs: soonestResetMs,
            remainingPercent: remaining,
            estimatedRemainingTokens,
          });
        }
      }
    }
  }
  resetOptions.sort((left, right) => left.resetsAtMs - right.resetsAtMs);
  return { poolInsights, resetOptions };
}

export function seatProviderDriver(
  seat: Pick<BoardSeat, "modelSelection">,
  serverConfig: T3ServerConfig | null,
): string {
  const provider = serverConfig?.providers.find(
    (entry) => entry.instanceId === seat.modelSelection.instanceId,
  );
  return (
    provider?.driver ??
    serverConfig?.settings?.providerInstances[seat.modelSelection.instanceId]?.driver ??
    seat.modelSelection.instanceId
  );
}

export function matchSeatToEnvironmentPool(
  seat: Pick<BoardSeat, "modelSelection">,
  poolInsights: readonly EnvironmentPoolInsight[],
  serverConfig: T3ServerConfig | null,
): EnvironmentPoolInsight | null {
  const driver = seatProviderDriver(seat, serverConfig);
  const filtered = poolInsights.filter(
    (insight) =>
      insight.driver === driver &&
      (!insight.instanceIds?.length ||
        insight.instanceIds.includes(seat.modelSelection.instanceId)) &&
      windowMatchesUsageModel(
        driver,
        insight.sourceWindow ?? { id: insight.windowId },
        seat.modelSelection.model,
      ),
  );
  if (!filtered.length) return null;

  // Prefer the tightest estimated remaining token constraint (matching min(session, weekly)).
  const withEstimates = filtered.filter((insight) => insight.estimatedRemainingTokens !== null);
  if (withEstimates.length > 0) {
    return [...withEstimates].sort(
      (left, right) => (left.estimatedRemainingTokens ?? 0) - (right.estimatedRemainingTokens ?? 0),
    )[0]!;
  }
  return [...filtered].sort((left, right) => left.remainingPercent - right.remainingPercent)[0]!;
}

export function defaultTurnTokenEstimate(
  seat: Pick<BoardSeat, "writer" | "modelSelection">,
): number {
  const base = seat.writer ? 240_000 : 120_000;
  const effortOption = seat.modelSelection.options?.find(
    (option) =>
      option.id === "reasoningEffort" || option.id === "effort" || option.id === "thinkingLevel",
  );
  const effort = typeof effortOption?.value === "string" ? effortOption.value.toLowerCase() : "";
  const scale =
    effort === "xhigh" || effort === "max"
      ? 1.4
      : effort === "high"
        ? 1.15
        : effort === "low" || effort === "minimal"
          ? 0.7
          : 1;
  return Math.max(10_000, Math.round(base * scale));
}

export function buildBudgetsFromLiveEstimates(input: {
  readonly seats: readonly BoardSeat[];
  readonly existingBudgets: readonly BoardBudget[];
  readonly poolInsights: readonly EnvironmentPoolInsight[];
  readonly serverConfig: T3ServerConfig | null;
  readonly boards: readonly BoardState[];
  readonly projectId: ProjectId | null;
}): readonly BoardBudget[] {
  const next: BoardBudget[] = [];
  for (const seat of input.seats) {
    const existing = input.existingBudgets.find((budget) => budget.seatId === seat.id);
    const matched = matchSeatToEnvironmentPool(seat, input.poolInsights, input.serverConfig);
    const record = computeSeatTrackRecord(input.boards, input.projectId, seat);
    const estimate = existing?.estimate ?? record.avgTokens ?? defaultTurnTokenEstimate(seat);

    if (matched && matched.estimatedRemainingTokens !== null) {
      next.push({
        seatId: seat.id,
        pool: matched.poolKey,
        remainingTokens: Math.max(0, Math.round(matched.estimatedRemainingTokens)),
        estimate: Math.max(1, Math.round(estimate)),
      });
    } else if (existing) {
      next.push(existing);
    }
  }
  return next;
}

export function computePoolBudgetProjections(input: {
  readonly seats: readonly BoardSeat[];
  readonly budgets: readonly BoardBudget[];
  readonly reservePercent: number;
  readonly posts: readonly BoardPost[];
  readonly poolInsights: readonly EnvironmentPoolInsight[];
}): readonly PoolBudgetProjection[] {
  const byPool = new Map<
    string,
    {
      seatHandles: string[];
      minRemaining: number;
      plannedTokens: number;
    }
  >();

  for (const budget of input.budgets) {
    const seat = input.seats.find((candidate) => candidate.id === budget.seatId);
    if (!seat) continue;
    const existing = byPool.get(budget.pool);
    const seatPlanned = seat.enabled ? budget.estimate : 0;
    if (existing) {
      existing.seatHandles.push(seat.id);
      existing.minRemaining = Math.min(existing.minRemaining, budget.remainingTokens);
      existing.plannedTokens += seatPlanned;
    } else {
      byPool.set(budget.pool, {
        seatHandles: [seat.id],
        minRemaining: budget.remainingTokens,
        plannedTokens: seatPlanned,
      });
    }
  }

  const projections: PoolBudgetProjection[] = [];
  for (const [pool, group] of byPool.entries()) {
    const insight = input.poolInsights.find((entry) => entry.poolKey === pool) ?? null;
    const spentTokens = input.posts.reduce(
      (sum, post) => (post.pool === pool ? sum + (post.tokens ?? 0) : sum),
      0,
    );
    const allocatableTokens = Math.max(
      0,
      Math.floor(group.minRemaining * (1 - input.reservePercent / 100)) - spentTokens,
    );
    const headroomTokens = allocatableTokens - group.plannedTokens;
    const overBudget = group.plannedTokens > allocatableTokens;
    const usedRatio =
      allocatableTokens > 0
        ? Math.min(1, group.plannedTokens / allocatableTokens)
        : group.plannedTokens > 0
          ? 1
          : 0;
    projections.push({
      pool,
      label: insight?.label ?? pool,
      seatHandles: group.seatHandles,
      remainingTokens: group.minRemaining,
      allocatableTokens,
      spentTokens,
      plannedTokens: group.plannedTokens,
      headroomTokens,
      overBudget,
      usedRatio,
      resetsAtMs: insight?.resetsAtMs ?? null,
    });
  }
  return projections;
}

export function splitPostMentions(
  text: string,
  knownHandles: ReadonlySet<string>,
): readonly PostMentionSegment[] {
  if (text.length === 0) return [];
  const lowerHandles = new Map<string, string>();
  for (const handle of knownHandles) {
    lowerHandles.set(handle.toLowerCase(), handle);
  }
  const regex = /(^|[^\w@.\\/+-])@([a-zA-Z0-9_-]{1,40})(?![a-zA-Z0-9_-])/g;
  const segments: PostMentionSegment[] = [];
  let cursor = 0;

  for (const match of text.matchAll(regex)) {
    const prefix = match[1] ?? "";
    const handleToken = match[2] ?? "";
    const canonical = lowerHandles.get(handleToken.toLowerCase());
    if (!canonical) continue;

    const matchIndex = match.index ?? 0;
    const mentionStart = matchIndex + prefix.length;
    const mentionEnd = mentionStart + 1 + handleToken.length;
    if (mentionStart > cursor) {
      segments.push({ offset: cursor, text: text.slice(cursor, mentionStart), isMention: false });
    }
    segments.push({
      offset: mentionStart,
      text: text.slice(mentionStart, mentionEnd),
      isMention: true,
      handle: canonical,
    });
    cursor = mentionEnd;
  }

  if (cursor < text.length) {
    segments.push({ offset: cursor, text: text.slice(cursor), isMention: false });
  }
  return segments;
}

export function insertSeatMention(draftText: string, handle: string): string {
  const token = `@${handle}`;
  if (draftText.length === 0) return `${token} `;
  if (/\s$/.test(draftText)) return `${draftText}${token} `;
  return `${draftText} ${token} `;
}

export function sortBoardsForDisplay(
  boards: readonly BoardState[],
  projectId: ProjectId | null,
): readonly BoardState[] {
  const filtered =
    projectId === null ? boards : boards.filter((board) => board.config.projectId === projectId);
  return [...filtered].sort((left, right) => {
    const leftPriority = left.status === "running" ? 0 : left.status === "paused" ? 1 : 2;
    const rightPriority = right.status === "running" ? 0 : right.status === "paused" ? 1 : 2;
    if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    return right.updatedAt - left.updatedAt;
  });
}

export function formatCountdownCompact(remainingMs: number): string {
  if (remainingMs <= 0) return "0m";
  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return `${minutes}m`;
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
  readonly isLocalMobileHost: boolean;
  readonly resetOptions: readonly ProviderResetOption[];
}): BoardDraft {
  const preset = getAgentBoardPreset(input.presetId);
  const nextSeats = buildPresetBoardSeats({
    presetId: input.presetId,
    existingSeats: input.draft.seats,
    fallbackSelection: input.fallbackSelection,
    isLocalMobileHost: input.isLocalMobileHost,
  });
  const seats =
    nextSeats.length > 0
      ? normalizeSeatsForHost(nextSeats, input.isLocalMobileHost)
      : input.draft.seats;
  const seatIds = new Set(seats.map((seat) => seat.id));
  const budgets = input.draft.budgets.filter((budget) => seatIds.has(budget.seatId));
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
    budgets,
    maxTurns: preset.maxTurns,
    reservePercent: preset.reservePercent,
    autoAssign: preset.autoAssign,
    ...(alignToReset
      ? {
          deadlineMode: "provider_reset" as const,
          deadlineResetKey: input.resetOptions[0]!.key,
        }
      : {}),
  };
}
