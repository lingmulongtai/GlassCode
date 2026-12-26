/* oxlint-disable t3code/no-untranslated-copy -- OAuth protocol diagnostics and provider error messages stay English per docs/internals/14_i18n.md. */
import {
  fillRandomBytes,
  type MobileHostModelPreset,
  type MobileHostOAuthCredential,
  type MobileHostProviderId,
} from "./types";

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_EXPIRY_SKEW_MS = 3 * 60 * 1000;
const MIN_POLL_INTERVAL_MS = 1000;
const DEFAULT_POLL_INTERVAL_SECONDS = 5;
const SLOW_DOWN_INCREMENT_MS = 5000;
const DEFAULT_DEVICE_TIMEOUT_SECONDS = 15 * 60;

const OPENAI_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const OPENAI_AUTH_BASE_URL = "https://auth.openai.com";
const OPENAI_DEVICE_USER_CODE_URL = `${OPENAI_AUTH_BASE_URL}/api/accounts/deviceauth/usercode`;
const OPENAI_DEVICE_TOKEN_URL = `${OPENAI_AUTH_BASE_URL}/api/accounts/deviceauth/token`;
const OPENAI_TOKEN_URL = `${OPENAI_AUTH_BASE_URL}/oauth/token`;
const OPENAI_DEVICE_VERIFICATION_URI = `${OPENAI_AUTH_BASE_URL}/codex/device`;
const OPENAI_DEVICE_REDIRECT_URI = `${OPENAI_AUTH_BASE_URL}/deviceauth/callback`;
const OPENAI_JWT_AUTH_CLAIM = "https://api.openai.com/auth";
const OPENAI_JWT_PROFILE_CLAIM = "https://api.openai.com/profile";

const ANTHROPIC_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const ANTHROPIC_AUTHORIZE_URL = "https://claude.ai/oauth/authorize";
const ANTHROPIC_TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const ANTHROPIC_COPY_CODE_REDIRECT_URI = "https://platform.claude.com/oauth/code/callback";
const ANTHROPIC_SCOPES =
  "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload";

const GITHUB_COPILOT_CLIENT_ID = "Iv1.b507a08c87ecfe98";
export const GITHUB_COPILOT_API_VERSION = "2026-06-01";
export const GITHUB_COPILOT_BASE_HEADERS: Readonly<Record<string, string>> = {
  "User-Agent": "GitHubCopilotChat/0.35.0",
  "Editor-Version": "vscode/1.107.0",
  "Editor-Plugin-Version": "copilot-chat/0.35.0",
  "Copilot-Integration-Id": "vscode-chat",
};
const COPILOT_DEFAULT_BASE_URL = "https://api.individual.githubcopilot.com";
const COPILOT_POLICY_ENABLE_CONCURRENCY = 4;
const COPILOT_PREFERRED_DEFAULTS = [
  "claude-sonnet-4.6",
  "gpt-5.4",
  "claude-sonnet-4.5",
  "gpt-4.1",
] as const;

const XAI_CLIENT_ID = "b1a00492-073a-47ea-816f-4c329264a828";
const XAI_SCOPE = "openid profile email offline_access grok-cli:access api:access";
const XAI_DEVICE_CODE_URL = "https://auth.x.ai/oauth2/device/code";
const XAI_TOKEN_URL = "https://auth.x.ai/oauth2/token";
const XAI_DEFAULT_LIFETIME_SECONDS = 3600;

const KIMI_CLIENT_ID = "17e5f671-d194-4dfb-9706-5516cb48c098";
const KIMI_DEVICE_CODE_URL = "https://auth.kimi.com/api/oauth/device_authorization";
const KIMI_TOKEN_URL = "https://auth.kimi.com/api/oauth/token";

const OPENROUTER_AUTHORIZE_URL = "https://openrouter.ai/auth";
const OPENROUTER_KEYS_URL = "https://openrouter.ai/api/v1/auth/keys";

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE64URL_DECODE_TABLE = (() => {
  const table = new Int8Array(128).fill(-1);
  for (let index = 0; index < BASE64URL_ALPHABET.length; index += 1) {
    table[BASE64URL_ALPHABET.charCodeAt(index)] = index;
  }
  // Accept standard base64 + / as well for robustness.
  table["+".charCodeAt(0)] = 62;
  table["/".charCodeAt(0)] = 63;
  return table;
})();

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

export type MobileHostDeviceOAuthProviderId = "openai" | "copilot" | "xai" | "kimi";

export interface MobileHostOAuthRequestOptions {
  readonly fetchFn?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly now?: (() => number) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly sleepFn?: ((ms: number, signal?: AbortSignal) => Promise<void>) | undefined;
}

export interface MobileHostDeviceAuthStart {
  readonly providerId: MobileHostDeviceOAuthProviderId;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly verificationUriComplete?: string | undefined;
  readonly deviceCode: string;
  readonly intervalSeconds: number;
  readonly expiresInSeconds: number;
  readonly enterpriseDomain?: string | undefined;
}

export interface AnthropicPkceAuthSession {
  readonly providerId: "anthropic";
  readonly verifier: string;
  readonly state: string;
  readonly authorizeUrl: string;
  readonly redirectUri: string;
}

export interface OpenRouterPkceAuthSession {
  readonly providerId: "openrouter";
  readonly verifier: string;
  readonly authorizeUrl: string;
  readonly callbackUrl: string;
}

export interface ParsedOAuthCodeAndState {
  readonly code?: string | undefined;
  readonly state?: string | undefined;
  readonly error?: string | undefined;
}

