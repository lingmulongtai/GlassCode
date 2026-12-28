import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  bootstrapRemoteBearerSession,
  issueRemoteWebSocketTicket,
} from "@t3tools/client-runtime/authorization";
import {
  PrimaryConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { fetchRemoteEnvironmentDescriptor } from "@t3tools/client-runtime/environment";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import { BoardError, type BoardConfig } from "@t3tools/contracts/agentBoard";
import { EnvironmentAuthorizationError } from "@t3tools/contracts/auth";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import { afterEach, vi } from "vite-plus/test";

import * as RpcSession from "../../../../../packages/client-runtime/src/rpc/session.ts";
import { MobileHostEngine } from "./mobileHostEngine";
import {
  MOBILE_HOST_DEFAULT_PROJECT_ID,
  MobileHostStore,
  createMemoryMobileHostPersistence,
} from "./mobileHostStore";
import {
  createMobileHostEffectWebSocketConstructor,
  createMobileHostFetch,
  setActiveMobileHostEngine,
  setMobileHostBootstrapPromise,
} from "./mobileHostTransport";
import {
  MOBILE_HOST_LOOPBACK_ORIGIN,
  MOBILE_HOST_LOOPBACK_WS_ORIGIN,
  createDefaultMobileHostConfig,
  mobileHostProviderInstanceId,
  type PhoneAutomationBackend,
} from "./types";

const isBoardError = Schema.is(BoardError);
const isEnvironmentAuthorizationError = Schema.is(EnvironmentAuthorizationError);

function makePromiseGate(): {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
} {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeOpenAiSseResponse(input: {
  readonly text: string;
  readonly promptTokens?: number | undefined;
  readonly completionTokens?: number | undefined;
  readonly includeHallucinatedToolCall?: boolean | undefined;
}): Response {
  const promptTokens = input.promptTokens ?? 100;
  const completionTokens = input.completionTokens ?? 40;
  const encoder = new TextEncoder();
  const chunks: Array<string> = [];
  if (input.includeHallucinatedToolCall) {
    chunks.push(
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: "call_forbidden_1",
                  type: "function",
                  function: {
                    name: "phone_tap",
                    arguments: JSON.stringify({ x: 10, y: 20, reason: "forbidden" }),
                  },
                },
              ],
            },
          },
        ],
      })}\n\n`,
    );
  }
  const mid = Math.max(1, Math.floor(input.text.length / 2));
  chunks.push(
    `data: ${JSON.stringify({
      choices: [{ delta: { content: input.text.slice(0, mid) } }],
    })}\n\n`,
    `data: ${JSON.stringify({
      choices: [
        {
          delta: { content: input.text.slice(mid) },
          finish_reason: "stop",
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    })}\n\ndata: [DONE]\n\n`,
  );

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function createSpyPhoneBackend(toolInvocations: Array<string>): PhoneAutomationBackend {
  const record = (name: string) => {
    toolInvocations.push(name);
  };
  return {
    isPhoneAccessibilityEnabled: async () => {
      record("isPhoneAccessibilityEnabled");
      return true;
    },
    getPhoneDeviceState: async () => {
      record("getPhoneDeviceState");
      return { ok: true };
    },
    getPhoneScreenTree: async () => {
      record("getPhoneScreenTree");
      return { ok: true };
    },
    takePhoneScreenshot: async () => {
      record("takePhoneScreenshot");
      return { ok: true };
    },
    performPhoneTap: async () => {
      record("performPhoneTap");
      return { ok: true };
    },
    performPhoneLongPress: async () => {
      record("performPhoneLongPress");
      return { ok: true };
    },
    performPhoneSwipe: async () => {
      record("performPhoneSwipe");
      return { ok: true };
    },
    performPhoneClickNode: async () => {
      record("performPhoneClickNode");
      return { ok: true };
    },
    performPhoneSetText: async () => {
      record("performPhoneSetText");
      return { ok: true };
    },
    performPhoneGlobalAction: async () => {
      record("performPhoneGlobalAction");
      return { ok: true };
    },
    listPhoneApps: async () => {
      record("listPhoneApps");
      return [];
    },
    launchPhoneApp: async () => {
      record("launchPhoneApp");
      return { ok: true };
    },
    openPhoneUrl: async () => {
      record("openPhoneUrl");
      return { ok: true };
    },
  };
}

function makeSampleBoardConfig(patch?: Partial<BoardConfig>): BoardConfig {
  const modelSelection = {
    instanceId: mobileHostProviderInstanceId("openai"),
    model: "gpt-5.4",
  };
  return {
    projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
    goal: "Evaluate battery-friendly offline sync trade-offs",
    seats: [
      {
        id: "arch",
        role: "Systems architect analyzing sync protocol choices",
        modelSelection,
        writer: true,
        enabled: true,
      },
      {
        id: "sec",
        role: "Security reviewer checking token storage and revocation",
        modelSelection,
        writer: false,
        enabled: true,
      },
    ],
    budgets: [],
    deadline: 0,
    maxTurns: 8,
    reservePercent: 10,
    autoAssign: true,
    ...patch,
  };
}

function connectLoopbackRpcSession(pairingCode: string) {
  return Effect.gen(function* () {
    const descriptor = yield* fetchRemoteEnvironmentDescriptor({
      httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
      hedge: false,
    });
    const token = yield* bootstrapRemoteBearerSession({
      httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
      credential: pairingCode,
    });
    const ticket = yield* issueRemoteWebSocketTicket({
      httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
      bearerToken: token.access_token,
      use: "rpc",
    });
    const factory = yield* RpcSession.RpcSessionFactory;
    const prepared: PreparedConnection = {
      environmentId: descriptor.environmentId,
      label: descriptor.label,
      httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
      socketUrl: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws?wsTicket=${encodeURIComponent(Redacted.value(ticket.ticket))}`,
      httpAuthorization: { _tag: "Bearer", token: token.access_token },
      target: new PrimaryConnectionTarget({
        environmentId: descriptor.environmentId,
        label: descriptor.label,
        httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
        wsBaseUrl: MOBILE_HOST_LOOPBACK_WS_ORIGIN,
      }),
      descriptor,
    };
    return yield* factory.connect(prepared);
  });
}

