import {
  BoardError,
  BoardSnapshot,
  type BoardAction,
  type BoardSeat,
  type BoardState,
} from "@t3tools/contracts/agentBoard";
import type { ThreadToolOverrides } from "@t3tools/contracts/agentTools";
import {
  CommandId,
  MessageId,
  type EnvironmentId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  latestProviderTurnForAttempt,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2CreationSource,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RunStatus,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  isRuntimeModeAbove,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import {
  applyBoardAction,
  boardPrompt,
  finishBoardTurn,
  prepareBoardTurn,
  replaceBoard,
} from "@t3tools/shared/agentBoard";
import { threadToolOverridesEqual } from "@t3tools/shared/agentTools";
import { truncate } from "@t3tools/shared/String";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentSupervisor } from "../connection/supervisor.ts";
import {
  EnvironmentRpcUnavailableError,
  getInitialServerConfig,
  isLostTransportCause,
  request,
} from "../rpc/client.ts";

export interface AgentBoardFallbackStorage {
  readonly load: (environmentId: EnvironmentId) => Effect.Effect<string | null>;
  readonly save: (environmentId: EnvironmentId, contents: string) => Effect.Effect<void>;
  readonly clear?: (environmentId: EnvironmentId) => Effect.Effect<void>;
}

export interface AgentBoardFallbackOptions {
  readonly pollIntervalMs?: number;
  readonly runLookupIntervalMs?: number;
  readonly runLookupTimeoutMs?: number;
  readonly creationSource?: OrchestrationV2CreationSource;
}

interface SeatPermissions {
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly toolOverrides?: ThreadToolOverrides;
}

const DEFAULT_POLL_INTERVAL_MS = 1_500;
const DEFAULT_RUN_LOOKUP_INTERVAL_MS = 250;
const DEFAULT_RUN_LOOKUP_TIMEOUT_MS = 15_000;
const MAX_TITLE_GRAPHEMES = 72;
const MAX_ERROR_MESSAGE_CHARS = 1_000;

const ACTIVE_RUN_STATUSES: ReadonlySet<OrchestrationV2RunStatus> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

const isBoardError = Schema.is(BoardError);
const isRpcUnavailable = Schema.is(EnvironmentRpcUnavailableError);
const storageCodec = Schema.fromJsonString(BoardSnapshot);
const decodeSnapshot = Schema.decodeUnknownEffect(storageCodec);
const encodeSnapshot = Schema.encodeEffect(storageCodec);

let fallbackNonceCounter = 0;

const nextNonce = Effect.fn("AgentBoardFallback.nextNonce")(function* () {
  const now = yield* Clock.currentTimeMillis;
  const salt = yield* Random.nextInt;
  fallbackNonceCounter += 1;
  return `${now.toString(36)}-${fallbackNonceCounter.toString(36)}-${Math.abs(salt).toString(36)}`;
});

function defaultCreationSource(): OrchestrationV2CreationSource {
  return typeof document === "undefined" ? "mobile" : "web";
}

function boundMessage(message: string): string {
  const trimmed = message.trim();
  return trimmed.length <= MAX_ERROR_MESSAGE_CHARS
    ? trimmed
    : `${trimmed.slice(0, MAX_ERROR_MESSAGE_CHARS - 3)}...`;
}

function errorDetail(cause: unknown): string | undefined {
  if (isBoardError(cause)) return cause.message;
  if (typeof cause === "object" && cause !== null) {
    if ("cause" in cause) {
      const nested = (cause as { readonly cause?: unknown }).cause;
      if (typeof nested === "string" && nested.trim().length > 0) return nested;
      if (nested instanceof Error && nested.message.trim().length > 0) return nested.message;
    }
    if ("message" in cause) {
      const message = (cause as { readonly message?: unknown }).message;
      if (typeof message === "string" && message.trim().length > 0) return message;
    }
  }
  if (cause instanceof Error && cause.message.trim().length > 0) return cause.message;
  if (typeof cause === "string" && cause.trim().length > 0) return cause;
  return undefined;
}

function toBoardError(fallback: string) {
  return (cause: unknown): BoardError => {
    if (isBoardError(cause)) return cause;
    const detail = errorDetail(cause);
    return new BoardError({
      message: boundMessage(detail === undefined ? fallback : `${fallback}: ${detail}`),
    });
  };
}