export interface MobileHostOAuthRefresher {
  readonly refresh: (
    providerId: MobileHostProviderId,
    credential: MobileHostOAuthCredential,
    options?: MobileHostOAuthRequestOptions & {
      readonly onRefreshed?:
        | ((next: MobileHostOAuthCredential) => Promise<void> | void)
        | undefined;
    },
  ) => Promise<MobileHostOAuthCredential>;
  readonly isInFlight: (providerId: MobileHostProviderId) => boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

// Pure-JS RFC 6234 SHA-256: Hermes lacks crypto.subtle.digest.
export function sha256Bytes(input: Uint8Array | string): Uint8Array {
  const data = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const byteLength = data.length;
  const bitLength = byteLength * 8;
  const paddedLength = Math.ceil((byteLength + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[byteLength] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLength / 0x1_0000_0000);
  const lowBits = bitLength >>> 0;
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, lowBits, false);

  let h0 = SHA256_H0[0]!;
  let h1 = SHA256_H0[1]!;
  let h2 = SHA256_H0[2]!;
  let h3 = SHA256_H0[3]!;
  let h4 = SHA256_H0[4]!;
  let h5 = SHA256_H0[5]!;
  let h6 = SHA256_H0[6]!;
  let h7 = SHA256_H0[7]!;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      w[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 64; index += 1) {
      const s0 = rotr(w[index - 15]!, 7) ^ rotr(w[index - 15]!, 18) ^ (w[index - 15]! >>> 3);
      const s1 = rotr(w[index - 2]!, 17) ^ rotr(w[index - 2]!, 19) ^ (w[index - 2]! >>> 10);
      w[index] = (w[index - 16]! + s0 + w[index - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let index = 0; index < 64; index += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[index]! + w[index]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let out = "";
  const length = bytes.length;
  let index = 0;

  while (index + 2 < length) {
    const chunk = (bytes[index]! << 16) | (bytes[index + 1]! << 8) | bytes[index + 2]!;
    out +=
      BASE64URL_ALPHABET[(chunk >>> 18) & 0x3f]! +
      BASE64URL_ALPHABET[(chunk >>> 12) & 0x3f]! +
      BASE64URL_ALPHABET[(chunk >>> 6) & 0x3f]! +
      BASE64URL_ALPHABET[chunk & 0x3f]!;
    index += 3;
  }

  const remaining = length - index;
  if (remaining === 1) {
    const chunk = bytes[index]!;
    out += BASE64URL_ALPHABET[(chunk >>> 2) & 0x3f]! + BASE64URL_ALPHABET[(chunk & 0x03) << 4]!;
  } else if (remaining === 2) {
    const chunk = (bytes[index]! << 8) | bytes[index + 1]!;
    out +=
      BASE64URL_ALPHABET[(chunk >>> 10) & 0x3f]! +
      BASE64URL_ALPHABET[(chunk >>> 4) & 0x3f]! +
      BASE64URL_ALPHABET[(chunk & 0x0f) << 2]!;
  }

  return out;
}

export function decodeBase64UrlBytes(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, "").replace(/=+$/, "");
  if (cleaned.length % 4 === 1) {
    throw new Error("Invalid base64url length");
  }
  const outputLength = Math.floor((cleaned.length * 3) / 4);
  const out = new Uint8Array(outputLength);
  let outIndex = 0;

  for (let index = 0; index < cleaned.length; index += 4) {
    const c0 = cleaned.charCodeAt(index);
    const c1 = cleaned.charCodeAt(index + 1);
    const c2 = index + 2 < cleaned.length ? cleaned.charCodeAt(index + 2) : -1;
    const c3 = index + 3 < cleaned.length ? cleaned.charCodeAt(index + 3) : -1;

    const v0 = c0 < 128 ? BASE64URL_DECODE_TABLE[c0]! : -1;
    const v1 = c1 < 128 ? BASE64URL_DECODE_TABLE[c1]! : -1;
    const v2 = c2 === -1 ? 0 : c2 < 128 ? BASE64URL_DECODE_TABLE[c2]! : -1;
    const v3 = c3 === -1 ? 0 : c3 < 128 ? BASE64URL_DECODE_TABLE[c3]! : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new Error("Invalid base64url character");
    }

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out[outIndex] = (triple >>> 16) & 0xff;
    outIndex += 1;
    if (c2 !== -1 && outIndex < outputLength) {
      out[outIndex] = (triple >>> 8) & 0xff;
      outIndex += 1;
    }
    if (c3 !== -1 && outIndex < outputLength) {
      out[outIndex] = triple & 0xff;
      outIndex += 1;
    }
  }

  return out;
}

export function decodeBase64UrlToString(input: string): string {
  return new TextDecoder("utf-8").decode(decodeBase64UrlBytes(input));
}

export function generateMobilePkce(): {
  readonly verifier: string;
  readonly challenge: string;
} {
  const verifierBytes = fillRandomBytes(new Uint8Array(new ArrayBuffer(32)));
  const verifier = encodeBase64Url(verifierBytes);
  const challenge = encodeBase64Url(sha256Bytes(verifier));
  return { verifier, challenge };
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3 || !parts[1]) return null;
    const parsed: unknown = JSON.parse(decodeBase64UrlToString(parts[1]));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isMobileHostOAuthExpired(
  credential: MobileHostOAuthCredential,
  nowMs = Date.now(),
  skewMs = DEFAULT_EXPIRY_SKEW_MS,
): boolean {
  if (credential.accessToken.trim().length === 0) return true;
  if (!Number.isFinite(credential.expiresAt)) return false;
  return nowMs + skewMs >= credential.expiresAt;
}

export function parseOAuthCodeAndState(rawInput: string): ParsedOAuthCodeAndState {
  const value = rawInput.trim();
  if (!value) return {};

  try {
    const url = new URL(value);
    const hashParams =
      url.hash.length > 1 && url.hash.includes("=")
        ? new URLSearchParams(url.hash.slice(1))
        : undefined;
    const code = url.searchParams.get("code") ?? hashParams?.get("code") ?? undefined;
    const state = url.searchParams.get("state") ?? hashParams?.get("state") ?? undefined;
    const errorCode = url.searchParams.get("error") ?? hashParams?.get("error") ?? undefined;
    const errorDesc =
      url.searchParams.get("error_description") ??
      hashParams?.get("error_description") ??
      undefined;
    const error = errorCode ? (errorDesc ? `${errorCode}: ${errorDesc}` : errorCode) : undefined;
    if (code !== undefined || state !== undefined || error !== undefined) {
      return {
        ...(code !== undefined ? { code } : {}),
        ...(state !== undefined ? { state } : {}),
        ...(error !== undefined ? { error } : {}),
      };
    }
    if (url.protocol === "http:" || url.protocol === "https:") {
      return {};
    }
  } catch {
    // Not a full URL; fall through to fragment/query/raw-code parsing.
  }

  if (value.includes("code=") || value.includes("error=")) {
    const normalized = value.replace(/^[?#]+/, "");
    const params = new URLSearchParams(normalized);
    const code = params.get("code") ?? undefined;
    const state = params.get("state") ?? undefined;
    const errorCode = params.get("error") ?? undefined;
    const errorDesc = params.get("error_description") ?? undefined;
    const error = errorCode ? (errorDesc ? `${errorCode}: ${errorDesc}` : errorCode) : undefined;
    return {
      ...(code !== undefined ? { code } : {}),
      ...(state !== undefined ? { state } : {}),
      ...(error !== undefined ? { error } : {}),
    };
  }

  if (value.includes("#")) {
    const hashIndex = value.indexOf("#");
    const code = value.slice(0, hashIndex).trim();
    const state = value.slice(hashIndex + 1).trim();
    return {
      ...(code.length > 0 ? { code } : {}),
      ...(state.length > 0 ? { state } : {}),
    };
  }

  return { code: value };
}

function validateTrustedHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim().length === 0) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

export function normalizeGitHubEnterpriseDomain(input?: string): string | undefined {
  const trimmed = input?.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = trimmed.includes("://") ? new URL(trimmed) : new URL(`https://${trimmed}`);
  } catch {
    throw new Error("Invalid GitHub Enterprise URL/domain");
  }
  const hostname = parsed.hostname.trim().toLowerCase();
  if (!hostname || hostname.includes(" ")) {
    throw new Error("Invalid GitHub Enterprise URL/domain");
  }
  return hostname;
}

export function getGitHubCopilotBaseUrl(token?: string, enterpriseDomain?: string): string {
  if (token) {
    const match = /proxy-ep=([^;]+)/.exec(token);
    const proxyHost = match?.[1]?.trim();
    if (proxyHost) {
      const apiHost = proxyHost.replace(/^proxy\./i, "api.");
      return `https://${apiHost}`;
    }
  }
  if (enterpriseDomain) {
    return `https://copilot-api.${enterpriseDomain}`;
  }
  return COPILOT_DEFAULT_BASE_URL;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Login cancelled"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("Login cancelled"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

// Hermes lacks AbortSignal.any and AbortSignal.timeout, so combine timeout + parent signal manually.
async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  options?: MobileHostOAuthRequestOptions,
): Promise<Response> {
  const parentSignal = options?.signal;
  if (parentSignal?.aborted) {
    throw new Error("Login cancelled");
  }
  const timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort();
  };
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : undefined;

  try {
    return await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (parentSignal?.aborted) {
      throw new Error("Login cancelled", { cause: error });
    }
    if (timedOut) {
      throw new Error(`OAuth request timed out after ${timeoutMs}ms`, { cause: error });
    }
    throw error;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    parentSignal?.removeEventListener("abort", onParentAbort);
  }
}

async function readJsonObject(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await response.json();
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function formEncode(fields: Readonly<Record<string, string>>): string {
  return new URLSearchParams(fields).toString();
}

function extractOpenAiClaims(
  accessToken: string,
  idToken?: string,
): { readonly accountId?: string | undefined; readonly email?: string | undefined } {
  const accessPayload = decodeJwtPayload(accessToken);
  const idPayload = idToken ? decodeJwtPayload(idToken) : null;

  const authClaim = accessPayload ? accessPayload[OPENAI_JWT_AUTH_CLAIM] : undefined;
  const accountId =
    isRecord(authClaim) &&
    typeof authClaim.chatgpt_account_id === "string" &&
    authClaim.chatgpt_account_id.trim().length > 0
      ? authClaim.chatgpt_account_id.trim()
      : undefined;

  const idProfile = idPayload ? idPayload[OPENAI_JWT_PROFILE_CLAIM] : undefined;
  const accessProfile = accessPayload ? accessPayload[OPENAI_JWT_PROFILE_CLAIM] : undefined;
  const emailCandidates = [
    idPayload?.email,
    isRecord(idProfile) ? idProfile.email : undefined,
    accessPayload?.email,
    isRecord(accessProfile) ? accessProfile.email : undefined,
  ];
  const email = emailCandidates.find(
    (candidate): candidate is string =>
      typeof candidate === "string" && candidate.trim().length > 0,
  );

  return {
    ...(accountId !== undefined ? { accountId } : {}),
    ...(email !== undefined ? { email: email.trim() } : {}),
  };
}

async function parseOpenAiTokenResponse(
  response: Response,
  operation: "exchange" | "refresh",
  now: () => number,
  fallback?: MobileHostOAuthCredential,
): Promise<MobileHostOAuthCredential> {
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `OpenAI Codex token ${operation} failed (${response.status}): ${text || response.statusText}`,
    );
  }
  const json = await readJsonObject(response);
  const accessToken = typeof json?.access_token === "string" ? json.access_token : "";
  const refreshToken =
    typeof json?.refresh_token === "string" && json.refresh_token.length > 0
      ? json.refresh_token
      : (fallback?.refreshToken ?? "");
  const expiresIn = typeof json?.expires_in === "number" ? json.expires_in : Number.NaN;
  const idToken = typeof json?.id_token === "string" ? json.id_token : undefined;

