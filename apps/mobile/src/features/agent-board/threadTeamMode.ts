import type { BoardConfig, BoardState } from "@t3tools/contracts/agentBoard";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import {
  DEFAULT_BOARD_RUNTIME_MODE,
  buildPresetBoardSeats,
  getAgentBoardPreset,
  type AgentBoardPresetId,
} from "@t3tools/shared/agentBoard";

import {
  AGENT_BOARD_MAX_GOAL_LENGTH,
  buildBudgetsFromLiveEstimates,
  normalizeSeatsForHost,
  type EnvironmentPoolInsight,
  type ProviderResetOption,
} from "./agentBoard.logic";

export interface ThreadContextSnippet {
  readonly role: "user" | "assistant";
  readonly text: string;
}

const MAX_CONTEXT_SNIPPET_CHARS = 1_800;
const MAX_SINGLE_MESSAGE_CHARS = 450;

export function findThreadLinkedBoards(
  boards: readonly BoardState[],
  threadId: ThreadId,
): readonly BoardState[] {
  const matched = boards.filter((board) => board.config.sourceThreadId === threadId);
  return [...matched].sort((left, right) => {
    const rank = (status: BoardState["status"]) =>
      status === "running" ? 0 : status === "paused" ? 1 : 2;
    const diff = rank(left.status) - rank(right.status);
    return diff !== 0 ? diff : right.updatedAt - left.updatedAt;
  });
}

export function buildThreadTeamTitle(rawGoal: string): string {
  const firstLine =
    rawGoal
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*[-*]\s*\[[ xX]\]\s*/, "").trim())
      .find((line) => line.length > 0) ?? "Team chat";
  return firstLine.length > 60 ? `${firstLine.slice(0, 59)}…` : firstLine;
}

export function buildThreadTeamGoal(
  userPrompt: string,
  recentMessages: readonly ThreadContextSnippet[],
): string {
  const trimmed = userPrompt.trim();
  if (recentMessages.length === 0) {
    return trimmed.slice(0, AGENT_BOARD_MAX_GOAL_LENGTH);
  }
  const lines: string[] = [];
  let usedChars = 0;
  for (const message of recentMessages.slice(-4)) {
    const cleaned = message.text.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const clipped =
      cleaned.length > MAX_SINGLE_MESSAGE_CHARS
        ? `${cleaned.slice(0, MAX_SINGLE_MESSAGE_CHARS)}…`
        : cleaned;
    const line = `${message.role === "user" ? "User" : "Assistant"}: ${clipped}`;
    if (usedChars + line.length > MAX_CONTEXT_SNIPPET_CHARS) break;
    lines.push(line);
    usedChars += line.length + 1;
  }
  if (lines.length === 0) {
    return trimmed.slice(0, AGENT_BOARD_MAX_GOAL_LENGTH);
  }
  const combined = `${trimmed}\n\n[Prior thread context]\n${lines.join("\n")}`;
  return combined.slice(0, AGENT_BOARD_MAX_GOAL_LENGTH);
}

export function isBoardSessionActive(board: Pick<BoardState, "status">): boolean {
  return board.status === "running" || board.status === "paused";
}

export function boardTimelineTimestampMs(board: BoardState): number {
  if (board.status === "running") {
    return Number.MAX_SAFE_INTEGER;
  }
  return Math.max(board.updatedAt, board.posts.at(-1)?.at ?? 0, board.config.createdAt ?? 0);
}

export function collectBoardSeatThreadIds(board: BoardState): readonly ThreadId[] {
  const seen = new Set<ThreadId>();
  if (board.activeThreadId) {
    seen.add(board.activeThreadId);
  }
  for (const post of board.posts) {
    if (post.threadId) {
      seen.add(post.threadId);
    }
  }
  return [...seen];
}

export function buildQuickTeamBoardConfig(input: {
  readonly projectId: ProjectId;
  readonly sourceThreadId: ThreadId;
  readonly goal: string;
  readonly presetId: AgentBoardPresetId;
  readonly runtimeMode?: RuntimeMode;
  readonly primarySelection: ModelSelection;
  readonly isLocalMobileHost: boolean;
  readonly poolInsights: readonly EnvironmentPoolInsight[];
  readonly resetOptions: readonly ProviderResetOption[];
  readonly serverConfig: T3ServerConfig | null;
  readonly boards: readonly BoardState[];
  readonly nowMs: number;
}): BoardConfig {
  const effectivePresetId: AgentBoardPresetId =
    input.isLocalMobileHost && input.presetId === "overnight_build" ? "discussion" : input.presetId;
  const preset = getAgentBoardPreset(effectivePresetId);
  const seats = normalizeSeatsForHost(
    buildPresetBoardSeats({
      presetId: effectivePresetId,
      existingSeats: [],
      fallbackSelection: input.primarySelection,
      isLocalMobileHost: input.isLocalMobileHost,
    }),
    input.isLocalMobileHost,
  );
  const budgets = buildBudgetsFromLiveEstimates({
    seats,
    existingBudgets: [],
    poolInsights: input.poolInsights,
    serverConfig: input.serverConfig,
    boards: input.boards,
    projectId: input.projectId,
  });
  const resetDeadline =
    preset.preferResetDeadline &&
    input.resetOptions[0] &&
    input.resetOptions[0].resetsAtMs > input.nowMs
      ? input.resetOptions[0].resetsAtMs
      : 0;
  return {
    projectId: input.projectId,
    sourceThreadId: input.sourceThreadId,
    goal: input.goal.trim().slice(0, AGENT_BOARD_MAX_GOAL_LENGTH),
    seats,
    budgets,
    deadline: resetDeadline,
    maxTurns: preset.maxTurns,
    reservePercent: preset.reservePercent,
    autoAssign: preset.autoAssign,
    runtimeMode: input.runtimeMode ?? DEFAULT_BOARD_RUNTIME_MODE,
    createdAt: input.nowMs,
  };
}
