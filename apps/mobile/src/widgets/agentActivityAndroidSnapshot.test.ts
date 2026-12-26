import {
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@expo/ui/jetpack-compose", () => ({
  Box: "Box",
  Button: "Button",
  Column: "Column",
  Image: "Image",
  Row: "Row",
  Spacer: "Spacer",
  Text: "Text",
  getMaterialColors: () => ({
    surface: "#111111",
    onSurface: "#ffffff",
    onSurfaceVariant: "#aaaaaa",
    surfaceVariant: "#222222",
    error: "#ff4444",
  }),
}));

vi.mock("@expo/ui/jetpack-compose/modifiers", () => {
  const mod =
    (name: string) =>
    (...args: unknown[]) => ({ name, args });
  return {
    background: mod("background"),
    cornerRadius: mod("cornerRadius"),
    fillMaxSize: mod("fillMaxSize"),
    fillMaxWidth: mod("fillMaxWidth"),
    height: mod("height"),
    padding: mod("padding"),
    paddingAll: mod("paddingAll"),
    size: mod("size"),
    width: mod("width"),
  };
});

vi.mock("expo-widgets", () => ({
  createWidget: (_name: string, layout: unknown) => layout,
}));

import {
  areAndroidAgentActivitySnapshotsEqual,
  buildAndroidAgentActivitySnapshot,
  MAX_ANDROID_AGENT_WIDGET_ROWS,
  resolveAndroidAgentRowsForDisplay,
  type AndroidAgentActivitySnapshot,
  type AndroidAgentThreadRow,
} from "./agentActivityAndroidSnapshot";
import { AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS } from "./agentActivityWidgetTimeline";
import { AgentActivityWidget } from "./AgentActivityWidget.android";

const NOW = Date.parse("2026-12-12T12:00:00.000Z");
const ENV_ID = EnvironmentId.make("env/1");
const PROJECT_ID = ProjectId.make("proj-1");

