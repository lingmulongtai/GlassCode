/* oxlint-disable t3code/no-untranslated-copy -- Server-side LLM client prompts and provider diagnostics stay English per docs/internals/14_i18n.md. */
import {
  GITHUB_COPILOT_API_VERSION,
  GITHUB_COPILOT_BASE_HEADERS,
  decodeJwtPayload,
} from "./mobileHostOAuth";
import {
  MOBILE_HOST_PROVIDER_META,
  type MobileHostAuthMode,
  type MobileHostProviderId,
} from "./types";

export type MobileLlmContentPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image"; readonly mimeType: string; readonly base64Data: string };

export interface MobileLlmToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
  readonly rawArguments: string;
  readonly thoughtSignature?: string | undefined;
}

export type MobileLlmMessage =
  | {
      readonly role: "user";
      readonly content: ReadonlyArray<MobileLlmContentPart>;
    }
  | {
      readonly role: "assistant";
      readonly text: string;
      readonly reasoningContent?: string | undefined;
      readonly toolCalls?: ReadonlyArray<MobileLlmToolCall> | undefined;
    }
  | {
      readonly role: "tool";
      readonly toolCallId: string;
      readonly toolName: string;
      readonly content: string;
      readonly image?: { readonly mimeType: string; readonly base64Data: string } | undefined;
    };

export interface MobileLlmToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export interface MobileLlmUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly cachedInputTokens?: number | undefined;
}

export interface MobileLlmStreamResult {
  readonly text: string;
  readonly reasoningContent?: string | undefined;
  readonly toolCalls: ReadonlyArray<MobileLlmToolCall>;
  readonly usage?: MobileLlmUsage | undefined;
  readonly stopReason?: string | undefined;
}

export interface StreamMobileLlmCompletionInput {
  readonly provider: MobileHostProviderId;
  readonly apiKey: string;
  readonly authMode?: MobileHostAuthMode | undefined;
  readonly oauthAccountId?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model: string;
  readonly supportedEndpoints?: ReadonlyArray<string> | undefined;
  readonly systemPrompt: string;
  readonly messages: ReadonlyArray<MobileLlmMessage>;
  readonly tools?: ReadonlyArray<MobileLlmToolDefinition> | undefined;
  readonly maxTokens?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly onTextDelta?: ((delta: string) => void) | undefined;
}

export interface TestMobileProviderConnectionInput {
  readonly provider: MobileHostProviderId;
  readonly apiKey: string;
  readonly authMode?: MobileHostAuthMode | undefined;
  readonly oauthAccountId?: string | undefined;
  readonly baseUrl?: string | undefined;
  readonly model: string;
  readonly supportedEndpoints?: ReadonlyArray<string> | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly fetchFn?: typeof fetch | undefined;
}

export type TestMobileProviderConnectionResult =
  | { readonly ok: true; readonly latencyMs: number; readonly model: string }
  | { readonly ok: false; readonly latencyMs: number; readonly error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJsonObjectSafe(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : { value: parsed };
  } catch {
    return {};
  }
}

function trimTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, "");
}

function resolveProviderBaseUrl(provider: MobileHostProviderId, baseUrl?: string): string {
  const candidate = baseUrl?.trim();
  const resolved = candidate
    ? trimTrailingSlashes(candidate)
    : MOBILE_HOST_PROVIDER_META[provider].defaultBaseUrl;
  if (provider === "gemini") {
    return trimTrailingSlashes(resolved.replace(/\/v1beta$/i, ""));
  }
  return resolved;
}

export type CopilotApiKind = "anthropic-messages" | "openai-responses" | "openai-completions";

export function resolveCopilotApiKind(
  model: string,
  supportedEndpoints?: ReadonlyArray<string>,
): CopilotApiKind {
  const lower = model.trim().toLowerCase();
  const normalizedEndpoints = (supportedEndpoints ?? [])
    .map((entry) => {
      const trimmed = entry.trim().toLowerCase();
      if (!trimmed) return "";
      return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
    })
    .filter((entry) => entry.length > 0);

  if (normalizedEndpoints.length > 0) {
    const hasMessages =
      normalizedEndpoints.includes("/v1/messages") || normalizedEndpoints.includes("/messages");
    const hasResponses = normalizedEndpoints.includes("/responses");
    const hasChatCompletions = normalizedEndpoints.includes("/chat/completions");

    if (lower.startsWith("claude-") && hasMessages) {
      return "anthropic-messages";
    }
    if (hasResponses && !hasChatCompletions) {
      return "openai-responses";
    }
    if (hasChatCompletions) {
      return "openai-completions";
    }
    if (hasMessages) {
      return "anthropic-messages";
    }
    if (hasResponses) {
      return "openai-responses";
    }
  }

  if (lower.startsWith("claude-")) {
    return "anthropic-messages";
  }
  if (
    lower.includes("codex") ||
    lower.startsWith("grok-4.") ||
    lower.startsWith("gpt-5.4-nano") ||
    lower.startsWith("gpt-5.6") ||
    lower.startsWith("gpt-6") ||
    lower.startsWith("mai-code")
  ) {
    return "openai-responses";
  }
  return "openai-completions";
}

export function usesMaxCompletionTokens(provider: MobileHostProviderId, model: string): boolean {
  if (provider !== "openai") return false;
  const normalized = model.trim().toLowerCase();
  return (
    normalized.startsWith("o1") ||
    normalized.startsWith("o3") ||
    normalized.startsWith("o4") ||
    normalized.startsWith("gpt-5")
  );
}