function isTransientTransportFailure(cause: Cause.Cause<unknown>): boolean {
  if (isLostTransportCause(cause)) return true;
  return cause.reasons.some((reason) => reason._tag === "Fail" && isRpcUnavailable(reason.error));
}

function seatThreadTitle(board: BoardState, seat: BoardSeat): string {
  const prefix = `Board @${seat.id}`;
  const goal = board.config.goal.replace(/\s+/g, " ").trim();
  if (goal.length === 0) return prefix;
  const full = `${prefix}: ${goal}`;
  return full.length <= MAX_TITLE_GRAPHEMES ? full : truncate(full, MAX_TITLE_GRAPHEMES - 3);
}

function extractTurnText(
  records: {
    readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
    readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  },
  runId: RunId,
): string | undefined {
  const assistantItem = records.turnItems
    .filter(
      (
        candidate,
      ): candidate is Extract<OrchestrationV2TurnItem, { readonly type: "assistant_message" }> =>
        candidate.runId === runId &&
        candidate.type === "assistant_message" &&
        candidate.text.trim().length > 0,
    )
    .sort((left, right) => right.ordinal - left.ordinal)[0];
  const assistantMessages = records.messages.filter(
    (candidate) =>
      candidate.runId === runId &&
      candidate.role === "assistant" &&
      candidate.text.trim().length > 0,
  );
  const assistantMessage =
    assistantMessages.find((candidate) => candidate.id === assistantItem?.messageId) ??
    [...assistantMessages].sort(
      (left, right) =>
        DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt) ||
        DateTime.toEpochMillis(right.createdAt) - DateTime.toEpochMillis(left.createdAt),
    )[0];
  const assistantText = (assistantMessage?.text ?? assistantItem?.text)?.trim();

  const planItem = records.turnItems
    .filter(
      (
        candidate,
      ): candidate is Extract<OrchestrationV2TurnItem, { readonly type: "proposed_plan" }> =>
        candidate.runId === runId &&
        candidate.type === "proposed_plan" &&
        candidate.markdown.trim().length > 0,
    )
    .sort((left, right) => right.ordinal - left.ordinal)[0];
  const planMarkdown = planItem?.markdown.trim();

  if (assistantText && planMarkdown) {
    if (assistantText.includes(planMarkdown)) return assistantText;
    if (planItem !== undefined && planItem.ordinal > (assistantItem?.ordinal ?? -1)) {
      return `${assistantText}\n\n${planMarkdown}`;
    }
    return assistantText;
  }
  return assistantText || planMarkdown || undefined;
}

function extractTurnTokens(
  providerTurns: ReadonlyArray<OrchestrationV2ProviderTurn>,
  activeAttemptId: OrchestrationV2Run["activeAttemptId"],
): number | undefined {
  let reportedTurnTokens = false;
  let turnTotal = 0;
  for (const turn of providerTurns) {
    const usage = turn.turnTokenUsage;
    if (usage === undefined) continue;
    const hasCount =
      usage.inputTokens !== undefined ||
      usage.outputTokens !== undefined ||
      usage.otherUsage !== undefined;
    if (!hasCount) continue;
    reportedTurnTokens = true;
    turnTotal +=
      (usage.inputTokens ?? 0) +
      (usage.outputTokens ?? 0) +
      (usage.otherUsage?.inputTokens ?? 0) +
      (usage.otherUsage?.outputTokens ?? 0);
  }
  if (reportedTurnTokens) return Math.max(0, Math.round(turnTotal));
  const fallback = latestProviderTurnForAttempt(providerTurns, activeAttemptId)?.tokenUsage;
  if (fallback === undefined) return undefined;
  if (fallback.usedTokens > 0) return fallback.usedTokens;
  if (fallback.inputTokens !== undefined || fallback.outputTokens !== undefined) {
    return Math.max(0, Math.round((fallback.inputTokens ?? 0) + (fallback.outputTokens ?? 0)));
  }
  return fallback.usedTokens;
}