  if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error(`OpenAI Codex token ${operation} response missing required fields`);
  }

  const claims = extractOpenAiClaims(accessToken, idToken);
  const accountId = claims.accountId ?? fallback?.accountId;
  if (!accountId) {
    throw new Error("Failed to extract chatgpt_account_id from OpenAI OAuth token");
  }
  const email = claims.email ?? fallback?.email;
  const obtainedAt = now();
  return {
    accessToken,
    refreshToken,
    expiresAt: obtainedAt + expiresIn * 1000,
    accountId,
    ...(email !== undefined ? { email } : {}),
    accountLabel: email ?? fallback?.accountLabel ?? accountId,
    obtainedAt,
  };
}

function getCopilotUrls(domain: string) {
  return {
    deviceCodeUrl: `https://${domain}/login/device/code`,
    accessTokenUrl: `https://${domain}/login/oauth/access_token`,
    copilotTokenUrl: `https://api.${domain}/copilot_internal/v2/token`,
  };
}

export interface GitHubCopilotModelsCatalog {
  readonly models: ReadonlyArray<MobileHostModelPreset>;
  readonly unconfiguredModelIds: ReadonlyArray<string>;
}

function normalizeCopilotSupportedEndpoints(raw: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const endpoints: Array<string> = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const normalized = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      endpoints.push(normalized);
    }
  }
  return endpoints.length > 0 ? endpoints : undefined;
}

export function parseGitHubCopilotModelsCatalog(
  raw: unknown,
  allowPolicyFallback = false,
): GitHubCopilotModelsCatalog {
  if (!isRecord(raw) || !Array.isArray(raw.data)) {
    throw new Error("Invalid GitHub Copilot models response");
  }

  const candidates: Array<{
    readonly id: string;
    readonly name: string;
    readonly pickerEnabled: boolean;
    readonly policyState: string | undefined;
    readonly supportsVision: boolean | undefined;
    readonly supportedEndpoints: ReadonlyArray<string> | undefined;
  }> = [];

  for (const rawItem of raw.data) {
    if (!isRecord(rawItem) || typeof rawItem.id !== "string" || !rawItem.id.trim()) continue;
    const id = rawItem.id.trim();
    const capabilities = isRecord(rawItem.capabilities) ? rawItem.capabilities : undefined;
    const type = typeof capabilities?.type === "string" ? capabilities.type : undefined;
    if (type === "embeddings" || type === "decisions") continue;
    const supports = isRecord(capabilities?.supports) ? capabilities.supports : undefined;
    if (supports?.tool_calls === false) continue;

    const policy = isRecord(rawItem.policy) ? rawItem.policy : undefined;
    const policyState =
      typeof policy?.state === "string" ? policy.state.trim().toLowerCase() : undefined;
    const name =
      typeof rawItem.name === "string" && rawItem.name.trim().length > 0 ? rawItem.name.trim() : id;
    const supportsVision = typeof supports?.vision === "boolean" ? supports.vision : undefined;
    const supportedEndpoints = normalizeCopilotSupportedEndpoints(
      rawItem.supported_endpoints ?? capabilities?.supported_endpoints,
    );

    candidates.push({
      id,
      name,
      pickerEnabled: rawItem.model_picker_enabled === true,
      policyState,
      supportsVision,
      supportedEndpoints,
    });
  }

  const pickerModels = candidates.filter(
    (item) => item.pickerEnabled && item.policyState !== "disabled",
  );
  const selected =
    pickerModels.length > 0 || !allowPolicyFallback
      ? pickerModels
      : candidates.filter((item) => item.policyState === "enabled");

  if (selected.length === 0) {
    return { models: [], unconfiguredModelIds: [] };
  }

  const seen = new Set<string>();
  const deduped = selected.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });

  const preferredDefaultSlug =
    COPILOT_PREFERRED_DEFAULTS.find((slug) => deduped.some((item) => item.id === slug)) ??
    deduped[0]!.id;

  const models: ReadonlyArray<MobileHostModelPreset> = deduped.map((item) => ({
    slug: item.id,
    name: item.name,
    shortName: item.name,
    isDefault: item.id === preferredDefaultSlug,
    ...(item.supportsVision !== undefined ? { supportsVision: item.supportsVision } : {}),
    ...(item.supportedEndpoints !== undefined
      ? { supportedEndpoints: item.supportedEndpoints }
      : {}),
  }));

  const unconfiguredModelIds = deduped
    .filter((item) => item.policyState === "unconfigured")
    .map((item) => item.id);

  return { models, unconfiguredModelIds };
}