export function createLazyExpoFetchResolver(
  loadExpoFetch: () => Promise<{ readonly fetch?: unknown }> = () => import("expo/fetch"),
): () => Promise<typeof fetch> {
  let cachedExpoFetch: typeof fetch | null | undefined;
  let loadingExpoFetch: Promise<typeof fetch | null> | null = null;

  return async () => {
    if (cachedExpoFetch !== undefined) {
      return cachedExpoFetch ?? globalThis.fetch;
    }
    if (loadingExpoFetch === null) {
      // expo/fetch provides true ReadableStream streaming on React Native; fall back in Node/Vitest.
      loadingExpoFetch = loadExpoFetch()
        .then((mod) =>
          typeof mod.fetch === "function" ? (mod.fetch as unknown as typeof fetch) : null,
        )
        .catch(() => null)
        .then((resolved) => {
          cachedExpoFetch = resolved;
          loadingExpoFetch = null;
          return resolved;
        });
    }
    return (await loadingExpoFetch) ?? globalThis.fetch;
  };
}

const resolveDefaultFetch = createLazyExpoFetchResolver();

interface SseEvent {
  readonly event: string | undefined;
  readonly data: string;
}

async function consumeSseResponse(
  response: Response,
  onEvent: (event: SseEvent) => void,
): Promise<void> {
  let buffer = "";
  let currentEvent: string | undefined;
  let dataLines: Array<string> = [];

  const flushEvent = (): void => {
    if (dataLines.length === 0) {
      currentEvent = undefined;
      return;
    }
    const payload = dataLines.join("\n");
    const eventName = currentEvent;
    currentEvent = undefined;
    dataLines = [];
    onEvent({ event: eventName, data: payload });
  };

  const processChunkText = (chunkText: string): void => {
    buffer += chunkText;
    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      let line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      if (line.endsWith("\r")) {
        line = line.slice(0, -1);
      }
      if (line === "") {
        flushEvent();
      } else if (line.startsWith(":")) {
        // SSE comment line
      } else if (line.startsWith("event:")) {
        currentEvent = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        const value = line.slice("data:".length);
        dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
      }
      newlineIndex = buffer.indexOf("\n");
    }
  };

  const body = response.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8");
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          processChunkText(decoder.decode(value, { stream: true }));
        }
      }
      const trailing = decoder.decode();
      if (trailing) {
        processChunkText(trailing);
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    // Hermes / React Native fetch often returns a Response without ReadableStream.getReader().
    processChunkText(await response.text());
  }

  if (buffer.length > 0) {
    const remaining = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
    if (remaining.startsWith("data:")) {
      const value = remaining.slice("data:".length);
      dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
    }
  }
  flushEvent();
}

async function readErrorSummary(response: Response): Promise<string> {
  let detail = "";
  try {
    const text = (await response.text()).trim();
    if (text.length > 0) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) {
          const err = parsed.error;
          if (isRecord(err) && typeof err.message === "string" && err.message.trim()) {
            detail = err.message.trim();
          } else if (typeof err === "string" && err.trim()) {
            detail = err.trim();
          } else if (typeof parsed.message === "string" && parsed.message.trim()) {
            detail = parsed.message.trim();
          }
        }
      } catch {
        detail = text.slice(0, 300);
      }
    }
  } catch {
    // Ignore body read error when building status summary.
  }
  return detail
    ? `HTTP ${response.status}: ${detail}`
    : `HTTP ${response.status} ${response.statusText || "Request failed"}`.trim();
}

function buildGeminiContents(
  messages: ReadonlyArray<MobileLlmMessage>,
): ReadonlyArray<Record<string, unknown>> {
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
  const pushMerged = (
    role: "user" | "model",
    parts: ReadonlyArray<Record<string, unknown>>,
  ): void => {
    if (parts.length === 0) return;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts: [...parts] });
    }
  };
  let index = 0;

  while (index < messages.length) {
    const message = messages[index]!;
    if (message.role === "user") {
      const parts = message.content.map((part) =>
        part.type === "text"
          ? { text: part.text }
          : { inlineData: { mimeType: part.mimeType, data: part.base64Data } },
      );
      pushMerged("user", parts.length > 0 ? parts : [{ text: "" }]);
      index += 1;
      continue;
    }

    if (message.role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (message.text.length > 0) {
        parts.push({ text: message.text });
      }
      for (const toolCall of message.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: toolCall.name,
            args: toolCall.arguments,
          },
          ...(toolCall.thoughtSignature !== undefined
            ? { thoughtSignature: toolCall.thoughtSignature }
            : {}),
        });
      }
      pushMerged("model", parts);
      index += 1;
      continue;
    }

    // Group consecutive tool results into one user turn for Gemini.
    const toolParts: Array<Record<string, unknown>> = [];
    while (index < messages.length && messages[index]!.role === "tool") {
      const toolMsg = messages[index] as Extract<MobileLlmMessage, { readonly role: "tool" }>;
      let responseObj: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(toolMsg.content);
        responseObj = isRecord(parsed) ? parsed : { result: parsed };
      } catch {
        responseObj = { result: toolMsg.content };
      }
      toolParts.push({
        functionResponse: {
          name: toolMsg.toolName,
          response: responseObj,
        },
      });
      if (toolMsg.image) {
        toolParts.push({
          inlineData: {
            mimeType: toolMsg.image.mimeType,
            data: toolMsg.image.base64Data,
          },
        });
      }
      index += 1;
    }
    pushMerged("user", toolParts);
  }

  return contents;
}

