import {
  NodeId,
  PlanId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type {
  ThreadFeedActivity,
  ThreadFeedEntry,
} from "@t3tools/client-runtime/work-log/thread-feed";
import {
  ACTIVITY_PILL_CAT_HEIGHT,
  ACTIVITY_PILL_CAT_WIDTH,
  classifyCommandWorkingPhase,
  computeActivityPillCatLayout,
  computeFloatingWorkingLabelBudget,
  deriveBackgroundWorkStartedAt,
  deriveFloatingWorkingPhase,
  estimateWorkingLabelWidth,
  findEarliestPendingOneShotTimer,
  floatingWorkingPhaseLabel,
  floatingWorkingStatusLabel,
  formatPendingTimerWaitingLabel,
  resolveFloatingWorkingStatus,
  type FloatingWorkingPhase,
} from "./floating-working-status";

const THREAD_ID = ThreadId.make("thread-1");
const RUN_1 = RunId.make("run-1");
const RUN_2 = RunId.make("run-2");
const NOW = DateTime.makeUnsafe("2026-12-17T00:00:00.000Z");

let nextId = 1;

function makeActivity(
  item: OrchestrationV2TurnItem,
  options?: {
    readonly lifecycleStatus?: ThreadFeedActivity["lifecycleStatus"];
    readonly workEntryOverrides?: Partial<ThreadFeedActivity["workEntry"]>;
  },
): ThreadFeedActivity {
  const id = `activity-${nextId++}`;
  const projectedItem: OrchestrationV2ProjectedTurnItem = {
    position: nextId,
    visibility: "local",
    sourceThreadId: THREAD_ID,
    sourceItemId: item.id,
    item,
  };
  const lifecycleStatus =
    options?.lifecycleStatus ??
    (item.status === "running" || item.status === "pending" || item.status === "waiting"
      ? "inProgress"
      : "completed");
  return {
    id,
    createdAt: "2026-12-17T00:00:00.000Z",
    runId: item.runId,
    attemptId: null,
    summary: item.title ?? item.type,
    detail: null,
    canExpand: false,
    fetchesDetail: false,
    getFullDetail: () => null,
    getCopyText: () => "",
    icon: "wrench",
    logo: null,
    toolLike: true,
    prominent: false,
    status: lifecycleStatus === "completed" ? "success" : "neutral",
    lifecycleStatus,
    workEntry: {
      id: item.id,
      createdAt: "2026-12-17T00:00:00.000Z",
      label: item.title ?? item.type,
      tone: item.type === "reasoning" ? "thinking" : "tool",
      itemType: item.type,
      toolLifecycleStatus: lifecycleStatus,
      structuredPayload: item,
      ...(item.type === "dynamic_tool"
        ? { toolTitle: item.toolName ?? undefined, toolData: { input: item.input } }
        : { toolData: item }),
      ...options?.workEntryOverrides,
    },
    projectedItem,
  };
}

function baseFields(runId: RunId, status: OrchestrationV2TurnItem["status"] = "running") {
  return {
    id: TurnItemId.make(`item-${nextId++}`),
    threadId: THREAD_ID,
    runId,
    nodeId: NodeId.make("node-1"),
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: nextId,
    status,
    title: null,
    startedAt: NOW,
    updatedAt: NOW,
    completedAt: status === "completed" ? NOW : null,
  };
}

function group(runId: RunId, activities: ReadonlyArray<ThreadFeedActivity>): ThreadFeedEntry {
  return {
    type: "activity-group",
    id: `group-${nextId++}`,
    createdAt: "2026-12-17T00:00:00.000Z",
    runId,
    activities,
  };
}

function dynamicToolItem(
  toolName: string,
  runId: RunId = RUN_2,
  status: OrchestrationV2TurnItem["status"] = "running",
  input: unknown = {},
): OrchestrationV2TurnItem {
  return {
    ...baseFields(runId, status),
    type: "dynamic_tool",
    toolName,
    input,
  };
}

describe("deriveFloatingWorkingPhase", () => {
  it("returns null when not working", () => {
    const feed = [
      group(RUN_2, [
        makeActivity({
          ...baseFields(RUN_2, "running"),
          type: "reasoning",
          text: "Analyzing",
          streaming: true,
        }),
      ]),
    ];
    expect(deriveFloatingWorkingPhase({ feed, activeRunId: RUN_2, isWorking: false })).toBeNull();
  });

  it("maps reasoning to thinking", () => {
    const feed = [
      group(RUN_2, [
        makeActivity({
          ...baseFields(RUN_2, "running"),
          type: "reasoning",
          text: "Considering edge cases",
          streaming: true,
        }),
      ]),
    ];
    expect(deriveFloatingWorkingPhase({ feed, activeRunId: RUN_2, isWorking: true })).toBe(
      "thinking",
    );
  });

  it("separates local search, web search, and file reading into distinct phases", () => {
    const localSearchItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      { ...baseFields(RUN_2), type: "file_search", pattern: "*.kt" },
      dynamicToolItem("Grep", RUN_2),
      dynamicToolItem("Glob", RUN_2),
      dynamicToolItem("mcp__docs__search", RUN_2),
    ];
    for (const item of localSearchItems) {
      expect(
        deriveFloatingWorkingPhase({
          feed: [group(RUN_2, [makeActivity(item)])],
          activeRunId: RUN_2,
          isWorking: true,
        }),
        `expected searching for ${item.type}`,
      ).toBe("searching");
    }

    const webSearchItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      { ...baseFields(RUN_2), type: "web_search", patterns: ["agsl android"] },
      dynamicToolItem("WebFetch", RUN_2),
      dynamicToolItem("default_api:search_web", RUN_2),
    ];
    for (const item of webSearchItems) {
      expect(
        deriveFloatingWorkingPhase({
          feed: [group(RUN_2, [makeActivity(item)])],
          activeRunId: RUN_2,
          isWorking: true,
        }),
        `expected web-searching for ${item.type}`,
      ).toBe("web-searching");
    }

    const readItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      dynamicToolItem("Read", RUN_2),
      dynamicToolItem("default_api:read_file", RUN_2),
      dynamicToolItem("view_file", RUN_2),
      dynamicToolItem("ls", RUN_2),
    ];
    for (const item of readItems) {
      expect(
        deriveFloatingWorkingPhase({
          feed: [group(RUN_2, [makeActivity(item)])],
          activeRunId: RUN_2,
          isWorking: true,
        }),
        `expected reading for ${item.type}`,
      ).toBe("reading");
    }
  });

  it("classifies shell commands into testing, building, git, using-device, or running-command", () => {
    expect(classifyCommandWorkingPhase("vp test run foo.test.ts")).toBe("testing");
    expect(classifyCommandWorkingPhase("pnpm run typecheck")).toBe("testing");
    expect(classifyCommandWorkingPhase("node scripts/check-changed.ts")).toBe("testing");
    expect(classifyCommandWorkingPhase("./gradlew assembleRelease")).toBe("building");
    expect(classifyCommandWorkingPhase("vite build")).toBe("building");
    expect(classifyCommandWorkingPhase("pnpm install")).toBe("building");
    expect(classifyCommandWorkingPhase('git commit -m "fix test"')).toBe("git");
    expect(classifyCommandWorkingPhase("gh run watch 12345")).toBe("git");
    expect(classifyCommandWorkingPhase("adb devices")).toBe("using-device");
    expect(classifyCommandWorkingPhase("node scripts/seed.mjs")).toBe("running-command");

    const commandItems: ReadonlyArray<readonly [OrchestrationV2TurnItem, FloatingWorkingPhase]> = [
      [{ ...baseFields(RUN_2), type: "command_execution", input: "vp test run" }, "testing"],
      [{ ...baseFields(RUN_2), type: "command_execution", input: "pnpm build" }, "building"],
      [{ ...baseFields(RUN_2), type: "command_execution", input: "git status" }, "git"],
      [{ ...baseFields(RUN_2), type: "command_execution", input: "adb logcat" }, "using-device"],
      [{ ...baseFields(RUN_2), type: "command_execution", input: "echo hello" }, "running-command"],
      [dynamicToolItem("Bash", RUN_2, "running", { command: "pytest tests/" }), "testing"],
      [dynamicToolItem("run_command", RUN_2), "running-command"],
      [dynamicToolItem("terminal", RUN_2), "running-command"],
    ];

    for (const [item, expected] of commandItems) {
      const phase = deriveFloatingWorkingPhase({
        feed: [group(RUN_2, [makeActivity(item)])],
        activeRunId: RUN_2,
        isWorking: true,
      });
      expect(phase, `expected ${expected} for ${item.type}`).toBe(expected);
    }
  });

  it("maps browser, device, git/PR, subagent, and compaction items to dedicated phases", () => {
    const cases: ReadonlyArray<readonly [OrchestrationV2TurnItem, FloatingWorkingPhase]> = [
      [dynamicToolItem("preview_open", RUN_2), "browsing"],
      [dynamicToolItem("html_preview", RUN_2), "browsing"],
      [dynamicToolItem("device_open", RUN_2), "using-device"],
      [dynamicToolItem("cua_repl", RUN_2), "using-device"],
      [dynamicToolItem("pull_request_create", RUN_2), "git"],
      [dynamicToolItem("ci_logs", RUN_2), "git"],
      [dynamicToolItem("delegate_task", RUN_2), "subagents"],
      [dynamicToolItem("invoke_subagent", RUN_2), "subagents"],
      [
        {
          ...baseFields(RUN_2),
          type: "subagent",
          subagentId: NodeId.make("sub-1"),
          origin: "app_owned",
          driver: ProviderDriverKind.make("claudeAgent"),
          providerInstanceId: ProviderInstanceId.make("claude"),
          childThreadId: null,
          prompt: "Inspect files",
          result: null,
        },
        "subagents",
      ],
      [
        {
          ...baseFields(RUN_2),
          type: "compaction",
          driver: ProviderDriverKind.make("claudeAgent"),
        },
        "compacting",
      ],
    ];

    for (const [item, expected] of cases) {
      expect(
        deriveFloatingWorkingPhase({
          feed: [group(RUN_2, [makeActivity(item)])],
          activeRunId: RUN_2,
          isWorking: true,
        }),
        `expected ${expected} for ${item.type}`,
      ).toBe(expected);
    }
  });

  it("maps file_change and edit/write/patch dynamic tools to editing", () => {
    const editItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      { ...baseFields(RUN_2), type: "file_change", fileName: "App.tsx" },
      dynamicToolItem("Edit", RUN_2),
      dynamicToolItem("Write", RUN_2),
      dynamicToolItem("apply_patch", RUN_2),
      dynamicToolItem("default_api:edit_file", RUN_2),
    ];

    for (const item of editItems) {
      const phase = deriveFloatingWorkingPhase({
        feed: [group(RUN_2, [makeActivity(item)])],
        activeRunId: RUN_2,
        isWorking: true,
      });
      expect(phase, `expected editing for ${item.type}`).toBe("editing");
    }
  });

  it("maps plan items, todo tools, and plan mode fallback to planning", () => {
    const planItems: ReadonlyArray<OrchestrationV2TurnItem> = [
      {
        ...baseFields(RUN_2),
        type: "proposed_plan",
        planId: PlanId.make("plan-1"),
        markdown: "# Plan",
        streaming: true,
      },
      {
        ...baseFields(RUN_2),
        type: "todo_list",
        planId: PlanId.make("plan-2"),
        steps: [],
      },
      dynamicToolItem("TodoWrite", RUN_2),
      dynamicToolItem("update_steps", RUN_2),
      dynamicToolItem("EnterPlanMode", RUN_2),
    ];

    for (const item of planItems) {
      const phase = deriveFloatingWorkingPhase({
        feed: [group(RUN_2, [makeActivity(item)])],
        activeRunId: RUN_2,
        isWorking: true,
      });
      expect(phase, `expected planning for ${item.type}`).toBe("planning");
    }

    // Plan mode fallback when no specific in-progress activity exists
    expect(
      deriveFloatingWorkingPhase({
        feed: [],
        activeRunId: RUN_2,
        isWorking: true,
        interactionMode: "plan",
      }),
    ).toBe("planning");

    // Active tool still takes precedence over plan mode fallback
    expect(
      deriveFloatingWorkingPhase({
        feed: [group(RUN_2, [makeActivity({ ...baseFields(RUN_2), type: "file_search" })])],
        activeRunId: RUN_2,
        isWorking: true,
        interactionMode: "plan",
      }),
    ).toBe("searching");
  });

  it("falls back to working for unknown tools, shows replying for streaming assistant text, holds the latest tool phase between calls, and shows thinking before active work begins", () => {
    expect(
      deriveFloatingWorkingPhase({
        feed: [group(RUN_2, [makeActivity(dynamicToolItem("custom_mcp_action", RUN_2))])],
        activeRunId: RUN_2,
        isWorking: true,
      }),
    ).toBe("working");

    // Between back-to-back tool calls before assistant text arrives, hold the latest tool's phase so the pill does not flicker.
    expect(
      deriveFloatingWorkingPhase({
        feed: [
          group(RUN_2, [
            makeActivity({
              ...baseFields(RUN_2, "completed"),
              type: "command_execution",
              input: "ls",
            }),
          ]),
        ],
        activeRunId: RUN_2,
        isWorking: true,
      }),
    ).toBe("running-command");

    // Once the assistant begins streaming its response after tools finish, switch to replying.
    expect(
      deriveFloatingWorkingPhase({
        feed: [
          group(RUN_2, [
            makeActivity({
              ...baseFields(RUN_2, "completed"),
              type: "command_execution",
              input: "ls",
            }),
          ]),
          {
            type: "message",
            id: "msg-reply",
            createdAt: "2026-12-17T00:00:05.000Z",
            runId: RUN_2,
            message: {
              id: "msg-reply",
              role: "assistant",
              text: "Here is what changed.",
              createdAt: "2026-12-17T00:00:05.000Z",
              runId: RUN_2,
              streaming: true,
            },
          } as unknown as ThreadFeedEntry,
        ],
        activeRunId: RUN_2,
        isWorking: true,
      }),
    ).toBe("replying");

    expect(
      deriveFloatingWorkingPhase({
        feed: [],
        activeRunId: RUN_2,
        isWorking: true,
      }),
    ).toBe("thinking");
  });

  it("picks the latest in-progress activity in the active run and ignores previous runs", () => {
    const feed: ThreadFeedEntry[] = [
      group(RUN_1, [
        makeActivity({
          ...baseFields(RUN_1, "running"),
          type: "command_execution",
          input: "stale command from earlier run",
        }),
      ]),
      group(RUN_2, [
        makeActivity({
          ...baseFields(RUN_2, "running"),
          type: "file_search",
          pattern: "*.ts",
        }),
        makeActivity({
          ...baseFields(RUN_2, "running"),
          type: "file_change",
          fileName: "foo.ts",
        }),
        makeActivity({
          ...baseFields(RUN_2, "completed"),
          type: "command_execution",
          input: "finished",
        }),
      ]),
    ];

    expect(deriveFloatingWorkingPhase({ feed, activeRunId: RUN_2, isWorking: true })).toBe(
      "editing",
    );

    // If active run has no in-progress item, do not leak RUN_1's stale running command.
    const onlyStalePrevRun: ThreadFeedEntry[] = [
      group(RUN_1, [
        makeActivity({
          ...baseFields(RUN_1, "running"),
          type: "command_execution",
          input: "stale",
        }),
      ]),
      group(RUN_2, [
        makeActivity({
          ...baseFields(RUN_2, "completed"),
          type: "file_search",
        }),
      ]),
    ];
    expect(
      deriveFloatingWorkingPhase({ feed: onlyStalePrevRun, activeRunId: RUN_2, isWorking: true }),
    ).toBe("searching");
  });

  it("supports synthetic thinking and live work-toggle rows", () => {
    expect(
      deriveFloatingWorkingPhase({
        feed: [
          {
            type: "thinking",
            id: "live-thinking",
            createdAt: "2026-12-17T00:00:00.000Z",
            runId: RUN_2,
          },
        ],
        activeRunId: RUN_2,
        isWorking: true,
      }),
    ).toBe("thinking");

    expect(
      deriveFloatingWorkingPhase({
        feed: [
          {
            type: "work-toggle",
            id: "live-toggle",
            createdAt: "2026-12-17T00:00:00.000Z",
            runId: RUN_2,
            groupId: "g1",
            hiddenCount: 2,
            expanded: false,
            summary: "Running command",
            summaryKind: "command",
            hasFailure: false,
            live: true,
            shimmer: true,
          },
        ],
        activeRunId: RUN_2,
        isWorking: true,
      }),
    ).toBe("running-command");
  });
});

