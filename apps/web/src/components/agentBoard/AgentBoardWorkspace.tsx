import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useAtomValue } from "@effect/atom-react";
import { useAgentBoard } from "@t3tools/client-runtime/agentBoard";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { BoardAction, BoardSeat, BoardState } from "@t3tools/contracts/agentBoard";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  AlertCircleIcon,
  ClockIcon,
  MessageSquareIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  SaveIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects, useServerConfigs } from "../../state/entities";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { textDirection } from "../../textDirection";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useUsageLimitEstimates } from "../usage/useUsageLimitEstimates";
import { AgentBoardPlannerPanel } from "./AgentBoardPlannerPanel";
import { AgentBoardSeatEditor } from "./AgentBoardSeatEditor";
import { AgentBoardThreadPanel } from "./AgentBoardThreadPanel";
import {
  applyBoardPresetToDraft,
  boardConfigToDraft,
  buildBoardConfigFromDraft,
  buildInitialBoardDraft,
  computePoolForecasts,
  computeSeatTrackRecord,
  countAgentTurns,
  extractProviderResetOptions,
  nextAvailableHandle,
  pickDefaultModelSelection,
  resolveDeadlineTimestamp,
  resolveSeatPool,
  validateBoardDraft,
  type BoardDraft,
  type BoardValidationError,
  type SeatBudgetOverride,
} from "./agentBoard.logic";

type WorkspaceTab = "thread" | "team" | "planner";

interface EditDraftRecord {
  readonly boardId: string;
  readonly updatedAt: number;
  readonly draft: BoardDraft;
  readonly dirty: boolean;
}

function boardStatusBadgeVariant(
  status: BoardState["status"],
): "info" | "warning" | "secondary" | "success" | "error" {
  switch (status) {
    case "running":
      return "info";
    case "paused":
      return "warning";
    case "done":
      return "success";
    case "failed":
      return "error";
    case "stopped":
      return "secondary";
  }
}

export function AgentBoardWorkspace({
  initialEnvironmentId,
  initialProjectId,
  onClose,
}: {
  readonly initialEnvironmentId: EnvironmentId | null;
  readonly initialProjectId: ProjectId | null;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();

  const connectedEnvironments = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    initialEnvironmentId,
  );
  const resolvedEnvironment =
    connectedEnvironments.find((entry) => entry.environmentId === selectedEnvironmentId) ??
    connectedEnvironments.find((entry) => entry.environmentId === primaryEnvironmentId) ??
    connectedEnvironments[0] ??
    null;

  const environmentProjects = resolvedEnvironment
    ? projects.filter(
        (project) =>
          project.environmentId === resolvedEnvironment.environmentId &&
          project.archivedAt === undefined,
      )
    : [];
  const [selectedProjectId, setSelectedProjectId] = useState<ProjectId | null>(initialProjectId);
  const resolvedProject =
    environmentProjects.find((project) => project.id === selectedProjectId) ??
    environmentProjects[0] ??
    null;

  if (!resolvedEnvironment) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-border/70 px-4 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <UsersIcon className="size-4 text-primary" />
            <h1 className="text-sm font-semibold text-foreground">
              <T>Agent Board</T>
            </h1>
          </div>
          <Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={onClose}>
            <XIcon />
          </Button>
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center">
          <p className="max-w-sm text-sm text-muted-foreground">
            <T>Connect to an environment to start or manage Agent Boards.</T>
          </p>
        </div>
      </div>
    );
  }

  return (
    <AgentBoardEnvironmentSession
      key={resolvedEnvironment.environmentId}
      environmentId={resolvedEnvironment.environmentId}
      environmentLabel={resolvedEnvironment.label}
      connectedEnvironments={connectedEnvironments}
      projects={environmentProjects}
      selectedProject={resolvedProject}
      onSelectEnvironment={(environmentId) => {
        setSelectedEnvironmentId(environmentId);
        setSelectedProjectId(null);
      }}
      onSelectProject={(projectId) => setSelectedProjectId(projectId)}
      onClose={onClose}
    />
  );
}

