import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  collectThreadNotificationEvents,
  evaluateThreadNotificationSweepTrigger,
  formatUsageProviderLabel,
  POST_ALERT_SWEEP_WINDOW_MS,
  presentedThreadNotificationsToDismiss,
  presentedUsageNotificationsToDismiss,
  threadNotificationIdentifier,
  threadNotificationKind,
  type ThreadAlertRow,
  usageResetNotifications,
  usageThresholdNotification,
  usageThresholdNotificationIdentifier,
} from "./notificationEvents";
import { notificationEnabled } from "./notificationPreferences";

const now = Date.parse("2026-01-02T00:00:00Z");
const running: ThreadAlertRow = {
  id: ThreadId.make("thread"),
  title: "Thread",
  status: "running",
  latestRunId: RunId.make("run"),
  updatedAt: DateTime.makeUnsafe(now),
  pendingRuntimeRequest: null,
  archivedAt: null,
  settledOverride: null,
  lastVisitedAt: null,
};

describe("thread notification transitions", () => {
  it("alerts for a newly finished run once and skips stale or background-progress runs", () => {
    const finished = { ...running, status: "completed" } as const;
    expect(threadNotificationKind(running, finished, now)).toBe("completion");
    expect(threadNotificationKind(finished, finished, now)).toBeNull();
    expect(threadNotificationKind(running, finished, now + 120_001)).toBeNull();
    expect(
      threadNotificationKind(running, { ...finished, latestRunBackgroundWake: true }, now),
    ).toBeNull();
    expect(threadNotificationKind(running, { ...finished, status: "failed" }, now)).toBe("failure");
  });

  it("alerts for new requests and ignores retried snapshots of the same request", () => {
    const question: ThreadAlertRow = {
      ...running,
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("question"),
        kind: "user_input",
        createdAt: DateTime.makeUnsafe(now),
      },
    };
    expect(threadNotificationKind(running, question, now)).toBe("input");
    expect(threadNotificationKind(question, question, now)).toBeNull();
    expect(
      threadNotificationKind(
        running,
        {
          ...question,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("question"),
            kind: "command",
            createdAt: DateTime.makeUnsafe(now),
          },
        },
        now,
      ),
    ).toBe("approval");
  });
});

