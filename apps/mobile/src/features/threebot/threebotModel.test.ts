import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { describe, expect, it } from "vite-plus/test";

import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import {
  buildBotEnvironmentOptions,
  buildNeedsYouItems,
  clampThreebotCompanionSize,
  enrichThreebotBots,
  filterHomeThreebotItems,
  groupThreebotBots,
  hydrateCachedThreebotBots,
  matchBotRoutines,
  matchThreebotCompanionForThread,
  selectPrimaryThreebotCompanion,
  serializeCachedThreebotBots,
  suggestThreebotGatewayUrls,
  THREEBOT_COMPANION_DEFAULT_SIZE,
  THREEBOT_COMPANION_MAX_SIZE,
  THREEBOT_COMPANION_MIN_SIZE,
  type ThreadShellLike,
} from "./threebotModel";
import type { ThreebotBot, ThreebotPendingDraft, ThreebotReviewedAction } from "./threebotTypes";

const ENV_OAP16 = EnvironmentId.make("env-oap16");
const ENV_OMBP = EnvironmentId.make("env-ombp");

function makeBot(overrides: Partial<ThreebotBot> = {}): ThreebotBot {
  return {
    slug: "ship",
    workspaceRoot: "C:\\Users\\user\\.threebot\\bots\\ship",
    name: "Ship",
    label: "Release helper",
    shape: "circle",
    color: "#6E9BFF",
    section: null,
    pinned: false,
    hidden: false,
    primary: false,
    notifications: true,
    projectId: "proj-ship",
    mainThreadId: "thread-ship",
    createdAt: "2027-01-01T00:00:00.000Z",
    environmentId: "local",
    ...overrides,
  };
}

describe("suggestThreebotGatewayUrls", () => {
  it("builds :8444 (Tailscale) and :3780 candidates from connected environments and skips relays", () => {
    const envs = [
      {
        environmentId: ENV_OAP16,
        environmentLabel: "OAP16",
        displayUrl: "https://oap16.tail4204cd.ts.net",
        isRelayManaged: false,
      },
      {
        environmentId: ENV_OMBP,
        environmentLabel: "Cloud Relay",
        displayUrl: "https://abc.t3.codes",
        isRelayManaged: true,
      },
    ] as unknown as ConnectedEnvironmentSummary[];

    expect(suggestThreebotGatewayUrls(envs)).toEqual([
      {
        environmentId: ENV_OAP16,
        label: "OAP16 (Tailscale)",
        url: "https://oap16.tail4204cd.ts.net:8444",
      },
      {
        environmentId: ENV_OAP16,
        label: "OAP16",
        url: "http://oap16.tail4204cd.ts.net:3780",
      },
    ]);
  });
});