export function parseGitHubCopilotModelsResponse(
  raw: unknown,
  allowPolicyFallback = false,
): ReadonlyArray<MobileHostModelPreset> {
  return parseGitHubCopilotModelsCatalog(raw, allowPolicyFallback).models;
}

async function fetchGitHubCopilotDiscoveredModels(
  copilotToken: string,
  apiBaseUrl: string,
  options?: MobileHostOAuthRequestOptions,
): Promise<GitHubCopilotModelsCatalog> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const allowPolicyFallback = apiBaseUrl === COPILOT_DEFAULT_BASE_URL;
  const response = await fetchWithTimeout(
    fetchFn,
    `${apiBaseUrl.replace(/\/+$/, "")}/models`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${copilotToken}`,
        ...GITHUB_COPILOT_BASE_HEADERS,
        "X-GitHub-Api-Version": GITHUB_COPILOT_API_VERSION,
      },
    },
    options,
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `GitHub Copilot models request failed (${response.status}): ${text || response.statusText}`,
    );
  }
  const json: unknown = await response.json();
  return parseGitHubCopilotModelsCatalog(json, allowPolicyFallback);
}

async function autoEnableGitHubCopilotModelPolicies(
  copilotToken: string,
  apiBaseUrl: string,
  modelIds: ReadonlyArray<string>,
  options?: MobileHostOAuthRequestOptions,
): Promise<void> {
  if (modelIds.length === 0) return;
  let nextIndex = 0;
  const workerCount = Math.min(COPILOT_POLICY_ENABLE_CONCURRENCY, modelIds.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < modelIds.length) {
      if (options?.signal?.aborted) {
        throw new Error("Login cancelled");
      }
      const modelId = modelIds[nextIndex]!;
      nextIndex += 1;
      await enableGitHubCopilotModelPolicy(copilotToken, modelId, apiBaseUrl, options);
    }
  });
  await Promise.all(workers);
}

async function exchangeGitHubTokenForCopilotCredential(
  githubAccessToken: string,
  enterpriseDomain: string | undefined,
  options?: MobileHostOAuthRequestOptions,
  previousModels?: ReadonlyArray<MobileHostModelPreset>,
): Promise<MobileHostOAuthCredential> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const now = options?.now ?? Date.now;
  const domain = enterpriseDomain ?? "github.com";
  const urls = getCopilotUrls(domain);

  const response = await fetchWithTimeout(
    fetchFn,
    urls.copilotTokenUrl,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${githubAccessToken}`,
        ...GITHUB_COPILOT_BASE_HEADERS,
      },
    },
    options,
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `GitHub Copilot token exchange failed (${response.status}): ${text || response.statusText}`,
    );
  }
  const json = await readJsonObject(response);
  const token = typeof json?.token === "string" ? json.token : "";
  const expiresAtSec = typeof json?.expires_at === "number" ? json.expires_at : Number.NaN;
  if (!token || !Number.isFinite(expiresAtSec) || expiresAtSec <= 0) {
    throw new Error("Invalid GitHub Copilot token response");
  }

  const apiBaseUrl = getGitHubCopilotBaseUrl(token, enterpriseDomain);
  let discoveredModels = previousModels;
  try {
    const catalog = await fetchGitHubCopilotDiscoveredModels(token, apiBaseUrl, options);
    if (catalog.models.length > 0) {
      discoveredModels = catalog.models;
    }
    if (catalog.unconfiguredModelIds.length > 0) {
      await autoEnableGitHubCopilotModelPolicies(
        token,
        apiBaseUrl,
        catalog.unconfiguredModelIds,
        options,
      );
    }
  } catch (error) {
    if (options?.signal?.aborted) {
      throw new Error("Login cancelled", { cause: error });
    }
    // Keep previous or fallback presets if live /models catalog is temporarily unavailable.
  }

  const obtainedAt = now();
  return {
    accessToken: token,
    refreshToken: githubAccessToken,
    expiresAt: expiresAtSec * 1000,
    ...(enterpriseDomain !== undefined ? { enterpriseDomain } : {}),
    apiBaseUrl,
    ...(discoveredModels !== undefined && discoveredModels.length > 0 ? { discoveredModels } : {}),
    accountLabel: enterpriseDomain ? `Copilot (${enterpriseDomain})` : "GitHub Copilot",
    obtainedAt,
  };
}

export async function enableGitHubCopilotModelPolicy(
  accessToken: string,
  modelId: string,
  apiBaseUrl: string,
  options?: MobileHostOAuthRequestOptions,
): Promise<boolean> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const url = `${apiBaseUrl.replace(/\/+$/, "")}/models/${encodeURIComponent(modelId)}/policy`;
  try {
    const response = await fetchWithTimeout(
      fetchFn,
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
          ...GITHUB_COPILOT_BASE_HEADERS,
          "openai-intent": "chat-policy",
          "x-interaction-type": "chat-policy",
        },
        body: JSON.stringify({ state: "enabled" }),
      },
      options,
    );
    return response.ok;
  } catch (error) {
    if (options?.signal?.aborted) {
      throw error;
    }
    return false;
  }
}

type DevicePollStepResult<T> =
  | { readonly status: "complete"; readonly value: T }
  | { readonly status: "pending" }
  | { readonly status: "slow_down"; readonly intervalSeconds?: number | undefined }
  | { readonly status: "failed"; readonly message: string };

