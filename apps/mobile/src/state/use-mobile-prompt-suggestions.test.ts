import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import {
  EMPTY_TERMINAL_BUFFER_STATE,
  type SystemMonitorTerminalAtoms,
  type TerminalBufferState,
} from "@t3tools/client-runtime/state/terminal";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import {
  buildClientSuggestionTerminalPlan,
  clientPromptSuggestionCacheKey,
  createClientPromptSuggestionCache,
  createClientPromptSuggestionCoordinator,
  decodeUtf8Base64,
  encodeUtf8Base64,
  extractClientSuggestionFrame,
  generateClientPromptSuggestions,
  runTerminalOneShotSuggestion,
} from "./use-mobile-prompt-suggestions";

const envId = EnvironmentId.make("env-mac");
const threadId = ThreadId.make("thread-1");
const projectId = ProjectId.make("proj-1");
const runId = RunId.make("run-1");

function makeReadyProvider(input: {
  readonly instanceId: string;
  readonly driver: string;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(input.instanceId),
    driver: ProviderDriverKind.make(input.driver),
    enabled: true,
    installed: true,
    version: "2.1.40",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-26T00:00:00.000Z",
    availability: "available",
    supportsTextGeneration: true,
    models: input.models.map((model) => ({
      ...model,
      isCustom: false,
      capabilities: null,
    })),
    slashCommands: [],
    skills: [],
  } as ServerProvider;
}

function makeConfig(providers: ReadonlyArray<ServerProvider>): ServerConfig {
  return {
    environment: {
      environmentId: envId,
      label: "Mac",
      platform: { os: "darwin", arch: "arm64" },
      serverVersion: "0.2.0",
      capabilities: {},
    },
    cwd: "/workspace/app",
    keybindingsConfigPath: "/tmp/keybindings.json",
    keybindings: [],
    issues: [],
    providers: [...providers],
    availableEditors: [],
    settings: { ...DEFAULT_SERVER_SETTINGS },
  } as unknown as ServerConfig;
}

describe("UTF-8 Base64 codec", () => {
  it("round-trips ASCII, Japanese, Korean, Chinese, and emoji safely", () => {
    const sample = '["ビルドを確認して 🚀", "変更差分を見せて", "테스트 실행", "查看改动"]';
    const encoded = encodeUtf8Base64(sample);
    expect(encoded).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(decodeUtf8Base64(encoded)).toBe(sample);
    expect(decodeUtf8Base64(`${encoded.slice(0, 12)}\r\n${encoded.slice(12)}`)).toBe(sample);
    expect(decodeUtf8Base64("not!valid")).toBeNull();
  });
});

