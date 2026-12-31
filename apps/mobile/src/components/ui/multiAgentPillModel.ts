export type MultiAgentStatus =
  | "queued"
  | "waiting"
  | "running"
  | "completed"
  | "failed"
  | "stopped";

export type ProgressBlockState = "filled" | "active" | "error" | "pending";

export interface MultiAgentProgressInput {
  readonly id: string;
  readonly status: MultiAgentStatus;
  readonly accentColor: string;
  /** Optional explicit 0..1 progress fraction. */
  readonly progress?: number | null | undefined;
  /** Optional discrete activity units (e.g., turns, posts, streamed reply chunks). */
  readonly activityUnits?: number | undefined;
  /** Indicates whether partial or complete output/activity exists. */
  readonly hasActivity?: boolean | undefined;
  /** Highlights this agent as adopted / selected winner. */
  readonly adopted?: boolean | undefined;
  /** Highlights an agent waiting for user approval. */
  readonly hasPendingApproval?: boolean | undefined;
}

export interface AgentProgressBlock {
  readonly id: string;
  readonly state: ProgressBlockState;
  readonly color: string;
  readonly opacity: number;
}

export interface ActivityMatrixCell {
  readonly id: string;
  readonly row: number;
  readonly col: number;
  readonly active: boolean;
  readonly color: string;
  readonly opacity: number;
  readonly agentId: string | null;
}

export interface AgentActivityMatrix {
  readonly rows: number;
  readonly columns: number;
  readonly cells: ReadonlyArray<ActivityMatrixCell>;
}

export interface MultiAgentCountSummary {
  readonly done: number;
  readonly settled: number;
  readonly total: number;
  readonly active: number;
  readonly failed: number;
  readonly allSettled: boolean;
}

export const MULTI_AGENT_ACCENTS_DARK = [
  "#3B82F6",
  "#A78BFA",
  "#F59E0B",
  "#34D399",
  "#38BDF8",
  "#FB7185",
  "#818CF8",
  "#2DD4BF",
] as const;

export const MULTI_AGENT_ACCENTS_LIGHT = [
  "#2563EB",
  "#7C3AED",
  "#D97706",
  "#059669",
  "#0284C7",
  "#E11D48",
  "#4F46E5",
  "#0D9488",
] as const;

export const DEFAULT_BLOCKS_PER_AGENT = 4;
export const DEFAULT_MATRIX_ROWS = 5;
export const DEFAULT_MATRIX_COLUMNS = 36;

export function errorAccentColor(isDark: boolean): string {
  return isDark ? "#F87171" : "#DC2626";
}

export function emeraldAccentColor(isDark: boolean): string {
  return isDark ? "#34D399" : "#059669";
}

export function amberAccentColor(isDark: boolean): string {
  return isDark ? "#FBBF24" : "#D97706";
}

export function mutedBlockColor(isDark: boolean): string {
  return isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.11)";
}

export function mutedMatrixDotColor(isDark: boolean): string {
  return isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.09)";
}

export function mutedRingColor(isDark: boolean): string {
  return isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(15, 23, 42, 0.18)";
}

