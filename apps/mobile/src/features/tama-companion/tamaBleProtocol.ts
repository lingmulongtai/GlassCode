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
  readonly threads: ReadonlyArray<TamaThreadPayload>;
  readonly target: string;
  readonly prs: ReadonlyArray<TamaPrPayload>;
  readonly providers: ReadonlyArray<TamaProviderPayload>;
}

export interface TamaDetailPayload {
  readonly detail: {
    readonly id: string;
    readonly t?: string;
    readonly st?: string;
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

export type TamaDeviceCommand =
  | { readonly kind: "sync" }
  | { readonly kind: "pong" }
  | { readonly kind: "detail"; readonly threadId: string }
  | { readonly kind: "target"; readonly targetId: string }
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
    >
  >,
  nowMs: number,
): TamaPetMood {
  const live = threads.filter((t) => !t.archivedAt && !t.deletedAt);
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
        used: typeof w.usedPercent === "number" && Number.isFinite(w.usedPercent) ? w.usedPercent : -1,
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
  >;
}

export function buildTamaThreadsPayload(
  scopedThreads: ReadonlyArray<ScopedThreadForTama>,
): {
  readonly threads: TamaThreadPayload[];
  readonly threadEnvironmentMap: Map<string, EnvironmentId>;
} {
  const live = scopedThreads
    .filter(({ thread }) => !thread.archivedAt && !thread.deletedAt)
    .sort((a, b) => {
      const aStamp = epochMillis(a.thread.latestUserMessageAt) || epochMillis(a.thread.updatedAt);
      const bStamp = epochMillis(b.thread.latestUserMessageAt) || epochMillis(b.thread.updatedAt);
      return bStamp - aStamp;
    });

  const threadEnvironmentMap = new Map<string, EnvironmentId>();
  for (const entry of live) {
    if (!threadEnvironmentMap.has(entry.thread.id)) {
      threadEnvironmentMap.set(entry.thread.id, entry.environmentId);
    }
  }

  const threads: TamaThreadPayload[] = live.slice(0, 8).map(({ thread }) => ({
    id: thread.id,
    t: [...(thread.title || "")].slice(0, 36).join(""),
    r: isThreadRunningForTama(thread) ? 1 : 0,
  }));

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
  readonly nowMs?: number;
}): {
  readonly payload: TamaStatePayload;
  readonly threadEnvironmentMap: Map<string, EnvironmentId>;
} {
  const nowMs = params.nowMs ?? Date.now();
  const { threads, threadEnvironmentMap } = buildTamaThreadsPayload(params.scopedThreads);
  const activity = computeTamaPetMood(
    params.scopedThreads.map((entry) => entry.thread),
    nowMs,
  );
  const providers = buildTamaProvidersPayload(params.accounts, nowMs);
  const prs = buildTamaPrsPayload(params.pullRequests);

  return {
    payload: {
      ok: params.ok,
      activity,
      threads,
      target: params.targetThreadId || "latest",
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
  readonly messages: ReadonlyArray<Pick<OrchestrationV2ConversationMessage, "role" | "text">>;
}): TamaDetailPayload {
  const messagesOut: Array<readonly ["u" | "a", string]> = [];
  let budget = 1400;

  for (const msg of [...params.messages].reverse()) {
    if (msg.role !== "user" && msg.role !== "assistant") continue;
    let text = stripMarkdownForTama(msg.text || "");
    if (!text) continue;
    const chars = [...text];
    const cap = Math.min(500, budget);
    if (chars.length > cap) {
      text = `${chars.slice(0, Math.max(0, cap - 1)).join("")}…`;
    }
    messagesOut.unshift([msg.role === "user" ? "u" : "a", text]);
    budget -= Math.min(chars.length, cap);
    if (budget < 40 || messagesOut.length >= 12) break;
  }

  return {
    detail: {
      id: params.threadId,
      t: [...(params.title || "")].slice(0, 60).join(""),
      st: params.status || "",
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
  if (trimmed.startsWith("@@DETAIL ")) {
    const threadId = trimmed.slice(9).trim();
    if (threadId) return { kind: "detail", threadId };
  }
  if (trimmed.startsWith("@@TARGET ")) {
    const targetId = trimmed.slice(9).trim();
    if (targetId) return { kind: "target", targetId };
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