describe("collectThreadNotificationEvents", () => {
  const envId = EnvironmentId.make("env-1");

  it("seeds initial live state silently, catches completions across reconnects, and deduplicates replays", () => {
    const lastLiveThreads = new Map<EnvironmentId, Map<ThreadId, ThreadAlertRow>>();
    const deliveredAlertKeys = new Set<string>();

    // Cold start live snapshot never replays old completed runs.
    const completedBeforeConnect: ThreadAlertRow = {
      id: ThreadId.make("old"),
      title: "Old finished",
      status: "completed",
      latestRunId: RunId.make("run-old"),
      updatedAt: DateTime.makeUnsafe(now),
      pendingRuntimeRequest: null,
      archivedAt: null,
      settledOverride: null,
      lastVisitedAt: null,
    };
    const initial = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: true,
          threads: [running, completedBeforeConnect],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: {},
      now,
    });
    expect(initial.alerts).toEqual([]);
    expect(initial.runningThreads).toEqual([
      { environmentId: envId, id: running.id, title: "Thread" },
    ]);

    // Transient disconnect preserves lastLiveThreads and keeps runningThreads while synchronizing.
    const syncing = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: false,
          keepMonitorWhileSyncing: true,
          threads: null,
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: {},
      now: now + 60_000,
    });
    expect(syncing.alerts).toEqual([]);
    expect(syncing.runningThreads).toEqual([
      { environmentId: envId, id: running.id, title: "Thread" },
    ]);

    // Reconnect 4 minutes later catches the run that completed while disconnected.
    const finishedLater: ThreadAlertRow = {
      ...running,
      status: "completed",
      latestRunCompletedAt: DateTime.makeUnsafe(now + 240_000),
      updatedAt: DateTime.makeUnsafe(now + 240_000),
    };
    const reconnected = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: true,
          threads: [finishedLater],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: {},
      now: now + 300_000,
    });
    expect(reconnected.alerts).toEqual([
      {
        environmentId: envId,
        threadId: running.id,
        title: "Thread",
        kind: "completion",
        eventId: "run:completed",
        dedupKey: `${envId}|${running.id}|completion|run:completed`,
      },
    ]);
    expect(reconnected.completedEnvironmentIds).toEqual([envId]);
    expect(reconnected.runningThreads).toEqual([]);

    // Replaying an identical completion does not notify again.
    lastLiveThreads.delete(envId);
    collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: true,
          threads: [running],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: {},
      now: now + 300_000,
    });
    const replay = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: true,
          threads: [finishedLater],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: {},
      now: now + 301_000,
    });
    expect(replay.alerts).toEqual([]);
  });

  it("stays quiet when a subagent or delegated task finishes but still alerts its questions", () => {
    const subagent: ThreadAlertRow = {
      ...running,
      lineage: {
        rootThreadId: running.id,
        parentThreadId: running.id,
        relationshipToParent: "subagent",
      },
    };
    const delegated: ThreadAlertRow = {
      ...running,
      id: ThreadId.make("delegated"),
      delegatedFrom: { environmentId: envId, threadId: running.id, title: "Parent" },
    };
    const lastLiveThreads = new Map<EnvironmentId, Map<ThreadId, ThreadAlertRow>>([
      [
        envId,
        new Map([
          [subagent.id, subagent],
          [delegated.id, delegated],
        ]),
      ],
    ]);
    const batch = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: true,
          threads: [
            { ...subagent, status: "completed" },
            {
              ...delegated,
              pendingRuntimeRequest: {
                id: RuntimeRequestId.make("delegated-question"),
                kind: "user_input",
                createdAt: DateTime.makeUnsafe(now),
              },
            },
          ],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys: new Set(),
      preferences: {},
      now,
    });
    expect(batch.alerts.map((alert) => [alert.threadId, alert.kind])).toEqual([
      [delegated.id, "input"],
    ]);
    expect(batch.completedEnvironmentIds).toEqual([envId]);
  });

  it("respects per-kind toggles and remote push ownership while still tracking completions", () => {
    const lastLiveThreads = new Map<EnvironmentId, Map<ThreadId, ThreadAlertRow>>([
      [envId, new Map([[running.id, running]])],
    ]);
    const deliveredAlertKeys = new Set<string>();
    const mutedCompletion = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: true,
          threads: [{ ...running, status: "completed", updatedAt: DateTime.makeUnsafe(now) }],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: { notificationKinds: { completion: false, failure: true } },
      now,
    });
    expect(mutedCompletion.alerts).toEqual([]);
    expect(mutedCompletion.completedEnvironmentIds).toEqual([envId]);

    expect(notificationEnabled({ notificationsOnlyWhenNeeded: true }, "completion")).toBe(false);
    expect(notificationEnabled({ notificationsOnlyWhenNeeded: true }, "failure")).toBe(true);
    expect(notificationEnabled({ notificationsOnlyWhenNeeded: true }, "approval")).toBe(true);
    expect(notificationEnabled({ notificationsOnlyWhenNeeded: true }, "input")).toBe(true);

    const onlyNeededEnv = EnvironmentId.make("env-only-needed");
    const questionThread: ThreadAlertRow = {
      ...running,
      id: ThreadId.make("thread-question"),
      title: "Question",
    };
    const failedThread: ThreadAlertRow = {
      ...running,
      id: ThreadId.make("thread-failed"),
      title: "Failed",
    };
    lastLiveThreads.set(
      onlyNeededEnv,
      new Map([
        [running.id, running],
        [questionThread.id, questionThread],
        [failedThread.id, failedThread],
      ]),
    );
    const onlyNeededBatch = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: onlyNeededEnv,
          isLive: true,
          threads: [
            { ...running, status: "completed", updatedAt: DateTime.makeUnsafe(now) },
            {
              ...questionThread,
              pendingRuntimeRequest: {
                id: RuntimeRequestId.make("req-needed"),
                kind: "user_input",
                createdAt: DateTime.makeUnsafe(now),
              },
            },
            {
              ...failedThread,
              latestRunId: RunId.make("run-failed"),
              status: "failed",
              updatedAt: DateTime.makeUnsafe(now),
            },
          ],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: { notificationsOnlyWhenNeeded: true },
      now,
    });
    expect(onlyNeededBatch.alerts.map((alert) => [alert.threadId, alert.kind])).toEqual([
      [questionThread.id, "input"],
      [failedThread.id, "failure"],
    ]);
    expect(onlyNeededBatch.completedEnvironmentIds).toEqual([onlyNeededEnv]);

    const secondEnv = EnvironmentId.make("env-2");
    lastLiveThreads.set(secondEnv, new Map([[running.id, running]]));
    const pushOwned = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: secondEnv,
          isLive: true,
          threads: [
            {
              ...running,
              latestRunId: RunId.make("run-2"),
              status: "failed",
              updatedAt: DateTime.makeUnsafe(now),
            },
          ],
          remotePushHandlesAlerts: true,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: {},
      now,
    });
    expect(pushOwned.alerts).toEqual([]);
    expect(pushOwned.completedEnvironmentIds).toEqual([secondEnv]);
    // Env-1 dropped from active sources is cleaned out of cache.
    expect(lastLiveThreads.has(envId)).toBe(false);
  });

  it("skips alerts for already-handled threads while recording dedup and completedEnvs", () => {
    const lastLiveThreads = new Map<EnvironmentId, Map<ThreadId, ThreadAlertRow>>([
      [envId, new Map([[running.id, running]])],
    ]);
    const deliveredAlertKeys = new Set<string>();
    const visitedFinish: ThreadAlertRow = {
      ...running,
      status: "completed",
      latestRunCompletedAt: DateTime.makeUnsafe(now),
      lastVisitedAt: DateTime.makeUnsafe(now),
      updatedAt: DateTime.makeUnsafe(now),
    };
    const batch = collectThreadNotificationEvents({
      sources: [
        {
          environmentId: envId,
          isLive: true,
          threads: [visitedFinish],
          remotePushHandlesAlerts: false,
        },
      ],
      lastLiveThreads,
      deliveredAlertKeys,
      preferences: {},
      now,
    });
    expect(batch.alerts).toEqual([]);
    expect(batch.completedEnvironmentIds).toEqual([envId]);
    expect(deliveredAlertKeys.has(`${envId}|${running.id}|completion|run:completed`)).toBe(true);
  });
});

