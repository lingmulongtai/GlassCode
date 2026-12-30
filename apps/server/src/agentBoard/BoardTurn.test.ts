import { assert, it } from "@effect/vitest";
import type { BoardPost, BoardSeat, BoardState } from "@t3tools/contracts/agentBoard";
import { McpServerName } from "@t3tools/contracts/agentTools";
import {
  CommandId,
  MessageId,
  PlanId,
  ProjectId,
  type ProviderSessionId,
  ProviderThreadId,
  ProviderTurnId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { makeProviderFailure } from "@t3tools/provider-core/server/failure";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeProviderSession, makeProviderThread } from "../../testkit/PersistenceFixtures.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "../orchestration-v2/EffectWorker.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BoardTurn from "./BoardTurn.ts";

const driver = ProviderDriverKind.make("codex");
const instanceId = ProviderInstanceId.make("codex");

interface ControlledTurn {
  readonly providerSessionId: ProviderSessionId;
  readonly turn: ProviderAdapter.ProviderAdapterTurnInput;
  readonly providerTurn: OrchestrationV2ProviderTurn;
  readonly events: Queue.Queue<ProviderAdapter.ProviderAdapterEvent>;
}

interface ProviderHarness {
  readonly adapter: ProviderAdapter.ProviderAdapter["Service"];
  readonly startedTurns: Queue.Queue<ControlledTurn>;
  readonly interrupts: Queue.Queue<ProviderAdapter.ProviderAdapterInterruptInput>;
  readonly requestResponses: Queue.Queue<ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput>;
}

const makeProviderHarness = (cwd: string) =>
  Effect.gen(function* () {
    const startedTurns = yield* Queue.unbounded<ControlledTurn>();
    const interrupts = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterInterruptInput>();
    const requestResponses =
      yield* Queue.unbounded<ProviderAdapter.ProviderAdapterRuntimeRequestResponseInput>();

    const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
      openSession: (input) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
          return {
            instanceId,
            driver,
            providerSessionId: input.providerSessionId,
            providerSession: makeProviderSession(input.providerSessionId, now, {
              driver,
              providerInstanceId: instanceId,
              cwd,
              model: "gpt-5.4",
              capabilities: CodexProviderCapabilities,
            }),
            events: Stream.fromQueue(events),
            ensureThread: ({ threadId }) =>
              Effect.succeed(
                makeProviderThread(
                  threadId,
                  ProviderThreadId.make(`provider-thread:${threadId}`),
                  now,
                  {
                    driver,
                    providerInstanceId: instanceId,
                    providerSessionId: input.providerSessionId,
                    nativeThreadRef: {
                      driver,
                      nativeId: `native:${threadId}`,
                      strength: "strong",
                    },
                    firstRunOrdinal: null,
                    lastRunOrdinal: null,
                  },
                ),
              ),
            resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
            startTurn: (turn) =>
              Effect.gen(function* () {
                const startedAt = yield* DateTime.now;
                const providerTurn: OrchestrationV2ProviderTurn = {
                  id: ProviderTurnId.make(`provider-turn:${turn.attemptId}`),
                  providerThreadId: turn.providerThread.id,
                  nodeId: turn.rootNodeId,
                  runAttemptId: turn.attemptId,
                  nativeTurnRef: null,
                  ordinal: turn.providerTurnOrdinal,
                  status: "running",
                  startedAt,
                  completedAt: null,
                };
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn,
                });
                yield* Queue.offer(startedTurns, {
                  providerSessionId: input.providerSessionId,
                  turn,
                  providerTurn,
                  events,
                });
              }),
            steerTurn: () => Effect.die("steerTurn unused in BoardTurn tests"),
            interruptTurn: (interrupt) => Queue.offer(interrupts, interrupt).pipe(Effect.asVoid),
            respondToRuntimeRequest: (response) =>
              Queue.offer(requestResponses, response).pipe(Effect.asVoid),
            readThreadSnapshot: () => Effect.die("readThreadSnapshot unused"),
            rollbackThread: () => Effect.die("rollbackThread unused"),
            forkThread: () => Effect.die("forkThread unused"),
          };
        }),
    };

    return { adapter, startedTurns, interrupts, requestResponses } satisfies ProviderHarness;
  });

