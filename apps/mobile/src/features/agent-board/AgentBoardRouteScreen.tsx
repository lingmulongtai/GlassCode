import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { BoardState } from "@t3tools/contracts/agentBoard";
import { EnvironmentId, ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT } from "gt-react-native";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Menu } from "../../components/ui/Menu";
import { androidWallpaperTextShadow } from "../../components/ui/PickerGlassCard";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useHardwareBack } from "../../lib/backHandler";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import { buildModelOptions, serverConfigForCwd } from "../../lib/modelOptions";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironments } from "../../state/environments";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { useSettingsEnvironmentFilter } from "../settings/settings-environment-filter";
import { AgentBoardAutoTab } from "./AgentBoardAutoTab";
import { AgentBoardHero } from "./AgentBoardHero";
import { BoardGlassCard, BoardStatusPill, useBoardValidationText } from "./AgentBoardPrimitives";
import { AgentBoardStreamTab } from "./AgentBoardStreamTab";
import { AgentBoardTeamTab } from "./AgentBoardTeamTab";
import { AgentBoardTimerTab } from "./AgentBoardTimerTab";
import {
  clearAgentBoardSeatModelPicker,
  openAgentBoardSeatModelPicker,
} from "./agent-board-seat-picker-state";
import {
  buildBoardConfigFromDraft,
  matchSeatToEnvironmentPool,
  computePoolBudgetProjections,
  createDraftFromBoard,
  createInitialBoardDraft,
  normalizeSeatsForHost,
  sortBoardsForDisplay,
  validateBoardDraft,
  type BoardDraft,
} from "./agentBoard.logic";
import { useAgentBoardEnvironmentData } from "./useAgentBoardEnvironmentData";

export type AgentBoardRouteParams = {
  readonly environmentId?: string | undefined;
  readonly projectId?: string | undefined;
  readonly boardId?: string | undefined;
};

type AgentBoardTab = "board" | "team" | "auto" | "timer";