async function streamGeminiCompletion(
  input: StreamMobileLlmCompletionInput,
  fetchFn: typeof fetch,
): Promise<MobileLlmStreamResult> {
  const baseUrl = resolveProviderBaseUrl("gemini", input.baseUrl);
  const endpoint = `${baseUrl}/v1beta/models/${encodeURIComponent(input.model)}:streamGenerateContent?alt=sse`;

  const body: Record<string, unknown> = {
    contents: buildGeminiContents(input.messages),
    ...(input.systemPrompt.trim().length > 0
      ? { systemInstruction: { parts: [{ text: input.systemPrompt }] } }
      : {}),
    ...(input.tools && input.tools.length > 0
      ? {
          tools: [
            {
              functionDeclarations: input.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              })),
            },
          ],
        }
      : {}),
    ...(input.maxTokens !== undefined
      ? { generationConfig: { maxOutputTokens: input.maxTokens } }
      : {}),
  };

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": input.apiKey,
    },
    body: JSON.stringify(body),
    ...(input.signal ? { signal: input.signal } : {}),
  });

  if (!response.ok) {
    throw new Error(`Gemini request failed (${await readErrorSummary(response)})`);
  }

  let fullText = "";
  const toolCalls: Array<MobileLlmToolCall> = [];
  let usage: MobileLlmUsage | undefined;
  let stopReason: string | undefined;
  let callCounter = 0;

  await consumeSseResponse(response, (sse) => {
    const trimmed = sse.data.trim();
    if (!trimmed || trimmed === "[DONE]") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;

    if (isRecord(parsed.error)) {
      const msg =
        typeof parsed.error.message === "string" ? parsed.error.message : "Gemini stream error";
      throw new Error(msg);
    }

    if (Array.isArray(parsed.candidates) && parsed.candidates.length > 0) {
      const candidate = parsed.candidates[0];
      if (isRecord(candidate)) {
        if (typeof candidate.finishReason === "string" && candidate.finishReason.length > 0) {
          stopReason = candidate.finishReason;
        }
        const content = candidate.content;
        if (isRecord(content) && Array.isArray(content.parts)) {
          for (const part of content.parts) {
            if (!isRecord(part)) continue;
            if (typeof part.text === "string" && part.text.length > 0 && part.thought !== true) {
              fullText += part.text;
              input.onTextDelta?.(part.text);
            }
            if (isRecord(part.functionCall) && typeof part.functionCall.name === "string") {
              callCounter += 1;
              const args = isRecord(part.functionCall.args) ? part.functionCall.args : {};
              const thoughtSignature =
                typeof part.thoughtSignature === "string" ? part.thoughtSignature : undefined;
              toolCalls.push({
                id: `call_gemini_${callCounter}`,
                name: part.functionCall.name,
                arguments: args,
                rawArguments: JSON.stringify(args),
                ...(thoughtSignature !== undefined ? { thoughtSignature } : {}),
              });
            }
          }
        }
      }
    }

    if (isRecord(parsed.usageMetadata)) {
      const meta = parsed.usageMetadata;
      const inputTokens = typeof meta.promptTokenCount === "number" ? meta.promptTokenCount : 0;
      const outputTokens =
        typeof meta.candidatesTokenCount === "number" ? meta.candidatesTokenCount : 0;
      const totalTokens =
        typeof meta.totalTokenCount === "number"
          ? meta.totalTokenCount
          : inputTokens + outputTokens;
      const cachedInputTokens =
        typeof meta.cachedContentTokenCount === "number" ? meta.cachedContentTokenCount : undefined;
      usage = {
        inputTokens,
        outputTokens,
        totalTokens,
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
      };
    }
  });

  return {
    text: fullText,
    toolCalls,
    ...(usage !== undefined ? { usage } : {}),
    ...(stopReason !== undefined ? { stopReason } : {}),
  };
}

function buildOpenAiMessages(
  systemPrompt: string,
  messages: ReadonlyArray<MobileLlmMessage>,
  options?: { readonly includeReasoningContent?: boolean | undefined },
): ReadonlyArray<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (systemPrompt.trim().length > 0) {
    out.push({ role: "system", content: systemPrompt });
  }

  let index = 0;
  while (index < messages.length) {
    const message = messages[index]!;
    if (message.role === "user") {
      const hasImage = message.content.some((part) => part.type === "image");
      if (!hasImage && message.content.length === 1 && message.content[0]!.type === "text") {
        out.push({ role: "user", content: message.content[0]!.text });
      } else {
        out.push({
          role: "user",
          content: message.content.map((part) =>
            part.type === "text"
              ? { type: "text", text: part.text }
              : {
                  type: "image_url",
                  image_url: { url: `data:${part.mimeType};base64,${part.base64Data}` },
                },
          ),
        });
      }
      index += 1;
      continue;
    }

    if (message.role === "assistant") {
      const entry: Record<string, unknown> = {
        role: "assistant",
        content: message.text.length > 0 ? message.text : null,
      };
      if (options?.includeReasoningContent) {
        entry.reasoning_content = message.reasoningContent ?? "";
      }
      if (message.toolCalls && message.toolCalls.length > 0) {
        entry.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.name,
            arguments: call.rawArguments || JSON.stringify(call.arguments),
          },
        }));
      }
      out.push(entry);
      index += 1;
      continue;
    }

    // Collect tool responses; attach any captured screenshots as a follow-up user vision message.
    const pendingImages: Array<{ readonly mimeType: string; readonly base64Data: string }> = [];
    while (index < messages.length && messages[index]!.role === "tool") {
      const toolMsg = messages[index] as Extract<MobileLlmMessage, { readonly role: "tool" }>;
      out.push({
        role: "tool",
        tool_call_id: toolMsg.toolCallId,
        content: toolMsg.content,
      });
      if (toolMsg.image) {
        pendingImages.push(toolMsg.image);
      }
      index += 1;
    }
    if (pendingImages.length > 0) {
      out.push({
        role: "user",
        content: [
          { type: "text", text: "Screenshot captured from the previous tool call." },
          ...pendingImages.map((img) => ({
            type: "image_url",
            image_url: { url: `data:${img.mimeType};base64,${img.base64Data}` },
          })),
        ],
      });
    }
  }

  return out;
}

function hasVisionInput(messages: ReadonlyArray<MobileLlmMessage>): boolean {
  return messages.some((message) => {
    if (message.role === "user") {
      return message.content.some((part) => part.type === "image");
    }
    if (message.role === "tool") {
      return message.image !== undefined;
    }
    return false;
  });
}

function buildCopilotRequestHeaders(
  messages: ReadonlyArray<MobileLlmMessage>,
): Record<string, string> {
  const lastMessage = messages[messages.length - 1];
  const initiator = lastMessage !== undefined && lastMessage.role !== "user" ? "agent" : "user";
  return {
    ...GITHUB_COPILOT_BASE_HEADERS,
    "X-GitHub-Api-Version": GITHUB_COPILOT_API_VERSION,
    "openai-intent": "conversation-panel",
    "x-initiator": initiator,
    ...(hasVisionInput(messages) ? { "copilot-vision-request": "true" } : {}),
  };
}