const emitAssistantReply = (
  controlled: ControlledTurn,
  text: string,
  options?: {
    readonly turnTokenUsage?: OrchestrationV2ProviderTurn["turnTokenUsage"];
    readonly tokenUsage?: OrchestrationV2ProviderTurn["tokenUsage"];
  },
) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const messageId = MessageId.make(`assistant:${controlled.turn.attemptId}`);
    const itemId = TurnItemId.make(`assistant-item:${controlled.turn.attemptId}`);
    const events: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent> = [
      {
        type: "message.updated",
        driver,
        message: {
          createdBy: "agent",
          creationSource: "provider",
          id: messageId,
          threadId: controlled.turn.threadId,
          runId: controlled.turn.runId,
          nodeId: controlled.turn.rootNodeId,
          role: "assistant",
          text,
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        type: "turn_item.updated",
        driver,
        turnItem: {
          id: itemId,
          threadId: controlled.turn.threadId,
          runId: controlled.turn.runId,
          nodeId: controlled.turn.rootNodeId,
          providerThreadId: controlled.providerTurn.providerThreadId,
          providerTurnId: controlled.providerTurn.id,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: null,
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "assistant_message",
          messageId,
          text,
          streaming: false,
        },
      },
      {
        type: "provider_turn.updated",
        driver,
        providerTurn: {
          ...controlled.providerTurn,
          status: "completed",
          completedAt: now,
          ...(options?.turnTokenUsage === undefined
            ? {}
            : { turnTokenUsage: options.turnTokenUsage }),
          ...(options?.tokenUsage === undefined ? {} : { tokenUsage: options.tokenUsage }),
        },
      },
      {
        type: "turn.terminal",
        driver,
        providerThreadId: controlled.providerTurn.providerThreadId,
        providerTurnId: controlled.providerTurn.id,
        runOrdinal: controlled.turn.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      },
    ];
    yield* Effect.forEach(events, (event) => Queue.offer(controlled.events, event), {
      discard: true,
    });
  });

const emitProposedPlanReply = (
  controlled: ControlledTurn,
  markdown: string,
  tokenUsage?: OrchestrationV2ProviderTurn["tokenUsage"],
) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const events: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent> = [
      {
        type: "turn_item.updated",
        driver,
        turnItem: {
          id: TurnItemId.make(`plan-item:${controlled.turn.attemptId}`),
          threadId: controlled.turn.threadId,
          runId: controlled.turn.runId,
          nodeId: controlled.turn.rootNodeId,
          providerThreadId: controlled.providerTurn.providerThreadId,
          providerTurnId: controlled.providerTurn.id,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "completed",
          title: "Review notes",
          startedAt: now,
          completedAt: now,
          updatedAt: now,
          type: "proposed_plan",
          planId: PlanId.make(`plan:${controlled.turn.attemptId}`),
          markdown,
          streaming: false,
        },
      },
      {
        type: "provider_turn.updated",
        driver,
        providerTurn: {
          ...controlled.providerTurn,
          status: "completed",
          completedAt: now,
          ...(tokenUsage === undefined ? {} : { tokenUsage }),
        },
      },
      {
        type: "turn.terminal",
        driver,
        providerThreadId: controlled.providerTurn.providerThreadId,
        providerTurnId: controlled.providerTurn.id,
        runOrdinal: controlled.turn.runOrdinal,
        status: "completed",
        failure: null,
        threadDisposition: "reusable",
      },
    ];
    yield* Effect.forEach(events, (event) => Queue.offer(controlled.events, event), {
      discard: true,
    });
  });

const emitTurnFailure = (controlled: ControlledTurn, message: string) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const failure = makeProviderFailure({
      class: "provider_error",
      code: "turn_failed",
      message,
      retryable: false,
    });
    const events: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent> = [
      {
        type: "provider_turn.updated",
        driver,
        providerTurn: { ...controlled.providerTurn, status: "failed", completedAt: now },
      },
      {
        type: "turn.terminal",
        driver,
        providerThreadId: controlled.providerTurn.providerThreadId,
        providerTurnId: controlled.providerTurn.id,
        runOrdinal: controlled.turn.runOrdinal,
        failureItemOrdinal: 1,
        status: "failed",
        failure,
        threadDisposition: "reusable",
      },
    ];
    yield* Effect.forEach(events, (event) => Queue.offer(controlled.events, event), {
      discard: true,
    });
  });

const emitTurnInterrupted = (controlled: ControlledTurn) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now;
    const events: ReadonlyArray<ProviderAdapter.ProviderAdapterEvent> = [
      {
        type: "provider_turn.updated",
        driver,
        providerTurn: { ...controlled.providerTurn, status: "interrupted", completedAt: now },
      },
      {
        type: "turn.terminal",
        driver,
        providerThreadId: controlled.providerTurn.providerThreadId,
        providerTurnId: controlled.providerTurn.id,
        runOrdinal: controlled.turn.runOrdinal,
        status: "interrupted",
        failure: null,
        threadDisposition: "reusable",
      },
    ];
    yield* Effect.forEach(events, (event) => Queue.offer(controlled.events, event), {
      discard: true,
    });
  });

const makeBoard = (
  projectId: ProjectId,
  seats: ReadonlyArray<BoardSeat>,
  posts: ReadonlyArray<BoardPost> = [],
  configOverrides?: Partial<BoardState["config"]>,
): BoardState => ({
  id: "board-1",
  config: {
    projectId,
    goal: "Audit auth middleware and fix race condition",
    seats,
    budgets: [],
    deadline: 0,
    maxTurns: 8,
    reservePercent: 10,
    autoAssign: true,
    ...configOverrides,
  },
  posts,
  status: "running",
  reason: "",
  queue: [],
  active: seats[0]?.id ?? null,
  updatedAt: 1,
});