function makeThread(
  id: string,
  overrides: Partial<AndroidAgentThreadRow> = {},
): AndroidAgentThreadRow {
  return {
    id: ThreadId.make(id),
    projectId: PROJECT_ID,
    title: `Thread ${id}`,
    status: "running",
    activityRunStatus: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    latestRunCompletedAt: null,
    latestRunBackgroundWake: false,
    latestRunStopRequested: false,
    delegatedFrom: undefined,
    lineage: {
      rootThreadId: ThreadId.make(id),
      parentThreadId: null,
      relationshipToParent: null,
    },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
    settledOverride: null,
    updatedAt: DateTime.makeUnsafe(NOW - 2 * 60_000),
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

function collectGlanceColumnViolations(node: unknown, violations: number[] = []): number[] {
  if (!node || typeof node !== "object") return violations;
  if (Array.isArray(node)) {
    for (const item of node) collectGlanceColumnViolations(item, violations);
    return violations;
  }
  const el = node as { type?: unknown; props?: { children?: unknown } };
  const rawChildren = el.props?.children;
  const flatChildren = (Array.isArray(rawChildren) ? rawChildren : rawChildren ? [rawChildren] : [])
    .flat(Infinity)
    .filter((child) => child !== null && child !== undefined && child !== false);
  if ((el.type === "Column" || el.type === "Row") && flatChildren.length > 10) {
    violations.push(flatChildren.length);
  }
  for (const child of flatChildren) collectGlanceColumnViolations(child, violations);
  return violations;
}

describe("buildAndroidAgentActivitySnapshot", () => {
  it("sorts threads by priority (needs you -> failed -> working -> completed) and counts all matches", () => {
    const threads = [
      makeThread("done-recent", {
        status: "completed",
        latestRunCompletedAt: DateTime.makeUnsafe(NOW - 5 * 60_000),
        updatedAt: DateTime.makeUnsafe(NOW - 5 * 60_000),
      }),
      makeThread("working-older", {
        status: "running",
        updatedAt: DateTime.makeUnsafe(NOW - 10 * 60_000),
      }),
      makeThread("working-newer", {
        status: "starting",
        updatedAt: DateTime.makeUnsafe(NOW - 60_000),
      }),
      makeThread("failed-one", {
        status: "failed",
        latestRunCompletedAt: DateTime.makeUnsafe(NOW - 3 * 60_000),
        updatedAt: DateTime.makeUnsafe(NOW - 3 * 60_000),
      }),
      makeThread("needs-approval", {
        status: "running",
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("req-1"),
          kind: "command",
          createdAt: DateTime.makeUnsafe(NOW - 30_000),
        },
        updatedAt: DateTime.makeUnsafe(NOW - 30_000),
      }),
      makeThread("needs-input", {
        status: "waiting",
        pendingRuntimeRequest: {
          id: RuntimeRequestId.make("req-2"),
          kind: "user_input",
          createdAt: DateTime.makeUnsafe(NOW - 90_000),
        },
        updatedAt: DateTime.makeUnsafe(NOW - 90_000),
      }),
      // Excluded rows: old completion, archived, settled, subagent
      makeThread("done-stale", {
        status: "completed",
        latestRunCompletedAt: DateTime.makeUnsafe(NOW - 4 * 60 * 60_000),
        updatedAt: DateTime.makeUnsafe(NOW - 4 * 60 * 60_000),
      }),
      makeThread("archived-running", {
        status: "running",
        archivedAt: DateTime.makeUnsafe(NOW - 60_000),
      }),
      makeThread("settled-done", {
        status: "completed",
        settledOverride: "settled",
        latestRunCompletedAt: DateTime.makeUnsafe(NOW - 60_000),
      }),
      makeThread("subagent-child", {
        status: "running",
        lineage: {
          rootThreadId: ThreadId.make("working-newer"),
          parentThreadId: ThreadId.make("working-newer"),
          relationshipToParent: "subagent",
        },
      }),
    ];

    const snapshot = buildAndroidAgentActivitySnapshot({
      sources: [
        {
          environmentId: ENV_ID,
          threads,
          projects: [{ id: PROJECT_ID, title: "GlassCode" }],
        },
      ],
      now: NOW,
      appUrl: "glasscode://",
    });

    expect(snapshot.rows.map((row) => [row.threadId, row.phase])).toEqual([
      ["needs-approval", "waiting_for_approval"],
      ["needs-input", "waiting_for_input"],
      ["failed-one", "failed"],
      ["working-newer", "starting"],
      ["working-older", "running"],
      ["done-recent", "completed"],
    ]);
    expect(snapshot.counts).toEqual({ needsYou: 2, working: 2, failed: 1, done: 1 });
    expect(snapshot.totalRows).toBe(6);
    expect(snapshot.staleAt).toBe(NOW + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS);
    expect(snapshot.openUrls["*"]).toBe("glasscode://");
    // Segment encoding happens once (env/1 -> env%2F1).
    expect(snapshot.openUrls["row-0"]).toBe("glasscode://threads/env%2F1/needs-approval");
    expect(snapshot.rows[0]?.projectTitle).toBe("GlassCode");
    expect(snapshot.rows[0]?.relativeTime).toBe("just now");
    expect(snapshot.rows[1]?.relativeTime).toBe("1m ago");
  });

  it("caps stored rows at 7 while preserving totalRows, counts, and overflow text", () => {
    const threads = Array.from({ length: 10 }, (_, index) =>
      makeThread(`run-${index}`, {
        status: "running",
        updatedAt: DateTime.makeUnsafe(NOW - index * 60_000),
      }),
    );

    const snapshot = buildAndroidAgentActivitySnapshot({
      sources: [{ environmentId: ENV_ID, threads, projects: [{ id: PROJECT_ID, title: "Repo" }] }],
      now: NOW,
      appUrl: "glasscode://",
    });

    expect(snapshot.rows).toHaveLength(MAX_ANDROID_AGENT_WIDGET_ROWS);
    expect(snapshot.totalRows).toBe(10);
    expect(snapshot.counts.working).toBe(10);
    expect(snapshot.text.moreCount["3"]).toBe("+3 more");
  });

  it("omits staleAt for terminal-only snapshots and marks in-flight rows stale after 10 minutes", () => {
    const terminalOnly = buildAndroidAgentActivitySnapshot({
      sources: [
        {
          environmentId: ENV_ID,
          threads: [
            makeThread("done-1", {
              status: "completed",
              latestRunCompletedAt: DateTime.makeUnsafe(NOW - 60_000),
            }),
          ],
          projects: [{ id: PROJECT_ID, title: "Repo" }],
        },
      ],
      now: NOW,
      appUrl: "glasscode://",
    });
    expect(terminalOnly.staleAt).toBe(0);

    const mixed = buildAndroidAgentActivitySnapshot({
      sources: [
        {
          environmentId: ENV_ID,
          threads: [
            makeThread("run-1", { status: "running" }),
            makeThread("done-1", {
              status: "completed",
              latestRunCompletedAt: DateTime.makeUnsafe(NOW - 60_000),
            }),
          ],
          projects: [{ id: PROJECT_ID, title: "Repo" }],
        },
      ],
      now: NOW,
      appUrl: "glasscode://",
    });

    const staleRows = resolveAndroidAgentRowsForDisplay(
      mixed.rows,
      mixed.staleAt,
      NOW + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS,
      mixed.text.outOfDate,
    );
    expect(staleRows.map((row) => [row.threadId, row.phase, row.status])).toEqual([
      ["run-1", "stale", "Out of date"],
      ["done-1", "completed", "Done"],
    ]);
  });

  it("ignores publishedAt in snapshot equality when user-visible content is unchanged", () => {
    const source = {
      environmentId: ENV_ID,
      threads: [
        makeThread("run-1", {
          status: "running",
          updatedAt: DateTime.makeUnsafe(NOW - 2 * 60_000),
        }),
      ],
      projects: [{ id: PROJECT_ID, title: "Repo" }],
    };
    const first = buildAndroidAgentActivitySnapshot({
      sources: [source],
      now: NOW,
      appUrl: "glasscode://",
    });
    const second = buildAndroidAgentActivitySnapshot({
      sources: [source],
      now: NOW + 15_000,
      appUrl: "glasscode://",
    });
    expect(areAndroidAgentActivitySnapshotsEqual(first, second)).toBe(true);
  });
});

describe("AgentActivityWidget.android", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function makeFullSnapshot(count: number): AndroidAgentActivitySnapshot {
    const threads = Array.from({ length: count }, (_, index) =>
      makeThread(`t-${index}`, {
        status: index === 0 ? "running" : "completed",
        latestRunCompletedAt: index === 0 ? null : DateTime.makeUnsafe(NOW - (index + 1) * 60_000),
        updatedAt: DateTime.makeUnsafe(NOW - (index + 1) * 60_000),
      }),
    );
    return buildAndroidAgentActivitySnapshot({
      sources: [
        { environmentId: ENV_ID, threads, projects: [{ id: PROJECT_ID, title: "GlassCode" }] },
      ],
      now: NOW,
      appUrl: "glasscode://",
    });
  }

  it("renders responsive row counts across small, medium, and large sizes within Glance limits", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const snapshot = makeFullSnapshot(8);

    const small = AgentActivityWidget(snapshot, {
      colorScheme: "dark",
      width: 170,
      height: 140,
      configuration: undefined,
    });
    const medium = AgentActivityWidget(snapshot, {
      colorScheme: "dark",
      width: 320,
      height: 180,
      configuration: undefined,
    });
    const large = AgentActivityWidget(snapshot, {
      colorScheme: "dark",
      width: 320,
      height: 360,
      configuration: undefined,
    });

    expect(collectGlanceColumnViolations(small)).toEqual([]);
    expect(collectGlanceColumnViolations(medium)).toEqual([]);
    expect(collectGlanceColumnViolations(large)).toEqual([]);

    const smallJson = JSON.stringify(small);
    const mediumJson = JSON.stringify(medium);
    const largeJson = JSON.stringify(large);

    expect(smallJson).toContain("agent_activity_mark");
    expect(smallJson).toContain("row-0");
    expect(smallJson).not.toContain("row-3");
    expect(mediumJson).toContain("row-2");
    expect(mediumJson).not.toContain("row-4");
    expect(largeJson).toContain("row-6");
    expect(largeJson).toContain("+1 more");
  });

  it("renders empty state with open-app tap target and marks working rows out of date after 10 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const emptySnapshot = buildAndroidAgentActivitySnapshot({
      sources: [],
      now: NOW,
      appUrl: "glasscode://",
    });
    const emptyTree = JSON.stringify(
      AgentActivityWidget(emptySnapshot, {
        colorScheme: "light",
        width: 300,
        height: 180,
        configuration: undefined,
      }),
    );
    expect(emptyTree).toContain("No active agents");
    expect(emptyTree).toContain("Tap to open GlassCode");
    expect(emptyTree).toContain("open-app");

    const activeSnapshot = makeFullSnapshot(2);
    vi.setSystemTime(NOW + AGENT_ACTIVITY_WIDGET_STALE_AFTER_MS + 1_000);
    const staleTree = JSON.stringify(
      AgentActivityWidget(activeSnapshot, {
        colorScheme: "dark",
        width: 320,
        height: 180,
        configuration: undefined,
      }),
    );
    expect(staleTree).toContain("Out of date");
    expect(staleTree).toContain("Done");
  });
});
