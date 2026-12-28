import type { BoardConfig, BoardSeat, BoardState } from "@t3tools/contracts/agentBoard";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { LimitWindowTokenEstimate } from "@t3tools/shared/usageLimitEstimates";
import { poolWindowEstimateKey } from "@t3tools/shared/usageLimitEstimates";
import type { LimitAccount, LimitPool } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  applyBoardPresetToDraft,
  boardConfigToDraft,
  buildBoardConfigFromDraft,
  buildInitialBoardDraft,
  computePoolForecasts,
  computeSeatTrackRecord,
  detectActiveBoardPreset,
  extractProviderResetOptions,
  formatCountdownMs,
  formatSeatModelSummary,
  nextAvailableHandle,
  resolveDeadlineTimestamp,
  resolveSeatPool,
  sanitizeHandle,
  segmentPostMentions,
  validateBoardDraft,
} from "./agentBoard.logic";

const PROJECT_ID = ProjectId.make("project-1");
const AGY_INSTANCE = ProviderInstanceId.make("antigravity");
const CODEX_INSTANCE = ProviderInstanceId.make("codex");
const NOW_MS = Date.parse("2026-12-28T05:00:00.000Z");

const AGY_DRIVER = ProviderDriverKind.make("antigravity");
const CODEX_DRIVER = ProviderDriverKind.make("codex");