const withBoardTurnTestEnv = <A, E>(
  options: {
    readonly name: string;
    readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
    readonly managedPolicy?: NonNullable<
      Parameters<typeof McpToolkitSupport.makeMcpTestBaseLayer>[0]
    >["managedPolicy"];
  },
  body: (ctx: {
    readonly projectId: ProjectId;
    readonly workspaceRoot: string;
    readonly provider: ProviderHarness;
    readonly boardTurn: BoardTurn.BoardTurn["Service"];
    readonly threads: ThreadManagement.ThreadManagementService["Service"];
    readonly worker: EffectWorker.OrchestrationEffectWorkerV2["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const baseWithoutProvider = McpToolkitSupport.makeMcpTestBaseLayer({
      prefix: `t3-board-turn-${options.name}-`,
      name: options.name,
      runEffectWorker: true,
      ...(options.settings === undefined ? {} : { settings: options.settings }),
    });
    const workspaceRoot = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: `t3-board-ws-${options.name}-` }),
      );
    }).pipe(Effect.provide(baseWithoutProvider));
    const provider = yield* makeProviderHarness(workspaceRoot);
    const base = McpToolkitSupport.makeMcpTestBaseLayer({
      prefix: `t3-board-turn-${options.name}-`,
      name: options.name,
      baseDir: workspaceRoot,
      runEffectWorker: true,
      adapterRegistry: ProviderAdapterRegistry.layerSingle(provider.adapter),
      ...(options.settings === undefined ? {} : { settings: options.settings }),
      ...(options.managedPolicy === undefined ? {} : { managedPolicy: options.managedPolicy }),
    });
    const layer =
      options.managedPolicy === undefined
        ? BoardTurn.layer.pipe(Layer.provideMerge(base))
        : BoardTurn.layer.pipe(
            Layer.provide(
              Layer.unwrap(
                Effect.map(
                  ManagedPolicy.fromDocument("/test/policy.json", options.managedPolicy),
                  (policy) => ServerSettings.layerTest(options.settings, policy.summary),
                ),
              ).pipe(Layer.orDie, Layer.provide(ManagedPolicy.layerTest(options.managedPolicy))),
            ),
            Layer.provideMerge(base),
          );
    return yield* Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const project = yield* projects.create({
        commandId: CommandId.make(`project:create:${options.name}`),
        projectId: ProjectId.make(`project:${options.name}`),
        title: "Board Project",
        workspaceRoot,
      });
      const boardTurn = yield* BoardTurn.BoardTurn;
      const threads = yield* ThreadManagement.ThreadManagementService;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      return yield* body({
        projectId: project.id,
        workspaceRoot,
        provider,
        boardTurn,
        threads,
        worker,
      });
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped);

