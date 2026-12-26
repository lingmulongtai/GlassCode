/* oxlint-disable t3code/no-untranslated-copy -- On-device server engine emits server-authored wire strings, errors, and provider metadata that stay English per docs/internals/14_i18n.md. */
import {
  AuthAccessTokenResult,
  AuthAccessTokenType,
  AuthSessionState,
  AuthStandardClientScopes,
  AuthWebSocketTicketResult,
  EnvironmentAuthorizationError,
  authScopeResponse,
  type ServerAuthDescriptor,
} from "@t3tools/contracts/auth";
import {
  AssetCreateUrlResult,
  AssetCreateUrlsResult,
  AssetWorkspaceAssetNotFoundError,
} from "@t3tools/contracts/assets";
import {
  AuthSessionId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import {
  EnvironmentAuthInvalidError,
  EnvironmentResourceNotFoundError,
} from "@t3tools/contracts/environmentHttp";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2DispatchCommandError,
  OrchestrationV2GetThreadProjectionError,
  OrchestrationV2ShellHttpSnapshot,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadDetailSnapshot,
  OrchestrationV2ThreadLaunchError,
  OrchestrationV2ThreadTranscript,
  type OrchestrationV2Command,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  ProjectMutationError,
  ProjectSnapshot,
  type Project,
  type ProjectMutation,
} from "@t3tools/contracts/project";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import {
  ServerConfig,
  type ServerConfigStreamEvent,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts/server";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";
import { USAGE_CONTRACT_VERSION } from "@t3tools/contracts/usage";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as Schema from "effect/Schema";

import { streamMobileLlmCompletion, type MobileLlmUsage } from "./llmStreamClient";
import {
  MOBILE_HOST_DEFAULT_PROJECT_ID,
  MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
  MobileHostStore,
  makeEntityIds,
  nowDateTimeUtc,
  resolveDefaultModelSelection,
  toIsoString,
  type MobileHostThreadRecord,
} from "./mobileHostStore";
import {
  PHONE_TOOL_DEFINITIONS,
  buildMobileHostSystemPrompt,
  classifyPhoneToolApproval,
  executePhoneTool,
} from "./phoneTools";
import {
  MOBILE_HOST_PROVIDER_IDS,
  MOBILE_HOST_PROVIDER_META,
  MOBILE_HOST_SERVER_VERSION,
  buildMobileHostPairingUrl,
  generateMobileHostSecretToken,
  generateMobileHostUuid,
  isMobileHostProviderConfigured,
  mobileHostProviderInstanceId,
  parseMobileHostProviderInstanceId,
  resolveMobileHostProviderModels,
  type MobileHostHttpRequest,
  type MobileHostHttpResponse,
  type MobileHostNetworkInfo,
  type MobileHostProviderId,
  type MobileHostRuntimeSnapshot,
  type MobileHostServerStatus,
  type MobileHostWsClientMeta,
  type PhoneAutomationBackend,
} from "./types";

const ACCESS_TOKEN_TTL_SECONDS = 31_536_000;
const WS_TICKET_TTL_MS = 5 * 60_000;
const DEFAULT_MAX_AGENT_STEPS = 16;
const GRANTED_SCOPE_STRING = "orchestration:read orchestration:operate settings:write";
const GRANTED_SCOPES = AuthStandardClientScopes;

const CORS_HEADERS: Readonly<Record<string, string>> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, dpop, x-t3-orchestration-protocol",
  "access-control-max-age": "86400",
};

const encodeDescriptorJson = Schema.encodeSync(Schema.toCodecJson(ExecutionEnvironmentDescriptor));
const encodeAuthAccessTokenJson = Schema.encodeSync(Schema.toCodecJson(AuthAccessTokenResult));
const encodeAuthSessionStateJson = Schema.encodeSync(Schema.toCodecJson(AuthSessionState));
const encodeWsTicketJson = Schema.encodeSync(Schema.toCodecJson(AuthWebSocketTicketResult));
const encodeAuthInvalidErrorJson = Schema.encodeSync(
  Schema.toCodecJson(EnvironmentAuthInvalidError),
);
const encodeNotFoundErrorJson = Schema.encodeSync(
  Schema.toCodecJson(EnvironmentResourceNotFoundError),
);
const encodeShellHttpSnapshotJson = Schema.encodeSync(
  Schema.toCodecJson(OrchestrationV2ShellHttpSnapshot),
);
const encodeThreadDetailJson = Schema.encodeSync(
  Schema.toCodecJson(OrchestrationV2ThreadDetailSnapshot),
);
const encodeThreadBoundedJson = Schema.encodeSync(
  Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot),
);
const encodeThreadTranscriptJson = Schema.encodeSync(
  Schema.toCodecJson(OrchestrationV2ThreadTranscript),
);
const encodeProjectSnapshotJson = Schema.encodeSync(Schema.toCodecJson(ProjectSnapshot));
const decodeAssetCreateUrlsResult = Schema.decodeSync(AssetCreateUrlsResult);
const encodeUnknownExitJson = Schema.encodeSync(
  Schema.toCodecJson(Schema.Exit(Schema.Never, Schema.Never, Schema.Defect())),
);

interface CachedRpcCodec {
  readonly decodePayload: (input: unknown) => unknown;
  readonly encodeExit: (exit: Exit.Exit<unknown, unknown>) => unknown;
  readonly encodeChunk: ((values: ReadonlyArray<unknown>) => unknown) | null;
  readonly isStream: boolean;
}

const rpcCodecCache = new Map<string, CachedRpcCodec>();

type SyncJsonSchema = Schema.Codec<unknown, unknown, never, never>;

function getRpcCodec(tag: string): CachedRpcCodec | undefined {
  const cached = rpcCodecCache.get(tag);
  if (cached !== undefined) return cached;

  const rpc = WsRpcGroup.requests.get(tag);
  if (rpc === undefined) return undefined;

  const payloadCodec = Schema.toCodecJson(rpc.payloadSchema as unknown as SyncJsonSchema);
  const exitCodec = Schema.toCodecJson(Rpc.exitSchema(rpc) as unknown as SyncJsonSchema);
  const isStream = RpcSchema.isStreamSchema(rpc.successSchema);
  const encodeChunk = isStream
    ? (Schema.encodeSync(
        Schema.toCodecJson(
          Schema.NonEmptyArray(rpc.successSchema.success as unknown as SyncJsonSchema),
        ),
      ) as (values: ReadonlyArray<unknown>) => unknown)
    : null;

  const entry: CachedRpcCodec = {
    decodePayload: Schema.decodeUnknownSync(payloadCodec),
    encodeExit: Schema.encodeSync(exitCodec) as (exit: Exit.Exit<unknown, unknown>) => unknown,
    encodeChunk,
    isStream,
  };
  rpcCodecCache.set(tag, entry);
  return entry;
}

interface WsStreamSender {
  readonly requestId: string | number;
  readonly tag: string;
  readonly codec: CachedRpcCodec;
  readonly push: (value: unknown) => void;
  readonly pushBatch: (values: ReadonlyArray<unknown>) => void;
  readonly endSuccess: () => void;
  readonly endFailure: (error: unknown) => void;
  readonly onAck: () => void;
  readonly interrupt: (sendExit: boolean) => void;
  readonly dispose: () => void;
  setCleanup: (cleanup: () => void) => void;
}

interface WsClientConnection {
  readonly clientId: string;
  readonly meta: MobileHostWsClientMeta;
  readonly streams: Map<string, WsStreamSender>;
  closed: boolean;
}

interface PendingApprovalEntry {
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
  readonly resolve: (result: {
    readonly decision: ProviderApprovalDecision;
    readonly feedback?: string | undefined;
  }) => void;
}

interface ActiveTurnControl {
  readonly runId: OrchestrationV2Run["id"];
  readonly abortController: AbortController;
  readonly completion: Promise<void>;
}

interface WsTicketEntry {
  readonly expiresAtMs: number;
  readonly use: string | undefined;
}

export interface MobileHostEngineOptions {
  readonly store: MobileHostStore;
  readonly automationBackend?: PhoneAutomationBackend | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly maxAgentSteps?: number | undefined;
  readonly now?: (() => number) | undefined;
  readonly getNetworkInfo?: (() => Promise<MobileHostNetworkInfo>) | undefined;
  readonly getServerStatus?: (() => Promise<MobileHostServerStatus>) | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeHeaders(
  headers: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  for (const [key, value] of Object.entries(headers)) {
    out[key.toLowerCase()] = value;
  }
  return out;
}

function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders?: Readonly<Record<string, string>>,
): MobileHostHttpResponse {
  return {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  };
}

function deriveThreadTitleFromPrompt(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "New thread";
  const collapsed = firstLine.replace(/\s+/g, " ");
  return collapsed.length <= 60 ? collapsed : `${collapsed.slice(0, 57)}...`;
}

function extractQueryParams(req: MobileHostHttpRequest): URLSearchParams {
  if (req.query.length > 0) {
    return new URLSearchParams(req.query.startsWith("?") ? req.query.slice(1) : req.query);
  }
  try {
    return new URL(req.url, "http://127.0.0.1").searchParams;
  } catch {
    return new URLSearchParams();
  }
}

export class MobileHostEngine {
  readonly store: MobileHostStore;
  readonly #automationBackend: PhoneAutomationBackend | undefined;
  readonly #fetchFn: typeof fetch;
  readonly #maxAgentSteps: number;
  readonly #now: () => number;
  readonly #getNetworkInfo: (() => Promise<MobileHostNetworkInfo>) | undefined;
  readonly #getServerStatus: (() => Promise<MobileHostServerStatus>) | undefined;
  readonly #ids = makeEntityIds();
  readonly #serverEpoch = `mobile-${generateMobileHostUuid()}`;
  readonly #sessionId = AuthSessionId.make(`sess:mobile:${generateMobileHostUuid()}`);

  readonly #wsTickets = new Map<string, WsTicketEntry>();
  readonly #wsClients = new Map<string, WsClientConnection>();
  readonly #activeTurns = new Map<ThreadId, ActiveTurnControl>();
  readonly #pendingApprovals = new Map<RuntimeRequestId, PendingApprovalEntry>();
  readonly #configPushSubscriptions = new Set<() => void>();
  readonly #unsubConfigStore: () => void;

  #disposed = false;
  #lastError: string | null = null;

