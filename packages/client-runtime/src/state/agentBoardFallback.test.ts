import { describe, expect, it } from "@effect/vitest";
import { BoardError, type BoardConfig, type BoardSnapshot } from "@t3tools/contracts/agentBoard";
import { AuthStandardClientScopes, type AuthSessionState } from "@t3tools/contracts/auth";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2GetThreadProjectionInput,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadLaunchInput,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import {
  AVAILABLE_CONNECTION_STATE,
  PrimaryConnectionTarget,
  type PreparedConnection,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import { EnvironmentRegistry } from "../connection/registry.ts";
import { EnvironmentSupervisor } from "../connection/supervisor.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import * as RpcHttp from "../rpc/http.ts";
import type { RpcSession } from "../rpc/session.ts";
import {
  clearAgentBoardFallbackEnvironment,
  createAgentBoardEnvironmentAtoms,
  registerAgentBoardFallbackStorage,
  type AgentBoardFallbackStorage,
} from "./agentBoard.ts";
import { awaitAtomResult, runAtomCommand } from "./runtime.ts";
import { createEnvironmentSessionAtoms } from "./session.ts";

const ENV_OFFICIAL = EnvironmentId.make("env-official");
const PROJECT_ID = ProjectId.make("project-1");
const SOURCE_THREAD_ID = ThreadId.make("thread-source");

const CONNECTED_STATE: SupervisorConnectionState = {
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  phase: "connected",
  generation: 1,
};

function makeOwnerSession(): AuthSessionState {
  return {
    authenticated: true,
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test",
    },
    scopes: AuthStandardClientScopes,
    permissions: AuthStandardClientScopes,
  };
}

function makePreparedConnection(environmentId: EnvironmentId): PreparedConnection {
  const target = new PrimaryConnectionTarget({
    environmentId,
    label: environmentId,
    httpBaseUrl: `https://${environmentId}.example.test`,
    wsBaseUrl: `wss://${environmentId}.example.test`,
  });
  return {
    environmentId,
    label: environmentId,
    httpBaseUrl: target.httpBaseUrl,
    socketUrl: `${target.wsBaseUrl}/ws`,
    httpAuthorization: { _tag: "Bearer", token: `token-${environmentId}` },
    target,
  };
}

function makeBoardConfig(overrides?: Partial<BoardConfig>): BoardConfig {
  return {
    projectId: PROJECT_ID,
    sourceThreadId: SOURCE_THREAD_ID,
    goal: "Implement and review feature X",
    seats: [
      {
        id: "Kai",
        role: "Implement the requested changes cleanly.",
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        writer: true,
        enabled: true,
      },
      {
        id: "Mio",
        role: "Review architecture and edge cases without editing files.",
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude"),
          model: "claude-sonnet-4-6",
        },
        writer: false,
        enabled: true,
      },
    ],
    budgets: [],
    deadline: 0,
    maxTurns: 6,
    reservePercent: 10,
    autoAssign: true,
    ...overrides,
  };
}

interface FakeThreadRecord {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  interactionMode: "default" | "plan";
  toolOverrides?: { readonly mcpServers?: Readonly<Record<string, boolean>> };
  readonly runs: Array<OrchestrationV2Run>;
  readonly messages: Array<OrchestrationV2ConversationMessage>;
  readonly turnItems: Array<OrchestrationV2TurnItem>;
  readonly providerTurns: Array<OrchestrationV2ProviderTurn>;
}

interface TurnBehavior {
  readonly onStarted?: (info: {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly prompt: string;
    readonly turnNumber: number;
  }) => void;
  readonly replyText?: string;
  readonly tokens?: number;
  readonly keepRunningUntilInterrupted?: boolean;
  readonly failProjectionOnceWithUnavailable?: boolean;
}