function resolveCodexResponsesEndpoint(baseUrl?: string): string {
  const candidate = baseUrl?.trim();
  const defaultOpenAiBase = trimTrailingSlashes(MOBILE_HOST_PROVIDER_META.openai.defaultBaseUrl);
  const normalized = candidate ? trimTrailingSlashes(candidate) : "";
  if (!normalized || normalized === defaultOpenAiBase) {
    return "https://chatgpt.com/backend-api/codex/responses";
  }
  if (normalized.endsWith("/codex/responses")) return normalized;
  if (normalized.endsWith("/codex")) return `${normalized}/responses`;
  return `${normalized}/codex/responses`;
}

function formatCodexUsageLimitMessage(
  err: Record<string, unknown>,
  status?: number,
): string | null {
  const code =
    typeof err.code === "string" ? err.code : typeof err.type === "string" ? err.type : "";
  if (!/usage_limit_reached|usage_not_included|rate_limit_exceeded/i.test(code) && status !== 429) {
    return null;
  }
  const plan =
    typeof err.plan_type === "string" && err.plan_type
      ? ` (${err.plan_type.toLowerCase()} plan)`
      : "";
  const mins =
    typeof err.resets_at === "number" && Number.isFinite(err.resets_at)
      ? Math.max(0, Math.round((err.resets_at * 1000 - Date.now()) / 60_000))
      : undefined;
  const when = mins !== undefined ? ` Try again in ~${mins} min.` : "";
  return `You have hit your ChatGPT usage limit${plan}.${when}`.trim();
}

async function readCodexErrorSummary(response: Response): Promise<string> {
  try {
    const text = (await response.text()).trim();
    if (text.length > 0) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed) && isRecord(parsed.error)) {
          const friendly = formatCodexUsageLimitMessage(parsed.error, response.status);
          if (friendly) return friendly;
          if (typeof parsed.error.message === "string" && parsed.error.message.trim()) {
            return `HTTP ${response.status}: ${parsed.error.message.trim()}`;
          }
        }
        if (isRecord(parsed) && typeof parsed.detail === "string" && parsed.detail.trim()) {
          return `HTTP ${response.status}: ${parsed.detail.trim()}`;
        }
      } catch {
        return `HTTP ${response.status}: ${text.slice(0, 300)}`;
      }
    }
  } catch {
    // Ignore body read error when building status summary.
  }
  return `HTTP ${response.status} ${response.statusText || "Request failed"}`.trim();
}

function buildResponsesInputItems(
  messages: ReadonlyArray<MobileLlmMessage>,
): ReadonlyArray<Record<string, unknown>> {
  const items: Array<Record<string, unknown>> = [];

  for (const message of messages) {
    if (message.role === "user") {
      const content = message.content.map((part) =>
        part.type === "text"
          ? { type: "input_text", text: part.text }
          : {
              type: "input_image",
              detail: "auto",
              image_url: `data:${part.mimeType};base64,${part.base64Data}`,
            },
      );
      items.push({
        role: "user",
        content: content.length > 0 ? content : [{ type: "input_text", text: "" }],
      });
      continue;
    }

    if (message.role === "assistant") {
      if (message.text.length > 0) {
        items.push({
          type: "message",
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: message.text, annotations: [] }],
        });
      }
      for (const toolCall of message.toolCalls ?? []) {
        items.push({
          type: "function_call",
          call_id: toolCall.id,
          name: toolCall.name,
          arguments: toolCall.rawArguments || JSON.stringify(toolCall.arguments),
          status: "completed",
        });
      }
      continue;
    }

    if (message.image) {
      const outputParts: Array<Record<string, unknown>> = [];
      if (message.content.trim().length > 0) {
        outputParts.push({ type: "input_text", text: message.content });
      }
      outputParts.push({
        type: "input_image",
        detail: "auto",
        image_url: `data:${message.image.mimeType};base64,${message.image.base64Data}`,
      });
      items.push({
        type: "function_call_output",
        call_id: message.toolCallId,
        output: outputParts,
      });
    } else {
      items.push({
        type: "function_call_output",
        call_id: message.toolCallId,
        output: message.content,
      });
    }
  }

  return items;
}