function AgentBoardSession(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly initialProjectId: ProjectId | null;
  readonly initialBoardId: string | null;
  readonly active: boolean;
  readonly environmentMenu: AppBarMenu | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const envData = useAgentBoardEnvironmentData({
    environmentId: props.environmentId,
    active: props.active,
  });
  const scrollViewRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const validationText = useBoardValidationText();

  const [projectFilterId, setProjectFilterId] = useState<ProjectId | null>(props.initialProjectId);
  const effectiveProjectFilterId =
    projectFilterId !== null &&
    (envData.environmentProjects.length === 0 ||
      envData.environmentProjects.some((project) => project.id === projectFilterId))
      ? projectFilterId
      : null;
  const visibleBoards = sortBoardsForDisplay(envData.boards, effectiveProjectFilterId);

  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(props.initialBoardId);
  const [creatingNew, setCreatingNew] = useState(false);
  const [tab, setTab] = useState<AgentBoardTab>("board");
  const [editingSeatIndex, setEditingSeatIndex] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const scrollToTop = () => {
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
  };

  const activeBoard: BoardState | null = creatingNew
    ? null
    : selectedBoardId
      ? (visibleBoards.find((board) => board.id === selectedBoardId) ??
        envData.boards.find((board) => board.id === selectedBoardId) ??
        visibleBoards[0] ??
        envData.boards[0] ??
        null)
      : (visibleBoards[0] ?? envData.boards[0] ?? null);

  const isNewBoard = creatingNew || activeBoard === null;
  const activeTab: AgentBoardTab = isNewBoard && tab === "board" ? "auto" : tab;

  const defaultProject =
    (effectiveProjectFilterId
      ? envData.environmentProjects.find((project) => project.id === effectiveProjectFilterId)
      : undefined) ??
    envData.environmentProjects.find((project) => project.pinnedAt != null) ??
    envData.environmentProjects[0] ??
    null;

  const activeProjectId = activeBoard?.config.projectId ?? defaultProject?.id ?? null;
  const activeProject =
    envData.environmentProjects.find((project) => project.id === activeProjectId) ?? null;

  const configForActiveProject = serverConfigForCwd(
    envData.serverConfig,
    activeProject?.workspaceRoot ?? null,
  );
  const modelOptions = buildModelOptions(
    configForActiveProject,
    envData.serverConfig?.settings?.defaultModelSelection ?? null,
    undefined,
    activeProjectId,
  );

  const fallbackSelection =
    activeProject?.defaultModelSelection ??
    envData.serverConfig?.settings?.defaultModelSelection ??
    modelOptions[0]?.selection ??
    null;

  const syncedSourceKey = isNewBoard
    ? `new:${props.environmentId}:${activeProjectId ?? "none"}:${envData.isLocalMobileHost ? "local" : "remote"}:${modelOptions.length > 0 ? "ready" : "empty"}`
    : `board:${activeBoard.id}:${activeBoard.updatedAt}:${envData.isLocalMobileHost ? "local" : "remote"}:${envData.resetOptions.length > 0 ? "resets" : "no-resets"}`;

  const buildSyncedDraft = (): BoardDraft =>
    activeBoard && !isNewBoard
      ? createDraftFromBoard(
          activeBoard,
          envData.resetOptions,
          envData.isLocalMobileHost,
          envData.nowMs,
        )
      : createInitialBoardDraft({
          projectId: activeProjectId,
          modelOptions,
          fallbackSelection,
          isLocalMobileHost: envData.isLocalMobileHost,
          nowMs: envData.nowMs,
        });

  const [draftState, setDraftState] = useState<{
    readonly sourceKey: string;
    readonly dirty: boolean;
    readonly draft: BoardDraft;
  }>(() => ({
    sourceKey: syncedSourceKey,
    dirty: false,
    draft: buildSyncedDraft(),
  }));

  if (draftState.sourceKey !== syncedSourceKey) {
    const sameIdentity =
      !isNewBoard &&
      activeBoard !== null &&
      draftState.sourceKey.startsWith(`board:${activeBoard.id}:`);
    const sameNewMode =
      isNewBoard && draftState.sourceKey.startsWith(`new:${props.environmentId}:`);
    if (draftState.dirty && (sameIdentity || sameNewMode)) {
      let nextDraft = draftState.draft;
      if (sameNewMode && (nextDraft.projectId === null || nextDraft.seats.length === 0)) {
        const hydrated = buildSyncedDraft();
        nextDraft = {
          ...nextDraft,
          projectId: nextDraft.projectId ?? hydrated.projectId,
          seats: nextDraft.seats.length > 0 ? nextDraft.seats : hydrated.seats,
        };
      }
      const normalizedSeats = normalizeSeatsForHost(nextDraft.seats, envData.isLocalMobileHost);
      setDraftState({
        sourceKey: syncedSourceKey,
        dirty: true,
        draft:
          normalizedSeats === nextDraft.seats
            ? nextDraft
            : { ...nextDraft, seats: normalizedSeats },
      });
    } else {
      setDraftState({
        sourceKey: syncedSourceKey,
        dirty: false,
        draft: buildSyncedDraft(),
      });
    }
  }

  const draft = draftState.draft;
  const dirty = draftState.dirty;

  const updateDraft = (updater: (current: BoardDraft) => BoardDraft) => {
    setActionError(null);
    setDraftState((current) => {
      const updated = updater(current.draft);
      const normalizedSeats = normalizeSeatsForHost(updated.seats, envData.isLocalMobileHost);
      return {
        sourceKey: current.sourceKey,
        dirty: true,
        draft: normalizedSeats === updated.seats ? updated : { ...updated, seats: normalizedSeats },
      };
    });
  };

  const discardDraft = () => {
    setActionError(null);
    setDraftState({
      sourceKey: syncedSourceKey,
      dirty: false,
      draft: buildSyncedDraft(),
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears module-scoped seat model picker atom on unmount
  useEffect(() => () => clearAgentBoardSeatModelPicker(), []);

  useHardwareBack(Platform.OS === "android", () => {
    if (Keyboard.isVisible()) {
      dismissKeyboardSafely();
      return true;
    }
    if (editingSeatIndex !== null) {
      setEditingSeatIndex(null);
      return true;
    }
    if (creatingNew && envData.boards.length > 0) {
      setCreatingNew(false);
      setTab("board");
      return true;
    }
    if (!isNewBoard && activeTab !== "board") {
      setTab("board");
      return true;
    }
    if (isNewBoard && activeTab !== "auto") {
      setTab("auto");
      return true;
    }
    return false;
  });

  const runAction = async (action: Parameters<typeof envData.send>[0]): Promise<boolean> => {
    setActionError(null);
    try {
      await envData.send(action);
      return true;
    } catch (caught) {
      const message =
        caught instanceof Error && caught.message.trim().length > 0
          ? caught.message
          : gt`Action failed. Check your connection and try again.`;
      setActionError(message);
      return false;
    }
  };

  const draftProject =
    envData.environmentProjects.find((project) => project.id === draft.projectId) ?? null;
  const configForDraftProject = serverConfigForCwd(
    envData.serverConfig,
    draftProject?.workspaceRoot ?? null,
  );
  const baseDraftModelOptions = buildModelOptions(
    configForDraftProject,
    fallbackSelection,
    undefined,
    draft.projectId,
  );
  const draftModelOptions = (() => {
    const merged = [...baseDraftModelOptions];
    const seen = new Set(merged.map((o) => `${o.selection.instanceId}\u0000${o.slug}`));
    for (const seat of draft.seats) {
      const key = `${seat.modelSelection.instanceId}\u0000${seat.modelSelection.model}`;
      if (seen.has(key)) continue;
      for (const option of buildModelOptions(
        configForDraftProject,
        seat.modelSelection,
        undefined,
        draft.projectId,
      )) {
        const candidateKey = `${option.selection.instanceId}\u0000${option.slug}`;
        if (seen.has(candidateKey)) continue;
        seen.add(candidateKey);
        merged.push(option);
      }
    }
    return merged;
  })();

  const poolProjections = computePoolBudgetProjections({
    seats: draft.seats,
    budgets: draft.budgets,
    reservePercent: draft.reservePercent,
    posts: activeBoard?.posts ?? [],
    poolInsights: envData.poolInsights,
  });

  const validationError = validateBoardDraft(draft, envData.resetOptions, envData.nowMs, {
    isLocalMobileHost: envData.isLocalMobileHost,
    requireFutureDeadline: isNewBoard,
  });

  const handleStartBoard = async () => {
    const now = Date.now();
    const freshError = validateBoardDraft(draft, envData.resetOptions, now, {
      isLocalMobileHost: envData.isLocalMobileHost,
      requireFutureDeadline: true,
    });
    if (freshError !== null) {
      setActionError(validationText(freshError));
      return;
    }
    const config = buildBoardConfigFromDraft(
      draft,
      envData.resetOptions,
      now,
      envData.isLocalMobileHost,
    );
    if (!config) return;
    const id = uuidv4();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const ok = await runAction({ type: "start", id, config });
    if (ok) {
      setCreatingNew(false);
      setSelectedBoardId(id);
      setEditingSeatIndex(null);
      setTab("board");
      scrollToTop();
    }
  };

  const handleConfigureBoard = async (andResume = false) => {
    if (!activeBoard) return;
    const now = Date.now();
    const freshError = validateBoardDraft(draft, envData.resetOptions, now, {
      isLocalMobileHost: envData.isLocalMobileHost,
      requireFutureDeadline: andResume,
    });
    if (freshError !== null) {
      setActionError(validationText(freshError));
      return;
    }
    const config = buildBoardConfigFromDraft(
      draft,
      envData.resetOptions,
      now,
      envData.isLocalMobileHost,
    );
    if (!config) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const saved = await runAction({ type: "configure", id: activeBoard.id, config });
    if (!saved) return;
    setDraftState((current) => ({ ...current, dirty: false }));
    if (andResume) {
      const resumed = await runAction({ type: "resume", id: activeBoard.id });
      if (resumed) {
        setTab("board");
        scrollToTop();
      }
    }
  };

  const handleResumeBoard = async () => {
    if (!activeBoard) return;
    if (activeBoard.config.deadline > 0 && activeBoard.config.deadline <= Date.now()) {
      setTab("timer");
      setActionError(gt`Extend or clear the deadline before resuming this board.`);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    await runAction({ type: "resume", id: activeBoard.id });
  };

  const handlePickSeatModel = (seatIndex: number) => {
    const seat = draft.seats[seatIndex];
    if (!seat) return;
    const draftProject =
      envData.environmentProjects.find((project) => project.id === draft.projectId) ?? null;
    openAgentBoardSeatModelPicker({
      environmentId: props.environmentId,
      projectId: draft.projectId,
      cwd: draftProject?.workspaceRoot ?? null,
      seatHandle: seat.id,
      writer: envData.isLocalMobileHost ? false : seat.writer,
      selection: seat.modelSelection,
      onApply: (selection) => {
        const changed =
          selection.instanceId !== seat.modelSelection.instanceId ||
          selection.model !== seat.modelSelection.model;
        const match = matchSeatToEnvironmentPool(
          { modelSelection: selection },
          envData.poolInsights,
          envData.serverConfig,
        );
        updateDraft((current) => ({
          ...current,
          budgets: !changed
            ? current.budgets
            : match?.estimatedRemainingTokens != null
              ? current.budgets.map((b) =>
                  b.seatId !== seat.id
                    ? b
                    : {
                        ...b,
                        pool: match.poolKey,
                        remainingTokens: Math.max(0, Math.round(match.estimatedRemainingTokens!)),
                      },
                )
              : current.budgets.filter((b) => b.seatId !== seat.id),
          seats: current.seats.map((entry, idx) =>
            idx === seatIndex ? { ...entry, modelSelection: selection } : entry,
          ),
        }));
      },
    });
    navigation.dispatch(StackActions.push("AgentBoardSeatModel"));
  };

  const handleOpenThread = (threadId: ThreadId) => {
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(props.environmentId),
        threadId: String(threadId),
      }),
    );
  };

  const isRunningLocked = !isNewBoard && activeBoard?.status === "running";
  const isStoppedLocked = !isNewBoard && activeBoard?.status === "stopped";
  const projectTitleFor = (projectId: ProjectId) =>
    envData.environmentProjects.find((project) => project.id === projectId)?.title ??
    String(projectId);
  const statusLabelFor = (status: BoardState["status"]) => {
    switch (status) {
      case "running":
        return gt({ context: "agent board status" })`Running`;
      case "paused":
        return gt({ context: "agent board status" })`Paused`;
      case "done":
        return gt({ context: "agent board status" })`Done`;
      case "failed":
        return gt({ context: "agent board status" })`Failed`;
      case "stopped":
        return gt({ context: "agent board status" })`Stopped`;
    }
  };

  const tabOptions: ReadonlyArray<{ readonly value: AgentBoardTab; readonly label: string }> =
    isNewBoard
      ? [
          { value: "auto", label: gt({ context: "agent board setup tab" })`Setup` },
          { value: "team", label: gt({ context: "agent board team tab" })`Team` },
          { value: "timer", label: gt({ context: "agent board timer tab" })`Timer` },
        ]
      : [
          { value: "board", label: gt({ context: "agent board thread tab" })`Board` },
          { value: "team", label: gt({ context: "agent board team tab" })`Team` },
          { value: "auto", label: gt({ context: "agent board auto-assign tab" })`Auto` },
          { value: "timer", label: gt({ context: "agent board timer tab" })`Timer` },
        ];

  const displayError = actionError ?? envData.error;
  const appBarMenus = props.environmentMenu ? [props.environmentMenu] : undefined;

  return (
    <SettingsScreen
      title={gt`Agent Board`}
      subtitle={props.environmentLabel}
      menus={appBarMenus}
      avoidsKeyboard
      actions={
        envData.canManage
          ? [
              {
                icon: isNewBoard && envData.boards.length > 0 ? "xmark" : "plus",
                accessibilityLabel:
                  isNewBoard && envData.boards.length > 0
                    ? gt`Cancel new board`
                    : gt`New agent board`,
                onPress: () => {
                  void Haptics.selectionAsync();
                  setEditingSeatIndex(null);
                  setActionError(null);
                  if (isNewBoard && envData.boards.length > 0) {
                    setCreatingNew(false);
                    setTab("board");
                  } else {
                    setCreatingNew(true);
                    setTab("auto");
                  }
                  scrollToTop();
                },
              },
            ]
          : undefined
      }
    >
      <ScrollView
        ref={scrollViewRef}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-3 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 20) + 28 }}
      >
        {/* Board & Project Scope Bar */}
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          {envData.boards.length > 0 ? (
            <Menu
              accessible
              accessibilityRole="button"
              accessibilityLabel={gt`Switch agent board`}
              actions={[
                ...(envData.canManage
                  ? [
                      {
                        id: "__new__",
                        title: gt`New board`,
                        subtitle: gt`Configure seats and start a new board`,
                        state: isNewBoard ? ("on" as const) : ("off" as const),
                      },
                    ]
                  : []),
                ...visibleBoards.map((board) => ({
                  id: board.id,
                  title: board.config.goal.slice(0, 64),
                  subtitle: `${projectTitleFor(board.config.projectId)} · ${statusLabelFor(board.status)}`,
                  state:
                    !isNewBoard && activeBoard?.id === board.id
                      ? ("on" as const)
                      : ("off" as const),
                })),
              ]}
              onPressAction={({ nativeEvent }) => {
                void Haptics.selectionAsync();
                setEditingSeatIndex(null);
                setActionError(null);
                if (nativeEvent.event === "__new__") {
                  setCreatingNew(true);
                  setTab("auto");
                  return;
                }
                setCreatingNew(false);
                setSelectedBoardId(nativeEvent.event);
                setTab("board");
              }}
            >
              <View
                className="max-w-[230px] flex-row items-center gap-1.5 rounded-full px-3 py-1.5"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
                }}
              >
                <SymbolView
                  name="robot"
                  size={13}
                  tintColorClassName="accent-primary"
                  type="monochrome"
                />
                <Text className="shrink text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                  {isNewBoard ? gt`New board` : (activeBoard?.config.goal ?? gt`Select board`)}
                </Text>
                <SymbolView
                  name="chevron.up.chevron.down"
                  size={11}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              </View>
            </Menu>
          ) : (
            <View
              className="flex-row items-center gap-1.5 rounded-full px-3 py-1.5"
              style={{
                backgroundColor: isDark ? "rgba(10, 13, 22, 0.45)" : "rgba(255, 255, 255, 0.55)",
              }}
            >
              <SymbolView
                name="robot"
                size={14}
                tintColorClassName="accent-primary"
                type="monochrome"
              />
              <Text
                className="text-xs font-t3-semibold text-foreground"
                style={androidWallpaperTextShadow(isDark)}
              >
                <T>New board</T>
              </Text>
            </View>
          )}

          {envData.environmentProjects.length > 1 ? (
            <Menu
              accessible
              accessibilityRole="button"
              accessibilityLabel={gt`Filter by project`}
              actions={[
                {
                  id: "__all__",
                  title: gt`All projects`,
                  state: effectiveProjectFilterId === null ? ("on" as const) : ("off" as const),
                },
                ...envData.environmentProjects.map((project) => ({
                  id: String(project.id),
                  title: project.title,
                  state:
                    effectiveProjectFilterId === project.id ? ("on" as const) : ("off" as const),
                })),
              ]}
              onPressAction={({ nativeEvent }) => {
                void Haptics.selectionAsync();
                if (nativeEvent.event === "__all__") {
                  setProjectFilterId(null);
                  return;
                }
                const picked = envData.environmentProjects.find(
                  (project) => String(project.id) === nativeEvent.event,
                );
                setProjectFilterId(picked ? (picked.id as ProjectId) : null);
              }}
            >
              <View
                className="max-w-[160px] flex-row items-center gap-1.5 rounded-full px-3 py-1.5"
                style={{
                  backgroundColor: isDark ? "rgba(10, 13, 22, 0.45)" : "rgba(255, 255, 255, 0.55)",
                }}
              >
                <SymbolView
                  name="folder"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text
                  className="shrink text-xs font-t3-medium text-foreground-secondary"
                  style={androidWallpaperTextShadow(isDark)}
                  numberOfLines={1}
                >
                  {effectiveProjectFilterId
                    ? projectTitleFor(effectiveProjectFilterId)
                    : gt`All projects`}
                </Text>
              </View>
            </Menu>
          ) : null}
        </View>

        {!envData.canManage && isNewBoard ? (
          <BoardGlassCard className="flex-row items-center gap-2.5 px-3.5 py-3">
            <SymbolView
              name="exclamationmark.circle"
              size={15}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="min-w-0 flex-1 text-xs text-foreground-secondary">
              <T>Read-only connection: this session cannot manage agent boards.</T>
            </Text>
          </BoardGlassCard>
        ) : null}

        {displayError ? (
          <BoardGlassCard className="flex-row items-center justify-between gap-2.5 px-3.5 py-3">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <SymbolView
                name="exclamationmark.triangle"
                size={15}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
              <Text className="min-w-0 flex-1 text-xs font-t3-medium text-danger-foreground">
                {displayError}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => void runAction({ type: "list" })}
              className="rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-70"
            >
              <Text className="text-xs font-t3-semibold text-foreground">
                <T>Retry</T>
              </Text>
            </Pressable>
          </BoardGlassCard>
        ) : null}

        <SegmentedControl
          options={tabOptions}
          selected={activeTab}
          size="compact"
          onSelect={(next) => {
            void Haptics.selectionAsync();
            setEditingSeatIndex(null);
            setTab(next);
          }}
        />

        {!isNewBoard && activeBoard !== null && activeTab === "board" ? (
          <>
            <AgentBoardHero
              board={activeBoard}
              environmentLabel={props.environmentLabel}
              projectTitle={projectTitleFor(activeBoard.config.projectId)}
              isLocalMobileHost={envData.isLocalMobileHost}
              pending={envData.pending}
              canManage={envData.canManage}
              onPause={() => void runAction({ type: "pause", id: activeBoard.id })}
              onResume={() => void handleResumeBoard()}
              onStop={() => void runAction({ type: "stop", id: activeBoard.id })}
              onNewBoard={() => {
                setCreatingNew(true);
                setEditingSeatIndex(null);
                setTab("auto");
              }}
              onSelectSeat={(index) => {
                setTab("team");
                setEditingSeatIndex(index);
              }}
              onOpenThread={handleOpenThread}
              onOpenTimer={() => setTab("timer")}
              onOpenAuto={() => setTab("auto")}
            />
            <AgentBoardStreamTab
              board={activeBoard}
              modelOptions={draftModelOptions}
              poolProjections={poolProjections}
              nowMs={envData.nowMs}
              pending={envData.pending}
              canManage={envData.canManage}
              onPost={(text) => runAction({ type: "post", id: activeBoard.id, text })}
              onRate={(postId, rating) =>
                void runAction({ type: "rate", id: activeBoard.id, postId, rating })
              }
              onOpenThread={handleOpenThread}
              onOpenTimer={() => setTab("timer")}
              onOpenAuto={() => setTab("auto")}
            />
          </>
        ) : null}

        {activeTab === "team" ? (
          <AgentBoardTeamTab
            draft={draft}
            boards={envData.boards}
            projectId={draft.projectId}
            modelOptions={draftModelOptions}
            fallbackSelection={fallbackSelection}
            isLocalMobileHost={envData.isLocalMobileHost}
            isRunningLocked={isRunningLocked}
            isStoppedLocked={isStoppedLocked}
            canManage={envData.canManage}
            pending={envData.pending}
            dirty={dirty}
            isNewBoard={isNewBoard}
            validationError={validationError}
            editingSeatIndex={editingSeatIndex}
            onChangeEditingSeatIndex={setEditingSeatIndex}
            onUpdateDraft={updateDraft}
            onPickSeatModel={handlePickSeatModel}
            onPauseToEdit={() => {
              if (activeBoard) void runAction({ type: "pause", id: activeBoard.id });
            }}
            onSaveChanges={() => void handleConfigureBoard(false)}
            onDiscardChanges={discardDraft}
          />
        ) : null}

        {activeTab === "auto" ? (
          <AgentBoardAutoTab
            draft={draft}
            boards={envData.boards}
            projects={envData.environmentProjects}
            serverConfig={envData.serverConfig}
            poolInsights={envData.poolInsights}
            poolProjections={poolProjections}
            resetOptions={envData.resetOptions}
            fallbackSelection={fallbackSelection}
            isLocalMobileHost={envData.isLocalMobileHost}
            nowMs={envData.nowMs}
            refreshingLimits={envData.refreshingLimits}
            isNewBoard={isNewBoard}
            isRunningLocked={isRunningLocked}
            isStoppedLocked={isStoppedLocked}
            canManage={envData.canManage}
            pending={envData.pending}
            dirty={dirty}
            validationError={validationError}
            onUpdateDraft={updateDraft}
            onRefreshLimits={() => void envData.refreshLimits()}
            onPauseToEdit={() => {
              if (activeBoard) void runAction({ type: "pause", id: activeBoard.id });
            }}
            onSubmit={() => {
              if (isNewBoard) void handleStartBoard();
              else void handleConfigureBoard(false);
            }}
            onDiscardChanges={discardDraft}
          />
        ) : null}

        {activeTab === "timer" ? (
          <AgentBoardTimerTab
            draft={draft}
            activeBoard={activeBoard}
            resetOptions={envData.resetOptions}
            nowMs={envData.nowMs}
            refreshingLimits={envData.refreshingLimits}
            isNewBoard={isNewBoard}
            isRunningLocked={isRunningLocked}
            isStoppedLocked={isStoppedLocked}
            canManage={envData.canManage}
            pending={envData.pending}
            dirty={dirty}
            validationError={validationError}
            onUpdateDraft={updateDraft}
            onRefreshLimits={() => void envData.refreshLimits()}
            onPauseToEdit={() => {
              if (activeBoard) void runAction({ type: "pause", id: activeBoard.id });
            }}
            onSaveChanges={() => void handleConfigureBoard(false)}
            onSaveAndResume={() => void handleConfigureBoard(true)}
          />
        ) : null}

        {isNewBoard && envData.boards.length > 0 && activeTab !== "auto" ? (
          <BoardGlassCard className="flex-row items-center justify-between gap-3 p-4">
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-t3-semibold text-foreground">
                <T>Ready to launch?</T>
              </Text>
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {draft.goal.trim().length > 0
                  ? draft.goal.trim()
                  : gt`Add a goal in Setup to start this board.`}
              </Text>
            </View>
            <Button
              label={gt`Start`}
              icon="play.fill"
              tone="primary"
              size="compact"
              loading={envData.pending}
              disabled={!envData.canManage || validationError !== null}
              onPress={() => void handleStartBoard()}
            />
          </BoardGlassCard>
        ) : null}

        {envData.pending && envData.boards.length === 0 && !isNewBoard ? (
          <View className="items-center py-8">
            <AppActivityIndicator />
          </View>
        ) : null}

        {!isNewBoard && visibleBoards.length > 1 && activeTab === "board" ? (
          <BoardGlassCard className="gap-2 p-4">
            <Text className="text-xs font-t3-semibold text-foreground-muted">
              <T>Other boards on this environment</T>
            </Text>
            {visibleBoards
              .filter((candidate) => candidate.id !== activeBoard?.id)
              .slice(0, 6)
              .map((candidate) => (
                <Pressable
                  key={candidate.id}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setCreatingNew(false);
                    setSelectedBoardId(candidate.id);
                    setEditingSeatIndex(null);
                  }}
                  className="flex-row items-center justify-between gap-2 rounded-xl px-2 py-2 active:opacity-70"
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
                      {candidate.config.goal}
                    </Text>
                    <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                      {gt`${{ project: projectTitleFor(candidate.config.projectId) }} · ${plural(
                        { count: candidate.posts.length },
                        {
                          one: part`${{ count: candidate.posts.length }} post`,
                          other: part`${{ count: candidate.posts.length }} posts`,
                        },
                      )}`}
                    </Text>
                  </View>
                  <BoardStatusPill status={candidate.status} />
                </Pressable>
              ))}
          </BoardGlassCard>
        ) : null}
      </ScrollView>
    </SettingsScreen>
  );
}