function AgentBoardEnvironmentSession({
  environmentId,
  environmentLabel,
  connectedEnvironments,
  projects,
  selectedProject,
  onSelectEnvironment,
  onSelectProject,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly connectedEnvironments: ReturnType<typeof useEnvironments>["environments"];
  readonly projects: ReturnType<typeof useProjects>;
  readonly selectedProject: ReturnType<typeof useProjects>[number] | null;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
  readonly onSelectProject: (projectId: ProjectId) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const nowMinuteIso = useNowMinute();
  const nowMs = Date.parse(nowMinuteIso);
  const { boards, send, pending, error, canManage } = useAgentBoard(environmentId);
  const unifiedSettings = useEnvironmentSettings(environmentId);
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const serverConfigs = useServerConfigs();
  const presentationsWithProviders = useAtomValue(
    environmentPresentations.presentationsWithProvidersAtom,
  );

  const serverConfig = serverConfigs.get(environmentId);
  const serverSettings = serverConfig?.settings ?? DEFAULT_SERVER_SETTINGS;
  const providers = providersByEnvironment.get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(
    providers,
    serverSettings,
    selectedProject?.id ?? null,
  );

  const envPresentation = presentationsWithProviders.get(environmentId);
  const selectedEnvironmentIds = new Set<EnvironmentId>([environmentId]);
  const singleEnvPresentations = envPresentation
    ? new Map([[environmentId, envPresentation]])
    : new Map();
  const limitPools = collectLimitPools(collectLimitAccounts(singleEnvPresentations), nowMs);
  const { poolWindowEstimates, accountWindowEstimates } = useUsageLimitEstimates({
    pools: limitPools,
    selectedEnvironmentIds,
    now: nowMs,
    active: true,
  });

  const projectBoards: readonly BoardState[] = selectedProject
    ? boards
        .filter((board: BoardState) => board.config.projectId === selectedProject.id)
        .toSorted((left: BoardState, right: BoardState) => right.updatedAt - left.updatedAt)
    : [];

  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("thread");
  const [highlightedSeatId, setHighlightedSeatId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const defaultRoles: readonly [string, string, string] = [
    gt`Implement the requested changes, run targeted tests, and report files and evidence.`,
    gt`Review architecture, contracts, edge cases, and maintainability without editing files.`,
    gt`Verify edge cases, user experience, and regression coverage independently.`,
  ];

  const [createDraftRecord, setCreateDraftRecord] = useState<{
    readonly projectId: ProjectId;
    readonly draft: BoardDraft;
  } | null>(null);
  const [editDraftRecord, setEditDraftRecord] = useState<EditDraftRecord | null>(null);

  const selectedBoard = creatingNew
    ? null
    : (projectBoards.find((board) => board.id === selectedBoardId) ?? projectBoards[0] ?? null);
  const isCreateMode = selectedProject !== null && (creatingNew || selectedBoard === null);

  const selectedBoardLivePools = selectedBoard
    ? new Map(
        selectedBoard.config.seats.map(
          (seat) =>
            [
              seat.id,
              resolveSeatPool({
                seat,
                entries,
                pools: limitPools,
                poolWindowEstimates,
                accountWindowEstimates,
                nowMs,
              }),
            ] as const,
        ),
      )
    : undefined;

  const activeDraft: BoardDraft | null = selectedProject
    ? isCreateMode
      ? createDraftRecord?.projectId === selectedProject.id
        ? createDraftRecord.draft.seats.some((s) => !s.modelSelection.instanceId) &&
          entries.length > 0
          ? {
              ...createDraftRecord.draft,
              seats: createDraftRecord.draft.seats.map((seat) =>
                seat.modelSelection.instanceId
                  ? seat
                  : {
                      ...seat,
                      modelSelection:
                        resolveProjectSettings(serverSettings, selectedProject.id).settings
                          .defaultModelSelection ??
                        pickDefaultModelSelection(entries) ??
                        seat.modelSelection,
                    },
              ),
            }
          : createDraftRecord.draft
        : buildInitialBoardDraft({
            projectId: selectedProject.id,
            preferredModel: resolveProjectSettings(serverSettings, selectedProject.id).settings
              .defaultModelSelection,
            entries,
            defaultRoles,
          })
      : selectedBoard
        ? editDraftRecord && editDraftRecord.boardId === selectedBoard.id && editDraftRecord.dirty
          ? editDraftRecord.draft
          : boardConfigToDraft(selectedBoard.config, nowMs, selectedBoardLivePools)
        : null
    : null;

  const isEditDirty =
    !isCreateMode &&
    selectedBoard !== null &&
    editDraftRecord !== null &&
    editDraftRecord.boardId === selectedBoard.id &&
    editDraftRecord.dirty;

  const resetOptions = extractProviderResetOptions(limitPools, nowMs);
  const seatPools = new Map(
    (activeDraft?.seats ?? []).map(
      (seat) =>
        [
          seat.id,
          resolveSeatPool({
            seat,
            entries,
            pools: limitPools,
            poolWindowEstimates,
            accountWindowEstimates,
            nowMs,
          }),
        ] as const,
    ),
  );
  const trackRecords = new Map(
    (activeDraft?.seats ?? []).map(
      (seat) =>
        [
          seat.id,
          selectedProject
            ? computeSeatTrackRecord(boards, selectedProject.id, seat)
            : { hits: 0, ratings: 0, turns: 0, avgTokens: null, avgDurationMs: null, rate: null },
        ] as const,
    ),
  );
  const resolvedDeadlineMs = activeDraft
    ? resolveDeadlineTimestamp({ draft: activeDraft, resetOptions, nowMs })
    : 0;
  const forecasts = activeDraft
    ? computePoolForecasts({
        draft: activeDraft,
        activeBoard: isCreateMode ? null : selectedBoard,
        allBoards: boards,
        seatPools,
        trackRecords,
      })
    : [];
  const validationErrors = activeDraft
    ? validateBoardDraft({ draft: activeDraft, resolvedDeadlineMs, nowMs })
    : [];

  const formatValidationError = (issue: BoardValidationError): string => {
    switch (issue.code) {
      case "goal_empty":
        return gt`Enter a goal for this board.`;
      case "seat_count":
        return gt`Configure between 2 and 8 seats.`;
      case "handle_invalid":
        return gt`Seat handles must use 1–40 letters, numbers, dashes, or underscores.`;
      case "handle_reserved":
        return gt`Seat handle cannot be @user.`;
      case "handle_duplicate":
        return gt`Each seat handle must be unique.`;
      case "role_empty":
        return gt`Every seat needs role instructions.`;
      case "model_missing":
        return gt`Select a provider and model for every seat.`;
      case "enabled_minimum":
        return gt`Keep at least two seats enabled.`;
      case "writer_multiple":
        return gt`At most one seat can be marked Writer.`;
      case "turns_range":
        return gt`Max turns must be between 2 and 100.`;
      case "reserve_range":
        return gt`Reserve headroom must be between 0% and 90%.`;
      case "deadline_past":
        return gt`Choose a deadline in the future.`;
    }
  };

  const updateDraft = (updater: (current: BoardDraft) => BoardDraft) => {
    if (!selectedProject || !activeDraft) return;
    const next = updater(activeDraft);
    if (isCreateMode) {
      setCreateDraftRecord({ projectId: selectedProject.id, draft: next });
    } else if (selectedBoard) {
      setEditDraftRecord({
        boardId: selectedBoard.id,
        updatedAt: selectedBoard.updatedAt,
        draft: next,
        dirty: true,
      });
    }
  };

  const updateSeat = (index: number, patch: Partial<BoardSeat>) => {
    updateDraft((current) => {
      const previous = current.seats[index];
      if (!previous) return current;
      const updatedSeat: BoardSeat = { ...previous, ...patch };
      const nextSeats = current.seats.map((seat, seatIndex) =>
        seatIndex === index ? updatedSeat : seat,
      );
      if (
        patch.modelSelection &&
        (previous.modelSelection.instanceId !== patch.modelSelection.instanceId ||
          previous.modelSelection.model !== patch.modelSelection.model)
      ) {
        const overrides = { ...current.budgetOverrides };
        delete overrides[previous.id];
        return { ...current, seats: nextSeats, budgetOverrides: overrides };
      }
      if (patch.id !== undefined && patch.id !== previous.id) {
        const nextOverrides: Record<string, SeatBudgetOverride> = { ...current.budgetOverrides };
        const moved = nextOverrides[previous.id];
        if (moved) {
          delete nextOverrides[previous.id];
          nextOverrides[patch.id] = moved;
        }
        return { ...current, seats: nextSeats, budgetOverrides: nextOverrides };
      }
      return { ...current, seats: nextSeats };
    });
  };

  const toggleWriter = (index: number, writer: boolean) => {
    updateDraft((current) => ({
      ...current,
      seats: current.seats.map((seat, seatIndex) => ({
        ...seat,
        writer: seatIndex === index ? writer : writer ? false : seat.writer,
      })),
    }));
  };

  const addSeat = () => {
    updateDraft((current) => {
      if (current.seats.length >= 8) return current;
      const fallbackModel = current.seats[0]?.modelSelection ??
        pickDefaultModelSelection(entries) ?? {
          instanceId: "" as BoardSeat["modelSelection"]["instanceId"],
          model: "",
        };
      const newSeat: BoardSeat = {
        id: nextAvailableHandle(current.seats),
        role: gt`Review changes independently and report findings with evidence.`,
        modelSelection: fallbackModel,
        writer: false,
        enabled: true,
      };
      return {
        ...current,
        seats: [...current.seats, newSeat],
        seatKeys: [...current.seatKeys, `seat:${randomUUID()}`],
      };
    });
  };

  const removeSeat = (index: number) => {
    updateDraft((current) => {
      if (current.seats.length <= 2) return current;
      const removed = current.seats[index];
      const nextSeats = current.seats.filter((_, seatIndex) => seatIndex !== index);
      const nextSeatKeys = current.seatKeys.filter((_, seatIndex) => seatIndex !== index);
      const nextOverrides: Record<string, SeatBudgetOverride> = { ...current.budgetOverrides };
      if (removed) delete nextOverrides[removed.id];
      return {
        ...current,
        seats: nextSeats,
        seatKeys: nextSeatKeys,
        budgetOverrides: nextOverrides,
      };
    });
  };

  const updateBudgetOverride = (seatId: string, patch: Partial<SeatBudgetOverride>) => {
    updateDraft((current) => {
      const existing = current.budgetOverrides[seatId] ?? {
        remainingTokens: null,
        estimate: null,
      };
      const merged: SeatBudgetOverride = { ...existing, ...patch };
      const nextOverrides: Record<string, SeatBudgetOverride> = { ...current.budgetOverrides };
      if (merged.remainingTokens === null && merged.estimate === null) {
        delete nextOverrides[seatId];
      } else {
        nextOverrides[seatId] = merged;
      }
      return { ...current, budgetOverrides: nextOverrides };
    });
  };

  const dispatchAction = async (action: BoardAction, errorTitle: string): Promise<boolean> => {
    setActionError(null);
    const settled = await settlePromise(() => send(action));
    if (settled._tag === "Failure") {
      const failure = Cause.squash(settled.cause);
      const description =
        failure instanceof Error
          ? (thrownErrorMessage(failure, messages) ?? failure.message)
          : String(failure);
      setActionError(description);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: errorTitle,
          description,
        }),
      );
      return false;
    }
    return true;
  };

  const handleStartBoard = async () => {
    if (!activeDraft || !canManage || validationErrors.length > 0) return;
    const id = randomUUID();
    const config = buildBoardConfigFromDraft({
      draft: activeDraft,
      resolvedDeadlineMs,
      seatPools,
      trackRecords,
    });
    const ok = await dispatchAction({ type: "start", id, config }, gt`Could not start board`);
    if (ok) {
      setCreatingNew(false);
      setCreateDraftRecord(null);
      setSelectedBoardId(id);
      setActiveTab("thread");
    }
  };

  const handleSaveConfigure = async () => {
    if (!selectedBoard || !activeDraft || !canManage || validationErrors.length > 0) return;
    const config = buildBoardConfigFromDraft({
      draft: activeDraft,
      resolvedDeadlineMs,
      seatPools,
      trackRecords,
    });
    const ok = await dispatchAction(
      { type: "configure", id: selectedBoard.id, config },
      gt`Could not update board`,
    );
    if (ok) {
      setEditDraftRecord(null);
    }
  };

  const handleOpenThread = (threadId: ThreadId) => {
    onClose();
    void navigate({
      to: "/$environmentId/$threadId",
      params: { environmentId, threadId },
    });
  };

  const boardEditLocked =
    !isCreateMode &&
    selectedBoard !== null &&
    (!canManage || selectedBoard.status === "running" || selectedBoard.status === "stopped");

  const statusTextFor = (status: BoardState["status"]) => {
    switch (status) {
      case "running":
        return gt`Running`;
      case "paused":
        return gt`Paused`;
      case "stopped":
        return gt`Stopped`;
      case "done":
        return gt`Done`;
      case "failed":
        return gt`Failed`;
    }
  };

  const effectiveTab: WorkspaceTab = isCreateMode
    ? activeTab === "team"
      ? "team"
      : "planner"
    : activeTab;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <UsersIcon className="size-4 shrink-0 text-primary" />
            <h1 className="text-sm font-semibold text-foreground">
              <T>Agent Board</T>
            </h1>
          </div>

          {connectedEnvironments.length > 1 ? (
            <div className="w-40">
              <Select
                value={environmentId}
                onValueChange={(value) => {
                  if (value) onSelectEnvironment(value as EnvironmentId);
                }}
              >
                <SelectTrigger size="compact" aria-label={gt`Environment`}>
                  <SelectValue>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <EnvironmentMachineIcon
                        kind={resolveEnvironmentMachineKind(serverConfig ?? null)}
                        className="size-3.5 shrink-0"
                      />
                      <span className="truncate" dir={textDirection(environmentLabel)}>
                        {environmentLabel}
                      </span>
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {connectedEnvironments.map((entry) => (
                    <SelectItem
                      key={entry.environmentId}
                      value={entry.environmentId}
                      label={entry.label}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <EnvironmentMachineIcon
                          kind={resolveEnvironmentMachineKind(entry.serverConfig)}
                          className="size-3.5 shrink-0"
                        />
                        <span className="truncate" dir={textDirection(entry.label)}>
                          {entry.label}
                        </span>
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}

          {projects.length > 0 && selectedProject ? (
            <div className="w-48">
              <Select
                value={selectedProject.id}
                onValueChange={(value) => {
                  if (value) {
                    onSelectProject(value as ProjectId);
                    setSelectedBoardId(null);
                    setCreatingNew(false);
                    setEditDraftRecord(null);
                  }
                }}
              >
                <SelectTrigger size="compact" aria-label={gt`Project`}>
                  <SelectValue>
                    <span className="truncate" dir={textDirection(selectedProject.title)}>
                      {selectedProject.title}
                    </span>
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id} label={project.title}>
                      <span className="truncate" dir={textDirection(project.title)}>
                        {project.title}
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          {pending ? <Spinner className="size-3.5" /> : null}
          {selectedProject ? (
            <Button
              size="sm"
              variant={isCreateMode ? "secondary" : "outline"}
              disabled={!canManage}
              onClick={() => {
                setCreatingNew(true);
                setActiveTab("planner");
                setHighlightedSeatId(null);
              }}
            >
              <PlusIcon />
              <T>New board</T>
            </Button>
          ) : null}
          <Button size="icon-sm" variant="ghost" aria-label={gt`Close`} onClick={onClose}>
            <XIcon />
          </Button>
        </div>
      </header>

      {!selectedProject ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center">
          <p className="max-w-sm text-sm text-muted-foreground">
            <T>Add a project to this environment before creating an Agent Board.</T>
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
          <aside className="flex shrink-0 flex-col border-b border-border/70 bg-muted/20 lg:w-64 lg:border-r lg:border-b-0">
            <div className="flex items-center justify-between px-3 py-2.5">
              <span className="text-xs font-medium text-muted-foreground">
                <T>
                  Boards (<Var>{projectBoards.length}</Var>)
                </T>
              </span>
              {!canManage ? (
                <Badge variant="outline" size="sm">
                  <T>Read-only</T>
                </Badge>
              ) : null}
            </div>
            <ScrollArea className="max-h-36 lg:max-h-none lg:flex-1">
              <div className="flex gap-1.5 px-2 pb-2.5 lg:flex-col">
                {projectBoards.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">
                    <T>No boards on this project yet.</T>
                  </p>
                ) : (
                  projectBoards.map((board) => {
                    const isSelected = !isCreateMode && selectedBoard?.id === board.id;
                    const turns = countAgentTurns(board.posts);
                    return (
                      <button
                        key={board.id}
                        type="button"
                        onClick={() => {
                          setCreatingNew(false);
                          setSelectedBoardId(board.id);
                          setActiveTab("thread");
                          setHighlightedSeatId(null);
                        }}
                        className={
                          isSelected
                            ? "flex min-w-44 shrink-0 cursor-pointer flex-col gap-1 rounded-lg border border-primary/40 bg-card p-2.5 text-left shadow-xs lg:min-w-0"
                            : "flex min-w-44 shrink-0 cursor-pointer flex-col gap-1 rounded-lg border border-transparent p-2.5 text-left transition-colors hover:bg-accent/50 lg:min-w-0"
                        }
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge variant={boardStatusBadgeVariant(board.status)} size="sm">
                            {statusTextFor(board.status)}
                          </Badge>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {turns}/{board.config.maxTurns}
                          </span>
                        </div>
                        <p
                          className="line-clamp-2 text-xs font-medium text-foreground"
                          dir={textDirection(board.config.goal)}
                        >
                          {board.config.goal}
                        </p>
                        <span className="truncate text-xs text-muted-foreground">
                          {board.active
                            ? gt`Active: @${{ handle: board.active }}`
                            : gt`${{ count: board.config.seats.filter((seat) => seat.enabled).length }} seats`}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </ScrollArea>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 px-4 py-2 sm:px-5">
              <div className="flex flex-wrap items-center gap-1" role="tablist">
                {!isCreateMode ? (
                  <Button
                    role="tab"
                    aria-selected={effectiveTab === "thread"}
                    size="xs"
                    variant={effectiveTab === "thread" ? "secondary" : "ghost"}
                    onClick={() => setActiveTab("thread")}
                  >
                    <MessageSquareIcon />
                    <T>Thread</T>
                  </Button>
                ) : null}
                <Button
                  role="tab"
                  aria-selected={effectiveTab === "planner"}
                  size="xs"
                  variant={effectiveTab === "planner" ? "secondary" : "ghost"}
                  onClick={() => setActiveTab("planner")}
                >
                  <ClockIcon />
                  {isCreateMode ? (
                    <T>Goal, Auto-Assign &amp; Timer</T>
                  ) : (
                    <T>Auto-Assign &amp; Timer</T>
                  )}
                </Button>
                <Button
                  role="tab"
                  aria-selected={effectiveTab === "team"}
                  size="xs"
                  variant={effectiveTab === "team" ? "secondary" : "ghost"}
                  onClick={() => setActiveTab("team")}
                >
                  <SlidersHorizontalIcon />
                  <T>Team &amp; Models</T>
                </Button>
              </div>

              {isCreateMode ? (
                <Badge variant="outline" size="sm">
                  <T>New board</T>
                </Badge>
              ) : null}
            </div>

            <ScrollArea className="min-h-0 flex-1">
              <div className="mx-auto w-full max-w-4xl space-y-4 p-4 sm:p-5">
                {error || actionError ? (
                  <Alert variant="error">
                    <AlertCircleIcon />
                    <AlertTitle>
                      <T>Agent Board error</T>
                    </AlertTitle>
                    <AlertDescription>{actionError ?? error}</AlertDescription>
                  </Alert>
                ) : null}

                {!isCreateMode &&
                selectedBoard &&
                effectiveTab !== "thread" &&
                selectedBoard.status === "running" ? (
                  <Alert variant="info">
                    <PauseIcon />
                    <AlertTitle>
                      <T>Board is running</T>
                    </AlertTitle>
                    <AlertDescription>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          <T>Pause the board before editing seats, models, or deadline settings.</T>
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!canManage || pending}
                          onClick={() =>
                            void dispatchAction(
                              { type: "pause", id: selectedBoard.id },
                              gt`Could not pause board`,
                            )
                          }
                        >
                          <PauseIcon />
                          <T>Pause to edit</T>
                        </Button>
                      </div>
                    </AlertDescription>
                  </Alert>
                ) : null}

                {!isCreateMode && selectedBoard && effectiveTab === "thread" ? (
                  <AgentBoardThreadPanel
                    board={selectedBoard}
                    environmentLabel={environmentLabel}
                    projectName={selectedProject.title}
                    entries={entries}
                    nowMs={nowMs}
                    canManage={canManage}
                    pending={pending}
                    onPause={() =>
                      void dispatchAction(
                        { type: "pause", id: selectedBoard.id },
                        gt`Could not pause board`,
                      )
                    }
                    onResume={() =>
                      void dispatchAction(
                        { type: "resume", id: selectedBoard.id },
                        gt`Could not resume board`,
                      )
                    }
                    onStop={() =>
                      void dispatchAction(
                        { type: "stop", id: selectedBoard.id },
                        gt`Could not stop board`,
                      )
                    }
                    onPost={(text) =>
                      dispatchAction(
                        { type: "post", id: selectedBoard.id, text },
                        gt`Could not post interjection`,
                      )
                    }
                    onRate={(postId, rating) =>
                      void dispatchAction(
                        { type: "rate", id: selectedBoard.id, postId, rating },
                        gt`Could not save rating`,
                      )
                    }
                    onInspectSeat={(seatId) => {
                      setHighlightedSeatId(seatId);
                      setActiveTab("team");
                    }}
                    onOpenThread={handleOpenThread}
                    onOpenPlanner={() => {
                      if (
                        selectedBoard.config.deadline > 0 &&
                        selectedBoard.config.deadline <= nowMs &&
                        activeDraft
                      ) {
                        updateDraft((current) => ({
                          ...current,
                          fixedDeadlineMs: 0,
                          deadlineMode: "duration",
                        }));
                      }
                      setActiveTab("planner");
                    }}
                  />
                ) : null}

                {activeDraft && effectiveTab === "planner" ? (
                  <AgentBoardPlannerPanel
                    draft={activeDraft}
                    nowMs={nowMs}
                    readOnly={isCreateMode ? !canManage : boardEditLocked}
                    isNewBoard={isCreateMode}
                    resetOptions={resetOptions}
                    resolvedDeadlineMs={resolvedDeadlineMs}
                    forecasts={forecasts}
                    trackRecords={trackRecords}
                    onPatchDraft={(patch) => updateDraft((current) => ({ ...current, ...patch }))}
                    onApplyPreset={(presetId) =>
                      updateDraft((current) =>
                        applyBoardPresetToDraft({
                          draft: current,
                          presetId,
                          fallbackSelection:
                            current.seats[0]?.modelSelection ?? pickDefaultModelSelection(entries),
                          resetOptions,
                        }),
                      )
                    }
                  />
                ) : null}

                {activeDraft && effectiveTab === "team" ? (
                  <AgentBoardSeatEditor
                    environmentId={environmentId}
                    providers={providers}
                    settings={unifiedSettings}
                    entries={entries}
                    seats={activeDraft.seats}
                    seatKeys={activeDraft.seatKeys}
                    budgetOverrides={activeDraft.budgetOverrides}
                    seatPools={seatPools}
                    trackRecords={trackRecords}
                    highlightedSeatId={highlightedSeatId}
                    readOnly={isCreateMode ? !canManage : boardEditLocked}
                    onUpdateSeat={updateSeat}
                    onToggleWriter={toggleWriter}
                    onAddSeat={addSeat}
                    onRemoveSeat={removeSeat}
                    onUpdateBudgetOverride={updateBudgetOverride}
                  />
                ) : null}
              </div>
            </ScrollArea>

            {isCreateMode || isEditDirty ? (
              <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-background/90 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1 text-xs text-muted-foreground">
                  {validationErrors.length > 0 ? (
                    <span className="text-warning-foreground">
                      {formatValidationError(validationErrors[0]!)}
                    </span>
                  ) : isCreateMode ? (
                    <T>
                      Ready to start with{" "}
                      <Var>{activeDraft?.seats.filter((seat) => seat.enabled).length ?? 0}</Var>{" "}
                      enabled seats.
                    </T>
                  ) : (
                    <T>Unsaved configuration changes.</T>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {isCreateMode ? (
                    <>
                      {projectBoards.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setCreatingNew(false);
                            setActiveTab("thread");
                          }}
                        >
                          <T>Cancel</T>
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        disabled={!canManage || pending || validationErrors.length > 0}
                        onClick={() => void handleStartBoard()}
                      >
                        <PlayIcon />
                        <T>Start board</T>
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setEditDraftRecord(null)}>
                        <T>Discard</T>
                      </Button>
                      <Button
                        size="sm"
                        disabled={boardEditLocked || pending || validationErrors.length > 0}
                        onClick={() => void handleSaveConfigure()}
                      >
                        <SaveIcon />
                        <T>Save changes</T>
                      </Button>
                    </>
                  )}
                </div>
              </footer>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
