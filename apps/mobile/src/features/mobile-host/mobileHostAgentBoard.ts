import {
  BoardError,
  type BoardAction,
  type BoardConfig,
  type BoardSeat,
  type BoardSnapshot,
  type BoardState,
} from "@t3tools/contracts/agentBoard";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  applyBoardAction,
  boardPrompt,
  finishBoardTurn,
  prepareBoardTurn,
  replaceBoard,
} from "@t3tools/shared/agentBoard";
import * as Exit from "effect/Exit";

import {
  MOBILE_HOST_PROVIDER_META,
  parseMobileHostProviderInstanceId,
  type MobileHostPlatform,
  type MobileHostProviderId,
} from "./types";

const MAX_TIMEOUT_MS = 2_147_483_647;
const REBOOT_PAUSE_REASON = "Mobile host restarted. Check the last thread before resuming.";

export function sameBoardModelSelection(
  left: ModelSelection | undefined,
  right: ModelSelection,
): boolean {
  const leftOptions = left?.options ?? [];
  const rightOptions = right.options ?? [];
  return (
    left?.instanceId === right.instanceId &&
    left.model === right.model &&
    leftOptions.length === rightOptions.length &&
    leftOptions.every((opt) =>
      rightOptions.some((candidate) => candidate.id === opt.id && candidate.value === opt.value),
    )
  );
}

export function normalizeMobileHostBoardConfig(config: BoardConfig): BoardConfig {
  if (!config.seats.some((seat) => seat.writer)) {
    return config;
  }
  return {
    ...config,
    seats: config.seats.map((seat) => (seat.writer ? { ...seat, writer: false } : seat)),
  };
}

function sanitizeNonRunningBoard(board: BoardState): BoardState {
  if (
    board.active === null &&
    board.activeEstimate === undefined &&
    board.activeSeenPosts === undefined
  ) {
    return board;
  }
  const { activeEstimate: _estimate, activeSeenPosts: _seenPosts, ...rest } = board;
  return {
    ...rest,
    active: null,
    queue: board.active
      ? [board.active, ...board.queue.filter((handle) => handle !== board.active)]
      : board.queue,
  };
}

export function recoverPersistedAgentBoards(
  snapshot: BoardSnapshot,
  now: number,
): { readonly snapshot: BoardSnapshot; readonly changed: boolean } {
  let changed = false;
  const boards = snapshot.boards.map((rawBoard) => {
    const normalizedConfig = normalizeMobileHostBoardConfig(rawBoard.config);
    let board =
      normalizedConfig === rawBoard.config ? rawBoard : { ...rawBoard, config: normalizedConfig };
    if (board !== rawBoard) {
      changed = true;
    }

    if (board.status === "running") {
      const paused = applyBoardAction({ boards: [board] }, { type: "pause", id: board.id }, now)
        .boards[0]!;
      changed = true;
      return {
        ...paused,
        reason: paused.reason.length > 0 ? paused.reason : REBOOT_PAUSE_REASON,
      };
    }

    const sanitized = sanitizeNonRunningBoard(board);
    if (sanitized !== board) {
      changed = true;
    }
    return sanitized;
  });

  return {
    snapshot: changed ? { boards } : snapshot,
    changed,
  };
}

export function buildMobileHostBoardSystemPrompt(input: {
  readonly deviceName: string;
  readonly platform: MobileHostPlatform;
  readonly seat: BoardSeat;
  readonly customInstructions?: string | undefined;
  readonly isTemporaryChat: boolean;
}): string {
  const platformLabel = input.platform === "ios" ? "iOS" : "Android";
  const lines: Array<string> = [
    `You are @${input.seat.id}, an AI participant in a phone-only discussion board running on "${input.deviceName}" (${platformLabel}) inside GlassCode.`,
    `Assigned role and perspective: ${input.seat.role}`,
    "This on-device discussion board runs strictly without tools, workspace file edits, or device automation. Respond directly with clear, substantive analysis in the user's language.",
  ];

  if (!input.isTemporaryChat) {
    const trimmedInstructions = input.customInstructions?.trim();
    if (trimmedInstructions && trimmedInstructions.length > 0) {
      lines.push("", "User custom instructions:", trimmedInstructions);
    }
  }

  return lines.join("\n");
}

export interface PreparedBoardSeatThread {
  readonly threadId: ThreadId;
  readonly reusedExistingThread: boolean;
  readonly waitForPriorTurn?: Promise<void> | undefined;
}

