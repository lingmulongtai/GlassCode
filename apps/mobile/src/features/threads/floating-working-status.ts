import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import {
  formatWorkingDurationLabel,
  type ThreadStructureTurnItem,
  type ThreadStructureVisibleTurnItem,
} from "@t3tools/client-runtime/state/models";
import {
  toolGroupAction,
  type ToolGroupSummaryKind,
  type WorkLogPresentationEntry,
} from "@t3tools/client-runtime/work-log/presentation";
import type {
  ThreadFeedActivity,
  ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { isPendingThreadOneShotTimer } from "@t3tools/shared/agentAwareness";
import { classifyToolActivity } from "@t3tools/shared/toolActivity";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export type FloatingWorkingPhase =
  | "thinking"
  | "searching"
  | "web-searching"
  | "reading"
  | "planning"
  | "editing"
  | "running-command"
  | "testing"
  | "building"
  | "git"
  | "browsing"
  | "using-device"
  | "subagents"
  | "compacting"
  | "replying"
  | "working";

export interface FloatingStatusAction {
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}

export type FloatingWorkingStatus =
  | {
      readonly kind: "working";
      readonly phase: FloatingWorkingPhase;
      readonly label: string;
    }
  | {
      readonly kind: "waiting";
      readonly label: string;
      readonly detail?: string | null;
      readonly startedAt: number | null;
      readonly urgent?: boolean;
      readonly canStop: boolean;
      readonly stopping?: boolean;
      readonly accessibilityLabel?: string;
      readonly onPress?: () => void;
      readonly onStop?: () => void;
    }
  | {
      readonly kind: "child-input";
      readonly label: string;
      readonly accessibilityLabel: string;
      readonly onPress: () => void;
    }
  | {
      readonly kind: "stop";
      readonly label: string;
      readonly unresponsive: boolean;
      readonly action: FloatingStatusAction | null;
    }
  | {
      readonly kind: "goal";
      readonly label: string;
      readonly usage: string | null;
      readonly objective: string;
      readonly accessibilityLabel: string;
      readonly onPress: () => void;
      readonly actions: ReadonlyArray<FloatingStatusAction>;
    }
  | { readonly kind: "extension"; readonly label: string; readonly onPress: () => void }
  | { readonly kind: "preparing"; readonly label: string }
  | {
      readonly kind: "connection";
      readonly label: string;
      readonly onPress: () => void;
    };

export const ACTIVITY_PILL_CAT_WIDTH = 24;
export const ACTIVITY_PILL_CAT_HEIGHT = 20;
const ACTIVITY_PILL_CAT_EDGE_INSET = 12;
const ACTIVITY_PILL_CAT_SEAT_OVERLAP = 2;
const WIDE_GLYPH_PATTERN =
  /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE10-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/u;

/**
 * Estimates the intrinsic dp width of a single-line `text-xs` (`px-4`) working pill label so the
 * Liquid Glass width spring can start on frame 0 before native `onLayout` settles.
 */
export function estimateWorkingLabelWidth(label: string, maxWidth: number): number {
  let glyphWidth = 0;
  for (const ch of label) {
    if (ch === "…") {
      glyphWidth += 10.5;
    } else if (ch === " ") {
      glyphWidth += 3.5;
    } else if (WIDE_GLYPH_PATTERN.test(ch)) {
      glyphWidth += 12.6;
    } else {
      glyphWidth += 6.9;
    }
  }
  const padded = Math.ceil(glyphWidth + 36);
  return maxWidth > 0 ? Math.min(padded, Math.floor(maxWidth)) : padded;
}

const PLANNING_TOOL_TOKENS = new Set([
  "todo",
  "todowrite",
  "todoread",
  "todolist",
  "updateplan",
  "updatesteps",
  "enterplanmode",
  "exitplanmode",
  "proposeplan",
  "writeplan",
  "createplan",
  "editplan",
  "planmode",
  "plan",
  "taskcreate",
  "taskupdate",
  "tasklist",
]);

const COMMAND_TOOL_TOKENS = new Set([
  "bash",
  "shell",
  "terminal",
  "exec",
  "execute",
  "executecommand",
  "runcommand",
  "runterminal",
  "runshell",
  "command",
  "powershell",
  "cmd",
  "js",
  "noderepl",
  "repl",
  "cuarepl",
  "commandstatus",
  "sendcommandinput",
]);

const EDITING_TOOL_TOKENS = new Set([
  "edit",
  "editfile",
  "multiedit",
  "write",
  "writefile",
  "writetofile",
  "applypatch",
  "patch",
  "replacefilecontent",
  "multireplacefilecontent",
  "createfile",
  "deletefile",
  "removefile",
  "renamefile",
  "movefile",
  "notebookedit",
  "strreplace",
  "insertfile",
]);

const SUBAGENT_TOOL_TOKENS = new Set([
  "delegatetask",
  "invokesubagent",
  "definesubagent",
  "managesubagents",
  "swarm",
  "runworkflow",
  "agent",
  "spawnagent",
  "taskstatus",
  "taskcancel",
  "backgroundwait",
  "sendmessage",
  "subagent",
]);

const BROWSER_TOOL_TOKENS = new Set([
  "htmlpreview",
  "htmlrender",
  "browser",
  "browseropen",
  "playwright",
  "navigate",
  "openurl",
  "clickelement",
]);

const DEVICE_TOOL_TOKENS = new Set([
  "cuarepl",
  "computeruse",
  "cuadriver",
  "agentdevice",
  "devicelist",
  "deviceopen",
  "deviceclose",
  "devicescreenshot",
]);

const GIT_TOOL_TOKENS = new Set([
  "linkpullrequest",
  "linkpullrequests",
  "unlinkpullrequest",
  "unlinkpullrequests",
  "listthreadpullrequests",
  "watchpullrequest",
  "unwatchpullrequest",
  "writepullrequestguides",
  "readpullrequestguide",
  "pullrequestread",
  "pullrequestlist",
  "pullrequestcreate",
  "pullrequestupdate",
  "pullrequestrespond",
  "pullrequestmerge",
  "pullrequestreview",
  "pullrequestsearch",
  "listissues",
  "readissue",
  "createissue",
  "commentonissue",
  "setissuestate",
  "linkissue",
  "unlinkissue",
  "listthreadissues",
  "cilogs",
  "cirerun",
]);

const WEB_SEARCH_TOOL_TOKENS = new Set([
  "websearch",
  "searchweb",
  "webfetch",
  "fetch",
  "fetchurl",
  "readurl",
  "readurlcontent",
  "httpget",
]);

const READING_TOOL_TOKENS = new Set([
  "read",
  "readfile",
  "viewfile",
  "viewfileoutline",
  "viewcodeitem",
  "listdir",
  "listfiles",
  "ls",
  "cat",
  "readresource",
  "listresources",
  "imageview",
  "readterminal",
  "fileread",
]);

const SEARCHING_TOOL_TOKENS = new Set([
  "grep",
  "grepsearch",
  "ripgrep",
  "rg",
  "glob",
  "find",
  "findbyname",
  "findfiles",
  "filesearch",
  "codesearch",
  "search",
  "toolsearch",
]);

const TESTING_COMMAND_PATTERN =
  /\b(?:vitest|jest|pytest|mocha|ava|rspec|phpunit|playwright\s+test|karma|cypress|ctest|go\s+test|cargo\s+test|dotnet\s+test|flutter\s+test|swift\s+test|bun\s+test|deno\s+test|(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|lint|typecheck|check)|vp(?:\.cmd)?\s+(?:test|lint|check|run\s+(?:test|typecheck|check(?::changed)?|i18n:check))|gradlew(?:\.bat)?\s+[^\n]*test\w*|typecheck|tsc\b[^\n]*--noEmit|oxlint|eslint|check[:-]changed|biome\s+check|ruff\s+check|mypy|pyright|flake8)\b/iu;

const BUILDING_COMMAND_PATTERN =
  /\b(?:vite\s+build|vp(?:\.cmd)?\s+(?:build|pack|run\s+build)|next\s+build|nuxt\s+build|webpack|esbuild|rollup|tsup|cargo\s+(?:build|check|clippy)|go\s+build|gradlew(?:\.bat)?\s+[^\n]*(?:assemble\w*|bundle\w*|build\w*|compile\w*)|xcodebuild|swift\s+build|flutter\s+build|docker\s+build|expo\s+(?:export|prebuild|run:)|eas\s+build|(?:npm|pnpm|yarn)\s+(?:run\s+build|build|install|ci)|pip\s+install|uv\s+sync|cmake|ninja|make\b)\b/iu;

const GIT_COMMAND_PATTERN = /(?:^|[;&|\n]\s*)(?:git|gh)(?:\.exe)?\s+/iu;

const DEVICE_COMMAND_PATTERN =
  /(?:^|[;&|\n]\s*)(?:adb|agent-device|xcrun\s+simctl|emulator|idb)(?:\.exe|\.cmd)?\b/iu;

export function classifyCommandWorkingPhase(
  command: string | null | undefined,
): FloatingWorkingPhase {
  const trimmed = command?.trim();
  if (!trimmed) return "running-command";
  if (TESTING_COMMAND_PATTERN.test(trimmed)) return "testing";
  if (BUILDING_COMMAND_PATTERN.test(trimmed)) return "building";
  if (GIT_COMMAND_PATTERN.test(trimmed)) return "git";
  if (DEVICE_COMMAND_PATTERN.test(trimmed)) return "using-device";
  return "running-command";
}

function normalizeToolLeafToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  // Strip provider/MCP namespaces (`default_api:read_file`, `mcp__srv__grep`, `srv.tool`).
  const leaf = trimmed.split(/__|[:./]/u).at(-1) ?? trimmed;
  const normalized = leaf.replace(/[_\s-]+/gu, "").toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function extractWorkEntryCommand(
  workEntry: WorkLogPresentationEntry,
  item?: OrchestrationV2TurnItem,
): string | undefined {
  if (item?.type === "command_execution" && item.input.trim().length > 0) {
    return item.input;
  }
  if (workEntry.rawCommand?.trim()) return workEntry.rawCommand;
  if (workEntry.command?.trim()) return workEntry.command;
  const itemInput = item?.type === "dynamic_tool" ? asRecord(item.input) : undefined;
  if (typeof itemInput?.command === "string" && itemInput.command.trim().length > 0) {
    return itemInput.command;
  }
  if (typeof itemInput?.CommandLine === "string" && itemInput.CommandLine.trim().length > 0) {
    return itemInput.CommandLine;
  }
  const data = asRecord(workEntry.toolData);
  const rawInput = asRecord(data?.rawInput) ?? asRecord(data?.input);
  for (const candidate of [data?.command, rawInput?.command, rawInput?.CommandLine]) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate;
    }
  }
  return workEntry.detail ?? workEntry.toolTitle ?? workEntry.label;
}