async function runDevicePollLoop<T>(params: {
  readonly intervalSeconds: number;
  readonly expiresInSeconds: number;
  readonly waitBeforeFirstPoll: boolean;
  readonly now: () => number;
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly signal?: AbortSignal | undefined;
  readonly poll: () => Promise<DevicePollStepResult<T>>;
}): Promise<T> {
  const deadline = params.now() + params.expiresInSeconds * 1000;
  let intervalMs = Math.max(
    MIN_POLL_INTERVAL_MS,
    Math.floor((params.intervalSeconds || DEFAULT_POLL_INTERVAL_SECONDS) * 1000),
  );

  if (params.waitBeforeFirstPoll) {
    const remaining = deadline - params.now();
    if (remaining > 0) {
      await params.sleep(Math.min(intervalMs, remaining), params.signal);
    }
  }

  while (params.now() < deadline) {
    if (params.signal?.aborted) {
      throw new Error("Login cancelled");
    }
    const step = await params.poll();
    if (step.status === "complete") {
      return step.value;
    }
    if (step.status === "failed") {
      throw new Error(step.message);
    }
    if (step.status === "slow_down") {
      intervalMs =
        typeof step.intervalSeconds === "number" &&
        Number.isFinite(step.intervalSeconds) &&
        step.intervalSeconds > 0
          ? Math.max(MIN_POLL_INTERVAL_MS, Math.floor(step.intervalSeconds * 1000))
          : Math.max(MIN_POLL_INTERVAL_MS, intervalMs + SLOW_DOWN_INCREMENT_MS);
    }
    const remaining = deadline - params.now();
    if (remaining <= 0) {
      break;
    }
    await params.sleep(Math.min(intervalMs, remaining), params.signal);
  }

  throw new Error("Device authorization timed out");
}

export async function startMobileHostDeviceAuth(
  providerId: MobileHostDeviceOAuthProviderId,
  options?: MobileHostOAuthRequestOptions & { readonly enterpriseDomain?: string | undefined },
): Promise<MobileHostDeviceAuthStart> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;

  switch (providerId) {
    case "openai": {
      const response = await fetchWithTimeout(
        fetchFn,
        OPENAI_DEVICE_USER_CODE_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ client_id: OPENAI_CLIENT_ID }),
        },
        options,
      );
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
          `OpenAI Codex device code request failed (${response.status})${text ? `: ${text}` : ""}`,
        );
      }
      const json = await readJsonObject(response);
      const rawInterval = json?.interval;
      const intervalSeconds =
        typeof rawInterval === "string"
          ? Number(rawInterval.trim())
          : typeof rawInterval === "number"
            ? rawInterval
            : DEFAULT_POLL_INTERVAL_SECONDS;
      if (
        typeof json?.device_auth_id !== "string" ||
        !json.device_auth_id ||
        typeof json.user_code !== "string" ||
        !json.user_code ||
        !Number.isFinite(intervalSeconds) ||
        intervalSeconds < 0
      ) {
        throw new Error("Invalid OpenAI Codex device code response");
      }
      return {
        providerId: "openai",
        deviceCode: json.device_auth_id,
        userCode: json.user_code,
        verificationUri: OPENAI_DEVICE_VERIFICATION_URI,
        intervalSeconds: intervalSeconds > 0 ? intervalSeconds : DEFAULT_POLL_INTERVAL_SECONDS,
        expiresInSeconds: DEFAULT_DEVICE_TIMEOUT_SECONDS,
      };
    }

    case "copilot": {
      const enterpriseDomain = normalizeGitHubEnterpriseDomain(options?.enterpriseDomain);
      const domain = enterpriseDomain ?? "github.com";
      const urls = getCopilotUrls(domain);
      const response = await fetchWithTimeout(
        fetchFn,
        urls.deviceCodeUrl,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "GitHubCopilotChat/0.35.0",
          },
          body: formEncode({
            client_id: GITHUB_COPILOT_CLIENT_ID,
            scope: "read:user",
          }),
        },
        options,
      );
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
          `GitHub Copilot device code request failed (${response.status})${text ? `: ${text}` : ""}`,
        );
      }
      const json = await readJsonObject(response);
      const verificationUri = validateTrustedHttpsUrl(json?.verification_uri);
      if (
        typeof json?.device_code !== "string" ||
        !json.device_code ||
        typeof json.user_code !== "string" ||
        !json.user_code ||
        !verificationUri
      ) {
        throw new Error("Invalid GitHub Copilot device code response");
      }
      const intervalSeconds =
        typeof json.interval === "number" && Number.isFinite(json.interval) && json.interval > 0
          ? json.interval
          : DEFAULT_POLL_INTERVAL_SECONDS;
      const expiresInSeconds =
        typeof json.expires_in === "number" &&
        Number.isFinite(json.expires_in) &&
        json.expires_in > 0
          ? json.expires_in
          : DEFAULT_DEVICE_TIMEOUT_SECONDS;
      return {
        providerId: "copilot",
        deviceCode: json.device_code,
        userCode: json.user_code,
        verificationUri,
        intervalSeconds,
        expiresInSeconds,
        ...(enterpriseDomain !== undefined ? { enterpriseDomain } : {}),
      };
    }

    case "xai": {
      const response = await fetchWithTimeout(
        fetchFn,
        XAI_DEVICE_CODE_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formEncode({
            client_id: XAI_CLIENT_ID,
            scope: XAI_SCOPE,
            referrer: "pi",
          }),
        },
        options,
      );
      const json = await readJsonObject(response);
      if (!response.ok) {
        const detail = [json?.error, json?.error_description]
          .filter((v): v is string => typeof v === "string" && v.length > 0)
          .join(": ");
        throw new Error(
          `xAI device authorization failed (${response.status})${detail ? `: ${detail}` : ""}`,
        );
      }
      const verificationUri = validateTrustedHttpsUrl(json?.verification_uri);
      const verificationUriComplete = validateTrustedHttpsUrl(json?.verification_uri_complete);
      if (
        typeof json?.device_code !== "string" ||
        !json.device_code ||
        typeof json.user_code !== "string" ||
        !json.user_code ||
        !verificationUri
      ) {
        throw new Error("Invalid xAI device authorization response");
      }
      const intervalSeconds =
        typeof json.interval === "number" && Number.isFinite(json.interval) && json.interval > 0
          ? json.interval
          : DEFAULT_POLL_INTERVAL_SECONDS;
      const expiresInSeconds =
        typeof json.expires_in === "number" &&
        Number.isFinite(json.expires_in) &&
        json.expires_in > 0
          ? json.expires_in
          : DEFAULT_DEVICE_TIMEOUT_SECONDS;
      return {
        providerId: "xai",
        deviceCode: json.device_code,
        userCode: json.user_code,
        verificationUri,
        ...(verificationUriComplete ? { verificationUriComplete } : {}),
        intervalSeconds,
        expiresInSeconds,
      };
    }

    case "kimi": {
      const response = await fetchWithTimeout(
        fetchFn,
        KIMI_DEVICE_CODE_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formEncode({ client_id: KIMI_CLIENT_ID }),
        },
        options,
      );
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
          `Kimi Code device authorization failed (${response.status})${text ? `: ${text}` : ""}`,
        );
      }
      const json = await readJsonObject(response);
      const verificationUri = validateTrustedHttpsUrl(json?.verification_uri);
      const verificationUriComplete = validateTrustedHttpsUrl(json?.verification_uri_complete);
      if (
        typeof json?.device_code !== "string" ||
        !json.device_code ||
        typeof json.user_code !== "string" ||
        !json.user_code ||
        !verificationUri
      ) {
        throw new Error("Invalid Kimi Code device authorization response");
      }
      const intervalSeconds =
        typeof json.interval === "number" && Number.isFinite(json.interval) && json.interval > 0
          ? json.interval
          : DEFAULT_POLL_INTERVAL_SECONDS;
      const expiresInSeconds =
        typeof json.expires_in === "number" &&
        Number.isFinite(json.expires_in) &&
        json.expires_in > 0
          ? json.expires_in
          : DEFAULT_DEVICE_TIMEOUT_SECONDS;
      return {
        providerId: "kimi",
        deviceCode: json.device_code,
        userCode: json.user_code,
        verificationUri,
        ...(verificationUriComplete ? { verificationUriComplete } : {}),
        intervalSeconds,
        expiresInSeconds,
      };
    }
  }
}

