import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTamaDetailPayload,
  buildTamaOtaAbortCommand,
  buildTamaOtaBeginCommand,
  buildTamaOtaFinishCommand,
  buildTamaOtaInfoCommand,
  buildTamaOtaSyncCommand,
  buildTamaStatePayload,
  buildTamaVoicePayload,
  computeTamaPetMood,
  decodeTamaOtaChunkFrame,
  encodeTamaOtaChunkFrame,
  encodeTamaOtaChunkFrameBase64,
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
    expect(payload.threads).toEqual([
      { id: "thr-1", t: "BLE companion design", r: 1, st: "run", ag: "now" },
    ]);
    expect(payload.prs).toEqual([
      { r: "GlassCode", n: 42, t: "Add Tama3code BLE companion", c: "passing", m: 0, rv: 1 },
    ]);
    expect(threadEnvironmentMap.get("thr-1")).toBe(ENV_A);
  });

  it("filters out subagents, remote delegates, workflow runs, and hidden bot threads while ranking unsettled threads across environments", () => {
    const ENV_B = "env-b" as EnvironmentId;
    const { payload } = buildTamaStatePayload({
      ok: true,
      accounts: [],
      scopedThreads: [
        {
          environmentId: ENV_A,
          environmentLabel: "OAP16",
          projectName: "trine",
          thread: {
            id: "sub-1" as ThreadId,
            title: "Subagent task",
            status: "running",
            pendingRuntimeRequest: null,
            archivedAt: null,
            deletedAt: null,
            lineage: { relationshipToParent: "subagent" },
            updatedAt: "2026-12-30T17:00:00.000Z" as never,
            latestUserMessageAt: "2026-12-30T17:00:00.000Z" as never,
            latestRunCompletedAt: null,
          },
        },
        {
          environmentId: ENV_A,
          environmentLabel: "OAP16",
          projectName: "trine",
          thread: {
            id: "del-1" as ThreadId,
            title: "Delegated child",
            status: "running",
            pendingRuntimeRequest: null,
            archivedAt: null,
            deletedAt: null,
            delegatedFrom: { environmentId: ENV_B, threadId: "parent-1" },
            updatedAt: "2026-12-30T16:59:50.000Z" as never,
            latestUserMessageAt: "2026-12-30T16:59:50.000Z" as never,
            latestRunCompletedAt: null,
          },
        },
        {
          environmentId: ENV_A,
          environmentLabel: "OAP16",
          projectName: "Threebot",
          thread: {
            id: "bot-main" as ThreadId,
            title: "Bot Main",
            status: "idle",
            pendingRuntimeRequest: null,
            archivedAt: null,
            deletedAt: null,
            updatedAt: "2026-12-30T16:59:40.000Z" as never,
            latestUserMessageAt: "2026-12-30T16:59:40.000Z" as never,
            latestRunCompletedAt: null,
          },
        },
        {
          environmentId: ENV_A,
          environmentLabel: "OAP16",
          projectName: "GlassCode",
          thread: {
            id: "settled-1" as ThreadId,
            title: "Already settled thread",
            status: "completed",
            pendingRuntimeRequest: null,
            archivedAt: null,
            deletedAt: null,
            settledAt: "2026-12-30T16:59:30.000Z",
            updatedAt: "2026-12-30T16:59:30.000Z" as never,
            latestUserMessageAt: "2026-12-30T16:59:30.000Z" as never,
            latestRunCompletedAt: null,
          },
        },
        {
          environmentId: ENV_B,
          environmentLabel: "OMBP",
          projectName: "Tama3code",
          thread: {
            id: "main-ombp" as ThreadId,
            title: "Firmware UI polish",
            status: "idle",
            pendingRuntimeRequest: null,
            archivedAt: null,
            deletedAt: null,
            settledAt: null,
            updatedAt: "2026-12-30T16:40:00.000Z" as never,
            latestUserMessageAt: "2026-12-30T16:40:00.000Z" as never,
            latestRunCompletedAt: null,
          },
        },
      ],
      pullRequests: [],
      targetThreadId: "bot",
      targetDisplayName: "Bot: Ship",
      hiddenThreadIds: new Set(["bot-main"]),
      nowMs: Date.parse("2026-12-30T17:00:05.000Z"),
    });

    expect(payload.activity).toBe("idle");
    expect(payload.target).toBe("bot");
    expect(payload.tname).toBe("Bot: Ship");
    expect(payload.threads.map((t) => t.id)).toEqual(["main-ombp", "settled-1"]);
    expect(payload.threads[0]).toEqual({
      id: "main-ombp",
      t: "Firmware UI polish",
      r: 0,
      e: "OMBP",
      p: "Tama3code",
      ag: "20m",
    });
  });

  it("includes environment, project, branch, model, and pagination metadata in detail payload", () => {
    const out = buildTamaDetailPayload({
      threadId: "thr-1",
      title: "Test thread",
      status: "running",
      environmentLabel: "OMBP",
      projectName: "Tama3code",
      branch: "main",
      model: "gemini-4-neon",
      limit: 6,
      messages: [
        { role: "user", text: "m1" },
        { role: "assistant", text: "m2" },
        { role: "user", text: "m3" },
        { role: "assistant", text: "m4" },
        { role: "user", text: "m5" },
        { role: "assistant", text: "m6" },
        { role: "user", text: "m7" },
      ],
    });
    expect(out.detail.e).toBe("OMBP");
    expect(out.detail.p).toBe("Tama3code");
    expect(out.detail.b).toBe("main");
    expect(out.detail.md).toBe("gemini-4-neon");
    expect(out.detail.more).toBe(1);
    expect(out.detail.tot).toBe(7);
    expect(out.detail.m?.length).toBe(6);
  });

  it("parses @@DETAIL limit and @@MODEL commands", () => {
    expect(parseTamaDeviceCommand("@@DETAIL thr-99 24")).toEqual({
      kind: "detail",
      threadId: "thr-99",
      limit: 24,
    });
    expect(parseTamaDeviceCommand("@@MODEL ag::gemini-4-neon")).toEqual({
      kind: "model",
      modelId: "ag::gemini-4-neon",
    });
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

  it("parses device control and voice streaming commands", () => {
    expect(parseTamaDeviceCommand("@@SYNC")).toEqual({ kind: "sync" });
    expect(parseTamaDeviceCommand("@@DETAIL thr-99")).toEqual({
      kind: "detail",
      threadId: "thr-99",
    });
    expect(parseTamaDeviceCommand("@@TARGET latest")).toEqual({
      kind: "target",
      targetId: "latest",
    });
    expect(parseTamaDeviceCommand("@@VSTART 12 thr-7")).toEqual({
      kind: "vstart",
      sessionId: 12,
      targetThreadId: "thr-7",
    });
    expect(parseTamaDeviceCommand("@@VSTART 13")).toEqual({
      kind: "vstart",
      sessionId: 13,
      targetThreadId: null,
    });
    expect(parseTamaDeviceCommand("@@VEND 12")).toEqual({ kind: "vend", sessionId: 12 });
    expect(parseTamaDeviceCommand("@@VABORT 12")).toEqual({ kind: "vabort", sessionId: 12 });
    expect(parseTamaDeviceCommand("@@SEND 42 steer")).toEqual({
      kind: "send",
      voiceId: 42,
      mode: "steer",
    });
    expect(parseTamaDeviceCommand("@@CANCEL 42")).toEqual({ kind: "cancel", voiceId: 42 });
  });

  it("builds live and final voice caption payloads", () => {
    expect(
      buildTamaVoicePayload({
        id: 7,
        st: "live",
        committed: "Let's move the review",
        partial: "to Thursday",
        to: "Tama3code",
        run: true,
      }),
    ).toEqual({
      voice: {
        id: 7,
        st: "live",
        c: "Let's move the review",
        p: "to Thursday",
        to: "Tama3code",
        run: 1,
      },
    });
  });

  it("parses @@INFO and @@OTA device protocol lines", () => {
    expect(
      parseTamaDeviceCommand(
        '@@INFO {"fw":"0.2.0","hw":"amoled175","ota":1,"mtu":517,"slot":"ota_0"}',
      ),
    ).toEqual({
      kind: "info",
      info: { fw: "0.2.0", hw: "amoled175", ota: true, mtu: 517, slot: "ota_0" },
    });

    expect(parseTamaDeviceCommand('@@OTA {"st":"ready","chunk":480,"win":16}')).toEqual({
      kind: "ota",
      event: { st: "ready", chunk: 480, win: 16 },
    });
    expect(parseTamaDeviceCommand('@@OTA {"st":"ack","off":7680}')).toEqual({
      kind: "ota",
      event: { st: "ack", off: 7680 },
    });
    expect(parseTamaDeviceCommand('@@OTA {"st":"nak","off":4800}')).toEqual({
      kind: "ota",
      event: { st: "nak", off: 4800 },
    });
    expect(parseTamaDeviceCommand('@@OTA {"st":"done"}')).toEqual({
      kind: "ota",
      event: { st: "done" },
    });
    expect(
      parseTamaDeviceCommand('@@OTA {"st":"err","code":"sha_mismatch","msg":"Bad SHA"}'),
    ).toEqual({
      kind: "ota",
      event: { st: "err", code: "sha_mismatch", msg: "Bad SHA" },
    });
  });

  it("builds OTA control commands and encodes little-endian binary chunk frames", () => {
    expect(JSON.parse(buildTamaOtaInfoCommand())).toEqual({ ota: "info" });
    expect(
      JSON.parse(
        buildTamaOtaBeginCommand({
          size: 1_234_567,
          sha256: "A".repeat(64),
          ver: "0.2.1",
        }),
      ),
    ).toEqual({
      ota: "begin",
      size: 1_234_567,
      sha256: "a".repeat(64),
      ver: "0.2.1",
    });
    expect(JSON.parse(buildTamaOtaSyncCommand())).toEqual({ ota: "sync" });
    expect(JSON.parse(buildTamaOtaFinishCommand())).toEqual({ ota: "finish" });
    expect(JSON.parse(buildTamaOtaAbortCommand())).toEqual({ ota: "abort" });

    const payload = new Uint8Array([0x10, 0x20, 0x30, 0x40, 0x50]);
    const frame = encodeTamaOtaChunkFrame(0x00123456, payload);
    expect(Array.from(frame.subarray(0, 4))).toEqual([0x56, 0x34, 0x12, 0x00]);
    const decoded = decodeTamaOtaChunkFrame(frame);
    expect(decoded?.offset).toBe(0x00123456);
    expect(Array.from(decoded?.payload ?? [])).toEqual([0x10, 0x20, 0x30, 0x40, 0x50]);

    const b64 = encodeTamaOtaChunkFrameBase64(0x00123456, payload);
    expect(Buffer.from(b64, "base64").equals(Buffer.from(frame))).toBe(true);
  });
});