describe("thread notification sweep", () => {
  const env1 = EnvironmentId.make("env-1");
  const env2 = EnvironmentId.make("env-2");
  const t1 = ThreadId.make("thread-1");
  const t2 = ThreadId.make("thread-2");
  const t3 = ThreadId.make("thread-3");

  const makeRow = (id: ThreadId, overrides: Partial<ThreadAlertRow> = {}): ThreadAlertRow => ({
    ...running,
    id,
    status: "completed",
    latestRunCompletedAt: DateTime.makeUnsafe(now),
    ...overrides,
  });

  it("builds deterministic per-thread identifiers", () => {
    expect(threadNotificationIdentifier(env1, t1)).toBe(threadNotificationIdentifier(env1, t1));
    expect(threadNotificationIdentifier(env1, t1)).not.toBe(threadNotificationIdentifier(env1, t2));
  });

  it("dismisses handled, on-screen active, archived, and gone threads while protecting non-live envs and non-thread cards", () => {
    const foreignTag = `t3-agent-alert-thread:${JSON.stringify([env1, t2])}`;
    const foreignT2 = `expo-notifications://foreign_notifications?tag=${encodeURIComponent(foreignTag)}&id=0`;
    const notifications = [
      {
        request: {
          identifier: "local-handled",
          content: { data: { environmentId: env1, threadId: t1 } },
        },
      },
      {
        request: {
          identifier: foreignT2,
          content: {},
        },
      },
      {
        request: {
          identifier: "ios-gone",
          content: { data: { deepLink: `/threads/${env1}/${t3}` } },
        },
      },
      {
        request: {
          identifier: "offline-env",
          content: { data: { environmentId: env2, threadId: t1 } },
        },
      },
      {
        request: {
          identifier: "usage-alert",
          content: { data: { glasscodeUsageAlert: true } },
        },
      },
      {
        request: {
          identifier: "expo-notifications://foreign_notifications?tag=t3-agent-activity&id=73001",
          content: {},
        },
      },
      {
        request: {
          identifier: "expo-notifications://foreign_notifications?id=73002",
          content: {},
        },
      },
    ];

    // t1 is visited, t2 is unread (kept), t3 is gone from live env1, env2 is not live (kept).
    expect(
      presentedThreadNotificationsToDismiss({
        notifications,
        sources: [
          {
            environmentId: env1,
            isLive: true,
            threads: [
              makeRow(t1, { lastVisitedAt: DateTime.makeUnsafe(now) }),
              makeRow(t2, { lastVisitedAt: null }),
            ],
          },
          {
            environmentId: env2,
            isLive: false,
            threads: [makeRow(t1, { settledOverride: "settled" })],
          },
        ],
        appActive: false,
        deepLinkOnScreen: `/threads/${env1}/${t2}`,
      }),
    ).toEqual(["local-handled", "ios-gone"]);

    // When app is active and t2 is on screen, foreignT2 is dismissed too.
    expect(
      presentedThreadNotificationsToDismiss({
        notifications,
        sources: [
          {
            environmentId: env1,
            isLive: true,
            threads: [
              makeRow(t1, { lastVisitedAt: null }),
              makeRow(t2, { lastVisitedAt: null }),
              makeRow(t3, { archivedAt: DateTime.makeUnsafe(now) }),
            ],
          },
        ],
        appActive: true,
        deepLinkOnScreen: `/threads/${env1}/${t2}`,
      }),
    ).toEqual([foreignT2, "ios-gone"]);
  });

  it("triggers sweeps only on live transitions, handled flips, thread removal, or within the post-alert window", () => {
    const previousLiveHandled = new Map<EnvironmentId, Map<ThreadId, boolean>>();
    const unread = makeRow(t1, { lastVisitedAt: null });
    const handled = makeRow(t1, { lastVisitedAt: DateTime.makeUnsafe(now) });

    // Environment becomes live -> sweep.
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [unread] }],
        previousLiveHandled,
        lastAlertPresentedAt: -Infinity,
        now,
      }),
    ).toBe(true);

    // Streaming tick with no state change -> no sweep.
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [{ ...unread }] }],
        previousLiveHandled,
        lastAlertPresentedAt: -Infinity,
        now: now + 200,
      }),
    ).toBe(false);

    // Within 10s after presenting an alert -> sweep.
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [{ ...unread }] }],
        previousLiveHandled,
        lastAlertPresentedAt: now,
        now: now + POST_ALERT_SWEEP_WINDOW_MS,
      }),
    ).toBe(true);

    // After the 10s window -> no sweep.
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [{ ...unread }] }],
        previousLiveHandled,
        lastAlertPresentedAt: now,
        now: now + POST_ALERT_SWEEP_WINDOW_MS + 1,
      }),
    ).toBe(false);

    // Thread flips to handled -> sweep once, not again on subsequent ticks.
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [handled] }],
        previousLiveHandled,
        lastAlertPresentedAt: -Infinity,
        now: now + 20_000,
      }),
    ).toBe(true);
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [{ ...handled }] }],
        previousLiveHandled,
        lastAlertPresentedAt: -Infinity,
        now: now + 21_000,
      }),
    ).toBe(false);

    // Thread disappears -> sweep.
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [] }],
        previousLiveHandled,
        lastAlertPresentedAt: -Infinity,
        now: now + 22_000,
      }),
    ).toBe(true);

    // Disconnect does not sweep; reconnect becoming live sweeps again.
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: false, threads: null }],
        previousLiveHandled,
        lastAlertPresentedAt: -Infinity,
        now: now + 23_000,
      }),
    ).toBe(false);
    expect(
      evaluateThreadNotificationSweepTrigger({
        sources: [{ environmentId: env1, isLive: true, threads: [unread] }],
        previousLiveHandled,
        lastAlertPresentedAt: -Infinity,
        now: now + 24_000,
      }),
    ).toBe(true);
  });
});