describe("terminal one-shot plan & frame extraction", () => {
  const claudeCandidate = {
    driver: "claudeAgent" as const,
    instanceId: ProviderInstanceId.make("claudeAgent"),
    binaryPath: "claude",
    homePath: null,
    model: "haiku",
    supportsNoSessionPersistence: true,
  };
  const codexCandidate = {
    driver: "codex" as const,
    instanceId: ProviderInstanceId.make("codex"),
    binaryPath: "codex",
    homePath: "/Users/dev/.codex",
    model: "gpt-6-luna",
    supportsNoSessionPersistence: true,
  };

  it("builds chunked POSIX plans that hide markers from shell echo and disable history/hooks", () => {
    const plan = buildClientSuggestionTerminalPlan({
      os: "darwin",
      candidate: claudeCandidate,
      prompt: "User asked: $(rm -rf /) `whoami` '日本語テスト'",
      nonce: "abc12345",
    });
    expect(plan).not.toBeNull();
    expect(plan!.launchCommand).toContain("unset HISTFILE");
    expect(plan!.bodyChunks.join("")).not.toContain("@@GCPS:abc12345:");
    expect(plan!.bodyChunks.join("")).not.toContain("$(rm -rf /)");
    for (const chunk of plan!.bodyChunks) {
      expect(chunk.length).toBeLessThanOrEqual(220);
    }

    const b64Chunks = plan!.bodyChunks.slice(1, -2).join("");
    const decodedScript = decodeUtf8Base64(b64Chunks);
    expect(decodedScript).toContain("--no-session-persistence");
    expect(decodedScript).toContain("--tools ''");
    expect(decodedScript).toContain("unset CLAUDECODE");
    expect(decodedScript).toContain("trap 'rm -rf \"$__d\"' EXIT");
  });

  it("builds Windows PowerShell plans with UTF-8 encoding and safe quoting", () => {
    const plan = buildClientSuggestionTerminalPlan({
      os: "windows",
      candidate: codexCandidate,
      prompt: "日本語テスト",
      nonce: "win98765",
    });
    expect(plan).not.toBeNull();
    expect(plan!.launchCommand).toContain("[Console]::In.ReadLine()");
    expect(plan!.bodyChunks.join("")).not.toContain("@@GCPS:win98765:");

    const b64Chunks = plan!.bodyChunks.slice(0, -2).join("");
    const decodedScript = decodeUtf8Base64(b64Chunks);
    expect(decodedScript).toContain("Text.UTF8Encoding($false)");
    expect(decodedScript).toContain("CODEX_HOME='/Users/dev/.codex'");
    expect(decodedScript).toContain("'--ephemeral'");
    expect(decodedScript).toContain("model_reasoning_effort='low'");
  });

  it("rejects unsupported OS or unsafe shell characters in binary/model/homePath", () => {
    expect(
      buildClientSuggestionTerminalPlan({
        os: "unknown",
        candidate: claudeCandidate,
        prompt: "hi",
        nonce: "abc12345",
      }),
    ).toBeNull();
    expect(
      buildClientSuggestionTerminalPlan({
        os: "darwin",
        candidate: { ...claudeCandidate, binaryPath: "claude\nrm -rf /" },
        prompt: "hi",
        nonce: "abc12345",
      }),
    ).toBeNull();
  });

  it("extracts framed Base64 payloads and error frames while ignoring ANSI escapes", () => {
    const payload = JSON.stringify({ result: '["テストを実行して", "差分を確認して"]' });
    const b64 = encodeUtf8Base64(payload);
    const raw =
      `\u001b[32muser@mac %\u001b[0m echo something\r\n` +
      `@@GCPS:n1234567:\r\n${b64.slice(0, 20)}\r\n${b64.slice(20)}\r\n:SPCG@@\r\n`;
    expect(extractClientSuggestionFrame(raw, "n1234567")).toEqual({
      kind: "ok",
      output: payload,
    });

    expect(
      extractClientSuggestionFrame("noise\n@@GCPS:n1234567:ERR:127:SPCG@@\n", "n1234567"),
    ).toEqual({
      kind: "error",
      code: "127",
    });

    expect(extractClientSuggestionFrame("@@GCPS:n1234567:partial", "n1234567")).toBeNull();
    expect(extractClientSuggestionFrame("@@GCPS:other999:abc:SPCG@@", "n1234567")).toBeNull();
  });
});

