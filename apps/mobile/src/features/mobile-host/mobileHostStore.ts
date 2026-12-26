/* oxlint-disable t3code/no-untranslated-copy -- Server-authored default workspace/thread titles stay English per docs/internals/14_i18n.md. */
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
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import type { MobileLlmMessage } from "./llmStreamClient";
import {
  MOBILE_HOST_PROVIDER_IDS,
  MOBILE_HOST_PROVIDER_META,
  createDefaultMobileHostConfig,
  generateMobileHostUuid,
  isMobileHostProviderConfigured,
  mobileHostProviderInstanceId,
  resolveMobileHostProviderModels,
  type MobileHostConfig,
  type MobileHostProviderConfig,
  type MobileHostProviderId,
} from "./types";

export const MOBILE_HOST_DEFAULT_PROJECT_ID = ProjectId.make("project:mobile-workspace");
export const MOBILE_HOST_DEFAULT_WORKSPACE_ROOT = "/device";
const MAX_SCREENSHOT_ASSETS = 24;

const STATE_STORAGE_KEY = "mobile-host-state.json";
const CONFIG_STORAGE_KEY = "mobile-host-config.json";
const SECRET_KEY_PREFIX = "t3code.mobile-host.";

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
      const file = new File(await getDirectory(), encodeURIComponent(key));
      file.create({ intermediates: true, overwrite: true });
      await file.write(value);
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
  readonly mimeType: string;
  readonly base64: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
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
  readonly phoneAutomationEnabled: boolean;
  readonly approvalMode: MobileHostConfig["approvalMode"];
  readonly providers: Record<
    MobileHostProviderId,
    {
      readonly enabled: boolean;
      readonly baseUrl?: string | undefined;
      readonly customModel?: string | undefined;
    }
  >;
}