export function clampUnitInterval(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function resolveMultiAgentAccentColor(
  index: number,
  isDark: boolean,
  override?: string | null,
): string {
  const trimmed = override?.trim();
  if (trimmed) return trimmed;
  const palette = isDark ? MULTI_AGENT_ACCENTS_DARK : MULTI_AGENT_ACCENTS_LIGHT;
  const normalizedIndex = ((Math.trunc(index) % palette.length) + palette.length) % palette.length;
  return palette[normalizedIndex]!;
}

export function isMultiAgentStatusActive(status: MultiAgentStatus): boolean {
  return status === "running" || status === "queued";
}

export function isMultiAgentStatusSettled(status: MultiAgentStatus): boolean {
  return status === "completed" || status === "failed" || status === "stopped";
}

export function resolveAgentStatusRingColor(input: {
  readonly status: MultiAgentStatus;
  readonly accentColor: string;
  readonly adopted?: boolean | undefined;
  readonly hasPendingApproval?: boolean | undefined;
  readonly isDark: boolean;
}): string {
  if (input.adopted) return emeraldAccentColor(input.isDark);
  if (input.status === "failed") return errorAccentColor(input.isDark);
  if (input.hasPendingApproval) return amberAccentColor(input.isDark);
  if (input.status === "running" || input.status === "completed") {
    return input.accentColor;
  }
  return mutedRingColor(input.isDark);
}

/** Keeps the single-line collapsed pill balanced even for larger agent groups. */
export function resolveCollapsedBlocksPerAgent(agentCount: number): number {
  if (agentCount <= 4) return 4;
  if (agentCount === 5) return 3;
  return 2;
}

export function resolveEffectiveAgentProgress(input: {
  readonly status: MultiAgentStatus;
  readonly progress?: number | null | undefined;
  readonly activityUnits?: number | undefined;
  readonly hasActivity?: boolean | undefined;
}): number {
  const explicit = clampUnitInterval(input.progress);
  const units =
    typeof input.activityUnits === "number" && Number.isFinite(input.activityUnits)
      ? Math.max(0, input.activityUnits)
      : 0;
  const unitScore = units > 0 ? Math.min(0.85, 0.25 + units * 0.12) : 0;

  switch (input.status) {
    case "completed":
      return 1;
    case "running": {
      if (explicit !== null) return Math.max(0.2, Math.min(0.92, explicit));
      if (unitScore > 0) return Math.max(0.35, unitScore);
      return input.hasActivity ? 0.62 : 0.35;
    }
    case "waiting": {
      if (explicit !== null) return Math.min(0.85, explicit);
      if (unitScore > 0) return Math.min(0.75, unitScore);
      return input.hasActivity ? 0.25 : 0;
    }
    case "failed": {
      if (explicit !== null) return Math.max(0.25, Math.min(0.85, explicit));
      if (unitScore > 0) return Math.min(0.75, unitScore);
      return input.hasActivity ? 0.5 : 0.25;
    }
    case "stopped": {
      if (explicit !== null) return Math.min(0.85, explicit);
      if (unitScore > 0) return Math.min(0.75, unitScore);
      return input.hasActivity ? 0.35 : 0;
    }
    case "queued":
      return 0;
  }
}

export function buildAgentProgressBlocks(input: {
  readonly agent: MultiAgentProgressInput;
  readonly blockCount?: number | undefined;
  readonly isDark: boolean;
}): ReadonlyArray<AgentProgressBlock> {
  const blockCount = Math.max(1, Math.trunc(input.blockCount ?? DEFAULT_BLOCKS_PER_AGENT));
  const { agent, isDark } = input;
  const pendingColor = mutedBlockColor(isDark);
  const failColor = errorAccentColor(isDark);
  const effective = resolveEffectiveAgentProgress(agent);

  const blocks: AgentProgressBlock[] = [];

  if (agent.status === "completed") {
    for (let idx = 0; idx < blockCount; idx += 1) {
      blocks.push({
        id: `${agent.id}-blk-${idx}`,
        state: "filled",
        color: agent.accentColor,
        opacity: 1,
      });
    }
    return blocks;
  }

  if (agent.status === "failed") {
    const failedIndex = Math.max(
      0,
      Math.min(blockCount - 1, Math.round(effective * blockCount) - 1),
    );
    for (let idx = 0; idx < blockCount; idx += 1) {
      if (idx < failedIndex) {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "filled",
          color: agent.accentColor,
          opacity: 0.72,
        });
      } else if (idx === failedIndex) {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "error",
          color: failColor,
          opacity: 1,
        });
      } else {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "pending",
          color: pendingColor,
          opacity: 1,
        });
      }
    }
    return blocks;
  }

  if (agent.status === "running") {
    const filledCount =
      blockCount === 1
        ? 0
        : Math.max(1, Math.min(blockCount - 1, Math.floor(effective * blockCount)));
    const activeIndex = Math.min(blockCount - 1, filledCount);
    for (let idx = 0; idx < blockCount; idx += 1) {
      if (idx < filledCount) {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "filled",
          color: agent.accentColor,
          opacity: 1,
        });
      } else if (idx === activeIndex) {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "active",
          color: agent.accentColor,
          opacity: 0.52,
        });
      } else {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "pending",
          color: pendingColor,
          opacity: 1,
        });
      }
    }
    return blocks;
  }

  if (agent.status === "waiting" || agent.status === "stopped") {
    const filledCount =
      effective <= 0
        ? 0
        : Math.min(blockCount - 1, Math.max(1, Math.round(effective * blockCount)));
    const fillOpacity = agent.status === "waiting" ? 0.72 : 0.45;
    for (let idx = 0; idx < blockCount; idx += 1) {
      if (idx < filledCount) {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "filled",
          color: agent.accentColor,
          opacity: fillOpacity,
        });
      } else {
        blocks.push({
          id: `${agent.id}-blk-${idx}`,
          state: "pending",
          color: pendingColor,
          opacity: 1,
        });
      }
    }
    return blocks;
  }

  // queued
  for (let idx = 0; idx < blockCount; idx += 1) {
    blocks.push({
      id: `${agent.id}-blk-${idx}`,
      state: "pending",
      color: pendingColor,
      opacity: 1,
    });
  }
  return blocks;
}