const resolveSeatPermissions = Effect.fn("AgentBoardFallback.resolveSeatPermissions")(function* (
  projectId: ProjectId,
  seat: BoardSeat,
): Effect.fn.Return<SeatPermissions, never, EnvironmentSupervisor> {
  const initialConfig = yield* getInitialServerConfig().pipe(Effect.result);
  const projectSettings = Result.isSuccess(initialConfig)
    ? resolveProjectSettings(initialConfig.success.settings, projectId).settings
    : null;

  if (!seat.writer) {
    const disabledMcpServers =
      projectSettings === null
        ? {}
        : Object.fromEntries(
            Object.entries(projectSettings.mcpServers)
              .filter(([, server]) => server.enabled)
              .map(([name]) => [name, false] as const),
          );
    const toolOverrides: ThreadToolOverrides | undefined =
      Object.keys(disabledMcpServers).length > 0 ? { mcpServers: disabledMcpServers } : undefined;
    return {
      runtimeMode: "approval-required" as const,
      interactionMode: "plan" as const,
      ...(toolOverrides === undefined ? {} : { toolOverrides }),
    } satisfies SeatPermissions;
  }

  let runtimeMode: RuntimeMode =
    projectSettings === null || projectSettings.defaultRuntimeMode === "full-access"
      ? "approval-required"
      : projectSettings.defaultRuntimeMode;
  const maxRuntimeMode = Result.isSuccess(initialConfig)
    ? initialConfig.success.managedPolicy?.limits?.maxRuntimeMode
    : undefined;
  if (maxRuntimeMode !== undefined && isRuntimeModeAbove(runtimeMode, maxRuntimeMode)) {
    runtimeMode = maxRuntimeMode === "full-access" ? "approval-required" : maxRuntimeMode;
  }
  return {
    runtimeMode,
    interactionMode: "default" as const,
  } satisfies SeatPermissions;
});

const getThreadProjection = (
  threadId: ThreadId,
  fields: ReadonlyArray<"runs" | "messages" | "turnItems" | "providerTurns">,
) =>
  request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, {
    threadId,
    acceptPrunedOffWindowMessages: true,
    fields: [...fields],
  });

const syncThreadPermissions = Effect.fn("AgentBoardFallback.syncThreadPermissions")(
  function* (input: {
    readonly threadId: ThreadId;
    readonly permissions: SeatPermissions;
    readonly seat: BoardSeat;
    readonly currentThread: {
      readonly runtimeMode: RuntimeMode;
      readonly interactionMode: ProviderInteractionMode;
      readonly toolOverrides?: ThreadToolOverrides | undefined;
    };
  }) {
    if (input.currentThread.runtimeMode !== input.permissions.runtimeMode) {
      yield* request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
        type: "thread.runtime-mode.set",
        commandId: CommandId.make(`agent-board:runtime-mode:${yield* nextNonce()}`),
        threadId: input.threadId,
        runtimeMode: input.permissions.runtimeMode,
      }).pipe(Effect.mapError(toBoardError(`Could not set runtime mode for @${input.seat.id}`)));
    }
    if (input.currentThread.interactionMode !== input.permissions.interactionMode) {
      yield* request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
        type: "thread.interaction-mode.set",
        commandId: CommandId.make(`agent-board:interaction-mode:${yield* nextNonce()}`),
        threadId: input.threadId,
        interactionMode: input.permissions.interactionMode,
      }).pipe(
        Effect.mapError(toBoardError(`Could not set interaction mode for @${input.seat.id}`)),
      );
    }
    if (
      !threadToolOverridesEqual(input.currentThread.toolOverrides, input.permissions.toolOverrides)
    ) {
      // Older official servers may not support tool overrides; reviewers stay guarded by plan + approval-required.
      yield* request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
        type: "thread.tool-overrides.set",
        commandId: CommandId.make(`agent-board:tool-overrides:${yield* nextNonce()}`),
        threadId: input.threadId,
        toolOverrides: input.permissions.toolOverrides ?? {},
      }).pipe(Effect.ignore);
    }
  },
);

interface EnvironmentFallbackStore {
  readonly lock: Semaphore.Semaphore;
  readonly commands: Semaphore.Semaphore;
  readonly workers: Map<string, Fiber.Fiber<void>>;
  readonly listeners: Set<(snapshot: BoardSnapshot) => void>;
  stored: BoardSnapshot | undefined;
}