function phaseFromSummaryKind(kind: ToolGroupSummaryKind): FloatingWorkingPhase {
  switch (kind) {
    case "reasoning":
      return "thinking";
    case "read":
      return "reading";
    case "search":
      return "web-searching";
    case "file-search":
    case "code-search":
      return "searching";
    case "command":
      return "running-command";
    case "edit":
      return "editing";
    case "browser":
      return "browsing";
    case "device":
      return "using-device";
    case "pull-request":
    case "link-pr":
    case "unlink-pr":
    case "list-prs":
    case "watch-pr":
    case "unwatch-pr":
      return "git";
    case "agent-tool":
      return "subagents";
    default:
      return "working";
  }
}

export function classifyWorkEntryWorkingPhase(
  workEntry: WorkLogPresentationEntry,
  item?: OrchestrationV2TurnItem,
): FloatingWorkingPhase {
  const itemType = item?.type ?? workEntry.itemType;
  if (itemType === "reasoning") return "thinking";
  if (itemType === "compaction") return "compacting";
  if (itemType === "subagent") return "subagents";
  if (itemType === "proposed_plan" || itemType === "todo_list") return "planning";
  if (itemType === "web_search") return "web-searching";
  if (itemType === "file_search") return "searching";
  if (itemType === "file_change") return "editing";
  if (itemType === "command_execution") {
    return classifyCommandWorkingPhase(extractWorkEntryCommand(workEntry, item));
  }

  const surface = item?.toolSurface ?? workEntry.toolSurface;
  if (surface === "browser") return "browsing";
  if (surface === "computer") return "using-device";

  const data = asRecord(workEntry.toolData);
  const rawToolName =
    item?.type === "dynamic_tool"
      ? item.toolName
      : typeof data?.toolName === "string"
        ? data.toolName
        : (workEntry.toolTitle ?? workEntry.label);
  const token = normalizeToolLeafToken(rawToolName);

  if (token !== null) {
    if (SUBAGENT_TOOL_TOKENS.has(token)) return "subagents";
    if (BROWSER_TOOL_TOKENS.has(token) || token.startsWith("preview")) return "browsing";
    if (DEVICE_TOOL_TOKENS.has(token) || token.startsWith("device")) return "using-device";
    if (GIT_TOOL_TOKENS.has(token) || token.startsWith("pullrequest")) return "git";
    // Check planning/todo tools before generic write/edit classification so `TodoWrite` maps to planning.
    if (PLANNING_TOOL_TOKENS.has(token)) return "planning";
    if (WEB_SEARCH_TOOL_TOKENS.has(token)) return "web-searching";
    if (READING_TOOL_TOKENS.has(token)) return "reading";
  }

  const groupAction = toolGroupAction(workEntry);
  if (groupAction === "browser") return "browsing";
  if (groupAction === "device") return "using-device";
  if (
    groupAction === "link-pr" ||
    groupAction === "unlink-pr" ||
    groupAction === "list-prs" ||
    groupAction === "watch-pr" ||
    groupAction === "unwatch-pr"
  ) {
    return "git";
  }

  if (workEntry.viewedImagePath !== undefined || workEntry.requestKind === "file-read") {
    return "reading";
  }

  const classified = classifyToolActivity({
    itemType: itemType === "dynamic_tool" ? "dynamic_tool_call" : itemType,
    requestKind: workEntry.requestKind,
    title: workEntry.toolTitle ?? workEntry.label,
    data: {
      ...data,
      ...(rawToolName ? { toolName: rawToolName } : {}),
    },
  });
  if (classified === "command") {
    return classifyCommandWorkingPhase(extractWorkEntryCommand(workEntry, item));
  }
  if (classified === "file_change") return "editing";
  if (classified === "read") return "reading";
  if (classified === "search") return "searching";

  if (token !== null) {
    if (COMMAND_TOOL_TOKENS.has(token)) {
      return classifyCommandWorkingPhase(extractWorkEntryCommand(workEntry, item));
    }
    if (EDITING_TOOL_TOKENS.has(token)) return "editing";
    if (READING_TOOL_TOKENS.has(token)) return "reading";
    if (SEARCHING_TOOL_TOKENS.has(token)) return "searching";
  }

  if (groupAction === "command") {
    return classifyCommandWorkingPhase(extractWorkEntryCommand(workEntry, item));
  }
  if (groupAction === "edit") return "editing";
  if (groupAction === "read") return "reading";
  if (groupAction === "search") return "web-searching";
  if (groupAction === "file-search" || groupAction === "code-search") {
    return "searching";
  }

  return "working";
}

