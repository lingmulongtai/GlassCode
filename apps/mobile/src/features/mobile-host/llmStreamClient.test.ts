import { describe, expect, it } from "vite-plus/test";

import { streamMobileLlmCompletion, testMobileProviderConnection } from "./llmStreamClient";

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
});
