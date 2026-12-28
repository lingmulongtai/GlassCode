/* oxlint-disable t3code/no-untranslated-copy -- On-device server engine emits server-authored wire strings, errors, and provider metadata that stay English per docs/internals/14_i18n.md. */
import { type BoardAction, type BoardSeat, type BoardState } from "@t3tools/contracts/agentBoard";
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
import type {
  ChatAttachment,
  ChatImageAttachment,
  PersistChatAttachmentsInput,
} from "@t3tools/contracts/chatAttachment";
import {
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts/environment";
import {
  EnvironmentAuthInvalidError,
  EnvironmentResourceNotFoundError,
} from "@t3tools/contracts/environmentHttp";
import {
  FilesystemBrowseError,
  type FilesystemBrowseEntry,
  type FilesystemBrowseInput,
  type FilesystemBrowseResult,
  type FilesystemEntryMetadata,
  type FilesystemGetMetadataInput,
  type FilesystemGetMetadataResult,
} from "@t3tools/contracts/filesystem";
import type {
  VcsBranchStatus,
  VcsListRefsResult,
  VcsRefreshStatusResult,
  VcsStatusLocalResult,
  VcsStatusStreamEvent,
} from "@t3tools/contracts/git";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestrationDispatchCommandError } from "@t3tools/contracts/orchestrationDispatch";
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
  ProjectReadFileError,
  ProjectSnapshot,
  ProjectWriteFileError,
  type Project,
  type ProjectCreateNewInput,
  type ProjectMutation,
  type ProjectReadFileInput,
  type ProjectReadFileResult,
  type ProjectWriteFileInput,
} from "@t3tools/contracts/project";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { HostDiskSnapshot, HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import { WS_METHODS, WsRpcGroup } from "@t3tools/contracts/rpc";
import {
  ServerConfig,
  type ServerConfigStreamEvent,
  type ServerDirectEndpoint,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts/server";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";
import {
  TerminalCwdStatError,
  type TerminalAttachInput,
  type TerminalAttachStreamEvent,
  type TerminalCloseInput,
  type TerminalObserveInput,
  type TerminalOpenInput,
  type TerminalResizeInput,
  type TerminalSessionSnapshot,
  type TerminalWriteInput,
} from "@t3tools/contracts/terminal";
import { USAGE_CONTRACT_VERSION } from "@t3tools/contracts/usage";
import { isWindowsAbsolutePath } from "@t3tools/shared/path";
import {
  MOBILE_SYSTEM_MONITOR_PROBE_COMMAND,
  encodeSystemMonitorFrame,
  type SystemMonitorHistoryPoint,
} from "@t3tools/shared/systemMonitor";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import * as Schema from "effect/Schema";

import type { ClientDeviceSystemSnapshot } from "../../native/deviceMonitor";
import {
  streamMobileLlmCompletion,
  type MobileLlmContentPart,
  type MobileLlmMessage,
  type MobileLlmToolCall,
  type MobileLlmUsage,
} from "./llmStreamClient";
import { isTemporaryChatWorkspaceRoot } from "../threads/temporaryChat";
import {
  MobileHostBoardRuntime,
  buildMobileHostBoardSystemPrompt,
  sameBoardModelSelection,
  type ExecuteBoardSeatTurnInput,
  type ExecuteBoardSeatTurnResult,
  type PreparedBoardSeatThread,
} from "./mobileHostAgentBoard";
import {
  createMobileHostOAuthRefresher,
  decodeBase64UrlBytes,
  decodeBase64UrlToString,
  enableGitHubCopilotModelPolicy,
  isMobileHostOAuthExpired,
  type MobileHostOAuthRefresher,
} from "./mobileHostOAuth";
import {
  MOBILE_HOST_DEFAULT_PROJECT_ID,
  MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
  MOBILE_HOST_NEW_PROJECTS_ROOT,
  MOBILE_HOST_SCRATCH_PROJECT_ID,
  MOBILE_HOST_SCRATCH_WORKSPACE_ROOT,
  MobileHostStore,
  makeEntityIds,
  nowDateTimeUtc,
  resolveDefaultModelSelection,
  toIsoString,
  type MobileHostThreadRecord,
} from "./mobileHostStore";
import {
  MEMORY_TOOL_DEFINITIONS,
  MEMORY_TOOL_NAME_SET,
  PHONE_TOOL_DEFINITIONS,
  buildMobileHostSystemPrompt,
  classifyPhoneToolApproval,
  executePhoneTool,
  summarizePhoneToolCall,
  type PhoneToolExecutionResult,
} from "./phoneTools";
import {
  MOBILE_HOST_PROVIDER_IDS,
  MOBILE_HOST_PROVIDER_META,
  MOBILE_HOST_SERVER_VERSION,
  buildMobileHostPairingUrl,
  generateMobileHostPairingCode,
  generateMobileHostSecretToken,
  generateMobileHostUuid,
  getMobileHostEffectiveAuthMode,
  isMobileHostProviderConfigured,
  mobileHostProviderInstanceId,
  parseMobileHostProviderInstanceId,
  resolveMobileHostProviderModels,
  type MobileHostAuthMode,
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
const MEDIA_TICKET_TTL_MS = 30 * 60_000;
const OAUTH_RATE_LIMIT_WINDOW_MS = 60_000;
const OAUTH_RATE_LIMIT_MAX_FAILURES = 10;
const OAUTH_RATE_LIMIT_LOCKOUT_MS = 60_000;
const DEFAULT_MAX_AGENT_STEPS = 16;
const SYSTEM_MONITOR_POLL_INTERVAL_MS = 2_000;
const SYSTEM_MONITOR_HISTORY_CHUNK_SIZE = 150;
const SYSTEM_MONITOR_PROBE_MARKER = MOBILE_SYSTEM_MONITOR_PROBE_COMMAND.trim();
const SYSTEM_MONITOR_UNSUPPORTED_OUTPUT = "@@SM-UNSUPPORTED@@\n";
const MAX_VIRTUAL_WORKSPACE_FILES = 256;
const MAX_VIRTUAL_WORKSPACE_FILE_BYTES = 2 * 1024 * 1024;
const STANDARD_BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const GRANTED_SCOPES = AuthStandardClientScopes;
const GRANTED_SCOPE_STRING = GRANTED_SCOPES.join(" ");

interface VirtualWorkspaceFile {
  readonly cwd: string;
  readonly relativePath: string;
  readonly encoding: "utf8" | "base64";
  readonly contents: string;
  readonly byteLength: number;
}

function encodeStandardBase64(bytes: Uint8Array): string {
  let out = "";
  const length = bytes.length;
  let index = 0;

  while (index + 2 < length) {
    const chunk = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!;
    out +=
      STANDARD_BASE64_ALPHABET[(chunk >>> 18) & 0x3f]! +
      STANDARD_BASE64_ALPHABET[(chunk >>> 12) & 0x3f]! +
      STANDARD_BASE64_ALPHABET[(chunk >>> 6) & 0x3f]! +
      STANDARD_BASE64_ALPHABET[chunk & 0x3f]!;
    index += 3;
  }

  const remaining = length - index;
  if (remaining === 1) {
    const chunk = bytes[index]!;
    out += `${STANDARD_BASE64_ALPHABET[(chunk >>> 2) & 0x3f]!}${STANDARD_BASE64_ALPHABET[(chunk & 0x03) << 4]!}==`;
  } else if (remaining === 2) {
    const chunk = (bytes[index]! << 8) | bytes[index + 1]!;
    out += `${STANDARD_BASE64_ALPHABET[(chunk >>> 10) & 0x3f]!}${STANDARD_BASE64_ALPHABET[(chunk >>> 4) & 0x3f]!}${STANDARD_BASE64_ALPHABET[(chunk & 0x0f) << 2]!}=`;
  }

  return out;
}

function expandVirtualHomePath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (trimmed === "~") return MOBILE_HOST_DEFAULT_WORKSPACE_ROOT;
  if (trimmed.startsWith("~/")) {
    return `${MOBILE_HOST_DEFAULT_WORKSPACE_ROOT}/${trimmed.slice(2)}`;
  }
  return trimmed;
}

function normalizeVirtualPosixPath(rawPath: string): string {
  const expanded = expandVirtualHomePath(rawPath);
  const rawSegments = expanded.split("/");
  const resolved: Array<string> = [];
  for (const segment of rawSegments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }
  return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
}

function posixDirname(normalizedPath: string): string {
  if (normalizedPath === "/") return "/";
  const idx = normalizedPath.lastIndexOf("/");
  if (idx <= 0) return "/";
  return normalizedPath.slice(0, idx);
}

function posixBasename(normalizedPath: string): string {
  if (normalizedPath === "/") return "";
  const idx = normalizedPath.lastIndexOf("/");
  return idx >= 0 ? normalizedPath.slice(idx + 1) : normalizedPath;
}

function addVirtualDirectoryWithAncestors(dirs: Set<string>, rawPath: string): void {
  const trimmed = rawPath.trim();
  if (!trimmed || isWindowsAbsolutePath(trimmed)) return;
  let current = normalizeVirtualPosixPath(trimmed);
  for (;;) {
    dirs.add(current);
    if (current === "/") break;
    current = posixDirname(current);
  }
}

function normalizeVirtualRelativePath(rawPath: string): string | null {
  if (rawPath.includes("\0")) return null;
  const trimmed = rawPath.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("\\") ||
    trimmed === "~" ||
    trimmed.startsWith("~/") ||
    trimmed.startsWith("~\\") ||
    isWindowsAbsolutePath(trimmed)
  ) {
    return null;
  }
  const segments = trimmed.split(/[/\\]+/);
  const normalized: Array<string> = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return null;
    normalized.push(segment);
  }
  return normalized.length > 0 ? normalized.join("/") : null;
}

function virtualWorkspaceFileKey(normalizedCwd: string, normalizedRelativePath: string): string {
  return `${normalizedCwd}\0${normalizedRelativePath}`;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  let diff = lenA ^ lenB;
  for (let index = 0; index < maxLen; index += 1) {
    const codeA = index < lenA ? a.charCodeAt(index) : 0;
    const codeB = index < lenB ? b.charCodeAt(index) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0;
}

function isTaggedErrorValue(error: unknown): error is { readonly _tag: string } {
  return (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    typeof (error as { readonly _tag?: unknown })._tag === "string"
  );
}

function decodeBase64ToUtf8(base64: string): string {
  return decodeBase64UrlToString(base64);
}

function virtualTerminalKey(threadId: string, terminalId: string): string {
  return `${threadId}\0${terminalId}`;
}

function isSystemMonitorTerminal(threadId: string, terminalId: string): boolean {
  return (
    terminalId === "system-monitor" ||
    terminalId.startsWith("system-monitor-") ||
    threadId === "__glasscode_system_monitor__" ||
    threadId === "t3-system-monitor"
  );
}

function isUnauthorizedProviderError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\bHTTP\s+401\b|\b401\b|\bunauthorized\b/i.test(message);
}

function isToolsUnsupportedProviderError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (!/\b(?:HTTP\s+)?(?:400|404|422)\b/i.test(message)) {
    return false;
  }
  const mentionsTools =
    /\b(?:tools?|functions?|function_call(?:ing)?|tool_use|tool_choice)\b/i.test(message);
  const mentionsUnsupported =
    /\b(?:not\s+support(?:ed|s)?|unsupported|does\s+not\s+support|doesn't\s+support|cannot\s+use\s+tools?|no\s+endpoints?\s+found\s+that\s+support|not\s+enabled|not\s+allowed|not\s+available)\b/i.test(
      message,
    );
  return mentionsTools && mentionsUnsupported;
}

function extractRequestTextBody(request: MobileHostHttpRequest): string {
  if (request.body.length > 0) return request.body;
  if (typeof request.bodyBase64 === "string" && request.bodyBase64.length > 0) {
    try {
      return decodeBase64ToUtf8(request.bodyBase64);
    } catch {
      return "";
    }
  }
  return "";
}

function parseImageDataUrl(
  dataUrl: string,
  fallbackMimeType?: string,
): { readonly mimeType: string; readonly base64Data: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/is.exec(dataUrl.trim());
  if (match) {
    const mimeType = match[1]!.trim().toLowerCase();
    const base64Data = match[2]!.trim();
    if (mimeType.startsWith("image/") && base64Data.length > 0) {
      return { mimeType, base64Data };
    }
    return null;
  }
  const commaIndex = dataUrl.indexOf(",");
  if (commaIndex >= 0 && fallbackMimeType?.toLowerCase().startsWith("image/")) {
    const base64Data = dataUrl.slice(commaIndex + 1).trim();
    if (base64Data.length > 0) {
      return { mimeType: fallbackMimeType.toLowerCase(), base64Data };
    }
  }
  return null;
}

function createNonRepoVcsLocalStatus(): VcsStatusLocalResult {
  return {
    isRepo: false,
    hasPrimaryRemote: false,
    isDefaultRef: false,
    refName: null,
    hasWorkingTreeChanges: false,
    workingTree: {
      files: [],
      insertions: 0,
      deletions: 0,
    },
  };
}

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
  readonly isClosed: () => boolean;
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
  readonly remoteBearerToken?: string | undefined;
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
  completion: Promise<void>;
  suppressQueueDrain: boolean;
}