it.effect(
  "creates one thread per seat in full-access default mode without disabling MCP, preserves model options, continues by last author threadId, and sums tokens",
  () =>
    withBoardTurnTestEnv(
      {
        name: "seats-and-continuation",
        settings: {
          defaultRuntimeMode: "approval-required",
          mcpServers: {
            [McpServerName.make("github")]: {
              enabled: true,
              transport: { type: "http", url: "https://mcp.example.test", headers: [] },
            },
          },
        },
      },
      ({ projectId, provider, boardTurn, threads }) =>
        Effect.gen(function* () {
          const writerModel: ModelSelection = {
            instanceId,
            model: "gpt-5.4",
            options: [{ id: "reasoningEffort", value: "high" }],
          };
          const reviewerModel: ModelSelection = {
            instanceId,
            model: "gpt-5.4-mini",
            options: [{ id: "reasoningEffort", value: "medium" }],
          };
          const writerSeat: BoardSeat = {
            id: "dev",
            role: "implement fix",
            modelSelection: writerModel,
            writer: true,
            enabled: true,
          };
          const reviewerSeat: BoardSeat = {
            id: "rev",
            role: "security review",
            modelSelection: reviewerModel,
            writer: false,
            enabled: true,
          };
          const board = makeBoard(projectId, [writerSeat, reviewerSeat]);

          // 1) Writer turn 1: defaults to full-access + default interaction mode with MCP intact.
          const writerNotified = yield* Deferred.make<ThreadId>();
          const writerFiber = yield* Effect.forkChild(
            boardTurn.run({
              board,
              seat: writerSeat,
              prompt: "Implement the race fix",
              onThread: (threadId) =>
                Deferred.succeed(writerNotified, threadId).pipe(Effect.asVoid),
            }),
          );
          const writerThreadId = yield* Deferred.await(writerNotified);
          const writerTurn1 = yield* Queue.take(provider.startedTurns);
          assert.equal(writerTurn1.turn.threadId, writerThreadId);
          assert.deepEqual(writerTurn1.turn.modelSelection, writerModel);
          assert.equal(writerTurn1.turn.runtimePolicy.runtimeMode, "full-access");
          assert.equal(writerTurn1.turn.runtimePolicy.interactionMode, "default");

          yield* emitAssistantReply(writerTurn1, "Fixed lock acquisition order.", {
            turnTokenUsage: {
              usageScope: "main_agent",
              usageStatus: "complete",
              inputTokens: 1_200,
              outputTokens: 350,
              hasSubagents: false,
              otherUsage: { inputTokens: 100, outputTokens: 50 },
            },
          });
          const writerResult1 = yield* Fiber.join(writerFiber);
          assert.deepEqual(writerResult1, {
            text: "Fixed lock acquisition order.",
            threadId: writerThreadId,
            tokens: 1_700,
          });
          const writerProjection1 = yield* threads.getThreadRecords(writerThreadId, []);
          assert.equal(writerProjection1.thread.worktreePath, null);
          assert.equal(writerProjection1.thread.runtimeMode, "full-access");
          assert.equal(writerProjection1.thread.interactionMode, "default");
          assert.isUndefined(writerProjection1.thread.toolOverrides);

          // 2) Reviewer turn 1: independent thread, full-access + default mode + MCP enabled, proposed_plan extraction + tokenUsage fallback.
          const boardAfterWriter = makeBoard(
            projectId,
            [writerSeat, reviewerSeat],
            [
              {
                id: "1",
                author: "dev",
                text: writerResult1.text,
                at: 10,
                threadId: writerThreadId,
                modelSelection: writerModel,
              },
            ],
          );
          const reviewerNotified = yield* Deferred.make<ThreadId>();
          const reviewerFiber = yield* Effect.forkChild(
            boardTurn.run({
              board: boardAfterWriter,
              seat: reviewerSeat,
              prompt: "Review the diff",
              onThread: (threadId) =>
                Deferred.succeed(reviewerNotified, threadId).pipe(Effect.asVoid),
            }),
          );
          const reviewerThreadId = yield* Deferred.await(reviewerNotified);
          assert.notEqual(reviewerThreadId, writerThreadId);
          const reviewerTurn1 = yield* Queue.take(provider.startedTurns);
          assert.equal(reviewerTurn1.turn.threadId, reviewerThreadId);
          assert.deepEqual(reviewerTurn1.turn.modelSelection, reviewerModel);
          assert.equal(reviewerTurn1.turn.runtimePolicy.runtimeMode, "full-access");
          assert.equal(reviewerTurn1.turn.runtimePolicy.interactionMode, "default");

          const reviewerThread = (yield* threads.getThreadRecords(reviewerThreadId, [])).thread;
          assert.equal(reviewerThread.worktreePath, null);
          assert.isUndefined(reviewerThread.toolOverrides);

          yield* emitProposedPlanReply(reviewerTurn1, "Looks clean; add a regression test.", {
            usedTokens: 480,
            updatedAt: "2026-12-28T00:00:00.000Z",
          });
          const reviewerResult1 = yield* Fiber.join(reviewerFiber);
          assert.deepEqual(reviewerResult1, {
            text: "Looks clean; add a regression test.",
            threadId: reviewerThreadId,
            tokens: 480,
          });

          // 3) Manually downgrade reviewer thread (like a legacy seat thread), then continue reviewer via board.posts;
          //    BoardTurn must continue the same thread, sync full-access + default + cleared MCP overrides, and apply updated modelSelection verbatim.
          yield* threads.dispatch({
            type: "thread.runtime-mode.set",
            commandId: CommandId.make("manual:downgrade-runtime"),
            threadId: reviewerThreadId,
            runtimeMode: "approval-required",
          });
          yield* threads.dispatch({
            type: "thread.interaction-mode.set",
            commandId: CommandId.make("manual:downgrade-interaction"),
            threadId: reviewerThreadId,
            interactionMode: "plan",
          });
          yield* threads.dispatch({
            type: "thread.tool-overrides.set",
            commandId: CommandId.make("manual:disable-mcp"),
            threadId: reviewerThreadId,
            toolOverrides: { mcpServers: { [McpServerName.make("github")]: false } },
          });
          const updatedReviewerModel: ModelSelection = {
            instanceId,
            model: "gpt-5.4",
            options: [{ id: "reasoningEffort", value: "low" }],
          };
          const updatedReviewerSeat: BoardSeat = {
            ...reviewerSeat,
            modelSelection: updatedReviewerModel,
          };
          const boardForTurn2 = makeBoard(
            projectId,
            [writerSeat, updatedReviewerSeat],
            [
              ...boardAfterWriter.posts,
              {
                id: "2",
                author: "rev",
                text: reviewerResult1.text,
                at: 20,
                threadId: reviewerThreadId,
                modelSelection: reviewerModel,
              },
            ],
          );
          const continuedNotified = yield* Deferred.make<ThreadId>();
          const reviewerFiber2 = yield* Effect.forkChild(
            boardTurn.run({
              board: boardForTurn2,
              seat: updatedReviewerSeat,
              prompt: "Re-check after test added",
              onThread: (threadId) =>
                Deferred.succeed(continuedNotified, threadId).pipe(Effect.asVoid),
            }),
          );
          assert.equal(yield* Deferred.await(continuedNotified), reviewerThreadId);
          const reviewerTurn2 = yield* Queue.take(provider.startedTurns);
          assert.equal(reviewerTurn2.turn.threadId, reviewerThreadId);
          assert.deepEqual(reviewerTurn2.turn.modelSelection, updatedReviewerModel);
          assert.equal(reviewerTurn2.turn.runtimePolicy.runtimeMode, "full-access");
          assert.equal(reviewerTurn2.turn.runtimePolicy.interactionMode, "default");

          const syncedReviewerThread = (yield* threads.getThreadRecords(reviewerThreadId, []))
            .thread;
          assert.isUndefined(syncedReviewerThread.toolOverrides?.mcpServers);

          yield* emitAssistantReply(reviewerTurn2, "Approved.");
          const reviewerResult2 = yield* Fiber.join(reviewerFiber2);
          assert.deepEqual(reviewerResult2, {
            text: "Approved.",
            threadId: reviewerThreadId,
          });
          const allThreads = yield* threads.listProjectThreads({
            projectId,
            includeSubagents: false,
          });
          assert.equal(allThreads.length, 2);
        }),
    ),
);