async function streamResponsesApiCompletion(
  input: StreamMobileLlmCompletionInput,
  fetchFn: typeof fetch,
  endpoint: string,
  headers: Record<string, string>,
  providerLabel: string,
  codexErrors: boolean,
): Promise<MobileLlmStreamResult> {
  const body: Record<string, unknown> = {
    model: input.model,
    store: false,
    stream: true,
    instructions: input.systemPrompt.trim() || "You are a helpful assistant.",
    input: buildResponsesInputItems(input.messages),
    ...(input.tools && input.tools.length > 0
      ? {
          tools: input.tools.map((tool) => ({
            type: "function",
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
            strict: false,
          })),
          tool_choice: "auto",
          parallel_tool_calls: true,
        }
      : {}),
  };

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    ...(input.signal ? { signal: input.signal } : {}),
  });

  if (!response.ok) {
    const summary = codexErrors
      ? await readCodexErrorSummary(response)
      : await readErrorSummary(response);
    throw new Error(`${providerLabel} request failed (${summary})`);
  }

  let fullText = "";
  let usage: MobileLlmUsage | undefined;
  let stopReason: string | undefined;

  interface ToolCallBuffer {
    order: number;
    callId: string;
    name: string;
    rawArguments: string;
  }

  const toolBuffersByIndex = new Map<number, ToolCallBuffer>();
  const toolBuffersByItemId = new Map<string, ToolCallBuffer>();
  let nextOrder = 0;

  const findToolBuffer = (itemId?: string, outputIndex?: number): ToolCallBuffer | undefined => {
    if (itemId !== undefined) {
      const byId = toolBuffersByItemId.get(itemId);
      if (byId) return byId;
    }
    if (outputIndex !== undefined) {
      return toolBuffersByIndex.get(outputIndex);
    }
    return undefined;
  };

  await consumeSseResponse(response, (sse) => {
    const trimmed = sse.data.trim();
    if (!trimmed || trimmed === "[DONE]") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;

    const eventType = typeof parsed.type === "string" ? parsed.type : sse.event;

    if (eventType === "error") {
      const nested = isRecord(parsed.error) ? parsed.error : undefined;
      const friendly = nested ? formatCodexUsageLimitMessage(nested) : null;
      const message =
        friendly ||
        (typeof parsed.message === "string" && parsed.message) ||
        (typeof nested?.message === "string" && nested.message) ||
        (typeof parsed.code === "string" && parsed.code) ||
        `${providerLabel} stream error`;
      throw new Error(message);
    }

    if (eventType === "response.failed") {
      const resp = isRecord(parsed.response) ? parsed.response : undefined;
      const err = isRecord(resp?.error) ? resp.error : undefined;
      const friendly = err ? formatCodexUsageLimitMessage(err) : null;
      const message =
        friendly ||
        (typeof err?.message === "string" && err.message) ||
        `${providerLabel} response failed`;
      throw new Error(message);
    }

    if (eventType === "response.output_text.delta" || eventType === "response.refusal.delta") {
      if (typeof parsed.delta === "string" && parsed.delta.length > 0) {
        fullText += parsed.delta;
        input.onTextDelta?.(parsed.delta);
      }
      return;
    }

    if (eventType === "response.output_item.added" && isRecord(parsed.item)) {
      const item = parsed.item;
      if (item.type === "function_call") {
        const outputIndex =
          typeof parsed.output_index === "number" ? parsed.output_index : nextOrder;
        const itemId = typeof item.id === "string" && item.id.length > 0 ? item.id : undefined;
        const callId =
          typeof item.call_id === "string" && item.call_id.length > 0
            ? item.call_id
            : (itemId ?? `call_responses_${outputIndex + 1}`);
        const name = typeof item.name === "string" ? item.name : "";
        const rawArguments = typeof item.arguments === "string" ? item.arguments : "";
        const buf: ToolCallBuffer = {
          order: outputIndex,
          callId,
          name,
          rawArguments,
        };
        nextOrder += 1;
        toolBuffersByIndex.set(outputIndex, buf);
        if (itemId !== undefined) {
          toolBuffersByItemId.set(itemId, buf);
        }
      }
      return;
    }

    if (eventType === "response.function_call_arguments.delta") {
      const itemId = typeof parsed.item_id === "string" ? parsed.item_id : undefined;
      const outputIndex = typeof parsed.output_index === "number" ? parsed.output_index : undefined;
      const buf = findToolBuffer(itemId, outputIndex);
      if (buf && typeof parsed.delta === "string") {
        buf.rawArguments += parsed.delta;
      }
      return;
    }

    if (eventType === "response.function_call_arguments.done") {
      const itemId = typeof parsed.item_id === "string" ? parsed.item_id : undefined;
      const outputIndex = typeof parsed.output_index === "number" ? parsed.output_index : undefined;
      const buf = findToolBuffer(itemId, outputIndex);
      if (buf && typeof parsed.arguments === "string") {
        buf.rawArguments = parsed.arguments;
      }
      return;
    }

    if (eventType === "response.output_item.done" && isRecord(parsed.item)) {
      const item = parsed.item;
      if (item.type === "function_call") {
        const itemId = typeof item.id === "string" && item.id.length > 0 ? item.id : undefined;
        const outputIndex =
          typeof parsed.output_index === "number" ? parsed.output_index : undefined;
        let buf = findToolBuffer(itemId, outputIndex);
        if (!buf) {
          const fallbackOrder = outputIndex ?? nextOrder;
          nextOrder += 1;
          buf = {
            order: fallbackOrder,
            callId:
              typeof item.call_id === "string" && item.call_id.length > 0
                ? item.call_id
                : (itemId ?? `call_responses_${fallbackOrder + 1}`),
            name: typeof item.name === "string" ? item.name : "",
            rawArguments: "",
          };
          toolBuffersByIndex.set(fallbackOrder, buf);
          if (itemId !== undefined) {
            toolBuffersByItemId.set(itemId, buf);
          }
        }
        if (typeof item.call_id === "string" && item.call_id.length > 0) {
          buf.callId = item.call_id;
        }
        if (typeof item.name === "string" && item.name.length > 0) {
          buf.name = item.name;
        }
        if (typeof item.arguments === "string" && item.arguments.length > 0) {
          buf.rawArguments = item.arguments;
        }
      }
      return;
    }

    if (
      eventType === "response.completed" ||
      eventType === "response.done" ||
      eventType === "response.incomplete"
    ) {
      const resp = isRecord(parsed.response) ? parsed.response : undefined;
      if (resp && typeof resp.status === "string" && resp.status.length > 0) {
        stopReason = resp.status;
      }
      if (resp && isRecord(resp.usage)) {
        const u = resp.usage;
        const inputTokens = typeof u.input_tokens === "number" ? u.input_tokens : 0;
        const outputTokens = typeof u.output_tokens === "number" ? u.output_tokens : 0;
        const totalTokens =
          typeof u.total_tokens === "number" ? u.total_tokens : inputTokens + outputTokens;
        const inputDetails = isRecord(u.input_tokens_details) ? u.input_tokens_details : undefined;
        const cachedInputTokens =
          inputDetails && typeof inputDetails.cached_tokens === "number"
            ? inputDetails.cached_tokens
            : undefined;
        usage = {
          inputTokens,
          outputTokens,
          totalTokens,
          ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
        };
      }
    }
  });

  const uniqueBuffers = new Set<ToolCallBuffer>(toolBuffersByIndex.values());
  const toolCalls: Array<MobileLlmToolCall> = [...uniqueBuffers]
    .sort((left, right) => left.order - right.order)
    .filter((buf) => buf.name.length > 0)
    .map((buf) => ({
      id: buf.callId,
      name: buf.name,
      arguments: parseJsonObjectSafe(buf.rawArguments),
      rawArguments: buf.rawArguments,
    }));

  if (toolCalls.length > 0 && stopReason === "completed") {
    stopReason = "tool_calls";
  }

  return {
    text: fullText,
    toolCalls,
    ...(usage !== undefined ? { usage } : {}),
    ...(stopReason !== undefined ? { stopReason } : {}),
  };
}

