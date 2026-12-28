import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { PAIRING_CODE_ALPHABET } from "@t3tools/contracts/auth";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

export const MOBILE_HOST_LOOPBACK_ORIGIN = "http://127.0.0.1:37799";
export const MOBILE_HOST_LOOPBACK_WS_ORIGIN = "ws://127.0.0.1:37799";
export const MOBILE_HOST_DEFAULT_PORT = 3774;
export const MOBILE_HOST_SERVER_VERSION = "2.4.84-mobile-host";

export const MOBILE_HOST_PROVIDER_IDS = [
  "openai",
  "anthropic",
  "copilot",
  "gemini",
  "xai",
  "kimi",
  "openrouter",
  "custom",
] as const;

export type MobileHostProviderId = (typeof MOBILE_HOST_PROVIDER_IDS)[number];

export type MobileHostAuthMode = "apiKey" | "oauth";

export type MobileHostOAuthFlowKind = "device_code" | "pkce_copy_code" | "pkce_redirect";

export type MobileHostApprovalMode = "smart" | "always" | "auto";

export const MOBILE_HOST_POWER_MODES = ["always_on", "balanced", "foreground_only"] as const;

export type MobileHostPowerMode = (typeof MOBILE_HOST_POWER_MODES)[number];

export interface MobileHostMemoryEntry {
  readonly id: string;
  readonly content: string;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export const MAX_MOBILE_HOST_MEMORY_ENTRIES = 50;
export const MAX_MOBILE_HOST_MEMORY_LENGTH = 500;
export const MAX_MOBILE_HOST_CUSTOM_INSTRUCTIONS_LENGTH = 4000;

export type MobileHostPlatform = "android" | "ios";

export type MobileHostDeviceKind = "phone" | "tablet";

export interface MobileHostModelPreset {
  readonly slug: string;
  readonly name: string;
  readonly shortName?: string | undefined;
  readonly isDefault?: boolean | undefined;
  readonly supportsVision?: boolean | undefined;
  readonly supportedEndpoints?: ReadonlyArray<string> | undefined;
}

export interface MobileHostOAuthCredential {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: number;
  readonly accountId?: string | undefined;
  readonly email?: string | undefined;
  readonly accountLabel?: string | undefined;
  readonly enterpriseDomain?: string | undefined;
  readonly apiBaseUrl?: string | undefined;
  readonly discoveredModels?: ReadonlyArray<MobileHostModelPreset> | undefined;
  readonly obtainedAt: number;
}

export const MOBILE_HOST_MODEL_PRESETS: Record<
  MobileHostProviderId,
  ReadonlyArray<MobileHostModelPreset>
> = {
  openai: [
    {
      slug: "gpt-5.4",
      name: "GPT-5.4",
      shortName: "GPT-5.4",
      isDefault: true,
      supportsVision: true,
    },
    {
      slug: "gpt-5.4-mini",
      name: "GPT-5.4 Mini",
      shortName: "5.4 Mini",
      supportsVision: true,
    },
    {
      slug: "gpt-4.1",
      name: "GPT-4.1",
      shortName: "GPT-4.1",
      supportsVision: true,
    },
    {
      slug: "o4-mini",
      name: "o4-mini",
      shortName: "o4-mini",
      supportsVision: true,
    },
  ],
  anthropic: [
    {
      slug: "claude-sonnet-4-6",
      name: "Claude Sonnet 4.6",
      shortName: "Sonnet 4.6",
      isDefault: true,
      supportsVision: true,
    },
    {
      slug: "claude-opus-4-6",
      name: "Claude Opus 4.6",
      shortName: "Opus 4.6",
      supportsVision: true,
    },
    {
      slug: "claude-haiku-4-5",
      name: "Claude Haiku 4.5",
      shortName: "Haiku 4.5",
      supportsVision: true,
    },
  ],
  copilot: [
    {
      slug: "claude-sonnet-4.6",
      name: "Claude Sonnet 4.6",
      shortName: "Sonnet 4.6",
      isDefault: true,
      supportsVision: true,
      supportedEndpoints: ["/v1/messages", "/chat/completions"],
    },
    {
      slug: "gpt-5.4",
      name: "GPT-5.4",
      shortName: "GPT-5.4",
      supportsVision: true,
      supportedEndpoints: ["/chat/completions", "/responses"],
    },
    {
      slug: "gemini-2.5-pro",
      name: "Gemini 2.5 Pro",
      shortName: "2.5 Pro",
      supportsVision: true,
      supportedEndpoints: ["/chat/completions"],
    },
    {
      slug: "claude-opus-4.6",
      name: "Claude Opus 4.6",
      shortName: "Opus 4.6",
      supportsVision: true,
      supportedEndpoints: ["/v1/messages", "/chat/completions"],
    },
    {
      slug: "gpt-4.1",
      name: "GPT-4.1",
      shortName: "GPT-4.1",
      supportsVision: true,
      supportedEndpoints: ["/chat/completions", "/responses"],
    },
    {
      slug: "grok-4.5",
      name: "Grok 4.5",
      shortName: "Grok 4.5",
      supportsVision: true,
      supportedEndpoints: ["/responses"],
    },
  ],
  gemini: [
    {
      slug: "gemini-2.5-pro",
      name: "Gemini 2.5 Pro",
      shortName: "2.5 Pro",
      isDefault: true,
      supportsVision: true,
    },
    {
      slug: "gemini-2.5-flash",
      name: "Gemini 2.5 Flash",
      shortName: "2.5 Flash",
      supportsVision: true,
    },
    {
      slug: "gemini-2.5-flash-lite",
      name: "Gemini 2.5 Flash Lite",
      shortName: "2.5 Lite",
      supportsVision: true,
    },
  ],
  xai: [
    {
      slug: "grok-4",
      name: "Grok 4",
      shortName: "Grok 4",
      isDefault: true,
      supportsVision: true,
    },
    {
      slug: "grok-4-fast",
      name: "Grok 4 Fast",
      shortName: "Grok 4 Fast",
      supportsVision: true,
    },
    {
      slug: "grok-3",
      name: "Grok 3",
      shortName: "Grok 3",
      supportsVision: false,
    },
    {
      slug: "grok-3-mini",
      name: "Grok 3 Mini",
      shortName: "Grok 3 Mini",
      supportsVision: false,
    },
  ],
  kimi: [
    {
      slug: "kimi-for-coding",
      name: "Kimi for Coding",
      shortName: "Kimi Coding",
      isDefault: true,
      supportsVision: true,
    },
    {
      slug: "kimi-k2.5",
      name: "Kimi K2.5",
      shortName: "K2.5",
      supportsVision: true,
    },
  ],
  openrouter: [
    {
      slug: "google/gemini-2.5-pro",
      name: "Google Gemini 2.5 Pro",
      shortName: "Gemini 2.5 Pro",
      isDefault: true,
      supportsVision: true,
    },
    {
      slug: "anthropic/claude-sonnet-4.6",
      name: "Anthropic Claude Sonnet 4.6",
      shortName: "Sonnet 4.6",
      supportsVision: true,
    },
    {
      slug: "openai/gpt-5.4",
      name: "OpenAI GPT-5.4",
      shortName: "GPT-5.4",
      supportsVision: true,
    },
    {
      slug: "deepseek/deepseek-r1",
      name: "DeepSeek R1",
      shortName: "DeepSeek R1",
      supportsVision: false,
    },
  ],
  custom: [
    {
      slug: "local-model",
      name: "Local Model",
      shortName: "Local",
      isDefault: true,
      supportsVision: true,
    },
  ],
};

export const MOBILE_HOST_SUBSCRIPTION_MODEL_PRESETS: Partial<
  Record<MobileHostProviderId, ReadonlyArray<MobileHostModelPreset>>
> = {
  openai: [
    {
      slug: "gpt-5.4",
      name: "GPT-5.4",
      shortName: "GPT-5.4",
      isDefault: true,
      supportsVision: true,
    },
    {
      slug: "gpt-5.3-codex",
      name: "GPT-5.3 Codex",
      shortName: "5.3 Codex",
      supportsVision: true,
    },
    {
      slug: "gpt-5.4-mini",
      name: "GPT-5.4 Mini",
      shortName: "5.4 Mini",
      supportsVision: true,
    },
    {
      slug: "gpt-6.2-sol",
      name: "GPT-6.2 Sol",
      shortName: "6.2 Sol",
      supportsVision: true,
    },
    {
      slug: "gpt-6.3-astra",
      name: "GPT-6.3 Astra",
      shortName: "6.3 Astra",
      supportsVision: true,
    },
  ],
};

export interface MobileHostProviderMeta {
  readonly id: MobileHostProviderId;
  readonly displayName: string;
  readonly accentColor: string;
  readonly defaultBaseUrl: string;
  readonly requiresApiKey: boolean;
  readonly supportsOAuth: boolean;
  readonly oauthOnly?: boolean | undefined;
  readonly oauthFlowKind?: MobileHostOAuthFlowKind | undefined;
  readonly subscriptionLabel?: string | undefined;
}

/* oxlint-disable t3code/no-untranslated-copy -- Provider display and subscription names are proper nouns. */
export const MOBILE_HOST_PROVIDER_META: Record<MobileHostProviderId, MobileHostProviderMeta> = {
  openai: {
    id: "openai",
    displayName: "OpenAI / ChatGPT",
    accentColor: "#10A37F",
    defaultBaseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
    supportsOAuth: true,
    oauthFlowKind: "device_code",
    subscriptionLabel: "ChatGPT Plus / Pro",
  },
  anthropic: {
    id: "anthropic",
    displayName: "Anthropic Claude",
    accentColor: "#D97757",
    defaultBaseUrl: "https://api.anthropic.com",
    requiresApiKey: true,
    supportsOAuth: true,
    oauthFlowKind: "pkce_copy_code",
    subscriptionLabel: "Claude Pro / Max",
  },
  copilot: {
    id: "copilot",
    displayName: "GitHub Copilot",
    accentColor: "#6E7681",
    defaultBaseUrl: "https://api.individual.githubcopilot.com",
    requiresApiKey: false,
    supportsOAuth: true,
    oauthOnly: true,
    oauthFlowKind: "device_code",
    subscriptionLabel: "GitHub Copilot",
  },
  gemini: {
    id: "gemini",
    displayName: "Google Gemini",
    accentColor: "#4285F4",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    requiresApiKey: true,
    supportsOAuth: false,
  },
  xai: {
    id: "xai",
    displayName: "xAI Grok",
    accentColor: "#A1A1AA",
    defaultBaseUrl: "https://api.x.ai/v1",
    requiresApiKey: true,
    supportsOAuth: true,
    oauthFlowKind: "device_code",
    subscriptionLabel: "SuperGrok / X Premium",
  },
  kimi: {
    id: "kimi",
    displayName: "Kimi Code",
    accentColor: "#0EA5E9",
    defaultBaseUrl: "https://api.kimi.com/coding/v1",
    requiresApiKey: true,
    supportsOAuth: true,
    oauthFlowKind: "device_code",
    subscriptionLabel: "Kimi Code",
  },
  openrouter: {
    id: "openrouter",
    displayName: "OpenRouter",
    accentColor: "#6366F1",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    requiresApiKey: true,
    supportsOAuth: true,
    oauthFlowKind: "pkce_redirect",
    subscriptionLabel: "OpenRouter OAuth",
  },
  custom: {
    id: "custom",
    displayName: "Custom OpenAI-Compatible",
    accentColor: "#8B5CF6",
    defaultBaseUrl: "http://127.0.0.1:8080/v1",
    requiresApiKey: false,
    supportsOAuth: false,
  },
};
/* oxlint-enable t3code/no-untranslated-copy */

export interface MobileHostProviderConfig {
  readonly id: MobileHostProviderId;
  readonly enabled: boolean;
  readonly apiKey: string;
  readonly authMode?: MobileHostAuthMode | undefined;
  readonly oauth?: MobileHostOAuthCredential | null | undefined;
  readonly baseUrl?: string | undefined;
  readonly customModel?: string | undefined;
  readonly models?: ReadonlyArray<MobileHostModelPreset> | undefined;
}

export interface MobileHostConfig {
  readonly enabled: boolean;
  readonly environmentId: EnvironmentId;
  readonly deviceName: string;
  readonly platform: MobileHostPlatform;
  readonly deviceKind: MobileHostDeviceKind;
  readonly port: number;
  readonly remoteAccessEnabled: boolean;
  readonly powerMode: MobileHostPowerMode;
  readonly showHostNotification: boolean;
  readonly customInstructions: string;
  readonly sharedMemory: ReadonlyArray<MobileHostMemoryEntry>;
  readonly phoneAutomationEnabled: boolean;
  readonly approvalMode: MobileHostApprovalMode;
  readonly pairingCode: string;
  readonly loopbackToken: string;
  readonly accessToken: string;
  readonly providers: Record<MobileHostProviderId, MobileHostProviderConfig>;
}

export type MobileHostRuntimeStatus = "stopped" | "starting" | "running" | "error";

export interface MobileHostRuntimeSnapshot {
  readonly status: MobileHostRuntimeStatus;
  readonly environmentId: EnvironmentId;
  readonly deviceName: string;
  readonly activeThreadCount: number;
  readonly totalThreadCount: number;
  readonly connectedClientCount: number;
  readonly serverRunning: boolean;
  readonly port: number;
  readonly lanUrls: ReadonlyArray<string>;
  readonly tailscaleUrls: ReadonlyArray<string>;
  readonly pairingUrl: string | null;
  readonly accessibilityEnabled: boolean;
  readonly phoneAutomationEnabled: boolean;
  readonly lastError: string | null;
}

// Structural types matching Slice 2's apps/mobile/src/native/mobileHost.ts exports.

export interface MobileHostHttpRequestEvent {
  readonly requestId: string;
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly bodyBase64?: string | undefined;
  readonly remoteAddress?: string | undefined;
}

export interface MobileHostWsOpenEvent {
  readonly clientId: string;
  readonly path: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface MobileHostWsMessageEvent {
  readonly clientId: string;
  readonly text: string;
}

export interface MobileHostWsCloseEvent {
  readonly clientId: string;
  readonly code: number;
  readonly reason: string;
}

export interface MobileHostNetworkInfo {
  readonly lanAddresses: ReadonlyArray<string>;
  readonly tailscaleAddresses: ReadonlyArray<string>;
  readonly port: number;
}

export interface MobileHostServerStatus {
  readonly running: boolean;
  readonly port: number;
  readonly clientCount: number;
  readonly foregroundServiceActive?: boolean | undefined;
}

export interface MobileHostAccessibilityNode {
  readonly nodeId: string;
  readonly className?: string | undefined;
  readonly text?: string | undefined;
  readonly contentDescription?: string | undefined;
  readonly resourceId?: string | undefined;
  readonly bounds?:
    | {
        readonly left: number;
        readonly top: number;
        readonly right: number;
        readonly bottom: number;
      }
    | undefined;
  readonly clickable?: boolean | undefined;
  readonly editable?: boolean | undefined;
  readonly scrollable?: boolean | undefined;
  readonly focused?: boolean | undefined;
  readonly checked?: boolean | undefined;
  readonly enabled?: boolean | undefined;
  readonly children?: ReadonlyArray<MobileHostAccessibilityNode> | undefined;
}

export interface MobileHostScreenTreeResult {
  readonly ok: boolean;
  readonly packageName?: string | undefined;
  readonly activityName?: string | undefined;
  readonly screenWidth?: number | undefined;
  readonly screenHeight?: number | undefined;
  readonly nodeCount?: number | undefined;
  readonly nodes?: ReadonlyArray<MobileHostAccessibilityNode> | undefined;
  readonly truncated?: boolean | undefined;
  readonly root?: MobileHostAccessibilityNode | null | undefined;
  readonly error?: string | undefined;
}

export interface MobileHostScreenshotResult {
  readonly ok: boolean;
  readonly base64?: string | undefined;
  readonly mimeType?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly error?: string | undefined;
}

export interface MobileHostActionResult {
  readonly ok: boolean;
  readonly message?: string | undefined;
  readonly detail?: string | undefined;
  readonly error?: string | undefined;
}

export interface MobileHostAppInfo {
  readonly packageName: string;
  readonly label: string;
  readonly isSystem?: boolean | undefined;
}

export interface MobileHostDeviceState {
  readonly ok: boolean;
  readonly platform?: string | undefined;
  readonly model?: string | undefined;
  readonly manufacturer?: string | undefined;
  readonly osVersion?: string | undefined;
  readonly batteryLevel?: number | undefined;
  readonly isCharging?: boolean | undefined;
  readonly screenWidth?: number | undefined;
  readonly screenHeight?: number | undefined;
  readonly foregroundPackage?: string | undefined;
  readonly accessibilityEnabled?: boolean | undefined;
  readonly error?: string | undefined;
}

export type PhoneGlobalActionName = "back" | "home" | "recents" | "notifications" | "quickSettings";

export interface PhoneAutomationBackend {
  readonly isPhoneAccessibilityEnabled: () => Promise<boolean>;
  readonly getPhoneDeviceState: () => Promise<MobileHostDeviceState>;
  readonly getPhoneScreenTree: (options?: {
    readonly maxNodes?: number | undefined;
    readonly maxDepth?: number | undefined;
  }) => Promise<MobileHostScreenTreeResult>;
  readonly takePhoneScreenshot: (options?: {
    readonly maxWidth?: number | undefined;
    readonly quality?: number | undefined;
  }) => Promise<MobileHostScreenshotResult>;
  readonly performPhoneTap: (x: number, y: number) => Promise<MobileHostActionResult>;
  readonly performPhoneLongPress: (
    x: number,
    y: number,
    durationMs?: number,
  ) => Promise<MobileHostActionResult>;
  readonly performPhoneSwipe: (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs?: number,
  ) => Promise<MobileHostActionResult>;
  readonly performPhoneClickNode: (options: {
    readonly nodeId?: string | undefined;
    readonly text?: string | undefined;
    readonly resourceId?: string | undefined;
  }) => Promise<MobileHostActionResult>;
  readonly performPhoneSetText: (options: {
    readonly text: string;
    readonly nodeId?: string | undefined;
    readonly clearFirst?: boolean | undefined;
  }) => Promise<MobileHostActionResult>;
  readonly performPhoneGlobalAction: (
    action: PhoneGlobalActionName,
  ) => Promise<MobileHostActionResult>;
  readonly listPhoneApps: (options?: {
    readonly query?: string | undefined;
    readonly includeSystem?: boolean | undefined;
  }) => Promise<ReadonlyArray<MobileHostAppInfo>>;
  readonly launchPhoneApp: (app: string) => Promise<MobileHostActionResult>;
  readonly openPhoneUrl: (url: string) => Promise<MobileHostActionResult>;
}

export interface NativeMobileHostSubscription {
  readonly remove: () => void;
}

export interface NativeMobileHostBridge extends Partial<PhoneAutomationBackend> {
  readonly isNativeMobileHostAvailable: () => boolean;
  readonly startNativeMobileHostServer: (
    port: number,
    useForegroundService?: boolean,
  ) => Promise<MobileHostServerStatus>;
  readonly setNativeMobileHostForegroundService?:
    | ((active: boolean) => Promise<boolean>)
    | undefined;
  readonly openNativeMobileHostNotificationSettings?: (() => Promise<boolean>) | undefined;
  readonly stopNativeMobileHostServer: () => Promise<void>;
  readonly getNativeMobileHostServerStatus: () => Promise<MobileHostServerStatus>;
  readonly respondNativeMobileHostHttp: (
    requestId: string,
    status: number,
    headers: Readonly<Record<string, string>>,
    body: string,
    isBase64?: boolean,
  ) => Promise<void> | void;
  readonly sendNativeMobileHostWsMessage: (clientId: string, text: string) => Promise<void> | void;
  readonly closeNativeMobileHostWsClient: (
    clientId: string,
    code?: number,
    reason?: string,
  ) => Promise<void> | void;
  readonly subscribeNativeMobileHostHttpRequest: (
    listener: (event: MobileHostHttpRequestEvent) => void,
  ) => NativeMobileHostSubscription;
  readonly subscribeNativeMobileHostWsOpen: (
    listener: (event: MobileHostWsOpenEvent) => void,
  ) => NativeMobileHostSubscription;
  readonly subscribeNativeMobileHostWsMessage: (
    listener: (event: MobileHostWsMessageEvent) => void,
  ) => NativeMobileHostSubscription;
  readonly subscribeNativeMobileHostWsClose: (
    listener: (event: MobileHostWsCloseEvent) => void,
  ) => NativeMobileHostSubscription;
  readonly getNativeMobileHostNetworkInfo: () => Promise<MobileHostNetworkInfo>;
}

export interface MobileHostHttpRequest {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly bodyBase64?: string | undefined;
  readonly remoteAddress?: string | undefined;
  readonly isLoopback?: boolean | undefined;
}

export interface MobileHostHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly isBase64?: boolean | undefined;
}

export interface MobileHostWsClientMeta {
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly isLoopback?: boolean | undefined;
  readonly send: (text: string) => void;
  readonly close: (code?: number, reason?: string) => void;
}

export function mobileHostProviderInstanceId(provider: MobileHostProviderId): ProviderInstanceId {
  return ProviderInstanceId.make(`mobile_${provider}`);
}

export function parseMobileHostProviderInstanceId(instanceId: string): MobileHostProviderId | null {
  const normalized = instanceId.startsWith("mobile_")
    ? instanceId.slice("mobile_".length)
    : instanceId;
  return (MOBILE_HOST_PROVIDER_IDS as ReadonlyArray<string>).includes(normalized)
    ? (normalized as MobileHostProviderId)
    : null;
}

export function hasMobileHostOAuthCredential(config: MobileHostProviderConfig): boolean {
  const oauth = config.oauth;
  if (!oauth) return false;
  return oauth.accessToken.trim().length > 0 || oauth.refreshToken.trim().length > 0;
}

export function getMobileHostEffectiveAuthMode(
  config: MobileHostProviderConfig,
): MobileHostAuthMode {
  const meta = MOBILE_HOST_PROVIDER_META[config.id];
  if (meta.oauthOnly) return "oauth";
  if (!meta.supportsOAuth) return "apiKey";
  if (config.authMode === "oauth") return "oauth";
  if (config.authMode === "apiKey") return "apiKey";
  return hasMobileHostOAuthCredential(config) ? "oauth" : "apiKey";
}

export function isMobileHostProviderConfigured(config: MobileHostProviderConfig): boolean {
  if (!config.enabled) return false;
  if (config.id === "custom") {
    return (config.baseUrl ?? "").trim().length > 0;
  }
  if (getMobileHostEffectiveAuthMode(config) === "oauth") {
    return hasMobileHostOAuthCredential(config);
  }
  return config.apiKey.trim().length > 0;
}

export function resolveMobileHostProviderModels(
  config: MobileHostProviderConfig,
): ReadonlyArray<MobileHostModelPreset> {
  if (config.models !== undefined && config.models.length > 0) {
    return config.models;
  }
  const trimmedCustom = config.customModel?.trim();
  if (config.id === "custom") {
    if (trimmedCustom) {
      return [
        {
          slug: trimmedCustom,
          name: trimmedCustom,
          shortName: trimmedCustom,
          isDefault: true,
          supportsVision: true,
        },
      ];
    }
    return MOBILE_HOST_MODEL_PRESETS.custom;
  }
  const authMode = getMobileHostEffectiveAuthMode(config);
  const discovered = authMode === "oauth" ? config.oauth?.discoveredModels : undefined;
  const presets =
    discovered !== undefined && discovered.length > 0
      ? discovered
      : authMode === "oauth" && MOBILE_HOST_SUBSCRIPTION_MODEL_PRESETS[config.id]
        ? MOBILE_HOST_SUBSCRIPTION_MODEL_PRESETS[config.id]!
        : MOBILE_HOST_MODEL_PRESETS[config.id];
  if (!trimmedCustom) {
    return presets;
  }
  const matchesPreset = presets.some((preset) => preset.slug === trimmedCustom);
  if (matchesPreset) {
    return presets.map((preset) => ({
      ...preset,
      isDefault: preset.slug === trimmedCustom,
    }));
  }
  return [
    {
      slug: trimmedCustom,
      name: trimmedCustom,
      shortName: trimmedCustom,
      isDefault: true,
      supportsVision: true,
    },
    ...presets.map((preset) => ({
      ...preset,
      isDefault: false,
    })),
  ];
}

export function getMobileHostSelectedModelSlug(config: MobileHostProviderConfig): string {
  const models = resolveMobileHostProviderModels(config);
  return (models.find((model) => model.isDefault) ?? models[0])?.slug ?? "";
}

export function fillRandomBytes(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
    return bytes;
  }
  const expoCrypto = (
    globalThis as {
      readonly expo?: {
        readonly modules?: {
          readonly ExpoCrypto?: {
            readonly getRandomValues?: (typedArray: Uint8Array) => unknown;
          };
        };
      };
    }
  ).expo?.modules?.ExpoCrypto;
  if (typeof expoCrypto?.getRandomValues === "function") {
    expoCrypto.getRandomValues(bytes);
    return bytes;
  }
  const getBuiltinModule = (
    globalThis as {
      readonly process?: {
        readonly getBuiltinModule?: (id: string) => unknown;
      };
    }
  ).process?.getBuiltinModule;
  if (typeof getBuiltinModule === "function") {
    const nodeCrypto = getBuiltinModule("node:crypto") as
      | { readonly randomFillSync?: (buf: Uint8Array) => Uint8Array }
      | undefined;
    if (typeof nodeCrypto?.randomFillSync === "function") {
      nodeCrypto.randomFillSync(bytes);
      return bytes;
    }
  }
  throw new Error(
    "Cryptographically secure random number generator (crypto.getRandomValues) is unavailable.",
  );
}