export function classifyActivityWorkingPhase(
  activity: Pick<ThreadFeedActivity, "workEntry" | "projectedItem">,
): FloatingWorkingPhase {
  return classifyWorkEntryWorkingPhase(activity.workEntry, activity.projectedItem.item);
}

export interface DeriveFloatingWorkingPhaseInput {
  readonly feed?: ReadonlyArray<ThreadFeedEntry> | undefined;
  readonly turnItems?: ReadonlyArray<ThreadStructureVisibleTurnItem> | undefined;
  readonly activeRunId: RunId | null;
  readonly isWorking: boolean;
  readonly blockedOnThreadWait?: boolean | undefined;
  readonly interactionMode?: ProviderInteractionMode | null;
}

function isTurnItemInProgress(status: ThreadStructureTurnItem["status"]): boolean {
  return status === "running" || status === "pending" || status === "waiting";
}

function classifyTurnItemWorkingPhase(item: ThreadStructureTurnItem): FloatingWorkingPhase | null {
  if (item.type === "user_message" || item.type === "system_notice") return null;
  if (item.type === "assistant_message") return null;
  if (item.type === "reasoning") return "thinking";
  if (item.type === "compaction") return "compacting";
  if (item.type === "subagent") return "subagents";
  if (item.type === "proposed_plan" || item.type === "todo_list") return "planning";
  if (item.type === "web_search") return "web-searching";
  if (item.type === "file_search") return "searching";
  if (item.type === "file_change") return "editing";
  if (item.type === "command_execution") {
    return classifyCommandWorkingPhase(item.input || item.title);
  }

  if (item.toolSurface === "browser") return "browsing";
  if (item.toolSurface === "computer") return "using-device";

  const itemInput = item.type === "dynamic_tool" ? asRecord(item.input) : undefined;
  const rawToolName = item.type === "dynamic_tool" ? item.toolName : item.title;
  const token = normalizeToolLeafToken(rawToolName);

  if (token !== null) {
    if (SUBAGENT_TOOL_TOKENS.has(token)) return "subagents";
    if (BROWSER_TOOL_TOKENS.has(token) || token.startsWith("preview")) return "browsing";
    if (DEVICE_TOOL_TOKENS.has(token) || token.startsWith("device")) return "using-device";
    if (GIT_TOOL_TOKENS.has(token) || token.startsWith("pullrequest")) return "git";
    if (PLANNING_TOOL_TOKENS.has(token)) return "planning";
    if (WEB_SEARCH_TOOL_TOKENS.has(token)) return "web-searching";
    if (READING_TOOL_TOKENS.has(token)) return "reading";
  }

  const classified = classifyToolActivity({
    itemType: item.type === "dynamic_tool" ? "dynamic_tool_call" : item.type,
    title: item.title ?? rawToolName ?? undefined,
    data: {
      ...itemInput,
      ...(rawToolName ? { toolName: rawToolName } : {}),
    },
  });
  if (classified === "command") {
    const command =
      typeof itemInput?.command === "string"
        ? itemInput.command
        : typeof itemInput?.CommandLine === "string"
          ? itemInput.CommandLine
          : item.title;
    return classifyCommandWorkingPhase(command);
  }
  if (classified === "file_change") return "editing";
  if (classified === "read") return "reading";
  if (classified === "search") return "searching";

  if (token !== null) {
    if (COMMAND_TOOL_TOKENS.has(token)) {
      const command =
        typeof itemInput?.command === "string"
          ? itemInput.command
          : typeof itemInput?.CommandLine === "string"
            ? itemInput.CommandLine
            : item.title;
      return classifyCommandWorkingPhase(command);
    }
    if (EDITING_TOOL_TOKENS.has(token)) return "editing";
    if (READING_TOOL_TOKENS.has(token)) return "reading";
    if (SEARCHING_TOOL_TOKENS.has(token)) return "searching";
  }

  return "working";
}