async function streamOpenAiCodexResponsesCompletion(
  input: StreamMobileLlmCompletionInput,
  fetchFn: typeof fetch,
): Promise<MobileLlmStreamResult> {
  const token = input.apiKey.trim();
  const payload = decodeJwtPayload(token);
  const authClaim = payload ? payload["https://api.openai.com/auth"] : undefined;
  const jwtAccountId =
    isRecord(authClaim) &&
    typeof authClaim.chatgpt_account_id === "string" &&
    authClaim.chatgpt_account_id.trim().length > 0
      ? authClaim.chatgpt_account_id.trim()
      : undefined;
  const accountId = input.oauthAccountId?.trim() || jwtAccountId;
  if (!accountId) {
    throw new Error(
      "OpenAI Codex OAuth token is missing chatgpt_account_id. Please sign in again.",
    );
  }

  const endpoint = resolveCodexResponsesEndpoint(input.baseUrl);
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    "chatgpt-account-id": accountId,
    "OpenAI-Beta": "responses=experimental",
    originator: "codex_cli_rs",
    accept: "text/event-stream",
    "content-type": "application/json",
  };

  return streamResponsesApiCompletion(input, fetchFn, endpoint, headers, "OpenAI Codex", true);
}

async function streamCopilotResponsesCompletion(
  input: StreamMobileLlmCompletionInput,
  fetchFn: typeof fetch,
): Promise<MobileLlmStreamResult> {
  const baseUrl = resolveProviderBaseUrl("copilot", input.baseUrl);
  const endpoint = baseUrl.endsWith("/responses") ? baseUrl : `${baseUrl}/responses`;
  const headers: Record<string, string> = {
    authorization: `Bearer ${input.apiKey.trim()}`,
    accept: "text/event-stream",
    "content-type": "application/json",
    ...buildCopilotRequestHeaders(input.messages),
  };
  return streamResponsesApiCompletion(input, fetchFn, endpoint, headers, "GitHub Copilot", false);
}

async function streamOpenAiCompatibleCompletion(
  input: StreamMobileLlmCompletionInput,
  fetchFn: typeof fetch,
): Promise<MobileLlmStreamResult> {
  const baseUrl = resolveProviderBaseUrl(input.provider, input.baseUrl);
  const endpoint = baseUrl.endsWith("/chat/completions") ? baseUrl : `${baseUrl}/chat/completions`;

  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  const trimmedKey = input.apiKey.trim();
  if (trimmedKey.length > 0) {
    headers.authorization = `Bearer ${trimmedKey}`;
  }
  if (input.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://t3.codes";
    headers["X-Title"] = "GlassCode Mobile Host";
  }
  if (input.provider === "copilot") {
    Object.assign(headers, buildCopilotRequestHeaders(input.messages));
  }
  if (input.provider === "kimi") {
    headers["User-Agent"] = "KimiCLI/1.0";
  }

  const includeUsage = input.provider === "openai" || input.provider === "openrouter";
  const maxTokensField =
    input.maxTokens === undefined
      ? {}
      : usesMaxCompletionTokens(input.provider, input.model)
        ? { max_completion_tokens: input.maxTokens }
        : { max_tokens: input.maxTokens };

  const body: Record<string, unknown> = {
    model: input.model,
    messages: buildOpenAiMessages(input.systemPrompt, input.messages, {
      includeReasoningContent: input.provider === "kimi",
    }),
    stream: true,
    ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
    ...maxTokensField,
    ...(input.tools && input.tools.length > 0
      ? {
          tools: input.tools.map((tool) => ({
            type: "function",
            function: {
              name: tool.name,
              description: tool.description,
              parameters: tool.parameters,
            },
          })),
        }
      : {}),
  };

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    ...(input.signal ? { signal: input.signal } : {}),
  });

  if (!response.ok) {
    throw new Error(`${input.provider} request failed (${await readErrorSummary(response)})`);
  }

  let fullText = "";
  let fullReasoning = "";
  let usage: MobileLlmUsage | undefined;
  let stopReason: string | undefined;
  const toolBuffers = new Map<number, { id: string; name: string; rawArguments: string }>();

  await consumeSseResponse(response, (sse) => {
    const trimmed = sse.data.trim();
    if (!trimmed || trimmed === "[DONE]") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;

    if (isRecord(parsed.error)) {
      const msg =
        typeof parsed.error.message === "string" ? parsed.error.message : "Provider stream error";
      throw new Error(msg);
    }

    if (Array.isArray(parsed.choices) && parsed.choices.length > 0) {
      const choice = parsed.choices[0];
      if (isRecord(choice)) {
        if (typeof choice.finish_reason === "string" && choice.finish_reason.length > 0) {
          stopReason = choice.finish_reason;
        }
        const delta = choice.delta;
        if (isRecord(delta)) {
          if (typeof delta.reasoning_content === "string" && delta.reasoning_content.length > 0) {
            fullReasoning += delta.reasoning_content;
          } else if (typeof delta.reasoning === "string" && delta.reasoning.length > 0) {
            fullReasoning += delta.reasoning;
          }
          if (typeof delta.content === "string" && delta.content.length > 0) {
            fullText += delta.content;
            input.onTextDelta?.(delta.content);
          }
          if (Array.isArray(delta.tool_calls)) {
            for (const rawToolDelta of delta.tool_calls) {
              if (!isRecord(rawToolDelta)) continue;
              const idx = typeof rawToolDelta.index === "number" ? rawToolDelta.index : 0;
              const existing = toolBuffers.get(idx) ?? {
                id: `call_openai_${idx + 1}`,
                name: "",
                rawArguments: "",
              };
              if (typeof rawToolDelta.id === "string" && rawToolDelta.id.length > 0) {
                existing.id = rawToolDelta.id;
              }
              if (isRecord(rawToolDelta.function)) {
                if (
                  typeof rawToolDelta.function.name === "string" &&
                  rawToolDelta.function.name.length > 0
                ) {
                  existing.name += rawToolDelta.function.name;
                }
                if (typeof rawToolDelta.function.arguments === "string") {
                  existing.rawArguments += rawToolDelta.function.arguments;
                }
              }
              toolBuffers.set(idx, existing);
            }
          }
        }
      }
    }

    if (isRecord(parsed.usage)) {
      const u = parsed.usage;
      const inputTokens = typeof u.prompt_tokens === "number" ? u.prompt_tokens : 0;
      const outputTokens = typeof u.completion_tokens === "number" ? u.completion_tokens : 0;
      const totalTokens =
        typeof u.total_tokens === "number" ? u.total_tokens : inputTokens + outputTokens;
      const details = isRecord(u.prompt_tokens_details) ? u.prompt_tokens_details : undefined;
      const cachedInputTokens =
        details && typeof details.cached_tokens === "number" ? details.cached_tokens : undefined;
      usage = {
        inputTokens,
        outputTokens,
        totalTokens,
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
      };
    }
  });

  const toolCalls: Array<MobileLlmToolCall> = [...toolBuffers.entries()]
    .sort((left, right) => left[0] - right[0])
    .filter(([, buf]) => buf.name.length > 0)
    .map(([, buf]) => ({
      id: buf.id,
      name: buf.name,
      arguments: parseJsonObjectSafe(buf.rawArguments),
      rawArguments: buf.rawArguments,
    }));

  return {
    text: fullText,
    ...(fullReasoning.length > 0 ? { reasoningContent: fullReasoning } : {}),
    toolCalls,
    ...(usage !== undefined ? { usage } : {}),
    ...(stopReason !== undefined ? { stopReason } : {}),
  };
}

