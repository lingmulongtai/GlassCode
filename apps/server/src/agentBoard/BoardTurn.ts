import { BoardError, type BoardSeat, type BoardState } from "@t3tools/contracts/agentBoard";
import type { ThreadToolOverrides } from "@t3tools/contracts/agentTools";
import {
  CommandId,
  MessageId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  latestProviderTurnForAttempt,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  isRuntimeModeAbove,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { threadToolOverridesEqual } from "@t3tools/shared/agentTools";
import { graphemePrefix } from "@t3tools/shared/graphemes";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { DispatchModeLimit } from "../orchestration-v2/DispatchModeLimit.ts";
import {
  OrchestratorCommandRejectedError,
  OrchestratorDispatchError,
} from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";

// Bounded wait slices re-verify persisted state if a long turn or user approval outlives one window.
const WAIT_SLICE = Duration.minutes(10);
const MAX_TITLE_GRAPHEMES = 72;
const MAX_ERROR_MESSAGE_CHARS = 1_000;

interface SeatPermissions {
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly toolOverrides?: ThreadToolOverrides;
}

const isBoardError = Schema.is(BoardError);
const isRejectedError = Schema.is(OrchestratorCommandRejectedError);
const isDispatchError = Schema.is(OrchestratorDispatchError);
const isLaunchError = Schema.is(ThreadLaunch.ThreadLaunchError);

function boundMessage(message: string): string {
  const trimmed = message.trim();
  if (trimmed.length === 0) return "Agent board turn failed.";
  return trimmed.length <= MAX_ERROR_MESSAGE_CHARS
    ? trimmed
    : `${trimmed.slice(0, MAX_ERROR_MESSAGE_CHARS - 3)}...`;
}

function errorDetail(cause: unknown): string | undefined {
  if (isBoardError(cause)) return cause.message;
  if (isRejectedError(cause) || isDispatchError(cause)) {
    if (typeof cause.cause === "string" && cause.cause.trim().length > 0) return cause.cause;
    if (cause.cause instanceof Error && cause.cause.message.trim().length > 0) {
      return cause.cause.message;
    }
    return cause.message;
  }
  if (isLaunchError(cause)) return errorDetail(cause.cause) ?? cause.message;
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

function seatThreadTitle(board: BoardState, seat: BoardSeat): string {
  const prefix = `Board @${seat.id}`;
  const goal = board.config.goal.replace(/\s+/g, " ").trim();
  if (goal.length === 0) return prefix;
  const full = `${prefix}: ${goal}`;
  return full.length <= MAX_TITLE_GRAPHEMES
    ? full
    : `${graphemePrefix(full, MAX_TITLE_GRAPHEMES - 3)}...`;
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
    .toSorted((left, right) => right.ordinal - left.ordinal)[0];
  const assistantMessages = records.messages.filter(
    (candidate) =>
      candidate.runId === runId &&
      candidate.role === "assistant" &&
      candidate.text.trim().length > 0,
  );
  // Prefer turn item order; providers can finalize messages with identical timestamps.
  const assistantMessage =
    assistantMessages.find((candidate) => candidate.id === assistantItem?.messageId) ??
    assistantMessages.toSorted(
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
    .toSorted((left, right) => right.ordinal - left.ordinal)[0];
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

export class BoardTurn extends Context.Service<
  BoardTurn,
  {
    readonly run: (input: {
      readonly board: BoardState;
      readonly seat: BoardSeat;
      readonly prompt: string;
      readonly onThread: (threadId: ThreadId) => Effect.Effect<void, BoardError>;
    }) => Effect.Effect<
      {
        readonly text: string;
        readonly threadId: ThreadId;
        readonly tokens?: number;
      },
      BoardError
    >;
  }
>()("t3/agentBoard/BoardTurn") {}

const make = Effect.gen(function* () {
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  const resolveSeatPermissions = Effect.fn("BoardTurn.resolveSeatPermissions")(function* (
    projectId: ProjectId,
    seat: BoardSeat,
  ) {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError(toBoardError("Could not read project permissions")),
    );
    const projectSettings = resolveProjectSettings(settings, projectId).settings;

    if (!seat.writer) {
      const disabledMcpServers = Object.fromEntries(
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
      projectSettings.defaultRuntimeMode === "full-access"
        ? "approval-required"
        : projectSettings.defaultRuntimeMode;
    const maxRuntimeMode = serverSettings.managedPolicy?.limits?.maxRuntimeMode;
    if (maxRuntimeMode !== undefined && isRuntimeModeAbove(runtimeMode, maxRuntimeMode)) {
      runtimeMode = maxRuntimeMode === "full-access" ? "approval-required" : maxRuntimeMode;
    }
    return {
      runtimeMode,
      interactionMode: "default" as const,
    } satisfies SeatPermissions;
  });

  const syncThreadPermissions = Effect.fn("BoardTurn.syncThreadPermissions")(function* (input: {
    readonly threadId: ThreadId;
    readonly permissions: SeatPermissions;
    readonly seat: BoardSeat;
  }) {
    const { thread } = yield* threads
      .getThreadRecords(input.threadId, [])
      .pipe(Effect.mapError(toBoardError(`Could not load thread for @${input.seat.id}`)));
    if (thread.runtimeMode !== input.permissions.runtimeMode) {
      yield* threads
        .dispatch({
          type: "thread.runtime-mode.set",
          commandId: CommandId.make(`agent-board:runtime-mode:${yield* randomUuidV4}`),
          threadId: input.threadId,
          runtimeMode: input.permissions.runtimeMode,
        })
        .pipe(Effect.mapError(toBoardError(`Could not set runtime mode for @${input.seat.id}`)));
    }
    if (thread.interactionMode !== input.permissions.interactionMode) {
      yield* threads
        .dispatch({
          type: "thread.interaction-mode.set",
          commandId: CommandId.make(`agent-board:interaction-mode:${yield* randomUuidV4}`),
          threadId: input.threadId,
          interactionMode: input.permissions.interactionMode,
        })
        .pipe(
          Effect.mapError(toBoardError(`Could not set interaction mode for @${input.seat.id}`)),
        );
    }
    if (!threadToolOverridesEqual(thread.toolOverrides, input.permissions.toolOverrides)) {
      yield* threads
        .dispatch({
          type: "thread.tool-overrides.set",
          commandId: CommandId.make(`agent-board:tool-overrides:${yield* randomUuidV4}`),
          threadId: input.threadId,
          toolOverrides: input.permissions.toolOverrides ?? {},
        })
        .pipe(
          Effect.mapError(toBoardError(`Could not set tool permissions for @${input.seat.id}`)),
        );
    }
  });

  const startSeatTurn = Effect.fn("BoardTurn.startSeatTurn")(function* (input: {
    readonly board: BoardState;
    readonly seat: BoardSeat;
    readonly prompt: string;
    readonly permissions: SeatPermissions;
  }) {
    const { board, seat, prompt, permissions } = input;
    const projectId = board.config.projectId;
    const modeLimit = {
      runtimeMode: permissions.runtimeMode,
      interactionMode: permissions.interactionMode,
    } as const;
    const existingThreadId =
      board.posts.findLast((post) => post.author === seat.id && post.threadId !== undefined)
        ?.threadId ??
      (board.activeThreadId !== undefined && board.activeThreadSeat === seat.id
        ? board.activeThreadId
        : undefined);

    if (existingThreadId !== undefined) {
      const shell = yield* threads
        .getThreadShell(existingThreadId)
        .pipe(Effect.mapError(toBoardError(`Could not read thread for @${seat.id}`)));
      if (shell === null || shell.deletedAt !== null) {
        return yield* new BoardError({
          message: `Seat @${seat.id} thread ${existingThreadId} no longer exists.`,
        });
      }
      if (shell.projectId !== projectId) {
        return yield* new BoardError({
          message: `Seat @${seat.id} thread ${existingThreadId} belongs to a different project.`,
        });
      }
      if (shell.archivedAt !== null) {
        return yield* new BoardError({
          message: `Seat @${seat.id} thread ${existingThreadId} is archived.`,
        });
      }
      yield* syncThreadPermissions({ threadId: existingThreadId, permissions, seat });
      const turnNonce = yield* randomUuidV4;
      const sent = yield* threads
        .sendToThread({
          projectId,
          commandId: CommandId.make(`agent-board:send:${turnNonce}`),
          threadId: existingThreadId,
          messageId: MessageId.make(`agent-board:message:${turnNonce}`),
          text: prompt,
          attachments: [],
          modelSelection: seat.modelSelection,
          mode: "queue",
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(
          Effect.provideService(DispatchModeLimit, modeLimit),
          Effect.mapError(toBoardError(`Could not send turn to @${seat.id}`)),
        );
      return { threadId: existingThreadId, runId: sent.run.id } as const;
    }

    const turnNonce = yield* randomUuidV4;
    const messageId = MessageId.make(`agent-board:message:${turnNonce}`);
    const launched = yield* launches
      .launch({
        commandId: CommandId.make(`agent-board:launch:${turnNonce}`),
        projectId,
        title: seatThreadTitle(board, seat),
        titleRenamed: true,
        modelSelection: seat.modelSelection,
        runtimeMode: permissions.runtimeMode,
        interactionMode: permissions.interactionMode,
        ...(permissions.toolOverrides === undefined
          ? {}
          : { toolOverrides: permissions.toolOverrides }),
        workspaceStrategy: { type: "root" },
        initialMessage: {
          messageId,
          text: prompt,
          attachments: [],
        },
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(
        Effect.provideService(DispatchModeLimit, modeLimit),
        Effect.mapError(toBoardError(`Could not start thread for @${seat.id}`)),
      );
    const run = launched.projection.runs.find((candidate) => candidate.userMessageId === messageId);
    if (run === undefined) {
      return yield* new BoardError({
        message: `Thread ${launched.threadId} for @${seat.id} started without a durable run.`,
      });
    }
    return { threadId: launched.threadId, runId: run.id } as const;
  });

  const waitForRunSettlement = Effect.fn("BoardTurn.waitForRunSettlement")(function* (input: {
    readonly projectId: ProjectId;
    readonly seat: BoardSeat;
    readonly threadId: ThreadId;
    readonly runId: RunId;
  }) {
    while (true) {
      const waited = yield* threads
        .waitForThread({
          projectId: input.projectId,
          threadId: input.threadId,
          runId: input.runId,
          timeoutMs: Duration.toMillis(WAIT_SLICE),
        })
        .pipe(
          Effect.catchTags({
            ThreadManagementThreadNotFoundError: () =>
              Effect.fail(
                new BoardError({
                  message: `Seat @${input.seat.id} thread ${input.threadId} was deleted while running.`,
                }),
              ),
          }),
          Effect.mapError(toBoardError(`Could not wait for @${input.seat.id}`)),
        );
      if (waited.timedOut) continue;
      if (waited.run === null) {
        return yield* new BoardError({
          message: `Seat @${input.seat.id} run ${input.runId} was not found.`,
        });
      }
      return waited.run;
    }
  });

  const readTurnOutcome = Effect.fn("BoardTurn.readTurnOutcome")(function* (input: {
    readonly seat: BoardSeat;
    readonly threadId: ThreadId;
    readonly run: OrchestrationV2Run;
  }) {
    const { seat, threadId, run } = input;
    if (run.status !== "completed") {
      const failureRecords = yield* threads
        .getThreadRecords(threadId, ["turnItems"], {
          turnItemRunId: run.id,
          turnItemTypes: ["error", "run_interrupt_result"],
        })
        .pipe(Effect.result);
      const detail = Result.isSuccess(failureRecords)
        ? (failureRecords.success.turnItems.findLast(
            (item): item is Extract<OrchestrationV2TurnItem, { readonly type: "error" }> =>
              item.type === "error",
          )?.failure.message ??
          failureRecords.success.turnItems.findLast(
            (
              item,
            ): item is Extract<
              OrchestrationV2TurnItem,
              { readonly type: "run_interrupt_result" }
            > => item.type === "run_interrupt_result",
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

    const records = yield* threads
      .getThreadRecords(threadId, ["messages", "turnItems", "providerTurns"], {
        messageRoles: ["assistant"],
        messageRunIds: [run.id],
        turnItemRunId: run.id,
        turnItemTypes: ["assistant_message", "proposed_plan"],
        providerTurnAttemptIds: run.activeAttemptId === null ? [] : [run.activeAttemptId],
      })
      .pipe(Effect.mapError(toBoardError(`Could not read reply for @${seat.id}`)));
    const text = extractTurnText(records, run.id);
    if (text === undefined) {
      return yield* new BoardError({
        message: `Seat @${seat.id} completed without a reply.`,
      });
    }
    const tokens = extractTurnTokens(records.providerTurns, run.activeAttemptId);
    return {
      text,
      threadId,
      ...(tokens === undefined ? {} : { tokens }),
    } as const;
  });

  const run: BoardTurn["Service"]["run"] = Effect.fn("BoardTurn.run")(function* (input) {
    const { board, seat, prompt, onThread } = input;
    const projectId = board.config.projectId;
    const permissions = yield* resolveSeatPermissions(projectId, seat);

    let activeTurn: { readonly threadId: ThreadId; readonly runId: RunId } | undefined;
    let runSettled = false;

    const cancelActiveRun = Effect.fn("BoardTurn.cancelActiveRun")(function* () {
      if (activeTurn === undefined || runSettled) return;
      const { threadId, runId } = activeTurn;
      const commandId = CommandId.make(`agent-board:interrupt:${runId}:${yield* randomUuidV4}`);
      yield* threads
        .interruptThread({
          projectId,
          threadId,
          runId,
          followRestart: true,
          commandId,
          reason: "Agent board turn cancelled",
        })
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not cancel agent board run on interrupt", {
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
            projectId,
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

  return BoardTurn.of({ run });
});

export const layer = Layer.effect(BoardTurn, make);