describe("enrichThreebotBots & grouping", () => {
  it("resolves local bots against the gateway environment and merges live thread state", () => {
    const bots = [
      makeBot({ slug: "ship", pinned: true, mainThreadId: "thread-ship" }),
      makeBot({
        slug: "digest",
        name: "Digest",
        section: "Daily",
        projectId: "proj-digest",
        mainThreadId: "thread-digest",
      }),
      makeBot({ slug: "hidden-one", hidden: true }),
    ];
    const shells = [
      {
        environmentId: ENV_OAP16,
        id: ThreadId.make("thread-ship"),
        title: "Release checklist",
        updatedAt: "2027-01-01T12:00:00.000Z",
        runtime: { status: "running" },
        latestRun: { status: "running" },
        hasPendingApprovals: false,
        hasPendingUserInput: false,
      },
      {
        environmentId: ENV_OAP16,
        id: ThreadId.make("thread-digest"),
        title: "Morning digest",
        updatedAt: "2027-01-01T08:00:00.000Z",
        runtime: { status: "ready" },
        latestRun: null,
        hasPendingApprovals: true,
        hasPendingUserInput: false,
      },
    ] as unknown as ThreadShellLike[];

    const enriched = enrichThreebotBots({
      bots,
      pendingDrafts: [],
      threadShells: shells,
      gatewayEnvironmentId: ENV_OAP16,
      environments: [{ environmentId: ENV_OAP16 }],
    });

    expect(enriched).toHaveLength(2);
    expect(enriched[0]?.activity).toBe("working");
    expect(enriched[0]?.resolvedEnvironmentId).toBe(ENV_OAP16);
    expect(enriched[0]?.canOpenChat).toBe(true);
    expect(enriched[1]?.activity).toBe("needs_you");

    const grouped = groupThreebotBots(enriched);
    expect(grouped.map((g) => g.customTitle ?? g.kind)).toEqual(["pinned", "Daily"]);
  });

  it("aggregates reviewed drafts and thread approvals into Needs You items", () => {
    const bot = enrichThreebotBots({
      bots: [makeBot({ slug: "ship", mainThreadId: "thread-ship" })],
      pendingDrafts: [],
      threadShells: [
        {
          environmentId: ENV_OAP16,
          id: ThreadId.make("thread-ship"),
          title: "Waiting for confirm",
          updatedAt: "2027-01-01T12:00:00.000Z",
          hasPendingApprovals: true,
          hasPendingUserInput: false,
        } as unknown as ThreadShellLike,
      ],
      gatewayEnvironmentId: ENV_OAP16,
      environments: [{ environmentId: ENV_OAP16 }],
    });

    const pendingDrafts: ThreebotPendingDraft[] = [
      {
        id: "draft-1",
        source: { threadId: "thread-ship", environmentId: "local" },
        createdAt: "2027-01-01T12:05:00.000Z",
        state: "draft",
        to: "alice@example.com",
      },
    ];
    const detail: ThreebotReviewedAction = {
      id: "draft-1",
      source: { threadId: "thread-ship", environmentId: "local" },
      itemId: null,
      revision: 2,
      content: {
        kind: "email",
        to: "alice@example.com",
        cc: "",
        subject: "Status update",
        text: "All green!",
      },
      sender: null,
      state: "draft",
      createdAt: "2027-01-01T12:05:00.000Z",
      updatedAt: "2027-01-01T12:05:00.000Z",
    };

    const needsYou = buildNeedsYouItems({
      bots: bot,
      pendingDrafts,
      draftDetailsById: new Map([["draft-1", detail]]),
    });

    expect(needsYou).toHaveLength(2);
    expect(needsYou[0]?.kind).toBe("reviewed_draft");
    expect(needsYou[0]?.recipient).toBe("alice@example.com");
    expect(needsYou[0]?.preview).toBe("Status update: All green!");
    expect(needsYou[1]?.kind).toBe("thread_request");
  });

  it("matches T3 scheduled tasks to Bots by projectId or threadId", () => {
    const bots = enrichThreebotBots({
      bots: [makeBot({ slug: "ship", projectId: "proj-ship", mainThreadId: "thread-ship" })],
      pendingDrafts: [],
      threadShells: [],
      gatewayEnvironmentId: ENV_OAP16,
      environments: [{ environmentId: ENV_OAP16 }],
    });

    const tasks = [
      {
        id: "task-1",
        title: "Morning triage",
        projectId: ProjectId.make("proj-ship"),
        threadId: null,
        enabled: true,
      },
      {
        id: "task-2",
        title: "Unrelated task",
        projectId: ProjectId.make("proj-other"),
        threadId: null,
        enabled: true,
      },
    ] as unknown as ScheduledTask[];

    const matched = matchBotRoutines({ tasks, environmentId: ENV_OAP16, bots });
    expect(matched).toHaveLength(1);
    expect(matched[0]?.task.title).toBe("Morning triage");
    expect(matched[0]?.bot?.bot.slug).toBe("ship");
  });

  it("picks the primary Home companion by saved preference, primary flag, pinned flag, then first bot", () => {
    const bots = enrichThreebotBots({
      bots: [
        makeBot({ slug: "scout", name: "Scout" }),
        makeBot({ slug: "reviewer", name: "Reviewer", pinned: true }),
        makeBot({ slug: "ship", name: "Ship", primary: true }),
      ],
      pendingDrafts: [],
      threadShells: [],
      gatewayEnvironmentId: ENV_OAP16,
      environments: [{ environmentId: ENV_OAP16 }],
    });

    expect(selectPrimaryThreebotCompanion(bots, "scout")?.bot.slug).toBe("scout");
    expect(selectPrimaryThreebotCompanion(bots, "missing")?.bot.slug).toBe("ship");
    expect(selectPrimaryThreebotCompanion(bots, null)?.bot.slug).toBe("ship");

    const withoutPrimary = bots.filter((item) => !item.bot.primary);
    expect(selectPrimaryThreebotCompanion(withoutPrimary, null)?.bot.slug).toBe("reviewer");

    const unpinnedOnly = withoutPrimary.filter((item) => !item.bot.pinned);
    expect(selectPrimaryThreebotCompanion(unpinnedOnly, null)?.bot.slug).toBe("scout");
    expect(selectPrimaryThreebotCompanion([], null)).toBeNull();
  });

  it("clamps floating companion sizes cleanly within pinch bounds", () => {
    expect(clampThreebotCompanionSize(null)).toBe(THREEBOT_COMPANION_DEFAULT_SIZE);
    expect(clampThreebotCompanionSize(undefined, 54)).toBe(54);
    expect(clampThreebotCompanionSize(20)).toBe(THREEBOT_COMPANION_MIN_SIZE);
    expect(clampThreebotCompanionSize(150)).toBe(THREEBOT_COMPANION_MAX_SIZE);
    expect(clampThreebotCompanionSize(71.6)).toBe(72);
  });

  it("matches a Threebot companion to its active thread across environments", () => {
    const bots = enrichThreebotBots({
      bots: [
        makeBot({ slug: "scout", name: "Scout", mainThreadId: "thread-scout" }),
        makeBot({ slug: "ship", name: "Ship", mainThreadId: "thread-ship" }),
      ],
      pendingDrafts: [],
      threadShells: [],
      gatewayEnvironmentId: ENV_OAP16,
      environments: [{ environmentId: ENV_OAP16 }],
    });

    expect(
      matchThreebotCompanionForThread(bots, ENV_OAP16, ThreadId.make("thread-scout"))?.bot.slug,
    ).toBe("scout");
    expect(
      matchThreebotCompanionForThread(bots, ENV_OMBP, ThreadId.make("thread-ship"))?.bot.slug,
    ).toBe("ship");
    expect(matchThreebotCompanionForThread(bots, ENV_OAP16, ThreadId.make("thread-other"))).toBe(
      null,
    );
  });

  it("hides Threebot bot threads and dedicated bot projects from Home while preserving same-named coding projects", () => {
    const bot = makeBot({
      slug: "trine",
      name: "trine",
      projectId: "proj-bot-trine",
      mainThreadId: "thread-bot-trine",
      adopted: false,
    });
    const adoptedBot = makeBot({
      slug: "helper",
      name: "helper",
      projectId: "proj-coding-trine",
      mainThreadId: "thread-adopted-bot",
      adopted: true,
    });
    const filtered = filterHomeThreebotItems({
      threads: [
        { id: "thread-bot-trine", projectId: "proj-bot-trine" },
        { id: "thread-bot-sub", projectId: "proj-bot-trine" },
        { id: "thread-adopted-bot", projectId: "proj-coding-trine" },
        { id: "thread-real-work", projectId: "proj-coding-trine" },
      ],
      projects: [{ id: "proj-bot-trine" }, { id: "proj-coding-trine" }],
      bots: [bot, adoptedBot],
    });

    expect(filtered.threads.map((t) => t.id)).toEqual(["thread-real-work"]);
    expect(filtered.projects.map((p) => p.id)).toEqual(["proj-coding-trine"]);
  });

  it("round-trips compact cached bots cleanly for synchronous startup hydration", () => {
    const original = [
      makeBot({
        slug: "trine",
        name: "trine",
        primary: true,
        projectId: "proj-1",
        mainThreadId: "thread-1",
      }),
    ];
    const cached = serializeCachedThreebotBots(original);
    const hydrated = hydrateCachedThreebotBots(cached);
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0]?.slug).toBe("trine");
    expect(hydrated[0]?.mainThreadId).toBe("thread-1");
    expect(hydrated[0]?.projectId).toBe("proj-1");
    expect(hydrated[0]?.primary).toBe(true);
  });

  it("uses gateway /api/machines exclusively when available and avoids duplicate or phone-local environment pills", () => {
    const options = buildBotEnvironmentOptions({
      machines: [
        {
          environmentId: "env-ombp-remote",
          label: "OMBP",
          local: false,
          status: "online",
          canHandoff: true,
        },
        {
          environmentId: "env-oap16-local",
          label: "OAP16",
          local: true,
          status: "online",
          canHandoff: true,
        },
      ],
      connectedEnvironments: [
        {
          environmentId: EnvironmentId.make("env-stale-ombp"),
          environmentLabel: "OMBP",
          displayUrl: "https://ombp.ts.net",
          isRelayManaged: false,
          isEnabled: true,
          isPinned: false,
          connectionState: "reconnecting",
          connectionError: null,
          connectionErrorTraceId: null,
        },
        {
          environmentId: EnvironmentId.make("env-phone"),
          environmentLabel: "This Android Phone",
          displayUrl: "local",
          isRelayManaged: false,
          isEnabled: true,
          isPinned: false,
          connectionState: "connected",
          connectionError: null,
          connectionErrorTraceId: null,
        },
      ],
      gatewayEnvironmentId: ENV_OAP16,
      gatewayLabel: "OAP16",
    });

    expect(options).toEqual([
      { id: "local", label: "OAP16", isLocal: true, online: true },
      { id: "env-ombp-remote", label: "OMBP", isLocal: false, online: true },
    ]);
  });
});