  constructor(options: MobileHostEngineOptions) {
    this.store = options.store;
    this.#automationBackend = options.automationBackend;
    this.#fetchFn = options.fetchFn ?? globalThis.fetch;
    this.#maxAgentSteps = options.maxAgentSteps ?? DEFAULT_MAX_AGENT_STEPS;
    this.#now = options.now ?? (() => Date.now());
    this.#getNetworkInfo = options.getNetworkInfo;
    this.#getServerStatus = options.getServerStatus;
    this.#unsubConfigStore = this.store.subscribeConfig(() => {
      for (const notify of this.#configPushSubscriptions) {
        notify();
      }
    });
  }

  dispose(): void {
    this.#disposed = true;
    this.#unsubConfigStore();
    for (const control of this.#activeTurns.values()) {
      control.abortController.abort();
    }
    this.#activeTurns.clear();
    for (const pending of this.#pendingApprovals.values()) {
      pending.resolve({ decision: "cancel", feedback: "Mobile host shut down." });
    }
    this.#pendingApprovals.clear();
    for (const client of this.#wsClients.values()) {
      for (const stream of client.streams.values()) {
        stream.dispose();
      }
      client.streams.clear();
      client.closed = true;
      client.meta.close(1001, "Host shutting down");
    }
    this.#wsClients.clear();
    this.#configPushSubscriptions.clear();
  }

  getConnectedClientCount(): number {
    return this.#wsClients.size;
  }

  async getRuntimeSnapshot(): Promise<MobileHostRuntimeSnapshot> {
    const config = this.store.config;
    let lanUrls: ReadonlyArray<string> = [];
    let tailscaleUrls: ReadonlyArray<string> = [];
    let serverRunning = false;
    let port = config.port;
    let nativeClientCount = 0;

    if (this.#getServerStatus) {
      try {
        const status = await this.#getServerStatus();
        serverRunning = status.running;
        port = status.port || config.port;
        nativeClientCount = status.clientCount;
      } catch {
        // Ignore transient native status failures.
      }
    }

    if (this.#getNetworkInfo) {
      try {
        const net = await this.#getNetworkInfo();
        const effectivePort = net.port || port;
        lanUrls = net.lanAddresses.map((addr) => `http://${addr}:${effectivePort}`);
        tailscaleUrls = net.tailscaleAddresses.map((addr) => `http://${addr}:${effectivePort}`);
      } catch {
        // Ignore transient network info failures.
      }
    }

    let accessibilityEnabled = false;
    if (this.#automationBackend) {
      try {
        accessibilityEnabled = await this.#automationBackend.isPhoneAccessibilityEnabled();
      } catch {
        accessibilityEnabled = false;
      }
    }

    const primaryOrigin = tailscaleUrls[0] ?? lanUrls[0] ?? null;
    const pairingUrl = primaryOrigin
      ? buildMobileHostPairingUrl(primaryOrigin, config.pairingCode)
      : null;

    return {
      status: this.#disposed ? "stopped" : config.enabled ? "running" : "stopped",
      environmentId: config.environmentId,
      deviceName: config.deviceName,
      activeThreadCount: this.store.countActiveRuns(),
      totalThreadCount: this.store.listThreadRecords().length,
      connectedClientCount: Math.max(this.#wsClients.size, nativeClientCount),
      serverRunning,
      port,
      lanUrls,
      tailscaleUrls,
      pairingUrl,
      accessibilityEnabled,
      phoneAutomationEnabled: config.phoneAutomationEnabled && config.platform === "android",
      lastError: this.#lastError,
    };
  }

  #buildAuthDescriptor(): ServerAuthDescriptor {
    return {
      policy: "remote-reachable",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["bearer-access-token"],
      sessionCookieName: "t3_mobile_host_session",
    };
  }

  #buildDescriptorValue(): ExecutionEnvironmentDescriptor {
    const config = this.store.config;
    return {
      environmentId: config.environmentId,
      label: config.deviceName,
      platform: {
        os: config.platform,
        arch: "arm64",
        machine: config.deviceKind,
      },
      serverVersion: MOBILE_HOST_SERVER_VERSION,
      orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
      alwaysOn: false,
      capabilities: {
        repositoryIdentity: false,
        connectionProbe: true,
        threadStop: true,
        threadForceStop: true,
        threadSettlement: true,
        threadPinning: true,
        threadPinReorder: true,
        threadActiveReorder: true,
        threadVisitedTracking: true,
        environmentName: true,
        environmentIcon: true,
        projectOrganization: true,
        batchAssetUrls: true,
        inlineMessageContext: true,
        environmentThemes: true,
        mobileHost: true,
        mobilePhoneAutomation: config.phoneAutomationEnabled && config.platform === "android",
      },
    };
  }

  #buildServerProviders(): ReadonlyArray<ServerProvider> {
    const config = this.store.config;
    const checkedAt = new Date(this.#now()).toISOString();

    return MOBILE_HOST_PROVIDER_IDS.map((id): ServerProvider => {
      const providerCfg = config.providers[id];
      const meta = MOBILE_HOST_PROVIDER_META[id];
      const configured = isMobileHostProviderConfigured(providerCfg);
      const presets = resolveMobileHostProviderModels(providerCfg);
      const models: ReadonlyArray<ServerProviderModel> = presets.map((preset) => ({
        slug: preset.slug,
        name: preset.name,
        ...(preset.shortName !== undefined ? { shortName: preset.shortName } : {}),
        isCustom: id === "custom",
        ...(preset.isDefault !== undefined ? { isDefault: preset.isDefault } : {}),
        supportsTextGeneration: true,
        capabilities: null,
      }));

      return {
        instanceId: mobileHostProviderInstanceId(id),
        driver: ProviderDriverKind.make(`mobile_${id}`),
        displayName: meta.displayName,
        accentColor: meta.accentColor,
        badgeLabel: "On-Device",
        showInteractionModeToggle: false,
        reportsContextWindow: false,
        supportedRuntimeModes: ["approval-required", "auto", "full-access"],
        supportsConversationRollback: false,
        supportsTextGeneration: true,
        investigatesCheckout: false,
        enabled: configured,
        installed: true,
        version: MOBILE_HOST_SERVER_VERSION,
        status: configured ? "ready" : "disabled",
        auth: configured
          ? {
              status: "authenticated",
              type: id === "custom" ? "endpoint" : "api-key",
              label: id === "custom" ? "Local / Custom Endpoint" : "API Key",
              ...(providerCfg.baseUrl ? { endpoint: providerCfg.baseUrl } : {}),
            }
          : {
              status: "unauthenticated",
              type: id === "custom" ? "endpoint" : "api-key",
              label: "Not configured",
            },
        checkedAt,
        availability: configured ? "available" : "unavailable",
        ...(!configured ? { unavailableReason: "Configure API key in Mobile Host settings." } : {}),
        models,
        slashCommands: [],
        skills: [],
      };
    });
  }

  buildServerConfig(): ServerConfig {
    return {
      environment: this.#buildDescriptorValue(),
      auth: this.#buildAuthDescriptor(),
      cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
      hostname: this.store.config.deviceName,
      homeDirectory: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
      keybindingsConfigPath: "/device/keybindings.json",
      keybindings: [],
      issues: [],
      providers: this.#buildServerProviders(),
      availableEditors: [],
      observability: {
        logsDirectoryPath: "/device/logs",
        localTracingEnabled: false,
        otlpTracesEnabled: false,
        otlpMetricsEnabled: false,
        otlpLogsEnabled: false,
      },
      settings: this.store.serverSettings,
      shellResumeCompletionMarker: true,
      threadResumeCompletionMarker: true,
      serverTime: new Date(this.#now()).toISOString(),
    };
  }

  #isValidAccessToken(token: string | undefined): boolean {
    if (!token) return false;
    const trimmed = token.trim();
    if (!trimmed) return false;
    const config = this.store.config;
    return trimmed === config.accessToken || trimmed === config.loopbackToken;
  }

  #isValidBootstrapCredential(credential: string | undefined): boolean {
    if (!credential) return false;
    const trimmed = credential.trim();
    if (!trimmed) return false;
    const config = this.store.config;
    return (
      trimmed === config.pairingCode ||
      trimmed === config.loopbackToken ||
      trimmed === config.accessToken
    );
  }

  #extractBearerToken(headers: Readonly<Record<string, string>>): string | undefined {
    const auth = headers.authorization;
    if (!auth) return undefined;
    const match = /^(?:Bearer|DPoP)\s+(.+)$/i.exec(auth.trim());
    return match ? match[1]!.trim() : undefined;
  }

  #issueWsTicket(use?: string): { readonly ticket: string; readonly expiresAt: DateTime.Utc } {
    this.#pruneExpiredTickets();
    const ticket = `wst_${generateMobileHostSecretToken(24)}`;
    const expiresAtMs = this.#now() + WS_TICKET_TTL_MS;
    this.#wsTickets.set(ticket, { expiresAtMs, use });
    return {
      ticket,
      expiresAt: nowDateTimeUtc(expiresAtMs),
    };
  }

  #validateWsTicket(ticket: string | null | undefined, consume: boolean): boolean {
    if (!ticket) return false;
    this.#pruneExpiredTickets();
    const entry = this.#wsTickets.get(ticket);
    if (!entry) return false;
    if (entry.expiresAtMs <= this.#now()) {
      this.#wsTickets.delete(ticket);
      return false;
    }
    if (consume && entry.use !== "media") {
      this.#wsTickets.delete(ticket);
    }
    return true;
  }

  #pruneExpiredTickets(): void {
    const now = this.#now();
    for (const [key, entry] of this.#wsTickets.entries()) {
      if (entry.expiresAtMs <= now) {
        this.#wsTickets.delete(key);
      }
    }
  }

  #unauthorizedResponse(
    reason: "missing_credential" | "invalid_credential",
  ): MobileHostHttpResponse {
    const err = new EnvironmentAuthInvalidError({
      code: "auth_invalid",
      reason,
      traceId: generateMobileHostUuid(),
    });
    return jsonResponse(401, encodeAuthInvalidErrorJson(err));
  }

  #requireHttpBearer(headers: Readonly<Record<string, string>>): MobileHostHttpResponse | null {
    const token = this.#extractBearerToken(headers);
    if (!token) return this.#unauthorizedResponse("missing_credential");
    if (!this.#isValidAccessToken(token)) return this.#unauthorizedResponse("invalid_credential");
    return null;
  }

  async handleHttpRequest(request: MobileHostHttpRequest): Promise<MobileHostHttpResponse> {
    const method = request.method.toUpperCase();
    const headers = normalizeHeaders(request.headers);
    const path = request.path.replace(/\/+$/, "") || "/";

    if (method === "OPTIONS") {
      return {
        status: 204,
        headers: { ...CORS_HEADERS },
        body: "",
      };
    }

    // 1. Environment discovery descriptor (unauthenticated)
    if (method === "GET" && path === "/.well-known/t3/environment") {
      return jsonResponse(200, encodeDescriptorJson(this.#buildDescriptorValue()));
    }

    // 2. OAuth2 token exchange (pairing code or loopback token -> bearer access token)
    if (method === "POST" && path === "/oauth/token") {
      const contentType = headers["content-type"] ?? "";
      let subjectToken: string | undefined;
      let requestedScope: string | undefined;

      if (contentType.includes("application/json")) {
        try {
          const parsed: unknown = JSON.parse(request.body || "{}");
          if (isRecord(parsed)) {
            if (typeof parsed.subject_token === "string") subjectToken = parsed.subject_token;
            if (typeof parsed.scope === "string") requestedScope = parsed.scope;
          }
        } catch {
          return this.#unauthorizedResponse("invalid_credential");
        }
      } else {
        const params = new URLSearchParams(request.body || "");
        subjectToken = params.get("subject_token") ?? undefined;
        requestedScope = params.get("scope") ?? undefined;
      }

      if (!subjectToken || !subjectToken.trim()) {
        return this.#unauthorizedResponse("missing_credential");
      }
      if (!this.#isValidBootstrapCredential(subjectToken)) {
        return this.#unauthorizedResponse("invalid_credential");
      }

      const result = encodeAuthAccessTokenJson({
        access_token: this.store.config.accessToken,
        issued_token_type: AuthAccessTokenType,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SECONDS,
        scope: requestedScope?.trim() || GRANTED_SCOPE_STRING,
      });
      return jsonResponse(200, result);
    }

    // 3. Auth session state
    if (method === "GET" && path === "/api/auth/session") {
      const token = this.#extractBearerToken(headers);
      const authenticated = this.#isValidAccessToken(token);
      const session: AuthSessionState = authenticated
        ? {
            authenticated: true,
            auth: this.#buildAuthDescriptor(),
            ...authScopeResponse(GRANTED_SCOPES),
            sessionMethod: "bearer-access-token",
            sessionId: this.#sessionId,
            expiresAt: nowDateTimeUtc(this.#now() + ACCESS_TOKEN_TTL_SECONDS * 1000),
          }
        : {
            authenticated: false,
            auth: this.#buildAuthDescriptor(),
          };
      return jsonResponse(200, encodeAuthSessionStateJson(session));
    }

    // 4. WebSocket ticket issuance
    if (
      method === "POST" &&
      (path === "/api/auth/websocket-ticket" || path.startsWith("/api/auth/websocket-ticket/"))
    ) {
      const authFailure = this.#requireHttpBearer(headers);
      if (authFailure) return authFailure;
      const use =
        path === "/api/auth/websocket-ticket"
          ? undefined
          : path.slice("/api/auth/websocket-ticket/".length);
      const issued = this.#issueWsTicket(use);
      return jsonResponse(
        200,
        encodeWsTicketJson({
          ticket: Redacted.make(issued.ticket),
          expiresAt: issued.expiresAt,
        }),
      );
    }

    // 5. Shell HTTP snapshot
    if (
      method === "GET" &&
      (path === "/api/orchestration/shell" || path === "/api/orchestration-v2/shell")
    ) {
      const authFailure = this.#requireHttpBearer(headers);
      if (authFailure) return authFailure;
      return jsonResponse(200, encodeShellHttpSnapshotJson(this.store.getShellSnapshot()));
    }

    // 6. Thread detail / bounded / transcript HTTP snapshots
    const threadMatch =
      /^\/api\/orchestration(?:-v2)?\/threads\/([^/]+)(?:\/(bounded|transcript))?$/.exec(path);
    if (method === "GET" && threadMatch) {
      const authFailure = this.#requireHttpBearer(headers);
      if (authFailure) return authFailure;
      const threadId = ThreadId.make(decodeURIComponent(threadMatch[1]!));
      const suffix = threadMatch[2];
      const projection = this.store.getThreadProjection(threadId);
      if (!projection) {
        return jsonResponse(
          404,
          encodeNotFoundErrorJson(
            new EnvironmentResourceNotFoundError({
              code: "not_found",
              reason: "thread_not_found",
              traceId: generateMobileHostUuid(),
            }),
          ),
        );
      }
      if (suffix === "bounded") {
        return jsonResponse(
          200,
          encodeThreadBoundedJson({
            snapshotSequence: this.store.sequence,
            eventLogId: this.store.eventLogId,
            projection,
            historyCursor: null,
            hasMoreHistory: false,
            latestLocalTurnOrdinal:
              projection.runs.length > 0
                ? projection.runs[projection.runs.length - 1]!.ordinal
                : null,
          }),
        );
      }
      if (suffix === "transcript") {
        return jsonResponse(
          200,
          encodeThreadTranscriptJson({
            threadId,
            title: projection.thread.title,
            updatedAt: projection.updatedAt,
            items: projection.visibleTurnItems,
          }),
        );
      }
      return jsonResponse(
        200,
        encodeThreadDetailJson({
          snapshotSequence: this.store.sequence,
          eventLogId: this.store.eventLogId,
          projection,
          historyCursor: null,
          hasMoreHistory: false,
          latestLocalTurnOrdinal:
            projection.runs.length > 0
              ? projection.runs[projection.runs.length - 1]!.ordinal
              : null,
        }),
      );
    }

    // 7. Projects HTTP snapshot
    if (method === "GET" && path === "/api/projects") {
      const authFailure = this.#requireHttpBearer(headers);
      if (authFailure) return authFailure;
      return jsonResponse(
        200,
        encodeProjectSnapshotJson({
          projects: this.store.listProjects(),
          updatedAt: new Date(this.#now()).toISOString(),
        }),
      );
    }

    // 8. Captured screenshot assets
    const assetMatch = /^\/api\/assets\/([^/]+)(?:\/([^/]+))?$/.exec(path);
    if (method === "GET" && assetMatch) {
      const query = extractQueryParams(request);
      const token = this.#extractBearerToken(headers);
      const ticket = query.get("wsTicket") ?? query.get("ticket");
      const authorized =
        request.isLoopback === true ||
        this.#isValidAccessToken(token) ||
        this.#validateWsTicket(ticket, false);
      if (!authorized) {
        return this.#unauthorizedResponse(
          token || ticket ? "invalid_credential" : "missing_credential",
        );
      }
      const assetId = decodeURIComponent(assetMatch[1]!);
      const asset = this.store.getScreenshotAsset(assetId);
      if (!asset) {
        return jsonResponse(404, { error: "Asset not found" });
      }
      return {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "content-type": asset.mimeType,
          "cache-control": "private, max-age=300",
        },
        body: asset.base64,
        isBase64: true,
      };
    }

    return jsonResponse(404, { error: `Not found: ${method} ${path}` });
  }

  handleWsOpen(clientId: string, meta: MobileHostWsClientMeta): boolean {
    let query = new URLSearchParams();
    try {
      query = new URL(meta.url, "ws://127.0.0.1").searchParams;
    } catch {
      // Leave query empty if URL is malformed.
    }
    const headers = normalizeHeaders(meta.headers);
    const bearer = this.#extractBearerToken(headers);
    const wsTicket = query.get("wsTicket") ?? query.get("ticket");

    const authorized = this.#validateWsTicket(wsTicket, true) || this.#isValidAccessToken(bearer);

    if (!authorized) {
      meta.close(4401, "Unauthorized");
      return false;
    }

    this.#wsClients.set(clientId, {
      clientId,
      meta,
      streams: new Map(),
      closed: false,
    });
    return true;
  }

  handleWsClose(clientId: string): void {
    const client = this.#wsClients.get(clientId);
    if (!client) return;
    client.closed = true;
    for (const stream of client.streams.values()) {
      stream.dispose();
    }
    client.streams.clear();
    this.#wsClients.delete(clientId);
  }

  handleWsMessage(clientId: string, text: string): void {
    const client = this.#wsClients.get(clientId);
    if (!client || client.closed) return;

    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      return;
    }

    const messages = Array.isArray(decoded) ? decoded : [decoded];
    for (const raw of messages) {
      if (!isRecord(raw) || typeof raw._tag !== "string") continue;

      switch (raw._tag) {
        case "Ping": {
          this.#sendFrame(client, { _tag: "Pong" });
          break;
        }
        case "Ack": {
          const reqId = raw.requestId;
          if (typeof reqId === "string" || typeof reqId === "number") {
            const stream = client.streams.get(String(reqId));
            stream?.onAck();
          }
          break;
        }
        case "Interrupt": {
          const reqId = raw.requestId;
          if (typeof reqId === "string" || typeof reqId === "number") {
            const key = String(reqId);
            const stream = client.streams.get(key);
            if (stream) {
              client.streams.delete(key);
              stream.interrupt(true);
            } else {
              this.#sendFrame(client, {
                _tag: "Exit",
                requestId: reqId,
                exit: encodeUnknownExitJson(Exit.interrupt()),
              });
            }
          }
          break;
        }
        case "Eof": {
          this.handleWsClose(clientId);
          break;
        }
        case "Request": {
          const reqId = raw.id;
          const tag = raw.tag;
          if ((typeof reqId === "string" || typeof reqId === "number") && typeof tag === "string") {
            void this.#handleRpcRequest(
              client,
              reqId,
              tag,
              raw.payload,
              raw.isNotification === true,
            );
          }
          break;
        }
        default:
          break;
      }
    }
  }

  #sendFrame(client: WsClientConnection, frame: unknown): void {
    if (client.closed) return;
    try {
      client.meta.send(JSON.stringify(frame));
    } catch {
      this.handleWsClose(client.clientId);
    }
  }

  #createStreamSender(
    client: WsClientConnection,
    requestId: string | number,
    tag: string,
    codec: CachedRpcCodec,
  ): WsStreamSender {
    const key = String(requestId);
    let awaitingAck = false;
    let ended = false;
    let pending: Array<unknown> = [];
    let cleanupFn: (() => void) | undefined;

    const cleanup = () => {
      if (cleanupFn) {
        const fn = cleanupFn;
        cleanupFn = undefined;
        fn();
      }
    };

    const sendBatchEncoded = (encodedValues: ReadonlyArray<unknown>): void => {
      if (ended || client.closed || encodedValues.length === 0) return;
      awaitingAck = true;
      this.#sendFrame(client, {
        _tag: "Chunk",
        requestId,
        values: encodedValues,
      });
    };

    const pushBatch = (values: ReadonlyArray<unknown>): void => {
      if (ended || client.closed || values.length === 0 || codec.encodeChunk === null) return;
      let encodedBatch: ReadonlyArray<unknown>;
      try {
        encodedBatch = codec.encodeChunk(values) as ReadonlyArray<unknown>;
      } catch (error) {
        endFailure(error);
        return;
      }
      if (!awaitingAck) {
        sendBatchEncoded(encodedBatch);
      } else {
        pending.push(...encodedBatch);
      }
    };

    const push = (value: unknown): void => {
      pushBatch([value]);
    };

    const onAck = (): void => {
      if (ended || client.closed) return;
      if (pending.length > 0) {
        const batch = pending;
        pending = [];
        sendBatchEncoded(batch);
      } else {
        awaitingAck = false;
      }
    };

    const endSuccess = (): void => {
      if (ended) return;
      ended = true;
      client.streams.delete(key);
      cleanup();
      this.#sendFrame(client, {
        _tag: "Exit",
        requestId,
        exit: codec.encodeExit(Exit.void),
      });
    };

    const endFailure = (error: unknown): void => {
      if (ended) return;
      ended = true;
      client.streams.delete(key);
      cleanup();
      this.#sendFrame(client, {
        _tag: "Exit",
        requestId,
        exit: codec.encodeExit(Exit.die(error instanceof Error ? error.message : String(error))),
      });
    };

    const interrupt = (sendExit: boolean): void => {
      if (ended) return;
      ended = true;
      pending = [];
      cleanup();
      if (sendExit && !client.closed) {
        this.#sendFrame(client, {
          _tag: "Exit",
          requestId,
          exit: codec.encodeExit(Exit.interrupt()),
        });
      }
    };

    const sender: WsStreamSender = {
      requestId,
      tag,
      codec,
      push,
      pushBatch,
      endSuccess,
      endFailure,
      onAck,
      interrupt,
      dispose: () => interrupt(false),
      setCleanup: (fn) => {
        cleanupFn = fn;
      },
    };
    client.streams.set(key, sender);
    return sender;
  }

  async #handleRpcRequest(
    client: WsClientConnection,
    requestId: string | number,
    tag: string,
    rawPayload: unknown,
    isNotification: boolean,
  ): Promise<void> {
    const codec = getRpcCodec(tag);
    if (!codec) {
      if (!isNotification) {
        this.#sendFrame(client, {
          _tag: "Exit",
          requestId,
          exit: encodeUnknownExitJson(Exit.die(`Unknown RPC tag: ${tag}`)),
        });
      }
      return;
    }

    let payload: unknown;
    try {
      payload = codec.decodePayload(rawPayload ?? {});
    } catch (error) {
      if (!isNotification) {
        this.#sendFrame(client, {
          _tag: "Exit",
          requestId,
          exit: codec.encodeExit(
            Exit.die(
              `Invalid payload for ${tag}: ${error instanceof Error ? error.message : String(error)}`,
            ),
          ),
        });
      }
      return;
    }

    if (codec.isStream) {
      const sender = this.#createStreamSender(client, requestId, tag, codec);
      try {
        this.#handleStreamRpc(sender, tag, payload);
      } catch (error) {
        sender.endFailure(error);
      }
      return;
    }

    try {
      const exit = await this.#handleUnaryRpc(tag, payload);
      if (!isNotification) {
        this.#sendFrame(client, {
          _tag: "Exit",
          requestId,
          exit: codec.encodeExit(exit),
        });
      }
    } catch (error) {
      if (!isNotification) {
        this.#sendFrame(client, {
          _tag: "Exit",
          requestId,
          exit: codec.encodeExit(Exit.die(error instanceof Error ? error.message : String(error))),
        });
      }
    }
  }

  #handleStreamRpc(sender: WsStreamSender, tag: string, payload: unknown): void {
    switch (tag) {
      case WS_METHODS.subscribeServerConfig: {
        const pushSnapshot = () => {
          const event: ServerConfigStreamEvent = {
            version: 1,
            type: "snapshot",
            config: this.buildServerConfig(),
          };
          sender.push(event);
        };
        pushSnapshot();
        this.#configPushSubscriptions.add(pushSnapshot);
        sender.setCleanup(() => {
          this.#configPushSubscriptions.delete(pushSnapshot);
        });
        return;
      }

      case WS_METHODS.subscribeServerLifecycle: {
        const nowIso = new Date(this.#now()).toISOString();
        const descriptor = this.#buildDescriptorValue();
        sender.pushBatch([
          {
            version: 1,
            sequence: 1,
            type: "welcome",
            payload: {
              environment: descriptor,
              cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
              projectName: "On-Device Workspace",
              bootstrapStatus: "complete",
              bootstrapProjectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            },
          },
          {
            version: 1,
            sequence: 2,
            type: "ready",
            payload: {
              at: nowIso,
              environment: descriptor,
            },
          },
        ]);
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.subscribeShell: {
        const input = isRecord(payload) ? payload : {};
        const snapshot = this.store.getShellSnapshot();
        const initialItems: Array<OrchestrationV2ShellStreamItem> = [
          { kind: "snapshot", snapshot },
        ];
        if (input.requestCompletionMarker === true || input.afterSequence === undefined) {
          initialItems.push({
            kind: "synchronized",
            throughSequence: snapshot.snapshotSequence,
            eventLogId: this.store.eventLogId,
          });
        }
        sender.pushBatch(initialItems);
        const unsub = this.store.subscribeShell((item) => {
          sender.push(item);
        });
        sender.setCleanup(unsub);
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.subscribeThread: {
        const input = isRecord(payload) ? payload : {};
        const threadId = input.threadId as ThreadId;
        const acceptTextDeltas = input.acceptTextDeltas === true;
        const projection = this.store.getThreadProjection(threadId);
        if (!projection) {
          const err = new OrchestrationV2GetThreadProjectionError({
            threadId,
            message: `Thread ${threadId} was not found.`,
          });
          sender.endFailure(err);
          return;
        }
        const initial: Array<OrchestrationV2ThreadStreamItem> = [
          {
            kind: "snapshot",
            snapshotSequence: this.store.sequence,
            projection,
            historyCursor: null,
            hasMoreHistory: false,
            latestLocalTurnOrdinal:
              projection.runs.length > 0
                ? projection.runs[projection.runs.length - 1]!.ordinal
                : null,
          },
        ];
        if (input.requestCompletionMarker === true || input.afterSequence === undefined) {
          initial.push({
            kind: "synchronized",
            eventLogId: this.store.eventLogId,
          });
        }
        sender.pushBatch(initial);
        const unsub = this.store.subscribeThread(threadId, (item) => {
          if (item.kind === "text-delta" && !acceptTextDeltas) {
            const rec = this.store.getThreadRecord(threadId);
            const itemId = item.target === "message" ? item.mirrorItemId : undefined;
            const turnItem = itemId
              ? rec?.turnItems.find((candidate) => candidate.id === itemId)
              : undefined;
            if (turnItem) {
              sender.push({
                kind: "event",
                sequence: item.sequence,
                event: {
                  id: this.#ids.eventId(),
                  threadId,
                  type: "turn-item.updated",
                  payload: turnItem,
                  occurredAt: item.occurredAt,
                },
              });
            }
            return;
          }
          sender.push(item);
        });
        sender.setCleanup(unsub);
        return;
      }

      case WS_METHODS.scheduledTasksSubscribe: {
        sender.push({ tasks: [] });
        return;
      }

      case WS_METHODS.workflowsSubscribe: {
        sender.push({ workflows: [], runs: [], questions: [] });
        return;
      }

      case WS_METHODS.workflowsCounts: {
        sender.push({ needsYou: 0, active: 0, total: 0 });
        return;
      }

      case WS_METHODS.homeWidgetsSubscribe: {
        sender.push({ widgets: [] });
        return;
      }

      case WS_METHODS.subscribeDeviceState: {
        sender.push({
          hostStatus: "disabled",
          hostStatuses: {},
          hosts: [],
          devices: [],
          sessions: [],
          onboardingCompleted: true,
          agentAccessEnabled: false,
          hubBasePath: "",
          revision: 0,
        });
        return;
      }

      case WS_METHODS.subscribeDiscoveredLocalServers: {
        sender.push({ servers: [] });
        return;
      }

      case WS_METHODS.subscribeAuthAccess: {
        sender.push({
          version: 1,
          revision: 1,
          type: "snapshot",
          payload: {
            pairingLinks: [],
            clientSessions: [],
            connectDevices: [],
          },
        });
        return;
      }

      case ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion: {
        sender.push(null);
        return;
      }

      case WS_METHODS.subscribePreviewEvents:
      case WS_METHODS.subscribeTerminalMetadata:
      case WS_METHODS.subscribeResourceTelemetry:
      case WS_METHODS.subscribeProjectClones:
      case WS_METHODS.pullRequestsSubscribeRefreshes:
      case WS_METHODS.pullRequestsSubscribeLinkedThreadRefreshes:
      case ORCHESTRATION_V2_WS_METHODS.subscribeCommandOutput: {
        // Keep open and idle until client unsubscribes.
        return;
      }

      default: {
        sender.endSuccess();
      }
    }
  }

  async #handleUnaryRpc(tag: string, payload: unknown): Promise<Exit.Exit<unknown, unknown>> {
    switch (tag) {
      case WS_METHODS.serverProbe:
        return Exit.succeed({ serverTime: new Date(this.#now()).toISOString() });

      case WS_METHODS.serverGetConfig:
        return Exit.succeed(this.buildServerConfig());

      case WS_METHODS.serverGetSettings:
        return Exit.succeed(this.store.serverSettings);

      case WS_METHODS.serverUpdateSettings: {
        const input = payload as { readonly patch?: ServerSettingsPatch };
        const patch = input.patch ?? {};
        const updated = this.store.updateServerSettings((current) => ({
          ...current,
          ...(patch.environmentName !== undefined
            ? { environmentName: patch.environmentName }
            : {}),
          ...(patch.environmentIcon !== undefined
            ? { environmentIcon: patch.environmentIcon }
            : {}),
          ...(patch.defaultModelSelection !== undefined
            ? { defaultModelSelection: patch.defaultModelSelection }
            : {}),
          ...(patch.defaultRuntimeMode !== undefined
            ? { defaultRuntimeMode: patch.defaultRuntimeMode }
            : {}),
        }));
        await this.store.save().catch(() => undefined);
        return Exit.succeed(updated);
      }

      case WS_METHODS.serverRefreshProviders:
        return Exit.succeed({ providers: this.#buildServerProviders() });

      case WS_METHODS.serverReportClientActivity:
        return Exit.void;

      case WS_METHODS.serverGetProviderRuntimeModeLimits:
        return Exit.succeed({ limits: [] });

      case WS_METHODS.serverDiscoverSourceControl:
        return Exit.succeed({ versionControlSystems: [], sourceControlProviders: [] });

      case WS_METHODS.serverListTextGeneratorModels:
        return Exit.succeed({ models: [] });

      case WS_METHODS.serverGetUsageSummary: {
        const input = isRecord(payload) ? payload : {};
        return Exit.succeed({
          contractVersion: USAGE_CONTRACT_VERSION,
          readAt: new Date(this.#now()).toISOString(),
          timeZone: typeof input.timeZone === "string" ? input.timeZone : "UTC",
          sinceDay: typeof input.sinceDay === "string" ? input.sinceDay : "2026-01-01",
          untilDay: typeof input.untilDay === "string" ? input.untilDay : "2026-01-01",
          buckets: [],
          sources: [],
          pricing: {
            status: "unavailable",
            source: "mobile-host",
            fetchedAt: null,
            knownModels: 0,
          },
          scanDurationMs: 0,
        });
      }

      case WS_METHODS.peerLinksList:
      case WS_METHODS.peerLinksNames:
        return Exit.succeed({ links: [] });

      case WS_METHODS.toolsList:
        return Exit.succeed({ mcpServers: [], skills: [] });

      case WS_METHODS.toolsAgentMcpServers:
        return Exit.succeed({ servers: [] });

      case WS_METHODS.mcpGatewayServers:
        return Exit.succeed({ enabled: false, servers: [] });

      case WS_METHODS.mcpServerIcons:
        return Exit.succeed({ icons: {} });

      case WS_METHODS.issueTrackersList:
        return Exit.succeed({ trackers: [], accounts: [], bindings: {}, accountBindings: {} });

      case WS_METHODS.deviceList:
        return Exit.succeed({
          hostStatus: "disabled",
          hostStatuses: {},
          hosts: [],
          devices: [],
          sessions: [],
          onboardingCompleted: true,
          agentAccessEnabled: false,
          hubBasePath: "",
          revision: 0,
        });

      case WS_METHODS.previewList:
        return Exit.succeed({
          sessions: [],
          serverEpoch: this.#serverEpoch,
          revision: 0,
        });

      case WS_METHODS.projectsListEntries:
        return Exit.succeed({ entries: [], truncated: false });

      case WS_METHODS.projectsEnsureScratch:
        return Exit.succeed({ projectId: MOBILE_HOST_DEFAULT_PROJECT_ID });

      case WS_METHODS.projectsCreateNew: {
        const input = payload as { readonly name: string };
        const id = ProjectId.make(`project:mobile:${generateMobileHostUuid()}`);
        const nowIso = new Date(this.#now()).toISOString();
        const workspaceRoot = `/device/${input.name.trim().replace(/[^a-zA-Z0-9._-]+/g, "-") || "workspace"}`;
        const project: Project = {
          id,
          title: input.name.trim() || "Workspace",
          workspaceRoot,
          defaultModelSelection: resolveDefaultModelSelection(this.store.config),
          scripts: [],
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        };
        this.store.upsertProject(project);
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ projectId: id, workspaceRoot });
      }

      case WS_METHODS.projectsMutate:
        return this.#handleProjectMutation(payload as ProjectMutation);

      case WS_METHODS.assetsCreateUrl:
        return this.#handleAssetsCreateUrl(
          payload as { readonly resource: Record<string, unknown> },
        );

      case WS_METHODS.assetsCreateUrls: {
        const input = payload as { readonly resources: ReadonlyArray<Record<string, unknown>> };
        const results = input.resources.map((resource) => {
          const single = this.#resolveAssetUrl(resource);
          if (single !== null) {
            return { ok: true as const, value: single };
          }
          return {
            ok: false as const,
            error: "Asset not found.",
          };
        });
        return Exit.succeed(decodeAssetCreateUrlsResult({ results }));
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadProjection: {
        const input = payload as { readonly threadId: ThreadId };
        const projection = this.store.getThreadProjection(input.threadId);
        if (!projection) {
          return Exit.fail(
            new OrchestrationV2GetThreadProjectionError({
              threadId: input.threadId,
              message: `Thread ${input.threadId} was not found.`,
            }),
          );
        }
        return Exit.succeed(projection);
      }

      case ORCHESTRATION_V2_WS_METHODS.getTurnItem: {
        const input = payload as { readonly threadId: ThreadId; readonly itemId: TurnItemId };
        const record = this.store.getThreadRecord(input.threadId);
        const item = record?.turnItems.find((candidate) => candidate.id === input.itemId) ?? null;
        return Exit.succeed({ item });
      }

      case ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot: {
        const shell = this.store.getShellSnapshot();
        return Exit.succeed({
          schemaVersion: shell.schemaVersion,
          snapshotSequence: shell.snapshotSequence,
          projects: shell.projects,
          threads: shell.archivedThreads,
        });
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadFamily: {
        const input = payload as { readonly threadId: ThreadId };
        const record = this.store.getThreadRecord(input.threadId);
        return Exit.succeed({
          snapshotSequence: this.store.sequence,
          threads: record ? [this.store.buildThreadShell(record)] : [],
        });
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadTitles: {
        const input = payload as { readonly threadIds: ReadonlyArray<ThreadId> };
        const titles: Record<string, string> = {};
        for (const threadId of input.threadIds) {
          const rec = this.store.getThreadRecord(threadId);
          if (rec) titles[threadId] = rec.thread.title;
        }
        return Exit.succeed(titles);
      }

      case ORCHESTRATION_V2_WS_METHODS.getThreadLinkMetadata: {
        const input = payload as { readonly threadIds: ReadonlyArray<ThreadId> };
        const result: Record<string, { readonly title: string; readonly projectId: ProjectId }> =
          {};
        for (const threadId of input.threadIds) {
          const rec = this.store.getThreadRecord(threadId);
          if (rec) {
            result[threadId] = { title: rec.thread.title, projectId: rec.thread.projectId };
          }
        }
        return Exit.succeed(result);
      }

      case ORCHESTRATION_V2_WS_METHODS.getWorktreeThreadIds:
        return Exit.succeed({ threadIds: [] });

      case ORCHESTRATION_V2_WS_METHODS.getOlderSettledThreads:
        return Exit.succeed({
          snapshotSequence: this.store.sequence,
          threads: [],
          counts: [],
        });

      case ORCHESTRATION_V2_WS_METHODS.listThreadArtifacts:
        return Exit.succeed({ artifacts: [] });

      case ORCHESTRATION_V2_WS_METHODS.getTurnDiff: {
        const input = payload as {
          readonly threadId: ThreadId;
          readonly fromTurnCount: number;
          readonly toTurnCount: number;
        };
        return Exit.succeed({
          threadId: input.threadId,
          fromTurnCount: input.fromTurnCount,
          toTurnCount: input.toTurnCount,
          diff: "",
        });
      }

      case ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff: {
        const input = payload as { readonly threadId: ThreadId; readonly toTurnCount: number };
        return Exit.succeed({
          threadId: input.threadId,
          fromTurnCount: 0,
          toTurnCount: input.toTurnCount,
          diff: "",
        });
      }

      case ORCHESTRATION_V2_WS_METHODS.searchThreads:
        return this.#handleSearchThreads(
          payload as {
            readonly query: string;
            readonly limit?: number | undefined;
            readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
          },
        );

      case ORCHESTRATION_V2_WS_METHODS.launchThread:
        return this.#handleLaunchThread(payload as OrchestrationV2ThreadLaunchInput);

      case ORCHESTRATION_V2_WS_METHODS.dispatchCommand:
        return this.#handleDispatchCommand(payload as OrchestrationV2Command);

      case ORCHESTRATION_V2_WS_METHODS.forceStopThread: {
        const input = payload as { readonly threadId: ThreadId };
        this.#abortActiveTurn(input.threadId, "Force stopped by user");
        return Exit.succeed({ outcome: "killed", sharedWithThreadIds: [] });
      }

      default:
        return Exit.fail(
          new EnvironmentAuthorizationError({
            message: `RPC method ${tag} is not supported on a Mobile Host environment.`,
            requiredScope: "orchestration:operate",
          }),
        );
    }
  }

  #resolveAssetUrl(resource: Record<string, unknown>): AssetCreateUrlResult | null {
    const tag = resource._tag;
    let candidateId: string | undefined;
    if (tag === "attachment" && typeof resource.attachmentId === "string") {
      candidateId = resource.attachmentId;
    } else if (tag === "media-file" && typeof resource.path === "string") {
      const match = /\/api\/assets\/([^/]+)/.exec(resource.path);
      candidateId = match ? match[1] : resource.path;
    } else if (tag === "tool-output-image" && typeof resource.itemId === "string") {
      candidateId = resource.itemId;
    }
    if (!candidateId) return null;
    const asset = this.store.getScreenshotAsset(candidateId);
    if (!asset) return null;
    return {
      relativeUrl: `/api/assets/${asset.assetId}/screenshot.jpg`,
      expiresAt: this.#now() + 30 * 60_000,
      ...(asset.width !== undefined && asset.height !== undefined
        ? { imageDimensions: { width: asset.width, height: asset.height } }
        : {}),
    };
  }

  #handleAssetsCreateUrl(input: {
    readonly resource: Record<string, unknown>;
  }): Exit.Exit<unknown, unknown> {
    const resolved = this.#resolveAssetUrl(input.resource);
    if (resolved !== null) {
      return Exit.succeed(resolved);
    }
    return Exit.fail(
      new AssetWorkspaceAssetNotFoundError({
        resource: input.resource as never,
      }),
    );
  }

  async #handleProjectMutation(mutation: ProjectMutation): Promise<Exit.Exit<unknown, unknown>> {
    const nowIso = new Date(this.#now()).toISOString();
    switch (mutation.type) {
      case "project.create": {
        const project: Project = {
          id: mutation.projectId,
          title: mutation.title,
          workspaceRoot: mutation.workspaceRoot,
          defaultModelSelection:
            mutation.defaultModelSelection ?? resolveDefaultModelSelection(this.store.config),
          scripts: mutation.scripts ?? [],
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        };
        this.store.upsertProject(project);
        await this.store.save().catch(() => undefined);
        return Exit.succeed(project);
      }

      case "project.update": {
        const existing = this.store.getProject(mutation.projectId);
        if (!existing) {
          return Exit.fail(
            new ProjectMutationError({
              commandId: mutation.commandId,
              message: `Project ${mutation.projectId} not found.`,
            }),
          );
        }
        const updated: Project = {
          ...existing,
          ...(mutation.title !== undefined ? { title: mutation.title } : {}),
          ...(mutation.workspaceRoot !== undefined
            ? { workspaceRoot: mutation.workspaceRoot }
            : {}),
          ...(mutation.defaultModelSelection !== undefined
            ? { defaultModelSelection: mutation.defaultModelSelection }
            : {}),
          ...(mutation.projectIcon !== undefined ? { projectIcon: mutation.projectIcon } : {}),
          ...(mutation.pinned !== undefined ? { pinnedAt: mutation.pinned ? nowIso : null } : {}),
          ...(mutation.archived !== undefined
            ? { archivedAt: mutation.archived ? nowIso : null }
            : {}),
          updatedAt: nowIso,
        };
        this.store.upsertProject(updated);
        await this.store.save().catch(() => undefined);
        return Exit.succeed(updated);
      }

      case "project.delete": {
        if (mutation.projectId === MOBILE_HOST_DEFAULT_PROJECT_ID) {
          return Exit.fail(
            new ProjectMutationError({
              commandId: mutation.commandId,
              message: "The default On-Device Workspace cannot be deleted.",
            }),
          );
        }
        const deleted = this.store.deleteProject(mutation.projectId);
        if (!deleted) {
          return Exit.fail(
            new ProjectMutationError({
              commandId: mutation.commandId,
              message: `Project ${mutation.projectId} not found.`,
            }),
          );
        }
        await this.store.save().catch(() => undefined);
        return Exit.succeed(deleted);
      }
    }
  }

  #handleSearchThreads(input: {
    readonly query: string;
    readonly limit?: number | undefined;
    readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  }): Exit.Exit<unknown, unknown> {
    const query = input.query.trim().toLowerCase();
    const limit = input.limit ?? 25;
    const projectFilter = input.projectIds ? new Set(input.projectIds) : null;
    const matches: Array<{
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly source: "user" | "assistant";
      readonly snippet: string;
      readonly messageCreatedAt: string | null;
      readonly messageId?: OrchestrationV2ConversationMessage["id"];
    }> = [];

    for (const record of this.store.listThreadRecords()) {
      if (projectFilter && !projectFilter.has(record.thread.projectId)) continue;
      if (matches.length >= limit) break;

      const msgMatch = [...record.messages]
        .reverse()
        .find(
          (msg) =>
            (msg.role === "user" || msg.role === "assistant") &&
            msg.text.toLowerCase().includes(query),
        );
      if (msgMatch && (msgMatch.role === "user" || msgMatch.role === "assistant")) {
        matches.push({
          threadId: record.thread.id,
          projectId: record.thread.projectId,
          source: msgMatch.role,
          snippet: msgMatch.text.slice(0, 240),
          messageCreatedAt: toIsoString(msgMatch.createdAt),
          messageId: msgMatch.id,
        });
      } else if (record.thread.title.toLowerCase().includes(query)) {
        matches.push({
          threadId: record.thread.id,
          projectId: record.thread.projectId,
          source: "user",
          snippet: record.thread.title.slice(0, 240),
          messageCreatedAt: toIsoString(record.thread.createdAt),
        });
      }
    }

    return Exit.succeed({
      matches,
      snapshotSequence: this.store.sequence,
    });
  }

  async #handleLaunchThread(
    input: OrchestrationV2ThreadLaunchInput,
  ): Promise<Exit.Exit<unknown, unknown>> {
    let record =
      input.threadId !== undefined ? this.store.getThreadRecord(input.threadId) : undefined;
    let resumed = false;
    let sequence = this.store.sequence;

    if (record && !input.reuseExistingThread) {
      return Exit.fail(
        new OrchestrationV2ThreadLaunchError({
          commandId: input.commandId,
          projectId: input.projectId,
          message: `Thread ${input.threadId} already exists.`,
          threadIdTaken: true,
        }),
      );
    }

    if (record) {
      resumed = true;
    } else {
      const created = this.store.createThread({
        threadId: input.threadId,
        projectId: input.projectId,
        title: input.title,
        titleRenamed: input.generateTitle === false,
        modelSelection: input.modelSelection,
        runtimeMode: input.runtimeMode,
        interactionMode: input.interactionMode,
        createdBy: "user",
        creationSource: input.creationSource ?? "mobile",
      });
      record = created.record;
      sequence = created.sequence;
    }

    if (input.initialMessage) {
      const started = this.#startAgentTurn(record, {
        messageId: input.initialMessage.messageId ?? this.#ids.messageId(),
        text: input.initialMessage.text,
        createdBy: "user",
        creationSource: input.creationSource ?? "mobile",
      });
      sequence = started.sequence;
    } else {
      await this.store.save().catch(() => undefined);
    }

    const projection = this.store.getThreadProjection(record.thread.id)!;
    return Exit.succeed({
      threadId: record.thread.id,
      projection,
      resumed,
      sequence,
    });
  }

  async #handleDispatchCommand(
    command: OrchestrationV2Command,
  ): Promise<Exit.Exit<unknown, unknown>> {
    const failCommand = (message: string) =>
      Exit.fail(
        new OrchestrationV2DispatchCommandError({
          commandId: command.commandId,
          commandType: command.type,
          message,
        }),
      );

    switch (command.type) {
      case "thread.create": {
        const created = this.store.createThread({
          threadId: command.threadId,
          projectId: command.projectId,
          title: command.title,
          titleRenamed: command.titleRenamed,
          modelSelection: command.modelSelection,
          runtimeMode: command.runtimeMode,
          interactionMode: command.interactionMode,
          createdBy: command.createdBy,
          creationSource: command.creationSource,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence: created.sequence });
      }

      case "message.dispatch": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        if (command.modelSelection) {
          record.thread = {
            ...record.thread,
            providerInstanceId: command.modelSelection.instanceId,
            modelSelection: command.modelSelection,
            updatedAt: this.store.getNowUtc(),
          };
        }
        if (
          command.dispatchMode.type === "restart_active" ||
          command.dispatchMode.type === "steer_active"
        ) {
          this.#abortActiveTurn(record.thread.id, "Restarted by new message");
        }
        const started = this.#startAgentTurn(record, {
          messageId: command.messageId,
          text: command.text,
          createdBy: command.createdBy,
          creationSource: command.creationSource,
        });
        return Exit.succeed({ sequence: started.sequence });
      }

      case "thread.stop": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const sequence = this.#abortActiveTurn(
          record.thread.id,
          command.reason ?? "Stopped by user",
        );
        return Exit.succeed({ sequence });
      }

      case "run.interrupt": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const sequence = this.#abortActiveTurn(
          record.thread.id,
          command.reason ?? "Stopped by user",
        );
        return Exit.succeed({ sequence });
      }

      case "runtime-request.respond": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const pending = this.#pendingApprovals.get(command.requestId);
        if (!pending || pending.threadId !== command.threadId) {
          return failCommand(`Pending request ${command.requestId} was not found.`);
        }
        const decision: ProviderApprovalDecision = command.decision ?? "decline";
        this.#pendingApprovals.delete(command.requestId);
        pending.resolve({ decision, feedback: command.feedback });
        const sequence = this.store.nextSequence();
        return Exit.succeed({ sequence });
      }

      case "thread.delete": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        if (command.onlyIfUnused && (record.runs.length > 0 || record.messages.length > 0)) {
          return Exit.succeed({ sequence: this.store.sequence });
        }
        this.#abortActiveTurn(record.thread.id, "Thread deleted");
        const now = this.store.getNowUtc();
        record.thread = { ...record.thread, deletedAt: now, updatedAt: now };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.deleted",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.archive":
      case "thread.unarchive": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        const archiving = command.type === "thread.archive";
        const previousLocation = record.thread.archivedAt !== null ? "archive" : "active";
        record.thread = {
          ...record.thread,
          archivedAt: archiving ? now : null,
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(
          record,
          {
            id: this.#ids.eventId(),
            threadId: record.thread.id,
            type: archiving ? "thread.archived" : "thread.unarchived",
            payload: record.thread,
            occurredAt: now,
          },
          { updateShell: false },
        );
        this.store.emitShell({
          kind: "thread.removed",
          sequence,
          location: previousLocation,
          threadId: record.thread.id,
        });
        this.store.emitShell({
          kind: "thread.updated",
          sequence,
          location: archiving ? "archive" : "active",
          thread: this.store.buildThreadShell(record),
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.settle": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = command.settledAt ?? this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          settledOverride: "settled",
          settledAt: now,
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.settled",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.unsettle": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          settledOverride: "active",
          settledAt: null,
          unsettledAt: now,
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.unsettled",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.pin": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          pinnedAt: now,
          ...(command.orderKey !== undefined ? { pinOrderKey: command.orderKey } : {}),
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.pinned",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.unpin": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          pinnedAt: null,
          pinOrderKey: null,
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.unpinned",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.metadata.update": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          ...(command.title !== undefined ? { title: command.title, titleRenamed: true } : {}),
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.metadata-updated",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.runtime-mode.set": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          runtimeMode: command.runtimeMode,
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.runtime-mode-updated",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.interaction-mode.set": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          interactionMode: command.interactionMode,
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.interaction-mode-updated",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.model-selection.set": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const now = this.store.getNowUtc();
        record.thread = {
          ...record.thread,
          providerInstanceId: command.modelSelection.instanceId,
          modelSelection: command.modelSelection,
          updatedAt: now,
        };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.model-selection-updated",
          payload: record.thread,
          occurredAt: now,
        });
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ sequence });
      }

      case "thread.visit": {
        const record = this.store.getThreadRecord(command.threadId);
        if (!record) return failCommand(`Thread ${command.threadId} not found.`);
        const visitedAt = nowDateTimeUtc(Date.parse(command.visitedAt) || this.#now());
        record.thread = { ...record.thread, lastVisitedAt: visitedAt };
        const sequence = this.store.emitThreadDomainEvent(record, {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.visit-recorded",
          payload: { lastVisitedAt: visitedAt },
          occurredAt: visitedAt,
        });
        return Exit.succeed({ sequence });
      }

      default:
        return Exit.succeed({ sequence: this.store.sequence });
    }
  }

  #abortActiveTurn(threadId: ThreadId, reason: string): number {
    const active = this.#activeTurns.get(threadId);
    if (active) {
      active.abortController.abort(new Error(reason));
    }
    for (const [requestId, pending] of this.#pendingApprovals.entries()) {
      if (pending.threadId === threadId) {
        this.#pendingApprovals.delete(requestId);
        pending.resolve({ decision: "cancel", feedback: reason });
      }
    }
    return this.store.sequence;
  }

  #resolveSelectedProvider(record: MobileHostThreadRecord): {
    readonly providerId: MobileHostProviderId;
    readonly model: string;
  } {
    const parsed = parseMobileHostProviderInstanceId(record.thread.modelSelection.instanceId);
    if (parsed !== null) {
      return {
        providerId: parsed,
        model: record.thread.modelSelection.model,
      };
    }
    const fallback = resolveDefaultModelSelection(this.store.config);
    return {
      providerId: parseMobileHostProviderInstanceId(fallback.instanceId) ?? "gemini",
      model: fallback.model,
    };
  }

  #startAgentTurn(
    record: MobileHostThreadRecord,
    input: {
      readonly messageId: OrchestrationV2ConversationMessage["id"];
      readonly text: string;
      readonly createdBy: "user" | "agent" | "system";
      readonly creationSource: "web" | "mobile" | "mcp" | "provider" | "server";
    },
  ): { readonly runId: OrchestrationV2Run["id"]; readonly sequence: number } {
    const now = this.store.getNowUtc();
    const runId = this.#ids.runId();
    const nodeId = this.#ids.nodeId();
    const providerThreadId = record.thread.activeProviderThreadId ?? this.#ids.providerThreadId();
    const providerTurnId = this.#ids.providerTurnId();
    const runOrdinal = record.runs.length + 1;

    const run: OrchestrationV2Run = {
      id: runId,
      threadId: record.thread.id,
      ordinal: runOrdinal,
      providerInstanceId: record.thread.modelSelection.instanceId,
      modelSelection: record.thread.modelSelection,
      providerThreadId,
      userMessageId: input.messageId,
      rootNodeId: nodeId,
      activeAttemptId: null,
      status: "running",
      requestedAt: now,
      startedAt: now,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    };
    record.runs.push(run);

    const providerTurn: OrchestrationV2ProviderTurn = {
      id: providerTurnId,
      providerThreadId,
      nodeId,
      runAttemptId: null,
      nativeTurnRef: null,
      ordinal: runOrdinal,
      status: "running",
      startedAt: now,
      completedAt: null,
      model: record.thread.modelSelection.model,
    };
    record.providerTurns.push(providerTurn);

    const userMessage: OrchestrationV2ConversationMessage = {
      id: input.messageId,
      threadId: record.thread.id,
      runId,
      nodeId,
      role: "user",
      text: input.text,
      attachments: [],
      streaming: false,
      createdBy: input.createdBy,
      creationSource: input.creationSource,
      createdAt: now,
      updatedAt: now,
    };
    record.messages.push(userMessage);

    const userItem: OrchestrationV2TurnItem = {
      type: "user_message",
      id: this.#ids.turnItemId(),
      threadId: record.thread.id,
      runId,
      nodeId,
      providerThreadId,
      providerTurnId,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: record.nextOrdinal++,
      status: "completed",
      title: null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      createdBy: input.createdBy,
      creationSource: input.creationSource,
      messageId: input.messageId,
      inputIntent: "turn_start",
      text: input.text,
      attachments: [],
    };
    record.turnItems.push(userItem);

    record.llmMessages.push({
      role: "user",
      content: [{ type: "text", text: input.text }],
    });

    const shouldAutoTitle =
      record.runs.length === 1 &&
      record.thread.titleRenamed !== true &&
      input.text.trim().length > 0;
    record.thread = {
      ...record.thread,
      ...(shouldAutoTitle ? { title: deriveThreadTitleFromPrompt(input.text) } : {}),
      activeProviderThreadId: providerThreadId,
      updatedAt: now,
    };

    if (shouldAutoTitle) {
      this.store.emitThreadDomainEvent(
        record,
        {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          type: "thread.metadata-updated",
          payload: record.thread,
          occurredAt: now,
        },
        { updateShell: false },
      );
    }

    this.store.emitThreadDomainEvent(
      record,
      {
        id: this.#ids.eventId(),
        threadId: record.thread.id,
        runId,
        type: "run.created",
        payload: run,
        occurredAt: now,
      },
      { updateShell: false },
    );
    this.store.emitThreadDomainEvent(
      record,
      {
        id: this.#ids.eventId(),
        threadId: record.thread.id,
        runId,
        type: "message.updated",
        payload: userMessage,
        occurredAt: now,
      },
      { updateShell: false },
    );
    const sequence = this.store.emitThreadDomainEvent(record, {
      id: this.#ids.eventId(),
      threadId: record.thread.id,
      runId,
      type: "turn-item.updated",
      payload: userItem,
      occurredAt: now,
    });

    const abortController = new AbortController();
    const completion = this.#runAgentTurnLoop({
      record,
      run,
      providerTurn,
      nodeId,
      providerThreadId,
      abortController,
    }).finally(() => {
      const current = this.#activeTurns.get(record.thread.id);
      if (current?.runId === runId) {
        this.#activeTurns.delete(record.thread.id);
      }
    });

    this.#activeTurns.set(record.thread.id, {
      runId,
      abortController,
      completion,
    });

    return { runId, sequence };
  }

  /** Wait for an active turn on a thread (useful for tests & clean shutdown). */
  async waitForActiveTurn(threadId: ThreadId): Promise<void> {
    const active = this.#activeTurns.get(threadId);
    if (active) {
      await active.completion;
    }
  }

  async #runAgentTurnLoop(context: {
    readonly record: MobileHostThreadRecord;
    run: OrchestrationV2Run;
    providerTurn: OrchestrationV2ProviderTurn;
    readonly nodeId: OrchestrationV2RuntimeRequest["nodeId"];
    readonly providerThreadId: OrchestrationV2ProviderTurn["providerThreadId"];
    readonly abortController: AbortController;
  }): Promise<void> {
    const { record, nodeId, providerThreadId, abortController } = context;
    const providerSessionId = this.#ids.providerSessionId();

    const replaceRun = (next: OrchestrationV2Run) => {
      context.run = next;
      const idx = record.runs.findIndex((r) => r.id === next.id);
      if (idx >= 0) record.runs[idx] = next;
      const now = this.store.getNowUtc();
      record.thread = { ...record.thread, updatedAt: now };
      this.store.emitThreadDomainEvent(record, {
        id: this.#ids.eventId(),
        threadId: record.thread.id,
        runId: next.id,
        type: "run.updated",
        payload: next,
        occurredAt: now,
      });
    };

    const replaceProviderTurn = (next: OrchestrationV2ProviderTurn) => {
      context.providerTurn = next;
      const idx = record.providerTurns.findIndex((t) => t.id === next.id);
      if (idx >= 0) record.providerTurns[idx] = next;
      this.store.emitThreadDomainEvent(
        record,
        {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          runId: context.run.id,
          type: "provider-turn.updated",
          payload: next,
          occurredAt: this.store.getNowUtc(),
        },
        { updateShell: false },
      );
    };

    const upsertTurnItem = (item: OrchestrationV2TurnItem, updateShell = false) => {
      const idx = record.turnItems.findIndex((i) => i.id === item.id);
      if (idx >= 0) record.turnItems[idx] = item;
      else record.turnItems.push(item);
      this.store.emitThreadDomainEvent(
        record,
        {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          runId: context.run.id,
          type: "turn-item.updated",
          payload: item,
          occurredAt: item.updatedAt,
        },
        { updateShell },
      );
    };

    const upsertMessage = (message: OrchestrationV2ConversationMessage, updateShell = false) => {
      const idx = record.messages.findIndex((m) => m.id === message.id);
      if (idx >= 0) record.messages[idx] = message;
      else record.messages.push(message);
      this.store.emitThreadDomainEvent(
        record,
        {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          runId: context.run.id,
          type: "message.updated",
          payload: message,
          occurredAt: message.updatedAt,
        },
        { updateShell },
      );
    };

    const upsertRuntimeRequest = (req: OrchestrationV2RuntimeRequest) => {
      const idx = record.runtimeRequests.findIndex((r) => r.id === req.id);
      if (idx >= 0) record.runtimeRequests[idx] = req;
      else record.runtimeRequests.push(req);
      this.store.emitThreadDomainEvent(record, {
        id: this.#ids.eventId(),
        threadId: record.thread.id,
        runId: context.run.id,
        type: "runtime-request.updated",
        payload: req,
        occurredAt: this.store.getNowUtc(),
      });
    };

    try {
      const config = this.store.config;
      const { providerId, model } = this.#resolveSelectedProvider(record);
      const providerConfig = config.providers[providerId];

      if (!isMobileHostProviderConfigured(providerConfig)) {
        throw new Error(
          `${MOBILE_HOST_PROVIDER_META[providerId].displayName} is not configured. Add an API key in Mobile Host settings.`,
        );
      }

      const phoneToolsEnabled =
        config.phoneAutomationEnabled &&
        config.platform === "android" &&
        this.#automationBackend !== undefined;
      let accessibilityEnabled = false;
      if (phoneToolsEnabled && this.#automationBackend) {
        try {
          accessibilityEnabled = await this.#automationBackend.isPhoneAccessibilityEnabled();
        } catch {
          accessibilityEnabled = false;
        }
      }

      const systemPrompt = buildMobileHostSystemPrompt({
        deviceName: config.deviceName,
        platform: config.platform,
        phoneAutomationEnabled: phoneToolsEnabled,
        accessibilityEnabled,
      });
      const tools = phoneToolsEnabled ? PHONE_TOOL_DEFINITIONS : undefined;

      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let totalCachedInputTokens = 0;

      for (let step = 0; step < this.#maxAgentSteps; step += 1) {
        if (abortController.signal.aborted) break;

        let assistantMessage: OrchestrationV2ConversationMessage | null = null;
        let assistantItem: Extract<
          OrchestrationV2TurnItem,
          { readonly type: "assistant_message" }
        > | null = null;
        let streamedText = "";

        const ensureAssistantBubble = (at: DateTime.Utc) => {
          if (assistantMessage && assistantItem) return;
          const messageId = this.#ids.messageId();
          const itemId = this.#ids.turnItemId();
          assistantMessage = {
            id: messageId,
            threadId: record.thread.id,
            runId: context.run.id,
            nodeId,
            role: "assistant",
            text: "",
            attachments: [],
            streaming: true,
            createdBy: "agent",
            creationSource: "server",
            createdAt: at,
            updatedAt: at,
          };
          assistantItem = {
            type: "assistant_message",
            id: itemId,
            threadId: record.thread.id,
            runId: context.run.id,
            nodeId,
            providerThreadId,
            providerTurnId: context.providerTurn.id,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: record.nextOrdinal++,
            status: "running",
            title: null,
            startedAt: at,
            completedAt: null,
            updatedAt: at,
            messageId,
            text: "",
            streaming: true,
          };
          upsertMessage(assistantMessage, false);
          upsertTurnItem(assistantItem, false);
        };

        const result = await streamMobileLlmCompletion({
          provider: providerId,
          apiKey: providerConfig.apiKey,
          baseUrl: providerConfig.baseUrl,
          model,
          systemPrompt,
          messages: record.llmMessages,
          tools,
          signal: abortController.signal,
          fetchFn: this.#fetchFn,
          onTextDelta: (delta) => {
            if (!delta || abortController.signal.aborted) return;
            const at = this.store.getNowUtc();
            ensureAssistantBubble(at);
            const offset = streamedText.length;
            streamedText += delta;
            assistantMessage = { ...assistantMessage!, text: streamedText, updatedAt: at };
            assistantItem = { ...assistantItem!, text: streamedText, updatedAt: at };
            const msgIdx = record.messages.findIndex((m) => m.id === assistantMessage!.id);
            if (msgIdx >= 0) record.messages[msgIdx] = assistantMessage;
            const itemIdx = record.turnItems.findIndex((i) => i.id === assistantItem!.id);
            if (itemIdx >= 0) record.turnItems[itemIdx] = assistantItem;
            this.store.emitTextDelta({
              threadId: record.thread.id,
              messageId: assistantMessage.id,
              itemId: assistantItem.id,
              offset,
              chunk: delta,
              occurredAt: at,
            });
          },
        });

        if (result.usage) {
          this.#accumulateUsage(result.usage, (totals) => {
            totalInputTokens += totals.inputTokens;
            totalOutputTokens += totals.outputTokens;
            totalCachedInputTokens += totals.cachedInputTokens ?? 0;
          });
          replaceProviderTurn({
            ...context.providerTurn,
            tokenUsage: {
              usedTokens: totalInputTokens + totalOutputTokens,
              inputTokens: totalInputTokens,
              outputTokens: totalOutputTokens,
              ...(totalCachedInputTokens > 0 ? { cachedInputTokens: totalCachedInputTokens } : {}),
              updatedAt: new Date(this.#now()).toISOString(),
            },
          });
        }

        const stepEndAt = this.store.getNowUtc();
        const finalStepText = result.text || streamedText;
        if (finalStepText.length > 0) {
          ensureAssistantBubble(stepEndAt);
          assistantMessage = {
            ...assistantMessage!,
            text: finalStepText,
            streaming: false,
            updatedAt: stepEndAt,
          };
          assistantItem = {
            ...assistantItem!,
            text: finalStepText,
            streaming: false,
            status: "completed",
            completedAt: stepEndAt,
            updatedAt: stepEndAt,
          };
          upsertMessage(assistantMessage, false);
          upsertTurnItem(assistantItem, true);
        }

        record.llmMessages.push({
          role: "assistant",
          text: finalStepText,
          ...(result.toolCalls.length > 0 ? { toolCalls: result.toolCalls } : {}),
        });

        if (result.toolCalls.length === 0 || abortController.signal.aborted) {
          break;
        }

        for (const toolCall of result.toolCalls) {
          if (abortController.signal.aborted) break;

          const classification = classifyPhoneToolApproval({
            toolName: toolCall.name,
            args: toolCall.arguments,
            approvalMode: this.store.config.approvalMode,
            threadRuntimeMode: record.thread.runtimeMode,
          });

          const toolStartAt = this.store.getNowUtc();
          const toolItemId = this.#ids.turnItemId();
          const baseToolItem: Extract<OrchestrationV2TurnItem, { readonly type: "dynamic_tool" }> =
            {
              type: "dynamic_tool",
              id: toolItemId,
              threadId: record.thread.id,
              runId: context.run.id,
              nodeId,
              providerThreadId,
              providerTurnId: context.providerTurn.id,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: record.nextOrdinal++,
              status: classification.requiresApproval ? "waiting" : "running",
              title: classification.summary,
              startedAt: toolStartAt,
              completedAt: null,
              updatedAt: toolStartAt,
              toolName: toolCall.name,
              input: toolCall.arguments,
            };
          upsertTurnItem(baseToolItem, true);

          if (classification.requiresApproval) {
            const requestId = this.#ids.runtimeRequestId();
            const approvalCreatedAt = this.store.getNowUtc();
            const runtimeRequest: OrchestrationV2RuntimeRequest = {
              id: requestId,
              nodeId,
              providerTurnId: context.providerTurn.id,
              nativeRequestRef: null,
              kind: "command",
              status: "pending",
              responseCapability: {
                type: "live",
                providerSessionId,
                supportsFeedback: true,
              },
              createdAt: approvalCreatedAt,
              resolvedAt: null,
            };

            const approvalItem: Extract<
              OrchestrationV2TurnItem,
              { readonly type: "approval_request" }
            > = {
              type: "approval_request",
              id: this.#ids.turnItemId(),
              threadId: record.thread.id,
              runId: context.run.id,
              nodeId,
              providerThreadId,
              providerTurnId: context.providerTurn.id,
              nativeItemRef: null,
              parentItemId: toolItemId,
              ordinal: record.nextOrdinal++,
              status: "waiting",
              title: classification.summary,
              startedAt: approvalCreatedAt,
              completedAt: null,
              updatedAt: approvalCreatedAt,
              requestId,
              requestKind: "command",
              prompt: classification.summary,
              ...(classification.riskReason ? { reason: classification.riskReason } : {}),
              options: [
                { decision: "accept", label: "Allow" },
                { decision: "decline", label: "Deny" },
              ],
            };

            upsertTurnItem(approvalItem, false);
            upsertRuntimeRequest(runtimeRequest);
            replaceRun({ ...context.run, status: "waiting" });

            const response = await new Promise<{
              readonly decision: ProviderApprovalDecision;
              readonly feedback?: string | undefined;
            }>((resolve) => {
              this.#pendingApprovals.set(requestId, {
                threadId: record.thread.id,
                requestId,
                resolve,
              });
            });

            const resolvedAt = this.store.getNowUtc();
            const approved =
              response.decision === "accept" ||
              response.decision === "acceptForSession" ||
              response.decision === "acceptAlways";
            const cancelled = response.decision === "cancel" || abortController.signal.aborted;

            upsertRuntimeRequest({
              ...runtimeRequest,
              status: cancelled ? "cancelled" : "resolved",
              resolvedAt,
              decision: response.decision,
              ...(response.feedback !== undefined ? { feedback: response.feedback } : {}),
            });
            upsertTurnItem(
              {
                ...approvalItem,
                status: cancelled ? "cancelled" : "completed",
                completedAt: resolvedAt,
                updatedAt: resolvedAt,
              },
              false,
            );

            if (!abortController.signal.aborted) {
              replaceRun({ ...context.run, status: "running" });
            }

            if (!approved) {
              const denialOutput = {
                ok: false,
                denied: true,
                decision: response.decision,
                ...(response.feedback ? { feedback: response.feedback } : {}),
              };
              upsertTurnItem(
                {
                  ...baseToolItem,
                  status: "cancelled",
                  output: denialOutput,
                  completedAt: resolvedAt,
                  updatedAt: resolvedAt,
                },
                true,
              );
              record.llmMessages.push({
                role: "tool",
                toolCallId: toolCall.id,
                toolName: toolCall.name,
                content: JSON.stringify(denialOutput),
              });
              continue;
            }

            upsertTurnItem(
              {
                ...baseToolItem,
                status: "running",
                updatedAt: resolvedAt,
              },
              false,
            );
          }

          if (abortController.signal.aborted) break;

          const execResult = await executePhoneTool(
            this.#automationBackend,
            toolCall.name,
            toolCall.arguments,
            (shot) => this.store.saveScreenshotAsset(shot),
          );

          const toolEndAt = this.store.getNowUtc();
          upsertTurnItem(
            {
              ...baseToolItem,
              status: execResult.ok ? "completed" : "failed",
              output: execResult.output,
              ...(execResult.width !== undefined && execResult.height !== undefined
                ? {
                    viewedImageDimensions: {
                      width: Math.max(1, Math.floor(execResult.width)),
                      height: Math.max(1, Math.floor(execResult.height)),
                    },
                  }
                : {}),
              completedAt: toolEndAt,
              updatedAt: toolEndAt,
            },
            true,
          );

          record.llmMessages.push({
            role: "tool",
            toolCallId: toolCall.id,
            toolName: toolCall.name,
            content: execResult.textForLlm,
            ...(execResult.imageBase64 && execResult.mimeType
              ? {
                  image: {
                    mimeType: execResult.mimeType,
                    base64Data: execResult.imageBase64,
                  },
                }
              : {}),
          });
        }
      }

      const endAt = this.store.getNowUtc();
      const finalStatus = abortController.signal.aborted ? "interrupted" : "completed";
      replaceProviderTurn({
        ...context.providerTurn,
        status: finalStatus,
        completedAt: endAt,
      });
      replaceRun({
        ...context.run,
        status: finalStatus,
        completedAt: endAt,
      });
      this.#lastError = null;
      await this.store.save().catch(() => undefined);
    } catch (error) {
      const endAt = this.store.getNowUtc();
      if (abortController.signal.aborted) {
        replaceProviderTurn({
          ...context.providerTurn,
          status: "interrupted",
          completedAt: endAt,
        });
        replaceRun({
          ...context.run,
          status: "interrupted",
          completedAt: endAt,
        });
      } else {
        const errorMessage = (error instanceof Error ? error.message : String(error)).slice(
          0,
          4000,
        );
        this.#lastError = errorMessage;
        const errorItem: Extract<OrchestrationV2TurnItem, { readonly type: "error" }> = {
          type: "error",
          id: this.#ids.turnItemId(),
          threadId: record.thread.id,
          runId: context.run.id,
          nodeId,
          providerThreadId,
          providerTurnId: context.providerTurn.id,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: record.nextOrdinal++,
          status: "failed",
          title: "Mobile Host Error",
          startedAt: endAt,
          completedAt: endAt,
          updatedAt: endAt,
          failure: {
            class: "provider_error",
            message: errorMessage || "On-device provider error.",
            code: null,
            retryable: true,
          },
        };
        upsertTurnItem(errorItem, false);
        replaceProviderTurn({
          ...context.providerTurn,
          status: "failed",
          completedAt: endAt,
        });
        replaceRun({
          ...context.run,
          status: "failed",
          completedAt: endAt,
        });
      }
      await this.store.save().catch(() => undefined);
    }
  }

  #accumulateUsage(usage: MobileLlmUsage, cb: (usage: MobileLlmUsage) => void): void {
    cb(usage);
  }
}

export function isCauseInterrupt(cause: Cause.Cause<unknown>): boolean {
  return Cause.hasInterruptsOnly(cause);
}
