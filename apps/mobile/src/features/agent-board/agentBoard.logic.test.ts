import type { BoardBudget, BoardSeat, BoardState } from "@t3tools/contracts/agentBoard";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import {
  accountWindowEstimateKey,
  type LimitWindowTokenEstimate,
} from "@t3tools/shared/usageLimitEstimates";
import type { LimitPool } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import type { ModelOption } from "../../lib/modelOptions";
import {
  applyBoardPresetToDraft,
  buildBoardConfigFromDraft,
  buildBudgetsFromLiveEstimates,
  buildEnvironmentLimitInsights,
  computePoolBudgetProjections,
  computeSeatTrackRecord,
  createDraftFromBoard,
  createInitialBoardDraft,
  detectActiveBoardPreset,
  insertSeatMention,
  matchSeatToEnvironmentPool,
  normalizeSeatsForHost,
  parseClockTimeNextEpochMs,
  resolveDraftDeadlineEpochMs,
  sanitizeSeatHandle,
  setSeatWriter,
  sortBoardsForDisplay,
  splitPostMentions,
  validateBoardDraft,
  type ProviderResetOption,
} from "./agentBoard.logic";

const PROJECT_A = ProjectId.make("project:a");
const PROJECT_B = ProjectId.make("project:b");
const INST_AGY = ProviderInstanceId.make("antigravity");
const INST_CODEX = ProviderInstanceId.make("codex");

const MODEL_OPTIONS: readonly ModelOption[] = [
  {
    key: "antigravity:gemini-2.5-pro",
    slug: "gemini-2.5-pro",
    label: "Gemini 2.5 Pro",
    shortName: "Gemini 2.5",
    subtitle: "",
    providerKey: INST_AGY,
    providerLabel: "Antigravity",
    providerDriver: "antigravity",
    isDefault: true,
    isLegacy: false,
    capabilities: null,
    selection: {
      instanceId: INST_AGY,
      model: "gemini-2.5-pro",
      options: [{ id: "reasoningEffort", value: "high" }],
    },
  },
  {
    key: "antigravity:claude-opus-4-6",
    slug: "claude-opus-4-6",
    label: "Claude Opus 4.6",
    shortName: "Opus 4.6",
    subtitle: "",
    providerKey: INST_AGY,
    providerLabel: "Antigravity",
    providerDriver: "antigravity",
    isDefault: false,
    isLegacy: false,
    capabilities: null,
    selection: {
      instanceId: INST_AGY,
      model: "claude-opus-4-6",
    },
  },
  {
    key: "codex:gpt-5.4",
    slug: "gpt-5.4",
    label: "GPT-5.4",
    shortName: "GPT-5.4",
    subtitle: "",
    providerKey: INST_CODEX,
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: true,
    isLegacy: false,
    capabilities: null,
    selection: {
      instanceId: INST_CODEX,
      model: "gpt-5.4",
    },
  },
];

function makeSeat(overrides: Partial<BoardSeat> = {}): BoardSeat {
  return {
    id: "Kai",
    role: "Implement the requested changes.",
    modelSelection: MODEL_OPTIONS[0]!.selection,
    writer: false,
    enabled: true,
    ...overrides,
  };
}

