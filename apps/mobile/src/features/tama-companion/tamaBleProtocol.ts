import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import * as DateTime from "effect/DateTime";

export const TAMA_BLE_SERVICE_UUID = "7a6d0001-3c0d-4e5a-9b1f-54616d613301";
export const TAMA_BLE_RX_UUID = "7a6d0002-3c0d-4e5a-9b1f-54616d613301";
export const TAMA_BLE_TX_UUID = "7a6d0003-3c0d-4e5a-9b1f-54616d613301";
export const TAMA_BLE_AUDIO_UUID = "7a6d0004-3c0d-4e5a-9b1f-54616d613301";
export const TAMA_BLE_OTA_UUID = "7a6d0005-3c0d-4e5a-9b1f-54616d613301";

export type TamaPetMood = "idle" | "running" | "waiting" | "done" | "failed";

export interface TamaProviderWindowPayload {
  readonly label: string;
  readonly used: number;
  readonly resetIn: number;
}

export interface TamaProviderPayload {
  readonly name: string;
  readonly windows: ReadonlyArray<TamaProviderWindowPayload>;
}

export interface TamaThreadPayload {
  readonly id: string;
  readonly t: string;
  readonly r: 0 | 1;
  readonly e?: string;
  readonly p?: string;
  readonly st?: string;
  readonly ag?: string;
}

export interface TamaModelOptionPayload {
  readonly id: string;
  readonly l: string;
  readonly r?: number;
}

export interface TamaPrPayload {
  readonly r: string;
  readonly n: number;
  readonly t: string;
  readonly c: string;
  readonly m: 0 | 1;
  readonly rv: 0 | 1;
}

export interface TamaStatePayload {
  readonly ok: boolean;
  readonly activity: TamaPetMood;
  readonly wave?: "idle" | "dozing" | "waving" | "working" | "alert";
  readonly aura?: number;
  readonly threads: ReadonlyArray<TamaThreadPayload>;
  readonly target: string;
  readonly tname?: string;
  readonly model?: string;
  readonly mname?: string;
  readonly models?: ReadonlyArray<TamaModelOptionPayload>;
  readonly prs: ReadonlyArray<TamaPrPayload>;
  readonly providers: ReadonlyArray<TamaProviderPayload>;
}

export interface TamaDetailPayload {
  readonly detail: {
    readonly id: string;
    readonly t?: string;
    readonly st?: string;
    readonly e?: string;
    readonly p?: string;
    readonly b?: string;
    readonly md?: string;
    readonly more?: 0 | 1;
    readonly tot?: number;
    readonly m?: ReadonlyArray<readonly ["u" | "a", string]>;
    readonly err?: string;
  };
}

export interface TamaVoicePayload {
  readonly voice: {
    readonly id: number;
    readonly st: "live" | "text" | "sending" | "sent" | "cancelled" | "error";
    readonly c?: string;
    readonly p?: string;
    readonly text?: string;
    readonly to?: string;
    readonly run?: 0 | 1;
    readonly err?: string;
  };
}

export interface TamaDeviceInfo {
  readonly fw: string;
  readonly hw: string;
  readonly ota: boolean;
  readonly mtu: number;
  readonly slot: string;
  readonly inferredLegacy?: boolean;
}

export type TamaOtaEvent =
  | { readonly st: "ready"; readonly chunk: number; readonly win: number }
  | { readonly st: "ack"; readonly off: number }
  | { readonly st: "nak"; readonly off: number }
  | { readonly st: "done" }
  | { readonly st: "aborted" }
  | { readonly st: "idle" }
  | { readonly st: "err"; readonly code: string; readonly msg: string };

