/* oxlint-disable t3code/no-untranslated-copy -- Server-authored default workspace/thread titles stay English per docs/internals/14_i18n.md. */
import { BoardSnapshot, BoardState } from "@t3tools/contracts/agentBoard";
import {
  CommandId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadStreamItem,
  OrchestrationV2TurnItem,
  type OrchestrationV2Actor,
  type OrchestrationV2CreationSource,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import type { ProviderInteractionMode, RuntimeMode } from "@t3tools/contracts/providerPolicy";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
} from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { newProjectFolderName } from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import type { MobileLlmMessage } from "./llmStreamClient";
import { recoverPersistedAgentBoards } from "./mobileHostAgentBoard";
import {
  MAX_MOBILE_HOST_CUSTOM_INSTRUCTIONS_LENGTH,
  MAX_MOBILE_HOST_MEMORY_ENTRIES,
  MAX_MOBILE_HOST_MEMORY_LENGTH,
  MOBILE_HOST_POWER_MODES,
  MOBILE_HOST_PROVIDER_IDS,
  MOBILE_HOST_PROVIDER_META,
  createDefaultMobileHostConfig,
  generateMobileHostUuid,
  hasMobileHostOAuthCredential,
  isMobileHostProviderConfigured,
  mobileHostProviderInstanceId,
  resolveMobileHostProviderModels,
  type MobileHostAuthMode,
  type MobileHostConfig,
  type MobileHostMemoryEntry,
  type MobileHostModelPreset,
  type MobileHostOAuthCredential,
  type MobileHostPowerMode,
  type MobileHostProviderConfig,
  type MobileHostProviderId,
} from "./types";

export const MOBILE_HOST_DEFAULT_PROJECT_ID = ProjectId.make("project:mobile-workspace");
export const MOBILE_HOST_DEFAULT_WORKSPACE_ROOT = "/device";
export const MOBILE_HOST_SCRATCH_PROJECT_ID = ProjectId.make("project:mobile-scratch");
export const MOBILE_HOST_SCRATCH_WORKSPACE_ROOT = "/device/scratch";
export const MOBILE_HOST_NEW_PROJECTS_ROOT = "/device/projects";
const MAX_SCREENSHOT_ASSETS = 24;
const MAX_ATTACHMENT_ASSETS = 64;
const MAX_REMOTE_ACCESS_TOKENS = 64;

const STATE_STORAGE_KEY = "mobile-host-state.json";
const CONFIG_STORAGE_KEY = "mobile-host-config.json";
const SECRET_KEY_PREFIX = "t3code.mobile-host.";
const REMOTE_ACCESS_TOKENS_SECRET_KEY = "remote-access-tokens";

export interface MobileHostPersistenceAdapter {
  readonly readText: (key: string) => Promise<string | null>;
  readonly writeText: (key: string, value: string) => Promise<void>;
  readonly readSecret: (key: string) => Promise<string | null>;
  readonly writeSecret: (key: string, value: string) => Promise<void>;
  readonly deleteSecret: (key: string) => Promise<void>;
}

export function createMemoryMobileHostPersistence(): MobileHostPersistenceAdapter {
  const texts = new Map<string, string>();
  const secrets = new Map<string, string>();
  return {
    readText: async (key) => texts.get(key) ?? null,
    writeText: async (key, value) => {
      texts.set(key, value);
    },
    readSecret: async (key) => secrets.get(key) ?? null,
    writeSecret: async (key, value) => {
      secrets.set(key, value);
    },
    deleteSecret: async (key) => {
      secrets.delete(key);
    },
  };
}

export function createExpoMobileHostPersistence(): MobileHostPersistenceAdapter {
  const getDirectory = async () => {
    const { Directory, Paths } = await import("expo-file-system");
    const dir = new Directory(Paths.document, "mobile-host");
    dir.create({ idempotent: true, intermediates: true });
    return dir;
  };

  return {
    readText: async (key) => {
      try {
        const { File } = await import("expo-file-system");
        const file = new File(await getDirectory(), encodeURIComponent(key));
        if (!file.exists) return null;
        return await file.text();
      } catch {
        return null;
      }
    },
    writeText: async (key, value) => {
      const { File } = await import("expo-file-system");
      const dir = await getDirectory();
      const encodedName = encodeURIComponent(key);
      const targetFile = new File(dir, encodedName);
      const tempFile = new File(dir, `${encodedName}.${generateMobileHostUuid()}.tmp`);
      tempFile.create({ intermediates: true, overwrite: true });
      try {
        await tempFile.write(value);
        await tempFile.move(targetFile, { overwrite: true });
      } catch (error) {
        try {
          if (tempFile.exists) tempFile.delete();
        } catch {
          // Best-effort cleanup of temp file.
        }
        throw error;
      }
    },
    readSecret: async (key) => {
      try {
        const SecureStore = await import("expo-secure-store");
        return await SecureStore.getItemAsync(`${SECRET_KEY_PREFIX}${key}`);
      } catch {
        return null;
      }
    },
    writeSecret: async (key, value) => {
      const SecureStore = await import("expo-secure-store");
      await SecureStore.setItemAsync(`${SECRET_KEY_PREFIX}${key}`, value);
    },
    deleteSecret: async (key) => {
      const SecureStore = await import("expo-secure-store");
      await SecureStore.deleteItemAsync(`${SECRET_KEY_PREFIX}${key}`);
    },
  };
}

export interface StoredScreenshotAsset {
  readonly assetId: string;
  readonly toolItemId?: string | undefined;
  readonly mimeType: string;
  readonly base64: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly createdAtMs: number;
}

export interface StoredChatAttachmentAsset {
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
  readonly sizeBytes: number;
  readonly createdAtMs: number;
}

export interface MobileHostThreadRecord {
  thread: OrchestrationV2AppThread;
  runs: Array<OrchestrationV2Run>;
  providerTurns: Array<OrchestrationV2ProviderTurn>;
  runtimeRequests: Array<OrchestrationV2RuntimeRequest>;
  messages: Array<OrchestrationV2ConversationMessage>;
  turnItems: Array<OrchestrationV2TurnItem>;
  llmMessages: Array<MobileLlmMessage>;
  nextOrdinal: number;
}

export interface PersistedThreadPayload {
  readonly thread: unknown;
  readonly runs: ReadonlyArray<unknown>;
  readonly providerTurns: ReadonlyArray<unknown>;
  readonly runtimeRequests: ReadonlyArray<unknown>;
  readonly messages: ReadonlyArray<unknown>;
  readonly turnItems: ReadonlyArray<unknown>;
  readonly llmMessages: ReadonlyArray<MobileLlmMessage>;
  readonly nextOrdinal: number;
}

interface PersistedStateFile {
  readonly version: 1;
  readonly sequence: number;
  readonly eventLogId: string;
  readonly projects: ReadonlyArray<unknown>;
  readonly threads: ReadonlyArray<PersistedThreadPayload>;
  readonly environmentIcon?: ServerSettings["environmentIcon"] | undefined;
  readonly agentBoards?: unknown | undefined;
}

interface PersistedPublicConfigFile {
  readonly version: 1;
  readonly enabled: boolean;
  readonly environmentId: string;
  readonly deviceName: string;
  readonly platform: MobileHostConfig["platform"];
  readonly deviceKind: MobileHostConfig["deviceKind"];
  readonly port: number;
  readonly remoteAccessEnabled: boolean;
  readonly powerMode?: MobileHostPowerMode | undefined;
  readonly showHostNotification?: boolean | undefined;
  readonly customInstructions?: string | undefined;
  readonly sharedMemory?: ReadonlyArray<MobileHostMemoryEntry> | undefined;
  readonly phoneAutomationEnabled: boolean;
  readonly approvalMode: MobileHostConfig["approvalMode"];
  readonly providers: Partial<
    Record<
      MobileHostProviderId,
      {
        readonly enabled: boolean;
        readonly authMode?: MobileHostAuthMode | undefined;
        readonly baseUrl?: string | undefined;
        readonly customModel?: string | undefined;
      }
    >
  >;
}

