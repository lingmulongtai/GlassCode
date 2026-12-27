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
import { getNewProjectPathPreview } from "@t3tools/client-runtime/operations/projects";
import { AuthTerminalOperateScope, sessionGrantsScope } from "@t3tools/contracts/auth";
import {
  CommandId,
  MessageId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { EnvironmentAuthInvalidError } from "@t3tools/contracts/environmentHttp";
import { FilesystemBrowseError } from "@t3tools/contracts/filesystem";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2GetThreadProjectionError,
} from "@t3tools/contracts/orchestrationV2";
import {
  ProjectMutationError,
  ProjectReadFileError,
  ProjectWriteFileError,
} from "@t3tools/contracts/project";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  MOBILE_SYSTEM_MONITOR_PROBE_COMMAND,
  detectSystemMonitorMarker,
  extractSystemMonitorSamples,
  type SystemMonitorHistoryPoint,
  type SystemMonitorSample,
} from "@t3tools/shared/systemMonitor";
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
import { afterEach, vi } from "vite-plus/test";

import type { ClientDeviceSystemSnapshot } from "../../native/deviceMonitor";
import {
  MobileHostEngine,
  constantTimeEqual,
  type MobileHostSystemMonitorProvider,
} from "./mobileHostEngine";
import { encodeBase64Url } from "./mobileHostOAuth";
import {
  TEMPORARY_CHAT_INSTRUCTION_FILES,
  resolveTemporaryChatWorkspaceRoot,
} from "../threads/temporaryChat";
import {
  MOBILE_HOST_DEFAULT_PROJECT_ID,
  MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
  MOBILE_HOST_NEW_PROJECTS_ROOT,
  MOBILE_HOST_SCRATCH_PROJECT_ID,
  MOBILE_HOST_SCRATCH_WORKSPACE_ROOT,
  MobileHostStore,
  createMemoryMobileHostPersistence,
  type MobileHostPersistenceAdapter,
} from "./mobileHostStore";
import {
  bindNativeMobileHostBridge,
  createMobileHostEffectWebSocketConstructor,
  createMobileHostFetch,
  createMobileHostWebSocketConstructor,
  isMobileHostLoopbackUrl,
  resolveLoopbackMobileHostAssetDataUri,
  setActiveMobileHostEngine,
  setMobileHostBootstrapPromise,
  type NativeMobileHostModuleCompatibility,
} from "./mobileHostTransport";
import {
  MOBILE_HOST_LOOPBACK_ORIGIN,
  MOBILE_HOST_LOOPBACK_WS_ORIGIN,
  createDefaultMobileHostConfig,
  generateMobileHostSecretToken,
  mobileHostProviderInstanceId,
  type MobileHostHttpRequestEvent,
  type MobileHostWsCloseEvent,
  type MobileHostWsMessageEvent,
  type MobileHostWsOpenEvent,
  type NativeMobileHostBridge,
  type PhoneAutomationBackend,
} from "./types";