export async function pollMobileHostDeviceAuth(
  session: MobileHostDeviceAuthStart,
  options?: MobileHostOAuthRequestOptions,
): Promise<MobileHostOAuthCredential> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const now = options?.now ?? Date.now;
  const sleep = options?.sleepFn ?? abortableSleep;

  switch (session.providerId) {
    case "openai": {
      const deviceAuth = await runDevicePollLoop<{
        readonly authorizationCode: string;
        readonly codeVerifier: string;
      }>({
        intervalSeconds: session.intervalSeconds,
        expiresInSeconds: session.expiresInSeconds,
        waitBeforeFirstPoll: false,
        now,
        sleep,
        signal: options?.signal,
        poll: async () => {
          const response = await fetchWithTimeout(
            fetchFn,
            OPENAI_DEVICE_TOKEN_URL,
            {
              method: "POST",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                device_auth_id: session.deviceCode,
                user_code: session.userCode,
              }),
            },
            options,
          );
          if (response.ok) {
            const json = await readJsonObject(response);
            if (
              typeof json?.authorization_code !== "string" ||
              !json.authorization_code ||
              typeof json.code_verifier !== "string" ||
              !json.code_verifier
            ) {
              return { status: "failed", message: "Invalid OpenAI Codex device token response" };
            }
            return {
              status: "complete",
              value: {
                authorizationCode: json.authorization_code,
                codeVerifier: json.code_verifier,
              },
            };
          }
          if (response.status === 403 || response.status === 404) {
            return { status: "pending" };
          }
          const text = await response.text().catch(() => "");
          let errorCode: string | undefined;
          try {
            const parsed: unknown = JSON.parse(text);
            if (isRecord(parsed)) {
              const err = parsed.error;
              if (typeof err === "string") errorCode = err;
              else if (isRecord(err) && typeof err.code === "string") errorCode = err.code;
            }
          } catch {
            // Non-JSON error body
          }
          if (
            errorCode === "deviceauth_authorization_pending" ||
            errorCode === "authorization_pending"
          ) {
            return { status: "pending" };
          }
          if (errorCode === "slow_down") {
            return { status: "slow_down" };
          }
          return {
            status: "failed",
            message: `OpenAI Codex device auth failed (${response.status})${text ? `: ${text}` : ""}`,
          };
        },
      });

      const tokenResponse = await fetchWithTimeout(
        fetchFn,
        OPENAI_TOKEN_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formEncode({
            grant_type: "authorization_code",
            client_id: OPENAI_CLIENT_ID,
            code: deviceAuth.authorizationCode,
            code_verifier: deviceAuth.codeVerifier,
            redirect_uri: OPENAI_DEVICE_REDIRECT_URI,
          }),
        },
        options,
      );
      return parseOpenAiTokenResponse(tokenResponse, "exchange", now);
    }

    case "copilot": {
      const domain = session.enterpriseDomain ?? "github.com";
      const urls = getCopilotUrls(domain);
      const githubAccessToken = await runDevicePollLoop<string>({
        intervalSeconds: session.intervalSeconds,
        expiresInSeconds: session.expiresInSeconds,
        waitBeforeFirstPoll: true,
        now,
        sleep,
        signal: options?.signal,
        poll: async () => {
          const response = await fetchWithTimeout(
            fetchFn,
            urls.accessTokenUrl,
            {
              method: "POST",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
                "User-Agent": "GitHubCopilotChat/0.35.0",
              },
              body: formEncode({
                client_id: GITHUB_COPILOT_CLIENT_ID,
                device_code: session.deviceCode,
                grant_type: "urn:ietf:params:oauth:grant-type:device_code",
              }),
            },
            options,
          );
          if (!response.ok) {
            const text = await response.text().catch(() => "");
            return {
              status: "failed",
              message: `GitHub device token request failed (${response.status})${text ? `: ${text}` : ""}`,
            };
          }
          const json = await readJsonObject(response);
          if (typeof json?.access_token === "string" && json.access_token.length > 0) {
            return { status: "complete", value: json.access_token };
          }
          const error = typeof json?.error === "string" ? json.error : undefined;
          if (error === "authorization_pending") {
            return { status: "pending" };
          }
          if (error === "slow_down") {
            return {
              status: "slow_down",
              intervalSeconds: typeof json?.interval === "number" ? json.interval : undefined,
            };
          }
          const description =
            typeof json?.error_description === "string" && json.error_description
              ? `: ${json.error_description}`
              : "";
          return {
            status: "failed",
            message: error
              ? `GitHub Copilot login failed (${error}${description})`
              : "Invalid GitHub device token response",
          };
        },
      });

      return exchangeGitHubTokenForCopilotCredential(
        githubAccessToken,
        session.enterpriseDomain,
        options,
      );
    }

    case "xai": {
      return runDevicePollLoop<MobileHostOAuthCredential>({
        intervalSeconds: session.intervalSeconds,
        expiresInSeconds: session.expiresInSeconds,
        waitBeforeFirstPoll: true,
        now,
        sleep,
        signal: options?.signal,
        poll: async () => {
          const response = await fetchWithTimeout(
            fetchFn,
            XAI_TOKEN_URL,
            {
              method: "POST",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
              },
              body: formEncode({
                grant_type: "urn:ietf:params:oauth:grant-type:device_code",
                client_id: XAI_CLIENT_ID,
                device_code: session.deviceCode,
              }),
            },
            options,
          );
          const json = await readJsonObject(response);
          if (response.ok && json) {
            const accessToken = typeof json.access_token === "string" ? json.access_token : "";
            const refreshToken = typeof json.refresh_token === "string" ? json.refresh_token : "";
            if (!accessToken || !refreshToken) {
              return { status: "failed", message: "Invalid xAI OAuth token response" };
            }
            const expiresIn =
              typeof json.expires_in === "number" &&
              Number.isFinite(json.expires_in) &&
              json.expires_in > 0
                ? json.expires_in
                : XAI_DEFAULT_LIFETIME_SECONDS;
            const jwtPayload = decodeJwtPayload(
              typeof json.id_token === "string" ? json.id_token : accessToken,
            );
            const email =
              typeof jwtPayload?.email === "string" && jwtPayload.email.trim().length > 0
                ? jwtPayload.email.trim()
                : undefined;
            const obtainedAt = now();
            return {
              status: "complete",
              value: {
                accessToken,
                refreshToken,
                expiresAt: obtainedAt + expiresIn * 1000,
                ...(email !== undefined ? { email, accountLabel: email } : {}),
                obtainedAt,
              },
            };
          }
          const error = typeof json?.error === "string" ? json.error : undefined;
          if (error === "authorization_pending") {
            return { status: "pending" };
          }
          if (error === "slow_down") {
            return {
              status: "slow_down",
              intervalSeconds: typeof json?.interval === "number" ? json.interval : undefined,
            };
          }
          if (error === "access_denied" || error === "authorization_denied") {
            return { status: "failed", message: "xAI device authorization was denied" };
          }
          if (error === "expired_token") {
            return { status: "failed", message: "xAI device code expired" };
          }
          const detail = [error, json?.error_description]
            .filter((v): v is string => typeof v === "string" && v.length > 0)
            .join(": ");
          return {
            status: "failed",
            message: `xAI OAuth polling failed (${response.status})${detail ? `: ${detail}` : ""}`,
          };
        },
      });
    }

    case "kimi": {
      return runDevicePollLoop<MobileHostOAuthCredential>({
        intervalSeconds: session.intervalSeconds,
        expiresInSeconds: session.expiresInSeconds,
        waitBeforeFirstPoll: true,
        now,
        sleep,
        signal: options?.signal,
        poll: async () => {
          const response = await fetchWithTimeout(
            fetchFn,
            KIMI_TOKEN_URL,
            {
              method: "POST",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
              },
              body: formEncode({
                client_id: KIMI_CLIENT_ID,
                device_code: session.deviceCode,
                grant_type: "urn:ietf:params:oauth:grant-type:device_code",
              }),
            },
            options,
          );
          if (response.status >= 500) {
            const text = await response.text().catch(() => "");
            return {
              status: "failed",
              message: `Kimi Code device token request failed (${response.status})${text ? `: ${text}` : ""}`,
            };
          }
          const json = await readJsonObject(response);
          if (response.ok && json && typeof json.access_token === "string" && json.access_token) {
            const refreshToken = typeof json.refresh_token === "string" ? json.refresh_token : "";
            const expiresIn = typeof json.expires_in === "number" ? json.expires_in : Number.NaN;
            if (!refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
              return { status: "failed", message: "Kimi Code token response missing fields" };
            }
            const obtainedAt = now();
            return {
              status: "complete",
              value: {
                accessToken: json.access_token,
                refreshToken,
                expiresAt: obtainedAt + expiresIn * 1000,
                accountLabel: "Kimi Code",
                obtainedAt,
              },
            };
          }
          const error = typeof json?.error === "string" ? json.error : undefined;
          if (error === "authorization_pending") {
            return { status: "pending" };
          }
          if (error === "slow_down") {
            return {
              status: "slow_down",
              intervalSeconds:
                typeof json?.interval === "number" && json.interval > 0 ? json.interval : undefined,
            };
          }
          if (error === "expired_token") {
            return { status: "failed", message: "Kimi Code device authorization expired" };
          }
          if (error === "access_denied") {
            return { status: "failed", message: "Kimi Code login was denied" };
          }
          const description =
            typeof json?.error_description === "string" && json.error_description
              ? `: ${json.error_description}`
              : "";
          return {
            status: "failed",
            message: `Kimi Code device token request failed (${response.status})${error ? `: ${error}${description}` : ""}`,
          };
        },
      });
    }
  }
}