export type TamaDeviceCommand =
  | { readonly kind: "sync" }
  | { readonly kind: "pong" }
  | { readonly kind: "info"; readonly info: TamaDeviceInfo }
  | { readonly kind: "ota"; readonly event: TamaOtaEvent }
  | { readonly kind: "detail"; readonly threadId: string; readonly limit?: number }
  | { readonly kind: "target"; readonly targetId: string }
  | { readonly kind: "model"; readonly modelId: string }
  | { readonly kind: "vstart"; readonly sessionId: number; readonly targetThreadId: string | null }
  | { readonly kind: "vend"; readonly sessionId: number }
  | { readonly kind: "vabort"; readonly sessionId: number }
  | { readonly kind: "send"; readonly voiceId: number; readonly mode: "steer" | "queue" | "" }
  | { readonly kind: "cancel"; readonly voiceId: number }
  | { readonly kind: "unknown"; readonly raw: string };

const RUNNING_STATUSES = new Set(["preparing", "queued", "starting", "running"]);
const SHORT_PROVIDER_NAMES: Readonly<Record<string, string>> = {
  Antigravity: "AG",
  "Claude Code": "Claude",
  "Codex CLI": "Codex",
  "GitHub Copilot": "Copilot",
  "OpenAI Codex": "Codex",
};

function shortProviderName(name: string): string {
  const mapped = SHORT_PROVIDER_NAMES[name];
  if (mapped) return mapped;
  return name.length > 8 ? name.slice(0, 8) : name;
}

function shortWindowLabel(label: string): string {
  return (label || "")
    .replace("Claude & GPT (shared)", "C+GPT")
    .replace("Gemini 4 Argon", "Gem4")
    .replace(/\s*·\s*/g, " ")
    .replace("5-hour", "5h")
    .replace("7-day", "7d")
    .trim()
    .slice(0, 18);
}

function epochMillis(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (value && typeof value === "object") {
    try {
      return DateTime.toEpochMillis(value as DateTime.DateTime);
    } catch {
      return 0;
    }
  }
  return 0;
}

export type TamaFilterableThread = Pick<OrchestrationV2ThreadShell, "archivedAt" | "deletedAt"> & {
  readonly id?: string;
  readonly lineage?: { readonly relationshipToParent?: string | null } | null;
  readonly delegatedFrom?: unknown;
  readonly workflowRun?: unknown;
};

/**
 * Keeps only user-facing primary threads on Tama3code: hides archived/deleted threads,
 * subagents, remote delegates, workflow runs, and optional hidden Threebot threads.
 */
export function isTamaVisibleMainThread(
  thread: TamaFilterableThread,
  hiddenThreadIds?: ReadonlySet<string>,
): boolean {
  if (thread.archivedAt || thread.deletedAt) return false;
  if (thread.lineage?.relationshipToParent === "subagent") return false;
  if (thread.delegatedFrom != null) return false;
  if (thread.workflowRun != null) return false;
  if (thread.id && hiddenThreadIds?.has(thread.id)) return false;
  return true;
}

function shortThreadStatus(
  thread: Pick<OrchestrationV2ThreadShell, "status" | "pendingRuntimeRequest">,
): string {
  if (Boolean(thread.pendingRuntimeRequest) || thread.status === "waiting") return "wait";
  if (RUNNING_STATUSES.has(thread.status)) return "run";
  if (thread.status === "failed") return "fail";
  if (thread.status === "completed") return "done";
  return "";
}

export function isThreadRunningForTama(
  thread: Pick<OrchestrationV2ThreadShell, "status" | "pendingRuntimeRequest">,
): boolean {
  return (
    Boolean(thread.pendingRuntimeRequest) ||
    thread.status === "waiting" ||
    RUNNING_STATUSES.has(thread.status)
  );
}