describe("floatingWorkingPhaseLabel", () => {
  it("returns localized labels for every phase", () => {
    expect(floatingWorkingPhaseLabel("thinking")).toBe("Thinking…");
    expect(floatingWorkingPhaseLabel("searching")).toBe("Searching…");
    expect(floatingWorkingPhaseLabel("web-searching")).toBe("Searching web…");
    expect(floatingWorkingPhaseLabel("reading")).toBe("Reading files…");
    expect(floatingWorkingPhaseLabel("planning")).toBe("Planning…");
    expect(floatingWorkingPhaseLabel("editing")).toBe("Editing files…");
    expect(floatingWorkingPhaseLabel("running-command")).toBe("Running command…");
    expect(floatingWorkingPhaseLabel("testing")).toBe("Running tests…");
    expect(floatingWorkingPhaseLabel("building")).toBe("Building…");
    expect(floatingWorkingPhaseLabel("git")).toBe("Syncing Git…");
    expect(floatingWorkingPhaseLabel("browsing")).toBe("Using browser…");
    expect(floatingWorkingPhaseLabel("using-device")).toBe("Using device…");
    expect(floatingWorkingPhaseLabel("subagents")).toBe("Running agents…");
    expect(floatingWorkingPhaseLabel("compacting")).toBe("Compacting…");
    expect(floatingWorkingPhaseLabel("replying")).toBe("Replying…");
    expect(floatingWorkingPhaseLabel("working")).toBe("Working…");
  });
});