export interface ExecuteBoardSeatTurnInput {
  readonly boardId: string;
  readonly threadId: ThreadId;
  readonly seat: BoardSeat;
  readonly prompt: string;
  readonly abortController: AbortController;
  readonly onCheckDeadline: () => boolean;
}

export interface ExecuteBoardSeatTurnResult {
  readonly text: string;
  readonly tokens?: number | undefined;
}

export interface MobileHostBoardStoreBinding {
  readonly getAgentBoardSnapshot: () => BoardSnapshot;
  readonly setAgentBoardSnapshot: (snapshot: BoardSnapshot) => BoardSnapshot;
  readonly save: () => Promise<void>;
}

export interface MobileHostBoardRuntimeOptions {
  readonly store: MobileHostBoardStoreBinding;
  readonly now: () => number;
  readonly isProviderConfigured?: (providerId: MobileHostProviderId) => boolean;
  readonly prepareSeatThread: (input: {
    readonly board: BoardState;
    readonly seat: BoardSeat;
  }) => PreparedBoardSeatThread;
  readonly executeSeatTurn: (
    input: ExecuteBoardSeatTurnInput,
  ) => Promise<ExecuteBoardSeatTurnResult>;
  readonly abortThreadTurn: (threadId: ThreadId, reason: string) => void;
}

interface PreparedTurnStep {
  readonly seat: BoardSeat;
  readonly threadId: ThreadId;
  readonly prompt: string;
  readonly waitForPriorTurn?: Promise<void> | undefined;
}

interface ActiveBoardWorker {
  readonly boardId: string;
  abortController: AbortController | null;
  activeThreadId: ThreadId | null;
  deadlineTimer: ReturnType<typeof setTimeout> | null;
  abortedReason: "pause" | "stop" | "deadline" | "dispose" | null;
  completion: Promise<void>;
}

function stripSeatThreadIdsForFreshThread(board: BoardState, seatId: string): BoardState {
  if (!board.posts.some((post) => post.author === seatId && post.threadId !== undefined)) {
    return board;
  }
  return {
    ...board,
    posts: board.posts.map((post) => {
      if (post.author !== seatId || post.threadId === undefined) return post;
      const { threadId: _omitted, ...rest } = post;
      return rest;
    }),
  };
}

export class MobileHostBoardRuntime {
  readonly #store: MobileHostBoardStoreBinding;
  readonly #now: () => number;
  readonly #isProviderConfigured: (providerId: MobileHostProviderId) => boolean;
  readonly #prepareSeatThread: MobileHostBoardRuntimeOptions["prepareSeatThread"];
  readonly #executeSeatTurn: MobileHostBoardRuntimeOptions["executeSeatTurn"];
  readonly #abortThreadTurn: MobileHostBoardRuntimeOptions["abortThreadTurn"];
  readonly #workers = new Map<string, ActiveBoardWorker>();
  #commandQueue: Promise<unknown> = Promise.resolve();
  #disposed = false;

  constructor(options: MobileHostBoardRuntimeOptions) {
    this.#store = options.store;
    this.#now = options.now;
    this.#isProviderConfigured = options.isProviderConfigured ?? (() => true);
    this.#prepareSeatThread = options.prepareSeatThread;
    this.#executeSeatTurn = options.executeSeatTurn;
    this.#abortThreadTurn = options.abortThreadTurn;
  }

  hasActiveWorkers(): boolean {
    return this.#workers.size > 0;
  }

