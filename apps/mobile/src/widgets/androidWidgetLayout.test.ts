import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_AGENT_WIDGET_CONTENT_CONFIG,
  DEFAULT_USAGE_WIDGET_CONTENT_CONFIG,
} from "./androidWidgetConfig";
import {
  classifyWidgetSize,
  computeWidgetLayoutMetrics,
  estimateWidgetGridCells,
  formatUsagePercentValue,
  isRelativeResetDuration,
  selectAgentWidgetRows,
  selectUsageWidgetProviders,
  WIDGET_PREVIEW_SIZE_PRESETS,
} from "./androidWidgetLayout";
import type { AndroidAgentActivityRow } from "./agentActivityAndroidSnapshot";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

describe("androidWidgetLayout", () => {
  it.each([
    [64, 64, "micro"],
    [150, 72, "stripCompact"],
    [320, 78, "stripWide"],
    [158, 162, "compactSquare"],
    [240, 162, "medium"],
    [320, 162, "medium"],
    [320, 252, "expanded"],
    [320, 342, "expanded"],
  ] as const)("classifies %ix%i dp into %s", (widthDp, heightDp, expected) => {
    expect(classifyWidgetSize(widthDp, heightDp)).toBe(expected);
  });

  it("estimates grid cell labels accurately for both One UI and stock Android launchers", () => {
    expect(WIDGET_PREVIEW_SIZE_PRESETS.map((preset) => preset.id)).toContain("1x1");
    expect(WIDGET_PREVIEW_SIZE_PRESETS.map((preset) => preset.id)).toContain("4x4");
    // One UI grid presets
    expect(estimateWidgetGridCells(74, 78).label).toBe("1×1");
    expect(estimateWidgetGridCells(158, 162).label).toBe("2×2");
    expect(estimateWidgetGridCells(240, 162).label).toBe("3×2");
    expect(estimateWidgetGridCells(320, 162).label).toBe("4×2");
    expect(estimateWidgetGridCells(320, 252).label).toBe("4×3");
    expect(estimateWidgetGridCells(320, 342).label).toBe("4×4");
    expect(estimateWidgetGridCells(320, 162, { widthDp: 360, heightDp: 780 }).label).toBe("4×2");
    expect(estimateWidgetGridCells(320, 342, { widthDp: 360, heightDp: 780 }).label).toBe("4×4");

    // Stock Android / Pixel Launcher dimensions (360×224 dp is 4×2, never 5×3)
    expect(estimateWidgetGridCells(82, 104).label).toBe("1×1");
    expect(estimateWidgetGridCells(172, 224).label).toBe("2×2");
    expect(estimateWidgetGridCells(266, 224).label).toBe("3×2");
    expect(estimateWidgetGridCells(360, 224).label).toBe("4×2");
    expect(estimateWidgetGridCells(360, 340).label).toBe("4×3");
    expect(estimateWidgetGridCells(360, 456).label).toBe("4×4");
    expect(estimateWidgetGridCells(360, 224, { widthDp: 412, heightDp: 915 }).label).toBe("4×2");
    expect(estimateWidgetGridCells(172, 224, { widthDp: 412, heightDp: 915 }).label).toBe("2×2");
    expect(estimateWidgetGridCells(360, 456, { widthDp: 412, heightDp: 915 }).label).toBe("4×4");
  });

  it("fits agent rows strictly inside widget height without overlapping the footer across font scales", () => {
    const pixel4x2 = computeWidgetLayoutMetrics({
      widthDp: 360,
      heightDp: 224,
      density: "regular",
      showHeader: true,
      requestedMaxRows: 6,
      fontScale: 1,
    });
    expect(pixel4x2.maxAgentRows).toBeLessThanOrEqual(3);

    const largeFont4x2 = computeWidgetLayoutMetrics({
      widthDp: 360,
      heightDp: 224,
      density: "regular",
      showHeader: true,
      requestedMaxRows: 6,
      fontScale: 1.25,
    });
    expect(largeFont4x2.maxAgentRows).toBeLessThanOrEqual(pixel4x2.maxAgentRows);
  });

  it("tightens padding and row counts for compact density and micro/strip buckets", () => {
    const micro = computeWidgetLayoutMetrics({
      widthDp: 70,
      heightDp: 70,
      density: "regular",
      showHeader: true,
    });
    expect(micro.showHeaderAllowed).toBe(false);
    expect(micro.maxAgentRows).toBe(1);
    expect(micro.maxUsageProviders).toBe(1);

    const regularMed = computeWidgetLayoutMetrics({
      widthDp: 320,
      heightDp: 162,
      density: "regular",
      showHeader: true,
      requestedMaxRows: 6,
    });
    const compactMed = computeWidgetLayoutMetrics({
      widthDp: 320,
      heightDp: 162,
      density: "compact",
      showHeader: true,
      requestedMaxRows: 6,
    });
    expect(compactMed.paddingDp).toBeLessThan(regularMed.paddingDp);
    expect(compactMed.maxAgentRows).toBeGreaterThanOrEqual(regularMed.maxAgentRows);
    expect(regularMed.twoColumnUsage).toBe(true);
  });

  it("filters and sorts agent rows by environment, project, state, and sort order", () => {
    const rows: AndroidAgentActivityRow[] = [
      {
        id: "r1",
        environmentId: "env-a",
        threadId: "t1",
        projectKey: "env-a:p1",
        projectTitle: "Zeta",
        threadTitle: "Done work",
        phase: "completed",
        status: "Done",
        updatedAtMs: 3_000,
        relativeTime: "1m ago",
        deepLink: "",
      },
      {
        id: "r2",
        environmentId: "env-a",
        threadId: "t2",
        projectKey: "env-a:p2",
        projectTitle: "Alpha",
        threadTitle: "Needs approval",
        phase: "waiting_for_approval",
        status: "Needs approval",
        updatedAtMs: 1_000,
        relativeTime: "5m ago",
        deepLink: "",
      },
      {
        id: "r3",
        environmentId: "env-b",
        threadId: "t3",
        projectKey: "env-b:p3",
        projectTitle: "Beta",
        threadTitle: "Working fast",
        phase: "running",
        status: "Working",
        updatedAtMs: 5_000,
        relativeTime: "just now",
        deepLink: "",
      },
    ];

    expect(
      selectAgentWidgetRows(rows, {
        ...DEFAULT_AGENT_WIDGET_CONTENT_CONFIG,
        sortOrder: "priority",
      }).map((r) => r.id),
    ).toEqual(["r2", "r3", "r1"]);

    expect(
      selectAgentWidgetRows(rows, {
        ...DEFAULT_AGENT_WIDGET_CONTENT_CONFIG,
        sortOrder: "recent",
      }).map((r) => r.id),
    ).toEqual(["r3", "r1", "r2"]);

    expect(
      selectAgentWidgetRows(rows, {
        ...DEFAULT_AGENT_WIDGET_CONTENT_CONFIG,
        sortOrder: "project",
      }).map((r) => r.id),
    ).toEqual(["r2", "r3", "r1"]);

    expect(
      selectAgentWidgetRows(rows, {
        ...DEFAULT_AGENT_WIDGET_CONTENT_CONFIG,
        environmentIds: ["env-a"],
        states: { ...DEFAULT_AGENT_WIDGET_CONTENT_CONFIG.states, done: false },
      }).map((r) => r.id),
    ).toEqual(["r2"]);
  });

  it("filters usage providers and windows and formats remaining vs used percent", () => {
    const providers: SubscriptionUsageSnapshot["providers"] = [
      {
        driver: "claudeAgent",
        name: "Claude",
        detail: "",
        expiresAt: 0,
        totalWindows: 2,
        windows: [
          { kind: "session", label: "Session", remaining: 70, reset: "2h" },
          { kind: "weekly", label: "Weekly", remaining: 40, reset: "3d" },
        ],
      },
      {
        driver: "antigravity",
        name: "Antigravity",
        detail: "",
        expiresAt: 0,
        totalWindows: 1,
        windows: [{ kind: "session", label: "Session", remaining: 85, reset: "4h" }],
      },
    ];

    const onlyAntigravity = selectUsageWidgetProviders(providers, {
      ...DEFAULT_USAGE_WIDGET_CONTENT_CONFIG,
      providerIds: ["antigravity"],
      limitKinds: "session",
    });
    expect(onlyAntigravity).toHaveLength(1);
    expect(onlyAntigravity[0]?.driver).toBe("antigravity");

    const weeklyOnly = selectUsageWidgetProviders(providers, {
      ...DEFAULT_USAGE_WIDGET_CONTENT_CONFIG,
      limitKinds: "weekly",
    });
    expect(weeklyOnly[0]?.windows.map((w) => w.kind)).toEqual(["weekly"]);
    expect(weeklyOnly[1]?.windows).toEqual([]);

    expect(formatUsagePercentValue(74, "remaining")).toBe(74);
    expect(formatUsagePercentValue(74, "used")).toBe(26);
    expect(isRelativeResetDuration("4h 5m")).toBe(true);
    expect(isRelativeResetDuration("Next reset Dec 15, 3:59 PM")).toBe(false);
  });
});