export function startAnthropicPkceAuth(): AnthropicPkceAuthSession {
  const { verifier, challenge } = generateMobilePkce();
  const state = verifier;
  const params = new URLSearchParams({
    code: "true",
    client_id: ANTHROPIC_CLIENT_ID,
    response_type: "code",
    redirect_uri: ANTHROPIC_COPY_CODE_REDIRECT_URI,
    scope: ANTHROPIC_SCOPES,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  });
  return {
    providerId: "anthropic",
    verifier,
    state,
    authorizeUrl: `${ANTHROPIC_AUTHORIZE_URL}?${params.toString()}`,
    redirectUri: ANTHROPIC_COPY_CODE_REDIRECT_URI,
  };
}

export async function completeAnthropicPkceAuth(
  session: AnthropicPkceAuthSession,
  rawInput: string,
  options?: MobileHostOAuthRequestOptions,
): Promise<MobileHostOAuthCredential> {
  const parsed = parseOAuthCodeAndState(rawInput);
  if (parsed.error) {
    throw new Error(`Anthropic OAuth failed: ${parsed.error}`);
  }
  if (parsed.state && parsed.state !== session.state) {
    throw new Error("OAuth state mismatch");
  }
  if (!parsed.code) {
    throw new Error("Missing authorization code");
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const now = options?.now ?? Date.now;
  const response = await fetchWithTimeout(
    fetchFn,
    ANTHROPIC_TOKEN_URL,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: ANTHROPIC_CLIENT_ID,
        code: parsed.code,
        state: parsed.state ?? session.state,
        redirect_uri: session.redirectUri,
        code_verifier: session.verifier,
      }),
    },
    options,
  );

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `Anthropic OAuth token exchange failed (${response.status})${text ? `: ${text}` : ""}`,
    );
  }
  const json = await readJsonObject(response);
  const accessToken = typeof json?.access_token === "string" ? json.access_token : "";
  const refreshToken = typeof json?.refresh_token === "string" ? json.refresh_token : "";
  const expiresIn = typeof json?.expires_in === "number" ? json.expires_in : Number.NaN;
  if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw new Error("Invalid Anthropic OAuth token response");
  }
  const account = isRecord(json?.account) ? json.account : undefined;
  const email =
    typeof account?.email_address === "string" && account.email_address.trim().length > 0
      ? account.email_address.trim()
      : undefined;
  const obtainedAt = now();
  return {
    accessToken,
    refreshToken,
    expiresAt: obtainedAt + expiresIn * 1000,
    ...(email !== undefined ? { email } : {}),
    accountLabel: email ?? "Claude Pro / Max",
    obtainedAt,
  };
}