export function computeTamaPetMood(
  threads: ReadonlyArray<
    Pick<
      OrchestrationV2ThreadShell,
      "archivedAt" | "deletedAt" | "pendingRuntimeRequest" | "status" | "latestRunCompletedAt"
    > & {
      readonly lineage?: { readonly relationshipToParent?: string | null } | null;
      readonly delegatedFrom?: unknown;
      readonly workflowRun?: unknown;
    }
  >,
  nowMs: number,
): TamaPetMood {
  const live = threads.filter((t) => isTamaVisibleMainThread(t));
  if (live.some((t) => Boolean(t.pendingRuntimeRequest) || t.status === "waiting")) {
    return "waiting";
  }
  if (live.some((t) => RUNNING_STATUSES.has(t.status))) {
    return "running";
  }
  const recent = (completedAt: unknown, windowMs: number) => {
    const ms = epochMillis(completedAt);
    return ms > 0 && nowMs - ms >= 0 && nowMs - ms < windowMs;
  };
  if (live.some((t) => t.status === "failed" && recent(t.latestRunCompletedAt, 30_000))) {
    return "failed";
  }
  if (live.some((t) => t.status === "completed" && recent(t.latestRunCompletedAt, 15_000))) {
    return "done";
  }
  return "idle";
}

export function buildTamaProvidersPayload(
  accounts: ReadonlyArray<LimitAccount>,
  nowMs: number,
): TamaProviderPayload[] {
  const providers: TamaProviderPayload[] = [];
  let totalWindows = 0;

  for (const account of accounts) {
    if (totalWindows >= 12) break;
    if (account.limits.needsUsageAccess) continue;
    const rawName = account.displayName || account.driver || "?";
    const name = shortProviderName(rawName);
    const rawWindows = account.limits.windows;
    if (!rawWindows.length) continue;

    const windows: TamaProviderWindowPayload[] = [];
    for (const w of rawWindows) {
      if (totalWindows >= 12) break;
      const resetsAtMs = w.resetsAt ? Date.parse(w.resetsAt) : NaN;
      const resetIn = Number.isFinite(resetsAtMs)
        ? Math.max(0, Math.floor((resetsAtMs - nowMs) / 1000))
        : 0;
      windows.push({
        label: shortWindowLabel(w.label),
        used:
          typeof w.usedPercent === "number" && Number.isFinite(w.usedPercent) ? w.usedPercent : -1,
        resetIn,
      });
      totalWindows += 1;
    }
    if (windows.length > 0) {
      providers.push({ name, windows });
    }
  }
  return providers;
}

export interface ScopedThreadForTama {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string;
  readonly projectName?: string;
  readonly thread: Pick<
    OrchestrationV2ThreadShell,
    | "id"
    | "title"
    | "status"
    | "pendingRuntimeRequest"
    | "archivedAt"
    | "deletedAt"
    | "updatedAt"
    | "latestUserMessageAt"
    | "latestRunCompletedAt"
  > & {
    readonly lineage?: { readonly relationshipToParent?: string | null } | null;
    readonly delegatedFrom?: unknown;
    readonly workflowRun?: unknown;
    readonly settledAt?: unknown;
    readonly latestUserAuthoredMessageAt?: unknown;
  };
}

export const TAMA_MAX_THREADS = 16;

function threadActivityStamp(thread: ScopedThreadForTama["thread"]): number {
  return Math.max(
    epochMillis(thread.latestUserAuthoredMessageAt),
    epochMillis(thread.latestUserMessageAt),
    epochMillis(thread.latestRunCompletedAt),
    epochMillis(thread.updatedAt),
  );
}