const threadCodec = Schema.toCodecJson(OrchestrationV2AppThread);
const runCodec = Schema.toCodecJson(OrchestrationV2Run);
const providerTurnCodec = Schema.toCodecJson(OrchestrationV2ProviderTurn);
const runtimeRequestCodec = Schema.toCodecJson(OrchestrationV2RuntimeRequest);
const messageCodec = Schema.toCodecJson(OrchestrationV2ConversationMessage);
const turnItemCodec = Schema.toCodecJson(OrchestrationV2TurnItem);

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
    const rawConfig = await this.#persistence.readText(CONFIG_STORAGE_KEY);
    if (rawConfig) {
      try {
        const parsed = JSON.parse(rawConfig) as Partial<PersistedPublicConfigFile>;
        const pairingCode =
          (await this.#persistence.readSecret("pairing-code")) ?? this.#config.pairingCode;
        const loopbackToken =
          (await this.#persistence.readSecret("loopback-token")) ?? this.#config.loopbackToken;
        const accessToken =
          (await this.#persistence.readSecret("access-token")) ?? this.#config.accessToken;

        const providers: Record<MobileHostProviderId, MobileHostProviderConfig> = {
          ...this.#config.providers,
        };
        for (const id of MOBILE_HOST_PROVIDER_IDS) {
          const savedProvider = parsed.providers?.[id];
          const savedKey = (await this.#persistence.readSecret(`provider-key.${id}`)) ?? "";
          providers[id] = {
            ...providers[id],
            enabled: savedProvider?.enabled ?? providers[id].enabled,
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

    const rawState = await this.#persistence.readText(STATE_STORAGE_KEY);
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
      } catch {
        // Ignore malformed state JSON.
      }
    }

    this.#serverSettings = this.#buildServerSettings(this.#serverSettings, this.#config);
    this.#ensureDefaultProject();
  }

  async save(): Promise<void> {
    const publicProviders = {} as PersistedPublicConfigFile["providers"];
    for (const id of MOBILE_HOST_PROVIDER_IDS) {
      const cfg = this.#config.providers[id];
      publicProviders[id] = {
        enabled: cfg.enabled,
        baseUrl: cfg.baseUrl,
        customModel: cfg.customModel,
      };
      if (cfg.apiKey.trim().length > 0) {
        await this.#persistence.writeSecret(`provider-key.${id}`, cfg.apiKey);
      } else {
        await this.#persistence.deleteSecret(`provider-key.${id}`).catch(() => undefined);
      }
    }

    await this.#persistence.writeSecret("pairing-code", this.#config.pairingCode);
    await this.#persistence.writeSecret("loopback-token", this.#config.loopbackToken);
    await this.#persistence.writeSecret("access-token", this.#config.accessToken);

    const publicConfig: PersistedPublicConfigFile = {
      version: 1,
      enabled: this.#config.enabled,
      environmentId: this.#config.environmentId,
      deviceName: this.#config.deviceName,
      platform: this.#config.platform,
      deviceKind: this.#config.deviceKind,
      port: this.#config.port,
      remoteAccessEnabled: this.#config.remoteAccessEnabled,
      phoneAutomationEnabled: this.#config.phoneAutomationEnabled,
      approvalMode: this.#config.approvalMode,
      providers: publicProviders,
    };
    await this.#persistence.writeText(CONFIG_STORAGE_KEY, JSON.stringify(publicConfig));

    const encodeThread = Schema.encodeSync(threadCodec);
    const encodeRun = Schema.encodeSync(runCodec);
    const encodeProviderTurn = Schema.encodeSync(providerTurnCodec);
    const encodeRuntimeRequest = Schema.encodeSync(runtimeRequestCodec);
    const encodeMessage = Schema.encodeSync(messageCodec);
    const encodeTurnItem = Schema.encodeSync(turnItemCodec);

    const serializedThreads: Array<PersistedThreadPayload> = [];
    for (const record of this.#threads.values()) {
      serializedThreads.push({
        thread: encodeThread(record.thread),
        runs: record.runs.map((r) => encodeRun(r)),
        providerTurns: record.providerTurns.map((t) => encodeProviderTurn(t)),
        runtimeRequests: record.runtimeRequests.map((rq) => encodeRuntimeRequest(rq)),
        messages: record.messages.map((m) => encodeMessage(m)),
        turnItems: record.turnItems.map((i) => encodeTurnItem(i)),
        llmMessages: record.llmMessages,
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
    };
    await this.#persistence.writeText(STATE_STORAGE_KEY, JSON.stringify(stateFile));
  }

  updateConfig(updater: (current: MobileHostConfig) => MobileHostConfig): MobileHostConfig {
    this.#config = updater(this.#config);
    this.#serverSettings = this.#buildServerSettings(this.#serverSettings, this.#config);
    this.#ensureDefaultProject();
    this.notifyConfigListeners();
    return this.#config;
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
  }): { readonly assetId: string; readonly relativeUrl: string } {
    const assetId = `shot_${generateMobileHostUuid().replace(/-/g, "")}`;
    this.#screenshots.set(assetId, {
      assetId,
      base64: input.base64,
      mimeType: input.mimeType || "image/jpeg",
      width: input.width,
      height: input.height,
      createdAtMs: this.#now(),
    });
    while (this.#screenshots.size > MAX_SCREENSHOT_ASSETS) {
      const oldestKey = this.#screenshots.keys().next().value;
      if (oldestKey === undefined) break;
      this.#screenshots.delete(oldestKey);
    }
    return {
      assetId,
      relativeUrl: `/api/assets/${assetId}/screenshot.jpg`,
    };
  }

  getScreenshotAsset(assetId: string): StoredScreenshotAsset | undefined {
    const found = this.#screenshots.get(assetId);
    if (!found) return undefined;
    // Touch LRU order.
    this.#screenshots.delete(assetId);
    this.#screenshots.set(assetId, found);
    return found;
  }

  listProjects(): ReadonlyArray<Project> {
    this.#ensureDefaultProject();
    return [...this.#projects.values()].filter((p) => p.deletedAt === null);
  }

  getProject(projectId: ProjectId): Project | undefined {
    this.#ensureDefaultProject();
    const project = this.#projects.get(projectId);
    return project && project.deletedAt === null ? project : undefined;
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
    const existing = this.#projects.get(projectId);
    if (!existing) return undefined;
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
      providerInstanceHistory: [thread.providerInstanceId],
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