export function deriveFloatingWorkingPhase(
  input: DeriveFloatingWorkingPhaseInput,
): FloatingWorkingPhase | null {
  if (!input.isWorking) {
    return null;
  }
  if (input.blockedOnThreadWait === true) {
    return "subagents";
  }

  const activeRunId = input.activeRunId;
  let sawActiveRunWork = false;
  let latestCompletedPhase: FloatingWorkingPhase | null = null;
  let sawAssistantMessageAfterActivity = false;
  let sawLatestAssistantReply = false;

  if (input.feed !== undefined) {
    for (let i = input.feed.length - 1; i >= 0; i -= 1) {
      const entry = input.feed[i]!;
      const entryRunId = entry.type === "message" ? entry.message.runId : entry.runId;
      if (activeRunId !== null && entryRunId !== null && entryRunId !== activeRunId) {
        break;
      }

      if (entry.type === "activity-group") {
        for (let j = entry.activities.length - 1; j >= 0; j -= 1) {
          const activity = entry.activities[j]!;
          if (activeRunId !== null && activity.runId !== null && activity.runId !== activeRunId) {
            continue;
          }
          sawActiveRunWork = true;
          if (activity.lifecycleStatus === "inProgress") {
            return classifyActivityWorkingPhase(activity);
          }
          if (latestCompletedPhase === null && !sawAssistantMessageAfterActivity) {
            latestCompletedPhase = classifyActivityWorkingPhase(activity);
          }
        }
        continue;
      }

      if (entry.type === "thinking") {
        return "thinking";
      }

      if (entry.type === "work-toggle" && entry.live) {
        return phaseFromSummaryKind(entry.summaryKind);
      }

      if (entry.type === "message" && entry.message.role === "assistant") {
        sawActiveRunWork = true;
        if (
          latestCompletedPhase === null &&
          (entry.message.streaming || entry.message.text.trim().length > 0)
        ) {
          sawLatestAssistantReply = true;
        }
        sawAssistantMessageAfterActivity = true;
      }
    }
  } else if (input.turnItems !== undefined) {
    for (let i = input.turnItems.length - 1; i >= 0; i -= 1) {
      const item = input.turnItems[i]!.item;
      if (activeRunId !== null && item.runId !== null && item.runId !== activeRunId) {
        break;
      }
      if (item.type === "user_message") {
        break;
      }
      if (item.type === "assistant_message") {
        sawActiveRunWork = true;
        if (
          latestCompletedPhase === null &&
          (isTurnItemInProgress(item.status) || item.status === "completed")
        ) {
          sawLatestAssistantReply = true;
        }
        sawAssistantMessageAfterActivity = true;
        continue;
      }
      const phase = classifyTurnItemWorkingPhase(item);
      if (phase === null) continue;
      sawActiveRunWork = true;
      if (isTurnItemInProgress(item.status)) {
        return phase;
      }
      if (latestCompletedPhase === null && !sawAssistantMessageAfterActivity) {
        latestCompletedPhase = phase;
      }
    }
  }

  if (sawLatestAssistantReply) {
    return "replying";
  }

  if (latestCompletedPhase !== null) {
    return latestCompletedPhase;
  }

  if (input.interactionMode === "plan") {
    return "planning";
  }

  if (!sawActiveRunWork) {
    return "thinking";
  }

  return "working";
}