it.effect("respects explicit board runtimeMode and syncs changes across turns", () =>
  withBoardTurnTestEnv(
    {
      name: "explicit-board-runtime-mode",
      settings: { defaultRuntimeMode: "full-access" },
    },
    ({ projectId, provider, boardTurn, threads }) =>
      Effect.gen(function* () {
        const writerSeat: BoardSeat = {
          id: "dev",
          role: "implement",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: true,
          enabled: true,
        };
        const reviewerSeat: BoardSeat = {
          id: "rev",
          role: "review",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: false,
          enabled: true,
        };
        const board1 = makeBoard(projectId, [writerSeat, reviewerSeat], [], {
          runtimeMode: "auto-accept-edits",
        });
        const notified = yield* Deferred.make<ThreadId>();
        const fiber1 = yield* Effect.forkChild(
          boardTurn.run({
            board: board1,
            seat: writerSeat,
            prompt: "Apply change",
            onThread: (threadId) => Deferred.succeed(notified, threadId).pipe(Effect.asVoid),
          }),
        );
        const threadId = yield* Deferred.await(notified);
        const turn1 = yield* Queue.take(provider.startedTurns);
        assert.equal(turn1.turn.runtimePolicy.runtimeMode, "auto-accept-edits");
        assert.equal(turn1.turn.runtimePolicy.interactionMode, "default");
        yield* emitAssistantReply(turn1, "Done.");
        const result1 = yield* Fiber.join(fiber1);
        assert.equal(result1.text, "Done.");

        // Update board config to approval-required and verify syncThreadPermissions applies it on turn 2.
        const board2 = makeBoard(
          projectId,
          [writerSeat, reviewerSeat],
          [{ id: "1", author: "dev", text: result1.text, at: 10, threadId }],
          { runtimeMode: "approval-required" },
        );
        const fiber2 = yield* Effect.forkChild(
          boardTurn.run({
            board: board2,
            seat: writerSeat,
            prompt: "Follow up carefully",
            onThread: () => Effect.void,
          }),
        );
        const turn2 = yield* Queue.take(provider.startedTurns);
        assert.equal(turn2.turn.threadId, threadId);
        assert.equal(turn2.turn.runtimePolicy.runtimeMode, "approval-required");
        assert.equal(turn2.turn.runtimePolicy.interactionMode, "default");
        const syncedThread = (yield* threads.getThreadRecords(threadId, [])).thread;
        assert.equal(syncedThread.runtimeMode, "approval-required");
        yield* emitAssistantReply(turn2, "Followed up.");
        const result2 = yield* Fiber.join(fiber2);
        assert.equal(result2.text, "Followed up.");
      }),
  ),
);

it.effect("caps board runtimeMode at managedPolicy.limits.maxRuntimeMode", () =>
  withBoardTurnTestEnv(
    {
      name: "managed-policy-cap",
      managedPolicy: {
        schemaVersion: 1,
        organization: "Example Corp",
        limits: { maxRuntimeMode: "auto" },
      },
    },
    ({ projectId, provider, boardTurn }) =>
      Effect.gen(function* () {
        const writerSeat: BoardSeat = {
          id: "dev",
          role: "implement",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: true,
          enabled: true,
        };
        const reviewerSeat: BoardSeat = {
          id: "rev",
          role: "review",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: false,
          enabled: true,
        };

        // Default full-access is capped at managed policy's "auto" for both writer and reviewer.
        const defaultBoard = makeBoard(projectId, [writerSeat, reviewerSeat]);
        const writerFiber = yield* Effect.forkChild(
          boardTurn.run({
            board: defaultBoard,
            seat: writerSeat,
            prompt: "Implement with policy cap",
            onThread: () => Effect.void,
          }),
        );
        const writerTurn = yield* Queue.take(provider.startedTurns);
        assert.equal(writerTurn.turn.runtimePolicy.runtimeMode, "auto");
        assert.equal(writerTurn.turn.runtimePolicy.interactionMode, "default");
        yield* emitAssistantReply(writerTurn, "Writer done.");
        yield* Fiber.join(writerFiber);

        const reviewerFiber = yield* Effect.forkChild(
          boardTurn.run({
            board: defaultBoard,
            seat: reviewerSeat,
            prompt: "Review with policy cap",
            onThread: () => Effect.void,
          }),
        );
        const reviewerTurn = yield* Queue.take(provider.startedTurns);
        assert.equal(reviewerTurn.turn.runtimePolicy.runtimeMode, "auto");
        assert.equal(reviewerTurn.turn.runtimePolicy.interactionMode, "default");
        yield* emitAssistantReply(reviewerTurn, "Reviewer done.");
        yield* Fiber.join(reviewerFiber);

        // Explicit mode below the cap stays below the cap.
        const restrictedBoard = makeBoard(projectId, [writerSeat, reviewerSeat], [], {
          runtimeMode: "approval-required",
        });
        const restrictedFiber = yield* Effect.forkChild(
          boardTurn.run({
            board: restrictedBoard,
            seat: writerSeat,
            prompt: "Run below cap",
            onThread: () => Effect.void,
          }),
        );
        const restrictedTurn = yield* Queue.take(provider.startedTurns);
        assert.equal(restrictedTurn.turn.runtimePolicy.runtimeMode, "approval-required");
        yield* emitAssistantReply(restrictedTurn, "Restricted done.");
        yield* Fiber.join(restrictedFiber);
      }),
  ),
);

