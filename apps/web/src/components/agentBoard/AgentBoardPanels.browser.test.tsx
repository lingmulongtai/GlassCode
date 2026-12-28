import type { BoardState } from "@t3tools/contracts/agentBoard";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { AgentBoardPlannerPanel } from "./AgentBoardPlannerPanel";
import { AgentBoardThreadPanel } from "./AgentBoardThreadPanel";
import {
  buildInitialBoardDraft,
  resolveDeadlineTimestamp,
  type BoardDraft,
  type PoolForecast,
  type ProviderResetOption,
} from "./agentBoard.logic";

const PROJECT_ID = ProjectId.make("project-glass");
const AGY_ID = ProviderInstanceId.make("antigravity");
const AGY_DRIVER = ProviderDriverKind.make("antigravity");
const NOW_MS = Date.parse("2026-12-28T05:00:00.000Z");

const entries: readonly ProviderInstanceEntry[] = [
  {
    instanceId: AGY_ID,
    driverKind: AGY_DRIVER,
    displayName: "Antigravity",
    enabled: true,
    installed: true,
    status: "ready",
    isDefault: true,
    isAvailable: true,
    models: [
      {
        slug: "gemini-4-neon",
        name: "Gemini Neon",
        isCustom: false,
        isDefault: true,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Effort",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "high", label: "High", isDefault: true },
                { id: "xhigh", label: "XHigh" },
              ],
              currentValue: "high",
            },
          ],
        },
      },
      {
        slug: "claude-opus-5",
        name: "Claude Opus",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Effort",
              type: "select",
              options: [
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
              ],
              currentValue: "medium",
            },
          ],
        },
      },
    ],
    snapshot: {
      driver: AGY_DRIVER,
      instanceId: AGY_ID,
      status: "ready",
      enabled: true,
      installed: true,
      version: null,
      auth: { status: "authenticated" },
      checkedAt: new Date(NOW_MS).toISOString(),
      models: [],
      slashCommands: [],
      skills: [],
    },
  },
];

function PlannerHarness({
  resetOptions,
  forecasts,
  onDeadlineChange,
}: {
  readonly resetOptions: readonly ProviderResetOption[];
  readonly forecasts: readonly PoolForecast[];
  readonly onDeadlineChange: (deadlineMs: number, autoAssign: boolean) => void;
}) {
  const [draft, setDraft] = useState<BoardDraft>(() =>
    buildInitialBoardDraft({
      projectId: PROJECT_ID,
      entries,
      defaultRoles: ["Implement changes", "Review architecture", "Verify regressions"],
    }),
  );
  const resolvedDeadlineMs = resolveDeadlineTimestamp({ draft, resetOptions, nowMs: NOW_MS });

  return (
    <AgentBoardPlannerPanel
      draft={draft}
      nowMs={NOW_MS}
      readOnly={false}
      resetOptions={resetOptions}
      resolvedDeadlineMs={resolvedDeadlineMs}
      forecasts={forecasts}
      trackRecords={new Map()}
      onPatchDraft={(patch) => {
        const next = { ...draft, ...patch };
        setDraft(next);
        onDeadlineChange(
          resolveDeadlineTimestamp({ draft: next, resetOptions, nowMs: NOW_MS }),
          next.autoAssign,
        );
      }}
    />
  );
}