function buildAnthropicMessages(
  messages: ReadonlyArray<MobileLlmMessage>,
): ReadonlyArray<Record<string, unknown>> {
  const out: Array<{ role: "user" | "assistant"; content: Array<Record<string, unknown>> }> = [];
  const pushMerged = (
    role: "user" | "assistant",
    blocks: ReadonlyArray<Record<string, unknown>>,
  ): void => {
    if (blocks.length === 0) return;
    const prev = out[out.length - 1];
    if (prev && prev.role === role) {
      prev.content.push(...blocks);
    } else {
      out.push({ role, content: [...blocks] });
    }
  };
  let index = 0;

  while (index < messages.length) {
    const message = messages[index]!;
    if (message.role === "user") {
      const blocks = message.content.map((part) =>
        part.type === "text"
          ? { type: "text", text: part.text }
          : {
              type: "image",
              source: {
                type: "base64",
                media_type: part.mimeType,
                data: part.base64Data,
              },
            },
      );
      pushMerged("user", blocks.length > 0 ? blocks : [{ type: "text", text: "" }]);
      index += 1;
      continue;
    }

    if (message.role === "assistant") {
      const blocks: Array<Record<string, unknown>> = [];
      if (message.text.length > 0) {
        blocks.push({ type: "text", text: message.text });
      }
      for (const toolCall of message.toolCalls ?? []) {
        blocks.push({
          type: "tool_use",
          id: toolCall.id,
          name: toolCall.name,
          input: toolCall.arguments,
        });
      }
      pushMerged("assistant", blocks);
      index += 1;
      continue;
    }

    const blocks: Array<Record<string, unknown>> = [];
    while (index < messages.length && messages[index]!.role === "tool") {
      const toolMsg = messages[index] as Extract<MobileLlmMessage, { readonly role: "tool" }>;
      blocks.push({
        type: "tool_result",
        tool_use_id: toolMsg.toolCallId,
        content: toolMsg.image
          ? [
              { type: "text", text: toolMsg.content },
              {
                type: "image",
                source: {
                  type: "base64",
                  media_type: toolMsg.image.mimeType,
                  data: toolMsg.image.base64Data,
                },
              },
            ]
          : toolMsg.content,
      });
      index += 1;
    }
    pushMerged("user", blocks);
  }

  return out;
}