export function startOpenRouterPkceAuth(callbackUrl: string): OpenRouterPkceAuthSession {
  const trimmedCallback = callbackUrl.trim();
  if (!trimmedCallback) {
    throw new Error("OpenRouter callback URL is required");
  }
  const { verifier, challenge } = generateMobilePkce();
  const params = new URLSearchParams({
    callback_url: trimmedCallback,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  return {
    providerId: "openrouter",
    verifier,
    authorizeUrl: `${OPENROUTER_AUTHORIZE_URL}?${params.toString()}`,
    callbackUrl: trimmedCallback,
  };
}

export async function completeOpenRouterPkceAuth(
  session: OpenRouterPkceAuthSession,
  rawInput: string,
  options?: MobileHostOAuthRequestOptions,
): Promise<{ readonly apiKey: string }> {
  const parsed = parseOAuthCodeAndState(rawInput);
  if (parsed.error) {
    throw new Error(`OpenRouter OAuth failed: ${parsed.error}`);
  }
  if (!parsed.code) {
    throw new Error("Missing authorization code");
  }

  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const response = await fetchWithTimeout(
    fetchFn,
    OPENROUTER_KEYS_URL,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code: parsed.code,
        code_verifier: session.verifier,
        code_challenge_method: "S256",
      }),
    },
    options,
  );
  const json = await readJsonObject(response);
  if (!response.ok) {
    const errObj = isRecord(json?.error) ? json.error : undefined;
    const detail =
      (typeof json?.error_description === "string" && json.error_description) ||
      (typeof json?.message === "string" && json.message) ||
      (typeof json?.error === "string" && json.error) ||
      (typeof errObj?.message === "string" && errObj.message) ||
      "";
    throw new Error(
      `OpenRouter OAuth key exchange failed (${response.status})${detail ? `: ${detail}` : ""}`,
    );
  }
  if (typeof json?.key !== "string" || json.key.trim().length === 0) {
    throw new Error('OpenRouter OAuth response carries no "key"');
  }
  return { apiKey: json.key.trim() };
}

export async function refreshMobileHostOAuthCredential(
  providerId: MobileHostProviderId,
  credential: MobileHostOAuthCredential,
  options?: MobileHostOAuthRequestOptions,
): Promise<MobileHostOAuthCredential> {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const now = options?.now ?? Date.now;

  switch (providerId) {
    case "openai": {
      const response = await fetchWithTimeout(
        fetchFn,
        OPENAI_TOKEN_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formEncode({
            grant_type: "refresh_token",
            refresh_token: credential.refreshToken,
            client_id: OPENAI_CLIENT_ID,
          }),
        },
        options,
      );
      return parseOpenAiTokenResponse(response, "refresh", now, credential);
    }

    case "copilot": {
      const enterpriseDomain = normalizeGitHubEnterpriseDomain(credential.enterpriseDomain);
      return exchangeGitHubTokenForCopilotCredential(
        credential.refreshToken,
        enterpriseDomain,
        options,
        credential.discoveredModels,
      );
    }

    case "anthropic": {
      const response = await fetchWithTimeout(
        fetchFn,
        ANTHROPIC_TOKEN_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            grant_type: "refresh_token",
            client_id: ANTHROPIC_CLIENT_ID,
            refresh_token: credential.refreshToken,
          }),
        },
        options,
      );
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(
          `Anthropic token refresh failed (${response.status})${text ? `: ${text}` : ""}`,
        );
      }
      const json = await readJsonObject(response);
      const accessToken = typeof json?.access_token === "string" ? json.access_token : "";
      const refreshToken =
        typeof json?.refresh_token === "string" && json.refresh_token.length > 0
          ? json.refresh_token
          : credential.refreshToken;
      const expiresIn = typeof json?.expires_in === "number" ? json.expires_in : Number.NaN;
      if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        throw new Error("Invalid Anthropic token refresh response");
      }
      const obtainedAt = now();
      return {
        ...credential,
        accessToken,
        refreshToken,
        expiresAt: obtainedAt + expiresIn * 1000,
        obtainedAt,
      };
    }

    case "xai": {
      const response = await fetchWithTimeout(
        fetchFn,
        XAI_TOKEN_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formEncode({
            grant_type: "refresh_token",
            client_id: XAI_CLIENT_ID,
            refresh_token: credential.refreshToken,
          }),
        },
        options,
      );
      const json = await readJsonObject(response);
      if (!response.ok || !json) {
        const detail = [json?.error, json?.error_description]
          .filter((v): v is string => typeof v === "string" && v.length > 0)
          .join(": ");
        throw new Error(
          `xAI token refresh failed (${response.status})${detail ? `: ${detail}` : ""}`,
        );
      }
      const accessToken = typeof json.access_token === "string" ? json.access_token : "";
      const refreshToken =
        typeof json.refresh_token === "string" && json.refresh_token.length > 0
          ? json.refresh_token
          : credential.refreshToken;
      if (!accessToken || !refreshToken) {
        throw new Error("Invalid xAI token refresh response");
      }
      const expiresIn =
        typeof json.expires_in === "number" &&
        Number.isFinite(json.expires_in) &&
        json.expires_in > 0
          ? json.expires_in
          : XAI_DEFAULT_LIFETIME_SECONDS;
      const obtainedAt = now();
      return {
        ...credential,
        accessToken,
        refreshToken,
        expiresAt: obtainedAt + expiresIn * 1000,
        obtainedAt,
      };
    }

    case "kimi": {
      const response = await fetchWithTimeout(
        fetchFn,
        KIMI_TOKEN_URL,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: formEncode({
            client_id: KIMI_CLIENT_ID,
            grant_type: "refresh_token",
            refresh_token: credential.refreshToken,
          }),
        },
        options,
      );
      const json = await readJsonObject(response);
      if (!response.ok || !json) {
        const detail = [json?.error, json?.error_description]
          .filter((v): v is string => typeof v === "string" && v.length > 0)
          .join(": ");
        throw new Error(
          `Kimi Code token refresh failed (${response.status})${detail ? `: ${detail}` : ""}`,
        );
      }
      const accessToken = typeof json.access_token === "string" ? json.access_token : "";
      const refreshToken =
        typeof json.refresh_token === "string" && json.refresh_token.length > 0
          ? json.refresh_token
          : credential.refreshToken;
      const expiresIn = typeof json.expires_in === "number" ? json.expires_in : Number.NaN;
      if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        throw new Error("Invalid Kimi Code token refresh response");
      }
      const obtainedAt = now();
      return {
        ...credential,
        accessToken,
        refreshToken,
        expiresAt: obtainedAt + expiresIn * 1000,
        obtainedAt,
      };
    }

    case "openrouter":
      return credential;

    case "gemini":
    case "custom":
      throw new Error(`OAuth token refresh is not supported for provider "${providerId}"`);
  }
}

export function createMobileHostOAuthRefresher(): MobileHostOAuthRefresher {
  const inFlight = new Map<MobileHostProviderId, Promise<MobileHostOAuthCredential>>();

  return {
    refresh(providerId, credential, options) {
      const existing = inFlight.get(providerId);
      if (existing) {
        return existing;
      }
      const pending = (async () => {
        const next = await refreshMobileHostOAuthCredential(providerId, credential, options);
        await options?.onRefreshed?.(next);
        return next;
      })().finally(() => {
        if (inFlight.get(providerId) === pending) {
          inFlight.delete(providerId);
        }
      });
      inFlight.set(providerId, pending);
      return pending;
    },
    isInFlight(providerId) {
      return inFlight.has(providerId);
    },
  };
}
