import {
  bootstrapRemoteBearerSession,
  fetchRemoteSessionState,
  issueRemoteWebSocketTicket,
} from "@t3tools/client-runtime/authorization";
import {
  PrimaryConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { fetchRemoteEnvironmentDescriptor } from "@t3tools/client-runtime/environment";
import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import * as RpcSession from "../../../../../packages/client-runtime/src/rpc/session.ts";
import { CommandId, MessageId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { EnvironmentAuthInvalidError } from "@t3tools/contracts/environmentHttp";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";
import { afterEach } from "vite-plus/test";

import { MobileHostEngine } from "./mobileHostEngine";
import {
  MOBILE_HOST_DEFAULT_PROJECT_ID,
  MobileHostStore,
  createMemoryMobileHostPersistence,
} from "./mobileHostStore";
import {
  bindNativeMobileHostBridge,
  createMobileHostEffectWebSocketConstructor,
  createMobileHostFetch,
  createMobileHostWebSocketConstructor,
  isMobileHostLoopbackUrl,
  setActiveMobileHostEngine,
  type NativeMobileHostModuleCompatibility,
} from "./mobileHostTransport";
import {
  MOBILE_HOST_LOOPBACK_ORIGIN,
  MOBILE_HOST_LOOPBACK_WS_ORIGIN,
  createDefaultMobileHostConfig,
  mobileHostProviderInstanceId,
  type MobileHostHttpRequestEvent,
  type MobileHostWsCloseEvent,
  type MobileHostWsMessageEvent,
  type MobileHostWsOpenEvent,
  type NativeMobileHostBridge,
  type PhoneAutomationBackend,
} from "./types";

const isEnvironmentAuthInvalidError = Schema.is(EnvironmentAuthInvalidError);

function makeSseStreamResponse(chunks: ReadonlyArray<string>): Response {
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
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

function createFakePhoneBackend(clickedCalls: Array<unknown>): PhoneAutomationBackend {
  return {
    isPhoneAccessibilityEnabled: async () => true,
    getPhoneDeviceState: async () => ({
      ok: true,
      platform: "android",
      model: "Pixel 9 Pro",
      batteryLevel: 90,
      accessibilityEnabled: true,
    }),
    getPhoneScreenTree: async () => ({
      ok: true,
      packageName: "com.example.chat",
      nodeCount: 1,
      root: { nodeId: "n1", text: "Send" },
    }),
    takePhoneScreenshot: async () => ({
      ok: true,
      base64: Buffer.from("fake-jpeg-bytes").toString("base64"),
      mimeType: "image/jpeg",
      width: 720,
      height: 1600,
    }),
    performPhoneTap: async () => ({ ok: true, detail: "tapped" }),
    performPhoneLongPress: async () => ({ ok: true, detail: "long-pressed" }),
    performPhoneSwipe: async () => ({ ok: true, detail: "swiped" }),
    performPhoneClickNode: async (opts) => {
      clickedCalls.push(opts);
      return { ok: true, detail: `Clicked ${opts.text ?? opts.nodeId ?? "node"}` };
    },
    performPhoneSetText: async () => ({ ok: true, detail: "typed" }),
    performPhoneGlobalAction: async () => ({ ok: true, detail: "navigated" }),
    listPhoneApps: async () => [{ packageName: "com.example.chat", label: "Chat" }],
    launchPhoneApp: async () => ({ ok: true, detail: "launched" }),
    openPhoneUrl: async () => ({ ok: true, detail: "opened" }),
  };
}

afterEach(() => {
  setActiveMobileHostEngine(null);
});

describe("MobileHostEngine end-to-end with real @t3tools/client-runtime", () => {
  it.effect(
    "completes discovery, bearer auth, WS ticket, RpcSessionFactory, shell sync, approval gate, tool execution, and streaming final answer",
    () =>
      Effect.gen(function* () {
        const clickedCalls: Array<unknown> = [];
        let llmCallCount = 0;

        const fakeLlmFetch = (async () => {
          llmCallCount += 1;
          if (llmCallCount === 1) {
            return makeSseStreamResponse([
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_send_1",
                          type: "function",
                          function: {
                            name: "phone_click_node",
                            arguments: JSON.stringify({
                              text: "Send",
                              reason: "Send the draft message",
                            }),
                          },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
                usage: { prompt_tokens: 50, completion_tokens: 12, total_tokens: 62 },
              })}\n\ndata: [DONE]\n\n`,
            ]);
          }
          return makeSseStreamResponse([
            `data: ${JSON.stringify({
              choices: [{ delta: { content: "Message " } }],
            })}\n\n`,
            `data: ${JSON.stringify({
              choices: [
                {
                  delta: { content: "sent!" },
                  finish_reason: "stop",
                },
              ],
              usage: { prompt_tokens: 80, completion_tokens: 8, total_tokens: 88 },
            })}\n\ndata: [DONE]\n\n`,
          ]);
        }) as typeof fetch;

        const config = createDefaultMobileHostConfig({
          deviceName: "Pixel 9 Host",
          platform: "android",
          phoneAutomationEnabled: true,
          approvalMode: "smart",
          providers: {
            openai: { enabled: true, apiKey: "sk-mobile-test" },
          },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
        });
        const engine = new MobileHostEngine({
          store,
          automationBackend: createFakePhoneBackend(clickedCalls),
          fetchFn: fakeLlmFetch,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external network fetch");
        });
        const wsCtor = createMobileHostEffectWebSocketConstructor();
        const wrappedGlobalWs = createMobileHostWebSocketConstructor(globalThis.WebSocket);
        expect(
          isMobileHostLoopbackUrl(`${MOBILE_HOST_LOOPBACK_ORIGIN}/.well-known/t3/environment`),
        ).toBe(true);
        expect(isMobileHostLoopbackUrl("https://example.com")).toBe(false);
        expect(wrappedGlobalWs.OPEN).toBe(1);
        const nativeModuleCompatible: NativeMobileHostModuleCompatibility = true;
        expect(nativeModuleCompatible).toBe(true);

        const runtimeLayer = Layer.mergeAll(
          layerRemoteHttpClient(loopbackFetch),
          RpcSession.layer({}),
        ).pipe(Layer.provide(Layer.succeed(Socket.WebSocketConstructor, wsCtor)));

        yield* Effect.gen(function* () {
          // 1. Discover environment descriptor via real client-runtime
          const descriptor = yield* fetchRemoteEnvironmentDescriptor({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            hedge: false,
          });
          expect(descriptor.environmentId).toBe(config.environmentId);
          expect(descriptor.label).toBe("Pixel 9 Host");
          expect(descriptor.orchestrationProtocolVersion).toBe(2);
          expect(descriptor.platform.os).toBe("android");
          expect(descriptor.platform.machine).toBe("phone");
          expect(descriptor.capabilities.mobileHost).toBe(true);
          expect(descriptor.capabilities.mobilePhoneAutomation).toBe(true);

          // 2. Wrong pairing code fails with typed EnvironmentAuthInvalidError (401)
          const badAuth = yield* Effect.flip(
            bootstrapRemoteBearerSession({
              httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
              credential: "WRONG-CODE",
            }),
          );
          expect(isEnvironmentAuthInvalidError(badAuth)).toBe(true);

          // 3. Valid pairing code issues Bearer access token
          const token = yield* bootstrapRemoteBearerSession({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            credential: config.pairingCode,
          });
          expect(token.access_token).toBe(config.accessToken);
          expect(token.token_type).toBe("Bearer");

          // 4. Verify session state
          const sessionState = yield* fetchRemoteSessionState({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            bearerToken: token.access_token,
          });
          expect(sessionState.authenticated).toBe(true);

          // 5. Issue real WS ticket
          const ticket = yield* issueRemoteWebSocketTicket({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            bearerToken: token.access_token,
            use: "rpc",
          });

          // 6. Connect real RpcSessionFactory over loopback WS
          const factory = yield* RpcSession.RpcSessionFactory;
          const prepared: PreparedConnection = {
            environmentId: config.environmentId,
            label: descriptor.label,
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            socketUrl: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws?wsTicket=${encodeURIComponent(Redacted.value(ticket.ticket))}`,
            httpAuthorization: { _tag: "Bearer", token: token.access_token },
            target: new PrimaryConnectionTarget({
              environmentId: config.environmentId,
              label: descriptor.label,
              httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
              wsBaseUrl: MOBILE_HOST_LOOPBACK_WS_ORIGIN,
            }),
            descriptor,
          };
          const session = yield* factory.connect(prepared);

          // 7. Initial ServerConfig decodes cleanly
          const initialConfig = yield* session.initialConfig;
          expect(initialConfig.environment.environmentId).toBe(config.environmentId);
          expect(initialConfig.environment.capabilities.mobileHost).toBe(true);
          expect(initialConfig.environment.capabilities.mobilePhoneAutomation).toBe(true);
          const openaiProvider = initialConfig.providers.find(
            (p) => p.instanceId === mobileHostProviderInstanceId("openai"),
          );
          expect(openaiProvider?.status).toBe("ready");
          expect(openaiProvider?.enabled).toBe(true);
          yield* session.probe;

          // 8. subscribeShell emits snapshot + synchronized
          const shellItems = yield* session.client[ORCHESTRATION_V2_WS_METHODS.subscribeShell]({
            requestCompletionMarker: true,
          }).pipe(Stream.take(2), Stream.runCollect);
          const shellArr = [...shellItems];
          expect(shellArr[0]?.kind).toBe("snapshot");
          expect(shellArr[1]?.kind).toBe("synchronized");
          if (shellArr[0]?.kind === "snapshot") {
            expect(shellArr[0].snapshot.projects[0]?.id).toBe(MOBILE_HOST_DEFAULT_PROJECT_ID);
          }

          // 9. Launch a real thread with an initial prompt that triggers sensitive tool approval
          const threadId = ThreadId.make("thread:e2e-approval-1");
          const launched = yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:launch-1"),
            threadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "New thread",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:user-1"),
              text: "Please click Send in the chat app",
              attachments: [],
            },
          });
          expect(launched.threadId).toBe(threadId);
          expect(launched.projection.thread.title).toContain("Please click Send");

          // 10. Subscribe to thread stream and await pending runtimeRequest via Deferred
          const approvalRequestDeferred = yield* Deferred.make<RuntimeRequestId>();
          const subFiber = yield* session.client[ORCHESTRATION_V2_WS_METHODS.subscribeThread]({
            threadId,
            requestCompletionMarker: true,
            acceptTextDeltas: true,
          }).pipe(
            Stream.runForEach((item) => {
              if (item.kind === "snapshot") {
                const pending = item.projection.runtimeRequests.find((r) => r.status === "pending");
                return pending
                  ? Deferred.succeed(approvalRequestDeferred, pending.id).pipe(Effect.asVoid)
                  : Effect.void;
              }
              if (
                item.kind === "event" &&
                item.event.type === "runtime-request.updated" &&
                item.event.payload.status === "pending"
              ) {
                return Deferred.succeed(approvalRequestDeferred, item.event.payload.id).pipe(
                  Effect.asVoid,
                );
              }
              return Effect.void;
            }),
            Effect.forkScoped,
          );

          const pendingRequestId = yield* Deferred.await(approvalRequestDeferred);
          expect(clickedCalls).toHaveLength(0);

          // 11. Approve the pending runtime request via real dispatchCommand RPC
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "runtime-request.respond",
            commandId: CommandId.make("cmd:approve-1"),
            threadId,
            requestId: pendingRequestId,
            decision: "accept",
          });

          // Wait for the agent turn to finish streaming the final response
          yield* Effect.promise(() => engine.waitForActiveTurn(threadId));
          yield* Fiber.interrupt(subFiber);

          // 12. Verify backend tool actually ran and projection shows completed turn + final reply
          expect(clickedCalls).toEqual([
            { nodeId: undefined, text: "Send", resourceId: undefined },
          ]);
          const finalProjection = yield* session.client[
            ORCHESTRATION_V2_WS_METHODS.getThreadProjection
          ]({ threadId });
          expect(finalProjection.runs[0]?.status).toBe("completed");
          expect(finalProjection.providerTurns[0]?.tokenUsage?.usedTokens).toBe(150);
          const assistantMessages = finalProjection.messages.filter((m) => m.role === "assistant");
          expect(assistantMessages.at(-1)?.text).toBe("Message sent!");

          // 13. Update environmentName via server.updateSettings and confirm live update
          const updatedSettings = yield* session.client[WS_METHODS.serverUpdateSettings]({
            patch: { environmentName: "Renamed Pixel" },
          });
          expect(updatedSettings.environmentName).toBe("Renamed Pixel");
          expect(engine.store.config.deviceName).toBe("Renamed Pixel");
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "handles tool denial gracefully without executing the phone action and serves screenshot assets over HTTP",
    () =>
      Effect.gen(function* () {
        const clickedCalls: Array<unknown> = [];
        let callNum = 0;

        const fakeLlmFetch = (async () => {
          callNum += 1;
          if (callNum === 1) {
            return makeSseStreamResponse([
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_shot",
                          type: "function",
                          function: { name: "phone_take_screenshot", arguments: "{}" },
                        },
                        {
                          index: 1,
                          id: "call_del",
                          type: "function",
                          function: {
                            name: "phone_click_node",
                            arguments: JSON.stringify({ text: "Delete account" }),
                          },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
              })}\n\ndata: [DONE]\n\n`,
            ]);
          }
          return makeSseStreamResponse([
            `data: ${JSON.stringify({
              choices: [
                { delta: { content: "Understood, I did not delete it." }, finish_reason: "stop" },
              ],
            })}\n\ndata: [DONE]\n\n`,
          ]);
        }) as typeof fetch;

        const config = createDefaultMobileHostConfig({
          platform: "android",
          phoneAutomationEnabled: true,
          approvalMode: "smart",
          providers: { openai: { enabled: true, apiKey: "sk-test" } },
        });
        const persistence = createMemoryMobileHostPersistence();
        const store = new MobileHostStore({ initialConfig: config, persistence });
        const engine = new MobileHostEngine({
          store,
          automationBackend: createFakePhoneBackend(clickedCalls),
          fetchFn: fakeLlmFetch,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });

        // Bridge test: route an HTTP request through bindNativeMobileHostBridge
        let httpListener: ((e: MobileHostHttpRequestEvent) => void) | null = null;
        const bridgeResponseDeferred = yield* Deferred.make<{
          readonly requestId: string;
          readonly status: number;
          readonly body: string;
        }>();
        const fakeBridge: NativeMobileHostBridge = {
          isNativeMobileHostAvailable: () => true,
          startNativeMobileHostServer: async (port) => ({ running: true, port, clientCount: 0 }),
          stopNativeMobileHostServer: async () => undefined,
          getNativeMobileHostServerStatus: async () => ({
            running: true,
            port: 3774,
            clientCount: 0,
          }),
          respondNativeMobileHostHttp: (requestId, status, _headers, body) => {
            Deferred.doneUnsafe(bridgeResponseDeferred, Exit.succeed({ requestId, status, body }));
          },
          sendNativeMobileHostWsMessage: () => undefined,
          closeNativeMobileHostWsClient: () => undefined,
          subscribeNativeMobileHostHttpRequest: (listener) => {
            httpListener = listener;
            return { remove: () => undefined };
          },
          subscribeNativeMobileHostWsOpen: (_listener: (e: MobileHostWsOpenEvent) => void) => ({
            remove: () => undefined,
          }),
          subscribeNativeMobileHostWsMessage: (
            _listener: (e: MobileHostWsMessageEvent) => void,
          ) => ({
            remove: () => undefined,
          }),
          subscribeNativeMobileHostWsClose: (_listener: (e: MobileHostWsCloseEvent) => void) => ({
            remove: () => undefined,
          }),
          getNativeMobileHostNetworkInfo: async () => ({
            lanAddresses: ["192.168.1.42"],
            tailscaleAddresses: ["100.64.1.2"],
            port: 3774,
          }),
        };
        const unbind = bindNativeMobileHostBridge(engine, fakeBridge);
        httpListener!({
          requestId: "req-1",
          method: "GET",
          path: "/.well-known/t3/environment",
          query: "",
          headers: {},
          body: "",
        });
        const bridgeResponse = yield* Deferred.await(bridgeResponseDeferred);
        expect(bridgeResponse.status).toBe(200);
        const parsedDescriptor = JSON.parse(bridgeResponse.body) as {
          capabilities: { mobileHost: boolean; mobilePhoneAutomation: boolean };
        };
        expect(parsedDescriptor.capabilities.mobileHost).toBe(true);
        expect(parsedDescriptor.capabilities.mobilePhoneAutomation).toBe(true);
        unbind();

        // Launch thread via direct WS loopback to test screenshot + denial
        const threadId = ThreadId.make("thread:e2e-deny-1");
        const wsCtor = createMobileHostEffectWebSocketConstructor();
        const runtimeLayer = Layer.mergeAll(
          layerRemoteHttpClient(loopbackFetch),
          RpcSession.layer({}),
        ).pipe(Layer.provide(Layer.succeed(Socket.WebSocketConstructor, wsCtor)));

        yield* Effect.gen(function* () {
          const token = yield* bootstrapRemoteBearerSession({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            credential: config.pairingCode,
          });
          const ticket = yield* issueRemoteWebSocketTicket({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            bearerToken: token.access_token,
            use: "rpc",
          });
          const factory = yield* RpcSession.RpcSessionFactory;
          const session = yield* factory.connect({
            environmentId: config.environmentId,
            label: config.deviceName,
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            socketUrl: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws?wsTicket=${encodeURIComponent(Redacted.value(ticket.ticket))}`,
            httpAuthorization: { _tag: "Bearer", token: token.access_token },
            target: new PrimaryConnectionTarget({
              environmentId: config.environmentId,
              label: config.deviceName,
              httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
              wsBaseUrl: MOBILE_HOST_LOOPBACK_WS_ORIGIN,
            }),
          });
          yield* session.ready;

          const pendingApprovalDeferred = yield* Deferred.make<RuntimeRequestId>();
          const unsubPending = store.subscribeThread(threadId, (item) => {
            if (
              item.kind === "event" &&
              item.event.type === "runtime-request.updated" &&
              item.event.payload.status === "pending"
            ) {
              Deferred.doneUnsafe(pendingApprovalDeferred, Exit.succeed(item.event.payload.id));
            }
          });
          yield* Effect.addFinalizer(() => Effect.sync(unsubPending));

          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:launch-deny"),
            threadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Deny test",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:deny-1"),
              text: "Take a screenshot then delete account",
              attachments: [],
            },
          });

          const pendingId = yield* Deferred.await(pendingApprovalDeferred);

          // Decline the delete action
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "runtime-request.respond",
            commandId: CommandId.make("cmd:decline-1"),
            threadId,
            requestId: pendingId,
            decision: "decline",
            feedback: "Do not delete",
          });

          yield* Effect.promise(() => engine.waitForActiveTurn(threadId));
          const proj = yield* session.client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId,
          });
          expect(clickedCalls).toHaveLength(0);
          expect(proj.messages.at(-1)?.text).toBe("Understood, I did not delete it.");

          // Verify captured screenshot asset is retrievable over HTTP
          const shotItem = proj.turnItems.find(
            (i) => i.type === "dynamic_tool" && i.toolName === "phone_take_screenshot",
          );
          expect(shotItem?.type).toBe("dynamic_tool");
          const shotOutput =
            shotItem?.type === "dynamic_tool"
              ? (shotItem.output as { relativeUrl?: string })
              : undefined;
          expect(shotOutput?.relativeUrl).toMatch(/^\/api\/assets\/shot_/);

          const assetRes = yield* Effect.promise(() =>
            loopbackFetch(`${MOBILE_HOST_LOOPBACK_ORIGIN}${shotOutput!.relativeUrl!}`, {
              headers: { authorization: `Bearer ${token.access_token}` },
            }),
          );
          expect(assetRes.status).toBe(200);
          expect(assetRes.headers.get("content-type")).toBe("image/jpeg");
          const bytes = new Uint8Array(yield* Effect.promise(() => assetRes.arrayBuffer()));
          expect(Buffer.from(bytes).toString("utf8")).toBe("fake-jpeg-bytes");
        }).pipe(Effect.provide(runtimeLayer));

        // Verify store persistence round-trip reloads config, secrets, and threads
        const reloadedStore = new MobileHostStore({ persistence });
        yield* Effect.promise(() => reloadedStore.load());
        expect(reloadedStore.config.environmentId).toBe(config.environmentId);
        expect(reloadedStore.config.providers.openai.apiKey).toBe("sk-test");
        expect(reloadedStore.getThreadRecord(threadId)?.messages.at(-1)?.text).toBe(
          "Understood, I did not delete it.",
        );
      }).pipe(Effect.scoped),
  );
});