function makeOfficialServerHarness(options: {
  readonly turnBehaviors: ReadonlyArray<TurnBehavior>;
  readonly defaultRuntimeMode?: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  readonly maxRuntimeMode?: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
}) {
  return Effect.gen(function* () {
    const now = yield* DateTime.now;
    const threads = new Map<ThreadId, FakeThreadRecord>();
    const launchedInputs: Array<OrchestrationV2ThreadLaunchInput> = [];
    const dispatchedCommands: Array<OrchestrationV2Command> = [];
    const interruptedRuns: Array<{ readonly threadId: ThreadId; readonly runId: RunId }> = [];
    let agentBoardCommandAttempts = 0;
    let threadCounter = 0;
    let runCounter = 0;
    let sequence = 1;
    let turnIndex = 0;
    let unavailableFailuresRemaining = 0;

    const completeTurn = (
      thread: FakeThreadRecord,
      run: OrchestrationV2Run,
      behavior: TurnBehavior,
    ) => {
      const attemptId = RunAttemptId.make(`attempt-${run.id}`);
      const nodeId = NodeId.make(`node-${run.id}`);
      const messageId = MessageId.make(`assistant-${run.id}`);
      const updatedRun: OrchestrationV2Run = {
        ...run,
        status: "completed",
        activeAttemptId: attemptId,
        completedAt: now,
      };
      const idx = thread.runs.findIndex((candidate) => candidate.id === run.id);
      if (idx >= 0) thread.runs[idx] = updatedRun;
      const text = behavior.replyText ?? "Done.";
      thread.messages.push({
        id: messageId,
        threadId: thread.id,
        runId: run.id,
        nodeId,
        role: "assistant",
        text,
        attachments: [],
        streaming: false,
        createdBy: "agent",
        creationSource: "provider",
        createdAt: now,
        updatedAt: now,
      });
      thread.turnItems.push({
        id: TurnItemId.make(`item-${run.id}`),
        threadId: thread.id,
        runId: run.id,
        nodeId,
        ordinal: thread.turnItems.length + 1,
        type: "assistant_message",
        messageId,
        text,
        createdAt: now,
        updatedAt: now,
      } as unknown as OrchestrationV2TurnItem);
      if (behavior.tokens !== undefined) {
        thread.providerTurns.push({
          id: ProviderTurnId.make(`pturn-${run.id}`),
          providerThreadId: ProviderThreadId.make(`pthread-${thread.id}`),
          nodeId,
          runAttemptId: attemptId,
          nativeTurnRef: null,
          ordinal: thread.providerTurns.length + 1,
          status: "completed",
          startedAt: now,
          completedAt: now,
          turnTokenUsage: {
            inputTokens: Math.floor(behavior.tokens / 2),
            outputTokens: behavior.tokens - Math.floor(behavior.tokens / 2),
          },
        } as OrchestrationV2ProviderTurn);
      }
    };

    const makeProjection = (thread: FakeThreadRecord): OrchestrationV2ThreadProjection =>
      ({
        thread: {
          id: thread.id,
          projectId: thread.projectId,
          title: "Board thread",
          runtimeMode: thread.runtimeMode,
          interactionMode: thread.interactionMode,
          ...(thread.toolOverrides ? { toolOverrides: thread.toolOverrides } : {}),
          deletedAt: null,
          archivedAt: null,
        },
        runs: [...thread.runs],
        messages: [...thread.messages],
        turnItems: [...thread.turnItems],
        providerTurns: [...thread.providerTurns],
      }) as unknown as OrchestrationV2ThreadProjection;

    const preparedConnection = makePreparedConnection(ENV_OFFICIAL);
    const state = yield* SubscriptionRef.make<SupervisorConnectionState>(CONNECTED_STATE);
    const rpcSession = {
      closed: Effect.never,
      initialConfig: Effect.succeed({
        settings: {
          defaultRuntimeMode: options.defaultRuntimeMode ?? "auto-accept-edits",
          mcpServers: {
            docs: { enabled: true },
          },
          projectSettingsOverrides: {},
        },
        ...(options.maxRuntimeMode === undefined
          ? {}
          : {
              managedPolicy: {
                limits: {
                  maxRuntimeMode: options.maxRuntimeMode,
                },
              },
            }),
      }),
      client: {
        [WS_METHODS.agentBoardCommand]: () => {
          agentBoardCommandAttempts += 1;
          return Effect.die(`Unknown request tag: ${WS_METHODS.agentBoardCommand}`);
        },
        [ORCHESTRATION_V2_WS_METHODS.launchThread]: (input: OrchestrationV2ThreadLaunchInput) =>
          Effect.sync(() => {
            launchedInputs.push(input);
            threadCounter += 1;
            runCounter += 1;
            const threadId = input.threadId ?? ThreadId.make(`thread-seat-${threadCounter}`);
            const runId = RunId.make(`run-${runCounter}`);
            const run = {
              id: runId,
              threadId,
              userMessageId: input.initialMessage?.messageId ?? MessageId.make(`msg-${runCounter}`),
              status: "running",
              activeAttemptId: null,
              createdAt: now,
              updatedAt: now,
            } as unknown as OrchestrationV2Run;
            const thread: FakeThreadRecord = {
              id: threadId,
              projectId: input.projectId,
              runtimeMode: input.runtimeMode,
              interactionMode: input.interactionMode,
              runs: [run],
              messages: [],
              turnItems: [],
              providerTurns: [],
            };
            threads.set(threadId, thread);
            const currentTurn = turnIndex++;
            const behavior = options.turnBehaviors[currentTurn] ?? {};
            if (behavior.failProjectionOnceWithUnavailable) {
              unavailableFailuresRemaining += 1;
            }
            behavior.onStarted?.({
              threadId,
              runId,
              prompt: input.initialMessage?.text ?? "",
              turnNumber: currentTurn,
            });
            if (!behavior.keepRunningUntilInterrupted) {
              completeTurn(thread, run, behavior);
            }
            return {
              threadId,
              projection: makeProjection(thread),
              resumed: false,
              sequence: sequence++,
            };
          }),
        [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: (command: OrchestrationV2Command) =>
          Effect.sync(() => {
            dispatchedCommands.push(command);
            if (command.type === "thread.runtime-mode.set") {
              const thread = threads.get(command.threadId);
              if (thread) thread.runtimeMode = command.runtimeMode;
            } else if (command.type === "thread.interaction-mode.set") {
              const thread = threads.get(command.threadId);
              if (thread) thread.interactionMode = command.interactionMode;
            } else if (command.type === "thread.tool-overrides.set") {
              const thread = threads.get(command.threadId);
              if (thread) thread.toolOverrides = command.toolOverrides;
            } else if (command.type === "message.dispatch") {
              const thread = threads.get(command.threadId);
              if (thread) {
                runCounter += 1;
                const runId = RunId.make(`run-${runCounter}`);
                const run = {
                  id: runId,
                  threadId: thread.id,
                  userMessageId: command.messageId,
                  status: "running",
                  activeAttemptId: null,
                  createdAt: now,
                  updatedAt: now,
                } as unknown as OrchestrationV2Run;
                thread.runs.push(run);
                const currentTurn = turnIndex++;
                const behavior = options.turnBehaviors[currentTurn] ?? {};
                behavior.onStarted?.({
                  threadId: thread.id,
                  runId,
                  prompt: command.text,
                  turnNumber: currentTurn,
                });
                if (!behavior.keepRunningUntilInterrupted) {
                  completeTurn(thread, run, behavior);
                }
              }
            } else if (command.type === "run.interrupt") {
              interruptedRuns.push({ threadId: command.threadId, runId: command.runId });
              const thread = threads.get(command.threadId);
              const idx =
                thread?.runs.findIndex((candidate) => candidate.id === command.runId) ?? -1;
              if (thread && idx >= 0) {
                thread.runs[idx] = {
                  ...thread.runs[idx]!,
                  status: "interrupted",
                };
              }
            }
            return { sequence: sequence++ };
          }),
        [ORCHESTRATION_V2_WS_METHODS.getThreadProjection]: (
          input: OrchestrationV2GetThreadProjectionInput,
        ) =>
          Effect.gen(function* () {
            if (unavailableFailuresRemaining > 0) {
              unavailableFailuresRemaining -= 1;
              return yield* new EnvironmentRpcUnavailableError({
                environmentId: ENV_OFFICIAL,
                message: "Temporary disconnect during poll",
              });
            }
            const thread = threads.get(input.threadId);
            if (!thread) {
              return yield* new BoardError({ message: `Thread ${input.threadId} not found` });
            }
            return makeProjection(thread);
          }),
      },
    } as unknown as RpcSession;

    const session = yield* SubscriptionRef.make(Option.some(rpcSession));
    const prepared = yield* SubscriptionRef.make(Option.some(preparedConnection));
    const supervisor = {
      target: preparedConnection.target,
      state,
      session,
      prepared,
      connect: Effect.void,
      disconnect: Effect.void,
      retryNow: Effect.void,
      checkHttpOrigin: Effect.void,
    } as unknown as EnvironmentSupervisor["Service"];

    const runtime = Atom.runtime(
      Layer.mergeAll(
        Layer.succeed(EnvironmentRegistry, {
          run: <A, E, R>(_environmentId: EnvironmentId, effect: Effect.Effect<A, E, R>) =>
            Effect.provideService(effect, EnvironmentSupervisor, supervisor),
          followStream: <A, E, R>(_environmentId: EnvironmentId, stream: Stream.Stream<A, E, R>) =>
            Stream.provideService(stream, EnvironmentSupervisor, supervisor),
        } as unknown as EnvironmentRegistry["Service"]),
        RpcHttp.layerRemoteHttpClient(async () => Response.json(makeOwnerSession())),
      ),
    );

    const registry = AtomRegistry.make();
    const sessionAtoms = createEnvironmentSessionAtoms(runtime);
    const sessionAtom = sessionAtoms.sessionStateAtom(ENV_OFFICIAL);
    const unmountSession = registry.mount(sessionAtom);
    yield* awaitAtomResult(registry, sessionAtom);

    const atoms = createAgentBoardEnvironmentAtoms(runtime, {
      fallbackOptions: {
        pollIntervalMs: 10,
        runLookupIntervalMs: 10,
        runLookupTimeoutMs: 2_000,
        creationSource: "mobile",
      },
    });

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        yield* atoms.clearFallbackEnvironment(ENV_OFFICIAL).pipe(Effect.ignore);
        unmountSession();
        registry.dispose();
      }),
    );

    return {
      runtime,
      registry,
      atoms,
      session,
      launchedInputs,
      dispatchedCommands,
      interruptedRuns,
      getAgentBoardCommandAttempts: () => agentBoardCommandAttempts,
    };
  });
}