describe("LRU cache and global single-in-flight coordinator", () => {
  it("evicts least recently used keys and supports negative caching", () => {
    const cache = createClientPromptSuggestionCache(2);
    const k1 = clientPromptSuggestionCacheKey({
      environmentId: envId,
      threadId,
      runId: RunId.make("r1"),
      language: "ja",
    });
    const k2 = clientPromptSuggestionCacheKey({
      environmentId: envId,
      threadId,
      runId: RunId.make("r2"),
      language: "ja",
    });
    const k3 = clientPromptSuggestionCacheKey({
      environmentId: envId,
      threadId,
      runId: RunId.make("r3"),
      language: "ja",
    });

    cache.set(k1, {
      status: "ready",
      suggestions: [
        { runId: RunId.make("r1"), source: "provider", origin: "client", text: "テストして" },
      ],
    });
    cache.set(k2, { status: "empty" });
    // Touch k1 so k2 becomes oldest.
    expect(cache.get(k1)?.status).toBe("ready");
    cache.set(k3, { status: "empty" });

    expect(cache.size()).toBe(2);
    expect(cache.peek(k1)?.status).toBe("ready");
    expect(cache.peek(k2)).toBeUndefined();
    expect(cache.peek(k3)?.status).toBe("empty");
  });

  it("coalesces duplicate keys, aborts prior in-flight work on switch, and negative-caches failures", async () => {
    const coordinator = createClientPromptSuggestionCoordinator(
      createClientPromptSuggestionCache(16),
    );
    let abortedFirst = false;
    let firstRuns = 0;
    let resolveSecond!: (
      value: readonly {
        readonly runId: RunId;
        readonly source: "provider";
        readonly origin: "client";
        readonly text: string;
      }[],
    ) => void;

    const p1 = coordinator.request("k1", (signal) => {
      firstRuns += 1;
      return new Promise((resolve) => {
        signal.addEventListener("abort", () => {
          abortedFirst = true;
          resolve([]);
        });
      });
    });
    const p1Dup = coordinator.request("k1", async () => {
      firstRuns += 1;
      return [];
    });
    expect(firstRuns).toBe(1);
    expect(p1Dup).toBe(p1);

    const p2 = coordinator.request(
      "k2",
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve;
        }),
    );
    expect(abortedFirst).toBe(true);
    await p1;
    // Aborted request must NOT poison the cache for k1.
    expect(coordinator.cache.peek("k1")).toBeUndefined();

    const k2Result = [
      { runId, source: "provider" as const, origin: "client" as const, text: "Check logs" },
    ];
    resolveSecond(k2Result);
    expect(await p2).toEqual(k2Result);
    expect(coordinator.cache.peek("k2")).toEqual({ status: "ready", suggestions: k2Result });

    let failingRuns = 0;
    const failed = await coordinator.request("k-fail", async () => {
      failingRuns += 1;
      throw new Error("cli unavailable");
    });
    expect(failed).toEqual([]);
    expect(coordinator.cache.peek("k-fail")).toEqual({ status: "empty" });
    // Subsequent call hits negative cache without re-running.
    await coordinator.request("k-fail", async () => {
      failingRuns += 1;
      return k2Result;
    });
    expect(failingRuns).toBe(1);
  });
});

describe("generateClientPromptSuggestions cascade", () => {
  const claude = makeReadyProvider({
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    models: [{ slug: "claude-haiku-5-5", name: "Haiku" }],
  });
  const codex = makeReadyProvider({
    instanceId: "codex",
    driver: "codex",
    models: [{ slug: "gpt-6-luna", name: "Luna" }],
  });

  it("falls through from a failing first CLI candidate to the next ready candidate", async () => {
    const tried: string[] = [];
    const results = await generateClientPromptSuggestions({
      environmentId: envId,
      threadId,
      projectId,
      runId,
      serverConfig: makeConfig([claude, codex]),
      latestUserText: "実装して",
      latestAssistantText: "実装が完了しました。次にテストとビルドを実行しますか？",
      language: "ja",
      signal: new AbortController().signal,
      runner: async ({ candidate }) => {
        tried.push(candidate.driver);
        if (candidate.driver === "claudeAgent") return null;
        return '["テストとビルドを実行して", "変更差分を要約して"]';
      },
    });
    expect(tried).toEqual(["claudeAgent", "codex"]);
    expect(results).toEqual([
      { runId, source: "provider", origin: "client", text: "テストとビルドを実行して" },
      { runId, source: "provider", origin: "client", text: "変更差分を要約して" },
    ]);
  });

  it("stops immediately without falling back to canned templates when a model returns [] or all fail", async () => {
    const triedEmpty: string[] = [];
    const emptyReply = await generateClientPromptSuggestions({
      environmentId: envId,
      threadId,
      projectId,
      runId,
      serverConfig: makeConfig([claude, codex]),
      latestUserText: "ありがとう",
      latestAssistantText: "すべて完了しています。",
      language: "ja",
      signal: new AbortController().signal,
      runner: async ({ candidate }) => {
        triedEmpty.push(candidate.driver);
        return JSON.stringify({ type: "result", is_error: false, result: "[]" });
      },
    });
    expect(triedEmpty).toEqual(["claudeAgent"]);
    expect(emptyReply).toEqual([]);

    const allFailed = await generateClientPromptSuggestions({
      environmentId: envId,
      threadId,
      projectId,
      runId,
      serverConfig: makeConfig([claude, codex]),
      latestUserText: "Fix tests",
      latestAssistantText: "Fixed the test assertions. Want to run the full suite?",
      language: "en",
      signal: new AbortController().signal,
      runner: async () => null,
    });
    expect(allFailed).toEqual([]);
  });

  it("returns empty immediately when aborted or no CLI providers are ready", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(
      await generateClientPromptSuggestions({
        environmentId: envId,
        threadId,
        projectId,
        runId,
        serverConfig: makeConfig([claude]),
        latestUserText: "Hi",
        latestAssistantText: "Done, want to test?",
        language: "en",
        signal: controller.signal,
        runner: async () => '["Should never run"]',
      }),
    ).toEqual([]);

    expect(
      await generateClientPromptSuggestions({
        environmentId: envId,
        threadId,
        projectId,
        runId,
        serverConfig: makeConfig([]),
        latestUserText: "Hi",
        latestAssistantText: "Done, want to test?",
        language: "en",
        signal: new AbortController().signal,
        runner: async () => '["Should never run"]',
      }),
    ).toEqual([]);
  });
});