export function formatTamaRelativeAge(timestampMs: number, nowMs: number): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return "now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay}d`;
  const d = new Date(timestampMs);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function buildTamaThreadsPayload(
  scopedThreads: ReadonlyArray<ScopedThreadForTama>,
  options?: { readonly hiddenThreadIds?: ReadonlySet<string>; readonly nowMs?: number },
): {
  readonly threads: TamaThreadPayload[];
  readonly threadEnvironmentMap: Map<string, EnvironmentId>;
} {
  const hiddenThreadIds = options?.hiddenThreadIds;
  const nowMs = options?.nowMs ?? Date.now();
  const live = scopedThreads
    .filter(({ thread }) => isTamaVisibleMainThread(thread, hiddenThreadIds))
    .sort((a, b) => {
      // Active / running threads and unsettled threads rank above settled history.
      const aRun = isThreadRunningForTama(a.thread) ? 1 : 0;
      const bRun = isThreadRunningForTama(b.thread) ? 1 : 0;
      if (aRun !== bRun) return bRun - aRun;
      const aSettled = a.thread.settledAt != null ? 1 : 0;
      const bSettled = b.thread.settledAt != null ? 1 : 0;
      if (aSettled !== bSettled) return aSettled - bSettled;
      return threadActivityStamp(b.thread) - threadActivityStamp(a.thread);
    });

  const threadEnvironmentMap = new Map<string, EnvironmentId>();
  for (const entry of live) {
    if (!threadEnvironmentMap.has(entry.thread.id)) {
      threadEnvironmentMap.set(entry.thread.id, entry.environmentId);
    }
  }

  const threads: TamaThreadPayload[] = live
    .slice(0, TAMA_MAX_THREADS)
    .map(({ thread, environmentLabel, projectName }) => {
      const st = shortThreadStatus(thread);
      const env = environmentLabel ? [...environmentLabel.trim()].slice(0, 12).join("") : "";
      const proj = projectName ? [...projectName.trim()].slice(0, 18).join("") : "";
      const ag = formatTamaRelativeAge(threadActivityStamp(thread), nowMs);
      return {
        id: thread.id,
        t: [...(thread.title || "")].slice(0, 36).join(""),
        r: isThreadRunningForTama(thread) ? 1 : 0,
        ...(env ? { e: env } : {}),
        ...(proj ? { p: proj } : {}),
        ...(st ? { st } : {}),
        ...(ag ? { ag } : {}),
      };
    });

  return { threads, threadEnvironmentMap };
}

export function buildTamaPrsPayload(
  entries: ReadonlyArray<
    Pick<
      PullRequestListEntry,
      | "repository"
      | "number"
      | "title"
      | "isDraft"
      | "checksState"
      | "mergeability"
      | "viewerReviewRequested"
      | "updatedAt"
    >
  >,
): TamaPrPayload[] {
  return [...entries]
    .sort((a, b) => epochMillis(b.updatedAt) - epochMillis(a.updatedAt))
    .slice(0, 8)
    .map((p) => ({
      r: (p.repository.split("/").pop() || p.repository).slice(0, 22),
      n: p.number,
      t: [...(p.title || "")].slice(0, 60).join(""),
      c: p.isDraft ? "draft" : p.checksState || "",
      m: p.mergeability === "conflicting" ? 1 : 0,
      rv: p.viewerReviewRequested ? 1 : 0,
    }));
}

export function buildTamaStatePayload(params: {
  readonly ok: boolean;
  readonly accounts: ReadonlyArray<LimitAccount>;
  readonly scopedThreads: ReadonlyArray<ScopedThreadForTama>;
  readonly pullRequests: ReadonlyArray<
    Pick<
      PullRequestListEntry,
      | "repository"
      | "number"
      | "title"
      | "isDraft"
      | "checksState"
      | "mergeability"
      | "viewerReviewRequested"
      | "updatedAt"
    >
  >;
  readonly targetThreadId: string;
  readonly targetDisplayName?: string;
  readonly voiceModelSelection?: string;
  readonly voiceModelDisplayName?: string;
  readonly modelOptions?: ReadonlyArray<TamaModelOptionPayload>;
  readonly hiddenThreadIds?: ReadonlySet<string>;
  readonly wave?: "idle" | "dozing" | "waving" | "working" | "alert";
  readonly aura?: number;
  readonly nowMs?: number;
}): {
  readonly payload: TamaStatePayload;
  readonly threadEnvironmentMap: Map<string, EnvironmentId>;
} {
  const nowMs = params.nowMs ?? Date.now();
  const { threads, threadEnvironmentMap } = buildTamaThreadsPayload(params.scopedThreads, {
    hiddenThreadIds: params.hiddenThreadIds,
    nowMs,
  });
  const activity = computeTamaPetMood(
    params.scopedThreads.map((entry) => entry.thread),
    nowMs,
  );
  const providers = buildTamaProvidersPayload(params.accounts, nowMs);
  const prs = buildTamaPrsPayload(params.pullRequests);
  const tname = params.targetDisplayName
    ? [...params.targetDisplayName.trim()].slice(0, 32).join("")
    : "";
  const mname = params.voiceModelDisplayName
    ? [...params.voiceModelDisplayName.trim()].slice(0, 24).join("")
    : "";

  return {
    payload: {
      ok: params.ok,
      activity,
      ...(params.wave ? { wave: params.wave } : {}),
      ...(typeof params.aura === "number" ? { aura: Math.round(params.aura * 100) / 100 } : {}),
      threads,
      target: params.targetThreadId || "bot",
      ...(tname ? { tname } : {}),
      ...(params.voiceModelSelection ? { model: params.voiceModelSelection } : {}),
      ...(mname ? { mname } : {}),
      ...(params.modelOptions && params.modelOptions.length > 0
        ? { models: params.modelOptions.slice(0, 12) }
        : {}),
      prs,
      providers,
    },
    threadEnvironmentMap,
  };
}