export function generateMobileHostUuid(): string {
  const bytes = fillRandomBytes(new Uint8Array(new ArrayBuffer(16)));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function generateMobileHostPairingCode(): string {
  const bytes = fillRandomBytes(new Uint8Array(new ArrayBuffer(12)));
  let chars = "";
  for (let index = 0; index < bytes.length; index += 1) {
    chars += PAIRING_CODE_ALPHABET[bytes[index]! % PAIRING_CODE_ALPHABET.length]!;
  }
  return `GC-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function generateMobileHostSecretToken(byteLength = 32): string {
  const bytes = fillRandomBytes(new Uint8Array(new ArrayBuffer(byteLength)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function buildMobileHostPairingUrl(httpOrigin: string, pairingCode: string): string {
  const trimmed = httpOrigin.replace(/\/+$/, "");
  return `${trimmed}#token=${encodeURIComponent(pairingCode)}`;
}

export interface CreateDefaultMobileHostConfigOptions {
  readonly environmentId?: EnvironmentId | undefined;
  readonly deviceName?: string | undefined;
  readonly platform?: MobileHostPlatform | undefined;
  readonly deviceKind?: MobileHostDeviceKind | undefined;
  readonly port?: number | undefined;
  readonly enabled?: boolean | undefined;
  readonly remoteAccessEnabled?: boolean | undefined;
  readonly powerMode?: MobileHostPowerMode | undefined;
  readonly showHostNotification?: boolean | undefined;
  readonly customInstructions?: string | undefined;
  readonly sharedMemory?: ReadonlyArray<MobileHostMemoryEntry> | undefined;
  readonly phoneAutomationEnabled?: boolean | undefined;
  readonly approvalMode?: MobileHostApprovalMode | undefined;
  readonly pairingCode?: string | undefined;
  readonly loopbackToken?: string | undefined;
  readonly accessToken?: string | undefined;
  readonly providers?: Partial<Record<MobileHostProviderId, Partial<MobileHostProviderConfig>>>;
}

export function createDefaultMobileHostConfig(
  options: CreateDefaultMobileHostConfigOptions = {},
): MobileHostConfig {
  const platform = options.platform ?? "android";
  const deviceKind = options.deviceKind ?? "phone";
  const defaultName =
    platform === "ios"
      ? deviceKind === "tablet"
        ? "This iPad"
        : "This iPhone"
      : deviceKind === "tablet"
        ? "This Android Tablet"
        : "This Android Phone";

  const providers: Record<MobileHostProviderId, MobileHostProviderConfig> = {
    openai: {
      id: "openai",
      enabled: false,
      apiKey: "",
      baseUrl: MOBILE_HOST_PROVIDER_META.openai.defaultBaseUrl,
      ...options.providers?.openai,
    },
    anthropic: {
      id: "anthropic",
      enabled: false,
      apiKey: "",
      baseUrl: MOBILE_HOST_PROVIDER_META.anthropic.defaultBaseUrl,
      ...options.providers?.anthropic,
    },
    copilot: {
      id: "copilot",
      enabled: false,
      apiKey: "",
      authMode: "oauth",
      baseUrl: MOBILE_HOST_PROVIDER_META.copilot.defaultBaseUrl,
      ...options.providers?.copilot,
    },
    gemini: {
      id: "gemini",
      enabled: false,
      apiKey: "",
      baseUrl: MOBILE_HOST_PROVIDER_META.gemini.defaultBaseUrl,
      ...options.providers?.gemini,
    },
    xai: {
      id: "xai",
      enabled: false,
      apiKey: "",
      baseUrl: MOBILE_HOST_PROVIDER_META.xai.defaultBaseUrl,
      ...options.providers?.xai,
    },
    kimi: {
      id: "kimi",
      enabled: false,
      apiKey: "",
      baseUrl: MOBILE_HOST_PROVIDER_META.kimi.defaultBaseUrl,
      ...options.providers?.kimi,
    },
    openrouter: {
      id: "openrouter",
      enabled: false,
      apiKey: "",
      baseUrl: MOBILE_HOST_PROVIDER_META.openrouter.defaultBaseUrl,
      ...options.providers?.openrouter,
    },
    custom: {
      id: "custom",
      enabled: false,
      apiKey: "",
      baseUrl: MOBILE_HOST_PROVIDER_META.custom.defaultBaseUrl,
      customModel: "local-model",
      ...options.providers?.custom,
    },
  };

  return {
    enabled: options.enabled ?? true,
    environmentId:
      options.environmentId ?? EnvironmentId.make(`env:mobile:${generateMobileHostUuid()}`),
    deviceName: options.deviceName?.trim() || defaultName,
    platform,
    deviceKind,
    port: options.port ?? MOBILE_HOST_DEFAULT_PORT,
    remoteAccessEnabled: options.remoteAccessEnabled ?? false,
    powerMode: options.powerMode ?? "balanced",
    showHostNotification: options.showHostNotification ?? false,
    customInstructions: options.customInstructions ?? "",
    sharedMemory: options.sharedMemory ?? [],
    phoneAutomationEnabled: options.phoneAutomationEnabled ?? platform === "android",
    approvalMode: options.approvalMode ?? "smart",
    pairingCode: options.pairingCode ?? generateMobileHostPairingCode(),
    loopbackToken: options.loopbackToken ?? generateMobileHostSecretToken(24),
    accessToken: options.accessToken ?? generateMobileHostSecretToken(32),
    providers,
  };
}