function parsePowerMode(value: unknown, fallback: MobileHostPowerMode): MobileHostPowerMode {
  if (
    typeof value === "string" &&
    (MOBILE_HOST_POWER_MODES as ReadonlyArray<string>).includes(value)
  ) {
    return value as MobileHostPowerMode;
  }
  return fallback;
}

function normalizeCustomInstructions(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  return trimmed.slice(0, MAX_MOBILE_HOST_CUSTOM_INSTRUCTIONS_LENGTH);
}

function normalizeMemoryContent(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return "";
  return trimmed.slice(0, MAX_MOBILE_HOST_MEMORY_LENGTH);
}

function memoryDedupKey(content: string): string {
  return content
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.。!！]+$/, "")
    .toLowerCase();
}

function parseSharedMemory(raw: unknown): ReadonlyArray<MobileHostMemoryEntry> {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const entries: Array<MobileHostMemoryEntry> = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const content = typeof obj.content === "string" ? normalizeMemoryContent(obj.content) : "";
    if (!id || !content || seenIds.has(id)) continue;
    seenIds.add(id);
    const createdAtMs =
      typeof obj.createdAtMs === "number" && Number.isFinite(obj.createdAtMs) ? obj.createdAtMs : 0;
    const updatedAtMs =
      typeof obj.updatedAtMs === "number" && Number.isFinite(obj.updatedAtMs)
        ? obj.updatedAtMs
        : createdAtMs;
    entries.push({ id, content, createdAtMs, updatedAtMs });
    if (entries.length >= MAX_MOBILE_HOST_MEMORY_ENTRIES) break;
  }
  return entries;
}

function parseStoredOAuthCredential(raw: string | null): MobileHostOAuthCredential | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.accessToken !== "string" ||
      typeof obj.refreshToken !== "string" ||
      typeof obj.expiresAt !== "number"
    ) {
      return null;
    }
    let discoveredModels: ReadonlyArray<MobileHostModelPreset> | undefined;
    if (Array.isArray(obj.discoveredModels)) {
      const valid: Array<MobileHostModelPreset> = [];
      for (const entry of obj.discoveredModels) {
        if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
        const m = entry as Record<string, unknown>;
        if (typeof m.slug !== "string" || typeof m.name !== "string") continue;
        const supportedEndpoints = Array.isArray(m.supportedEndpoints)
          ? m.supportedEndpoints.filter(
              (endpoint): endpoint is string =>
                typeof endpoint === "string" && endpoint.trim().length > 0,
            )
          : undefined;
        valid.push({
          slug: m.slug,
          name: m.name,
          ...(typeof m.shortName === "string" ? { shortName: m.shortName } : {}),
          ...(typeof m.isDefault === "boolean" ? { isDefault: m.isDefault } : {}),
          ...(typeof m.supportsVision === "boolean" ? { supportsVision: m.supportsVision } : {}),
          ...(supportedEndpoints && supportedEndpoints.length > 0 ? { supportedEndpoints } : {}),
        });
      }
      if (valid.length > 0) {
        discoveredModels = valid;
      }
    }
    return {
      accessToken: obj.accessToken,
      refreshToken: obj.refreshToken,
      expiresAt: obj.expiresAt,
      ...(typeof obj.accountId === "string" ? { accountId: obj.accountId } : {}),
      ...(typeof obj.email === "string" ? { email: obj.email } : {}),
      ...(typeof obj.accountLabel === "string" ? { accountLabel: obj.accountLabel } : {}),
      ...(typeof obj.enterpriseDomain === "string"
        ? { enterpriseDomain: obj.enterpriseDomain }
        : {}),
      ...(typeof obj.apiBaseUrl === "string" ? { apiBaseUrl: obj.apiBaseUrl } : {}),
      ...(discoveredModels !== undefined ? { discoveredModels } : {}),
      obtainedAt: typeof obj.obtainedAt === "number" ? obj.obtainedAt : 0,
    };
  } catch {
    return null;
  }
}

const threadCodec = Schema.toCodecJson(OrchestrationV2AppThread);
const runCodec = Schema.toCodecJson(OrchestrationV2Run);
const providerTurnCodec = Schema.toCodecJson(OrchestrationV2ProviderTurn);
const runtimeRequestCodec = Schema.toCodecJson(OrchestrationV2RuntimeRequest);
const messageCodec = Schema.toCodecJson(OrchestrationV2ConversationMessage);
const turnItemCodec = Schema.toCodecJson(OrchestrationV2TurnItem);
const boardSnapshotCodec = Schema.toCodecJson(BoardSnapshot);
const boardStateCodec = Schema.toCodecJson(BoardState);

export type MobileHostShellListener = (item: OrchestrationV2ShellStreamItem) => void;
export type MobileHostThreadListener = (item: OrchestrationV2ThreadStreamItem) => void;
export type MobileHostConfigListener = () => void;

export function nowDateTimeUtc(nowMs?: number): DateTime.Utc {
  return DateTime.makeUnsafe(nowMs ?? Date.now());
}

export function toIsoString(dt: DateTime.Utc): string {
  return DateTime.formatIso(dt);
}

export function resolveDefaultModelSelection(config: MobileHostConfig): ModelSelection {
  for (const id of MOBILE_HOST_PROVIDER_IDS) {
    const provider = config.providers[id];
    if (isMobileHostProviderConfigured(provider)) {
      const models = resolveMobileHostProviderModels(provider);
      const preferred = models.find((m) => m.isDefault) ?? models[0];
      return {
        instanceId: mobileHostProviderInstanceId(id),
        model: preferred?.slug ?? "gemini-2.5-pro",
      };
    }
  }
  return {
    instanceId: mobileHostProviderInstanceId("gemini"),
    model: "gemini-2.5-pro",
  };
}

export function buildMobileHostProviderInstances(
  config: MobileHostConfig,
): Record<string, ProviderInstanceConfig> {
  const instances: Record<string, ProviderInstanceConfig> = {};
  for (const id of MOBILE_HOST_PROVIDER_IDS) {
    const providerCfg = config.providers[id];
    const meta = MOBILE_HOST_PROVIDER_META[id];
    const instanceId = mobileHostProviderInstanceId(id);
    instances[instanceId] = {
      driver: ProviderDriverKind.make(`mobile_${id}`),
      displayName: meta.displayName,
      accentColor: meta.accentColor,
      enabled: isMobileHostProviderConfigured(providerCfg),
    };
  }
  return instances;
}

export interface MobileHostStoreOptions {
  readonly initialConfig?: MobileHostConfig | undefined;
  readonly persistence?: MobileHostPersistenceAdapter | undefined;
  readonly now?: (() => number) | undefined;
}

export class MobileHostStore {
  readonly #persistence: MobileHostPersistenceAdapter;
  readonly #now: () => number;
  #config: MobileHostConfig;
  #serverSettings: ServerSettings;
  #sequence = 0;
  #eventLogId: string = generateMobileHostUuid();
  readonly #projects = new Map<ProjectId, Project>();
  readonly #threads = new Map<ThreadId, MobileHostThreadRecord>();
  readonly #screenshots = new Map<string, StoredScreenshotAsset>();
  readonly #screenshotsByToolItemId = new Map<string, string>();
  readonly #attachments = new Map<string, StoredChatAttachmentAsset>();
  readonly #remoteAccessTokens = new Set<string>();
  #agentBoards: BoardSnapshot = { boards: [] };