export function floatingWorkingPhaseLabel(
  phase: FloatingWorkingPhase,
  resolve: MessageResolver = mSource,
): string {
  switch (phase) {
    case "thinking":
      return resolve(msg`Thinking…`);
    case "searching":
      return resolve(msg({ context: "agent activity status pill" })`Searching…`);
    case "web-searching":
      return resolve(msg({ context: "agent activity status pill" })`Searching web…`);
    case "reading":
      return resolve(msg({ context: "agent activity status pill" })`Reading files…`);
    case "planning":
      return resolve(msg`Planning…`);
    case "editing":
      return resolve(msg`Editing files…`);
    case "running-command":
      return resolve(msg`Running command…`);
    case "testing":
      return resolve(msg({ context: "agent activity status pill" })`Running tests…`);
    case "building":
      return resolve(msg({ context: "agent activity status pill" })`Building…`);
    case "git":
      return resolve(msg({ context: "agent activity status pill" })`Syncing Git…`);
    case "browsing":
      return resolve(msg({ context: "agent activity status pill" })`Using browser…`);
    case "using-device":
      return resolve(msg({ context: "agent activity status pill" })`Using device…`);
    case "subagents":
      return resolve(msg({ context: "agent activity status pill" })`Running agents…`);
    case "compacting":
      return resolve(msg({ context: "agent activity status pill" })`Compacting…`);
    case "replying":
      return resolve(msg({ context: "agent activity status pill" })`Replying…`);
    case "working":
      return resolve(msg({ context: "agent activity status pill" })`Working…`);
  }
}

