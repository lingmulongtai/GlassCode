import { EnvironmentId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  collectThreadNotificationEvents,
  formatUsageProviderLabel,
  threadNotificationKind,
  type ThreadAlertRow,
  usageResetNotifications,
  usageThresholdNotification,
} from "./notificationEvents";

const now = Date.parse("2026-01-02T00:00:00Z");
const running: ThreadAlertRow = {
  id: ThreadId.make("thread"),
  title: "Thread",
  status: "running",
  latestRunId: RunId.make("run"),
  updatedAt: DateTime.makeUnsafe(now),
  pendingRuntimeRequest: null,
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
});