export function summarizeMultiAgentCounts(
  agents: ReadonlyArray<Pick<MultiAgentProgressInput, "status">>,
  override?: { readonly done: number; readonly total: number } | undefined,
): MultiAgentCountSummary {
  let completed = 0;
  let settled = 0;
  let active = 0;
  let failed = 0;
  for (const agent of agents) {
    if (agent.status === "completed") completed += 1;
    if (agent.status === "failed") failed += 1;
    if (isMultiAgentStatusSettled(agent.status)) settled += 1;
    if (isMultiAgentStatusActive(agent.status)) active += 1;
  }
  const total = override ? Math.max(0, Math.trunc(override.total)) : agents.length;
  const done = override ? Math.max(0, Math.trunc(override.done)) : completed;
  return {
    done,
    settled,
    total,
    active,
    failed,
    allSettled: agents.length > 0 && active === 0 && agents.every((a) => a.status !== "waiting"),
  };
}

function deterministicHash(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mixBits(seed: number, a: number, b: number): number {
  let value = (seed ^ Math.imul(a + 1, 374761393) ^ Math.imul(b + 1, 668265263)) >>> 0;
  value = Math.imul(value ^ (value >>> 13), 1274126177) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}

/**
 * Pure deterministic pixel dot-matrix activity builder (default 5 rows x 36 columns).
 * Maps each agent's real progress and activity into colored dot columns progressing
 * left-to-right in each agent's signature hue, with dim inactive dots filling the rest.
 */
export function buildAgentActivityMatrix(
  agents: ReadonlyArray<MultiAgentProgressInput>,
  options?: {
    readonly rows?: number | undefined;
    readonly columns?: number | undefined;
    readonly isDark?: boolean | undefined;
  },
): AgentActivityMatrix {
  const rows = Math.max(1, Math.trunc(options?.rows ?? DEFAULT_MATRIX_ROWS));
  const columns = Math.max(1, Math.trunc(options?.columns ?? DEFAULT_MATRIX_COLUMNS));
  const isDark = options?.isDark ?? true;
  const dimColor = mutedMatrixDotColor(isDark);
  const failColor = errorAccentColor(isDark);

  const cells: ActivityMatrixCell[] = [];
  if (agents.length === 0) {
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < columns; col += 1) {
        cells.push({
          id: `r${row}-c${col}`,
          row,
          col,
          active: false,
          color: dimColor,
          opacity: 1,
          agentId: null,
        });
      }
    }
    return { rows, columns, cells };
  }

  // Partition columns left-to-right across agents with clean 1-col breathing gaps when room allows.
  const useGap = agents.length > 1 && columns >= agents.length * 4 + (agents.length - 1);
  const gapTotal = useGap ? agents.length - 1 : 0;
  const usableColumns = Math.max(agents.length, columns - gapTotal);
  const baseWidth = Math.floor(usableColumns / agents.length);
  const extraWidth = usableColumns % agents.length;

  interface ColumnOwner {
    readonly agent: MultiAgentProgressInput;
    readonly localCol: number;
    readonly bandWidth: number;
    readonly seed: number;
    readonly effectiveProgress: number;
  }

  const columnOwners: Array<ColumnOwner | null> = Array.from({ length: columns }, () => null);
  let cursor = 0;
  for (let agentIndex = 0; agentIndex < agents.length; agentIndex += 1) {
    const agent = agents[agentIndex]!;
    const bandWidth = baseWidth + (agentIndex < extraWidth ? 1 : 0);
    const seed = deterministicHash(`${agent.id}:${agentIndex}`);
    const effectiveProgress = resolveEffectiveAgentProgress(agent);
    for (let localCol = 0; localCol < bandWidth && cursor < columns; localCol += 1) {
      columnOwners[cursor] = {
        agent,
        localCol,
        bandWidth,
        seed,
        effectiveProgress,
      };
      cursor += 1;
    }
    if (useGap && agentIndex < agents.length - 1 && cursor < columns) {
      cursor += 1;
    }
  }

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const owner = columnOwners[col];
      if (!owner || owner.effectiveProgress <= 0) {
        cells.push({
          id: `r${row}-c${col}`,
          row,
          col,
          active: false,
          color: dimColor,
          opacity: 1,
          agentId: null,
        });
        continue;
      }

      const { agent, localCol, bandWidth, seed, effectiveProgress } = owner;
      const litColumns =
        agent.status === "completed"
          ? bandWidth
          : Math.max(1, Math.min(bandWidth, Math.ceil(effectiveProgress * bandWidth)));

      if (localCol >= litColumns) {
        cells.push({
          id: `r${row}-c${col}`,
          row,
          col,
          active: false,
          color: dimColor,
          opacity: 1,
          agentId: null,
        });
        continue;
      }

      const isLeadingEdge = agent.status === "running" && localCol === litColumns - 1;
      const isFailureEdge = agent.status === "failed" && localCol === litColumns - 1;
      const activityBoost = Math.min(0.22, Math.max(0, (agent.activityUnits ?? 0) * 0.03));

      // Deterministic dot activation threshold creates a crisp organic activity signature per agent.
      const cellRoll = (mixBits(seed, localCol, row) % 1000) / 1000;
      const centerDistance = Math.abs(row - (rows - 1) / 2) / Math.max(1, rows / 2);
      const centerBias = (1 - centerDistance) * 0.24;
      const baseDensity =
        agent.status === "completed"
          ? 0.62 + activityBoost
          : isLeadingEdge
            ? 0.44
            : agent.status === "running"
              ? 0.56 + activityBoost
              : agent.status === "failed"
                ? isFailureEdge
                  ? 0.58
                  : 0.42
                : agent.status === "waiting"
                  ? 0.46
                  : 0.36;

      // Guarantee at least the middle row lights up on active columns so progress is never invisible.
      const guaranteedRow = Math.floor(rows / 2);
      const shouldLight = row === guaranteedRow || cellRoll < baseDensity + centerBias;

      if (!shouldLight) {
        cells.push({
          id: `r${row}-c${col}`,
          row,
          col,
          active: false,
          color: dimColor,
          opacity: 1,
          agentId: null,
        });
        continue;
      }

      const intensityRoll = (mixBits(seed ^ 0x9e3779b9, localCol, row) % 100) / 100;
      const color = isFailureEdge ? failColor : agent.accentColor;
      const opacity = isFailureEdge
        ? 0.92
        : isLeadingEdge
          ? 0.48 + intensityRoll * 0.32
          : agent.status === "stopped"
            ? 0.38 + intensityRoll * 0.24
            : agent.status === "waiting"
              ? 0.52 + intensityRoll * 0.28
              : 0.58 + intensityRoll * 0.42;

      cells.push({
        id: `r${row}-c${col}`,
        row,
        col,
        active: true,
        color,
        opacity: Math.round(opacity * 100) / 100,
        agentId: agent.id,
      });
    }
  }

  return { rows, columns, cells };
}

export function formatCompactElapsed(durationMs: number | null | undefined): string | null {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
    return null;
  }
  const totalSeconds = Math.floor(durationMs / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  const paddedSeconds = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}