describe("computeActivityPillCatLayout", () => {
  it("perches near the right end of a standalone pill without overhanging", () => {
    expect(
      computeActivityPillCatLayout({
        pillHeight: 44,
        statusWidth: 120,
        hasTrailingSegments: false,
      }),
    ).toEqual({ bottom: 42, right: 12 });
  });

  it("stays anchored over the status segment when trailing segments are present", () => {
    const layout = computeActivityPillCatLayout({
      pillHeight: 44,
      statusWidth: 120,
      hasTrailingSegments: true,
    });
    expect(layout.bottom).toBe(42);
    expect(layout.right).toBeUndefined();
    expect(layout.left).toBe(120 - ACTIVITY_PILL_CAT_WIDTH - 12);
    expect(ACTIVITY_PILL_CAT_HEIGHT).toBeGreaterThanOrEqual(18);
    expect(ACTIVITY_PILL_CAT_HEIGHT).toBeLessThanOrEqual(22);
  });

  it("clamps left inset for narrow status segments", () => {
    const layout = computeActivityPillCatLayout({
      pillHeight: 44,
      statusWidth: 30,
      hasTrailingSegments: true,
    });
    expect(layout.left).toBe(12);
  });
});

describe("estimateWorkingLabelWidth", () => {
  it("estimates wider widths for longer labels and respects maxWidth clamping", () => {
    const narrow = estimateWorkingLabelWidth("考え中…", 360);
    const wide = estimateWorkingLabelWidth("ファイル読み込み中…", 360);
    expect(wide).toBeGreaterThan(narrow + 50);
    expect(estimateWorkingLabelWidth("ファイル読み込み中…", 110)).toBe(110);
  });
});