export function floatingWorkingStatusLabel(
  phase: FloatingWorkingPhase,
  options?: { readonly blockedOnThreadWait?: boolean | undefined },
  resolve: MessageResolver = mSource,
): string {
  if (options?.blockedOnThreadWait === true) {
    return resolve(msg({ context: "agent activity status pill" })`Waiting on subagent…`);
  }
  return floatingWorkingPhaseLabel(phase, resolve);
}

export function findEarliestPendingOneShotTimer(
  tasks: ReadonlyArray<ScheduledTask>,
  threadId: ThreadId,
): ScheduledTask | null {
  let earliest: ScheduledTask | null = null;
  let earliestMs = Infinity;
  for (const task of tasks) {
    if (!isPendingThreadOneShotTimer(task, threadId) || task.nextRunAt === null) {
      continue;
    }
    const ms = Date.parse(task.nextRunAt);
    if (!Number.isFinite(ms)) continue;
    if (earliest === null || ms < earliestMs) {
      earliest = task;
      earliestMs = ms;
    }
  }
  return earliest;
}

export function formatPendingTimerWaitingLabel(
  task: Pick<ScheduledTask, "nextRunAt">,
  nowMs: number,
  resolve: MessageResolver = mSource,
): string {
  const nextRunMs = task.nextRunAt === null ? NaN : Date.parse(task.nextRunAt);
  const remainingMs = nextRunMs - nowMs;
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    return resolve(msg({ context: "agent activity status pill" })`Waiting for timer`);
  }
  if (remainingMs < 60_000) {
    return resolve(msg({ context: "agent activity status pill" })`Waiting for timer · <1m`);
  }
  const duration = formatWorkingDurationLabel(remainingMs, resolve);
  return resolve(
    msg({ context: "agent activity status pill" })`Waiting for timer · in ${{ duration }}`,
  );
}