const isEnvironmentAuthInvalidError = Schema.is(EnvironmentAuthInvalidError);
const isFilesystemBrowseError = Schema.is(FilesystemBrowseError);
const isProjectMutationError = Schema.is(ProjectMutationError);
const isProjectReadFileError = Schema.is(ProjectReadFileError);
const isProjectWriteFileError = Schema.is(ProjectWriteFileError);
const isThreadProjectionError = Schema.is(OrchestrationV2GetThreadProjectionError);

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
  setMobileHostBootstrapPromise(null);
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

          // 3. Valid pairing code on loopback issues dedicated loopback token
          const token = yield* bootstrapRemoteBearerSession({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            credential: config.pairingCode,
          });
          expect(token.access_token).toBe(config.loopbackToken);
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
        const unbind = yield* Effect.promise(() => bindNativeMobileHostBridge(engine, fakeBridge));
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

  it.effect(
    "awaits cold-start bootstrap promise on loopback HTTP and WebSocket before returning 503/1006",
    () =>
      Effect.gen(function* () {
        const config = createDefaultMobileHostConfig({
          deviceName: "Cold Boot Phone",
          providers: { openai: { enabled: true, apiKey: "sk-cold" } },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
        });
        const engine = new MobileHostEngine({ store });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));

        let finishBootstrap!: () => void;
        const bootstrapGate = new Promise<void>((resolve) => {
          finishBootstrap = resolve;
        });
        setMobileHostBootstrapPromise(bootstrapGate);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
        const wsCtor = createMobileHostEffectWebSocketConstructor();

        // Issue both HTTP discovery and loopback WS open BEFORE active engine is set.
        const httpPromise = loopbackFetch(
          `${MOBILE_HOST_LOOPBACK_ORIGIN}/.well-known/t3/environment`,
        );
        const ws = wsCtor(`${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`, {
          headers: { authorization: `Bearer ${config.loopbackToken}` },
        });
        const wsOpened = new Promise<boolean>((resolve) => {
          ws.addEventListener("open", () => resolve(true));
          ws.addEventListener("close", () => resolve(false));
        });

        // Simulate async bootstrap finishing and registering the active engine.
        setActiveMobileHostEngine(engine);
        finishBootstrap();
        setMobileHostBootstrapPromise(null);

        const [httpRes, didOpen] = yield* Effect.promise(() =>
          Promise.all([httpPromise, wsOpened]),
        );
        expect(httpRes.status).toBe(200);
        const body = (yield* Effect.promise(() => httpRes.json())) as { label: string };
        expect(body.label).toBe("Cold Boot Phone");
        expect(didOpen).toBe(true);
        ws.close();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fixes RPC contracts (discovered servers, VCS non-repo, readFile, typed stream failure), queues concurrent messages, and broadcasts directEndpoints",
    () =>
      Effect.gen(function* () {
        let llmCalls = 0;
        let releaseFirstTurn!: () => void;
        const firstTurnGate = new Promise<void>((resolve) => {
          releaseFirstTurn = resolve;
        });
        const observedPrompts: Array<string> = [];

        const fakeLlmFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
          llmCalls += 1;
          const callIdx = llmCalls;
          const reqBody = JSON.parse(String(init?.body ?? "{}")) as {
            messages: Array<{ role: string; content: unknown }>;
          };
          const lastUser = [...reqBody.messages].reverse().find((m) => m.role === "user");
          observedPrompts.push(JSON.stringify(lastUser?.content));
          if (callIdx === 1) {
            await firstTurnGate;
            return makeSseStreamResponse([
              `data: ${JSON.stringify({ choices: [{ delta: { content: "First reply" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
            ]);
          }
          return makeSseStreamResponse([
            `data: ${JSON.stringify({ choices: [{ delta: { content: "Second reply" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          ]);
        }) as typeof fetch;

        const config = createDefaultMobileHostConfig({
          providers: { openai: { enabled: true, apiKey: "sk-rpc" } },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
        });
        const engine = new MobileHostEngine({ store, fetchFn: fakeLlmFetch });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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

          // 1. subscribeDiscoveredLocalServers includes required scannedAt timestamp
          const discovered = yield* session.client[WS_METHODS.subscribeDiscoveredLocalServers](
            {},
          ).pipe(Stream.take(1), Stream.runCollect);
          const firstDiscovered = [...discovered][0];
          expect(firstDiscovered?.servers).toEqual([]);
          expect(typeof firstDiscovered?.scannedAt).toBe("string");
          expect(firstDiscovered!.scannedAt.length).toBeGreaterThan(0);

          // 2. subscribeVcsStatus emits valid non-repo snapshot & stays open
          const vcsEvents = yield* session.client[WS_METHODS.subscribeVcsStatus]({
            cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
          }).pipe(Stream.take(1), Stream.runCollect);
          const firstVcs = [...vcsEvents][0];
          expect(firstVcs?._tag).toBe("snapshot");
          if (firstVcs?._tag === "snapshot") {
            expect(firstVcs.local.isRepo).toBe(false);
            expect(firstVcs.local.refName).toBeNull();
            expect(firstVcs.remote).toBeNull();
          }

          // 3. vcs.listRefs returns valid non-repo VcsListRefsResult
          const refs = yield* session.client[WS_METHODS.vcsListRefs]({
            cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
          });
          expect(refs).toEqual({
            isAtRepositoryRoot: false,
            refs: [],
            isRepo: false,
            hasPrimaryRemote: false,
            nextCursor: null,
            totalCount: 0,
          });

          // 4. projects.readFile returns typed ProjectReadFileError (not EnvironmentAuthorizationError)
          const readErr = yield* Effect.flip(
            session.client[WS_METHODS.projectsReadFile]({
              cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
              relativePath: "missing.txt",
            }),
          );
          expect(isProjectReadFileError(readErr)).toBe(true);

          const optionalRead = yield* session.client[WS_METHODS.projectsReadFile]({
            cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
            relativePath: "t3.json",
            allowMissing: true,
          });
          expect(optionalRead.exists).toBe(false);

          // 5. subscribeThread on unknown thread fails with typed OrchestrationV2GetThreadProjectionError (Exit.fail, not Exit.die)
          const streamFailure = yield* Effect.flip(
            session.client[ORCHESTRATION_V2_WS_METHODS.subscribeThread]({
              threadId: ThreadId.make("thread:does-not-exist"),
            }).pipe(Stream.runCollect),
          );
          expect(isThreadProjectionError(streamFailure)).toBe(true);

          // 6. directEndpoints update broadcasts on subscribeServerConfig
          const configDeferred =
            yield* Deferred.make<
              ReadonlyArray<{ readonly kind: "lan" | "tailnet"; readonly httpBaseUrl: string }>
            >();
          const configFiber = yield* session.client[WS_METHODS.subscribeServerConfig]({}).pipe(
            Stream.runForEach((event) => {
              if (event.type === "snapshot" && (event.config.directEndpoints?.length ?? 0) > 0) {
                return Deferred.succeed(configDeferred, event.config.directEndpoints!).pipe(
                  Effect.asVoid,
                );
              }
              return Effect.void;
            }),
            Effect.forkScoped,
          );
          engine.setDirectEndpoints([
            { kind: "tailnet", httpBaseUrl: "http://100.64.0.9:3774" },
            { kind: "lan", httpBaseUrl: "http://192.168.1.9:3774" },
          ]);
          const broadcastEndpoints = yield* Deferred.await(configDeferred);
          expect(broadcastEndpoints).toEqual([
            { kind: "tailnet", httpBaseUrl: "http://100.64.0.9:3774" },
            { kind: "lan", httpBaseUrl: "http://192.168.1.9:3774" },
          ]);
          yield* Fiber.interrupt(configFiber);

          // 7. Concurrent message.dispatch queues follow-up message instead of overlapping active turn
          const threadId = ThreadId.make("thread:queue-1");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:q-launch"),
            threadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Queue test",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:q-1"),
              text: "First message",
              attachments: [],
            },
          });

          // Dispatch second message while first turn is still blocked on firstTurnGate.
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:q-2"),
            threadId,
            messageId: MessageId.make("msg:q-2"),
            text: "Second queued message",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "mobile",
          });

          expect(llmCalls).toBe(1);
          releaseFirstTurn();
          yield* Effect.promise(() => engine.waitForActiveTurn(threadId));

          expect(llmCalls).toBe(2);
          const proj = yield* session.client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId,
          });
          expect(proj.runs).toHaveLength(2);
          expect(proj.runs.every((r) => r.status === "completed")).toBe(true);
          expect(proj.messages.filter((m) => m.role === "assistant").map((m) => m.text)).toEqual([
            "First reply",
            "Second reply",
          ]);
          expect(observedPrompts[0]).toContain("First message");
          expect(observedPrompts[1]).toContain("Second queued message");
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "indexes screenshots by toolItemId, resolves tool-output-image assets, persists user image attachments, and forwards multimodal images to LLM",
    () =>
      Effect.gen(function* () {
        const capturedUserMessages: Array<unknown> = [];
        let callIdx = 0;
        const fakeLlmFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
          callIdx += 1;
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            messages: Array<{ role: string; content: unknown }>;
          };
          if (callIdx === 1) {
            capturedUserMessages.push(body.messages.find((m) => m.role === "user")?.content);
            return makeSseStreamResponse([
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_ss_1",
                          type: "function",
                          function: { name: "phone_take_screenshot", arguments: "{}" },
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
                {
                  delta: { content: "Saw your image and took a screenshot." },
                  finish_reason: "stop",
                },
              ],
            })}\n\ndata: [DONE]\n\n`,
          ]);
        }) as typeof fetch;

        const config = createDefaultMobileHostConfig({
          platform: "android",
          phoneAutomationEnabled: true,
          providers: { openai: { enabled: true, apiKey: "sk-vision" } },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
        });
        const engine = new MobileHostEngine({
          store,
          automationBackend: createFakePhoneBackend([]),
          fetchFn: fakeLlmFetch,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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

          const threadId = ThreadId.make("thread:vision-1");
          const msgId = MessageId.make("msg:vision-1");
          const imageBytes = Buffer.from("user-png-bytes").toString("base64");
          const persisted = yield* session.client[WS_METHODS.assetsPersistChatAttachments]({
            threadId,
            messageId: msgId,
            attachments: [
              {
                type: "image",
                name: "photo.png",
                mimeType: "image/png",
                sizeBytes: 14,
                dataUrl: `data:image/png;base64,${imageBytes}`,
              },
            ],
          });
          expect(persisted.attachments).toHaveLength(1);

          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:vision-launch"),
            threadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Vision test",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: msgId,
              text: "Describe this photo and screenshot",
              attachments: persisted.attachments,
            },
          });

          yield* Effect.promise(() => engine.waitForActiveTurn(threadId));

          // Verify user message preserved attachment AND LLM received multimodal image_url part.
          const proj = yield* session.client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId,
          });
          const userMsg = proj.messages.find((m) => m.role === "user");
          expect(userMsg?.attachments).toHaveLength(1);
          expect(userMsg?.attachments[0]?.name).toBe("photo.png");

          expect(capturedUserMessages[0]).toEqual([
            { type: "text", text: "Describe this photo and screenshot" },
            {
              type: "image_url",
              image_url: { url: `data:image/png;base64,${imageBytes}` },
            },
          ]);

          // Verify screenshot is indexed by toolItemId and resolves via assets.createUrl tool-output-image.
          const shotItem = proj.turnItems.find(
            (i) => i.type === "dynamic_tool" && i.toolName === "phone_take_screenshot",
          );
          expect(shotItem).toBeDefined();
          expect(store.getScreenshotAsset(shotItem!.id)?.base64).toBe(
            Buffer.from("fake-jpeg-bytes").toString("base64"),
          );

          const assetUrl = yield* session.client[WS_METHODS.assetsCreateUrl]({
            resource: {
              _tag: "tool-output-image",
              threadId,
              itemId: shotItem!.id,
              index: 0,
            },
          });
          expect(assetUrl.relativeUrl).toMatch(
            /^\/api\/assets\/shot_[^/]+\.wst_[^/]+\/screenshot\.jpg$/,
          );

          // Embedded media ticket authorizes GET /api/assets/... without Bearer header.
          const unauthenticatedSignedRes = yield* Effect.promise(() =>
            engine.handleHttpRequest({
              method: "GET",
              url: `http://192.168.1.42:3774${assetUrl.relativeUrl}`,
              path: assetUrl.relativeUrl,
              query: "",
              headers: {},
              body: "",
              isLoopback: false,
            }),
          );
          expect(unauthenticatedSignedRes.status).toBe(200);
          expect(unauthenticatedSignedRes.body).toBe(
            Buffer.from("fake-jpeg-bytes").toString("base64"),
          );

          // Loopback inline data URI resolver returns base64 image without TCP loopback fetch.
          expect(
            resolveLoopbackMobileHostAssetDataUri(
              `${MOBILE_HOST_LOOPBACK_ORIGIN}${assetUrl.relativeUrl}`,
            ),
          ).toBe(`data:image/jpeg;base64,${Buffer.from("fake-jpeg-bytes").toString("base64")}`);
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hardens remote auth: isolates loopbackToken, issues unique revocable tokens, enforces OAuth rate limiting, gates media tickets, and forwards bodyBase64",
    () =>
      Effect.gen(function* () {
        expect(constantTimeEqual("abc", "abc")).toBe(true);
        expect(constantTimeEqual("abc", "abd")).toBe(false);
        expect(constantTimeEqual("abc", "abcd")).toBe(false);

        let clockMs = 1_700_000_000_000;
        const persistence = createMemoryMobileHostPersistence();
        const config = createDefaultMobileHostConfig();
        const store = new MobileHostStore({
          initialConfig: config,
          persistence,
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({ store, now: () => clockMs });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));

        // 1. Remote request MUST reject loopbackToken on /oauth/token, Bearer routes, and WS open.
        const remoteLoopbackBootstrap = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.42:3774/oauth/token",
            path: "/oauth/token",
            query: "",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ subject_token: config.loopbackToken }),
            remoteAddress: "192.168.1.50",
            isLoopback: false,
          }),
        );
        expect(remoteLoopbackBootstrap.status).toBe(401);

        const remoteLoopbackBearer = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "GET",
            url: "http://192.168.1.42:3774/api/projects",
            path: "/api/projects",
            query: "",
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            body: "",
            remoteAddress: "192.168.1.50",
            isLoopback: false,
          }),
        );
        expect(remoteLoopbackBearer.status).toBe(401);

        let remoteWsClosedCode: number | undefined;
        const remoteLoopbackWsAccepted = engine.handleWsOpen("remote-bad", {
          url: "ws://192.168.1.42:3774/ws",
          headers: { authorization: `Bearer ${config.loopbackToken}` },
          isLoopback: false,
          send: () => undefined,
          close: (code) => {
            remoteWsClosedCode = code;
          },
        });
        expect(remoteLoopbackWsAccepted).toBe(false);
        expect(remoteWsClosedCode).toBe(4401);

        // 2. Remote pairing issues unique per-client tokens (and supports bodyBase64 via native bridge).
        let httpListener: ((e: MobileHostHttpRequestEvent) => void) | null = null;
        const bridgeResDeferred = yield* Deferred.make<{ status: number; body: string }>();
        const fakeBridge: NativeMobileHostBridge = {
          isNativeMobileHostAvailable: () => true,
          startNativeMobileHostServer: async (port) => ({ running: true, port, clientCount: 0 }),
          stopNativeMobileHostServer: async () => undefined,
          getNativeMobileHostServerStatus: async () => ({
            running: true,
            port: 3774,
            clientCount: 0,
          }),
          respondNativeMobileHostHttp: (_id, status, _headers, body) => {
            Deferred.doneUnsafe(bridgeResDeferred, Exit.succeed({ status, body }));
          },
          sendNativeMobileHostWsMessage: () => undefined,
          closeNativeMobileHostWsClient: () => undefined,
          subscribeNativeMobileHostHttpRequest: (listener) => {
            httpListener = listener;
            return { remove: () => undefined };
          },
          subscribeNativeMobileHostWsOpen: () => ({ remove: () => undefined }),
          subscribeNativeMobileHostWsMessage: () => ({ remove: () => undefined }),
          subscribeNativeMobileHostWsClose: () => ({ remove: () => undefined }),
          getNativeMobileHostNetworkInfo: async () => ({
            lanAddresses: [],
            tailscaleAddresses: [],
            port: 3774,
          }),
        };
        const unbind = yield* Effect.promise(() => bindNativeMobileHostBridge(engine, fakeBridge));
        const oauthPayload = JSON.stringify({ subject_token: config.pairingCode });
        httpListener!({
          requestId: "req-b64",
          method: "POST",
          path: "/oauth/token",
          query: "",
          headers: { "content-type": "application/json" },
          body: "",
          bodyBase64: Buffer.from(oauthPayload, "utf8").toString("base64"),
          remoteAddress: "192.168.1.60",
        });
        const bridgeOAuthRes = yield* Deferred.await(bridgeResDeferred);
        unbind();
        expect(bridgeOAuthRes.status).toBe(200);
        const token1 = (JSON.parse(bridgeOAuthRes.body) as { access_token: string }).access_token;

        const secondOAuthRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.42:3774/oauth/token",
            path: "/oauth/token",
            query: "",
            headers: { "content-type": "application/json" },
            body: oauthPayload,
            remoteAddress: "192.168.1.61",
            isLoopback: false,
          }),
        );
        expect(secondOAuthRes.status).toBe(200);
        const token2 = (JSON.parse(secondOAuthRes.body) as { access_token: string }).access_token;
        expect(token1).not.toBe(token2);
        expect(token1).not.toBe(config.loopbackToken);

        // Verify persisted remote tokens survive store reload.
        const reloaded = new MobileHostStore({ persistence });
        yield* Effect.promise(() => reloaded.load());
        expect(reloaded.getRemoteAccessTokens().has(token1)).toBe(true);
        expect(reloaded.getRemoteAccessTokens().has(token2)).toBe(true);

        // 3. Asset route rejects "rpc" ticket and accepts "media" ticket.
        const savedShot = store.saveScreenshotAsset({
          base64: Buffer.from("img").toString("base64"),
          mimeType: "image/jpeg",
        });
        const rpcTicketRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.42:3774/api/auth/websocket-ticket/rpc",
            path: "/api/auth/websocket-ticket/rpc",
            query: "",
            headers: { authorization: `Bearer ${token1}` },
            body: "",
            isLoopback: false,
          }),
        );
        const rpcTicket = (JSON.parse(rpcTicketRes.body) as { ticket: string }).ticket;

        const mediaTicketRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.42:3774/api/auth/websocket-ticket/media",
            path: "/api/auth/websocket-ticket/media",
            query: "",
            headers: { authorization: `Bearer ${token1}` },
            body: "",
            isLoopback: false,
          }),
        );
        const mediaTicket = (JSON.parse(mediaTicketRes.body) as { ticket: string }).ticket;

        const assetWithRpcTicket = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "GET",
            url: `http://192.168.1.42:3774${savedShot.relativeUrl}?ticket=${encodeURIComponent(rpcTicket)}`,
            path: savedShot.relativeUrl,
            query: `?ticket=${encodeURIComponent(rpcTicket)}`,
            headers: {},
            body: "",
            isLoopback: false,
          }),
        );
        expect(assetWithRpcTicket.status).toBe(401);

        const assetWithMediaTicket = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "GET",
            url: `http://192.168.1.42:3774${savedShot.relativeUrl}?ticket=${encodeURIComponent(mediaTicket)}`,
            path: savedShot.relativeUrl,
            query: `?ticket=${encodeURIComponent(mediaTicket)}`,
            headers: {},
            body: "",
            isLoopback: false,
          }),
        );
        expect(assetWithMediaTicket.status).toBe(200);

        // WS open rejects "media" tickets.
        const wsWithMediaTicket = engine.handleWsOpen("media-on-ws", {
          url: `ws://192.168.1.42:3774/ws?wsTicket=${encodeURIComponent(mediaTicket)}`,
          isLoopback: false,
          send: () => undefined,
          close: () => undefined,
        });
        expect(wsWithMediaTicket).toBe(false);

        // 4. revokeRemoteClients invalidates remote tokens and closes remote WS while keeping loopback alive.
        let remoteRevokedCloseCode: number | undefined;
        let loopbackClosed = false;
        expect(
          engine.handleWsOpen("remote-live", {
            url: "ws://192.168.1.42:3774/ws",
            headers: { authorization: `Bearer ${token1}` },
            isLoopback: false,
            send: () => undefined,
            close: (code) => {
              remoteRevokedCloseCode = code;
            },
          }),
        ).toBe(true);
        expect(
          engine.handleWsOpen("loopback-live", {
            url: "ws://127.0.0.1:37799/ws",
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            isLoopback: true,
            send: () => undefined,
            close: () => {
              loopbackClosed = true;
            },
          }),
        ).toBe(true);

        yield* Effect.promise(() => engine.revokeRemoteClients());
        expect(remoteRevokedCloseCode).toBe(4401);
        expect(loopbackClosed).toBe(false);

        const revokedCheck = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "GET",
            url: "http://192.168.1.42:3774/api/projects",
            path: "/api/projects",
            query: "",
            headers: { authorization: `Bearer ${token1}` },
            body: "",
            isLoopback: false,
          }),
        );
        expect(revokedCheck.status).toBe(401);

        const loopbackStillValid = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "GET",
            url: `${MOBILE_HOST_LOOPBACK_ORIGIN}/api/projects`,
            path: "/api/projects",
            query: "",
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            body: "",
            isLoopback: true,
          }),
        );
        expect(loopbackStillValid.status).toBe(200);

        // 5. Sliding-window rate limit locks out remote /oauth/token after 10 failures for 60s.
        for (let attempt = 0; attempt < 10; attempt += 1) {
          const failRes = yield* Effect.promise(() =>
            engine.handleHttpRequest({
              method: "POST",
              url: "http://192.168.1.42:3774/oauth/token",
              path: "/oauth/token",
              query: "",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ subject_token: "WRONG-CODE" }),
              remoteAddress: "192.168.1.99",
              isLoopback: false,
            }),
          );
          expect(failRes.status).toBe(401);
        }

        const lockedOutRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.42:3774/oauth/token",
            path: "/oauth/token",
            query: "",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ subject_token: config.pairingCode }),
            remoteAddress: "192.168.1.99",
            isLoopback: false,
          }),
        );
        expect(lockedOutRes.status).toBe(429);
        expect(Number(lockedOutRes.headers["retry-after"])).toBeGreaterThan(0);

        // Advance clock past 60s lockout window and confirm recovery.
        clockMs += 61_000;
        const unlockedRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.42:3774/oauth/token",
            path: "/oauth/token",
            query: "",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ subject_token: config.pairingCode }),
            remoteAddress: "192.168.1.99",
            isLoopback: false,
          }),
        );
        expect(unlockedRes.status).toBe(200);
      }).pipe(Effect.scoped),
  );

  it("serializes concurrent store.save() calls, parallelizes SecureStore reads, and refuses non-crypto randomness", async () => {
    const texts = new Map<string, string>();
    const secrets = new Map<string, string>();
    let activeWriteCount = 0;
    let maxConcurrentWrites = 0;
    let stateWriteCalls = 0;
    let releaseFirstWrite!: () => void;
    const firstWriteGate = new Promise<void>((resolve) => {
      releaseFirstWrite = resolve;
    });

    let activeSecretReads = 0;
    let maxConcurrentSecretReads = 0;

    const instrumentedPersistence: MobileHostPersistenceAdapter = {
      readText: async (key) => texts.get(key) ?? null,
      writeText: async (key, value) => {
        activeWriteCount += 1;
        maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWriteCount);
        try {
          if (key === "mobile-host-state.json") {
            stateWriteCalls += 1;
            if (stateWriteCalls === 1) {
              await firstWriteGate;
            }
          }
          texts.set(key, value);
        } finally {
          activeWriteCount -= 1;
        }
      },
      readSecret: async (key) => {
        activeSecretReads += 1;
        maxConcurrentSecretReads = Math.max(maxConcurrentSecretReads, activeSecretReads);
        await Promise.resolve();
        try {
          return secrets.get(key) ?? null;
        } finally {
          activeSecretReads -= 1;
        }
      },
      writeSecret: async (key, value) => {
        secrets.set(key, value);
      },
      deleteSecret: async (key) => {
        secrets.delete(key);
      },
    };

    const store = new MobileHostStore({
      initialConfig: createDefaultMobileHostConfig({
        deviceName: "Name 1",
        providers: { openai: { enabled: true, apiKey: "sk-1" } },
      }),
      persistence: instrumentedPersistence,
    });

    // Launch 3 concurrent saves while mutating deviceName; coalescing queue must serialize writes and persist final state.
    const save1 = store.save();
    store.updateConfig((c) => ({ ...c, deviceName: "Name 2" }));
    const save2 = store.save();
    store.updateConfig((c) => ({ ...c, deviceName: "Name 3" }));
    const save3 = store.save();

    releaseFirstWrite();
    await Promise.all([save1, save2, save3]);

    expect(maxConcurrentWrites).toBe(1);
    expect(stateWriteCalls).toBe(2);

    // Reloading reads secrets in parallel and sees the newest "Name 3" config.
    const reloaded = new MobileHostStore({ persistence: instrumentedPersistence });
    await reloaded.load();
    expect(reloaded.config.deviceName).toBe("Name 3");
    expect(maxConcurrentSecretReads).toBeGreaterThan(1);

    // Verify ExpoCrypto JSI fallback works when globalThis.crypto is absent (Hermes on Android/iOS),
    // and still refuses Math.random when no CSPRNG is available at all.
    const originalCryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    const originalExpoDescriptor = Object.getOwnPropertyDescriptor(globalThis, "expo");
    const originalGetBuiltinModule = (
      globalThis.process as { getBuiltinModule?: unknown } | undefined
    )?.getBuiltinModule;
    try {
      Object.defineProperty(globalThis, "crypto", {
        value: undefined,
        configurable: true,
        writable: true,
      });
      if (globalThis.process && "getBuiltinModule" in globalThis.process) {
        (globalThis.process as { getBuiltinModule?: unknown }).getBuiltinModule = undefined;
      }

      let expoCryptoCalls = 0;
      Object.defineProperty(globalThis, "expo", {
        value: {
          modules: {
            ExpoCrypto: {
              getRandomValues: (arr: Uint8Array) => {
                expoCryptoCalls += 1;
                for (let i = 0; i < arr.length; i += 1) arr[i] = (i * 37 + 11) & 0xff;
                return arr;
              },
            },
          },
        },
        configurable: true,
        writable: true,
      });
      const expoToken = generateMobileHostSecretToken(16);
      expect(expoToken).toMatch(/^[0-9a-f]{32}$/);
      expect(expoCryptoCalls).toBe(1);

      Object.defineProperty(globalThis, "expo", {
        value: undefined,
        configurable: true,
        writable: true,
      });
      expect(() => generateMobileHostSecretToken(16)).toThrow(/crypto\.getRandomValues/i);
    } finally {
      if (originalCryptoDescriptor) {
        Object.defineProperty(globalThis, "crypto", originalCryptoDescriptor);
      }
      if (originalExpoDescriptor) {
        Object.defineProperty(globalThis, "expo", originalExpoDescriptor);
      } else {
        delete (globalThis as { expo?: unknown }).expo;
      }
      if (globalThis.process && originalGetBuiltinModule !== undefined) {
        (globalThis.process as { getBuiltinModule?: unknown }).getBuiltinModule =
          originalGetBuiltinModule;
      }
    }
  });

  it.effect(
    "streams virtual system-monitor history & live samples over terminal RPCs, maps server.getHostResources, grants terminal:operate to remote clients, and stops polling on close",
    () =>
      Effect.gen(function* () {
        let clockMs = 1_760_010_000_000;
        let sampleSeq = 0;
        let readHistoryCalls = 0;
        let ensureRecordingCalls = 0;
        const makeSample = (t: number, cpuTotal: number): SystemMonitorSample => ({
          v: 7,
          t,
          static: {
            host: "Pixel 9 Pro",
            os: "Android 15",
            cpuName: "Tensor G4",
            cores: 8,
            threads: 8,
            memTotal: 16 * 1024 * 1024 * 1024,
          },
          uptime: 3600,
          processes: 120,
          cpu: {
            total: cpuTotal,
            cores: [cpuTotal, cpuTotal],
            mhz: 2400,
            temp: 39.5,
          },
          mem: {
            used: 6 * 1024 * 1024 * 1024,
            total: 16 * 1024 * 1024 * 1024,
            available: 10 * 1024 * 1024 * 1024,
          },
          disk: {
            read: 1024,
            write: 2048,
            active: 5,
            volumes: [
              {
                name: "/data",
                label: "Internal Storage",
                size: 256 * 1024 * 1024 * 1024,
                free: 120 * 1024 * 1024 * 1024,
              },
            ],
          },
          net: { down: 512, up: 256 },
          gpu: null,
          battery: { percent: 84, charging: false },
          top: [{ name: "GlassCode", cpu: 12.5, mem: 256 * 1024 * 1024 }],
          sampleMs: 12,
        });

        const historyPoints: ReadonlyArray<SystemMonitorHistoryPoint> = Array.from(
          { length: 165 },
          (_, index) => ({
            t: 1_760_000_000_000 + index * 60_000,
            cpu: 20 + (index % 10),
            mem: 38.5,
            gpu: null,
            cpuTemp: 37.2,
            gpuTemp: null,
            read: 100,
            write: 200,
            down: 300,
            up: 400,
            top: [],
          }),
        );

        const systemMonitorProvider: MobileHostSystemMonitorProvider = {
          readSample: async (): Promise<ClientDeviceSystemSnapshot> => {
            sampleSeq += 1;
            return {
              sample: makeSample(1_760_010_000_000 + sampleSeq * 2_000, 32.5 + sampleSeq),
              extra: {
                appMemoryBytes: 256 * 1024 * 1024,
                appNativeHeapBytes: 64 * 1024 * 1024,
                appManagedHeapBytes: 32 * 1024 * 1024,
                thermalStatus: "nominal",
                batteryTempC: 33.2,
                lowMemory: false,
                lowPowerMode: false,
                cpuLoadSource: "system",
              },
            };
          },
          readHistory: async () => {
            readHistoryCalls += 1;
            return historyPoints;
          },
          ensureHistoryRecording: async () => {
            ensureRecordingCalls += 1;
            return true;
          },
        };

        const originalSetInterval = globalThis.setInterval;
        const originalClearInterval = globalThis.clearInterval;
        const capturedMonitorIntervals: Array<{
          readonly handle: ReturnType<typeof setInterval>;
          readonly callback: () => void;
          cleared: boolean;
        }> = [];
        const setIntervalSpy = vi.spyOn(globalThis, "setInterval").mockImplementation(((
          callback: () => void,
          ms?: number,
          ...rest: Array<unknown>
        ) => {
          if (ms === 2_000) {
            const entry = {
              handle: {
                __fakeMonitorTimer: capturedMonitorIntervals.length + 1,
              } as unknown as ReturnType<typeof setInterval>,
              callback,
              cleared: false,
            };
            capturedMonitorIntervals.push(entry);
            return entry.handle;
          }
          return originalSetInterval(callback, ms, ...(rest as []));
        }) as typeof setInterval);
        const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(((
          handle?: ReturnType<typeof setInterval>,
        ) => {
          const match = capturedMonitorIntervals.find((entry) => entry.handle === handle);
          if (match) {
            match.cleared = true;
            return;
          }
          originalClearInterval(handle);
        }) as typeof clearInterval);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            setIntervalSpy.mockRestore();
            clearIntervalSpy.mockRestore();
          }),
        );

        const config = createDefaultMobileHostConfig({
          deviceName: "Pixel 9 Monitor Host",
          platform: "android",
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          systemMonitorProvider,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        // Verify remote paired client gets terminal:operate in both /oauth/token and /api/auth/session.
        const remoteOAuthRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "POST",
            url: "http://192.168.1.42:3774/oauth/token",
            path: "/oauth/token",
            query: "",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ subject_token: config.pairingCode }),
            remoteAddress: "192.168.1.90",
            isLoopback: false,
          }),
        );
        expect(remoteOAuthRes.status).toBe(200);
        const remoteTokenPayload = JSON.parse(remoteOAuthRes.body) as {
          readonly access_token: string;
          readonly scope: string;
        };
        expect(remoteTokenPayload.scope).toContain(AuthTerminalOperateScope);

        const remoteSessionRes = yield* Effect.promise(() =>
          engine.handleHttpRequest({
            method: "GET",
            url: "http://192.168.1.42:3774/api/auth/session",
            path: "/api/auth/session",
            query: "",
            headers: { authorization: `Bearer ${remoteTokenPayload.access_token}` },
            body: "",
            remoteAddress: "192.168.1.90",
            isLoopback: false,
          }),
        );
        expect(remoteSessionRes.status).toBe(200);
        const remoteSession = JSON.parse(remoteSessionRes.body) as {
          readonly authenticated: boolean;
          readonly scopes?: ReadonlyArray<string>;
          readonly permissions?: ReadonlyArray<string>;
        };
        expect(
          sessionGrantsScope(
            remoteSession as Parameters<typeof sessionGrantsScope>[0],
            AuthTerminalOperateScope,
          ),
        ).toBe(true);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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
          const sessionState = yield* fetchRemoteSessionState({
            httpBaseUrl: MOBILE_HOST_LOOPBACK_ORIGIN,
            bearerToken: token.access_token,
          });
          expect(sessionGrantsScope(sessionState, AuthTerminalOperateScope)).toBe(true);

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

          // 1. server.getHostResources returns mapped HostResourcesSnapshot.
          const resources = yield* session.client[WS_METHODS.serverGetHostResources]({});
          expect(resources.cpuCount).toBe(8);
          expect(resources.cpuUtilization).toBeCloseTo(0.335, 3);
          expect(resources.totalMemoryBytes).toBe(16 * 1024 * 1024 * 1024);
          expect(resources.availableMemoryBytes).toBe(10 * 1024 * 1024 * 1024);
          expect(resources.diskFreeBytes).toBe(120 * 1024 * 1024 * 1024);
          expect(resources.diskTotalBytes).toBe(256 * 1024 * 1024 * 1024);
          expect(resources.disks).toEqual([
            {
              mount: "/data",
              label: "Internal Storage",
              freeBytes: 120 * 1024 * 1024 * 1024,
              totalBytes: 256 * 1024 * 1024 * 1024,
            },
          ]);

          // 2. Open + observe virtual system-monitor terminal and decode chunked history + live sample frames.
          const threadId = ThreadId.make("__glasscode_system_monitor__");
          const terminalId = "system-monitor-1";
          const opened = yield* session.client[WS_METHODS.terminalOpen]({
            threadId,
            terminalId,
            cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
            cols: 500,
            rows: 12,
          });
          expect(opened.status).toBe("running");
          expect(opened.terminalId).toBe(terminalId);

          const decodedSamples: Array<SystemMonitorSample> = [];
          const decodedHistory: Array<SystemMonitorHistoryPoint> = [];
          const outputSequences: Array<number> = [];
          const gotInitialFrames = yield* Deferred.make<void>();
          const gotProbeSample = yield* Deferred.make<void>();
          const gotPolledSample = yield* Deferred.make<void>();
          const gotClosedEvent = yield* Deferred.make<void>();
          let rest = "";

          const observeFiber = yield* session.client[WS_METHODS.terminalObserve]({
            threadId,
            terminalId,
          }).pipe(
            Stream.runForEach((event) =>
              Effect.sync(() => {
                if (event.type === "output") {
                  if (event.sequence !== undefined) {
                    outputSequences.push(event.sequence);
                  }
                  const parsed = extractSystemMonitorSamples(rest + event.data);
                  rest = parsed.rest;
                  decodedHistory.push(...parsed.history);
                  decodedSamples.push(...parsed.samples);
                  if (decodedHistory.length >= 165 && decodedSamples.length >= 1) {
                    Deferred.doneUnsafe(gotInitialFrames, Exit.void);
                  }
                  if (decodedSamples.length >= 2) {
                    Deferred.doneUnsafe(gotProbeSample, Exit.void);
                  }
                  if (decodedSamples.length >= 3) {
                    Deferred.doneUnsafe(gotPolledSample, Exit.void);
                  }
                } else if (event.type === "closed") {
                  Deferred.doneUnsafe(gotClosedEvent, Exit.void);
                }
              }),
            ),
            Effect.forkScoped,
          );

          yield* Deferred.await(gotInitialFrames);
          expect(ensureRecordingCalls).toBe(1);
          expect(readHistoryCalls).toBe(1);
          expect(decodedHistory).toHaveLength(165);
          expect(decodedSamples[0]?.static.host).toBe("Pixel 9 Pro");
          expect(capturedMonitorIntervals).toHaveLength(1);
          expect(capturedMonitorIntervals[0]?.cleared).toBe(false);

          // Probe write right after attach (< 2s) skips duplicate history backfill.
          yield* session.client[WS_METHODS.terminalWrite]({
            threadId,
            terminalId,
            data: MOBILE_SYSTEM_MONITOR_PROBE_COMMAND,
          });
          yield* Effect.promise(() => Promise.resolve());
          expect(readHistoryCalls).toBe(1);
          expect(decodedHistory).toHaveLength(165);

          // Explicit probe write after >= 2s triggers fresh backfill + sample.
          clockMs += 2_500;
          yield* session.client[WS_METHODS.terminalWrite]({
            threadId,
            terminalId,
            data: MOBILE_SYSTEM_MONITOR_PROBE_COMMAND,
          });
          yield* session.client[WS_METHODS.terminalResize]({
            threadId,
            terminalId,
            cols: 200,
            rows: 20,
          });
          yield* session.client[WS_METHODS.terminalClear]({ threadId, terminalId });
          yield* Deferred.await(gotProbeSample);
          expect(readHistoryCalls).toBe(2);

          // 2s periodic poll tick emits a fresh live sample frame.
          capturedMonitorIntervals[0]!.callback();
          yield* Deferred.await(gotPolledSample);

          for (let index = 1; index < outputSequences.length; index += 1) {
            expect(outputSequences[index]!).toBeGreaterThan(outputSequences[index - 1]!);
          }

          // Closing the terminal emits closed event and clears the 2s poll timer immediately.
          yield* session.client[WS_METHODS.terminalClose]({
            threadId,
            terminalId,
            deleteHistory: true,
          });
          yield* Deferred.await(gotClosedEvent);
          yield* Fiber.interrupt(observeFiber);

          expect(capturedMonitorIntervals[0]?.cleared).toBe(true);
          const countAtClose = sampleSeq;
          capturedMonitorIntervals[0]!.callback();
          expect(sampleSeq).toBe(countAtClose);
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "emits @@SM-UNSUPPORTED@@ and fallback host resources when systemMonitorProvider is unavailable",
    () =>
      Effect.gen(function* () {
        const config = createDefaultMobileHostConfig({ deviceName: "No Monitor Host" });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
        });
        const engine = new MobileHostEngine({ store });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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

          const fallbackResources = yield* session.client[WS_METHODS.serverGetHostResources]({});
          expect(fallbackResources.cpuUtilization).toBeNull();
          expect(fallbackResources.cpuCount).toBe(1);
          expect(fallbackResources.totalMemoryBytes).toBe(0);

          const threadId = ThreadId.make("t3-system-monitor");
          const terminalId = "system-monitor";
          yield* session.client[WS_METHODS.terminalOpen]({
            threadId,
            terminalId,
            cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
          });
          const events = yield* session.client[WS_METHODS.terminalObserve]({
            threadId,
            terminalId,
          }).pipe(Stream.take(2), Stream.runCollect);
          const outputEvent = [...events].find((event) => event.type === "output");
          expect(outputEvent?.type).toBe("output");
          if (outputEvent?.type === "output") {
            expect(detectSystemMonitorMarker(outputEvent.data)).toBe("unsupported");
          }
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "auto-refreshes expired OAuth tokens, persists rotated refresh tokens, retries once on 401, and enables Copilot model policy",
    () =>
      Effect.gen(function* () {
        const makeOpenAiJwt = (accountId: string, email: string): string => {
          const header = encodeBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "none" })));
          const payload = encodeBase64Url(
            new TextEncoder().encode(
              JSON.stringify({
                "https://api.openai.com/auth": { chatgpt_account_id: accountId },
                email,
              }),
            ),
          );
          return `${header}.${payload}.sig`;
        };

        let clockMs = 1_760_000_000_000;
        const jwtExpired = makeOpenAiJwt("acct_1", "dev@example.com");
        const jwtRefreshed1 = makeOpenAiJwt("acct_1", "dev@example.com");
        const jwtRefreshed2 = makeOpenAiJwt("acct_1", "dev@example.com");
        let openAiRefreshCalls = 0;
        let openAiCodexCalls = 0;
        let copilotPolicyCalls = 0;
        let copilotChatCalls = 0;
        const seenAuthHeaders: Array<string> = [];

        const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const headers = new Headers(init?.headers);

          if (url === "https://auth.openai.com/oauth/token") {
            openAiRefreshCalls += 1;
            const bodyText = String(init?.body ?? "");
            if (openAiRefreshCalls === 1) {
              expect(bodyText).toContain("refresh_token=rt_initial");
              return Response.json({
                access_token: jwtRefreshed1,
                refresh_token: "rt_rotated_1",
                expires_in: 3600,
              });
            }
            expect(bodyText).toContain("refresh_token=rt_rotated_1");
            return Response.json({
              access_token: jwtRefreshed2,
              refresh_token: "rt_rotated_2",
              expires_in: 3600,
            });
          }

          if (url === "https://chatgpt.com/backend-api/codex/responses") {
            openAiCodexCalls += 1;
            seenAuthHeaders.push(headers.get("authorization") ?? "");
            expect(headers.get("chatgpt-account-id")).toBe("acct_1");
            // Second turn triggers a server-side 401 so engine must force-refresh once and retry.
            if (openAiCodexCalls === 2) {
              return new Response(JSON.stringify({ error: { message: "Token revoked" } }), {
                status: 401,
                headers: { "content-type": "application/json" },
              });
            }
            return makeSseStreamResponse([
              `data: ${JSON.stringify({ type: "response.output_text.delta", delta: `Codex reply #${openAiCodexCalls}` })}\n\n`,
              `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}\n\n`,
            ]);
          }

          if (url.endsWith("/models/claude-sonnet-4.6/policy")) {
            copilotPolicyCalls += 1;
            return new Response(null, { status: 200 });
          }

          if (url === "https://api.individual.githubcopilot.com/v1/messages") {
            copilotChatCalls += 1;
            expect(headers.get("authorization")).toBe("Bearer copilot_tok_live");
            return makeSseStreamResponse([
              `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Copilot ok" } })}\n\n`,
              `event: message_delta\ndata: ${JSON.stringify({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } })}\n\n`,
            ]);
          }

          throw new Error(`Unexpected fetch URL: ${url}`);
        }) as typeof fetch;

        const persistence = createMemoryMobileHostPersistence();
        const config = createDefaultMobileHostConfig({
          providers: {
            openai: {
              enabled: true,
              authMode: "oauth",
              oauth: {
                accessToken: jwtExpired,
                refreshToken: "rt_initial",
                expiresAt: clockMs - 1_000,
                accountId: "acct_1",
                email: "dev@example.com",
                obtainedAt: clockMs - 3_600_000,
              },
            },
            copilot: {
              enabled: true,
              authMode: "oauth",
              oauth: {
                accessToken: "copilot_tok_live",
                refreshToken: "gho_refresh",
                expiresAt: clockMs + 3_600_000,
                apiBaseUrl: "https://api.individual.githubcopilot.com",
                obtainedAt: clockMs,
              },
            },
          },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence,
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          fetchFn: fakeFetch,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        // Verify ServerConfig reports OAuth auth metadata and updated unavailableReason.
        const serverConfig = engine.buildServerConfig();
        const openAiServerProvider = serverConfig.providers.find(
          (p) => p.instanceId === mobileHostProviderInstanceId("openai"),
        );
        expect(openAiServerProvider?.auth).toEqual({
          status: "authenticated",
          type: "oauth",
          label: "ChatGPT Plus / Pro",
          email: "dev@example.com",
        });
        const geminiServerProvider = serverConfig.providers.find(
          (p) => p.instanceId === mobileHostProviderInstanceId("gemini"),
        );
        expect(geminiServerProvider?.unavailableReason).toBe(
          "Connect a subscription or API key in This device settings.",
        );

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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

          // Turn 1: Expired token auto-refreshes before calling Codex Responses API.
          const openAiThreadId = ThreadId.make("thread:oauth-openai");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:oauth-1"),
            threadId: openAiThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "OAuth test",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:oauth-1"),
              text: "Hello Codex",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(openAiThreadId));
          expect(openAiRefreshCalls).toBe(1);
          expect(store.config.providers.openai.oauth?.refreshToken).toBe("rt_rotated_1");

          // Turn 2: Token looks valid locally, server returns 401 -> force-refreshes once & retries cleanly.
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:oauth-2"),
            threadId: openAiThreadId,
            messageId: MessageId.make("msg:oauth-2"),
            text: "Follow up",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "mobile",
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(openAiThreadId));

          expect(openAiRefreshCalls).toBe(2);
          expect(openAiCodexCalls).toBe(3);
          expect(seenAuthHeaders).toEqual([
            `Bearer ${jwtRefreshed1}`,
            `Bearer ${jwtRefreshed1}`,
            `Bearer ${jwtRefreshed2}`,
          ]);
          const proj = yield* session.client[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId: openAiThreadId,
          });
          expect(proj.messages.filter((m) => m.role === "assistant").map((m) => m.text)).toEqual([
            "Codex reply #1",
            "Codex reply #3",
          ]);

          // Verify rotated token was persisted to SecureStore.
          const reloadedStore = new MobileHostStore({ persistence });
          yield* Effect.promise(() => reloadedStore.load());
          expect(reloadedStore.config.providers.openai.oauth?.refreshToken).toBe("rt_rotated_2");
          expect(reloadedStore.config.providers.openai.oauth?.accessToken).toBe(jwtRefreshed2);

          // Copilot turn calls model policy enablement best-effort once.
          const copilotThreadId = ThreadId.make("thread:oauth-copilot");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:copilot-1"),
            threadId: copilotThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Copilot test",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("copilot"),
              model: "claude-sonnet-4.6",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:copilot-1"),
              text: "Hi Copilot",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(copilotThreadId));
          expect(copilotPolicyCalls).toBe(1);
          expect(copilotChatCalls).toBe(1);
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cleans up virtual system-monitor observers on synchronous send throw, skips duplicate probe backfill, and deletes orphaned sessions on abrupt WS close",
    () =>
      Effect.gen(function* () {
        let clockMs = 1_760_020_000_000;
        let readHistoryCalls = 0;
        let readSampleCalls = 0;

        const sample: SystemMonitorSample = {
          v: 7,
          t: clockMs,
          static: {
            host: "Pixel 9 Orphan Test",
            os: "Android 15",
            cpuName: "Tensor G4",
            cores: 8,
            threads: 8,
            memTotal: 16 * 1024 * 1024 * 1024,
          },
          uptime: 1200,
          processes: 80,
          cpu: { total: 25, cores: [25], mhz: 2000, temp: 36 },
          mem: {
            used: 4 * 1024 * 1024 * 1024,
            total: 16 * 1024 * 1024 * 1024,
            available: 12 * 1024 * 1024 * 1024,
          },
          disk: { read: 0, write: 0, active: 0, volumes: [] },
          net: { down: 0, up: 0 },
          gpu: null,
          battery: { percent: 90, charging: false },
          top: [],
          sampleMs: 5,
        };
        const historyPoints: ReadonlyArray<SystemMonitorHistoryPoint> = [
          {
            t: clockMs - 60_000,
            cpu: 20,
            mem: 25,
            gpu: null,
            cpuTemp: 35,
            gpuTemp: null,
            read: 0,
            write: 0,
            down: 0,
            up: 0,
            top: [],
          },
        ];

        const systemMonitorProvider: MobileHostSystemMonitorProvider = {
          readSample: async (): Promise<ClientDeviceSystemSnapshot> => {
            readSampleCalls += 1;
            return {
              sample: { ...sample, t: clockMs },
              extra: {
                appMemoryBytes: 128 * 1024 * 1024,
                appNativeHeapBytes: 32 * 1024 * 1024,
                appManagedHeapBytes: 16 * 1024 * 1024,
                thermalStatus: "nominal",
                batteryTempC: 32,
                lowMemory: false,
                lowPowerMode: false,
                cpuLoadSource: "system",
              },
            };
          },
          readHistory: async () => {
            readHistoryCalls += 1;
            return historyPoints;
          },
        };

        const originalSetInterval = globalThis.setInterval;
        const originalClearInterval = globalThis.clearInterval;
        const capturedIntervals: Array<{
          readonly handle: ReturnType<typeof setInterval>;
          cleared: boolean;
        }> = [];
        const setIntervalSpy = vi.spyOn(globalThis, "setInterval").mockImplementation(((
          callback: () => void,
          ms?: number,
          ...rest: Array<unknown>
        ) => {
          if (ms === 2_000) {
            const entry = {
              handle: {
                __fakeOrphanTimer: capturedIntervals.length + 1,
              } as unknown as ReturnType<typeof setInterval>,
              cleared: false,
            };
            capturedIntervals.push(entry);
            return entry.handle;
          }
          return originalSetInterval(callback, ms, ...(rest as []));
        }) as typeof setInterval);
        const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(((
          handle?: ReturnType<typeof setInterval>,
        ) => {
          const match = capturedIntervals.find((entry) => entry.handle === handle);
          if (match) {
            match.cleared = true;
            return;
          }
          originalClearInterval(handle);
        }) as typeof clearInterval);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            setIntervalSpy.mockRestore();
            clearIntervalSpy.mockRestore();
          }),
        );

        const config = createDefaultMobileHostConfig({ deviceName: "Orphan Host" });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          systemMonitorProvider,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));

        // 1. Synchronous send() throw during terminal.observe initial snapshot must NOT leave
        //    a dangling observer or polling timer, and must remove the orphaned session.
        expect(
          engine.handleWsOpen("ws-throw", {
            url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            isLoopback: true,
            send: () => {
              throw new Error("socket write failed synchronously");
            },
            close: () => undefined,
          }),
        ).toBe(true);
        engine.handleWsMessage(
          "ws-throw",
          JSON.stringify({
            _tag: "Request",
            id: 1,
            tag: WS_METHODS.terminalObserve,
            payload: {
              threadId: "__glasscode_system_monitor__",
              terminalId: "system-monitor-throw",
            },
          }),
        );
        yield* Effect.promise(() => Promise.resolve());
        expect(capturedIntervals).toHaveLength(0);
        expect(readHistoryCalls).toBe(0);
        expect(readSampleCalls).toBe(0);

        // 2. Normal observe -> immediate probe write (< 2s) does NOT duplicate history backfill;
        //    abrupt handleWsClose stops polling AND deletes the orphaned virtual terminal session.
        const sentFrames: Array<string> = [];
        expect(
          engine.handleWsOpen("ws-live", {
            url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            isLoopback: true,
            send: (frame) => {
              sentFrames.push(frame);
            },
            close: () => undefined,
          }),
        ).toBe(true);

        const sendRpc = (clientId: string, id: number, tag: string, payload: unknown) => {
          engine.handleWsMessage(clientId, JSON.stringify({ _tag: "Request", id, tag, payload }));
        };

        sendRpc("ws-live", 10, WS_METHODS.terminalOpen, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-orphan",
          cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
        });
        yield* Effect.promise(() => Promise.resolve());
        const firstOpenFrame = JSON.parse(sentFrames.at(-1)!) as {
          exit?: { value?: { sessionGeneration?: string } };
        };
        const firstGeneration = firstOpenFrame.exit?.value?.sessionGeneration;
        expect(typeof firstGeneration).toBe("string");

        sendRpc("ws-live", 11, WS_METHODS.terminalObserve, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-orphan",
        });
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        expect(readHistoryCalls).toBe(1);
        expect(readSampleCalls).toBe(1);
        expect(capturedIntervals).toHaveLength(1);
        expect(capturedIntervals[0]?.cleared).toBe(false);

        // Probe write 500ms later skips duplicate backfill.
        clockMs += 500;
        sendRpc("ws-live", 12, WS_METHODS.terminalWrite, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-orphan",
          data: MOBILE_SYSTEM_MONITOR_PROBE_COMMAND,
        });
        yield* Effect.promise(() => Promise.resolve());
        expect(readHistoryCalls).toBe(1);
        expect(readSampleCalls).toBe(1);

        // Abrupt disconnect removes observer, stops polling, and deletes orphaned session.
        engine.handleWsClose("ws-live");
        expect(capturedIntervals[0]?.cleared).toBe(true);

        // Reconnect another client and verify session was deleted (probe no-ops and terminalOpen creates a new generation).
        const secondFrames: Array<string> = [];
        expect(
          engine.handleWsOpen("ws-live-2", {
            url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            isLoopback: true,
            send: (frame) => {
              secondFrames.push(frame);
            },
            close: () => undefined,
          }),
        ).toBe(true);
        clockMs += 5_000;
        sendRpc("ws-live-2", 20, WS_METHODS.terminalWrite, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-orphan",
          data: MOBILE_SYSTEM_MONITOR_PROBE_COMMAND,
        });
        yield* Effect.promise(() => Promise.resolve());
        expect(readHistoryCalls).toBe(1);
        expect(readSampleCalls).toBe(1);

        sendRpc("ws-live-2", 21, WS_METHODS.terminalOpen, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-orphan",
          cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
        });
        yield* Effect.promise(() => Promise.resolve());
        const secondOpenFrame = JSON.parse(secondFrames.at(-1)!) as {
          exit?: { value?: { sessionGeneration?: string } };
        };
        const secondGeneration = secondOpenFrame.exit?.value?.sessionGeneration;
        expect(typeof secondGeneration).toBe("string");
        expect(secondGeneration).not.toBe(firstGeneration);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "isolates OAuth baseUrl from custom API-key proxies, forwards supportedEndpoints, and preserves reasoningContent across tool-call replays",
    () =>
      Effect.gen(function* () {
        const clockMs = 1_760_030_000_000;
        const requestedUrls: Array<string> = [];
        let kimiCalls = 0;
        let secondKimiRequestMessages: Array<Record<string, unknown>> = [];

        const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          requestedUrls.push(url);

          if (url === "https://api.individual.githubcopilot.com/models/custom-resp-model/policy") {
            return new Response(null, { status: 200 });
          }

          if (url === "https://api.individual.githubcopilot.com/responses") {
            return makeSseStreamResponse([
              `data: ${JSON.stringify({ type: "response.output_text.delta", delta: "Responses endpoint used!" })}\n\n`,
              `data: ${JSON.stringify({ type: "response.completed", response: { status: "completed" } })}\n\n`,
            ]);
          }

          if (url === "https://api.kimi.com/coding/v1/chat/completions") {
            kimiCalls += 1;
            const body = JSON.parse(String(init?.body ?? "{}")) as {
              messages: Array<Record<string, unknown>>;
            };
            if (kimiCalls === 1) {
              return makeSseStreamResponse([
                `data: ${JSON.stringify({
                  choices: [
                    {
                      delta: {
                        reasoning_content: "First I should inspect the device state.",
                        tool_calls: [
                          {
                            index: 0,
                            id: "call_kimi_1",
                            type: "function",
                            function: { name: "phone_get_device_state", arguments: "{}" },
                          },
                        ],
                      },
                      finish_reason: "tool_calls",
                    },
                  ],
                })}\n\ndata: [DONE]\n\n`,
              ]);
            }
            secondKimiRequestMessages = body.messages;
            return makeSseStreamResponse([
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      reasoning_content: "Now summarize the battery.",
                      content: "Battery is 90%.",
                    },
                    finish_reason: "stop",
                  },
                ],
              })}\n\ndata: [DONE]\n\n`,
            ]);
          }

          throw new Error(`Unexpected fetch URL: ${url}`);
        }) as typeof fetch;

        const customProxyUrl = "https://custom-proxy.example.com/v1";
        const config = createDefaultMobileHostConfig({
          platform: "android",
          phoneAutomationEnabled: true,
          approvalMode: "auto",
          providers: {
            openai: {
              enabled: true,
              authMode: "oauth",
              baseUrl: customProxyUrl,
              oauth: {
                accessToken: "oa_tok",
                refreshToken: "oa_rt",
                expiresAt: clockMs + 3_600_000,
                accountId: "acct_oa",
                obtainedAt: clockMs,
              },
            },
            anthropic: {
              enabled: true,
              authMode: "oauth",
              baseUrl: customProxyUrl,
              oauth: {
                accessToken: "ant_tok",
                refreshToken: "ant_rt",
                expiresAt: clockMs + 3_600_000,
                obtainedAt: clockMs,
              },
            },
            xai: {
              enabled: true,
              authMode: "oauth",
              baseUrl: customProxyUrl,
              oauth: {
                accessToken: "xai_tok",
                refreshToken: "xai_rt",
                expiresAt: clockMs + 3_600_000,
                obtainedAt: clockMs,
              },
            },
            kimi: {
              enabled: true,
              authMode: "oauth",
              baseUrl: customProxyUrl,
              oauth: {
                accessToken: "kimi_tok",
                refreshToken: "kimi_rt",
                expiresAt: clockMs + 3_600_000,
                obtainedAt: clockMs,
              },
            },
            copilot: {
              enabled: true,
              authMode: "oauth",
              baseUrl: customProxyUrl,
              oauth: {
                accessToken: "cop_tok",
                refreshToken: "cop_rt",
                expiresAt: clockMs + 3_600_000,
                apiBaseUrl: "https://api.individual.githubcopilot.com",
                discoveredModels: [
                  {
                    slug: "custom-resp-model",
                    name: "Custom Responses Model",
                    isDefault: true,
                    supportedEndpoints: ["/responses"],
                  },
                ],
                obtainedAt: clockMs,
              },
            },
          },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          automationBackend: createFakePhoneBackend([]),
          fetchFn: fakeFetch,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        // 1. OAuth resolveProviderAuth must NEVER leak custom API-key baseUrl.
        for (const providerId of ["openai", "anthropic", "xai", "kimi"] as const) {
          const auth = yield* Effect.promise(() => engine.resolveProviderAuth(providerId));
          expect(auth.authMode).toBe("oauth");
          expect(auth.baseUrl).toBeUndefined();
        }
        const copilotAuth = yield* Effect.promise(() => engine.resolveProviderAuth("copilot"));
        expect(copilotAuth.baseUrl).toBe("https://api.individual.githubcopilot.com");

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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

          // 2. Copilot forwards supportedEndpoints (["/responses"]) to streamMobileLlmCompletion.
          const copilotThreadId = ThreadId.make("thread:copilot-supported-endpoints");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:cop-ep"),
            threadId: copilotThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Copilot endpoints",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("copilot"),
              model: "custom-resp-model",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:cop-ep"),
              text: "Hello",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(copilotThreadId));
          expect(requestedUrls).toContain("https://api.individual.githubcopilot.com/responses");
          expect(requestedUrls.some((url) => url.includes("custom-proxy.example.com"))).toBe(false);

          // 3. Kimi multi-turn tool call hits official Kimi endpoint (not custom proxy) and preserves reasoningContent.
          const kimiThreadId = ThreadId.make("thread:kimi-reasoning");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:kimi-r"),
            threadId: kimiThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Kimi reasoning",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("kimi"),
              model: "kimi-for-coding",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:kimi-r"),
              text: "Check battery",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(kimiThreadId));

          expect(kimiCalls).toBe(2);
          const kimiRecord = store.getThreadRecord(kimiThreadId);
          const assistantLlmMessages = (kimiRecord?.llmMessages ?? []).filter(
            (msg) => msg.role === "assistant",
          );
          expect(assistantLlmMessages[0]?.reasoningContent).toBe(
            "First I should inspect the device state.",
          );
          expect(assistantLlmMessages[1]?.reasoningContent).toBe("Now summarize the battery.");
          const replayedAssistant = secondKimiRequestMessages.find(
            (msg) => msg.role === "assistant",
          );
          expect(replayedAssistant?.reasoning_content).toBe(
            "First I should inspect the device state.",
          );
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gates background System Monitor polling by powerMode (stops in balanced/foreground_only, stays live in always_on, resumes on foreground)",
    () =>
      Effect.gen(function* () {
        let clockMs = 1_760_060_000_000;
        let readSampleCalls = 0;
        let readHistoryCalls = 0;

        const baseSample: SystemMonitorSample = {
          v: 7,
          t: clockMs,
          static: {
            host: "Pixel 9 Power Mode",
            os: "Android 15",
            cpuName: "Tensor G4",
            cores: 8,
            threads: 8,
            memTotal: 16 * 1024 * 1024 * 1024,
          },
          uptime: 900,
          processes: 64,
          cpu: { total: 22, cores: [22], mhz: 2100, temp: 35 },
          mem: {
            used: 6 * 1024 * 1024 * 1024,
            total: 16 * 1024 * 1024 * 1024,
            available: 10 * 1024 * 1024 * 1024,
          },
          disk: { read: 0, write: 0, active: 0, volumes: [] },
          net: { down: 0, up: 0 },
          gpu: null,
          battery: { percent: 85, charging: false },
          top: [],
          sampleMs: 4,
        };

        const systemMonitorProvider: MobileHostSystemMonitorProvider = {
          readSample: async (): Promise<ClientDeviceSystemSnapshot> => {
            readSampleCalls += 1;
            return {
              sample: { ...baseSample, t: clockMs },
              extra: {
                appMemoryBytes: 120 * 1024 * 1024,
                appNativeHeapBytes: 30 * 1024 * 1024,
                appManagedHeapBytes: 20 * 1024 * 1024,
                thermalStatus: "nominal",
                batteryTempC: 31,
                lowMemory: false,
                lowPowerMode: false,
                cpuLoadSource: "system",
              },
            };
          },
          readHistory: async () => {
            readHistoryCalls += 1;
            return [];
          },
        };

        const originalSetInterval = globalThis.setInterval;
        const originalClearInterval = globalThis.clearInterval;
        const capturedIntervals: Array<{
          readonly handle: ReturnType<typeof setInterval>;
          readonly callback: () => void;
          cleared: boolean;
        }> = [];
        const setIntervalSpy = vi.spyOn(globalThis, "setInterval").mockImplementation(((
          callback: () => void,
          ms?: number,
          ...rest: Array<unknown>
        ) => {
          if (ms === 2_000) {
            const entry = {
              handle: {
                __fakePowerTimer: capturedIntervals.length + 1,
              } as unknown as ReturnType<typeof setInterval>,
              callback,
              cleared: false,
            };
            capturedIntervals.push(entry);
            return entry.handle;
          }
          return originalSetInterval(callback, ms, ...(rest as []));
        }) as typeof setInterval);
        const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval").mockImplementation(((
          handle?: ReturnType<typeof setInterval>,
        ) => {
          const match = capturedIntervals.find((entry) => entry.handle === handle);
          if (match) {
            match.cleared = true;
            return;
          }
          originalClearInterval(handle);
        }) as typeof clearInterval);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            setIntervalSpy.mockRestore();
            clearIntervalSpy.mockRestore();
          }),
        );

        const config = createDefaultMobileHostConfig({
          deviceName: "Pixel 9 Power Mode",
          powerMode: "balanced",
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({
          store,
          systemMonitorProvider,
          now: () => clockMs,
        });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));

        expect(engine.buildServerConfig().environment.alwaysOn).toBe(false);

        const frames: Array<string> = [];
        expect(
          engine.handleWsOpen("ws-power", {
            url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            isLoopback: true,
            send: (frame) => {
              frames.push(frame);
              try {
                const parsed = JSON.parse(frame) as { _tag?: string; requestId?: number | string };
                if (parsed._tag === "Chunk" && parsed.requestId !== undefined) {
                  engine.handleWsMessage(
                    "ws-power",
                    JSON.stringify({ _tag: "Ack", requestId: parsed.requestId }),
                  );
                }
              } catch {
                // Ignore non-JSON frames.
              }
            },
            close: () => undefined,
          }),
        ).toBe(true);

        const sendRpc = (id: number, tag: string, payload: unknown) => {
          engine.handleWsMessage("ws-power", JSON.stringify({ _tag: "Request", id, tag, payload }));
        };

        // 1. Observe in foreground -> polling timer starts & server.getHostResources caches snapshot.
        sendRpc(1, WS_METHODS.terminalObserve, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-power",
        });
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        expect(capturedIntervals).toHaveLength(1);
        expect(capturedIntervals[0]?.cleared).toBe(false);
        expect(readSampleCalls).toBe(1);

        sendRpc(10, WS_METHODS.serverGetHostResources, {});
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        expect(readSampleCalls).toBe(2);

        // 2. Going to background in balanced mode stops polling AND closes active system-monitor sessions cleanly with type:"closed".
        engine.setAppInForeground(false);
        expect(capturedIntervals[0]?.cleared).toBe(true);
        expect(frames.some((frame) => frame.includes('"type":"closed"'))).toBe(true);
        const samplesBeforeBgTick = readSampleCalls;
        capturedIntervals[0]?.callback();
        yield* Effect.promise(() => Promise.resolve());
        expect(readSampleCalls).toBe(samplesBeforeBgTick);

        // 2b. While backgrounded in balanced mode, server.getHostResources returns cached snapshot WITHOUT calling readSample().
        const framesBeforeBgResources = frames.length;
        sendRpc(11, WS_METHODS.serverGetHostResources, {});
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        expect(readSampleCalls).toBe(samplesBeforeBgTick);
        const bgResourceFrame = frames.slice(framesBeforeBgResources).join("");
        expect(bgResourceFrame).toContain('"cpuCount":8');

        // 2c. Calling terminalOpen for system monitor while backgrounded in balanced returns retryable TerminalCwdStatError (NOT EnvironmentAuthorizationError).
        const framesBeforeBgOpen = frames.length;
        sendRpc(12, WS_METHODS.terminalOpen, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-bg-open",
          cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
        });
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        const bgOpenFrame = frames.slice(framesBeforeBgOpen).join("");
        expect(bgOpenFrame).toContain("TerminalCwdStatError");
        expect(bgOpenFrame).not.toContain("EnvironmentAuthorizationError");
        expect(bgOpenFrame).toContain(
          "Mobile host system monitor is paused while the device is in the background.",
        );

        // 3. Switching to always_on while backgrounded updates descriptor.alwaysOn and allows reconnecting & polling!
        store.updateConfig((current) => ({ ...current, powerMode: "always_on" }));
        expect(engine.buildServerConfig().environment.alwaysOn).toBe(true);
        sendRpc(13, WS_METHODS.terminalOpen, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-always-on",
          cwd: MOBILE_HOST_DEFAULT_WORKSPACE_ROOT,
        });
        sendRpc(14, WS_METHODS.terminalObserve, {
          threadId: "__glasscode_system_monitor__",
          terminalId: "system-monitor-always-on",
        });
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        expect(capturedIntervals).toHaveLength(2);
        expect(capturedIntervals[1]?.cleared).toBe(false);
        expect(readSampleCalls).toBeGreaterThan(samplesBeforeBgTick);

        // 4. Switching to foreground_only while backgrounded closes active sessions and stops polling again.
        const framesBeforeFgOnly = frames.length;
        store.updateConfig((current) => ({ ...current, powerMode: "foreground_only" }));
        expect(engine.buildServerConfig().environment.alwaysOn).toBe(false);
        expect(capturedIntervals[1]?.cleared).toBe(true);
        expect(
          frames.slice(framesBeforeFgOnly).some((frame) => frame.includes('"type":"closed"')),
        ).toBe(true);

        // 5. Attaching a fresh observer while backgrounded in foreground_only does NOT emit @@SM-UNSUPPORTED@@
        //    and does NOT start polling until returning to foreground.
        const bgFrames: Array<string> = [];
        expect(
          engine.handleWsOpen("ws-bg-attach", {
            url: `${MOBILE_HOST_LOOPBACK_WS_ORIGIN}/ws`,
            headers: { authorization: `Bearer ${config.loopbackToken}` },
            isLoopback: true,
            send: (frame) => {
              bgFrames.push(frame);
            },
            close: () => undefined,
          }),
        ).toBe(true);
        engine.handleWsMessage(
          "ws-bg-attach",
          JSON.stringify({
            _tag: "Request",
            id: 2,
            tag: WS_METHODS.terminalObserve,
            payload: {
              threadId: "__glasscode_system_monitor__",
              terminalId: "system-monitor-bg-new",
            },
          }),
        );
        yield* Effect.promise(() => Promise.resolve());
        expect(bgFrames.some((frame) => frame.includes("@@SM-UNSUPPORTED@@"))).toBe(false);
        expect(capturedIntervals).toHaveLength(2);

        // 6. Returning to foreground automatically resumes polling for active observers and re-enables terminalOpen!
        const historyBeforeFg = readHistoryCalls;
        engine.setAppInForeground(true);
        yield* Effect.promise(() => Promise.resolve());
        yield* Effect.promise(() => Promise.resolve());
        expect(capturedIntervals.length).toBe(3);
        expect(capturedIntervals[2]?.cleared).toBe(false);
        expect(readHistoryCalls).toBeGreaterThan(historyBeforeFg);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "supports unified cross-model shared memory tools, custom instructions, backward-compatible persistence, and seamless mid-thread provider switching",
    () =>
      Effect.gen(function* () {
        const clockMs = 1_760_070_000_000;
        let geminiCalls = 0;
        let kimiCalls = 0;
        let anthropicCalls = 0;
        let capturedGeminiTools: Array<{ readonly name: string }> = [];
        let capturedGeminiSystem = "";
        let capturedAnthropicSystem = "";
        let capturedAnthropicMessages: Array<Record<string, unknown>> = [];

        const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;

          if (url.includes("generativelanguage.googleapis.com")) {
            geminiCalls += 1;
            const sysParts = (
              body.systemInstruction as { parts?: Array<{ text?: string }> } | undefined
            )?.parts;
            capturedGeminiSystem = sysParts?.[0]?.text ?? "";
            const tools = (
              body.tools as Array<{ functionDeclarations?: Array<{ name: string }> }> | undefined
            )?.[0]?.functionDeclarations;
            capturedGeminiTools = tools ?? [];

            if (geminiCalls === 1) {
              return makeSseStreamResponse([
                `data: ${JSON.stringify({
                  candidates: [
                    {
                      content: {
                        parts: [
                          {
                            functionCall: {
                              name: "memory_save",
                              args: { content: "Prefers Kyoto coffee shops" },
                            },
                            thoughtSignature: "gem-sig-1",
                          },
                          {
                            functionCall: {
                              name: "memory_save",
                              args: { content: "prefers   kyoto coffee shops." },
                            },
                            thoughtSignature: "gem-sig-2",
                          },
                        ],
                      },
                      finishReason: "STOP",
                    },
                  ],
                })}\n\n`,
              ]);
            }
            return makeSseStreamResponse([
              `data: ${JSON.stringify({
                candidates: [
                  {
                    content: { parts: [{ text: "Saved your Kyoto coffee preference!" }] },
                    finishReason: "STOP",
                  },
                ],
              })}\n\n`,
            ]);
          }

          if (url.includes("api.kimi.com")) {
            kimiCalls += 1;
            if (kimiCalls === 1) {
              return makeSseStreamResponse([
                `data: ${JSON.stringify({
                  choices: [
                    {
                      delta: {
                        reasoning_content: "Kimi internal chain of thought.",
                        tool_calls: [
                          {
                            index: 0,
                            id: "call_gemini_1",
                            type: "function",
                            function: {
                              name: "memory_save",
                              arguments: JSON.stringify({ content: "Uses Pixel 9 Pro" }),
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
                  {
                    delta: {
                      reasoning_content: "Done saving Pixel 9 Pro.",
                      content: "Noted your Pixel 9 Pro.",
                    },
                    finish_reason: "stop",
                  },
                ],
              })}\n\ndata: [DONE]\n\n`,
            ]);
          }

          if (url.includes("api.anthropic.com")) {
            anthropicCalls += 1;
            capturedAnthropicSystem = typeof body.system === "string" ? body.system : "";
            capturedAnthropicMessages = (body.messages as Array<Record<string, unknown>>) ?? [];
            if (anthropicCalls === 1) {
              return makeSseStreamResponse([
                `event: content_block_start\ndata: ${JSON.stringify({
                  type: "content_block_start",
                  index: 0,
                  content_block: {
                    type: "tool_use",
                    id: "toolu_del_1",
                    name: "memory_delete",
                    input: {},
                  },
                })}\n\n`,
                `event: content_block_delta\ndata: ${JSON.stringify({
                  type: "content_block_delta",
                  index: 0,
                  delta: {
                    type: "input_json_delta",
                    partial_json: JSON.stringify({ match: "pixel 9" }),
                  },
                })}\n\n`,
                `event: message_delta\ndata: ${JSON.stringify({
                  type: "message_delta",
                  delta: { stop_reason: "tool_use" },
                  usage: { output_tokens: 10 },
                })}\n\n`,
              ]);
            }
            return makeSseStreamResponse([
              `event: content_block_delta\ndata: ${JSON.stringify({
                type: "content_block_delta",
                index: 0,
                delta: { type: "text_delta", text: "Removed Pixel 9 Pro and kept Kyoto coffee!" },
              })}\n\n`,
              `event: message_delta\ndata: ${JSON.stringify({
                type: "message_delta",
                delta: { stop_reason: "end_turn" },
                usage: { output_tokens: 12 },
              })}\n\n`,
            ]);
          }

          throw new Error(`Unexpected URL: ${url}`);
        }) as typeof fetch;

        const persistence = createMemoryMobileHostPersistence();
        const config = createDefaultMobileHostConfig({
          deviceName: "Standalone iPhone",
          platform: "ios",
          phoneAutomationEnabled: false,
          customInstructions: "Keep replies brief and direct.",
          providers: {
            gemini: { enabled: true, apiKey: "gm-key" },
            kimi: { enabled: true, apiKey: "km-key" },
            anthropic: { enabled: true, apiKey: "sk-ant-key" },
          },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence,
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({ store, fetchFn: fakeFetch, now: () => clockMs });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
        const wsCtor = createMobileHostEffectWebSocketConstructor();
        const runtimeLayer = Layer.mergeAll(
          layerRemoteHttpClient(loopbackFetch),
          RpcSession.layer({}),
        ).pipe(Layer.provide(Layer.succeed(Socket.WebSocketConstructor, wsCtor)));

        const threadId = ThreadId.make("thread:cross-provider-1");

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

          // Turn 1: Gemini on iOS (phone automation off, memory tools still exposed!) saves memory + deduplicates.
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:xp-1"),
            threadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Cross-provider thread",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("gemini"),
              model: "gemini-2.5-pro",
            },
            runtimeMode: "approval-required",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:xp-1"),
              text: "Remember I love Kyoto coffee shops.",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(threadId));

          expect(capturedGeminiTools.map((t) => t.name)).toEqual(["memory_save", "memory_delete"]);
          expect(capturedGeminiSystem).toContain("Keep replies brief and direct.");
          expect(store.config.sharedMemory).toHaveLength(1);
          expect(store.config.sharedMemory[0]?.content.toLowerCase()).toContain("kyoto coffee");

          // Turn 2: Switch mid-thread to Kimi (which emits reasoningContent + colliding tool id `call_gemini_1`).
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:xp-2"),
            threadId,
            messageId: MessageId.make("msg:xp-2"),
            text: "Also remember I use a Pixel 9 Pro.",
            attachments: [],
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("kimi"),
              model: "kimi-for-coding",
            },
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "mobile",
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(threadId));
          expect(store.config.sharedMemory).toHaveLength(2);

          // Turn 3: Switch mid-thread to Anthropic Claude.
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "thread.model-selection.set",
            commandId: CommandId.make("cmd:xp-switch"),
            threadId,
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("anthropic"),
              model: "claude-sonnet-4-6",
            },
          });
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "message.dispatch",
            commandId: CommandId.make("cmd:xp-3"),
            threadId,
            messageId: MessageId.make("msg:xp-3"),
            text: "Forget the Pixel 9 Pro note.",
            attachments: [],
            dispatchMode: { type: "queue_after_active" },
            createdBy: "user",
            creationSource: "mobile",
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(threadId));

          // Verify Anthropic received both custom instructions & shared memory saved by Gemini/Kimi!
          expect(capturedAnthropicSystem).toContain("Keep replies brief and direct.");
          expect(capturedAnthropicSystem).toContain("kyoto coffee");
          // Verify Anthropic history has unique tool_use IDs and zero Kimi reasoning_content / Gemini thoughtSignature leaks!
          const serializedAnthropicHistory = JSON.stringify(capturedAnthropicMessages);
          expect(serializedAnthropicHistory).not.toContain("reasoning_content");
          expect(serializedAnthropicHistory).not.toContain("thoughtSignature");
          const toolUseIds: Array<string> = [];
          for (const msg of capturedAnthropicMessages) {
            if (Array.isArray(msg.content)) {
              for (const block of msg.content as Array<Record<string, unknown>>) {
                if (block.type === "tool_use" && typeof block.id === "string") {
                  toolUseIds.push(block.id);
                }
              }
            }
          }
          expect(new Set(toolUseIds).size).toBe(toolUseIds.length);
          expect(toolUseIds.length).toBeGreaterThanOrEqual(3);

          // Verify memory_delete removed Pixel 9 Pro and kept Kyoto coffee.
          expect(store.config.sharedMemory).toHaveLength(1);
          expect(store.config.sharedMemory[0]?.content.toLowerCase()).toContain("kyoto coffee");

          // Verify thread shell tracks all 3 providers in providerInstanceHistory!
          const shell = store.buildThreadShell(store.getThreadRecord(threadId)!);
          expect(shell.providerInstanceHistory).toEqual([
            mobileHostProviderInstanceId("gemini"),
            mobileHostProviderInstanceId("kimi"),
            mobileHostProviderInstanceId("anthropic"),
          ]);
        }).pipe(Effect.provide(runtimeLayer));

        // Verify persistence reload preserves customInstructions, sharedMemory, powerMode, showHostNotification.
        const reloaded = new MobileHostStore({ persistence });
        yield* Effect.promise(() => reloaded.load());
        expect(reloaded.config.customInstructions).toBe("Keep replies brief and direct.");
        expect(reloaded.config.sharedMemory).toHaveLength(1);
        expect(reloaded.config.powerMode).toBe("balanced");
        expect(reloaded.config.showHostNotification).toBe(false);

        // Verify backward-compatible reload of legacy config JSON missing new fields.
        const legacyPersistence = createMemoryMobileHostPersistence();
        yield* Effect.promise(() =>
          legacyPersistence.writeText(
            "mobile-host-config.json",
            JSON.stringify({
              version: 1,
              enabled: true,
              environmentId: "env:mobile:legacy-1",
              deviceName: "Legacy Phone",
              platform: "android",
              deviceKind: "phone",
              port: 3774,
              remoteAccessEnabled: false,
              phoneAutomationEnabled: true,
              approvalMode: "smart",
              providers: {},
            }),
          ),
        );
        const legacyStore = new MobileHostStore({ persistence: legacyPersistence });
        yield* Effect.promise(() => legacyStore.load());
        expect(legacyStore.config.powerMode).toBe("balanced");
        expect(legacyStore.config.showHostNotification).toBe(false);
        expect(legacyStore.config.customInstructions).toBe("");
        expect(legacyStore.config.sharedMemory).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "retries once without tools for non-tool-capable models, caps colliding tool_call_ids to 40 chars, and falls back to match on memory_delete when id is wrong",
    () =>
      Effect.gen(function* () {
        const clockMs = 1_760_090_000_000;
        const openRouterRequests: Array<{ readonly hasTools: boolean }> = [];
        const customOllamaRequests: Array<{ readonly hasTools: boolean }> = [];
        const openAiCapturedToolIds: Array<string> = [];
        let openAiStep = 0;

        const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;

          if (url.includes("openrouter.ai")) {
            const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
            openRouterRequests.push({ hasTools });
            if (hasTools) {
              return new Response(
                JSON.stringify({
                  error: { message: "No endpoints found that support tool use." },
                }),
                { status: 404, headers: { "content-type": "application/json" } },
              );
            }
            return makeSseStreamResponse([
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: { content: "DeepSeek R1 answered without tools." },
                    finish_reason: "stop",
                  },
                ],
              })}\n\ndata: [DONE]\n\n`,
            ]);
          }

          if (url.includes("127.0.0.1:11434")) {
            const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
            customOllamaRequests.push({ hasTools });
            if (hasTools) {
              return new Response(
                JSON.stringify({
                  error: { message: "deepseek-r1:latest does not support tools" },
                }),
                { status: 400, headers: { "content-type": "application/json" } },
              );
            }
            return makeSseStreamResponse([
              `data: ${JSON.stringify({
                choices: [
                  { delta: { content: "Ollama answered without tools." }, finish_reason: "stop" },
                ],
              })}\n\ndata: [DONE]\n\n`,
            ]);
          }

          if (url.includes("api.openai.com")) {
            openAiStep += 1;
            const sentMessages = (body.messages as Array<Record<string, unknown>>) ?? [];
            for (const msg of sentMessages) {
              if (Array.isArray(msg.tool_calls)) {
                for (const call of msg.tool_calls as Array<{ id?: string }>) {
                  if (typeof call.id === "string") {
                    openAiCapturedToolIds.push(call.id);
                  }
                }
              }
              if (msg.role === "tool" && typeof msg.tool_call_id === "string") {
                openAiCapturedToolIds.push(msg.tool_call_id);
              }
            }

            const longCollidingId = `call_${"x".repeat(48)}`;
            if (openAiStep === 1 || openAiStep === 2) {
              return makeSseStreamResponse([
                `data: ${JSON.stringify({
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: longCollidingId,
                            type: "function",
                            function: {
                              name: "memory_save",
                              arguments: JSON.stringify({
                                content: `Fact #${openAiStep} about coffee`,
                              }),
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
            if (openAiStep === 3) {
              // Pass a WRONG id AND a valid match to verify Finding #13 fallback!
              return makeSseStreamResponse([
                `data: ${JSON.stringify({
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: longCollidingId,
                            type: "function",
                            function: {
                              name: "memory_delete",
                              arguments: JSON.stringify({
                                id: "mem_hallucinated_wrong_id",
                                match: "Fact #1",
                              }),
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
                choices: [{ delta: { content: "All memory ops done." }, finish_reason: "stop" }],
              })}\n\ndata: [DONE]\n\n`,
            ]);
          }

          throw new Error(`Unexpected URL: ${url}`);
        }) as typeof fetch;

        const config = createDefaultMobileHostConfig({
          providers: {
            openrouter: { enabled: true, apiKey: "or-key", customModel: "deepseek/deepseek-r1" },
            custom: {
              enabled: true,
              apiKey: "",
              baseUrl: "http://127.0.0.1:11434/v1",
              customModel: "deepseek-r1:latest",
            },
            openai: { enabled: true, apiKey: "sk-openai" },
          },
        });
        const store = new MobileHostStore({
          initialConfig: config,
          persistence: createMemoryMobileHostPersistence(),
          now: () => clockMs,
        });
        const engine = new MobileHostEngine({ store, fetchFn: fakeFetch, now: () => clockMs });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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

          // 1. OpenRouter deepseek/deepseek-r1 HTTP 404 tool-use error retries once without tools and succeeds.
          const orThreadId = ThreadId.make("thread:no-tools-openrouter");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:no-tools-or"),
            threadId: orThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "OpenRouter R1",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openrouter"),
              model: "deepseek/deepseek-r1",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:no-tools-or"),
              text: "Solve 2+2",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(orThreadId));
          expect(openRouterRequests).toEqual([{ hasTools: true }, { hasTools: false }]);
          expect(store.getThreadRecord(orThreadId)?.runs.at(-1)?.status).toBe("completed");
          expect(store.getThreadRecord(orThreadId)?.messages.at(-1)?.text).toBe(
            "DeepSeek R1 answered without tools.",
          );

          // 2. Local Ollama HTTP 400 "does not support tools" retries once without tools and succeeds.
          const ollamaThreadId = ThreadId.make("thread:no-tools-ollama");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:no-tools-ollama"),
            threadId: ollamaThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Ollama R1",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("custom"),
              model: "deepseek-r1:latest",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:no-tools-ollama"),
              text: "Hello local model",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(ollamaThreadId));
          expect(customOllamaRequests).toEqual([{ hasTools: true }, { hasTools: false }]);
          expect(store.getThreadRecord(ollamaThreadId)?.runs.at(-1)?.status).toBe("completed");

          // 3. Colliding 53-char tool_call_ids are capped to <= 40 chars (including _N suffix) AND
          //    memory_delete falls back to `match` when `id` doesn't match any entry!
          const openAiThreadId = ThreadId.make("thread:tool-id-cap-and-mem-delete");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:tool-id-cap"),
            threadId: openAiThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Tool ID & Memory Delete",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:tool-id-cap"),
              text: "Save two facts then delete the first one",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(openAiThreadId));

          expect(openAiStep).toBe(4);
          expect(openAiCapturedToolIds.length).toBeGreaterThanOrEqual(6);
          for (const id of openAiCapturedToolIds) {
            expect(id.length).toBeLessThanOrEqual(40);
          }
          // Verify distinct suffixed IDs were actually emitted for the colliding 53-char raw IDs.
          expect(new Set(openAiCapturedToolIds).size).toBe(3);

          // Verify memory_delete with wrong id + valid match deleted Fact #1 and kept Fact #2.
          expect(store.config.sharedMemory.map((entry) => entry.content)).toEqual([
            "Fact #2 about coffee",
          ]);

          // Also verify exact id match still takes priority and does NOT over-delete via match.
          const extra = store.addSharedMemoryEntry("Fact #3 about coffee");
          expect(extra).not.toBeNull();
          const exactRemoved = store.deleteSharedMemoryEntry({
            id: extra!.entry.id,
            match: "coffee",
          });
          expect(exactRemoved.map((entry) => entry.id)).toEqual([extra!.entry.id]);
          expect(store.config.sharedMemory.map((entry) => entry.content)).toEqual([
            "Fact #2 about coffee",
          ]);
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "exposes scratch/newProjects roots, implements scratch/createNew/file/filesystem RPCs, and isolates Temporary Chat from shared memory",
    () =>
      Effect.gen(function* () {
        const capturedLlmBodies: Array<{
          readonly systemPrompt: string;
          readonly toolNames: ReadonlyArray<string>;
        }> = [];

        const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            readonly messages?: ReadonlyArray<{ readonly role: string; readonly content: unknown }>;
            readonly tools?: ReadonlyArray<{ readonly function?: { readonly name?: string } }>;
          };
          const systemMessage = body.messages?.find((m) => m.role === "system");
          const systemPrompt =
            typeof systemMessage?.content === "string" ? systemMessage.content : "";
          const toolNames = (body.tools ?? [])
            .map((tool) => tool.function?.name)
            .filter((name): name is string => typeof name === "string");
          capturedLlmBodies.push({ systemPrompt, toolNames });
          return makeSseStreamResponse([
            `data: ${JSON.stringify({
              choices: [{ delta: { content: "Acknowledged." }, finish_reason: "stop" }],
            })}\n\ndata: [DONE]\n\n`,
          ]);
        }) as typeof fetch;

        const config = createDefaultMobileHostConfig({
          deviceName: "Pixel 9 Host",
          platform: "android",
          phoneAutomationEnabled: false,
          customInstructions: "SECRET_CUSTOM_INSTRUCTION_MARKER",
          sharedMemory: [
            {
              id: "mem_secret_1",
              content: "SECRET_SHARED_MEMORY_MARKER",
              createdAtMs: 1_760_000_000_000,
              updatedAtMs: 1_760_000_000_000,
            },
          ],
          providers: {
            openai: { enabled: true, apiKey: "sk-temp-isolation" },
          },
        });
        const persistence = createMemoryMobileHostPersistence();
        const store = new MobileHostStore({ initialConfig: config, persistence });
        const engine = new MobileHostEngine({ store, fetchFn: fakeFetch });
        yield* Effect.addFinalizer(() => Effect.sync(() => engine.dispose()));
        setActiveMobileHostEngine(engine);

        // 1. ServerConfig exposes scratchWorkspaceRoot and newProjectsRoot and resolves temp chat cleanly.
        const serverConfig = engine.buildServerConfig();
        expect(serverConfig.scratchWorkspaceRoot).toBe(MOBILE_HOST_SCRATCH_WORKSPACE_ROOT);
        expect(serverConfig.newProjectsRoot).toBe(MOBILE_HOST_NEW_PROJECTS_ROOT);
        expect(resolveTemporaryChatWorkspaceRoot(serverConfig)).toBe(
          "/device/glasscode-temp-chats",
        );

        const loopbackFetch = createMobileHostFetch(async () => {
          throw new Error("Unexpected external fetch");
        });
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

          // 2. projects.ensureScratch creates and protects MOBILE_HOST_SCRATCH_PROJECT_ID.
          const scratch = yield* session.client[WS_METHODS.projectsEnsureScratch]({});
          expect(scratch.projectId).toBe(MOBILE_HOST_SCRATCH_PROJECT_ID);
          expect(store.getProject(MOBILE_HOST_SCRATCH_PROJECT_ID)?.workspaceRoot).toBe(
            MOBILE_HOST_SCRATCH_WORKSPACE_ROOT,
          );
          expect(store.deleteProject(MOBILE_HOST_SCRATCH_PROJECT_ID)).toBeUndefined();

          const deleteScratchErr = yield* Effect.flip(
            session.client[WS_METHODS.projectsMutate]({
              type: "project.delete",
              commandId: CommandId.make("cmd:del-scratch"),
              projectId: MOBILE_HOST_SCRATCH_PROJECT_ID,
            }),
          );
          expect(isProjectMutationError(deleteScratchErr)).toBe(true);

          // 3. projects.createNew matches getNewProjectPathPreview and deduplicates collisions.
          const created1 = yield* session.client[WS_METHODS.projectsCreateNew]({
            name: "My App",
          });
          expect(created1.workspaceRoot).toBe(
            getNewProjectPathPreview(MOBILE_HOST_NEW_PROJECTS_ROOT, "My App"),
          );
          expect(created1.workspaceRoot).toBe("/device/projects/my-app");

          const created2 = yield* session.client[WS_METHODS.projectsCreateNew]({
            name: "My App",
          });
          expect(created2.workspaceRoot).toBe("/device/projects/my-app-2");

          // 4. projects.writeFile & projects.readFile seed Temporary Chat files and reject traversal.
          const tempChatRoot = resolveTemporaryChatWorkspaceRoot(serverConfig)!;
          for (const file of TEMPORARY_CHAT_INSTRUCTION_FILES) {
            const written = yield* session.client[WS_METHODS.projectsWriteFile]({
              cwd: tempChatRoot,
              relativePath: file.relativePath,
              contents: file.contents,
            });
            expect(written.relativePath).toBe(file.relativePath);

            const readBack = yield* session.client[WS_METHODS.projectsReadFile]({
              cwd: tempChatRoot,
              relativePath: file.relativePath,
            });
            expect(readBack.exists).toBe(true);
            expect(readBack.contents).toBe(file.contents);
            expect(readBack.byteLength).toBeGreaterThan(0);
          }

          // Base64 write + read round-trip.
          const b64Payload = Buffer.from("hello-base64", "utf8").toString("base64");
          yield* session.client[WS_METHODS.projectsWriteFile]({
            cwd: created1.workspaceRoot,
            relativePath: "notes/hello.txt",
            contents: b64Payload,
            encoding: "base64",
          });
          const readText = yield* session.client[WS_METHODS.projectsReadFile]({
            cwd: created1.workspaceRoot,
            relativePath: "notes/hello.txt",
          });
          expect(readText.contents).toBe("hello-base64");
          const readB64 = yield* session.client[WS_METHODS.projectsReadFile]({
            cwd: created1.workspaceRoot,
            relativePath: "notes/hello.txt",
            encoding: "base64",
          });
          expect(readB64.contents).toBe(b64Payload);

          // Path traversal rejected cleanly with typed errors.
          const writeEscapeErr = yield* Effect.flip(
            session.client[WS_METHODS.projectsWriteFile]({
              cwd: tempChatRoot,
              relativePath: "../escape.txt",
              contents: "nope",
            }),
          );
          expect(isProjectWriteFileError(writeEscapeErr)).toBe(true);

          const readEscapeErr = yield* Effect.flip(
            session.client[WS_METHODS.projectsReadFile]({
              cwd: tempChatRoot,
              relativePath: "../escape.txt",
            }),
          );
          expect(isProjectReadFileError(readEscapeErr)).toBe(true);

          // 5. filesystem.browse & filesystem.getMetadata support ~, virtual directories, and files.
          const browseHome = yield* session.client[WS_METHODS.filesystemBrowse]({
            partialPath: "~",
          });
          expect(browseHome.parentPath).toBe("/device");
          expect(browseHome.entries.map((entry) => entry.fullPath)).toEqual(
            expect.arrayContaining([
              "/device/glasscode-temp-chats",
              "/device/projects",
              "/device/scratch",
            ]),
          );

          const browseProjects = yield* session.client[WS_METHODS.filesystemBrowse]({
            partialPath: "~/projects/",
          });
          expect(browseProjects.parentPath).toBe("/device/projects");
          expect(browseProjects.entries.map((entry) => entry.name)).toEqual(["my-app", "my-app-2"]);

          const browsePrefix = yield* session.client[WS_METHODS.filesystemBrowse]({
            partialPath: "/device/pro",
          });
          expect(browsePrefix.parentPath).toBe("/device");
          expect(browsePrefix.entries.map((entry) => entry.name)).toEqual(["projects"]);

          const browseMissingErr = yield* Effect.flip(
            session.client[WS_METHODS.filesystemBrowse]({
              partialPath: "/does/not/exist/",
            }),
          );
          expect(isFilesystemBrowseError(browseMissingErr)).toBe(true);
          if (isFilesystemBrowseError(browseMissingErr)) {
            expect(browseMissingErr.pathMissing).toBe(true);
          }

          const metadata = yield* session.client[WS_METHODS.filesystemGetMetadata]({
            paths: [
              "~",
              "~/projects/my-app",
              `${tempChatRoot}/AGENTS.md`,
              "/device/does-not-exist",
            ],
          });
          expect(metadata.entries[0]).toEqual({ kind: "directory" });
          expect(metadata.entries[1]).toEqual({ kind: "directory" });
          expect(metadata.entries[2]?.kind).toBe("file");
          expect(metadata.entries[2]?.byteLength).toBeGreaterThan(0);
          expect(metadata.entries[3]).toBeNull();

          // 6. Temporary Chat turn skips customInstructions, sharedMemory, and MEMORY_TOOL_DEFINITIONS.
          const tempProjectId = ProjectId.make("project:mobile-temp-chat");
          yield* session.client[WS_METHODS.projectsMutate]({
            type: "project.create",
            commandId: CommandId.make("cmd:create-temp-chat-project"),
            projectId: tempProjectId,
            title: "Temporary Chats",
            workspaceRoot: tempChatRoot,
            createWorkspaceRootIfMissing: true,
          });

          const tempThreadId = ThreadId.make("thread:temp-chat-isolated");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:launch-temp-chat"),
            threadId: tempThreadId,
            projectId: tempProjectId,
            title: "Temp chat",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:temp-1"),
              text: "Brainstorm privately",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(tempThreadId));

          const tempRequest = capturedLlmBodies[0];
          expect(tempRequest).toBeDefined();
          expect(tempRequest!.systemPrompt).not.toContain("SECRET_CUSTOM_INSTRUCTION_MARKER");
          expect(tempRequest!.systemPrompt).not.toContain("SECRET_SHARED_MEMORY_MARKER");
          expect(tempRequest!.systemPrompt).not.toContain("memory_save");
          expect(tempRequest!.toolNames).not.toContain("memory_save");
          expect(tempRequest!.toolNames).not.toContain("memory_delete");

          // Regular thread STILL receives customInstructions, sharedMemory, and memory tools.
          const regularThreadId = ThreadId.make("thread:regular-memory-enabled");
          yield* session.client[ORCHESTRATION_V2_WS_METHODS.launchThread]({
            commandId: CommandId.make("cmd:launch-regular-chat"),
            threadId: regularThreadId,
            projectId: MOBILE_HOST_DEFAULT_PROJECT_ID,
            title: "Regular chat",
            modelSelection: {
              instanceId: mobileHostProviderInstanceId("openai"),
              model: "gpt-5.4",
            },
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageId.make("msg:reg-1"),
              text: "Hello",
              attachments: [],
            },
          });
          yield* Effect.promise(() => engine.waitForActiveTurn(regularThreadId));

          const regularRequest = capturedLlmBodies[1];
          expect(regularRequest).toBeDefined();
          expect(regularRequest!.systemPrompt).toContain("SECRET_CUSTOM_INSTRUCTION_MARKER");
          expect(regularRequest!.systemPrompt).toContain("SECRET_SHARED_MEMORY_MARKER");
          expect(regularRequest!.toolNames).toEqual(
            expect.arrayContaining(["memory_save", "memory_delete"]),
          );
        }).pipe(Effect.provide(runtimeLayer));
      }).pipe(Effect.scoped),
  );
});