it.effect(
  "attaches seat threads as subagents of sourceThreadId and strips prior thread context from seat titles",
  () =>
    withBoardTurnTestEnv(
      { name: "source-thread-subagent-lineage" },
      ({ projectId, provider, boardTurn, threads }) =>
        Effect.gen(function* () {
          const parentThreadId = ThreadId.make("thread:parent-board-source");
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make("parent:create"),
            threadId: parentThreadId,
            projectId,
            title: "Main feature thread",
            modelSelection: { instanceId, model: "gpt-5.4" },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });

          const writerSeat: BoardSeat = {
            id: "Kai",
            role: "implement",
            modelSelection: { instanceId, model: "gpt-5.4" },
            writer: true,
            enabled: true,
          };
          const reviewerSeat: BoardSeat = {
            id: "Mio",
            role: "review",
            modelSelection: { instanceId, model: "gpt-5.4" },
            writer: false,
            enabled: true,
          };
          const board = makeBoard(projectId, [writerSeat, reviewerSeat], [], {
            sourceThreadId: parentThreadId,
            goal: "Ship Team Mode lineage fix\n\n[Prior thread context]\nUser: earlier turn details that should not leak",
          });

          const notified = yield* Deferred.make<ThreadId>();
          const fiber = yield* Effect.forkChild(
            boardTurn.run({
              board,
              seat: writerSeat,
              prompt: "Implement lineage fix",
              onThread: (threadId) => Deferred.succeed(notified, threadId).pipe(Effect.asVoid),
            }),
          );
          const seatThreadId = yield* Deferred.await(notified);
          const turn = yield* Queue.take(provider.startedTurns);
          yield* emitAssistantReply(turn, "Shipped.");
          yield* Fiber.join(fiber);

          const seatThread = (yield* threads.getThreadRecords(seatThreadId, [])).thread;
          assert.equal(seatThread.title, "Board @Kai: Ship Team Mode lineage fix");
          assert.isNull(seatThread.forkedFrom);
          assert.deepEqual(seatThread.lineage, {
            parentThreadId,
            relationshipToParent: "subagent",
            rootThreadId: parentThreadId,
          });

          const topLevelThreads = yield* threads.listProjectThreads({
            projectId,
            includeSubagents: false,
          });
          assert.deepEqual(
            topLevelThreads.map((t) => t.id),
            [parentThreadId],
          );
          const allProjectThreads = yield* threads.listProjectThreads({
            projectId,
            includeSubagents: true,
          });
          assert.equal(allProjectThreads.length, 2);

          // Missing or deleted sourceThreadId falls back cleanly to root lineage.
          const fallbackBoard = makeBoard(projectId, [writerSeat, reviewerSeat], [], {
            sourceThreadId: ThreadId.make("thread:missing-parent"),
            goal: "Standalone board",
          });
          const fallbackNotified = yield* Deferred.make<ThreadId>();
          const fallbackFiber = yield* Effect.forkChild(
            boardTurn.run({
              board: fallbackBoard,
              seat: reviewerSeat,
              prompt: "Review standalone",
              onThread: (threadId) =>
                Deferred.succeed(fallbackNotified, threadId).pipe(Effect.asVoid),
            }),
          );
          const fallbackThreadId = yield* Deferred.await(fallbackNotified);
          const fallbackTurn = yield* Queue.take(provider.startedTurns);
          yield* emitAssistantReply(fallbackTurn, "Looks good.");
          yield* Fiber.join(fallbackFiber);

          const fallbackThread = (yield* threads.getThreadRecords(fallbackThreadId, [])).thread;
          assert.deepEqual(fallbackThread.lineage, {
            parentThreadId: null,
            relationshipToParent: null,
            rootThreadId: fallbackThreadId,
          });
        }),
    ),
);