describe("runTerminalOneShotSuggestion end-to-end terminal lifecycle", () => {
  const makeChunk = (startOffset: number, data: string) => ({
    startOffset,
    data,
    byteLength: new TextEncoder().encode(data).byteLength,
  });

  it("opens a hidden terminal, streams chunks, decodes framed output, and closes with deleteHistory", async () => {
    const registry = AtomRegistry.make();
    const promptText = "user@mac % ";
    const bufferAtom = Atom.make<AsyncResult.AsyncResult<TerminalBufferState, unknown>>(
      AsyncResult.success<TerminalBufferState>({
        ...EMPTY_TERMINAL_BUFFER_STATE,
        status: "running" as const,
        version: 1,
        output: {
          ...EMPTY_TERMINAL_BUFFER_STATE.output,
          generation: 1,
          resetVersion: 1,
          nextOffset: promptText.length,
          chunks: [makeChunk(0, promptText)],
        },
      }),
    );

    const writtenChunks: string[] = [];
    const closedInputs: Array<{
      readonly threadId: string;
      readonly terminalId: string;
      readonly deleteHistory?: boolean;
    }> = [];
    let openedThreadId: string | null = null;
    let observedTerminalId: string | null = null;

    const terminalAtoms = {
      open: {
        label: "open",
        run: (
          _reg: AtomRegistry.AtomRegistry,
          target: { readonly input: { readonly threadId: string } },
        ) =>
          Effect.sync(() => {
            openedThreadId = target.input.threadId;
          }),
      },
      observe: ({ input }: { readonly input: { readonly terminalId: string } }) => {
        observedTerminalId = input.terminalId;
        return bufferAtom;
      },
      write: {
        label: "write",
        run: (
          _reg: AtomRegistry.AtomRegistry,
          target: { readonly input: { readonly data: string } },
        ) =>
          Effect.sync(() => {
            writtenChunks.push(target.input.data);
            if (target.input.data.includes("exit 0")) {
              const nonce = observedTerminalId!.replace("prompt-suggestion-", "");
              const payload = JSON.stringify({
                type: "result",
                is_error: false,
                result: '["実機で表示を確認して", "差分をコミットして"]',
              });
              const frame = `\r\n@@GCPS:${nonce}:\r\n${encodeUtf8Base64(payload)}\r\n:SPCG@@\r\n`;
              registry.set(
                bufferAtom,
                AsyncResult.success<TerminalBufferState>({
                  ...EMPTY_TERMINAL_BUFFER_STATE,
                  status: "running" as const,
                  version: 2,
                  output: {
                    ...EMPTY_TERMINAL_BUFFER_STATE.output,
                    generation: 1,
                    resetVersion: 1,
                    nextOffset: promptText.length + frame.length,
                    chunks: [makeChunk(0, promptText), makeChunk(promptText.length, frame)],
                  },
                }),
              );
            }
          }),
      },
      close: {
        label: "close",
        run: (
          _reg: AtomRegistry.AtomRegistry,
          target: {
            readonly input: {
              readonly threadId: string;
              readonly terminalId?: string | undefined;
              readonly deleteHistory?: boolean | undefined;
            };
          },
        ) =>
          Effect.sync(() => {
            closedInputs.push({
              threadId: target.input.threadId,
              terminalId: target.input.terminalId ?? "",
              ...(target.input.deleteHistory !== undefined
                ? { deleteHistory: target.input.deleteHistory }
                : {}),
            });
          }),
      },
    } as unknown as SystemMonitorTerminalAtoms;

    const output = await runTerminalOneShotSuggestion({
      registry,
      terminalAtoms,
      environmentId: envId,
      cwd: "/workspace/app",
      os: "darwin",
      candidate: {
        driver: "claudeAgent",
        instanceId: ProviderInstanceId.make("claudeAgent"),
        binaryPath: "claude",
        homePath: null,
        model: "haiku",
        supportsNoSessionPersistence: true,
      },
      prompt: "Suggest next prompt in Japanese",
      signal: new AbortController().signal,
      timeoutMs: 5_000,
    });

    expect(openedThreadId).toBe("__glasscode_prompt_suggestion__");
    expect(writtenChunks.length).toBeGreaterThanOrEqual(4);
    expect(output).toContain("実機で表示を確認して");
    expect(closedInputs).toHaveLength(1);
    expect(closedInputs[0]?.deleteHistory).toBe(true);
    expect(closedInputs[0]?.threadId).toBe("__glasscode_prompt_suggestion__");
  });

  it("closes the hidden terminal with deleteHistory when aborted mid-flight", async () => {
    const registry = AtomRegistry.make();
    const bufferAtom = Atom.make<AsyncResult.AsyncResult<TerminalBufferState, unknown>>(
      AsyncResult.success<TerminalBufferState>({
        ...EMPTY_TERMINAL_BUFFER_STATE,
        status: "running" as const,
        version: 1,
      }),
    );
    const closedInputs: Array<{ readonly deleteHistory?: boolean }> = [];
    const controller = new AbortController();

    const terminalAtoms = {
      open: { label: "open", run: () => Effect.void },
      observe: () => bufferAtom,
      write: {
        label: "write",
        run: () =>
          Effect.sync(() => {
            controller.abort();
          }),
      },
      close: {
        label: "close",
        run: (
          _reg: AtomRegistry.AtomRegistry,
          target: { readonly input: { readonly deleteHistory?: boolean | undefined } },
        ) =>
          Effect.sync(() => {
            closedInputs.push(
              target.input.deleteHistory !== undefined
                ? { deleteHistory: target.input.deleteHistory }
                : {},
            );
          }),
      },
    } as unknown as SystemMonitorTerminalAtoms;

    const output = await runTerminalOneShotSuggestion({
      registry,
      terminalAtoms,
      environmentId: envId,
      cwd: "/workspace/app",
      os: "darwin",
      candidate: {
        driver: "claudeAgent",
        instanceId: ProviderInstanceId.make("claudeAgent"),
        binaryPath: "claude",
        homePath: null,
        model: "haiku",
        supportsNoSessionPersistence: true,
      },
      prompt: "Test abort",
      signal: controller.signal,
      timeoutMs: 5_000,
    });

    expect(output).toBeNull();
    expect(closedInputs).toEqual([{ deleteHistory: true }]);
  });
});
