import { describe, expect, it } from "vite-plus/test";

import {
  completeAnthropicPkceAuth,
  completeOpenRouterPkceAuth,
  createMobileHostOAuthRefresher,
  decodeBase64UrlToString,
  decodeJwtPayload,
  enableGitHubCopilotModelPolicy,
  encodeBase64Url,
  generateMobilePkce,
  getGitHubCopilotBaseUrl,
  isMobileHostOAuthExpired,
  parseGitHubCopilotModelsCatalog,
  parseGitHubCopilotModelsResponse,
  parseOAuthCodeAndState,
  pollMobileHostDeviceAuth,
  refreshMobileHostOAuthCredential,
  sha256Bytes,
  startAnthropicPkceAuth,
  startMobileHostDeviceAuth,
  startOpenRouterPkceAuth,
} from "./mobileHostOAuth";
import { MobileHostStore, createMemoryMobileHostPersistence } from "./mobileHostStore";
import {
  MOBILE_HOST_PROVIDER_IDS,
  createDefaultMobileHostConfig,
  getMobileHostEffectiveAuthMode,
  hasMobileHostOAuthCredential,
  isMobileHostProviderConfigured,
  resolveMobileHostProviderModels,
  type MobileHostOAuthCredential,
} from "./types";

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function makeFakeJwt(payload: Record<string, unknown>): string {
  const encoder = new TextEncoder();
  const header = encodeBase64Url(encoder.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const body = encodeBase64Url(encoder.encode(JSON.stringify(payload)));
  return `${header}.${body}.signature`;
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("mobileHostOAuth pure-JS crypto & helpers", () => {
  it("computes SHA-256 matching official NIST and RFC 7636 PKCE test vectors", () => {
    expect(toHex(sha256Bytes(""))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(toHex(sha256Bytes("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(toHex(sha256Bytes("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );

    // RFC 7636 Appendix B official PKCE S256 vector
    const rfcVerifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
    expect(encodeBase64Url(sha256Bytes(rfcVerifier))).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );

    const generated = generateMobilePkce();
    expect(generated.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generated.challenge).toBe(encodeBase64Url(sha256Bytes(generated.verifier)));
  });

  it("decodes base64url and non-ASCII UTF-8 JWT payloads without globalThis.Buffer", () => {
    const originalBuffer = globalThis.Buffer;
    Object.defineProperty(globalThis, "Buffer", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      const token = makeFakeJwt({
        email: "taro+日本語@example.jp",
        name: "山田 太郎 🚀",
        "https://api.openai.com/auth": {
          chatgpt_account_id: "acct_hermes_utf8",
        },
      });
      const payload = decodeJwtPayload(token);
      expect(payload).toEqual({
        email: "taro+日本語@example.jp",
        name: "山田 太郎 🚀",
        "https://api.openai.com/auth": {
          chatgpt_account_id: "acct_hermes_utf8",
        },
      });

      const encoded = encodeBase64Url(new TextEncoder().encode("こんにちは世界✓"));
      expect(decodeBase64UrlToString(encoded)).toBe("こんにちは世界✓");
      expect(decodeJwtPayload("not-a-jwt")).toBeNull();
    } finally {
      Object.defineProperty(globalThis, "Buffer", {
        value: originalBuffer,
        configurable: true,
        writable: true,
      });
    }
  });

  it("parses redirect URLs, code#state fragments, query strings, errors, and raw codes", () => {
    expect(
      parseOAuthCodeAndState("https://platform.claude.com/oauth/code/callback?code=abc&state=xyz"),
    ).toEqual({ code: "abc", state: "xyz" });
    expect(parseOAuthCodeAndState("code_123#state_456")).toEqual({
      code: "code_123",
      state: "state_456",
    });
    expect(parseOAuthCodeAndState("code=c1&state=s1")).toEqual({ code: "c1", state: "s1" });
    expect(
      parseOAuthCodeAndState(
        "glasscode://oauth/callback?error=access_denied&error_description=User%20cancelled",
      ),
    ).toEqual({ error: "access_denied: User cancelled" });
    expect(parseOAuthCodeAndState("raw_code_only")).toEqual({ code: "raw_code_only" });
    expect(parseOAuthCodeAndState("   ")).toEqual({});
  });

  it("checks token expiry with configurable skew", () => {
    const cred: MobileHostOAuthCredential = {
      accessToken: "tok",
      refreshToken: "ref",
      expiresAt: 1000 + 5 * 60_000,
      obtainedAt: 1000,
    };
    expect(isMobileHostOAuthExpired(cred, 1000 + 60_000)).toBe(false);
    expect(isMobileHostOAuthExpired(cred, 1000 + 3 * 60_000)).toBe(true);
    expect(
      isMobileHostOAuthExpired(
        { accessToken: "", refreshToken: "ref", expiresAt: Number.MAX_SAFE_INTEGER, obtainedAt: 0 },
        1000,
      ),
    ).toBe(true);
  });
});

describe("mobileHostOAuth provider flows", () => {
  it("runs OpenAI Codex device code start -> pending -> slow_down -> token exchange -> refresh", async () => {
    const jwt = makeFakeJwt({
      email: "codex-user@example.com",
      "https://api.openai.com/auth": { chatgpt_account_id: "acct_openai_001" },
    });
    const refreshedJwt = makeFakeJwt({
      email: "codex-user@example.com",
      "https://api.openai.com/auth": { chatgpt_account_id: "acct_openai_001" },
    });

    const sleepCalls: Array<number> = [];
    let devicePollAttempt = 0;
    const calls: Array<{ url: string; body: string }> = [];

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = String(init?.body ?? "");
      calls.push({ url, body });

      if (url === "https://auth.openai.com/api/accounts/deviceauth/usercode") {
        return makeJsonResponse({
          device_auth_id: "dev_auth_123",
          user_code: "ABCD-EFGH",
          interval: "2",
        });
      }
      if (url === "https://auth.openai.com/api/accounts/deviceauth/token") {
        devicePollAttempt += 1;
        if (devicePollAttempt === 1) {
          return new Response("", { status: 404 });
        }
        if (devicePollAttempt === 2) {
          return makeJsonResponse({ error: { code: "slow_down" } }, 400);
        }
        return makeJsonResponse({
          authorization_code: "oa_auth_code",
          code_verifier: "oa_verifier",
        });
      }
      if (url === "https://auth.openai.com/oauth/token") {
        const params = new URLSearchParams(body);
        if (params.get("grant_type") === "authorization_code") {
          expect(params.get("code")).toBe("oa_auth_code");
          expect(params.get("code_verifier")).toBe("oa_verifier");
          expect(params.get("redirect_uri")).toBe("https://auth.openai.com/deviceauth/callback");
          return makeJsonResponse({
            access_token: jwt,
            refresh_token: "rt_openai_1",
            expires_in: 3600,
          });
        }
        if (params.get("grant_type") === "refresh_token") {
          expect(params.get("refresh_token")).toBe("rt_openai_1");
          return makeJsonResponse({
            access_token: refreshedJwt,
            refresh_token: "rt_openai_2",
            expires_in: 7200,
          });
        }
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    let clock = 1_700_000_000_000;
    const start = await startMobileHostDeviceAuth("openai", { fetchFn });
    expect(start).toEqual({
      providerId: "openai",
      deviceCode: "dev_auth_123",
      userCode: "ABCD-EFGH",
      verificationUri: "https://auth.openai.com/codex/device",
      intervalSeconds: 2,
      expiresInSeconds: 900,
    });

    const credential = await pollMobileHostDeviceAuth(start, {
      fetchFn,
      now: () => clock,
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
        clock += ms;
      },
    });
    expect(sleepCalls).toEqual([2000, 7000]);
    expect(credential.accessToken).toBe(jwt);
    expect(credential.refreshToken).toBe("rt_openai_1");
    expect(credential.accountId).toBe("acct_openai_001");
    expect(credential.email).toBe("codex-user@example.com");
    expect(credential.accountLabel).toBe("codex-user@example.com");

    const refreshed = await refreshMobileHostOAuthCredential("openai", credential, {
      fetchFn,
      now: () => clock + 1000,
    });
    expect(refreshed.refreshToken).toBe("rt_openai_2");
    expect(refreshed.accountId).toBe("acct_openai_001");
    expect(refreshed.expiresAt).toBe(clock + 1000 + 7200 * 1000);
  });

  it("runs GitHub Copilot device flow -> JWT exchange -> proxy-ep baseUrl -> dynamic /models -> refresh & policy", async () => {
    expect(
      getGitHubCopilotBaseUrl("tid=1;exp=999;proxy-ep=proxy.business.githubcopilot.com;foo=bar"),
    ).toBe("https://api.business.githubcopilot.com");
    expect(getGitHubCopilotBaseUrl(undefined, "acme.ghe.com")).toBe(
      "https://copilot-api.acme.ghe.com",
    );

    let pollCount = 0;
    let copilotTokenCount = 0;
    const policyCalls: Array<string> = [];

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://acme.ghe.com/login/device/code") {
        return makeJsonResponse({
          device_code: "gh_dev_1",
          user_code: "1234-5678",
          verification_uri: "https://acme.ghe.com/login/device",
          interval: 2,
          expires_in: 600,
        });
      }
      if (url === "https://acme.ghe.com/login/oauth/access_token") {
        pollCount += 1;
        if (pollCount === 1) {
          return makeJsonResponse({ error: "authorization_pending" });
        }
        return makeJsonResponse({ access_token: "ghu_secret_token" });
      }
      if (url === "https://api.acme.ghe.com/copilot_internal/v2/token") {
        copilotTokenCount += 1;
        return makeJsonResponse({
          token: `tid=${copilotTokenCount};proxy-ep=proxy.enterprise.githubcopilot.com;sku=ent`,
          expires_at: 1_800_000_000 + copilotTokenCount * 1000,
        });
      }
      if (url === "https://api.enterprise.githubcopilot.com/models") {
        return makeJsonResponse({
          data: [
            {
              id: "text-embedding-3-small",
              name: "Embedding",
              model_picker_enabled: true,
              capabilities: { type: "embeddings" },
            },
            {
              id: "gpt-5.4",
              name: "GPT-5.4",
              model_picker_enabled: true,
              policy: { state: "enabled" },
              capabilities: { type: "chat", supports: { tool_calls: true, vision: true } },
            },
            {
              id: "claude-sonnet-4.6",
              name: "Claude Sonnet 4.6",
              model_picker_enabled: true,
              policy: { state: "enabled" },
              capabilities: { type: "chat", supports: { tool_calls: true, vision: true } },
            },
            {
              id: "disabled-model",
              name: "Disabled",
              model_picker_enabled: true,
              policy: { state: "disabled" },
              capabilities: { type: "chat", supports: { tool_calls: true } },
            },
          ],
        });
      }
      if (url === "https://api.enterprise.githubcopilot.com/models/claude-sonnet-4.6/policy") {
        policyCalls.push(String(init?.body ?? ""));
        return makeJsonResponse({ state: "enabled" });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    let clock = 1_700_000_000_000;
    const start = await startMobileHostDeviceAuth("copilot", {
      fetchFn,
      enterpriseDomain: "https://acme.ghe.com/",
    });
    expect(start.enterpriseDomain).toBe("acme.ghe.com");
    expect(start.verificationUri).toBe("https://acme.ghe.com/login/device");

    const credential = await pollMobileHostDeviceAuth(start, {
      fetchFn,
      now: () => clock,
      sleepFn: async (ms) => {
        clock += ms;
      },
    });
    expect(credential.refreshToken).toBe("ghu_secret_token");
    expect(credential.apiBaseUrl).toBe("https://api.enterprise.githubcopilot.com");
    expect(credential.enterpriseDomain).toBe("acme.ghe.com");
    expect(credential.discoveredModels).toEqual([
      {
        slug: "gpt-5.4",
        name: "GPT-5.4",
        shortName: "GPT-5.4",
        isDefault: false,
        supportsVision: true,
      },
      {
        slug: "claude-sonnet-4.6",
        name: "Claude Sonnet 4.6",
        shortName: "Claude Sonnet 4.6",
        isDefault: true,
        supportsVision: true,
      },
    ]);

    const refreshed = await refreshMobileHostOAuthCredential("copilot", credential, {
      fetchFn,
      now: () => clock + 500,
    });
    expect(refreshed.accessToken).toContain("tid=2;");
    expect(refreshed.refreshToken).toBe("ghu_secret_token");
    expect(refreshed.apiBaseUrl).toBe("https://api.enterprise.githubcopilot.com");

    const policyOk = await enableGitHubCopilotModelPolicy(
      refreshed.accessToken,
      "claude-sonnet-4.6",
      refreshed.apiBaseUrl!,
      { fetchFn },
    );
    expect(policyOk).toBe(true);
    expect(policyCalls).toEqual([JSON.stringify({ state: "enabled" })]);

    // Verify individual policy fallback when picker flags are all false
    const fallbackModels = parseGitHubCopilotModelsResponse(
      {
        data: [
          {
            id: "gpt-4.1",
            name: "GPT-4.1",
            model_picker_enabled: false,
            policy: { state: "enabled" },
            capabilities: { type: "chat", supports: { tool_calls: true } },
          },
        ],
      },
      true,
    );
    expect(fallbackModels.map((m) => m.slug)).toEqual(["gpt-4.1"]);
  });

  it("parses supported_endpoints and auto-enables unconfigured Copilot model policies on login (non-fatal, bounded concurrency)", async () => {
    const parsedCatalog = parseGitHubCopilotModelsCatalog({
      data: [
        {
          id: "claude-sonnet-4.6",
          name: "Claude Sonnet 4.6",
          model_picker_enabled: true,
          policy: { state: "unconfigured" },
          supported_endpoints: [
            "messages",
            "/v1/messages",
            " /chat/completions ",
            "",
            "/v1/messages",
          ],
          capabilities: { type: "chat", supports: { tool_calls: true, vision: true } },
        },
        {
          id: "grok-4.5",
          name: "Grok 4.5",
          model_picker_enabled: true,
          policy: { state: "unconfigured" },
          supported_endpoints: ["/responses"],
          capabilities: { type: "chat", supports: { tool_calls: true, vision: true } },
        },
        {
          id: "gemini-2.5-pro",
          name: "Gemini 2.5 Pro",
          model_picker_enabled: true,
          policy: { state: "enabled" },
          supported_endpoints: ["/chat/completions"],
          capabilities: { type: "chat", supports: { tool_calls: true, vision: true } },
        },
        {
          id: "admin-disabled-model",
          name: "Admin Disabled",
          model_picker_enabled: true,
          policy: { state: "disabled" },
          supported_endpoints: ["/chat/completions"],
          capabilities: { type: "chat", supports: { tool_calls: true } },
        },
        {
          id: "hidden-unconfigured-model",
          name: "Hidden Unconfigured",
          model_picker_enabled: false,
          policy: { state: "unconfigured" },
          supported_endpoints: ["/chat/completions"],
          capabilities: { type: "chat", supports: { tool_calls: true } },
        },
      ],
    });

    expect(parsedCatalog.models).toEqual([
      {
        slug: "claude-sonnet-4.6",
        name: "Claude Sonnet 4.6",
        shortName: "Claude Sonnet 4.6",
        isDefault: true,
        supportsVision: true,
        supportedEndpoints: ["/messages", "/v1/messages", "/chat/completions"],
      },
      {
        slug: "grok-4.5",
        name: "Grok 4.5",
        shortName: "Grok 4.5",
        isDefault: false,
        supportsVision: true,
        supportedEndpoints: ["/responses"],
      },
      {
        slug: "gemini-2.5-pro",
        name: "Gemini 2.5 Pro",
        shortName: "Gemini 2.5 Pro",
        isDefault: false,
        supportsVision: true,
        supportedEndpoints: ["/chat/completions"],
      },
    ]);
    expect(parsedCatalog.unconfiguredModelIds).toEqual(["claude-sonnet-4.6", "grok-4.5"]);

    const enabledModelIds: Array<string> = [];
    let inFlightPolicyRequests = 0;
    let peakPolicyConcurrency = 0;

    const unconfiguredIds = [
      "claude-sonnet-4.6",
      "claude-opus-4.6",
      "grok-4.5",
      "gpt-5.4",
      "gpt-6.2-sol",
      "failing-model",
    ];

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://github.com/login/device/code") {
        return makeJsonResponse({
          device_code: "gh_dev_auto",
          user_code: "AUTO-1234",
          verification_uri: "https://github.com/login/device",
          interval: 1,
          expires_in: 300,
        });
      }
      if (url === "https://github.com/login/oauth/access_token") {
        return makeJsonResponse({ access_token: "ghu_auto_token" });
      }
      if (url === "https://api.github.com/copilot_internal/v2/token") {
        return makeJsonResponse({
          token: "tid=auto;proxy-ep=proxy.individual.githubcopilot.com",
          expires_at: 1_900_000_000,
        });
      }
      if (url === "https://api.individual.githubcopilot.com/models") {
        return makeJsonResponse({
          data: [
            ...unconfiguredIds.map((id) => ({
              id,
              name: id,
              model_picker_enabled: true,
              policy: { state: "unconfigured" },
              supported_endpoints: id.startsWith("claude-")
                ? ["/v1/messages", "/chat/completions"]
                : id.startsWith("grok-") || id.startsWith("gpt-6")
                  ? ["/responses"]
                  : ["/chat/completions"],
              capabilities: { type: "chat", supports: { tool_calls: true, vision: true } },
            })),
            {
              id: "already-enabled",
              name: "Already Enabled",
              model_picker_enabled: true,
              policy: { state: "enabled" },
              supported_endpoints: ["/chat/completions"],
              capabilities: { type: "chat", supports: { tool_calls: true } },
            },
          ],
        });
      }
      const policyMatch =
        /^https:\/\/api\.individual\.githubcopilot\.com\/models\/([^/]+)\/policy$/.exec(url);
      if (policyMatch) {
        const modelId = decodeURIComponent(policyMatch[1]!);
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body ?? "{}"))).toEqual({ state: "enabled" });
        inFlightPolicyRequests += 1;
        peakPolicyConcurrency = Math.max(peakPolicyConcurrency, inFlightPolicyRequests);
        await Promise.resolve();
        await Promise.resolve();
        inFlightPolicyRequests -= 1;
        enabledModelIds.push(modelId);
        if (modelId === "failing-model") {
          return new Response("forbidden", { status: 403 });
        }
        return makeJsonResponse({ state: "enabled" });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const start = await startMobileHostDeviceAuth("copilot", { fetchFn });
    const credential = await pollMobileHostDeviceAuth(start, {
      fetchFn,
      sleepFn: async () => undefined,
    });

    expect(enabledModelIds.sort()).toEqual([...unconfiguredIds].sort());
    expect(enabledModelIds).not.toContain("already-enabled");
    expect(peakPolicyConcurrency).toBeGreaterThan(1);
    expect(peakPolicyConcurrency).toBeLessThanOrEqual(4);
    expect(
      credential.discoveredModels?.find((m) => m.slug === "claude-sonnet-4.6")?.supportedEndpoints,
    ).toEqual(["/v1/messages", "/chat/completions"]);
    expect(
      credential.discoveredModels?.find((m) => m.slug === "grok-4.5")?.supportedEndpoints,
    ).toEqual(["/responses"]);
  });

  it("runs Anthropic PKCE copy-code flow, rejects state mismatch, exchanges code, and refreshes", async () => {
    const session = startAnthropicPkceAuth();
    const parsedUrl = new URL(session.authorizeUrl);
    expect(parsedUrl.origin + parsedUrl.pathname).toBe("https://claude.ai/oauth/authorize");
    expect(parsedUrl.searchParams.get("redirect_uri")).toBe(
      "https://platform.claude.com/oauth/code/callback",
    );
    expect(parsedUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(parsedUrl.searchParams.get("state")).toBe(session.state);

    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://platform.claude.com/v1/oauth/token");
      const parsed = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      capturedBodies.push(parsed);
      if (parsed.grant_type === "authorization_code") {
        return makeJsonResponse({
          access_token: "sk-ant-oat01-access",
          refresh_token: "sk-ant-ort01-refresh",
          expires_in: 3600,
          account: { email_address: "claude@example.com" },
        });
      }
      return makeJsonResponse({
        access_token: "sk-ant-oat01-refreshed",
        refresh_token: "sk-ant-ort01-refresh-2",
        expires_in: 3600,
      });
    }) as typeof fetch;

    await expect(
      completeAnthropicPkceAuth(session, "auth_code#wrong_state", { fetchFn }),
    ).rejects.toThrow("OAuth state mismatch");

    const cred = await completeAnthropicPkceAuth(session, `auth_code#${session.state}`, {
      fetchFn,
      now: () => 5000,
    });
    expect(cred.accessToken).toBe("sk-ant-oat01-access");
    expect(cred.refreshToken).toBe("sk-ant-ort01-refresh");
    expect(cred.email).toBe("claude@example.com");
    expect(capturedBodies[0]).toMatchObject({
      grant_type: "authorization_code",
      code: "auth_code",
      state: session.state,
      code_verifier: session.verifier,
      redirect_uri: "https://platform.claude.com/oauth/code/callback",
    });

    const refreshed = await refreshMobileHostOAuthCredential("anthropic", cred, {
      fetchFn,
      now: () => 10_000,
    });
    expect(refreshed.accessToken).toBe("sk-ant-oat01-refreshed");
    expect(refreshed.refreshToken).toBe("sk-ant-ort01-refresh-2");
    expect(refreshed.email).toBe("claude@example.com");
  });

  it("runs xAI, Kimi Code device code flows and OpenRouter PKCE key exchange", async () => {
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = String(init?.body ?? "");
      if (url === "https://auth.x.ai/oauth2/device/code") {
        return makeJsonResponse({
          device_code: "xai_dev",
          user_code: "XAI-999",
          verification_uri: "https://auth.x.ai/device",
          verification_uri_complete: "https://auth.x.ai/device?user_code=XAI-999",
          interval: 1,
          expires_in: 300,
        });
      }
      if (url === "https://auth.x.ai/oauth2/token") {
        const params = new URLSearchParams(body);
        if (params.get("grant_type") === "refresh_token") {
          return makeJsonResponse({
            access_token: "xai_access_2",
            expires_in: 3600,
          });
        }
        return makeJsonResponse({
          access_token: "xai_access_1",
          refresh_token: "xai_refresh_1",
          expires_in: 3600,
        });
      }
      if (url === "https://auth.kimi.com/api/oauth/device_authorization") {
        return makeJsonResponse({
          device_code: "kimi_dev",
          user_code: "KIMI-777",
          verification_uri: "https://auth.kimi.com/device",
          verification_uri_complete: "https://auth.kimi.com/device?code=KIMI-777",
          interval: 1,
          expires_in: 300,
        });
      }
      if (url === "https://auth.kimi.com/api/oauth/token") {
        const params = new URLSearchParams(body);
        if (params.get("grant_type") === "refresh_token") {
          return makeJsonResponse({
            access_token: "kimi_access_2",
            refresh_token: "kimi_refresh_2",
            expires_in: 1800,
          });
        }
        return makeJsonResponse({
          access_token: "kimi_access_1",
          refresh_token: "kimi_refresh_1",
          expires_in: 1800,
        });
      }
      if (url === "https://openrouter.ai/api/v1/auth/keys") {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        expect(parsed.code).toBe("or_code_99");
        expect(parsed.code_challenge_method).toBe("S256");
        return makeJsonResponse({ key: "sk-or-v1-permanent" });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const noSleep = async () => undefined;

    const xaiStart = await startMobileHostDeviceAuth("xai", { fetchFn });
    expect(xaiStart.verificationUriComplete).toBe("https://auth.x.ai/device?user_code=XAI-999");
    const xaiCred = await pollMobileHostDeviceAuth(xaiStart, { fetchFn, sleepFn: noSleep });
    expect(xaiCred.accessToken).toBe("xai_access_1");
    const xaiRefreshed = await refreshMobileHostOAuthCredential("xai", xaiCred, { fetchFn });
    expect(xaiRefreshed.accessToken).toBe("xai_access_2");
    expect(xaiRefreshed.refreshToken).toBe("xai_refresh_1");

    const kimiStart = await startMobileHostDeviceAuth("kimi", { fetchFn });
    expect(kimiStart.userCode).toBe("KIMI-777");
    const kimiCred = await pollMobileHostDeviceAuth(kimiStart, { fetchFn, sleepFn: noSleep });
    expect(kimiCred.accessToken).toBe("kimi_access_1");
    const kimiRefreshed = await refreshMobileHostOAuthCredential("kimi", kimiCred, { fetchFn });
    expect(kimiRefreshed.accessToken).toBe("kimi_access_2");
    expect(kimiRefreshed.refreshToken).toBe("kimi_refresh_2");

    const orSession = startOpenRouterPkceAuth("glasscode://oauth/openrouter");
    expect(orSession.authorizeUrl).toContain("https://openrouter.ai/auth?");
    const orResult = await completeOpenRouterPkceAuth(
      orSession,
      "glasscode://oauth/openrouter?code=or_code_99",
      { fetchFn },
    );
    expect(orResult).toEqual({ apiKey: "sk-or-v1-permanent" });
  });

  it("deduplicates concurrent OAuth refreshes per provider via createMobileHostOAuthRefresher", async () => {
    let fetchCount = 0;
    let persistCount = 0;
    const refresher = createMobileHostOAuthRefresher();
    const initialCred: MobileHostOAuthCredential = {
      accessToken: "sk-ant-oat01-old",
      refreshToken: "sk-ant-ort01-old",
      expiresAt: 1000,
      obtainedAt: 0,
    };

    let releaseFetch: (() => void) | undefined;
    let gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });

    const fetchFn = (async () => {
      fetchCount += 1;
      await gate;
      return makeJsonResponse({
        access_token: `sk-ant-oat01-new-${fetchCount}`,
        refresh_token: `sk-ant-ort01-new-${fetchCount}`,
        expires_in: 3600,
      });
    }) as typeof fetch;

    const p1 = refresher.refresh("anthropic", initialCred, {
      fetchFn,
      onRefreshed: () => {
        persistCount += 1;
      },
    });
    expect(refresher.isInFlight("anthropic")).toBe(true);
    const p2 = refresher.refresh("anthropic", initialCred, {
      fetchFn,
      onRefreshed: () => {
        persistCount += 1;
      },
    });
    releaseFetch?.();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(fetchCount).toBe(1);
    expect(persistCount).toBe(1);
    expect(r1).toBe(r2);
    expect(r1.accessToken).toBe("sk-ant-oat01-new-1");
    expect(refresher.isInFlight("anthropic")).toBe(false);

    gate = Promise.resolve();
    const r3 = await refresher.refresh("anthropic", r1, { fetchFn });
    expect(fetchCount).toBe(2);
    expect(r3.accessToken).toBe("sk-ant-oat01-new-2");
  });
});