afterEach(() => {
  vi.useRealTimers();
  setMobileHostBootstrapPromise(null);
  setActiveMobileHostEngine(null);
});

describe("MobileHostEngine agentBoard.command", () => {
  it.effect(
    "enforces authentication on agentBoard.command and rejects unauthenticated or revoked sessions",
    () =>
      Effect.gen(function* () {
        let clockMs = 1_770_000_000_000;
        const config = createDefaultMobileHostConfig({
          deviceName: "Pixel 9 Host",
          platform: "android",
          providers: {
            openai: { enabled: true, apiKey: "sk-board-auth" },
          },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));

        // 1. Unauthenticated WebSocket open is rejected with 4401 before any RPC can run.
        const closeCalls: Array<{ readonly code?: number; readonly reason?: string }> = [];
        const unauthAccepted = engine.handleWsOpen("unauth-client", {
          url: "ws://192.168.1.25:3774/ws",
          isLoopback: false,
          send: () => {
            throw new Error("Unauthenticated socket must not receive frames");
          },
          close: (code, reason) => {
            closeCalls.push({ code, reason });
          },
        });
        expect(unauthAccepted).toBe(false);
        expect(closeCalls).toEqual([{ code: 4401, reason: "Unauthorized" }]);

        // 2. Pair a remote client over OAuth token exchange, issue WS ticket, then revoke its token.
        const oauthRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.25:3774/oauth/token",
            path: "/oauth/token",
            query: "",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ subject_token: config.pairingCode }),
            remoteAddress: "192.168.1.50",
            isLoopback: false,
          }),
        );
        expect(oauthRes.status).toBe(200);
        const remoteToken = (JSON.parse(oauthRes.body) as { readonly access_token: string })
          .access_token;

        const ticketRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.25:3774/api/auth/websocket-ticket/rpc",
            path: "/api/auth/websocket-ticket/rpc",
            query: "",
            headers: { authorization: `Bearer ${remoteToken}` },
            body: "",
            remoteAddress: "192.168.1.50",
            isLoopback: false,
          }),
        );
        expect(ticketRes.status).toBe(200);
        const wsTicket = (JSON.parse(ticketRes.body) as { readonly ticket: string }).ticket;

        const remoteFrames: Array<unknown> = [];
        const remoteCloses: Array<number | undefined> = [];
        let firstReplyResolve!: () => void;
        const firstReplyPromise = new Promise<void>((resolve) => {
          firstReplyResolve = resolve;
        });
        let secondReplyResolve!: () => void;
        const secondReplyPromise = new Promise<void>((resolve) => {
          secondReplyResolve = resolve;
        });

        const accepted = engine.handleWsOpen("remote-client", {
          url: `ws://192.168.1.25:3774/ws?wsTicket=${encodeURIComponent(wsTicket)}`,
          isLoopback: false,
          send: (text) => {
            remoteFrames.push(JSON.parse(text));
            if (remoteFrames.length === 1) firstReplyResolve();
            if (remoteFrames.length === 2) secondReplyResolve();
          },
          close: (code) => {
            remoteCloses.push(code);
          },
        });
        expect(accepted).toBe(true);

        engine.handleWsMessage(
          "remote-client",
          JSON.stringify({
            _tag: "Request",
            id: "1",
            tag: WS_METHODS.agentBoardCommand,
            payload: { type: "list" },
          }),
        );
        yield* Effect.promise(() => firstReplyPromise);
        expect(remoteFrames[0]).toMatchObject({
          _tag: "Exit",
          requestId: "1",
          exit: { _tag: "Success", value: { boards: [] } },
        });

        // Revoke the remote bearer token and verify subsequent agentBoard.command fails with auth error.
        clockMs += 100;
        expect(store.revokeRemoteAccessToken(remoteToken)).toBe(true);
        engine.handleWsMessage(
          "remote-client",
          JSON.stringify({
            _tag: "Request",
            id: "2",
            tag: WS_METHODS.agentBoardCommand,
            payload: { type: "list" },
          }),
        );
        yield* Effect.promise(() => secondReplyPromise);
        const secondFrame = remoteFrames[1] as {
          readonly _tag: string;
          readonly exit: { readonly _tag: string; readonly cause?: unknown };
        };
        expect(secondFrame._tag).toBe("Exit");
        expect(secondFrame.exit._tag).toBe("Failure");
        expect(JSON.stringify(secondFrame.exit)).toContain("EnvironmentAuthorizationError");
        expect(remoteCloses).toContain(4401);

        // Verify typed error recognition helper stays wired.
        expect(
          isEnvironmentAuthorizationError(
            new EnvironmentAuthorizationError({
              message: "Authentication required.",
              requiredScope: "orchestration:operate",
            }),
          ),
        ).toBe(true);
      }),
  );

  it.effect(
    "forces no writers and no tools, tracks activeThreadId, merges intervening posts, reuses seat threads, and persists discussion history",
    () =>
      Effect.gen(function* () {
        let clockMs = 1_770_010_000_000;
        const persistence = createMemoryMobileHostPersistence();
        const phoneToolCalls: Array<string> = [];
        const capturedRequestBodies: Array<Record<string, unknown>> = [];

        const turn1Started = makePromiseGate();
        const releaseTurn1 = makePromiseGate();
        let llmCallIndex = 0;

        const fakeLlmFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
          llmCallIndex += 1;
          const callNo = llmCallIndex;
          const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
          capturedRequestBodies.push(parsedBody);

          if (callNo === 1) {
            turn1Started.resolve();
            await releaseTurn1.promise;
            clockMs += 250;
            return makeOpenAiSseResponse({
              text: "Offline delta queue looks best. @sec please audit token rotation.",
              promptTokens: 90,
              completionTokens: 35,
              includeHallucinatedToolCall: true,
            });
          }

          if (callNo === 2) {
            clockMs += 180;
            return makeOpenAiSseResponse({
              text: "Token revocation checks pass. @arch confirm conflict resolution?",
              promptTokens: 110,
              completionTokens: 30,
            });
          }

          clockMs += 120;
          return makeOpenAiSseResponse({
            text: "Confirmed: LWW per field with causal vector timestamps concludes the design.",
            promptTokens: 130,
            completionTokens: 28,
          });
        }) as typeof fetch;

        const hostConfig = createDefaultMobileHostConfig({
          deviceName: "Galaxy S25 Host",
          platform: "android",
          phoneAutomationEnabled: true,
          approvalMode: "auto",
          customInstructions: "Prefer concise bullet summaries.",
          providers: {
            openai: { enabled: true, apiKey: "sk-discussion-test" },
          },
        });
        const store = new MobileHostStore({
          initialConfig: hostConfig,
          persistence,
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          automationBackend: createSpyPhoneBackend(phoneToolCalls),
          fetchFn: fakeLlmFetch,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const runtimeLayer = Layer.mergeAll(
          layerRemoteHttpClient(
            createMobileHostFetch(async () => {
              throw new Error("Unexpected external network call");
            }),
          ),
          RpcSession.layer({}),
        ).pipe(
          Layer.provide(
            Layer.succeed(
              Socket.WebSocketConstructor,
              createMobileHostEffectWebSocketConstructor(),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const session = yield* connectLoopbackRpcSession(hostConfig.pairingCode);

          const invalid = makeSampleBoardConfig();
          const rejected = yield* Effect.flip(
            session.client[WS_METHODS.agentBoardCommand]({
              type: "start",
              id: "unknown-provider",
              config: {
                ...invalid,
                seats: invalid.seats.map((seat) => ({
                  ...seat,
                  modelSelection: {
                    ...seat.modelSelection,
                    instanceId: ProviderInstanceId.make("unknown-provider"),
                  },
                })),
              },
            }),
          );
          expect(rejected._tag).toBe("BoardError");
          expect(llmCallIndex).toBe(0);

          // Start board with seat[0].writer = true; mobile-host must force all writers to false.
          const started = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "start",
            id: "board-discuss-1",
            config: makeSampleBoardConfig(),
          });
          const liveBoard = started.boards[0]!;
          expect(liveBoard.id).toBe("board-discuss-1");
          expect(liveBoard.status).toBe("running");
          expect(liveBoard.config.seats.every((seat) => seat.writer === false)).toBe(true);
          expect(liveBoard.active).toBe("arch");
          expect(liveBoard.activeThreadId).toBeDefined();
          const archFirstThreadId = liveBoard.activeThreadId!;
          expect(store.getThreadRecord(archFirstThreadId)).toBeDefined();

          yield* Effect.promise(() => turn1Started.promise);

          // Post an intervening user message while @arch's first turn is still running.
          clockMs += 50;
          const afterUserPost = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "post",
            id: "board-discuss-1",
            text: "@sec verify offline revocation window too",
          });
          const midTurnBoard = afterUserPost.boards[0]!;
          expect(midTurnBoard.active).toBe("arch");
          expect(midTurnBoard.activeThreadId).toBe(archFirstThreadId);
          expect(midTurnBoard.posts).toHaveLength(1);
          expect(midTurnBoard.posts[0]).toMatchObject({
            id: "1",
            author: "user",
            text: "@sec verify offline revocation window too",
          });

          // Release @arch turn 1; board runs @sec turn 2, then @arch turn 3, then settles to "done".
          releaseTurn1.resolve();
          yield* Effect.promise(() => engine.waitForAgentBoard("board-discuss-1"));

          const finalSnapshot = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "list",
          });
          const completed = finalSnapshot.boards[0]!;
          expect(completed.status).toBe("done");
          expect(completed.active).toBeNull();
          expect(completed.activeThreadId).toBeUndefined();
          expect(completed.posts).toHaveLength(4);
          expect(completed.posts.map((post) => post.author)).toEqual([
            "user",
            "arch",
            "sec",
            "arch",
          ]);
          expect(completed.posts[1]?.tokens).toBe(125);
          expect(completed.posts[1]?.threadId).toBe(archFirstThreadId);
          expect(completed.posts[3]?.threadId).toBe(archFirstThreadId);
          expect(completed.posts[2]?.threadId).toBeDefined();
          expect(completed.posts[2]?.threadId).not.toBe(archFirstThreadId);

          // Rating an agent post persists cleanly; rating a user post fails with typed BoardError.
          clockMs += 10;
          const rated = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "rate",
            id: "board-discuss-1",
            postId: "2",
            rating: true,
          });
          expect(rated.boards[0]?.posts[1]?.rating).toBe(true);

          const badRate = yield* Effect.flip(
            session.client[WS_METHODS.agentBoardCommand]({
              type: "rate",
              id: "board-discuss-1",
              postId: "1",
              rating: false,
            }),
          );
          expect(isBoardError(badRate)).toBe(true);

          // Verify zero tools were sent or executed, even with phoneAutomationEnabled and a hallucinated tool_call.
          expect(phoneToolCalls).toEqual([]);
          expect(store.config.sharedMemory).toEqual([]);
          expect(capturedRequestBodies).toHaveLength(3);
          for (const body of capturedRequestBodies) {
            expect(body.tools).toBeUndefined();
            expect(body.tool_choice).toBeUndefined();
          }

          // Verify @arch's second turn reused its thread history and received the intervening user post + @sec's post.
          const thirdRequestMessages = capturedRequestBodies[2]?.messages as ReadonlyArray<{
            readonly role: string;
            readonly content: unknown;
          }>;
          expect(thirdRequestMessages.filter((msg) => msg.role === "assistant")).toHaveLength(1);
          const finalUserPrompt = JSON.stringify(thirdRequestMessages.at(-1)?.content ?? "");
          expect(finalUserPrompt).toContain("@user: @sec verify offline revocation window too");
          expect(finalUserPrompt).toContain("@sec: Token revocation checks pass.");
          expect(finalUserPrompt).not.toContain("Offline delta queue looks best.");
        }).pipe(Effect.provide(runtimeLayer), Effect.scoped);

        // Reload store from persistence and confirm completed board and posts survived intact.
        const reloadedStore = new MobileHostStore({
          persistence,
          now: () => clockMs,
        });
        yield* Effect.promise(() => reloadedStore.load());
        const persistedBoard = reloadedStore.getAgentBoardSnapshot().boards[0];
        expect(persistedBoard?.status).toBe("done");
        expect(persistedBoard?.posts).toHaveLength(4);
        expect(persistedBoard?.posts[1]?.rating).toBe(true);
      }),
  );

  it.effect(
    "aborts active inference on pause and stop, forces writer false on configure, and pauses unfinished boards on reboot",
    () =>
      Effect.gen(function* () {
        let clockMs = 1_770_020_000_000;
        const persistence = createMemoryMobileHostPersistence();

        let activeSignal: AbortSignal | undefined;
        let currentStarted = makePromiseGate();
        let rebootThreadId: string | undefined;

        const blockingLlmFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
          const signal = init?.signal ?? undefined;
          activeSignal = signal;
          currentStarted.resolve();
          return await new Promise<Response>((_resolve, reject) => {
            const onAbort = () => {
              reject(signal?.reason ?? new Error("Aborted"));
            };
            if (signal?.aborted) {
              onAbort();
              return;
            }
            signal?.addEventListener("abort", onAbort, { once: true });
          });
        }) as typeof fetch;

        const hostConfig = createDefaultMobileHostConfig({
          deviceName: "iPhone 17 Host",
          platform: "ios",
          providers: {
            openai: { enabled: true, apiKey: "sk-abort-test" },
          },
        });
        const store = new MobileHostStore({
          initialConfig: hostConfig,
          persistence,
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          fetchFn: blockingLlmFetch,
          now: () => clockMs,
        });
        setActiveMobileHostEngine(engine);

        const runtimeLayer = Layer.mergeAll(
          layerRemoteHttpClient(
            createMobileHostFetch(async () => {
              throw new Error("Unexpected external network call");
            }),
          ),
          RpcSession.layer({}),
        ).pipe(
          Layer.provide(
            Layer.succeed(
              Socket.WebSocketConstructor,
              createMobileHostEffectWebSocketConstructor(),
            ),
          ),
        );

        yield* Effect.gen(function* () {
          const session = yield* connectLoopbackRpcSession(hostConfig.pairingCode);

          // 1. Start board and abort on pause.
          const started = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "start",
            id: "board-control",
            config: makeSampleBoardConfig({ deadline: clockMs + 5_000 }),
          });
          expect(started.boards[0]?.status).toBe("running");
          expect(started.boards[0]?.active).toBe("arch");
          const interruptedPauseThreadId = started.boards[0]?.activeThreadId;
          expect(interruptedPauseThreadId).toBeDefined();

          yield* Effect.promise(() => currentStarted.promise);
          const pauseSignal = activeSignal!;
          expect(pauseSignal.aborted).toBe(false);

          clockMs += 100;
          const paused = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "pause",
            id: "board-control",
          });
          expect(pauseSignal.aborted).toBe(true);
          expect(paused.boards[0]).toMatchObject({
            status: "paused",
            active: null,
            activeThreadId: interruptedPauseThreadId,
            queue: ["arch", "sec"],
          });
          yield* Effect.promise(() => engine.waitForAgentBoard("board-control"));

          // 2. Configure while paused forces writer: false, then resume and abort on stop.
          currentStarted = makePromiseGate();
          clockMs += 100;
          const configured = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "configure",
            id: "board-control",
            config: makeSampleBoardConfig({
              deadline: 0,
              seats: makeSampleBoardConfig().seats.map((seat) => ({ ...seat, writer: true })),
            }),
          });
          expect(configured.boards[0]?.config.seats.every((seat) => seat.writer === false)).toBe(
            true,
          );
          yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "resume",
            id: "board-control",
          });
          yield* Effect.promise(() => currentStarted.promise);
          const stopSignal = activeSignal!;
          expect(stopSignal.aborted).toBe(false);

          clockMs += 50;
          const stopped = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "stop",
            id: "board-control",
          });
          expect(stopSignal.aborted).toBe(true);
          expect(stopped.boards[0]?.status).toBe("stopped");
          expect(stopped.boards[0]?.active).toBeNull();
          expect(stopped.boards[0]?.activeThreadId).toBeDefined();

          const resumeStoppedErr = yield* Effect.flip(
            session.client[WS_METHODS.agentBoardCommand]({
              type: "resume",
              id: "board-control",
            }),
          );
          expect(isBoardError(resumeStoppedErr)).toBe(true);

          // 3. Start an unfinished board, shut down the host mid-turn, and verify reboot pauses it.
          currentStarted = makePromiseGate();
          clockMs += 100;
          const runningBeforeReboot = yield* session.client[WS_METHODS.agentBoardCommand]({
            type: "start",
            id: "board-reboot",
            config: makeSampleBoardConfig(),
          });
          expect(runningBeforeReboot.boards[0]?.status).toBe("running");
          expect(runningBeforeReboot.boards[0]?.active).toBe("arch");
          rebootThreadId = runningBeforeReboot.boards[0]?.activeThreadId;
          expect(rebootThreadId).toBeDefined();
          yield* Effect.promise(() => currentStarted.promise);
        }).pipe(Effect.provide(runtimeLayer), Effect.scoped);

        // Simulate abrupt shutdown / reboot while "board-reboot" is persisted as "running".
        engine.dispose();
        setActiveMobileHostEngine(null);

        clockMs += 1_000;
        const rebootedStore = new MobileHostStore({
          persistence,
          now: () => clockMs,
        });
        yield* Effect.promise(() => rebootedStore.load());
        const rebootedEngine = new MobileHostEngine({
          store: rebootedStore,
          fetchFn: blockingLlmFetch,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => rebootedEngine.dispose()));

        const rebootedBoard = rebootedStore
          .getAgentBoardSnapshot()
          .boards.find((board) => board.id === "board-reboot");
        expect(rebootedBoard).toBeDefined();
        expect(rebootedBoard?.status).toBe("paused");
        expect(rebootedBoard?.active).toBeNull();
        expect(rebootedBoard?.activeThreadId).toBe(rebootThreadId);
        expect(rebootedBoard?.queue).toEqual(["arch", "sec"]);
        expect(rebootedBoard?.config.seats.every((seat) => seat.writer === false)).toBe(true);
      }),
  );

  it("aborts in-flight seat inference automatically at the board deadline without client polling", async () => {
    vi.useFakeTimers();
    try {
      let clockMs = 1_770_030_000_000;
      const persistence = createMemoryMobileHostPersistence();
      let activeSignal: AbortSignal | undefined;
      let resolveTurnStarted!: () => void;
      const turnStarted = new Promise<void>((resolve) => {
        resolveTurnStarted = resolve;
      });

      const blockingLlmFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const signal = init?.signal ?? undefined;
        activeSignal = signal;
        resolveTurnStarted();
        return await new Promise<Response>((_resolve, reject) => {
          const onAbort = () => {
            reject(signal?.reason ?? new Error("Aborted"));
          };
          if (signal?.aborted) {
            onAbort();
            return;
          }
          signal?.addEventListener("abort", onAbort, { once: true });
        });
      }) as typeof fetch;

      const hostConfig = createDefaultMobileHostConfig({
        deviceName: "Pixel 9 Deadline Host",
        platform: "android",
        providers: {
          openai: { enabled: true, apiKey: "sk-deadline-test" },
        },
      });
      const store = new MobileHostStore({
        initialConfig: hostConfig,
        persistence,
        now: () => clockMs,
      });
      const engine = new MobileHostEngine({
        store,
        fetchFn: blockingLlmFetch,
        now: () => clockMs,
      });

      try {
        const replies = new Map<string, unknown>();
        const waiters = new Map<string, () => void>();
        const accepted = engine.handleWsOpen("loopback-deadline-client", {
          url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
          headers: { authorization: `Bearer ${hostConfig.loopbackToken}` },
          isLoopback: true,
          send: (text) => {
            const parsed = JSON.parse(text) as { readonly requestId?: string };
            if (parsed.requestId !== undefined) {
              replies.set(parsed.requestId, parsed);
              waiters.get(parsed.requestId)?.();
            }
          },
          close: () => {},
        });
        expect(accepted).toBe(true);

        const callBoardRpc = async (requestId: string, payload: unknown) => {
          const done = new Promise<void>((resolve) => {
            waiters.set(requestId, resolve);
          });
          engine.handleWsMessage(
            "loopback-deadline-client",
            JSON.stringify({
              _tag: "Request",
              id: requestId,
              tag: WS_METHODS.agentBoardCommand,
              payload,
            }),
          );
          await done;
          return replies.get(requestId);
        };

        const deadline = clockMs + 500;
        await callBoardRpc("req-start", {
          type: "start",
          id: "board-deadline",
          config: makeSampleBoardConfig({ deadline }),
        });

        await turnStarted;
        expect(activeSignal?.aborted).toBe(false);

        clockMs = deadline;
        await vi.advanceTimersByTimeAsync(500);
        expect(activeSignal?.aborted).toBe(true);
        await engine.waitForAgentBoard("board-deadline");

        const snapshot = store.getAgentBoardSnapshot().boards[0]!;
        expect(snapshot).toMatchObject({
          id: "board-deadline",
          status: "paused",
          reason: "Deadline reached",
          active: null,
          queue: ["arch", "sec"],
        });
        expect(snapshot.activeThreadId).toBeDefined();
      } finally {
        engine.dispose();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects unconfigured on-device providers up front and rolls back when persistence save fails", async () => {
    const persistence = createMemoryMobileHostPersistence();
    const unconfiguredHost = createDefaultMobileHostConfig({
      deviceName: "Unconfigured Phone",
      platform: "android",
    });
    const unconfiguredStore = new MobileHostStore({
      initialConfig: unconfiguredHost,
      persistence,
      now: () => 1_770_050_000_000,
    });
    const unconfiguredEngine = new MobileHostEngine({
      store: unconfiguredStore,
      fetchFn: (async () => {
        throw new Error("Should not call fetch for unconfigured provider");
      }) as typeof fetch,
      now: () => 1_770_050_000_000,
    });
    try {
      const replies = new Map<string, unknown>();
      const waiters = new Map<string, () => void>();
      unconfiguredEngine.handleWsOpen("loopback-unconfigured", {
        url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
        headers: { authorization: `Bearer ${unconfiguredHost.loopbackToken}` },
        isLoopback: true,
        send: (text) => {
          const parsed = JSON.parse(text) as { readonly requestId?: string };
          if (parsed.requestId !== undefined) {
            replies.set(parsed.requestId, parsed);
            waiters.get(parsed.requestId)?.();
          }
        },
        close: () => {},
      });
      const done = new Promise<void>((resolve) => {
        waiters.set("req-unconfigured", resolve);
      });
      unconfiguredEngine.handleWsMessage(
        "loopback-unconfigured",
        JSON.stringify({
          _tag: "Request",
          id: "req-unconfigured",
          tag: WS_METHODS.agentBoardCommand,
          payload: {
            type: "start",
            id: "board-unconfigured",
            config: makeSampleBoardConfig(),
          },
        }),
      );
      await done;
      expect(JSON.stringify(replies.get("req-unconfigured"))).toContain("not configured");
      expect(unconfiguredStore.getAgentBoardSnapshot().boards).toHaveLength(0);
    } finally {
      unconfiguredEngine.dispose();
    }

    // Verify rollback before starting any worker when persistence.save fails.
    const failingPersistence = {
      ...createMemoryMobileHostPersistence(),
      writeText: async () => {
        throw new Error("Disk full");
      },
    };
    let fetchCalled = false;
    const configuredHost = createDefaultMobileHostConfig({
      deviceName: "Configured Phone",
      platform: "android",
      providers: {
        openai: { enabled: true, apiKey: "sk-rollback-test" },
      },
    });
    const failingStore = new MobileHostStore({
      initialConfig: configuredHost,
      persistence: failingPersistence,
      now: () => 1_770_050_000_000,
    });
    const failingEngine = new MobileHostEngine({
      store: failingStore,
      fetchFn: (async () => {
        fetchCalled = true;
        throw new Error("Should not launch turn after failed save");
      }) as typeof fetch,
      now: () => 1_770_050_000_000,
    });
    try {
      const replies = new Map<string, unknown>();
      const waiters = new Map<string, () => void>();
      failingEngine.handleWsOpen("loopback-save-fail", {
        url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
        headers: { authorization: `Bearer ${configuredHost.loopbackToken}` },
        isLoopback: true,
        send: (text) => {
          const parsed = JSON.parse(text) as { readonly requestId?: string };
          if (parsed.requestId !== undefined) {
            replies.set(parsed.requestId, parsed);
            waiters.get(parsed.requestId)?.();
          }
        },
        close: () => {},
      });
      const done = new Promise<void>((resolve) => {
        waiters.set("req-save-fail", resolve);
      });
      failingEngine.handleWsMessage(
        "loopback-save-fail",
        JSON.stringify({
          _tag: "Request",
          id: "req-save-fail",
          tag: WS_METHODS.agentBoardCommand,
          payload: {
            type: "start",
            id: "board-save-fail",
            config: makeSampleBoardConfig(),
          },
        }),
      );
      await done;
      expect(JSON.stringify(replies.get("req-save-fail"))).toContain("BoardError");
      expect(failingStore.getAgentBoardSnapshot().boards).toHaveLength(0);
      expect(failingEngine.hasActiveOrQueuedTurns()).toBe(false);
      expect(fetchCalled).toBe(false);
    } finally {
      failingEngine.dispose();
    }
  });
});