async function streamAnthropicCompletion(
  input: StreamMobileLlmCompletionInput,
  fetchFn: typeof fetch,
): Promise<MobileLlmStreamResult> {
  const isCopilot = input.provider === "copilot";
  const providerLabel = isCopilot ? "GitHub Copilot" : "Anthropic";
  const baseUrl = resolveProviderBaseUrl(isCopilot ? "copilot" : "anthropic", input.baseUrl);
  const endpoint = baseUrl.endsWith("/v1/messages") ? baseUrl : `${baseUrl}/v1/messages`;
  const isAnthropicOAuth =
    !isCopilot && (input.authMode === "oauth" || input.apiKey.includes("sk-ant-oat"));

  const systemField = isAnthropicOAuth
    ? {
        system: [
          { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
          ...(input.systemPrompt.trim().length > 0
            ? [{ type: "text", text: input.systemPrompt }]
            : []),
        ],
      }
    : input.systemPrompt.trim().length > 0
      ? { system: input.systemPrompt }
      : {};

  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: input.maxTokens ?? 4096,
    stream: true,
    ...systemField,
    messages: buildAnthropicMessages(input.messages),
    ...(input.tools && input.tools.length > 0
      ? {
          tools: input.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters,
          })),
        }
      : {}),
  };

  const headers: Record<string, string> = isCopilot
    ? {
        "content-type": "application/json",
        authorization: `Bearer ${input.apiKey.trim()}`,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
        ...buildCopilotRequestHeaders(input.messages),
      }
    : isAnthropicOAuth
      ? {
          "content-type": "application/json",
          authorization: `Bearer ${input.apiKey.trim()}`,
          "anthropic-version": "2023-06-01",
          "anthropic-beta": "claude-code-20250219,oauth-2025-04-20",
          "anthropic-dangerous-direct-browser-access": "true",
          "user-agent": "claude-cli/2.1.75",
          "x-app": "cli",
        }
      : {
          "content-type": "application/json",
          "x-api-key": input.apiKey,
          "anthropic-version": "2023-06-01",
        };

  const response = await fetchFn(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    ...(input.signal ? { signal: input.signal } : {}),
  });

  if (!response.ok) {
    throw new Error(`${providerLabel} request failed (${await readErrorSummary(response)})`);
  }

  let fullText = "";
  let stopReason: string | undefined;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedInputTokens: number | undefined;
  let sawUsage = false;

  const toolBlocks = new Map<number, { id: string; name: string; rawJson: string }>();

  await consumeSseResponse(response, (sse) => {
    const trimmed = sse.data.trim();
    if (!trimmed) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!isRecord(parsed)) return;

    const eventType = typeof parsed.type === "string" ? parsed.type : sse.event;

    if (eventType === "error") {
      const err = parsed.error;
      const msg =
        isRecord(err) && typeof err.message === "string"
          ? err.message
          : `${providerLabel} stream error`;
      throw new Error(msg);
    }

    if (eventType === "message_start" && isRecord(parsed.message)) {
      const msgUsage = parsed.message.usage;
      if (isRecord(msgUsage)) {
        sawUsage = true;
        if (typeof msgUsage.input_tokens === "number") {
          inputTokens = msgUsage.input_tokens;
        }
        if (typeof msgUsage.cache_read_input_tokens === "number") {
          cachedInputTokens = msgUsage.cache_read_input_tokens;
        }
      }
      return;
    }

    if (eventType === "content_block_start" && isRecord(parsed.content_block)) {
      const idx = typeof parsed.index === "number" ? parsed.index : toolBlocks.size;
      const block = parsed.content_block;
      if (block.type === "tool_use" && typeof block.name === "string") {
        toolBlocks.set(idx, {
          id: typeof block.id === "string" ? block.id : `call_anthropic_${idx + 1}`,
          name: block.name,
          rawJson: "",
        });
      }
      return;
    }

    if (eventType === "content_block_delta" && isRecord(parsed.delta)) {
      const idx = typeof parsed.index === "number" ? parsed.index : 0;
      const delta = parsed.delta;
      if (delta.type === "text_delta" && typeof delta.text === "string" && delta.text.length > 0) {
        fullText += delta.text;
        input.onTextDelta?.(delta.text);
      } else if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
        const active = toolBlocks.get(idx);
        if (active) {
          active.rawJson += delta.partial_json;
        }
      }
      return;
    }

    if (eventType === "message_delta") {
      if (isRecord(parsed.delta) && typeof parsed.delta.stop_reason === "string") {
        stopReason = parsed.delta.stop_reason;
      }
      if (isRecord(parsed.usage) && typeof parsed.usage.output_tokens === "number") {
        sawUsage = true;
        outputTokens = parsed.usage.output_tokens;
      }
    }
  });

  const toolCalls: Array<MobileLlmToolCall> = [...toolBlocks.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([, block]) => ({
      id: block.id,
      name: block.name,
      arguments: parseJsonObjectSafe(block.rawJson),
      rawArguments: block.rawJson,
    }));

  const usage: MobileLlmUsage | undefined = sawUsage
    ? {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
      }
    : undefined;

  return {
    text: fullText,
    toolCalls,
    ...(usage !== undefined ? { usage } : {}),
    ...(stopReason !== undefined ? { stopReason } : {}),
  };
}

export async function streamMobileLlmCompletion(
  input: StreamMobileLlmCompletionInput,
): Promise<MobileLlmStreamResult> {
  const fetchFn = input.fetchFn ?? (await resolveDefaultFetch());
  switch (input.provider) {
    case "gemini":
      return streamGeminiCompletion(input, fetchFn);
    case "anthropic":
      return streamAnthropicCompletion(input, fetchFn);
    case "openai":
      if (input.authMode === "oauth") {
        return streamOpenAiCodexResponsesCompletion(input, fetchFn);
      }
      return streamOpenAiCompatibleCompletion(input, fetchFn);
    case "copilot": {
      const apiKind = resolveCopilotApiKind(input.model, input.supportedEndpoints);
      if (apiKind === "anthropic-messages") {
        return streamAnthropicCompletion(input, fetchFn);
      }
      if (apiKind === "openai-responses") {
        return streamCopilotResponsesCompletion(input, fetchFn);
      }
      return streamOpenAiCompatibleCompletion(input, fetchFn);
    }
    case "xai":
    case "kimi":
    case "openrouter":
    case "custom":
      return streamOpenAiCompatibleCompletion(input, fetchFn);
  }
}

export async function testMobileProviderConnection(
  input: TestMobileProviderConnectionInput,
): Promise<TestMobileProviderConnectionResult> {
  const startedAt = Date.now();
  try {
    await streamMobileLlmCompletion({
      provider: input.provider,
      apiKey: input.apiKey,
      authMode: input.authMode,
      oauthAccountId: input.oauthAccountId,
      baseUrl: input.baseUrl,
      model: input.model,
      supportedEndpoints: input.supportedEndpoints,
      systemPrompt: "Reply with a single word: ok",
      messages: [{ role: "user", content: [{ type: "text", text: "ok" }] }],
      maxTokens: usesMaxCompletionTokens(input.provider, input.model) ? 64 : 16,
      signal: input.signal,
      fetchFn: input.fetchFn,
    });
    return {
      ok: true,
      latencyMs: Math.max(0, Date.now() - startedAt),
      model: input.model,
    };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