export function AgentBoardRouteScreen(props: StaticScreenProps<AgentBoardRouteParams | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const params = props.route.params;

  const { environments } = useEnvironments();
  const mobileHost = useMobileHostState();
  const settingsFilter = useSettingsEnvironmentFilter();

  const availableEnvironments = environments.filter(
    (entry) =>
      entry.connection.phase === "connected" ||
      entry.entry.enabled === true ||
      (mobileHost.config.enabled && entry.environmentId === mobileHost.config.environmentId),
  );

  const requestedEnvRaw = params?.environmentId?.trim();
  const requestedEnvId = requestedEnvRaw ? EnvironmentId.make(requestedEnvRaw) : null;

  const initialEnvironmentId: EnvironmentId | null = (() => {
    if (requestedEnvId) {
      if (availableEnvironments.some((entry) => entry.environmentId === requestedEnvId)) {
        return requestedEnvId;
      }
    }
    const settingsTarget = settingsFilter.selectedTargets[0];
    if (
      settingsTarget &&
      availableEnvironments.some((entry) => entry.environmentId === settingsTarget.environmentId)
    ) {
      return settingsTarget.environmentId;
    }
    const connected = availableEnvironments.find((entry) => entry.connection.phase === "connected");
    return connected?.environmentId ?? availableEnvironments[0]?.environmentId ?? null;
  })();

  const [pickedEnvironmentId, setPickedEnvironmentId] = useState<EnvironmentId | null>(null);

  const resolvedEnvironmentId = pickedEnvironmentId ?? initialEnvironmentId;
  const activeEnvironment =
    (resolvedEnvironmentId
      ? availableEnvironments.find((entry) => entry.environmentId === resolvedEnvironmentId)
      : undefined) ??
    availableEnvironments[0] ??
    null;

  const environmentMenu: AppBarMenu | null =
    availableEnvironments.length > 1
      ? {
          title: gt`Environment`,
          icon: ENVIRONMENT_MACHINE_SYMBOLS[
            resolveEnvironmentMachineKind(activeEnvironment?.serverConfig ?? null)
          ],
          items: availableEnvironments.map((environment) => ({
            id: String(environment.environmentId),
            title: environment.label,
            icon: ENVIRONMENT_MACHINE_SYMBOLS[
              resolveEnvironmentMachineKind(environment.serverConfig)
            ],
            selected: environment.environmentId === activeEnvironment?.environmentId,
            onPress: () => {
              void Haptics.selectionAsync();
              setPickedEnvironmentId(environment.environmentId);
            },
          })),
        }
      : null;

  if (!activeEnvironment) {
    return (
      <SettingsScreen title={gt`Agent Board`}>
        <View className="flex-1 justify-center gap-4 px-6 py-10">
          <EmptyState
            icon="robot"
            title={gt`No active environment`}
            detail={gt`Connect a computer or enable This Device to run multi-agent boards.`}
          />
          <View className="flex-row flex-wrap justify-center gap-2.5">
            <Button
              label={gt`Add environment`}
              icon="desktopcomputer"
              tone="primary"
              onPress={() => navigation.navigate("ConnectionsNew")}
            />
            <Button
              label={gt`This device`}
              icon="iphone"
              tone="secondary"
              onPress={() => navigation.navigate("SettingsMobileHost")}
            />
          </View>
        </View>
      </SettingsScreen>
    );
  }

  const matchesInitialRouteEnv =
    pickedEnvironmentId === null &&
    (requestedEnvId === null || activeEnvironment.environmentId === requestedEnvId);
  const requestedProjectRaw = params?.projectId?.trim();
  const initialProjectId =
    matchesInitialRouteEnv && requestedProjectRaw ? ProjectId.make(requestedProjectRaw) : null;
  const initialBoardId = matchesInitialRouteEnv ? params?.boardId?.trim() || null : null;

  return (
    <AgentBoardSession
      key={activeEnvironment.environmentId}
      environmentId={activeEnvironment.environmentId}
      environmentLabel={activeEnvironment.label}
      initialProjectId={initialProjectId}
      initialBoardId={initialBoardId}
      active={isFocused}
      environmentMenu={environmentMenu}
    />
  );
}