export function deriveBackgroundWorkStartedAt(
  tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
  input: {
    readonly feed?: ReadonlyArray<ThreadFeedEntry> | undefined;
    readonly turnItems?: ReadonlyArray<ThreadStructureVisibleTurnItem> | undefined;
  },
): number | null {
  if (tasks.length === 0) return null;
  const itemIds = new Set<string>();
  const nativeIds = new Set<string>();
  const subagentIds = new Set<string>();
  const taskRunIds = new Set<string>();
  for (const task of tasks) {
    if (task.itemId !== undefined) itemIds.add(String(task.itemId));
    if (task.nativeItemId !== undefined) nativeIds.add(task.nativeItemId);
    nativeIds.add(task.taskId);
    if (task.kind === "subagent") subagentIds.add(task.taskId);
    if (task.runId !== undefined) taskRunIds.add(String(task.runId));
  }

  let earliest: number | null = null;
  const consider = (item: ThreadStructureTurnItem) => {
    const matched =
      itemIds.has(String(item.id)) ||
      nativeIds.has(String(item.id)) ||
      (item.nativeItemRef?.nativeId != null && nativeIds.has(item.nativeItemRef.nativeId)) ||
      (item.type === "subagent" && subagentIds.has(item.subagentId));
    if (!matched || item.startedAt === null) return;
    const ms = item.startedAt.epochMilliseconds;
    if (Number.isFinite(ms) && (earliest === null || ms < earliest)) {
      earliest = ms;
    }
  };

  if (input.turnItems !== undefined) {
    for (const visible of input.turnItems) {
      consider(visible.item);
    }
  } else if (input.feed !== undefined) {
    for (const entry of input.feed) {
      if (entry.type !== "activity-group") continue;
      for (const activity of entry.activities) {
        consider(activity.projectedItem.item);
      }
    }
    if (earliest === null) {
      for (const entry of input.feed) {
        if (entry.type !== "work-toggle" || entry.expanded) continue;
        const matchesRun =
          taskRunIds.size > 0
            ? entry.runId !== null && taskRunIds.has(String(entry.runId))
            : entry.live;
        if (!matchesRun) continue;
        const ms = Date.parse(entry.createdAt);
        if (Number.isFinite(ms) && (earliest === null || ms < earliest)) {
          earliest = ms;
        }
      }
    }
  }
  return earliest;
}

export interface ResolveFloatingWorkingStatusInput {
  readonly connection: Extract<FloatingWorkingStatus, { readonly kind: "connection" }> | null;
  readonly stop: Extract<FloatingWorkingStatus, { readonly kind: "stop" }> | null;
  readonly hasPendingApprovalOrInput: boolean;
  readonly preparing: Extract<FloatingWorkingStatus, { readonly kind: "preparing" }> | null;
  readonly creationFailed: boolean;
  readonly childInput: Extract<FloatingWorkingStatus, { readonly kind: "child-input" }> | null;
  readonly urgentWaiting: Extract<FloatingWorkingStatus, { readonly kind: "waiting" }> | null;
  readonly working: Extract<FloatingWorkingStatus, { readonly kind: "working" }> | null;
  readonly waiting: Extract<FloatingWorkingStatus, { readonly kind: "waiting" }> | null;
  readonly goal: Extract<FloatingWorkingStatus, { readonly kind: "goal" }> | null;
  readonly extension: Extract<FloatingWorkingStatus, { readonly kind: "extension" }> | null;
}

export function resolveFloatingWorkingStatus(
  input: ResolveFloatingWorkingStatusInput,
): FloatingWorkingStatus | null {
  if (input.connection !== null) return input.connection;
  if (input.stop !== null) return input.stop;
  if (input.hasPendingApprovalOrInput) return null;
  if (input.preparing !== null) return input.preparing;
  if (input.creationFailed) return null;
  if (input.childInput !== null) return input.childInput;
  if (input.urgentWaiting !== null) return input.urgentWaiting;
  if (input.working !== null) return input.working;
  if (input.waiting !== null) return input.waiting;
  if (input.goal !== null) return input.goal;
  if (input.extension !== null) return input.extension;
  return null;
}