describe("usage notifications", () => {
  const window = { checkedAt: now - 10_000, usedPercent: 89, resetsAt: now + 3_600_000 };

  it("formats friendly provider labels without leaking account emails or raw driver ids", () => {
    expect(formatUsageProviderLabel("claudeAgent", null, "claudeAgent")).toBe("Claude");
    expect(formatUsageProviderLabel("codex", "user@example.com", null)).toBe("Codex");
    expect(formatUsageProviderLabel("claudeAgent", "Work Claude", null)).toBe("Work Claude");
  });

  it("alerts only on fresh crossings and sends just the reached alert when skipping past 90%", () => {
    const near = { ...window, usedPercent: 91, checkedAt: now };
    const reached = { ...near, usedPercent: 100, checkedAt: now + 1000 };
    expect(usageThresholdNotification(undefined, near, now)).toBeNull();
    expect(usageThresholdNotification(window, near, now)).toBe("limitNear");
    expect(usageThresholdNotification(near, reached, now + 1000)).toBe("limitReached");
    expect(usageThresholdNotification(window, reached, now + 1000)).toBe("limitReached");
    expect(
      usageThresholdNotification(window, { ...near, checkedAt: window.checkedAt }, now),
    ).toBeNull();
    expect(usageThresholdNotification(window, near, now + 16 * 60_000)).toBeNull();
  });

  it("plans 1-hour, 30-minute, and reset alerts with minute-bucket stability", () => {
    expect(usageResetNotifications({ ...window, resetsAt: now + 7_200_000 }, now)).toEqual([
      { kind: "resetReminderHour", at: now + 3_600_000 },
      { kind: "resetReminder", at: now + 5_400_000 },
      { kind: "resetDue", at: now + 7_200_000 },
    ]);
    expect(usageResetNotifications(window, now)).toEqual([
      { kind: "resetReminder", at: now + 1_800_000 },
      { kind: "resetDue", at: now + 3_600_000 },
    ]);
    // Minor server clock jitter around the same minute produces identical timestamps.
    expect(usageResetNotifications({ ...window, resetsAt: now + 3_600_000 - 12_000 }, now)).toEqual(
      [
        { kind: "resetReminder", at: now + 1_800_000 },
        { kind: "resetDue", at: now + 3_600_000 },
      ],
    );
    expect(usageResetNotifications({ ...window, resetsAt: now + 3_600_000 + 18_000 }, now)).toEqual(
      [
        { kind: "resetReminder", at: now + 1_800_000 },
        { kind: "resetDue", at: now + 3_600_000 },
      ],
    );
    expect(usageResetNotifications(window, now + 1_800_001)).toEqual([
      { kind: "resetDue", at: now + 3_600_000 },
    ]);
    expect(usageResetNotifications(window, now + 3_600_000)).toEqual([]);
    expect(usageResetNotifications({ ...window, usedPercent: 0 }, now)).toEqual([]);
  });

  it("builds deterministic per-window threshold identifiers and sweeps presented usage alerts", () => {
    expect(usageThresholdNotificationIdentifier('["acct","5h"]')).toBe(
      usageThresholdNotificationIdentifier('["acct","5h"]'),
    );
    expect(usageThresholdNotificationIdentifier('["acct","5h"]')).not.toBe(
      usageThresholdNotificationIdentifier('["acct","7d"]'),
    );

    const notifications = [
      {
        request: {
          identifier: "reset-w1-old",
          content: {
            data: {
              glasscodeUsageAlert: true,
              glasscodeUsageResetKind: "resetReminderHour",
              glasscodeUsageWindowKey: "w1",
              glasscodeUsageResetAt: 1_000,
            },
          },
        },
      },
      {
        request: {
          identifier: "reset-w1-mid",
          content: {
            data: {
              glasscodeUsageAlert: true,
              glasscodeUsageResetKind: "resetReminder",
              glasscodeUsageWindowKey: "w1",
              glasscodeUsageResetAt: 2_000,
            },
          },
        },
      },
      {
        request: {
          identifier: "reset-w1-newest",
          content: {
            data: {
              glasscodeUsageAlert: true,
              glasscodeUsageResetKind: "resetDue",
              glasscodeUsageWindowKey: "w1",
              glasscodeUsageResetAt: 3_000,
            },
          },
        },
      },
      {
        request: {
          identifier: "reset-w2-only",
          content: {
            data: {
              glasscodeUsageAlert: true,
              glasscodeUsageResetKind: "resetDue",
              glasscodeUsageWindowKey: "w2",
              glasscodeUsageResetAt: 1_500,
            },
          },
        },
      },
      {
        request: {
          identifier: "threshold-w1",
          content: {
            data: {
              glasscodeUsageAlert: true,
            },
          },
        },
      },
      {
        request: {
          identifier: "thread-alert",
          content: {
            data: {
              environmentId: "env-1",
              threadId: "thread-1",
            },
          },
        },
      },
    ];

    // Background / open-app dedup keeps newest reset per window and keeps threshold + non-usage alerts.
    expect(presentedUsageNotificationsToDismiss({ notifications, dismissAll: false })).toEqual([
      "reset-w1-old",
      "reset-w1-mid",
    ]);

    // Becoming active dismisses all presented usage alerts and leaves thread alerts untouched.
    expect(presentedUsageNotificationsToDismiss({ notifications, dismissAll: true })).toEqual([
      "reset-w1-old",
      "reset-w1-mid",
      "reset-w1-newest",
      "reset-w2-only",
      "threshold-w1",
    ]);
  });
});