function makeProviderEntries(): readonly ProviderInstanceEntry[] {
  return [
    {
      instanceId: AGY_INSTANCE,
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
        instanceId: AGY_INSTANCE,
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
    {
      instanceId: CODEX_INSTANCE,
      driverKind: CODEX_DRIVER,
      displayName: "Codex",
      enabled: true,
      installed: true,
      status: "ready",
      isDefault: true,
      isAvailable: true,
      models: [
        {
          slug: "gpt-6.3-astra",
          name: "GPT-6.3-Astra",
          isCustom: false,
          isDefault: true,
          capabilities: null,
        },
      ],
      snapshot: {
        driver: CODEX_DRIVER,
        instanceId: CODEX_INSTANCE,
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
}

function makePools(): {
  readonly pools: readonly LimitPool[];
  readonly poolWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly accountWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
} {
  const agyAccount = {
    key: "agy-main",
    driver: "antigravity",
    limits: {
      checkedAt: new Date(NOW_MS).toISOString(),
      windows: [],
    },
    namedBy: { environmentId: "env-1", instanceId: AGY_INSTANCE },
  } as unknown as LimitAccount;

  const geminiReset = NOW_MS + 120 * 60_000;
  const thirdPartyReset = NOW_MS + 90 * 60_000;
  const geminiWindow = {
    id: "gemini-five-hour",
    kind: "session" as const,
    label: "Gemini 5h",
    usedPercent: 20,
    resetsAt: new Date(geminiReset).toISOString(),
  };
  const thirdPartyWindow = {
    id: "3p-five-hour",
    kind: "session" as const,
    label: "Claude / GPT 5h",
    usedPercent: 75,
    resetsAt: new Date(thirdPartyReset).toISOString(),
  };

  const pools: LimitPool[] = [
    {
      driver: AGY_DRIVER,
      accounts: [agyAccount],
      windows: [
        {
          id: geminiWindow.id,
          kind: "session",
          label: geminiWindow.label,
          members: [{ account: agyAccount, window: geminiWindow, refillPercent: 20 }],
          columns: [{ account: agyAccount, window: geminiWindow, refillPercent: 20 }],
          remainingPercent: 80,
          usedPercent: 20,
          pace: null,
          paceRemainingPercent: null,
          resets: [
            {
              member: { account: agyAccount, window: geminiWindow, refillPercent: 20 },
              at: geminiReset,
              restoresPercent: 20,
            },
          ],
        },
        {
          id: thirdPartyWindow.id,
          kind: "session",
          label: thirdPartyWindow.label,
          members: [{ account: agyAccount, window: thirdPartyWindow, refillPercent: 75 }],
          columns: [{ account: agyAccount, window: thirdPartyWindow, refillPercent: 75 }],
          remainingPercent: 25,
          usedPercent: 75,
          pace: null,
          paceRemainingPercent: null,
          resets: [
            {
              member: { account: agyAccount, window: thirdPartyWindow, refillPercent: 75 },
              at: thirdPartyReset,
              restoresPercent: 75,
            },
          ],
        },
      ],
    },
  ];

  const poolWindowEstimates = new Map<string, LimitWindowTokenEstimate>([
    [
      poolWindowEstimateKey("antigravity", geminiWindow.id, 1),
      {
        estimatedRemainingTokens: 4_000_000,
        estimatedTotalTokens: 5_000_000,
        windowUsedTokens: 1_000_000,
        windowNonCachedTokens: 200_000,
        windowOutputTokens: 50_000,
        estimatedRemainingCostUsd: null,
        estimatedTotalCostUsd: null,
        windowUsedCostUsd: null,
        source: "live",
      },
    ],
    [
      poolWindowEstimateKey("antigravity", thirdPartyWindow.id, 1),
      {
        estimatedRemainingTokens: 500_000,
        estimatedTotalTokens: 2_000_000,
        windowUsedTokens: 1_500_000,
        windowNonCachedTokens: 300_000,
        windowOutputTokens: 80_000,
        estimatedRemainingCostUsd: null,
        estimatedTotalCostUsd: null,
        windowUsedCostUsd: null,
        source: "live",
      },
    ],
  ]);

  return {
    pools,
    poolWindowEstimates,
    accountWindowEstimates: new Map(),
  };
}

describe("agentBoard.logic", () => {
  it("validates handles, writer uniqueness, minimum enabled seats, and future deadlines", () => {
    const entries = makeProviderEntries();
    const draft = buildInitialBoardDraft({
      projectId: PROJECT_ID,
      entries,
      defaultRoles: ["Implement changes", "Review architecture", "Verify regressions"],
    });

    const invalid = {
      ...draft,
      goal: "   ",
      seats: [
        { ...draft.seats[0]!, id: "user", writer: true, enabled: true },
        { ...draft.seats[1]!, id: "kai", writer: true, enabled: false },
        { ...draft.seats[2]!, id: "KAI", role: "  ", writer: false, enabled: false },
      ],
      deadlineMode: "duration" as const,
      maxTurns: 1,
      reservePercent: 95,
    };

    const codes = validateBoardDraft({
      draft: invalid,
      resolvedDeadlineMs: NOW_MS - 1_000,
      nowMs: NOW_MS,
    }).map((error) => error.code);

    expect(codes).toContain("goal_empty");
    expect(codes).toContain("handle_reserved");
    expect(codes).toContain("handle_duplicate");
    expect(codes).toContain("role_empty");
    expect(codes).toContain("enabled_minimum");
    expect(codes).toContain("writer_multiple");
    expect(codes).toContain("turns_range");
    expect(codes).toContain("reserve_range");
    expect(codes).toContain("deadline_past");

    expect(sanitizeHandle("@kai! 123_ok-seat")).toBe("kai123_ok-seat");
    expect(nextAvailableHandle(draft.seats)).toBe("ren");
  });

  it("separates same-provider multi-model pools, effort labels, and real track records", () => {
    const entries = makeProviderEntries();
    const { pools, poolWindowEstimates, accountWindowEstimates } = makePools();

    const geminiHighSeat: BoardSeat = {
      id: "kai",
      role: "Implement changes",
      modelSelection: {
        instanceId: AGY_INSTANCE,
        model: "gemini-4-neon",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      writer: true,
      enabled: true,
    };
    const geminiXHighSeat: BoardSeat = {
      id: "ren",
      role: "Regression testing",
      modelSelection: {
        instanceId: AGY_INSTANCE,
        model: "gemini-4-neon",
        options: [{ id: "reasoningEffort", value: "xhigh" }],
      },
      writer: false,
      enabled: true,
    };
    const claudeSeat: BoardSeat = {
      id: "mio",
      role: "UX review",
      modelSelection: {
        instanceId: AGY_INSTANCE,
        model: "claude-opus-5",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      writer: false,
      enabled: true,
    };

    expect(formatSeatModelSummary(geminiHighSeat.modelSelection, entries).fullLabel).toBe(
      "Antigravity · Gemini Neon · High",
    );
    expect(formatSeatModelSummary(geminiXHighSeat.modelSelection, entries).fullLabel).toBe(
      "Antigravity · Gemini Neon · XHigh",
    );
    expect(formatSeatModelSummary(claudeSeat.modelSelection, entries).fullLabel).toBe(
      "Antigravity · Claude Opus · High",
    );

    const geminiPool = resolveSeatPool({
      seat: geminiHighSeat,
      entries,
      pools,
      poolWindowEstimates,
      accountWindowEstimates,
      nowMs: NOW_MS,
    });
    const claudePool = resolveSeatPool({
      seat: claudeSeat,
      entries,
      pools,
      poolWindowEstimates,
      accountWindowEstimates,
      nowMs: NOW_MS,
    });

    expect(geminiPool.poolId).toBe("antigravity:gemini");
    expect(geminiPool.estimatedRemainingTokens).toBe(4_000_000);
    expect(claudePool.poolId).toBe("antigravity:3p");
    expect(claudePool.estimatedRemainingTokens).toBe(500_000);

    const pastBoard: BoardState = {
      id: "board-1",
      config: {
        projectId: PROJECT_ID,
        goal: "Past board",
        seats: [geminiHighSeat, geminiXHighSeat, claudeSeat],
        budgets: [],
        deadline: 0,
        maxTurns: 10,
        reservePercent: 20,
        autoAssign: true,
      },
      posts: [
        {
          id: "1",
          author: "kai",
          text: "Done",
          at: NOW_MS - 10_000,
          threadId: ThreadId.make("thread-1"),
          modelSelection: geminiHighSeat.modelSelection,
          role: geminiHighSeat.role,
          pool: "antigravity:gemini",
          tokens: 600_000,
          durationMs: 40_000,
          rating: true,
        },
        {
          id: "2",
          author: "kai",
          text: "Different effort",
          at: NOW_MS - 5_000,
          modelSelection: {
            instanceId: AGY_INSTANCE,
            model: "gemini-4-neon",
            options: [{ id: "reasoningEffort", value: "low" }],
          },
          role: geminiHighSeat.role,
          pool: "antigravity:gemini",
          tokens: 100_000,
          rating: false,
        },
      ],
      status: "done",
      reason: "",
      queue: [],
      active: null,
      updatedAt: NOW_MS - 5_000,
    };

    const record = computeSeatTrackRecord([pastBoard], PROJECT_ID, geminiHighSeat);
    expect(record).toEqual({
      hits: 1,
      ratings: 1,
      turns: 1,
      avgTokens: 600_000,
      avgDurationMs: 40_000,
      rate: 1,
    });

    const draft = {
      ...boardConfigToDraft(pastBoard.config, NOW_MS),
      budgetOverrides: {
        mio: { remainingTokens: 300_000, estimate: 400_000 },
      },
    };
    const seatPools = new Map([
      ["kai", geminiPool],
      ["ren", geminiPool],
      ["mio", claudePool],
    ]);
    const trackRecords = new Map([
      ["kai", record],
      ["ren", computeSeatTrackRecord([pastBoard], PROJECT_ID, geminiXHighSeat)],
      ["mio", computeSeatTrackRecord([pastBoard], PROJECT_ID, claudeSeat)],
    ]);

    const forecasts = computePoolForecasts({
      draft,
      activeBoard: pastBoard,
      seatPools,
      trackRecords,
    });
    const geminiForecast = forecasts.find((entry) => entry.poolId === "antigravity:gemini");
    const claudeForecast = forecasts.find((entry) => entry.poolId === "antigravity:3p");

    // 4,000,000 * 0.8 - 700,000 already spent on board = 2,500,000 allocatable
    expect(geminiForecast?.allocatableTokens).toBe(2_500_000);
    expect(geminiForecast?.projectedRoundTokens).toBe(850_000);
    expect(geminiForecast?.overBudget).toBe(false);

    // 300,000 * 0.8 = 240,000 allocatable < 400,000 estimate
    expect(claudeForecast?.allocatableTokens).toBe(240_000);
    expect(claudeForecast?.overBudget).toBe(true);
    expect(claudeForecast?.isManualOverride).toBe(true);

    const built: BoardConfig = buildBoardConfigFromDraft({
      draft,
      resolvedDeadlineMs: 0,
      seatPools,
      trackRecords,
    });
    expect(built.budgets).toHaveLength(3);
    expect(built.budgets.find((entry) => entry.seatId === "mio")).toEqual({
      seatId: "mio",
      pool: "antigravity:3p",
      remainingTokens: 300_000,
      estimate: 400_000,
    });
  });

  it("extracts upcoming provider reset timers and computes deadlines with handoff buffer", () => {
    const { pools } = makePools();
    const resets = extractProviderResetOptions(pools, NOW_MS);
    expect(resets.map((option) => option.windowId)).toEqual(["3p-five-hour", "gemini-five-hour"]);

    const draft = buildInitialBoardDraft({
      projectId: PROJECT_ID,
      entries: makeProviderEntries(),
      defaultRoles: ["Writer", "Review", "Test"],
    });
    const resetDeadline = resolveDeadlineTimestamp({
      draft: {
        ...draft,
        deadlineMode: "reset",
        deadlineResetKey: resets[0]!.key,
        handoffBufferMinutes: 15,
      },
      resetOptions: resets,
      nowMs: NOW_MS,
    });
    expect(resetDeadline).toBe(resets[0]!.resetsAtMs - 15 * 60_000);
    expect(
      resolveDeadlineTimestamp({
        draft: { ...draft, deadlineMode: "duration", fixedDeadlineMs: resetDeadline },
        resetOptions: resets,
        nowMs: NOW_MS + 60000,
      }),
    ).toBe(resetDeadline);

    expect(formatCountdownMs(3_725_000)).toBe("1h 02m");
    expect(formatCountdownMs(125_000)).toBe("2m 05s");
  });

  it("segments valid @mentions while ignoring unknown handles, code blocks, quotes, and email-like strings", () => {
    expect(
      segmentPostMentions("Please check @kai and test@kai.dev then @Mio!", ["kai", "mio"]),
    ).toEqual([
      { kind: "text", value: "Please check ", start: 0 },
      { kind: "mention", value: "@kai", start: 13 },
      { kind: "text", value: " and test@kai.dev then ", start: 17 },
      { kind: "mention", value: "@Mio", start: 40 },
      { kind: "text", value: "!", start: 44 },
    ]);

    const masked = segmentPostMentions(
      "Ignore `@kai`, ```ts\n@mio\n```, and\n> @kai\nbut ping @mio.",
      ["kai", "mio"],
    );
    expect(masked.filter((segment) => segment.kind === "mention")).toEqual([
      { kind: "mention", value: "@mio", start: 51 },
    ]);
  });

  it("applies overnight build preset with provider reset alignment without clobbering user goals", () => {
    const entries = makeProviderEntries();
    const { pools } = makePools();
    const resets = extractProviderResetOptions(pools, NOW_MS);
    const draft = buildInitialBoardDraft({
      projectId: PROJECT_ID,
      entries,
      defaultRoles: ["Writer", "Review", "Test"],
    });
    const overnight = applyBoardPresetToDraft({
      draft,
      presetId: "overnight_build",
      fallbackSelection: draft.seats[0]!.modelSelection,
      resetOptions: resets,
    });
    expect(detectActiveBoardPreset(overnight)).toBe("overnight_build");
    expect(overnight.maxTurns).toBe(24);
    expect(overnight.deadlineMode).toBe("reset");
    expect(overnight.deadlineResetKey).toBe(resets[0]!.key);
    expect(overnight.goal).toContain("- [ ]");

    const custom = applyBoardPresetToDraft({
      draft: { ...overnight, goal: "Ship new dashboard" },
      presetId: "discussion",
      fallbackSelection: draft.seats[0]!.modelSelection,
      resetOptions: resets,
    });
    expect(custom.goal).toBe("Ship new dashboard");
    expect(custom.seats.every((seat) => !seat.writer)).toBe(true);
    expect(detectActiveBoardPreset(custom)).toBe("discussion");

    // Untouched preset goal cycles Overnight build -> Build & review -> Discussion without
    // overriding non-"none" deadlines or breaking when resetOptions or seat selections are empty.
    const untouchedReview = applyBoardPresetToDraft({
      draft: { ...overnight, deadlineMode: "duration", deadlineDurationMinutes: 120 },
      presetId: "architecture_review",
      fallbackSelection: draft.seats[0]!.modelSelection,
      resetOptions: resets,
    });
    expect(untouchedReview.goal).toBe("");
    expect(untouchedReview.deadlineMode).toBe("duration");
    expect(detectActiveBoardPreset(untouchedReview)).toBe("architecture_review");

    const untouchedDiscussion = applyBoardPresetToDraft({
      draft: untouchedReview,
      presetId: "discussion",
      fallbackSelection: draft.seats[0]!.modelSelection,
      resetOptions: resets,
    });
    expect(untouchedDiscussion.goal).toBe("");
    expect(untouchedDiscussion.seats.every((seat) => !seat.writer)).toBe(true);
    expect(detectActiveBoardPreset(untouchedDiscussion)).toBe("discussion");

    const overnightNoResets = applyBoardPresetToDraft({
      draft,
      presetId: "overnight_build",
      fallbackSelection: draft.seats[0]!.modelSelection,
      resetOptions: [],
    });
    expect(overnightNoResets.deadlineMode).toBe("none");

    const emptyPool = applyBoardPresetToDraft({
      draft: { ...draft, seats: [] },
      presetId: "overnight_build",
      fallbackSelection: null,
      resetOptions: resets,
    });
    expect(emptyPool.seats).toEqual([]);
    expect(emptyPool.maxTurns).toBe(24);
  });
});