it.effect("awaits ordinary user approval flow without auto-answering pending requests", () =>
  withBoardTurnTestEnv(
    {
      name: "pending-approval-flow",
      settings: { defaultRuntimeMode: "approval-required" },
    },
    ({ projectId, provider, boardTurn, threads }) =>
      Effect.gen(function* () {
        const seat: BoardSeat = {
          id: "dev",
          role: "implement",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: true,
          enabled: true,
        };
        const otherSeat: BoardSeat = {
          id: "rev",
          role: "review",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: false,
          enabled: true,
        };
        const board = makeBoard(projectId, [seat, otherSeat], [], {
          runtimeMode: "approval-required",
        });
        const notified = yield* Deferred.make<ThreadId>();
        const turnFiber = yield* Effect.forkChild(
          boardTurn.run({
            board,
            seat,
            prompt: "Run tests",
            onThread: (threadId) => Deferred.succeed(notified, threadId).pipe(Effect.asVoid),
          }),
        );
        const threadId = yield* Deferred.await(notified);
        const started = yield* Queue.take(provider.startedTurns);
        const requestId = RuntimeRequestId.make("req:board-approval-1");
        const now = yield* DateTime.now;
        const approvalRecorded = yield* Effect.forkChild(
          threads.streamStoredEventsFrom({ threadId, eventType: "runtime-request.updated" }).pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "runtime-request.updated" &&
                stored.event.payload.id === requestId &&
                stored.event.payload.status === "pending",
            ),
            Stream.take(1),
            Stream.runDrain,
          ),
        );
        const approvalRequest: OrchestrationV2RuntimeRequest = {
          id: requestId,
          providerTurnId: started.providerTurn.id,
          nodeId: started.turn.rootNodeId,
          nativeRequestRef: { driver, nativeId: "native-req-1", strength: "strong" },
          kind: "command",
          status: "pending",
          responseCapability: { type: "live", providerSessionId: started.providerSessionId },
          createdAt: now,
          resolvedAt: null,
        };
        yield* Queue.offer(started.events, {
          type: "runtime_request.updated",
          driver,
          threadId,
          runtimeRequest: approvalRequest,
        });
        yield* Fiber.join(approvalRecorded);

        // BoardTurn must stay waiting on the ordinary approval flow without responding on its own.
        assert.isUndefined(turnFiber.pollUnsafe());
        assert.equal(yield* Queue.size(provider.requestResponses), 0);

        // User approves through ordinary orchestration command.
        yield* threads.dispatch({
          type: "runtime-request.respond",
          commandId: CommandId.make("user:approve-1"),
          threadId,
          requestId,
          decision: "accept",
          createdBy: "user",
          creationSource: "web",
        });
        const delivered = yield* Queue.take(provider.requestResponses);
        assert.equal(delivered.requestId, requestId);
        assert.equal(delivered.decision, "accept");

        yield* emitAssistantReply(started, "Tests passed after approval.");
        const result = yield* Fiber.join(turnFiber);
        assert.equal(result.text, "Tests passed after approval.");
      }),
  ),
);

it.effect("interrupt cancels the active board run safely and cancels only its own queued run", () =>
  withBoardTurnTestEnv(
    {
      name: "interrupt-own-run-only",
      settings: { defaultRuntimeMode: "approval-required" },
    },
    ({ projectId, provider, boardTurn, threads }) =>
      Effect.gen(function* () {
        const seat: BoardSeat = {
          id: "dev",
          role: "implement",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: true,
          enabled: true,
        };
        const otherSeat: BoardSeat = {
          id: "rev",
          role: "review",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: false,
          enabled: true,
        };
        const board = makeBoard(projectId, [seat, otherSeat]);

        // Part A: interrupting an active board run interrupts that turn and marks it interrupted.
        const notified = yield* Deferred.make<ThreadId>();
        const activeFiber = yield* Effect.forkChild(
          boardTurn.run({
            board,
            seat,
            prompt: "Start long work",
            onThread: (threadId) => Deferred.succeed(notified, threadId).pipe(Effect.asVoid),
          }),
        );
        const threadId = yield* Deferred.await(notified);
        const started = yield* Queue.take(provider.startedTurns);

        const interruptWatcher = yield* Effect.forkChild(
          Effect.gen(function* () {
            const received = yield* Queue.take(provider.interrupts);
            assert.equal(received.providerTurnId, started.providerTurn.id);
            yield* emitTurnInterrupted(started);
          }),
        );
        yield* Fiber.interrupt(activeFiber);
        yield* Fiber.join(interruptWatcher);

        const afterInterrupt = yield* threads.getThreadRecords(threadId, ["runs"]);
        assert.equal(afterInterrupt.runs[0]?.status, "interrupted");

        // Part B: user starts an independent run on that thread, then board queues its own run behind it.
        // Interrupting the board fiber must cancel ONLY the board's queued run, never the user's active run.
        const userSent = yield* threads.sendToThread({
          projectId,
          commandId: CommandId.make("user:manual-turn"),
          threadId,
          messageId: MessageId.make("user:manual-message"),
          text: "User's own turn",
          attachments: [],
          mode: "queue",
          createdBy: "user",
          creationSource: "web",
        });
        const userTurn = yield* Queue.take(provider.startedTurns);
        assert.equal(userTurn.turn.runId, userSent.run.id);

        const boardWithThread = makeBoard(
          projectId,
          [seat, otherSeat],
          [{ id: "1", author: "dev", text: "prior", at: 1, threadId }],
        );
        const queuedNotified = yield* Deferred.make<ThreadId>();
        const queuedBoardFiber = yield* Effect.forkChild(
          boardTurn.run({
            board: boardWithThread,
            seat,
            prompt: "Board follow-up",
            onThread: (id) => Deferred.succeed(queuedNotified, id).pipe(Effect.asVoid),
          }),
        );
        assert.equal(yield* Deferred.await(queuedNotified), threadId);
        yield* Fiber.interrupt(queuedBoardFiber);

        const runsAfterCancel = (yield* threads.getThreadRecords(threadId, ["runs"])).runs;
        const userRun = runsAfterCancel.find((run) => run.id === userSent.run.id);
        const boardQueuedRun = runsAfterCancel.find((run) => run.ordinal > userSent.run.ordinal);
        assert.equal(userRun?.status, "running");
        assert.equal(boardQueuedRun?.status, "cancelled");
        assert.equal(yield* Queue.size(provider.interrupts), 0);

        // Clean up the user's running turn before test scope shuts down.
        yield* emitAssistantReply(userTurn, "User finished.");
      }),
  ),
);