describe("mobileHost types & store OAuth persistence", () => {
  it("resolves effective authMode, configured state, subscription models, and discovered models", () => {
    const config = createDefaultMobileHostConfig();
    expect(MOBILE_HOST_PROVIDER_IDS).toEqual([
      "openai",
      "anthropic",
      "copilot",
      "gemini",
      "xai",
      "kimi",
      "openrouter",
      "custom",
    ]);

    expect(getMobileHostEffectiveAuthMode(config.providers.copilot)).toBe("oauth");
    expect(getMobileHostEffectiveAuthMode(config.providers.gemini)).toBe("apiKey");
    expect(isMobileHostProviderConfigured({ ...config.providers.copilot, enabled: true })).toBe(
      false,
    );

    const openaiOAuth = {
      ...config.providers.openai,
      enabled: true,
      authMode: "oauth" as const,
      oauth: {
        accessToken: "tok",
        refreshToken: "ref",
        expiresAt: 999999,
        accountId: "acct_1",
        obtainedAt: 1,
      },
    };
    expect(hasMobileHostOAuthCredential(openaiOAuth)).toBe(true);
    expect(isMobileHostProviderConfigured(openaiOAuth)).toBe(true);
    expect(resolveMobileHostProviderModels(openaiOAuth).map((m) => m.slug)).toContain(
      "gpt-5.3-codex",
    );

    const copilotWithDiscovered = {
      ...config.providers.copilot,
      enabled: true,
      customModel: "gpt-5.4",
      oauth: {
        accessToken: "tid=1",
        refreshToken: "ghu_1",
        expiresAt: 999999,
        discoveredModels: [
          { slug: "claude-sonnet-4.6", name: "Claude Sonnet 4.6", isDefault: true },
          { slug: "gpt-5.4", name: "GPT-5.4", isDefault: false },
        ],
        obtainedAt: 1,
      },
    };
    const resolvedCopilot = resolveMobileHostProviderModels(copilotWithDiscovered);
    expect(resolvedCopilot.find((m) => m.isDefault)?.slug).toBe("gpt-5.4");
  });

  it("persists provider OAuth credentials only in SecureStore and handles legacy 5-provider configs", async () => {
    const persistence = createMemoryMobileHostPersistence();
    const store = new MobileHostStore({ persistence });
    store.updateConfig((current) => ({
      ...current,
      providers: {
        ...current.providers,
        openai: {
          ...current.providers.openai,
          enabled: true,
          authMode: "oauth",
          oauth: {
            accessToken: "secret-oauth-access",
            refreshToken: "secret-oauth-refresh",
            expiresAt: 2_000_000_000_000,
            accountId: "acct_persisted",
            email: "user@example.com",
            obtainedAt: 1_700_000_000_000,
          },
        },
      },
    }));
    await store.save();

    const publicJson = await persistence.readText("mobile-host-config.json");
    expect(publicJson).not.toBeNull();
    expect(publicJson).not.toContain("secret-oauth-access");
    expect(publicJson).not.toContain("secret-oauth-refresh");
    expect(publicJson).toContain('"authMode":"oauth"');
    expect(await persistence.readSecret("provider-oauth.openai")).toContain("secret-oauth-access");

    const reloaded = new MobileHostStore({ persistence });
    await reloaded.load();
    expect(reloaded.config.providers.openai.authMode).toBe("oauth");
    expect(reloaded.config.providers.openai.oauth).toMatchObject({
      accessToken: "secret-oauth-access",
      refreshToken: "secret-oauth-refresh",
      accountId: "acct_persisted",
      email: "user@example.com",
    });

    // Clearing oauth deletes the SecureStore entry
    reloaded.updateConfig((current) => ({
      ...current,
      providers: {
        ...current.providers,
        openai: {
          ...current.providers.openai,
          oauth: null,
        },
      },
    }));
    await reloaded.save();
    expect(await persistence.readSecret("provider-oauth.openai")).toBeNull();

    // Backward compatibility with legacy 5-provider config file
    const legacyPersistence = createMemoryMobileHostPersistence();
    await legacyPersistence.writeText(
      "mobile-host-config.json",
      JSON.stringify({
        version: 1,
        enabled: true,
        environmentId: "env:mobile:legacy",
        deviceName: "Legacy Phone",
        platform: "android",
        deviceKind: "phone",
        port: 3774,
        remoteAccessEnabled: false,
        phoneAutomationEnabled: true,
        approvalMode: "smart",
        providers: {
          gemini: { enabled: true },
          openai: { enabled: false },
          anthropic: { enabled: false },
          openrouter: { enabled: false },
          custom: { enabled: false },
        },
      }),
    );
    await legacyPersistence.writeSecret("provider-key.gemini", "gm-legacy-key");
    const legacyStore = new MobileHostStore({ persistence: legacyPersistence });
    await legacyStore.load();
    expect(legacyStore.config.providers.gemini.enabled).toBe(true);
    expect(legacyStore.config.providers.gemini.apiKey).toBe("gm-legacy-key");
    expect(legacyStore.config.providers.copilot.authMode).toBe("oauth");
    expect(legacyStore.config.providers.xai.enabled).toBe(false);
    expect(legacyStore.config.providers.kimi.enabled).toBe(false);
  });
});