  #saveInFlight: Promise<void> | null = null;
  readonly #savePendingWaiters: Array<{
    readonly resolve: () => void;
    readonly reject: (error: unknown) => void;
  }> = [];

  readonly #shellListeners = new Set<MobileHostShellListener>();
  readonly #threadListeners = new Map<ThreadId, Set<MobileHostThreadListener>>();
  readonly #configListeners = new Set<MobileHostConfigListener>();

  constructor(options: MobileHostStoreOptions = {}) {
    this.#persistence = options.persistence ?? createMemoryMobileHostPersistence();
    this.#now = options.now ?? (() => Date.now());
    this.#config = options.initialConfig ?? createDefaultMobileHostConfig();
    this.#serverSettings = this.#buildServerSettings(DEFAULT_SERVER_SETTINGS, this.#config);
    this.#ensureDefaultProject();
  }

  #buildServerSettings(base: ServerSettings, config: MobileHostConfig): ServerSettings {
    const defaultModelSelection = resolveDefaultModelSelection(config);
    return {
      ...base,
      environmentName: config.deviceName,
      defaultModelSelection,
      providerInstances: buildMobileHostProviderInstances(config),
    };
  }

  #ensureDefaultProject(): Project {
    const existing = this.#projects.get(MOBILE_HOST_DEFAULT_PROJECT_ID);
    const defaultModelSelection = resolveDefaultModelSelection(this.#config);
    if (existing && existing.deletedAt === null) {
      if (
        existing.defaultModelSelection?.instanceId !== defaultModelSelection.instanceId ||
        existing.defaultModelSelection?.model !== defaultModelSelection.model
      ) {
        const updated: Project = {
          ...existing,
          defaultModelSelection,
        };
        this.#projects.set(updated.id, updated);
        return updated;
      }
      return existing;
    }
    const iso = new Date(this.#now()).toISOString();
    const project: Project = {
      id: MOBILE_HOST_DEFAULT_PROJECT_ID,
      title: "On-Device Workspace",
      workspaceRoot: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
      defaultModelSelection,
      scripts: [],
      createdAt: iso,
      updatedAt: iso,
      deletedAt: null,
    };
    this.#projects.set(project.id, project);
    return project;
  }

  get config(): MobileHostConfig {
    return this.#config;
  }

  get serverSettings(): ServerSettings {
    return this.#serverSettings;
  }

  get sequence(): number {
    return this.#sequence;
  }

  get eventLogId(): string {
    return this.#eventLogId;
  }

  nextSequence(): number {
    this.#sequence += 1;
    return this.#sequence;
  }

  getNowUtc(): DateTime.Utc {
    return nowDateTimeUtc(this.#now());
  }

  async load(): Promise<void> {
    const [rawConfig, rawState] = await Promise.all([
      this.#persistence.readText(CONFIG_STORAGE_KEY),
      this.#persistence.readText(STATE_STORAGE_KEY),
    ]);

    if (rawConfig) {
      try {
        const parsed = JSON.parse(rawConfig) as Partial<PersistedPublicConfigFile>;
        const providerCount = MOBILE_HOST_PROVIDER_IDS.length;
        const [
          savedPairingCode,
          savedLoopbackToken,
          savedAccessToken,
          rawRemoteTokens,
          ...savedProviderSecrets
        ] = await Promise.all([
          this.#persistence.readSecret("pairing-code"),
          this.#persistence.readSecret("loopback-token"),
          this.#persistence.readSecret("access-token"),
          this.#persistence.readSecret(REMOTE_ACCESS_TOKENS_SECRET_KEY),
          ...MOBILE_HOST_PROVIDER_IDS.map((id) =>
            this.#persistence.readSecret(`provider-key.${id}`),
          ),
          ...MOBILE_HOST_PROVIDER_IDS.map((id) =>
            this.#persistence.readSecret(`provider-oauth.${id}`),
          ),
        ]);
        const savedProviderKeys = savedProviderSecrets.slice(0, providerCount);
        const savedProviderOAuthRaw = savedProviderSecrets.slice(providerCount);

        const pairingCode = savedPairingCode ?? this.#config.pairingCode;
        const loopbackToken = savedLoopbackToken ?? this.#config.loopbackToken;
        const accessToken = savedAccessToken ?? this.#config.accessToken;

        this.#remoteAccessTokens.clear();
        if (rawRemoteTokens) {
          try {
            const parsedTokens: unknown = JSON.parse(rawRemoteTokens);
            if (Array.isArray(parsedTokens)) {
              for (const token of parsedTokens) {
                if (typeof token === "string" && token.trim().length > 0) {
                  this.#remoteAccessTokens.add(token.trim());
                }
              }
            }
          } catch {
            // Ignore malformed persisted remote token list.
          }
        }

        const providers: Record<MobileHostProviderId, MobileHostProviderConfig> = {
          ...this.#config.providers,
        };
        for (let index = 0; index < MOBILE_HOST_PROVIDER_IDS.length; index += 1) {
          const id = MOBILE_HOST_PROVIDER_IDS[index]!;
          const savedProvider = parsed.providers?.[id];
          const savedKey = savedProviderKeys[index] ?? "";
          const savedOAuth = parseStoredOAuthCredential(savedProviderOAuthRaw[index] ?? null);
          const savedAuthMode =
            savedProvider?.authMode === "oauth" || savedProvider?.authMode === "apiKey"
              ? savedProvider.authMode
              : providers[id].authMode;
          providers[id] = {
            ...providers[id],
            enabled: savedProvider?.enabled ?? providers[id].enabled,
            ...(savedAuthMode !== undefined ? { authMode: savedAuthMode } : {}),
            ...(savedOAuth !== null ? { oauth: savedOAuth } : {}),
            baseUrl: savedProvider?.baseUrl ?? providers[id].baseUrl,
            customModel: savedProvider?.customModel ?? providers[id].customModel,
            apiKey: savedKey || providers[id].apiKey,
          };
        }

        this.#config = createDefaultMobileHostConfig({
          enabled: parsed.enabled ?? this.#config.enabled,
          environmentId:
            typeof parsed.environmentId === "string" && parsed.environmentId.trim().length > 0
              ? (parsed.environmentId as MobileHostConfig["environmentId"])
              : this.#config.environmentId,
          deviceName: parsed.deviceName ?? this.#config.deviceName,
          platform: parsed.platform ?? this.#config.platform,
          deviceKind: parsed.deviceKind ?? this.#config.deviceKind,
          port: parsed.port ?? this.#config.port,
          remoteAccessEnabled: parsed.remoteAccessEnabled ?? this.#config.remoteAccessEnabled,
          powerMode: parsePowerMode(parsed.powerMode, this.#config.powerMode),
          showHostNotification:
            typeof parsed.showHostNotification === "boolean"
              ? parsed.showHostNotification
              : this.#config.showHostNotification,
          customInstructions:
            typeof parsed.customInstructions === "string"
              ? normalizeCustomInstructions(parsed.customInstructions)
              : this.#config.customInstructions,
          sharedMemory:
            parsed.sharedMemory !== undefined
              ? parseSharedMemory(parsed.sharedMemory)
              : this.#config.sharedMemory,
          phoneAutomationEnabled:
            parsed.phoneAutomationEnabled ?? this.#config.phoneAutomationEnabled,
          approvalMode: parsed.approvalMode ?? this.#config.approvalMode,
          pairingCode,
          loopbackToken,
          accessToken,
          providers,
        });
      } catch {
        // Ignore malformed persisted config and retain defaults.
      }
    }

    if (rawState) {
      try {
        const parsed = JSON.parse(rawState) as Partial<PersistedStateFile>;
        if (typeof parsed.sequence === "number" && parsed.sequence >= 0) {
          this.#sequence = parsed.sequence;
        }
        if (typeof parsed.eventLogId === "string" && parsed.eventLogId.length > 0) {
          this.#eventLogId = parsed.eventLogId;
        }
        if (parsed.environmentIcon !== undefined) {
          this.#serverSettings = {
            ...this.#serverSettings,
            environmentIcon: parsed.environmentIcon,
          };
        }
        if (Array.isArray(parsed.projects)) {
          this.#projects.clear();
          for (const rawProject of parsed.projects) {
            if (
              typeof rawProject === "object" &&
              rawProject !== null &&
              typeof (rawProject as { id?: unknown }).id === "string"
            ) {
              const project = rawProject as Project;
              this.#projects.set(project.id, project);
            }
          }
        }
        if (Array.isArray(parsed.threads)) {
          this.#threads.clear();
          const decodeThread = Schema.decodeUnknownSync(threadCodec);
          const decodeRun = Schema.decodeUnknownSync(runCodec);
          const decodeProviderTurn = Schema.decodeUnknownSync(providerTurnCodec);
          const decodeRuntimeRequest = Schema.decodeUnknownSync(runtimeRequestCodec);
          const decodeMessage = Schema.decodeUnknownSync(messageCodec);
          const decodeTurnItem = Schema.decodeUnknownSync(turnItemCodec);

          for (const entry of parsed.threads as ReadonlyArray<PersistedThreadPayload>) {
            try {
              const thread = decodeThread(entry.thread);
              const runs = entry.runs.map((r: unknown) => decodeRun(r));
              const providerTurns = entry.providerTurns.map((t: unknown) => decodeProviderTurn(t));
              const runtimeRequests = entry.runtimeRequests.map((rq: unknown) =>
                decodeRuntimeRequest(rq),
              );
              const messages = entry.messages.map((m: unknown) => decodeMessage(m));
              const turnItems = entry.turnItems.map((i: unknown) => decodeTurnItem(i));
              this.#threads.set(thread.id, {
                thread,
                runs,
                providerTurns,
                runtimeRequests,
                messages,
                turnItems,
                llmMessages: Array.isArray(entry.llmMessages) ? [...entry.llmMessages] : [],
                nextOrdinal:
                  typeof entry.nextOrdinal === "number" && entry.nextOrdinal > 0
                    ? entry.nextOrdinal
                    : turnItems.length + 1,
              });
            } catch {
              // Skip any corrupt thread entry without losing remaining threads.
            }
          }
        }
        if (parsed.agentBoards !== undefined) {
          let decodedBoards: BoardSnapshot = { boards: [] };
          try {
            decodedBoards = Schema.decodeUnknownSync(boardSnapshotCodec)(parsed.agentBoards);
          } catch {
            if (
              typeof parsed.agentBoards === "object" &&
              parsed.agentBoards !== null &&
              Array.isArray((parsed.agentBoards as { readonly boards?: unknown }).boards)
            ) {
              const decodeBoard = Schema.decodeUnknownSync(boardStateCodec);
              const validBoards: Array<BoardState> = [];
              for (const rawBoard of (
                parsed.agentBoards as { readonly boards: ReadonlyArray<unknown> }
              ).boards) {
                try {
                  validBoards.push(decodeBoard(rawBoard));
                } catch {
                  // Skip any corrupt board entry without losing remaining boards.
                }
              }
              decodedBoards = { boards: validBoards };
            }
          }
          this.#agentBoards = recoverPersistedAgentBoards(decodedBoards, this.#now()).snapshot;
        }
      } catch {
        // Ignore malformed state JSON.
      }
    }

    this.#serverSettings = this.#buildServerSettings(this.#serverSettings, this.#config);
    this.#ensureDefaultProject();
  }

  save(): Promise<void> {
    if (this.#saveInFlight !== null) {
      return new Promise<void>((resolve, reject) => {
        this.#savePendingWaiters.push({ resolve, reject });
      });
    }

    const firstPass = this.#writeSnapshot();
    const drainLoop = (async () => {
      try {
        await firstPass;
      } catch {
        // Error is propagated to the first caller via `firstPass` directly.
      }
      while (this.#savePendingWaiters.length > 0) {
        const batch = this.#savePendingWaiters.splice(0);
        try {
          await this.#writeSnapshot();
          for (const waiter of batch) {
            waiter.resolve();
          }
        } catch (error) {
          for (const waiter of batch) {
            waiter.reject(error);
          }
        }
      }
    })().finally(() => {
      this.#saveInFlight = null;
    });

    this.#saveInFlight = drainLoop;
    return firstPass;
  }

  async #writeSnapshot(): Promise<void> {
    const publicProviders = {} as PersistedPublicConfigFile["providers"];
    const secretOps: Array<Promise<void>> = [];

    for (const id of MOBILE_HOST_PROVIDER_IDS) {
      const cfg = this.#config.providers[id];
      publicProviders[id] = {
        enabled: cfg.enabled,
        ...(cfg.authMode !== undefined ? { authMode: cfg.authMode } : {}),
        baseUrl: cfg.baseUrl,
        customModel: cfg.customModel,
      };
      if (cfg.apiKey.trim().length > 0) {
        secretOps.push(this.#persistence.writeSecret(`provider-key.${id}`, cfg.apiKey));
      } else {
        secretOps.push(this.#persistence.deleteSecret(`provider-key.${id}`).catch(() => undefined));
      }
      if (cfg.oauth && hasMobileHostOAuthCredential(cfg)) {
        secretOps.push(
          this.#persistence.writeSecret(`provider-oauth.${id}`, JSON.stringify(cfg.oauth)),
        );
      } else {
        secretOps.push(
          this.#persistence.deleteSecret(`provider-oauth.${id}`).catch(() => undefined),
        );
      }
    }

    secretOps.push(
      this.#persistence.writeSecret("pairing-code", this.#config.pairingCode),
      this.#persistence.writeSecret("loopback-token", this.#config.loopbackToken),
      this.#persistence.writeSecret("access-token", this.#config.accessToken),
    );
    if (this.#remoteAccessTokens.size > 0) {
      secretOps.push(
        this.#persistence.writeSecret(
          REMOTE_ACCESS_TOKENS_SECRET_KEY,
          JSON.stringify([...this.#remoteAccessTokens]),
        ),
      );
    } else {
      secretOps.push(
        this.#persistence.deleteSecret(REMOTE_ACCESS_TOKENS_SECRET_KEY).catch(() => undefined),
      );
    }

    const publicConfig: PersistedPublicConfigFile = {
      version: 1,
      enabled: this.#config.enabled,
      environmentId: this.#config.environmentId,
      deviceName: this.#config.deviceName,
      platform: this.#config.platform,
      deviceKind: this.#config.deviceKind,
      port: this.#config.port,
      remoteAccessEnabled: this.#config.remoteAccessEnabled,
      powerMode: this.#config.powerMode,
      showHostNotification: this.#config.showHostNotification,
      customInstructions: this.#config.customInstructions,
      sharedMemory: this.#config.sharedMemory,
      phoneAutomationEnabled: this.#config.phoneAutomationEnabled,
      approvalMode: this.#config.approvalMode,
      providers: publicProviders,
    };

    const encodeThread = Schema.encodeSync(threadCodec);
    const encodeRun = Schema.encodeSync(runCodec);
    const encodeProviderTurn = Schema.encodeSync(providerTurnCodec);
    const encodeRuntimeRequest = Schema.encodeSync(runtimeRequestCodec);
    const encodeMessage = Schema.encodeSync(messageCodec);
    const encodeTurnItem = Schema.encodeSync(turnItemCodec);
    const encodeBoardSnapshot = Schema.encodeSync(boardSnapshotCodec);

    const serializedThreads: Array<PersistedThreadPayload> = [];
    for (const record of this.#threads.values()) {
      serializedThreads.push({
        thread: encodeThread(record.thread),
        runs: record.runs.map((r) => encodeRun(r)),
        providerTurns: record.providerTurns.map((t) => encodeProviderTurn(t)),
        runtimeRequests: record.runtimeRequests.map((rq) => encodeRuntimeRequest(rq)),
        messages: record.messages.map((m) => encodeMessage(m)),
        turnItems: record.turnItems.map((i) => encodeTurnItem(i)),
        llmMessages: [...record.llmMessages],
        nextOrdinal: record.nextOrdinal,
      });
    }

    const stateFile: PersistedStateFile = {
      version: 1,
      sequence: this.#sequence,
      eventLogId: this.#eventLogId,
      projects: [...this.#projects.values()],
      threads: serializedThreads,
      environmentIcon: this.#serverSettings.environmentIcon,
      agentBoards: encodeBoardSnapshot(this.#agentBoards),
    };

    await Promise.all(secretOps);
    await this.#persistence.writeText(CONFIG_STORAGE_KEY, JSON.stringify(publicConfig));
    await this.#persistence.writeText(STATE_STORAGE_KEY, JSON.stringify(stateFile));
  }

  getRemoteAccessTokens(): ReadonlySet<string> {
    return this.#remoteAccessTokens;
  }

  addRemoteAccessToken(token: string): void {
    const trimmed = token.trim();
    if (!trimmed) return;
    this.#remoteAccessTokens.delete(trimmed);
    this.#remoteAccessTokens.add(trimmed);
    while (this.#remoteAccessTokens.size > MAX_REMOTE_ACCESS_TOKENS) {
      const oldest = this.#remoteAccessTokens.values().next().value;
      if (oldest === undefined) break;
      this.#remoteAccessTokens.delete(oldest);
    }
  }

  revokeRemoteAccessToken(token: string): boolean {
    return this.#remoteAccessTokens.delete(token.trim());
  }

  clearRemoteAccessTokens(): number {
    const count = this.#remoteAccessTokens.size;
    this.#remoteAccessTokens.clear();
    return count;
  }

  getAgentBoardSnapshot(): BoardSnapshot {
    return this.#agentBoards;
  }

  setAgentBoardSnapshot(snapshot: BoardSnapshot): BoardSnapshot {
    this.#agentBoards = snapshot;
    return this.#agentBoards;
  }

  pauseUnfinishedAgentBoards(nowMs = this.#now()): boolean {
    const recovered = recoverPersistedAgentBoards(this.#agentBoards, nowMs);
    if (recovered.changed) {
      this.#agentBoards = recovered.snapshot;
    }
    return recovered.changed;
  }

  updateConfig(updater: (current: MobileHostConfig) => MobileHostConfig): MobileHostConfig {
    this.#config = updater(this.#config);
    this.#serverSettings = this.#buildServerSettings(this.#serverSettings, this.#config);
    this.#ensureDefaultProject();
    const existingScratch = this.#projects.get(MOBILE_HOST_SCRATCH_PROJECT_ID);
    if (existingScratch && existingScratch.deletedAt === null) {
      const defaultModelSelection = resolveDefaultModelSelection(this.#config);
      if (
        existingScratch.defaultModelSelection?.instanceId !== defaultModelSelection.instanceId ||
        existingScratch.defaultModelSelection?.model !== defaultModelSelection.model
      ) {
        this.#projects.set(existingScratch.id, {
          ...existingScratch,
          defaultModelSelection,
        });
      }
    }
    this.notifyConfigListeners();
    return this.#config;
  }

  setCustomInstructions(raw: string): string {
    const normalized = normalizeCustomInstructions(raw);
    this.updateConfig((current) => ({
      ...current,
      customInstructions: normalized,
    }));
    return normalized;
  }

  addSharedMemoryEntry(rawContent: string): {
    readonly entry: MobileHostMemoryEntry;
    readonly deduplicated: boolean;
  } | null {
    const content = normalizeMemoryContent(rawContent);
    if (!content) return null;
    const now = this.#now();
    const key = memoryDedupKey(content);
    const existingList = this.#config.sharedMemory;
    const existingIdx = existingList.findIndex((item) => memoryDedupKey(item.content) === key);

    if (existingIdx >= 0) {
      const existing = existingList[existingIdx]!;
      const updated: MobileHostMemoryEntry = {
        ...existing,
        content,
        updatedAtMs: now,
      };
      const nextList = [...existingList];
      nextList[existingIdx] = updated;
      this.updateConfig((current) => ({
        ...current,
        sharedMemory: nextList,
      }));
      return { entry: updated, deduplicated: true };
    }

    const entry: MobileHostMemoryEntry = {
      id: `mem_${generateMobileHostUuid().replace(/-/g, "").slice(0, 12)}`,
      content,
      createdAtMs: now,
      updatedAtMs: now,
    };
    const nextList = [...existingList, entry];
    if (nextList.length > MAX_MOBILE_HOST_MEMORY_ENTRIES) {
      nextList.splice(0, nextList.length - MAX_MOBILE_HOST_MEMORY_ENTRIES);
    }
    this.updateConfig((current) => ({
      ...current,
      sharedMemory: nextList,
    }));
    return { entry, deduplicated: false };
  }

  deleteSharedMemoryEntry(target: {
    readonly id?: string | undefined;
    readonly match?: string | undefined;
  }): ReadonlyArray<MobileHostMemoryEntry> {
    const targetId = target.id?.trim();
    const targetMatch = target.match?.trim().toLowerCase();
    if (!targetId && !targetMatch) return [];

    const existingList = this.#config.sharedMemory;
    const partition = (predicate: (entry: MobileHostMemoryEntry) => boolean) => {
      const removed: Array<MobileHostMemoryEntry> = [];
      const kept: Array<MobileHostMemoryEntry> = [];
      for (const entry of existingList) {
        if (predicate(entry)) {
          removed.push(entry);
        } else {
          kept.push(entry);
        }
      }
      return { removed, kept };
    };

    let result =
      targetId && targetId.length > 0
        ? partition((entry) => entry.id === targetId)
        : { removed: [] as Array<MobileHostMemoryEntry>, kept: [...existingList] };

    if (result.removed.length === 0 && targetMatch && targetMatch.length > 0) {
      result = partition((entry) => entry.content.toLowerCase().includes(targetMatch));
    }

    if (result.removed.length > 0) {
      this.updateConfig((current) => ({
        ...current,
        sharedMemory: result.kept,
      }));
    }
    return result.removed;
  }

  updateServerSettings(updater: (current: ServerSettings) => ServerSettings): ServerSettings {
    const next = updater(this.#serverSettings);
    this.#serverSettings = next;
    if (
      next.environmentName.trim().length > 0 &&
      next.environmentName !== this.#config.deviceName
    ) {
      this.#config = {
        ...this.#config,
        deviceName: next.environmentName.trim(),
      };
    }
    this.notifyConfigListeners();
    return this.#serverSettings;
  }

  subscribeShell(listener: MobileHostShellListener): () => void {
    this.#shellListeners.add(listener);
    return () => {
      this.#shellListeners.delete(listener);
    };
  }

  subscribeThread(threadId: ThreadId, listener: MobileHostThreadListener): () => void {
    let listeners = this.#threadListeners.get(threadId);
    if (!listeners) {
      listeners = new Set();
      this.#threadListeners.set(threadId, listeners);
    }
    listeners.add(listener);
    return () => {
      const current = this.#threadListeners.get(threadId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.#threadListeners.delete(threadId);
      }
    };
  }

  subscribeConfig(listener: MobileHostConfigListener): () => void {
    this.#configListeners.add(listener);
    return () => {
      this.#configListeners.delete(listener);
    };
  }

  emitShell(item: OrchestrationV2ShellStreamItem): void {
    for (const listener of this.#shellListeners) {
      listener(item);
    }
  }

  emitThread(threadId: ThreadId, item: OrchestrationV2ThreadStreamItem): void {
    const listeners = this.#threadListeners.get(threadId);
    if (!listeners) return;
    for (const listener of listeners) {
      listener(item);
    }
  }

  notifyConfigListeners(): void {
    for (const listener of this.#configListeners) {
      listener();
    }
  }

  saveScreenshotAsset(input: {
    readonly base64: string;
    readonly mimeType: string;
    readonly width?: number | undefined;
    readonly height?: number | undefined;
    readonly toolItemId?: string | undefined;
  }): { readonly assetId: string; readonly relativeUrl: string } {
    const assetId = `shot_${generateMobileHostUuid().replace(/-/g, "")}`;
    const entry: StoredScreenshotAsset = {
      assetId,
      ...(input.toolItemId !== undefined ? { toolItemId: input.toolItemId } : {}),
      base64: input.base64,
      mimeType: input.mimeType || "image/jpeg",
      width: input.width,
      height: input.height,
      createdAtMs: this.#now(),
    };
    this.#screenshots.set(assetId, entry);
    if (input.toolItemId !== undefined) {
      this.#screenshotsByToolItemId.set(input.toolItemId, assetId);
    }
    while (this.#screenshots.size > MAX_SCREENSHOT_ASSETS) {
      const oldestKey = this.#screenshots.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.#screenshots.get(oldestKey);
      this.#screenshots.delete(oldestKey);
      if (
        evicted?.toolItemId !== undefined &&
        this.#screenshotsByToolItemId.get(evicted.toolItemId) === oldestKey
      ) {
        this.#screenshotsByToolItemId.delete(evicted.toolItemId);
      }
    }
    return {
      assetId,
      relativeUrl: `/api/assets/${assetId}/screenshot.jpg`,
    };
  }

  getScreenshotAsset(idOrToolItemId: string): StoredScreenshotAsset | undefined {
    const resolvedId = this.#screenshots.has(idOrToolItemId)
      ? idOrToolItemId
      : this.#screenshotsByToolItemId.get(idOrToolItemId);
    if (resolvedId === undefined) return undefined;
    const found = this.#screenshots.get(resolvedId);
    if (!found) return undefined;
    // Touch LRU order.
    this.#screenshots.delete(resolvedId);
    this.#screenshots.set(resolvedId, found);
    return found;
  }

  saveAttachmentAsset(input: {
    readonly attachmentId: string;
    readonly name: string;
    readonly mimeType: string;
    readonly base64: string;
    readonly sizeBytes: number;
  }): StoredChatAttachmentAsset {
    const entry: StoredChatAttachmentAsset = {
      attachmentId: input.attachmentId,
      name: input.name,
      mimeType: input.mimeType,
      base64: input.base64,
      sizeBytes: input.sizeBytes,
      createdAtMs: this.#now(),
    };
    this.#attachments.delete(input.attachmentId);
    this.#attachments.set(input.attachmentId, entry);
    while (this.#attachments.size > MAX_ATTACHMENT_ASSETS) {
      const oldestKey = this.#attachments.keys().next().value;
      if (oldestKey === undefined) break;
      this.#attachments.delete(oldestKey);
    }
    return entry;
  }

  getAttachmentAsset(attachmentId: string): StoredChatAttachmentAsset | undefined {
    const found = this.#attachments.get(attachmentId);
    if (!found) return undefined;
    this.#attachments.delete(attachmentId);
    this.#attachments.set(attachmentId, found);
    return found;
  }

  getStoredAsset(idOrToolItemId: string):
    | {
        readonly assetId: string;
        readonly mimeType: string;
        readonly base64: string;
        readonly fileName: string;
        readonly width?: number | undefined;
        readonly height?: number | undefined;
      }
    | undefined {
    const screenshot = this.getScreenshotAsset(idOrToolItemId);
    if (screenshot) {
      const ext = screenshot.mimeType.includes("png") ? "png" : "jpg";
      return {
        assetId: screenshot.assetId,
        mimeType: screenshot.mimeType,
        base64: screenshot.base64,
        fileName: `screenshot.${ext}`,
        width: screenshot.width,
        height: screenshot.height,
      };
    }
    const attachment = this.getAttachmentAsset(idOrToolItemId);
    if (attachment) {
      const safeFileName = attachment.name.replace(/[^a-zA-Z0-9._-]+/g, "_") || "attachment.bin";
      return {
        assetId: attachment.attachmentId,
        mimeType: attachment.mimeType,
        base64: attachment.base64,
        fileName: safeFileName,
      };
    }
    return undefined;
  }

  listProjects(): ReadonlyArray<Project> {
    this.#ensureDefaultProject();
    return [...this.#projects.values()]
      .filter((p) => p.deletedAt === null)
      .sort((left, right) => {
        if (left.id === MOBILE_HOST_DEFAULT_PROJECT_ID) return -1;
        if (right.id === MOBILE_HOST_DEFAULT_PROJECT_ID) return 1;
        const rightTime = Date.parse(right.updatedAt) || 0;
        const leftTime = Date.parse(left.updatedAt) || 0;
        if (rightTime !== leftTime) return rightTime - leftTime;
        return left.title.localeCompare(right.title);
      });
  }

  getProject(projectId: ProjectId): Project | undefined {
    this.#ensureDefaultProject();
    const project = this.#projects.get(projectId);
    return project && project.deletedAt === null ? project : undefined;
  }

  ensureScratchProject(): Project {
    const existing = this.#projects.get(MOBILE_HOST_SCRATCH_PROJECT_ID);
    const defaultModelSelection = resolveDefaultModelSelection(this.#config);
    if (existing && existing.deletedAt === null) {
      const needsUpdate =
        existing.workspaceRoot !== MOBILE_HOST_SCRATCH_WORKSPACE_ROOT ||
        existing.archivedAt != null ||
        existing.defaultModelSelection?.instanceId !== defaultModelSelection.instanceId ||
        existing.defaultModelSelection?.model !== defaultModelSelection.model;
      if (needsUpdate) {
        const updated: Project = {
          ...existing,
          workspaceRoot: MOBILE_HOST_SCRATCH_WORKSPACE_ROOT,
          archivedAt: null,
          defaultModelSelection,
          updatedAt: new Date(this.#now()).toISOString(),
        };
        return this.upsertProject(updated);
      }
      return existing;
    }
    const iso = new Date(this.#now()).toISOString();
    const project: Project = {
      id: MOBILE_HOST_SCRATCH_PROJECT_ID,
      title: "On-Device Scratch",
      workspaceRoot: MOBILE_HOST_SCRATCH_WORKSPACE_ROOT,
      defaultModelSelection,
      scripts: [],
      createdAt: iso,
      updatedAt: iso,
      deletedAt: null,
    };
    return this.upsertProject(project);
  }

  createLocalProject(rawTitle: string): Project | null {
    const title = rawTitle.trim().slice(0, 120);
    if (!title) return null;
    const uuid = generateMobileHostUuid();
    const id = ProjectId.make(`project:mobile:${uuid}`);
    const nowIso = new Date(this.#now()).toISOString();
    const baseSlug = newProjectFolderName(title);
    const usedRoots = new Set(this.listProjects().map((project) => project.workspaceRoot));
    let workspaceRoot = `${MOBILE_HOST_NEW_PROJECTS_ROOT}/${baseSlug}`;
    if (usedRoots.has(workspaceRoot)) {
      let suffix = 2;
      while (usedRoots.has(`${MOBILE_HOST_NEW_PROJECTS_ROOT}/${baseSlug}-${suffix}`)) {
        suffix += 1;
      }
      workspaceRoot = `${MOBILE_HOST_NEW_PROJECTS_ROOT}/${baseSlug}-${suffix}`;
    }
    const project: Project = {
      id,
      title,
      workspaceRoot,
      defaultModelSelection: resolveDefaultModelSelection(this.#config),
      scripts: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    return this.upsertProject(project);
  }

  renameLocalProject(projectId: ProjectId, rawTitle: string): Project | null {
    const title = rawTitle.trim().slice(0, 120);
    if (!title) return null;
    const existing = this.getProject(projectId);
    if (!existing) return null;
    const updated: Project = {
      ...existing,
      title,
      updatedAt: new Date(this.#now()).toISOString(),
    };
    return this.upsertProject(updated);
  }

  toProjectShell(project: Project): OrchestrationProjectShell {
    return {
      id: project.id,
      title: project.title,
      workspaceRoot: project.workspaceRoot,
      defaultModelSelection: project.defaultModelSelection,
      ...(project.projectIcon !== undefined ? { projectIcon: project.projectIcon } : {}),
      ...(project.pinnedAt !== undefined ? { pinnedAt: project.pinnedAt } : {}),
      ...(project.archivedAt !== undefined ? { archivedAt: project.archivedAt } : {}),
      scripts: project.scripts,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    };
  }

  upsertProject(project: Project): Project {
    this.#projects.set(project.id, project);
    const sequence = this.nextSequence();
    this.emitShell({
      kind: "project.updated",
      sequence,
      project: this.toProjectShell(project),
    });
    return project;
  }

  deleteProject(projectId: ProjectId): Project | undefined {
    if (
      projectId === MOBILE_HOST_DEFAULT_PROJECT_ID ||
      projectId === MOBILE_HOST_SCRATCH_PROJECT_ID
    ) {
      return undefined;
    }
    const existing = this.#projects.get(projectId);
    if (!existing || existing.deletedAt !== null) return undefined;
    const deleted: Project = {
      ...existing,
      deletedAt: new Date(this.#now()).toISOString(),
      updatedAt: new Date(this.#now()).toISOString(),
    };
    this.#projects.set(projectId, deleted);
    const sequence = this.nextSequence();
    this.emitShell({
      kind: "project.removed",
      sequence,
      projectId,
    });
    return deleted;
  }

  getThreadRecord(threadId: ThreadId): MobileHostThreadRecord | undefined {
    const record = this.#threads.get(threadId);
    if (!record || record.thread.deletedAt !== null) return undefined;
    return record;
  }

  listThreadRecords(): ReadonlyArray<MobileHostThreadRecord> {
    return [...this.#threads.values()].filter((r) => r.thread.deletedAt === null);
  }

  countActiveRuns(): number {
    let count = 0;
    for (const record of this.#threads.values()) {
      if (record.thread.deletedAt !== null) continue;
      if (
        record.runs.some(
          (run) =>
            run.status === "running" ||
            run.status === "starting" ||
            run.status === "waiting" ||
            run.status === "preparing",
        )
      ) {
        count += 1;
      }
    }
    return count;
  }

  createThread(input: {
    readonly threadId?: ThreadId | undefined;
    readonly projectId: ProjectId;
    readonly title: string;
    readonly titleRenamed?: boolean | undefined;
    readonly modelSelection: ModelSelection;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
    readonly createdBy?: OrchestrationV2Actor | undefined;
    readonly creationSource?: OrchestrationV2CreationSource | undefined;
  }): { readonly record: MobileHostThreadRecord; readonly sequence: number } {
    const now = this.getNowUtc();
    const id = input.threadId ?? ThreadId.make(`thread:mobile:${generateMobileHostUuid()}`);
    const project = this.getProject(input.projectId) ?? this.#ensureDefaultProject();

    const thread: OrchestrationV2AppThread = {
      id,
      projectId: project.id,
      title: input.title.trim() || "New thread",
      ...(input.titleRenamed !== undefined ? { titleRenamed: input.titleRenamed } : {}),
      createdBy: input.createdBy ?? "user",
      creationSource: input.creationSource ?? "mobile",
      providerInstanceId: input.modelSelection.instanceId,
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      branch: null,
      worktreePath: null,
      activeProviderThreadId: ProviderThreadId.make(`pthread:mobile:${id}`),
      lineage: {
        parentThreadId: null,
        relationshipToParent: null,
        rootThreadId: id,
      },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: now,
      deletedAt: null,
    };

    const record: MobileHostThreadRecord = {
      thread,
      runs: [],
      providerTurns: [],
      runtimeRequests: [],
      messages: [],
      turnItems: [],
      llmMessages: [],
      nextOrdinal: 1,
    };
    this.#threads.set(id, record);
    const sequence = this.nextSequence();

    this.emitThread(id, {
      kind: "event",
      sequence,
      event: {
        id: EventId.make(`evt:${generateMobileHostUuid()}`),
        threadId: id,
        type: "thread.created",
        payload: thread,
        occurredAt: now,
      },
    });
    this.emitShell({
      kind: "thread.updated",
      sequence,
      location: "active",
      thread: this.buildThreadShell(record),
    });
    return { record, sequence };
  }

  emitThreadDomainEvent(
    record: MobileHostThreadRecord,
    event: OrchestrationV2DomainEvent,
    options?: { readonly updateShell?: boolean | undefined },
  ): number {
    const sequence = this.nextSequence();
    this.emitThread(record.thread.id, {
      kind: "event",
      sequence,
      event,
    });
    if (options?.updateShell !== false) {
      if (record.thread.deletedAt !== null) {
        this.emitShell({
          kind: "thread.removed",
          sequence,
          location: record.thread.archivedAt !== null ? "archive" : "active",
          threadId: record.thread.id,
          deleted: true,
        });
      } else {
        this.emitShell({
          kind: "thread.updated",
          sequence,
          location: record.thread.archivedAt !== null ? "archive" : "active",
          thread: this.buildThreadShell(record),
        });
      }
    }
    return sequence;
  }

  emitTextDelta(input: {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly itemId: TurnItemId;
    readonly offset: number;
    readonly chunk: string;
    readonly occurredAt: DateTime.Utc;
  }): number {
    const sequence = this.nextSequence();
    this.emitThread(input.threadId, {
      kind: "text-delta",
      sequence,
      target: "message",
      id: input.messageId,
      mirrorItemId: input.itemId,
      offset: input.offset,
      chunk: input.chunk,
      occurredAt: input.occurredAt,
      updatedAt: input.occurredAt,
      mirrorUpdatedAt: input.occurredAt,
    });
    return sequence;
  }

  buildThreadShell(record: MobileHostThreadRecord): OrchestrationV2ThreadShell {
    const { thread, runs, runtimeRequests, messages, turnItems } = record;
    const latestRun = runs.length > 0 ? runs[runs.length - 1] : undefined;
    const activeRun = [...runs]
      .reverse()
      .find(
        (run) =>
          run.status === "preparing" ||
          run.status === "starting" ||
          run.status === "running" ||
          run.status === "waiting",
      );
    const pendingReq = [...runtimeRequests].reverse().find((req) => req.status === "pending");
    const latestVisibleMsg = [...messages]
      .reverse()
      .find((msg) => msg.role === "user" || msg.role === "assistant");
    const latestUserMsg = [...messages].reverse().find((msg) => msg.role === "user");
    const latestErrorItem = [...turnItems].reverse().find((item) => item.type === "error");

    const status: OrchestrationV2ThreadShell["status"] =
      activeRun?.status ?? latestRun?.status ?? "idle";
    const activityRunStatus =
      activeRun &&
      (activeRun.status === "preparing" ||
        activeRun.status === "starting" ||
        activeRun.status === "running" ||
        activeRun.status === "waiting")
        ? activeRun.status
        : null;

    const providerInstanceHistory: Array<OrchestrationV2AppThread["providerInstanceId"]> = [];
    for (const run of runs) {
      if (!providerInstanceHistory.includes(run.providerInstanceId)) {
        providerInstanceHistory.push(run.providerInstanceId);
      }
    }
    if (!providerInstanceHistory.includes(thread.providerInstanceId)) {
      providerInstanceHistory.push(thread.providerInstanceId);
    }

    return {
      createdBy: thread.createdBy,
      creationSource: thread.creationSource,
      id: thread.id,
      projectId: thread.projectId,
      title: thread.title,
      providerInstanceId: thread.providerInstanceId,
      modelSelection: thread.modelSelection,
      runtimeMode: thread.runtimeMode,
      interactionMode: thread.interactionMode,
      branch: thread.branch,
      worktreePath: thread.worktreePath,
      lineage: thread.lineage,
      forkedFrom: thread.forkedFrom,
      activeProviderThreadId: thread.activeProviderThreadId,
      latestRunId: latestRun?.id ?? null,
      ...(latestRun ? { latestRunRequestedAt: latestRun.requestedAt } : {}),
      ...(latestRun?.startedAt ? { latestRunStartedAt: latestRun.startedAt } : {}),
      ...(latestRun?.completedAt ? { latestRunCompletedAt: latestRun.completedAt } : {}),
      activeRunId: activeRun?.id ?? null,
      ...(activeRun?.startedAt ? { activityRunStartedAt: activeRun.startedAt } : {}),
      ...(activityRunStatus !== null ? { activityRunStatus } : {}),
      status,
      ...(latestErrorItem && latestErrorItem.type === "error" && status === "failed"
        ? {
            lastError: latestErrorItem.failure.message,
            lastErrorClass: latestErrorItem.failure.class,
          }
        : {}),
      pendingRuntimeRequest: pendingReq
        ? {
            id: pendingReq.id,
            kind: pendingReq.kind,
            createdAt: pendingReq.createdAt,
            blocking: true,
          }
        : null,
      latestVisibleMessage: latestVisibleMsg
        ? {
            id: latestVisibleMsg.id,
            role: latestVisibleMsg.role,
            text: latestVisibleMsg.text,
            updatedAt: latestVisibleMsg.updatedAt,
          }
        : null,
      latestUserMessageAt: latestUserMsg?.createdAt ?? null,
      ...(latestUserMsg ? { latestUserAuthoredMessageAt: latestUserMsg.createdAt } : {}),
      hasActionableProposedPlan: false,
      pendingBackgroundTasks: [],
      providerInstanceHistory,
      itemCount: turnItems.length,
      visibleItemCount: turnItems.length,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      archivedAt: thread.archivedAt,
      settledOverride: thread.settledOverride,
      settledAt: thread.settledAt,
      ...(thread.unsettledAt !== undefined ? { unsettledAt: thread.unsettledAt } : {}),
      ...(thread.pinnedAt !== undefined ? { pinnedAt: thread.pinnedAt } : {}),
      ...(thread.pinOrderKey !== undefined ? { pinOrderKey: thread.pinOrderKey } : {}),
      ...(thread.activeOrderKey !== undefined ? { activeOrderKey: thread.activeOrderKey } : {}),
      ...(thread.activeOrderAt !== undefined ? { activeOrderAt: thread.activeOrderAt } : {}),
      ...(thread.lastVisitedAt !== undefined ? { lastVisitedAt: thread.lastVisitedAt } : {}),
      deletedAt: thread.deletedAt,
    };
  }

  getShellSnapshot(): OrchestrationV2ShellSnapshot {
    const projects = this.listProjects().map((p) => this.toProjectShell(p));
    const activeThreads: Array<OrchestrationV2ThreadShell> = [];
    const archivedThreads: Array<OrchestrationV2ThreadShell> = [];

    for (const record of this.listThreadRecords()) {
      const shell = this.buildThreadShell(record);
      if (record.thread.archivedAt !== null) {
        archivedThreads.push(shell);
      } else {
        activeThreads.push(shell);
      }
    }

    return {
      schemaVersion: 2,
      snapshotSequence: this.#sequence,
      eventLogId: this.#eventLogId,
      projects,
      threads: activeThreads,
      archivedThreads,
    };
  }

  getThreadProjection(threadId: ThreadId): OrchestrationV2ThreadProjection | undefined {
    const record = this.getThreadRecord(threadId);
    if (!record) return undefined;

    const sortedItems = [...record.turnItems].sort((a, b) => a.ordinal - b.ordinal);
    const visibleTurnItems: Array<OrchestrationV2ProjectedTurnItem> = sortedItems.map(
      (item, index) => ({
        position: index,
        visibility: "local",
        sourceThreadId: record.thread.id,
        sourceItemId: item.id,
        item,
      }),
    );

    return {
      thread: record.thread,
      runs: [...record.runs],
      attempts: [],
      nodes: [],
      subagents: [],
      providerSessions: [],
      providerThreads: [],
      providerTurns: [...record.providerTurns],
      runtimeRequests: [...record.runtimeRequests],
      messages: [...record.messages],
      plans: [],
      turnItems: sortedItems,
      checkpointScopes: [],
      checkpoints: [],
      contextHandoffs: [],
      contextTransfers: [],
      visibleTurnItems,
      updatedAt: record.thread.updatedAt,
    };
  }
}

export function makeEntityIds() {
  return {
    commandId: () => CommandId.make(`cmd:mobile:${generateMobileHostUuid()}`),
    eventId: () => EventId.make(`evt:mobile:${generateMobileHostUuid()}`),
    messageId: () => MessageId.make(`msg:mobile:${generateMobileHostUuid()}`),
    nodeId: () => NodeId.make(`node:mobile:${generateMobileHostUuid()}`),
    runId: () => RunId.make(`run:mobile:${generateMobileHostUuid()}`),
    runAttemptId: () => RunAttemptId.make(`attempt:mobile:${generateMobileHostUuid()}`),
    turnItemId: () => TurnItemId.make(`item:mobile:${generateMobileHostUuid()}`),
    runtimeRequestId: () => RuntimeRequestId.make(`req:mobile:${generateMobileHostUuid()}`),
    providerSessionId: () => ProviderSessionId.make(`psess:mobile:${generateMobileHostUuid()}`),
    providerThreadId: () => ProviderThreadId.make(`pthread:mobile:${generateMobileHostUuid()}`),
    providerTurnId: () => ProviderTurnId.make(`pturn:mobile:${generateMobileHostUuid()}`),
  };
}