interface QueuedTurnMessage {
  readonly messageId: OrchestrationV2ConversationMessage["id"];
  readonly text: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly modelSelection?: ModelSelection | undefined;
  readonly createdBy: "user" | "agent" | "system";
  readonly creationSource: "web" | "mobile" | "mcp" | "provider" | "server";
}

interface WsTicketEntry {
  readonly expiresAtMs: number;
  readonly use: string | undefined;
  readonly isLoopback: boolean;
  readonly remoteBearerToken?: string | undefined;
}

interface OAuthRateLimitBucket {
  failureTimestamps: Array<number>;
  lockedUntilMs: number;
}

interface VirtualTerminalSession {
  readonly key: string;
  readonly threadId: string;
  readonly terminalId: string;
  readonly cwd: string;
  readonly isSystemMonitor: boolean;
  cols: number;
  rows: number;
  status: TerminalSessionSnapshot["status"];
  sessionGeneration: string;
  sequence: number;
  updatedAt: string;
  readonly observers: Set<WsStreamSender>;
  pollTimer: ReturnType<typeof setInterval> | null;
  pollInFlight: boolean;
  backfillInFlight: boolean;
  lastBackfillAtMs: number;
  closed: boolean;
}

export interface MobileHostSystemMonitorProvider {
  readonly readSample: () => Promise<ClientDeviceSystemSnapshot | null>;
  readonly readHistory: () => Promise<readonly SystemMonitorHistoryPoint[]>;
  readonly ensureHistoryRecording?: (() => Promise<boolean>) | undefined;
}

export interface MobileHostEngineOptions {
  readonly store: MobileHostStore;
  readonly automationBackend?: PhoneAutomationBackend | undefined;
  readonly systemMonitorProvider?: MobileHostSystemMonitorProvider | undefined;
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
  readonly #systemMonitorProvider: MobileHostSystemMonitorProvider | undefined;
  readonly #fetchFn: typeof fetch | undefined;
  readonly #maxAgentSteps: number;
  readonly #now: () => number;
  readonly #getNetworkInfo: (() => Promise<MobileHostNetworkInfo>) | undefined;
  readonly #getServerStatus: (() => Promise<MobileHostServerStatus>) | undefined;
  readonly #ids = makeEntityIds();
  readonly #serverEpoch = `mobile-${generateMobileHostUuid()}`;
  readonly #sessionId = AuthSessionId.make(`sess:mobile:${generateMobileHostUuid()}`);
  readonly #oauthRefresher: MobileHostOAuthRefresher = createMobileHostOAuthRefresher();
  readonly #enabledCopilotModels = new Set<string>();

  readonly #wsTickets = new Map<string, WsTicketEntry>();
  readonly #wsClients = new Map<string, WsClientConnection>();
  readonly #virtualTerminals = new Map<string, VirtualTerminalSession>();
  readonly #virtualFiles = new Map<string, VirtualWorkspaceFile>();
  readonly #activeTurns = new Map<ThreadId, ActiveTurnControl>();
  readonly #pendingMessages = new Map<ThreadId, Array<QueuedTurnMessage>>();
  readonly #pendingApprovals = new Map<RuntimeRequestId, PendingApprovalEntry>();
  readonly #oauthRateLimits = new Map<string, OAuthRateLimitBucket>();
  readonly #configPushSubscriptions = new Set<() => void>();
  readonly #unsubConfigStore: () => void;
  readonly #boardRuntime: MobileHostBoardRuntime;

  #directEndpoints: ReadonlyArray<ServerDirectEndpoint> = [];
  #lastHostResourcesSnapshot: HostResourcesSnapshot | null = null;
  #appInForeground = true;
  #disposed = false;
  #lastError: string | null = null;

