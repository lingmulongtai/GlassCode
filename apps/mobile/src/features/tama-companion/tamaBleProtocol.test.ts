import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTamaDetailPayload,
  buildTamaStatePayload,
  computeTamaPetMood,
  parseTamaDeviceCommand,
} from "./tamaBleProtocol";

const ENV_A = "env-a" as EnvironmentId;

function makeAccount(overrides: Partial<LimitAccount> = {}): LimitAccount {
  return {
    key: "codex:default",
    driver: "codex",
    displayName: "Codex",
    sourceLabel: undefined,
    accentColor: undefined,
    limits: {
      checkedAt: "2026-12-30T16:00:00.000Z",
      needsUsageAccess: false,
      windows: [
        {
          id: "5h",
          kind: "session",
          label: "5-hour",
          usedPercent: 32,
          resetsAt: "2026-12-30T18:00:00.000Z",
          windowDurationMins: 300,
        },
      ],
    },
    ...overrides,
  } as unknown as LimitAccount;
}

describe("tamaBleProtocol", () => {
  it("prioritizes waiting > running > recent failed > recent done > idle", () => {
    const now = Date.parse("2026-12-30T16:00:10.000Z");
    expect(
      computeTamaPetMood(
        [
          {
            archivedAt: null,
            deletedAt: null,
            pendingRuntimeRequest: null,
            status: "completed",
            latestRunCompletedAt: "2026-12-30T16:00:05.000Z" as never,
          },
        ],
        now,
      ),
    ).toBe("done");

    expect(
      computeTamaPetMood(
        [
          {
            archivedAt: null,
            deletedAt: null,
            pendingRuntimeRequest: null,
            status: "running",
            latestRunCompletedAt: null,
          },
          {
            archivedAt: null,
            deletedAt: null,
            pendingRuntimeRequest: { id: "req-1" } as never,
            status: "running",
            latestRunCompletedAt: null,
          },
        ],
        now,
      ),
    ).toBe("waiting");
  });

  it("builds compact Tama3code-compatible state payload and thread environment map", () => {
    const now = Date.parse("2026-12-30T17:00:00.000Z");
    const { payload, threadEnvironmentMap } = buildTamaStatePayload({
      ok: true,
      accounts: [makeAccount()],
      scopedThreads: [
        {
          environmentId: ENV_A,
          thread: {
            id: "thr-1" as ThreadId,
            title: "BLE companion design",
            status: "running",
            pendingRuntimeRequest: null,
            archivedAt: null,
            deletedAt: null,
            updatedAt: "2026-12-30T16:59:00.000Z" as never,
            latestUserMessageAt: "2026-12-30T16:59:30.000Z" as never,
            latestRunCompletedAt: null,
          },
        },
      ],
      pullRequests: [
        {
          repository: "lingmulongtai/GlassCode",
          number: 42,
          title: "Add Tama3code BLE companion",
          isDraft: false,
          checksState: "passing",
          mergeability: "mergeable",
          viewerReviewRequested: true,
          updatedAt: "2026-12-30T16:50:00.000Z" as never,
        },
      ],
      targetThreadId: "latest",
      nowMs: now,
    });

    expect(payload.ok).toBe(true);
    expect(payload.activity).toBe("running");
    expect(payload.providers).toEqual([
      { name: "Codex", windows: [{ label: "5h", used: 32, resetIn: 3600 }] },
    ]);
    expect(payload.threads).toEqual([{ id: "thr-1", t: "BLE companion design", r: 1 }]);
    expect(payload.prs).toEqual([
      { r: "GlassCode", n: 42, t: "Add Tama3code BLE companion", c: "passing", m: 0, rv: 1 },
    ]);
    expect(threadEnvironmentMap.get("thr-1")).toBe(ENV_A);
  });

  it("strips markdown and keeps detail messages within device buffer budget", () => {
    const out = buildTamaDetailPayload({
      threadId: "thr-1",
      title: "Test thread",
      status: "idle",
      messages: [
        { role: "user", text: "Check `foo` and ```ts\nconst x = 1;\n```" },
        { role: "assistant", text: "## Done\n**Fixed** [link](https://example.com)" },
      ],
    });
    expect(out.detail.m).toEqual([
      ["u", "Check foo and [code]"],
      ["a", "Done\nFixed link"],
    ]);
  });

  it("parses device control commands", () => {
    expect(parseTamaDeviceCommand("@@SYNC")).toEqual({ kind: "sync" });
    expect(parseTamaDeviceCommand("@@DETAIL thr-99")).toEqual({
      kind: "detail",
      threadId: "thr-99",
    });
    expect(parseTamaDeviceCommand("@@TARGET latest")).toEqual({
      kind: "target",
      targetId: "latest",
    });
  });
});