describe("agentBoard.logic", () => {
  const nowMs = Date.parse("2026-12-28T05:00:00.000Z");

  it("forces discussion-only seats on the local mobile host while allowing one writer on remote hosts", () => {
    const localDraft = createInitialBoardDraft({
      projectId: PROJECT_A,
      modelOptions: MODEL_OPTIONS,
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: true,
      nowMs,
    });
    expect(localDraft.seats.every((seat) => seat.writer === false)).toBe(true);
    expect(setSeatWriter(localDraft.seats, 0, true, true).every((seat) => !seat.writer)).toBe(true);

    const remoteDraft = createInitialBoardDraft({
      projectId: PROJECT_A,
      modelOptions: MODEL_OPTIONS,
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: false,
      nowMs,
    });
    expect(remoteDraft.runtimeMode).toBe("full-access");
    expect(localDraft.runtimeMode).toBe("full-access");
    expect(remoteDraft.seats.filter((seat) => seat.writer)).toHaveLength(1);
    const switched = setSeatWriter(remoteDraft.seats, 2, true, false);
    expect(switched.map((seat) => seat.writer)).toEqual([false, false, true]);

    const normalizedForLocal = normalizeSeatsForHost(switched, true);
    expect(normalizedForLocal.every((seat) => !seat.writer)).toBe(true);
  });

  it("validates handles, writer rules, turn limits, and future deadlines", () => {
    const baseDraft = {
      ...createInitialBoardDraft({
        projectId: PROJECT_A,
        modelOptions: MODEL_OPTIONS,
        fallbackSelection: MODEL_OPTIONS[0]!.selection,
        isLocalMobileHost: false,
        nowMs,
      }),
      goal: "Fix composer IME lag",
    };

    expect(
      validateBoardDraft(baseDraft, [], nowMs, {
        isLocalMobileHost: false,
        requireFutureDeadline: true,
      }),
    ).toBeNull();

    expect(
      validateBoardDraft(baseDraft, [], nowMs, {
        isLocalMobileHost: true,
        requireFutureDeadline: true,
      }),
    ).toBe("local_host_writer_forbidden");

    expect(
      validateBoardDraft(
        {
          ...baseDraft,
          seats: [makeSeat({ id: "user" }), makeSeat({ id: "Mio" })],
        },
        [],
        nowMs,
        { isLocalMobileHost: false, requireFutureDeadline: true },
      ),
    ).toBe("reserved_handle");

    expect(
      validateBoardDraft(
        {
          ...baseDraft,
          seats: [makeSeat({ id: "Kai" }), makeSeat({ id: "kai" })],
        },
        [],
        nowMs,
        { isLocalMobileHost: false, requireFutureDeadline: true },
      ),
    ).toBe("duplicate_handle");

    expect(
      validateBoardDraft(
        {
          ...baseDraft,
          deadlineMode: "provider_reset",
          deadlineEpochMs: nowMs - 1_000,
        },
        [],
        nowMs,
        { isLocalMobileHost: false, requireFutureDeadline: true },
      ),
    ).toBe("deadline_in_past");

    expect(sanitizeSeatHandle("@@Kai! 01_ok")).toBe("Kai01_ok");
  });

  it("resolves provider reset, duration, and next-occurrence clock deadlines", () => {
    const resetOption: ProviderResetOption = {
      key: "antigravity:session:gemini-5h",
      poolKey: "antigravity:gemini",
      driver: "antigravity",
      providerLabel: "Antigravity",
      windowId: "gemini-5h",
      windowLabel: "5-hour",
      windowKind: "session",
      resetsAtMs: nowMs + 3 * 60 * 60_000,
      remainingPercent: 64,
      estimatedRemainingTokens: 900_000,
    };

    const draft = {
      ...createInitialBoardDraft({
        projectId: PROJECT_A,
        modelOptions: MODEL_OPTIONS,
        fallbackSelection: MODEL_OPTIONS[0]!.selection,
        isLocalMobileHost: false,
        nowMs,
      }),
      goal: "Ship release",
      deadlineMode: "provider_reset" as const,
      deadlineResetKey: resetOption.key,
    };

    expect(resolveDraftDeadlineEpochMs(draft, [resetOption], nowMs)).toBe(resetOption.resetsAtMs);
    expect(
      resolveDraftDeadlineEpochMs(
        { ...draft, deadlineMode: "duration", deadlineDurationMins: 45 },
        [resetOption],
        nowMs,
      ),
    ).toBe(nowMs + 45 * 60_000);

    const nextClock = parseClockTimeNextEpochMs("00:05", nowMs);
    expect(nextClock).not.toBeNull();
    expect(nextClock!).toBeGreaterThan(nowMs);

    const built = buildBoardConfigFromDraft(
      { ...draft, runtimeMode: "auto-accept-edits" },
      [resetOption],
      nowMs,
      true,
    );
    expect(built?.deadline).toBe(resetOption.resetsAtMs);
    expect(built?.seats.every((seat) => !seat.writer)).toBe(true);
    expect(built?.runtimeMode).toBe("auto-accept-edits");

    const hydrated = createDraftFromBoard(
      {
        id: "b1",
        config: built!,
        posts: [],
        status: "paused",
        reason: "",
        queue: [],
        active: null,
        updatedAt: nowMs,
      },
      [resetOption],
      true,
      nowMs,
    );
    expect(hydrated.runtimeMode).toBe("auto-accept-edits");
    expect(hydrated.deadlineMode).toBe("provider_reset");
    expect(
      resolveDraftDeadlineEpochMs(
        hydrated,
        [{ ...resetOption, resetsAtMs: resetOption.resetsAtMs + 3600000 }],
        nowMs,
      ),
    ).toBe(resetOption.resetsAtMs);
    expect(hydrated.deadlineResetKey).toBe(resetOption.key);

    const { runtimeMode: _omittedRuntimeMode, ...legacyConfig } = built!;
    const hydratedLegacy = createDraftFromBoard(
      {
        id: "b-legacy",
        config: legacyConfig,
        posts: [],
        status: "done",
        reason: "",
        queue: [],
        active: null,
        updatedAt: nowMs,
      },
      [resetOption],
      true,
      nowMs,
    );
    expect(hydratedLegacy.runtimeMode).toBe("full-access");
  });

  it("computes real seat track records matching project, role, model, and options", () => {
    const targetSeat = makeSeat({
      id: "Mio",
      role: "UX review",
      modelSelection: MODEL_OPTIONS[0]!.selection,
    });
    const boards: readonly BoardState[] = [
      {
        id: "board-1",
        config: {
          projectId: PROJECT_A,
          goal: "Goal A",
          seats: [targetSeat, makeSeat({ id: "Ren" })],
          budgets: [],
          deadline: 0,
          maxTurns: 10,
          reservePercent: 20,
          autoAssign: true,
        },
        posts: [
          {
            id: "1",
            author: "Mio",
            text: "Found IME reset bug",
            at: nowMs - 10_000,
            role: "UX review",
            modelSelection: MODEL_OPTIONS[0]!.selection,
            tokens: 100_000,
            durationMs: 12_000,
            rating: true,
          },
          {
            id: "2",
            author: "Mio",
            text: "Different effort should not match",
            at: nowMs - 5_000,
            role: "UX review",
            modelSelection: {
              instanceId: INST_AGY,
              model: "gemini-2.5-pro",
              options: [{ id: "reasoningEffort", value: "low" }],
            },
            tokens: 50_000,
            rating: false,
          },
          {
            id: "3",
            author: "Mio",
            text: "Missed edge case",
            at: nowMs - 2_000,
            role: "UX review",
            modelSelection: MODEL_OPTIONS[0]!.selection,
            tokens: 200_000,
            durationMs: 18_000,
            rating: false,
          },
        ],
        status: "done",
        reason: "",
        queue: [],
        active: null,
        updatedAt: nowMs,
      },
      {
        id: "board-other-project",
        config: {
          projectId: PROJECT_B,
          goal: "Goal B",
          seats: [targetSeat, makeSeat({ id: "Ren" })],
          budgets: [],
          deadline: 0,
          maxTurns: 10,
          reservePercent: 20,
          autoAssign: true,
        },
        posts: [
          {
            id: "1",
            author: "Mio",
            text: "Other project",
            at: nowMs,
            role: "UX review",
            modelSelection: MODEL_OPTIONS[0]!.selection,
            rating: true,
          },
        ],
        status: "done",
        reason: "",
        queue: [],
        active: null,
        updatedAt: nowMs,
      },
    ];

    expect(computeSeatTrackRecord(boards, PROJECT_A, targetSeat)).toEqual({
      ratedCount: 2,
      positiveCount: 1,
      totalPosts: 2,
      totalTokens: 300_000,
      avgTokens: 150_000,
      avgDurationMs: 15_000,
    });
  });

  it("maps environment limit pools to seat budgets and computes pool reserve headroom", () => {
    const serverConfig = {
      providers: [
        { instanceId: INST_AGY, driver: "antigravity", displayName: "Antigravity" },
        { instanceId: INST_CODEX, driver: "codex", displayName: "Codex" },
      ],
      settings: { providerInstances: {} },
    } as unknown as T3ServerConfig;

    const pools = [
      {
        driver: "antigravity",
        accounts: [],
        windows: [
          {
            id: "gemini-5h",
            kind: "session",
            label: "5-hour",
            usedPercent: 30,
            resets: [],
            members: [
              {
                window: {
                  id: "gemini-5h",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 30,
                  resetsAt: new Date(nowMs + 2 * 60 * 60_000).toISOString(),
                },
              },
            ],
          },
          {
            id: "3p-5h",
            kind: "session",
            label: "5-hour",
            usedPercent: 80,
            resets: [],
            members: [
              {
                window: {
                  id: "3p-5h",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 80,
                  resetsAt: new Date(nowMs + 4 * 60 * 60_000).toISOString(),
                },
              },
            ],
          },
        ],
      },
    ] as unknown as readonly LimitPool[];

    const estimates = new Map<string, LimitWindowTokenEstimate>([
      [
        "antigravity:gemini-5h:1",
        {
          estimatedRemainingTokens: 1_000_000,
          estimatedTotalTokens: 1_500_000,
          windowUsedTokens: 500_000,
          windowNonCachedTokens: 100_000,
          windowOutputTokens: 40_000,
          estimatedRemainingCostUsd: null,
          estimatedTotalCostUsd: null,
          windowUsedCostUsd: null,
          source: "live",
        },
      ],
      [
        "antigravity:3p-5h:1",
        {
          estimatedRemainingTokens: 100_000,
          estimatedTotalTokens: 500_000,
          windowUsedTokens: 400_000,
          windowNonCachedTokens: 80_000,
          windowOutputTokens: 20_000,
          estimatedRemainingCostUsd: null,
          estimatedTotalCostUsd: null,
          windowUsedCostUsd: null,
          source: "live",
        },
      ],
    ]);

    const { poolInsights, resetOptions } = buildEnvironmentLimitInsights({
      pools,
      poolWindowEstimates: estimates,
      serverConfig,
      nowMs,
    });
    expect(resetOptions.map((item) => item.windowId)).toEqual(["gemini-5h", "3p-5h"]);

    const geminiSeat = makeSeat({ id: "Kai", modelSelection: MODEL_OPTIONS[0]!.selection });
    const claudeSeat = makeSeat({ id: "Mio", modelSelection: MODEL_OPTIONS[1]!.selection });

    expect(matchSeatToEnvironmentPool(geminiSeat, poolInsights, serverConfig)?.poolKey).toBe(
      "antigravity:gemini",
    );
    expect(matchSeatToEnvironmentPool(claudeSeat, poolInsights, serverConfig)?.poolKey).toBe(
      "antigravity:3p",
    );

    const second = ProviderInstanceId.make("antigravity-alt");
    const window = pools[0]!.windows[0]!;
    const separate = [INST_AGY, second].map((id) => ({
      key: id,
      instanceIds: [id],
      displayName: id,
    }));
    const split = buildEnvironmentLimitInsights({
      pools: [
        {
          ...pools[0]!,
          accounts: separate,
          windows: [
            { ...window, members: separate.map((account) => ({ ...window.members[0]!, account })) },
          ],
        },
      ] as unknown as readonly LimitPool[],
      poolWindowEstimates: estimates,
      accountWindowEstimates: new Map(
        separate.map((a, i) => [
          accountWindowEstimateKey(a.key, "session", "gemini-5h"),
          {
            ...estimates.get("antigravity:gemini-5h:1")!,
            estimatedRemainingTokens: i ? 2000000 : 50000,
          },
        ]),
      ),
      serverConfig,
      nowMs,
    });
    const firstPool = matchSeatToEnvironmentPool(geminiSeat, split.poolInsights, serverConfig);
    const secondPool = matchSeatToEnvironmentPool(
      { modelSelection: { ...geminiSeat.modelSelection, instanceId: second } },
      split.poolInsights,
      {
        ...serverConfig,
        providers: [
          ...serverConfig.providers,
          { ...serverConfig.providers[0]!, instanceId: second },
        ],
      },
    );
    expect(firstPool?.poolKey).not.toBe(secondPool?.poolKey);
    expect(firstPool?.estimatedRemainingTokens).toBe(50000);
    expect(secondPool?.estimatedRemainingTokens).toBe(2000000);

    const syncedBudgets = buildBudgetsFromLiveEstimates({
      seats: [geminiSeat, claudeSeat],
      existingBudgets: [],
      poolInsights,
      serverConfig,
      boards: [],
      projectId: PROJECT_A,
    });
    expect(syncedBudgets).toHaveLength(2);
    expect(syncedBudgets[0]?.remainingTokens).toBe(1_000_000);
    expect(syncedBudgets[1]?.remainingTokens).toBe(100_000);

    const projections = computePoolBudgetProjections({
      seats: [geminiSeat, claudeSeat],
      budgets: [
        {
          seatId: "Mio",
          pool: "antigravity:3p",
          remainingTokens: 100_000,
          estimate: 120_000,
        } satisfies BoardBudget,
      ],
      reservePercent: 20,
      posts: [
        {
          id: "1",
          author: "Mio",
          text: "First pass",
          at: nowMs,
          pool: "antigravity:3p",
          tokens: 10_000,
        },
      ],
      poolInsights,
    });
    expect(projections[0]?.allocatableTokens).toBe(70_000);
    expect(projections[0]?.overBudget).toBe(true);
    expect(projections[0]?.headroomTokens).toBe(-50_000);
  });

  it("splits known seat mentions and sorts active boards ahead of finished ones", () => {
    const segments = splitPostMentions(
      "Checked email@kai.dev and @Kai please check with @mio.",
      new Set(["Kai", "Mio"]),
    );
    expect(
      segments.filter((segment) => segment.isMention).map((segment) => segment.handle),
    ).toEqual(["Kai", "Mio"]);
    expect(insertSeatMention("Check", "Kai")).toBe("Check @Kai ");
    expect(insertSeatMention("", "Mio")).toBe("@Mio ");

    const makeBoard = (
      id: string,
      status: BoardState["status"],
      updatedAt: number,
    ): BoardState => ({
      id,
      config: {
        projectId: PROJECT_A,
        goal: id,
        seats: [makeSeat({ id: "Kai" }), makeSeat({ id: "Mio" })],
        budgets: [],
        deadline: 0,
        maxTurns: 10,
        reservePercent: 20,
        autoAssign: true,
      },
      posts: [],
      status,
      reason: "",
      queue: [],
      active: null,
      updatedAt,
    });

    expect(
      sortBoardsForDisplay(
        [
          makeBoard("done-new", "done", 300),
          makeBoard("paused-old", "paused", 100),
          makeBoard("running-mid", "running", 200),
        ],
        PROJECT_A,
      ).map((board) => board.id),
    ).toEqual(["running-mid", "paused-old", "done-new"]);
  });

  it("applies overnight build preset with provider reset alignment while preserving user goals and models", () => {
    const baseDraft = createInitialBoardDraft({
      projectId: PROJECT_A,
      modelOptions: MODEL_OPTIONS,
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: false,
      nowMs,
    });
    const resetOptions: readonly ProviderResetOption[] = [
      {
        key: "antigravity:gemini:5h",
        poolKey: "antigravity:gemini",
        driver: "antigravity",
        providerLabel: "Antigravity",
        windowId: "5h",
        windowLabel: "5h",
        windowKind: "session",
        resetsAtMs: nowMs + 3 * 60 * 60_000,
        remainingPercent: 80,
        estimatedRemainingTokens: 1_000_000,
      },
    ];
    const overnight = applyBoardPresetToDraft({
      draft: baseDraft,
      presetId: "overnight_build",
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: false,
      resetOptions,
    });
    expect(detectActiveBoardPreset(overnight)).toBe("overnight_build");
    expect(overnight.maxTurns).toBe(24);
    expect(overnight.reservePercent).toBe(15);
    expect(overnight.deadlineMode).toBe("provider_reset");
    expect(overnight.deadlineResetKey).toBe("antigravity:gemini:5h");
    expect(overnight.goal).toContain("- [ ]");
    expect(overnight.seats.filter((seat) => seat.writer)).toHaveLength(1);

    const customGoalDraft = { ...overnight, goal: "Keep custom user goal" };
    const switchedToDiscussion = applyBoardPresetToDraft({
      draft: customGoalDraft,
      presetId: "discussion",
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: true,
      resetOptions,
    });
    expect(switchedToDiscussion.goal).toBe("Keep custom user goal");
    expect(switchedToDiscussion.seats.every((seat) => !seat.writer)).toBe(true);
    expect(detectActiveBoardPreset(switchedToDiscussion)).toBe("discussion");

    // Switching presets with an untouched preset template goal updates the goal cleanly, and
    // preserves explicit non-"none" deadlines or empty reset option lists.
    const untouchedReview = applyBoardPresetToDraft({
      draft: { ...overnight, deadlineMode: "duration", deadlineDurationMins: 120 },
      presetId: "architecture_review",
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: false,
      resetOptions,
    });
    expect(untouchedReview.goal).toBe("");
    expect(untouchedReview.deadlineMode).toBe("duration");
    expect(detectActiveBoardPreset(untouchedReview)).toBe("architecture_review");

    const untouchedDiscussion = applyBoardPresetToDraft({
      draft: untouchedReview,
      presetId: "discussion",
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: false,
      resetOptions,
    });
    expect(untouchedDiscussion.goal).toBe("");
    expect(untouchedDiscussion.seats.every((seat) => !seat.writer)).toBe(true);
    expect(detectActiveBoardPreset(untouchedDiscussion)).toBe("discussion");

    const overnightWithoutResets = applyBoardPresetToDraft({
      draft: baseDraft,
      presetId: "overnight_build",
      fallbackSelection: MODEL_OPTIONS[0]!.selection,
      isLocalMobileHost: false,
      resetOptions: [],
    });
    expect(overnightWithoutResets.deadlineMode).toBe("none");

    const emptySeatPoolDraft = createInitialBoardDraft({
      projectId: PROJECT_A,
      modelOptions: [],
      fallbackSelection: null,
      isLocalMobileHost: false,
      nowMs,
    });
    const appliedEmptyPool = applyBoardPresetToDraft({
      draft: emptySeatPoolDraft,
      presetId: "overnight_build",
      fallbackSelection: null,
      isLocalMobileHost: false,
      resetOptions,
    });
    expect(appliedEmptyPool.seats).toEqual([]);
    expect(appliedEmptyPool.maxTurns).toBe(24);
  });
});