export function computeActivityPillCatLayout(input: {
  readonly pillHeight: number;
  readonly statusWidth: number;
  readonly hasTrailingSegments: boolean;
}): { readonly bottom: number; readonly left?: number; readonly right?: number } {
  const bottom = Math.max(0, input.pillHeight - ACTIVITY_PILL_CAT_SEAT_OVERLAP);
  if (input.hasTrailingSegments && input.statusWidth > 0) {
    const left = Math.max(
      ACTIVITY_PILL_CAT_EDGE_INSET,
      Math.round(input.statusWidth - ACTIVITY_PILL_CAT_WIDTH - ACTIVITY_PILL_CAT_EDGE_INSET),
    );
    return { bottom, left };
  }
  return { bottom, right: ACTIVITY_PILL_CAT_EDGE_INSET };
}

/** A connection still retrying on its own; short enough for the thread header subtitle. */
export function connectionRetryLabel(
  input: {
    readonly connectionError: string | null;
    readonly connectionState: EnvironmentConnectionPhase;
    readonly connectionAwaitingApproval?: boolean;
  },
  resolve: MessageResolver = mSource,
): string | null {
  if (input.connectionState === "reconnecting" && input.connectionAwaitingApproval) {
    return resolve(msg`Awaiting device approval`);
  }
  if (input.connectionState !== "connecting" && input.connectionState !== "reconnecting") {
    return null;
  }
  return input.connectionError === null
    ? resolve(msg`Reconnecting…`)
    : resolve(msg`Retrying connection…`);
}

/**
 * Computes the available dp width for the status text slot inside `FloatingWorkingControl`,
 * using sensible fallback widths for active trailing chips before their native `onLayout` fires
 * so long waiting labels never overshoot and recoil on thread open.
 */
export function computeFloatingWorkingLabelBudget(input: {
  readonly containerWidth: number;
  readonly reservedWidth: number;
  readonly hasWaitingStop: boolean;
  readonly waitingStopWidth: number;
  readonly hasActions: boolean;
  readonly actionWidth: number;
  readonly hasQueue: boolean;
  readonly queueWidth: number;
  readonly hasAgents: boolean;
  readonly agentsWidth: number;
  readonly hasPreview: boolean;
  readonly previewWidth: number;
  readonly hasExtension: boolean;
  readonly extensionWidth: number;
}): { readonly availableLabelWidth: number; readonly labelWidth: number } {
  const stopW = input.hasWaitingStop
    ? input.waitingStopWidth > 0
      ? input.waitingStopWidth
      : 78
    : 0;
  const actionsW = input.hasActions ? (input.actionWidth > 0 ? input.actionWidth : 74) : 0;
  const queueW = input.hasQueue ? (input.queueWidth > 0 ? input.queueWidth : 94) : 0;
  const agentsW = input.hasAgents ? (input.agentsWidth > 0 ? input.agentsWidth : 68) : 0;
  const previewW = input.hasPreview ? (input.previewWidth > 0 ? input.previewWidth : 44) : 0;
  const extensionW = input.hasExtension
    ? input.extensionWidth > 0
      ? input.extensionWidth
      : 92
    : 0;

  const availableLabelWidth = Math.max(
    0,
    input.containerWidth - input.reservedWidth - stopW - actionsW - queueW - agentsW - previewW,
  );
  const labelWidth = Math.max(0, availableLabelWidth - extensionW);
  return { availableLabelWidth, labelWidth };
}

export function connectionFloatingStatus(
  input: {
    readonly connectionError: string | null;
    readonly connectionState: EnvironmentConnectionPhase;
    readonly environmentLabel: string | null;
    readonly onReconnect: () => void;
  },
  resolve: MessageResolver = mSource,
): FloatingWorkingStatus | null {
  const environmentLabel = input.environmentLabel ?? resolve(msg`Environment`);
  const unavailable = (label: string): FloatingWorkingStatus => ({
    kind: "connection",
    label,
    onPress: input.onReconnect,
  });

  switch (input.connectionState) {
    case "offline":
      return unavailable(resolve(msg`You are offline`));
    case "unsupported":
      return unavailable(resolve(msg`Client not supported`));
    case "error":
      return unavailable(
        input.connectionError
          ? resolve(
              msg`Failed to connect to ${{ environmentLabel }}: ${{ connectionError: input.connectionError }}`,
            )
          : resolve(msg`Failed to connect to ${{ environmentLabel }}`),
      );
    case "available":
      return unavailable(resolve(msg`${{ environmentLabel }} is not connected`));
    case "connecting":
    case "reconnecting":
    case "connected":
      return null;
  }
}