export function stripMarkdownForTama(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, "[code]")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*|__|^#+\s*/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildTamaDetailPayload(params: {
  readonly threadId: string;
  readonly title: string;
  readonly status: string;
  readonly environmentLabel?: string;
  readonly projectName?: string;
  readonly branch?: string | null;
  readonly model?: string | null;
  readonly limit?: number;
  readonly messages: ReadonlyArray<Pick<OrchestrationV2ConversationMessage, "role" | "text">>;
}): TamaDetailPayload {
  const maxMsgs = Math.max(6, Math.min(36, Math.floor(params.limit ?? 12)));
  const messagesOut: Array<readonly ["u" | "a", string]> = [];
  let budget = maxMsgs > 12 ? 3800 : 1800;

  const usable = params.messages
    .filter((msg) => msg.role === "user" || msg.role === "assistant")
    .map((msg) => ({
      role: msg.role as "user" | "assistant",
      text: stripMarkdownForTama(msg.text || ""),
    }))
    .filter((msg) => msg.text.length > 0);

  for (const msg of [...usable].reverse()) {
    let text = msg.text;
    const chars = [...text];
    const cap = Math.min(maxMsgs > 12 ? 420 : 500, budget);
    if (chars.length > cap) {
      text = `${chars.slice(0, Math.max(0, cap - 1)).join("")}…`;
    }
    messagesOut.unshift([msg.role === "user" ? "u" : "a", text]);
    budget -= Math.min(chars.length, cap);
    if (budget < 40 || messagesOut.length >= maxMsgs) break;
  }

  const hasMore = messagesOut.length < usable.length;
  const env = params.environmentLabel
    ? [...params.environmentLabel.trim()].slice(0, 16).join("")
    : "";
  const proj = params.projectName ? [...params.projectName.trim()].slice(0, 22).join("") : "";
  const branch = params.branch ? [...params.branch.trim()].slice(0, 28).join("") : "";
  const model = params.model ? [...params.model.trim()].slice(0, 28).join("") : "";

  return {
    detail: {
      id: params.threadId,
      t: [...(params.title || "")].slice(0, 60).join(""),
      st: params.status || "",
      ...(env ? { e: env } : {}),
      ...(proj ? { p: proj } : {}),
      ...(branch ? { b: branch } : {}),
      ...(model ? { md: model } : {}),
      ...(hasMore ? { more: 1 as const } : { more: 0 as const }),
      tot: usable.length,
      m: messagesOut,
    },
  };
}