  constructor(options: MobileHostEngineOptions) {
    this.store = options.store;
    this.#automationBackend = options.automationBackend;
    this.#systemMonitorProvider = options.systemMonitorProvider;
    this.#fetchFn = options.fetchFn;
    this.#maxAgentSteps = options.maxAgentSteps ?? DEFAULT_MAX_AGENT_STEPS;
    this.#now = options.now ?? (() => Date.now());
    this.#getNetworkInfo = options.getNetworkInfo;
    this.#getServerStatus = options.getServerStatus;
    if (this.store.pauseUnfinishedAgentBoards(this.#now())) {
      void this.store.save().catch(() => undefined);
    }
    this.#boardRuntime = new MobileHostBoardRuntime({
      store: this.store,
      now: this.#now,
      isProviderConfigured: (providerId) =>
        isMobileHostProviderConfigured(this.store.config.providers[providerId]),
      prepareSeatThread: (input) => this.#prepareBoardSeatThread(input),
      executeSeatTurn: (input) => this.#executeBoardSeatTurn(input),
      abortThreadTurn: (threadId, reason) => {
        this.#abortActiveTurn(threadId, reason);
      },
    });
    this.#unsubConfigStore = this.store.subscribeConfig(() => {
      this.#syncSystemMonitorPollingForPowerState();
      this.#broadcastConfigUpdate();
    });
  }

  #isSystemMonitorStreamingAllowed(): boolean {
    return this.#appInForeground || this.store.config.powerMode === "always_on";
  }

  setAppInForeground(inForeground: boolean): void {
    if (this.#appInForeground === inForeground) return;
    this.#appInForeground = inForeground;
    this.#syncSystemMonitorPollingForPowerState();
  }

  isAppInForeground(): boolean {
    return this.#appInForeground;
  }

  hasActiveOrQueuedTurns(): boolean {
    return (
      this.store.countActiveRuns() > 0 ||
      this.#pendingMessages.size > 0 ||
      this.#boardRuntime.hasActiveWorkers()
    );
  }

  waitForAgentBoard(boardId?: string): Promise<void> {
    return this.#boardRuntime.waitForBoard(boardId);
  }

  #syncSystemMonitorPollingForPowerState(): void {
    if (this.#disposed) return;
    const allowed = this.#isSystemMonitorStreamingAllowed();
    if (!allowed) {
      const toClose: Array<{ readonly threadId: string; readonly terminalId: string }> = [];
      for (const session of this.#virtualTerminals.values()) {
        if (session.isSystemMonitor && !session.closed) {
          toClose.push({ threadId: session.threadId, terminalId: session.terminalId });
        }
      }
      for (const target of toClose) {
        this.#closeVirtualTerminals(target.threadId, target.terminalId);
      }
      return;
    }
    for (const session of this.#virtualTerminals.values()) {
      if (!session.isSystemMonitor || session.closed || session.observers.size === 0) {
        continue;
      }
      if (this.#systemMonitorProvider) {
        void this.#systemMonitorProvider.ensureHistoryRecording?.().catch(() => false);
        if (session.lastBackfillAtMs === 0) {
          void this.#pushInitialSystemMonitorFrames(session);
        } else if (session.pollTimer === null) {
          void this.#pollSystemMonitorSample(session);
        }
        this.#startVirtualTerminalPolling(session);
      }
    }
  }

  #broadcastConfigUpdate(): void {
    for (const notify of this.#configPushSubscriptions) {
      notify();
    }
  }

  setDirectEndpoints(
    endpoints: ReadonlyArray<{ readonly kind: "lan" | "tailnet"; readonly httpBaseUrl: string }>,
  ): void {
    const normalized: Array<ServerDirectEndpoint> = [];
    for (const entry of endpoints) {
      const httpBaseUrl = entry.httpBaseUrl.trim();
      if (httpBaseUrl.length === 0) continue;
      normalized.push({ kind: entry.kind, httpBaseUrl });
    }
    const unchanged =
      normalized.length === this.#directEndpoints.length &&
      normalized.every(
        (entry, index) =>
          entry.kind === this.#directEndpoints[index]?.kind &&
          entry.httpBaseUrl === this.#directEndpoints[index]?.httpBaseUrl,
      );
    if (unchanged) return;
    this.#directEndpoints = normalized;
    this.#broadcastConfigUpdate();
  }

  async revokeRemoteClients(options?: {
    readonly rotatePairingCode?: boolean | undefined;
  }): Promise<void> {
    this.store.clearRemoteAccessTokens();
    for (const [ticket, entry] of this.#wsTickets.entries()) {
      if (!entry.isLoopback) {
        this.#wsTickets.delete(ticket);
      }
    }
    const remoteClientIds: Array<string> = [];
    for (const [clientId, client] of this.#wsClients.entries()) {
      if (client.meta.isLoopback !== true) {
        remoteClientIds.push(clientId);
      }
    }
    for (const clientId of remoteClientIds) {
      const client = this.#wsClients.get(clientId);
      if (!client) continue;
      this.handleWsClose(clientId);
      client.meta.close(4401, "Session revoked");
    }
    if (options?.rotatePairingCode === true) {
      const nextCode = generateMobileHostPairingCode();
      this.store.updateConfig((current) => ({
        ...current,
        pairingCode: nextCode,
      }));
    }
    await this.store.save().catch(() => undefined);
  }

  getAssetDataUri(idOrToolItemId: string): string | null {
    const asset = this.store.getStoredAsset(idOrToolItemId);
    if (!asset) return null;
    return `data:${asset.mimeType};base64,${asset.base64}`;
  }

  resolveLoopbackAssetDataUri(urlOrPath: string): string | null {
    let pathname = urlOrPath;
    try {
      pathname = new URL(urlOrPath, "http://127.0.0.1").pathname;
    } catch {
      pathname = urlOrPath;
    }
    const match = /^\/api\/assets\/([^/]+)/.exec(pathname);
    if (!match) return null;
    const rawSegment = decodeURIComponent(match[1]!);
    const dotIndex = rawSegment.indexOf(".");
    const assetId = dotIndex >= 0 ? rawSegment.slice(0, dotIndex) : rawSegment;
    return this.getAssetDataUri(assetId);
  }

  dispose(): void {
    this.#disposed = true;
    this.#unsubConfigStore();
    this.#boardRuntime.dispose();
    for (const session of this.#virtualTerminals.values()) {
      session.closed = true;
      this.#stopVirtualTerminalPolling(session);
      session.observers.clear();
    }
    this.#virtualTerminals.clear();
    this.#virtualFiles.clear();
    this.#pendingMessages.clear();
    for (const control of this.#activeTurns.values()) {
      control.suppressQueueDrain = true;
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

  public async resolveProviderAuth(
    providerId: MobileHostProviderId,
    options?: {
      readonly signal?: AbortSignal | undefined;
      readonly forceRefresh?: boolean | undefined;
    },
  ): Promise<{
    readonly authMode: MobileHostAuthMode;
    readonly token: string;
    readonly baseUrl: string | undefined;
    readonly accountId?: string | undefined;
  }> {
    const providerCfg = this.store.config.providers[providerId];
    const authMode = getMobileHostEffectiveAuthMode(providerCfg);
    if (authMode === "oauth" && providerCfg.oauth) {
      let cred = providerCfg.oauth;
      if (
        (options?.forceRefresh === true ||
          !cred.accessToken ||
          isMobileHostOAuthExpired(cred, this.#now())) &&
        cred.refreshToken
      ) {
        cred = await this.#oauthRefresher.refresh(providerId, cred, {
          fetchFn: this.#fetchFn,
          signal: options?.signal,
          now: this.#now,
          onRefreshed: async (nextCred) => {
            this.store.updateConfig((current) => ({
              ...current,
              providers: {
                ...current.providers,
                [providerId]: {
                  ...current.providers[providerId],
                  oauth: nextCred,
                  ...(nextCred.apiBaseUrl ? { baseUrl: nextCred.apiBaseUrl } : {}),
                },
              },
            }));
            await this.store.save().catch(() => undefined);
          },
        });
      }
      return {
        authMode: "oauth",
        token: cred.accessToken,
        baseUrl: cred.apiBaseUrl,
        ...(cred.accountId !== undefined ? { accountId: cred.accountId } : {}),
      };
    }
    return {
      authMode: "apiKey",
      token: providerCfg.apiKey,
      baseUrl: providerCfg.baseUrl,
    };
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
      alwaysOn: config.powerMode === "always_on",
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

      const effectiveAuthMode = getMobileHostEffectiveAuthMode(providerCfg);
      const oauthEmail = providerCfg.oauth?.email?.trim();
      const trimmedBaseUrl = providerCfg.baseUrl?.trim();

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
          ? effectiveAuthMode === "oauth"
            ? {
                status: "authenticated",
                type: "oauth",
                label: meta.subscriptionLabel ?? "Subscription",
                ...(oauthEmail ? { email: oauthEmail } : {}),
              }
            : {
                status: "authenticated",
                type: id === "custom" ? "endpoint" : "api-key",
                label: id === "custom" ? "Local / Custom Endpoint" : "API Key",
                ...(trimmedBaseUrl ? { endpoint: trimmedBaseUrl } : {}),
              }
          : {
              status: "unauthenticated",
              type: id === "custom" ? "endpoint" : meta.oauthOnly ? "oauth" : "api-key",
              label: "Not configured",
            },
        checkedAt,
        availability: configured ? "available" : "unavailable",
        ...(!configured
          ? { unavailableReason: "Connect a subscription or API key in This device settings." }
          : {}),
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
      scratchWorkspaceRoot: MOBILE_HOST_SCRATCH_WORKSPACE_ROOT,
      newProjectsRoot: MOBILE_HOST_NEW_PROJECTS_ROOT,
      keybindingsConfigPath: "/device/keybindings.json",
      keybindings: [],
      issues: [],
      providers: this.#buildServerProviders(),
      availableEditors: [],
      ...(this.#directEndpoints.length > 0 ? { directEndpoints: this.#directEndpoints } : {}),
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

  #isValidAccessToken(token: string | undefined, isLoopback: boolean): boolean {
    if (!token) return false;
    const trimmed = token.trim();
    if (!trimmed) return false;
    const config = this.store.config;
    let matched = isLoopback && constantTimeEqual(trimmed, config.loopbackToken);
    for (const remoteToken of this.store.getRemoteAccessTokens()) {
      if (constantTimeEqual(trimmed, remoteToken)) {
        matched = true;
      }
    }
    return matched;
  }

  #isValidBootstrapCredential(credential: string | undefined, isLoopback: boolean): boolean {
    if (!credential) return false;
    const trimmed = credential.trim();
    if (!trimmed) return false;
    const config = this.store.config;
    const matchesPairingCode = constantTimeEqual(trimmed, config.pairingCode);
    const matchesLoopback = isLoopback && constantTimeEqual(trimmed, config.loopbackToken);
    return matchesPairingCode || matchesLoopback;
  }

  #checkOAuthRateLimit(bucketKey: string): MobileHostHttpResponse | null {
    const now = this.#now();
    const bucket = this.#oauthRateLimits.get(bucketKey);
    if (!bucket) return null;
    bucket.failureTimestamps = bucket.failureTimestamps.filter(
      (ts) => now - ts < OAUTH_RATE_LIMIT_WINDOW_MS,
    );
    if (bucket.lockedUntilMs > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.lockedUntilMs - now) / 1000));
      return jsonResponse(
        429,
        {
          code: "rate_limited",
          error: "Too many failed authentication attempts. Try again later.",
          retryAfterSeconds,
        },
        { "retry-after": String(retryAfterSeconds) },
      );
    }
    if (bucket.failureTimestamps.length === 0 && bucket.lockedUntilMs <= now) {
      this.#oauthRateLimits.delete(bucketKey);
    }
    return null;
  }

  #recordOAuthFailure(bucketKey: string): void {
    const now = this.#now();
    let bucket = this.#oauthRateLimits.get(bucketKey);
    if (!bucket) {
      bucket = { failureTimestamps: [], lockedUntilMs: 0 };
      this.#oauthRateLimits.set(bucketKey, bucket);
    }
    bucket.failureTimestamps = bucket.failureTimestamps.filter(
      (ts) => now - ts < OAUTH_RATE_LIMIT_WINDOW_MS,
    );
    bucket.failureTimestamps.push(now);
    if (bucket.failureTimestamps.length >= OAUTH_RATE_LIMIT_MAX_FAILURES) {
      bucket.lockedUntilMs = now + OAUTH_RATE_LIMIT_LOCKOUT_MS;
    }
  }

  #clearOAuthFailures(bucketKey: string): void {
    this.#oauthRateLimits.delete(bucketKey);
  }

  #extractBearerToken(headers: Readonly<Record<string, string>>): string | undefined {
    const auth = headers.authorization;
    if (!auth) return undefined;
    const match = /^(?:Bearer|DPoP)\s+(.+)$/i.exec(auth.trim());
    return match ? match[1]!.trim() : undefined;
  }

  #issueWsTicket(
    use: string | undefined,
    isLoopback: boolean,
    ttlMs = use === "media" ? MEDIA_TICKET_TTL_MS : WS_TICKET_TTL_MS,
    remoteBearerToken?: string | undefined,
  ): { readonly ticket: string; readonly expiresAt: DateTime.Utc } {
    this.#pruneExpiredTickets();
    const ticket = `wst_${generateMobileHostSecretToken(24)}`;
    const expiresAtMs = this.#now() + ttlMs;
    this.#wsTickets.set(ticket, {
      expiresAtMs,
      use,
      isLoopback,
      ...(!isLoopback && remoteBearerToken !== undefined ? { remoteBearerToken } : {}),
    });
    return {
      ticket,
      expiresAt: nowDateTimeUtc(expiresAtMs),
    };
  }

  #resolveValidatedWsTicket(
    ticket: string | null | undefined,
    options: {
      readonly consume: boolean;
      readonly requiredUse?: "media" | "rpc" | undefined;
    },
  ): WsTicketEntry | null {
    if (!ticket) return null;
    const trimmed = ticket.trim();
    if (!trimmed) return null;
    this.#pruneExpiredTickets();
    const now = this.#now();
    let matchedKey: string | undefined;
    let matchedEntry: WsTicketEntry | undefined;
    for (const [key, entry] of this.#wsTickets.entries()) {
      if (constantTimeEqual(trimmed, key)) {
        matchedKey = key;
        matchedEntry = entry;
      }
    }
    if (!matchedEntry || matchedKey === undefined) return null;
    if (matchedEntry.expiresAtMs <= now) {
      this.#wsTickets.delete(matchedKey);
      return null;
    }
    if (
      !matchedEntry.isLoopback &&
      matchedEntry.remoteBearerToken !== undefined &&
      !this.#isValidAccessToken(matchedEntry.remoteBearerToken, false)
    ) {
      this.#wsTickets.delete(matchedKey);
      return null;
    }
    if (options.requiredUse === "media" && matchedEntry.use !== "media") {
      return null;
    }
    if (options.requiredUse === "rpc" && matchedEntry.use === "media") {
      return null;
    }
    if (options.consume && matchedEntry.use !== "media") {
      this.#wsTickets.delete(matchedKey);
    }
    return matchedEntry;
  }

  #validateWsTicket(
    ticket: string | null | undefined,
    options: {
      readonly consume: boolean;
      readonly requiredUse?: "media" | "rpc" | undefined;
    },
  ): boolean {
    return this.#resolveValidatedWsTicket(ticket, options) !== null;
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

  #requireHttpBearer(
    headers: Readonly<Record<string, string>>,
    isLoopback: boolean,
  ): MobileHostHttpResponse | null {
    const token = this.#extractBearerToken(headers);
    if (!token) return this.#unauthorizedResponse("missing_credential");
    if (!this.#isValidAccessToken(token, isLoopback)) {
      return this.#unauthorizedResponse("invalid_credential");
    }
    return null;
  }

  async handleHttpRequest(request: MobileHostHttpRequest): Promise<MobileHostHttpResponse> {
    const method = request.method.toUpperCase();
    const headers = normalizeHeaders(request.headers);
    const path = request.path.replace(/\/+$/, "") || "/";
    const isLoopback = request.isLoopback === true;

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
      const rateLimitBucket = request.remoteAddress?.trim() || "remote";
      if (!isLoopback) {
        const limited = this.#checkOAuthRateLimit(rateLimitBucket);
        if (limited) return limited;
      }

      const contentType = headers["content-type"] ?? "";
      const bodyText = extractRequestTextBody(request);
      let subjectToken: string | undefined;
      let requestedScope: string | undefined;

      if (contentType.includes("application/json")) {
        try {
          const parsed: unknown = JSON.parse(bodyText || "{}");
          if (isRecord(parsed)) {
            if (typeof parsed.subject_token === "string") subjectToken = parsed.subject_token;
            if (typeof parsed.scope === "string") requestedScope = parsed.scope;
          }
        } catch {
          if (!isLoopback) this.#recordOAuthFailure(rateLimitBucket);
          return this.#unauthorizedResponse("invalid_credential");
        }
      } else {
        const params = new URLSearchParams(bodyText || "");
        subjectToken = params.get("subject_token") ?? undefined;
        requestedScope = params.get("scope") ?? undefined;
      }

      if (!subjectToken || !subjectToken.trim()) {
        if (!isLoopback) this.#recordOAuthFailure(rateLimitBucket);
        return this.#unauthorizedResponse("missing_credential");
      }
      if (!this.#isValidBootstrapCredential(subjectToken, isLoopback)) {
        if (!isLoopback) this.#recordOAuthFailure(rateLimitBucket);
        return this.#unauthorizedResponse("invalid_credential");
      }

      let accessToken: string;
      if (isLoopback) {
        accessToken = this.store.config.loopbackToken;
      } else {
        this.#clearOAuthFailures(rateLimitBucket);
        accessToken = `mht_${generateMobileHostSecretToken(32)}`;
        this.store.addRemoteAccessToken(accessToken);
        await this.store.save().catch(() => undefined);
      }

      const result = encodeAuthAccessTokenJson({
        access_token: accessToken,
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
      const authenticated = this.#isValidAccessToken(token, isLoopback);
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
      const authFailure = this.#requireHttpBearer(headers, isLoopback);
      if (authFailure) return authFailure;
      const use =
        path === "/api/auth/websocket-ticket"
          ? undefined
          : path.slice("/api/auth/websocket-ticket/".length);
      const bearerToken = this.#extractBearerToken(headers);
      const issued = this.#issueWsTicket(
        use,
        isLoopback,
        undefined,
        !isLoopback ? bearerToken : undefined,
      );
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
      const authFailure = this.#requireHttpBearer(headers, isLoopback);
      if (authFailure) return authFailure;
      return jsonResponse(200, encodeShellHttpSnapshotJson(this.store.getShellSnapshot()));
    }

    // 6. Thread detail / bounded / transcript HTTP snapshots
    const threadMatch =
      /^\/api\/orchestration(?:-v2)?\/threads\/([^/]+)(?:\/(bounded|transcript))?$/.exec(path);
    if (method === "GET" && threadMatch) {
      const authFailure = this.#requireHttpBearer(headers, isLoopback);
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
      const authFailure = this.#requireHttpBearer(headers, isLoopback);
      if (authFailure) return authFailure;
      return jsonResponse(
        200,
        encodeProjectSnapshotJson({
          projects: this.store.listProjects(),
          updatedAt: new Date(this.#now()).toISOString(),
        }),
      );
    }

    // 8. Captured screenshot and attachment assets
    const assetMatch = /^\/api\/assets\/([^/]+)(?:\/([^/]+))?$/.exec(path);
    if (method === "GET" && assetMatch) {
      const query = extractQueryParams(request);
      const rawSegment = decodeURIComponent(assetMatch[1]!);
      const dotIndex = rawSegment.indexOf(".");
      const assetId = dotIndex >= 0 ? rawSegment.slice(0, dotIndex) : rawSegment;
      const embeddedTicket = dotIndex >= 0 ? rawSegment.slice(dotIndex + 1) : null;
      const token = this.#extractBearerToken(headers);
      const ticket = embeddedTicket ?? query.get("wsTicket") ?? query.get("ticket");
      const authorized =
        this.#isValidAccessToken(token, isLoopback) ||
        this.#validateWsTicket(ticket, { consume: false, requiredUse: "media" });
      if (!authorized) {
        return this.#unauthorizedResponse(
          token || ticket ? "invalid_credential" : "missing_credential",
        );
      }
      const asset = this.store.getStoredAsset(assetId);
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
    const isLoopback = meta.isLoopback === true;

    const validatedTicket = this.#resolveValidatedWsTicket(wsTicket, {
      consume: true,
      requiredUse: "rpc",
    });
    const bearerAuthorized =
      validatedTicket === null && this.#isValidAccessToken(bearer, isLoopback);
    const authorized = validatedTicket !== null || bearerAuthorized;

    if (!authorized) {
      meta.close(4401, "Unauthorized");
      return false;
    }

    const remoteBearerToken = !isLoopback
      ? (validatedTicket?.remoteBearerToken ?? (bearerAuthorized ? bearer?.trim() : undefined))
      : undefined;

    this.#wsClients.set(clientId, {
      clientId,
      meta,
      ...(remoteBearerToken !== undefined ? { remoteBearerToken } : {}),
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
      let encodedExit: unknown;
      if (isTaggedErrorValue(error)) {
        try {
          encodedExit = codec.encodeExit(Exit.fail(error));
        } catch {
          encodedExit = codec.encodeExit(
            Exit.die(error instanceof Error ? error.message : String(error)),
          );
        }
      } else {
        encodedExit = codec.encodeExit(
          Exit.die(error instanceof Error ? error.message : String(error)),
        );
      }
      this.#sendFrame(client, {
        _tag: "Exit",
        requestId,
        exit: encodedExit,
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
      isClosed: () => ended || client.closed,
      push,
      pushBatch,
      endSuccess,
      endFailure,
      onAck,
      interrupt,
      dispose: () => interrupt(false),
      setCleanup: (fn) => {
        if (ended || client.closed) {
          fn();
          return;
        }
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

    if (
      client.closed ||
      (client.meta.isLoopback !== true &&
        client.remoteBearerToken !== undefined &&
        !this.#isValidAccessToken(client.remoteBearerToken, false))
    ) {
      if (!isNotification) {
        const authErr = new EnvironmentAuthorizationError({
          message: "Authentication required.",
          requiredScope: "orchestration:operate",
        });
        let encodedExit: unknown;
        try {
          encodedExit = codec.encodeExit(Exit.fail(authErr));
        } catch {
          encodedExit = encodeUnknownExitJson(Exit.die("Authentication required."));
        }
        this.#sendFrame(client, {
          _tag: "Exit",
          requestId,
          exit: encodedExit,
        });
      }
      this.handleWsClose(client.clientId);
      client.meta.close(4401, "Unauthorized");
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
      const exit = await this.#handleUnaryRpc(tag, payload, client.meta.isLoopback === true);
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
        sender.push({ servers: [], scannedAt: new Date(this.#now()).toISOString() });
        return;
      }

      case WS_METHODS.subscribeVcsStatus: {
        const snapshot: VcsStatusStreamEvent = {
          _tag: "snapshot",
          local: createNonRepoVcsLocalStatus(),
          remote: null,
        };
        sender.push(snapshot);
        return;
      }

      case WS_METHODS.subscribeVcsBranch: {
        const status: VcsBranchStatus = {
          refName: null,
          isRepo: false,
        };
        sender.push(status);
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

      case WS_METHODS.terminalObserve: {
        const input = payload as TerminalObserveInput;
        const session = this.#ensureVirtualTerminalSession({
          threadId: input.threadId,
          terminalId: input.terminalId,
          cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
        });
        this.#attachVirtualTerminalObserver(session, sender);
        return;
      }

      case WS_METHODS.terminalAttach: {
        const input = payload as TerminalAttachInput;
        const session = this.#ensureVirtualTerminalSession({
          threadId: input.threadId,
          terminalId: input.terminalId,
          cwd: input.cwd ?? MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
          cols: input.cols,
          rows: input.rows,
        });
        this.#attachVirtualTerminalObserver(session, sender);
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

  async #handleUnaryRpc(
    tag: string,
    payload: unknown,
    isLoopback: boolean,
  ): Promise<Exit.Exit<unknown, unknown>> {
    switch (tag) {
      case WS_METHODS.serverProbe:
        return Exit.succeed({ serverTime: new Date(this.#now()).toISOString() });

      case WS_METHODS.serverGetHostResources:
        return Exit.succeed(await this.#buildHostResourcesSnapshot());

      case WS_METHODS.terminalOpen: {
        const input = payload as TerminalOpenInput;
        if (
          isSystemMonitorTerminal(input.threadId, input.terminalId) &&
          !this.#isSystemMonitorStreamingAllowed()
        ) {
          return Exit.fail(
            new TerminalCwdStatError({
              cwd: input.cwd,
              cause: new Error(
                "Mobile host system monitor is paused while the device is in the background.",
              ),
            }),
          );
        }
        const session = this.#ensureVirtualTerminalSession({
          threadId: input.threadId,
          terminalId: input.terminalId,
          cwd: input.cwd,
          cols: input.cols,
          rows: input.rows,
        });
        return Exit.succeed(this.#buildTerminalSnapshot(session));
      }

      case WS_METHODS.terminalWrite: {
        const input = payload as TerminalWriteInput;
        const session = this.#virtualTerminals.get(
          virtualTerminalKey(input.threadId, input.terminalId),
        );
        if (
          session &&
          session.isSystemMonitor &&
          input.data.includes(SYSTEM_MONITOR_PROBE_MARKER)
        ) {
          if (!this.#systemMonitorProvider) {
            this.#emitVirtualTerminalOutput(session, SYSTEM_MONITOR_UNSUPPORTED_OUTPUT);
          } else if (this.#isSystemMonitorStreamingAllowed()) {
            void this.#pushInitialSystemMonitorFrames(session, { fromProbe: true });
          }
        }
        return Exit.void;
      }

      case WS_METHODS.terminalResize: {
        const input = payload as TerminalResizeInput;
        const session = this.#virtualTerminals.get(
          virtualTerminalKey(input.threadId, input.terminalId),
        );
        if (session && !session.closed) {
          session.cols = input.cols;
          session.rows = input.rows;
          session.updatedAt = new Date(this.#now()).toISOString();
        }
        return Exit.void;
      }

      case WS_METHODS.terminalClear:
        return Exit.void;

      case WS_METHODS.terminalClose: {
        const input = payload as TerminalCloseInput;
        this.#closeVirtualTerminals(input.threadId, input.terminalId);
        return Exit.void;
      }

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

      case WS_METHODS.projectsReadFile:
        return this.#handleProjectsReadFile(payload as ProjectReadFileInput);

      case WS_METHODS.projectsWriteFile:
        return this.#handleProjectsWriteFile(payload as ProjectWriteFileInput);

      case WS_METHODS.filesystemBrowse:
        return this.#handleFilesystemBrowse(payload as FilesystemBrowseInput);

      case WS_METHODS.filesystemGetMetadata:
        return this.#handleFilesystemGetMetadata(payload as FilesystemGetMetadataInput);

      case WS_METHODS.vcsListRefs: {
        const result: VcsListRefsResult = {
          isAtRepositoryRoot: false,
          refs: [],
          isRepo: false,
          hasPrimaryRemote: false,
          nextCursor: null,
          totalCount: 0,
        };
        return Exit.succeed(result);
      }

      case WS_METHODS.vcsRefreshStatus: {
        const result: VcsRefreshStatusResult = {
          ...createNonRepoVcsLocalStatus(),
          hasUpstream: false,
          aheadCount: 0,
          behindCount: 0,
          pr: null,
        };
        return Exit.succeed(result);
      }

      case WS_METHODS.vcsRefreshBranch:
        return Exit.void;

      case WS_METHODS.projectsEnsureScratch: {
        const scratchProject = this.store.ensureScratchProject();
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ projectId: scratchProject.id });
      }

      case WS_METHODS.projectsCreateNew: {
        const input = payload as ProjectCreateNewInput;
        const trimmedName = input.name.trim();
        if (trimmedName.length === 0) {
          return Exit.fail(
            new OrchestrationDispatchCommandError({
              message: "Project name cannot be empty.",
            }),
          );
        }
        const project = this.store.createLocalProject(trimmedName);
        if (!project) {
          return Exit.fail(
            new OrchestrationDispatchCommandError({
              message: "Could not create local project.",
            }),
          );
        }
        await this.store.save().catch(() => undefined);
        return Exit.succeed({ projectId: project.id, workspaceRoot: project.workspaceRoot });
      }

      case WS_METHODS.projectsMutate:
        return this.#handleProjectMutation(payload as ProjectMutation);

      case WS_METHODS.assetsCreateUrl:
        return this.#handleAssetsCreateUrl(
          payload as { readonly resource: Record<string, unknown> },
          isLoopback,
        );

      case WS_METHODS.assetsCreateUrls: {
        const input = payload as { readonly resources: ReadonlyArray<Record<string, unknown>> };
        const results = input.resources.map((resource) => {
          const single = this.#resolveAssetUrl(resource, isLoopback);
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

      case WS_METHODS.assetsPersistChatAttachments: {
        const input = payload as PersistChatAttachmentsInput;
        const persisted: Array<ChatImageAttachment> = [];
        for (const upload of input.attachments) {
          const parsed = parseImageDataUrl(upload.dataUrl, upload.mimeType);
          const id = upload.id ?? `att_${generateMobileHostUuid().replace(/-/g, "")}`;
          if (parsed) {
            this.store.saveAttachmentAsset({
              attachmentId: id,
              name: upload.name,
              mimeType: parsed.mimeType,
              base64: parsed.base64Data,
              sizeBytes: upload.sizeBytes,
            });
          }
          persisted.push({
            type: "image",
            id,
            name: upload.name,
            mimeType: parsed?.mimeType ?? upload.mimeType,
            sizeBytes: upload.sizeBytes,
            ...(upload.source !== undefined ? { source: upload.source } : {}),
          });
        }
        return Exit.succeed({ attachments: persisted });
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

      case WS_METHODS.agentBoardCommand: {
        return this.#boardRuntime.command(payload as BoardAction);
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

  #ensureVirtualTerminalSession(input: {
    readonly threadId: string;
    readonly terminalId: string;
    readonly cwd: string;
    readonly cols?: number | undefined;
    readonly rows?: number | undefined;
  }): VirtualTerminalSession {
    const key = virtualTerminalKey(input.threadId, input.terminalId);
    const existing = this.#virtualTerminals.get(key);
    const nowIso = new Date(this.#now()).toISOString();
    if (existing && !existing.closed) {
      if (input.cols !== undefined) existing.cols = input.cols;
      if (input.rows !== undefined) existing.rows = input.rows;
      existing.updatedAt = nowIso;
      return existing;
    }
    const session: VirtualTerminalSession = {
      key,
      threadId: input.threadId,
      terminalId: input.terminalId,
      cwd: input.cwd.trim() || MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
      isSystemMonitor: isSystemMonitorTerminal(input.threadId, input.terminalId),
      cols: input.cols ?? 80,
      rows: input.rows ?? 24,
      status: "running",
      sessionGeneration: generateMobileHostUuid(),
      sequence: 0,
      updatedAt: nowIso,
      observers: new Set(),
      pollTimer: null,
      pollInFlight: false,
      backfillInFlight: false,
      lastBackfillAtMs: 0,
      closed: false,
    };
    this.#virtualTerminals.set(key, session);
    return session;
  }

  #buildTerminalSnapshot(session: VirtualTerminalSession): TerminalSessionSnapshot {
    return {
      threadId: session.threadId,
      terminalId: session.terminalId,
      cwd: session.cwd,
      worktreePath: null,
      status: session.status,
      pid: null,
      history: "",
      exitCode: null,
      exitSignal: null,
      label: session.isSystemMonitor ? "System Monitor" : session.terminalId.slice(0, 128),
      updatedAt: session.updatedAt,
      sequence: session.sequence,
      sessionGeneration: session.sessionGeneration,
      cols: Math.min(1000, Math.max(1, Math.round(session.cols))),
      rows: Math.min(500, Math.max(1, Math.round(session.rows))),
    };
  }

  #stopVirtualTerminalPolling(session: VirtualTerminalSession): void {
    if (session.pollTimer !== null) {
      clearInterval(session.pollTimer);
      session.pollTimer = null;
    }
  }

  #startVirtualTerminalPolling(session: VirtualTerminalSession): void {
    if (
      this.#disposed ||
      session.closed ||
      session.pollTimer !== null ||
      session.observers.size === 0 ||
      !this.#systemMonitorProvider ||
      !this.#isSystemMonitorStreamingAllowed()
    ) {
      return;
    }
    session.pollTimer = setInterval(() => {
      void this.#pollSystemMonitorSample(session);
    }, SYSTEM_MONITOR_POLL_INTERVAL_MS);
  }

  #emitVirtualTerminalOutput(session: VirtualTerminalSession, data: string): void {
    if (this.#disposed || session.closed || session.observers.size === 0) return;
    session.sequence += 1;
    session.updatedAt = new Date(this.#now()).toISOString();
    const event: TerminalAttachStreamEvent = {
      type: "output",
      threadId: session.threadId,
      terminalId: session.terminalId,
      sequence: session.sequence,
      data,
    };
    for (const observer of session.observers) {
      observer.push(event);
    }
  }

  async #pushInitialSystemMonitorFrames(
    session: VirtualTerminalSession,
    options?: { readonly fromProbe?: boolean | undefined },
  ): Promise<void> {
    if (
      this.#disposed ||
      session.closed ||
      session.observers.size === 0 ||
      session.backfillInFlight ||
      !this.#systemMonitorProvider
    ) {
      return;
    }
    if (
      options?.fromProbe &&
      session.lastBackfillAtMs > 0 &&
      this.#now() - session.lastBackfillAtMs < SYSTEM_MONITOR_POLL_INTERVAL_MS
    ) {
      return;
    }
    session.backfillInFlight = true;
    try {
      const [history, snapshot] = await Promise.all([
        this.#systemMonitorProvider.readHistory().catch(() => [] as const),
        this.#systemMonitorProvider.readSample().catch(() => null),
      ]);
      if (this.#disposed || session.closed || session.observers.size === 0) {
        return;
      }
      session.lastBackfillAtMs = this.#now();
      for (let offset = 0; offset < history.length; offset += SYSTEM_MONITOR_HISTORY_CHUNK_SIZE) {
        const chunk = history.slice(offset, offset + SYSTEM_MONITOR_HISTORY_CHUNK_SIZE);
        if (chunk.length > 0) {
          this.#emitVirtualTerminalOutput(
            session,
            encodeSystemMonitorFrame({ k: "history", points: chunk }),
          );
        }
      }
      if (snapshot) {
        this.#emitVirtualTerminalOutput(session, encodeSystemMonitorFrame(snapshot.sample));
      }
    } finally {
      session.backfillInFlight = false;
    }
  }

  async #pollSystemMonitorSample(session: VirtualTerminalSession): Promise<void> {
    if (
      this.#disposed ||
      session.closed ||
      session.observers.size === 0 ||
      session.pollInFlight ||
      !this.#systemMonitorProvider ||
      !this.#isSystemMonitorStreamingAllowed()
    ) {
      return;
    }
    session.pollInFlight = true;
    try {
      const snapshot = await this.#systemMonitorProvider.readSample().catch(() => null);
      if (this.#disposed || session.closed || session.observers.size === 0 || !snapshot) {
        return;
      }
      this.#emitVirtualTerminalOutput(session, encodeSystemMonitorFrame(snapshot.sample));
    } finally {
      session.pollInFlight = false;
    }
  }

  #attachVirtualTerminalObserver(session: VirtualTerminalSession, sender: WsStreamSender): void {
    const initialSnapshot: TerminalAttachStreamEvent = {
      type: "snapshot",
      snapshot: this.#buildTerminalSnapshot(session),
    };
    const wasFirstObserver = session.observers.size === 0;
    session.observers.add(sender);
    sender.setCleanup(() => {
      session.observers.delete(sender);
      if (session.observers.size === 0) {
        this.#stopVirtualTerminalPolling(session);
        if (session.isSystemMonitor) {
          session.closed = true;
          if (this.#virtualTerminals.get(session.key) === session) {
            this.#virtualTerminals.delete(session.key);
          }
        }
      }
    });
    sender.push(initialSnapshot);
    if (sender.isClosed() || !session.observers.has(sender)) {
      return;
    }

    if (!session.isSystemMonitor) {
      return;
    }

    if (!this.#systemMonitorProvider) {
      this.#emitVirtualTerminalOutput(session, SYSTEM_MONITOR_UNSUPPORTED_OUTPUT);
      return;
    }

    if (!this.#isSystemMonitorStreamingAllowed()) {
      return;
    }

    void this.#systemMonitorProvider.ensureHistoryRecording?.().catch(() => false);
    if (wasFirstObserver || !session.backfillInFlight) {
      void this.#pushInitialSystemMonitorFrames(session);
    }
    this.#startVirtualTerminalPolling(session);
  }

  #closeVirtualTerminals(threadId: string, terminalId?: string): void {
    const targets: Array<VirtualTerminalSession> = [];
    if (terminalId !== undefined) {
      const session = this.#virtualTerminals.get(virtualTerminalKey(threadId, terminalId));
      if (session) targets.push(session);
    } else {
      for (const session of this.#virtualTerminals.values()) {
        if (session.threadId === threadId) {
          targets.push(session);
        }
      }
    }
    for (const session of targets) {
      session.closed = true;
      this.#stopVirtualTerminalPolling(session);
      session.sequence += 1;
      const closedEvent: TerminalAttachStreamEvent = {
        type: "closed",
        threadId: session.threadId,
        terminalId: session.terminalId,
        sequence: session.sequence,
      };
      for (const observer of session.observers) {
        observer.push(closedEvent);
      }
      session.observers.clear();
      this.#virtualTerminals.delete(session.key);
    }
  }

  async #buildHostResourcesSnapshot(): Promise<HostResourcesSnapshot> {
    if (!this.#isSystemMonitorStreamingAllowed()) {
      return (
        this.#lastHostResourcesSnapshot ?? {
          sampledAt: Math.max(0, Math.round(this.#now())),
          cpuUtilization: null,
          cpuCount: 1,
          availableMemoryBytes: 0,
          totalMemoryBytes: 0,
        }
      );
    }
    const snapshot = await this.#systemMonitorProvider?.readSample().catch(() => null);
    if (!snapshot) {
      return {
        sampledAt: Math.max(0, Math.round(this.#now())),
        cpuUtilization: null,
        cpuCount: 1,
        availableMemoryBytes: 0,
        totalMemoryBytes: 0,
      };
    }

    const sample = snapshot.sample;
    const sampledAt = Number.isFinite(sample.t)
      ? Math.max(0, Math.round(sample.t))
      : Math.max(0, Math.round(this.#now()));
    const cpuUtilization = Number.isFinite(sample.cpu.total)
      ? Math.min(1, Math.max(0, sample.cpu.total / 100))
      : null;
    const rawCpuCount =
      Number.isFinite(sample.static.threads) && sample.static.threads > 0
        ? sample.static.threads
        : Number.isFinite(sample.static.cores) && sample.static.cores > 0
          ? sample.static.cores
          : 1;
    const cpuCount = Math.max(1, Math.round(rawCpuCount));
    const totalMemoryBytes = Number.isFinite(sample.mem.total)
      ? Math.max(0, Math.round(sample.mem.total))
      : 0;
    const usedMemoryBytes = Number.isFinite(sample.mem.used) ? sample.mem.used : 0;
    const availableMemoryBytes = Math.max(
      0,
      Math.round(Math.max(0, totalMemoryBytes - usedMemoryBytes)),
    );

    const disks: Array<HostDiskSnapshot> = [];
    for (const volume of sample.disk.volumes) {
      const mount = volume.name.trim() || "/";
      const label = volume.label.trim();
      const freeBytes = Number.isFinite(volume.free) ? Math.max(0, Math.round(volume.free)) : 0;
      const totalBytes = Number.isFinite(volume.size) ? Math.max(0, Math.round(volume.size)) : 0;
      disks.push({
        mount,
        ...(label.length > 0 ? { label } : {}),
        freeBytes,
        totalBytes,
      });
    }

    const primaryDisk = disks[0];
    const result: HostResourcesSnapshot = {
      sampledAt,
      cpuUtilization,
      cpuCount,
      availableMemoryBytes,
      totalMemoryBytes,
      ...(primaryDisk
        ? {
            diskFreeBytes: primaryDisk.freeBytes,
            diskTotalBytes: primaryDisk.totalBytes,
            disks,
          }
        : {}),
    };
    this.#lastHostResourcesSnapshot = result;
    return result;
  }

  #resolveAssetUrl(
    resource: Record<string, unknown>,
    isLoopback: boolean,
  ): AssetCreateUrlResult | null {
    const tag = resource._tag;
    let candidateId: string | undefined;
    if (tag === "attachment" && typeof resource.attachmentId === "string") {
      candidateId = resource.attachmentId;
    } else if (tag === "media-file" && typeof resource.path === "string") {
      const match = /\/api\/assets\/([^/]+)/.exec(resource.path);
      const rawSegment = match ? match[1]! : resource.path;
      const dotIndex = rawSegment.indexOf(".");
      candidateId = dotIndex >= 0 ? rawSegment.slice(0, dotIndex) : rawSegment;
    } else if (tag === "tool-output-image" && typeof resource.itemId === "string") {
      candidateId = resource.itemId;
    }
    if (!candidateId) return null;
    const asset = this.store.getStoredAsset(candidateId);
    if (!asset) return null;
    const mediaTicket = this.#issueWsTicket("media", isLoopback, MEDIA_TICKET_TTL_MS);
    return {
      // Embed the signed media ticket inside the path token segment so AssetCreateUrlResult's pattern passes.
      relativeUrl: `/api/assets/${asset.assetId}.${mediaTicket.ticket}/${asset.fileName}`,
      expiresAt: this.#now() + MEDIA_TICKET_TTL_MS,
      fileRevision: asset.assetId,
      ...(asset.width !== undefined && asset.height !== undefined
        ? { imageDimensions: { width: asset.width, height: asset.height } }
        : {}),
    };
  }

  #handleAssetsCreateUrl(
    input: { readonly resource: Record<string, unknown> },
    isLoopback: boolean,
  ): Exit.Exit<unknown, unknown> {
    const resolved = this.#resolveAssetUrl(input.resource, isLoopback);
    if (resolved !== null) {
      return Exit.succeed(resolved);
    }
    return Exit.fail(
      new AssetWorkspaceAssetNotFoundError({
        resource: input.resource as never,
      }),
    );
  }

  #collectVirtualDirectories(): Set<string> {
    const dirs = new Set<string>();
    addVirtualDirectoryWithAncestors(dirs, MOBILE_HOST_DEFAULT_WORKSPACE_ROOT);
    addVirtualDirectoryWithAncestors(dirs, MOBILE_HOST_NEW_PROJECTS_ROOT);
    addVirtualDirectoryWithAncestors(dirs, MOBILE_HOST_SCRATCH_WORKSPACE_ROOT);
    for (const project of this.store.listProjects()) {
      addVirtualDirectoryWithAncestors(dirs, project.workspaceRoot);
    }
    for (const file of this.#virtualFiles.values()) {
      const fullPath =
        file.cwd === "/" ? `/${file.relativePath}` : `${file.cwd}/${file.relativePath}`;
      addVirtualDirectoryWithAncestors(dirs, posixDirname(normalizeVirtualPosixPath(fullPath)));
    }
    return dirs;
  }

  #findVirtualFileByAbsolutePath(normalizedAbsolutePath: string): VirtualWorkspaceFile | undefined {
    for (const file of this.#virtualFiles.values()) {
      const candidate =
        file.cwd === "/" ? `/${file.relativePath}` : `${file.cwd}/${file.relativePath}`;
      if (normalizeVirtualPosixPath(candidate) === normalizedAbsolutePath) {
        return file;
      }
    }
    return undefined;
  }

  #handleProjectsWriteFile(input: ProjectWriteFileInput): Exit.Exit<unknown, unknown> {
    if (isWindowsAbsolutePath(input.cwd)) {
      return Exit.fail(
        new ProjectWriteFileError({
          cwd: input.cwd,
          relativePath: input.relativePath,
          failure: "workspace_path_outside_root",
        }),
      );
    }
    const normalizedRelPath = normalizeVirtualRelativePath(input.relativePath);
    if (normalizedRelPath === null) {
      return Exit.fail(
        new ProjectWriteFileError({
          cwd: input.cwd,
          relativePath: input.relativePath,
          failure: "workspace_path_outside_root",
        }),
      );
    }

    const encoding = input.encoding === "base64" ? "base64" : "utf8";
    let byteLength: number;
    if (encoding === "base64") {
      try {
        byteLength = decodeBase64UrlBytes(input.contents).byteLength;
      } catch (cause) {
        return Exit.fail(
          new ProjectWriteFileError({
            cwd: input.cwd,
            relativePath: input.relativePath,
            failure: "operation_failed",
            operation: "write-file",
            cause,
          }),
        );
      }
    } else {
      byteLength = new TextEncoder().encode(input.contents).byteLength;
    }

    if (byteLength > MAX_VIRTUAL_WORKSPACE_FILE_BYTES) {
      return Exit.fail(
        new ProjectWriteFileError({
          cwd: input.cwd,
          relativePath: input.relativePath,
          failure: "operation_failed",
          operation: "write-file",
          cause: new Error(
            `File exceeds mobile host limit of ${MAX_VIRTUAL_WORKSPACE_FILE_BYTES} bytes.`,
          ),
        }),
      );
    }

    const normalizedCwd = normalizeVirtualPosixPath(input.cwd);
    const key = virtualWorkspaceFileKey(normalizedCwd, normalizedRelPath);
    this.#virtualFiles.delete(key);
    this.#virtualFiles.set(key, {
      cwd: normalizedCwd,
      relativePath: normalizedRelPath,
      encoding,
      contents: input.contents,
      byteLength,
    });
    while (this.#virtualFiles.size > MAX_VIRTUAL_WORKSPACE_FILES) {
      const oldestKey = this.#virtualFiles.keys().next().value;
      if (oldestKey === undefined) break;
      this.#virtualFiles.delete(oldestKey);
    }
    return Exit.succeed({ relativePath: input.relativePath });
  }

  #handleProjectsReadFile(input: ProjectReadFileInput): Exit.Exit<unknown, unknown> {
    if (input.relativePath.includes("\0")) {
      return Exit.fail(
        new ProjectReadFileError({
          cwd: input.cwd,
          relativePath: input.relativePath,
          failure: "workspace_path_outside_root",
        }),
      );
    }
    const rawRel = input.relativePath.trim();
    if (rawRel.split(/[/\\]+/).some((segment) => segment === "..")) {
      return Exit.fail(
        new ProjectReadFileError({
          cwd: input.cwd,
          relativePath: input.relativePath,
          failure: "workspace_path_outside_root",
        }),
      );
    }

    const normalizedCwd = normalizeVirtualPosixPath(input.cwd);
    let stored: VirtualWorkspaceFile | undefined;
    if (rawRel.startsWith("/") || rawRel === "~" || rawRel.startsWith("~/")) {
      stored = this.#findVirtualFileByAbsolutePath(normalizeVirtualPosixPath(rawRel));
    } else {
      const normalizedRelPath = normalizeVirtualRelativePath(input.relativePath);
      if (normalizedRelPath === null) {
        return Exit.fail(
          new ProjectReadFileError({
            cwd: input.cwd,
            relativePath: input.relativePath,
            failure: "workspace_path_outside_root",
          }),
        );
      }
      stored = this.#virtualFiles.get(virtualWorkspaceFileKey(normalizedCwd, normalizedRelPath));
    }

    if (stored) {
      if (input.encoding === "base64") {
        const base64Contents =
          stored.encoding === "base64"
            ? stored.contents
            : encodeStandardBase64(new TextEncoder().encode(stored.contents));
        const result: ProjectReadFileResult = {
          relativePath: input.relativePath,
          contents: base64Contents,
          byteLength: stored.byteLength,
          truncated: false,
          exists: true,
        };
        return Exit.succeed(result);
      }

      if (stored.encoding === "base64") {
        const decodedBytes = decodeBase64UrlBytes(stored.contents);
        if (decodedBytes.includes(0)) {
          return Exit.fail(
            new ProjectReadFileError({
              cwd: input.cwd,
              relativePath: input.relativePath,
              failure: "binary_file",
            }),
          );
        }
        const result: ProjectReadFileResult = {
          relativePath: input.relativePath,
          contents: new TextDecoder().decode(decodedBytes),
          byteLength: stored.byteLength,
          truncated: false,
          exists: true,
        };
        return Exit.succeed(result);
      }

      const result: ProjectReadFileResult = {
        relativePath: input.relativePath,
        contents: stored.contents,
        byteLength: stored.byteLength,
        truncated: false,
        exists: true,
      };
      return Exit.succeed(result);
    }

    if (input.allowMissing === true) {
      const missingResult: ProjectReadFileResult = {
        relativePath: input.relativePath,
        contents: "",
        byteLength: 0,
        truncated: false,
        exists: false,
      };
      return Exit.succeed(missingResult);
    }

    return Exit.fail(
      new ProjectReadFileError({
        cwd: input.cwd,
        relativePath: input.relativePath,
        failure: "operation_failed",
        operation: "open",
        cause: Object.assign(new Error(`ENOENT: file not found: ${input.relativePath}`), {
          code: "ENOENT",
        }),
      }),
    );
  }

  #handleFilesystemBrowse(input: FilesystemBrowseInput): Exit.Exit<unknown, unknown> {
    const rawPartial = input.partialPath.trim();
    if (isWindowsAbsolutePath(rawPartial)) {
      return Exit.fail(
        new FilesystemBrowseError({
          partialPath: input.partialPath,
          cwd: input.cwd,
          failure: "windows_path_unsupported",
          platform: this.store.config.platform,
        }),
      );
    }

    const expanded = expandVirtualHomePath(rawPartial);
    let targetPath: string;
    if (expanded.startsWith("/")) {
      targetPath = normalizeVirtualPosixPath(expanded);
    } else if (input.cwd && input.cwd.trim().length > 0) {
      const baseCwd = normalizeVirtualPosixPath(input.cwd);
      targetPath = normalizeVirtualPosixPath(
        baseCwd === "/" ? `/${expanded}` : `${baseCwd}/${expanded}`,
      );
    } else {
      return Exit.fail(
        new FilesystemBrowseError({
          partialPath: input.partialPath,
          cwd: input.cwd,
          failure: "current_project_required",
        }),
      );
    }

    const endsWithSeparator = rawPartial.endsWith("/") || rawPartial === "~";
    const parentPath = endsWithSeparator ? targetPath : posixDirname(targetPath);
    const prefix = endsWithSeparator ? "" : posixBasename(targetPath);
    const virtualDirs = this.#collectVirtualDirectories();

    if (!virtualDirs.has(parentPath)) {
      return Exit.fail(
        new FilesystemBrowseError({
          partialPath: input.partialPath,
          cwd: input.cwd,
          failure: "read_directory_failed",
          parentPath,
          pathMissing: true,
        }),
      );
    }

    const showHidden = endsWithSeparator || prefix.startsWith(".");
    const lowerPrefix = prefix.toLowerCase();
    const entries: Array<FilesystemBrowseEntry> = [];
    for (const dir of virtualDirs) {
      if (dir === parentPath || posixDirname(dir) !== parentPath) continue;
      const name = posixBasename(dir);
      if (!name) continue;
      if (!name.toLowerCase().startsWith(lowerPrefix)) continue;
      if (!showHidden && name.startsWith(".")) continue;
      entries.push({ name, fullPath: dir });
    }
    entries.sort((left, right) =>
      left.name.localeCompare(right.name, undefined, { numeric: true }),
    );

    const result: FilesystemBrowseResult = {
      parentPath,
      entries,
    };
    return Exit.succeed(result);
  }

  #handleFilesystemGetMetadata(input: FilesystemGetMetadataInput): Exit.Exit<unknown, unknown> {
    const virtualDirs = this.#collectVirtualDirectories();
    const entries: Array<FilesystemEntryMetadata | null> = input.paths.map((rawPath) => {
      const trimmed = rawPath.trim();
      if (!trimmed || isWindowsAbsolutePath(trimmed)) return null;
      const expanded = expandVirtualHomePath(trimmed);
      if (!expanded.startsWith("/") || expanded.startsWith("//")) return null;
      const normalized = normalizeVirtualPosixPath(expanded);
      if (virtualDirs.has(normalized)) {
        return { kind: "directory" as const };
      }
      const file = this.#findVirtualFileByAbsolutePath(normalized);
      if (file) {
        return { kind: "file" as const, byteLength: file.byteLength };
      }
      return null;
    });
    const result: FilesystemGetMetadataResult = { entries };
    return Exit.succeed(result);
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
        if (
          mutation.projectId === MOBILE_HOST_DEFAULT_PROJECT_ID ||
          mutation.projectId === MOBILE_HOST_SCRATCH_PROJECT_ID
        ) {
          return Exit.fail(
            new ProjectMutationError({
              commandId: mutation.commandId,
              message:
                mutation.projectId === MOBILE_HOST_SCRATCH_PROJECT_ID
                  ? "The On-Device Scratch workspace cannot be deleted."
                  : "The default On-Device Workspace cannot be deleted.",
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
        attachments: input.initialMessage.attachments,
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
        const isInterruptingDispatch =
          command.dispatchMode.type === "restart_active" ||
          command.dispatchMode.type === "steer_active";

        if (this.#activeTurns.has(record.thread.id) && !isInterruptingDispatch) {
          const queue = this.#pendingMessages.get(record.thread.id) ?? [];
          queue.push({
            messageId: command.messageId,
            text: command.text,
            attachments: command.attachments,
            modelSelection: command.modelSelection,
            createdBy: command.createdBy,
            creationSource: command.creationSource,
          });
          this.#pendingMessages.set(record.thread.id, queue);
          return Exit.succeed({ sequence: this.store.sequence });
        }

        if (command.modelSelection) {
          record.thread = {
            ...record.thread,
            providerInstanceId: command.modelSelection.instanceId,
            modelSelection: command.modelSelection,
            updatedAt: this.store.getNowUtc(),
          };
        }
        if (isInterruptingDispatch) {
          this.#abortActiveTurn(record.thread.id, "Restarted by new message", {
            clearQueue: false,
          });
        }
        const started = this.#startAgentTurn(record, {
          messageId: command.messageId,
          text: command.text,
          attachments: command.attachments,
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

  #abortActiveTurn(
    threadId: ThreadId,
    reason: string,
    options?: { readonly clearQueue?: boolean | undefined },
  ): number {
    const clearQueue = options?.clearQueue !== false;
    if (clearQueue) {
      this.#pendingMessages.delete(threadId);
    }
    const active = this.#activeTurns.get(threadId);
    if (active) {
      if (clearQueue) {
        active.suppressQueueDrain = true;
      }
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

  #drainNextQueuedMessage(threadId: ThreadId): void {
    if (this.#disposed || this.#activeTurns.has(threadId)) return;
    const queue = this.#pendingMessages.get(threadId);
    if (!queue || queue.length === 0) return;
    const record = this.store.getThreadRecord(threadId);
    if (!record) {
      this.#pendingMessages.delete(threadId);
      return;
    }
    const next = queue.shift()!;
    if (queue.length === 0) {
      this.#pendingMessages.delete(threadId);
    }
    if (next.modelSelection) {
      record.thread = {
        ...record.thread,
        providerInstanceId: next.modelSelection.instanceId,
        modelSelection: next.modelSelection,
        updatedAt: this.store.getNowUtc(),
      };
    }
    this.#startAgentTurn(record, {
      messageId: next.messageId,
      text: next.text,
      attachments: next.attachments,
      createdBy: next.createdBy,
      creationSource: next.creationSource,
    });
  }

  #buildUserLlmContent(
    text: string,
    attachments: ReadonlyArray<ChatAttachment>,
  ): ReadonlyArray<MobileLlmContentPart> {
    const parts: Array<MobileLlmContentPart> = [];
    if (text.length > 0) {
      parts.push({ type: "text", text });
    }
    for (const attachment of attachments) {
      const maybeDataUrl = (attachment as { readonly dataUrl?: unknown }).dataUrl;
      if (typeof maybeDataUrl === "string") {
        const parsed = parseImageDataUrl(maybeDataUrl, attachment.mimeType);
        if (parsed) {
          parts.push({
            type: "image",
            mimeType: parsed.mimeType,
            base64Data: parsed.base64Data,
          });
          continue;
        }
      }
      if (attachment.type === "image" || attachment.mimeType.toLowerCase().startsWith("image/")) {
        const stored = this.store.getStoredAsset(attachment.id);
        if (stored && stored.mimeType.toLowerCase().startsWith("image/")) {
          parts.push({
            type: "image",
            mimeType: stored.mimeType,
            base64Data: stored.base64,
          });
        }
      }
    }
    if (parts.length === 0) {
      parts.push({ type: "text", text });
    }
    return parts;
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

  #prepareMessagesForProvider(
    messages: ReadonlyArray<MobileLlmMessage>,
    providerId: MobileHostProviderId,
  ): ReadonlyArray<MobileLlmMessage> {
    const out: Array<MobileLlmMessage> = [];
    const usedToolIds = new Set<string>();
    let uniqueCounter = 0;

    const MAX_TOOL_CALL_ID_LENGTH = 40;
    const allocateToolCallId = (rawId: string): string => {
      const sanitized =
        rawId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, MAX_TOOL_CALL_ID_LENGTH) || "call";
      if (!usedToolIds.has(sanitized)) {
        usedToolIds.add(sanitized);
        return sanitized;
      }
      for (;;) {
        uniqueCounter += 1;
        const suffix = `_${uniqueCounter}`;
        const maxPrefixLen = Math.max(1, MAX_TOOL_CALL_ID_LENGTH - suffix.length);
        const candidate = `${sanitized.slice(0, maxPrefixLen)}${suffix}`;
        if (!usedToolIds.has(candidate)) {
          usedToolIds.add(candidate);
          return candidate;
        }
      }
    };

    let index = 0;
    while (index < messages.length) {
      const msg = messages[index]!;
      if (msg.role === "user") {
        const previous = out[out.length - 1];
        if (previous && previous.role === "user") {
          out[out.length - 1] = {
            role: "user",
            content: [...previous.content, ...msg.content],
          };
        } else {
          out.push(msg);
        }
        index += 1;
        continue;
      }

      if (msg.role === "assistant") {
        const followingTools: Array<Extract<MobileLlmMessage, { readonly role: "tool" }>> = [];
        let cursor = index + 1;
        while (cursor < messages.length && messages[cursor]!.role === "tool") {
          followingTools.push(
            messages[cursor] as Extract<MobileLlmMessage, { readonly role: "tool" }>,
          );
          cursor += 1;
        }

        const matchedToolIds = new Set(followingTools.map((tool) => tool.toolCallId));
        const rawCalls = msg.toolCalls ?? [];
        const idMap = new Map<string, string>();
        const keptCalls: Array<MobileLlmToolCall> = [];

        for (const call of rawCalls) {
          if (!matchedToolIds.has(call.id)) continue;
          const uniqueId = allocateToolCallId(call.id);
          idMap.set(call.id, uniqueId);
          keptCalls.push({
            id: uniqueId,
            name: call.name,
            arguments: call.arguments,
            rawArguments: call.rawArguments,
            ...(providerId === "gemini" && call.thoughtSignature !== undefined
              ? { thoughtSignature: call.thoughtSignature }
              : {}),
          });
        }

        if (msg.text.length > 0 || keptCalls.length > 0) {
          out.push({
            role: "assistant",
            text: msg.text,
            ...(providerId === "kimi" && msg.reasoningContent !== undefined
              ? { reasoningContent: msg.reasoningContent }
              : {}),
            ...(keptCalls.length > 0 ? { toolCalls: keptCalls } : {}),
          });
          for (const toolMsg of followingTools) {
            const mappedId = idMap.get(toolMsg.toolCallId);
            if (mappedId === undefined) continue;
            out.push({
              ...toolMsg,
              toolCallId: mappedId,
            });
          }
        }
        index = cursor;
        continue;
      }

      // Skip orphaned tool messages not preceded by a matching assistant tool_call.
      index += 1;
    }

    return out;
  }

  async #executeMemoryTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<PhoneToolExecutionResult> {
    const summary = summarizePhoneToolCall(toolName, args);
    if (toolName === "memory_save") {
      const content = typeof args.content === "string" ? args.content : "";
      const saved = this.store.addSharedMemoryEntry(content);
      if (!saved) {
        const output = { ok: false, error: "memory_save requires non-empty content." };
        return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
      }
      await this.store.save().catch(() => undefined);
      const output = {
        ok: true,
        id: saved.entry.id,
        content: saved.entry.content,
        deduplicated: saved.deduplicated,
        totalMemories: this.store.config.sharedMemory.length,
      };
      return { ok: true, summary, output, textForLlm: JSON.stringify(output) };
    }

    if (toolName === "memory_delete") {
      const id = typeof args.id === "string" ? args.id.trim() : undefined;
      const match = typeof args.match === "string" ? args.match.trim() : undefined;
      if (!id && !match) {
        const output = { ok: false, error: "memory_delete requires id or match." };
        return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
      }
      const removed = this.store.deleteSharedMemoryEntry({ id, match });
      if (removed.length > 0) {
        await this.store.save().catch(() => undefined);
      }
      const output = {
        ok: removed.length > 0,
        deletedCount: removed.length,
        deletedIds: removed.map((entry) => entry.id),
        remainingMemories: this.store.config.sharedMemory.length,
        ...(removed.length === 0 ? { error: "No matching memory entry found." } : {}),
      };
      return { ok: removed.length > 0, summary, output, textForLlm: JSON.stringify(output) };
    }

    const output = { ok: false, error: `Unknown memory tool: ${toolName}` };
    return { ok: false, summary, output, textForLlm: JSON.stringify(output) };
  }

  #startAgentTurn(
    record: MobileHostThreadRecord,
    input: {
      readonly messageId: OrchestrationV2ConversationMessage["id"];
      readonly text: string;
      readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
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
    const attachments = input.attachments ? [...input.attachments] : [];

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
      attachments,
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
      attachments,
    };
    record.turnItems.push(userItem);

    record.llmMessages.push({
      role: "user",
      content: this.#buildUserLlmContent(input.text, attachments),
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
    const control: ActiveTurnControl = {
      runId,
      abortController,
      completion: Promise.resolve(),
      suppressQueueDrain: false,
    };
    control.completion = this.#runAgentTurnLoop({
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
        if (!control.suppressQueueDrain) {
          this.#drainNextQueuedMessage(record.thread.id);
        }
      }
    });

    this.#activeTurns.set(record.thread.id, control);

    return { runId, sequence };
  }

  /** Wait for an active turn (and any queued follow-up turns) on a thread. */
  async waitForActiveTurn(threadId: ThreadId): Promise<void> {
    for (;;) {
      const active = this.#activeTurns.get(threadId);
      if (!active) return;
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
          `${MOBILE_HOST_PROVIDER_META[providerId].displayName} is not configured. Connect a subscription or add an API key in This device settings.`,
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

      const threadProject = this.store.getProject(record.thread.projectId);
      const isTemporaryChat = isTemporaryChatWorkspaceRoot(threadProject?.workspaceRoot);

      const baseTools = isTemporaryChat
        ? phoneToolsEnabled
          ? [...PHONE_TOOL_DEFINITIONS]
          : []
        : phoneToolsEnabled
          ? [...PHONE_TOOL_DEFINITIONS, ...MEMORY_TOOL_DEFINITIONS]
          : MEMORY_TOOL_DEFINITIONS;
      let toolsDisabledForTurn = false;

      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let totalCachedInputTokens = 0;

      for (let step = 0; step < this.#maxAgentSteps; step += 1) {
        if (abortController.signal.aborted) break;

        const stepTools = toolsDisabledForTurn ? undefined : baseTools;
        const latestConfig = this.store.config;
        const systemPrompt = buildMobileHostSystemPrompt({
          deviceName: latestConfig.deviceName,
          platform: latestConfig.platform,
          phoneAutomationEnabled: phoneToolsEnabled,
          accessibilityEnabled,
          ...(isTemporaryChat
            ? { isTemporaryChat: true }
            : {
                customInstructions: latestConfig.customInstructions,
                sharedMemory: latestConfig.sharedMemory,
              }),
        });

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

        let resolvedAuth = await this.resolveProviderAuth(providerId, {
          signal: abortController.signal,
        });

        const ensureCopilotModelEnabled = async (token: string, baseUrl: string | undefined) => {
          if (providerId !== "copilot" || !token) return;
          const resolvedBaseUrl = baseUrl || MOBILE_HOST_PROVIDER_META.copilot.defaultBaseUrl;
          const cacheKey = `${resolvedBaseUrl}\0${model}`;
          if (this.#enabledCopilotModels.has(cacheKey)) return;
          this.#enabledCopilotModels.add(cacheKey);
          await enableGitHubCopilotModelPolicy(token, model, resolvedBaseUrl, {
            fetchFn: this.#fetchFn,
            signal: abortController.signal,
          }).catch(() => false);
        };

        let hasOutput = false;
        const invokeCompletion = (
          auth: {
            readonly authMode: MobileHostAuthMode;
            readonly token: string;
            readonly baseUrl: string | undefined;
            readonly accountId?: string | undefined;
          },
          invokeTools: typeof stepTools,
        ) => {
          const latestProviderCfg = this.store.config.providers[providerId];
          const matchedPreset = resolveMobileHostProviderModels(latestProviderCfg).find(
            (preset) => preset.slug === model,
          );
          return streamMobileLlmCompletion({
            provider: providerId,
            authMode: auth.authMode,
            apiKey: auth.token,
            baseUrl: auth.baseUrl,
            ...(auth.accountId !== undefined ? { oauthAccountId: auth.accountId } : {}),
            model,
            ...(matchedPreset?.supportedEndpoints !== undefined
              ? { supportedEndpoints: matchedPreset.supportedEndpoints }
              : {}),
            systemPrompt,
            messages: this.#prepareMessagesForProvider(record.llmMessages, providerId),
            ...(invokeTools && invokeTools.length > 0 ? { tools: invokeTools } : {}),
            signal: abortController.signal,
            ...(this.#fetchFn !== undefined ? { fetchFn: this.#fetchFn } : {}),
            onTextDelta: (delta) => {
              if (!delta || abortController.signal.aborted) return;
              hasOutput = true;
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
        };

        const runWithToolFallback = async (
          auth: typeof resolvedAuth,
        ): Promise<Awaited<ReturnType<typeof streamMobileLlmCompletion>>> => {
          const activeTools = toolsDisabledForTurn ? undefined : stepTools;
          try {
            return await invokeCompletion(auth, activeTools);
          } catch (toolError) {
            if (
              !abortController.signal.aborted &&
              !hasOutput &&
              !toolsDisabledForTurn &&
              activeTools !== undefined &&
              activeTools.length > 0 &&
              isToolsUnsupportedProviderError(toolError)
            ) {
              toolsDisabledForTurn = true;
              return await invokeCompletion(auth, undefined);
            }
            throw toolError;
          }
        };

        await ensureCopilotModelEnabled(resolvedAuth.token, resolvedAuth.baseUrl);

        let result: Awaited<ReturnType<typeof streamMobileLlmCompletion>>;
        try {
          result = await runWithToolFallback(resolvedAuth);
        } catch (caught) {
          const latestProviderCfg = this.store.config.providers[providerId];
          if (
            !abortController.signal.aborted &&
            !hasOutput &&
            resolvedAuth.authMode === "oauth" &&
            latestProviderCfg.oauth?.refreshToken &&
            isUnauthorizedProviderError(caught)
          ) {
            resolvedAuth = await this.resolveProviderAuth(providerId, {
              signal: abortController.signal,
              forceRefresh: true,
            });
            if (providerId === "copilot") {
              const resolvedBaseUrl =
                resolvedAuth.baseUrl || MOBILE_HOST_PROVIDER_META.copilot.defaultBaseUrl;
              this.#enabledCopilotModels.delete(`${resolvedBaseUrl}\0${model}`);
              await ensureCopilotModelEnabled(resolvedAuth.token, resolvedAuth.baseUrl);
            }
            result = await runWithToolFallback(resolvedAuth);
          } else {
            throw caught;
          }
        }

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
          ...(result.reasoningContent !== undefined
            ? { reasoningContent: result.reasoningContent }
            : {}),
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

          const execResult: PhoneToolExecutionResult = MEMORY_TOOL_NAME_SET.has(toolCall.name)
            ? isTemporaryChat
              ? {
                  ok: false,
                  summary: summarizePhoneToolCall(toolCall.name, toolCall.arguments),
                  output: {
                    ok: false,
                    error: "Shared memory tools are disabled in Temporary Chat.",
                  },
                  textForLlm: JSON.stringify({
                    ok: false,
                    error: "Shared memory tools are disabled in Temporary Chat.",
                  }),
                }
              : await this.#executeMemoryTool(toolCall.name, toolCall.arguments)
            : await executePhoneTool(
                this.#automationBackend,
                toolCall.name,
                toolCall.arguments,
                (shot) => this.store.saveScreenshotAsset({ ...shot, toolItemId }),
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

  #prepareBoardSeatThread(input: {
    readonly board: BoardState;
    readonly seat: BoardSeat;
  }): PreparedBoardSeatThread {
    const { board, seat } = input;
    const previousPost = [...board.posts].reverse().find((post) => post.author === seat.id);
    const existingRecord =
      previousPost?.threadId !== undefined &&
      sameBoardModelSelection(previousPost.modelSelection, seat.modelSelection)
        ? this.store.getThreadRecord(previousPost.threadId)
        : undefined;

    if (existingRecord) {
      const priorTurn = this.#activeTurns.get(existingRecord.thread.id)?.completion;
      if (
        existingRecord.thread.modelSelection.instanceId !== seat.modelSelection.instanceId ||
        existingRecord.thread.modelSelection.model !== seat.modelSelection.model
      ) {
        existingRecord.thread = {
          ...existingRecord.thread,
          providerInstanceId: seat.modelSelection.instanceId,
          modelSelection: seat.modelSelection,
          updatedAt: this.store.getNowUtc(),
        };
      }
      return {
        threadId: existingRecord.thread.id,
        reusedExistingThread: true,
        ...(priorTurn !== undefined ? { waitForPriorTurn: priorTurn } : {}),
      };
    }

    const created = this.store.createThread({
      projectId: board.config.projectId,
      title: `@${seat.id} · ${deriveThreadTitleFromPrompt(board.config.goal)}`,
      titleRenamed: true,
      modelSelection: seat.modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      createdBy: "agent",
      creationSource: "server",
    });

    return {
      threadId: created.record.thread.id,
      reusedExistingThread: false,
    };
  }

  async #executeBoardSeatTurn(
    input: ExecuteBoardSeatTurnInput,
  ): Promise<ExecuteBoardSeatTurnResult> {
    const { boardId, threadId, seat, prompt, abortController, onCheckDeadline } = input;
    const record = this.store.getThreadRecord(threadId);
    if (!record) {
      throw new Error(`Board seat thread ${threadId} was not found.`);
    }

    if (
      record.thread.modelSelection.instanceId !== seat.modelSelection.instanceId ||
      record.thread.modelSelection.model !== seat.modelSelection.model
    ) {
      record.thread = {
        ...record.thread,
        providerInstanceId: seat.modelSelection.instanceId,
        modelSelection: seat.modelSelection,
        updatedAt: this.store.getNowUtc(),
      };
    }

    const now = this.store.getNowUtc();
    const runId = this.#ids.runId();
    const nodeId = this.#ids.nodeId();
    const providerThreadId = record.thread.activeProviderThreadId ?? this.#ids.providerThreadId();
    const providerTurnId = this.#ids.providerTurnId();
    const messageId = this.#ids.messageId();
    const runOrdinal = record.runs.length + 1;

    let run: OrchestrationV2Run = {
      id: runId,
      threadId: record.thread.id,
      ordinal: runOrdinal,
      providerInstanceId: record.thread.modelSelection.instanceId,
      modelSelection: record.thread.modelSelection,
      providerThreadId,
      userMessageId: messageId,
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

    let providerTurn: OrchestrationV2ProviderTurn = {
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
      id: messageId,
      threadId: record.thread.id,
      runId,
      nodeId,
      role: "user",
      text: prompt,
      attachments: [],
      streaming: false,
      createdBy: "system",
      creationSource: "server",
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
      createdBy: "system",
      creationSource: "server",
      messageId,
      inputIntent: "turn_start",
      text: prompt,
      attachments: [],
    };
    record.turnItems.push(userItem);

    const userLlmMessage: MobileLlmMessage = {
      role: "user",
      content: [{ type: "text", text: prompt }],
    };
    record.llmMessages.push(userLlmMessage);

    record.thread = {
      ...record.thread,
      activeProviderThreadId: providerThreadId,
      updatedAt: now,
    };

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
    this.store.emitThreadDomainEvent(record, {
      id: this.#ids.eventId(),
      threadId: record.thread.id,
      runId,
      type: "turn-item.updated",
      payload: userItem,
      occurredAt: now,
    });

    const replaceRun = (next: OrchestrationV2Run) => {
      run = next;
      const idx = record.runs.findIndex((candidate) => candidate.id === next.id);
      if (idx >= 0) record.runs[idx] = next;
      const updatedAt = this.store.getNowUtc();
      record.thread = { ...record.thread, updatedAt };
      this.store.emitThreadDomainEvent(record, {
        id: this.#ids.eventId(),
        threadId: record.thread.id,
        runId: next.id,
        type: "run.updated",
        payload: next,
        occurredAt: updatedAt,
      });
    };

    const replaceProviderTurn = (next: OrchestrationV2ProviderTurn) => {
      providerTurn = next;
      const idx = record.providerTurns.findIndex((candidate) => candidate.id === next.id);
      if (idx >= 0) record.providerTurns[idx] = next;
      this.store.emitThreadDomainEvent(
        record,
        {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          runId: run.id,
          type: "provider-turn.updated",
          payload: next,
          occurredAt: this.store.getNowUtc(),
        },
        { updateShell: false },
      );
    };

    const upsertTurnItem = (item: OrchestrationV2TurnItem, updateShell = false) => {
      const idx = record.turnItems.findIndex((candidate) => candidate.id === item.id);
      if (idx >= 0) record.turnItems[idx] = item;
      else record.turnItems.push(item);
      this.store.emitThreadDomainEvent(
        record,
        {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          runId: run.id,
          type: "turn-item.updated",
          payload: item,
          occurredAt: item.updatedAt,
        },
        { updateShell },
      );
    };

    const upsertMessage = (message: OrchestrationV2ConversationMessage, updateShell = false) => {
      const idx = record.messages.findIndex((candidate) => candidate.id === message.id);
      if (idx >= 0) record.messages[idx] = message;
      else record.messages.push(message);
      this.store.emitThreadDomainEvent(
        record,
        {
          id: this.#ids.eventId(),
          threadId: record.thread.id,
          runId: run.id,
          type: "message.updated",
          payload: message,
          occurredAt: message.updatedAt,
        },
        { updateShell },
      );
    };

    const rollbackPendingUserPrompt = () => {
      if (record.llmMessages.at(-1) === userLlmMessage) {
        record.llmMessages.pop();
      }
    };

    let resolveCompletion!: () => void;
    const completion = new Promise<void>((resolve) => {
      resolveCompletion = resolve;
    });
    const control: ActiveTurnControl = {
      runId,
      abortController,
      completion,
      suppressQueueDrain: true,
    };
    this.#activeTurns.set(record.thread.id, control);

    let assistantMessage: OrchestrationV2ConversationMessage | null = null;
    let assistantItem: Extract<
      OrchestrationV2TurnItem,
      { readonly type: "assistant_message" }
    > | null = null;
    let streamedText = "";

    const finalizeAbortedBubble = (at: DateTime.Utc) => {
      if (assistantMessage) {
        upsertMessage(
          {
            ...assistantMessage,
            streaming: false,
            updatedAt: at,
          },
          false,
        );
      }
      if (assistantItem) {
        upsertTurnItem(
          {
            ...assistantItem,
            streaming: false,
            status: "cancelled",
            completedAt: at,
            updatedAt: at,
          },
          false,
        );
      }
    };

    try {
      const latestConfig = this.store.config;
      const providerId = parseMobileHostProviderInstanceId(seat.modelSelection.instanceId);
      if (providerId === null)
        throw new Error("Choose an available on-device provider for this seat.");
      const model = seat.modelSelection.model;
      const providerConfig = latestConfig.providers[providerId];

      if (!isMobileHostProviderConfigured(providerConfig)) {
        throw new Error(
          `${MOBILE_HOST_PROVIDER_META[providerId].displayName} is not configured. Connect a subscription or add an API key in This device settings.`,
        );
      }

      const board = this.store
        .getAgentBoardSnapshot()
        .boards.find((candidate) => candidate.id === boardId);
      const threadProject =
        (board ? this.store.getProject(board.config.projectId) : undefined) ??
        this.store.getProject(record.thread.projectId);
      const isTemporaryChat = isTemporaryChatWorkspaceRoot(threadProject?.workspaceRoot);

      const systemPrompt = buildMobileHostBoardSystemPrompt({
        deviceName: latestConfig.deviceName,
        platform: latestConfig.platform,
        seat,
        customInstructions: latestConfig.customInstructions,
        isTemporaryChat,
      });

      const ensureAssistantBubble = (at: DateTime.Utc) => {
        if (assistantMessage && assistantItem) return;
        const nextMsgId = this.#ids.messageId();
        const nextItemId = this.#ids.turnItemId();
        assistantMessage = {
          id: nextMsgId,
          threadId: record.thread.id,
          runId: run.id,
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
          id: nextItemId,
          threadId: record.thread.id,
          runId: run.id,
          nodeId,
          providerThreadId,
          providerTurnId: providerTurn.id,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: record.nextOrdinal++,
          status: "running",
          title: null,
          startedAt: at,
          completedAt: null,
          updatedAt: at,
          messageId: nextMsgId,
          text: "",
          streaming: true,
        };
        upsertMessage(assistantMessage, false);
        upsertTurnItem(assistantItem, false);
      };

      let resolvedAuth = await this.resolveProviderAuth(providerId, {
        signal: abortController.signal,
      });

      const ensureCopilotModelEnabled = async (token: string, baseUrl: string | undefined) => {
        if (providerId !== "copilot" || !token) return;
        const resolvedBaseUrl = baseUrl || MOBILE_HOST_PROVIDER_META.copilot.defaultBaseUrl;
        const cacheKey = `${resolvedBaseUrl}\0${model}`;
        if (this.#enabledCopilotModels.has(cacheKey)) return;
        this.#enabledCopilotModels.add(cacheKey);
        await enableGitHubCopilotModelPolicy(token, model, resolvedBaseUrl, {
          fetchFn: this.#fetchFn,
          signal: abortController.signal,
        }).catch(() => false);
      };

      let hasOutput = false;
      const invokeCompletion = (auth: {
        readonly authMode: MobileHostAuthMode;
        readonly token: string;
        readonly baseUrl: string | undefined;
        readonly accountId?: string | undefined;
      }) => {
        const latestProviderCfg = this.store.config.providers[providerId];
        const matchedPreset = resolveMobileHostProviderModels(latestProviderCfg).find(
          (preset) => preset.slug === model,
        );
        return streamMobileLlmCompletion({
          provider: providerId,
          authMode: auth.authMode,
          apiKey: auth.token,
          baseUrl: auth.baseUrl,
          ...(auth.accountId !== undefined ? { oauthAccountId: auth.accountId } : {}),
          model,
          ...(matchedPreset?.supportedEndpoints !== undefined
            ? { supportedEndpoints: matchedPreset.supportedEndpoints }
            : {}),
          systemPrompt,
          messages: this.#prepareMessagesForProvider(record.llmMessages, providerId),
          signal: abortController.signal,
          ...(this.#fetchFn !== undefined ? { fetchFn: this.#fetchFn } : {}),
          onTextDelta: (delta) => {
            if (!delta || abortController.signal.aborted) return;
            if (onCheckDeadline()) return;
            hasOutput = true;
            const at = this.store.getNowUtc();
            ensureAssistantBubble(at);
            const offset = streamedText.length;
            streamedText += delta;
            assistantMessage = { ...assistantMessage!, text: streamedText, updatedAt: at };
            assistantItem = { ...assistantItem!, text: streamedText, updatedAt: at };
            const msgIdx = record.messages.findIndex(
              (candidate) => candidate.id === assistantMessage!.id,
            );
            if (msgIdx >= 0) record.messages[msgIdx] = assistantMessage;
            const itemIdx = record.turnItems.findIndex(
              (candidate) => candidate.id === assistantItem!.id,
            );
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
      };

      await ensureCopilotModelEnabled(resolvedAuth.token, resolvedAuth.baseUrl);

      let result: Awaited<ReturnType<typeof streamMobileLlmCompletion>>;
      try {
        result = await invokeCompletion(resolvedAuth);
      } catch (caught) {
        const latestProviderCfg = this.store.config.providers[providerId];
        if (
          !abortController.signal.aborted &&
          !hasOutput &&
          resolvedAuth.authMode === "oauth" &&
          latestProviderCfg.oauth?.refreshToken &&
          isUnauthorizedProviderError(caught)
        ) {
          resolvedAuth = await this.resolveProviderAuth(providerId, {
            signal: abortController.signal,
            forceRefresh: true,
          });
          if (providerId === "copilot") {
            const resolvedBaseUrl =
              resolvedAuth.baseUrl || MOBILE_HOST_PROVIDER_META.copilot.defaultBaseUrl;
            this.#enabledCopilotModels.delete(`${resolvedBaseUrl}\0${model}`);
            await ensureCopilotModelEnabled(resolvedAuth.token, resolvedAuth.baseUrl);
          }
          result = await invokeCompletion(resolvedAuth);
        } else {
          throw caught;
        }
      }

      if (abortController.signal.aborted || onCheckDeadline()) {
        rollbackPendingUserPrompt();
        const endAt = this.store.getNowUtc();
        finalizeAbortedBubble(endAt);
        replaceProviderTurn({
          ...providerTurn,
          status: "interrupted",
          completedAt: endAt,
        });
        replaceRun({
          ...run,
          status: "interrupted",
          completedAt: endAt,
        });
        return { text: "" };
      }

      let usedTokens: number | undefined;
      if (result.usage) {
        const rawTotal =
          result.usage.totalTokens > 0
            ? result.usage.totalTokens
            : result.usage.inputTokens + result.usage.outputTokens;
        usedTokens = Math.max(0, Math.round(rawTotal));
        replaceProviderTurn({
          ...providerTurn,
          tokenUsage: {
            usedTokens,
            inputTokens: result.usage.inputTokens,
            outputTokens: result.usage.outputTokens,
            ...(result.usage.cachedInputTokens !== undefined && result.usage.cachedInputTokens > 0
              ? { cachedInputTokens: result.usage.cachedInputTokens }
              : {}),
            updatedAt: new Date(this.#now()).toISOString(),
          },
        });
      }

      const endAt = this.store.getNowUtc();
      const finalText = result.text || streamedText;
      if (finalText.length > 0) {
        ensureAssistantBubble(endAt);
        assistantMessage = {
          ...assistantMessage!,
          text: finalText,
          streaming: false,
          updatedAt: endAt,
        };
        assistantItem = {
          ...assistantItem!,
          text: finalText,
          streaming: false,
          status: "completed",
          completedAt: endAt,
          updatedAt: endAt,
        };
        upsertMessage(assistantMessage, false);
        upsertTurnItem(assistantItem, true);
        record.llmMessages.push({
          role: "assistant",
          text: finalText,
          ...(result.reasoningContent !== undefined
            ? { reasoningContent: result.reasoningContent }
            : {}),
        });
      } else {
        rollbackPendingUserPrompt();
      }

      replaceProviderTurn({
        ...providerTurn,
        status: "completed",
        completedAt: endAt,
      });
      replaceRun({
        ...run,
        status: "completed",
        completedAt: endAt,
      });
      this.#lastError = null;
      return {
        text: finalText,
        ...(usedTokens !== undefined && usedTokens > 0 ? { tokens: usedTokens } : {}),
      };
    } catch (error) {
      rollbackPendingUserPrompt();
      const endAt = this.store.getNowUtc();
      if (abortController.signal.aborted) {
        finalizeAbortedBubble(endAt);
        replaceProviderTurn({
          ...providerTurn,
          status: "interrupted",
          completedAt: endAt,
        });
        replaceRun({
          ...run,
          status: "interrupted",
          completedAt: endAt,
        });
        return { text: "" };
      }

      const errorMessage = (error instanceof Error ? error.message : String(error)).slice(0, 4000);
      this.#lastError = errorMessage;
      finalizeAbortedBubble(endAt);
      const errorItem: Extract<OrchestrationV2TurnItem, { readonly type: "error" }> = {
        type: "error",
        id: this.#ids.turnItemId(),
        threadId: record.thread.id,
        runId: run.id,
        nodeId,
        providerThreadId,
        providerTurnId: providerTurn.id,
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
        ...providerTurn,
        status: "failed",
        completedAt: endAt,
      });
      replaceRun({
        ...run,
        status: "failed",
        completedAt: endAt,
      });
      throw error;
    } finally {
      const current = this.#activeTurns.get(record.thread.id);
      if (current?.runId === runId) {
        this.#activeTurns.delete(record.thread.id);
      }
      resolveCompletion();
    }
  }

  #accumulateUsage(usage: MobileLlmUsage, cb: (usage: MobileLlmUsage) => void): void {
    cb(usage);
  }
}

export function isCauseInterrupt(cause: Cause.Cause<unknown>): boolean {
  return Cause.hasInterruptsOnly(cause);
}
