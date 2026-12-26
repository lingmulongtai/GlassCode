import { describe, expect, it } from "vite-plus/test";

import {
  createLazyExpoFetchResolver,
  resolveCopilotApiKind,
  streamMobileLlmCompletion,
  testMobileProviderConnection,
  usesMaxCompletionTokens,
} from "./llmStreamClient";
import { encodeBase64Url } from "./mobileHostOAuth";

function makeOpenAiJwt(accountId: string): string {
  const encoder = new TextEncoder();
  const header = encodeBase64Url(encoder.encode(JSON.stringify({ alg: "RS256" })));
  const payload = encodeBase64Url(
    encoder.encode(
      JSON.stringify({
        "https://api.openai.com/auth": { chatgpt_account_id: accountId },
      }),
    ),
  );
  return `${header}.${payload}.sig`;
}

function makeSseStreamResponse(chunks: ReadonlyArray<string>, status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "content-type": "text/event-stream" },
  });
}

function makeTextOnlySseResponse(fullText: string): Response {
  // Simulates React Native / Hermes fetch where response.body lacks getReader().
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    headers: new Headers({ "content-type": "text/event-stream" }),
    body: null,
    text: async () => fullText,
  } as unknown as Response;
}

describe("llmStreamClient", () => {
  it("streams Gemini text deltas, tool calls, inline screenshots, and usageMetadata", async () => {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return makeSseStreamResponse([
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: "Checking " }] } }],
        })}\n\n`,
        `data: ${JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  { text: "screen." },
                  {
                    functionCall: { name: "phone_tap", args: { x: 120, y: 340 } },
                    thoughtSignature: "sig-1",
                  },
                ],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 42,
            candidatesTokenCount: 15,
            totalTokenCount: 57,
            cachedContentTokenCount: 10,
          },
        })}\n\n`,
      ]);
    }) as typeof fetch;

    const deltas: Array<string> = [];
    const result = await streamMobileLlmCompletion({
      provider: "gemini",
      apiKey: "gm-secret",
      model: "gemini-2.5-pro",
      systemPrompt: "Be helpful",
      messages: [
        { role: "user", content: [{ type: "text", text: "Open settings" }] },
        {
          role: "assistant",
          text: "",
          toolCalls: [
            {
              id: "call_1",
              name: "phone_take_screenshot",
              arguments: {},
              rawArguments: "{}",
            },
          ],
        },
        {
          role: "tool",
          toolCallId: "call_1",
          toolName: "phone_take_screenshot",
          content: JSON.stringify({ ok: true }),
          image: { mimeType: "image/jpeg", base64Data: "AAAA" },
        },
      ],
      tools: [
        {
          name: "phone_tap",
          description: "Tap",
          parameters: { type: "object", properties: { x: { type: "number" } } },
        },
      ],
      fetchFn,
      onTextDelta: (delta) => deltas.push(delta),
    });

    expect(capturedUrl).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
    );
    expect(capturedHeaders["x-goog-api-key"]).toBe("gm-secret");
    expect(capturedBody.systemInstruction).toEqual({ parts: [{ text: "Be helpful" }] });
    const contents = capturedBody.contents as Array<{ role: string; parts: Array<unknown> }>;
    expect(contents[2]?.role).toBe("user");
    expect(contents[2]?.parts).toHaveLength(2);

    expect(deltas).toEqual(["Checking ", "screen."]);
    expect(result.text).toBe("Checking screen.");
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]).toMatchObject({
      name: "phone_tap",
      arguments: { x: 120, y: 340 },
      thoughtSignature: "sig-1",
    });
    expect(result.usage).toEqual({
      inputTokens: 42,
      outputTokens: 15,
      totalTokens: 57,
      cachedInputTokens: 10,
    });
  });

  it("accumulates incremental OpenAI delta.tool_calls across frames and supports OpenRouter headers", async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedUrl = "";

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return makeSseStreamResponse([
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "Let me " } }],
        })}\n\n`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content: "click that.",
                tool_calls: [
                  {
                    index: 0,
                    id: "call_abc",
                    type: "function",
                    function: { name: "phone_click_node", arguments: '{"tex' },
                  },
                ],
              },
            },
          ],
        })}\n\n`,
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [{ index: 0, function: { arguments: 't":"Send"}' } }],
              },
              finish_reason: "tool_calls",
            },
          ],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 25,
            total_tokens: 125,
          },
        })}\n\ndata: [DONE]\n\n`,
      ]);
    }) as typeof fetch;

    const deltas: Array<string> = [];
    const result = await streamMobileLlmCompletion({
      provider: "openrouter",
      apiKey: "or-key",
      model: "openai/gpt-5.4",
      systemPrompt: "System",
      messages: [{ role: "user", content: [{ type: "text", text: "Send it" }] }],
      fetchFn,
      onTextDelta: (d) => deltas.push(d),
    });

    expect(capturedUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(capturedHeaders.authorization).toBe("Bearer or-key");
    expect(capturedHeaders["HTTP-Referer"]).toBe("https://t3.codes");
    expect(capturedHeaders["X-Title"]).toBe("GlassCode Mobile Host");
    expect(deltas).toEqual(["Let me ", "click that."]);
    expect(result.text).toBe("Let me click that.");
    expect(result.toolCalls).toEqual([
      {
        id: "call_abc",
        name: "phone_click_node",
        arguments: { text: "Send" },
        rawArguments: '{"text":"Send"}',
      },
    ]);
    expect(result.usage).toEqual({
      inputTokens: 100,
      outputTokens: 25,
      totalTokens: 125,
    });
  });

  it("omits Authorization header for custom OpenAI-compatible server with empty apiKey and falls back to response.text()", async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedUrl = "";

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return makeTextOnlySseResponse(
        [
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}`,
          "",
          `data: ${JSON.stringify({ choices: [{ delta: { content: "local!" }, finish_reason: "stop" }] })}`,
          "",
          "data: [DONE]",
          "",
        ].join("\n"),
      );
    }) as typeof fetch;

    const deltas: Array<string> = [];
    const result = await streamMobileLlmCompletion({
      provider: "custom",
      apiKey: "",
      baseUrl: "http://100.64.0.5:8080/v1/",
      model: "local-model",
      systemPrompt: "Local helper",
      messages: [{ role: "user", content: [{ type: "text", text: "Hi" }] }],
      fetchFn,
      onTextDelta: (d) => deltas.push(d),
    });

    expect(capturedUrl).toBe("http://100.64.0.5:8080/v1/chat/completions");
    expect(capturedHeaders.authorization).toBeUndefined();
    expect(deltas).toEqual(["Hello ", "local!"]);
    expect(result.text).toBe("Hello local!");
  });

  it("streams Anthropic text_delta, input_json_delta, and message usage", async () => {
    let capturedHeaders: Record<string, string> = {};

    const fetchFn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return makeSseStreamResponse([
        `event: message_start\ndata: ${JSON.stringify({
          type: "message_start",
          message: { usage: { input_tokens: 60, cache_read_input_tokens: 12 } },
        })}\n\n`,
        `event: content_block_start\ndata: ${JSON.stringify({
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        })}\n\n`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Opening app." },
        })}\n\n`,
        `event: content_block_start\ndata: ${JSON.stringify({
          type: "content_block_start",
          index: 1,
          content_block: { type: "tool_use", id: "toolu_01", name: "phone_launch_app" },
        })}\n\n`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '{"app":' },
        })}\n\n`,
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '"Chrome"}' },
        })}\n\n`,
        `event: message_delta\ndata: ${JSON.stringify({
          type: "message_delta",
          delta: { stop_reason: "tool_use" },
          usage: { output_tokens: 20 },
        })}\n\n`,
      ]);
    }) as typeof fetch;

    const result = await streamMobileLlmCompletion({
      provider: "anthropic",
      apiKey: "ant-key",
      model: "claude-sonnet-4-6",
      systemPrompt: "Assistant",
      messages: [{ role: "user", content: [{ type: "text", text: "Launch Chrome" }] }],
      fetchFn,
    });

    expect(capturedHeaders["x-api-key"]).toBe("ant-key");
    expect(capturedHeaders["anthropic-version"]).toBe("2023-06-01");
    expect(result.text).toBe("Opening app.");
    expect(result.stopReason).toBe("tool_use");
    expect(result.toolCalls).toEqual([
      {
        id: "toolu_01",
        name: "phone_launch_app",
        arguments: { app: "Chrome" },
        rawArguments: '{"app":"Chrome"}',
      },
    ]);
    expect(result.usage).toEqual({
      inputTokens: 60,
      outputTokens: 20,
      totalTokens: 80,
      cachedInputTokens: 12,
    });
  });

  it("tests provider connection and reports latency or structured error", async () => {
    const okResult = await testMobileProviderConnection({
      provider: "openai",
      apiKey: "sk-test",
      model: "gpt-5.4-mini",
      fetchFn: (async () =>
        makeSseStreamResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\ndata: [DONE]\n\n`,
        ])) as typeof fetch,
    });
    expect(okResult.ok).toBe(true);
    if (okResult.ok) {
      expect(okResult.model).toBe("gpt-5.4-mini");
      expect(okResult.latencyMs).toBeGreaterThanOrEqual(0);
    }

    const failResult = await testMobileProviderConnection({
      provider: "openai",
      apiKey: "bad-key",
      model: "gpt-5.4-mini",
      fetchFn: (async () =>
        new Response(JSON.stringify({ error: { message: "Incorrect API key" } }), {
          status: 401,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
    });
    expect(failResult.ok).toBe(false);
    if (!failResult.ok) {
      expect(failResult.error).toContain("Incorrect API key");
    }
  });

  it("sends max_completion_tokens for OpenAI reasoning/GPT-5 models, max_tokens for legacy models, and omits stream_options for custom servers", async () => {
    expect(usesMaxCompletionTokens("openai", "gpt-5.4")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "GPT-5.4-mini")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "o1-preview")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "o3-mini")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "o4-mini")).toBe(true);
    expect(usesMaxCompletionTokens("openai", "gpt-4.1")).toBe(false);
    expect(usesMaxCompletionTokens("openrouter", "openai/gpt-5.4")).toBe(false);
    expect(usesMaxCompletionTokens("custom", "gpt-5")).toBe(false);

    const capturedBodies: Array<Record<string, unknown>> = [];
    const capturingFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
      return makeSseStreamResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      ]);
    }) as typeof fetch;

    await testMobileProviderConnection({
      provider: "openai",
      apiKey: "sk-test",
      model: "o4-mini",
      fetchFn: capturingFetch,
    });
    await testMobileProviderConnection({
      provider: "openai",
      apiKey: "sk-test",
      model: "gpt-4.1",
      fetchFn: capturingFetch,
    });
    await testMobileProviderConnection({
      provider: "custom",
      apiKey: "",
      baseUrl: "http://127.0.0.1:8080/v1",
      model: "local-llama",
      fetchFn: capturingFetch,
    });

    expect(capturedBodies[0]?.max_completion_tokens).toBe(64);
    expect(capturedBodies[0]?.max_tokens).toBeUndefined();
    expect(capturedBodies[0]?.stream_options).toEqual({ include_usage: true });

    expect(capturedBodies[1]?.max_tokens).toBe(16);
    expect(capturedBodies[1]?.max_completion_tokens).toBeUndefined();
    expect(capturedBodies[1]?.stream_options).toEqual({ include_usage: true });

    expect(capturedBodies[2]?.max_tokens).toBe(16);
    expect(capturedBodies[2]?.max_completion_tokens).toBeUndefined();
    expect(capturedBodies[2]?.stream_options).toBeUndefined();
  });

  it("normalizes Gemini custom baseUrl with trailing /v1beta to avoid duplicated path segments", async () => {
    const capturedUrls: Array<string> = [];
    const capturingFetch = (async (input: RequestInfo | URL) => {
      capturedUrls.push(String(input));
      return makeSseStreamResponse([
        `data: ${JSON.stringify({
          candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }],
        })}\n\n`,
      ]);
    }) as typeof fetch;

    for (const baseUrl of [
      "https://generativelanguage.googleapis.com/v1beta",
      "https://generativelanguage.googleapis.com/v1beta/",
      "https://proxy.example.com/gemini/v1beta/",
    ]) {
      await streamMobileLlmCompletion({
        provider: "gemini",
        apiKey: "gm-key",
        baseUrl,
        model: "gemini-2.5-flash",
        systemPrompt: "",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        fetchFn: capturingFetch,
      });
    }

    expect(capturedUrls).toEqual([
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
      "https://proxy.example.com/gemini/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    ]);
  });

  it("lazily resolves and caches expo/fetch when available and falls back to globalThis.fetch otherwise", async () => {
    const originalFetch = globalThis.fetch;
    const globalCalls: Array<string> = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      globalCalls.push(String(input));
      return makeSseStreamResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: "from-global" } }] })}\n\ndata: [DONE]\n\n`,
      ]);
    }) as typeof fetch;

    try {
      const fallbackResult = await streamMobileLlmCompletion({
        provider: "custom",
        apiKey: "",
        baseUrl: "http://127.0.0.1:8080/v1",
        model: "local-model",
        systemPrompt: "",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      });
      expect(fallbackResult.text).toBe("from-global");
      expect(globalCalls).toEqual(["http://127.0.0.1:8080/v1/chat/completions"]);

      let loadCount = 0;
      const expoCalls: Array<string> = [];
      const fakeExpoFetch = (async (input: RequestInfo | URL) => {
        expoCalls.push(String(input));
        return makeSseStreamResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { content: "from-expo" } }] })}\n\ndata: [DONE]\n\n`,
        ]);
      }) as typeof fetch;

      const resolveExpo = createLazyExpoFetchResolver(async () => {
        loadCount += 1;
        return { fetch: fakeExpoFetch };
      });
      const resolvedFirst = await resolveExpo();
      const resolvedSecond = await resolveExpo();
      expect(loadCount).toBe(1);
      expect(resolvedFirst).toBe(fakeExpoFetch);
      expect(resolvedSecond).toBe(fakeExpoFetch);

      const expoResult = await streamMobileLlmCompletion({
        provider: "openai",
        apiKey: "sk-expo",
        model: "gpt-5.4",
        systemPrompt: "",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        fetchFn: resolvedFirst,
      });
      expect(expoResult.text).toBe("from-expo");
      expect(expoCalls).toEqual(["https://api.openai.com/v1/chat/completions"]);

      let failingLoadCount = 0;
      const resolveUnavailable = createLazyExpoFetchResolver(async () => {
        failingLoadCount += 1;
        throw new Error("ExpoFetchModule unavailable");
      });
      expect(await resolveUnavailable()).toBe(globalThis.fetch);
      expect(await resolveUnavailable()).toBe(globalThis.fetch);
      expect(failingLoadCount).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("streams OpenAI Codex Responses API SSE with chatgpt-account-id, tool calls, images, and usage", async () => {
    let capturedUrl = "";
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};
    const jwt = makeOpenAiJwt("acct_codex_99");

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return makeSseStreamResponse([
        `event: response.output_text.delta\ndata: ${JSON.stringify({
          type: "response.output_text.delta",
          delta: "Checking ",
        })}\n\n`,
        `event: response.output_text.delta\ndata: ${JSON.stringify({
          type: "response.output_text.delta",
          delta: "now.",
        })}\n\n`,
        `event: response.output_item.added\ndata: ${JSON.stringify({
          type: "response.output_item.added",
          output_index: 1,
          item: {
            type: "function_call",
            id: "fc_item_1",
            call_id: "call_codex_1",
            name: "phone_tap",
            arguments: "",
          },
        })}\n\n`,
        `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({
          type: "response.function_call_arguments.delta",
          item_id: "fc_item_1",
          output_index: 1,
          delta: '{"x":50,',
        })}\n\n`,
        `event: response.function_call_arguments.delta\ndata: ${JSON.stringify({
          type: "response.function_call_arguments.delta",
          item_id: "fc_item_1",
          output_index: 1,
          delta: '"y":80}',
        })}\n\n`,
        `event: response.output_item.done\ndata: ${JSON.stringify({
          type: "response.output_item.done",
          output_index: 1,
          item: {
            type: "function_call",
            id: "fc_item_1",
            call_id: "call_codex_1",
            name: "phone_tap",
            arguments: '{"x":50,"y":80}',
          },
        })}\n\n`,
        `event: response.completed\ndata: ${JSON.stringify({
          type: "response.completed",
          response: {
            status: "completed",
            usage: {
              input_tokens: 120,
              output_tokens: 30,
              total_tokens: 150,
              input_tokens_details: { cached_tokens: 40 },
            },
          },
        })}\n\n`,
      ]);
    }) as typeof fetch;

    const deltas: Array<string> = [];
    const result = await streamMobileLlmCompletion({
      provider: "openai",
      authMode: "oauth",
      apiKey: jwt,
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.3-codex",
      systemPrompt: "Control device safely",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Tap button" },
            { type: "image", mimeType: "image/png", base64Data: "iVBOR" },
          ],
        },
        {
          role: "assistant",
          text: "Looking",
          toolCalls: [
            {
              id: "call_prev",
              name: "phone_take_screenshot",
              arguments: {},
              rawArguments: "{}",
            },
          ],
        },
        {
          role: "tool",
          toolCallId: "call_prev",
          toolName: "phone_take_screenshot",
          content: '{"ok":true}',
          image: { mimeType: "image/jpeg", base64Data: "AAAA" },
        },
      ],
      tools: [
        {
          name: "phone_tap",
          description: "Tap",
          parameters: { type: "object", properties: { x: { type: "number" } } },
        },
      ],
      fetchFn,
      onTextDelta: (d) => deltas.push(d),
    });

    expect(capturedUrl).toBe("https://chatgpt.com/backend-api/codex/responses");
    expect(capturedHeaders.authorization).toBe(`Bearer ${jwt}`);
    expect(capturedHeaders["chatgpt-account-id"]).toBe("acct_codex_99");
    expect(capturedHeaders["OpenAI-Beta"]).toBe("responses=experimental");
    expect(capturedHeaders.originator).toBe("codex_cli_rs");
    expect(capturedBody.store).toBe(false);
    expect(capturedBody.stream).toBe(true);
    expect(capturedBody.instructions).toBe("Control device safely");
    expect(capturedBody.tool_choice).toBe("auto");
    expect(capturedBody.parallel_tool_calls).toBe(true);

    const inputItems = capturedBody.input as Array<Record<string, unknown>>;
    expect(inputItems).toHaveLength(4);
    expect(inputItems[0]?.role).toBe("user");
    expect(inputItems[1]?.type).toBe("message");
    expect(inputItems[2]?.type).toBe("function_call");
    expect(inputItems[3]).toEqual({
      type: "function_call_output",
      call_id: "call_prev",
      output: [
        { type: "input_text", text: '{"ok":true}' },
        { type: "input_image", detail: "auto", image_url: "data:image/jpeg;base64,AAAA" },
      ],
    });

    expect(deltas).toEqual(["Checking ", "now."]);
    expect(result.text).toBe("Checking now.");
    expect(result.stopReason).toBe("tool_calls");
    expect(result.toolCalls).toEqual([
      {
        id: "call_codex_1",
        name: "phone_tap",
        arguments: { x: 50, y: 80 },
        rawArguments: '{"x":50,"y":80}',
      },
    ]);
    expect(result.usage).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      totalTokens: 150,
      cachedInputTokens: 40,
    });

    const connTest = await testMobileProviderConnection({
      provider: "openai",
      authMode: "oauth",
      oauthAccountId: "acct_explicit",
      apiKey: "opaque-token",
      model: "gpt-5.4",
      fetchFn: (async (_u, init) => {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        expect(hdrs["chatgpt-account-id"]).toBe("acct_explicit");
        return makeSseStreamResponse([
          `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "ok" })}\n\n`,
          `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}\n\n`,
        ]);
      }) as typeof fetch,
    });
    expect(connTest.ok).toBe(true);
  });

  it("formats ChatGPT usage-limit errors cleanly on Codex Responses failures", async () => {
    const jwt = makeOpenAiJwt("acct_limit");
    await expect(
      streamMobileLlmCompletion({
        provider: "openai",
        authMode: "oauth",
        apiKey: jwt,
        model: "gpt-5.4",
        systemPrompt: "",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        fetchFn: (async () =>
          new Response(
            JSON.stringify({
              error: {
                code: "usage_limit_reached",
                plan_type: "PLUS",
                message: "Limit reached",
              },
            }),
            { status: 429, headers: { "content-type": "application/json" } },
          )) as typeof fetch,
      }),
    ).rejects.toThrow("You have hit your ChatGPT usage limit (plus plan).");
  });

  it("streams Anthropic OAuth with Bearer auth, Claude Code headers, and Claude Code system prefix", async () => {
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const fetchFn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return makeSseStreamResponse([
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "Claude OAuth works." },
        })}\n\n`,
      ]);
    }) as typeof fetch;

    const result = await streamMobileLlmCompletion({
      provider: "anthropic",
      apiKey: "sk-ant-oat01-secret-token",
      model: "claude-sonnet-4-6",
      systemPrompt: "Custom instructions",
      messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
      fetchFn,
    });

    expect(capturedHeaders.authorization).toBe("Bearer sk-ant-oat01-secret-token");
    expect(capturedHeaders["x-api-key"]).toBeUndefined();
    expect(capturedHeaders["anthropic-version"]).toBe("2023-06-01");
    expect(capturedHeaders["anthropic-beta"]).toBe("claude-code-20250219,oauth-2025-04-20");
    expect(capturedHeaders["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(capturedHeaders["user-agent"]).toBe("claude-cli/2.1.75");
    expect(capturedHeaders["x-app"]).toBe("cli");
    expect(capturedBody.system).toEqual([
      { type: "text", text: "You are Claude Code, Anthropic's official CLI for Claude." },
      { type: "text", text: "Custom instructions" },
    ]);
    expect(result.text).toBe("Claude OAuth works.");
  });

  it("routes GitHub Copilot models across /v1/messages, /responses, and /chat/completions with supportedEndpoints override", async () => {
    expect(resolveCopilotApiKind("claude-sonnet-4.6")).toBe("anthropic-messages");
    expect(resolveCopilotApiKind("claude-opus-4.6", ["/v1/messages", "/chat/completions"])).toBe(
      "anthropic-messages",
    );
    expect(resolveCopilotApiKind("claude-sonnet-4.6", ["/chat/completions"])).toBe(
      "openai-completions",
    );
    expect(resolveCopilotApiKind("grok-4.5")).toBe("openai-responses");
    expect(resolveCopilotApiKind("gpt-6.2-sol")).toBe("openai-responses");
    expect(resolveCopilotApiKind("gpt-5.3-codex")).toBe("openai-responses");
    expect(resolveCopilotApiKind("gpt-5.4-nano")).toBe("openai-responses");
    expect(resolveCopilotApiKind("gpt-5.6")).toBe("openai-responses");
    expect(resolveCopilotApiKind("mai-code-1")).toBe("openai-responses");
    expect(resolveCopilotApiKind("gemini-2.5-pro")).toBe("openai-completions");
    expect(resolveCopilotApiKind("gpt-5.4", ["/chat/completions", "/responses"])).toBe(
      "openai-completions",
    );
    expect(resolveCopilotApiKind("gemini-2.5-pro", ["/responses"])).toBe("openai-responses");
    expect(resolveCopilotApiKind("custom-anthropic", ["messages"])).toBe("anthropic-messages");

    const calls: Array<{
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      if (url.endsWith("/v1/messages")) {
        return makeSseStreamResponse([
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "Claude via Copilot" },
          })}\n\n`,
        ]);
      }
      if (url.endsWith("/responses")) {
        return makeSseStreamResponse([
          `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "Responses via Copilot" })}\n\n`,
          `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}\n\n`,
        ]);
      }
      return makeSseStreamResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: "Chat via Copilot" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      ]);
    }) as typeof fetch;

    const claudeRes = await streamMobileLlmCompletion({
      provider: "copilot",
      authMode: "oauth",
      apiKey: "tid=1;proxy-ep=proxy.individual.githubcopilot.com",
      baseUrl: "https://api.individual.githubcopilot.com",
      model: "claude-sonnet-4.6",
      systemPrompt: "Help",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Describe" },
            { type: "image", mimeType: "image/jpeg", base64Data: "AAAA" },
          ],
        },
        { role: "assistant", text: "Sure" },
      ],
      fetchFn,
    });
    expect(claudeRes.text).toBe("Claude via Copilot");
    expect(calls[0]?.url).toBe("https://api.individual.githubcopilot.com/v1/messages");
    expect(calls[0]?.headers.authorization).toBe(
      "Bearer tid=1;proxy-ep=proxy.individual.githubcopilot.com",
    );
    expect(calls[0]?.headers["x-api-key"]).toBeUndefined();
    expect(calls[0]?.headers["anthropic-version"]).toBe("2023-06-01");
    expect(calls[0]?.headers["anthropic-dangerous-direct-browser-access"]).toBe("true");
    expect(calls[0]?.headers["anthropic-beta"]).toBeUndefined();
    expect(calls[0]?.headers["x-app"]).toBeUndefined();
    expect(calls[0]?.headers["Copilot-Integration-Id"]).toBe("vscode-chat");
    expect(calls[0]?.headers["X-GitHub-Api-Version"]).toBe("2026-06-01");
    expect(calls[0]?.headers["openai-intent"]).toBe("conversation-panel");
    expect(calls[0]?.headers["x-initiator"]).toBe("agent");
    expect(calls[0]?.headers["copilot-vision-request"]).toBe("true");
    expect(calls[0]?.body.system).toBe("Help");

    const grokRes = await streamMobileLlmCompletion({
      provider: "copilot",
      authMode: "oauth",
      apiKey: "tid=2;proxy-ep=proxy.enterprise.githubcopilot.com",
      baseUrl: "https://api.enterprise.githubcopilot.com",
      model: "grok-4.5",
      systemPrompt: "Code",
      messages: [{ role: "user", content: [{ type: "text", text: "Write fn" }] }],
      fetchFn,
    });
    expect(grokRes.text).toBe("Responses via Copilot");
    expect(calls[1]?.url).toBe("https://api.enterprise.githubcopilot.com/responses");
    expect(calls[1]?.headers["x-initiator"]).toBe("user");
    expect(calls[1]?.headers["chatgpt-account-id"]).toBeUndefined();
    expect(calls[1]?.headers["OpenAI-Beta"]).toBeUndefined();
    expect(calls[1]?.headers["copilot-vision-request"]).toBeUndefined();
    expect(calls[1]?.headers["Copilot-Integration-Id"]).toBe("vscode-chat");

    const gpt6Res = await streamMobileLlmCompletion({
      provider: "copilot",
      authMode: "oauth",
      apiKey: "tid=3",
      model: "gpt-6.2-sol",
      systemPrompt: "Code",
      messages: [{ role: "user", content: [{ type: "text", text: "Solve" }] }],
      fetchFn,
    });
    expect(gpt6Res.text).toBe("Responses via Copilot");
    expect(calls[2]?.url).toBe("https://api.individual.githubcopilot.com/responses");
    expect(calls[2]?.headers["chatgpt-account-id"]).toBeUndefined();

    const geminiRes = await streamMobileLlmCompletion({
      provider: "copilot",
      authMode: "oauth",
      apiKey: "tid=4",
      model: "gemini-2.5-pro",
      systemPrompt: "Help",
      messages: [{ role: "user", content: [{ type: "text", text: "Hello" }] }],
      fetchFn,
    });
    expect(geminiRes.text).toBe("Chat via Copilot");
    expect(calls[3]?.url).toBe("https://api.individual.githubcopilot.com/chat/completions");

    // supportedEndpoints override routes Claude to /chat/completions and forwards via testMobileProviderConnection
    const overrideRes = await testMobileProviderConnection({
      provider: "copilot",
      authMode: "oauth",
      apiKey: "tid=5",
      model: "claude-sonnet-4.6",
      supportedEndpoints: ["/chat/completions"],
      fetchFn,
    });
    expect(overrideRes.ok).toBe(true);
    expect(calls[4]?.url).toBe("https://api.individual.githubcopilot.com/chat/completions");
  });

  it("sets GitHub Copilot x-initiator from the last message role (user on multi-turn user prompts, agent on tool continuations)", async () => {
    const initiators: Array<string | undefined> = [];
    const fetchFn = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      initiators.push(headers["x-initiator"]);
      return makeSseStreamResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      ]);
    }) as typeof fetch;

    // Turn 2 user message after assistant reply -> "user"
    await streamMobileLlmCompletion({
      provider: "copilot",
      authMode: "oauth",
      apiKey: "tid=turn2",
      model: "gemini-2.5-pro",
      systemPrompt: "Help",
      messages: [
        { role: "user", content: [{ type: "text", text: "First question" }] },
        { role: "assistant", text: "First answer" },
        { role: "user", content: [{ type: "text", text: "Follow-up question" }] },
      ],
      fetchFn,
    });

    // Tool continuation after assistant tool call -> "agent"
    await streamMobileLlmCompletion({
      provider: "copilot",
      authMode: "oauth",
      apiKey: "tid=tool",
      model: "gemini-2.5-pro",
      systemPrompt: "Help",
      messages: [
        { role: "user", content: [{ type: "text", text: "Check screen" }] },
        {
          role: "assistant",
          text: "",
          toolCalls: [
            {
              id: "call_1",
              name: "phone_tap",
              arguments: { x: 1, y: 2 },
              rawArguments: '{"x":1,"y":2}',
            },
          ],
        },
        {
          role: "tool",
          toolCallId: "call_1",
          toolName: "phone_tap",
          content: '{"ok":true}',
        },
      ],
      fetchFn,
    });

    expect(initiators).toEqual(["user", "agent"]);
  });

  it("streams xAI Grok and Kimi Code completions, capturing Kimi reasoning_content, sending KimiCLI User-Agent, and replaying reasoning_content on multi-turn & tool-call assistant messages", async () => {
    expect(usesMaxCompletionTokens("xai", "grok-4")).toBe(false);
    expect(usesMaxCompletionTokens("kimi", "kimi-for-coding")).toBe(false);

    const calls: Array<{
      url: string;
      headers: Record<string, string>;
      body: Record<string, unknown>;
    }> = [];
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      if (url.includes("api.kimi.com")) {
        return makeSseStreamResponse([
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "Step 1. " } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "Step 2." } }] })}\n\n`,
          `data: ${JSON.stringify({ choices: [{ delta: { content: "Final answer" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
        ]);
      }
      return makeSseStreamResponse([
        `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      ]);
    }) as typeof fetch;

    const xaiResult = await streamMobileLlmCompletion({
      provider: "xai",
      authMode: "oauth",
      apiKey: "xai-oauth-token",
      model: "grok-4",
      systemPrompt: "Be crisp",
      messages: [
        { role: "user", content: [{ type: "text", text: "hi" }] },
        { role: "assistant", text: "hello" },
        { role: "user", content: [{ type: "text", text: "again" }] },
      ],
      maxTokens: 128,
      fetchFn,
    });
    expect(xaiResult.text).toBe("ok");
    expect(xaiResult.reasoningContent).toBeUndefined();
    expect(calls[0]?.url).toBe("https://api.x.ai/v1/chat/completions");
    expect(calls[0]?.headers.authorization).toBe("Bearer xai-oauth-token");
    expect(calls[0]?.headers["User-Agent"]).toBeUndefined();
    expect(calls[0]?.body.max_tokens).toBe(128);
    expect(calls[0]?.body.max_completion_tokens).toBeUndefined();
    const xaiMessages = calls[0]?.body.messages as Array<Record<string, unknown>>;
    expect(xaiMessages[2]).not.toHaveProperty("reasoning_content");

    const kimiDeltas: Array<string> = [];
    const kimiResult = await streamMobileLlmCompletion({
      provider: "kimi",
      authMode: "oauth",
      apiKey: "kimi-oauth-token",
      model: "kimi-for-coding",
      systemPrompt: "Be crisp",
      messages: [
        { role: "user", content: [{ type: "text", text: "Turn 1" }] },
        { role: "assistant", text: "Reply 1", reasoningContent: "Thought 1" },
        { role: "user", content: [{ type: "text", text: "Use tool" }] },
        {
          role: "assistant",
          text: "",
          toolCalls: [
            {
              id: "call_kimi_1",
              name: "phone_tap",
              arguments: { x: 10, y: 20 },
              rawArguments: '{"x":10,"y":20}',
            },
          ],
        },
        {
          role: "tool",
          toolCallId: "call_kimi_1",
          toolName: "phone_tap",
          content: '{"ok":true}',
        },
      ],
      maxTokens: 256,
      fetchFn,
      onTextDelta: (d) => kimiDeltas.push(d),
    });
    expect(kimiDeltas).toEqual(["Final answer"]);
    expect(kimiResult.text).toBe("Final answer");
    expect(kimiResult.reasoningContent).toBe("Step 1. Step 2.");
    expect(calls[1]?.url).toBe("https://api.kimi.com/coding/v1/chat/completions");
    expect(calls[1]?.headers.authorization).toBe("Bearer kimi-oauth-token");
    expect(calls[1]?.headers["User-Agent"]).toBe("KimiCLI/1.0");
    expect(calls[1]?.body.max_tokens).toBe(256);
    expect(calls[1]?.body.max_completion_tokens).toBeUndefined();

    const kimiMessages = calls[1]?.body.messages as Array<Record<string, unknown>>;
    expect(kimiMessages[2]).toEqual({
      role: "assistant",
      content: "Reply 1",
      reasoning_content: "Thought 1",
    });
    expect(kimiMessages[4]).toMatchObject({
      role: "assistant",
      content: null,
      reasoning_content: "",
      tool_calls: [
        {
          id: "call_kimi_1",
          type: "function",
          function: { name: "phone_tap", arguments: '{"x":10,"y":20}' },
        },
      ],
    });
  });

  it("merges consecutive same-role Anthropic messages and Gemini contents to preserve strict role alternation after interrupted tool turns", async () => {
    let anthropicMessages: Array<{ role: string; content: Array<Record<string, unknown>> }> = [];
    let geminiContents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      if (url.includes("api.anthropic.com")) {
        anthropicMessages = body.messages as typeof anthropicMessages;
        return makeSseStreamResponse([
          `event: content_block_delta\ndata: ${JSON.stringify({
            type: "content_block_delta",
            index: 0,
            delta: { type: "text_delta", text: "ok-anthropic" },
          })}\n\n`,
        ]);
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        geminiContents = body.contents as typeof geminiContents;
        return makeSseStreamResponse([
          `data: ${JSON.stringify({
            candidates: [{ content: { parts: [{ text: "ok-gemini" }] }, finishReason: "STOP" }],
          })}\n\n`,
        ]);
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const history = [
      { role: "user" as const, content: [{ type: "text" as const, text: "First prompt" }] },
      {
        role: "assistant" as const,
        text: "Calling tool",
        toolCalls: [
          {
            id: "call_1",
            name: "memory_save",
            arguments: { content: "Note" },
            rawArguments: '{"content":"Note"}',
          },
        ],
      },
      {
        role: "tool" as const,
        toolCallId: "call_1",
        toolName: "memory_save",
        content: '{"ok":true}',
      },
      // Interrupted right after tool result -> user sends a follow-up before assistant replies.
      { role: "user" as const, content: [{ type: "text" as const, text: "Actually do X" }] },
      // Two consecutive assistant entries (e.g. partial + resumed reply).
      { role: "assistant" as const, text: "Part 1" },
      { role: "assistant" as const, text: "Part 2" },
      { role: "user" as const, content: [{ type: "text" as const, text: "Final question" }] },
    ];

    const antResult = await streamMobileLlmCompletion({
      provider: "anthropic",
      apiKey: "ant-key",
      model: "claude-sonnet-4-6",
      systemPrompt: "Assistant",
      messages: history,
      fetchFn,
    });
    expect(antResult.text).toBe("ok-anthropic");
    expect(anthropicMessages.map((m) => m.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
    expect(anthropicMessages[2]?.content).toEqual([
      { type: "tool_result", tool_use_id: "call_1", content: '{"ok":true}' },
      { type: "text", text: "Actually do X" },
    ]);
    expect(anthropicMessages[3]?.content).toEqual([
      { type: "text", text: "Part 1" },
      { type: "text", text: "Part 2" },
    ]);

    const gemResult = await streamMobileLlmCompletion({
      provider: "gemini",
      apiKey: "gm-key",
      model: "gemini-2.5-pro",
      systemPrompt: "Assistant",
      messages: history,
      fetchFn,
    });
    expect(gemResult.text).toBe("ok-gemini");
    expect(geminiContents.map((c) => c.role)).toEqual(["user", "model", "user", "model", "user"]);
    expect(geminiContents[2]?.parts).toEqual([
      { functionResponse: { name: "memory_save", response: { ok: true } } },
      { text: "Actually do X" },
    ]);
    expect(geminiContents[3]?.parts).toEqual([{ text: "Part 1" }, { text: "Part 2" }]);
  });
});