export function buildTamaVoicePayload(params: {
  readonly id: number;
  readonly st: "live" | "text" | "sending" | "sent" | "cancelled" | "error";
  readonly committed?: string;
  readonly partial?: string;
  readonly text?: string;
  readonly to?: string;
  readonly run?: boolean;
  readonly err?: string;
}): TamaVoicePayload {
  return {
    voice: {
      id: params.id,
      st: params.st,
      ...(params.committed !== undefined ? { c: params.committed.slice(0, 900) } : {}),
      ...(params.partial !== undefined ? { p: params.partial.slice(0, 420) } : {}),
      ...(params.text !== undefined ? { text: params.text.slice(0, 1400) } : {}),
      ...(params.to !== undefined ? { to: [...params.to].slice(0, 48).join("") } : {}),
      ...(params.run !== undefined ? { run: params.run ? 1 : 0 } : {}),
      ...(params.err !== undefined ? { err: params.err.slice(0, 60) } : {}),
    },
  };
}

export function parseTamaDeviceCommand(line: string): TamaDeviceCommand {
  const trimmed = line.trim();
  if (trimmed === "@@SYNC") return { kind: "sync" };
  if (trimmed === "@@PONG") return { kind: "pong" };
  if (trimmed.startsWith("@@INFO ")) {
    const info = parseTamaInfoJson(trimmed.slice(7).trim());
    if (info) return { kind: "info", info };
  }
  if (trimmed.startsWith("@@OTA ")) {
    const event = parseTamaOtaJson(trimmed.slice(6).trim());
    if (event) return { kind: "ota", event };
  }
  if (trimmed.startsWith("@@DETAIL ")) {
    const parts = trimmed.slice(9).trim().split(/\s+/);
    const threadId = parts[0] ?? "";
    const parsedLimit = parts[1] ? Number.parseInt(parts[1], 10) : NaN;
    if (threadId) {
      return {
        kind: "detail",
        threadId,
        ...(Number.isFinite(parsedLimit) && parsedLimit > 0 ? { limit: parsedLimit } : {}),
      };
    }
  }
  if (trimmed.startsWith("@@TARGET ")) {
    const targetId = trimmed.slice(9).trim();
    if (targetId) return { kind: "target", targetId };
  }
  if (trimmed.startsWith("@@MODEL ")) {
    const modelId = trimmed.slice(8).trim();
    if (modelId) return { kind: "model", modelId };
  }
  if (trimmed.startsWith("@@VSTART ")) {
    const parts = trimmed.slice(9).trim().split(/\s+/);
    const sessionId = Number.parseInt(parts[0] ?? "", 10);
    if (Number.isFinite(sessionId) && sessionId > 0) {
      const targetThreadId = parts.slice(1).join(" ").trim() || null;
      return { kind: "vstart", sessionId, targetThreadId };
    }
  }
  if (trimmed.startsWith("@@VEND ")) {
    const sessionId = Number.parseInt(trimmed.slice(7).trim(), 10);
    if (Number.isFinite(sessionId) && sessionId > 0) {
      return { kind: "vend", sessionId };
    }
  }
  if (trimmed.startsWith("@@VABORT ")) {
    const sessionId = Number.parseInt(trimmed.slice(9).trim(), 10);
    if (Number.isFinite(sessionId) && sessionId > 0) {
      return { kind: "vabort", sessionId };
    }
  }
  if (trimmed.startsWith("@@SEND ")) {
    const parts = trimmed.slice(7).trim().split(/\s+/);
    const voiceId = Number.parseInt(parts[0] ?? "", 10);
    const rawMode = parts[1] ?? "";
    const mode = rawMode === "steer" || rawMode === "queue" ? rawMode : "";
    if (Number.isFinite(voiceId) && voiceId > 0) {
      return { kind: "send", voiceId, mode };
    }
  }
  if (trimmed.startsWith("@@CANCEL ")) {
    const voiceId = Number.parseInt(trimmed.slice(9).trim(), 10);
    if (Number.isFinite(voiceId) && voiceId > 0) {
      return { kind: "cancel", voiceId };
    }
  }
  return { kind: "unknown", raw: trimmed };
}