it.effect("maps provider failures, empty replies, and unavailable threads to BoardError", () =>
  withBoardTurnTestEnv(
    {
      name: "failures",
      settings: { defaultRuntimeMode: "approval-required" },
    },
    ({ projectId, provider, boardTurn, threads }) =>
      Effect.gen(function* () {
        const seat: BoardSeat = {
          id: "dev",
          role: "implement",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: true,
          enabled: true,
        };
        const otherSeat: BoardSeat = {
          id: "rev",
          role: "review",
          modelSelection: { instanceId, model: "gpt-5.4" },
          writer: false,
          enabled: true,
        };
        const board = makeBoard(projectId, [seat, otherSeat]);

        // 1) Provider terminal failure
        const notified = yield* Deferred.make<ThreadId>();
        const failedFiber = yield* Effect.forkChild(
          boardTurn.run({
            board,
            seat,
            prompt: "Fail cleanly",
            onThread: (threadId) => Deferred.succeed(notified, threadId).pipe(Effect.asVoid),
          }),
        );
        const threadId = yield* Deferred.await(notified);
        const failedTurn = yield* Queue.take(provider.startedTurns);
        yield* emitTurnFailure(failedTurn, "Upstream rate limit exceeded");
        const failedExit = yield* Fiber.await(failedFiber);
        assert.isTrue(Exit.isFailure(failedExit));
        const failedError = yield* Effect.flip(Fiber.join(failedFiber));
        assert.equal(failedError._tag, "BoardError");
        assert.include(failedError.message, "Upstream rate limit exceeded");

        // 2) Completed turn with empty reply
        const boardWithThread = makeBoard(
          projectId,
          [seat, otherSeat],
          [{ id: "1", author: "dev", text: "prior", at: 1, threadId }],
        );
        const emptyFiber = yield* Effect.forkChild(
          boardTurn.run({
            board: boardWithThread,
            seat,
            prompt: "Reply with nothing",
            onThread: () => Effect.void,
          }),
        );
        const emptyTurn = yield* Queue.take(provider.startedTurns);
        const now = yield* DateTime.now;
        yield* Queue.offer(emptyTurn.events, {
          type: "provider_turn.updated",
          driver,
          providerTurn: { ...emptyTurn.providerTurn, status: "completed", completedAt: now },
        });
        yield* Queue.offer(emptyTurn.events, {
          type: "turn.terminal",
          driver,
          providerThreadId: emptyTurn.providerTurn.providerThreadId,
          providerTurnId: emptyTurn.providerTurn.id,
          runOrdinal: emptyTurn.turn.runOrdinal,
          status: "completed",
          failure: null,
          threadDisposition: "reusable",
        });
        const emptyError = yield* Effect.flip(Fiber.join(emptyFiber));
        assert.equal(emptyError._tag, "BoardError");
        assert.include(emptyError.message, "without a reply");

        // 3) Archived thread cannot be continued
        yield* threads.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("archive:board-thread"),
          threadId,
        });
        const archivedError = yield* Effect.flip(
          boardTurn.run({
            board: boardWithThread,
            seat,
            prompt: "After archive",
            onThread: () => Effect.void,
          }),
        );
        assert.equal(archivedError._tag, "BoardError");
        assert.include(archivedError.message, "archived");

        // 4) Missing thread cannot be continued
        const missingBoard = makeBoard(
          projectId,
          [seat, otherSeat],
          [
            {
              id: "1",
              author: "dev",
              text: "prior",
              at: 1,
              threadId: ThreadId.make("thread:gone"),
            },
          ],
        );
        const missingError = yield* Effect.flip(
          boardTurn.run({
            board: missingBoard,
            seat,
            prompt: "After delete",
            onThread: () => Effect.void,
          }),
        );
        assert.equal(missingError._tag, "BoardError");
        assert.include(missingError.message, "no longer exists");
      }),
  ),
);