it("drives rating, @mention interjection, thread jump, and pause/stop in AgentBoardThreadPanel", async () => {
  const onPause = vi.fn();
  const onStop = vi.fn();
  const onPost = vi.fn(async () => true);
  const onRate = vi.fn();
  const onOpenThread = vi.fn();
  const onInspectSeat = vi.fn();

  const board: BoardState = {
    id: "board-live",
    config: {
      projectId: PROJECT_ID,
      goal: "Audit Japanese IME draft restoration",
      seats: [
        {
          id: "kai",
          role: "Implement the fix",
          modelSelection: {
            instanceId: AGY_ID,
            model: "gemini-4-neon",
            options: [{ id: "reasoningEffort", value: "high" }],
          },
          writer: true,
          enabled: true,
        },
        {
          id: "mio",
          role: "Review UX and IME edge cases",
          modelSelection: {
            instanceId: AGY_ID,
            model: "claude-opus-5",
            options: [{ id: "reasoningEffort", value: "high" }],
          },
          writer: false,
          enabled: true,
        },
      ],
      budgets: [],
      deadline: NOW_MS + 3_600_000,
      maxTurns: 12,
      reservePercent: 20,
      autoAssign: true,
    },
    posts: [
      {
        id: "1",
        author: "kai",
        text: "Guarded stale draft restoration. @mio please verify IME composition.",
        at: NOW_MS - 30_000,
        threadId: ThreadId.make("thread-42"),
        modelSelection: {
          instanceId: AGY_ID,
          model: "gemini-4-neon",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
        role: "Implement the fix",
        tokens: 180_000,
        durationMs: 22_000,
      },
    ],
    status: "running",
    reason: "",
    queue: ["mio"],
    active: "mio",
    updatedAt: NOW_MS - 10_000,
  };

  await using screen = await render(
    <AgentBoardThreadPanel
      board={board}
      environmentLabel="Local Mac"
      projectName="GlassCode"
      entries={entries}
      nowMs={NOW_MS}
      canManage
      pending={false}
      onPause={onPause}
      onResume={vi.fn()}
      onStop={onStop}
      onPost={onPost}
      onRate={onRate}
      onInspectSeat={onInspectSeat}
      onOpenThread={onOpenThread}
      onOpenPlanner={vi.fn()}
    />,
  );

  await expect.element(screen.getByText("Audit Japanese IME draft restoration")).toBeVisible();
  await expect.element(screen.getByText("Antigravity · Gemini Neon · High")).toBeVisible();

  await screen.getByRole("button", { name: "Mark reply from @kai helpful" }).click();
  expect(onRate).toHaveBeenCalledWith("1", true);

  await screen.getByRole("button", { name: "Thread", exact: true }).click();
  expect(onOpenThread).toHaveBeenCalledWith(ThreadId.make("thread-42"));

  await screen.getByRole("button", { name: "Mention a seat" }).click();
  await screen.getByRole("button", { name: "@mio", exact: true }).click();
  await userEvent.type(
    screen.getByPlaceholder("Interject with guidance or @handle to route the next turn…"),
    "also check Android IME",
  );
  await screen.getByRole("button", { name: "Send", exact: true }).click();
  await vi.waitFor(() => expect(onPost).toHaveBeenCalledWith("@mio also check Android IME"));

  await screen.getByRole("button", { name: "Pause", exact: true }).click();
  expect(onPause).toHaveBeenCalledTimes(1);

  await screen.getByRole("button", { name: "Stop", exact: true }).click();
  expect(onStop).toHaveBeenCalledTimes(1);
});

it("selects provider reset timer and renders real pooled token forecasts in AgentBoardPlannerPanel", async () => {
  const onDeadlineChange = vi.fn();
  const resetAt = NOW_MS + 90 * 60_000;
  const resetOptions: readonly ProviderResetOption[] = [
    {
      key: "antigravity:gemini-five-hour",
      driver: AGY_DRIVER,
      poolId: "antigravity:gemini",
      poolLabel: "Antigravity · Gemini",
      windowId: "gemini-five-hour",
      windowLabel: "Gemini 5h",
      resetsAtMs: resetAt,
      remainingPercent: 75,
    },
  ];
  const forecasts: readonly PoolForecast[] = [
    {
      poolId: "antigravity:gemini",
      poolLabel: "Antigravity · Gemini",
      seatIds: ["nagi", "kai"],
      totalRemainingTokens: 3_200_000,
      allocatableTokens: 2_560_000,
      spentTokens: 0,
      projectedRoundTokens: 500_000,
      estimatedRoundsLeft: 5,
      overBudget: false,
      nextResetAtMs: resetAt,
      isManualOverride: false,
    },
  ];

  await using screen = await render(
    <PlannerHarness
      resetOptions={resetOptions}
      forecasts={forecasts}
      onDeadlineChange={onDeadlineChange}
    />,
  );

  await expect.element(screen.getByText("Real token forecasts by pool")).toBeVisible();
  await expect.element(screen.getByText(/3\.20M/)).toBeVisible();
  await expect.element(screen.getByText(/5 rounds fit/)).toBeVisible();

  await screen.getByRole("button", { name: "Until provider reset" }).click();
  expect(onDeadlineChange).toHaveBeenLastCalledWith(resetAt - 15 * 60_000, true);

  await screen.getByRole("switch", { name: "Automatic assignment" }).click();
  expect(onDeadlineChange).toHaveBeenLastCalledWith(resetAt - 15 * 60_000, false);
});