function parseTamaInfoJson(raw: string): TamaDeviceInfo | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const fw = typeof parsed.fw === "string" ? parsed.fw.trim() : "";
    if (!fw) return null;
    const hw = typeof parsed.hw === "string" && parsed.hw.trim() ? parsed.hw.trim() : "amoled175";
    const ota = parsed.ota === true || parsed.ota === 1;
    const mtu =
      typeof parsed.mtu === "number" && Number.isFinite(parsed.mtu) && parsed.mtu > 0
        ? Math.floor(parsed.mtu)
        : 23;
    const slot =
      typeof parsed.slot === "string" && parsed.slot.trim() ? parsed.slot.trim() : "unknown";
    return { fw, hw, ota, mtu, slot };
  } catch {
    return null;
  }
}

function parseTamaOtaJson(raw: string): TamaOtaEvent | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || typeof parsed.st !== "string") return null;
    switch (parsed.st) {
      case "ready": {
        const chunk =
          typeof parsed.chunk === "number" && Number.isFinite(parsed.chunk) && parsed.chunk >= 16
            ? Math.floor(parsed.chunk)
            : 240;
        const win =
          typeof parsed.win === "number" && Number.isFinite(parsed.win) && parsed.win >= 1
            ? Math.floor(parsed.win)
            : 16;
        return { st: "ready", chunk, win };
      }
      case "ack":
      case "nak": {
        const off =
          typeof parsed.off === "number" && Number.isFinite(parsed.off) && parsed.off >= 0
            ? Math.floor(parsed.off)
            : 0;
        return { st: parsed.st, off };
      }
      case "done":
        return { st: "done" };
      case "aborted":
        return { st: "aborted" };
      case "idle":
        return { st: "idle" };
      case "err":
        return {
          st: "err",
          code: typeof parsed.code === "string" && parsed.code ? parsed.code : "unknown",
          msg: typeof parsed.msg === "string" ? parsed.msg : "OTA failed",
        };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function buildTamaOtaInfoCommand(): string {
  return JSON.stringify({ ota: "info" });
}

export function buildTamaOtaBeginCommand(params: {
  readonly size: number;
  readonly sha256: string;
  readonly ver: string;
}): string {
  return JSON.stringify({
    ota: "begin",
    size: Math.floor(params.size),
    sha256: params.sha256.toLowerCase(),
    ver: params.ver.slice(0, 23),
  });
}

export function buildTamaOtaSyncCommand(): string {
  return JSON.stringify({ ota: "sync" });
}

export function buildTamaOtaFinishCommand(): string {
  return JSON.stringify({ ota: "finish" });
}

export function buildTamaOtaAbortCommand(): string {
  return JSON.stringify({ ota: "abort" });
}

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]!;
    const hasB1 = i + 1 < len;
    const hasB2 = i + 2 < len;
    const b1 = hasB1 ? bytes[i + 1]! : 0;
    const b2 = hasB2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    out += hasB1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : "=";
    out += hasB2 ? BASE64_ALPHABET[triple & 0x3f] : "=";
  }
  return out;
}

export function encodeTamaOtaChunkFrame(offset: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(4 + payload.length);
  const off = offset >>> 0;
  frame[0] = off & 0xff;
  frame[1] = (off >>> 8) & 0xff;
  frame[2] = (off >>> 16) & 0xff;
  frame[3] = (off >>> 24) & 0xff;
  frame.set(payload, 4);
  return frame;
}

export function encodeTamaOtaChunkFrameBase64(offset: number, payload: Uint8Array): string {
  return uint8ArrayToBase64(encodeTamaOtaChunkFrame(offset, payload));
}

export function decodeTamaOtaChunkFrame(
  frame: Uint8Array,
): { readonly offset: number; readonly payload: Uint8Array } | null {
  if (frame.length <= 4) return null;
  const offset = (frame[0]! | (frame[1]! << 8) | (frame[2]! << 16) | (frame[3]! << 24)) >>> 0;
  return {
    offset,
    payload: frame.subarray(4),
  };
}