  async waitForBoard(boardId?: string): Promise<void> {
    for (;;) {
      const targets =
        boardId !== undefined
          ? [this.#workers.get(boardId)].filter(
              (worker): worker is ActiveBoardWorker => worker !== undefined,
            )
          : [...this.#workers.values()];
      if (targets.length === 0) return;
      await Promise.all(targets.map((worker) => worker.completion));
    }
  }

  dispose(): void {
    this.#disposed = true;
    for (const worker of this.#workers.values()) {
      worker.abortedReason = "dispose";
      this.#clearDeadlineTimer(worker);
      worker.abortController?.abort(new Error("Mobile host shut down."));
    }
    this.#workers.clear();
  }

  checkDeadlinesSync(): boolean {
    if (this.#disposed) return false;
    let changed = false;
    const boards = this.#store.getAgentBoardSnapshot().boards;
    for (const board of boards) {
      if (board.status === "running" && board.config.deadline > 0) {
        if (this.#checkBoardDeadlineSync(board.id)) {
          changed = true;
        }
      }
    }
    return changed;
  }

  command(rawAction: BoardAction): Promise<Exit.Exit<BoardSnapshot, BoardError>> {
    const run = this.#commandQueue.then(
      () => this.#executeCommand(rawAction),
      () => this.#executeCommand(rawAction),
    );
    this.#commandQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async #executeCommand(rawAction: BoardAction): Promise<Exit.Exit<BoardSnapshot, BoardError>> {
    const deadlineTripped = this.checkDeadlinesSync();

    if (rawAction.type === "list") {
      if (deadlineTripped) {
        const saveErr = await this.#saveStoreOrError();
        if (saveErr !== null) return Exit.fail(saveErr);
      }
      return Exit.succeed(this.#store.getAgentBoardSnapshot());
    }

    if (rawAction.type === "start" || rawAction.type === "configure") {
      for (const seat of rawAction.config.seats) {
        if (!seat.enabled) continue;
        const providerId = parseMobileHostProviderInstanceId(seat.modelSelection.instanceId);
        if (providerId === null) {
          return Exit.fail(
            new BoardError({
              message: "Choose an available on-device provider for every active seat.",
            }),
          );
        }
        if (!this.#isProviderConfigured(providerId)) {
          return Exit.fail(
            new BoardError({
              message: `${MOBILE_HOST_PROVIDER_META[providerId].displayName} is not configured. Connect a subscription or add an API key in This device settings.`,
            }),
          );
        }
      }
    }

    const action: BoardAction =
      rawAction.type === "start" || rawAction.type === "configure"
        ? { ...rawAction, config: normalizeMobileHostBoardConfig(rawAction.config) }
        : rawAction;

    const previousSnapshot = this.#store.getAgentBoardSnapshot();
    const wasRunning = previousSnapshot.boards.some(
      (candidate) => candidate.id === action.id && candidate.status === "running",
    );

    let nextSnapshot: BoardSnapshot;
    try {
      nextSnapshot = applyBoardAction(previousSnapshot, action, this.#now());
    } catch (error) {
      return Exit.fail(
        new BoardError({
          message: error instanceof Error ? error.message : "Invalid board action.",
        }),
      );
    }

    this.#store.setAgentBoardSnapshot(nextSnapshot);
    const saveErr = await this.#saveStoreOrError();
    if (saveErr !== null) {
      this.#store.setAgentBoardSnapshot(previousSnapshot);
      return Exit.fail(saveErr);
    }

    const updatedBoard = nextSnapshot.boards.find((candidate) => candidate.id === action.id);
    const existingWorker = this.#workers.get(action.id);
    const starting = updatedBoard?.status === "running" && !wasRunning;

    if (existingWorker && (!updatedBoard || updatedBoard.status !== "running" || starting)) {
      this.#abortWorker(action.id, action.type === "stop" ? "stop" : "pause");
      await existingWorker.completion.catch(() => undefined);
    }
    if (
      updatedBoard &&
      updatedBoard.status === "running" &&
      updatedBoard.active === null &&
      !this.#workers.has(action.id)
    ) {
      this.#startWorker(action.id);
      const startSaveErr = await this.#saveStoreOrError();
      if (startSaveErr !== null) {
        return Exit.fail(startSaveErr);
      }
    }

    return Exit.succeed(this.#store.getAgentBoardSnapshot());
  }

  #clearDeadlineTimer(worker: ActiveBoardWorker): void {
    if (worker.deadlineTimer !== null) {
      clearTimeout(worker.deadlineTimer);
      worker.deadlineTimer = null;
    }
  }

  #scheduleDeadlineTimer(worker: ActiveBoardWorker): void {
    this.#clearDeadlineTimer(worker);
    if (this.#disposed || worker.abortedReason !== null) return;
    const current = this.#store
      .getAgentBoardSnapshot()
      .boards.find((board) => board.id === worker.boardId);
    const deadline = current?.config.deadline ?? 0;
    if (!current || current.status !== "running" || deadline <= 0) return;

    const remainingMs = deadline - this.#now();
    if (remainingMs <= 0) {
      this.#checkBoardDeadlineSync(worker.boardId);
      return;
    }

    worker.deadlineTimer = setTimeout(
      () => {
        worker.deadlineTimer = null;
        this.#scheduleDeadlineTimer(worker);
      },
      Math.min(remainingMs, MAX_TIMEOUT_MS),
    );
  }

  #checkBoardDeadlineSync(boardId: string): boolean {
    if (this.#disposed) return false;
    const snapshot = this.#store.getAgentBoardSnapshot();
    const current = snapshot.boards.find((board) => board.id === boardId);
    if (!current || current.status !== "running") return false;
    const deadline = current.config.deadline;
    const now = this.#now();
    if (deadline <= 0 || now < deadline) return false;

    const paused = applyBoardAction({ boards: [current] }, { type: "pause", id: boardId }, now)
      .boards[0]!;
    const halted: BoardState = {
      ...paused,
      reason: "Deadline reached",
      updatedAt: now,
    };
    this.#store.setAgentBoardSnapshot(replaceBoard(snapshot, halted));

    const worker = this.#workers.get(boardId);
    if (worker) {
      worker.abortedReason = "deadline";
      this.#clearDeadlineTimer(worker);
      const activeThreadId = worker.activeThreadId;
      worker.abortController?.abort(new Error("Deadline reached"));
      if (activeThreadId !== null) {
        this.#abortThreadTurn(activeThreadId, "Deadline reached");
      }
    }

    void this.#saveStoreBestEffort();
    return true;
  }

  #abortWorker(boardId: string, reason: "pause" | "stop"): void {
    const worker = this.#workers.get(boardId);
    if (!worker) return;
    worker.abortedReason = reason;
    this.#clearDeadlineTimer(worker);
    const abortMessage = reason === "stop" ? "Board stopped" : "Board paused";
    const activeThreadId = worker.activeThreadId;
    worker.abortController?.abort(new Error(abortMessage));
    if (activeThreadId !== null) {
      this.#abortThreadTurn(activeThreadId, abortMessage);
    }
  }

  #prepareNextTurnSync(boardId: string): PreparedTurnStep | null {
    if (this.#disposed) return null;
    const snapshot = this.#store.getAgentBoardSnapshot();
    const current = snapshot.boards.find((board) => board.id === boardId);
    if (!current || current.status !== "running" || current.active !== null) {
      return null;
    }

    const prepared = prepareBoardTurn(snapshot, boardId, this.#now());
    if (prepared.status !== "running" || prepared.active === null) {
      if (prepared !== current) {
        this.#store.setAgentBoardSnapshot(replaceBoard(snapshot, prepared));
      }
      return null;
    }

    const seat = prepared.config.seats.find((candidate) => candidate.id === prepared.active);
    if (!seat) {
      return null;
    }

    const { threadId, reusedExistingThread, waitForPriorTurn } = this.#prepareSeatThread({
      board: prepared,
      seat,
    });
    const boardForPrompt = reusedExistingThread
      ? prepared
      : stripSeatThreadIdsForFreshThread(prepared, seat.id);
    const prompt = boardPrompt(boardForPrompt, seat);
    const activeBoard: BoardState = {
      ...prepared,
      activeThreadId: threadId,
      activeThreadSeat: seat.id,
    };
    this.#store.setAgentBoardSnapshot(replaceBoard(snapshot, activeBoard));

    return {
      seat,
      threadId,
      prompt,
      ...(waitForPriorTurn !== undefined ? { waitForPriorTurn } : {}),
    };
  }

  #startWorker(boardId: string): void {
    if (this.#disposed || this.#workers.has(boardId)) return;
    const initialStep = this.#prepareNextTurnSync(boardId);
    if (initialStep === null) {
      return;
    }

    const worker: ActiveBoardWorker = {
      boardId,
      abortController: new AbortController(),
      activeThreadId: initialStep.threadId,
      deadlineTimer: null,
      abortedReason: null,
      completion: Promise.resolve(),
    };
    this.#workers.set(boardId, worker);
    this.#scheduleDeadlineTimer(worker);

    worker.completion = this.#runWorkerLoop(worker, initialStep).finally(() => {
      this.#clearDeadlineTimer(worker);
      if (this.#workers.get(boardId) === worker) {
        this.#workers.delete(boardId);
      }
      if (!this.#disposed && worker.abortedReason === null) {
        const latest = this.#store
          .getAgentBoardSnapshot()
          .boards.find((board) => board.id === boardId);
        if (
          latest &&
          latest.status === "running" &&
          latest.active === null &&
          !this.#workers.has(boardId)
        ) {
          this.#startWorker(boardId);
          void this.#saveStoreBestEffort();
        }
      }
    });
  }

  async #runWorkerLoop(worker: ActiveBoardWorker, initialStep: PreparedTurnStep): Promise<void> {
    let step: PreparedTurnStep | null = initialStep;

    while (step !== null && !this.#disposed && worker.abortedReason === null) {
      const { seat, threadId, prompt, waitForPriorTurn } = step;
      const turnAbort = worker.abortController!;
      const turnStartedAt = this.#now();

      try {
        if (waitForPriorTurn) {
          await waitForPriorTurn.catch(() => undefined);
        }
        if (this.#disposed || worker.abortedReason !== null || turnAbort.signal.aborted) {
          if (!this.#disposed && worker.abortedReason === null && turnAbort.signal.aborted) {
            this.#pauseInterruptedBoardSync(worker.boardId, seat.id);
            await this.#saveStoreBestEffort();
          }
          break;
        }
        if (this.#checkBoardDeadlineSync(worker.boardId)) {
          break;
        }

        const outcome = await this.#executeSeatTurn({
          boardId: worker.boardId,
          threadId,
          seat,
          prompt,
          abortController: turnAbort,
          onCheckDeadline: () => this.#checkBoardDeadlineSync(worker.boardId),
        });

        this.#clearDeadlineTimer(worker);
        if (this.#disposed || worker.abortedReason !== null) {
          break;
        }
        if (turnAbort.signal.aborted) {
          this.#pauseInterruptedBoardSync(worker.boardId, seat.id);
          await this.#saveStoreBestEffort();
          break;
        }

        const latestSnapshot = this.#store.getAgentBoardSnapshot();
        const latestBoard = latestSnapshot.boards.find((board) => board.id === worker.boardId);
        if (!latestBoard || latestBoard.status !== "running" || latestBoard.active !== seat.id) {
          break;
        }

        const finishNow = this.#now();
        const durationMs = Math.max(0, Math.round(finishNow - turnStartedAt));
        const afterFinish = finishBoardTurn(
          latestBoard,
          {
            text: outcome.text,
            ...(outcome.tokens !== undefined && outcome.tokens > 0
              ? { tokens: outcome.tokens }
              : {}),
            threadId,
            durationMs,
          },
          finishNow,
        );
        this.#store.setAgentBoardSnapshot(replaceBoard(latestSnapshot, afterFinish));

        if (afterFinish.status !== "running" || afterFinish.active !== null) {
          await this.#saveStoreBestEffort();
          break;
        }

        const nextStep = this.#prepareNextTurnSync(worker.boardId);
        if (nextStep === null) {
          await this.#saveStoreBestEffort();
          break;
        }

        worker.abortController = new AbortController();
        worker.activeThreadId = nextStep.threadId;
        this.#scheduleDeadlineTimer(worker);
        await this.#saveStoreBestEffort();
        step = nextStep;
      } catch (error) {
        this.#clearDeadlineTimer(worker);
        if (this.#disposed || worker.abortedReason !== null) {
          break;
        }
        if (turnAbort.signal.aborted) {
          this.#pauseInterruptedBoardSync(worker.boardId, seat.id);
          await this.#saveStoreBestEffort();
          break;
        }
        this.#failRunningBoardSync(worker.boardId, seat.id, error);
        await this.#saveStoreBestEffort();
        break;
      }
    }
  }

  #pauseInterruptedBoardSync(boardId: string, expectedSeatId: string): void {
    const snapshot = this.#store.getAgentBoardSnapshot();
    const current = snapshot.boards.find((board) => board.id === boardId);
    if (!current || current.status !== "running" || current.active !== expectedSeatId) {
      return;
    }
    const paused = applyBoardAction(
      { boards: [current] },
      { type: "pause", id: boardId },
      this.#now(),
    ).boards[0]!;
    this.#store.setAgentBoardSnapshot(replaceBoard(snapshot, paused));
  }

  #failRunningBoardSync(boardId: string, expectedSeatId: string, error: unknown): void {
    const snapshot = this.#store.getAgentBoardSnapshot();
    const current = snapshot.boards.find((board) => board.id === boardId);
    if (!current || current.status !== "running" || current.active !== expectedSeatId) {
      return;
    }
    const now = this.#now();
    const paused = applyBoardAction({ boards: [current] }, { type: "pause", id: boardId }, now)
      .boards[0]!;
    const message =
      error instanceof Error && error.message.trim().length > 0
        ? error.message.trim().slice(0, 1000)
        : "Failed to run this seat.";
    this.#store.setAgentBoardSnapshot(
      replaceBoard(snapshot, {
        ...paused,
        status: "failed",
        reason: Schema.isBoardError(error) ? error.message : message,
        updatedAt: now,
      }),
    );
  }

  async #saveStoreOrError(): Promise<BoardError | null> {
    try {
      await this.#store.save();
      return null;
    } catch {
      return new BoardError({ message: "Cannot read or save agent boards." });
    }
  }

  async #saveStoreBestEffort(): Promise<void> {
    await this.#store.save().catch(() => undefined);
  }
}

const Schema = {
  isBoardError: (error: unknown): error is BoardError =>
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    (error as { readonly _tag?: unknown })._tag === "BoardError" &&
    typeof (error as { readonly message?: unknown }).message === "string",
};
