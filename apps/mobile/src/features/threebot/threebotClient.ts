import * as Schema from "effect/Schema";
import type {
  ThreebotAccessState,
  ThreebotAdoptableProject,
  ThreebotBot,
  ThreebotBotPatch,
  ThreebotConversationRef,
  ThreebotCreateBotInput,
  ThreebotDraftContent,
  ThreebotGatewaySettings,
  ThreebotInstructionsFile,
  ThreebotMachineInfo,
  ThreebotMemoryFiles,
  ThreebotMemorySaveResult,
  ThreebotMemoryScope,
  ThreebotMemoryTidyResult,
  ThreebotOpenTask,
  ThreebotPendingDraft,
  ThreebotProbeResult,
  ThreebotReviewedAction,
  ThreebotSessionStatus,
} from "./threebotTypes";

const DEFAULT_TIMEOUT_MS = 12_000;
const PROBE_TIMEOUT_MS = 3_500;

export class ThreebotApiError extends Schema.TaggedError<ThreebotApiError>()("ThreebotApiError", {
  message: Schema.String,
  status: Schema.Number,
  retryAfterSeconds: Schema.optional(Schema.Number),
}) {}

export const isThreebotApiError = Schema.is(ThreebotApiError);

function makeApiError(message: string, status: number, retryAfterSeconds?: number) {
  return new ThreebotApiError({
    message,
    status,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  });
}

export function normalizeThreebotGatewayUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(candidate)) {
    const isTailnetHost = /\.ts\.net(?:[:/]|$)/i.test(candidate);
    const isLocalOrIp =
      /^(?:localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/i.test(
        candidate,
      );
    candidate =
      isTailnetHost && !candidate.includes(":")
        ? `https://${candidate}`
        : isLocalOrIp
          ? `http://${candidate}`
          : `https://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Extracts `name=value` cookie pairs from `Set-Cookie` headers so React Native fetch requests can
 * replay the Threebot session cookie deterministically across HTTP/Tailscale hosts.
 */
export function extractSessionCookieHeader(headers: Headers): string | null {
  const rawList: string[] = [];
  const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === "function") {
    rawList.push(...getSetCookie.call(headers));
  } else {
    const single = headers.get("set-cookie");
    if (single) {
      // Split combined Set-Cookie headers while preserving Expires=Wed, ... commas.
      rawList.push(...single.split(/,(?=\s*[!#$%&'*+\-.^_`|~0-9A-Za-z]+=)/));
    }
  }

  const pairs = new Map<string, string>();
  for (const entry of rawList) {
    const firstPart = entry.split(";")[0]?.trim();
    if (!firstPart) continue;
    const eqIndex = firstPart.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = firstPart.slice(0, eqIndex).trim();
    const value = firstPart.slice(eqIndex + 1).trim();
    if (!name || !value) continue;
    pairs.set(name, value);
  }

  if (pairs.size === 0) return null;
  return [...pairs.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

export function buildBotAvatarUrl(
  baseUrl: string,
  bot: Pick<ThreebotBot, "slug" | "avatarImage" | "avatarHash">,
): string {
  const normalized = normalizeThreebotGatewayUrl(baseUrl) ?? baseUrl.replace(/\/+$/, "");
  if (bot.avatarImage) {
    if (/^https?:\/\//i.test(bot.avatarImage)) return bot.avatarImage;
    if (bot.avatarImage.startsWith("/")) return `${normalized}${bot.avatarImage}`;
  }
  if (bot.avatarHash && /^[a-f0-9]{8,64}$/i.test(bot.avatarHash.trim())) {
    return `${normalized}/api/bots/${encodeURIComponent(bot.slug)}/avatar/${encodeURIComponent(bot.avatarHash.trim())}.webp`;
  }
  return `${normalized}/api/bots/${encodeURIComponent(bot.slug)}/avatar.png`;
}

function parseGatewaySettings(raw: unknown): ThreebotGatewaySettings {
  const record = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rulesRecord =
    record.rules && typeof record.rules === "object"
      ? (record.rules as Record<string, unknown>)
      : {};
  const alwaysAsk = Array.isArray(rulesRecord.alwaysAsk)
    ? rulesRecord.alwaysAsk.filter((entry): entry is string => typeof entry === "string")
    : [];
  const allowWithoutAsking = Array.isArray(rulesRecord.allowWithoutAsking)
    ? rulesRecord.allowWithoutAsking.filter((entry): entry is string => typeof entry === "string")
    : [];
  return {
    userName: typeof record.userName === "string" ? record.userName : "",
    timezone: typeof record.timezone === "string" ? record.timezone : "",
    autoReview: record.autoReview === true,
    chatPermissions: record.chatPermissions === true,
    showToolActivity: record.showToolActivity !== false,
    showChatLimits: record.showChatLimits === true,
    updateChannel: record.updateChannel === "nightly" ? "nightly" : "stable",
    rules: { alwaysAsk, allowWithoutAsking },
  };
}

export interface ThreebotClientOptions {
  readonly baseUrl: string;
  readonly cookieHeader?: string | null;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

export function createThreebotClient(options: ThreebotClientOptions) {
  const baseUrl = normalizeThreebotGatewayUrl(options.baseUrl);
  if (!baseUrl) {
    throw makeApiError("Invalid Threebot gateway URL", 400);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let cookieHeader = options.cookieHeader ?? null;

  async function requestRaw(
    path: string,
    init: {
      readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      readonly body?: unknown;
      readonly allowConflict?: boolean;
    } = {},
  ): Promise<{ readonly status: number; readonly headers: Headers; readonly data: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }

    try {
      const response = await fetchImpl(`${baseUrl}${path}`, {
        method: init.method ?? "GET",
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });
      const updatedCookie = extractSessionCookieHeader(response.headers);
      if (updatedCookie) {
        cookieHeader = updatedCookie;
      }
      const data = await response.json().catch(() => null);
      if (!response.ok && !(init.allowConflict && response.status === 409)) {
        const record = data && typeof data === "object" ? (data as Record<string, unknown>) : null;
        const message =
          (typeof record?.error === "string" && record.error) ||
          (typeof record?.message === "string" && record.message) ||
          `HTTP ${response.status}`;
        const retryAfterRaw = response.headers.get("retry-after");
        const retryAfterSeconds = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : undefined;
        throw makeApiError(
          message,
          response.status,
          Number.isFinite(retryAfterSeconds) ? retryAfterSeconds : undefined,
        );
      }
      return { status: response.status, headers: response.headers, data };
    } catch (error) {
      if (isThreebotApiError(error)) throw error;
      if (error instanceof Error && error.name === "AbortError") {
        throw makeApiError("Threebot gateway timed out", 408);
      }
      throw makeApiError(
        error instanceof Error ? error.message : "Could not reach Threebot gateway",
        0,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    baseUrl,
    getCookieHeader: () => cookieHeader,
    setCookieHeader: (next: string | null) => {
      cookieHeader = next;
    },

    async fetchHealth(): Promise<{ readonly ok: boolean; readonly version: string | null }> {
      const { data } = await requestRaw("/api/health");
      const record = (data ?? {}) as Record<string, unknown>;
      return {
        ok: record.ok === true,
        version: typeof record.version === "string" ? record.version : null,
      };
    },

    async fetchSession(): Promise<ThreebotSessionStatus> {
      const { data } = await requestRaw("/api/session");
      const record = (data ?? {}) as Record<string, unknown>;
      return {
        authenticated: record.authenticated === true,
        passwordRequired: record.passwordRequired === true,
        accessLogin: record.accessLogin === true,
      };
    },

    async login(
      password: string,
    ): Promise<{ readonly ok: boolean; readonly cookieHeader: string | null }> {
      await requestRaw("/api/login", {
        method: "POST",
        body: { password },
      });
      return { ok: true, cookieHeader };
    },

    async fetchSettings(): Promise<ThreebotGatewaySettings> {
      const { data } = await requestRaw("/api/settings");
      return parseGatewaySettings(data);
    },

    async updateSettings(
      patch: Partial<Omit<ThreebotGatewaySettings, "rules">> & {
        readonly rules?: { readonly alwaysAsk?: readonly string[] };
      },
    ): Promise<ThreebotGatewaySettings> {
      const { data } = await requestRaw("/api/settings", {
        method: "PUT",
        body: patch,
      });
      return parseGatewaySettings(data);
    },

    async fetchAccess(): Promise<ThreebotAccessState | null> {
      const { data } = await requestRaw("/api/access");
      return data && typeof data === "object" ? (data as ThreebotAccessState) : null;
    },

    async fetchBots(): Promise<readonly ThreebotBot[]> {
      const { data } = await requestRaw("/api/bots");
      const record = (data ?? {}) as { readonly bots?: unknown };
      return Array.isArray(record.bots) ? (record.bots as ThreebotBot[]) : [];
    },

    async fetchMachines(): Promise<readonly ThreebotMachineInfo[]> {
      const { data } = await requestRaw("/api/machines");
      const record = (data ?? {}) as { readonly machines?: unknown };
      if (!Array.isArray(record.machines)) return [];
      return record.machines
        .filter(
          (entry): entry is Record<string, unknown> =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as Record<string, unknown>).environmentId === "string" &&
            ((entry as Record<string, unknown>).environmentId as string).trim().length > 0,
        )
        .map((entry): ThreebotMachineInfo => ({
          environmentId: (entry.environmentId as string).trim(),
          label:
            typeof entry.label === "string" && entry.label.trim().length > 0
              ? entry.label.trim()
              : (entry.environmentId as string).trim(),
          local: entry.local === true,
          status: typeof entry.status === "string" ? entry.status : "unknown",
          ...(typeof entry.canHandoff === "boolean" ? { canHandoff: entry.canHandoff } : {}),
        }));
    },

    async createBot(input: ThreebotCreateBotInput): Promise<ThreebotBot> {
      const targetEnv = input.environmentId?.trim();
      const { data } = await requestRaw("/api/bots", {
        method: "POST",
        body: {
          name: input.name.trim(),
          ...(input.label?.trim() ? { label: input.label.trim() } : {}),
          ...(input.shape ? { shape: input.shape } : {}),
          ...(input.color ? { color: input.color } : {}),
          ...(input.section !== undefined ? { section: input.section } : {}),
          ...(targetEnv && targetEnv !== "local" ? { environmentId: targetEnv } : {}),
        },
      });
      return data as ThreebotBot;
    },

    async updateBot(slug: string, patch: ThreebotBotPatch): Promise<ThreebotBot> {
      const { data } = await requestRaw(`/api/bots/${encodeURIComponent(slug)}`, {
        method: "PUT",
        body: patch,
      });
      return data as ThreebotBot;
    },

    async deleteBot(slug: string): Promise<readonly ThreebotBot[]> {
      const { data } = await requestRaw(`/api/bots/${encodeURIComponent(slug)}`, {
        method: "DELETE",
      });
      const record = (data ?? {}) as { readonly bots?: unknown };
      return Array.isArray(record.bots) ? (record.bots as ThreebotBot[]) : [];
    },

    async fetchPendingDrafts(): Promise<readonly ThreebotPendingDraft[]> {
      const { data } = await requestRaw("/api/reviewed-actions/pending");
      const record = (data ?? {}) as { readonly drafts?: unknown };
      return Array.isArray(record.drafts) ? (record.drafts as ThreebotPendingDraft[]) : [];
    },

    async fetchConversationDrafts(
      source: ThreebotConversationRef,
    ): Promise<readonly ThreebotReviewedAction[]> {
      const query = new URLSearchParams({
        threadId: source.threadId,
        environmentId: source.environmentId,
      });
      const { data } = await requestRaw(`/api/reviewed-actions?${query.toString()}`);
      const record = (data ?? {}) as { readonly actions?: unknown };
      return Array.isArray(record.actions) ? (record.actions as ThreebotReviewedAction[]) : [];
    },

    async decideDraft(input: {
      readonly source: ThreebotConversationRef;
      readonly draftId: string;
      readonly revision: number;
      readonly decision: "send" | "decline" | "edit";
      readonly content?: ThreebotDraftContent;
    }): Promise<ThreebotReviewedAction> {
      const query = new URLSearchParams({
        threadId: input.source.threadId,
        environmentId: input.source.environmentId,
      });
      const { data } = await requestRaw(
        `/api/reviewed-actions/${encodeURIComponent(input.draftId)}/${input.decision}?${query.toString()}`,
        {
          method: "POST",
          body: {
            revision: input.revision,
            ...(input.content ? { content: input.content } : {}),
          },
        },
      );
      return data as ThreebotReviewedAction;
    },

    async fetchBotMemory(slug: string): Promise<ThreebotMemoryFiles> {
      const { data } = await requestRaw(`/api/memory?slug=${encodeURIComponent(slug)}`);
      return data as ThreebotMemoryFiles;
    },

    async saveBotMemory(input: {
      readonly slug: string;
      readonly scope: ThreebotMemoryScope;
      readonly text: string;
      readonly expectedRevision: string;
    }): Promise<ThreebotMemorySaveResult> {
      const { data } = await requestRaw("/api/memory", {
        method: "PUT",
        body: input,
        allowConflict: true,
      });
      return data as ThreebotMemorySaveResult;
    },

    async fetchBotInstructions(slug: string): Promise<ThreebotInstructionsFile> {
      const { data } = await requestRaw(`/api/instructions?slug=${encodeURIComponent(slug)}`);
      const record = (data ?? {}) as Record<string, unknown>;
      return {
        path: typeof record.path === "string" ? record.path : undefined,
        text: typeof record.text === "string" ? record.text : "",
        revision: typeof record.revision === "string" ? record.revision : "",
      };
    },

    async saveBotInstructions(input: {
      readonly slug: string;
      readonly text: string;
      readonly expectedRevision: string;
    }): Promise<ThreebotMemorySaveResult> {
      const { data } = await requestRaw("/api/instructions", {
        method: "PUT",
        body: input,
        allowConflict: true,
      });
      return data as ThreebotMemorySaveResult;
    },

    async fetchBotOpenTasks(slug: string): Promise<readonly ThreebotOpenTask[]> {
      const { data } = await requestRaw(`/api/bots/${encodeURIComponent(slug)}/open-tasks`);
      const record = (data ?? {}) as { readonly tasks?: unknown; readonly items?: unknown };
      const rawList = Array.isArray(record.tasks)
        ? record.tasks
        : Array.isArray(record.items)
          ? record.items
          : Array.isArray(data)
            ? data
            : [];
      return rawList
        .filter(
          (entry): entry is Record<string, unknown> =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as Record<string, unknown>).id === "string" &&
            typeof (entry as Record<string, unknown>).title === "string",
        )
        .map((entry): ThreebotOpenTask => ({
          id: entry.id as string,
          title: (entry.title as string).trim(),
          owner:
            entry.owner === "user" || entry.owner === "bot" || entry.owner === "other"
              ? entry.owner
              : entry.who === "user"
                ? "user"
                : "bot",
          status:
            entry.status === "done" || entry.status === "snoozed" || entry.status === "open"
              ? entry.status
              : "open",
          ...(typeof entry.note === "string" ? { note: entry.note } : {}),
          ...(typeof entry.dueAt === "string" ? { dueAt: entry.dueAt } : {}),
          ...(typeof entry.updatedAt === "string" ? { updatedAt: entry.updatedAt } : {}),
        }));
    },

    async updateBotOpenTask(
      slug: string,
      taskId: string,
      patch: {
        readonly status?: "open" | "done" | "snoozed";
        readonly owner?: "user" | "bot" | "other";
        readonly note?: string | null;
      },
    ): Promise<ThreebotOpenTask> {
      const { data } = await requestRaw(
        `/api/bots/${encodeURIComponent(slug)}/open-tasks/${encodeURIComponent(taskId)}`,
        {
          method: "PATCH",
          body: patch,
        },
      );
      return data as ThreebotOpenTask;
    },

    async setMainBot(
      slug: string,
    ): Promise<{ readonly ok: boolean; readonly mainBotSlug: string }> {
      const { data } = await requestRaw("/api/main-bot", {
        method: "PUT",
        body: { slug },
      });
      const record = (data ?? {}) as Record<string, unknown>;
      return {
        ok: record.ok !== false,
        mainBotSlug: typeof record.slug === "string" ? record.slug : slug,
      };
    },

    async tidyBotMemory(input: {
      readonly slug: string;
      readonly scope?: ThreebotMemoryScope;
    }): Promise<ThreebotMemoryTidyResult> {
      const { data } = await requestRaw("/api/memory/tidy", {
        method: "POST",
        body: input,
      });
      const record = (data ?? {}) as Record<string, unknown>;
      return {
        ok: record.ok !== false,
        ...(typeof record.text === "string" ? { text: record.text } : {}),
        ...(typeof record.revision === "string" ? { revision: record.revision } : {}),
        ...(typeof record.summary === "string" ? { summary: record.summary } : {}),
      };
    },

    async fetchAdoptableProjects(): Promise<readonly ThreebotAdoptableProject[]> {
      const { data } = await requestRaw("/api/bots/adoptable-projects");
      const record = (data ?? {}) as { readonly projects?: unknown };
      const rawList = Array.isArray(record.projects)
        ? record.projects
        : Array.isArray(data)
          ? data
          : [];
      return rawList
        .filter(
          (entry): entry is Record<string, unknown> =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as Record<string, unknown>).id === "string",
        )
        .map((entry): ThreebotAdoptableProject => ({
          id: entry.id as string,
          title:
            typeof entry.title === "string" && entry.title.trim()
              ? entry.title.trim()
              : typeof entry.name === "string" && entry.name.trim()
                ? entry.name.trim()
                : (entry.id as string),
          cwd: typeof entry.cwd === "string" ? entry.cwd : "",
          ...(typeof entry.environmentId === "string"
            ? { environmentId: entry.environmentId }
            : {}),
          ...(typeof entry.alreadyAdopted === "boolean"
            ? { alreadyAdopted: entry.alreadyAdopted }
            : {}),
        }));
    },

    async adoptProjectAsBot(input: {
      readonly projectId: string;
      readonly name?: string;
      readonly environmentId?: string | null;
    }): Promise<ThreebotBot> {
      const { data } = await requestRaw("/api/bots/adopt", {
        method: "POST",
        body: {
          projectId: input.projectId,
          ...(input.name?.trim() ? { name: input.name.trim() } : {}),
          ...(input.environmentId && input.environmentId !== "local"
            ? { environmentId: input.environmentId }
            : {}),
        },
      });
      return data as ThreebotBot;
    },
  };
}

export async function probeThreebotGateway(
  rawUrl: string,
  options: { readonly cookieHeader?: string | null; readonly fetchImpl?: typeof fetch } = {},
): Promise<ThreebotProbeResult> {
  const normalized = normalizeThreebotGatewayUrl(rawUrl);
  if (!normalized) {
    return {
      url: rawUrl,
      reachable: false,
      version: null,
      authenticated: false,
      passwordRequired: false,
      latencyMs: 0,
      error: "invalid_url",
    };
  }
  const startedAt = Date.now();
  try {
    const client = createThreebotClient({
      baseUrl: normalized,
      cookieHeader: options.cookieHeader,
      fetchImpl: options.fetchImpl,
      timeoutMs: PROBE_TIMEOUT_MS,
    });
    const [health, session] = await Promise.all([client.fetchHealth(), client.fetchSession()]);
    return {
      url: normalized,
      reachable: health.ok,
      version: health.version,
      authenticated: session.authenticated,
      passwordRequired: session.passwordRequired,
      latencyMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (error) {
    return {
      url: normalized,
      reachable: false,
      version: null,
      authenticated: false,
      passwordRequired: false,
      latencyMs: Math.max(1, Date.now() - startedAt),
      error: error instanceof Error ? error.message : "unreachable",
    };
  }
}
