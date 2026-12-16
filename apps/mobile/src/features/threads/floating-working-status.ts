import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import {
  toolGroupAction,
  type ToolGroupSummaryKind,
  type WorkLogPresentationEntry,
} from "@t3tools/client-runtime/work-log/presentation";
import type { OrchestrationV2TurnItem, ProviderInteractionMode, RunId } from "@t3tools/contracts";
import { classifyToolActivity } from "@t3tools/shared/toolActivity";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import type { ThreadFeedActivity, ThreadFeedEntry } from "../../lib/threadActivity";

export type FloatingWorkingPhase =
  | "thinking"
  | "searching"
  | "running-command"
  | "editing"
  | "planning"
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
      readonly accessibilityLabel: string;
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

const SEARCHING_TOOL_TOKENS = new Set([
  "websearch",
  "searchweb",
  "webfetch",
  "fetch",
  "fetchurl",
  "readurl",
  "readurlcontent",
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
  "toolsearch",
  "imageview",
  "readterminal",
]);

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

function phaseFromSummaryKind(kind: ToolGroupSummaryKind): FloatingWorkingPhase {
  switch (kind) {
    case "reasoning":
      return "thinking";
    case "search":
    case "file-search":
    case "code-search":
    case "read":
      return "searching";
    case "command":
      return "running-command";
    case "edit":
      return "editing";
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
  if (itemType === "proposed_plan" || itemType === "todo_list") return "planning";
  if (itemType === "command_execution") return "running-command";
  if (itemType === "file_change") return "editing";
  if (itemType === "file_search" || itemType === "web_search") return "searching";

  const data = asRecord(workEntry.toolData);
  const rawToolName =
    item?.type === "dynamic_tool"
      ? item.toolName
      : typeof data?.toolName === "string"
        ? data.toolName
        : (workEntry.toolTitle ?? workEntry.label);
  const token = normalizeToolLeafToken(rawToolName);

  // Check planning/todo tools before generic write/edit classification so `TodoWrite` maps to planning.
  if (token !== null && PLANNING_TOOL_TOKENS.has(token)) {
    return "planning";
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
  if (classified === "command") return "running-command";
  if (classified === "file_change") return "editing";
  if (classified === "search" || classified === "read") return "searching";

  if (token !== null) {
    if (COMMAND_TOOL_TOKENS.has(token)) return "running-command";
    if (EDITING_TOOL_TOKENS.has(token)) return "editing";
    if (SEARCHING_TOOL_TOKENS.has(token)) return "searching";
  }

  const groupAction = toolGroupAction(workEntry);
  if (groupAction === "command") return "running-command";
  if (groupAction === "edit") return "editing";
  if (
    groupAction === "search" ||
    groupAction === "file-search" ||
    groupAction === "code-search" ||
    groupAction === "read"
  ) {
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
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly activeRunId: RunId | null;
  readonly isWorking: boolean;
  readonly interactionMode?: ProviderInteractionMode | null;
}

export function deriveFloatingWorkingPhase(
  input: DeriveFloatingWorkingPhaseInput,
): FloatingWorkingPhase | null {
  if (!input.isWorking) {
    return null;
  }

  const activeRunId = input.activeRunId;
  let sawActiveRunWork = false;
  let latestCompletedPhase: FloatingWorkingPhase | null = null;
  let sawAssistantMessageAfterActivity = false;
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
      sawAssistantMessageAfterActivity = true;
    }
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
  resolve: MessageResolver = m,
): string {
  switch (phase) {
    case "thinking":
      return resolve(msg("Thinking…"));
    case "searching":
      return resolve(msg("Searching…", { $context: "agent activity status pill" }));
    case "running-command":
      return resolve(msg("Running command…"));
    case "editing":
      return resolve(msg("Editing files…"));
    case "planning":
      return resolve(msg("Planning…"));
    case "working":
      return resolve(msg("Working…", { $context: "agent activity status pill" }));
  }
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
  resolve: MessageResolver = m,
): string | null {
  if (input.connectionState === "reconnecting" && input.connectionAwaitingApproval) {
    return resolve(msg("Awaiting device approval"));
  }
  if (input.connectionState !== "connecting" && input.connectionState !== "reconnecting") {
    return null;
  }
  return input.connectionError === null
    ? resolve(msg("Reconnecting…"))
    : resolve(msg("Retrying connection…"));
}

export function connectionFloatingStatus(
  input: {
    readonly connectionError: string | null;
    readonly connectionState: EnvironmentConnectionPhase;
    readonly environmentLabel: string | null;
    readonly onReconnect: () => void;
  },
  resolve: MessageResolver = m,
): FloatingWorkingStatus | null {
  const environmentLabel = input.environmentLabel ?? resolve(msg("Environment"));
  const unavailable = (label: string): FloatingWorkingStatus => ({
    kind: "connection",
    label,
    onPress: input.onReconnect,
  });

  switch (input.connectionState) {
    case "offline":
      return unavailable(resolve(msg("You are offline")));
    case "unsupported":
      return unavailable(resolve(msg("Client not supported")));
    case "error":
      return unavailable(
        input.connectionError
          ? resolve(
              msg("Failed to connect to {environmentLabel}: {connectionError}", {
                environmentLabel,
                connectionError: input.connectionError,
              }),
            )
          : resolve(msg("Failed to connect to {environmentLabel}", { environmentLabel })),
      );
    case "available":
      return unavailable(resolve(msg("{environmentLabel} is not connected", { environmentLabel })));
    case "connecting":
    case "reconnecting":
    case "connected":
      return null;
  }
}