describe("client-side Agent Board fallback for official T3 Code servers", () => {
  it.effect(
    "runs multi-agent team turns over standard Orchestration V2 RPCs when agentBoard.command is missing",
    () =>
      Effect.gen(function* () {
        registerAgentBoardFallbackStorage(null);
        const harness = yield* makeOfficialServerHarness({
          turnBehaviors: [
            { replyText: "Implemented feature X with tests.", tokens: 420 },
            { replyText: "Looks good, @Kai please add one edge-case check.", tokens: 260 },
            { replyText: "Added the edge-case check and re-ran tests.", tokens: 310 },
            { replyText: "Verified and satisfied.", tokens: 180 },
          ],
        });

        const doneDeferred = yield* Deferred.make<BoardSnapshot>();
        const unsubscribe = harness.atoms.subscribeFallback(ENV_OFFICIAL, (snapshot) => {
          const board = snapshot.boards.find((candidate) => candidate.id === "team-1");
          if (board?.status === "done") {
            Deferred.doneUnsafe(doneDeferred, Exit.succeed(snapshot));
          }
        });
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));

        const initialList = yield* Effect.promise(() =>
          runAtomCommand(
            harness.registry,
            harness.atoms.list,
            { environmentId: ENV_OFFICIAL, input: { type: "list" } },
            { reportFailure: false },
          ),
        );
        expect(initialList._tag).toBe("Success");
        if (initialList._tag === "Success") {
          expect(initialList.value.boards).toEqual([]);
        }
        expect(harness.atoms.isFallbackActive(ENV_OFFICIAL)).toBe(true);

        const started = yield* Effect.promise(() =>
          runAtomCommand(
            harness.registry,
            harness.atoms.command,
            {
              environmentId: ENV_OFFICIAL,
              input: { type: "start", id: "team-1", config: makeBoardConfig() },
            },
            { reportFailure: false },
          ),
        );
        expect(started._tag).toBe("Success");

        // Fallback mode was cached for this session, so start did not retry the unsupported RPC.
        expect(harness.getAgentBoardCommandAttempts()).toBe(1);

        // Wait until the board completes all 4 turns via push subscription.
        const finalSnapshot = yield* Deferred.await(doneDeferred);

        const board = finalSnapshot.boards.find((candidate) => candidate.id === "team-1");
        expect(board?.status).toBe("done");
        expect(board?.posts.map((post) => post.author)).toEqual(["Kai", "Mio", "Kai", "Mio"]);
        expect(board?.posts.map((post) => post.tokens)).toEqual([420, 260, 310, 180]);

        // Kai and Mio each created one seat thread via launchThread, then reused them via message.dispatch.
        expect(harness.launchedInputs).toHaveLength(2);
        expect(harness.launchedInputs[0]?.runtimeMode).toBe("full-access");
        expect(harness.launchedInputs[0]?.interactionMode).toBe("default");
        expect(harness.launchedInputs[1]?.runtimeMode).toBe("full-access");
        expect(harness.launchedInputs[1]?.interactionMode).toBe("default");
        expect(
          harness.dispatchedCommands.filter(
            (command) => command.type === "thread.tool-overrides.set",
          ),
        ).toEqual([]);

        const followUpDispatches = harness.dispatchedCommands.filter(
          (command) => command.type === "message.dispatch",
        );
        expect(followUpDispatches).toHaveLength(2);
        expect(board?.posts[0]?.threadId).toBe(board?.posts[2]?.threadId);
        expect(board?.posts[1]?.threadId).toBe(board?.posts[3]?.threadId);
      }),
  );

  it.effect("interrupts the active server run when the user pauses a fallback board", () =>
    Effect.gen(function* () {
      registerAgentBoardFallbackStorage(null);
      const startedDeferred = yield* Deferred.make<{
        readonly threadId: ThreadId;
        readonly runId: RunId;
      }>();

      const harness = yield* makeOfficialServerHarness({
        turnBehaviors: [
          {
            keepRunningUntilInterrupted: true,
            onStarted: ({ threadId, runId }) => {
              Deferred.doneUnsafe(startedDeferred, Exit.succeed({ threadId, runId }));
            },
          },
        ],
      });

      const longJapaneseGoal =
        "公式のT3 Codeサーバーでもチーム開発モードが安定して動作するようにクライアント側オーケストレーションの設計とエッジケース検証を進める";
      const started = yield* Effect.promise(() =>
        runAtomCommand(
          harness.registry,
          harness.atoms.command,
          {
            environmentId: ENV_OFFICIAL,
            input: {
              type: "start",
              id: "team-pause",
              config: makeBoardConfig({ goal: longJapaneseGoal }),
            },
          },
          { reportFailure: false },
        ),
      );
      expect(started._tag).toBe("Success");
      if (started._tag === "Success") {
        expect(started.value.boards.find((b) => b.id === "team-pause")?.active).toBe("Kai");
      }

      const activeTurn = yield* Deferred.await(startedDeferred);
      expect(harness.launchedInputs[0]?.title.length).toBeLessThanOrEqual(72);

      const paused = yield* Effect.promise(() =>
        runAtomCommand(
          harness.registry,
          harness.atoms.command,
          { environmentId: ENV_OFFICIAL, input: { type: "pause", id: "team-pause" } },
          { reportFailure: false },
        ),
      );
      expect(paused._tag).toBe("Success");
      if (paused._tag === "Success") {
        expect(paused.value.boards.find((b) => b.id === "team-pause")?.status).toBe("paused");
      }
      expect(harness.interruptedRuns).toEqual([activeTurn]);
    }),
  );

  it.effect(
    "survives transient transport errors during polling and recovers persisted running boards as paused",
    () =>
      Effect.gen(function* () {
        const persisted = new Map<string, string>();
        const storage: AgentBoardFallbackStorage = {
          load: (environmentId) => Effect.sync(() => persisted.get(environmentId) ?? null),
          save: (environmentId, contents) =>
            Effect.sync(() => {
              persisted.set(environmentId, contents);
            }),
          clear: (environmentId) =>
            Effect.sync(() => {
              persisted.delete(environmentId);
            }),
        };
        registerAgentBoardFallbackStorage(storage);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            registerAgentBoardFallbackStorage(null);
          }),
        );

        const unavailableFired = yield* Deferred.make<void>();
        const doneDeferred = yield* Deferred.make<BoardSnapshot>();

        const harness = yield* makeOfficialServerHarness({
          turnBehaviors: [
            {
              replyText: "Completed after temporary disconnect.",
              tokens: 150,
              failProjectionOnceWithUnavailable: true,
              onStarted: () => {
                Deferred.doneUnsafe(unavailableFired, Exit.void);
              },
            },
            { replyText: "LGTM.", tokens: 90 },
          ],
          defaultRuntimeMode: "full-access",
        });

        const unsubscribe = harness.atoms.subscribeFallback(ENV_OFFICIAL, (snapshot) => {
          const board = snapshot.boards.find((candidate) => candidate.id === "team-persist");
          if (board?.status === "done") {
            Deferred.doneUnsafe(doneDeferred, Exit.succeed(snapshot));
          }
        });
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));

        const started = yield* Effect.promise(() =>
          runAtomCommand(
            harness.registry,
            harness.atoms.command,
            {
              environmentId: ENV_OFFICIAL,
              input: { type: "start", id: "team-persist", config: makeBoardConfig() },
            },
            { reportFailure: false },
          ),
        );
        expect(started._tag).toBe("Success");

        yield* Deferred.await(unavailableFired);
        yield* Deferred.await(doneDeferred);
        expect(harness.launchedInputs[0]?.runtimeMode).toBe("full-access");
        expect(harness.launchedInputs[1]?.runtimeMode).toBe("full-access");
        expect(persisted.has(ENV_OFFICIAL)).toBe(true);

        // Simulate a saved running board after client restart and verify safe recovery to paused.
        const storedSnapshot = JSON.parse(persisted.get(ENV_OFFICIAL)!) as BoardSnapshot;
        const restartedSnapshot: BoardSnapshot = {
          boards: storedSnapshot.boards.map((board) => ({ ...board, status: "running" as const })),
        };
        persisted.set(ENV_OFFICIAL, JSON.stringify(restartedSnapshot));

        const reloadedHarness = yield* makeOfficialServerHarness({ turnBehaviors: [] });
        const reloaded = yield* Effect.promise(() =>
          runAtomCommand(
            reloadedHarness.registry,
            reloadedHarness.atoms.list,
            { environmentId: ENV_OFFICIAL, input: { type: "list" } },
            { reportFailure: false },
          ),
        );
        expect(reloaded._tag).toBe("Success");
        if (reloaded._tag === "Success") {
          const recovered = reloaded.value.boards.find((b) => b.id === "team-persist");
          expect(recovered?.status).toBe("paused");
          expect(recovered?.reason).toContain("Client restarted");
        }

        yield* clearAgentBoardFallbackEnvironment(ENV_OFFICIAL);
        expect(persisted.has(ENV_OFFICIAL)).toBe(false);
      }),
  );

  it.effect(
    "returns to server-side agentBoard.command when a reconnected session supports it",
    () =>
      Effect.gen(function* () {
        registerAgentBoardFallbackStorage(null);
        const harness = yield* makeOfficialServerHarness({ turnBehaviors: [] });

        const first = yield* Effect.promise(() =>
          runAtomCommand(
            harness.registry,
            harness.atoms.list,
            { environmentId: ENV_OFFICIAL, input: { type: "list" } },
            { reportFailure: false },
          ),
        );
        expect(first._tag).toBe("Success");
        expect(harness.atoms.isFallbackActive(ENV_OFFICIAL)).toBe(true);

        // Simulate reconnecting to an upgraded server session that implements agentBoard.command.
        const serverSnapshot: BoardSnapshot = {
          boards: [
            {
              id: "server-board-1",
              config: makeBoardConfig(),
              posts: [],
              status: "paused",
              reason: "Managed by server",
              queue: ["Kai"],
              active: null,
              updatedAt: 500,
            },
          ],
        };
        const upgradedSession = {
          closed: Effect.never,
          client: {
            [WS_METHODS.agentBoardCommand]: () => Effect.succeed(serverSnapshot),
          },
        } as unknown as RpcSession;
        yield* SubscriptionRef.set(harness.session, Option.some(upgradedSession));

        const second = yield* Effect.promise(() =>
          runAtomCommand(
            harness.registry,
            harness.atoms.list,
            { environmentId: ENV_OFFICIAL, input: { type: "list" } },
            { reportFailure: false },
          ),
        );
        expect(second._tag).toBe("Success");
        if (second._tag === "Success") {
          expect(second.value.boards.map((board) => board.id)).toEqual(["server-board-1"]);
        }
        expect(harness.atoms.isFallbackActive(ENV_OFFICIAL)).toBe(false);
      }),
  );

  it.effect(
    "honors explicit board runtimeMode and clamps it to managedPolicy.limits.maxRuntimeMode",
    () =>
      Effect.gen(function* () {
        registerAgentBoardFallbackStorage(null);

        const explicitHarness = yield* makeOfficialServerHarness({
          turnBehaviors: [
            { replyText: "Implemented with auto-accept-edits.", tokens: 120 },
            { replyText: "Reviewed cleanly.", tokens: 80 },
          ],
        });
        const explicitDone = yield* Deferred.make<BoardSnapshot>();
        const unsubscribeExplicit = explicitHarness.atoms.subscribeFallback(
          ENV_OFFICIAL,
          (snapshot) => {
            if (snapshot.boards.find((b) => b.id === "team-explicit")?.status === "done") {
              Deferred.doneUnsafe(explicitDone, Exit.succeed(snapshot));
            }
          },
        );
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribeExplicit));

        const explicitStart = yield* Effect.promise(() =>
          runAtomCommand(
            explicitHarness.registry,
            explicitHarness.atoms.command,
            {
              environmentId: ENV_OFFICIAL,
              input: {
                type: "start",
                id: "team-explicit",
                config: makeBoardConfig({ runtimeMode: "auto-accept-edits" }),
              },
            },
            { reportFailure: false },
          ),
        );
        expect(explicitStart._tag).toBe("Success");
        yield* Deferred.await(explicitDone);
        expect(explicitHarness.launchedInputs).toHaveLength(2);
        expect(explicitHarness.launchedInputs[0]?.runtimeMode).toBe("auto-accept-edits");
        expect(explicitHarness.launchedInputs[0]?.interactionMode).toBe("default");
        expect(explicitHarness.launchedInputs[1]?.runtimeMode).toBe("auto-accept-edits");
        expect(explicitHarness.launchedInputs[1]?.interactionMode).toBe("default");

        const cappedHarness = yield* makeOfficialServerHarness({
          turnBehaviors: [
            { replyText: "Implemented under policy ceiling.", tokens: 110 },
            { replyText: "Verified under policy ceiling.", tokens: 70 },
          ],
          maxRuntimeMode: "auto",
        });
        const cappedDone = yield* Deferred.make<BoardSnapshot>();
        const unsubscribeCapped = cappedHarness.atoms.subscribeFallback(
          ENV_OFFICIAL,
          (snapshot) => {
            if (snapshot.boards.find((b) => b.id === "team-capped")?.status === "done") {
              Deferred.doneUnsafe(cappedDone, Exit.succeed(snapshot));
            }
          },
        );
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribeCapped));

        const cappedStart = yield* Effect.promise(() =>
          runAtomCommand(
            cappedHarness.registry,
            cappedHarness.atoms.command,
            {
              environmentId: ENV_OFFICIAL,
              input: {
                type: "start",
                id: "team-capped",
                config: makeBoardConfig({ runtimeMode: "full-access" }),
              },
            },
            { reportFailure: false },
          ),
        );
        expect(cappedStart._tag).toBe("Success");
        yield* Deferred.await(cappedDone);
        expect(cappedHarness.launchedInputs).toHaveLength(2);
        expect(cappedHarness.launchedInputs[0]?.runtimeMode).toBe("auto");
        expect(cappedHarness.launchedInputs[0]?.interactionMode).toBe("default");
        expect(cappedHarness.launchedInputs[1]?.runtimeMode).toBe("auto");
        expect(cappedHarness.launchedInputs[1]?.interactionMode).toBe("default");
      }),
  );

  it.effect("strips [Prior thread context] from seat thread titles", () =>
    Effect.gen(function* () {
      registerAgentBoardFallbackStorage(null);
      const harness = yield* makeOfficialServerHarness({
        turnBehaviors: [
          { replyText: "Fixed layout.", tokens: 100 },
          { replyText: "Looks clean.", tokens: 60 },
        ],
      });
      const doneDeferred = yield* Deferred.make<BoardSnapshot>();
      const unsubscribe = harness.atoms.subscribeFallback(ENV_OFFICIAL, (snapshot) => {
        if (snapshot.boards.find((b) => b.id === "team-title")?.status === "done") {
          Deferred.doneUnsafe(doneDeferred, Exit.succeed(snapshot));
        }
      });
      yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));

      const started = yield* Effect.promise(() =>
        runAtomCommand(
          harness.registry,
          harness.atoms.command,
          {
            environmentId: ENV_OFFICIAL,
            input: {
              type: "start",
              id: "team-title",
              config: makeBoardConfig({
                goal: "Fix layout\n\n[Prior thread context]\nuser: Earlier message that should not appear in the seat title",
              }),
            },
          },
          { reportFailure: false },
        ),
      );
      expect(started._tag).toBe("Success");
      yield* Deferred.await(doneDeferred);

      expect(harness.launchedInputs).toHaveLength(2);
      expect(harness.launchedInputs[0]?.title).toBe("Board @Kai: Fix layout");
      expect(harness.launchedInputs[1]?.title).toBe("Board @Mio: Fix layout");
    }),
  );
});