describe("waiting status helpers and priority", () => {
  it("maps blockedOnThreadWait during an active run to subagents phase and Waiting on subagent… label", () => {
    const phase = deriveFloatingWorkingPhase({
      feed: [],
      activeRunId: RUN_2,
      isWorking: true,
      blockedOnThreadWait: true,
    });
    expect(phase).toBe("subagents");
    expect(floatingWorkingStatusLabel(phase!, { blockedOnThreadWait: true })).toBe(
      "Waiting on subagent…",
    );
    expect(floatingWorkingStatusLabel(phase!, { blockedOnThreadWait: false })).toBe(
      "Running agents…",
    );
  });

  it("finds the earliest pending one-shot continue timer and ignores recurring or disabled schedules", () => {
    const makeTask = (overrides: Partial<ScheduledTask>): ScheduledTask => ({
      id: ScheduledTaskId.make("t-1"),
      title: "Check CI",
      prompt: "Check CI",
      enabled: true,
      schedule: { type: "once", runAt: "2026-12-17T00:15:00.000Z" },
      projectId: ProjectId.make("p-1"),
      threadId: THREAD_ID,
      threadMode: "continue",
      sendMode: "queue",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
      runtimeMode: "full-access",
      interactionMode: "default",
      createdBy: "agent",
      creationSource: "mcp",
      createdAt: "2026-12-17T00:00:00.000Z",
      updatedAt: "2026-12-17T00:00:00.000Z",
      nextRunAt: "2026-12-17T00:15:00.000Z",
      lastRunAt: null,
      lastRunStatus: "never",
      lastRunError: null,
      runCount: 0,
      ...overrides,
    });

    const earliest = makeTask({
      id: ScheduledTaskId.make("t-early"),
      nextRunAt: "2026-12-17T00:08:00.000Z",
    });
    const result = findEarliestPendingOneShotTimer(
      [
        makeTask({
          id: ScheduledTaskId.make("t-recurring"),
          schedule: { type: "interval", everyMs: 60_000 },
          nextRunAt: "2026-12-17T00:01:00.000Z",
        }),
        makeTask({
          id: ScheduledTaskId.make("t-disabled"),
          enabled: false,
          nextRunAt: "2026-12-17T00:02:00.000Z",
        }),
        makeTask({
          id: ScheduledTaskId.make("t-late"),
          nextRunAt: "2026-12-17T00:20:00.000Z",
        }),
        earliest,
      ],
      THREAD_ID,
    );
    expect(result?.id).toBe(earliest.id);

    const nowMs = Date.parse("2026-12-17T00:00:00.000Z");
    expect(formatPendingTimerWaitingLabel(earliest, nowMs)).toBe("Waiting for timer · in 8m");
    expect(formatPendingTimerWaitingLabel({ nextRunAt: "2026-12-17T00:00:30.000Z" }, nowMs)).toBe(
      "Waiting for timer · <1m",
    );
    expect(formatPendingTimerWaitingLabel({ nextRunAt: "2026-12-16T23:59:00.000Z" }, nowMs)).toBe(
      "Waiting for timer",
    );
  });

  it("derives the earliest startedAt among matching background turn items", () => {
    const earlier = DateTime.makeUnsafe("2026-12-17T00:01:00.000Z");
    const later = DateTime.makeUnsafe("2026-12-17T00:05:00.000Z");
    const subItem: OrchestrationV2TurnItem = {
      ...baseFields(RUN_2, "running"),
      startedAt: earlier,
      type: "subagent",
      subagentId: NodeId.make("sub-early"),
      origin: "app_owned",
      driver: ProviderDriverKind.make("claudeAgent"),
      providerInstanceId: ProviderInstanceId.make("claude"),
      childThreadId: null,
      prompt: "Audit",
      result: null,
    };
    const cmdItem: OrchestrationV2TurnItem = {
      ...baseFields(RUN_2, "running"),
      startedAt: later,
      nativeItemRef: {
        driver: ProviderDriverKind.make("claudeAgent"),
        nativeId: "cmd-late",
        strength: "strong",
      },
      type: "command_execution",
      input: "vp test",
    };

    const startedAt = deriveBackgroundWorkStartedAt(
      [
        { taskId: "cmd-late", kind: "command", awaited: true },
        { taskId: "sub-early", kind: "subagent" },
      ],
      { feed: [group(RUN_2, [makeActivity(cmdItem), makeActivity(subItem)])] },
    );
    expect(startedAt).toBe(earlier.epochMilliseconds);

    // Collapsed work-toggle entries supply startedAt when matching activity-groups are hidden.
    const collapsedAt = "2026-12-17T00:02:30.000Z";
    const collapsedOtherRunAt = "2026-12-17T00:00:30.000Z";
    const workToggleFeed: ReadonlyArray<ThreadFeedEntry> = [
      {
        type: "work-toggle",
        id: "toggle-old",
        createdAt: collapsedOtherRunAt,
        runId: RUN_1,
        groupId: "g-old",
        hiddenCount: 2,
        expanded: false,
        summary: "Ran commands",
        summaryKind: "command",
        hasFailure: false,
        live: false,
        shimmer: false,
      },
      {
        type: "work-toggle",
        id: "toggle-active",
        createdAt: collapsedAt,
        runId: RUN_2,
        groupId: "g-active",
        hiddenCount: 3,
        expanded: false,
        summary: "Running command",
        summaryKind: "command",
        hasFailure: false,
        live: true,
        shimmer: true,
      },
    ];

    expect(
      deriveBackgroundWorkStartedAt(
        [{ taskId: "cmd-collapsed", kind: "command", awaited: true, runId: RUN_2 }],
        { feed: workToggleFeed },
      ),
    ).toBe(Date.parse(collapsedAt));

    // When task.runId is absent, fall back to collapsed live work-toggle entries.
    expect(
      deriveBackgroundWorkStartedAt([{ taskId: "cmd-collapsed", kind: "command", awaited: true }], {
        feed: workToggleFeed,
      }),
    ).toBe(Date.parse(collapsedAt));
  });

  it("resolves FloatingWorkingStatus in strict priority order", () => {
    const base = {
      connection: null,
      stop: null,
      hasPendingApprovalOrInput: false,
      preparing: null,
      creationFailed: false,
      childInput: null,
      urgentWaiting: null,
      working: null,
      waiting: null,
      goal: null,
      extension: null,
    };
    const urgent = {
      kind: "waiting" as const,
      label: "Waiting on you · Unlock phone",
      startedAt: null,
      urgent: true,
      canStop: true,
    };
    const working = {
      kind: "working" as const,
      phase: "thinking" as const,
      label: "Thinking…",
    };
    const waiting = {
      kind: "waiting" as const,
      label: "Waiting on 2 subagents",
      startedAt: null,
      canStop: true,
    };
    const goal = {
      kind: "goal" as const,
      label: "Goal",
      usage: null,
      objective: "Ship",
      accessibilityLabel: "Goal",
      onPress: () => {},
      actions: [],
    };
    const childInput = {
      kind: "child-input" as const,
      label: "Subagent waiting",
      accessibilityLabel: "Subagent waiting",
      onPress: () => {},
    };

    // Urgent waiting beats working; working beats non-urgent waiting; waiting beats goal.
    expect(resolveFloatingWorkingStatus({ ...base, urgentWaiting: urgent, working, goal })).toBe(
      urgent,
    );
    expect(resolveFloatingWorkingStatus({ ...base, working, waiting, goal })).toBe(working);
    expect(resolveFloatingWorkingStatus({ ...base, waiting, goal })).toBe(waiting);
    expect(resolveFloatingWorkingStatus({ ...base, childInput, urgentWaiting: urgent })).toBe(
      childInput,
    );
    expect(
      resolveFloatingWorkingStatus({
        ...base,
        hasPendingApprovalOrInput: true,
        urgentWaiting: urgent,
      }),
    ).toBeNull();
  });

  it("reserves fallback widths for active trailing chips before native onLayout settles", () => {
    const unmeasured = computeFloatingWorkingLabelBudget({
      containerWidth: 390,
      reservedWidth: 80,
      hasWaitingStop: true,
      waitingStopWidth: 0,
      hasActions: false,
      actionWidth: 0,
      hasQueue: false,
      queueWidth: 0,
      hasAgents: true,
      agentsWidth: 0,
      hasPreview: false,
      previewWidth: 0,
      hasExtension: false,
      extensionWidth: 0,
    });
    const measured = computeFloatingWorkingLabelBudget({
      containerWidth: 390,
      reservedWidth: 80,
      hasWaitingStop: true,
      waitingStopWidth: 76,
      hasActions: false,
      actionWidth: 0,
      hasQueue: false,
      queueWidth: 0,
      hasAgents: true,
      agentsWidth: 66,
      hasPreview: false,
      previewWidth: 0,
      hasExtension: false,
      extensionWidth: 0,
    });
    expect(unmeasured.labelWidth).toBe(164);
    expect(Math.abs(unmeasured.labelWidth - measured.labelWidth)).toBeLessThanOrEqual(6);
  });
});