export interface AgentBoardFallbackManager {
  readonly command: (
    environmentId: EnvironmentId,
    action: BoardAction,
  ) => Effect.Effect<BoardSnapshot, BoardError, EnvironmentRegistry | EnvironmentSupervisor>;
  readonly getSnapshot: (environmentId: EnvironmentId) => BoardSnapshot | undefined;
  readonly subscribe: (
    environmentId: EnvironmentId,
    listener: (snapshot: BoardSnapshot) => void,
  ) => () => void;
  readonly clearEnvironment: (environmentId: EnvironmentId) => Effect.Effect<void>;
  readonly setStorage: (storage: AgentBoardFallbackStorage | null) => void;
}

export function createAgentBoardFallbackManager(
  options: AgentBoardFallbackOptions = {},
): AgentBoardFallbackManager {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const runLookupIntervalMs = options.runLookupIntervalMs ?? DEFAULT_RUN_LOOKUP_INTERVAL_MS;
  const runLookupTimeoutMs = options.runLookupTimeoutMs ?? DEFAULT_RUN_LOOKUP_TIMEOUT_MS;
  const creationSource = options.creationSource ?? defaultCreationSource();

  const stores = new Map<EnvironmentId, EnvironmentFallbackStore>();
  let storage: AgentBoardFallbackStorage | null = null;

  const getStore = (environmentId: EnvironmentId): EnvironmentFallbackStore => {
    let store = stores.get(environmentId);
    if (store === undefined) {
      store = {
        lock: Semaphore.makeUnsafe(1),
        commands: Semaphore.makeUnsafe(1),
        workers: new Map(),
        listeners: new Set(),
        stored: undefined,
      };
      stores.set(environmentId, store);
    }
    return store;
  };

  const notifyListeners = (environmentId: EnvironmentId, snapshot: BoardSnapshot) => {
    const store = stores.get(environmentId);
    if (store === undefined) return;
    for (const listener of store.listeners) {
      listener(snapshot);
    }
  };

  const persistSnapshot = (environmentId: EnvironmentId, snapshot: BoardSnapshot) => {
    const activeStorage = storage;
    if (activeStorage === null) return Effect.void;
    return encodeSnapshot(snapshot).pipe(
      Effect.flatMap((contents) => activeStorage.save(environmentId, contents)),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not save client-side agent board state", {
          environmentId,
          cause,
        }),
      ),
    );
  };

  const readStore = Effect.fn("AgentBoardFallback.read")(function* (environmentId: EnvironmentId) {
    const store = getStore(environmentId);
    if (store.stored !== undefined) return store.stored;

    const activeStorage = storage;
    let snapshot: BoardSnapshot = { boards: [] };
    if (activeStorage !== null) {
      const raw = yield* activeStorage.load(environmentId).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not load client-side agent board state", {
            environmentId,
            cause,
          }).pipe(Effect.as(null)),
        ),
      );
      if (raw !== null && raw.trim().length > 0) {
        const decoded = yield* decodeSnapshot(raw).pipe(Effect.result);
        if (Result.isSuccess(decoded)) {
          snapshot = decoded.success;
        }
      }
    }

    const now = yield* Clock.currentTimeMillis;
    let recovered = false;
    for (const board of snapshot.boards) {
      if (board.status === "running") {
        recovered = true;
        snapshot = applyBoardAction(snapshot, { type: "pause", id: board.id }, now);
        const paused = snapshot.boards.find((candidate) => candidate.id === board.id);
        if (paused) {
          snapshot = replaceBoard(snapshot, {
            ...paused,
            reason: "Client restarted. Check the last thread before resuming.",
          });
        }
      }
    }
    if (recovered) {
      yield* persistSnapshot(environmentId, snapshot);
    }
    store.stored = snapshot;
    return snapshot;
  });

  const changeStore = (
    environmentId: EnvironmentId,
    fn: (snapshot: BoardSnapshot, now: number) => BoardSnapshot,
  ): Effect.Effect<BoardSnapshot, BoardError> => {
    const store = getStore(environmentId);
    return Effect.gen(function* () {
      const current = yield* readStore(environmentId);
      const now = yield* Clock.currentTimeMillis;
      const next = yield* Effect.try({
        try: () => fn(current, now),
        catch: (error) =>
          new BoardError({
            message: error instanceof Error ? error.message : "Invalid board action.",
          }),
      });
      if (current !== next) {
        store.stored = next;
        yield* persistSnapshot(environmentId, next);
        notifyListeners(environmentId, next);
      }
      return next;
    }).pipe(store.lock.withPermits(1), Effect.uninterruptible);
  };

  const updateRunningBoard = (
    environmentId: EnvironmentId,
    id: string,
    fn: (board: BoardState, now: number) => BoardState,
  ) =>
    changeStore(environmentId, (snapshot, now) => {
      const board = snapshot.boards.find((candidate) => candidate.id === id);
      return board?.status === "running" ? replaceBoard(snapshot, fn(board, now)) : snapshot;
    });

  const waitForRunCreation = Effect.fn("AgentBoardFallback.waitForRunCreation")(function* (input: {
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
    readonly seat: BoardSeat;
    readonly knownRunIds?: ReadonlySet<RunId>;
  }) {
    const startedAt = yield* Clock.currentTimeMillis;
    while (true) {
      const exit = yield* Effect.exit(getThreadProjection(input.threadId, ["runs"]));
      if (exit._tag === "Success") {
        const matched = exit.value.runs.find(
          (candidate) => candidate.userMessageId === input.messageId,
        );
        if (matched !== undefined) return matched.id;
        // Fallback if an upstream server rewrites userMessageId: detect the newly created run.
        if (input.knownRunIds !== undefined) {
          const created = exit.value.runs.findLast(
            (candidate) => !input.knownRunIds!.has(candidate.id),
          );
          if (created !== undefined) return created.id;
        }
      } else if (!isTransientTransportFailure(exit.cause)) {
        return yield* toBoardError(`Could not read thread run for @${input.seat.id}`)(
          Cause.squash(exit.cause),
        );
      }
      const now = yield* Clock.currentTimeMillis;
      if (now - startedAt >= runLookupTimeoutMs) {
        return yield* new BoardError({
          message: `Thread ${input.threadId} for @${input.seat.id} started without a durable run.`,
        });
      }
      yield* Effect.sleep(Duration.millis(runLookupIntervalMs));
    }
  });

  const startSeatTurn = Effect.fn("AgentBoardFallback.startSeatTurn")(function* (input: {
    readonly board: BoardState;
    readonly seat: BoardSeat;
    readonly prompt: string;
    readonly permissions: SeatPermissions;
  }) {
    const { board, seat, prompt, permissions } = input;
    const projectId = board.config.projectId;
    const existingThreadId =
      board.posts.findLast((post) => post.author === seat.id && post.threadId !== undefined)
        ?.threadId ??
      (board.activeThreadId !== undefined && board.activeThreadSeat === seat.id
        ? board.activeThreadId
        : undefined);

    if (existingThreadId !== undefined) {
      const projection = yield* getThreadProjection(existingThreadId, ["runs"]).pipe(
        Effect.mapError(toBoardError(`Could not read thread for @${seat.id}`)),
      );
      const thread = projection.thread;
      if (thread.deletedAt !== null) {
        return yield* new BoardError({
          message: `Seat @${seat.id} thread ${existingThreadId} no longer exists.`,
        });
      }
      if (thread.projectId !== projectId) {
        return yield* new BoardError({
          message: `Seat @${seat.id} thread ${existingThreadId} belongs to a different project.`,
        });
      }
      if (thread.archivedAt !== null) {
        return yield* new BoardError({
          message: `Seat @${seat.id} thread ${existingThreadId} is archived.`,
        });
      }
      const knownRunIds = new Set(projection.runs.map((run) => run.id));
      yield* syncThreadPermissions({
        threadId: existingThreadId,
        permissions,
        seat,
        currentThread: thread,
      });
      const turnNonce = yield* nextNonce();
      const messageId = MessageId.make(`agent-board:message:${turnNonce}`);
      yield* request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
        type: "message.dispatch",
        commandId: CommandId.make(`agent-board:send:${turnNonce}`),
        createdBy: "user",
        creationSource,
        threadId: existingThreadId,
        messageId,
        text: prompt,
        attachments: [],
        modelSelection: seat.modelSelection,
        dispatchMode: { type: "queue_after_active" },
      }).pipe(Effect.mapError(toBoardError(`Could not send turn to @${seat.id}`)));
      const runId = yield* waitForRunCreation({
        threadId: existingThreadId,
        messageId,
        seat,
        knownRunIds,
      });
      return { threadId: existingThreadId, runId } as const;
    }

    const turnNonce = yield* nextNonce();
    const messageId = MessageId.make(`agent-board:message:${turnNonce}`);
    const launched = yield* request(ORCHESTRATION_V2_WS_METHODS.launchThread, {
      commandId: CommandId.make(`agent-board:launch:${turnNonce}`),
      creationSource,
      projectId,
      title: seatThreadTitle(board, seat),
      generateTitle: false,
      modelSelection: seat.modelSelection,
      runtimeMode: permissions.runtimeMode,
      interactionMode: permissions.interactionMode,
      workspaceStrategy: { type: "root" },
      initialMessage: {
        messageId,
        text: prompt,
        attachments: [],
      },
    }).pipe(Effect.mapError(toBoardError(`Could not start thread for @${seat.id}`)));

    if (permissions.toolOverrides !== undefined) {
      yield* request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
        type: "thread.tool-overrides.set",
        commandId: CommandId.make(`agent-board:tool-overrides:${yield* nextNonce()}`),
        threadId: launched.threadId,
        toolOverrides: permissions.toolOverrides,
      }).pipe(Effect.ignore);
    }

    const directRun =
      launched.projection.runs.find((candidate) => candidate.userMessageId === messageId) ??
      launched.projection.runs.at(-1);
    const runId =
      directRun?.id ??
      (yield* waitForRunCreation({
        threadId: launched.threadId,
        messageId,
        seat,
        knownRunIds: new Set<RunId>(),
      }));
    return { threadId: launched.threadId, runId } as const;
  });

  const waitForRunSettlement = Effect.fn("AgentBoardFallback.waitForRunSettlement")(
    function* (input: {
      readonly seat: BoardSeat;
      readonly threadId: ThreadId;
      readonly runId: RunId;
    }) {
      while (true) {
        const exit = yield* Effect.exit(getThreadProjection(input.threadId, ["runs"]));
        if (exit._tag === "Success") {
          const projection = exit.value;
          if (projection.thread.deletedAt !== null) {
            return yield* new BoardError({
              message: `Seat @${input.seat.id} thread ${input.threadId} was deleted while running.`,
            });
          }
          const run = projection.runs.find((candidate) => candidate.id === input.runId);
          if (run === undefined) {
            return yield* new BoardError({
              message: `Seat @${input.seat.id} run ${input.runId} was not found.`,
            });
          }
          if (!ACTIVE_RUN_STATUSES.has(run.status)) {
            return run;
          }
        } else if (!isTransientTransportFailure(exit.cause)) {
          return yield* toBoardError(`Could not wait for @${input.seat.id}`)(
            Cause.squash(exit.cause),
          );
        }
        yield* Effect.sleep(Duration.millis(pollIntervalMs));
      }
    },
  );

  const readTurnOutcome = Effect.fn("AgentBoardFallback.readTurnOutcome")(function* (input: {
    readonly seat: BoardSeat;
    readonly threadId: ThreadId;
    readonly run: OrchestrationV2Run;
  }) {
    const { seat, threadId, run } = input;
    if (run.status !== "completed") {
      const failureRecords = yield* getThreadProjection(threadId, ["turnItems"]).pipe(
        Effect.result,
      );
      const detail = Result.isSuccess(failureRecords)
        ? (failureRecords.success.turnItems.findLast(
            (item): item is Extract<OrchestrationV2TurnItem, { readonly type: "error" }> =>
              item.runId === run.id && item.type === "error",
          )?.failure.message ??
          failureRecords.success.turnItems.findLast(
            (
              item,
            ): item is Extract<
              OrchestrationV2TurnItem,
              { readonly type: "run_interrupt_result" }
            > => item.runId === run.id && item.type === "run_interrupt_result",
          )?.message)
        : undefined;
      return yield* new BoardError({
        message: boundMessage(
          detail !== undefined && detail.trim().length > 0
            ? `Seat @${seat.id} turn ${run.status}: ${detail}`
            : `Seat @${seat.id} turn ${run.status}.`,
        ),
      });
    }

    const records = yield* getThreadProjection(threadId, [
      "messages",
      "turnItems",
      "providerTurns",
    ]).pipe(Effect.mapError(toBoardError(`Could not read reply for @${seat.id}`)));
    const text = extractTurnText(records, run.id);
    if (text === undefined) {
      return yield* new BoardError({
        message: `Seat @${seat.id} completed without a reply.`,
      });
    }
    const attemptTurns =
      run.activeAttemptId === null
        ? []
        : records.providerTurns.filter((turn) => turn.runAttemptId === run.activeAttemptId);
    const tokens = extractTurnTokens(attemptTurns, run.activeAttemptId);
    return {
      text,
      threadId,
      ...(tokens === undefined ? {} : { tokens }),
    } as const;
  });

  const runSeatTurn = Effect.fn("AgentBoardFallback.runSeatTurn")(function* (input: {
    readonly environmentId: EnvironmentId;
    readonly board: BoardState;
    readonly seat: BoardSeat;
    readonly prompt: string;
    readonly onThread: (threadId: ThreadId) => Effect.Effect<void, BoardError>;
  }) {
    const { board, seat, prompt, onThread } = input;
    const permissions = yield* resolveSeatPermissions(board.config.projectId, seat);

    let activeTurn: { readonly threadId: ThreadId; readonly runId: RunId } | undefined;
    let runSettled = false;

    const cancelActiveRun = Effect.fn("AgentBoardFallback.cancelActiveRun")(function* () {
      if (activeTurn === undefined || runSettled) return;
      const { threadId, runId } = activeTurn;
      yield* request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
        type: "run.interrupt",
        commandId: CommandId.make(`agent-board:interrupt:${runId}:${yield* nextNonce()}`),
        threadId,
        runId,
        holdQueue: true,
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not cancel client-side agent board run on interrupt", {
            environmentId: input.environmentId,
            boardId: board.id,
            seatId: seat.id,
            threadId,
            runId,
            cause,
          }),
        ),
      );
    });

    // Keep thread/run creation and handle capture atomic so interruption never strands a live run.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const started = yield* startSeatTurn({ board, seat, prompt, permissions });
        activeTurn = started;
        yield* restore(onThread(started.threadId));
        const completedRun = yield* restore(
          waitForRunSettlement({
            seat,
            threadId: started.threadId,
            runId: started.runId,
          }),
        );
        runSettled = true;
        return yield* restore(
          readTurnOutcome({ seat, threadId: started.threadId, run: completedRun }),
        );
      }).pipe(Effect.onError(() => cancelActiveRun())),
    );
  });

  const runBoardLoop = Effect.fn("AgentBoardFallback.runBoardLoop")(function* (
    environmentId: EnvironmentId,
    id: string,
    registryService: EnvironmentRegistry["Service"],
  ) {
    while (true) {
      const snapshot = yield* changeStore(environmentId, (current, now) => {
        const board = prepareBoardTurn(current, id, now);
        return board.status === "running" ||
          board !== current.boards.find((candidate) => candidate.id === id)
          ? replaceBoard(current, board)
          : current;
      });
      const board = snapshot.boards.find((candidate) => candidate.id === id);
      const seat = board?.config.seats.find((candidate) => candidate.id === board.active);
      if (!board || !seat || board.status !== "running") return;

      const start = yield* Clock.currentTimeMillis;
      const execute = registryService.run(
        environmentId,
        runSeatTurn({
          environmentId,
          board,
          seat,
          prompt: boardPrompt(board, seat),
          onThread: (threadId) =>
            updateRunningBoard(environmentId, id, (current) => ({
              ...current,
              activeThreadId: threadId,
              activeThreadSeat: seat.id,
            })).pipe(Effect.asVoid),
        }),
      );
      const until = board.config.deadline;
      const result =
        until === 0
          ? Option.some(yield* execute)
          : until <= start
            ? Option.none()
            : yield* execute.pipe(Effect.timeoutOption(Duration.millis(until - start)));
      if (Option.isNone(result)) {
        yield* updateRunningBoard(environmentId, id, (current, now) => ({
          ...applyBoardAction({ boards: [current] }, { type: "pause", id }, now).boards[0]!,
          reason: "Deadline reached",
        }));
        return;
      }
      const next = yield* updateRunningBoard(environmentId, id, (current, now) =>
        finishBoardTurn(current, { ...result.value, durationMs: Math.max(0, now - start) }, now),
      );
      if (!next.boards.some((candidate) => candidate.id === id && candidate.status === "running")) {
        return;
      }
    }
  });

  const command: AgentBoardFallbackManager["command"] = (environmentId, action) => {
    const store = getStore(environmentId);
    return Effect.gen(function* () {
      if (action.type === "list") {
        return yield* store.lock.withPermits(1)(readStore(environmentId));
      }
      const registryService = yield* EnvironmentRegistry;
      const id = action.id;
      let starting = false;
      const next = yield* changeStore(environmentId, (current, now) => {
        const snapshot = applyBoardAction(current, action, now);
        const board = snapshot.boards.find((candidate) => candidate.id === id);
        if (
          board?.status === "running" &&
          board.config.seats.some((seat) => seat.enabled && seat.writer) &&
          snapshot.boards.some(
            (other) =>
              other.id !== id &&
              other.status === "running" &&
              other.config.projectId === board.config.projectId &&
              other.config.seats.some((seat) => seat.enabled && seat.writer),
          )
        ) {
          throw new Error("Another board is already editing this project.");
        }
        starting =
          board?.status === "running" &&
          !current.boards.some(
            (candidate) => candidate.id === id && candidate.status === "running",
          );
        return snapshot;
      });

      const existing = store.workers.get(id);
      const running = next.boards.some(
        (candidate) => candidate.id === id && candidate.status === "running",
      );
      if (existing !== undefined && (!running || starting)) {
        yield* Fiber.interrupt(existing);
        store.workers.delete(id);
      }

      if (running && !store.workers.has(id)) {
        const task = runBoardLoop(environmentId, id, registryService).pipe(
          Effect.catchCause((cause) => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.void;
            const error = Cause.squash(cause);
            return updateRunningBoard(environmentId, id, (board, now) => ({
              ...applyBoardAction({ boards: [board] }, { type: "pause", id }, now).boards[0]!,
              status: "failed",
              reason: isBoardError(error)
                ? error.message
                : (errorDetail(error) ?? "Failed to run this seat."),
            })).pipe(Effect.ignore);
          }),
          Effect.ensuring(
            Effect.sync(() => {
              store.workers.delete(id);
            }),
          ),
          Effect.interruptible,
        );
        const fiber = yield* Effect.forkDetach(task, { startImmediately: true });
        store.workers.set(id, fiber);
      }
      // Return the latest snapshot after worker startup so immediate active-seat transitions are not lost.
      return store.stored ?? next;
    }).pipe(store.commands.withPermits(1), Effect.uninterruptible);
  };

  const getSnapshot: AgentBoardFallbackManager["getSnapshot"] = (environmentId) =>
    stores.get(environmentId)?.stored;

  const subscribe: AgentBoardFallbackManager["subscribe"] = (environmentId, listener) => {
    const store = getStore(environmentId);
    store.listeners.add(listener);
    return () => {
      store.listeners.delete(listener);
    };
  };

  const clearEnvironment: AgentBoardFallbackManager["clearEnvironment"] = Effect.fn(
    "AgentBoardFallback.clearEnvironment",
  )(function* (environmentId: EnvironmentId) {
    const store = stores.get(environmentId);
    if (store !== undefined) {
      const activeWorkers = [...store.workers.values()];
      store.workers.clear();
      for (const worker of activeWorkers) {
        yield* Fiber.interrupt(worker).pipe(Effect.ignore);
      }
      store.stored = { boards: [] };
      notifyListeners(environmentId, store.stored);
    }
    const activeStorage = storage;
    if (activeStorage?.clear !== undefined) {
      yield* activeStorage.clear(environmentId).pipe(Effect.ignore);
    } else if (activeStorage !== null) {
      yield* persistSnapshot(environmentId, { boards: [] });
    }
  });

  const setStorage = (nextStorage: AgentBoardFallbackStorage | null) => {
    storage = nextStorage;
    // Drop unstarted caches if storage was configured before any board was mutated.
    for (const store of stores.values()) {
      if (store.workers.size === 0 && (store.stored?.boards.length ?? 0) === 0) {
        store.stored = undefined;
      }
    }
  };

  return {
    command,
    getSnapshot,
    subscribe,
    clearEnvironment,
    setStorage,
  };
}
